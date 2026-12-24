namespace STREAM;

public class AppSettings
{
    public List<string> Playlists { get; set; } = new() { "https://iptv-org.github.io/iptv/index.m3u" };
    public string MetadataSource { get; set; } = "TVmaze";
    public int LastSelectedIndex { get; set; }
    public string ThemeName { get; set; } = "Midnight";
    public List<ThemePalette> CustomThemes { get; set; } = new();
    public bool LoadAllPlaylists { get; set; } = true; // After the selected playlist, merge in the others.
    public HashSet<string> Favorites { get; set; } = new(StringComparer.Ordinal);
    public int[]? WindowBounds { get; set; } // x, y, width, height of the restored (non-maximized) window
    public bool WindowMaximized { get; set; }
    public string LiveLanguage { get; set; } = ""; // Live TV language filter; empty for all languages
    public string RadioVisuals { get; set; } = "off"; // music visuals while radio plays: off, psychedelic, spectrum, oscilloscope or rings
    public string MovieSort { get; set; } = "newest"; // Movies order: "newest" (last uploaded first) or "az"
    public string AudioTrack { get; set; } = ""; // audio track last chosen (its name, usually the language); empty leaves it to the stream
    public string SubtitleTrack { get; set; } = ""; // subtitles last chosen, "off" for none; empty leaves it to the stream
}
