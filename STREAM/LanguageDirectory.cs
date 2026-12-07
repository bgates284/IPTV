using System.Text.Json;
using System.Text.RegularExpressions;

namespace STREAM;

/// <summary>
/// Which language(s) each live channel is in, for the Live TV language filter. Playlists rarely say, so this uses the
/// iptv-org database (free, no key): its feeds list languages per channel, matched by the playlist's tvg-id
/// ("CNN.us@SD"). Channels it doesn't know fall back to their country's main language, from the tvg-id's country
/// code or a tag in the name such as "US:" or "[FR]". The tables are kept as a small local file, refreshed weekly.
/// </summary>
internal sealed class LanguageDirectory : IDisposable
{
    private const string Api = "https://iptv-org.github.io/api/";
    private readonly HttpClient http;
    private readonly string cachePath;
    public LanguageDirectory(string cacheFolder, HttpMessageHandler? handler = null)
    {
        cachePath = Path.Combine(cacheFolder, "channel-languages.json");
        http = handler == null ? new HttpClient() : new HttpClient(handler);
        http.Timeout = TimeSpan.FromSeconds(90);
        http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0");
    }

    public async Task<LanguageIndex> Load(CancellationToken token)
    {
        LanguageIndex? cached = null;
        try { if (File.Exists(cachePath)) cached = JsonSerializer.Deserialize<LanguageIndex>(await File.ReadAllTextAsync(cachePath, token)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
        if (cached != null && cached.Feeds.Count > 0 && cached.CachedUtc > DateTime.UtcNow.AddDays(-7)) return cached;
        try
        {
            var fresh = await Download(token);
            try { Directory.CreateDirectory(Path.GetDirectoryName(cachePath)!); await File.WriteAllTextAsync(cachePath, JsonSerializer.Serialize(fresh), CancellationToken.None); }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
            return fresh;
        }
        catch (Exception ex) when (cached != null && (ex is HttpRequestException or JsonException || (ex is OperationCanceledException && !token.IsCancellationRequested))) { return cached; }
    }

    private async Task<LanguageIndex> Download(CancellationToken token)
    {
        var names = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        using (var languages = await Json("languages.json", token))
            foreach (var l in languages.RootElement.EnumerateArray()) names[Text(l, "code")] = Text(l, "name");
        string Name(string code) => names.TryGetValue(code, out var n) && n.Length > 0 ? n : code;

        var index = new LanguageIndex { CachedUtc = DateTime.UtcNow };
        using (var feeds = await Json("feeds.json", token))
            foreach (var feed in feeds.RootElement.EnumerateArray())
            {
                if (!feed.TryGetProperty("languages", out var list) || list.ValueKind != JsonValueKind.Array) continue;
                var langs = list.EnumerateArray().Select(x => Name(x.GetString() ?? "")).Where(x => x.Length > 0).Distinct().ToArray();
                if (langs.Length == 0) continue;
                string channel = Text(feed, "channel"), id = Text(feed, "id");
                index.Feeds[channel + "@" + id] = langs;
                // A tvg-id without "@feed" means the channel's main feed.
                if (feed.TryGetProperty("is_main", out var main) && main.ValueKind == JsonValueKind.True) index.Feeds[channel] = langs;
                else index.Feeds.TryAdd(channel, langs);
            }
        using (var countries = await Json("countries.json", token))
            foreach (var c in countries.RootElement.EnumerateArray())
                if (c.TryGetProperty("languages", out var list) && list.ValueKind == JsonValueKind.Array && list.GetArrayLength() > 0)
                    index.Countries[Text(c, "code").ToUpperInvariant()] = Name(list[0].GetString() ?? ""); // the main language only
        return index;
    }
    private static string Text(JsonElement e, string name) => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String ? v.GetString() ?? "" : "";
    private async Task<JsonDocument> Json(string file, CancellationToken token)
    {
        using var response = await http.GetAsync(Api + file, HttpCompletionOption.ResponseHeadersRead, token);
        response.EnsureSuccessStatusCode();
        await using var stream = await response.Content.ReadAsStreamAsync(token);
        return await JsonDocument.ParseAsync(stream, cancellationToken: token);
    }
    public void Dispose() => http.Dispose();
}

internal sealed class LanguageIndex
{
    /// <summary>"Channel.cc@Feed" and "Channel.cc" (main feed) → language names.</summary>
    public Dictionary<string, string[]> Feeds { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    /// <summary>ISO country code (upper case; a saved copy reloads case-sensitive) → that country's main language.</summary>
    public Dictionary<string, string> Countries { get; set; } = new(StringComparer.OrdinalIgnoreCase);
    public DateTime CachedUtc { get; set; }

    // "US: CNN", "US| CNN", "|US| CNN", "[US] CNN", "US - CNN" in a channel name or its group.
    private static readonly Regex Tag = new(@"^\s*(?:\[(?<cc>[A-Z]{2,3})\]|\|(?<cc>[A-Z]{2,3})\||(?<cc>[A-Z]{2,3})\s*(?:[|:]|\s-\s))", RegexOptions.Compiled);
    // Tags that are languages or regions rather than ISO country codes.
    private static readonly Dictionary<string, string> TagLanguages = new(StringComparer.OrdinalIgnoreCase)
    {
        ["UK"] = "English", ["EN"] = "English", ["ENG"] = "English", ["AR"] = "Arabic", ["ARA"] = "Arabic", ["LAT"] = "Spanish",
        ["LATAM"] = "Spanish", ["SP"] = "Spanish", ["ESP"] = "Spanish", ["FRA"] = "French", ["GER"] = "German", ["ITA"] = "Italian",
        ["POR"] = "Portuguese", ["TUR"] = "Turkish", ["RUS"] = "Russian", ["HIN"] = "Hindi", ["EXYU"] = "Serbian"
    };
    private static readonly Regex TvgCountry = new(@"\.(?<cc>[a-z]{2})(?:@|$)", RegexOptions.Compiled | RegexOptions.IgnoreCase);

    public string[] For(ChannelItem channel)
    {
        string id = channel.TvgId.Trim();
        if (id.Length > 0)
        {
            if (Feeds.TryGetValue(id, out var exact)) return exact;
            int at = id.IndexOf('@');
            if (at > 0 && Feeds.TryGetValue(id[..at], out var main)) return main;
            var country = TvgCountry.Match(id);
            if (country.Success && Countries.TryGetValue(country.Groups["cc"].Value.ToUpperInvariant(), out var spoken)) return new[] { spoken };
        }
        foreach (string text in new[] { channel.Name, channel.SourceGroup })
        {
            var tag = Tag.Match(text);
            if (!tag.Success) continue;
            string cc = tag.Groups["cc"].Value;
            if (TagLanguages.TryGetValue(cc, out var language)) return new[] { language };
            if (Countries.TryGetValue(cc.ToUpperInvariant(), out var spoken)) return new[] { spoken };
        }
        return Array.Empty<string>();
    }
}
