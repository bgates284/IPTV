namespace STREAM;

// Accessed on the UI thread. Only the download/decode runs in the background.
internal sealed class ArtworkCache : IDisposable
{
    private readonly int maxWidth;
    private readonly int maxHeight;
    private readonly int capacity;
    private readonly int maxBytes;
    public ArtworkCache(int maxWidth = 320, int maxHeight = 180, int capacity = 256, int maxBytes = 4 * 1024 * 1024) { this.maxWidth = maxWidth; this.maxHeight = maxHeight; this.capacity = Math.Max(1, capacity); this.maxBytes = maxBytes; }
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(12) };
    private readonly CancellationTokenSource lifetime = new();
    private readonly Dictionary<string, Bitmap> images = new(StringComparer.Ordinal);
    private readonly LinkedList<string> recent = new();
    private readonly HashSet<string> pending = new(StringComparer.Ordinal);
    private readonly HashSet<string> failed = new(StringComparer.Ordinal);
    private readonly Queue<string> failures = new();
    private bool disposed;
    public event Action? Changed;

    public Bitmap? Get(string url)
    {
        if (disposed || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https")) return null;
        if (images.TryGetValue(url, out var image)) { recent.Remove(url); recent.AddLast(url); return image; }
        if (pending.Count < 6 && !pending.Contains(url) && !failed.Contains(url))
        { pending.Add(url); _ = Fetch(url); }
        return null;
    }
    private async Task Fetch(string url)
    {
        Bitmap? image = null;
        try
        {
            image = await Task.Run(async () =>
            {
                using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, lifetime.Token);
                response.EnsureSuccessStatusCode();
                int limit = maxBytes;
                if (response.Content.Headers.ContentLength > limit) return null;
                using var stream = await response.Content.ReadAsStreamAsync(lifetime.Token);
                using var bytes = new MemoryStream();
                byte[] buffer = new byte[16384]; int count;
                while ((count = await stream.ReadAsync(buffer, lifetime.Token)) > 0)
                {
                    if (bytes.Length + count > limit) return null;
                    bytes.Write(buffer, 0, count);
                }
                bytes.Position = 0;
                using var original = Image.FromStream(bytes, false, true);
                if ((long)original.Width * original.Height > 16_000_000) return null;
                // Shrink large images to the cache's size; small ones keep their own resolution (never enlarged here).
                float scale = Math.Min(1f, Math.Min((float)maxWidth / original.Width, (float)maxHeight / original.Height));
                var thumbnail = new Bitmap(Math.Max(1, (int)(original.Width * scale)), Math.Max(1, (int)(original.Height * scale)));
                try
                {
                    using var graphics = Graphics.FromImage(thumbnail);
                    graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    graphics.DrawImage(original, new Rectangle(Point.Empty, thumbnail.Size));
                    return thumbnail;
                }
                catch { thumbnail.Dispose(); throw; }
            });
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or ArgumentException or OutOfMemoryException or IOException or System.Runtime.InteropServices.ExternalException or NotSupportedException or ObjectDisposedException)
        { /* Missing, unsupported, or invalid artwork keeps the initials fallback. */ }
        pending.Remove(url);
        if (disposed) { image?.Dispose(); if (pending.Count == 0) lifetime.Dispose(); return; }
        if (image == null)
        {
            failed.Add(url); failures.Enqueue(url);
            if (failures.Count > 1024) failed.Remove(failures.Dequeue());
        }
        else
        {
            if (images.Count >= capacity)
            {
                string oldest = recent.First!.Value; recent.RemoveFirst();
                images[oldest].Dispose(); images.Remove(oldest);
            }
            images.Add(url, image); recent.AddLast(url);
        }
        Changed?.Invoke();
    }
    public void Dispose()
    {
        disposed = true; lifetime.Cancel(); http.Dispose();
        foreach (var image in images.Values) image.Dispose();
        images.Clear(); recent.Clear();
        if (pending.Count == 0) lifetime.Dispose();
        // Requests may still be unwinding; they dispose their results after observing disposed.
    }
}
