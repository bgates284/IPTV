using System.Text.Json;
using System.Text.RegularExpressions;

namespace WinFormsApp_IPTVPoC;

internal sealed class OmdbMetadataClient : IDisposable
{
    private readonly HttpClient http;
    private readonly Func<string> keyProvider;
    private readonly string cacheFolder;
    private readonly int dailyLimit;
    private DateTime unavailableUntil;
    private string previousKey = "";
    private string accessError = "";
    private Dictionary<string, string> matches = new();
    public bool IsConfigured => !string.IsNullOrWhiteSpace(keyProvider());
    public OmdbMetadataClient(string cacheFolder, Func<string> keyProvider, HttpMessageHandler? handler = null, int dailyLimit = 900)
    {
        this.cacheFolder = cacheFolder; this.keyProvider = keyProvider; this.dailyLimit = dailyLimit;
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.BaseAddress = new Uri("https://www.omdbapi.com/"); http.Timeout = TimeSpan.FromSeconds(15);
        try { string file = Path.Combine(cacheFolder, "omdb-matches.json"); if (File.Exists(file)) matches = JsonSerializer.Deserialize<Dictionary<string,string>>(File.ReadAllText(file)) ?? new(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
    }
    public string SelectedId(ChannelItem series) => matches.GetValueOrDefault(SeriesCatalog.Key(series), "");
    public void Remember(ChannelItem series, string id)
    {
        if (!ValidId(id)) return;
        matches[SeriesCatalog.Key(series)] = id;
        try { Directory.CreateDirectory(cacheFolder); File.WriteAllText(Path.Combine(cacheFolder,"omdb-matches.json"), JsonSerializer.Serialize(matches)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
    internal static bool ValidId(string id) => Regex.IsMatch(id, @"^tt\d{7,10}$");
    public async Task<List<SeriesMetadata>> Search(string title, CancellationToken token)
    {
        string query = Regex.Replace(title, @"^\s*(?:\[[A-Z]{2,3}\]|[A-Z]{2,3}\s*[|:])\s*", "");
        string year = Regex.Match(query, @"\((\d{4})\)\s*$").Groups[1].Value;
        query = Regex.Replace(query, @"\s*\(\d{4}\)\s*$", "");
        using var doc = await Get("s="+Uri.EscapeDataString(query)+"&type=series"+(year.Length>0 ? "&y="+year : ""), token);
        return doc.RootElement.GetProperty("Search").EnumerateArray().Where(s => Clean(s,"Type") == "series" && ValidId(Clean(s,"imdbID"))).Select(ParseSeries).ToList();
    }
    public string SelectedMovieId(ChannelItem movie) => matches.GetValueOrDefault(MovieCatalog.Key(movie), "");
    public void RememberMovie(ChannelItem movie, string id)
    {
        if (!ValidId(id)) return;
        matches[MovieCatalog.Key(movie)] = id;
        try { Directory.CreateDirectory(cacheFolder); File.WriteAllText(Path.Combine(cacheFolder,"omdb-matches.json"),JsonSerializer.Serialize(matches)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
    public async Task<List<MovieMetadata>> SearchMovies(string title, CancellationToken token)
    {
        var query=MovieCatalog.Lookup(title);
        using var doc = await Get("s="+Uri.EscapeDataString(query.Title)+"&type=movie"+(query.Year.Length>0 ? "&y="+query.Year : ""),token);
        return doc.RootElement.GetProperty("Search").EnumerateArray().Where(m=>Clean(m,"Type")=="movie" && ValidId(Clean(m,"imdbID"))).Select(ParseMovie).ToList();
    }
    public async Task<MovieMetadata> MovieDetails(string id, CancellationToken token)
    {
        if (!ValidId(id)) throw new HttpRequestException("Invalid movie IMDb ID.");
        string path=Path.Combine(cacheFolder,"omdb-movie-"+id+".json");
        var cached=await ReadCache<MovieMetadata>(path,token);
        if (cached!=null && cached.CachedUtc>DateTime.UtcNow.AddDays(-7)) return cached;
        try
        {
            using var doc=await Get("i="+id+"&plot=full",token);
            if(Clean(doc.RootElement,"Type")!="movie" || Clean(doc.RootElement,"imdbID")!=id) throw new HttpRequestException("OMDb returned a different movie.");
            var result=ParseMovie(doc.RootElement); result.CachedUtc=DateTime.UtcNow; await SaveCache(path,result,token); return result;
        }
        catch(HttpRequestException) when(cached!=null) { return cached; }
        catch(OperationCanceledException) when(cached!=null && !token.IsCancellationRequested) { return cached; }
    }
    internal static MovieMetadata ParseMovie(JsonElement json) => new()
    {
        ImdbId=Clean(json,"imdbID"), Name=Clean(json,"Title"), Year=Clean(json,"Year"), Poster=Clean(json,"Poster"),
        Description=Clean(json,"Plot"), Cast=Clean(json,"Actors"), Facts=Facts(json)
    };
    public async Task<SeriesMetadata> Details(string id, CancellationToken token)
    {
        if (!ValidId(id)) throw new HttpRequestException("Invalid IMDb title ID.");
        string path = Path.Combine(cacheFolder,"omdb-"+id+".json");
        var cached = await ReadCache<SeriesMetadata>(path, token);
        if (cached != null && cached.CachedUtc > DateTime.UtcNow.AddDays(-7)) return cached;
        try
        {
            using var doc = await Get("i="+id+"&plot=full",token);
            if (Clean(doc.RootElement,"Type") != "series" || Clean(doc.RootElement,"imdbID") != id) throw new HttpRequestException("OMDb returned a different title.");
            var result = ParseSeries(doc.RootElement); result.CachedUtc = DateTime.UtcNow;
            await SaveCache(path,result,token); return result;
        }
        catch (HttpRequestException) when (cached != null) { return cached; }
        catch (OperationCanceledException) when (cached != null && !token.IsCancellationRequested) { return cached; }
    }
    public async Task<EpisodeMetadata> Episode(string seriesId, int season, int episode, CancellationToken token)
    {
        if (!ValidId(seriesId) || season < 0 || episode < 0) throw new HttpRequestException("Invalid episode coordinates.");
        string path = Path.Combine(cacheFolder,$"omdb-{seriesId}-s{season}-e{episode}.json");
        var cached = await ReadCache<EpisodeMetadata>(path,token);
        if (cached != null && cached.CachedUtc > DateTime.UtcNow.AddDays(-7)) return cached;
        try
        {
            using var doc = await Get($"i={seriesId}&Season={season}&Episode={episode}&plot=full",token);
            var json = doc.RootElement;
            if (Clean(json,"Type") != "episode" || Clean(json,"seriesID") != seriesId || Clean(json,"Season") != season.ToString(System.Globalization.CultureInfo.InvariantCulture) || Clean(json,"Episode") != episode.ToString(System.Globalization.CultureInfo.InvariantCulture))
                throw new HttpRequestException("OMDb could not match this playlist episode.");
            var result = ParseEpisode(json); result.CachedUtc = DateTime.UtcNow; await SaveCache(path,result,token); return result;
        }
        catch (HttpRequestException) when (cached != null) { return cached; }
        catch (OperationCanceledException) when (cached != null && !token.IsCancellationRequested) { return cached; }
    }
    private async Task<JsonDocument> Get(string query, CancellationToken token)
    {
        string key = keyProvider().Trim(); if (key.Length == 0) throw new HttpRequestException("Add your OMDb API key in Settings.");
        if (key != previousKey) { previousKey = key; unavailableUntil = DateTime.MinValue; }
        if (DateTime.UtcNow < unavailableUntil) throw new HttpRequestException(accessError);
        token.ThrowIfCancellationRequested();
        ReserveFreeRequest();
        HttpResponseMessage result;
        try { result = await http.GetAsync("?"+query+"&apikey="+Uri.EscapeDataString(key),token); }
        catch (HttpRequestException) { throw new HttpRequestException("OMDb connection failed. Cached metadata remains available."); }
        using var response = result;
        if (!response.IsSuccessStatusCode)
        {
            accessError = response.StatusCode == System.Net.HttpStatusCode.Unauthorized ? "OMDb rejected the API key. Check Settings." : "OMDb is unavailable or its request limit was reached.";
            if ((int)response.StatusCode is 401 or 429) unavailableUntil = DateTime.UtcNow.AddMinutes(5);
            throw new HttpRequestException(accessError);
        }
        var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
        if (Clean(doc.RootElement,"Response").Equals("False",StringComparison.OrdinalIgnoreCase))
        {
            string error = Clean(doc.RootElement,"Error"); doc.Dispose();
            accessError = error.Contains("key",StringComparison.OrdinalIgnoreCase) ? "OMDb rejected the API key. Check Settings." : error.Contains("limit",StringComparison.OrdinalIgnoreCase) ? "OMDb daily request limit reached. Cached details are still available." : "No matching OMDb metadata was found.";
            if (error.Contains("key",StringComparison.OrdinalIgnoreCase) || error.Contains("limit",StringComparison.OrdinalIgnoreCase)) unavailableUntil = DateTime.UtcNow.AddMinutes(5);
            throw new HttpRequestException(accessError);
        }
        return doc;
    }
    // A shared file lock keeps the app's allowance consistent across restarts and running copies.
    private void ReserveFreeRequest()
    {
        try
        {
            Directory.CreateDirectory(cacheFolder);
            using var file = new FileStream(Path.Combine(cacheFolder, "omdb-free-usage.json"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
            var usage = file.Length > 0 ? JsonSerializer.Deserialize<FreeUsage>(file) ?? throw new JsonException() : new FreeUsage();
            string today = DateTime.UtcNow.ToString("yyyy-MM-dd", System.Globalization.CultureInfo.InvariantCulture);
            if (usage.DayUtc != today) { usage.DayUtc = today; usage.Requests = 0; }
            if (usage.Requests >= dailyLimit) throw new HttpRequestException("The app's free OMDb allowance is used for today. Cached data and TVmaze remain available.");
            usage.Requests++; file.Position = 0; file.SetLength(0); JsonSerializer.Serialize(file, usage); file.Flush(true);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        { throw new HttpRequestException("Unable to track the free OMDb allowance. Using cached data or TVmaze instead."); }
    }
    private sealed class FreeUsage
    {
        public string DayUtc { get; set; } = "";
        public int Requests { get; set; }
    }
    private static async Task<T?> ReadCache<T>(string path, CancellationToken token)
    {
        try { return File.Exists(path) ? JsonSerializer.Deserialize<T>(await File.ReadAllTextAsync(path,token)) : default; }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { return default; }
    }
    private static async Task SaveCache<T>(string path, T value, CancellationToken token)
    {
        try { Directory.CreateDirectory(Path.GetDirectoryName(path)!); await File.WriteAllTextAsync(path,JsonSerializer.Serialize(value),token); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
    }
    internal static string Clean(JsonElement json, string field)
    { string value = SeriesMetadataClient.Text(json,field); return value.Equals("N/A",StringComparison.OrdinalIgnoreCase) ? "" : value; }
    internal static SeriesMetadata ParseSeries(JsonElement json)
    {
        string id = Clean(json,"imdbID");
        return new SeriesMetadata
        {
            ImdbId=id, Provider="OMDb", Name=Clean(json,"Title"), Premiered=Clean(json,"Year"), Poster=Clean(json,"Poster"),
            SourceUrl=ValidId(id) ? "https://www.imdb.com/title/"+id+"/" : "https://www.omdbapi.com/",
            Description=Clean(json,"Plot"), Cast=Clean(json,"Actors"), Facts=Facts(json)
        };
    }
    internal static EpisodeMetadata ParseEpisode(JsonElement json) => new()
    {
        Season=int.TryParse(Clean(json,"Season"),out int season) ? season : 0,
        Number=int.TryParse(Clean(json,"Episode"),out int number) ? number : null,
        Name=Clean(json,"Title"), Description=Clean(json,"Plot"), Rating=Clean(json,"imdbRating"), RatingSource="IMDb",
        AirDate=Clean(json,"Released"), Runtime=Clean(json,"Runtime").Replace(" min","",StringComparison.OrdinalIgnoreCase),
        Cast=Clean(json,"Actors"), Facts=Facts(json)
    };
    private static string Facts(JsonElement json)
    {
        var facts = new List<string>();
        foreach (var (field,label) in new[] { ("imdbRating","IMDb rating"),("imdbVotes","IMDb votes"),("Rated","Certificate"),("Genre","Genres"),("Released","Released"),("Runtime","Runtime"),("Director","Director"),("Writer","Writers"),("Language","Languages"),("Country","Country"),("Awards","Awards"),("totalSeasons","Seasons"),("Metascore","Metascore"),("BoxOffice","Box office"),("imdbID","IMDb ID") })
        { string value=Clean(json,field); if (value.Length>0) facts.Add(label+": "+value+(field=="imdbRating" ? " / 10" : "")); }
        if (json.TryGetProperty("Ratings",out var ratings) && ratings.ValueKind == JsonValueKind.Array)
            foreach (var rating in ratings.EnumerateArray()) facts.Add(Clean(rating,"Source")+": "+Clean(rating,"Value"));
        return string.Join("\n",facts);
    }
    public void Dispose() => http.Dispose();
}
