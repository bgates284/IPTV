namespace STREAM;

internal sealed class SeriesBrowser : BufferedPanel
{
    // Status line for loading, match prompts, and errors; hidden once details load.
    private readonly Label detail = new() { ForeColor = Theme.Muted, Font = new Font("Segoe UI", 9), AutoEllipsis = true, Dock = DockStyle.Bottom, Height = 30, Visible = false };
    private readonly CategoryPicker seasons = new() { AccessibleName = "Choose season" };
    private readonly CategoryPicker metadataMatch = new() { Width = 290, AccessibleName = "Choose matching show" };
    private readonly TitleOverview overview = new() { Dock = DockStyle.Fill };
    private readonly BufferedPanel episodePage = new() { Dock = DockStyle.Fill, Visible = false };
    private readonly DataGridView table = new() { Dock = DockStyle.Fill };
    private readonly RichTextBox episodeInformation = new() { Dock = DockStyle.Bottom, Height = 130, ReadOnly = true, BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Theme.Text, Font = new Font("Segoe UI", 10) };
    private readonly HashSet<string> attemptedEpisodes = new();
    private bool loadingEpisodes;
    private readonly RoundedScrollBar tableScroll = new() { Dock = DockStyle.Right };
    private readonly ModernButton watch = new() { Text = "▶  Watch from start", Width = 174, Active = true };
    private readonly ModernButton resume = new() { Text = "Resume", Width = 240, Enabled = false };
    private readonly ModernButton favorite = new() { Text = "☆  Add to Favorites", Width = 190 };
    private List<ChannelItem> allEpisodes = new();
    private List<ChannelItem> visibleEpisodes = new();
    private List<SeriesMetadata> matches = new();
    private SeriesMetadata? metadata;
    private ChannelItem? series;
    private SeriesMetadataClient? client;
    private WatchHistory? history;
    private CancellationTokenSource? request;
    private int detailVersion;
    public event Action? BackRequested;
    public event Action<ChannelItem>? PlayRequested;
    public event Action<ChannelItem, long>? ResumeRequested;
    public event Action<ChannelItem>? FavoriteRequested;
    public SeriesBrowser()
    {
        BackColor = Theme.Background; Dock = DockStyle.Fill; Visible = false;
        var header = new BufferedPanel { Dock = DockStyle.Top, Height = 54 };
        var back = new ModernButton { Text = "‹  All series", Location = new Point(12, 0), Width = 140 };
        back.Click += (_, _) => BackRequested?.Invoke(); header.Controls.Add(back); header.Controls.Add(metadataMatch);
        var rematch = new ModernButton { Text = "Match show", Location = new Point(170, 0), Width = 128 };
        rematch.Click += (_, _) =>
        {
            if (series == null || client == null) return;
            request?.Cancel(); request?.Dispose(); request = new CancellationTokenSource(); detailVersion++;
            _ = FindMetadata(series, request.Token, true);
        }; header.Controls.Add(rematch);
        header.Resize += (_, _) => metadataMatch.Location = new Point(Math.Max(favorite.Right + 18, header.Width-metadataMatch.Width-12), 0);
        metadataMatch.Visible = false;
        metadataMatch.SelectionChanged += async () =>
        {
            var match = matches.FirstOrDefault(m => m.MatchLabel == metadataMatch.SelectedCategory);
            if (match != null && series != null && client != null && request != null)
            { client.Remember(series, match); await LoadDetails(match, request.Token); }
        };
        detail.TextChanged += (_, _) => detail.Visible = detail.Text.Length > 0;
        var all = new ModernButton { Text = "All episodes", Width = 140 };
        all.Click += (_, _) => { overview.Visible = false; episodePage.Visible = true; episodePage.BringToFront(); FilterSeason(); };
        watch.Click += (_, _) => { var first = SeriesCatalog.FirstEpisode(allEpisodes); if (first != null) PlayRequested?.Invoke(first); };
        resume.Click += (_, _) =>
        {
            if (series == null) return;
            var target = WatchHistory.Resolve(series, history?.Get(series));
            if (target.Episode != null) ResumeRequested?.Invoke(target.Episode, target.Position);
        };
        favorite.Click += (_, _) => { if (series != null) { FavoriteRequested?.Invoke(series); RefreshFavorite(); } };
        favorite.Location = new Point(316, 0); header.Controls.Add(favorite);
        overview.AddActions(all, watch, resume);
        var episodeHeader = new FlowLayoutPanel { Dock = DockStyle.Top, Height = 62, Padding = new Padding(12, 4, 0, 4) };
        var details = new ModernButton { Text = "‹  Series details", Width = 150 };
        details.Click += (_, _) => { episodePage.Visible = false; overview.Visible = true; RefreshProgress(); };
        var play = new ModernButton { Text = "▶  Play episode", Width = 150 };
        play.Click += (_, _) => PlaySelected();
        episodeHeader.Controls.Add(details); episodeHeader.Controls.Add(seasons); episodeHeader.Controls.Add(play);
        ConfigureTable(); episodePage.Controls.Add(table); episodePage.Controls.Add(tableScroll); episodePage.Controls.Add(episodeInformation); episodePage.Controls.Add(episodeHeader);
        seasons.SelectionChanged += FilterSeason;
        Controls.Add(overview); Controls.Add(episodePage); Controls.Add(detail); Controls.Add(header);
    }
    public void Configure(SeriesMetadataClient metadataClient, WatchHistory watchHistory) { client = metadataClient; history = watchHistory; overview.Cast.SetPhotoLookup(metadataClient.PersonPhoto); }
    public void ShowSeries(ChannelItem selected)
    {
        request?.Cancel(); request?.Dispose(); request = new CancellationTokenSource();
        attemptedEpisodes.Clear();
        series = selected; allEpisodes = selected.Episodes; metadata = null; matches.Clear();
        detailVersion++;
        overview.Title.Text = selected.Name; overview.SetDescription("Loading description…"); overview.ShowCast(Array.Empty<CastMember>());
        overview.SetFacts(new[] { EpisodeCounts() });
        overview.Poster.ResetUrl(selected.ArtworkUrl); metadataMatch.Visible = false;
        overview.Visible = true; episodePage.Visible = false; RefreshFavorite();
        seasons.SetChoices(Array.Empty<string>(), "All seasons");
        seasons.SetChoices(allEpisodes.Select(c => c.SeasonNumber).Distinct().OrderBy(n => n ?? int.MaxValue).Select(SeriesCatalog.SeasonLabel), "All seasons");
        FilterSeason(); RefreshProgress();
        detail.Text = "";
        if (client != null) _ = FindMetadata(selected, request.Token);
        else overview.SetDescription("No description available. Playlist episodes are ready to watch.");
    }
    // Counts what the playlist can play, which is what Watch and All episodes offer.
    private string EpisodeCounts()
    {
        int seasonCount = allEpisodes.Where(e => e.SeasonNumber is > 0).Select(e => e.SeasonNumber).Distinct().Count();
        string episodes = allEpisodes.Count == 1 ? "1 episode" : $"{allEpisodes.Count} episodes";
        return seasonCount == 0 ? episodes : (seasonCount == 1 ? "1 season" : $"{seasonCount} seasons") + "  ·  " + episodes;
    }
    private async Task FindMetadata(ChannelItem selected, CancellationToken token, bool force = false)
    {
        try
        {
            string imdbId = client!.SelectedImdbId(selected);
            if (imdbId.Length > 0 && !force) { await LoadDetails(new SeriesMetadata { Provider = "OMDb", ImdbId = imdbId },token); return; }
            int? saved = client.SelectedId(selected);
            if (saved.HasValue && !force && client.SelectedImdbId(selected).Length == 0 && !client.OmdbConfigured) { await LoadDetails(new SeriesMetadata { Id = saved.Value }, token); return; }
            var found = await client.Search(selected.Name, token); token.ThrowIfCancellationRequested();
            matches = found;
            string Normalize(string text) => System.Text.RegularExpressions.Regex.Replace(text, @"[^\p{L}\p{N}]", "").ToUpperInvariant();
            var exact = matches.Where(m => Normalize(m.Name) == Normalize(selected.Name)).ToList();
            metadataMatch.SetChoices(matches.Select(m => m.MatchLabel), "Choose metadata match"); metadataMatch.Visible = matches.Count > 0;
            if (exact.Count == 1) { client.Remember(selected, exact[0]); await LoadDetails(exact[0], token); }
            else NoDetails(matches.Count > 0 ? "Choose a metadata match above. Playback is available now." : "No metadata match found. Playlist episodes are available.");
        }
        catch (OperationCanceledException) { if (!token.IsCancellationRequested) NoDetails("Metadata request timed out. Playback is still available."); }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if (!token.IsCancellationRequested) NoDetails("Metadata unavailable. You can still watch playlist episodes."); }
    }
    private async Task LoadDetails(SeriesMetadata reference, CancellationToken token)
    {
        int version = ++detailVersion;
        try
        {
            var result = await client!.Details(reference, token); token.ThrowIfCancellationRequested(); if (version != detailVersion) return;
            ApplyMetadata(result);
        }
        catch (OperationCanceledException) { if (!token.IsCancellationRequested) NoDetails("Metadata request timed out. Playback is still available."); }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if (!token.IsCancellationRequested && version == detailVersion) NoDetails("Metadata unavailable. Playlist episodes remain playable."); }
    }
    private void ApplyMetadata(SeriesMetadata result)
    {
        metadata = result;
        overview.SetDescription(result.Description.Length > 0 ? result.Description : "No description available.");
        string Fact(string label) => TitleOverview.Fact(result.Facts, label);
        string years = result.Provider == "OMDb" ? result.Premiered.Replace("–", " – ")
            : Year(result.Premiered) is { Length: > 0 } start ? start + (Year(Fact("Ended")) is { Length: > 0 } end ? (end == start ? "" : " – " + end) : Fact("Status") == "Running" ? " – present" : "") : "";
        string rating = new[] { "TVmaze rating", "IMDb rating", "Rating" }.Select(Fact).FirstOrDefault(r => r.Length > 0) ?? "";
        overview.SetFacts(new[] { Fact("Genres").Replace(", ", "  ·  "), Fact("Network"), EpisodeCounts(), years, rating.Length > 0 ? "★  " + rating : "" });
        overview.ShowCast(result.CastMembers.Count > 0 ? result.CastMembers : CastMember.FromText(result.Cast));
        if (result.Poster.Length > 0) overview.Poster.SetUrl(result.Poster);
        detail.Text = client?.ProviderWarning ?? "";
        FilterSeason();
    }
    private void NoDetails(string message) { detail.Text = message; if (metadata == null) overview.SetDescription("No description available."); }
    private static string Year(string date) => date.Length >= 4 ? date[..4] : "";
    public void RefreshFavorite()
    {
        favorite.Active = series?.Favorite == true;
        favorite.Text = series?.Favorite == true ? "★  In Favorites" : "☆  Add to Favorites";
    }
    public void RefreshProgress()
    {
        if (series == null) return;
        var progress = history?.Get(series); var target = WatchHistory.Resolve(series, progress);
        resume.Enabled = target.Episode != null;
        resume.Text = target.Episode == null ? progress?.Completed == true ? "Series completed" : "No saved progress" : $"▶  Resume S{target.Episode.SeasonNumber} E{target.Episode.EpisodeNumber} · {WatchHistory.FormatTime(target.Position)}";
        resume.Active = target.Episode != null; watch.Active = target.Episode == null;
        watch.Text = allEpisodes.Any(e => e.SeasonNumber == 1 && e.EpisodeNumber == 1) ? "▶  Watch S1 E1" : "▶  Watch first available";
        watch.Enabled = allEpisodes.Count > 0;
    }
    private EpisodeMetadata? EpisodeInfo(ChannelItem episode) => metadata?.Episodes.FirstOrDefault(m => m.Season == episode.SeasonNumber && m.Number == episode.EpisodeNumber && m.Number.HasValue);
    private void ConfigureTable()
    {
        table.ScrollBars = ScrollBars.None;
        tableScroll.ValueChanged += () => { if (table.RowCount > 0) table.FirstDisplayedScrollingRowIndex = Math.Min(table.RowCount-1, tableScroll.Value); };
        void Wheel(int delta) => tableScroll.SetValue(tableScroll.Value-delta/SystemInformation.MouseWheelScrollDelta*3);
        tableScroll.WheelMoved += Wheel;
        table.MouseWheel += (_, e) => { if (e is HandledMouseEventArgs handled) handled.Handled = true; Wheel(e.Delta); };
        table.Resize += (_, _) => { UpdateTableScroll(); QueueEpisodeMetadata(); };
        table.Scroll += (_, _) => { if (table.FirstDisplayedScrollingRowIndex >= 0) tableScroll.SetValue(table.FirstDisplayedScrollingRowIndex); QueueEpisodeMetadata(); };
        table.ShowCellToolTips = false; table.VirtualMode = true; table.ReadOnly = true; table.AllowUserToAddRows = table.AllowUserToDeleteRows = table.AllowUserToResizeRows = false;
        table.RowHeadersVisible = false; table.MultiSelect = false; table.SelectionMode = DataGridViewSelectionMode.FullRowSelect;
        table.BackgroundColor = Theme.Background; table.BorderStyle = BorderStyle.None; table.GridColor = Theme.Surface;
        table.EnableHeadersVisualStyles = false; table.ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.AutoSize;
        table.ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Surface, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 10, FontStyle.Bold) };
        table.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Background, ForeColor = Theme.Text, SelectionBackColor = Theme.ActiveFill, SelectionForeColor = Theme.Accent, Font = new Font("Segoe UI", 10), WrapMode = DataGridViewTriState.True, Padding = new Padding(8) };
        table.RowTemplate.Height = 104; table.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
        foreach (var (name, width) in new[] { ("Season",75), ("Episode",75), ("Title",180), ("Description",300), ("Rating",110), ("Air date",100), ("Minutes",80), ("Cast",180) })
            table.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = name, Width = width, SortMode = DataGridViewColumnSortMode.NotSortable, AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, FillWeight = width, MinimumWidth = name == "Description" ? 180 : 50 });
        table.CellValueNeeded += (_, e) =>
        {
            if (e.RowIndex < 0 || e.RowIndex >= visibleEpisodes.Count) return;
            var episode = visibleEpisodes[e.RowIndex]; var info = EpisodeInfo(episode);
            e.Value = e.ColumnIndex switch { 0 => episode.SeasonNumber?.ToString() ?? "?", 1 => episode.EpisodeNumber?.ToString() ?? "?", 2 => info?.Name ?? (episode.EpisodeTitle.Length > 0 ? episode.EpisodeTitle : episode.Name), 3 => info?.Description is { Length: > 0 } description ? description : "No episode description available.", 4 => info?.Rating.Length > 0 ? info.RatingSource + " " + info.Rating : "", 5 => info?.AirDate, 6 => info?.Runtime, _ => info?.Cast };
        };
        table.SelectionChanged += (_, _) => UpdateEpisodeInformation();
        table.CellDoubleClick += (_, e) => { if (e.RowIndex >= 0) PlaySelected(); };
        table.KeyDown += (_, e) => { if (e.KeyCode == Keys.Enter) { PlaySelected(); e.SuppressKeyPress = true; } };
    }
    private void FilterSeason()
    {
        visibleEpisodes = allEpisodes.Where(c => seasons.SelectedCategory == "All seasons" || SeriesCatalog.SeasonLabel(c.SeasonNumber) == seasons.SelectedCategory).ToList();
        tableScroll.SetValue(0); table.RowCount = visibleEpisodes.Count; UpdateTableScroll(); table.Invalidate(); UpdateEpisodeInformation(); QueueEpisodeMetadata();
    }
    private void UpdateEpisodeInformation()
    {
        if (table.CurrentCell == null || table.CurrentCell.RowIndex >= visibleEpisodes.Count) { episodeInformation.Text = "Select an episode for its details."; return; }
        var episode = visibleEpisodes[table.CurrentCell.RowIndex]; var info = EpisodeInfo(episode);
        episodeInformation.Text = (info?.Description.Length > 0 ? info.Description : "No episode description available.") + (info?.Cast.Length > 0 ? "\n\nCast: " + info.Cast : "") + (info?.Facts.Length > 0 ? "\n\n" + info.Facts : "");
    }
    private void QueueEpisodeMetadata()
    { if (!loadingEpisodes && client != null && metadata?.Provider == "OMDb" && episodePage.Visible && request != null && !request.IsCancellationRequested) _ = LoadVisibleEpisodeMetadata(); }
    private async Task LoadVisibleEpisodeMetadata()
    {
        if (request == null || metadata == null || client == null) return;
        loadingEpisodes = true; var token = request.Token; var show = metadata;
        try
        {
            while (!token.IsCancellationRequested && metadata == show && episodePage.Visible)
            {
                int first = Math.Max(0,table.FirstDisplayedScrollingRowIndex);
                var episode = visibleEpisodes.Skip(first).Take(Math.Max(1,table.DisplayedRowCount(true))+1)
                    .FirstOrDefault(e => e.SeasonNumber.HasValue && e.EpisodeNumber.HasValue && EpisodeInfo(e) == null && !attemptedEpisodes.Contains($"{show.ImdbId}:{e.SeasonNumber}:{e.EpisodeNumber}"));
                if (episode == null) break;
                attemptedEpisodes.Add($"{show.ImdbId}:{episode.SeasonNumber}:{episode.EpisodeNumber}");
                try
                {
                    var info = await client.Episode(show,episode,token); token.ThrowIfCancellationRequested();
                    if (metadata != show) break;
                    show.Episodes.Add(info); table.Invalidate(); UpdateEpisodeInformation();
                }
                catch (HttpRequestException ex) { if (!token.IsCancellationRequested) detail.Text = ex.Message; }
            }
        }
        catch (OperationCanceledException) { }
        catch (System.Text.Json.JsonException) { if (!token.IsCancellationRequested) detail.Text = "Episode metadata unavailable. Playback remains available."; }
        finally { loadingEpisodes = false; if (metadata != show && !IsDisposed) QueueEpisodeMetadata(); }
    }
    private void UpdateTableScroll() => tableScroll.Configure(table.RowCount, Math.Max(1, (table.Height-table.ColumnHeadersHeight)/104));
    private void PlaySelected() { if (table.CurrentCell != null && table.CurrentCell.RowIndex < visibleEpisodes.Count) PlayRequested?.Invoke(visibleEpisodes[table.CurrentCell.RowIndex]); }
    protected override void Dispose(bool disposing)
    { if (disposing) { request?.Cancel(); request?.Dispose(); } base.Dispose(disposing); }
}

// Shared series/movie details page: poster with unlabeled key facts beneath it on the left; title,
// description, cast headshots and (bottom right) the watch buttons on the right. Nothing scrolls but the cast.
internal sealed class TitleOverview : BufferedPanel
{
    public readonly Label Title = new() { ForeColor = Theme.Text, Font = new Font("Segoe UI", 26, FontStyle.Bold), AutoEllipsis = true, Dock = DockStyle.Top, Height = 70, UseMnemonic = false };
    public readonly PosterView Poster = new() { Dock = DockStyle.Top };
    public readonly CastStrip Cast = new() { Dock = DockStyle.Fill };
    private readonly Label facts = new() { Dock = DockStyle.Top, ForeColor = Theme.Text, Font = new Font("Segoe UI", 10.5f), TextAlign = ContentAlignment.TopCenter, UseMnemonic = false };
    private readonly Label description = new() { Dock = DockStyle.Top, ForeColor = Theme.Text, Font = new Font("Segoe UI", 11.5f), UseMnemonic = false, AutoEllipsis = true };
    private readonly FlowLayoutPanel actions = new() { Dock = DockStyle.Bottom, FlowDirection = FlowDirection.RightToLeft, WrapContents = true, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(0, 10, 0, 0) };
    private readonly BufferedPanel column = new() { Dock = DockStyle.Left, Width = 300 };
    private readonly BufferedPanel copy = new() { Dock = DockStyle.Fill, Padding = new Padding(28, 0, 0, 0) };
    private bool arranging;
    public TitleOverview()
    {
        Padding = new Padding(12, 16, 12, 12); BackColor = Theme.Background;
        column.Controls.Add(facts); column.Controls.Add(Poster);
        copy.Controls.Add(Cast); copy.Controls.Add(actions); copy.Controls.Add(description); copy.Controls.Add(Title);
        Controls.Add(copy); Controls.Add(column);
        Resize += (_, _) => Arrange(); actions.SizeChanged += (_, _) => Arrange();
    }
    /// <summary>Buttons appear left to right in the order given, aligned to the bottom-right corner.</summary>
    public void AddActions(params Control[] buttons) { foreach (var b in buttons.Reverse()) actions.Controls.Add(b); Arrange(); }
    public void SetDescription(string text) { description.Text = text; Arrange(); }
    public void SetFacts(IEnumerable<string> lines) { facts.Text = string.Join("\n", lines.Where(l => !string.IsNullOrWhiteSpace(l))); Arrange(); }
    public void ShowCast(IEnumerable<CastMember> cast) { Cast.ShowCast(cast); Arrange(); }
    /// <summary>Value of a "Label: value" line in provider facts, or "".</summary>
    public static string Fact(string facts, string label) => facts.Split('\n').Select(l => l.Trim())
        .Where(l => l.StartsWith(label + ":", StringComparison.OrdinalIgnoreCase)).Select(l => l[(label.Length + 1)..].Trim()).FirstOrDefault() ?? "";
    private void Arrange()
    {
        if (arranging || ClientSize.Width <= 0) return;
        arranging = true;
        try
        {
            float k = DeviceDpi / 96f;
            column.Width = Math.Clamp(ClientSize.Width * 28 / 100, (int)(140 * k), (int)(320 * k));
            facts.Padding = new Padding(0, (int)(12 * k), 0, 0);
            facts.Height = facts.Text.Length == 0 ? 0 : TextRenderer.MeasureText(facts.Text, facts.Font, new Size(column.Width, int.MaxValue), TextFormatFlags.WordBreak | TextFormatFlags.HorizontalCenter).Height + (int)(18 * k);
            // Poster fills the column width (2:3) unless the window is too short, then the facts still fit.
            Poster.Height = Math.Max((int)(80 * k), Math.Min((int)(column.Width * 1.5f), column.ClientSize.Height - facts.Height));
            int width = Math.Max(1, copy.ClientSize.Width - copy.Padding.Horizontal);
            int wanted = TextRenderer.MeasureText(description.Text, description.Font, new Size(width, int.MaxValue), TextFormatFlags.WordBreak).Height + (int)(16 * k);
            int room = copy.ClientSize.Height - Title.Height - actions.Height - (Cast.HasCast ? Cast.MinimumUsefulHeight : 0);
            description.Height = Math.Max((int)(48 * k), Math.Min(wanted, room));
            // The column may have changed width during a parent layout pass, which defers docking; redo it now so
            // the title and description start beside the poster rather than underneath it.
            PerformLayout(); copy.PerformLayout();
        }
        finally { arranging = false; }
    }
}

internal sealed class PosterView : BufferedPanel
{
    private readonly ArtworkCache images = new(420, 630);
    private string url = "";
    private string fallback = "";
    public PosterView() { images.Changed += () => { if (!IsDisposed) Invalidate(); }; BackColor = Theme.Surface; }
    public void SetUrl(string value) { if (fallback.Length == 0) fallback = value; url = value; Invalidate(); }
    public void ResetUrl(string value) { fallback = value; url = value; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e); var image = images.Get(url) ?? (url == fallback ? null : images.Get(fallback));
        if (image == null) { TextRenderer.DrawText(e.Graphics, Text.Length>0 ? Text : "SERIES", Font, ClientRectangle, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter); return; }
        float scale = Math.Min((Width-12f)/image.Width, (Height-12f)/image.Height);
        e.Graphics.DrawImage(image, new Rectangle((int)((Width-image.Width*scale)/2), 6, (int)(image.Width*scale), (int)(image.Height*scale)));
    }
    protected override void Dispose(bool disposing) { if (disposing) images.Dispose(); base.Dispose(disposing); }
}

