using System.IO.Compression;
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace STREAM;

/// <summary>
/// YouTube inside STREAM itself, in WebView2 (the Edge engine built into Windows), for PCs without Firefox.
/// It has its own browser profile, so sign-ins stay separate from the games' pages, and it adds uBlock Origin Lite
/// (downloaded from its GitHub releases, refreshed weekly) to block ads. Unlike Firefox it is an ordinary child
/// control, so it shows and hides with the YouTube view on its own.
/// </summary>
internal sealed class YouTubeWebHost : Control
{
    private const string ReleaseApi = "https://api.github.com/repos/uBlockOrigin/uBOL-home/releases/latest";
    private static readonly string DataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "WebView2-YouTube");
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Theme.Background };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 12), Text = "Starting YouTube…" };
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(60) };

    /// <summary>A note for the status bar (ad blocking couldn't be set up, for instance); empty when all is well.</summary>
    public string Problem { get; private set; } = "";
    /// <summary>A video went fullscreen (true) or left it (false).</summary>
    public event EventHandler<bool>? FullScreenChanged;
    public event EventHandler? ProblemChanged;
    /// <summary>A video started playing with sound (the muted previews on YouTube's home page don't count).</summary>
    public event EventHandler? MediaStarted;

    public YouTubeWebHost()
    {
        BackColor = Theme.Background;
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
        web.Visible = false;
        Controls.Add(web); Controls.Add(status);
        HandleCreated += async (_, _) => await StartAsync();
    }

    private async Task StartAsync()
    {
        try
        {
            var options = new CoreWebView2EnvironmentOptions("--disable-direct-composition --disable-skia-graphite") { AreBrowserExtensionsEnabled = true };
            var environment = await CoreWebView2Environment.CreateAsync(null, DataDir, options);
            await web.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var core = web.CoreWebView2;
            core.Settings.AreDevToolsEnabled = false; core.Settings.IsStatusBarEnabled = false;
            core.Profile.PreferredColorScheme = CoreWebView2PreferredColorScheme.Dark;
            // No tabs or windows here: links that would open one open in place.
            core.NewWindowRequested += (_, e) => { e.Handled = true; if (Uri.TryCreate(e.Uri, UriKind.Absolute, out var u) && u.Scheme is "https" or "http") core.Navigate(e.Uri); };
            core.ContainsFullScreenElementChanged += (_, _) => FullScreenChanged?.Invoke(this, core.ContainsFullScreenElement);
            core.ProcessFailed += (_, e) => { if (!IsDisposed && e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) { web.Visible = false; status.Visible = true; status.Text = "YouTube stopped unexpectedly. Open another section and come back to restart it."; } };
            core.NavigationCompleted += (_, _) => { status.Visible = false; web.Visible = true; };
            core.WebMessageReceived += (_, e) => { if (e.WebMessageAsJson == "\"playing\"") MediaStarted?.Invoke(this, EventArgs.Empty); };
            await core.AddScriptToExecuteOnDocumentCreatedAsync(PlayingScript);
            await EnsureAdBlockAsync(core.Profile);
            if (IsDisposed) return;
            core.Navigate(FirefoxHost.HomeUrl);
        }
        catch (WebView2RuntimeNotFoundException)
        {
            status.Text = "YouTube needs Firefox or the Microsoft Edge WebView2 Runtime, and neither is installed.\nInstall Firefox from mozilla.org/firefox, or the WebView2 Runtime from Microsoft, then open YouTube again.";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            status.Text = "YouTube couldn't start: " + ex.Message;
        }
    }

    // uBlock Origin Lite: installed once, then refreshed when a newer release is out (checked at most weekly).
    private async Task EnsureAdBlockAsync(CoreWebView2Profile profile)
    {
        if (await InstallAdBlockAsync(profile, DataDir, http)) return;
        Problem = "The YouTube ad blocker couldn't be set up, so ads may appear. It will be tried again next time.";
        ProblemChanged?.Invoke(this, EventArgs.Empty);
    }
    /// <summary>Installs or refreshes uBlock Origin Lite in a WebView2 profile kept under <paramref name="dataDir"/> (the Music section uses it too); false if it couldn't.</summary>
    internal static async Task<bool> InstallAdBlockAsync(CoreWebView2Profile profile, string dataDir, HttpClient http)
    {
        string root = Path.Combine(dataDir, "ublock-lite"), stamp = Path.Combine(root, "version.txt");
        try
        {
            var installed = (await profile.GetBrowserExtensionsAsync()).Where(e => e.Name.Contains("uBlock", StringComparison.OrdinalIgnoreCase)).ToList();
            bool fresh = File.Exists(stamp) && DateTime.UtcNow - File.GetLastWriteTimeUtc(stamp) < TimeSpan.FromDays(7);
            if (installed.Count > 0 && fresh) { foreach (var e in installed.Where(e => !e.IsEnabled)) await e.EnableAsync(true); return true; }

            string have = File.Exists(stamp) ? (await File.ReadAllTextAsync(stamp)).Trim() : "";
            using var release = JsonDocument.Parse(await http.GetStringAsync(ReleaseApi));
            string tag = release.RootElement.GetProperty("tag_name").GetString() ?? "";
            string? url = release.RootElement.GetProperty("assets").EnumerateArray()
                .Select(a => (Name: a.GetProperty("name").GetString() ?? "", Url: a.GetProperty("browser_download_url").GetString() ?? ""))
                .FirstOrDefault(a => a.Name.EndsWith(".chromium.zip", StringComparison.OrdinalIgnoreCase)).Url;
            if (installed.Count > 0 && tag == have) { File.SetLastWriteTimeUtc(stamp, DateTime.UtcNow); return true; }
            if (string.IsNullOrEmpty(url) || !url.StartsWith("https://github.com/uBlockOrigin/", StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();

            byte[] zip = await http.GetByteArrayAsync(url);
            string folder = Path.Combine(root, tag.Length > 0 && tag.All(c => char.IsLetterOrDigit(c) || c == '.') ? tag : "latest");
            if (Directory.Exists(folder)) Directory.Delete(folder, true);
            using (var archive = new ZipArchive(new MemoryStream(zip))) archive.ExtractToDirectory(folder);
            if (!File.Exists(Path.Combine(folder, "manifest.json"))) throw new InvalidDataException();
            foreach (var old in installed) await old.RemoveAsync();
            await profile.AddBrowserExtensionAsync(folder);
            await File.WriteAllTextAsync(stamp, tag);
            // Older copies on disk are no longer used.
            foreach (var dir in Directory.GetDirectories(root)) if (!string.Equals(dir, folder, StringComparison.OrdinalIgnoreCase)) try { Directory.Delete(dir, true); } catch (IOException) { }
            return true;
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidDataException or JsonException or KeyNotFoundException
            or IOException or UnauthorizedAccessException or System.Runtime.InteropServices.COMException or ArgumentException)
        {
            return false;
        }
    }

    private const string PlayingScript = """
        (() => {
          if (window.top !== window) return;
          const check = (e) => { const v = e.target; if (v instanceof HTMLMediaElement && !v.paused && !v.muted && v.volume > 0) try { chrome.webview.postMessage('playing'); } catch (x) {} };
          for (const name of ['playing', 'volumechange']) document.addEventListener(name, check, true);
        })();
        """;
    private const string PauseScript = "(() => { let n = 0; for (const v of document.querySelectorAll('video')) if (v.paused) delete v.dataset.streamPaused; else { v.pause(); v.dataset.streamPaused = '1'; n++; } return n; })()";
    private const string ResumeScript = "(() => { for (const v of document.querySelectorAll('video[data-stream-paused]')) { delete v.dataset.streamPaused; v.play().catch(() => {}); } })()";
    /// <summary>Pauses whatever is playing (leaving the YouTube view); <see cref="ResumeMedia"/> plays it again.</summary>
    public void PauseMedia() { if (web.CoreWebView2 != null) _ = TryScript(PauseScript); }
    public void ResumeMedia() { if (web.CoreWebView2 != null) _ = TryScript(ResumeScript); }
    private async Task TryScript(string script)
    {
        try { await web.CoreWebView2.ExecuteScriptAsync(script); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }
    /// <summary>Leaves a fullscreen video (Escape from STREAM's side).</summary>
    public void ExitFullScreen() { if (web.CoreWebView2?.ContainsFullScreenElement == true) _ = TryScript("document.exitFullscreen && document.exitFullscreen()"); }

    protected override void Dispose(bool disposing)
    {
        if (disposing) { web.Dispose(); http.Dispose(); }
        base.Dispose(disposing);
    }
}
