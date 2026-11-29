namespace WinFormsApp_IPTVPoC;

public class AppSettings
{
    public List<string> Playlists { get; set; } = new() { "https://iptv-org.github.io/iptv/index.m3u" };
    public string MetadataSource { get; set; } = "TVmaze";
    public int LastSelectedIndex { get; set; }
    public HashSet<string> Favorites { get; set; } = new(StringComparer.Ordinal);
    public int[]? WindowBounds { get; set; } // x, y, width, height of the restored (non-maximized) window
    public bool WindowMaximized { get; set; }
}
