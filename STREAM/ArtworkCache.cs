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
    // Addresses that gave nothing usable, and when to try them again.
    private readonly Dictionary<string, DateTime> failed = new(StringComparer.Ordinal);
    private readonly Queue<string> failures = new();
    private static readonly TimeSpan RetryAfter = TimeSpan.FromMinutes(5);
    // Image servers sometimes answer with one stand-in poster for every film they have no artwork for yet. The same
    // tall picture arriving for several different addresses is taken for one: those cards keep their initials and
    // try again later. (Only tall images count, so channels that share a logo are not affected.)
    private const int StandInAfter = 3;
    private readonly Dictionary<string, string> contentOf = new(StringComparer.Ordinal); // address -> picture hash
    private readonly Dictionary<string, HashSet<string>> addressesOf = new(StringComparer.Ordinal); // picture hash -> addresses
    private readonly HashSet<string> standIns = new(StringComparer.Ordinal);
    private bool disposed;
    public event Action? Changed;

    public Bitmap? Get(string url)
    {
        if (disposed || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https")) return null;
        if (images.TryGetValue(url, out var image)) { recent.Remove(url); recent.AddLast(url); return image; }
        if (failed.TryGetValue(url, out var retry)) { if (DateTime.UtcNow < retry) return null; failed.Remove(url); }
        if (pending.Count < 6 && !pending.Contains(url))
        { pending.Add(url); _ = Fetch(url); }
        return null;
    }
    /// <summary>Lets addresses that failed be tried again now rather than after the usual wait.</summary>
    public void RetryFailed() { failed.Clear(); failures.Clear(); }
    private async Task Fetch(string url)
    {
        Bitmap? image = null; string? hash = null;
        try
        {
            (image, hash) = await Task.Run<(Bitmap?, string?)>(async () =>
            {
                using var response = await http.GetAsync(url, HttpCompletionOption.ResponseHeadersRead, lifetime.Token);
                response.EnsureSuccessStatusCode();
                int limit = maxBytes;
                if (response.Content.Headers.ContentLength > limit) return (null, null);
                using var stream = await response.Content.ReadAsStreamAsync(lifetime.Token);
                using var bytes = new MemoryStream();
                byte[] buffer = new byte[16384]; int count;
                while ((count = await stream.ReadAsync(buffer, lifetime.Token)) > 0)
                {
                    if (bytes.Length + count > limit) return (null, null);
                    bytes.Write(buffer, 0, count);
                }
                bytes.Position = 0;
                using var original = Image.FromStream(bytes, false, true);
                if ((long)original.Width * original.Height > 16_000_000) return (null, null);
                // Posters (taller than wide) are fingerprinted so a stand-in served for many films can be recognised.
                string? fingerprint = original.Height > original.Width * 1.2 ? Convert.ToHexString(System.Security.Cryptography.SHA1.HashData(bytes.GetBuffer().AsSpan(0, (int)bytes.Length))) : null;
                // Shrink large images to the cache's size; small ones keep their own resolution (never enlarged here).
                float scale = Math.Min(1f, Math.Min((float)maxWidth / original.Width, (float)maxHeight / original.Height));
                var thumbnail = new Bitmap(Math.Max(1, (int)(original.Width * scale)), Math.Max(1, (int)(original.Height * scale)));
                try
                {
                    using var graphics = Graphics.FromImage(thumbnail);
                    graphics.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                    graphics.DrawImage(original, new Rectangle(Point.Empty, thumbnail.Size));
                    return (thumbnail, fingerprint);
                }
                catch { thumbnail.Dispose(); throw; }
            });
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException or ArgumentException or OutOfMemoryException or IOException or System.Runtime.InteropServices.ExternalException or NotSupportedException or ObjectDisposedException)
        { /* Missing, unsupported, or invalid artwork keeps the initials fallback. */ }
        pending.Remove(url);
        if (disposed) { image?.Dispose(); if (pending.Count == 0) lifetime.Dispose(); return; }
        if (image != null && hash != null && IsStandIn(url, hash)) { image.Dispose(); image = null; }
        if (image == null) Fail(url);
        else
        {
            if (images.Count >= capacity)
            {
                string oldest = recent.First!.Value; recent.RemoveFirst();
                images[oldest].Dispose(); images.Remove(oldest);
            }
            images[url] = image; recent.AddLast(url);
        }
        Changed?.Invoke();
    }
    private void Fail(string url)
    {
        if (!failed.ContainsKey(url)) failures.Enqueue(url);
        failed[url] = DateTime.UtcNow + RetryAfter;
        while (failures.Count > 1024) failed.Remove(failures.Dequeue());
    }
    // Records which picture an address gave. Once the same picture has come from enough different addresses it is a
    // stand-in: every address showing it is dropped (to be tried again later) and so is this one.
    private bool IsStandIn(string url, string hash)
    {
        if (contentOf.Count > 20000) { contentOf.Clear(); addressesOf.Clear(); } // known stand-ins are kept
        if (contentOf.TryGetValue(url, out var before) && before != hash && addressesOf.TryGetValue(before, out var old)) old.Remove(url);
        contentOf[url] = hash;
        if (!addressesOf.TryGetValue(hash, out var addresses)) addressesOf[hash] = addresses = new(StringComparer.Ordinal);
        addresses.Add(url);
        if (addresses.Count >= StandInAfter) standIns.Add(hash);
        if (!standIns.Contains(hash)) return false;
        foreach (string other in addresses)
        {
            if (other == url || !images.Remove(other, out var shown)) continue;
            shown.Dispose(); recent.Remove(other); Fail(other);
        }
        return true;
    }
    public void Dispose()
    {
        disposed = true; lifetime.Cancel(); http.Dispose();
        foreach (var image in images.Values) image.Dispose();
        images.Clear(); recent.Clear(); contentOf.Clear(); addressesOf.Clear();
        if (pending.Count == 0) lifetime.Dispose();
        // Requests may still be unwinding; they dispose their results after observing disposed.
    }
}
