using System.Globalization;
using System.Text;
using NAudio.CoreAudioApi;
using NAudio.Wave;

namespace STREAM;

/// <summary>
/// Listens to what the speakers play (Windows loopback capture) and measures it the way Web Audio's analyser does,
/// for the visuals in radio and Music. Because it hears the speakers, other sounds from the PC move the visuals too.
/// </summary>
internal sealed class SoundListener : IDisposable
{
    private const int Fft = 2048, Bins = Fft / 2, WaveOut = 1024;
    private readonly float[] ring = new float[Fft], window = new float[Fft], smooth = new float[Bins], re = new float[Fft], im = new float[Fft];
    private readonly object ringLock = new();
    private int ringPos;
    private long lastData;
    private WasapiLoopbackCapture? capture;

    public SoundListener()
    {
        // Blackman window, as Web Audio's AnalyserNode uses.
        for (int i = 0; i < Fft; i++) window[i] = (float)(0.42 - 0.5 * Math.Cos(2 * Math.PI * i / Fft) + 0.08 * Math.Cos(4 * Math.PI * i / Fft));
    }

    /// <summary>Starts listening; without a playback device there is nothing to hear and <see cref="Frame"/> stays null.</summary>
    public void Start()
    {
        if (capture != null) return;
        try
        {
            capture = new WasapiLoopbackCapture();
            capture.DataAvailable += OnAudio;
            capture.StartRecording();
        }
        catch (Exception ex) when (ex is System.Runtime.InteropServices.COMException or InvalidOperationException)
        {
            capture?.Dispose(); capture = null;
        }
    }
    public void Stop()
    {
        if (capture == null) return;
        var c = capture; capture = null;
        c.DataAvailable -= OnAudio;
        try { c.StopRecording(); } catch (InvalidOperationException) { }
        c.Dispose();
    }
    public void Dispose() => Stop();

    // Mixes each block the speakers play down to mono and keeps the latest 2,048 samples.
    private void OnAudio(object? sender, WaveInEventArgs e)
    {
        var format = (sender as WasapiLoopbackCapture)?.WaveFormat; if (format == null) return;
        int channels = Math.Max(1, format.Channels), bytesPer = format.BitsPerSample / 8, frame = bytesPer * channels;
        bool isFloat = format.Encoding == WaveFormatEncoding.IeeeFloat || (format.Encoding == WaveFormatEncoding.Extensible && format.BitsPerSample == 32);
        lock (ringLock)
        {
            lastData = Environment.TickCount64;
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

    /// <summary>The visuals page's "frame" message for this moment; null while not listening.</summary>
    // One analyser frame: windowed FFT, smoothed magnitudes in decibels mapped to 0-255 between -100 and -30 dB
    // (Web Audio's defaults), plus the newest stretch of the waveform.
    public string? Frame()
    {
        if (capture == null) return null;
        // While nothing plays Windows sends nothing at all; that is silence, not the last sound held.
        lock (ringLock) if (Environment.TickCount64 - lastData > 150) Array.Clear(ring);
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
        return sb.ToString();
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
}
