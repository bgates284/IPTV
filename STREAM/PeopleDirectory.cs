using System.Text.Json;
using System.Text.RegularExpressions;

namespace STREAM;

internal sealed class PersonCredit
{
    public string Title { get; set; } = "";
    public int? Year { get; set; }
    public string Character { get; set; } = "";
    /// <summary>"Film", "TV film", "TV series", "Miniseries", "Short film", "Animated film" and so on.</summary>
    public string Kind { get; set; } = "";
    public bool IsTelevision => Kind.Contains("series", StringComparison.OrdinalIgnoreCase);
}
internal sealed class PersonCredits
{
    public string Name { get; set; } = "";
    public string Photo { get; set; } = "";
    public int? BornYear { get; set; }
    public List<PersonCredit> Credits { get; set; } = new();
    public DateTime CachedUtc { get; set; }
}

/// <summary>
/// An actor's roles, from two free sources that need no key: Wikidata (films and series, with the character when
/// it is recorded) and TVmaze (TV roles with character names). Results are cached for a week per person.
/// </summary>
internal sealed class PeopleDirectory : IDisposable
{
    private readonly HttpClient http;
    private readonly string cacheFolder;
    public PeopleDirectory(string cacheFolder, HttpMessageHandler? handler = null)
    {
        this.cacheFolder = cacheFolder;
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.Timeout = TimeSpan.FromSeconds(25);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0 (desktop media player)");
    }
    internal static string Normalize(string text) => Regex.Replace(text, @"[^\p{L}\p{N}]", "").ToUpperInvariant();
    private string CachePath(string name) => Path.Combine(cacheFolder, "person-" + Normalize(name) + ".json");

    public async Task<PersonCredits> Credits(string name, CancellationToken token)
    {
        string path = CachePath(name); PersonCredits? cached = null;
        try { if (File.Exists(path)) cached = JsonSerializer.Deserialize<PersonCredits>(await File.ReadAllTextAsync(path, token)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        if (cached != null && cached.CachedUtc > DateTime.UtcNow.AddDays(-7) && cached.Credits.Count > 0) return cached;

        var result = new PersonCredits { Name = name };
        // Both sources are asked at once; either one failing still leaves the other's roles.
        var wiki = WikidataCredits(name, result, token);
        var tv = TvmazeCredits(name, token);
        List<PersonCredit> films = new(), shows = new();
        bool anySucceeded = false;
        try { films = await wiki; anySucceeded = true; } catch (Exception ex) when (ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException || (ex is OperationCanceledException && !token.IsCancellationRequested)) { }
        try { shows = await tv; anySucceeded = true; } catch (Exception ex) when (ex is HttpRequestException or JsonException or KeyNotFoundException or InvalidOperationException || (ex is OperationCanceledException && !token.IsCancellationRequested)) { }
        token.ThrowIfCancellationRequested();
        if (!anySucceeded) { if (cached != null) return cached; throw new HttpRequestException("Role information is unavailable right now."); }

        result.Credits = Merge(films, shows);
        result.CachedUtc = DateTime.UtcNow;
        try { Directory.CreateDirectory(cacheFolder); await File.WriteAllTextAsync(path, JsonSerializer.Serialize(result), CancellationToken.None); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        return result;
    }

    // TV roles from TVmaze carry character names more often; they fill in or add to Wikidata's list.
    private static List<PersonCredit> Merge(List<PersonCredit> wiki, List<PersonCredit> tv)
    {
        var list = wiki.ToList();
        foreach (var show in tv)
        {
            var same = list.FirstOrDefault(c => c.IsTelevision && Normalize(c.Title) == Normalize(show.Title));
            if (same == null) { list.Add(show); continue; }
            if (same.Character.Length == 0) same.Character = show.Character;
            same.Year ??= show.Year;
        }
        return list.OrderByDescending(c => c.Year ?? int.MinValue).ThenBy(c => c.Title, StringComparer.OrdinalIgnoreCase).ToList();
    }

    private const string KindValues = """
        (wd:Q11424 "Film") (wd:Q506240 "TV film") (wd:Q5398426 "TV series") (wd:Q1259759 "Miniseries")
        (wd:Q581714 "Animated series") (wd:Q202866 "Animated film") (wd:Q526877 "Web series") (wd:Q24862 "Short film")
        (wd:Q17517379 "Short film") (wd:Q1261214 "TV special")
        """;
    private static readonly Regex EntityId = new(@"^Q\d+$", RegexOptions.Compiled);
    private async Task<List<PersonCredit>> WikidataCredits(string name, PersonCredits person, CancellationToken token)
    {
        string label = name.Replace("\\", "\\\\").Replace("\"", "\\\"");
        // The person is the human with this English name who appears in the most casts, so a namesake isn't chosen.
        // (Asked separately: folded into the credits query, the service planned it badly and timed out.)
        using var who = await Sparql($$"""
            SELECT ?person (COUNT(?w) AS ?n) (SAMPLE(?img) AS ?image) (MIN(YEAR(?b)) AS ?born) WHERE {
              ?person rdfs:label "{{label}}"@en. ?person wdt:P31 wd:Q5. ?w wdt:P161 ?person.
              OPTIONAL { ?person wdt:P18 ?img. } OPTIONAL { ?person wdt:P569 ?b. }
            } GROUP BY ?person ORDER BY DESC(?n) LIMIT 1
            """, token);
        var found = who.RootElement.GetProperty("results").GetProperty("bindings").EnumerateArray().FirstOrDefault();
        if (found.ValueKind != JsonValueKind.Object) return new();
        string id = Value(found, "person").Split('/').Last();
        if (!EntityId.IsMatch(id)) return new();
        if (Value(found, "image") is { Length: > 0 } image) person.Photo = image.Replace("http://", "https://") + "?width=320";
        if (int.TryParse(Value(found, "born"), out int born)) person.BornYear = born;

        using var doc = await Sparql($$"""
            SELECT ?work ?workLabel ?kind ?year ?roleName ?roleItemLabel WHERE {
              { SELECT ?work (SAMPLE(?k) AS ?kind) (MIN(?y) AS ?year) (SAMPLE(?rn) AS ?roleName) (SAMPLE(?ri) AS ?roleItem) WHERE {
                  ?work p:P161 ?st. ?st ps:P161 wd:{{id}}. ?work wdt:P31 ?type.
                  VALUES (?type ?k) { {{KindValues}} }
                  OPTIONAL { ?work wdt:P577 ?date. BIND(YEAR(?date) AS ?y) }
                  OPTIONAL { ?st pq:P453 ?ri. }
                  OPTIONAL { ?st pq:P4633 ?rn. }
                } GROUP BY ?work }
              SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
            }
            """, token);
        var list = new List<PersonCredit>();
        foreach (var row in doc.RootElement.GetProperty("results").GetProperty("bindings").EnumerateArray())
        {
            string title = Value(row, "workLabel");
            if (title.Length == 0 || EntityId.IsMatch(title)) continue; // no readable name
            // The character's item label is English; the free-text name is sometimes in the film's own language.
            string role = Value(row, "roleItemLabel") is { Length: > 0 } item && !EntityId.IsMatch(item) ? item : Value(row, "roleName");
            list.Add(new PersonCredit { Title = title, Year = int.TryParse(Value(row, "year"), out int y) ? y : null, Character = role, Kind = Value(row, "kind") });
        }
        return list;
    }
    private static string Value(JsonElement row, string field) => row.TryGetProperty(field, out var v) && v.TryGetProperty("value", out var s) ? s.GetString() ?? "" : "";
    private Task<JsonDocument> Sparql(string query, CancellationToken token) => Json("https://query.wikidata.org/sparql?format=json&query=" + Uri.EscapeDataString(query), token);

    private async Task<List<PersonCredit>> TvmazeCredits(string name, CancellationToken token)
    {
        using var found = await Json("https://api.tvmaze.com/search/people?q=" + Uri.EscapeDataString(name), token);
        string key = Normalize(name);
        var match = found.RootElement.EnumerateArray().Select(r => r.GetProperty("person"))
            .FirstOrDefault(p => Normalize(SeriesMetadataClient.Text(p, "name")) == key);
        if (match.ValueKind != JsonValueKind.Object) return new();
        int id = match.GetProperty("id").GetInt32();
        using var credits = await Json($"https://api.tvmaze.com/people/{id}/castcredits?embed[]=show&embed[]=character", token);
        var list = new List<PersonCredit>();
        foreach (var credit in credits.RootElement.EnumerateArray())
        {
            if (!credit.TryGetProperty("_embedded", out var embedded) || !embedded.TryGetProperty("show", out var show)) continue;
            string character = embedded.TryGetProperty("character", out var c) ? SeriesMetadataClient.Text(c, "name") : "";
            if (credit.TryGetProperty("voice", out var voice) && voice.ValueKind == JsonValueKind.True && character.Length > 0) character += " (voice)";
            string premiered = SeriesMetadataClient.Text(show, "premiered");
            string type = SeriesMetadataClient.Text(show, "type");
            list.Add(new PersonCredit
            {
                Title = SeriesMetadataClient.Text(show, "name"), Character = character,
                Year = premiered.Length >= 4 && int.TryParse(premiered[..4], out int y) ? y : null,
                Kind = type == "Animation" ? "Animated series" : "TV series"
            });
        }
        // The same show can be listed once per character; keep one row and join the characters.
        return list.Where(c => c.Title.Length > 0).GroupBy(c => Normalize(c.Title)).Select(g =>
        {
            var first = g.First();
            first.Character = string.Join(" / ", g.Select(c => c.Character).Where(n => n.Length > 0).Distinct());
            return first;
        }).ToList();
    }
    private async Task<JsonDocument> Json(string url, CancellationToken token)
    {
        using var response = await http.GetAsync(url, token);
        if ((int)response.StatusCode == 429)
        {
            await Task.Delay(TimeSpan.FromSeconds(2), token);
            using var retry = await http.GetAsync(url, token); retry.EnsureSuccessStatusCode();
            return JsonDocument.Parse(await retry.Content.ReadAsStringAsync(token));
        }
        response.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync(token));
    }
    public void Dispose() => http.Dispose();
}
