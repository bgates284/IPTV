using System.Text.Json;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace STREAM;

/// <summary>
/// Hosts a game that is a web page of its own (Still Life, in 3D with three.js) in WebView2. The page is the same
/// one STREAM.Web serves; its files ship in the app's games folder and are served from a private host name.
/// The page talks back by message: "back" (Esc), "score" (a finished game) and "ready".
/// </summary>
internal sealed class WebGameHost : Control
{
    private const string Host = "games.stream.local";
    private static Task<CoreWebView2Environment>? environment;
    /// <summary>One browser profile for all of the app's web pages (games and radio visuals), kept with its other data.</summary>
    /// <remarks>
    /// DirectComposition is off: when the window fills a monitor (maximized), Windows can present Chromium's
    /// DirectComposition layers straight to the display, and on some GPUs part of the page then shows as a
    /// black band until something covers the window (a screenshot overlay, for instance) and forces normal
    /// composition. Plain composition avoids that at no visible cost for these pages. Chromium's newer Graphite renderer is
    /// off with it (in the Music and YouTube browsers too): together, resizing the window crashed the graphics process.
    /// </remarks>
    internal static Task<CoreWebView2Environment> SharedEnvironment() =>
        environment ??= CoreWebView2Environment.CreateAsync(null,
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "WebView2"),
            // Sound may start without a click: a game opened with a controller never gets one. The PSP emulator works on
            // several processor cores at once, which takes memory they share.
            new CoreWebView2EnvironmentOptions("--disable-direct-composition --disable-skia-graphite --autoplay-policy=no-user-gesture-required --enable-features=SharedArrayBuffer"));
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Theme.Background };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 12), Text = "Starting the game…" };
    private readonly string title, page;

    /// <summary>The page asked to leave (Esc in the game).</summary>
    public event EventHandler? BackRequested;
    /// <summary>The page asked to fill the screen (true) or to leave it (false).</summary>
    public event EventHandler<bool>? FullScreenRequested;
    private const string RomHost = "roms.stream.local";
    /// <summary>The Nintendo page: it is given the PC's console games, and handles Start + Select (saving first) itself.</summary>
    public bool PlaysRoms => system != null;
    private readonly string? system;
    // The app reads the controllers itself and sends them to the page every frame (see games/shared/pads.js):
    // the browser inside the app only notices a controller once a button is pressed while the page has focus,
    // which loses the press that should start the game.
    private readonly System.Windows.Forms.Timer padTimer = new() { Interval = 16 };
    private string lastPads = "";
    private DateTime lastPadsSent;

    /// <param name="system">For the Nintendo page, the console (<see cref="RomLibrary.Nes"/> or <see cref="RomLibrary.Snes"/>), or <see cref="RomLibrary.All"/> to choose one there.</param>
    /// <param name="page">Path of the page under the app's games folder, e.g. "still-life/index.html".</param>
    public WebGameHost(string title, string page, string? system = null)
    {
        this.title = title; this.page = page; this.system = system;
        BackColor = Theme.Background; TabStop = true;
        web.Visible = false;
        Controls.Add(web); Controls.Add(status);
        HandleCreated += async (_, _) => await StartAsync();
    }

    private async Task StartAsync()
    {
        try
        {
            string root = Path.Combine(AppContext.BaseDirectory, "games");
            if (!File.Exists(Path.Combine(root, page.Replace('/', Path.DirectorySeparatorChar)))) { status.Text = "The game's files are missing from this copy of STREAM."; return; }
            var environment = await SharedEnvironment();
            await web.EnsureCoreWebView2Async(environment);
            if (IsDisposed) return;
            var core = web.CoreWebView2;
            core.SetVirtualHostNameToFolderMapping(Host, root, CoreWebView2HostResourceAccessKind.DenyCors);
            core.Settings.AreDevToolsEnabled = false; core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false; core.Settings.IsZoomControlEnabled = false; core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            if (PlaysRoms && Directory.Exists(RomLibrary.Folder)) core.SetVirtualHostNameToFolderMapping(RomHost, RomLibrary.Folder, CoreWebView2HostResourceAccessKind.Allow);
            core.WebMessageReceived += OnMessage;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.NavigationCompleted += (_, _) => { status.Visible = false; web.Visible = true; web.Focus(); padTimer.Start(); };
            padTimer.Tick += (_, _) => { SendPads(); if (PlaysRoms) WatchSight(); };
            // Only the page's own process (or the whole browser) ending stops the game. On some PCs resizing the window ends
            // the graphics process, which the browser starts again by itself; the games then carry on.
            core.ProcessFailed += (_, e) => { if (IsDisposed || e.ProcessFailedKind is not (CoreWebView2ProcessFailedKind.BrowserProcessExited or CoreWebView2ProcessFailedKind.RenderProcessExited)) return; web.Visible = false; status.Visible = true; status.Text = "The game stopped unexpectedly. Go back to Games and open it again."; };
            var a = Theme.Accent;
            core.Navigate($"https://{Host}/{page}?accent={a.R:x2}{a.G:x2}{a.B:x2}&best={GameScores.Best(title)}{(PlaysRoms ? "&system=" + system : "")}");
        }
        catch (WebView2RuntimeNotFoundException)
        {
            status.Text = "This game needs the Microsoft Edge WebView2 Runtime, which isn't installed. Get it from Microsoft's WebView2 page, then try again.";
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or System.Runtime.InteropServices.COMException)
        {
            status.Text = "The game couldn't start: " + ex.Message;
        }
    }

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var msg = doc.RootElement;
            if (msg.ValueKind != JsonValueKind.Object || !msg.TryGetProperty("type", out var type)) return;
            switch (type.GetString())
            {
                case "back": BackRequested?.Invoke(this, EventArgs.Empty); break;
                case "fullscreen": FullScreenRequested?.Invoke(this, msg.TryGetProperty("on", out var on) && on.ValueKind == JsonValueKind.True); break;
                case "library" when PlaysRoms: SendLibrary(msg.TryGetProperty("system", out var which) ? which.GetString() ?? system! : system!); break;
                case "score" when msg.TryGetProperty("score", out var s) && s.TryGetInt32(out int score): GameScores.Submit(title, score); break;
            }
        }
        catch (JsonException) { }
    }

    // Nintendo saves and pauses when its section or the window goes out of sight; the browser isn't told of either.
    private bool inSight = true;
    private void WatchSight()
    {
        bool sight = Visible && FindForm() is { WindowState: not FormWindowState.Minimized };
        if (sight == inSight) return;
        inSight = sight; if (!sight) Tell("away");
    }
    /// <summary>Asks the Nintendo page to save and then ask to leave (<see cref="BackRequested"/>).</summary>
    public void SaveAndLeave() => Tell("leave");
    private void Tell(string type)
    {
        try { web.CoreWebView2?.PostWebMessageAsJson(JsonSerializer.Serialize(new { type })); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }

    // A console's games, or for "all" the consoles there are games for.
    private async void SendLibrary(string wanted)
    {
        string json = await Task.Run(() => wanted == RomLibrary.All
            ? JsonSerializer.Serialize(new { type = "library", @base = $"https://{RomHost}/", consoles = RomLibrary.Shelves().Select(s => new { id = s.Id, count = s.Count, art = s.Art }) })
            : JsonSerializer.Serialize(new { type = "library", @base = $"https://{RomHost}/", games = RomLibrary.List(wanted).Select(g => new { file = g.File, id = g.Id, name = g.Name, art = g.Art, group = g.Group }) }));
        if (IsDisposed || web.CoreWebView2 == null) return;
        try { web.CoreWebView2.PostWebMessageAsJson(json); }
        catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }

    // Each controller in the browser's "standard" layout: 17 buttons (A B X Y, L1 R1, L2 R2, Select Start, the
    // stick clicks, the D-pad, Home) and four stick axes. Nothing is sent while another program is in front, and an
    // unchanged state is only repeated a few times a second (so the page knows the app is still sending).
    private void SendPads()
    {
        var core = web.CoreWebView2;
        if (core == null || IsDisposed || !Visible || FindForm() is not { } form || Form.ActiveForm != form) return;
        var sb = new System.Text.StringBuilder("{\"type\":\"pads\",\"pads\":[");
        int count = GamePads.Count;
        for (int i = 0; i < count; i++)
        {
            if (GamePads.ReadState(i) is not { } s) continue;
            if (sb[^1] != '[') sb.Append(',');
            var b = s.Buttons;
            bool[] on =
            {
                b.HasFlag(Pad.A), b.HasFlag(Pad.B), b.HasFlag(Pad.X), b.HasFlag(Pad.Y), b.HasFlag(Pad.L1), b.HasFlag(Pad.R1),
                s.LeftTrigger > 0.5f, s.RightTrigger > 0.5f, b.HasFlag(Pad.Select), b.HasFlag(Pad.Start), b.HasFlag(Pad.L3), b.HasFlag(Pad.R3),
                b.HasFlag(Pad.Up), b.HasFlag(Pad.Down), b.HasFlag(Pad.Left), b.HasFlag(Pad.Right), false,
            };
            sb.Append("{\"buttons\":[").Append(string.Join(",", on.Select(x => x ? "1" : "0"))).Append("],\"axes\":[");
            sb.Append(string.Join(",", new[] { s.LeftX, s.LeftY, s.RightX, s.RightY }.Select(v => Math.Round(v, 3).ToString(System.Globalization.CultureInfo.InvariantCulture))));
            sb.Append("],\"triggers\":[").Append(Math.Round(s.LeftTrigger, 3).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(',')
              .Append(Math.Round(s.RightTrigger, 3).ToString(System.Globalization.CultureInfo.InvariantCulture)).Append(']');
            if (s.C is { } c) sb.Append(",\"c\":[").Append(string.Join(",", c.Select(x => x ? "1" : "0"))).Append(']');
            sb.Append('}');
        }
        string json = sb.Append("]}").ToString();
        if (json == lastPads && DateTime.UtcNow - lastPadsSent < TimeSpan.FromMilliseconds(200)) return;
        lastPads = json; lastPadsSent = DateTime.UtcNow;
        try { core.PostWebMessageAsJson(json); } catch (Exception ex) when (ex is InvalidOperationException or System.Runtime.InteropServices.COMException) { }
    }

    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); if (web.Visible) web.Focus(); }
    protected override void Dispose(bool disposing) { if (disposing) { padTimer.Dispose(); web.Dispose(); } base.Dispose(disposing); }
}
