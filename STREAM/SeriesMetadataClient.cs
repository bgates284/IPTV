using System.Net;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace STREAM;

internal sealed class EpisodeMetadata
{
    public int Season { get; set; }
    public int? Number { get; set; }
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public string AirDate { get; set; } = "";
    public string Rating { get; set; } = "";
    public string Runtime { get; set; } = "";
    public string Cast { get; set; } = "";
    public string Facts { get; set; } = "";
    public string RatingSource { get; set; } = "TVmaze";
    public DateTime CachedUtc { get; set; }
}
internal sealed class CastMember
{
    public string Name { get; set; } = "";
    public string Character { get; set; } = "";
    public string Photo { get; set; } = "";
    // OMDb and older caches only have text: "A, B" or "A as X\nB as Y".
    public static List<CastMember> FromText(string cast) => cast
        .Split(new[] { '\n', ',' }, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
        .Select(part => { int at = part.IndexOf(" as ", StringComparison.Ordinal); return at > 0 ? new CastMember { Name = part[..at].Trim(), Character = part[(at+4)..].Trim() } : new CastMember { Name = part }; })
        .Where(m => m.Name.Length > 0 && !m.Name.Equals("N/A", StringComparison.OrdinalIgnoreCase)).ToList();
}
internal sealed class SeriesMetadata
{
    public string Provider { get; set; } = "TVmaze";
    public string ImdbId { get; set; } = "";
    public int Id { get; set; }
    public string Name { get; set; } = "";
    public string Premiered { get; set; } = "";
    public string Poster { get; set; } = "";
    /// <summary>A wide background image (TVmaze), used behind the details page; empty when there is none.</summary>
    public string Backdrop { get; set; } = "";
    public string SourceUrl { get; set; } = "";
    public string Description { get; set; } = "";
    public string Facts { get; set; } = "";
    public string Cast { get; set; } = "";
    public List<CastMember> CastMembers { get; set; } = new();
    public List<EpisodeMetadata> Episodes { get; set; } = new();
    /// <summary>TVmaze's 0 to 100 "weight"; tells a well-known show from its namesakes.</summary>
    public double Popularity { get; set; }
    public DateTime CachedUtc { get; set; }
    public string MatchLabel => $"{Name} ({Premiered}) · {(ImdbId.Length > 0 ? ImdbId : "#"+Id)}";
}
internal sealed class SeriesMetadataClient : IDisposable
{
    private OmdbMetadataClient? omdb;
    public bool PreferOmdb { get; set; }
    public bool OmdbConfigured => PreferOmdb && omdb?.IsConfigured == true;
    public string ProviderWarning { get; private set; } = "";
    public void UseOmdb(OmdbMetadataClient client) => omdb = client;
    public string SelectedImdbId(ChannelItem series) => OmdbConfigured ? omdb!.SelectedId(series) : "";
    public void Remember(ChannelItem series, SeriesMetadata match)
    { if (match.Provider == "OMDb") omdb?.Remember(series,match.ImdbId); else Remember(series,match.Id); }
    public Task<SeriesMetadata> Details(SeriesMetadata match, CancellationToken token)
    {
        if (match.Provider == "OMDb" && omdb != null) { ProviderWarning = ""; return omdb.Details(match.ImdbId,token); }
        return Details(match.Id,token);
    }
    public Task<EpisodeMetadata> Episode(SeriesMetadata show, ChannelItem episode, CancellationToken token) => omdb != null && show.Provider == "OMDb" && episode.SeasonNumber.HasValue && episode.EpisodeNumber.HasValue ? omdb.Episode(show.ImdbId,episode.SeasonNumber.Value,episode.EpisodeNumber.Value,token) : throw new HttpRequestException("No episode metadata provider configured.");
    private readonly HttpClient http;
    private readonly string cacheFolder;
    private Dictionary<string, int> matches = new();
    public int? SelectedId(ChannelItem series) => matches.TryGetValue(SeriesCatalog.Key(series), out int id) ? id : null;
    public void Remember(ChannelItem series, int id)
    {
        matches[SeriesCatalog.Key(series)] = id;
        try { Directory.CreateDirectory(cacheFolder); File.WriteAllText(Path.Combine(cacheFolder, "matches.json"), JsonSerializer.Serialize(matches)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
    public SeriesMetadataClient(string cacheFolder, HttpMessageHandler? handler = null)
    {
        this.cacheFolder = cacheFolder;
        try { string path = Path.Combine(cacheFolder, "matches.json"); if (File.Exists(path)) matches = JsonSerializer.Deserialize<Dictionary<string, int>>(File.ReadAllText(path)) ?? new(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.BaseAddress = new Uri("https://api.tvmaze.com/"); http.Timeout = TimeSpan.FromSeconds(20);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
    }
    public async Task<List<SeriesMetadata>> Search(string title, CancellationToken token)
    {
        ProviderWarning = "";
        if (OmdbConfigured)
        {
            try { return await omdb!.Search(title,token); }
            catch (HttpRequestException ex) { ProviderWarning = ex.Message + " Using TVmaze when available."; }
            catch (OperationCanceledException) when (!token.IsCancellationRequested) { ProviderWarning = "OMDb timed out; using TVmaze when available."; }
        }
        string query = Regex.Replace(title, @"^\s*(?:\[[A-Z]{2,3}\]|[A-Z]{2,3}\s*[|:])\s*", "");
        query = Regex.Replace(query, @"\s*\(\d{4}\)\s*$", "");
        using var doc = await Get("search/shows?q=" + Uri.EscapeDataString(query), token);
        return doc.RootElement.EnumerateArray().Take(15).Select(x => Parse(x.GetProperty("show"))).ToList();
    }
    public async Task<SeriesMetadata> Details(int id, CancellationToken token)
    {
        string path = Path.Combine(cacheFolder, $"tvmaze-{id}.json"); SeriesMetadata? cached = null;
        try { if (File.Exists(path)) cached = JsonSerializer.Deserialize<SeriesMetadata>(await File.ReadAllTextAsync(path, token)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        // Caches written before headshots were stored are refreshed once so the cast strip gets photos.
        bool lacksPhotos = cached != null && cached.Cast.Length > 0 && cached.CastMembers.Count == 0;
        if (cached != null && cached.CachedUtc > DateTime.UtcNow.AddDays(-7) && !lacksPhotos) return cached;
        try
        {
            using var doc = await Get($"shows/{id}?embed[]=cast&embed[]=episodes", token);
            var result = Parse(doc.RootElement); result.CachedUtc = DateTime.UtcNow;
            result.Backdrop = await BackgroundImage(id, token);
            try { Directory.CreateDirectory(cacheFolder); await File.WriteAllTextAsync(path, JsonSerializer.Serialize(result), token); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
            return result;
        }
        catch (HttpRequestException) when (cached != null) { return cached; }
        catch (OperationCanceledException) when (cached != null && !token.IsCancellationRequested) { return cached; }
    }
    // The show's main "background" image if it has one, else its largest; nothing (not an error) if the call fails.
    private async Task<string> BackgroundImage(int id, CancellationToken token)
    {
        try
        {
            using var doc = await Get($"shows/{id}/images", token);
            var backgrounds = doc.RootElement.EnumerateArray().Where(i => Text(i, "type") == "background").ToList();
            var pick = backgrounds.FirstOrDefault(i => i.TryGetProperty("main", out var main) && main.ValueKind == JsonValueKind.True);
            if (pick.ValueKind != JsonValueKind.Object) pick = backgrounds.FirstOrDefault();
            if (pick.ValueKind != JsonValueKind.Object || !pick.TryGetProperty("resolutions", out var sizes)) return "";
            // Full resolution for the banner; "medium" only if that is all there is.
            foreach (string size in new[] { "original", "medium" })
                if (sizes.TryGetProperty(size, out var s) && Text(s, "url") is { Length: > 0 } url) return url;
            return "";
        }
        catch (Exception ex) when (ex is HttpRequestException or JsonException or InvalidOperationException || (ex is OperationCanceledException && !token.IsCancellationRequested)) { return ""; }
    }
    private async Task<JsonDocument> Get(string path, CancellationToken token)
    {
        using var response = await http.GetAsync(path, token);
        if ((int)response.StatusCode == 429)
        {
            await Task.Delay(TimeSpan.FromSeconds(2), token);
            using var retry = await http.GetAsync(path, token); retry.EnsureSuccessStatusCode();
            return JsonDocument.Parse(await retry.Content.ReadAsStringAsync(token));
        }
        response.EnsureSuccessStatusCode(); return JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
    }
    internal static string Text(JsonElement json, string name) => json.TryGetProperty(name, out var value) && value.ValueKind != JsonValueKind.Null ? value.ToString() : "";
    internal static string Plain(string html) => WebUtility.HtmlDecode(Regex.Replace(Regex.Replace(html, @"</(?:p|div)>|<br\s*/?>", "\n", RegexOptions.IgnoreCase), "<[^>]+>", "")).Trim();
    internal static SeriesMetadata Parse(JsonElement show)
    {
        var result = new SeriesMetadata { Id = show.GetProperty("id").GetInt32(), Name = Text(show,"name"), Premiered = Text(show,"premiered"), SourceUrl = Text(show,"url"), Description = Plain(Text(show,"summary")) };
        if (show.TryGetProperty("image", out var image) && image.ValueKind == JsonValueKind.Object) result.Poster = Text(image,"medium") is { Length: > 0 } medium ? medium : Text(image,"original");
        if (show.TryGetProperty("weight", out var weight) && weight.ValueKind == JsonValueKind.Number) result.Popularity = weight.GetDouble();
        if (show.TryGetProperty("externals",out var externals)) result.ImdbId = Text(externals,"imdb");
        var facts = new List<string>();
        foreach (string field in new[] { "type", "language", "status", "premiered", "ended", "runtime", "averageRuntime", "officialSite" })
        { string value = Text(show,field); if (value.Length > 0) facts.Add($"{(field == "averageRuntime" ? "Average runtime" : field == "officialSite" ? "Official site" : char.ToUpperInvariant(field[0]) + field[1..])}: {value}"); }
        if (show.TryGetProperty("genres", out var genres)) facts.Add("Genres: " + string.Join(", ", genres.EnumerateArray().Select(g => g.GetString())));
        if (show.TryGetProperty("rating",out var rating) && Text(rating,"average").Length > 0) facts.Insert(0, "TVmaze rating: " + Text(rating,"average") + " / 10");
        foreach (string field in new[] { "network", "webChannel" })
            if (show.TryGetProperty(field,out var network) && network.ValueKind == JsonValueKind.Object) facts.Add("Network: " + Text(network,"name"));
        if (show.TryGetProperty("schedule", out var schedule) && schedule.TryGetProperty("days",out var days)) facts.Add("Schedule: " + string.Join(", ",days.EnumerateArray().Select(d => d.GetString())) + " " + Text(schedule,"time"));
        result.Facts = string.Join("\n", facts);
        if (show.TryGetProperty("_embedded", out var embedded))
        {
            if (embedded.TryGetProperty("cast",out var cast))
            {
                result.Cast = string.Join("\n",cast.EnumerateArray().Select(c => Text(c.GetProperty("person"),"name") + " as " + Text(c.GetProperty("character"),"name")));
                result.CastMembers = cast.EnumerateArray().Select(c => new CastMember { Name = Text(c.GetProperty("person"),"name"), Character = Text(c.GetProperty("character"),"name"), Photo = ImageUrl(c.GetProperty("person")) }).Where(m => m.Name.Length > 0).ToList();
            }
            if (embedded.TryGetProperty("episodes",out var episodes))
                foreach (var e in episodes.EnumerateArray()) result.Episodes.Add(new EpisodeMetadata { Season = e.GetProperty("season").GetInt32(), Number = e.TryGetProperty("number",out var number) && number.ValueKind == JsonValueKind.Number ? number.GetInt32() : null, Name=Text(e,"name"), Description=Plain(Text(e,"summary")), AirDate=Text(e,"airdate"), Runtime=Text(e,"runtime"), Rating=e.TryGetProperty("rating",out var er) ? Text(er,"average") : "" });
        }
        return result;
    }
    private static string ImageUrl(JsonElement item) => item.TryGetProperty("image", out var image) && image.ValueKind == JsonValueKind.Object ? (Text(image,"medium") is { Length: > 0 } medium ? medium : Text(image,"original")) : "";

    // Headshots for names without one (OMDb gives names only), from TVmaze's free people search.
    // Results, including "no photo", are cached so each actor is looked up once.
    private Dictionary<string, string>? people;
    private string PeoplePath => Path.Combine(cacheFolder, "people.json");
    private static string PersonKey(string name) => Regex.Replace(name, @"[^\p{L}\p{N}]", "").ToUpperInvariant();
    public async Task<string> PersonPhoto(string name, CancellationToken token)
    {
        if (people == null)
        {
            try { people = File.Exists(PeoplePath) ? JsonSerializer.Deserialize<Dictionary<string, string>>(await File.ReadAllTextAsync(PeoplePath, token)) : null; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
            people ??= new();
        }
        string key = PersonKey(name);
        if (key.Length == 0) return "";
        if (people.TryGetValue(key, out var known)) return known;
        using var doc = await Get("search/people?q=" + Uri.EscapeDataString(name), token);
        string url = doc.RootElement.EnumerateArray().Select(r => r.GetProperty("person"))
            .Where(p => PersonKey(Text(p,"name")) == key).Select(ImageUrl).FirstOrDefault(u => u.Length > 0) ?? "";
        people[key] = url;
        try { Directory.CreateDirectory(cacheFolder); await File.WriteAllTextAsync(PeoplePath, JsonSerializer.Serialize(people), CancellationToken.None); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        return url;
    }
    public void Dispose() => http.Dispose();
}
