using System.Text.RegularExpressions;

namespace STREAM;

internal static class PlaylistParser
{
    internal static string RootCategory(string group)
    {
        if (string.IsNullOrWhiteSpace(group)) return "Other";
        group = Regex.Replace(group.Trim(), @"\s+", " ");
        string root = Regex.Split(group, @"[;:|/>]|\s+[-–—]\s+").FirstOrDefault(s => !string.IsNullOrWhiteSpace(s))?.Trim() ?? "Other";
        return System.Globalization.CultureInfo.InvariantCulture.TextInfo.ToTitleCase(root.ToLowerInvariant());
    }

    internal static bool IsKidsCategory(string group) => Regex.IsMatch(group, @"\b(kids?|children(?:'s)?|preschool)\b", RegexOptions.IgnoreCase);

    internal static List<ChannelItem> Parse(string data)
    {
        var result = new List<ChannelItem>(); string? info = null;
        foreach (string raw in data.Split('\n'))
        {
            string line = raw.Trim();
            if (line.StartsWith("#EXTINF:", StringComparison.OrdinalIgnoreCase)) { info = line; continue; }
            if (line.Length == 0 || line.StartsWith('#')) continue;
            if (info == null) continue;
            if (Uri.TryCreate(line, UriKind.Absolute, out var uri) && (uri.Scheme == "http" || uri.Scheme == "https"))
            {
                string group = Attribute(info, "group-title");
                string artwork = System.Net.WebUtility.HtmlDecode(Attribute(info, "tvg-logo"));
                if (!Uri.TryCreate(artwork, UriKind.Absolute, out var imageUri) || (imageUri.Scheme != "http" && imageUri.Scheme != "https")) artwork = "";
                int comma = -1; bool quoted = false;
                for (int i = 0; i < info.Length; i++) { if (info[i] == '"') quoted = !quoted; if (info[i] == ',' && !quoted) { comma = i; break; } }
                // Infer media type from the original group, before condensing its display category.
                string kind = Regex.IsMatch(group, "series|seasons|episodes", RegexOptions.IgnoreCase) || uri.AbsolutePath.Contains("/series/", StringComparison.OrdinalIgnoreCase) ? "Series" : Regex.IsMatch(group, "movies|vod|cinema", RegexOptions.IgnoreCase) || uri.AbsolutePath.Contains("/movie/", StringComparison.OrdinalIgnoreCase) ? "Movies" : "Live TV";
                var item = new ChannelItem { Name = comma >= 0 ? info[(comma+1)..].Trim() : "Untitled channel", Group = RootCategory(group), IsKids = IsKidsCategory(group), SourceGroup = group, ArtworkUrl = artwork, Url = line, Kind = kind, TvgId = Attribute(info, "tvg-id"), StreamId = StreamIdOf(uri), PlaylistIndex = result.Count };
                SeriesCatalog.Enrich(item, Attribute(info, "series-name"), Attribute(info, "season-number"), Attribute(info, "episode-number"));
                result.Add(item);
            }
            info = null;
        }
        return result;
    }
    // Xtream-style servers name each stream by a number they hand out in order (".../movie/user/pass/123456.mkv"),
    // so a higher number was uploaded later. -1 when the address has no such number.
    private static readonly Regex StreamNumber = new(@"/(\d{1,12})(?:\.[A-Za-z0-9]{2,5})?$", RegexOptions.Compiled);
    internal static long StreamIdOf(Uri uri) => StreamNumber.Match(uri.AbsolutePath) is { Success: true } m && long.TryParse(m.Groups[1].Value, out long id) ? id : -1;
    private static string Attribute(string info, string name) => Regex.Match(info, "(?:^|\\s)" + Regex.Escape(name) + "\\s*=\\s*\"([^\"]*)\"", RegexOptions.IgnoreCase).Groups[1].Value;
}

public sealed class ChannelItem
{
    // Radio cards: country, then the first couple of genre tags.
    private string RadioSubtitle => string.Join("  ·  ", new[] { Group }.Concat(SourceGroup.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Take(2)));
    public string Name { get; set; } = "";
    private string? sortKey, orderKey, sortKeyName;
    /// <summary>Alphabetical sort key for <see cref="Name"/>, computed once per name.</summary>
    public string SortKey { get { SyncSortKeys(); return sortKey!; } }
    internal string OrderKey { get { SyncSortKeys(); return orderKey!; } }
    private void SyncSortKeys()
    {
        string name = Name;
        if (ReferenceEquals(sortKeyName, name)) return;
        string key = LibrarySort.MakeKey(name);
        sortKey = key; orderKey = LibrarySort.OrderKey(key, name); sortKeyName = name;
    }
    public string Group { get; set; } = "Other";
    public string SourceGroup { get; set; } = "";
    public string ArtworkUrl { get; set; } = "";
    public string Url { get; set; } = "";
    public string Kind { get; set; } = "Live TV";
    public bool Favorite { get; set; }
    public bool IsKids { get; set; }
    public bool IsNews { get; set; } // From the free live news directory rather than the user's playlist.
    public string TvgId { get; set; } = ""; // The playlist's tvg-id, e.g. "CNN.us@SD" (iptv-org channel and feed).
    /// <summary>Languages of a live channel (see <see cref="LanguageIndex"/>); empty when unknown.</summary>
    public string[] Languages { get; set; } = Array.Empty<string>();
    public string SeriesTitle { get; set; } = "";
    public string EpisodeTitle { get; set; } = "";
    public int? SeasonNumber { get; set; }
    public int? EpisodeNumber { get; set; }
    public List<ChannelItem> Episodes { get; set; } = new();
    public string StationId { get; set; } = ""; // Radio Browser station id, used to report plays.
    /// <summary>The server's number for the stream (higher is newer on Xtream-style servers); -1 when unknown.</summary>
    public long StreamId { get; set; } = -1;
    /// <summary>Position in the merged playlists; later entries count as newer when there is no stream number.</summary>
    public int PlaylistIndex { get; set; }
    public string ResumeSummary { get; set; } = "";
    public double Progress { get; set; } // 0..1 watched fraction for the card progress bar; 0 hides it.
    public string CardTitle => Episodes.Count == 0 && EpisodeNumber.HasValue ? $"E{EpisodeNumber:00}  ·  {(EpisodeTitle.Length > 0 ? EpisodeTitle : SeriesTitle)}" : Name;
    private string EpisodeSummary
    {
        get
        {
            int seasons = Episodes.Where(e => e.SeasonNumber.HasValue).Select(e => e.SeasonNumber).Distinct().Count();
            string text = Episodes.Count == 1 ? "1 episode" : $"{Episodes.Count} episodes";
            return seasons == 0 ? text : text + (seasons == 1 ? " · 1 season" : $" · {seasons} seasons");
        }
    }
    public string CardSubtitle => Kind == "Radio" ? RadioSubtitle : IsNews ? (Group == "Featured" ? "Free live news" : Group + "  ·  news") : ResumeSummary.Length > 0 ? ResumeSummary : Episodes.Count > 0 ? EpisodeSummary : Kind == "Series" ? SeriesCatalog.SeasonLabel(SeasonNumber) : Group;
}

// Alphabetical library order. Case, accents, a leading "The" and a channel tag such as "US:" or "[UK]" are
// ignored; titles that start with a digit or a non-Latin letter come first, under "#".
internal static class LibrarySort
{
    internal const string Letters = "#ABCDEFGHIJKLMNOPQRSTUVWXYZ";
    private static readonly Regex Tag = new(@"^\s*(?:\[[A-Z]{2,3}\]|\|[A-Z]{2,3}\||[A-Z]{2,3}\s*[|:])\s*", RegexOptions.Compiled);
    internal static string MakeKey(string name)
    {
        string text = Tag.Replace(name, "").Normalize(System.Text.NormalizationForm.FormD);
        var key = new System.Text.StringBuilder(text.Length);
        foreach (char c in text)
        {
            if (System.Globalization.CharUnicodeInfo.GetUnicodeCategory(c) == System.Globalization.UnicodeCategory.NonSpacingMark) continue;
            if (key.Length == 0 && !char.IsLetterOrDigit(c)) continue; // leading quotes, dots, symbols
            key.Append(char.ToUpperInvariant(c));
        }
        string result = key.ToString();
        return result.StartsWith("THE ", StringComparison.Ordinal) && result.Length > 4 ? result[4..].TrimStart() : result;
    }
    internal static char Letter(ChannelItem item) => item.SortKey is { Length: > 0 } k && k[0] is >= 'A' and <= 'Z' ? k[0] : '#';
    internal static int Rank(char letter) => Math.Max(0, Letters.IndexOf(letter));
    /// <summary>One string that orders "#" titles first, then by sort key, then by full name.</summary>
    internal static string OrderKey(string sortKey, string name) => (sortKey.Length > 0 && sortKey[0] is >= 'A' and <= 'Z' ? "1" : "0") + sortKey + "\u0001" + name.ToUpperInvariant();
    private static readonly Comparison<ChannelItem> Compare = (a, b) => string.CompareOrdinal(a.OrderKey, b.OrderKey);
    /// <summary>
    /// A–Z copy of the items. Playlists can hold hundreds of thousands of entries, so the library is sorted once when
    /// it loads; a filtered view of it is then already in order, which this checks in one pass instead of sorting.
    /// </summary>
    internal static List<ChannelItem> Order(IEnumerable<ChannelItem> items)
    {
        var list = items.ToList();
        for (int i = 1; i < list.Count; i++)
            if (Compare(list[i-1], list[i]) > 0) { list.Sort(Compare); break; }
        return list;
    }
    /// <summary>Newest first: by the server's stream number, then by playlist position (later is newer).</summary>
    internal static List<ChannelItem> Newest(IEnumerable<ChannelItem> items) =>
        items.OrderByDescending(c => c.StreamId).ThenByDescending(c => c.PlaylistIndex).ToList();
}

internal static class LibraryFilter
{
    internal static bool InView(ChannelItem channel, string view) => view switch
    {
        "Kids" => channel.IsKids,
        "Favorites" => channel.Favorite,
        _ => !channel.IsKids && channel.Kind == view
    };
}
