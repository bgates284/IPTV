using System.Drawing.Drawing2D;

namespace STREAM;

// Shown in place of the picture while a film or episode is paused: the poster over a blurred copy of itself, the
// title, season and episode, and how far in it is. A click resumes.
internal sealed class PauseOverlay : BufferedPanel
{
    private readonly ArtworkCache images = new(420, 630, 8, 8 * 1024 * 1024);
    private string posterUrl = "";
    private string title = "", episodeLine = "", episodeTitle = "";
    private long positionMs, durationMs;
    private Bitmap? backdrop;
    private (string Url, Bitmap Image, Size Size, int Theme)? backdropKey;

    public PauseOverlay()
    {
        Dock = DockStyle.Fill; Visible = false; BackColor = Theme.Background; Cursor = Cursors.Hand;
        images.Changed += () => { if (!IsDisposed) Invalidate(); };
    }

    /// <summary>What to show for the paused item; poster is the best artwork known for it (may be empty).</summary>
    public void ShowItem(ChannelItem item, string poster, long position, long duration)
    {
        posterUrl = poster; positionMs = position; durationMs = duration;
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

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; float k = DeviceDpi / 96f;
        int w = ClientSize.Width, h = ClientSize.Height;
        if (w <= 0 || h <= 0) return;
        var poster = images.Get(posterUrl);

        // Backdrop: the poster blurred across the whole area, darkened so the text stays readable.
        if (poster != null && Backdrop(poster, new Size(w, h)) is Bitmap blurred) g.DrawImageUnscaled(blurred, 0, 0);
        using (var shade = new LinearGradientBrush(new Rectangle(0, 0, w, h), Color.FromArgb(poster == null ? 255 : 170, Theme.Background), Color.FromArgb(poster == null ? 255 : 235, Theme.Background), 0f))
            g.FillRectangle(shade, 0, 0, w, h);

        g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        // Scale everything to the area, so it looks the same in a small window and full screen.
        float fs = Math.Clamp(Math.Min(w / k / 1100f, h / k / 640f), 0.55f, 1.6f), s = fs * k; // fs for fonts (points), s for pixels
        int posterH = poster == null ? 0 : (int)Math.Min(h * 0.62f, 440 * s);
        int posterW = poster == null ? 0 : (int)(posterH * poster.Width / (float)Math.Max(1, poster.Height));
        int gap = poster == null ? 0 : (int)(44 * s);
        int textW = (int)Math.Min(620 * s, w * 0.9f - posterW - gap);
        bool stacked = textW < 220 * s && poster != null; // very narrow: text under a smaller poster
        if (stacked) { posterH = (int)(h * 0.38f); posterW = (int)(posterH * poster!.Width / (float)Math.Max(1, poster.Height)); gap = 0; textW = (int)(w * 0.86f); }

        using var label = new Font("Segoe UI Semibold", 10f * fs, FontStyle.Bold, GraphicsUnit.Point);
        using var titleFont = new Font("Segoe UI Semibold", 28f * fs, FontStyle.Bold, GraphicsUnit.Point);
        using var lineFont = new Font("Segoe UI", 15f * fs, GraphicsUnit.Point);
        using var smallFont = new Font("Segoe UI", 11f * fs, GraphicsUnit.Point);
        var flags = TextFormatFlags.WordBreak | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        int titleH = Math.Min(TextRenderer.MeasureText(title, titleFont, new Size(textW, int.MaxValue), flags).Height, (int)(titleFont.Height * 2.2f));
        int lineH = episodeLine.Length > 0 ? lineFont.Height + (int)(4 * s) : 0;
        int epH = episodeTitle.Length > 0 ? smallFont.Height + (int)(2 * s) : 0;
        int barBlock = (int)(46 * s), hintH = smallFont.Height;
        int textH = label.Height + (int)(10 * s) + titleH + (int)(8 * s) + lineH + epH + barBlock + hintH;

        int blockW = stacked ? textW : posterW + gap + textW, blockH = stacked ? posterH + (int)(20 * s) + textH : Math.Max(posterH, textH);
        int x0 = (w - blockW) / 2, y0 = (h - blockH) / 2;
        if (poster != null)
        {
            var art = stacked ? new Rectangle((w - posterW) / 2, y0, posterW, posterH) : new Rectangle(x0, y0 + (blockH - posterH) / 2, posterW, posterH);
            // A soft shadow, then the poster with rounded corners and a hairline frame.
            for (int i = 4; i >= 1; i--)
                using (var shadow = Theme.Round(Rectangle.Inflate(new Rectangle(art.X, art.Y + (int)(6 * s), art.Width, art.Height), (int)(i * 4 * s), (int)(i * 4 * s)), 18 * s))
                using (var fill = new SolidBrush(Color.FromArgb(18, 0, 0, 0))) g.FillPath(fill, shadow);
            using var path = Theme.Round(art, 12 * s);
            var clip = g.Clip; g.SetClip(path); g.DrawImage(poster, art); g.Clip = clip;
            using var pen = new Pen(Color.FromArgb(60, Theme.Text), Math.Max(1f, k)); g.DrawPath(pen, path);
        }
        int tx = stacked ? (w - textW) / 2 : x0 + posterW + gap;
        int ty = stacked ? y0 + posterH + (int)(20 * s) : y0 + (blockH - textH) / 2;

        // "❚❚ PAUSED" in a small accent pill.
        string paused = "❚❚  PAUSED";
        var pill = new Size(TextRenderer.MeasureText(paused, label).Width + (int)(18 * s), label.Height + (int)(8 * s));
        using (var pillPath = Theme.Round(new Rectangle(tx, ty, pill.Width, pill.Height), pill.Height / 2f))
        using (var pillFill = new SolidBrush(Color.FromArgb(48, Theme.Accent)))
        { g.FillPath(pillFill, pillPath); }
        TextRenderer.DrawText(g, paused, label, new Rectangle(tx, ty, pill.Width, pill.Height), Theme.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        ty += pill.Height + (int)(10 * s);

        TextRenderer.DrawText(g, title, titleFont, new Rectangle(tx, ty, textW, titleH), Theme.Text, flags);
        ty += titleH + (int)(8 * s);
        if (lineH > 0) { TextRenderer.DrawText(g, episodeLine, lineFont, new Rectangle(tx, ty, textW, lineFont.Height), Theme.Mix(Theme.Text, Theme.Accent, 0.35f), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix); ty += lineH; }
        if (epH > 0) { TextRenderer.DrawText(g, episodeTitle, smallFont, new Rectangle(tx, ty, textW, smallFont.Height), Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix); ty += epH; }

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
            TextRenderer.DrawText(g, times, smallFont, new Rectangle(tx, ty + barH + (int)(6 * s), textW, smallFont.Height), Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        }
        ty += barBlock - (int)(14 * s) + (int)(8 * s);
        TextRenderer.DrawText(g, "Space or click to resume", smallFont, new Rectangle(tx, ty, textW, smallFont.Height), Color.FromArgb(170, Theme.Muted), TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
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
