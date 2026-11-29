using System.Text.RegularExpressions;

namespace WinFormsApp_IPTVPoC;

internal static class SeriesCatalog
{
    private static readonly Regex EpisodePattern = new(@"(?<![\p{L}\p{N}])(?:S(?<season>\d{1,4})\s*[. _/-]*E(?<episode>\d{1,4})|(?<season>\d{1,4})x(?<episode>\d{1,4})|Season\s+(?<season>\d{1,4})\s*[-:,. ]*Episode\s+(?<episode>\d{1,4}))(?!\d)", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    internal static void Enrich(ChannelItem item, string seriesName = "", string season = "", string episode = "")
    {
        if (item.Kind != "Series") return;
        var match = EpisodePattern.Match(item.Name);
        item.SeasonNumber = Number(season) ?? (match.Success ? Number(match.Groups["season"].Value) : null);
        item.EpisodeNumber = Number(episode) ?? (match.Success ? Number(match.Groups["episode"].Value) : null);
        string title = match.Success ? item.Name[..match.Index].Trim(' ', '-', ':', '.', '|', '_') : item.Name.Trim();
        item.SeriesTitle = !string.IsNullOrWhiteSpace(seriesName) ? seriesName.Trim() : title.Length > 0 ? title : item.Name;
        item.EpisodeTitle = match.Success ? item.Name[(match.Index+match.Length)..].Trim(' ', '-', ':', '.', '|', '_') : "";
    }
    private static int? Number(string value) => int.TryParse(value, out int number) && number >= 0 ? number : null;
    internal static IEnumerable<ChannelItem> Cards(IEnumerable<ChannelItem> source, string search)
    {
        var entries = source.ToList();
        foreach (var item in entries.Where(c => c.Kind != "Series"))
            if (item.Name.Contains(search, StringComparison.OrdinalIgnoreCase)) yield return item;
        foreach (var group in entries.Where(c => c.Kind == "Series").GroupBy(c => (c.IsKids ? "kids:" : "general:") + Regex.Replace(string.IsNullOrWhiteSpace(c.SeriesTitle) ? c.Name.Trim() : c.SeriesTitle, @"\s+", " "), StringComparer.OrdinalIgnoreCase))
        {
            var episodes = group.OrderBy(c => c.SeasonNumber ?? int.MaxValue).ThenBy(c => c.EpisodeNumber ?? int.MaxValue).ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase).ToList();
            if (!episodes.Any(c => c.Name.Contains(search, StringComparison.OrdinalIgnoreCase) || c.SeriesTitle.Contains(search, StringComparison.OrdinalIgnoreCase))) continue;
            var first = episodes[0];
            yield return new ChannelItem
            {
                Name = string.IsNullOrWhiteSpace(first.SeriesTitle) ? first.Name : first.SeriesTitle,
                SeriesTitle = first.SeriesTitle, Kind = "Series", Group = first.Group, IsKids = first.IsKids,
                ArtworkUrl = episodes.FirstOrDefault(c => c.ArtworkUrl.Length > 0)?.ArtworkUrl ?? "",
                Favorite = episodes.All(c => c.Favorite), Episodes = episodes
            };
        }
    }
    internal static string Key(ChannelItem item) => (item.IsKids ? "kids:" : "general:") + Regex.Replace(string.IsNullOrWhiteSpace(item.SeriesTitle) ? item.Name.Trim() : item.SeriesTitle.Trim(), @"\s+", " ").ToUpperInvariant();
    internal static ChannelItem? FirstEpisode(IEnumerable<ChannelItem> episodes)
    {
        var items = episodes.ToList();
        return items.FirstOrDefault(e => e.SeasonNumber == 1 && e.EpisodeNumber == 1)
            ?? items.Where(e => e.SeasonNumber > 0).OrderBy(e => e.SeasonNumber).ThenBy(e => e.EpisodeNumber ?? int.MaxValue).FirstOrDefault()
            ?? items.FirstOrDefault();
    }
    internal static string SeasonLabel(int? season) => season.HasValue ? season == 0 ? "Specials" : $"Season {season}" : "Other episodes";
}
