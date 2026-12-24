using System.Text.RegularExpressions;

namespace STREAM;

/// <summary>An audio track or a set of subtitles in what is playing: VLC's id and a readable, unique name.</summary>
internal readonly record struct TrackInfo(int Id, string Name);

// Names VLC's tracks for people, and finds the track that matches a remembered choice in another film or episode.
internal static class TrackChoice
{
    /// <summary>The remembered choice for "no subtitles".</summary>
    public const string Off = "off";

    /// <summary>VLC's list without its "Disable" entry; "Track 1 - [English]" becomes "English", and repeats are numbered.</summary>
    public static List<TrackInfo> Name(IEnumerable<(int Id, string? Name)> tracks)
    {
        var list = new List<TrackInfo>(); var used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (id, raw) in tracks)
        {
            if (id < 0) continue;
            string name = Regex.Replace((raw ?? "").Trim(), @"^Track \d+ - \[(.+)\]$", "$1");
            if (name.Length == 0) name = $"Track {list.Count + 1}";
            string unique = name;
            for (int n = 2; !used.Add(unique); n++) unique = $"{name} ({n})";
            list.Add(new TrackInfo(id, unique));
        }
        return list;
    }

    /// <summary>The track for a remembered name: the same name, else the first in the same language; null if there is none.</summary>
    public static int? Find(IReadOnlyList<TrackInfo> tracks, string wanted)
    {
        if (wanted.Length == 0) return null;
        foreach (var t in tracks) if (t.Name.Equals(wanted, StringComparison.OrdinalIgnoreCase)) return t.Id;
        string language = Language(wanted);
        foreach (var t in tracks) if (Language(t.Name).Equals(language, StringComparison.OrdinalIgnoreCase)) return t.Id;
        return null;
    }

    // "Commentary - [English]" and "English (2)" are both English.
    private static string Language(string name)
    {
        var inBrackets = Regex.Match(name, @"\[([^\]]+)\](?: \(\d+\))?$");
        return inBrackets.Success ? inBrackets.Groups[1].Value : Regex.Replace(name, @" \(\d+\)$", "");
    }
}
