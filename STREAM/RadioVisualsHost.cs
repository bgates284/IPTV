using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace STREAM;

/// <summary>
/// Music visuals for radio, shown where the station card would be. The drawing is the web app's own visualizer
/// (web/visuals/index.html in WebView2), so both apps look the same. VLC keeps playing the station as usual;
/// this listens to what the speakers play (<see cref="SoundListener"/>) and sends the page about 30 frames a second.
/// </summary>
internal sealed class RadioVisualsHost : Control
{
    private const string Host = "visuals.stream.local";
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(5, 6, 14) };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Theme.Muted, BackColor = Color.FromArgb(5, 6, 14), Font = new Font("Segoe UI", 12), Text = "Starting visuals…" };
    private readonly System.Windows.Forms.Timer frameTimer = new() { Interval = 33 };
    private readonly SoundListener sound = new();
    private bool ready, starting;
    private string style = "off", stationJson = "";

    /// <summary>Double-click in the visuals (full screen), or Esc / F11 pressed while they have the focus.</summary>
    public event Action<string>? KeyRequested;

    public RadioVisualsHost()
    {
        BackColor = Color.FromArgb(5, 6, 14); Visible = false;
        web.Visible = false; Controls.Add(web); Controls.Add(status);
        frameTimer.Tick += (_, _) => { if (ready && sound.Frame() is { } frame) Post(frame); };
        VisibleChanged += (_, _) => { if (Visible) Start(); else StopListening(); };
    }

    public void SetStyle(string name) { style = name; if (ready) Post($"{{\"type\":\"style\",\"style\":{Json(style)}}}"); }

    public void ShowStation(ChannelItem station)
    {
        stationJson = $"{{\"type\":\"station\",\"name\":{Json(station.Name)},\"meta\":{Json("LIVE RADIO  ·  " + station.CardSubtitle)},\"logo\":{Json(station.ArtworkUrl.StartsWith("http", StringComparison.OrdinalIgnoreCase) ? station.ArtworkUrl : "")}}}";
        if (ready) Post(stationJson);
    }

    private async void Start()
    {
        if (!ready && !starting)
        {
            starting = true;
            try
            {
                string root = Path.Combine(AppContext.BaseDirectory, "web");
                if (!File.Exists(Path.Combine(root, "visuals", "index.html"))) { status.Text = "The visuals' files are missing from this copy of STREAM."; return; }
                await web.EnsureCoreWebView2Async(await WebGameHost.SharedEnvironment());
                if (IsDisposed) return;
                var core = web.CoreWebView2;
                core.SetVirtualHostNameToFolderMapping(Host, root, CoreWebView2HostResourceAccessKind.DenyCors);
                core.Settings.AreDevToolsEnabled = false; core.Settings.AreDefaultContextMenusEnabled = false;
                core.Settings.IsStatusBarEnabled = false; core.Settings.IsZoomControlEnabled = false; core.Settings.AreBrowserAcceleratorKeysEnabled = false;
                core.NewWindowRequested += (_, e) => e.Handled = true;
                core.WebMessageReceived += OnMessage;
                var a = Theme.Accent;
                core.Navigate($"https://{Host}/visuals/index.html?accent={a.R:x2}{a.G:x2}{a.B:x2}");
            }
            catch (WebView2RuntimeNotFoundException) { status.Text = "Visuals need the Microsoft Edge WebView2 Runtime, which isn't installed."; return; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or InvalidOperationException or System.Runtime.InteropServices.COMException)
            { status.Text = "The visuals couldn't start: " + ex.Message; return; }
            finally { starting = false; }
        }
        StartListening();
    }

    private void OnMessage(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        string json = e.WebMessageAsJson;
        if (json.Contains("\"ready\""))
        {
            ready = true; status.Visible = false; web.Visible = true;
            SetStyle(style); if (stationJson.Length > 0) Post(stationJson);
            if (Visible) StartListening();
        }
        else if (json.Contains("\"toggle\"")) KeyRequested?.Invoke("toggle");
        else if (json.Contains("\"Escape\"")) KeyRequested?.Invoke("Escape");
        else if (json.Contains("\"F11\"")) KeyRequested?.Invoke("F11");
    }

    private void StartListening()
    {
        if (!ready || !Visible) return;
        sound.Start(); frameTimer.Start();
    }
    private void StopListening() { frameTimer.Stop(); sound.Stop(); }

    private void Post(string json) { try { web.CoreWebView2?.PostWebMessageAsJson(json); } catch (InvalidOperationException) { } }
    private static string Json(string s) => System.Text.Json.JsonSerializer.Serialize(s);

    protected override void Dispose(bool disposing)
    {
        if (disposing) { StopListening(); frameTimer.Dispose(); web.Dispose(); status.Dispose(); }
        base.Dispose(disposing);
    }
}
