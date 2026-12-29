using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace STREAM;

/// <summary>
/// Plays a movie's trailer: the web app's trailer page (wwwroot/trailer, shipped in web/trailer) with YouTube's embedded
/// player, in WebView2. It shares Music's browser profile, which has the ad blocker.
/// </summary>
internal sealed class TrailerHost : Control
{
    private const string Host = "trailer.stream.local";
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.Black };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Color.Silver, BackColor = Color.Black, Font = new Font("Segoe UI", 12), Text = "Loading the trailer…" };
    private readonly IReadOnlyList<string> ids;
    /// <summary>What the page says: "playing", "paused", "ended", "failed", "back" (Esc) or "fullscreen" (F).</summary>
    public event Action<string>? Said;

    public TrailerHost(IReadOnlyList<string> videoIds)
    {
        ids = videoIds; BackColor = Color.Black; TabStop = true;
        web.Visible = false; Controls.Add(web); Controls.Add(status);
        HandleCreated += async (_, _) => await StartAsync();
    }
    private bool starting;
    private async Task StartAsync()
    {
        if (starting) return; // full screen moves it to another parent, which can make a new handle
        starting = true;
        try
        {
            string root = Path.Combine(AppContext.BaseDirectory, "web");
            if (!File.Exists(Path.Combine(root, "trailer", "index.html"))) { status.Text = "The trailer page is missing from this copy of STREAM."; return; }
            await web.EnsureCoreWebView2Async(await MusicHost.CreateEnvironment());
            if (IsDisposed) return;
            var core = web.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(Host, root, CoreWebView2HostResourceAccessKind.DenyCors);
            core.Settings.AreDevToolsEnabled = false; core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false; core.Settings.IsZoomControlEnabled = false; core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.NavigationCompleted += (_, _) => { status.Visible = false; web.Visible = true; web.Focus(); };
            core.WebMessageReceived += (_, e) =>
            {
                if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || source.Host != Host) return;
                try { using var doc = JsonDocument.Parse(e.WebMessageAsJson); if (doc.RootElement.TryGetProperty("type", out var type)) Said?.Invoke(type.GetString() ?? ""); }
                catch (Exception ex) when (ex is JsonException or InvalidOperationException) { }
            };
            core.ProcessFailed += (_, e) => { if (!IsDisposed && e.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited) Said?.Invoke("failed"); };
            core.Navigate($"https://{Host}/trailer/index.html?ids={string.Join(',', ids)}");
        }
        catch (WebView2RuntimeNotFoundException) { status.Text = "Trailers need the Microsoft Edge WebView2 Runtime, which isn't installed.\nGet it from Microsoft's WebView2 page, then try again."; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        { if (!IsDisposed) status.Text = "The trailer couldn't start: " + ex.Message; }
    }
    public void TogglePause() => Tell(new { type = "toggle" });
    public void Skip(int seconds) => Tell(new { type = "skip", by = seconds });
    private void Tell(object message)
    {
        try { web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(message)); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); if (web.Visible) web.Focus(); }
    protected override void Dispose(bool disposing) { if (disposing) web.Dispose(); base.Dispose(disposing); }
}
