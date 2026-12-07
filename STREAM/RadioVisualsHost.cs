using System.Globalization;
using System.Text;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace STREAM;

/// <summary>
/// Music visuals for radio, shown where the station card would be. The drawing is the web app's own visualizer
/// (web/visuals/index.html in WebView2), so both apps look the same. VLC keeps playing the station as usual;
/// this listens to what the speakers play (Windows loopback capture), measures it the way Web Audio's analyser
/// does and sends the page about 30 frames a second. Because it hears the speakers, other sounds from the PC
/// move the visuals too.
/// </summary>
internal sealed class RadioVisualsHost : Control
{
    private const string Host = "visuals.stream.local";
    private const int Fft = 2048, Bins = Fft / 2, WaveOut = 1024;
    private readonly WebView2 web = new() { Dock = DockStyle.Fill, DefaultBackgroundColor = Color.FromArgb(5, 6, 14) };
    private readonly Label status = new() { Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleCenter, ForeColor = Theme.Muted, BackColor = Color.FromArgb(5, 6, 14), Font = new Font("Segoe UI", 12), Text = "Starting visuals…" };
    private readonly System.Windows.Forms.Timer frameTimer = new() { Interval = 33 };
    private readonly float[] ring = new float[Fft], window = new float[Fft], smooth = new float[Bins], re = new float[Fft], im = new float[Fft];
    private readonly object ringLock = new();
    private int ringPos;
    private WasapiLoopbackCapture? capture;
    private bool ready, starting;
    private string style = "off", stationJson = "";

    /// <summary>Double-click in the visuals (full screen), or Esc / F11 pressed while they have the focus.</summary>
    public event Action<string>? KeyRequested;

    public RadioVisualsHost()
    {
        BackColor = Color.FromArgb(5, 6, 14); Visible = false;
        web.Visible = false; Controls.Add(web); Controls.Add(status);
        // Blackman window, as Web Audio's AnalyserNode uses.
        for (int i = 0; i < Fft; i++) window[i] = (float)(0.42 - 0.5 * Math.Cos(2 * Math.PI * i / Fft) + 0.08 * Math.Cos(4 * Math.PI * i / Fft));
        frameTimer.Tick += (_, _) => SendFrame();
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
        if (capture == null)
        {
            try
            {
                capture = new WasapiLoopbackCapture();
                capture.DataAvailable += OnAudio;
                capture.RecordingStopped += (_, _) => { };
                capture.StartRecording();
            }
            catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or InvalidOperationException)
            {
                // No playback device to listen to: the page keeps drawing on its own.
                capture?.Dispose(); capture = null;
            }
        }
        frameTimer.Start();
    }

    private void StopListening()
    {
        frameTimer.Stop();
        if (capture == null) return;
        var c = capture; capture = null;
        c.DataAvailable -= OnAudio;
        try { c.StopRecording(); } catch (InvalidOperationException) { }
        c.Dispose();
    }

    // Mixes each block the speakers play down to mono and keeps the latest 2,048 samples.
    private void OnAudio(object? sender, WaveInEventArgs e)
    {
        var format = (sender as WasapiLoopbackCapture)?.WaveFormat; if (format == null) return;
        int channels = Math.Max(1, format.Channels), bytesPer = format.BitsPerSample / 8, frame = bytesPer * channels;
        bool isFloat = format.Encoding == WaveFormatEncoding.IeeeFloat || (format.Encoding == WaveFormatEncoding.Extensible && format.BitsPerSample == 32);
        lock (ringLock)
        {
            for (int i = 0; i + frame <= e.BytesRecorded; i += frame)
            {
                float sum = 0;
                for (int c = 0; c < channels; c++)
                {
                    int o = i + c * bytesPer;
                    sum += isFloat ? BitConverter.ToSingle(e.Buffer, o) : bytesPer == 2 ? BitConverter.ToInt16(e.Buffer, o) / 32768f : 0;
                }
                ring[ringPos] = sum / channels; ringPos = (ringPos + 1) % Fft;
            }
        }
    }

    // One analyser frame: windowed FFT, smoothed magnitudes in decibels mapped to 0-255 between -100 and -30 dB
    // (Web Audio's defaults), plus the newest stretch of the waveform.
    private void SendFrame()
    {
        if (!ready || capture == null) return;
        lock (ringLock) for (int i = 0; i < Fft; i++) { re[i] = ring[(ringPos + i) % Fft] * window[i]; im[i] = 0; }
        var sb = new StringBuilder(14000);
        sb.Append("{\"type\":\"frame\",\"f\":[");
        Transform(re, im);
        for (int k = 0; k < Bins; k++)
        {
            float mag = MathF.Sqrt(re[k] * re[k] + im[k] * im[k]) / Fft;
            smooth[k] = 0.78f * smooth[k] + 0.22f * mag;
            double db = 20 * Math.Log10(Math.Max(smooth[k], 1e-12));
            int v = (int)Math.Clamp(255 * (db + 100) / 70, 0, 255);
            if (k > 0) sb.Append(','); sb.Append(v);
        }
        sb.Append("],\"w\":[");
        lock (ringLock)
            for (int i = 0; i < WaveOut; i++)
            {
                if (i > 0) sb.Append(',');
                sb.Append(ring[(ringPos - WaveOut + i + Fft) % Fft].ToString("0.###", CultureInfo.InvariantCulture));
            }
        sb.Append("]}");
        Post(sb.ToString());
    }

    // In-place radix-2 FFT.
    private static void Transform(float[] re, float[] im)
    {
        int n = re.Length;
        for (int i = 1, j = 0; i < n; i++)
        {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { (re[i], re[j]) = (re[j], re[i]); (im[i], im[j]) = (im[j], im[i]); }
        }
        for (int len = 2; len <= n; len <<= 1)
        {
            double ang = -2 * Math.PI / len; float wr = (float)Math.Cos(ang), wi = (float)Math.Sin(ang);
            for (int i = 0; i < n; i += len)
            {
                float cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++)
                {
                    int a = i + k, b = a + len / 2;
                    float tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
                    float nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
                }
            }
        }
    }

    private void Post(string json) { try { web.CoreWebView2?.PostWebMessageAsJson(json); } catch (InvalidOperationException) { } }
    private static string Json(string s) => System.Text.Json.JsonSerializer.Serialize(s);

    protected override void Dispose(bool disposing)
    {
        if (disposing) { StopListening(); frameTimer.Dispose(); web.Dispose(); status.Dispose(); }
        base.Dispose(disposing);
    }
}
