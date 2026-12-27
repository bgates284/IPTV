using System.Drawing.Drawing2D;

namespace STREAM;

// Shown in place of the picture while a film or episode is paused: the poster over a blurred copy of itself, the
// title, season and episode, how far in it is and, when there is one, a button for the next episode. A click elsewhere resumes.
internal sealed class PauseOverlay : BufferedPanel
{
    private readonly ArtworkCache images = new(420, 630, 8, 8 * 1024 * 1024);
    private IReadOnlyList<string> posterUrls = Array.Empty<string>();
    private string posterUrl = ""; // the one being shown
    private string title = "", episodeLine = "", episodeTitle = "";
    private long positionMs, durationMs;
    private string nextText = "";
    private Rectangle nextBounds;
    private bool nextHot, nextPicked;
    /// <summary>Whether there is a next episode to go to.</summary>
    public bool HasNext => nextText.Length > 0;
    /// <summary>Chosen with a controller: Ⓐ then goes to the next episode instead of resuming.</summary>
    [System.ComponentModel.DefaultValue(false)]
    public bool NextPicked { get => nextPicked; set { value &= HasNext; if (nextPicked != value) { nextPicked = value; Invalidate(); } } }
    public bool IsNextAt(Point p) => HasNext && nextBounds.Contains(p);
    private Bitmap? backdrop;
    private (string Url, Bitmap Image, Size Size, int Theme)? backdropKey;

    public PauseOverlay()
    {
        Dock = DockStyle.Fill; Visible = false; BackColor = Theme.Background; Cursor = Cursors.Hand;
        images.Changed += () => { if (!IsDisposed) Invalidate(); };
    }

    /// <summary>The artwork known for the item, best first; the first that loads is shown. preload fetches it ahead of a pause.</summary>
    public void SetPosters(IReadOnlyList<string> urls, bool preload = false)
    {
        if (!posterUrls.SequenceEqual(urls)) { posterUrls = urls; Invalidate(); }
        if (preload) foreach (string url in urls) images.Get(url);
    }
    private Bitmap? Poster()
    {
        // Every address is asked for, so a later one is ready if an earlier one turns out to be missing.
        Bitmap? first = null;
        foreach (string url in posterUrls) if (images.Get(url) is { } image && first == null) { first = image; posterUrl = url; }
        return first;
    }
    /// <summary>What to show for the paused item (its artwork is given to <see cref="SetPosters"/>).</summary>
    public void ShowItem(ChannelItem item, long position, long duration, ChannelItem? next = null)
    {
        nextText = next == null ? "" : next.SeasonNumber.HasValue && next.EpisodeNumber.HasValue ? $"▶▶   Next episode   ·   S{next.SeasonNumber} E{next.EpisodeNumber}" : "▶▶   Next episode";
        nextHot = nextPicked = false; nextBounds = Rectangle.Empty;
        images.RetryFailed(); positionMs = position; durationMs = duration;
        if (item.Kind == "Series")
        {
            title = item.SeriesTitle.Length > 0 ? item.SeriesTitle : item.Name;
            episodeLine = item.SeasonNumber.HasValue || item.EpisodeNumber.HasValue
                ? string.Join("   ·   ", new[] { item.SeasonNumber is int s ? (s == 0 ? "Specials" : $"Season {s}") : "", item.EpisodeNumber is int e ? $"Episode {e}" : "" }.Where(t => t.Length > 0))
                : "";
            episodeTitle = item.EpisodeTitle;
        }
        else
        {
            var (name, year) = MovieCatalog.Lookup(item.Name);
            title = name.Length > 0 ? name : item.Name; episodeLine = year; episodeTitle = "";
        }
        Invalidate();
    }
    public void SetPosition(long position, long duration) { if (position == positionMs && duration == durationMs) return; positionMs = position; durationMs = duration; Invalidate(); }

    protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); SetHot(IsNextAt(e.Location)); }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); SetHot(false); }
    private void SetHot(bool hot) { if (nextHot != hot) { nextHot = hot; Invalidate(nextBounds); } }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; float k = DeviceDpi / 96f;
        int w = ClientSize.Width, h = ClientSize.Height;
        if (w <= 0 || h <= 0) return;
        var poster = Poster();

        // Backdrop: the poster blurred across the whole area, darkened so the text stays readable.
        if (poster != null && Backdrop(poster, new Size(w, h)) is Bitmap blurred) g.DrawImageUnscaled(blurred, 0, 0);
        using (var shade = new LinearGradientBrush(new Rectangle(0, 0, w, h), Color.FromArgb(poster == null ? 255 : 170, Theme.Background), Color.FromArgb(poster == null ? 255 : 235, Theme.Background), 0f))
            g.FillRectangle(shade, 0, 0, w, h);

        g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        // Scale everything to the area, so it looks the same in a small window and full screen.
        float fs = Math.Clamp(Math.Min(w / k / 1100f, h / k / 640f), 0.55f, 1.6f), s = fs * k; // fs for fonts (points), s for pixels
        // Without artwork (still loading, or none anywhere) a card with the title's initials keeps its place.
        float aspect = poster == null ? 2 / 3f : poster.Width / (float)Math.Max(1, poster.Height);
        int posterH = (int)Math.Min(h * 0.62f, 440 * s), posterW = (int)(posterH * aspect);
        if (posterW > w * 0.42f) { posterW = (int)(w * 0.42f); posterH = (int)(posterW / aspect); } // wide artwork
        int gap = (int)(44 * s);
        int textW = (int)Math.Min(620 * s, w * 0.9f - posterW - gap);
        bool stacked = textW < 220 * s; // very narrow: text under a smaller poster
        if (stacked) { posterH = (int)(h * 0.38f); posterW = (int)(posterH * aspect); if (posterW > w * 0.86f) { posterW = (int)(w * 0.86f); posterH = (int)(posterW / aspect); } gap = 0; textW = (int)(w * 0.86f); }

        using var label = new Font("Segoe UI Semibold", 10f * fs, FontStyle.Bold, GraphicsUnit.Point);
        using var titleFont = new Font("Segoe UI Semibold", 28f * fs, FontStyle.Bold, GraphicsUnit.Point);
        using var lineFont = new Font("Segoe UI", 15f * fs, GraphicsUnit.Point);
        using var smallFont = new Font("Segoe UI", 11f * fs, GraphicsUnit.Point);
        // Measured for this screen: Font.Height goes by the main display's scaling and clipped the text on others.
        int LineHeight(Font f) => TextRenderer.MeasureText(g, "Ag", f).Height;
        var flags = TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        int titleH = Math.Min(TextRenderer.MeasureText(g, title, titleFont, new Size(textW, int.MaxValue), flags).Height, (int)(LineHeight(titleFont) * 2.2f));
        int lineH = episodeLine.Length > 0 ? LineHeight(lineFont) + (int)(4 * s) : 0;
        int epH = episodeTitle.Length > 0 ? LineHeight(smallFont) + (int)(2 * s) : 0;
        int barBlock = (int)(46 * s), hintH = LineHeight(smallFont);
        int nextH = HasNext ? LineHeight(smallFont) + (int)(18 * s) : 0, nextBlock = HasNext ? nextH + (int)(16 * s) : 0;
        int textH = LineHeight(label) + (int)(10 * s) + titleH + (int)(8 * s) + lineH + epH + barBlock + nextBlock + hintH;

        int blockW = stacked ? textW : posterW + gap + textW, blockH = stacked ? posterH + (int)(20 * s) + textH : Math.Max(posterH, textH);
        int x0 = (w - blockW) / 2, y0 = (h - blockH) / 2;
        {
            var art = stacked ? new Rectangle((w - posterW) / 2, y0, posterW, posterH) : new Rectangle(x0, y0 + (blockH - posterH) / 2, posterW, posterH);
            // A soft shadow, then the poster with rounded corners and a hairline frame.
            for (int i = 4; i >= 1; i--)
                using (var shadow = Theme.Round(Rectangle.Inflate(new Rectangle(art.X, art.Y + (int)(6 * s), art.Width, art.Height), (int)(i * 4 * s), (int)(i * 4 * s)), 18 * s))
                using (var fill = new SolidBrush(Color.FromArgb(18, 0, 0, 0))) g.FillPath(fill, shadow);
            using var path = Theme.Round(art, 12 * s);
            if (poster != null) { var clip = g.Clip; g.SetClip(path); g.DrawImage(poster, art); g.Clip = clip; }
            else
            {
                using var fill = new LinearGradientBrush(art, Theme.Raised, Theme.ArtEnd, 60f); g.FillPath(fill, path);
                using var initialsFont = new Font("Segoe UI Semibold", 44f * fs, FontStyle.Bold, GraphicsUnit.Point);
                string initials = string.Concat(title.Split(' ', StringSplitOptions.RemoveEmptyEntries).Where(t => char.IsLetterOrDigit(t[0])).Take(2).Select(t => char.ToUpperInvariant(t[0])));
                TextRenderer.DrawText(g, initials, initialsFont, art, Theme.Initials, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
            }
            using var pen = new Pen(Color.FromArgb(60, Theme.Text), Math.Max(1f, k)); g.DrawPath(pen, path);
        }
        int tx = stacked ? (w - textW) / 2 : x0 + posterW + gap;
        int ty = stacked ? y0 + posterH + (int)(20 * s) : y0 + (blockH - textH) / 2;

        // "❚❚ PAUSED" in a small accent pill.
        string paused = "❚❚  PAUSED";
        var pill = new Size(TextRenderer.MeasureText(g, paused, label).Width + (int)(18 * s), LineHeight(label) + (int)(8 * s));
        using (var pillPath = Theme.Round(new Rectangle(tx, ty, pill.Width, pill.Height), pill.Height / 2f))
        using (var pillFill = new SolidBrush(Color.FromArgb(48, Theme.Accent)))
        { g.FillPath(pillFill, pillPath); }
        TextRenderer.DrawText(g, paused, label, new Rectangle(tx, ty, pill.Width, pill.Height), Theme.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        ty += pill.Height + (int)(10 * s);

        TextRenderer.DrawText(g, title, titleFont, new Rectangle(tx, ty, textW, titleH), Theme.Text, flags);
        ty += titleH + (int)(8 * s);
        if (lineH > 0) { TextRenderer.DrawText(g, episodeLine, lineFont, new Rectangle(tx, ty, textW, LineHeight(lineFont)), Theme.Mix(Theme.Text, Theme.Accent, 0.35f), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix); ty += lineH; }
        if (epH > 0) { TextRenderer.DrawText(g, episodeTitle, smallFont, new Rectangle(tx, ty, textW, LineHeight(smallFont)), Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix); ty += epH; }

        // How far in: a slim bar with the time either side.
        ty += (int)(14 * s);
        if (durationMs > 0)
        {
            int barW = (int)Math.Min(textW, 420 * s), barH = Math.Max(3, (int)(5 * s));
            var track = new Rectangle(tx, ty, barW, barH);
            using (var trackPath = Theme.Round(track, barH / 2f)) using (var trackFill = new SolidBrush(Color.FromArgb(70, Theme.Text))) g.FillPath(trackFill, trackPath);
            int done = (int)(barW * Math.Clamp(positionMs / (double)durationMs, 0, 1));
            if (done >= barH) using (var donePath = Theme.Round(new Rectangle(tx, ty, done, barH), barH / 2f)) using (var doneFill = new SolidBrush(Theme.Accent)) g.FillPath(doneFill, donePath);
            string times = $"{WatchHistory.FormatTime(positionMs)}  /  {WatchHistory.FormatTime(durationMs)}   ·   {WatchHistory.FormatTime(durationMs - positionMs)} left";
            TextRenderer.DrawText(g, times, smallFont, new Rectangle(tx, ty + barH + (int)(6 * s), textW, LineHeight(smallFont)), Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        }
        ty += barBlock - (int)(14 * s) + (int)(8 * s);
        if (HasNext)
        {
            int nextW = Math.Min(textW, TextRenderer.MeasureText(g, nextText, smallFont).Width + (int)(32 * s));
            nextBounds = new Rectangle(tx, ty + (int)(4 * s), nextW, nextH);
            bool lit = nextHot || nextPicked;
            using (var path = Theme.Round(nextBounds, 10 * s))
            {
                using (var fill = new SolidBrush(lit ? Theme.Accent : Color.FromArgb(48, Theme.Accent))) g.FillPath(fill, path);
                using var edge = new Pen(Theme.Accent, Math.Max(1f, k)); g.DrawPath(edge, path);
            }
            var ink = !lit ? Theme.Text : Theme.Accent.GetBrightness() > 0.45f ? Color.FromArgb(16, 18, 26) : Color.White;
            TextRenderer.DrawText(g, nextText, smallFont, nextBounds, ink, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
            ty += nextBlock;
        }
        TextRenderer.DrawText(g, "Space or click to resume", smallFont, new Rectangle(tx, ty, textW, LineHeight(smallFont)), Color.FromArgb(170, Theme.Muted), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
    }

    // A cheap blur: the poster drawn tiny, then stretched across the area with smooth interpolation.
    private Bitmap? Backdrop(Bitmap poster, Size size)
    {
        var key = (posterUrl, poster, size, Theme.Version);
        if (backdrop != null && backdropKey == key) return backdrop;
        backdrop?.Dispose(); backdrop = null; backdropKey = key;
        using var tiny = new Bitmap(18, Math.Max(1, 18 * poster.Height / Math.Max(1, poster.Width)));
        using (var g = Graphics.FromImage(tiny)) { g.InterpolationMode = InterpolationMode.HighQualityBilinear; g.DrawImage(poster, 0, 0, tiny.Width, tiny.Height); }
        backdrop = new Bitmap(size.Width, size.Height);
        using (var g = Graphics.FromImage(backdrop))
        {
            g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.Half;
            // Cover the area, cropping the poster's middle.
            float scale = Math.Max(size.Width / (float)tiny.Width, size.Height / (float)tiny.Height);
            float dw = tiny.Width * scale, dh = tiny.Height * scale;
            using var attributes = new System.Drawing.Imaging.ImageAttributes(); attributes.SetWrapMode(WrapMode.TileFlipXY);
            g.DrawImage(tiny, new Rectangle((int)((size.Width - dw) / 2), (int)((size.Height - dh) / 2), (int)dw, (int)dh), 0, 0, tiny.Width, tiny.Height, GraphicsUnit.Pixel, attributes);
        }
        return backdrop;
    }
    protected override void OnResize(EventArgs e) { base.OnResize(e); Invalidate(); }
    protected override void Dispose(bool disposing) { if (disposing) { images.Dispose(); backdrop?.Dispose(); } base.Dispose(disposing); }
}
