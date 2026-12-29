using System.Collections.Concurrent;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace STREAM;

/// <summary>
/// Finds a movie's trailer through YouTube's own search, with no key or sign-in. Both apps use it: the desktop app from
/// <c>MainForm</c>, the web app from its /api/trailer address.
/// </summary>
internal static class TrailerFinder
{
    private const string Api = "https://www.youtube.com/youtubei/v1/search?prettyPrint=false";
    private static readonly Regex Year = new(@"\b(?:19|20)\d{2}\b"), VideoId = new("^[A-Za-z0-9_-]{11}$"),
        Prefix = new(@"^[A-Z]{2,3}\s+-\s+"), EndYear = new(@"^(.+?)\s+((?:19|20)\d{2})$"),
        NotIt = new(@"\b(modern|fan|fanmade|concept|parody|reaction|review|recut|re-?imagined|lego|game|gameplay|explained|breakdown|honest|ai|soundtrack|behind|scene|clip|full movie)\b", RegexOptions.IgnoreCase),
        Known = new(@"movieclips|trailers|pictures|studios?|warner|disney|pixar|universal|paramount|sony|lionsgate|a24|netflix|kinocheck|focus features|mgm|20th century|dreamworks", RegexOptions.IgnoreCase),
        Sequel = new(@"^(?:part|chapter|vol|volume)?\s*(?:[2-9]|ii|iii|iv|v|vi|vii|viii|two|three|four)\b");
    private static readonly ConcurrentDictionary<string, IReadOnlyList<string>> found = new();

    /// <summary>A search result, as YouTube lists it.</summary>
    internal sealed record Video(string Id, string Title, string Channel, int Seconds);

    /// <summary>
    /// Video ids of the likeliest trailers, best first (some can't be played outside YouTube, so there are a few), or none.
    /// Throws HttpRequestException, TaskCanceledException or JsonException when the search can't be reached or read.
    /// </summary>
    public static async Task<IReadOnlyList<string>> FindAsync(HttpClient http, string title, string year)
    {
        title = title.Trim(); year = Year.Match(year).Value;
        if (title.Length is 0 or > 200) return Array.Empty<string>();
        if (year.Length == 0 && EndYear.Match(title) is { Success: true } dated) (title, year) = (dated.Groups[1].Value, dated.Groups[2].Value);
        string key = title + "|" + year;
        if (found.TryGetValue(key, out var known)) return known;
        var ids = Choose(await SearchAsync(http, title, year), title, year);
        // A language tag some playlists put before the title ("EN - Heat").
        if (ids.Count == 0 && Prefix.IsMatch(title)) { string bare = Prefix.Replace(title, ""); ids = Choose(await SearchAsync(http, bare, year), bare, year); }
        return found[key] = ids;
    }

    /// <summary>What to tell the viewer when <see cref="FindAsync"/> throws.</summary>
    public static string Problem(Exception ex) => ex is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Forbidden or System.Net.HttpStatusCode.TooManyRequests }
        ? "YouTube isn't accepting searches from this connection right now. Try the trailer again later."
        : "The trailer couldn't be looked up. Check the connection and try again.";

    private static async Task<List<Video>> SearchAsync(HttpClient http, string title, string year)
    {
        string body = JsonSerializer.Serialize(new
        {
            context = new { client = new { clientName = "WEB", clientVersion = "2.20241106.01.00", hl = "en" } },
            query = string.Join(' ', new[] { title, year, "official trailer" }.Where(t => t.Length > 0)),
            @params = "EgIQAQ==", // videos only
        });
        using var content = new StringContent(body, Encoding.UTF8, "application/json");
        using var response = await http.PostAsync(Api, content);
        response.EnsureSuccessStatusCode();
        using var doc = JsonDocument.Parse(await response.Content.ReadAsStringAsync());
        var videos = new List<Video>(); Collect(doc.RootElement, videos);
        return videos;
    }
    private static void Collect(JsonElement at, List<Video> videos)
    {
        if (at.ValueKind == JsonValueKind.Array) foreach (var item in at.EnumerateArray()) Collect(item, videos);
        if (at.ValueKind != JsonValueKind.Object) return;
        foreach (var part in at.EnumerateObject())
        {
            if (part.Name != "videoRenderer") { Collect(part.Value, videos); continue; }
            var v = part.Value;
            string id = v.TryGetProperty("videoId", out var i) ? i.GetString() ?? "" : "";
            if (VideoId.IsMatch(id)) videos.Add(new Video(id, Runs(v, "title"), Runs(v, "ownerText"), Seconds(v)));
        }
    }
    private static string Runs(JsonElement v, string name) => v.TryGetProperty(name, out var t) && t.TryGetProperty("runs", out var runs) && runs.ValueKind == JsonValueKind.Array
        ? string.Concat(runs.EnumerateArray().Select(r => r.TryGetProperty("text", out var text) ? text.GetString() : "")) : "";
    private static int Seconds(JsonElement v)
    {
        if (!v.TryGetProperty("lengthText", out var l) || !l.TryGetProperty("simpleText", out var t)) return 0;
        int total = 0;
        foreach (string part in (t.GetString() ?? "").Split(':')) { if (!int.TryParse(part, out int n)) return 0; total = total * 60 + n; }
        return total;
    }

    /// <summary>The results that are a trailer of this very film, best first.</summary>
    internal static IReadOnlyList<string> Choose(IReadOnlyList<Video> videos, string title, string year)
    {
        string wanted = Plain(title);
        if (wanted.Length == 0) return Array.Empty<string>();
        var scored = new List<(string Id, int Score)>();
        for (int i = 0; i < videos.Count; i++)
        {
            var v = videos[i];
            string name = Plain(v.Title), padded = " " + name + " ";
            bool trailer = padded.Contains(" trailer ") || padded.Contains(" trailers ");
            if (!trailer && !padded.Contains(" teaser ") || v.Seconds is < 20 or > 420) continue;
            // The title as a phrase, or at least all of its words ("Disney's The Lion King", "Star Wars: Episode IV - A New Hope").
            int at = padded.IndexOf(" " + wanted + " ", StringComparison.Ordinal);
            if (at < 0 && !wanted.Split(' ').All(w => padded.Contains(" " + w + " "))) continue;
            int score = -3 * i + (trailer ? 20 : 0) + (at >= 0 ? 15 : 0);
            if (padded.Contains(" official ")) score += 10;
            if (Known.IsMatch(v.Channel)) score += 8;
            if (NotIt.Matches(v.Title).Any(m => !padded.Contains(" " + wanted + " ") || !(" " + wanted + " ").Contains(" " + Plain(m.Value) + " "))) score -= 50;
            if (at >= 0 && Sequel.IsMatch(padded[(at + wanted.Length + 2)..])) score -= 60;
            var years = Year.Matches(name).Select(m => m.Value).Where(y => !(" " + wanted + " ").Contains(" " + y + " ")).ToList();
            // Another year is another film of the same name (a year either side is a release date elsewhere).
            if (year.Length > 0 && years.Count > 0) score += years.Contains(year) ? 30 : years.Any(y => Math.Abs(int.Parse(y) - int.Parse(year)) <= 1) ? 0 : -100;
            if (score > -40) scored.Add((v.Id, score));
        }
        return scored.OrderByDescending(s => s.Score).Select(s => s.Id).Distinct().Take(5).ToList();
    }
    // Lower case words without accents or punctuation.
    private static string Plain(string text)
    {
        var plain = new StringBuilder();
        foreach (char c in text.Replace("&", " and ").Replace("'", "").Replace("’", "").Normalize(NormalizationForm.FormD))
            if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark) plain.Append(char.IsLetterOrDigit(c) ? char.ToLowerInvariant(c) : ' ');
        return string.Join(' ', plain.ToString().Split(' ', StringSplitOptions.RemoveEmptyEntries));
    }
}
