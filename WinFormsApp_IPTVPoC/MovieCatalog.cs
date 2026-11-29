using System.Text.RegularExpressions;

namespace WinFormsApp_IPTVPoC;

internal sealed class MovieMetadata
{
    public string ImdbId { get; set; } = "";
    public string Name { get; set; } = "";
    public string Year { get; set; } = "";
    public string Poster { get; set; } = "";
    public string Description { get; set; } = "";
    public string Cast { get; set; } = "";
    public string Facts { get; set; } = "";
    public DateTime CachedUtc { get; set; }
    public string MatchLabel => $"{Name} ({Year}) · {ImdbId}";
}
internal static class MovieCatalog
{
    internal static (string Title, string Year) Lookup(string title)
    {
        string clean = Regex.Replace(title.Trim(), @"^\s*(?:\[[A-Z]{2,3}\]|[A-Z]{2,3}\s*[|:])\s*", "");
        clean = Regex.Replace(clean, @"\s*(?:\[|\()?\b(?:2160p|1080p|720p|4K|UHD|FHD|HD)\b(?:\]|\))?\s*$", "", RegexOptions.IgnoreCase).Trim();
        var year = Regex.Match(clean, @"\s*[\[(](?<year>(?:19|20)\d{2})[\])]\s*$");
        return (year.Success ? clean[..year.Index].Trim() : clean, year.Success ? year.Groups["year"].Value : "");
    }
    internal static string Key(ChannelItem movie) => "movie:"+(movie.IsKids ? "kids:" : "general:")+Regex.Replace(movie.Name.Trim(), @"\s+", " ").ToUpperInvariant();
    internal static bool IsExactMatch(string playlistTitle, MovieMetadata match)
    {
        var query=Lookup(playlistTitle);
        string Normalize(string value) => Regex.Replace(value,@"[^\p{L}\p{N}]", "").ToUpperInvariant();
        return Normalize(query.Title)==Normalize(match.Name) && (query.Year.Length==0 || query.Year==match.Year);
    }
}
