using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace STREAM;

/// <summary>
/// The Music section: STREAM's own music player (search, queue, favorites and playlists; the page is the web app's,
/// wwwroot/music, shipped in web/music),
/// with no sign-in. Two WebView2 views share one profile that has uBlock Origin Lite: the page you see, and a
/// second one out of sight that plays each song from YouTube Music and is driven from here. Songs are found
/// (and the home screen's recommendations) through YouTube Music's own search and listings, the ones its site uses. Favorites and playlists are kept in music.json
/// with STREAM's other data.
/// </summary>
internal sealed class MusicHost : Control
{
    private const string Host = "music.stream.local";
    private static readonly string AppData = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard");
    private static readonly string DataDir = Path.Combine(AppData, "WebView2-Music"), LibraryPath = Path.Combine(AppData, "music.json");
    private readonly WebView2 page = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Theme.Background };
    // The player has no picture worth showing; it sits behind the page.
    private readonly WebView2 player = new() { Size = new Size(1, 1), Location = Point.Empty, TabStop = false };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 12), Text = "Starting Music…" };
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(60) }, catalog = MusicCatalog.CreateClient();
    private string wanted = "";
    private bool ready, held;
    // Visuals: while the page shows them, it is sent what the speakers play, about 30 times a second.
    private readonly SoundListener sound = new();
    private readonly System.Windows.Forms.Timer frameTimer = new() { Interval = 33 };
    private bool visuals;
    /// <summary>The visuals ask to fill the screen (true) or to leave it (false); the window does it, not the browser.</summary>
    public event EventHandler<bool>? FullScreenChanged;
    /// <summary>Leaves full screen from STREAM's side.</summary>
    public void ExitFullScreen() => Post(new { type = "exit-fullscreen" });
    private void SyncVisuals()
    {
        if (visuals && ready && Visible) { sound.Start(); frameTimer.Start(); } else { frameTimer.Stop(); sound.Stop(); }
    }
    /// <summary>A song is playing, or the next one is on its way (not paused, and the queue hasn't ended).</summary>
    public bool IsPlaying => wanted.Length > 0 && !held;

    /// <summary>A note for the status bar (ad blocking couldn't be set up); empty when all is well.</summary>
    public string Problem { get; private set; } = "";
    public event EventHandler? ProblemChanged;

    public MusicHost()
    {
        BackColor = Theme.Background;
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
        page.Visible = false;
        Controls.Add(page); Controls.Add(status); Controls.Add(player);
        // Leaving the Music section hides the panel around this, which raises no event here; showing it does.
        frameTimer.Tick += (_, _) => { if (!Visible) SyncVisuals(); else if (sound.Frame() is { } frame) PostJson(frame); };
        VisibleChanged += (_, _) => SyncVisuals();
        HandleCreated += async (_, _) => await StartAsync();
    }

    /// <summary>The browser profile with the ad blocker; trailers use it too. Everything using it must ask for the same options.</summary>
    // Songs start from the page's buttons, which the player's own view never sees as a click.
    internal static Task<CoreWebView2Environment> CreateEnvironment() => CoreWebView2Environment.CreateAsync(null, DataDir,
        new CoreWebView2EnvironmentOptions("--disable-direct-composition --disable-skia-graphite --autoplay-policy=no-user-gesture-required") { AreBrowserExtensionsEnabled = true });

    private async Task StartAsync()
    {
        try
        {
            string root = Path.Combine(AppContext.BaseDirectory, "web"); // the page, and the visualizer it shares with radio
            if (!File.Exists(Path.Combine(root, "music", "index.html"))) { status.Text = "Music's files are missing from this copy of STREAM."; return; }
            var environment = await CreateEnvironment();
            await player.EnsureCoreWebView2Async(environment);
            await page.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;

            var play = player.CoreWebView2;
            play.Settings.AreDevToolsEnabled = false; play.Settings.IsStatusBarEnabled = false;
            play.NewWindowRequested += (_, e) => e.Handled = true;
            play.WebMessageReceived += OnPlayerMessage;
            // A newly opened page starts at the default volume, and doesn't know of a pause made while it was opening.
            play.DOMContentLoaded += (_, _) => _ = RunAsync($"window.__stream && (window.__stream.setVolume({volume}), {(held ? "window.__stream.pause()" : "0")})");
            await play.AddScriptToExecuteOnDocumentCreatedAsync(PlayerScript);
            if (!await YouTubeWebHost.InstallAdBlockAsync(play.Profile, DataDir, http))
            {
                Problem = "The Music ad blocker couldn't be set up, so ads may play between songs. It will be tried again next time.";
                ProblemChanged?.Invoke(this, EventArgs.Empty);
            }
            if (IsDisposed) return;

            var core = page.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(Host, root, CoreWebView2HostResourceAccessKind.DenyCors);
            core.Settings.AreDevToolsEnabled = false; core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false; core.Settings.IsZoomControlEnabled = false;
            core.WebMessageReceived += OnPageMessage;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.NavigationCompleted += (_, _) => { status.Visible = false; page.Visible = true; page.BringToFront(); };
            core.ProcessFailed += (_, e) => { if (IsDisposed || e.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)) return; // the browser restarts its other processes by itself
                ready = false; SyncVisuals(); FullScreenChanged?.Invoke(this, false); page.Visible = false; status.Visible = true; status.Text = "Music stopped unexpectedly. Restart STREAM to open it again."; };
            core.Navigate($"https://{Host}/music/index.html?{ThemeQuery()}");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            status.Text = "Music needs the Microsoft Edge WebView2 Runtime, which isn't installed.\nGet it from Microsoft's WebView2 page, then open Music again.";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            status.Text = "Music couldn't start: " + ex.Message;
        }
    }

    private static string ThemeQuery()
    {
        static string Hex(Color c) => $"{c.R:x2}{c.G:x2}{c.B:x2}";
        return $"bg={Hex(Theme.Background)}&surface={Hex(Theme.Surface)}&accent={Hex(Theme.Accent)}&text={Hex(Theme.Text)}&muted={Hex(Theme.Muted)}";
    }
    /// <summary>Recolors the page after the theme changes.</summary>
    public void ApplyTheme()
    {
        BackColor = Theme.Background; status.ForeColor = Theme.Muted;
        if (ready) Post(new { type = "theme", query = ThemeQuery() });
    }

    // ---- The page ---------------------------------------------------------------------------------------
    private void OnPageMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || source.Host != Host) return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var msg = doc.RootElement;
            if (msg.ValueKind != JsonValueKind.Object || !msg.TryGetProperty("type", out var type)) return;
            string Text(string name) => msg.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
            double Number(string name) => msg.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number ? v.GetDouble() : 0;
            int n = (int)Number("n");
            switch (type.GetString())
            {
                case "ready": ready = true; SendLibrary(); break;
                case "visuals": visuals = msg.TryGetProperty("on", out var on) && on.ValueKind == JsonValueKind.True; SyncVisuals(); break;
                case "fullscreen": FullScreenChanged?.Invoke(this, msg.TryGetProperty("on", out var full) && full.ValueKind == JsonValueKind.True); break;
                case "search": _ = SearchAsync(Text("q"), n); break;
                case "radio": _ = RadioAsync(Text("id"), n); break;
                case "home": _ = HomeAsync(n); break;
                case "collection": _ = CollectionAsync(Text("id"), n); break;
                case "play": Play(Text("id")); break;
                case "pause": held = true; PlayerCall("pause()"); break;
                case "resume": held = false; PlayerCall("play()"); break;
                case "seek": PlayerCall(FormattableString.Invariant($"seek({Math.Max(0, Number("t")):0.###})")); break;
                case "volume": PlayerCall(FormattableString.Invariant($"setVolume({Math.Clamp((int)Number("v"), 0, 100)})")); break;
                case "stop": wanted = ""; player.CoreWebView2?.Navigate("about:blank"); break;
                case "save" when msg.TryGetProperty("library", out var library) && library.ValueKind == JsonValueKind.Object: SaveLibrary(library.GetRawText()); break;
            }
        }
        catch (JsonException) { }
    }

    private void SendLibrary()
    {
        string library = "null";
        try
        {
            if (File.Exists(LibraryPath))
            {
                string text = File.ReadAllText(LibraryPath);
                using var check = JsonDocument.Parse(text);
                if (check.RootElement.ValueKind == JsonValueKind.Object) library = text;
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        PostJson("{\"type\":\"init\",\"library\":" + library + "}");
    }
    private void SaveLibrary(string json)
    {
        if (json.Length > 20_000_000) return;
        try
        {
            Directory.CreateDirectory(AppData);
            File.WriteAllText(LibraryPath + ".part", json);
            File.Move(LibraryPath + ".part", LibraryPath, true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }

    private void Post(object message) => PostJson(JsonSerializer.Serialize(message));
    private void PostJson(string json)
    {
        if (IsDisposed || page.CoreWebView2 == null) return;
        try { page.CoreWebView2.PostWebMessageAsJson(json); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }

    // ---- Finding songs (see MusicCatalog) ---------------------------------------------------------------
    private async Task SearchAsync(string query, int n)
    {
        try { var found = await MusicCatalog.SearchAsync(catalog, query); Post(new { type = "results", n, found.items, found.playlists, found.albums }); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            Post(new { type = "results", n, error = "Search isn't available right now. Check the connection and try again." });
        }
    }
    private async Task HomeAsync(int n)
    {
        try { Post(new { type = "home", n, sections = await MusicCatalog.HomeAsync(catalog) }); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException)
        {
            Post(new { type = "home", n, error = "Recommendations aren't available right now. Search still works if you're connected." });
        }
    }
    private async Task CollectionAsync(string id, int n)
    {
        MusicCatalog.CollectionDetail? detail = null;
        try { detail = await MusicCatalog.CollectionAsync(catalog, id); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { }
        if (detail == null) Post(new { type = "collection", n, id, error = "This list couldn't be opened. Check the connection and try again." });
        else Post(new { type = "collection", n, id, detail.title, detail.subtitle, detail.thumb, detail.tracks });
    }
    private async Task RadioAsync(string id, int n)
    {
        if (!MusicCatalog.IsVideoId(id)) return;
        var items = new List<MusicCatalog.Track>();
        try { items = await MusicCatalog.RadioAsync(catalog, id); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException) { }
        Post(new { type = "radio", n, id, items });
    }

    // ---- The player -------------------------------------------------------------------------------------
    // Runs in the player's pages. It reports the song's position, stops at the end of each song (YouTube Music
    // would go on to a song of its own choosing; STREAM's queue decides instead) and takes play, pause, seek and
    // volume from here. An ad that still gets through is skipped to its end.
    private const string PlayerScript = """
        (() => {
          if (window.top !== window || !/(^|\.)youtube\.com$/.test(location.hostname) || window.__stream) return;
          const post = (m) => { try { chrome.webview.postMessage(m); } catch (e) {} };
          const api = () => document.getElementById('movie_player');
          const video = () => document.querySelector('video');
          const s = window.__stream = { want: new URLSearchParams(location.search).get('v') || '', seen: false, done: false, hold: false, volume: 80, loadedAt: Date.now(), reopened: false };
          const currentId = () => { try { return api().getVideoData().video_id || ''; } catch (e) { return ''; } };
          const finish = () => { if (s.done) return; s.done = true; const v = video(); if (v) v.pause(); post({ type: 'ended', id: s.want }); };
          const tick = () => {
            const v = video(), p = api();
            if (!v || !p || !s.want) return;
            if (p.classList.contains('ad-showing')) { if (isFinite(v.duration) && v.duration > 0) v.currentTime = v.duration; return; }
            if (s.done) { if (!v.paused) v.pause(); return; }
            const id = currentId();
            if (!id) return;
            if (id !== s.want) {
              if (s.seen) { finish(); return; }
              // Waiting for STREAM's song while YouTube Music has gone on to one of its own (its autoplay at the
              // end of a song): keep that one silent, and if the switch hasn't taken after a few seconds, open
              // STREAM's song directly instead of waiting for YouTube Music to give way.
              if (!v.paused) v.pause();
              if (Date.now() - s.loadedAt > 3000 && !s.reopened && new URLSearchParams(location.search).get('v') !== s.want) { s.reopened = true; location.href = 'https://music.youtube.com/watch?v=' + s.want; }
              return;
            }
            try { if (Math.abs(p.getVolume() - s.volume) > 1) p.setVolume(s.volume); if (p.isMuted()) p.unMute(); } catch (e) {}
            if (s.hold && !v.paused) v.pause();
            // Pausing a stray song above can leave this one paused when it takes over; start it unless asked not to.
            if (!s.hold && !s.seen && v.paused) v.play().catch(() => {});
            if (v.currentTime > 0) s.seen = true;
            const d = isFinite(v.duration) ? v.duration : 0;
            post({ type: 'state', id: id, time: v.currentTime, duration: d, paused: v.paused });
            if (d > 0 && s.seen && d - v.currentTime < 0.5) finish();
          };
          for (const name of ['timeupdate', 'play', 'pause', 'durationchange']) document.addEventListener(name, tick, true);
          document.addEventListener('ended', () => { if (s.seen) finish(); }, true);
          setInterval(tick, 1000);
          s.load = (id) => {
            const p = api();
            if (!p || typeof p.loadVideoById !== 'function') return false;
            s.want = id; s.seen = false; s.done = false; s.hold = false; s.loadedAt = Date.now(); s.reopened = false;
            p.loadVideoById(id);
            return true;
          };
          s.play = () => { s.hold = false; const v = video(); if (v && !s.done) v.play().catch(() => {}); };
          s.pause = () => { s.hold = true; const v = video(); if (v) v.pause(); };
          s.seek = (t) => { const v = video(); if (v && !s.done) v.currentTime = t; };
          s.setVolume = (n) => { s.volume = n; tick(); };
        })();
        """;

    private int volume = 80;
    private async void Play(string id)
    {
        if (!MusicCatalog.IsVideoId(id) || player.CoreWebView2 == null) return;
        wanted = id; held = false;
        try
        {
            // The page that is already open can change songs itself, which is quicker than opening another.
            bool changed = await player.CoreWebView2.ExecuteScriptAsync($"!!(window.__stream && window.__stream.load('{id}'))") == "true";
            if (IsDisposed || wanted != id) return;
            if (!changed) player.CoreWebView2.Navigate("https://music.youtube.com/watch?v=" + id);
        }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }
    private void PlayerCall(string call)
    {
        if (call.StartsWith("setVolume(", StringComparison.Ordinal) && int.TryParse(call[10..^1], out int v)) volume = v;
        if (player.CoreWebView2 == null) return;
        _ = RunAsync($"window.__stream && window.__stream.{call}");
    }
    private async Task RunAsync(string script)
    {
        try { await player.CoreWebView2.ExecuteScriptAsync(script); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }
    /// <summary>Pauses the song (something else in STREAM is about to play); the page's play button resumes it.</summary>
    public void PauseMedia()
    {
        // The page is told too, so that its queue doesn't go on to another song over what is about to play.
        if (ready) Post(new { type = "interrupt" });
        held = true; PlayerCall("pause()");
    }

    private void OnPlayerMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        // These come from YouTube's pages: only the expected fields are passed on, as plain values.
        if (!Uri.TryCreate(e.Source, UriKind.Absolute, out var source) || !(source.Host == "youtube.com" || source.Host.EndsWith(".youtube.com", StringComparison.Ordinal))) return;
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var msg = doc.RootElement;
            if (msg.ValueKind != JsonValueKind.Object || !msg.TryGetProperty("type", out var type) || !msg.TryGetProperty("id", out var idValue)) return;
            string id = idValue.ValueKind == JsonValueKind.String ? idValue.GetString() ?? "" : "";
            if (id != wanted || !MusicCatalog.IsVideoId(id)) return;
            double Number(string name) => msg.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.Number && double.IsFinite(v.GetDouble()) ? v.GetDouble() : 0;
            switch (type.GetString())
            {
                case "state":
                    Post(new { type = "state", id, time = Number("time"), duration = Number("duration"), paused = msg.TryGetProperty("paused", out var p) && p.ValueKind == JsonValueKind.True });
                    break;
                case "ended": Post(new { type = "ended", id }); break;
            }
        }
        catch (JsonException) { }
    }

    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); if (page.Visible) page.Focus(); }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { frameTimer.Dispose(); sound.Dispose(); page.Dispose(); player.Dispose(); http.Dispose(); catalog.Dispose(); }
        base.Dispose(disposing);
    }
}
