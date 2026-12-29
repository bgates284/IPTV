using System.Drawing.Drawing2D;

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
    private readonly Label episodeSummary = new() { AutoSize = true, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 10.5f), UseMnemonic = false };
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
    public event Action<CastMember>? PersonRequested;
    private readonly ModernButton back = new() { Text = "‹  All series", Location = new Point(12, 0), Width = 140 };
    public ChannelItem? Current => series;
    public string PosterUrl => overview.Poster.Url;
    /// <summary>Back to the show's page (poster, title and buttons) from the episode list.</summary>
    public void ShowOverview() { episodePage.Visible = false; overview.Visible = true; RefreshProgress(); }
    public void SetBackText(string text) => back.Text = text;
    public SeriesBrowser()
    {
        BackColor = Theme.Background; Dock = DockStyle.Fill; Visible = false;
        var header = new BufferedPanel { Dock = DockStyle.Top, Height = 54 };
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
        episodeSummary.Margin = new Padding(14, 12, 0, 0);
        episodeHeader.Controls.Add(details); episodeHeader.Controls.Add(seasons); episodeHeader.Controls.Add(play); episodeHeader.Controls.Add(episodeSummary);
        // The selected episode's full plot and credits, in a padded panel under the list.
        var informationBox = new BufferedPanel { Dock = DockStyle.Bottom, Height = 136, Padding = new Padding(18, 12, 18, 10), BackColor = Theme.Surface };
        informationBox.Controls.Add(episodeInformation); episodeInformation.Dock = DockStyle.Fill;
        var gap = new BufferedPanel { Dock = DockStyle.Bottom, Height = 10 };
        ConfigureTable(); episodePage.Controls.Add(table); episodePage.Controls.Add(tableScroll); episodePage.Controls.Add(gap); episodePage.Controls.Add(informationBox); episodePage.Controls.Add(episodeHeader);
        seasons.SelectionChanged += FilterSeason;
        overview.Cast.PersonClicked += m => PersonRequested?.Invoke(m);
        Controls.Add(overview); Controls.Add(episodePage); Controls.Add(detail); Controls.Add(header);
    }
    private TmdbImages? images;
    public void Configure(SeriesMetadataClient metadataClient, WatchHistory watchHistory, TmdbImages? bannerImages = null) { client = metadataClient; history = watchHistory; images = bannerImages; overview.Cast.SetPhotoLookup(metadataClient.PersonPhoto); }
    public void ShowSeries(ChannelItem selected)
    {
        request?.Cancel(); request?.Dispose(); request = new CancellationTokenSource();
        attemptedEpisodes.Clear();
        series = selected; allEpisodes = selected.Episodes; metadata = null; matches.Clear();
        detailVersion++;
        overview.Title.Text = selected.Name; overview.SetDescription("Loading description…"); overview.ShowCast(Array.Empty<CastMember>());
        overview.SetFacts(new[] { EpisodeCounts() });
        overview.Poster.ResetUrl(selected.ArtworkUrl); overview.SetBanner(""); metadataMatch.Visible = false;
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
            metadataMatch.SetChoices(matches.Select(m => m.MatchLabel), "Choose metadata match"); metadataMatch.Visible = matches.Count > 0;
            void Note(string text) { if (text.Length > 0 && metadata != null && !token.IsCancellationRequested) detail.Text = detail.Text.Length > 0 ? detail.Text + " " + text : text; }
            // Match show: keep what was chosen before until another one is picked.
            if (matches.FirstOrDefault(m => m.Provider == "OMDb" ? m.ImdbId == imdbId : m.Id == saved) is { } kept)
            { metadataMatch.SelectChoice(kept.MatchLabel); await LoadDetails(kept, token); Note("Choose another match above if this one isn't right."); return; }
            int version = detailVersion, lastSeason = allEpisodes.Select(e => e.SeasonNumber ?? 0).Where(n => n < 1900).DefaultIfEmpty().Max();
            var pick = await TitleMatch.Choose(matches, m => TitleMatch.Closeness(selected.Name, m.Name, m.Premiered), m => m.Popularity,
                async m => TitleMatch.Information(await client.Details(m, token), m.Popularity, lastSeason), token);
            if (version != detailVersion) return; // one was picked by hand meanwhile
            if (pick.Best != null)
            {
                if (pick.Sure) client.Remember(selected, pick.Best);
                metadataMatch.SelectChoice(pick.Best.MatchLabel); await LoadDetails(pick.Best, token); Note(TitleMatch.Note(pick));
            }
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
        // Banner: TVmaze's background art at full size (older caches stored the medium copy), else TMDb's backdrop.
        if (result.Backdrop.Length > 0) overview.SetBanner(result.Backdrop.Replace("/medium_landscape/", "/original_untouched/"));
        else if (images?.IsConfigured == true && request != null) _ = LoadBanner(result, request.Token, detailVersion);
        detail.Text = client?.ProviderWarning ?? "";
        FilterSeason();
    }
    private async Task LoadBanner(SeriesMetadata show, CancellationToken token, int version)
    {
        try
        {
            string url = await images!.Backdrop(show.ImdbId, show.Name, Year(show.Premiered), true, token);
            if (!token.IsCancellationRequested && version == detailVersion && metadata == show) overview.SetBanner(url);
        }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or OperationCanceledException) { }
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
        resumeEpisode = target.Episode; resumePosition = target.Position; table.Invalidate(); // its card gets the Resume tag
        resume.Active = target.Episode != null; watch.Active = target.Episode == null;
        watch.Text = allEpisodes.Any(e => e.SeasonNumber == 1 && e.EpisodeNumber == 1) ? "▶  Watch S1 E1" : "▶  Watch first available";
        watch.Enabled = allEpisodes.Count > 0;
    }
    private ChannelItem? resumeEpisode;
    private long resumePosition;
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
        table.BackgroundColor = Theme.Background; table.BorderStyle = BorderStyle.None; table.GridColor = Theme.Background;
        // Each episode is drawn as one rounded card across the row (see PaintEpisode), so there is no header row and
        // no grid lines. The columns stay (hidden but the first) as the row's data, read by PaintEpisode and by checks.
        table.ColumnHeadersVisible = false; table.CellBorderStyle = DataGridViewCellBorderStyle.None;
        table.DefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Background, ForeColor = Theme.Text, SelectionBackColor = Theme.Background, SelectionForeColor = Theme.Text, Font = new Font("Segoe UI", 10) };
        table.RowTemplate.Height = RowHeight;
        foreach (var (name, width) in new[] { ("Season",75), ("Episode",75), ("Title",180), ("Description",300), ("Rating",110), ("Air date",100), ("Minutes",80), ("Cast",180) })
            table.Columns.Add(new DataGridViewTextBoxColumn { HeaderText = name, Width = width, SortMode = DataGridViewColumnSortMode.NotSortable, AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, FillWeight = width, Visible = name == "Season" });
        table.CellPainting += PaintEpisode;
        table.CellMouseEnter += (_, e) => SetHoverRow(e.RowIndex);
        table.MouseLeave += (_, _) => SetHoverRow(-1);
        table.Cursor = Cursors.Hand;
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
    // ---- Episode cards ------------------------------------------------------------------------------------
    private static readonly Font TitleFont = new("Segoe UI Semibold", 11.5f, FontStyle.Bold), DescriptionFont = new("Segoe UI", 9.5f),
        TagFont = new("Segoe UI Semibold", 7.5f, FontStyle.Bold), BadgeSmallFont = new("Segoe UI Semibold", 7.5f, FontStyle.Bold),
        BadgeFont = new("Segoe UI", 18f, FontStyle.Bold), MetaFont = new("Segoe UI", 9f), MetaStrongFont = new("Segoe UI Semibold", 10.5f, FontStyle.Bold);
    private int hoverRow = -1;
    private int RowHeight => (int)Math.Round(118 * table.DeviceDpi / 96f);
    private void SetHoverRow(int row)
    {
        if (row == hoverRow) return;
        int old = hoverRow; hoverRow = row;
        if (old >= 0 && old < table.RowCount) table.InvalidateRow(old);
        if (row >= 0 && row < table.RowCount) table.InvalidateRow(row);
    }
    // One rounded card per episode: a badge with the season and episode number, the title (with a Resume or Up next
    // tag on the episode the show continues from), up to three lines of description, and rating, air date and
    // length on the right.
    private void PaintEpisode(object? sender, DataGridViewCellPaintingEventArgs e)
    {
        e.Handled = true;
        var g = e.Graphics; if (g == null) return;
        using (var background = new SolidBrush(Theme.Background)) g.FillRectangle(background, e.CellBounds);
        if (e.RowIndex < 0 || e.RowIndex >= visibleEpisodes.Count) return;
        float k = table.DeviceDpi / 96f; int P(float v) => (int)Math.Round(v * k);
        var episode = visibleEpisodes[e.RowIndex]; var info = EpisodeInfo(episode);
        bool selected = (e.State & DataGridViewElementStates.Selected) != 0, hover = e.RowIndex == hoverRow, next = resumeEpisode == episode;
        const TextFormatFlags Line = TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.SingleLine | TextFormatFlags.VerticalCenter;
        var card = Rectangle.FromLTRB(e.CellBounds.Left + P(12), e.CellBounds.Top + P(5), e.CellBounds.Right - P(10), e.CellBounds.Bottom - P(5));
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var fill = selected ? Theme.ActiveFill : hover ? Theme.Mix(Theme.Surface, Theme.Text, 0.07f) : Theme.Surface;
        using (var path = Theme.Round(card, 14 * k))
        {
            using (var brush = new SolidBrush(fill)) g.FillPath(brush, path);
            if (selected || next) using (var pen = new Pen(Color.FromArgb(selected ? 255 : 110, Theme.Accent), 1.5f * k)) g.DrawPath(pen, path);
        }

        // Badge: "S2" over the episode number.
        int size = Math.Min(P(68), card.Height - P(24));
        var badge = new Rectangle(card.X + P(14), card.Y + (card.Height - size) / 2, size, size);
        using (var path = Theme.Round(badge, 12 * k)) using (var brush = new SolidBrush(Theme.Mix(fill, Theme.Accent, selected ? 0.26f : 0.16f))) g.FillPath(brush, path);
        string season = episode.SeasonNumber is int s ? (s == 0 ? "SPECIAL" : $"S{s}") : "EP";
        TextRenderer.DrawText(g, season, BadgeSmallFont, new Rectangle(badge.X, badge.Y + P(6), badge.Width, P(16)), Theme.Mix(Theme.Muted, Theme.Accent, 0.5f), TextFormatFlags.HorizontalCenter | Line);
        TextRenderer.DrawText(g, episode.EpisodeNumber?.ToString() ?? "–", BadgeFont, new Rectangle(badge.X, badge.Y + P(18), badge.Width, badge.Height - P(22)), Theme.Accent, TextFormatFlags.HorizontalCenter | Line);

        // Rating, air date and length on the right, when the row is wide enough.
        int metaWidth = card.Width >= P(600) ? P(140) : 0;
        if (metaWidth > 0)
        {
            var meta = new Rectangle(card.Right - P(16) - metaWidth, card.Y + P(14), metaWidth, P(22));
            if (info?.Rating is { Length: > 0 } rating)
            {
                string score = rating;
                int scoreWidth = TextRenderer.MeasureText(score, MetaStrongFont, Size.Empty, TextFormatFlags.NoPadding).Width;
                int sourceWidth = TextRenderer.MeasureText(info.RatingSource, MetaFont, Size.Empty, TextFormatFlags.NoPadding).Width;
                int x = meta.Right - sourceWidth - P(6) - scoreWidth;
                TextRenderer.DrawText(g, info.RatingSource, MetaFont, new Rectangle(meta.Right - sourceWidth, meta.Y, sourceWidth, meta.Height), Theme.Muted, Line | TextFormatFlags.NoPadding);
                TextRenderer.DrawText(g, score, MetaStrongFont, new Rectangle(x, meta.Y, scoreWidth, meta.Height), Theme.Text, Line | TextFormatFlags.NoPadding);
                TextRenderer.DrawText(g, "★", MetaStrongFont, new Rectangle(x - P(20), meta.Y, P(18), meta.Height), Theme.Accent, Line | TextFormatFlags.NoPadding);
            }
            meta.Y += P(24);
            if (info?.AirDate is { Length: > 0 } aired)
            {
                string date = DateTime.TryParse(aired, System.Globalization.CultureInfo.InvariantCulture, System.Globalization.DateTimeStyles.None, out var day) ? day.ToString("MMM d, yyyy") : aired;
                TextRenderer.DrawText(g, date, MetaFont, meta, Theme.Muted, Line | TextFormatFlags.Right);
            }
            meta.Y += P(20);
            if (info?.Runtime is { Length: > 0 } runtime) TextRenderer.DrawText(g, runtime + " min", MetaFont, meta, Theme.Muted, Line | TextFormatFlags.Right);
        }

        // Title, its tag, and the description.
        int tx = badge.Right + P(16), right = card.Right - P(16) - (metaWidth > 0 ? metaWidth + P(16) : 0);
        string title = info?.Name is { Length: > 0 } name ? name : episode.EpisodeTitle.Length > 0 ? episode.EpisodeTitle : episode.Name;
        string tag = next ? (resumePosition > 0 ? "▶  RESUME " + WatchHistory.FormatTime(resumePosition) : "▶  UP NEXT") : "";
        int tagWidth = tag.Length > 0 ? TextRenderer.MeasureText(tag, TagFont).Width + P(10) : 0;
        int titleHeight = TitleFont.Height + P(4), titleTop = card.Y + P(12);
        int titleWidth = Math.Max(0, Math.Min(TextRenderer.MeasureText(title, TitleFont).Width, right - tx - (tagWidth > 0 ? tagWidth + P(10) : 0)));
        TextRenderer.DrawText(g, title, TitleFont, new Rectangle(tx, titleTop, titleWidth, titleHeight), selected ? Theme.Accent : Theme.Text, Line);
        if (tagWidth > 0)
        {
            int tagHeight = TagFont.Height + P(6);
            var pill = new Rectangle(tx + titleWidth + P(10), titleTop + (titleHeight - tagHeight) / 2, tagWidth, tagHeight);
            using (var path = Theme.Round(pill, tagHeight / 2f)) using (var brush = new SolidBrush(Color.FromArgb(46, Theme.Accent))) g.FillPath(brush, path);
            TextRenderer.DrawText(g, tag, TagFont, pill, Theme.Accent, TextFormatFlags.HorizontalCenter | Line);
        }
        string description = info?.Description is { Length: > 0 } text ? text : metadata == null ? "Episode information unavailable." : "No episode description available.";
        var body = Rectangle.FromLTRB(tx, titleTop + titleHeight + P(4), right, card.Bottom - P(10));
        if (body.Width > 0 && body.Height > 0)
            TextRenderer.DrawText(g, description, DescriptionFont, body, Theme.Muted, TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix | TextFormatFlags.TextBoxControl);
    }
    private void FilterSeason()
    {
        visibleEpisodes = allEpisodes.Where(c => seasons.SelectedCategory == "All seasons" || SeriesCatalog.SeasonLabel(c.SeasonNumber) == seasons.SelectedCategory).ToList();
        tableScroll.SetValue(0); hoverRow = -1;
        // Rows take their height when made, so they are made afresh at this screen's scale.
        table.RowTemplate.Height = RowHeight; table.RowCount = 0; table.RowCount = visibleEpisodes.Count;
        episodeSummary.Text = series == null ? "" : $"{series.Name}   ·   {(visibleEpisodes.Count == 1 ? "1 episode" : $"{visibleEpisodes.Count} episodes")}";
        UpdateTableScroll(); table.Invalidate(); UpdateEpisodeInformation(); QueueEpisodeMetadata();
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
    private void UpdateTableScroll() => tableScroll.Configure(table.RowCount, Math.Max(1, (table.Height-(table.ColumnHeadersVisible ? table.ColumnHeadersHeight : 0))/Math.Max(1, RowHeight)));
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
    /// <summary>
    /// A second, wide image (not the poster) at the top of the page. Its upper part pushes the details down; its lower
    /// part lies behind the poster and title and fades into the page. It takes no room until one loads.
    /// </summary>
    public readonly BannerView Banner = new() { Dock = DockStyle.Top };
    public TitleOverview()
    {
        Padding = new Padding(12, 16, 12, 12); BackColor = Theme.Background;
        // See-through, so the banner's faded lower part shows behind the poster, title and description.
        foreach (Control c in new Control[] { column, copy, Title, facts, description, actions }) c.BackColor = Color.Transparent;
        column.Controls.Add(facts); column.Controls.Add(Poster);
        copy.Controls.Add(Cast); copy.Controls.Add(actions); copy.Controls.Add(description); copy.Controls.Add(Title);
        Controls.Add(copy); Controls.Add(column); Controls.Add(Banner); // the banner docks first, across the full width
        Resize += (_, _) => Arrange(); actions.SizeChanged += (_, _) => Arrange();
        Banner.Changed += () => { Arrange(); Invalidate(true); };
        copy.Paint += PaintTextFrame;
    }
    public void SetBanner(string url) => Banner.SetUrl(url);
    // A faint panel behind the title and description, so they read cleanly over the banner. The labels are see-through,
    // so they show it from their parent's paint.
    private void PaintTextFrame(object? sender, PaintEventArgs e)
    {
        if (!Title.Visible || Title.Width <= 0) return;
        float k = DeviceDpi / 96f;
        // Down to the end of the description's text (its label usually has spare room below), never past the label.
        int textWidth = Math.Max(1, description.Width);
        int textHeight = Math.Min(description.Height, TextRenderer.MeasureText(description.Text, description.Font, new Size(textWidth, int.MaxValue), TextFormatFlags.WordBreak).Height);
        int bottom = Math.Min(description.Bottom, description.Top + textHeight + (int)(10 * k));
        var frame = Rectangle.FromLTRB(Title.Left - (int)(14 * k), Title.Top + (int)(2 * k), copy.ClientSize.Width - (int)(2 * k), bottom);
        if (frame.Width <= 0 || frame.Height <= 0) return;
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        using var path = Theme.Round(frame, 14 * k);
        using (var fill = new SolidBrush(Color.FromArgb(70, Theme.Surface))) g.FillPath(fill, path);
        using (var pen = new Pen(Color.FromArgb(38, Theme.Text), Math.Max(1f, k))) g.DrawPath(pen, path);
    }
    protected override void OnPaintBackground(PaintEventArgs e)
    {
        base.OnPaintBackground(e);
        if (Banner.Render(ClientSize.Width - Padding.Horizontal) is Bitmap banner) e.Graphics.DrawImageUnscaled(banner, Padding.Left, Padding.Top);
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
            int spacer = Banner.Measure(ClientSize.Width - Padding.Horizontal, ClientSize.Height);
            if (Banner.Height != spacer) { Banner.Height = spacer; PerformLayout(); } // so the column below is measured at its new height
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
            PerformLayout(); copy.PerformLayout(); copy.Invalidate(true);
        }
        finally { arranging = false; }
    }
}

// The details page's banner: a wide image shown at its own resolution, never enlarged. It fills the page width when the
// image is wide enough (scaled down if needed), or is centred with its sides fading into the page when it isn't. The
// control itself is only a see-through spacer for the banner's upper part; the page paints the whole image behind its
// content, and the lower part fades out behind the poster and title.
internal sealed class BannerView : Control
{
    private const float MaxPageShare = 0.54f;  // of the page's height
    private const float SolidShare = 0.62f;    // of the banner: the part that pushes the details down
    private readonly ArtworkCache images = new(1920, 1080, 4, 12 * 1024 * 1024);
    private string url = "";
    private int fullHeight;
    private Bitmap? rendered;
    private (string Url, Bitmap Image, int Width, int Height, int Theme)? renderedKey;
    public event Action? Changed;
    public BannerView()
    {
        SetStyle(ControlStyles.SupportsTransparentBackColor, true);
        BackColor = Color.Transparent; Height = 0; TabStop = false;
        images.Changed += () => { if (!IsDisposed) Changed?.Invoke(); };
    }
    public void SetUrl(string value)
    {
        if (value == url) return;
        url = value; Changed?.Invoke();
    }
    private float K => DeviceDpi / 96f;
    /// <summary>Sizes the banner for the page and returns the spacer height (0 when there is no banner).</summary>
    public int Measure(int width, int pageHeight)
    {
        var image = images.Get(url);
        // Short pages (a 1080p screen at 150% scaling leaves about 500) get a shorter banner rather than none.
        float share = pageHeight < 700 * K ? 0.42f : MaxPageShare;
        fullHeight = image == null || pageHeight < 360 * K || width < 320 * K ? 0
            : Math.Min((int)(image.Height * Math.Min(1f, (float)width / image.Width)), (int)(pageHeight * share));
        return (int)(fullHeight * SolidShare);
    }
    /// <summary>The banner, faded at the bottom and sides, at the given width; null when there is none.</summary>
    public Bitmap? Render(int width)
    {
        var image = images.Get(url);
        if (image == null || fullHeight <= 0 || width <= 0) return null;
        var key = (url, image, width, fullHeight, Theme.Version);
        if (rendered != null && renderedKey == key) return rendered;
        rendered?.Dispose(); renderedKey = key;
        int height = fullHeight;
        rendered = new Bitmap(width, height, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using var g = Graphics.FromImage(rendered);
        g.SmoothingMode = SmoothingMode.AntiAlias;
        float scale = Math.Min(1f, (float)width / image.Width);
        int drawn = (int)Math.Round(image.Width * scale);
        var dest = new Rectangle((width - drawn) / 2, 0, drawn, height);
        // Crop to the banner's height, a little above centre where faces and titles usually sit.
        float sourceHeight = Math.Min(image.Height, height / scale);
        var source = new RectangleF(0, (image.Height - sourceHeight) * 0.4f, image.Width, sourceHeight);
        g.InterpolationMode = scale >= 1f ? InterpolationMode.NearestNeighbor : InterpolationMode.HighQualityBicubic; // 1:1 when it fits
        g.PixelOffsetMode = PixelOffsetMode.Half;
        // Mirrored edges: otherwise the outermost pixels blend with "nothing" and leave a faint line down each side.
        using (var edges = new System.Drawing.Imaging.ImageAttributes())
        {
            edges.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(image, dest, source.X, source.Y, source.Width, source.Height, GraphicsUnit.Pixel, edges);
        }
        g.PixelOffsetMode = PixelOffsetMode.Default;
        // Round the two top corners by clearing outside their arcs (a clipped draw leaves a soft edge down the sides
        // that shows as a faint line in the fade).
        float r = 12 * K;
        using (var corners = new GraphicsPath())
        {
            corners.AddRectangle(new RectangleF(dest.X - 1, -1, r + 1, r + 1)); corners.AddRectangle(new RectangleF(dest.Right - r, -1, r + 1, r + 1));
            using var round = Theme.Round(new RectangleF(dest.X, 0, dest.Width, height + 2 * r), r);
            using var outside = new Region(corners); outside.Exclude(round);
            var mode = g.CompositingMode; g.CompositingMode = CompositingMode.SourceCopy;
            using (var clear = new SolidBrush(Color.Transparent)) g.FillRegion(clear, outside);
            g.CompositingMode = mode;
        }
        g.SmoothingMode = SmoothingMode.None; // plain rectangle fills: smoothing would leave the edge pixel columns unfaded
        if (drawn < width)
        {
            int fade = Math.Min(drawn / 5, (int)(140 * K));
            var left = new Rectangle(dest.X - 1, 0, fade + 1, height);
            var right = new Rectangle(dest.Right - fade, 0, fade + 1, height);
            using (var brush = new LinearGradientBrush(left, Theme.Background, Color.FromArgb(0, Theme.Background), 0f)) g.FillRectangle(brush, left);
            using (var brush = new LinearGradientBrush(right, Color.FromArgb(0, Theme.Background), Theme.Background, 0f)) g.FillRectangle(brush, right);
        }
        // Fade into the page from just above the poster and title down to the banner's bottom edge.
        int fadeTop = (int)(height * (SolidShare - 0.22f));
        var bottom = new Rectangle(0, fadeTop, width, height - fadeTop);
        // The brush spans a little more than the fill: GDI+ otherwise wraps the gradient onto its first row and column,
        // which shows as thin lines.
        using (var brush = new LinearGradientBrush(Rectangle.Inflate(bottom, 2, 2), Color.FromArgb(0, Theme.Background), Theme.Background, 90f)
        {
            InterpolationColors = new ColorBlend
            {
                Colors = new[] { Color.FromArgb(0, Theme.Background), Color.FromArgb(140, Theme.Background), Color.FromArgb(220, Theme.Background), Theme.Background },
                Positions = new[] { 0f, 0.4f, 0.75f, 1f }
            }
        })
            g.FillRectangle(brush, bottom);
        return rendered;
    }
    protected override void Dispose(bool disposing) { if (disposing) { images.Dispose(); rendered?.Dispose(); } base.Dispose(disposing); }
}

// The poster sits on the page (and the banner's fade): only a missing poster gets a placeholder card.
internal sealed class PosterView : BufferedPanel
{
    private readonly ArtworkCache images = new(420, 630);
    private string url = "";
    private string fallback = "";
    public string Url => url;
    public PosterView() { images.Changed += () => { if (!IsDisposed) Invalidate(); }; BackColor = Color.Transparent; }
    public void SetUrl(string value) { if (fallback.Length == 0) fallback = value; url = value; Invalidate(); }
    public void ResetUrl(string value) { fallback = value; url = value; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e); var image = images.Get(url) ?? (url == fallback ? null : images.Get(fallback));
        var g = e.Graphics; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        if (image == null)
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            var card = Rectangle.Inflate(ClientRectangle, -6, -6);
            using (var path = Theme.Round(card, 12 * DeviceDpi / 96f)) using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
            TextRenderer.DrawText(g, Text.Length>0 ? Text : "SERIES", Font, card, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            return;
        }
        float scale = Math.Min((Width-12f)/image.Width, (Height-12f)/image.Height);
        var picture = new Rectangle((int)((Width-image.Width*scale)/2), 6, (int)(image.Width*scale), (int)(image.Height*scale));
        // A slim mat and hairline frame around the poster.
        float k = DeviceDpi / 96f;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        var mat = Rectangle.Inflate(picture, (int)Math.Round(3 * k), (int)Math.Round(3 * k));
        using (var path = Theme.Round(mat, 6 * k))
        {
            using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
            g.DrawImage(image, picture);
            using var pen = new Pen(Theme.Mix(Theme.Surface, Theme.Text, 0.28f), Math.Max(1f, k)); g.DrawPath(pen, path);
        }
    }
    protected override void Dispose(bool disposing) { if (disposing) images.Dispose(); base.Dispose(disposing); }
}

