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
                var item = new ChannelItem { Name = comma >= 0 ? info[(comma+1)..].Trim() : "Untitled channel", Group = RootCategory(group), IsKids = IsKidsCategory(group), SourceGroup = group, ArtworkUrl = artwork, Url = line, Kind = kind };
                SeriesCatalog.Enrich(item, Attribute(info, "series-name"), Attribute(info, "season-number"), Attribute(info, "episode-number"));
                result.Add(item);
            }
            info = null;
        }
        return result;
    }
    private static string Attribute(string info, string name) => Regex.Match(info, "(?:^|\\s)" + Regex.Escape(name) + "\\s*=\\s*\"([^\"]*)\"", RegexOptions.IgnoreCase).Groups[1].Value;
}

public sealed class ChannelItem
{
    // Radio cards: country, then the first couple of genre tags.
    private string RadioSubtitle => string.Join("  ·  ", new[] { Group }.Concat(SourceGroup.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries).Take(2)));
    public string Name { get; set; } = "";
    public string Group { get; set; } = "Other";
    public string SourceGroup { get; set; } = "";
    public string ArtworkUrl { get; set; } = "";
    public string Url { get; set; } = "";
    public string Kind { get; set; } = "Live TV";
    public bool Favorite { get; set; }
    public bool IsKids { get; set; }
    public bool IsNews { get; set; } // From the free live news directory rather than the user's playlist.
    public string SeriesTitle { get; set; } = "";
    public string EpisodeTitle { get; set; } = "";
    public int? SeasonNumber { get; set; }
    public int? EpisodeNumber { get; set; }
    public List<ChannelItem> Episodes { get; set; } = new();
    public string StationId { get; set; } = ""; // Radio Browser station id, used to report plays.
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

internal static class LibraryFilter
{
    internal static bool InView(ChannelItem channel, string view) => view switch
    {
        "Kids" => channel.IsKids,
        "Favorites" => channel.Favorite,
        _ => !channel.IsKids && channel.Kind == view
    };
}
