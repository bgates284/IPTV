using System.Globalization;
using System.Text.RegularExpressions;

namespace STREAM;

// Free live news. "Featured" is a fixed list of official, free 24/7 news streams (the broadcasters' own
// CDNs or their free ad-supported channels), so it works even offline from the catalogue. The worldwide
// list comes from iptv-org's public news playlist (https://github.com/iptv-org/iptv), cached for a day,
// minus subscription networks, known re-stream hosts, and geo-blocked or part-time feeds.
internal sealed class NewsDirectory : IDisposable
{
    public const string Featured = "Featured";
    private const string CatalogueUrl = "https://iptv-org.github.io/iptv/categories/news.m3u";
    private static readonly (string Name, string Id, string Url)[] FeaturedChannels =
    {
        ("CBS News 24/7", "CBSNews247.us", "https://jmp2.uk/plu-6350fdd266e9ea0007bedec5.m3u8"),
        ("ABC News Live", "ABCNewsLive1.us", "https://abcnews-livestreams.akamaized.net/out/v1/42a9b78d0a1f4b6599bbdfb1ae512bc4/abcn-live-01-cmaf-manifest/abcn-live-01-index.m3u8"),
        ("NBC News NOW", "NBCNewsNOW.us", "https://d1si3n1st4nkgb.cloudfront.net/10502/88896001/hls/master.m3u8?ads.xumo_channelId=88896001"),
        ("LiveNOW from FOX", "LiveNOWfromFOX.us", "https://aka-live1050.delivery.roku.com/eaf7d889-16e0-4c14-a299-a2932df9f467/t2-origin/out/v1/live.m3u8"),
        ("Scripps News", "ScrippsNews.us", "https://aka-live1050.delivery.roku.com/a48b72c9-5755-4ede-9dac-9e51e4ca5cc8/t2-origin/out/v1/live.m3u8"),
        ("Newsmax", "NewsmaxTV.us", "https://nmx1ota.akamaized.net/hls/live/2107010/Live_1/index.m3u8"),
        ("Bloomberg Television", "BloombergTV.us", "https://www.bloomberg.com/media-manifest/streams/us.m3u8"),
        ("Reuters", "ReutersTV.us", "https://amg00453-reuters-amg00453c1-rakuten-uk-2110.playouts.now.amagi.tv/playlist/amg00453-reuters-reuters-rakutenuk/playlist.m3u8"),
        ("Cheddar News", "CheddarNews.us", "https://hls.livecdn.io/cheddar.com/cheddar/playlist.m3u8"),
        ("Free Speech TV", "FreeSpeechTV.us", "https://na.linear.zype.com/f2f02a72-71d0-45f3-829f-4ae51f721102/86ef0177-697d-41c4-be57-c4d1a2b83cad-hls4/live.m3u8"),
        ("CBC News", "CBCNewsNetwork.ca", "https://aka-live1050.delivery.roku.com/0c24a9ef-e9c3-485c-bf68-3f1ae5ef3e85/t2-origin/out/v1/live.m3u8"),
        ("Al Jazeera English", "AlJazeera.qa", "https://live-hls-apps-aje-fa.getaj.net/AJE/index.m3u8"),
        ("DW English", "DW.de", "https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8"),
        ("France 24 English", "France24.fr", "https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8"),
        ("Euronews English", "EuronewsEnglish.fr", "https://jmp2.uk/plu-61de96114757070008d33cae.m3u8"),
        ("GB News", "GBNews.uk", "https://amg01076-lightningintern-gbnewsau-samsungau-et7fz.amagi.tv/playlist/amg01076-lightningintern-gbnewsau-samsungau/playlist.m3u8"),
        ("Africanews", "AfricanewsEnglish.fr", "https://cdn-euronews.akamaized.net/live/eds/africanews-en/25049/index.m3u8"),
        ("TRT World", "TRTWorld.tr", "https://tv-trtworld.medya.trt.com.tr/master.m3u8"),
        ("Al Arabiya English", "AlArabiyaEnglish.sa", "https://live.alarabiya.net/alarabiapublish/english/playlist_dvr.m3u8"),
        ("i24NEWS English", "i24NEWSEnglishWorld.il", "https://hlspackager.akamaized.net/live/DB/i24_ENGLISH/HLS/i24_ENGLISH.m3u8"),
        ("NHK World-Japan", "NHKWorldJapan.jp", "https://masterpl.hls.nhkworld.jp/hls/w/live/smarttv.m3u8"),
        ("CNA", "CNA.sg", "https://d2e1asnsl7br7b.cloudfront.net/7782e205e72f43aeb4a48ec97f66ebbe/index.m3u8"),
        ("WION", "WION.in", "http://vg-zeefta.akamaized.net/ptnr-yupptv/title-wion/v1/master/611d79b11b77e2f571934fd80ca1413453772ac7/20c3c0d9-0256-43fe-bca6-70fdd490b957/main.m3u8"),
        ("Arirang TV", "ArirangTV.kr", "http://amdlive-ch01.ctnd.com.edgesuite.net/arirang_1ch/smil:arirang_1ch.smil/playlist.m3u8"),
        ("CGTN", "CGTN.cn", "https://amg00405-rakutentv-cgtn-rakuten-i9tar.amagi.tv/master.m3u8"),
        ("ABC News Australia", "ABCNews.au", "https://abc-news-dmd-streams-1.akamaized.net/out/v1/701126012d044971b3fa89406a440133/index.m3u8"),
        ("Sky News Extra", "SkyNewsExtra3.au", "https://skynewsau-live.akamaized.net/hls/live/2002691/skynewsau-extra3/master.m3u8"),
    };
    // Unofficial re-broadcast hosts, and subscription networks whose free-looking copies are re-streams.
    private static readonly string[] BlockedHosts = { "aynaott", "freem3u", "antik.sk", "mcquack", "smartplaytv", "pishow", "bozztv", "ssh101" };
    private static readonly Regex PaidNetworks = new(@"^(CNN( HD| Headlines| International.*)?|Fox News Channel|Fox Business.*|MSNBC|CNBC|HLN|BBC News (UK|North America|Europe|South Asia|Africa).*)$", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex Quality = new(@"\s*\((\d{3,4}[pi])\)\s*$", RegexOptions.Compiled);
    private readonly HttpClient http;
    private readonly string cacheFolder;

    public NewsDirectory(string cacheFolder, HttpMessageHandler? handler = null)
    {
        this.cacheFolder = cacheFolder;
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.Timeout = TimeSpan.FromSeconds(20);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
    }

    /// <summary>The featured channels alone, available instantly and without a network request.</summary>
    public static List<ChannelItem> FeaturedOnly() => FeaturedChannels.Select(f => Item(f.Name, f.Url, Featured, "", f.Id)).ToList();

    /// <summary>Featured channels (with logos when the catalogue has them) followed by worldwide news channels.</summary>
    public async Task<List<ChannelItem>> Load(CancellationToken token)
    {
        string path = Path.Combine(cacheFolder, "news.m3u");
        string? cached = null;
        try { if (File.Exists(path)) cached = await File.ReadAllTextAsync(path, token); }
        catch (IOException) { } catch (UnauthorizedAccessException) { }
        if (cached != null && File.GetLastWriteTimeUtc(path) > DateTime.UtcNow.AddDays(-1)) return Parse(cached);
        try
        {
            string text = await http.GetStringAsync(CatalogueUrl, token);
            if (!text.TrimStart().StartsWith("#EXTM3U", StringComparison.Ordinal)) throw new HttpRequestException("Not a playlist");
            try { Directory.CreateDirectory(cacheFolder); await File.WriteAllTextAsync(path, text, CancellationToken.None); }
            catch (IOException) { } catch (UnauthorizedAccessException) { }
            return Parse(text);
        }
        catch (Exception ex) when (cached != null && (ex is HttpRequestException || (ex is OperationCanceledException && !token.IsCancellationRequested))) { return Parse(cached); }
    }

    internal static List<ChannelItem> Parse(string playlist)
    {
        var featured = FeaturedOnly();
        var featuredIds = FeaturedChannels.Select(f => f.Id).ToHashSet(StringComparer.OrdinalIgnoreCase);
        var seen = new HashSet<string>(featured.Select(f => f.Url), StringComparer.Ordinal);
        var names = new HashSet<string>(featured.Select(f => f.Name), StringComparer.OrdinalIgnoreCase);
        var logos = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var worldwide = new List<ChannelItem>();
        var lines = playlist.Split('\n');
        for (int i = 0; i < lines.Length; i++)
        {
            string line = lines[i].Trim();
            if (!line.StartsWith("#EXTINF", StringComparison.OrdinalIgnoreCase)) continue;
            bool needsOptions = false; int j = i + 1;
            for (; j < lines.Length && lines[j].TrimStart().StartsWith('#'); j++) needsOptions |= lines[j].TrimStart().StartsWith("#EXTVLCOPT", StringComparison.OrdinalIgnoreCase);
            if (j >= lines.Length) break;
            string url = lines[j].Trim(); i = j;
            string id = Attribute(line, "tvg-id"), baseId = id.Split('@')[0], logo = Attribute(line, "tvg-logo");
            if (baseId.Length > 0 && logo.Length > 0) logos.TryAdd(baseId, logo);
            int comma = QuoteAwareComma(line);
            string name = comma >= 0 ? line[(comma + 1)..].Trim() : "";
            if (name.Length == 0 || name.Contains("[Geo-blocked]") || name.Contains("[Not 24/7]") || needsOptions) continue;
            if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")) continue;
            if (BlockedHosts.Any(h => uri.Host.Contains(h, StringComparison.OrdinalIgnoreCase))) continue;
            name = Quality.Replace(name, "");
            if (PaidNetworks.IsMatch(name) || featuredIds.Contains(baseId) || !names.Add(name) || !seen.Add(url)) continue;
            worldwide.Add(Item(name, url, Country(baseId), logo, baseId));
        }
        foreach (var f in featured) if (logos.TryGetValue(f.StationId, out var logo)) f.ArtworkUrl = logo;
        return featured.Concat(worldwide.OrderBy(c => c.Group, StringComparer.OrdinalIgnoreCase).ThenBy(c => c.Name, StringComparer.OrdinalIgnoreCase)).ToList();
    }

    private static ChannelItem Item(string name, string url, string group, string logo, string id) =>
        new() { Name = name, Url = url, Kind = "Live TV", Group = group, SourceGroup = "News", ArtworkUrl = logo, StationId = id, IsNews = true };

    // tvg-id is "Name.cc@Feed": the two-letter suffix is the country.
    internal static string Country(string id)
    {
        int dot = id.LastIndexOf('.');
        string code = dot >= 0 ? id[(dot + 1)..].ToUpperInvariant() : "";
        if (code == "UK") code = "GB";
        if (code.Length != 2) return "Worldwide";
        try { return new RegionInfo(code).EnglishName; } catch (ArgumentException) { return "Worldwide"; }
    }
    private static string Attribute(string line, string name)
    {
        var match = Regex.Match(line, name + "=\"([^\"]*)\"", RegexOptions.IgnoreCase);
        return match.Success ? match.Groups[1].Value.Trim() : "";
    }
    private static int QuoteAwareComma(string line)
    {
        bool quoted = false;
        for (int i = 0; i < line.Length; i++) { if (line[i] == '"') quoted = !quoted; else if (line[i] == ',' && !quoted) return i; }
        return -1;
    }
    public void Dispose() => http.Dispose();
}
