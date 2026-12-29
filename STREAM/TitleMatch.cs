using System.Globalization;
using System.Text.RegularExpressions;

namespace STREAM;

/// <summary>
/// Picks one search result when several come back for a title: the closest name and year first, then, among
/// equally close ones, the one with the most information. (metadata.js does the same in the web app.)
/// </summary>
internal static class TitleMatch
{
    /// <summary>How many equally close results have their details loaded and compared.</summary>
    internal const int Compared = 3;
    /// <summary>Closeness up to here is the same title; beyond it the pick is only a best guess.</summary>
    internal const int SureUpTo = 3;

    /// <param name="Sure">False for a best guess, which should not be remembered as the title's match.</param>
    /// <param name="Tied">How many results were equally close.</param>
    internal readonly record struct Pick<T>(T? Best, bool Sure, int Tied) where T : class;

    /// <summary>0 is the same name and year; higher is further off; null is a different title.</summary>
    internal static int? Closeness(string playlistTitle, string name, string matchYear)
    {
        var wanted = MovieCatalog.Lookup(playlistTitle);
        int year = 0;
        if (wanted.Year.Length > 0)
            year = matchYear.Length >= 4 && int.TryParse(matchYear[..4], out int found) ? Math.Abs(found - int.Parse(wanted.Year, CultureInfo.InvariantCulture)) switch { 0 => 0, 1 => 1, _ => 4 } : 1;
        string a = Words(wanted.Title), b = Words(name);
        if (a.Length == 0 || b.Length == 0) return null;
        if (a.Replace(" ", "") == b.Replace(" ", "")) return year;
        a = Loose(a); b = Loose(b);
        if (a.Replace(" ", "") == b.Replace(" ", "")) return 2 + year;
        return year < 4 && (a.StartsWith(b + " ", StringComparison.Ordinal) || b.StartsWith(a + " ", StringComparison.Ordinal)) ? 8 + year : null;
    }
    private static string Words(string text) => Regex.Replace(Regex.Replace(text, @"['’‘]", ""), @"[^\p{L}\p{N}&]+", " ").Trim().ToUpperInvariant();
    private static string Loose(string words) => Regex.Replace(Regex.Replace(words, @"\s*&\s*", " AND "), @"^(?:THE|AN|A) (?=.)", "").Trim();

    /// <summary>How much there is to show for a movie. Votes count too: they tell the well-known film from a namesake.</summary>
    internal static double Information(MovieMetadata m) => Information(m.Description, m.Facts, m.Poster, CastMember.FromText(m.Cast).Count);
    /// <param name="lastSeason">The playlist's highest season; a show without that many seasons is unlikely to be the right one.</param>
    internal static double Information(SeriesMetadata s, double popularity, int lastSeason)
    {
        double score = Information(s.Description, s.Facts, s.Poster, Math.Max(s.CastMembers.Count, CastMember.FromText(s.Cast).Count)) + Math.Min(s.Episodes.Count, 100) / 20.0 + popularity / 10;
        return s.Episodes.Count > 0 && s.Episodes.Max(e => e.Season) < lastSeason ? score - 30 : score;
    }
    private static double Information(string description, string facts, string poster, int cast)
    {
        double.TryParse(Regex.Match(facts, @"^IMDb votes: ([\d,]+)", RegexOptions.Multiline).Groups[1].Value, NumberStyles.AllowThousands, CultureInfo.InvariantCulture, out double votes);
        return Math.Min(description.Length, 600) / 100.0 + facts.Split('\n', StringSplitOptions.RemoveEmptyEntries).Length + (poster.Length > 0 ? 3 : 0) + Math.Min(cast, 10) / 2.0 + Math.Log10(1 + votes) * 3;
    }

    /// <param name="popularity">Decides which of many equally close results are compared; 0 keeps the search's own order.</param>
    /// <param name="information">Loads a result's details and says how much information it has.</param>
    internal static async Task<Pick<T>> Choose<T>(IEnumerable<T> found, Func<T, int?> closeness, Func<T, double> popularity, Func<T, Task<double>> information, CancellationToken token) where T : class
    {
        var closest = found.Select(m => (Match: m, Closeness: closeness(m))).Where(m => m.Closeness != null).GroupBy(m => m.Closeness!.Value).MinBy(g => g.Key);
        if (closest == null) return default;
        var tied = closest.Select(m => m.Match).OrderByDescending(popularity).ToList();
        bool sure = closest.Key <= SureUpTo;
        if (tied.Count == 1) return new(tied[0], sure, 1);
        T best = tied[0]; double most = double.MinValue;
        foreach (var match in tied.Take(Compared))
        {
            try { double has = await information(match); if (has > most) { most = has; best = match; } }
            catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException || (ex is OperationCanceledException && !token.IsCancellationRequested)) { sure = false; } // compare again next time
            token.ThrowIfCancellationRequested();
        }
        return new(best, sure, tied.Count);
    }
    /// <summary>What the page says about a pick, or "" when there was nothing to choose between.</summary>
    internal static string Note<T>(Pick<T> pick) where T : class => pick.Tied > 1
        ? $"{pick.Tied} titles match this name. This one has the most information; choose another above if it isn't right."
        : pick.Sure ? "" : "This is the closest match. Choose another above if it isn't right.";
}
