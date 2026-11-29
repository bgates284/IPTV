using System.Drawing.Drawing2D;

namespace WinFormsApp_IPTVPoC;

internal static class Theme
{
    public static readonly Color Background = ColorTranslator.FromHtml("#0F111A");
    public static readonly Color Surface = ColorTranslator.FromHtml("#181B28");
    public static readonly Color Muted = ColorTranslator.FromHtml("#8C92AC");
    public static readonly Color Accent = ColorTranslator.FromHtml("#00F2FE");
    public static GraphicsPath Round(RectangleF r, float radius = 14)
    {
        var p = new GraphicsPath();
        if (r.Width <= 0 || r.Height <= 0) return p;
        float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right-d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right-d, r.Bottom-d, d, d, 0, 90); p.AddArc(r.X, r.Bottom-d, d, d, 90, 90); p.CloseFigure(); return p;
    }
}

internal class BufferedPanel : Panel
{
    public BufferedPanel() { DoubleBuffered = true; ResizeRedraw = true; }
}

internal sealed class MetadataTable : DataGridView
{
    public MetadataTable()
    {
        Dock = DockStyle.Fill; ReadOnly = true; TabStop = true;
        AccessibleName = "Title information";
        AllowUserToAddRows = AllowUserToDeleteRows = AllowUserToResizeRows = false;
        RowHeadersVisible = false; AutoGenerateColumns = false;
        BackgroundColor = Theme.Background; BorderStyle = BorderStyle.None;
        // Header height follows the (DPI-scaled) font; a fixed height clipped "Information" / "Details" at 150%.
        EnableHeadersVisualStyles = false;
        ColumnHeadersHeightSizeMode = DataGridViewColumnHeadersHeightSizeMode.AutoSize;
        ColumnHeadersDefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Surface, ForeColor = Theme.Muted, Font = new Font("Segoe UI", 10, FontStyle.Bold) };
        DefaultCellStyle = new DataGridViewCellStyle { BackColor = Theme.Background, ForeColor = Color.White, SelectionBackColor = Color.FromArgb(28,54,67), SelectionForeColor = Color.White, WrapMode = DataGridViewTriState.True, Padding = new Padding(10), Font = new Font("Segoe UI", 10) };
        AlternatingRowsDefaultCellStyle.BackColor = Theme.Surface;
        CellBorderStyle = DataGridViewCellBorderStyle.None;
        ColumnHeadersBorderStyle = DataGridViewHeaderBorderStyle.None;
        AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells;
        Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Information", Width = 210, MinimumWidth = 100, SortMode = DataGridViewColumnSortMode.NotSortable });
        Columns.Add(new DataGridViewTextBoxColumn { HeaderText = "Details", AutoSizeMode = DataGridViewAutoSizeColumnMode.Fill, MinimumWidth = 120, SortMode = DataGridViewColumnSortMode.NotSortable });
    }
    public void ShowMessage(string message) { Rows.Clear(); Rows.Add("Status", message); ClearSelection(); }
    public void ShowMetadata(string description, string facts, string cast)
    {
        Rows.Clear();
        Rows.Add("Description", string.IsNullOrWhiteSpace(description) ? "Not available" : description);
        foreach (string line in facts.Split('\n', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            int separator = line.IndexOf(':');
            string label = separator > 0 ? line[..separator].Trim() : "Information";
            string value = separator > 0 ? line[(separator+1)..].Trim() : line;
            if (label.Equals("Internet Movie Database", StringComparison.OrdinalIgnoreCase) && facts.Contains("IMDb rating:", StringComparison.OrdinalIgnoreCase)) continue;
            if (label.Equals("IMDb rating", StringComparison.OrdinalIgnoreCase)) label = "IMDb rating — Internet Movie Database";
            Rows.Add(label, value);
        }
        Rows.Add("Cast", string.IsNullOrWhiteSpace(cast) ? "Not available" : cast);
        ClearSelection();
    }
}

internal class ModernButton : Control, IButtonControl
{
    [System.ComponentModel.DefaultValue(DialogResult.None)]
    public DialogResult DialogResult { get; set; }
    public void NotifyDefault(bool value) { Invalidate(); }
    public void PerformClick() { if (CanSelect) OnClick(EventArgs.Empty); }
    protected override void OnClick(EventArgs e)
    {
        if (DialogResult != DialogResult.None && FindForm() is Form form) form.DialogResult = DialogResult;
        base.OnClick(e);
    }
    protected override bool ProcessDialogKey(Keys keyData)
    {
        if (keyData == Keys.Enter) { PerformClick(); return true; }
        return base.ProcessDialogKey(keyData);
    }
    protected override void OnKeyDown(KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Space) { e.Handled = true; e.SuppressKeyPress = true; }
        base.OnKeyDown(e);
    }
    protected override void OnKeyUp(KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Space) { e.Handled = true; PerformClick(); }
        base.OnKeyUp(e);
    }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    private bool active;
    [System.ComponentModel.DefaultValue(false)]
    public bool Active { get => active; set { if (active != value) { active = value; Invalidate(); } } }
    private bool hover;
    private Bitmap? surface;
    private (Size Size, int Dpi, bool Active, bool Hover, bool Focus, bool Enabled, Color Background, Color HoverColor)? surfaceKey;
    protected virtual Color HoverFill => Color.FromArgb(40, 45, 63);
    public ModernButton()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        SetStyle(ControlStyles.Selectable | ControlStyles.StandardClick, true);
        SetStyle(ControlStyles.StandardDoubleClick, false);
        TabStop = true; AccessibleRole = AccessibleRole.PushButton;
        BackColor = Color.FromArgb(29,34,49); ForeColor = Color.White; Cursor = Cursors.Hand;
        Font = new Font("Segoe UI", 10); Size = new Size(140, 42);
        MouseEnter += (_, _) => { hover = true; Invalidate(); };
        MouseLeave += (_, _) => { hover = false; Invalidate(); };
    }
    // Keep the HWND rectangular: a Region would clip away partially transparent edge pixels.
    protected override void OnPaintBackground(PaintEventArgs e) => e.Graphics.Clear(Parent?.BackColor ?? Theme.Background);
    protected override void OnPaint(PaintEventArgs e)
    {
        if (Width < 2 || Height < 2) return;
        var key = (ClientSize, DeviceDpi, Active, hover, Focused && ShowFocusCues, Enabled, BackColor, HoverFill);
        if (surface == null || surfaceKey != key)
        {
            surface?.Dispose();
            Color fill = Active ? Color.FromArgb(28, 54, 67) : (hover || (Focused && ShowFocusCues)) && Enabled ? HoverFill : BackColor;
            surface = RenderSurface(ClientSize, DeviceDpi / 96f, fill);
            surfaceKey = key;
        }
        e.Graphics.DrawImageUnscaled(surface, Point.Empty);
        PaintContent(e);
    }
    protected virtual void PaintContent(PaintEventArgs e) => TextRenderer.DrawText(e.Graphics, Text, Font, ClientRectangle,
        !Enabled ? Theme.Muted : Active ? Theme.Accent : ForeColor,
        TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
    internal static Bitmap RenderSurface(Size size, float dpiScale, Color fill)
    {
        const int samples = 4;
        using var large = new Bitmap(size.Width*samples, size.Height*samples, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        using (var g = Graphics.FromImage(large))
        {
            g.Clear(Color.Transparent); g.ScaleTransform(samples, samples);
            g.SmoothingMode = SmoothingMode.HighQuality; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            float inset = Math.Max(0.75f, dpiScale*0.75f);
            using var path = Theme.Round(new RectangleF(inset, inset, size.Width-2*inset, size.Height-2*inset), 12*dpiScale);
            using var brush = new SolidBrush(fill); g.FillPath(brush,path);

        }
        // Downsample coverage only. Bicubic RGB filtering can overshoot at transparent
        // edges and create a light/dark halo that looks like an unintended outline.
        var largeData = large.LockBits(new Rectangle(0,0,large.Width,large.Height), System.Drawing.Imaging.ImageLockMode.ReadOnly, System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        byte[] pixels = new byte[largeData.Stride*large.Height]; int sourceStride=largeData.Stride;
        try { System.Runtime.InteropServices.Marshal.Copy(largeData.Scan0,pixels,0,pixels.Length); }
        finally { large.UnlockBits(largeData); }
        var result = new Bitmap(size.Width,size.Height,System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        var target = result.LockBits(new Rectangle(Point.Empty,size),System.Drawing.Imaging.ImageLockMode.WriteOnly,System.Drawing.Imaging.PixelFormat.Format32bppPArgb);
        try
        {
            byte[] output=new byte[target.Stride*size.Height];
            for(int y=0;y<size.Height;y++) for(int x=0;x<size.Width;x++)
            {
                int coverage=0;
                for(int sy=0;sy<samples;sy++) for(int sx=0;sx<samples;sx++)
                    coverage+=pixels[(y*samples+sy)*sourceStride+(x*samples+sx)*4+3];
                int alpha=(coverage+samples*samples/2)/(samples*samples), offset=y*target.Stride+x*4;
                output[offset]=(byte)((fill.B*alpha+127)/255); output[offset+1]=(byte)((fill.G*alpha+127)/255);
                output[offset+2]=(byte)((fill.R*alpha+127)/255); output[offset+3]=(byte)alpha;
            }
            System.Runtime.InteropServices.Marshal.Copy(output,0,target.Scan0,output.Length);
        }
        finally { result.UnlockBits(target); }
        return result;
    }
    internal bool ContainsRoundedPoint(Point point)
    { using var path = Theme.Round(ClientRectangle,12*DeviceDpi/96f); return path.IsVisible(point); }
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0084) // WM_NCHITTEST: preserve rounded hit testing without a jagged Region.
        {
            long coordinates = m.LParam.ToInt64();
            var point = PointToClient(new Point(unchecked((short)(coordinates & 0xffff)), unchecked((short)((coordinates >> 16) & 0xffff))));
            if (!ContainsRoundedPoint(point)) { m.Result = new IntPtr(-1); return; }
        }
        base.WndProc(ref m);
    }
    protected override void Dispose(bool disposing) { if (disposing) surface?.Dispose(); base.Dispose(disposing); }
}

internal enum WindowControlKind { Minimize, Maximize, Restore, Close }
internal sealed class WindowControlButton : ModernButton
{
    private WindowControlKind kind;
    [System.ComponentModel.DefaultValue(WindowControlKind.Minimize)]
    public WindowControlKind Kind
    {
        get => kind;
        set { kind = value; AccessibleName = value + " window"; Invalidate(); }
    }
    protected override Color HoverFill => Kind == WindowControlKind.Close ? Color.FromArgb(185, 30, 45) : base.HoverFill;
    public WindowControlButton()
    {
        Size = new Size(36, 30); Margin = new Padding(2,0,2,0);
        BackColor = Theme.Background; Font = new Font("Segoe MDL2 Assets", 8.25f, FontStyle.Regular);
        AccessibleName = "Minimize window";
    }
    protected override void PaintContent(PaintEventArgs e)
    {
        string icon = Kind switch { WindowControlKind.Minimize => "\uE921", WindowControlKind.Maximize => "\uE922", WindowControlKind.Restore => "\uE923", _ => "\uE8BB" };
        TextRenderer.DrawText(e.Graphics, icon, Font, ClientRectangle, Enabled ? Color.White : Theme.Muted,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
    }
}

// Virtual cards with lazy artwork: only visible items request thumbnails.
internal sealed class ChannelGrid : Control
{
    private List<ChannelItem> items = new();
    // Large enough for sharp portrait posters; capacity keeps memory bounded (~100 MB worst case).
    private readonly ArtworkCache artwork = new(320, 480, 160);
    private readonly RoundedScrollBar scroll = new() { Dock = DockStyle.Right };
    private bool posterMode;
    private int wheelDelta;
    private int hover = -1;
    private int selected = -1;
    private float hoverExpansion;
    private readonly System.Windows.Forms.Timer animation = new() { Interval = 16 };
    public event Action<ChannelItem>? PlayRequested;
    public event Action<ChannelItem>? FavoriteRequested;
    public ChannelGrid()
    {
        DoubleBuffered = true; BackColor = Theme.Background; TabStop = true;
        SetStyle(ControlStyles.ResizeRedraw, true);
        Controls.Add(scroll);
        scroll.ValueChanged += () => { hover = -1; Invalidate(); };
        scroll.WheelMoved += ScrollWheel;
        Resize += (_, _) => UpdateExtent();
        artwork.Changed += () => { if (!IsDisposed) Invalidate(); };
        animation.Tick += (_, _) => { hoverExpansion = Math.Min(2, hoverExpansion + 0.25f); Invalidate(); if (hoverExpansion >= 2) animation.Stop(); };
    }
    // Poster mode (Movies/Series) uses tall 2:3 artwork; otherwise cards use 16:9 artwork for channel logos.
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public bool PosterMode { get => posterMode; set { if (posterMode == value) return; posterMode = value; scroll.SetValue(0); UpdateExtent(); } }
    internal const string DefaultEmptyMessage = "Nothing here yet. Load a playlist in Settings, or adjust your filters.";
    private string emptyMessage = DefaultEmptyMessage;
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string EmptyMessage { get => emptyMessage; set { emptyMessage = value; if (items.Count == 0) Invalidate(); } }
    // Layout constants are 96-DPI units scaled to the monitor, matching the DPI-scaled fonts.
    private int S(int value) => (int)Math.Round(value * DeviceDpi / 96f);
    private int TextBlock => S(86); // title + subtitle area below the artwork
    private int MinCardWidth => S(posterMode ? 190 : 250);
    private int Columns => Math.Max(1, (ClientSize.Width-S(44)) / MinCardWidth);
    private int CardWidth => Math.Max(1, (ClientSize.Width-S(44)) / Columns);
    private int ArtHeight => Math.Max(S(60), posterMode ? (int)((CardWidth-S(28))*1.5) : (int)((CardWidth-S(28))*9/16.0));
    private int CardHeight => ArtHeight + TextBlock;
    private int RowHeight => CardHeight + S(16);
    public void SetItems(IEnumerable<ChannelItem> source)
    { items = source.ToList(); selected = -1; hover = -1; scroll.SetValue(0); UpdateExtent(); }
    private void UpdateExtent() { scroll.Configure(((items.Count+Columns-1)/Columns)*RowHeight+S(12), ClientSize.Height); Invalidate(); }
    protected override void Dispose(bool disposing) { if (disposing) { animation.Dispose(); artwork.Dispose(); } base.Dispose(disposing); }
    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        if (e is HandledMouseEventArgs handled) handled.Handled = true;
        ScrollWheel(e.Delta);
    }
    private void ScrollWheel(int delta)
    {
        wheelDelta += delta;
        int steps = wheelDelta / SystemInformation.MouseWheelScrollDelta;
        wheelDelta %= SystemInformation.MouseWheelScrollDelta;
        int distance = SystemInformation.MouseWheelScrollLines < 0 ? ClientSize.Height : SystemInformation.MouseWheelScrollLines * 40;
        scroll.SetValue(scroll.Value - steps * distance);
    }
    private int Hit(Point p)
    {
        int x = p.X-S(12); int y = p.Y+scroll.Value-S(6);
        if (p.X >= ClientSize.Width-scroll.Width || x < 0 || y < 0 || x / CardWidth >= Columns) return -1;
        int i = y/RowHeight*Columns+x/CardWidth; return i < items.Count ? i : -1;
    }
    protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); int i = Hit(e.Location); if (hover != i) { hover = i; hoverExpansion = 0; if (i >= 0) animation.Start(); else animation.Stop(); Cursor = i >= 0 ? Cursors.Hand : Cursors.Default; Invalidate(); } }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = -1; Invalidate(); }
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e); Focus(); selected = Hit(e.Location); Invalidate();
        if (selected < 0) return;
        if (e.Button == MouseButtons.Right) FavoriteRequested?.Invoke(items[selected]);
        else if (e.Button == MouseButtons.Left) PlayRequested?.Invoke(items[selected]);
    }
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.PageUp or Keys.PageDown or Keys.Home or Keys.End || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e); if (items.Count == 0) return;
        int delta = e.KeyCode switch { Keys.Right => 1, Keys.Left => -1, Keys.Down => Columns, Keys.Up => -Columns, _ => 0 };
        if (delta != 0) { selected = Math.Clamp(selected < 0 ? 0 : selected+delta, 0, items.Count-1); int rowTop = selected/Columns*RowHeight;
            if (rowTop < scroll.Value) scroll.SetValue(rowTop);
            else if (rowTop+RowHeight > scroll.Value+ClientSize.Height) scroll.SetValue(rowTop+RowHeight-ClientSize.Height); Invalidate(); e.Handled = true; }
        if (e.KeyCode is Keys.PageUp or Keys.PageDown or Keys.Home or Keys.End)
        {
            scroll.SetValue(e.KeyCode switch { Keys.Home => 0, Keys.End => int.MaxValue, Keys.PageUp => scroll.Value-ClientSize.Height, _ => scroll.Value+ClientSize.Height });
            e.Handled = true;
        }
        if (selected >= 0 && e.KeyCode == Keys.Enter) PlayRequested?.Invoke(items[selected]);
        if (selected >= 0 && e.KeyCode == Keys.F) FavoriteRequested?.Invoke(items[selected]);
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e); var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        if (items.Count == 0) { TextRenderer.DrawText(g, emptyMessage, Font, Rectangle.Inflate(ClientRectangle, -24, 0), Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak); return; }
        int rowHeight = RowHeight, cardHeight = CardHeight, artHeight = ArtHeight, columns = Columns, cardWidth = CardWidth;
        int first = Math.Max(0, scroll.Value/rowHeight*columns);
        int last = Math.Min(items.Count, first+(ClientSize.Height/rowHeight+2)*columns);
        using var titleFont = new Font("Segoe UI", 13, FontStyle.Bold);
        using var subtitleFont = new Font("Segoe UI", 10.5f);
        using var badgeFont = new Font("Segoe UI", 9, FontStyle.Bold);
        using var artFont = new Font("Segoe UI", posterMode ? 36 : 28, FontStyle.Bold);
        for (int i = first; i < last; i++)
        {
            var c = items[i]; var r = new Rectangle(S(12)+i%columns*cardWidth, S(6)+i/columns*rowHeight-scroll.Value, cardWidth-S(12), cardHeight);
            if (i == hover) r.Inflate((int)hoverExpansion, (int)hoverExpansion);
            using var path = Theme.Round(r); using var bg = new SolidBrush(Theme.Surface); g.FillPath(bg, path);
            var art = new Rectangle(r.X+S(8), r.Y+S(8), r.Width-S(16), artHeight);
            int hue = (int)((uint)StringComparer.Ordinal.GetHashCode(c.Group)%65);
            using var gradient = new LinearGradientBrush(art, Color.FromArgb(28, 48+hue, 70+hue), Color.FromArgb(25, 29, 47), 25f);
            using var artPath = Theme.Round(art, 9); g.FillPath(gradient, artPath);
            string initials = string.Concat(c.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(w => w[0]));
            var image = artwork.Get(c.ArtworkUrl);
            if (image == null)
                TextRenderer.DrawText(g, initials, artFont, art, Color.FromArgb(195, 231, 239), TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            else
            {
                float scale = Math.Min((art.Width-12f)/image.Width, (art.Height-10f)/image.Height);
                int width = Math.Max(1, (int)(image.Width*scale)), height = Math.Max(1, (int)(image.Height*scale));
                var state = g.Save(); g.SetClip(artPath);
                g.DrawImage(image, new Rectangle(art.X+(art.Width-width)/2, art.Y+(art.Height-height)/2, width, height));
                g.Restore(state);
            }
            string badge = c.Favorite ? "★" : c.Episodes.Count > 0 ? "SERIES" : c.Kind == "Live TV" ? "LIVE" : "VOD";
            var badgeBox = new Rectangle(art.Right-S(70), art.Y+S(6), S(64), S(24));
            using (var badgePath = Theme.Round(badgeBox, 7)) using (var badgeFill = new SolidBrush(Color.FromArgb(170, 15, 17, 26))) g.FillPath(badgeFill, badgePath);
            TextRenderer.DrawText(g, badge, c.Favorite ? titleFont : badgeFont, badgeBox, Theme.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
            if (c.Progress > 0)
            {
                var track = new Rectangle(art.X+S(8), art.Bottom-S(12), art.Width-S(16), S(5));
                using var trackPath = Theme.Round(track, 2.5f); using var trackFill = new SolidBrush(Color.FromArgb(200, 15, 17, 26)); g.FillPath(trackFill, trackPath);
                var done = track with { Width = Math.Max(S(5), (int)(track.Width*Math.Clamp(c.Progress, 0, 1))) };
                using var donePath = Theme.Round(done, 2.5f); using var doneFill = new SolidBrush(Theme.Accent); g.FillPath(doneFill, donePath);
            }
            TextRenderer.DrawText(g, c.CardTitle, titleFont, new Rectangle(r.X+S(12), art.Bottom+S(10), r.Width-S(24), S(32)), Color.White, TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            TextRenderer.DrawText(g, c.CardSubtitle, subtitleFont, new Rectangle(r.X+S(12), art.Bottom+S(44), r.Width-S(24), S(26)), c.ResumeSummary.StartsWith("Resume") ? Theme.Accent : Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            if (i == hover || i == selected) { using var border = new Pen(Theme.Accent, 1.5f); g.DrawPath(border, path); }
        }
    }
}


internal sealed class CategoryPicker : ModernButton
{
    private readonly RoundedCategoryMenu menu = new();
    private readonly ListBox options = new()
    {
        BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Color.White,
        DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = 38, IntegralHeight = false,
        Font = new Font("Segoe UI", 10), Dock = DockStyle.Fill
    };
    private string selectedCategory = "All categories";
    public event Action? SelectionChanged;
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string SelectedCategory => selectedCategory;
    public CategoryPicker()
    {
        Width = 218; Height = 44; AccessibleName = "Filter by category";
        Text = "All categories  ▾";
        var container = new BufferedPanel { BackColor = Theme.Surface, Padding = new Padding(8), Size = new Size(260, 300) };
        container.Controls.Add(options);
        var host = new ToolStripControlHost(container) { AutoSize = false, Size = container.Size, Margin = Padding.Empty, Padding = Padding.Empty };
        menu.Items.Add(host);
        options.DrawItem += (_, e) =>
        {
            if (e.Index < 0) return;
            using var rowBackground = new SolidBrush(Theme.Surface);
            e.Graphics.FillRectangle(rowBackground, e.Bounds);
            bool selected = (e.State & DrawItemState.Selected) != 0;
            var row = Rectangle.Inflate(e.Bounds, -2, -2);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using var path = Theme.Round(row, 8);
            using var fill = new SolidBrush(selected ? Color.FromArgb(28, 54, 67) : Theme.Surface);
            e.Graphics.FillPath(fill, path);
            TextRenderer.DrawText(e.Graphics, options.Items[e.Index].ToString(), options.Font, Rectangle.Inflate(row, -10, 0), selected ? Theme.Accent : Color.White, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis);
        };
        void Choose()
        {
            if (options.SelectedItem is not string value) return;
            selectedCategory = value; Text = value + "  ▾";
            menu.Close(); Focus(); SelectionChanged?.Invoke();
        }
        options.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left && options.IndexFromPoint(e.Location) >= 0) Choose(); };
        options.KeyDown += (_, e) => { if (e.KeyCode == Keys.Enter) { Choose(); e.SuppressKeyPress = true; } else if (e.KeyCode == Keys.Escape) { menu.Close(); Focus(); e.SuppressKeyPress = true; } };
        Click += (_, _) =>
        {
            if (menu.Visible) { menu.Close(); return; }
            int height = Math.Min(320, options.Items.Count * options.ItemHeight + 16);
            container.Size = host.Size = new Size(Math.Max(Width, 260), height);
            menu.Size = new Size(host.Width, height);
            options.SelectedItem = selectedCategory;
            menu.Show(this, new Point(0, Height + 6)); options.Focus();
        };
    }
    public void SelectChoice(string choice)
    {
        if (!options.Items.Cast<string>().Contains(choice)) return;
        selectedCategory = choice; Text = choice + "  ▾";
    }
    public void SetCategories(IEnumerable<string> categories) => SetChoices(categories.OrderBy(x => x, StringComparer.OrdinalIgnoreCase), "All categories");
    public void SetChoices(IEnumerable<string> choices, string firstChoice)
    {
        var values = new[] { firstChoice }.Concat(choices.Distinct(StringComparer.OrdinalIgnoreCase)).ToArray();
        if (!options.Items.Cast<string>().SequenceEqual(values))
        { options.BeginUpdate(); options.Items.Clear(); options.Items.AddRange(values); options.EndUpdate(); }
        selectedCategory = values.FirstOrDefault(x => x.Equals(selectedCategory, StringComparison.OrdinalIgnoreCase)) ?? values[0];
        Text = selectedCategory + "  ▾";
    }
    protected override void Dispose(bool disposing) { if (disposing) menu.Dispose(); base.Dispose(disposing); }
}

internal sealed class RoundedCategoryMenu : ToolStripDropDown
{
    public RoundedCategoryMenu()
    {
        AutoSize = false; Padding = Padding.Empty; Margin = Padding.Empty;
        BackColor = Theme.Surface; DropShadowEnabled = true;
    }
    protected override void OnSizeChanged(EventArgs e)
    {
        base.OnSizeChanged(e);
        if (Width < 24 || Height < 24) return;
        using var path = Theme.Round(new Rectangle(0, 0, Width, Height), 12);
        var old = Region; Region = new Region(path); old?.Dispose();
    }
}

// A slim, painted scrollbar; the native gray arrow buttons and square thumb are omitted.
internal sealed class RoundedScrollBar : Control
{
    private int maximum;
    private int viewport;
    private int content;
    private int value;
    private int dragOffset;
    private bool dragging;
    private bool hover;
    public event Action? ValueChanged;
    public event Action<int>? WheelMoved;
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public int Value => value;
    private Rectangle Track => new(Width / 2 - 3, 8, 6, Math.Max(1, Height - 16));
    private Rectangle Thumb
    {
        get
        {
            var track = Track;
            int height = Math.Min(track.Height, Math.Max(36, (int)(track.Height * (double)viewport / Math.Max(1, content))));
            int y = track.Y + (int)((track.Height-height) * (double)value / Math.Max(1, maximum));
            int width = hover || dragging ? 10 : 8;
            return new Rectangle((Width-width)/2, y, width, height);
        }
    }
    public RoundedScrollBar()
    {
        Width = 20; BackColor = Theme.Background; Cursor = Cursors.Hand; TabStop = false;
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        MouseEnter += (_, _) => { hover = true; Invalidate(); };
        MouseLeave += (_, _) => { hover = false; Invalidate(); };
        MouseCaptureChanged += (_, _) => { if (!Capture) { dragging = false; Invalidate(); } };
    }
    public void Configure(int contentHeight, int viewportHeight)
    {
        content = Math.Max(0, contentHeight); viewport = Math.Max(0, viewportHeight);
        maximum = Math.Max(0, content-viewport); Visible = maximum > 0;
        SetValue(value); Invalidate();
    }
    public void SetValue(int next)
    {
        int clamped = Math.Clamp(next, 0, maximum);
        if (value == clamped) return;
        value = clamped; Invalidate(); ValueChanged?.Invoke();
    }
    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        if (Thumb.Contains(e.Location)) { dragging = true; dragOffset = e.Y-Thumb.Y; Capture = true; Invalidate(); }
        else SetValue(value + (e.Y < Thumb.Top ? -viewport : viewport));
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (!dragging) return;
        int travel = Track.Height-Thumb.Height;
        if (travel > 0) SetValue((int)(Math.Clamp((e.Y-dragOffset-Track.Y)/(double)travel, 0, 1)*maximum));
    }
    protected override void OnMouseUp(MouseEventArgs e)
    {
        base.OnMouseUp(e);
        if (e.Button == MouseButtons.Left) { dragging = false; Capture = false; Invalidate(); }
    }
    protected override void OnMouseWheel(MouseEventArgs e)
    {
        if (e is HandledMouseEventArgs handled) handled.Handled = true;
        WheelMoved?.Invoke(e.Delta);
        base.OnMouseWheel(e);
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e); e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var track = Theme.Round(Track, 3);
        using var trackBrush = new SolidBrush(Color.FromArgb(27, 32, 47));
        e.Graphics.FillPath(trackBrush, track);
        using var thumb = Theme.Round(Thumb, 5);
        using var thumbBrush = new SolidBrush(hover || dragging ? Theme.Accent : Color.FromArgb(58, 133, 148));
        e.Graphics.FillPath(thumbBrush, thumb);
    }
}

internal sealed class RoundedInputPanel : BufferedPanel
{
    public RoundedInputPanel() { Padding = new Padding(12, 10, 12, 8); Height = 44; }
    protected override void OnPaintBackground(PaintEventArgs e) => e.Graphics.Clear(Parent?.BackColor ?? Theme.Background);
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var path = Theme.Round(new Rectangle(1, 1, Width-3, Height-3), 10);
        using var fill = new SolidBrush(Color.FromArgb(17, 21, 33));
        using var border = new Pen(Color.FromArgb(51, 59, 82));
        e.Graphics.FillPath(fill,path); e.Graphics.DrawPath(border,path);
    }
}
