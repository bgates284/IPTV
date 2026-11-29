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

    public MainForm()
    {
        using (var iconStream = typeof(MainForm).Assembly.GetManifestResourceStream("Stream.AppIcon"))
        {
            if (iconStream != null) { using var appIcon = new Icon(iconStream); Icon = (Icon)appIcon.Clone(); }
        }
        Text = "STREAM / IPTV"; BackColor = Theme.Background; ForeColor = Color.White;
        Font = new Font("Segoe UI", 10); FormBorderStyle = FormBorderStyle.None;
        Size = new Size(1380, 860); MinimumSize = new Size(1100, 700); StartPosition = FormStartPosition.CenterScreen;
        AutoScaleDimensions = new SizeF(96,96); AutoScaleMode = AutoScaleMode.Dpi;
        DoubleBuffered = true; KeyPreview = true;
        BuildLayout();
        Core.Initialize(); vlc = new LibVLC(); player = new MediaPlayer(vlc); video.MediaPlayer = player;
        metadataClient.UseOmdb(omdbClient);
        seriesBrowser.Configure(metadataClient, watchHistory); movieBrowser.Configure(omdbClient);
        FormClosing += (_, _) => CaptureProgress();
        player.EnableKeyInput = false; player.EnableMouseInput = false;
        video.DoubleClick += (_, _) => ToggleImmersive();
        ticker.Tick += (_, _) => UpdatePlayback(); ticker.Start();
        debounce.Tick += (_, _) => { debounce.Stop(); ApplyFilters(); };
        search.TextChanged += (_, _) => { debounce.Stop(); debounce.Start(); };
        categories.SelectionChanged += ApplyFilters;
        seriesBrowser.BackRequested += CloseDetailsViews;
        movieBrowser.BackRequested += CloseDetailsViews; movieBrowser.PlayRequested += Play; movieBrowser.FavoriteRequested += ToggleFavorite;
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
            try { if (File.Exists(settingsPath)) settings = System.Text.Json.JsonSerializer.Deserialize<AppSettings>(await File.ReadAllTextAsync(settingsPath)) ?? new(); }
            catch (Exception ex) when (ex is IOException or System.Text.Json.JsonException or UnauthorizedAccessException) { status.Text = "Settings unavailable; using defaults"; }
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
        string[] names = { "Live TV", "Movies", "Series", "Kids", "Favorites", "Settings" };
        string[] icons = { "◉", "▶", "▤", "☺", "★", "⚙" };
        for (int i = 0; i < names.Length; i++)
        {
            string name = names[i]; var b = Button(icons[i]+"    "+name, 188, () => { if (name == "Settings") OpenSettings(); else SwitchView(name); });
            b.SetBounds(16, 142+i*58, 188, 48); nav[name] = b; sidebar.Controls.Add(b);
        }
        var hint = Label("PERSONAL LIBRARY\nRight-click a card to favorite\nF11  Fullscreen   •   Esc  Return", 9, Theme.Muted);
        hint.Dock = DockStyle.Bottom; hint.Height = 110; hint.Padding = new Padding(22, 0, 12, 20); sidebar.Controls.Add(hint);
        var searchBox = new BufferedPanel { BackColor = Theme.Surface, Location = new Point(30, 20), Size = new Size(370, 44), Padding = new Padding(16, 11, 16, 8) };
        search.Dock = DockStyle.Fill; searchBox.Controls.Add(search); top.Controls.Add(searchBox);
        var profile = Label("●   LOCAL VIEWER", 9, Theme.Accent); profile.Size = new Size(170, 25);
        top.Controls.Add(profile); top.Controls.Add(status); top.Controls.Add(clock);
        top.Resize += (_, _) => { profile.Location = new Point(top.Width-190, 14); clock.SetBounds(top.Width-190, 42, 170, 24); status.SetBounds(420, 25, Math.Max(0, top.Width-620), 30); };
        heading.SetBounds(12, 0, 330, 48); libraryHeader.Controls.Add(heading);
        var subtitle = Label("Discover your next favorite. Select a card to start watching.", 10, Theme.Muted); subtitle.SetBounds(14, 49, 550, 30); libraryHeader.Controls.Add(subtitle);
        categories.Anchor = AnchorStyles.Top | AnchorStyles.Right; libraryHeader.Controls.Add(categories);
        libraryHeader.Resize += (_, _) => categories.Location = new Point(libraryHeader.Width-218, 18);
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
        controls.Controls.Add(Button("Guide", 76, () => guide.Visible = !guide.Visible)); controls.Controls.Add(Button("⛶  Expand", 110, SetFullscreen));
        controls.Controls.Add(Button("Fullscreen", 110, ToggleImmersive));
        var guideText = Label("CHANNEL GUIDE\n\nNo programme data supplied.\n\nThis M3U source contains channel addresses only. XMLTV programme listings are not configured.", 11, Theme.Muted); guideText.Dock = DockStyle.Fill; guide.Controls.Add(guideText);
        playback.Controls.Add(video); playback.Controls.Add(guide); playback.Controls.Add(controls); playback.Controls.Add(playerHeader);
        SwitchView("Live TV"); ResumeLayout(true);
    }
    private void SwitchView(string name)
    {
        CloseDetailsViews();
        view = name; heading.Text = name;
        foreach (var pair in nav) { pair.Value.Active = pair.Key == name; pair.Value.Invalidate(); }
        ShowLibrary(); ApplyFilters();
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
        seriesBrowser.RefreshProgress(); movieBrowser.RefreshFavorite();
        ApplyFilters();
        SuspendLayout(); playback.Visible = false; library.Visible = true; ResumeLayout(true);
    }
    private void ApplyFilters()
    {
        var viewItems = channels.Where(c => LibraryFilter.InView(c, view)).ToList();
        categories.SetCategories(viewItems.Select(c => c.Group));
        string category = categories.SelectedCategory;
        var filtered = viewItems.Where(c => category == "All categories" || c.Group.Equals(category, StringComparison.OrdinalIgnoreCase));
        var cards = SeriesCatalog.Cards(filtered, search.Text.Trim()).ToList();
        foreach (var card in cards.Where(c => c.Episodes.Count > 0))
        {
            var progress = watchHistory.Get(card);
            var target = WatchHistory.Resolve(card, progress);
            if (target.Episode != null) card.ResumeSummary = $"Resume · S{target.Episode.SeasonNumber} E{target.Episode.EpisodeNumber}";
        }
        grid.SetItems(cards.OrderByDescending(c => c.Episodes.Count > 0 ? watchHistory.Get(c)?.UpdatedUtc ?? DateTime.MinValue : DateTime.MinValue));
    }
    private void SelectCard(ChannelItem card)
    {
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
        if (resourcesDisposed || current?.Kind != "Series" || pendingResume.HasValue) return;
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
        chrome.Visible = top.Visible = sidebar.Visible = !fullscreen; ResumeLayout(true);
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
        chrome.Visible = top.Visible = sidebar.Visible = !immersive && !fullscreen;
        playerHeader.Visible = playerControls.Visible = !immersive;
        guide.Visible = !immersive && restoreGuide;
        playback.Padding = immersive ? Padding.Empty : new Padding(24);
        playback.ResumeLayout(true); ResumeLayout(true);
        video.Focus();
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
    protected override void WndProc(ref Message m)
    {
        base.WndProc(ref m);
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
