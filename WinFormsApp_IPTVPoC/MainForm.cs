using System.Runtime.InteropServices;
using LibVLCSharp.Shared;
using LibVLCSharp.WinForms;

namespace WinFormsApp_IPTVPoC;

public sealed class MainForm : Form
{
    private readonly LibVLC vlc;
    private readonly MediaPlayer player;
    private readonly VideoView video = new() { Dock = DockStyle.Fill, BackColor = Color.Black };
    private readonly BufferedPanel sidebar = new() { Dock = DockStyle.Left, Width = 220, BackColor = Theme.Surface };
    private readonly BufferedPanel chrome = new() { Dock = DockStyle.Top, Height = 42 };
    private readonly BufferedPanel top = new() { Dock = DockStyle.Top, Height = 84 };
    private readonly BufferedPanel library = new() { Dock = DockStyle.Fill, Padding = new Padding(20) };
    private readonly BufferedPanel playback = new() { Dock = DockStyle.Fill, Padding = new Padding(24), Visible = false };
    private readonly MovieBrowser movieBrowser = new();
    private readonly SeriesBrowser seriesBrowser = new();
    private readonly BufferedPanel libraryHeader = new() { Dock = DockStyle.Top, Height = 100 };
    private readonly ChannelGrid grid = new() { Dock = DockStyle.Fill };
    private readonly TextBox search = new() { BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Color.White, PlaceholderText = "Search your library…", Font = new Font("Segoe UI", 12) };
    private readonly CategoryPicker categories = new();
    private readonly Label heading = Label("Live TV", 22, Color.White);
    private readonly Label status = Label("No playlist loaded", 9, Theme.Muted);
    private readonly Label clock = Label("", 10, Theme.Muted);
    private readonly Label now = Label("Choose something to watch", 15, Color.White);
    private readonly Label timing = Label("00:00 / LIVE", 9, Theme.Muted);
    private readonly TrackBar seek = new() { Minimum = 0, Maximum = 1000, TickStyle = TickStyle.None, Width = 230, Height = 34, Enabled = false };
    private readonly ModernButton pause = new() { Text = "Play / Pause", Width = 110 };
    private readonly ModernButton favorite = new() { Text = "☆ Favorite", Width = 120 };
    private readonly BufferedPanel guide = new() { Dock = DockStyle.Right, Width = 260, Visible = false, BackColor = Theme.Surface, Padding = new Padding(16) };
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
    private readonly OmdbMetadataClient omdbClient = new(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "metadata"), MetadataApiKeyStore.Read);
    private long? pendingResume;
    private DateTime resumeDeadline;
    private DateTime nextHistorySave;
    private bool endedRecorded;
    private ChannelItem? current;
    private string view = "Live TV";
    private bool fullscreen; // Expanded player with controls.
    private bool immersive;
    private Rectangle immersiveRestoreBounds;
    private FormWindowState immersiveRestoreState;
    private bool immersiveRestoreTopMost;
    private bool restoreGuide;
    private Size immersiveMinimumSize;
    private readonly BufferedPanel playerHeader = new() { Dock = DockStyle.Top, Height = 62 };
    private readonly FlowLayoutPanel playerControls = new() { Dock = DockStyle.Bottom, Height = 120, BackColor = Theme.Surface, Padding = new Padding(12, 14, 8, 8), WrapContents = true };
    private FormWindowState priorState;
    private int loadVersion;
    private bool resourcesDisposed;
    private readonly string settingsPath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "settings.json");
    // Movies/Series shelves: All, Recently watched, Favorites.
    private const string ShelfAll = "All", ShelfRecent = "Recently watched", ShelfFavorites = "Favorites";
    private string shelf = ShelfAll;
    private readonly Dictionary<string, ModernButton> shelfButtons = new();
    private readonly Label subtitle = Label("", 10, Theme.Muted);
    private static readonly string[] NavNames = { "Live TV", "Movies", "Series", "Kids", "Favorites", "Settings" };
    private static readonly string[] NavIcons = { "◉", "▶", "▤", "☺", "★", "⚙" };
    private readonly List<Control> wideSidebarOnly = new();
    private readonly List<Control> compactPlayerHidden = new();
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
        Text = "STREAM / IPTV"; BackColor = Theme.Background; ForeColor = Color.White;
        Font = new Font("Segoe UI", 10); FormBorderStyle = FormBorderStyle.None;
        // Small minimum so the player can sit in a screen corner or be snapped to half the screen.
        Size = new Size(1380, 860); MinimumSize = new Size(480, 300); StartPosition = FormStartPosition.CenterScreen;
        DoubleBuffered = true; KeyPreview = true; ResizeRedraw = true;
        LoadSettingsFile();
        BuildLayout();
        ResumeLayout(false); PerformLayout();
        layoutScaled = true; UpdateShelfHeader(); ApplyResponsiveLayout();
        Core.Initialize(); vlc = new LibVLC(); player = new MediaPlayer(vlc); video.MediaPlayer = player;
        metadataClient.UseOmdb(omdbClient);
        seriesBrowser.Configure(metadataClient, watchHistory); movieBrowser.Configure(omdbClient, watchHistory);
        // Window placement is applied after DPI scaling (done above) so saved pixel bounds are not rescaled.
        Load += (_, _) => RestoreWindowPlacement();
        FormClosing += (_, _) => { CaptureProgress(); SaveWindowPlacement(); SaveSettings(); };
        Resize += (_, _) => ApplyResponsiveLayout();
        player.EnableKeyInput = false; player.EnableMouseInput = false;
        video.DoubleClick += (_, _) => ToggleImmersive();
        ticker.Tick += (_, _) => UpdatePlayback(); ticker.Start();
        debounce.Tick += (_, _) => { debounce.Stop(); ApplyFilters(); };
        search.TextChanged += (_, _) => { debounce.Stop(); debounce.Start(); };
        categories.SelectionChanged += ApplyFilters;
        seriesBrowser.BackRequested += CloseDetailsViews;
        movieBrowser.BackRequested += CloseDetailsViews; movieBrowser.PlayRequested += Play; movieBrowser.FavoriteRequested += ToggleFavorite;
        movieBrowser.ResumeRequested += StartPlayback;
        seriesBrowser.PlayRequested += Play;
        seriesBrowser.ResumeRequested += StartPlayback;
        grid.PlayRequested += SelectCard; grid.FavoriteRequested += ToggleFavorite;
        KeyDown += (_, e) =>
        {
            if (search.ContainsFocus || categories.ContainsFocus) return;
            if (e.KeyCode == Keys.Space && playback.Visible) { player.Pause(); e.SuppressKeyPress = true; }
        };
        Shown += async (_, _) =>
        {
            metadataClient.PreferOmdb = settings.MetadataSource == "OMDb";
            if (settings.Playlists.Count > 0) await LoadPlaylist(settings.Playlists[Math.Clamp(settings.LastSelectedIndex, 0, settings.Playlists.Count-1)]);
            else ApplyFilters();
        };
    }
    private static Label Label(string text, float size, Color color) => new() { Text = text, AutoSize = false, ForeColor = color, Font = new Font("Segoe UI", size), TextAlign = ContentAlignment.MiddleLeft };
    private static ModernButton Button(string text, int width, Action action)
    { var b = new ModernButton { Text = text, Width = width }; b.Click += (_, _) => action(); return b; }
    private void BuildLayout()
    {
        SuspendLayout();
        Controls.Add(library); Controls.Add(playback); Controls.Add(top); Controls.Add(sidebar); Controls.Add(chrome);
        var title = Label("STREAM   /   PERSONAL TELEVISION", 9, Theme.Muted); title.Dock = DockStyle.Fill;
        chrome.Controls.Add(title);
        var windowButtons = new FlowLayoutPanel { Dock = DockStyle.Right, Width = 132, WrapContents = false, Padding = new Padding(0,6,6,0) };
        WindowControlButton WindowButton(WindowControlKind kind, Action action)
        {
            var button = new WindowControlButton { Kind = kind };
            button.Click += (_, _) => action(); windowTips.SetToolTip(button,button.AccessibleName);
            windowButtons.Controls.Add(button); return button;
        }
        WindowButton(WindowControlKind.Minimize, () => WindowState = FormWindowState.Minimized);
        var maximize = WindowButton(WindowControlKind.Maximize, ToggleMaximize);
        WindowButton(WindowControlKind.Close, Close);
        Resize += (_, _) =>
        {
            maximize.Kind = WindowState == FormWindowState.Maximized ? WindowControlKind.Restore : WindowControlKind.Maximize;
            windowTips.SetToolTip(maximize,maximize.AccessibleName);
        };
        chrome.Controls.Add(windowButtons);
        foreach (Control c in new Control[] { chrome, title })
        {
            c.MouseDown += (_, e) => { if (e.Button == MouseButtons.Left) { ReleaseCapture(); SendMessage(Handle, 0xA1, (IntPtr)2, IntPtr.Zero); } };
            c.DoubleClick += (_, _) => ToggleMaximize();
        }
        var brand = Label("STREAM", 23, Theme.Accent); brand.SetBounds(24, 26, 180, 50); sidebar.Controls.Add(brand);
        var caption = Label("YOUR WORLD. ON PLAY.", 8, Theme.Muted); caption.SetBounds(26, 78, 185, 24); sidebar.Controls.Add(caption);
        for (int i = 0; i < NavNames.Length; i++)
        {
            string name = NavNames[i]; var b = Button(NavIcons[i]+"    "+name, 188, () => { if (name == "Settings") OpenSettings(); else SwitchView(name); });
            b.AccessibleName = name; windowTips.SetToolTip(b, name);
            b.SetBounds(16, 142+i*58, 188, 48); nav[name] = b; sidebar.Controls.Add(b);
        }
        var hint = Label("PERSONAL LIBRARY\nRight-click a card to favorite\nF11  Fullscreen   •   Esc  Return", 9, Theme.Muted);
        hint.Dock = DockStyle.Bottom; hint.Height = 110; hint.Padding = new Padding(22, 0, 12, 20); sidebar.Controls.Add(hint);
        wideSidebarOnly.AddRange(new Control[] { brand, caption, hint });
        var searchBox = new BufferedPanel { BackColor = Theme.Surface, Location = new Point(30, 20), Size = new Size(370, 44), Padding = new Padding(16, 11, 16, 8) };
        search.Dock = DockStyle.Fill; searchBox.Controls.Add(search); top.Controls.Add(searchBox);
        var profile = Label("●   LOCAL VIEWER", 9, Theme.Accent); profile.Size = new Size(170, 25);
        top.Controls.Add(profile); top.Controls.Add(status); top.Controls.Add(clock);
        top.Resize += (_, _) =>
        {
            bool wide = top.Width >= S(820);
            profile.Visible = clock.Visible = wide;
            int left = S(top.Width < S(600) ? 12 : 30);
            searchBox.SetBounds(left, S(20), Math.Clamp(top.Width-left-S(24), S(160), S(370)), S(44));
            profile.SetBounds(top.Width-S(190), S(14), S(170), S(25)); clock.SetBounds(top.Width-S(190), S(42), S(170), S(24));
            status.SetBounds(searchBox.Right+S(20), S(25), Math.Max(0, top.Width-searchBox.Right-S(20)-S(wide ? 200 : 12)), S(30));
        };
        heading.SetBounds(12, 0, 330, 48); libraryHeader.Controls.Add(heading);
        subtitle.SetBounds(14, 49, 550, 30); libraryHeader.Controls.Add(subtitle);
        categories.Anchor = AnchorStyles.Top | AnchorStyles.Right; libraryHeader.Controls.Add(categories);
        int shelfX = 12;
        foreach (var (name, width) in new[] { (ShelfAll, 90), (ShelfRecent, 190), (ShelfFavorites, 140) })
        {
            string label = name == ShelfRecent ? "⟲  Recently watched" : name == ShelfFavorites ? "★  Favorites" : name;
            var b = Button(label, width, () => SelectShelf(name)); b.SetBounds(shelfX, 90, width, 38); b.AccessibleName = name + " shelf";
            shelfButtons[name] = b; libraryHeader.Controls.Add(b); shelfX += width + 8;
        }
        libraryHeader.Resize += (_, _) =>
        {
            categories.Location = new Point(Math.Max(S(12), libraryHeader.Width-categories.Width), S(18));
            heading.Width = Math.Clamp(libraryHeader.Width-S(250), S(120), S(330));
            subtitle.Visible = libraryHeader.Width >= S(720); subtitle.Width = Math.Clamp(libraryHeader.Width-S(250), 0, S(550));
        };
        categories.SetCategories(Array.Empty<string>());
        library.Controls.Add(grid); library.Controls.Add(libraryHeader); library.Controls.Add(seriesBrowser); library.Controls.Add(movieBrowser);
        playerHeader.Controls.Add(Button("‹  Library", 110, () => { if (fullscreen) SetFullscreen(); ShowLibrary(); }));
        now.SetBounds(130, 0, 600, 48); now.Anchor = AnchorStyles.Left | AnchorStyles.Top | AnchorStyles.Right; playerHeader.Controls.Add(now);
        var controls = playerControls;
        pause.Click += (_, _) => { if (current != null) { if (player.State == VLCState.Ended || player.State == VLCState.Stopped || player.State == VLCState.Error) Play(current); else player.Pause(); } };
        controls.Controls.Add(pause); controls.Controls.Add(seek); timing.Size = new Size(125, 38); controls.Controls.Add(timing);
        seek.Scroll += (_, _) => { if (player.IsSeekable) player.Position = seek.Value/1000f; };
        var volume = new TrackBar { Minimum = 0, Maximum = 100, Value = 80, TickStyle = TickStyle.None, Width = 95, Height = 34, AccessibleName = "Volume" };
        volume.Scroll += (_, _) => player.Volume = volume.Value;
        var volumeLabel = Label("VOL", 9, Theme.Muted); volumeLabel.Size = new Size(34, 38); controls.Controls.Add(volumeLabel); controls.Controls.Add(volume);
        favorite.Click += (_, _) => { if (current != null) ToggleFavorite(current); }; controls.Controls.Add(favorite);
        var guideButton = Button("Guide", 76, () => guide.Visible = !guide.Visible); var expandButton = Button("⛶  Expand", 110, SetFullscreen);
        controls.Controls.Add(guideButton); controls.Controls.Add(expandButton);
        controls.Controls.Add(Button("Fullscreen", 110, ToggleImmersive));
        // Controls grow to as many wrapped rows as the width needs; a small window hides the extras.
        controls.AutoSize = true; controls.AutoSizeMode = AutoSizeMode.GrowAndShrink; controls.MinimumSize = new Size(0, 56);
        compactPlayerHidden.AddRange(new Control[] { volumeLabel, volume, guideButton, expandButton });
        var guideText = Label("CHANNEL GUIDE\n\nNo programme data supplied.\n\nThis M3U source contains channel addresses only. XMLTV programme listings are not configured.", 11, Theme.Muted); guideText.Dock = DockStyle.Fill; guide.Controls.Add(guideText);
        playback.Controls.Add(video); playback.Controls.Add(guide); playback.Controls.Add(controls); playback.Controls.Add(playerHeader);
        SwitchView("Live TV"); ResumeLayout(true);
    }
    private void SwitchView(string name)
    {
        CloseDetailsViews();
        view = name; heading.Text = name; shelf = ShelfAll;
        foreach (var pair in nav) { pair.Value.Active = pair.Key == name; pair.Value.Invalidate(); }
        grid.PosterMode = name is "Movies" or "Series";
        UpdateShelfHeader();
        ShowLibrary(); ApplyFilters();
    }
    private void SelectShelf(string name)
    {
        shelf = name; UpdateShelfHeader(); ApplyFilters(); grid.Focus();
    }
    private void UpdateShelfHeader()
    {
        bool shelves = ShelvesVisible;
        foreach (var pair in shelfButtons) { pair.Value.Visible = shelves; pair.Value.Active = pair.Key == shelf; }
        libraryHeader.Height = S(shelves ? 140 : 100);
        string noun = view == "Movies" ? "movies" : "shows";
        subtitle.Text = !shelves || shelf == ShelfAll ? "Discover your next favorite. Select a card to start watching."
            : shelf == ShelfRecent ? $"Pick up where you left off. Select a card to resume." : $"Your favorite {noun}. Right-click a card to remove it.";
        grid.EmptyMessage = !shelves || shelf == ShelfAll ? ChannelGrid.DefaultEmptyMessage
            : shelf == ShelfRecent ? $"No recently watched {noun} yet. Anything you start watching appears here, even after closing the app."
            : $"No favorite {noun} yet. Right-click a card, or use Add to Favorites on its details page.";
    }
    private void ShowLibrary()
    {
        if (immersive) ToggleImmersive();
        if (fullscreen) SetFullscreen();
        if (current != null)
        {
            CaptureProgress();
            player.Stop();
            pendingResume = null;
            player.Media = null;
            current = null;
            now.Text = "Choose something to watch";
            pause.Text = "▶  Play";
            favorite.Text = "☆ Favorite";
            seek.Enabled = false;
            seek.Value = 0;
            timing.Text = "00:00 / LIVE";
            guide.Visible = false;
        }
        seriesBrowser.RefreshProgress(); movieBrowser.RefreshFavorite(); movieBrowser.RefreshProgress();
        ApplyFilters();
        SuspendLayout(); playback.Visible = false; library.Visible = true; ResumeLayout(true);
        ApplyResponsiveLayout();
    }
    private void ApplyFilters()
    {
        var viewItems = channels.Where(c => LibraryFilter.InView(c, view)).ToList();
        categories.SetCategories(viewItems.Select(c => c.Group));
        string category = categories.SelectedCategory;
        var filtered = viewItems.Where(c => category == "All categories" || c.Group.Equals(category, StringComparison.OrdinalIgnoreCase));
        var cards = SeriesCatalog.Cards(filtered, search.Text.Trim()).ToList();
        var watched = new Dictionary<ChannelItem, DateTime>(ReferenceEqualityComparer.Instance);
        foreach (var card in cards) { var at = AnnotateProgress(card); if (at.HasValue) watched[card] = at.Value; }
        DateTime LastWatched(ChannelItem c) => watched.TryGetValue(c, out var at) ? at : DateTime.MinValue;
        IEnumerable<ChannelItem> shown = !ShelvesVisible || shelf == ShelfAll
            ? cards.OrderByDescending(c => c.Episodes.Count > 0 ? LastWatched(c) : DateTime.MinValue)
            : shelf == ShelfRecent
                ? cards.Where(watched.ContainsKey).OrderByDescending(LastWatched)
                : cards.Where(c => c.Favorite || c.Episodes.Any(e => e.Favorite));
        grid.SetItems(shown);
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
        if (card.Kind == "Movies") { movieBrowser.ShowMovie(card); ShowDetails(movieBrowser); return; }
        if (card.Episodes.Count > 0) { seriesBrowser.ShowSeries(card); ShowDetails(seriesBrowser); return; }
        Play(card);
    }
    private void ShowDetails(Control details)
    {
        library.SuspendLayout(); grid.Visible = libraryHeader.Visible = false;
        seriesBrowser.Visible = movieBrowser.Visible = false;
        details.Visible = true; details.BringToFront(); library.ResumeLayout(true);
    }
    private void CloseDetailsViews()
    {
        library.SuspendLayout(); movieBrowser.CancelLoading();
        seriesBrowser.Visible = movieBrowser.Visible = false;
        grid.Visible = libraryHeader.Visible = true; library.ResumeLayout(true);
    }
    private void Play(ChannelItem channel) => StartPlayback(channel, 0);
    private void StartPlayback(ChannelItem channel, long resumePosition)
    {
        CaptureProgress();
        player.Stop();
        endedRecorded = false;
        pendingResume = resumePosition > 0 ? resumePosition : null;
        resumeDeadline = DateTime.UtcNow.AddSeconds(40); nextHistorySave = DateTime.UtcNow.AddSeconds(10);
        current = channel; now.Text = channel.Name; favorite.Text = channel.Favorite ? "★ Favorited" : "☆ Favorite";
        SuspendLayout(); library.Visible = false; playback.Visible = true; ResumeLayout(true);
        ApplyResponsiveLayout();
        using var media = new Media(vlc, channel.Url, FromType.FromLocation);
        player.Play(media); player.Volume = 80;
    }
    private void UpdatePlayback()
    {
        clock.Text = DateTime.Now.ToString("ddd, MMM d   HH:mm");
        if (current == null) return;
        if (pendingResume.HasValue)
        {
            if (player.IsPlaying && player.IsSeekable && player.Length > pendingResume.Value)
            { player.Time = pendingResume.Value; pendingResume = null; }
            else if (DateTime.UtcNow > resumeDeadline)
            { pendingResume = null; status.Text = "This stream could not seek to its saved position"; }
        }
        if (DateTime.UtcNow >= nextHistorySave || (player.State == VLCState.Ended && !endedRecorded))
        { CaptureProgress(); nextHistorySave = DateTime.UtcNow.AddSeconds(10); }
        seek.Enabled = player.IsSeekable;
        if (!seek.Capture) seek.Value = Math.Clamp((int)(player.Position*1000), 0, 1000);
        pause.Text = player.IsPlaying ? "Ⅱ  Pause" : "▶  Play";
        timing.Text = player.State == VLCState.Error ? "Playback failed" : player.Length > 0 ? $"{TimeSpan.FromMilliseconds(Math.Max(0, player.Time)):hh\\:mm\\:ss} / {TimeSpan.FromMilliseconds(player.Length):hh\\:mm\\:ss}" : player.State == VLCState.Opening || player.State == VLCState.Buffering ? "Connecting…" : "● LIVE";
    }
    private void CaptureProgress()
    {
        if (resourcesDisposed || current == null || !WatchHistory.Tracks(current) || pendingResume.HasValue) return;
        bool ended = player.State == VLCState.Ended;
        if (ended && endedRecorded) return;
        long time = player.Time;
        if (!ended && (time <= 0 || player.State is VLCState.Opening or VLCState.Error or VLCState.Stopped)) return;
        if (!watchHistory.Save(current, time, player.Length, ended)) status.Text = "Unable to save watch history";
        else endedRecorded = ended;
    }
    private async Task LoadPlaylist(string url)
    {
        int version = ++loadVersion; status.Text = "Connecting to playlist…";
        try
        {
            string data = await http.GetStringAsync(url, lifetime.Token);
            var parsed = await Task.Run(() => ParsePlaylist(data), lifetime.Token);
            if (version != loadVersion || IsDisposed) return;
            CloseDetailsViews();
            channels = parsed; foreach (var c in channels) c.Favorite = settings.Favorites.Contains(c.Url);
            status.Text = $"●  M3U loaded: {channels.Count:N0} channels"; ApplyFilters();
        }
        catch (OperationCanceledException) when (lifetime.IsCancellationRequested) { }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or ArgumentException)
        { if (version == loadVersion && !IsDisposed) { status.Text = "Playlist unavailable • retry in Settings"; MessageBox.Show(this, "Could not load the playlist. Check the URL and your connection.", "Playlist unavailable", MessageBoxButtons.OK, MessageBoxIcon.Warning); } }
    }
    internal static List<ChannelItem> ParsePlaylist(string data) => PlaylistParser.Parse(data);
    private async void OpenSettings()
    {
        using var dialog = new SettingsForm(settings);
        if (dialog.ShowDialog(this) != DialogResult.OK) return;
        settings = dialog.UpdatedSettings; metadataClient.PreferOmdb = settings.MetadataSource == "OMDb"; SaveSettings();
        if (settings.Playlists.Count > 0) await LoadPlaylist(settings.Playlists[Math.Clamp(settings.LastSelectedIndex, 0, settings.Playlists.Count-1)]);
        else { ++loadVersion; CloseDetailsViews(); channels.Clear(); status.Text = "No playlist loaded"; categories.SetCategories(Array.Empty<string>()); ApplyFilters(); }
    }
    private void ToggleFavorite(ChannelItem c)
    {
        var targets = c.Episodes.Count > 0 ? c.Episodes : new List<ChannelItem> { c };
        bool favoriteState = !targets.All(item => item.Favorite);
        var urls = targets.Select(item => item.Url).ToHashSet(StringComparer.Ordinal);
        foreach (string url in urls) { if (favoriteState) settings.Favorites.Add(url); else settings.Favorites.Remove(url); }
        foreach (var item in channels.Where(item => urls.Contains(item.Url))) item.Favorite = favoriteState;
        foreach (var item in targets) item.Favorite = favoriteState;
        c.Favorite = favoriteState;
        if (current != null && urls.Contains(current.Url)) { current.Favorite = favoriteState; favorite.Text = favoriteState ? "★ Favorited" : "☆ Favorite"; }
        SaveSettings(); movieBrowser.RefreshFavorite(); ApplyFilters();
    }
    private void SaveSettings()
    {
        try { Directory.CreateDirectory(Path.GetDirectoryName(settingsPath)!); File.WriteAllText(settingsPath, System.Text.Json.JsonSerializer.Serialize(settings)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { status.Text = "Unable to save preferences"; }
    }
    private void SetFullscreen()
    {
        if (current == null) return;
        SuspendLayout(); fullscreen = !fullscreen;
        if (fullscreen) { priorState = WindowState; library.Visible = false; playback.Visible = true; WindowState = FormWindowState.Maximized; }
        else WindowState = priorState;
        ResumeLayout(true); ApplyResponsiveLayout();
    }
    private void ToggleMaximize()
    {
        WindowState = WindowState == FormWindowState.Maximized ? FormWindowState.Normal : FormWindowState.Maximized;
    }

    // Fullscreen is separate from the expanded player, so Escape restores the exact view.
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
            restoreGuide = guide.Visible;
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
        playerHeader.Visible = playerControls.Visible = !immersive;
        guide.Visible = !immersive && restoreGuide;
        playback.ResumeLayout(true); ResumeLayout(true);
        ApplyResponsiveLayout();
        video.Focus();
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
            chrome.Visible = !immersive && !fullscreen;
            top.Visible = sidebar.Visible = !immersive && !fullscreen && !compactPlayer;
            // Narrow library: icon-only sidebar.
            int sidebarWidth = S(narrow ? 72 : 220);
            if (sidebar.Width != sidebarWidth)
            {
                sidebar.Width = sidebarWidth;
                foreach (var c in wideSidebarOnly) c.Visible = !narrow;
                for (int i = 0; i < NavNames.Length; i++)
                {
                    var b = nav[NavNames[i]];
                    b.Text = narrow ? NavIcons[i] : NavIcons[i] + "    " + NavNames[i];
                    b.SetBounds(S(narrow ? 12 : 16), S((narrow ? 20 : 142) + i*58), S(narrow ? 48 : 188), S(48));
                }
            }
            library.Padding = new Padding(S(narrow ? 8 : 20));
            playback.Padding = immersive ? Padding.Empty : new Padding(S(compactPlayer ? 4 : 24));
            playerHeader.Height = S(compactPlayer ? 50 : 62);
            foreach (var c in compactPlayerHidden) c.Visible = !compactPlayer;
            seek.Width = compactPlayer ? Math.Clamp(ClientSize.Width - S(420), S(120), S(230)) : S(230);
            if (compactPlayer && guide.Visible) guide.Visible = false;
        }
        finally { ResumeLayout(true); applyingLayout = false; }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys keyData)
    {
        if (keyData == Keys.F11 && current != null)
        {
            ToggleImmersive(); return true;
        }
        if (keyData == Keys.Escape)
        {
            if (immersive) { ToggleImmersive(); return true; }
            if (fullscreen) { SetFullscreen(); return true; }
            if (library.Visible && (seriesBrowser.Visible || movieBrowser.Visible)) { CloseDetailsViews(); return true; }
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
        using var edge = new Pen(Color.FromArgb(44, 49, 68));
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
        var state = immersive ? immersiveRestoreState : fullscreen ? priorState : WindowState;
        var bounds = immersive ? immersiveRestoreBounds : WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        if (bounds.Width < MinimumSize.Width || bounds.Height < MinimumSize.Height) return;
        settings.WindowBounds = new[] { bounds.X, bounds.Y, bounds.Width, bounds.Height };
        settings.WindowMaximized = state == FormWindowState.Maximized;
    }
    protected override void WndProc(ref Message m)
    {
        const int WM_NCCALCSIZE = 0x0083, WM_NCHITTEST = 0x0084;
        if (m.Msg == WM_NCCALCSIZE && m.WParam != IntPtr.Zero) { m.Result = IntPtr.Zero; return; } // client area = whole window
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
        if (disposing && !resourcesDisposed) { resourcesDisposed = true; lifetime.Cancel(); metadataClient.Dispose(); omdbClient.Dispose(); windowTips.Dispose(); ticker.Dispose(); debounce.Dispose(); video.MediaPlayer = null; player.Dispose(); vlc.Dispose(); http.Dispose(); lifetime.Dispose(); }
        base.Dispose(disposing);
    }
    [DllImport("user32.dll")] private static extern bool ReleaseCapture();
    [DllImport("user32.dll")] private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
}
