using System.Text.Json;

namespace STREAM;

/// <summary>
/// Wide backdrop images from TMDb for the banner on movie (and, when TVmaze has none, series) pages. Needs the
/// user's free TMDb key: either the short "API key" or the long "API read access token". Answers, including
/// "no image", are cached so each title is asked about once.
/// </summary>
internal sealed class TmdbImages : IDisposable
{
    private readonly HttpClient http;
    private readonly Func<string> key;
    private readonly string cachePath;
    private Dictionary<string, string>? cache;
    public TmdbImages(string cacheFolder, Func<string> keyProvider, HttpMessageHandler? handler = null)
    {
        key = keyProvider; cachePath = Path.Combine(cacheFolder, "tmdb-backdrops.json");
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.BaseAddress = new Uri("https://api.themoviedb.org/3/"); http.Timeout = TimeSpan.FromSeconds(15);
    }
    public bool IsConfigured => key().Trim().Length > 0;

    /// <summary>Backdrop URL for a title (by IMDb id when known, else by name and year), or "" when there is none.</summary>
    public Task<string> Backdrop(string imdbId, string title, string year, bool series, CancellationToken token)
        // "original" keeps the image's full resolution (usually 1920×1080); the banner never scales it up.
        => Find("backdrop_path", "original", "", imdbId, title, year, series, token);
    /// <summary>Poster URL for a title by name and year, or "" when there is none.</summary>
    public Task<string> Poster(string title, string year, bool series, CancellationToken token)
        => Find("poster_path", "w500", "poster:", "", title, year, series, token);
    private async Task<string> Find(string field, string size, string cachePrefix, string imdbId, string title, string year, bool series, CancellationToken token)
    {
        string apiKey = key().Trim();
        if (apiKey.Length == 0) return "";
        string cacheKey = cachePrefix + (series ? "tv:" : "movie:") + (imdbId.Length > 0 ? imdbId : PeopleDirectory.Normalize(title) + ":" + year);
        cache ??= Load();
        if (cache.TryGetValue(cacheKey, out var known)) return known;

        string path = "";
        if (imdbId.Length > 0)
        {
            using var found = await Get($"find/{Uri.EscapeDataString(imdbId)}?external_source=imdb_id", apiKey, token);
            path = FirstImage(found.RootElement, series ? "tv_results" : "movie_results", field);
        }
        if (path.Length == 0 && title.Length > 0)
        {
            string query = series ? $"search/tv?query={Uri.EscapeDataString(title)}" + (year.Length == 4 ? "&first_air_date_year=" + year : "")
                : $"search/movie?query={Uri.EscapeDataString(title)}" + (year.Length == 4 ? "&year=" + year : "");
            using var found = await Get(query, apiKey, token);
            // A search also returns films that merely sound alike; a poster must be of the film itself.
            path = FirstImage(found.RootElement, "results", field, field == "poster_path" ? title : "");
        }
        string url = path.Length > 0 ? $"https://image.tmdb.org/t/p/{size}" + path : "";
        cache[cacheKey] = url;
        try { Directory.CreateDirectory(Path.GetDirectoryName(cachePath)!); await File.WriteAllTextAsync(cachePath, JsonSerializer.Serialize(cache), CancellationToken.None); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        return url;
    }
    private static string FirstImage(JsonElement root, string list, string field, string title = "") => root.TryGetProperty(list, out var items) && items.ValueKind == JsonValueKind.Array
        ? items.EnumerateArray().Where(i => title.Length == 0 || new[] { "title", "original_title", "name", "original_name" }.Any(n => PeopleDirectory.Normalize(SeriesMetadataClient.Text(i, n)) == PeopleDirectory.Normalize(title))).Select(i => SeriesMetadataClient.Text(i, field)).FirstOrDefault(p => p.StartsWith('/')) ?? ""
        : "";
    private async Task<JsonDocument> Get(string path, string apiKey, CancellationToken token)
    {
        // The long read-access token goes in the Authorization header; the short API key goes in the query.
        bool token4 = apiKey.Length > 40;
        using var request = new HttpRequestMessage(HttpMethod.Get, token4 ? path : path + (path.Contains('?') ? "&" : "?") + "api_key=" + Uri.EscapeDataString(apiKey));
        if (token4) request.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", apiKey);
        using var response = await http.SendAsync(request, token);
        if ((int)response.StatusCode == 401) throw new HttpRequestException("The TMDb key was not accepted. Check it in Settings.");
        response.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
    }
    private Dictionary<string, string> Load()
    {
        try { if (File.Exists(cachePath)) return JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(cachePath)) ?? new(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        return new();
    }
    public void Dispose() => http.Dispose();
}
