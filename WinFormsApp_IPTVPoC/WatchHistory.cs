using System.Text.Json;

namespace WinFormsApp_IPTVPoC;

internal sealed class WatchProgress
{
    public string Url { get; set; } = "";
    public string EpisodeName { get; set; } = "";
    public int? Season { get; set; }
    public int? Episode { get; set; }
    public long PositionMs { get; set; }
    public long DurationMs { get; set; }
    public bool Completed { get; set; }
    public DateTime UpdatedUtc { get; set; }
}
internal sealed class WatchHistory
{
    private readonly string path;
    private Dictionary<string, WatchProgress> entries = new();
    public WatchHistory(string path)
    {
        this.path = path;
        try { if (File.Exists(path)) entries = JsonSerializer.Deserialize<Dictionary<string, WatchProgress>>(File.ReadAllText(path)) ?? new(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
    }
    public WatchProgress? Get(ChannelItem series) => entries.GetValueOrDefault(SeriesCatalog.Key(series));
    public bool Save(ChannelItem item, long position, long duration, bool ended = false)
    {
        if (item.Kind != "Series" || (position < 0 && !ended)) return true;
        entries[SeriesCatalog.Key(item)] = new WatchProgress
        {
            Url = item.Url, EpisodeName = item.Name, Season = item.SeasonNumber, Episode = item.EpisodeNumber,
            PositionMs = Math.Max(0, ended ? duration : position), DurationMs = Math.Max(0, duration), UpdatedUtc = DateTime.UtcNow,
            Completed = ended || (duration > 0 && position >= duration - Math.Min(30000, duration / 50))
        };
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(path + ".tmp", JsonSerializer.Serialize(entries)); File.Move(path + ".tmp", path, true); return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { return false; }
    }
    internal static (ChannelItem? Episode, long Position) Resolve(ChannelItem series, WatchProgress? progress)
    {
        if (progress == null) return (null, 0);
        var episodes = series.Episodes.OrderBy(e => e.SeasonNumber ?? int.MaxValue).ThenBy(e => e.EpisodeNumber ?? int.MaxValue).ToList();
        var match = episodes.FirstOrDefault(e => e.Url == progress.Url)
            ?? (progress.Season.HasValue && progress.Episode.HasValue ? episodes.FirstOrDefault(e => e.SeasonNumber == progress.Season && e.EpisodeNumber == progress.Episode) : episodes.FirstOrDefault(e => e.Name == progress.EpisodeName));
        if (match == null) return (null, 0);
        if (progress.Completed) return (episodes.Skip(episodes.IndexOf(match)+1).FirstOrDefault(), 0);
        return (match, Math.Max(0, progress.PositionMs));
    }
}
