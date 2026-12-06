using System.Text.Json;

namespace STREAM;

// Worldwide internet radio from Radio Browser (https://www.radio-browser.info): a free, open, community-run
// directory of public station streams. No account or key. Its API asks clients to send a descriptive
// User-Agent, spread load across its mirror servers, and report plays via the click endpoint.
internal sealed class RadioDirectory : IDisposable
{
    private static readonly string[] FallbackServers = { "de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info" };
    private const string StationFilter = "hidebroken=true&order=clickcount&reverse=true";
    private readonly HttpClient http;
    private readonly string cacheFolder;
    private string? server;

    public RadioDirectory(string cacheFolder, HttpMessageHandler? handler = null)
    {
        this.cacheFolder = cacheFolder;
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.Timeout = TimeSpan.FromSeconds(20);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
    }

    /// <summary>The most-played working stations worldwide, cached for a day.</summary>
    public async Task<List<ChannelItem>> Popular(CancellationToken token)
    {
        string path = Path.Combine(cacheFolder, "radio-popular.json");
        string? cached = null;
        try { if (File.Exists(path)) cached = await File.ReadAllTextAsync(path, token); }
        catch (IOException) { } catch (UnauthorizedAccessException) { }
        if (cached != null && File.GetLastWriteTimeUtc(path) > DateTime.UtcNow.AddDays(-1)) return Parse(cached);
        try
        {
            string json = await Get($"json/stations/search?{StationFilter}&limit=2500", token);
            try { Directory.CreateDirectory(cacheFolder); await File.WriteAllTextAsync(path, json, CancellationToken.None); }
            catch (IOException) { } catch (UnauthorizedAccessException) { }
            return Parse(json);
        }
        catch (HttpRequestException) when (cached != null) { return Parse(cached); }
        catch (OperationCanceledException) when (cached != null && !token.IsCancellationRequested) { return Parse(cached); }
    }

    /// <summary>Searches every station by name and by genre tag (e.g. "jazz", "bbc").</summary>
    public async Task<List<ChannelItem>> Search(string text, CancellationToken token)
    {
        string query = Uri.EscapeDataString(text.Trim());
        var byName = Parse(await Get($"json/stations/search?name={query}&{StationFilter}&limit=250", token));
        var byTag = Parse(await Get($"json/stations/search?tag={query}&{StationFilter}&limit=250", token));
        var seen = new HashSet<string>(StringComparer.Ordinal);
        return byName.Concat(byTag).Where(s => seen.Add(s.Url)).ToList();
    }

    /// <summary>Reports a play, as the directory asks; failures are ignored.</summary>
    public void CountClick(string stationId)
    {
        if (stationId.Length == 0) return;
        _ = Task.Run(async () => { try { await Get("json/url/" + Uri.EscapeDataString(stationId), CancellationToken.None); } catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException) { } });
    }

    private async Task<string> Get(string path, CancellationToken token)
    {
        for (int attempt = 0; ; attempt++)
        {
            string host = server ??= await PickServer(token);
            try { return await http.GetStringAsync($"https://{host}/{path}", token); }
            catch (Exception ex) when (attempt == 0 && (ex is HttpRequestException || (ex is OperationCanceledException && !token.IsCancellationRequested)))
            { server = FallbackServers.Where(s => s != host).OrderBy(_ => Random.Shared.Next()).First(); }
        }
    }

    private async Task<string> PickServer(CancellationToken token)
    {
        try
        {
            using var doc = JsonDocument.Parse(await http.GetStringAsync("https://all.api.radio-browser.info/json/servers", token));
            var names = doc.RootElement.EnumerateArray().Select(s => s.TryGetProperty("name", out var n) ? n.GetString() ?? "" : "")
                .Where(n => n.EndsWith(".api.radio-browser.info", StringComparison.OrdinalIgnoreCase)).Distinct().ToList();
            if (names.Count > 0) return names[Random.Shared.Next(names.Count)];
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException || (ex is OperationCanceledException && !token.IsCancellationRequested)) { }
        return FallbackServers[Random.Shared.Next(FallbackServers.Length)];
    }

    internal static List<ChannelItem> Parse(string json)
    {
        using var doc = JsonDocument.Parse(json);
        var stations = new List<ChannelItem>(); var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (var s in doc.RootElement.EnumerateArray())
        {
            string url = Text(s, "url_resolved") is { Length: > 0 } resolved ? resolved : Text(s, "url");
            if (!IsWeb(url) || !seen.Add(url)) continue;
            string favicon = Text(s, "favicon");
            stations.Add(new ChannelItem
            {
                Kind = "Radio", Url = url, StationId = Text(s, "stationuuid"),
                Name = Text(s, "name") is { Length: > 0 } name ? name.Trim() : "Unnamed station",
                ArtworkUrl = IsWeb(favicon) ? favicon : "",
                Group = Text(s, "country") is { Length: > 0 } country ? country.Trim() : "Worldwide",
                SourceGroup = Text(s, "tags")
            });
        }
        return stations;
    }

    // Favorite stations are kept locally so they stay listed even when not among the popular or searched ones.
    private sealed record SavedStation(string Name, string Url, string ArtworkUrl, string Country, string Tags, string StationId);
    private string FavoritesPath => Path.Combine(cacheFolder, "radio-favorites.json");
    public List<ChannelItem> LoadFavorites()
    {
        try
        {
            if (!File.Exists(FavoritesPath)) return new();
            return (JsonSerializer.Deserialize<List<SavedStation>>(File.ReadAllText(FavoritesPath)) ?? new())
                .Where(s => IsWeb(s.Url)).Select(s => new ChannelItem { Kind = "Radio", Name = s.Name, Url = s.Url, ArtworkUrl = s.ArtworkUrl, Group = s.Country, SourceGroup = s.Tags, StationId = s.StationId, Favorite = true }).ToList();
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return new(); }
    }
    public bool SaveFavorites(IEnumerable<ChannelItem> stations)
    {
        try
        {
            Directory.CreateDirectory(cacheFolder);
            File.WriteAllText(FavoritesPath, JsonSerializer.Serialize(stations.Select(s => new SavedStation(s.Name, s.Url, s.ArtworkUrl, s.Group, s.SourceGroup, s.StationId)).ToList()));
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }

    private static bool IsWeb(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri) && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
    private static string Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    public void Dispose() => http.Dispose();
}
