using System.Runtime.InteropServices;
using LibVLCSharp.Shared;
using LibVLCSharp.WinForms;

namespace STREAM;

public sealed partial class MainForm : Form
{
    private readonly LibVLC vlc;
    private MediaPlayer player; // with video, changes hands when something is popped out (MainForm.Pip.cs)
    private VideoView video = new() { Dock = DockStyle.Fill, BackColor = Color.Black };
    private readonly BufferedPanel sidebar = new() { Dock = DockStyle.Left, Width = 176, BackColor = Theme.Surface };
    private readonly BufferedPanel chrome = new() { Dock = DockStyle.Top, Height = 42 };
    private readonly BufferedPanel searchBox = new() { BackColor = Theme.Surface, Size = new Size(300, 40), Padding = new Padding(14, 9, 14, 6) };
    private readonly BufferedPanel library = new() { Dock = DockStyle.Fill, Padding = new Padding(20) };
    private readonly BufferedPanel playback = new() { Dock = DockStyle.Fill, Padding = new Padding(24), Visible = false };
    private readonly MovieBrowser movieBrowser = new();
    // An actor's roles, opened from a cast card; titles in the playlist open their own page. Pages opened from one
    // another stack up so Back returns along the same path.
    private readonly PersonBrowser personBrowser = new();
    // Live TV language filter: languages come from the iptv-org database (see LanguageDirectory).
    private const string AllLanguages = "All languages", UnknownLanguage = "Unknown language";
    private readonly CategoryPicker languages = new() { Width = 200, AccessibleName = "Filter by language", Visible = false };
    private readonly LanguageDirectory languageDirectory = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "languages"));
    private LanguageIndex? languageIndex;
    private bool languageFilterShown;
    // Wide banner images for movie (and some series) pages, with the user's optional free TMDb key.
    private readonly TmdbImages bannerImages = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "metadata"), () => MetadataApiKeyStore.Read("TMDb"));
    private readonly PeopleDirectory people = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "metadata"));
    private readonly Stack<DetailsPage> detailsHistory = new();
    private DetailsPage? currentDetails;
    private sealed record DetailsPage(Control View, ChannelItem? Card, CastMember? Person);
    private readonly SeriesBrowser seriesBrowser = new();
    private readonly BufferedPanel libraryHeader = new() { Dock = DockStyle.Top, Height = 100 };
    private readonly ChannelGrid grid = new() { Dock = DockStyle.Fill };
    private readonly TextBox search = new() { BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Theme.Text, PlaceholderText = "Search your library…", Font = new Font("Segoe UI", 12) };
    private readonly CategoryPicker categories = new();
    private readonly Label heading = Label("Live TV", 22, Theme.Text);
    private readonly Label status = Label("No playlist loaded", 9, Theme.Muted);
    private readonly Label sidebarHint = Label("", 9, Theme.Muted);
    private readonly Label clock = Label("", 10, Theme.Muted);
    private readonly Label now = Label("Choose something to watch", 15, Theme.Text);
    private readonly Label timing = Label("00:00 / LIVE", 9, Theme.Muted);
    private readonly TrackBar seek = new() { Minimum = 0, Maximum = 1000, TickStyle = TickStyle.None, AutoSize = false, Dock = DockStyle.Fill, Enabled = false };
    // The timeline with ten seconds back and forward at its ends; one control, so they never wrap apart.
    private readonly Panel seekGroup = new() { Size = new Size(306, 38), Margin = new Padding(3, 3, 3, 3) };
    private readonly SkipButton skipBack = new(false) { Dock = DockStyle.Left, Enabled = false }, skipForward = new(true) { Dock = DockStyle.Right, Enabled = false };
    private readonly ModernButton pause = new() { Text = "Play / Pause", Width = 110 };
    private readonly ModernButton favorite = new() { Text = "☆ Favorite", Width = 120 };
    private readonly ToolTip windowTips = new();
    private readonly Dictionary<string, ModernButton> nav = new();
    private readonly System.Windows.Forms.Timer ticker = new() { Interval = 1000 };
    private readonly System.Windows.Forms.Timer debounce = new() { Interval = 180 };
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(45) };
    private readonly CancellationTokenSource lifetime = new();
    private List<ChannelItem> channels = new();
    private AppSettings settings = new();
    private readonly WatchHistory watchHistory = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "watch-history.json"));
    private readonly SeriesMetadataClient metadataClient = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "metadata"));
    private readonly OmdbMetadataClient omdbClient = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "metadata"), () => MetadataApiKeyStore.Read());
    // Radio: popular stations load on first visit; typing searches the whole directory; favorites persist locally.
    // Live TV > News: a folder tile opening free live news channels (featured first, then worldwide by country).
    private readonly NewsDirectory news = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "news"));
    private List<ChannelItem> newsChannels = NewsDirectory.FeaturedOnly();
    private readonly ChannelItem newsFolder = new() { Name = "News", Kind = "Folder", Group = "Free live news channels" };
    private bool inNews, newsLoaded, newsLoading, newsDefault;
    private ModernButton? newsBack;
    private readonly RadioDirectory radio = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "radio"));
    private readonly RadioArtView radioArt = new() { Dock = DockStyle.Fill };
    // A paused film or episode: its poster, title, season and episode in place of the picture (see PauseOverlay).
    private readonly PauseOverlay pauseOverlay = new();
    private ModernButton fullscreenButton = null!;
    // Optional music visuals while radio plays (Visuals button), in place of the station card.
    private readonly RadioVisualsHost radioVisuals = new() { Dock = DockStyle.Fill };
    private readonly ModernButton visualsButton = new() { Text = "♫  Visuals: Off", Width = 170, Visible = false, AccessibleName = "Radio visuals" };
    private static readonly string[] VisualStyles = { "off", "psychedelic", "spectrum", "oscilloscope", "rings" };
    private List<ChannelItem> radioPopular = new(), radioFavorites = new(), radioResults = new();
    private string radioResultsQuery = "";
    private CancellationTokenSource? radioRequest;
    private bool radioLoaded, radioLoading;
    private bool radioCountryDefault; // set on entering Radio: pick the default country once stations are listed
    private const string RadioDefaultCountry = "The United States Of America"; // Radio Browser's name for the US
    // YouTube: a private Firefox with uBlock Origin laid over the library area (see FirefoxHost).
    private readonly FirefoxHost youTube = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "firefox-youtube"));
    private readonly BufferedPanel youTubePanel = new() { Dock = DockStyle.Fill, Visible = false, BackColor = Theme.Background };
    private readonly Label youTubeMessage = Label("Starting YouTube…", 11, Theme.Muted);
    private readonly ModernButton youTubeRetry = new() { Text = "▷  Open YouTube", Width = 170, Visible = false, Active = true };
    private bool youTubeOpen;
    // Music: STREAM's own music player (search, queue, favorites and playlists; see MusicHost), started the first
    // time the section is opened. It keeps playing while you browse other sections, and pauses when a channel,
    // film, station or YouTube takes over.
    private readonly BufferedPanel musicPanel = new() { Dock = DockStyle.Fill, Visible = false, BackColor = Theme.Background };
    private MusicHost? musicWeb;
    // Games: a picker of built-in games; the chosen game runs in the library area until Esc or "Games".
    private static readonly GameInfo[] BuiltGames =
    {
        new("Rally", "A fast paddle duel against the computer. The ball speeds up with every hit. First to 7 wins.", "↑ ↓  move   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): stick or D-pad   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W S", () => new RallyGame(), RallyGame.Preview),
        new("Stackfall", "Rotate and drop falling blocks to clear full rows. It gets faster every level.", "← →  move   ·   ↑  rotate   ·   ↓  faster   ·   Space  drop   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): D-pad move, Ⓐ rotate, Ⓧ drop   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W A S D, F rotate, H drop", () => new StackfallGame(), StackfallGame.Preview),
        new("Signal Orbit", "Orbit the broadcast tower, hop between rings, catch signals and dodge the static.", "↑ ↓  change ring   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ↑ or Ⓐ out, ↓ or Ⓑ in   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W out, S in", () => new SignalOrbitGame(), SignalOrbitGame.Preview),
        new("Coil", "Steer a growing line of light to eat signals. Golden bonuses are worth more the faster you reach them.", "Arrows  steer   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): stick or D-pad   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W A S D", () => new CoilGame(), CoilGame.Preview),
        new("Shatter", "Break every brick with the ball. Tough bricks take two hits; catch falling power-ups.", "← →  or mouse  move   ·   Space  launch   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ← → move, Ⓐ launch   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard A D, F launch", () => new ShatterGame(), ShatterGame.Preview),
        new("Drift", "Fly through a field of rocks and blast them apart. Big rocks split into faster small ones.", "← →  turn   ·   ↑  thrust   ·   Space  fire   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): ← → turn, ↑ or Ⓑ thrust, Ⓐ fire   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard A D turn, W thrust, F fire", () => new DriftGame(), DriftGame.Preview),
        new("Nightline", "Run the rooftops of a city at night. Jump the gaps, double-jump in the air, dodge vents, grab signals.", "Space or ↑  jump (twice to double-jump)   ·   P  pause   ·   Esc  back   ·   Start pause, Ⓑ back\nController (Start + ⋯ together leave the game): Ⓐ jump   ·   2 players: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard W or F jump", () => new NightlineGame(), NightlineGame.Preview),
        new("Still Life", "Time moves only when you move. Freeze, read the bullets in the air, then clear each room. Throw an empty gun to stun.", "WASD or arrows  move   ·   Mouse  aim   ·   Click  shoot   ·   Right-click or Q  throw   ·   E  swap gun   ·   V  view: overhead, first or third person (the mouse looks around; Esc or P frees it)   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): left stick move, right stick aim, Ⓐ shoot, Ⓑ throw, Ⓧ swap, ⋯ view   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", () => new WebGameHost("Still Life", "still-life/index.html"), StillLifeTile.Preview),
        new("Headcount", "Lead a squad down a neon city road at night. Run through the better gates, shoot crates for bigger guns, grab power-ups, dodge saws and turrets, then take down the Warden.", "← →  or mouse  steer   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick steer, Start pause, Ⓑ back   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", () => new WebGameHost("Headcount", "headcount/index.html"), HeadcountTile.Preview),
        new("Rebound", "Neon dodgeball against the Vanguard. Hit them to knock them out, catch their throws to bring a teammate back, block with a ball and charge up a power shot. Win two rounds to take each match.", "WASD or arrows  move   ·   Mouse  aim   ·   Click  throw (hold to power up)   ·   Space or right-click  catch or block   ·   Shift  dodge   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick move, Ⓐ throw (hold), Ⓑ catch, Ⓧ dodge   ·   2 players together: Player 2 presses Ⓐ or 2 on the start screen; on the keyboard arrows, , catch, . throw, / dodge", () => new WebGameHost("Rebound", "rebound/index.html"), ReboundTile.Preview),
        new("Showdown", "A one-on-one fighting game in a temple courtyard at night. Pick from six fighters, chain punches and kicks, throw specials, then climb the ladder to Goliath. Win the fight and finish it in style.", "A D or ← →  walk   ·   W or ↑  jump   ·   S or ↓  crouch   ·   J  punch   ·   K  kick   ·   L  special (→ L dash attack)   ·   Space  block (time it to parry)   ·   U  Overdrive   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick move, Ⓧ punch, Ⓐ kick, Ⓨ special, R2 Overdrive   ·   2 players (versus): Player 2 presses Ⓐ or 2 on the title screen", () => new WebGameHost("Showdown", "showdown/index.html"), ShowdownTile.Preview),
        new("Dead Mile", "The highway out of a dead city is two lanes wide: the horde fills one, reinforcements line the other. Grow the squad, break crates for bigger guns, hire specialists and beat the boss waiting at the end of every mile.", "← →  or mouse  steer   ·   ↑  push forward   ·   Space or right-click  airstrike   ·   U  upgrades (start screen)   ·   P  pause   ·   Esc  back\nController (Start + ⋯ together leave the game): stick or D-pad steer, up or Ⓐ push, Ⓧ airstrike, Start pause, Ⓑ back   ·   2 players take turns: Player 2 presses Ⓐ or 2 on the start screen", () => new WebGameHost("Dead Mile", "dead-mile/index.html"), DeadMileTile.Preview),
        new("Minesweeper", "Clear the field without setting off a mine. Three sizes, a safe first dig, and boards you can work out without guessing.", "Click  dig   ·   Right-click  flag   ·   Click a number with enough flags to dig around it   ·   H  hint   ·   N  new board   ·   P  pause   ·   Esc  back\nKeys: arrows move, Space digs, F flags   ·   Controller (Start + ⋯ together leave the game): stick or D-pad move, Ⓐ dig, Ⓑ or Ⓧ flag, Ⓨ hint, Start pause", () => new WebGameHost("Minesweeper", "minesweeper/index.html"), MinesweeperTile.Preview),
    };
    private readonly BufferedPanel gamesPanel = new() { Dock = DockStyle.Fill, Visible = false, BackColor = Theme.Background };
    private readonly GamesMenu gamesMenu = new(GameList(null)) { Dock = DockStyle.Fill };
    private const string ConsolesSection = "Consoles", BuiltSection = "Made for STREAM";
    // The consoles first, each with its controller as the picture (games from the PC's Games folder, played by the
    // games/nintendo page), then the games made for STREAM. Given how many games each console has, those with none are left out.
    private static List<GameInfo> GameList(Dictionary<string, int>? counts)
    {
        var list = new List<GameInfo>();
        foreach (var c in ConsoleTiles.All)
        {
            int count = counts?.GetValueOrDefault(c.Id) ?? -1;
            if (count == 0) continue;
            list.Add(new GameInfo(c.Title, c.Tagline, c.Help, () => new WebGameHost(c.Title, "nintendo/index.html", c.Id), c.Draw)
            { Section = ConsolesSection, Note = count < 0 ? "Your games" : count == 1 ? "1 game" : $"{count:N0} games" });
        }
        list.AddRange(BuiltGames.Select(g => g with { Section = BuiltSection }));
        return list;
    }
    // Counts each console's games away from the window, then shows only the consoles there are games for.
    private bool consolesCounted;
    private async void CountConsoleGames()
    {
        if (consolesCounted) return;
        consolesCounted = true;
        try
        {
            var shelves = await Task.Run(RomLibrary.Shelves);
            if (IsDisposed) return;
            gamesMenu.SetGames(GameList(shelves.ToDictionary(s => s.Id, s => s.Count)));
        }
        catch (Exception e) { System.Diagnostics.Debug.WriteLine(e); }
    }
    private readonly BufferedPanel gameView = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly Label gameTitle = Label("", 18, Theme.Text), gameHelp = Label("", 9.5f, Theme.Muted);
    private Control? activeGame;
    private long? pendingResume;
    private DateTime resumeDeadline;
    private DateTime nextHistorySave;
    private bool endedRecorded;
    private ChannelItem? current;
    private string view = "Live TV";
    private bool immersive;
    private Rectangle immersiveRestoreBounds;
    private FormWindowState immersiveRestoreState;
    private bool immersiveRestoreTopMost;
    private Size immersiveMinimumSize;
    private readonly BufferedPanel playerHeader = new() { Dock = DockStyle.Top, Height = 62 };
    private readonly FlowLayoutPanel playerControls = new() { Dock = DockStyle.Bottom, Height = 120, BackColor = Theme.Surface, Padding = new Padding(12, 14, 8, 8), WrapContents = true };
    private int loadVersion;
    private bool resourcesDisposed;
    private readonly string settingsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "settings.json");
    // Movies/Series shelves: All, Recently watched, Favorites.
    private const string ShelfAll = "All", ShelfRecent = "Recently watched", ShelfFavorites = "Favorites";
    private string shelf = ShelfAll;
    private readonly Dictionary<string, ModernButton> shelfButtons = new();
    // Favorites view: filter between kinds of favorites; the choice is remembered while the app runs.
    private const string FavAll = "All", FavMovies = "Movies", FavShows = "Shows", FavLive = "Live & Radio";
    private string favoriteKind = FavAll;
    private readonly Dictionary<string, ModernButton> favoriteKindButtons = new();
    // Movies: newest uploads first, or A to Z (remembered). Not offered on Recently watched, which goes by last watched.
    private readonly ModernButton movieSort = new() { Width = 150, Visible = false, AccessibleName = "Movie order" };
    private bool MovieSortShown => view == "Movies" && shelf != ShelfRecent;
    private bool MoviesByNewest => MovieSortShown && settings.MovieSort != "az";
    private IEnumerable<ModernButton> HeaderToggles => ShelvesVisible ? (MovieSortShown ? shelfButtons.Values.Append(movieSort) : shelfButtons.Values) : view == "Favorites" ? favoriteKindButtons.Values : view == "Live TV" && inNews && newsBack != null ? new[] { newsBack } : Enumerable.Empty<ModernButton>();
    // Fullscreen playback hides the pointer after a short pause; any movement brings it back.
    private readonly System.Windows.Forms.Timer cursorTimer = new() { Interval = 200 };
    private const int FullVolume = 100; // Windows and the speakers set the loudness
    private Point lastCursor; private DateTime lastCursorMove = DateTime.Now; private bool cursorHidden;
    private static readonly string[] NavNames = { "Live TV", "Movies", "Series", "Radio", "Music", "Kids", "Favorites", "YouTube", "Games", "Settings" };
    private static readonly string[] NavIcons = { "◉", "▶", "▤", "♫", "♪", "☺", "★", "▷", "◆", "⚙" };
    private readonly List<Control> wideSidebarOnly = new();
    private bool ShelvesVisible => view is "Movies" or "Series";
    // Sizes set at runtime are in 96-DPI units and must be scaled; WinForms only auto-scales the initial layout.
    // Before that initial scaling runs, values stay unscaled (the auto-scale will scale them).
    private bool layoutScaled;
    private int S(int value) => layoutScaled ? (int)Math.Round(value * DeviceDpi / 96f) : value;
    private int ResizeBorder => WindowState == FormWindowState.Normal && !immersive ? Math.Max(4, (int)Math.Round(6 * DeviceDpi / 96f)) : 0;

    public MainForm()
    {
        using (var iconStream = typeof(MainForm).Assembly.GetManifestResourceStream("Stream.AppIcon"))
        {
            if (iconStream != null) { using var appIcon = new Icon(iconStream); Icon = (Icon)appIcon.Clone(); }
        }
        // Designer-style ordering: the scale mode is set while layout is suspended, so the resume below scales
        // every child control to the monitor DPI. Set outside a suspended layout, only the form itself was
        // scaled and controls kept 100% sizes while text drew at 150% (clipping labels such as "STREAM").
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96,96); AutoScaleMode = AutoScaleMode.Dpi;
        Text = "STREAM / IPTV"; BackColor = Theme.Background; ForeColor = Theme.Text;
        Font = new Font("Segoe UI", 10); FormBorderStyle = FormBorderStyle.None;
        // Small minimum so the player can sit in a screen corner or be snapped to half the screen.
        Size = new Size(1380, 860); MinimumSize = new Size(480, 300); StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true; KeyPreview = true; ResizeRedraw = true;
        LoadSettingsFile(); radioFavorites = radio.LoadFavorites(); foreach (var c in newsChannels) c.Favorite = IsFavorite(c);
        BuildLayout();
        Theme.Apply(ThemesForm.Saved(settings), this);
        ResumeLayout(false); PerformLayout();
        layoutScaled = true; UpdateShelfHeader(); ApplyResponsiveLayout();
        Core.Initialize(); 
        // DirectSound gives every player a volume of its own; VLC's usual output has one for the whole app.
        vlc = new LibVLC("--aout=directsound"); player = CreatePlayer(); video.MediaPlayer = player;
        metadataClient.UseOmdb(omdbClient);
        seriesBrowser.Configure(metadataClient, watchHistory, bannerImages); movieBrowser.Configure(omdbClient, watchHistory, metadataClient, bannerImages);
        // Window placement is applied after DPI scaling (done above) so saved pixel bounds are not rescaled.
        Load += (_, _) => RestoreWindowPlacement();
        FormClosing += (_, _) => { CaptureProgress(); SavePips(); SaveWindowPlacement(); SaveSettings(); };
        Resize += (_, _) => ApplyResponsiveLayout();
        radioArt.DoubleClick += (_, _) => ToggleImmersive();
        ticker.Tick += (_, _) =>
        {
            UpdatePlayback(); UpdatePips(); SyncKeepAwake();
            if (youTubeOpen && !youTube.Poll()) { youTubeOpen = false; youTubeMessage.Text = "YouTube was closed."; youTubeRetry.Visible = true; }
            PauseMusicForFirefox();
        };
        ticker.Start();
        Move += (_, _) => SyncYouTube();
        Activated += (_, _) => { youTube.Raise(); RaisePips(); };
        debounce.Tick += (_, _) => { debounce.Stop(); ApplyFilters(); if (view == "Radio") SearchRadio(); };
        search.TextChanged += (_, _) => { debounce.Stop(); debounce.Start(); };
        categories.SelectionChanged += ApplyFilters;
        languages.SelectionChanged += () => { settings.LiveLanguage = languages.SelectedCategory == AllLanguages ? "" : languages.SelectedCategory; SaveSettings(); ApplyFilters(); };
        _ = LoadLanguages();
        seriesBrowser.BackRequested += DetailsBack; personBrowser.BackRequested += DetailsBack;
        movieBrowser.PersonRequested += person => OpenDetails(new DetailsPage(personBrowser, null, person));
        seriesBrowser.PersonRequested += person => OpenDetails(new DetailsPage(personBrowser, null, person));
        personBrowser.OpenRequested += card => OpenDetails(new DetailsPage(card.Kind == "Movies" ? movieBrowser : seriesBrowser, card, null), reload: true);
        personBrowser.Configure(people, FindInLibrary);
        movieBrowser.BackRequested += DetailsBack; movieBrowser.PlayRequested += Play; movieBrowser.FavoriteRequested += ToggleFavorite;
        movieBrowser.ResumeRequested += StartPlayback;
        seriesBrowser.PlayRequested += Play;
        seriesBrowser.ResumeRequested += StartPlayback; seriesBrowser.FavoriteRequested += ToggleFavorite;
        grid.PlayRequested += SelectCard; grid.FavoriteRequested += ToggleFavorite; grid.LeftEdgeReached += FocusMenu;
        cursorTimer.Tick += (_, _) => UpdateCursor(); cursorTimer.Start();
        StartControllerNavigation();
        KeyDown += (_, e) =>
        {
            if (search.ContainsFocus || categories.ContainsFocus) return;
            spaceHandled = false;
            if (!playback.Visible || e.Modifiers != Keys.None) return;
            if (e.KeyCode == Keys.Space) { spaceHandled = true; if (!spaceDown) TogglePause(); spaceDown = true; e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.S && current != null && current.Kind != "Radio") { ToggleSubtitles(); e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.A && current != null && current.Kind != "Radio") { NextAudio(); e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.N && pauseOverlay.Visible && pauseOverlay.HasNext) { SkipToNextEpisode(); e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.P && current != null) { PopOut(); e.SuppressKeyPress = true; }
        };
        // Buttons act when Space is released. The Space that paused must not also press the button that has the focus
        // (usually Play / Pause itself, which started the film again at once).
        KeyUp += (_, e) =>
        {
            if (e.KeyCode != Keys.Space) return;
            spaceDown = false;
            if (spaceHandled) { spaceHandled = false; e.Handled = true; }
        };
        Deactivate += (_, _) => spaceDown = spaceHandled = false;
        Shown += async (_, _) =>
        {
            metadataClient.PreferOmdb = settings.MetadataSource == "OMDb";
            LoadNews();
            await LoadPlaylists();
        };
    }
    private static Label Label(string text, float size, Color color) => new() { Text = text, AutoSize = false, ForeColor = color, Font = new Font("Segoe UI", size), TextAlign = ContentAlignment.MiddleLeft };
    private static ModernButton Button(string text, int width, Action action)
    { var b = new ModernButton { Text = text, Width = width }; b.Click += (_, _) => action(); return b; }
    private void BuildLayout()
    {
        SuspendLayout();
        Controls.Add(library); Controls.Add(playback); Controls.Add(sidebar); Controls.Add(chrome);
        var title = Label("STREAM   /   PERSONAL TELEVISION", 9, Theme.Muted); title.Dock = DockStyle.Fill;
        chrome.Controls.Add(title);
        var windowButtons = new FlowLayoutPanel { Dock = DockStyle.Right, Width = 172, WrapContents = false, Padding = new Padding(0,6,6,0) };
        WindowControlButton WindowButton(WindowControlKind kind, Action action)
        {
            var button = new WindowControlButton { Kind = kind };
            button.Click += (_, _) => action(); windowTips.SetToolTip(button,button.AccessibleName);
            windowButtons.Controls.Add(button); return button;
        }
        WindowButton(WindowControlKind.Themes, OpenThemes);
        WindowButton(WindowControlKind.Minimize, () => WindowState = FormWindowState.Minimized);
        var maximize = WindowButton(WindowControlKind.Maximize, ToggleMaximize);
        WindowButton(WindowControlKind.Close, Close);
        Resize += (_, _) =>
        {
            maximize.Kind = WindowState == FormWindowState.Maximized ? WindowControlKind.Restore : WindowControlKind.Maximize;
            windowTips.SetToolTip(maximize,maximize.AccessibleName);
        };
        // Playlist status and clock live in the title bar, so the library needs no separate top row.
        status.Dock = clock.Dock = DockStyle.Right; status.AutoEllipsis = true; status.TextAlign = clock.TextAlign = ContentAlignment.MiddleRight;
        status.Width = 320; clock.Width = 170;
        chrome.Controls.Add(status); chrome.Controls.Add(clock); chrome.Controls.Add(windowButtons);
        chrome.Resize += (_, _) => { clock.Visible = chrome.Width >= S(860); status.Visible = chrome.Width >= S(620); };
        foreach (Control c in new Control[] { chrome, title, status, clock })
        {
            c.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); } };
            c.DoubleClick += (_, _) => ToggleMaximize();
        }
        var brand = Label("STREAM", 23, Theme.Accent); brand.SetBounds(16, 26, 156, 50); sidebar.Controls.Add(brand);
        var caption = Label("YOUR WORLD. ON PLAY.", 8, Theme.Muted); caption.SetBounds(18, 78, 156, 24); sidebar.Controls.Add(caption);
        for (int i = 0; i < NavNames.Length; i++)
        {
            string name = NavNames[i]; var b = Button(NavIcons[i]+"   "+name, 152, () => { if (name == "Settings") OpenSettings(); else SwitchView(name); });
            b.AccessibleName = name; windowTips.SetToolTip(b, name);
            b.SetBounds(12, 124+i*54, 152, 48); nav[name] = b; sidebar.Controls.Add(b);
        }
        var hint = sidebarHint; hint.Text = "PERSONAL LIBRARY\nRight-click: favorite\nF11  Fullscreen\nEsc  Return";
        hint.Dock = DockStyle.Bottom; hint.Height = 110; hint.Padding = new Padding(16, 0, 8, 20); sidebar.Controls.Add(hint);
        wideSidebarOnly.AddRange(new Control[] { brand, caption, hint });
        // The hint sits under the nav buttons; drop it rather than overlap them on short windows.
        sidebar.Resize += (_, _) => hint.Visible = sidebar.Width > S(100) && sidebar.ClientSize.Height >= S(124 + NavNames.Length*54 + 110);
        search.Dock = DockStyle.Fill; searchBox.Controls.Add(search);
        libraryHeader.Controls.Add(heading); libraryHeader.Controls.Add(searchBox);
        libraryHeader.Controls.Add(categories); libraryHeader.Controls.Add(languages);
        languages.SetChoices(Array.Empty<string>(), AllLanguages);
        int shelfX = 12;
        foreach (var (name, width) in new[] { (ShelfAll, 90), (ShelfRecent, 190), (ShelfFavorites, 140) })
        {
            string label = name == ShelfRecent ? "⟲  Recently watched" : name == ShelfFavorites ? "★  Favorites" : name;
            var b = Button(label, width, () => SelectShelf(name)); b.SetBounds(shelfX, 90, width, 38); b.AccessibleName = name + " shelf";
            shelfButtons[name] = b; libraryHeader.Controls.Add(b); shelfX += width + 8;
        }
        foreach (var (name, width) in new[] { (FavAll, 90), (FavMovies, 120), (FavShows, 110), (FavLive, 150) })
        {
            string label = name switch { FavMovies => "▶  Movies", FavShows => "▤  Shows", FavLive => "◉  Live & Radio", _ => name };
            var b = Button(label, width, () => { favoriteKind = name; UpdateShelfHeader(); ApplyFilters(); grid.Focus(); });
            b.SetBounds(0, 90, width, 38); b.AccessibleName = name + " favorites"; b.Visible = false;
            favoriteKindButtons[name] = b; libraryHeader.Controls.Add(b);
        }
        movieSort.Click += (_, _) => { settings.MovieSort = settings.MovieSort == "az" ? "newest" : "az"; SaveSettings(); UpdateShelfHeader(); ApplyFilters(); grid.Focus(); };
        windowTips.SetToolTip(movieSort, "Switch between newest uploads first and A to Z");
        movieSort.SetBounds(0, 90, 150, 38); libraryHeader.Controls.Add(movieSort);
        newsBack = Button("‹  Live TV", 120, ExitNews); newsBack.SetBounds(0, 90, 120, 38); newsBack.Visible = false; libraryHeader.Controls.Add(newsBack);
        libraryHeader.Resize += (_, _) => LayoutLibraryHeader();
        categories.SetCategories(Array.Empty<string>());
        // Shown while Firefox starts, and if it's closed or can't start; Firefox covers it once open.
        youTubeMessage.TextAlign = ContentAlignment.MiddleCenter; youTubeMessage.Dock = DockStyle.Fill;
        var youTubeActions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 120, FlowDirection = FlowDirection.TopDown, WrapContents = false };
        youTubeActions.Controls.Add(youTubeRetry); youTubeActions.Resize += (_, _) => youTubeRetry.Margin = new Padding(Math.Max(0, (youTubeActions.Width - youTubeRetry.Width) / 2), 0, 0, 0);
        youTubeRetry.Click += (_, _) => StartYouTube();
        youTubePanel.Controls.Add(youTubeMessage); youTubePanel.Controls.Add(youTubeActions);
        youTubePanel.SizeChanged += (_, _) => SyncYouTube();
        library.Controls.Add(youTubePanel); library.Controls.Add(musicPanel);
        var gamesHeader = new BufferedPanel { Dock = DockStyle.Top, Height = 64 };
        var gamesTitle = Label("Games", 22, Theme.Text); gamesTitle.Dock = DockStyle.Fill; gamesHeader.Controls.Add(gamesTitle);
        var gameHeader = new BufferedPanel { Dock = DockStyle.Top, Height = 58 };
        var backToGames = Button("‹  Games", 110, LeaveGame); backToGames.Location = new Point(0, 4);
        gameTitle.SetBounds(126, 4, 260, 42); gameHelp.AutoEllipsis = true; gameHelp.SetBounds(390, 6, 600, 38);
        gameHeader.Controls.Add(backToGames); gameHeader.Controls.Add(gameTitle); gameHeader.Controls.Add(gameHelp);
        gameHeader.Resize += (_, _) => gameHelp.Width = Math.Max(0, gameHeader.Width - gameHelp.Left);
        gameView.Controls.Add(gameHeader);
        gamesMenu.GameChosen += LaunchGame; gamesMenu.LeftEdgeReached += FocusMenu;
        gamesPanel.Controls.Add(gamesMenu); gamesPanel.Controls.Add(gamesHeader); gamesPanel.Controls.Add(gameView);
        library.Controls.Add(gamesPanel);
        library.Controls.Add(grid); library.Controls.Add(libraryHeader); library.Controls.Add(seriesBrowser); library.Controls.Add(movieBrowser); library.Controls.Add(personBrowser); BuildTrailers();
        playerHeader.Controls.Add(Button("‹  Library", 110, () => ShowLibrary()));
        now.SetBounds(130, 0, 600, 48); now.Anchor = AnchorStyles.Left | AnchorStyles.Top | AnchorStyles.Right; playerHeader.Controls.Add(now);
        var controls = playerControls;
        pause.Click += (_, _) => TogglePause();
        controls.Controls.Add(pause); var seekLine = new Panel { Dock = DockStyle.Fill, Padding = new Padding(0, 7, 0, 0) }; // a track bar draws along its top: level with the buttons
        seekLine.Controls.Add(seek); seekGroup.Controls.Add(seekLine); seekGroup.Controls.Add(skipBack); seekGroup.Controls.Add(skipForward); controls.Controls.Add(seekGroup); timing.Size = new Size(125, 38); controls.Controls.Add(timing);
        skipBack.Click += (_, _) => SkipTen(-1); skipForward.Click += (_, _) => SkipTen(1);
        windowTips.SetToolTip(skipBack, skipBack.AccessibleName); windowTips.SetToolTip(skipForward, skipForward.AccessibleName);
        seek.Scroll += (_, _) => { skipTarget = null; if (player.IsSeekable) player.Position = seek.Value/1000f; };
        favorite.Click += (_, _) => { if (current != null) ToggleFavorite(current); }; controls.Controls.Add(favorite);
        tracksButton.Click += (_, _) => OpenTracksMenu(); controls.Controls.Add(tracksButton);
        windowTips.SetToolTip(tracksButton, "Choose the audio track and subtitles (A: next audio, S: subtitles on / off)");
        WireVideo(video);
        popOut.Click += (_, _) => PopOut(); controls.Controls.Add(popOut);
        windowTips.SetToolTip(popOut, "Keep this playing in a small window while you do something else (P)");
        // Each click moves to the next style; radio keeps playing throughout.
        visualsButton.Click += (_, _) => { int i = Array.IndexOf(VisualStyles, settings.RadioVisuals); settings.RadioVisuals = VisualStyles[(i + 1) % VisualStyles.Length]; SaveSettings(); ShowRadioVisuals(); };
        controls.Controls.Add(visualsButton);
        radioVisuals.KeyRequested += key => BeginInvoke(() => { if (key == "toggle" || key == "F11") ToggleImmersive(); else if (immersive) ToggleImmersive(); });
        fullscreenButton = Button("⛶  Fullscreen", 130, ToggleImmersive); controls.Controls.Add(fullscreenButton);
        pauseOverlay.MouseClick += (_, e) => { if (e.Button == MouseButtons.Right) OpenTracksMenu(Cursor.Position); else if (pauseOverlay.IsNextAt(e.Location)) SkipToNextEpisode(); else if (wantPaused) TogglePause(); };
        // Controls grow to as many wrapped rows as the width needs; a small window hides the extras.
        controls.AutoSize = true; controls.AutoSizeMode = AutoSizeMode.GrowAndShrink; controls.MinimumSize = new Size(0, 48);
        controls.SizeChanged += (_, _) => FitSeekBar();
        playback.Controls.Add(liveNote); playback.Controls.Add(pauseOverlay); playback.Controls.Add(radioVisuals); playback.Controls.Add(radioArt); playback.Controls.Add(video); playback.Controls.Add(controls); playback.Controls.Add(playerHeader);
        SwitchView("Live TV"); ResumeLayout(true);
    }
    private void SwitchView(string name)
    {
        if (musicFullScreen && name != "Music") SetMusicFullScreen(false);
        // A game in full screen comes back into its section first, so the menu is there again.
        if (activeGame != null && fullScreenPage == activeGame) SetPageFullScreen(activeGame, gameView, false);
        // Clicking the section being watched or read about is a way back to its list: the place in it is kept.
        bool goingBack = name == view && shelf == ShelfAll && !inNews && search.Text.Length == 0 && (playback.Visible || currentDetails != null);
        CloseDetailsViews();
        view = name; heading.Text = name; shelf = ShelfAll; inNews = false;
        // Each section starts with an empty search; the pending (debounced) search for the old text is dropped.
        if (search.Text.Length > 0) search.Text = "";
        debounce.Stop();
        bool youTubeView = name == "YouTube", gamesView = name == "Games", musicView = name == "Music";
        youTubePanel.Visible = youTubeView; gamesPanel.Visible = gamesView; musicPanel.Visible = musicView;
        if (gamesView) CountConsoleGames();
        grid.Visible = libraryHeader.Visible = !youTubeView && !gamesView && !musicView;
        if (musicView && musicWeb == null)
        {
            musicWeb = new MusicHost { Dock = DockStyle.Fill };
            musicWeb.ProblemChanged += (_, _) => BeginInvoke(() => status.Text = musicWeb?.Problem ?? "");
            musicWeb.FullScreenChanged += (_, on) => BeginInvoke(() => SetMusicFullScreen(on));
            musicPanel.Controls.Add(musicWeb);
        }
        if (gamesView) ShowGamesMenu();
        foreach (var pair in nav) { pair.Value.Active = pair.Key == name; pair.Value.Invalidate(); }
        if (name == "Radio") { radioCountryDefault = true; LoadRadio(); }
        UpdateShelfHeader();
        ShowLibrary(goingBack); // filters the new view; filtering it again here doubled the work on large playlists
        if (youTubeView && youTubeWeb == null && !youTube.IsRunning) StartYouTube();
        SyncYouTube();
    }
    private void SelectShelf(string name)
    {
        shelf = name; UpdateShelfHeader(); ApplyFilters(); grid.Focus();
    }
    private void UpdateShelfHeader()
    {
        bool shelves = ShelvesVisible;
        foreach (var pair in shelfButtons) { pair.Value.Visible = shelves; pair.Value.Active = pair.Key == shelf; }
        movieSort.Visible = MovieSortShown; movieSort.Text = settings.MovieSort == "az" ? "⇅  A – Z" : "⇅  Newest first";
        foreach (var pair in favoriteKindButtons) { pair.Value.Visible = view == "Favorites"; pair.Value.Active = pair.Key == favoriteKind; }
        if (newsBack != null) newsBack.Visible = view == "Live TV" && inNews;
        languageFilterShown = view == "Live TV" && !inNews && languageIndex != null; languages.Visible = languageFilterShown;
        LayoutLibraryHeader();
        if (view == "Live TV" && inNews)
        {
            grid.EmptyMessage = newsLoading ? "Loading news channels…" : "No news channels match. Try another name or country.";
            return;
        }
        string noun = view == "Movies" ? "movies" : "shows";
        if (view == "Radio")
        {
            grid.EmptyMessage = radioLoading ? "Loading radio stations…" : search.Text.Trim().Length > 0 ? "No stations found. Try a station name, a genre such as jazz, or a city."
                : "Radio stations are unavailable right now. Check your connection and open Radio again.";
            return;
        }
        if (view == "Favorites")
        {
            string kind = favoriteKind switch { FavMovies => "movies", FavShows => "shows", FavLive => "channels or stations", _ => "items" };
            grid.EmptyMessage = $"No favorite {kind} yet. {FavoriteHow}, or use Add to Favorites on its details page.";
            return;
        }
        grid.EmptyMessage = !shelves || shelf == ShelfAll ? ChannelGrid.DefaultEmptyMessage
            : shelf == ShelfRecent ? $"No recently watched {noun} yet. Anything you start watching appears here, even after closing the app."
            : $"No favorite {noun} yet. {FavoriteHow}, or use Add to Favorites on its details page.";
    }
    // Title, shelves, search and category picker share one row when the width allows (e.g. maximized);
    // narrower windows wrap shelves and then search onto further rows instead of clipping them.
    private void LayoutLibraryHeader()
    {
        int w = libraryHeader.ClientSize.Width;
        if (w <= 0) return;
        int gap = S(8), x0 = S(12), rowStep = S(54), right = w - S(4);
        int searchMin = S(180), searchMax = S(340);
        var free = new List<(int Start, int End)>();
        void Place(Control c, int x, int row, int width) => c.SetBounds(x, S(4) + row*rowStep + (S(48) - c.Height)/2, width, c.Height);

        int headingW = TextRenderer.MeasureText(heading.Text, heading.Font).Width + S(12);
        heading.Height = S(48); Place(heading, x0, 0, headingW);
        Place(categories, right - categories.Width, 0, categories.Width);
        int pickersLeft = right - categories.Width;
        if (languageFilterShown) { pickersLeft -= gap + languages.Width; Place(languages, pickersLeft, 0, languages.Width); }
        free.Add((x0 + headingW + S(8), pickersLeft - gap));

        var toggles = HeaderToggles.ToList();
        if (toggles.Count > 0)
        {
            int shelvesW = toggles.Sum(b => b.Width + gap) - gap;
            int row = free[0].End - free[0].Start >= shelvesW ? 0 : 1;
            if (row == 1) free.Add((x0, right));
            int x = free[row].Start;
            foreach (var b in toggles) { Place(b, x, row, b.Width); x += b.Width + gap; }
            free[row] = (x + S(8), free[row].End);
        }

        int searchRow = free.FindIndex(f => f.End - f.Start >= searchMin);
        if (searchRow < 0) { free.Add((x0, right)); searchRow = free.Count - 1; }
        int searchW = Math.Min(searchMax, free[searchRow].End - free[searchRow].Start);
        searchBox.Height = S(40);
        // Beside the picker, search hugs the right edge; on its own row it starts at the left.
        Place(searchBox, searchRow == 0 || free[searchRow].Start > x0 ? free[searchRow].End - searchW : x0, searchRow, searchW);

        int height = S(8) + free.Count*rowStep;
        if (libraryHeader.Height != height) libraryHeader.Height = height;
    }
    // Back from the player, the list is where it was left; another section starts at its top.
    private void ShowLibrary(bool keepPlace = true)
    {
        if (immersive) ToggleImmersive();
        if (current != null)
        {
            CaptureProgress();
            StopPlayerInBackground();
            pendingResume = null;
            current = null; wantPaused = false; pauseOverlay.Visible = false; ResetTracks();
            now.Text = "Choose something to watch";
            pause.Text = "▶  Play";
            favorite.Text = "☆ Favorite";
            ShowRadioVisuals();
            seek.Enabled = skipBack.Enabled = skipForward.Enabled = false; skipTarget = null;
            seek.Value = 0;
            timing.Text = "00:00 / LIVE";
        }
        seriesBrowser.RefreshProgress(); movieBrowser.RefreshFavorite(); movieBrowser.RefreshProgress();
        bool wasPlaying = playback.Visible;
        refreshInPlace = keepPlace; try { ApplyFilters(); } finally { refreshInPlace = false; }
        SuspendLayout(); playback.Visible = false; library.Visible = true; ResumeLayout(true);
        ApplyResponsiveLayout();
        if (wasPlaying && keepPlace && grid.Visible) grid.Focus(); // the arrow keys and the controller carry on from there
    }
    private void ApplyFilters()
    {
        grid.PosterMode = view is "Movies" or "Series" || (view == "Favorites" && favoriteKind is FavMovies or FavShows);
        if (view == "Radio") { ApplyRadioFilters(); return; }
        if (view == "Live TV" && inNews) { ApplyNewsFilters(); return; }
        var seenUrls = new HashSet<string>(StringComparer.Ordinal);
        var source = view == "Favorites" ? channels.Concat(radioFavorites).Concat(newsChannels).Where(c => seenUrls.Add(c.Url)) : channels.Concat(radioFavorites);
        var viewItems = source.Where(c => LibraryFilter.InView(c, view)).ToList();
        if (view == "Live TV" && languageIndex != null) viewItems = FilterByLanguage(viewItems);
        if (view == "Favorites" && favoriteKind != FavAll)
            viewItems = viewItems.Where(c => favoriteKind switch { FavMovies => c.Kind == "Movies", FavShows => c.Kind == "Series", _ => c.Kind is "Live TV" or "Radio" }).ToList();
        categories.SetCategories(viewItems.Select(c => c.Group));
        string category = categories.SelectedCategory;
        var filtered = viewItems.Where(c => category == "All categories" || c.Group.Equals(category, StringComparison.OrdinalIgnoreCase));
        var cards = SeriesCatalog.Cards(filtered, search.Text.Trim()).ToList();
        var watched = new Dictionary<ChannelItem, DateTime>(ReferenceEqualityComparer.Instance);
        foreach (var card in cards) { var at = AnnotateProgress(card); if (at.HasValue) watched[card] = at.Value; }
        DateTime LastWatched(ChannelItem c) => watched.TryGetValue(c, out var at) ? at : DateTime.MinValue;
        // Live TV, Series and Kids list A to Z (with the letter rail beside the scroll bar); Movies list the last
        // uploaded first unless A to Z is chosen; Recently watched stays newest first.
        bool newest = MoviesByNewest;
        bool alphabetical = view is "Live TV" or "Movies" or "Series" or "Kids" && !(ShelvesVisible && shelf == ShelfRecent) && !newest;
        IEnumerable<ChannelItem> shown = !ShelvesVisible || shelf == ShelfAll
            ? alphabetical || newest ? cards : cards.OrderByDescending(c => c.Episodes.Count > 0 ? LastWatched(c) : DateTime.MinValue)
            : shelf == ShelfRecent
                ? cards.Where(watched.ContainsKey).OrderByDescending(LastWatched)
                : cards.Where(c => c.Favorite || c.Episodes.Any(e => e.Favorite));
        if (newest) shown = LibrarySort.Newest(shown);
        if (view == "Live TV")
        {
            // The News folder leads Live TV; a search also finds news channels by name. It stays pinned whatever
            // language is chosen (the language filter is remembered, and News has its own countries inside).
            string text = search.Text.Trim();
            if (text.Length > 0)
            {
                var playlistUrls = cards.Select(c => c.Url).ToHashSet(StringComparer.Ordinal);
                shown = shown.Concat(newsChannels.Where(c => !playlistUrls.Contains(c.Url) && c.Name.Contains(text, StringComparison.OrdinalIgnoreCase)));
            }
            if (alphabetical) shown = LibrarySort.Order(shown);
            if (category == "All categories" && (text.Length == 0 || "news".Contains(text, StringComparison.OrdinalIgnoreCase)))
            { newsFolder.Group = $"{newsChannels.Count:N0} free live news channels"; shown = shown.Prepend(newsFolder); }
        }
        else if (alphabetical) shown = LibrarySort.Order(shown);
        grid.Alphabetical = alphabetical;
        ShowCards(shown);
    }
    private void ShowCards(IEnumerable<ChannelItem> cards) { if (refreshInPlace) grid.RefreshItems(cards); else grid.SetItems(cards); }
    // Languages for the live channels: the database loads once at start (from a local copy when it is recent); the
    // playlist's channels are tagged off the UI thread, and Live TV then shows the language picker.
    private async Task LoadLanguages()
    {
        try
        {
            var index = await languageDirectory.Load(lifetime.Token);
            var current = channels;
            await Task.Run(() => AssignLanguages(current, index), lifetime.Token);
            if (IsDisposed) return;
            languageIndex = index;
            // A playlist that finished loading meanwhile was tagged without the index; tag it now.
            if (!ReferenceEquals(current, channels)) { var latest = channels; await Task.Run(() => AssignLanguages(latest, index), lifetime.Token); if (IsDisposed) return; }
            UpdateShelfHeader();
            if (view == "Live TV") { refreshInPlace = true; try { ApplyFilters(); } finally { refreshInPlace = false; } }
        }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or OperationCanceledException or IOException) { }
    }
    private static void AssignLanguages(IEnumerable<ChannelItem> items, LanguageIndex index)
    { foreach (var c in items) if (c.Kind == "Live TV") c.Languages = index.For(c); }
    // Lists the languages present in Live TV (most common first would bury the rest, so A–Z with search), then keeps
    // the channels in the chosen one. The choice is remembered.
    private List<ChannelItem> FilterByLanguage(List<ChannelItem> items)
    {
        var present = new HashSet<string>(StringComparer.OrdinalIgnoreCase); bool unknown = false;
        foreach (var c in items) { if (c.Languages.Length == 0) unknown = true; else foreach (var l in c.Languages) present.Add(l); }
        var list = present.OrderBy(l => l, StringComparer.CurrentCultureIgnoreCase).ToList();
        if (unknown) list.Add(UnknownLanguage);
        languages.SetChoices(list, AllLanguages);
        if (settings.LiveLanguage.Length > 0 && languages.SelectedCategory == AllLanguages) languages.SelectChoice(settings.LiveLanguage);
        string chosen = languages.SelectedCategory;
        if (chosen == AllLanguages) return items;
        if (chosen == UnknownLanguage) return items.Where(c => c.Languages.Length == 0).ToList();
        return items.Where(c => c.Languages.Contains(chosen, StringComparer.OrdinalIgnoreCase)).ToList();
    }
    // Sets the card's resume label and progress bar; returns when it was last watched (null if never).
    private DateTime? AnnotateProgress(ChannelItem card)
    {
        card.ResumeSummary = ""; card.Progress = 0;
        if (!WatchHistory.Tracks(card)) return null;
        var progress = watchHistory.Get(card);
        if (progress == null) return null;
        var target = WatchHistory.ResumeTarget(card, progress);
        if (card.Kind == "Movies")
        {
            if (target.Item != null)
            {
                card.ResumeSummary = progress.DurationMs > 0 ? $"Resume · {WatchHistory.FormatTime(progress.DurationMs - progress.PositionMs)} left" : $"Resume · {WatchHistory.FormatTime(progress.PositionMs)}";
                card.Progress = progress.DurationMs > 0 ? (double)progress.PositionMs / progress.DurationMs : 0;
            }
            else if (progress.Completed) card.ResumeSummary = "Watched";
        }
        else if (target.Item != null)
        {
            card.ResumeSummary = $"Resume · S{target.Item.SeasonNumber} E{target.Item.EpisodeNumber}";
            if (target.Position > 0 && progress.DurationMs > 0) card.Progress = (double)target.Position / progress.DurationMs;
        }
        else if (progress.Completed) card.ResumeSummary = "Series completed";
        return progress.UpdatedUtc;
    }
    private void SelectCard(ChannelItem card)
    {
        // Recently watched is for picking up quickly: a click resumes immediately instead of opening details.
        if (ShelvesVisible && shelf == ShelfRecent)
        {
            var target = WatchHistory.ResumeTarget(card, watchHistory.Get(card));
            if (target.Item != null) { StartPlayback(target.Item, target.Position); return; }
        }
        if (card.Kind == "Folder") { EnterNews(); return; }
        if (card.Kind == "Movies" || card.Episodes.Count > 0)
        {
            detailsHistory.Clear(); currentDetails = null;
            OpenDetails(new DetailsPage(card.Kind == "Movies" ? movieBrowser : seriesBrowser, card, null), reload: true);
            return;
        }
        Play(card);
    }
    // Opens a movie, series or person page. Going back (reload false) reuses a page that still shows the same thing.
    private void OpenDetails(DetailsPage page, bool push = true, bool reload = false)
    {
        if (push && currentDetails != null) detailsHistory.Push(currentDetails);
        currentDetails = page;
        if (page.View == movieBrowser && page.Card != null && (reload || movieBrowser.Current != page.Card)) movieBrowser.ShowMovie(page.Card);
        else if (page.View == seriesBrowser && page.Card != null && (reload || seriesBrowser.Current != page.Card)) seriesBrowser.ShowSeries(page.Card);
        else if (page.View == personBrowser && page.Person != null && (reload || personBrowser.PersonName != page.Person.Name)) personBrowser.ShowPerson(page.Person);
        bool nested = detailsHistory.Count > 0;
        movieBrowser.SetBackText(nested ? "‹  Back" : "‹  Library");
        seriesBrowser.SetBackText(nested ? "‹  Back" : "‹  All series");
        ShowDetails(page.View);
    }
    private void DetailsBack()
    {
        if (TrailerOpen) { CloseTrailer(); return; }
        if (detailsHistory.Count > 0) OpenDetails(detailsHistory.Pop(), push: false);
        else { CloseDetailsViews(); if (grid.Visible) grid.Focus(); }
    }
    // Playlist titles matching an actor's role: films by title (and year when both have one), series by show name.
    private (List<ChannelItem> Source, int Count, Dictionary<string, List<ChannelItem>> Movies, Dictionary<string, ChannelItem> Shows)? libraryIndex;
    private ChannelItem? FindInLibrary(PersonCredit credit)
    {
        static string Title(string name) => PeopleDirectory.Normalize(MovieCatalog.Lookup(name).Title);
        if (libraryIndex is not { } index || !ReferenceEquals(index.Source, channels) || index.Count != channels.Count)
        {
            var movies = channels.Where(c => c.Kind == "Movies").GroupBy(c => Title(c.Name)).ToDictionary(g => g.Key, g => g.ToList());
            var shows = new Dictionary<string, ChannelItem>();
            foreach (var card in SeriesCatalog.Cards(channels.Where(c => c.Kind == "Series"), "")) shows.TryAdd(Title(card.Name), card);
            libraryIndex = index = (channels, channels.Count, movies, shows);
        }
        string key = PeopleDirectory.Normalize(credit.Title);
        if (key.Length == 0) return null;
        if (credit.IsTelevision) return index.Shows.GetValueOrDefault(key);
        if (!index.Movies.TryGetValue(key, out var found)) return null;
        int? Year(ChannelItem movie) => int.TryParse(MovieCatalog.Lookup(movie.Name).Year, out int y) ? y : null;
        // A remake shares the title: when both years are known they must agree.
        return found.FirstOrDefault(m => credit.Year is int y && Year(m) is int my && Math.Abs(my - y) <= 1)
            ?? found.FirstOrDefault(m => credit.Year == null || Year(m) == null);
    }
    private void ShowDetails(Control details)
    {
        CloseTrailer();
        library.SuspendLayout(); grid.Visible = libraryHeader.Visible = false;
        seriesBrowser.Visible = movieBrowser.Visible = personBrowser.Visible = false;
        details.Visible = true; details.BringToFront(); library.ResumeLayout(true);
    }
    private void CloseDetailsViews()
    {
        CloseTrailer();
        library.SuspendLayout(); movieBrowser.CancelLoading(); personBrowser.CancelLoading();
        detailsHistory.Clear(); currentDetails = null;
        seriesBrowser.Visible = movieBrowser.Visible = personBrowser.Visible = false;
        grid.Visible = libraryHeader.Visible = view is not ("YouTube" or "Games" or "Music"); library.ResumeLayout(true);
    }
    private void EnterNews()
    {
        inNews = true; newsDefault = true; heading.Text = "News";
        if (search.Text.Length > 0) search.Text = "";
        UpdateShelfHeader(); LoadNews(); ApplyFilters(); grid.Focus();
    }
    private void ExitNews()
    {
        inNews = false; heading.Text = view;
        if (search.Text.Length > 0) search.Text = "";
        categories.SelectChoice("All categories");
        UpdateShelfHeader(); ApplyFilters(); grid.Focus();
    }
    private async void LoadNews()
    {
        if (newsLoaded || newsLoading) return;
        newsLoading = true; if (inNews) UpdateShelfHeader();
        try
        {
            var loaded = await news.Load(lifetime.Token);
            foreach (var c in loaded) c.Favorite = IsFavorite(c);
            newsChannels = loaded; newsLoaded = true;
        }
        catch (Exception ex) when (ex is HttpRequestException or OperationCanceledException)
        { if (!lifetime.IsCancellationRequested && inNews) status.Text = "Worldwide news list unavailable • featured channels shown"; }
        finally { newsLoading = false; if (!IsDisposed && view is "Live TV" or "Favorites") { UpdateShelfHeader(); refreshInPlace = true; try { ApplyFilters(); } finally { refreshInPlace = false; } } }
    }
    // Featured first, then countries alphabetically; opening News selects Featured.
    private void ApplyNewsFilters()
    {
        string text = search.Text.Trim();
        var pool = newsChannels.Where(c => text.Length == 0 || c.Name.Contains(text, StringComparison.OrdinalIgnoreCase) || c.Group.Contains(text, StringComparison.OrdinalIgnoreCase)).ToList();
        categories.SetChoices(pool.Select(c => c.Group).Distinct(StringComparer.OrdinalIgnoreCase)
            .OrderBy(g => g == NewsDirectory.Featured ? 0 : 1).ThenBy(g => g, StringComparer.OrdinalIgnoreCase), "All categories");
        if (newsDefault) { categories.SelectChoice(NewsDirectory.Featured); newsDefault = false; }
        string country = categories.SelectedCategory;
        ShowCards(pool.Where(c => country == "All categories" || c.Group.Equals(country, StringComparison.OrdinalIgnoreCase)));
    }
    private async void LoadRadio()
    {
        if (radioLoaded || radioLoading) return;
        radioLoading = true; UpdateShelfHeader(); status.Text = "Loading radio stations…";
        try
        {
            var stations = await radio.Popular(lifetime.Token);
            MarkFavorites(stations); radioPopular = stations; radioLoaded = true;
            status.Text = $"●  Radio: {stations.Count:N0} popular stations";
        }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or OperationCanceledException)
        { if (!lifetime.IsCancellationRequested) status.Text = "Radio directory unavailable • open Radio to retry"; }
        finally { radioLoading = false; if (!IsDisposed && view == "Radio") { UpdateShelfHeader(); ApplyFilters(); } }
    }
    private async void SearchRadio()
    {
        string text = search.Text.Trim();
        if (text.Equals(radioResultsQuery, StringComparison.OrdinalIgnoreCase) && text.Length > 0) return;
        radioRequest?.Cancel(); radioRequest?.Dispose(); radioRequest = null;
        if (text.Length < 2) { radioResultsQuery = ""; radioResults = new(); return; }
        var request = radioRequest = CancellationTokenSource.CreateLinkedTokenSource(lifetime.Token);
        status.Text = "Searching all radio stations…";
        try
        {
            var found = await radio.Search(text, request.Token);
            if (request.IsCancellationRequested || IsDisposed) return;
            MarkFavorites(found); radioResults = found; radioResultsQuery = text;
            status.Text = $"●  Radio: {found.Count:N0} stations for “{text}”";
            if (view == "Radio") { UpdateShelfHeader(); ApplyFilters(); }
        }
        catch (OperationCanceledException) { }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException)
        { if (!request.IsCancellationRequested && !IsDisposed) status.Text = "Radio search unavailable • showing matching popular stations"; }
    }
    private void MarkFavorites(IEnumerable<ChannelItem> stations) { foreach (var s in stations) s.Favorite = settings.Favorites.Contains(s.Url); }
    // Favorites first, then popular; once a directory search for the current text returns, its results instead.
    private void ApplyRadioFilters()
    {
        string text = search.Text.Trim();
        IEnumerable<ChannelItem> pool;
        if (text.Length >= 2 && text.Equals(radioResultsQuery, StringComparison.OrdinalIgnoreCase)) pool = radioResults;
        else
        {
            var seen = new HashSet<string>(StringComparer.Ordinal);
            pool = radioFavorites.Concat(radioPopular).Where(s => seen.Add(s.Url));
            if (text.Length > 0) pool = pool.Where(s => s.Name.Contains(text, StringComparison.OrdinalIgnoreCase) || s.SourceGroup.Contains(text, StringComparison.OrdinalIgnoreCase) || s.Group.Contains(text, StringComparison.OrdinalIgnoreCase));
        }
        var stations = pool.ToList();
        categories.SetCategories(stations.Select(s => s.Group));
        if (radioCountryDefault && stations.Count > 0)
        {
            string? us = stations.Select(s => s.Group).FirstOrDefault(g => g.Equals(RadioDefaultCountry, StringComparison.OrdinalIgnoreCase) || g.Equals("United States", StringComparison.OrdinalIgnoreCase));
            if (us != null) categories.SelectChoice(us);
            radioCountryDefault = false;
        }
        string country = categories.SelectedCategory;
        ShowCards(stations.Where(s => country == "All categories" || s.Group.Equals(country, StringComparison.OrdinalIgnoreCase)));
    }
    private void Play(ChannelItem channel) => StartPlayback(channel, 0);
    // Station card or music visuals for radio, and the Visuals button only while radio plays.
    private void ShowRadioVisuals()
    {
        bool isRadio = current?.Kind == "Radio", on = isRadio && settings.RadioVisuals != "off";
        if (Array.IndexOf(VisualStyles, settings.RadioVisuals) < 0) settings.RadioVisuals = "off";
        string name = settings.RadioVisuals.Length > 0 ? char.ToUpperInvariant(settings.RadioVisuals[0]) + settings.RadioVisuals[1..] : "Off";
        visualsButton.Text = "♫  Visuals: " + name; visualsButton.Visible = isRadio;
        radioVisuals.SetStyle(on ? settings.RadioVisuals : "off");
        radioArt.Visible = isRadio && !on; radioVisuals.Visible = on;
    }
    // Stopping a network stream (radio especially) can block for a second while VLC closes the connection, which
    // made switching from a playing station to another view feel stuck. The library shows at once and VLC
    // finishes stopping on a worker thread; playback that starts meanwhile waits for it first.
    private Task stopping = Task.CompletedTask;
    private void StopPlayerInBackground()
    {
        var target = player;
        stopping = stopping.ContinueWith(_ => { target.Stop(); target.Media = null; }, CancellationToken.None, TaskContinuationOptions.None, TaskScheduler.Default);
    }
    private void WaitForStop() { try { stopping.Wait(TimeSpan.FromSeconds(5)); } catch (AggregateException) { } }
    private void StartPlayback(ChannelItem channel, long resumePosition)
    {
        // Already in a small window: that one comes back, rather than a second connection to the same stream.
        if (pips.Find(p => p.Item.Url == channel.Url) is { } open) { BringBack(open); return; }
        CaptureProgress();
        if (current == null) QuietPips();
        musicWeb?.PauseMedia();
        WaitForStop();
        player.Stop(); liveWatches.Remove(player);
        endedRecorded = false;
        pendingResume = resumePosition > 0 ? resumePosition : null;
        resumeDeadline = DateTime.UtcNow.AddSeconds(40); nextHistorySave = DateTime.UtcNow.AddSeconds(10);
        if (channel.Kind == "Radio") radio.CountClick(channel.StationId);
        ShowPlaying(channel, false);
        using var media = new Media(vlc, channel.Url, FromType.FromLocation);
        player.Play(media); player.Volume = FullVolume;
    }
    // The player page for something that starts, or comes back from a small window.
    private void ShowPlaying(ChannelItem channel, bool paused)
    {
        CloseTrailer();
        current = channel; skipTarget = null; now.Text = channel.Name; favorite.Text = channel.Favorite ? "★ Favorited" : "☆ Favorite";
        // Radio has no picture: show the station card where the video would be.
        bool isRadio = channel.Kind == "Radio";
        endHandledFor = null; wantPaused = paused; pauseOverlay.Visible = liveNote.Visible = false; ResetTracks();
        PreparePoster(channel);
        video.Visible = !isRadio;
        if (isRadio) { radioArt.ShowStation(channel); radioVisuals.ShowStation(channel); }
        ShowRadioVisuals();
        SuspendLayout(); library.Visible = false; playback.Visible = true; ResumeLayout(true);
        ApplyResponsiveLayout();
    }
    // While something plays (a channel, a film, an episode or radio), Windows keeps the display on and doesn't sleep.
    // The request belongs to the UI thread, which is where the ticker runs; it is dropped as soon as playback stops.
    private bool keepingAwake;
    private void SyncKeepAwake()
    {
        static bool Runs(MediaPlayer p) => p.IsPlaying || p.State is VLCState.Opening or VLCState.Buffering;
        bool playing = !resourcesDisposed && (current != null && (Runs(player) || WatchOf(player) is { Reconnecting: true }) || pips.Any(p => Runs(p.Player) || WatchOf(p.Player) is { Reconnecting: true }));
        if (playing == keepingAwake) return;
        keepingAwake = playing;
        SetThreadExecutionState(playing ? EsContinuous | EsSystemRequired | EsDisplayRequired : EsContinuous);
    }
    private const uint EsContinuous = 0x80000000, EsSystemRequired = 0x00000001, EsDisplayRequired = 0x00000002;
    [DllImport("kernel32.dll")] private static extern uint SetThreadExecutionState(uint flags);
    private void UpdatePlayback()
    {
        clock.Text = DateTime.Now.ToString("ddd, MMM d   HH:mm");
        if (current == null) return;
        if (pendingResume.HasValue)
        {
            if (player.IsPlaying && player.IsSeekable && player.Length > pendingResume.Value)
            { player.Time = pendingResume.Value; pendingResume = null; }
            else if (DateTime.UtcNow > resumeDeadline && !wantPaused)
            { pendingResume = null; status.Text = "This stream could not seek to its saved position"; }
        }
        if (DateTime.UtcNow >= nextHistorySave || (player.State == VLCState.Ended && !endedRecorded))
        { CaptureProgress(); nextHistorySave = DateTime.UtcNow.AddSeconds(10); }
        WatchLive(player, current, wantPaused);
        if (player.State == VLCState.Ended) { OnPlaybackEnded(); if (current == null) return; } // in case VLC's event was missed
        SyncPauseState(); SyncTracks();
        if (player.State == VLCState.Error && pips.Count > 0) status.Text = "Your provider may not allow this many streams at once. Close a popped-out one and try again.";
        seek.Enabled = player.IsSeekable;
        skipBack.Enabled = skipForward.Enabled = player.IsSeekable && player.Length > 0;
        if (!seek.Capture) seek.Value = Math.Clamp((int)(player.Position*1000), 0, 1000);
        timing.Text = player.State == VLCState.Error ? "Playback failed" : player.Length > 0 ? $"{TimeSpan.FromMilliseconds(Math.Max(0, player.Time)):hh\\:mm\\:ss} / {TimeSpan.FromMilliseconds(player.Length):hh\\:mm\\:ss}" : player.State == VLCState.Opening || player.State == VLCState.Buffering ? "Connecting…" : "● LIVE";
        ShowLiveNote();
    }
    private void PostToUi(Action action)
    {
        if (resourcesDisposed || IsDisposed || !IsHandleCreated) return;
        try { BeginInvoke(action); } catch (InvalidOperationException) { } // closing
    }
    // Paused: a film or episode shows its poster and title in place of the picture, and full screen brings back the
    // controls (the timeline and the button out of full screen) until playback resumes.
    //
    // wantPaused is what the viewer asked for. VLC carries a pause out on its own thread, later, and drops one made
    // while a stream is still opening; so the page follows the request and VLC is reminded until it agrees.
    private bool wantPaused, spaceDown, spaceHandled;
    private DateTime lastPauseToggle;
    private void TogglePause()
    {
        if (current == null) return;
        if (player.State is VLCState.Ended or VLCState.Stopped or VLCState.Error) { Play(current); return; }
        // A bouncing button or an accidental double click counts once.
        if (DateTime.UtcNow - lastPauseToggle < TimeSpan.FromMilliseconds(250)) return;
        lastPauseToggle = DateTime.UtcNow;
        wantPaused = !wantPaused;
        player.SetPause(wantPaused);
        SyncPauseState();
    }
    private void SyncPauseState()
    {
        if (resourcesDisposed || IsDisposed) return;
        var state = player.State;
        bool stopped = state is VLCState.Ended or VLCState.Stopped or VLCState.Error;
        if (stopped) wantPaused = false;
        else if (current != null && wantPaused && state == VLCState.Playing && player.CanPause) player.SetPause(true);
        else if (current != null && !wantPaused && state == VLCState.Paused) player.SetPause(false);
        bool paused = current != null && wantPaused;
        pause.Text = current == null || paused || stopped ? "▶  Play" : "Ⅱ  Pause";
        bool card = paused && current!.Kind is "Movies" or "Series";
        if (card) pauseOverlay.SetPosters(PostersFor(current!)); // better artwork can arrive while it is showing
        if (card && !pauseOverlay.Visible) pauseOverlay.ShowItem(current!, Math.Max(0, player.Time), Math.Max(0, player.Length), NextEpisode(current!).Next);
        else if (card) pauseOverlay.SetPosition(Math.Max(0, player.Time), Math.Max(0, player.Length)); // moved along the timeline
        if (card != pauseOverlay.Visible)
        {
            playback.SuspendLayout();
            pauseOverlay.Visible = card; if (card) pauseOverlay.BringToFront();
            video.Visible = !card && current?.Kind != "Radio";
            playback.ResumeLayout(true);
        }
        bool controls = !immersive || paused || PadControlsShowing;
        string fullscreenText = immersive ? "✕  Exit full screen" : "⛶  Fullscreen";
        if (playerControls.Visible == controls && fullscreenButton.Text == fullscreenText) return;
        playerControls.Visible = controls;
        fullscreenButton.Text = fullscreenText; fullscreenButton.Width = S(immersive ? 170 : 130); fullscreenButton.Active = immersive;
        ApplyResponsiveLayout();
    }
    // The posters known for what is playing, best first: the details page's (often the provider's larger one), the
    // playlist's artwork for the film or show, then TMDb's. The pause screen shows the first that can be loaded.
    private List<string> PostersFor(ChannelItem item)
    {
        var posters = new List<string>();
        if (item.Kind == "Movies") { if (movieBrowser.Current is { } film && film.Url == item.Url) posters.Add(movieBrowser.PosterUrl); }
        else
        {
            if (seriesBrowser.Current is { } open && SeriesCatalog.Key(open) == SeriesCatalog.Key(item)) posters.Add(seriesBrowser.PosterUrl);
            posters.Add(SeriesCardFor(item)?.ArtworkUrl ?? "");
        }
        posters.Add(item.ArtworkUrl);
        if (tmdbPoster is { } found && found.Item == item) posters.Add(found.Url);
        return posters.Where(p => p.Length > 0).Distinct().ToList();
    }
    // Loads the poster as playback starts, so it is there the moment the picture is paused.
    private (ChannelItem Item, string Url)? tmdbPoster;
    private async void PreparePoster(ChannelItem item)
    {
        if (item.Kind is not ("Movies" or "Series")) return;
        pauseOverlay.SetPosters(PostersFor(item), preload: true);
        if (!bannerImages.IsConfigured) return;
        bool series = item.Kind == "Series";
        var (title, year) = series ? (item.SeriesTitle.Length > 0 ? item.SeriesTitle : item.Name, "") : MovieCatalog.Lookup(item.Name);
        try
        {
            string url = await bannerImages.Poster(title, year, series, lifetime.Token);
            if (url.Length > 0 && current == item && !resourcesDisposed) { tmdbPoster = (item, url); pauseOverlay.SetPosters(PostersFor(item), preload: true); }
        }
        catch (Exception e) when (e is HttpRequestException or System.Text.Json.JsonException or OperationCanceledException or ObjectDisposedException) { } // the other posters remain
    }
    // The show an episode belongs to, with its episodes in order (as on its page). Cached for the current playlist.
    private (List<ChannelItem> Source, string Key, ChannelItem? Card)? seriesCardCache;
    private ChannelItem? SeriesCardFor(ChannelItem episode)
    {
        string key = SeriesCatalog.Key(episode);
        if (seriesCardCache is { } cached && ReferenceEquals(cached.Source, channels) && cached.Key == key) return cached.Card;
        var card = SeriesCatalog.Cards(channels.Where(c => c.Kind == "Series" && c.IsKids == episode.IsKids && SeriesCatalog.Key(c) == key), "").FirstOrDefault();
        seriesCardCache = (channels, key, card);
        return card;
    }
    // An episode that plays to its end goes straight on to the next one; after the last, the show's page comes back.
    // A movie goes back to its own page.
    private ChannelItem? endHandledFor;
    private void OnPlaybackEnded()
    {
        var finished = current;
        if (resourcesDisposed || finished == null || player.State != VLCState.Ended || endHandledFor == finished) return;
        endHandledFor = finished;
        CaptureProgress();
        if (finished.Kind == "Movies")
        {
            ShowLibrary();
            // Already there (with its way back) unless the movie was started from a shelf or stepped to with the controller.
            if (!movieBrowser.Visible || movieBrowser.Current?.Url != finished.Url)
            { detailsHistory.Clear(); currentDetails = null; OpenDetails(new DetailsPage(movieBrowser, finished, null), reload: true); }
            return;
        }
        if (finished.Kind != "Series" || finished.Episodes.Count > 0) return;
        var (show, next) = NextEpisode(finished);
        if (next != null) { PlayNext(next); return; }
        ShowLibrary();
        if (show == null) return;
        if (seriesBrowser.Visible && seriesBrowser.Current is { } open && SeriesCatalog.Key(open) == SeriesCatalog.Key(show)) seriesBrowser.ShowOverview();
        else { detailsHistory.Clear(); currentDetails = null; OpenDetails(new DetailsPage(seriesBrowser, show, null), reload: true); }
    }
    private void PlayNext(ChannelItem next)
    {
        StartPlayback(next, 0);
        status.Text = next.SeasonNumber.HasValue && next.EpisodeNumber.HasValue ? $"▶  Up next: S{next.SeasonNumber} E{next.EpisodeNumber}" : "▶  Up next: " + next.Name;
    }
    // The pause screen's button (or N): on to the next episode without finishing this one, whose place is kept.
    private void SkipToNextEpisode() { if (current != null && wantPaused && NextEpisode(current).Next is { } next) PlayNext(next); }
    private (ChannelItem? Show, ChannelItem? Next) NextEpisode(ChannelItem episode)
    {
        if (episode.Kind != "Series" || episode.Episodes.Count > 0) return (null, null);
        var show = SeriesCardFor(episode);
        int index = show?.Episodes.FindIndex(e => e.Url == episode.Url) ?? -1;
        return (show, show != null && index >= 0 && index + 1 < show.Episodes.Count ? show.Episodes[index + 1] : null);
    }
    private void CaptureProgress() { if (current != null) SaveProgress(current, player, pendingResume, ref endedRecorded); }
    private void SaveProgress(ChannelItem item, MediaPlayer from, long? resume, ref bool recorded)
    {
        if (resourcesDisposed || !WatchHistory.Tracks(item) || resume.HasValue) return;
        bool ended = from.State == VLCState.Ended;
        if (ended && recorded) return;
        long time = from.Time;
        if (!ended && (time <= 0 || from.State is VLCState.Opening or VLCState.Error or VLCState.Stopped)) return;
        if (!watchHistory.Save(item, time, from.Length, ended)) status.Text = "Unable to save watch history";
        else recorded = ended;
    }
    // Loads the selected playlist and shows it at once; then (if enabled) loads the other playlists one by one
    // and merges them in, skipping channels whose address is already listed.
    private bool refreshInPlace;
    private async Task LoadPlaylists()
    {
        int version = ++loadVersion;
        if (settings.Playlists.Count == 0) { CloseDetailsViews(); channels.Clear(); status.Text = "No playlist loaded"; categories.SetCategories(Array.Empty<string>()); ApplyFilters(); return; }
        int first = Math.Clamp(settings.LastSelectedIndex, 0, settings.Playlists.Count-1);
        var order = new[] { first }.Concat(settings.LoadAllPlaylists ? Enumerable.Range(0, settings.Playlists.Count).Where(i => i != first) : Enumerable.Empty<int>()).ToList();
        var merged = new List<ChannelItem>(); var seen = new HashSet<string>(StringComparer.Ordinal);
        int loaded = 0, failed = 0;
        for (int n = 0; n < order.Count; n++)
        {
            status.Text = n == 0 ? "Connecting to playlist…" : $"●  {merged.Count:N0} channels  •  loading playlist {n+1} of {order.Count}…";
            try
            {
                string data = await http.GetStringAsync(settings.Playlists[order[n]], lifetime.Token);
                var parsed = await Task.Run(() => ParsePlaylist(data), lifetime.Token);
                if (version != loadVersion || IsDisposed) return;
                foreach (var c in parsed) if (seen.Add(c.Url)) { c.Favorite = IsFavorite(c); c.PlaylistIndex = merged.Count; merged.Add(c); }
                // Sorted A–Z once, off the UI thread, so the alphabetical views don't have to sort on every switch.
                var snapshot = merged.ToList();
                var index = languageIndex;
                var sorted = await Task.Run(() => { if (index != null) AssignLanguages(snapshot, index); return LibrarySort.Order(snapshot); }, lifetime.Token);
                if (version != loadVersion || IsDisposed) return;
                if (index == null && languageIndex is { } arrived) await Task.Run(() => AssignLanguages(sorted, arrived), lifetime.Token); // the languages loaded meanwhile
                if (version != loadVersion || IsDisposed) return;
                if (loaded++ == 0) CloseDetailsViews();
                channels = sorted;
                // Later playlists refresh the cards without jumping back to the top.
                refreshInPlace = n > 0; try { ApplyFilters(); } finally { refreshInPlace = false; }
            }
            catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { return; }
            catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or ArgumentException)
            { if (version != loadVersion || IsDisposed) return; failed++; }
        }
        if (version != loadVersion || IsDisposed) return;
        if (loaded == 0)
        {
            status.Text = "Playlist unavailable • retry in Settings";
            MessageBox.Show(this, order.Count > 1 ? "Could not load any of your playlists. Check the URLs and your connection." : "Could not load the playlist. Check the URL and your connection.", "Playlist unavailable", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        status.Text = $"●  M3U loaded: {channels.Count:N0} channels" + (order.Count > 1 ? $" from {loaded} playlists" : "") + (failed > 0 ? $"  •  {failed} unavailable" : "");
    }
    internal static List<ChannelItem> ParsePlaylist(string data) => PlaylistParser.Parse(data);
    private void OpenThemes() { using var dialog = new ThemesForm(settings, SaveSettings); dialog.ShowDialog(this); musicWeb?.ApplyTheme(); }
    private async void OpenSettings()
    {
        using var dialog = new SettingsForm(settings, SaveSettings);
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        settings = dialog.UpdatedSettings; metadataClient.PreferOmdb = settings.MetadataSource == "OMDb"; SaveSettings();
        await LoadPlaylists();
    }
    // A favorited series is stored by show (not just its current episodes), so episodes added to the playlist later stay in Favorites.
    private static string SeriesFavoriteKey(ChannelItem c) => "series:" + SeriesCatalog.Key(c);
    private bool IsFavorite(ChannelItem c) => settings.Favorites.Contains(c.Url) || (c.Kind == "Series" && settings.Favorites.Contains(SeriesFavoriteKey(c)));
    private void ToggleFavorite(ChannelItem c)
    {
        if (c.Kind == "Folder") return;
        bool isSeries = c.Episodes.Count > 0;
        var targets = isSeries ? c.Episodes : new List<ChannelItem> { c };
        bool favoriteState = isSeries ? !(c.Favorite || targets.All(item => item.Favorite)) : !targets.All(item => item.Favorite);
        if (isSeries) { if (favoriteState) settings.Favorites.Add(SeriesFavoriteKey(c)); else settings.Favorites.Remove(SeriesFavoriteKey(c)); }
        var urls = targets.Select(item => item.Url).ToHashSet(StringComparer.Ordinal);
        foreach (string url in urls) { if (favoriteState) settings.Favorites.Add(url); else settings.Favorites.Remove(url); }
        foreach (var item in channels.Where(item => urls.Contains(item.Url) || (isSeries && item.Kind == "Series" && SeriesCatalog.Key(item) == SeriesCatalog.Key(c)))) item.Favorite = favoriteState;
        foreach (var item in targets) item.Favorite = favoriteState;
        foreach (var item in radioPopular.Concat(radioResults).Concat(radioFavorites).Concat(newsChannels).Where(item => urls.Contains(item.Url))) item.Favorite = favoriteState;
        if (c.Kind == "Radio")
        {
            radioFavorites.RemoveAll(s => urls.Contains(s.Url));
            if (favoriteState) radioFavorites.Insert(0, c);
            if (!radio.SaveFavorites(radioFavorites)) status.Text = "Unable to save radio favorites";
        }
        c.Favorite = favoriteState;
        if (current != null && urls.Contains(current.Url)) { current.Favorite = favoriteState; favorite.Text = favoriteState ? "★ Favorited" : "☆ Favorite"; }
        // Refreshed in place, so starring a card doesn't jump the grid back to the top.
        SaveSettings(); movieBrowser.RefreshFavorite(); seriesBrowser.RefreshFavorite();
        refreshInPlace = true; try { ApplyFilters(); } finally { refreshInPlace = false; }
    }
    // Keyboard: Left from the grid's first column, or from the start of the search box, enters the menu;
    // Up/Down move through it, Right returns to the content, Enter/Space opens a section.
    private void FocusMenu()
    {
        if (!sidebar.Visible || !nav.TryGetValue(view, out var button)) return;
        button.KeyboardFocus = true; button.Focus();
    }
    private void FocusContent()
    {
        if (gamesPanel.Visible) { if (activeGame != null && gameView.Visible) activeGame.Focus(); else gamesMenu.Focus(); }
        else if (seriesBrowser.Visible || movieBrowser.Visible || personBrowser.Visible) SelectNextControl(seriesBrowser.Visible ? seriesBrowser : movieBrowser.Visible ? movieBrowser : personBrowser, true, true, true, true);
        else if (grid.Visible) grid.Focus();
    }
    private void UpdateCursor()
    {
        var at = Cursor.Position;
        if (at != lastCursor) { lastCursor = at; lastCursorMove = DateTime.Now; }
        var surface = video.Visible ? (Control)video : radioArt;
        bool overVideo = playback.Visible && surface.Visible && surface.RectangleToScreen(surface.ClientRectangle).Contains(at);
        bool hide = immersive && overVideo && !wantPaused && !tracksMenu.Visible && ActiveForm == this && DateTime.Now - lastCursorMove > TimeSpan.FromSeconds(2);
        if (hide == cursorHidden) return;
        cursorHidden = hide;
        if (hide) Cursor.Hide(); else Cursor.Show();
    }
    private void ShowGamesMenu()
    {
        if (activeGame != null && fullScreenPage == activeGame) SetPageFullScreen(activeGame, gameView, false);
        if (activeGame != null) { gameView.Controls.Remove(activeGame); activeGame.Dispose(); activeGame = null; }
        gameView.Visible = false; gamesMenu.Visible = true;
        foreach (Control c in gamesPanel.Controls) if (c is BufferedPanel header && header.Dock == DockStyle.Top) header.Visible = true;
        gamesMenu.Invalidate(); gamesMenu.Focus();
    }
    // The window's own Back: a Nintendo game is saved first. If its page doesn't answer, it closes anyway.
    private async void LeaveGame()
    {
        if (activeGame is WebGameHost { PlaysRoms: true } game)
        {
            game.SaveAndLeave(); await Task.Delay(3000);
            if (IsDisposed || activeGame != game) return;
        }
        ShowGamesMenu();
    }
    private void LaunchGame(GameInfo info)
    {
        if (activeGame != null) { gameView.Controls.Remove(activeGame); activeGame.Dispose(); }
        GamePads.LeadWithPressed();
        activeGame = info.Create(); activeGame.Dock = DockStyle.Fill;
        // Deferred: the request arrives inside a WebView2 callback, and leaving disposes that WebView2.
        if (activeGame is WebGameHost web) web.BackRequested += (_, _) => BeginInvoke(() => { if (activeGame == web) ShowGamesMenu(); });
        if (activeGame is WebGameHost page) page.FullScreenRequested += (_, on) => BeginInvoke(() =>
        {
            if (activeGame != page || on == (fullScreenPage == page)) return;
            SetPageFullScreen(page, gameView, on); page.Focus();
        });
        if (activeGame is GameBase game) game.BackRequested += (_, _) => BeginInvoke(() => { if (activeGame == game) ShowGamesMenu(); });
        gameView.Controls.Add(activeGame); activeGame.BringToFront();
        gameTitle.Text = info.Title; gameHelp.Text = info.Help;
        foreach (Control c in gamesPanel.Controls) if (c is BufferedPanel header && header.Dock == DockStyle.Top) header.Visible = false;
        gamesMenu.Visible = false; gameView.Visible = true; activeGame.Focus();
    }
    private async void StartYouTube()
    {
        youTubeMessage.Text = "Starting YouTube…"; youTubeRetry.Visible = false;
        // Without Firefox, YouTube plays inside STREAM in WebView2 instead.
        if (FirefoxHost.FindFirefox() == null) { StartYouTubeWeb(); return; }
        bool started = await youTube.EnsureStartedAsync();
        if (IsDisposed) return;
        youTubeOpen = started;
        if (!started) { youTubeMessage.Text = youTube.Problem; youTubeRetry.Visible = true; return; }
        youTubeMessage.Text = "YouTube is open in Firefox.";
        if (youTube.Problem.Length > 0) status.Text = youTube.Problem;
        SyncYouTube();
    }
    // Firefox is shown exactly over the YouTube area only while that view is on screen.
    // Leaving YouTube for another section pauses whatever it was playing (the hidden window would otherwise keep
    // playing out of sight); coming back resumes it, unless Music is playing: looking around YouTube doesn't stop
    // the music, only a video that starts there does. Minimizing STREAM leaves it playing.
    private bool inYouTube;
    private void SyncYouTube()
    {
        bool inView = !resourcesDisposed && view == "YouTube" && library.Visible && youTubePanel.Visible;
        if (youTubeWeb != null)
        {
            // The built-in player hides with the view by itself; only pause and resume are needed.
            if (inView && !inYouTube) { if (musicWeb?.IsPlaying != true) youTubeWeb.ResumeMedia(); }
            else if (!inView && inYouTube) { if (youTubeFullScreen) SetYouTubeFullScreen(false); youTubeWeb.PauseMedia(); }
            inYouTube = inView;
            return;
        }
        if (IsHandleCreated) youTube.Anchor = Handle;
        bool resume = inView && !inYouTube && youTube.IsRunning;
        if (!inView && inYouTube && youTube.IsRunning) _ = youTube.PauseMediaAsync();
        inYouTube = inView;
        bool showing = inView && WindowState != FormWindowState.Minimized;
        if (!showing) { youTube.Hide(); return; }
        if (youTubePanel.Width > 0 && youTubePanel.Height > 0) youTube.Show(youTubePanel.RectangleToScreen(youTubePanel.ClientRectangle));
        if (resume) ResumeYouTubeSoon();
    }
    // YouTube in WebView2 (no Firefox on this PC). Fullscreen videos take the whole screen, like the player's
    // fullscreen: the browser moves onto the window itself, which goes borderless over the monitor.
    private YouTubeWebHost? youTubeWeb;
    // The page that is full screen (YouTube's, or Music's visuals), and the window as it was before.
    private Control? fullScreenPage;
    private bool youTubeFullScreen => fullScreenPage != null && fullScreenPage == youTubeWeb;
    private bool musicFullScreen => fullScreenPage != null && fullScreenPage == musicWeb;
    private Rectangle pageRestoreBounds;
    private FormWindowState pageRestoreState;
    private Size pageRestoreMinimum;
    private void StartYouTubeWeb()
    {
        if (youTubeWeb != null) return;
        youTubeMessage.Text = ""; youTubeRetry.Visible = false;
        youTubeWeb = new YouTubeWebHost { Dock = DockStyle.Fill };
        youTubeWeb.FullScreenChanged += (_, on) => BeginInvoke(() => SetYouTubeFullScreen(on));
        youTubeWeb.ProblemChanged += (_, _) => BeginInvoke(() => status.Text = youTubeWeb?.Problem ?? "");
        youTubeWeb.MediaStarted += (_, _) => { if (inYouTube) musicWeb?.PauseMedia(); };
        youTubePanel.Controls.Add(youTubeWeb); youTubeWeb.BringToFront();
        SyncYouTube();
    }
    // Firefox doesn't say when a video starts, so while YouTube is on screen and Music plays, it is asked every second.
    private bool checkingFirefox;
    private async void PauseMusicForFirefox()
    {
        if (checkingFirefox || !inYouTube || musicWeb?.IsPlaying != true || !youTube.IsRunning) return;
        checkingFirefox = true;
        try { if (await youTube.IsPlayingAsync() && inYouTube && !resourcesDisposed) musicWeb?.PauseMedia(); }
        finally { checkingFirefox = false; }
    }
    private void SetYouTubeFullScreen(bool on)
    {
        if (youTubeWeb == null || on == youTubeFullScreen || (on && !inYouTube)) return;
        if (!on) youTubeWeb.ExitFullScreen();
        SetPageFullScreen(youTubeWeb, youTubePanel, on);
    }
    private void SetMusicFullScreen(bool on)
    {
        if (musicWeb == null || on == musicFullScreen || (on && view != "Music")) return;
        if (!on) musicWeb.ExitFullScreen();
        SetPageFullScreen(musicWeb, musicPanel, on);
        if (view == "Music") musicWeb.Focus(); // moving it drops the focus, and Esc leaves full screen from there
    }
    private void SetPageFullScreen(Control page, Control home, bool on)
    {
        if (on && fullScreenPage != null) return;
        fullScreenPage = on ? page : null;
        SuspendLayout();
        if (on)
        {
            pageRestoreState = WindowState; pageRestoreBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            pageRestoreMinimum = MinimumSize;
            home.Controls.Remove(page); Controls.Add(page); page.BringToFront();
            MinimumSize = Size.Empty; WindowState = FormWindowState.Normal; Bounds = Screen.FromHandle(Handle).Bounds; TopMost = true; RaisePips();
        }
        else
        {
            Controls.Remove(page); home.Controls.Add(page); page.BringToFront();
            TopMost = false; WindowState = FormWindowState.Normal; MinimumSize = pageRestoreMinimum; Bounds = pageRestoreBounds;
            if (pageRestoreState == FormWindowState.Maximized) WindowState = FormWindowState.Maximized;
        }
        ResumeLayout(true); ApplyResponsiveLayout();
    }
    // Play again only once Firefox is back on screen and has had a moment to wake its video; resuming while the
    // window is still hidden brings the sound back but leaves the picture frozen.
    private async void ResumeYouTubeSoon()
    {
        await Task.Delay(400);
        if (inYouTube && !resourcesDisposed && musicWeb?.IsPlaying != true) await youTube.ResumeMediaAsync();
    }
    private void SaveSettings()
    {
        try { Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!); File.WriteAllText(settingsPath, System.Text.Json.JsonSerializer.Serialize(settings)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { status.Text = "Unable to save preferences"; }
    }
    private void ToggleMaximize()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    private void ToggleImmersive()
    {
        if (current == null) return;
        SuspendLayout(); playback.SuspendLayout();
        if (!immersive)
        {
            var screen = Screen.FromHandle(Handle);
            immersiveRestoreState = WindowState;
            immersiveRestoreBounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
            immersiveRestoreTopMost = TopMost;
            immersiveMinimumSize = MinimumSize;
            immersive = true;
            MinimumSize = Size.Empty;
            WindowState = FormWindowState.Normal;
            Bounds = screen.Bounds;
            TopMost = true;
            library.Visible = false; playback.Visible = true;
        }
        else
        {
            immersive = false;
            TopMost = immersiveRestoreTopMost;
            WindowState = FormWindowState.Normal;
            MinimumSize = immersiveMinimumSize;
            Bounds = immersiveRestoreBounds;
            WindowState = immersiveRestoreState;
        }
        playerHeader.Visible = !immersive;
        SyncPauseState(); // full screen hides the controls unless paused
        playback.ResumeLayout(true); ResumeLayout(true);
        ApplyResponsiveLayout();
        video.Focus(); RaisePips();
    }

    // One place decides what is shown for the current window size and mode, so a window snapped to half
    // the screen or shrunk into a corner keeps the video large and the controls reachable.
    private bool applyingLayout;
    private void ApplyResponsiveLayout()
    {
        if (applyingLayout || IsDisposed) return;
        applyingLayout = true;
        try
        {
            SuspendLayout();
            int border = ResizeBorder;
            if (Padding.All != border) Padding = new Padding(border);
            bool narrow = ClientSize.Width < S(1000);
            bool compactPlayer = playback.Visible && (ClientSize.Width < S(1000) || ClientSize.Height < S(640));
            chrome.Visible = !immersive;
            sidebar.Visible = !immersive && !compactPlayer;
            // Narrow library: icon-only sidebar.
            int sidebarWidth = S(narrow ? 72 : 176);
            if (sidebar.Width != sidebarWidth)
            {
                sidebar.Width = sidebarWidth;
                foreach (var c in wideSidebarOnly) c.Visible = !narrow;
                for (int i = 0; i < NavNames.Length; i++)
                {
                    var b = nav[NavNames[i]];
                    b.Text = narrow ? NavIcons[i] : NavIcons[i] + "   " + NavNames[i];
                    b.SetBounds(S(12), S((narrow ? 20 : 124) + i*54), S(narrow ? 48 : 152), S(48));
                }
            }
            library.Padding = new Padding(S(narrow ? 8 : 12));
            playback.Padding = immersive ? Padding.Empty : new Padding(S(compactPlayer ? 4 : 8));
            playerHeader.Height = S(compactPlayer ? 44 : 48);
            playerControls.Padding = new Padding(S(12), S(6), S(8), S(4));
            popOut.Text = compactPlayer ? "⧉" : "⧉  Pop out"; popOut.Width = S(compactPlayer ? 40 : 112);
            popOut.Visible = ClientSize.Width >= S(530); // the smallest window keeps its controls on two rows; P still works
        }
        finally { ResumeLayout(true); applyingLayout = false; }
        SyncYouTube();
        FitSeekBar();
    }

    // The seek bar takes whatever the other controls leave, so the strip stays one row and short.
    private void FitSeekBar()
    {
        int others = 0;
        foreach (Control c in playerControls.Controls)
            if (c != seekGroup && c.Visible) others += c.Width + c.Margin.Horizontal;
        int width = playerControls.ClientSize.Width - playerControls.Padding.Horizontal - seekGroup.Margin.Horizontal - others - S(4);
        width = Math.Max(S(120) + skipBack.Width + skipForward.Width, width);
        if (seekGroup.Width != width) seekGroup.Width = width;
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11 && TrailerOpen) { SetTrailerFullScreen(fullScreenPage != trailer); return true; }
        if (keyData == Keys.Escape && TrailerOpen && fullScreenPage == trailer) { SetTrailerFullScreen(false); return true; }
        if (keyData == Keys.F11 && current != null)
        {
            ToggleImmersive(); return true;
        }
        var focusedNav = nav.Values.FirstOrDefault(b => b.Focused);
        if (focusedNav != null && keyData is Keys.Up or Keys.Down)
        {
            var order = NavNames.Select(n => nav[n]).Where(b => b.Visible).ToList();
            int i = order.IndexOf(focusedNav) + (keyData == Keys.Down ? 1 : -1);
            if (i >= 0 && i < order.Count) { order[i].KeyboardFocus = true; order[i].Focus(); }
            return true;
        }
        if (focusedNav != null && keyData == Keys.Right) { FocusContent(); return true; }
        if (focusedNav != null && keyData == Keys.Enter) { focusedNav.PerformClick(); return true; }
        if (search.Focused && keyData == Keys.Left && search.SelectionStart == 0 && search.SelectionLength == 0) { FocusMenu(); return true; }
        if (search.Focused && keyData == Keys.Down && grid.Visible) { grid.Focus(); return true; }
        if (keyData == Keys.Escape)
        {
            if (musicFullScreen) { SetMusicFullScreen(false); return true; }
            // Nintendo has a menu of its own on Esc, and saves before it leaves.
            if (activeGame is WebGameHost { PlaysRoms: true } && gameView.Visible)
            {
                if (focusedNav == null) return base.ProcessCmdKey(ref msg, keyData);
                activeGame.Focus(); return true;
            }
            if (activeGame != null && gameView.Visible) { ShowGamesMenu(); return true; }
            if (inNews && library.Visible && grid.Visible && !playback.Visible) { ExitNews(); return true; }
            if (immersive) { ToggleImmersive(); return true; }
            if (library.Visible && (seriesBrowser.Visible || movieBrowser.Visible || personBrowser.Visible)) { DetailsBack(); return true; }
        }
        return base.ProcessCmdKey(ref msg, keyData);
    }

    // Win32 maximize coordinates are relative to the selected monitor, not the desktop.
    // Resolve them on every maximize (including Win+Up), rather than caching the startup screen.
    // A borderless window normally cannot be resized or snapped. WS_THICKFRAME + WS_MAXIMIZEBOX enable
    // Windows Snap (Win+Arrow, dragging to screen edges/corners); WM_NCCALCSIZE hides the frame they add.
    protected override CreateParams CreateParams
    {
        get
        {
            const int WS_THICKFRAME = 0x00040000, WS_MINIMIZEBOX = 0x00020000, WS_MAXIMIZEBOX = 0x00010000, WS_SYSMENU = 0x00080000;
            var cp = base.CreateParams; cp.Style |= WS_THICKFRAME | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_SYSMENU; return cp;
        }
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        if (Padding.All <= 0) return;
        using var edge = new Pen(Theme.Border);
        e.Graphics.DrawRectangle(edge, 0, 0, ClientSize.Width-1, ClientSize.Height-1);
    }
    private int HitTestEdge(Point client)
    {
        int b = ResizeBorder;
        if (b <= 0) return 0;
        int grip = b * 2; // corners are easier to grab than edges
        bool left = client.X < b, right = client.X >= ClientSize.Width-b, topEdge = client.Y < b, bottom = client.Y >= ClientSize.Height-b;
        bool leftC = client.X < grip, rightC = client.X >= ClientSize.Width-grip, topC = client.Y < grip, bottomC = client.Y >= ClientSize.Height-grip;
        if ((topEdge && leftC) || (left && topC)) return 13;        // HTTOPLEFT
        if ((topEdge && rightC) || (right && topC)) return 14;      // HTTOPRIGHT
        if ((bottom && leftC) || (left && bottomC)) return 16;      // HTBOTTOMLEFT
        if ((bottom && rightC) || (right && bottomC)) return 17;    // HTBOTTOMRIGHT
        if (left) return 10; if (right) return 11; if (topEdge) return 12; if (bottom) return 15;
        return 0;
    }
    private void LoadSettingsFile()
    {
        try { if (File.Exists(settingsPath)) settings = System.Text.Json.JsonSerializer.Deserialize<AppSettings>(File.ReadAllText(settingsPath)) ?? new(); }
        catch (Exception ex) when (ex is IOException or System.Text.Json.JsonException or UnauthorizedAccessException) { status.Text = "Settings unavailable; using defaults"; }
    }
    private void RestoreWindowPlacement()
    {
        if (settings.WindowBounds is { Length: 4 } b)
        {
            var saved = new Rectangle(b[0], b[1], Math.Max(MinimumSize.Width, b[2]), Math.Max(MinimumSize.Height, b[3]));
            // Only restore if a usable part of the window lands on a connected monitor.
            bool visible = Screen.AllScreens.Any(s => Rectangle.Intersect(s.WorkingArea, saved) is var overlap && overlap.Width >= 160 && overlap.Height >= 100);
            if (visible) { StartPosition = FormStartPosition.Manual; Bounds = saved; }
        }
        if (settings.WindowMaximized) WindowState = FormWindowState.Maximized;
    }
    private void SaveWindowPlacement()
    {
        var state = immersive ? immersiveRestoreState : WindowState;
        var bounds = immersive ? immersiveRestoreBounds : WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (bounds.Width < MinimumSize.Width || bounds.Height < MinimumSize.Height) return;
        settings.WindowBounds = new[] { bounds.X, bounds.Y, bounds.Width, bounds.Height };
        settings.WindowMaximized = state == FormWindowState.Maximized;
    }
    protected override void WndProc(ref Message m)
    {
        const int WM_NCCALCSIZE = 0x0083, WM_NCHITTEST = 0x0084, WM_NCACTIVATE = 0x0086, WM_SETTEXT = 0x000C, WM_SETICON = 0x0080;
        const int WM_NCUAHDRAWCAPTION = 0x00AE, WM_NCUAHDRAWFRAME = 0x00AF;
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; } // client area = whole window
        // The caption styles kept for Snap make Windows paint its classic title bar and min/max/close
        // buttons over the custom chrome at times (activation changes, title/icon updates, theme redraws).
        // Block those non-client paints, as Chromium and Firefox do for their custom title bars.
        if (m.Msg is WM_NCUAHDRAWCAPTION or WM_NCUAHDRAWFRAME) { m.Result = IntPtr.Zero; return; }
        if (m.Msg == WM_NCACTIVATE) m.LParam = new IntPtr(-1); // still activate, but skip the frame repaint
        if (m.Msg is WM_SETTEXT or WM_SETICON && IsHandleCreated)
        {
            // DefWindowProc redraws the caption while handling these; hide the style bit for the call only.
            const int GWL_STYLE = -16, WS_VISIBLE = 0x10000000;
            int style = GetWindowLong(Handle, GWL_STYLE);
            if ((style & WS_VISIBLE) != 0)
            {
                SetWindowLong(Handle, GWL_STYLE, style & ~WS_VISIBLE);
                try { base.WndProc(ref m); } finally { SetWindowLong(Handle, GWL_STYLE, style); }
                return;
            }
        }
        base.WndProc(ref m);
        if (m.Msg == WM_NCHITTEST && m.Result == (IntPtr)1) // HTCLIENT: the thin padding ring resizes the window
        {
            long lp = m.LParam.ToInt64();
            int edge = HitTestEdge(PointToClient(new Point(unchecked((short)(lp & 0xffff)), unchecked((short)((lp >> 16) & 0xffff)))));
            if (edge != 0) m.Result = (IntPtr)edge;
            return;
        }
        if (m.Msg != 0x0024 || immersive) return; // WM_GETMINMAXINFO
        var screen = Screen.FromHandle(Handle);
        var info = Marshal.PtrToStructure<MinMaxInfo>(m.LParam);
        info.MaxPosition = new NativePoint { X = screen.WorkingArea.Left - screen.Bounds.Left, Y = screen.WorkingArea.Top - screen.Bounds.Top };
        info.MaxSize = new NativePoint { X = screen.WorkingArea.Width, Y = screen.WorkingArea.Height };
        Marshal.StructureToPtr(info, m.LParam, false);
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint { public int X; public int Y; }
    [StructLayout(LayoutKind.Sequential)]
    private struct MinMaxInfo
    {
        public NativePoint Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize;
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !resourcesDisposed) { resourcesDisposed = true; lifetime.Cancel(); metadataClient.Dispose(); omdbClient.Dispose(); people.Dispose(); languageDirectory.Dispose(); bannerImages.Dispose(); radioRequest?.Cancel(); radioRequest?.Dispose(); radio.Dispose(); news.Dispose(); youTube.Dispose(); activeGame?.Dispose(); cursorTimer.Dispose(); padTimer.Dispose(); if (cursorHidden) Cursor.Show(); windowTips.Dispose(); tracksMenu.Dispose(); ticker.Dispose(); DisposePips(); debounce.Dispose(); video.MediaPlayer = null; WaitForStop(); player.Dispose(); vlc.Dispose(); http.Dispose(); lifetime.Dispose(); }
        base.Dispose(disposing);
    }
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll", EntryPoint = "GetWindowLongW")] private static extern int GetWindowLong(IntPtr hWnd, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongW")] private static extern int SetWindowLong(IntPtr hWnd, int index, int value);
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
}
