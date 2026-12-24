using System.Text.RegularExpressions;
using System.Xml;
using System.Xml.Linq;

namespace STREAM;

/// <summary>
/// The console and arcade games on this PC, for the consoles' tiles in Games: the Games folder of
/// the user's own folder (C:\Users\you\Games) and every folder inside it. A folder named as retro handhelds name theirs
/// (snes, gba, psx, mame…) says which console its games are for, wherever it is (Games\All-Roms\snes, say). They stay
/// where they are; none ship with STREAM. Names and pictures come from an EmulationStation gamelist.xml beside the games
/// when there is one, and pictures also from any image there named after the game. Both apps use this.
/// </summary>
internal static class RomLibrary
{
    /// <param name="File">Path under <see cref="Folder"/>, with forward slashes.</param>
    /// <param name="Id">The path from the console's own folder on, which stays the same when that folder is moved: saves go by it.</param>
    /// <param name="Name">What to call it.</param>
    /// <param name="Art">Path of its picture under <see cref="Folder"/>, or empty.</param>
    /// <param name="Group">The folder it is in, inside its console's own folder; empty for the console's main folder itself.</param>
    public sealed record Game(string File, string Id, string Name, string Art, string Group);
    /// <param name="Art">Pictures of up to three of its games.</param>
    public sealed record Shelf(string Id, int Count, IReadOnlyList<string> Art);

    /// <param name="Folders">The folders with its games; a label for those that aren't its main one.</param>
    private sealed record Console(string Id, string Files, params (string Folder, string Label)[] Folders);

    public const string Nes = "nes", Snes = "snes";
    /// <summary>For the page: every console with games, to choose from.</summary>
    public const string All = "all";
    // The page (games/nintendo/systems.js) knows how to play each of these.
    private static readonly Console[] Consoles =
    [
        new(Nes, ".nes .zip .7z", ("nes", ""), ("famicom", "Famicom")),
        new(Snes, ".sfc .smc .swc .fig .zip .7z", ("snes", ""), ("sfc", "Super Famicom")),
        new("n64", ".n64 .z64 .v64 .zip .7z", ("n64", "")),
        new("gb", ".gb .zip .7z", ("gb", "")),
        new("gbc", ".gbc .zip .7z", ("gbc", "")),
        new("gba", ".gba .zip .7z", ("gba", "")),
        new("nds", ".nds .zip .7z", ("nds", "")),
        new("sg1000", ".sg .zip .7z", ("sg-1000", "")),
        new("sms", ".sms .zip .7z", ("mastersystem", "")),
        new("genesis", ".md .gen .bin .smd .zip .7z", ("megadrive", ""), ("genesis", "")),
        new("sega32x", ".32x .bin .zip .7z", ("sega32x", "")),
        new("gamegear", ".gg .zip .7z", ("gamegear", "")),
        new("psx", ".pbp .chd", ("psx", "")),
        new("dreamcast", ".cdi .gdi .chd", ("dreamcast", "")),
        new("psp", ".iso .cso", ("psp", "")),
        new("mame", ".zip", ("mame", ""), ("mam", "More arcade"), ("arcade", "")),
        new("cps", ".zip", ("cps1", "CPS-1"), ("cps2", "CPS-2"), ("cps3", "CPS-3")),
        new("neogeo", ".zip", ("neogeo", "")),
        new("ngp", ".ngp .ngc .zip .7z", ("ngp", ""), ("ngpc", "")),
        new("pce", ".pce .zip .7z", ("pcengine", ""), ("tg16", ""), ("turbografx", "")),
        new("atari2600", ".a26 .bin .zip .7z", ("atari2600", "")),
        new("cpc", ".dsk .zip", ("amstradcpc", "")),
    ];
    private static readonly Dictionary<string, (Console Console, string Label)> ByFolder = Consoles.SelectMany(c => c.Folders.Select(f => (f.Folder, c, f.Label))).ToDictionary(x => x.Folder, x => (x.c, x.Label), StringComparer.OrdinalIgnoreCase);
    // Files that only tell their console by their name, for games that aren't in a console's folder.
    private static readonly Dictionary<string, string> ByKind = new(StringComparer.OrdinalIgnoreCase) { [".nes"] = Nes, [".sfc"] = Snes, [".smc"] = Snes, [".swc"] = Snes, [".fig"] = Snes, [".n64"] = "n64", [".z64"] = "n64", [".gb"] = "gb", [".gbc"] = "gbc", [".gba"] = "gba", [".nds"] = "nds" };
    // Parts of the arcade machines themselves, which games need beside them.
    private static readonly HashSet<string> Machines = new(StringComparer.OrdinalIgnoreCase) { "neogeo", "qsound", "qsound_hle", "pgm", "decocass", "skns", "ym2608", "cchip", "nmk004", "isgsm", "konamigx", "playch10", "cvs", "stvbios", "atarisy1", "megatech", "megaplay", "nss", "bubsys", "coh1000c", "coh3002c", "midssio", "namcoc69", "namcoc70", "namcoc75" };

    public static string Folder { get; } = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), "Games");
    private static readonly EnumerationOptions Everywhere = new() { RecurseSubdirectories = true, IgnoreInaccessible = true, MatchCasing = MatchCasing.CaseInsensitive };

    /// <summary>Where a file belongs: its console, the part of its path up to and including the console's folder, and that folder's label.</summary>
    private sealed record Place(Console Console, string Shelf, string Label);
    private static Place? PlaceOf(string relative)
    {
        var parts = relative.Split('/');
        for (int i = 0; i < parts.Length - 1; i++)
            if (ByFolder.TryGetValue(parts[i], out var found)) return new(found.Console, string.Join('/', parts[..(i + 1)]), found.Label);
        return ByKind.TryGetValue(Path.GetExtension(relative), out var id) ? new(Consoles.First(c => c.Id == id), "", "") : null;
    }
    private static bool IsGame(Place place, string relative)
    {
        string kind = Path.GetExtension(relative).ToLowerInvariant();
        return kind.Length > 1 && place.Console.Files.Split(' ').Contains(kind) && !(kind == ".zip" && Machines.Contains(Path.GetFileNameWithoutExtension(relative)));
    }
    private static bool IsPicture(string path) => Path.GetExtension(path).ToLowerInvariant() is ".png" or ".jpg";

    // The whole folder is read at once (well under a second for tens of thousands of files) and remembered for a minute.
    private static readonly object gate = new();
    private static List<string> files = [];
    private static DateTime readAt;
    private static List<string> Files()
    {
        lock (gate)
        {
            if (DateTime.UtcNow - readAt < TimeSpan.FromMinutes(1)) return files;
            try { files = Directory.Exists(Folder) ? Directory.EnumerateFiles(Folder, "*", Everywhere).Select(Relative).ToList() : []; readAt = DateTime.UtcNow; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { files = []; }
            return files;
        }
    }

    /// <summary>Every console there are games for, in the order to show them.</summary>
    public static List<Shelf> Shelves()
    {
        return Consoles.AsParallel().AsOrdered().Select(c => (c.Id, Games: List(c.Id))).Where(x => x.Games.Count > 0).Select(x => new Shelf(x.Id, x.Games.Count, Spread(x.Games.Where(g => g.Art.Length > 0).Select(g => g.Art).Distinct().ToList()))).ToList();
        static List<string> Spread(List<string> all) => all.Count <= 3 ? all : Enumerable.Range(0, 3).Select(i => all[(all.Count - 1) * (2 * i + 1) / 6]).ToList();
    }

    public static List<Game> List(string system)
    {
        var games = new List<Game>();
        var mine = Files().Select(f => (File: f, Place: PlaceOf(f))).Where(x => x.Place?.Console.Id == system).Select(x => (x.File, Place: x.Place!)).ToList();
        var known = new HashSet<string>(mine.Select(x => x.File), StringComparer.OrdinalIgnoreCase);
        var details = new Dictionary<string, (string Name, string Art)>(StringComparer.OrdinalIgnoreCase);
        foreach (var (list, _) in mine.Where(x => Path.GetFileName(x.File).Equals("gamelist.xml", StringComparison.OrdinalIgnoreCase))) ReadDetails(list, known, details);
        var pictures = Pictures(mine.Where(x => IsPicture(x.File) && !IsDecoration(x.File)));
        foreach (var folder in mine.Where(x => IsGame(x.Place, x.File)).GroupBy(x => x.File[..(x.File.LastIndexOf('/') + 1)]))
        {
            // A collection that numbers its files ("001 Super Mario Bros"), rather than a game called 1942 or 720 Degrees.
            bool numbered = folder.Count() > 5 && folder.Count(x => Number.IsMatch(Path.GetFileName(x.File))) > folder.Count() * 0.7;
            foreach (var (path, place) in folder)
            {
                string file = Path.GetFileNameWithoutExtension(path), title = numbered ? Number.Replace(file, "") : file;
                details.TryGetValue(path, out var detail);
                string art = detail.Art is { Length: > 0 } ? detail.Art : pictures.GetValueOrDefault(place.Shelf + "|" + file) ?? pictures.GetValueOrDefault(place.Shelf + "|" + TitleKey(title)) ?? pictures.GetValueOrDefault(TitleKey(title)) ?? "";
                string name = detail.Name is { Length: > 0 } given && UsableName(given) ? (numbered ? Number.Replace(given, "") : given) : title;
                // Arcade games have code names ("sf2hf"), so even a shouted title is better there.
                if (place.Console.Id == "mame" && name == title && detail.Name is { Length: > 0 }) name = Calm(detail.Name);
                games.Add(new Game(path, path[(place.Shelf.LastIndexOf('/') + 1)..], Tidy(name), art, Group(path, place)));
            }
        }
        return games.OrderBy(g => g.Name, StringComparer.CurrentCultureIgnoreCase).ThenBy(g => g.Group, StringComparer.CurrentCultureIgnoreCase).ToList();
    }

    /// <summary>The full path of a game or picture named by <see cref="List"/>; null for anything outside the folder or of another kind.</summary>
    public static string? Resolve(string file)
    {
        try
        {
            string path = Path.GetFullPath(Path.Combine(Folder, file));
            if (!path.StartsWith(Folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase)) return null;
            string relative = Relative(path);
            bool machine = Path.GetExtension(path).Equals(".zip", StringComparison.OrdinalIgnoreCase) && Machines.Contains(Path.GetFileNameWithoutExtension(path));
            return (IsPicture(path) || (PlaceOf(relative) is { } place && (machine || IsGame(place, relative)))) && File.Exists(path) ? path : null;
        }
        catch (Exception ex) when (ex is ArgumentException or IOException or NotSupportedException) { return null; }
    }

    private static string Relative(string path) => Path.GetRelativePath(Folder, path).Replace('\\', '/');

    // "snes/# PT-BR #/Game.zip" is in the group "PT-BR"; "sfc/Game.zip" in "Super Famicom".
    private static string Group(string relative, Place place)
    {
        var inside = relative[(place.Shelf.Length > 0 ? place.Shelf.Length + 1 : 0)..].Split('/');
        if (inside.Length < 2) return place.Label;
        if (place.Shelf.Length == 0) return "";
        string group = inside[0].Trim('#', ' ', '_', '-');
        if (group.Equals("games", StringComparison.OrdinalIgnoreCase)) return place.Label;
        if (group.EndsWith("complete works", StringComparison.OrdinalIgnoreCase)) return "Complete works";
        if (!group.Any(char.IsLower) && group.Count(char.IsLetter) > 5) group = Calm(group).Replace("(Jp)", "(JP)").Replace("-Br", "-BR"); // "THE KING OF FIGHTER"
        return Regex.Replace(char.ToUpperInvariant(group[0]) + group[1..], @"(?<=[a-z])(?=\d)", " "); // "top100"
    }

    private static readonly Regex Number = new(@"^\d{3,4}(\s+-\s+|\.\s*|\s+)(?=\S)");
    // Some scrapers shout ("007 : THE WORLD IS NOT ENOUGH") or add a letter to sort by ("C - Castle Master"): the file's own name is better.
    private static bool UsableName(string name) => (name.Any(char.IsLower) || name.Count(char.IsLetter) < 4) && !Regex.IsMatch(name, @"^[A-Z] - ") && !name.EndsWith(".nds", StringComparison.OrdinalIgnoreCase);
    private static string Calm(string name) => Regex.Replace(name.ToLowerInvariant(), @"(?<![\p{L}'])\p{L}", m => m.Value.ToUpperInvariant());

    // Collections add what most people don't need to see: the usual region, languages, publisher and size. What tells
    // two versions apart stays: (Europe), (Rev 1), (Proto)… "Addams Family, The" reads better the other way round.
    private static string Tidy(string name)
    {
        string tidy = Regex.Replace(name.Trim(), @"(\([^()]*\))?\(\d+Mb\)", "");
        tidy = Regex.Replace(tidy, @"\((USA|U|UE|JU|JUE|W|eng|World|Japan, USA|USA, Europe|Japan, Europe|[A-Z][a-z](,[A-Z][a-z])*)\)|\[(!|m|RDC|b\d*|h\d*)\]", "", RegexOptions.IgnoreCase);
        tidy = Regex.Replace(tidy, @"^([^(\[]+?), (The|A|An)(?= - | \(| \[|\s*$)", "$2 $1");
        tidy = Regex.Replace(tidy, @"\s{2,}", " ").Trim();
        return tidy.Length > 0 ? tidy : name;
    }

    // Pictures that belong to the collection rather than a game.
    private static bool IsDecoration(string file) => Regex.IsMatch(file, "/(default_images|logos|folders)/|/empty_screen", RegexOptions.IgnoreCase);

    // Pictures by exact name, and by title alone for a game filed under a longer or shorter name. Of the sets a scraper
    // makes, only the "mix" (screenshot, box and logo) suits a card, and only when there is nothing else.
    private static Dictionary<string, string> Pictures(IEnumerable<(string File, Place Place)> files)
    {
        var found = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (var (path, place) in files.OrderBy(f => f.File.Contains("_screenscraper_", StringComparison.OrdinalIgnoreCase)).ThenBy(f => f.File.Count(c => c == '/')).ThenBy(f => f.File, StringComparer.OrdinalIgnoreCase))
        {
            string name = Path.GetFileNameWithoutExtension(path);
            int scraped = name.IndexOf("_screenscraper_", StringComparison.OrdinalIgnoreCase);
            if (scraped >= 0)
            {
                if (!name[scraped..].Contains("_mix_", StringComparison.OrdinalIgnoreCase)) continue;
                name = name[..scraped];
            }
            if (name.EndsWith("-image", StringComparison.OrdinalIgnoreCase)) name = name[..^6];
            if (name.Equals("boxFront", StringComparison.OrdinalIgnoreCase)) name = Path.GetFileName(Path.GetDirectoryName(path)) ?? name;
            string title = TitleKey(Regex.Replace(name, @"^\d{3,4}\s+(?=\S)", ""));
            found.TryAdd(place.Shelf + "|" + name, path); found.TryAdd(place.Shelf + "|" + title, path); found.TryAdd(title, path); // the last for another folder of the same console
        }
        return found;
    }

    // "Contra III - The Alien Wars (USA)(Konami)(8Mb)" and "Contra 3 - The Alien Wars" are one title.
    private static string TitleKey(string name)
    {
        string title = Regex.Replace(name, @"[\(\[].*$|, The\b", "").ToLowerInvariant().Replace("&", " and ");
        title = Regex.Replace(title, @"\b(ii|iii|iv|vi|vii)\b", m => m.Value switch { "ii" => "2", "iii" => "3", "iv" => "4", "vi" => "6", _ => "7" });
        title = Regex.Replace(title, "[^a-z0-9]", "");
        return "=" + (title.Length > 0 ? title : name);
    }

    private static void ReadDetails(string list, HashSet<string> known, Dictionary<string, (string, string)> details)
    {
        try
        {
            string folder = Path.GetDirectoryName(Path.Combine(Folder, list))!;
            string At(string file) => Relative(Path.GetFullPath(Path.Combine(folder, file)));
            foreach (var game in XDocument.Load(Path.Combine(Folder, list)).Descendants("game"))
            {
                if (game.Element("path")?.Value is not { Length: > 0 } file) continue;
                string art = "";
                if (game.Element("image")?.Value is { Length: > 0 } image)
                    art = new[] { At(image), Path.ChangeExtension(At(image), ".png"), Path.ChangeExtension(At(image), ".jpg") }.FirstOrDefault(p => known.Contains(p) && IsPicture(p) && !IsDecoration(p)) ?? "";
                details[At(file)] = (game.Element("name")?.Value ?? "", art);
            }
        }
        catch (Exception ex) when (ex is XmlException or IOException or UnauthorizedAccessException or ArgumentException) { }
    }
}
