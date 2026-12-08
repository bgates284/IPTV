using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace STREAM;

/// <summary>
/// Finds music for the Music section through YouTube Music's own search and listings (the ones its site uses),
/// with no sign-in: songs, playlists and albums for a search, what is in a playlist or album, songs that go with
/// a song, and what the home screen recommends (trending songs, charts, popular playlists, new albums).
/// Both apps use it: the desktop app from <c>MusicHost</c>, the web app from its /api/music addresses.
/// </summary>
internal static class MusicCatalog
{
    private const string Api = "https://music.youtube.com/youtubei/v1/";
    private static readonly Regex VideoId = new("^[A-Za-z0-9_-]{11}$"), CollectionId = new("^(VL|MPREb_)[A-Za-z0-9_-]{5,80}$"), ThumbSize = new(@"=w\d+-h\d+[^/]*$"),
        Time = new(@"^(\d+:)?\d+:\d\d$"), Count = new(@"\b(views?|plays?|subscribers?|likes?)$", RegexOptions.IgnoreCase);

    // What the Music page is sent; the names are the page's.
    /// <summary>A song.</summary>
    public sealed record Track(string id, string title, string artist, string album, string duration, string thumb);
    /// <summary>A playlist or an album, as a card; <see cref="CollectionAsync"/> lists its songs.</summary>
    public sealed record Collection(string id, string title, string subtitle, string thumb);
    public sealed record CollectionDetail(string id, string title, string subtitle, string thumb, List<Track> tracks);
    public sealed record SearchResults(List<Track> items, List<Collection> playlists, List<Collection> albums);
    /// <summary>A row of the home screen: songs, or playlists and albums (the other list is empty).</summary>
    public sealed record Section(string title, List<Track> songs, List<Collection> collections);

    public static bool IsVideoId(string id) => VideoId.IsMatch(id);
    public static bool IsCollectionId(string id) => CollectionId.IsMatch(id);

    public static HttpClient CreateClient()
    {
        var http = new HttpClient { Timeout = TimeSpan.FromSeconds(20) };
        http.DefaultRequestHeaders.UserAgent.ParseAdd("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36");
        http.DefaultRequestHeaders.Add("Origin", "https://music.youtube.com");
        return http;
    }

    private static async Task<JsonDocument> AskAsync(HttpClient http, string endpoint, Action<Utf8JsonWriter> fields)
    {
        using var body = new MemoryStream();
        using (var w = new Utf8JsonWriter(body))
        {
            w.WriteStartObject();
            w.WriteStartObject("context"); w.WriteStartObject("client");
            w.WriteString("clientName", "WEB_REMIX"); w.WriteString("clientVersion", "1.20241106.01.00"); w.WriteString("hl", "en");
            w.WriteEndObject(); w.WriteEndObject();
            fields(w);
            w.WriteEndObject();
        }
        using var content = new StringContent(Encoding.UTF8.GetString(body.ToArray()), Encoding.UTF8, "application/json");
        using var response = await http.PostAsync(Api + endpoint + "?prettyPrint=false", content);
        response.EnsureSuccessStatusCode();
        return JsonDocument.Parse(await response.Content.ReadAsStringAsync());
    }
    private static bool Unreachable(Exception ex) => ex is HttpRequestException or TaskCanceledException or JsonException or InvalidOperationException;

    /// <summary>
    /// Songs, playlists and albums matching a search. Throws HttpRequestException, TaskCanceledException or
    /// JsonException when the song search can't be reached or read; playlists and albums are simply empty then.
    /// </summary>
    public static async Task<SearchResults> SearchAsync(HttpClient http, string query)
    {
        query = query.Trim();
        if (query.Length == 0 || query.Length > 200) return new SearchResults(new(), new(), new());
        // Each filter asks for one kind of result.
        async Task<List<T>> Filtered<T>(string filter, Func<JsonElement, T?> read) where T : class
        {
            using var doc = await AskAsync(http, "search", w => { w.WriteString("query", query); w.WriteString("params", filter); });
            return Find(doc.RootElement, "musicResponsiveListItemRenderer").Select(read).OfType<T>().ToList();
        }
        async Task<List<Collection>> Collections(string filter)
        {
            try { return await Filtered(filter, CollectionFromListItem); }
            catch (Exception ex) when (Unreachable(ex)) { return new(); }
        }
        var songs = Filtered("EgWKAQIIAWoKEAkQBRAKEAMQBA==", item => TrackFromListItem(item));
        var playlists = Collections("Eg-KAQwIABAAGAAgACgBMABqChAEEAMQCRAFEAo=");
        var albums = Collections("EgWKAQIYAWoMEA4QChADEAQQCRAF");
        return new SearchResults(await songs, await playlists, await albums);
    }

    /// <summary>Songs that go with one song: what plays on when the queue runs out, and "Start radio". Throws as <see cref="SearchAsync"/> does.</summary>
    public static async Task<List<Track>> RadioAsync(HttpClient http, string id)
    {
        var items = new List<Track>();
        if (!VideoId.IsMatch(id)) return items;
        using var doc = await AskAsync(http, "next", w => { w.WriteString("videoId", id); w.WriteString("playlistId", "RDAMVM" + id); w.WriteBoolean("isAudioOnly", true); });
        foreach (var item in Find(doc.RootElement, "playlistPanelVideoRenderer"))
        {
            string song = Text(item, "videoId");
            string title = item.TryGetProperty("title", out var t) ? Runs(t) : "";
            if (!VideoId.IsMatch(song) || song == id || title.Length == 0) continue;
            var (artist, album, _) = Byline(item.TryGetProperty("longBylineText", out var by) ? Runs(by) : "");
            string duration = item.TryGetProperty("lengthText", out var length) ? Runs(length) : "";
            items.Add(new Track(song, title, artist, album, duration, Thumb(item)));
        }
        return items;
    }

    /// <summary>A playlist's or an album's songs (the first hundred of a long playlist), or null if there is no such thing. Throws as <see cref="SearchAsync"/> does.</summary>
    public static async Task<CollectionDetail?> CollectionAsync(HttpClient http, string id)
    {
        if (!CollectionId.IsMatch(id)) return null;
        using var doc = await AskAsync(http, "browse", w => w.WriteString("browseId", id));
        var header = Find(doc.RootElement, "musicResponsiveHeaderRenderer").FirstOrDefault();
        if (header.ValueKind != JsonValueKind.Object) return null;
        string Part(string name) => header.TryGetProperty(name, out var v) ? Runs(v) : "";
        string title = Part("title"), artist = Part("straplineTextOne"), thumb = Thumb(header);
        string subtitle = string.Join(" • ", new[] { artist, Part("subtitle"), Part("secondSubtitle") }.Where(p => p.Length > 0));
        var shelf = Find(doc.RootElement, "musicPlaylistShelfRenderer").Concat(Find(doc.RootElement, "musicShelfRenderer")).FirstOrDefault();
        // An album's songs carry neither its name nor its cover.
        bool album = id.StartsWith("MPREb_", StringComparison.Ordinal);
        var tracks = shelf.ValueKind == JsonValueKind.Object
            ? Find(shelf, "musicResponsiveListItemRenderer").Select(item => TrackFromListItem(item, artist, album ? title : "", thumb)).OfType<Track>().ToList()
            : new List<Track>();
        return new CollectionDetail(id, title, subtitle, thumb, tracks);
    }

    private static readonly SemaphoreSlim homeLock = new(1, 1);
    private static List<Section> homeSections = new();
    private static DateTime homeLoaded;
    /// <summary>
    /// The home screen's rows: trending songs first, then popular playlists, charts and new albums. Kept for half
    /// an hour. Throws as <see cref="SearchAsync"/> does when none of it can be reached.
    /// </summary>
    public static async Task<List<Section>> HomeAsync(HttpClient http)
    {
        await homeLock.WaitAsync();
        try
        {
            if (homeSections.Count > 0 && DateTime.UtcNow - homeLoaded < TimeSpan.FromMinutes(30)) return homeSections;
            async Task<List<Section>?> Page(string id)
            {
                try
                {
                    using var doc = await AskAsync(http, "browse", w => w.WriteString("browseId", id));
                    var sections = new List<Section>();
                    foreach (var shelf in Find(doc.RootElement, "musicCarouselShelfRenderer"))
                    {
                        string title = shelf.TryGetProperty("header", out var header) ? Find(header, "title").Select(Runs).FirstOrDefault() ?? "" : "";
                        var rows = Find(shelf, "musicResponsiveListItemRenderer").ToList();
                        var cards = Find(shelf, "musicTwoRowItemRenderer").ToList();
                        var songs = rows.Select(item => TrackFromListItem(item)).Concat(cards.Select(TrackFromCard)).OfType<Track>().ToList();
                        var collections = rows.Select(CollectionFromListItem).Concat(cards.Select(CollectionFromCard)).OfType<Collection>().ToList();
                        if (title.Length == 0) continue;
                        if (songs.Count >= 3) sections.Add(new Section(title, songs, new()));
                        else if (collections.Count >= 3) sections.Add(new Section(title, new(), collections));
                    }
                    return sections;
                }
                catch (Exception ex) when (Unreachable(ex)) { return null; }
            }
            var pages = await Task.WhenAll(Page("FEmusic_explore"), Page("FEmusic_home"), Page("FEmusic_charts"));
            if (pages.All(p => p == null)) throw new HttpRequestException("The music listings couldn't be reached.");
            string Name(string title) => title switch { "Video charts" => "Charts", "Genres" => "Top charts by genre", _ => title };
            var all = pages.Where(p => p != null).SelectMany(p => p!).Select(s => s with { title = Name(s.title) })
                .GroupBy(s => s.title).Select(g => g.First())
                // Trending songs, then playlists and charts, then albums, then the other rows of songs.
                .OrderBy(s => s.title == "Trending" ? 0 : s.songs.Count > 0 ? 3 : s.collections[0].id.StartsWith("VL", StringComparison.Ordinal) ? 1 : 2).ToList();
            if (all.Count > 0) { homeSections = all; homeLoaded = DateTime.UtcNow; }
            return all;
        }
        finally { homeLock.Release(); }
    }

    // ---- Reading YouTube Music's answers ------------------------------------------------------------------
    private static IEnumerable<JsonElement> Find(JsonElement element, string name)
    {
        if (element.ValueKind == JsonValueKind.Array) { foreach (var child in element.EnumerateArray()) foreach (var found in Find(child, name)) yield return found; }
        else if (element.ValueKind == JsonValueKind.Object)
            foreach (var property in element.EnumerateObject())
            {
                if (property.NameEquals(name)) yield return property.Value;
                else foreach (var found in Find(property.Value, name)) yield return found;
            }
    }
    private static string Text(JsonElement element, string name) =>
        element.ValueKind == JsonValueKind.Object && element.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    private static string Runs(JsonElement text) =>
        text.ValueKind == JsonValueKind.Object && text.TryGetProperty("runs", out var runs) && runs.ValueKind == JsonValueKind.Array
            ? string.Concat(runs.EnumerateArray().Select(r => r.TryGetProperty("text", out var t) ? t.GetString() : "")) : "";
    private static List<string> Columns(JsonElement item, string name) =>
        item.TryGetProperty(name, out var columns) && columns.ValueKind == JsonValueKind.Array
            ? columns.EnumerateArray().Select(c => Find(c, "text").Select(Runs).FirstOrDefault() ?? "").ToList() : new();
    // "Artist • Album • 3:45" (search), "Artist • Album • 2013" (radio) or "Artist • 4M views" (trending); all but the artist may be missing.
    private static (string Artist, string Album, string Duration) Byline(string text)
    {
        var parts = text.Split(" • ", StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries).ToList();
        string duration = "";
        if (parts.Count > 1 && Time.IsMatch(parts[^1])) { duration = parts[^1]; parts.RemoveAt(parts.Count - 1); }
        else if (parts.Count > 2 && Regex.IsMatch(parts[^1], @"^\d{4}$")) parts.RemoveAt(parts.Count - 1);
        if (parts.Count > 1 && Count.IsMatch(parts[^1])) parts.RemoveAt(parts.Count - 1);
        return (parts.Count > 0 ? parts[0] : "", parts.Count > 1 ? parts[1] : "", duration);
    }
    private static string Thumb(JsonElement item)
    {
        var holder = item.TryGetProperty("thumbnail", out var thumbnail) ? thumbnail : item.TryGetProperty("thumbnailRenderer", out var renderer) ? renderer : default;
        string url = holder.ValueKind == JsonValueKind.Object
            ? Find(holder, "thumbnails").Where(t => t.ValueKind == JsonValueKind.Array).SelectMany(t => t.EnumerateArray())
                .Select(t => Text(t, "url")).LastOrDefault(u => u.StartsWith("https://", StringComparison.Ordinal)) ?? ""
            : "";
        return ThumbSize.Replace(url, "=w300-h300-l90-rj");
    }
    private static string BrowseId(JsonElement item) =>
        item.TryGetProperty("navigationEndpoint", out var nav) && nav.TryGetProperty("browseEndpoint", out var browse) ? Text(browse, "browseId") : "";

    // A row of a list: a song when it names a video to play.
    private static Track? TrackFromListItem(JsonElement item, string artistIfMissing = "", string albumIfMissing = "", string thumbIfMissing = "")
    {
        string id = item.TryGetProperty("playlistItemData", out var data) ? Text(data, "videoId") : "";
        var texts = Columns(item, "flexColumns");
        if (!VideoId.IsMatch(id) || texts.Count == 0 || texts[0].Length == 0) return null;
        var (artist, album, duration) = Byline(texts.Count > 1 ? texts[1] : "");
        if (album.Length == 0 && texts.Count > 2 && texts[2].Length > 0 && !Count.IsMatch(texts[2])) album = texts[2];
        if (duration.Length == 0) duration = Columns(item, "fixedColumns").FirstOrDefault(Time.IsMatch) ?? "";
        string thumb = Thumb(item);
        return new Track(id, texts[0], artist.Length > 0 ? artist : artistIfMissing, album.Length > 0 ? album : albumIfMissing, duration, thumb.Length > 0 ? thumb : thumbIfMissing);
    }
    // …and a playlist or an album when it opens one.
    private static Collection? CollectionFromListItem(JsonElement item)
    {
        string id = BrowseId(item);
        var texts = Columns(item, "flexColumns");
        if (!CollectionId.IsMatch(id) || texts.Count == 0 || texts[0].Length == 0) return null;
        return new Collection(id, texts[0], texts.Count > 1 ? texts[1] : "", Thumb(item));
    }
    // The same for a card of a carousel.
    private static Collection? CollectionFromCard(JsonElement card)
    {
        string id = BrowseId(card), title = card.TryGetProperty("title", out var t) ? Runs(t) : "";
        if (!CollectionId.IsMatch(id) || title.Length == 0) return null;
        return new Collection(id, title, card.TryGetProperty("subtitle", out var s) ? Runs(s) : "", Thumb(card));
    }
    private static Track? TrackFromCard(JsonElement card)
    {
        string id = card.TryGetProperty("navigationEndpoint", out var nav) && nav.TryGetProperty("watchEndpoint", out var watch) ? Text(watch, "videoId") : "";
        string title = card.TryGetProperty("title", out var t) ? Runs(t) : "";
        if (!VideoId.IsMatch(id) || title.Length == 0) return null;
        var (artist, _, _) = Byline(card.TryGetProperty("subtitle", out var s) ? Runs(s) : "");
        return new Track(id, title, artist, "", "", Thumb(card));
    }
}
