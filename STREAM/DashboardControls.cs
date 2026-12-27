using System.Drawing.Drawing2D;

namespace STREAM;

internal class BufferedPanel : Panel
{
    public BufferedPanel() { DoubleBuffered = true; ResizeRedraw = true; }
}

// Shown in place of the video surface while a radio station plays: logo, name, country and genres.
internal sealed class RadioArtView : Control
{
    private readonly ArtworkCache logos = new(360, 360, 32);
    private string logo = "", title = "", line = "";
    private readonly Font titleFont = new("Segoe UI", 20, FontStyle.Bold), lineFont = new("Segoe UI", 10.5f), initialsFont = new("Segoe UI", 44, FontStyle.Bold);
    public RadioArtView()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        BackColor = Color.Black; Visible = false;
        logos.Changed += () => { if (!IsDisposed) Invalidate(); };
    }
    public void ShowStation(ChannelItem station) { logo = station.ArtworkUrl; title = station.Name; line = "LIVE RADIO  ·  " + station.CardSubtitle; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        float k = DeviceDpi / 96f;
        int size = (int)Math.Min(Math.Min(Width, Height) * 0.45f, 280 * k);
        if (size < 40) return;
        var box = new Rectangle((Width - size) / 2, Math.Max((int)(8 * k), Height / 2 - size / 2 - (int)(44 * k)), size, size);
        using (var path = Theme.Round(box, 18 * k)) using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
        var image = logos.Get(logo);
        if (image != null)
        {
            float scale = Math.Min((size - 32 * k) / image.Width, (size - 32 * k) / image.Height);
            int w = (int)(image.Width * scale), h = (int)(image.Height * scale);
            g.DrawImage(image, new Rectangle(box.X + (size - w) / 2, box.Y + (size - h) / 2, w, h));
        }
        else
        {
            string initials = string.Concat(title.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(p => char.ToUpperInvariant(p[0])));
            TextRenderer.DrawText(g, initials.Length > 0 ? initials : "♫", initialsFont, box, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
        }
        var flags = TextFormatFlags.HorizontalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix;
        TextRenderer.DrawText(g, title, titleFont, new Rectangle(0, box.Bottom + (int)(18 * k), Width, (int)(40 * k)), Theme.Text, flags);
        TextRenderer.DrawText(g, line, lineFont, new Rectangle(0, box.Bottom + (int)(60 * k), Width, (int)(26 * k)), Theme.Muted, flags);
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { logos.Dispose(); titleFont.Dispose(); lineFont.Dispose(); initialsFont.Dispose(); }
        base.Dispose(disposing);
    }
}

// Headshot cards (photo, actor, character) wrapped into the space under the details; the wheel scrolls.
internal sealed class CastStrip : Control, IArrowNavigable
{
    private readonly ArtworkCache photos = new(200, 260, 96);
    private readonly ToolTip tip = new();
    private List<CastMember> members = new();
    private CancellationTokenSource? lookups;
    private int scroll, hovered = -1;
    private Func<string, CancellationToken, Task<string>>? photoLookup;
    private readonly Font nameFont = new("Segoe UI", 9, FontStyle.Bold), roleFont = new("Segoe UI", 8.5f), headerFont = new("Segoe UI", 9, FontStyle.Bold);
    public CastStrip()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.SupportsTransparentBackColor, true);
        BackColor = Color.Transparent; ForeColor = Theme.Text; Visible = false; AccessibleName = "Cast"; TabStop = true;
        SetStyle(ControlStyles.Selectable, true);
        photos.Changed += () => { if (!IsDisposed) Invalidate(); };
    }
    /// <summary>A cast card was clicked: show that person's other roles.</summary>
    public event Action<CastMember>? PersonClicked;
    public bool HasCast => members.Count > 0;
    public void SetPhotoLookup(Func<string, CancellationToken, Task<string>>? lookup) => photoLookup = lookup;
    public void ShowCast(IEnumerable<CastMember> cast)
    {
        lookups?.Cancel(); lookups?.Dispose(); lookups = null;
        members = cast.Select(m => new CastMember { Name = m.Name, Character = m.Character, Photo = m.Photo }).ToList();
        scroll = 0; hovered = -1; chosen = 0; Visible = members.Count > 0; Invalidate();
        if (photoLookup != null && members.Any(m => m.Photo.Length == 0)) { lookups = new CancellationTokenSource(); _ = FindPhotos(members, lookups.Token); }
    }
    private async Task FindPhotos(List<CastMember> list, CancellationToken token)
    {
        // One at a time, top-billed first, to stay well inside the free API's rate limit.
        foreach (var member in list.Where(m => m.Photo.Length == 0).Take(24).ToList())
        {
            try { member.Photo = await photoLookup!(member.Name, token); }
            catch (OperationCanceledException) { return; }
            catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException or KeyNotFoundException) { }
            if (token.IsCancellationRequested || IsDisposed) return;
            Invalidate();
        }
    }
    private float K => DeviceDpi / 96f;
    private int CardWidth => (int)(104*K);
    private int PhotoHeight => (int)(138*K);
    private int CardHeight => PhotoHeight + (int)(46*K);
    private int Gap => (int)(14*K);
    private int HeaderHeight => (int)(32*K);
    private int Columns => Math.Max(1, (ClientSize.Width + Gap) / (CardWidth + Gap));
    private int ContentHeight => HeaderHeight + (members.Count + Columns - 1) / Columns * (CardHeight + Gap);
    /// <summary>Height that shows the header and one full row of cards.</summary>
    public int MinimumUsefulHeight => HeaderHeight + CardHeight + Gap;
    private Rectangle CardBounds(int i) => new(i % Columns * (CardWidth + Gap), HeaderHeight + i / Columns * (CardHeight + Gap) - scroll, CardWidth, CardHeight);
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        TextRenderer.DrawText(g, "CAST" + (members.Count > Columns && ContentHeight > ClientSize.Height ? "   ·   scroll for more" : ""), headerFont, new Point(0, (int)(4*K) - scroll), Theme.Muted);
        for (int i = 0; i < members.Count; i++)
        {
            var card = CardBounds(i);
            if (card.Bottom < 0) continue; if (card.Top > ClientSize.Height) break;
            var member = members[i]; var photoRect = new Rectangle(card.X, card.Y, card.Width, PhotoHeight);
            using (var path = Theme.Round(photoRect, 10*K))
            {
                var image = photos.Get(member.Photo);
                using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
                if (image != null)
                {
                    // Cover-crop: fill the frame and trim the excess from the image's centre.
                    float scale = Math.Max((float)photoRect.Width / image.Width, (float)photoRect.Height / image.Height);
                    float w = photoRect.Width / scale, h = photoRect.Height / scale;
                    var state = g.Save(); g.SetClip(path);
                    g.DrawImage(image, photoRect, new RectangleF((image.Width - w) / 2, Math.Max(0, (image.Height - h) / 3), w, h), GraphicsUnit.Pixel);
                    g.Restore(state);
                }
                else
                {
                    string initials = string.Concat(member.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(p => char.ToUpperInvariant(p[0])));
                    using var initialsFont = new Font("Segoe UI", 18, FontStyle.Bold);
                    TextRenderer.DrawText(g, initials, initialsFont, photoRect, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
                }
                if (i == hovered || (Focused && i == chosen)) using (var pen = new Pen(Theme.Accent, Math.Max(1, (Focused && i == chosen ? 3 : 2)*K))) g.DrawPath(pen, path);
            }
            var flags = TextFormatFlags.HorizontalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix;
            TextRenderer.DrawText(g, member.Name, nameFont, new Rectangle(card.X - (int)(4*K), photoRect.Bottom + (int)(5*K), card.Width + (int)(8*K), (int)(20*K)), Theme.Text, flags);
            if (member.Character.Length > 0)
                TextRenderer.DrawText(g, member.Character, roleFont, new Rectangle(card.X - (int)(4*K), photoRect.Bottom + (int)(24*K), card.Width + (int)(8*K), (int)(18*K)), Theme.Muted, flags);
        }
    }
    protected override void OnMouseWheel(MouseEventArgs e)
    {
        base.OnMouseWheel(e);
        int max = Math.Max(0, ContentHeight - ClientSize.Height);
        int next = Math.Clamp(scroll - Math.Sign(e.Delta) * (CardHeight + Gap) / 2, 0, max);
        if (next != scroll) { scroll = next; Invalidate(); }
        if (e is HandledMouseEventArgs handled) handled.Handled = true;
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int index = Enumerable.Range(0, members.Count).FirstOrDefault(i => CardBounds(i).Contains(e.Location), -1);
        if (index == hovered) return;
        hovered = index; Invalidate(); Cursor = index >= 0 ? Cursors.Hand : Cursors.Default;
        tip.SetToolTip(this, index < 0 ? null : (members[index].Character.Length > 0 ? $"{members[index].Name} as {members[index].Character}" : members[index].Name) + "\nClick to see all their roles");
    }
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e);
        if (e.Button != MouseButtons.Left) return;
        int index = Enumerable.Range(0, members.Count).FirstOrDefault(i => CardBounds(i).Contains(e.Location), -1);
        if (index >= 0) PersonClicked?.Invoke(members[index]);
    }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); if (hovered >= 0) { hovered = -1; Invalidate(); } }
    protected override void OnResize(EventArgs e) { base.OnResize(e); scroll = Math.Clamp(scroll, 0, Math.Max(0, ContentHeight - ClientSize.Height)); }
    // Keyboard and controller: the arrows pick a person (outlined while the strip has focus), Enter opens their roles.
    private int chosen;
    public bool CanMove(Keys direction) => members.Count > 0 && direction switch
    {
        Keys.Left => chosen % Columns > 0,
        Keys.Right => chosen % Columns < Columns - 1 && chosen + 1 < members.Count,
        Keys.Up => chosen >= Columns,
        Keys.Down => chosen + Columns < members.Count,
        _ => false,
    };
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (members.Count == 0) return;
        if (e.KeyCode == Keys.Enter) { PersonClicked?.Invoke(members[Math.Clamp(chosen, 0, members.Count - 1)]); e.Handled = true; return; }
        if (!CanMove(e.KeyCode)) return;
        chosen += e.KeyCode switch { Keys.Left => -1, Keys.Right => 1, Keys.Up => -Columns, _ => Columns };
        var card = CardBounds(chosen);
        if (card.Top < HeaderHeight) scroll = Math.Max(0, scroll + card.Top - HeaderHeight);
        else if (card.Bottom > ClientSize.Height) scroll = Math.Min(Math.Max(0, ContentHeight - ClientSize.Height), scroll + card.Bottom - ClientSize.Height);
        Invalidate(); e.Handled = true;
    }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); chosen = Math.Clamp(chosen, 0, Math.Max(0, members.Count - 1)); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { lookups?.Cancel(); lookups?.Dispose(); photos.Dispose(); tip.Dispose(); nameFont.Dispose(); roleFont.Dispose(); headerFont.Dispose(); }
        base.Dispose(disposing);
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
    private bool active;
    [System.ComponentModel.DefaultValue(false)]
    public bool Active { get => active; set { if (active != value) { active = value; Invalidate(); } } }
    private bool hover;
    private Bitmap? surface;
    private (Size Size, int Dpi, bool Active, bool Hover, bool Focus, bool Enabled, Color Background, Color HoverColor, int Version)? surfaceKey;
    protected virtual Color HoverFill => Theme.Hover;
    public ModernButton()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        SetStyle(ControlStyles.Selectable | ControlStyles.StandardClick, true);
        SetStyle(ControlStyles.StandardDoubleClick, false);
        TabStop = true; AccessibleRole = AccessibleRole.PushButton;
        BackColor = Theme.Raised; ForeColor = Theme.Text; Cursor = Cursors.Hand;
        Font = new Font("Segoe UI", 10); Size = new Size(140, 42);
        MouseEnter += (_, _) => { hover = true; Invalidate(); };
        MouseLeave += (_, _) => { hover = false; Invalidate(); };
    }
    // Keep the HWND rectangular: a Region would clip away partially transparent edge pixels.
    protected override void OnPaintBackground(PaintEventArgs e)
    {
        // On a see-through parent (a details page over its backdrop), show what is behind the corners.
        if (Parent is { BackColor.A: < 255 } parent)
        {
            var state = e.Graphics.Save();
            e.Graphics.TranslateTransform(-Left, -Top);
            using (var behind = new PaintEventArgs(e.Graphics, Bounds)) InvokePaintBackground(parent, behind);
            e.Graphics.Restore(state);
            return;
        }
        e.Graphics.Clear(Parent?.BackColor ?? Theme.Background);
    }
    /// <summary>Set when focus arrives by arrow keys, so the focus outline shows even if Windows hides keyboard cues; a click clears it.</summary>
    [System.ComponentModel.Browsable(false), System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public bool KeyboardFocus { get; set; }
    private bool FocusCue => Focused && (ShowFocusCues || KeyboardFocus);
    protected override void OnMouseDown(MouseEventArgs e) { KeyboardFocus = false; base.OnMouseDown(e); }
    protected override void OnLostFocus(EventArgs e) { KeyboardFocus = false; base.OnLostFocus(e); Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        if (Width < 2 || Height < 2) return;
        var key = (ClientSize, DeviceDpi, Active, hover, FocusCue, Enabled, BackColor, HoverFill, Theme.Version);
        if (surface == null || surfaceKey != key)
        {
            surface?.Dispose();
            Color fill = Active ? Theme.ActiveFill : (hover || (FocusCue)) && Enabled ? HoverFill : BackColor;
            surface = RenderSurface(ClientSize, DeviceDpi / 96f, fill);
            surfaceKey = key;
        }
        e.Graphics.DrawImageUnscaled(surface, Point.Empty);
        // Keyboard focus gets an outline so it shows even on the active (already highlighted) button.
        if (FocusCue && Enabled)
        {
            float k = DeviceDpi / 96f, inset = 1.5f * k;
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using var ring = Theme.Round(new RectangleF(inset, inset, Width - 2 * inset - 1, Height - 2 * inset - 1), 11 * k);
            using var pen = new Pen(Color.FromArgb(200, Theme.Accent), 1.5f * k); e.Graphics.DrawPath(pen, ring);
        }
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

internal enum WindowControlKind { Minimize, Maximize, Restore, Close, Themes }
internal sealed class WindowControlButton : ModernButton
{
    private WindowControlKind kind;
    [System.ComponentModel.DefaultValue(WindowControlKind.Minimize)]
    public WindowControlKind Kind
    {
        get => kind;
        set { kind = value; AccessibleName = value == WindowControlKind.Themes ? "Themes" : value + " window"; Invalidate(); }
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
        string icon = Kind switch { WindowControlKind.Minimize => "\uE921", WindowControlKind.Maximize => "\uE922", WindowControlKind.Restore => "\uE923", WindowControlKind.Themes => "", _ => "\uE8BB" };
        TextRenderer.DrawText(e.Graphics, icon, Font, ClientRectangle, Enabled ? Theme.Text : Theme.Muted,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding | TextFormatFlags.SingleLine);
    }
}

/// <summary>The round arrow with a 10 in it, at either end of the timeline: ten seconds back or forward.</summary>
internal sealed class SkipButton : ModernButton
{
    private readonly bool forward;
    public SkipButton(bool forward)
    {
        this.forward = forward;
        AccessibleName = forward ? "Forward 10 seconds" : "Back 10 seconds";
        Font = new Font("Segoe UI", 6.5f, FontStyle.Bold); Size = new Size(38, 38); Margin = Padding.Empty;
    }
    protected override void PaintContent(PaintEventArgs e)
    {
        var g = e.Graphics; var state = g.Save();
        g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
        float k = DeviceDpi / 96f, r = 9.5f * k, side = forward ? 1 : -1;
        var color = Enabled ? ForeColor : Color.FromArgb(110, Theme.Muted);
        g.TranslateTransform(Width / 2f, Height / 2f + 1.5f * k);
        using (var pen = new Pen(color, 1.8f * k)) g.DrawArc(pen, -r, -r, 2 * r, 2 * r, -90, -side * 280); // open beside the arrowhead
        using (var brush = new SolidBrush(color))
        {
            g.FillPolygon(brush, new PointF[] { new(0, -r - 4.5f * k), new(0, -r + 4.5f * k), new(side * 5.5f * k, -r) });
            using var format = new StringFormat(StringFormat.GenericTypographic) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString("10", Font, brush, new PointF(0, 0.5f * k), format);
        }
        g.Restore(state);
    }
}

// Virtual cards with lazy artwork: only visible items request thumbnails.
/// <summary>
/// A control that moves its own selection with the arrow keys (a grid, list or strip). The controller sends it the
/// arrow while it can still move that way; at its edge the controller moves focus to the next control on screen.
/// </summary>
internal interface IArrowNavigable
{
    bool CanMove(Keys direction);
}

internal sealed class ChannelGrid : Control, IArrowNavigable
{
    private List<ChannelItem> items = new();
    // Large enough for sharp portrait posters; capacity keeps memory bounded (~100 MB worst case).
    private readonly ArtworkCache artwork = new(320, 480, 160);
    private readonly RoundedScrollBar scroll = new() { Dock = DockStyle.Right };
    private readonly AlphabetRail rail = new() { Dock = DockStyle.Right, Visible = false };
    private bool alphabetical;
    private bool posterMode;
    private int wheelDelta;
    private int hover = -1;
    private bool hoverStar; // the pointer is on the hovered card's star
    private readonly ToolTip starTip = new();
    private int selected = -1;
    private float hoverExpansion;
    private readonly System.Windows.Forms.Timer animation = new() { Interval = 16 };
    public event Action<ChannelItem>? PlayRequested;
    public event Action<ChannelItem>? FavoriteRequested;
    /// <summary>Left pressed on the first column (or an empty grid): the host moves focus to its menu.</summary>
    public event Action? LeftEdgeReached;
    public ChannelGrid()
    {
        DoubleBuffered = true; BackColor = Theme.Background; TabStop = true;
        SetStyle(ControlStyles.ResizeRedraw, true);
        Controls.Add(scroll); Controls.Add(rail); rail.BringToFront(); // the rail docks inside the scroll bar
        scroll.ValueChanged += () => { hover = -1; if (!placing) anchor = (scroll.Value/Math.Max(1, RowHeight)*Columns, scroll.Value%Math.Max(1, RowHeight)/(double)Math.Max(1, RowHeight)); UpdateCurrentLetter(); Invalidate(); };
        scroll.WheelMoved += ScrollWheel;
        rail.WheelMoved += ScrollWheel;
        rail.LetterChosen += JumpToLetter;
        Resize += (_, _) => KeepPlace();
        artwork.Changed += () => { if (!IsDisposed) Invalidate(); };
        animation.Tick += (_, _) => { hoverExpansion = Math.Min(2, hoverExpansion + 0.25f); Invalidate(); if (hoverExpansion >= 2) animation.Stop(); };
    }
    // Poster mode (Movies/Series) uses tall 2:3 artwork; otherwise cards use 16:9 artwork for channel logos.
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public bool PosterMode { get => posterMode; set { if (posterMode == value) return; posterMode = value; scroll.SetValue(0); anchor = default; UpdateExtent(); } }
    internal const string DefaultEmptyMessage = "Nothing here yet. Load a playlist in Settings, or adjust your filters.";
    private string emptyMessage = DefaultEmptyMessage;
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string EmptyMessage { get => emptyMessage; set { emptyMessage = value; if (items.Count == 0) Invalidate(); } }
    // Layout constants are 96-DPI units scaled to the monitor, matching the DPI-scaled fonts.
    private int S(int value) => (int)Math.Round(value * DeviceDpi / 96f);
    private int TextBlock => S(86); // title + subtitle area below the artwork
    private int MinCardWidth => S(posterMode ? 190 : 250);
    // Tracked here: a child's Visible reads false whenever the grid itself is hidden.
    private bool railShown;
    private int RailWidth => railShown ? rail.Width : 0;
    private int ContentWidth => ClientSize.Width-S(44)-RailWidth;
    private int Columns => Math.Max(1, ContentWidth / MinCardWidth);
    private int CardWidth => Math.Max(1, ContentWidth / Columns);
    private int ArtHeight => Math.Max(S(60), posterMode ? (int)((CardWidth-S(28))*1.5) : (int)((CardWidth-S(28))*9/16.0));
    private int CardHeight => ArtHeight + TextBlock;
    private int RowHeight => CardHeight + S(16);
    /// <summary>The items are in A–Z order: show the letter rail beside the scroll bar for jumping to a letter.</summary>
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public bool Alphabetical { get => alphabetical; set => alphabetical = value; }
    public void SetItems(IEnumerable<ChannelItem> source)
    { items = source.ToList(); selected = -1; hover = -1; scroll.SetValue(0); anchor = default; UpdateExtent(); UpdateCurrentLetter(); }
    /// <summary>Replaces the cards but keeps the scroll position (coming back from the player, or when more channels arrive in the background).</summary>
    public void RefreshItems(IEnumerable<ChannelItem> source)
    { items = source.ToList(); selected = Math.Min(selected, items.Count-1); hover = -1; KeepPlace(); UpdateCurrentLetter(); Invalidate(); }
    // The card at the top of the view, and how far its row is scrolled past. Another window size (full screen, say) has
    // other columns, so the place is kept by card; only scrolling changes it.
    private (int Index, double Part) anchor;
    private bool placing;
    private void KeepPlace()
    {
        placing = true;
        try { UpdateExtent(); scroll.SetValue(anchor.Index/Columns*RowHeight + (int)Math.Round(anchor.Part*RowHeight)); }
        finally { placing = false; }
    }
    private void UpdateExtent()
    {
        // The rail needs room for its 27 letters and only helps when the list scrolls.
        rail.Width = S(24);
        bool showRail = alphabetical && ClientSize.Height >= S(27*12) && ContentHeight(withRail: true) > ClientSize.Height;
        if (railShown != showRail) { railShown = showRail; rail.Visible = showRail; } // the column count depends on the rail
        ConfigureScroll();
        if (showRail) rail.SetLetters(items.Where(c => c.Kind != "Folder").Select(LibrarySort.Letter));
        Invalidate();
    }
    private int ContentHeight(bool withRail)
    {
        int columns = Math.Max(1, (ClientSize.Width-S(44)-(withRail ? rail.Width : 0)) / MinCardWidth);
        return (items.Count+columns-1)/columns*RowHeight+S(12);
    }
    private void ConfigureScroll() => scroll.Configure(((items.Count+Columns-1)/Columns)*RowHeight+S(12), ClientSize.Height);
    private void UpdateCurrentLetter()
    {
        if (!railShown) return;
        int first = Math.Min(items.Count, scroll.Value/Math.Max(1, RowHeight)*Columns);
        var item = items.Skip(first).FirstOrDefault(c => c.Kind != "Folder");
        rail.SetCurrent(item == null ? '\0' : LibrarySort.Letter(item));
    }
    // Scrolls to the first card under the letter (or the next letter that has any) and selects it for the arrow keys.
    private void JumpToLetter(char letter)
    {
        int rank = LibrarySort.Rank(letter);
        int index = items.FindIndex(c => c.Kind != "Folder" && LibrarySort.Rank(LibrarySort.Letter(c)) >= rank);
        if (index < 0) index = items.Count-1;
        if (index < 0) return;
        selected = index;
        scroll.SetValue(index/Columns*RowHeight);
        UpdateCurrentLetter(); Invalidate();
    }
    protected override void Dispose(bool disposing) { if (disposing) { animation.Dispose(); artwork.Dispose(); starTip.Dispose(); } base.Dispose(disposing); }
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
    // Live channels (and radio stations) have a star in the artwork's top-right corner: click it to add or remove the
    // favorite without opening the channel.
    private static bool HasStar(ChannelItem c) => c.Kind is "Live TV" or "Radio";
    private Rectangle ArtBounds(int i)
    {
        var r = new Rectangle(S(12)+i%Columns*CardWidth, S(6)+i/Columns*RowHeight-scroll.Value, CardWidth-S(12), CardHeight);
        return new Rectangle(r.X+S(8), r.Y+S(8), r.Width-S(16), ArtHeight);
    }
    private Rectangle StarBounds(Rectangle art) => new(art.Right-S(38), art.Y+S(6), S(32), S(32));
    private bool OnStar(int i, Point p) => i >= 0 && HasStar(items[i]) && Rectangle.Inflate(StarBounds(ArtBounds(i)), S(3), S(3)).Contains(p);
    private int Hit(Point p)
    {
        int x = p.X-S(12); int y = p.Y+scroll.Value-S(6);
        if (p.X >= ClientSize.Width-scroll.Width-RailWidth || x < 0 || y < 0 || x / CardWidth >= Columns) return -1;
        int i = y/RowHeight*Columns+x/CardWidth; return i < items.Count ? i : -1;
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e); int i = Hit(e.Location);
        if (hover != i) { hover = i; hoverExpansion = 0; if (i >= 0) animation.Start(); else animation.Stop(); Cursor = i >= 0 ? Cursors.Hand : Cursors.Default; Invalidate(); }
        bool star = OnStar(i, e.Location);
        if (star != hoverStar)
        {
            hoverStar = star; Invalidate();
            starTip.SetToolTip(this, star ? (items[i].Favorite ? "Remove from Favorites" : "Add to Favorites") : null);
        }
    }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = -1; hoverStar = false; starTip.SetToolTip(this, null); Invalidate(); }
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e); Focus(); selected = Hit(e.Location); Invalidate();
        if (selected < 0) return;
        if (e.Button == MouseButtons.Left && OnStar(selected, e.Location)) { hoverStar = false; starTip.SetToolTip(this, null); FavoriteRequested?.Invoke(items[selected]); return; }
        if (e.Button == MouseButtons.Right) FavoriteRequested?.Invoke(items[selected]);
        else if (e.Button == MouseButtons.Left) PlayRequested?.Invoke(items[selected]);
    }
    /// <summary>The cards shown, in order.</summary>
    public IReadOnlyList<ChannelItem> Items => items;
    // Left always has somewhere to go (the first column hands over to the section menu).
    public bool CanMove(Keys direction) => items.Count > 0 && (selected < 0 || direction switch
    {
        Keys.Left => true,
        Keys.Right => selected + 1 < items.Count,
        Keys.Up => selected >= Columns,
        Keys.Down => selected / Columns < (items.Count - 1) / Columns,
        _ => false,
    });
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Left or Keys.Right or Keys.Up or Keys.Down or Keys.PageUp or Keys.PageDown or Keys.Home or Keys.End || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Left && (items.Count == 0 || selected < 0 || selected % Columns == 0)) { LeftEdgeReached?.Invoke(); e.Handled = true; return; }
        if (items.Count == 0) return;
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
    // A round button with a five-point star: outlined when not a favorite, filled with the accent when it is.
    private void PaintStar(Graphics g, Rectangle box, bool on, bool hot)
    {
        using (var fill = new SolidBrush(hot ? Color.FromArgb(220, 30, 33, 46) : Color.FromArgb(170, 15, 17, 26))) g.FillEllipse(fill, box);
        if (hot) { using var ring = new Pen(Theme.Accent, Math.Max(1f, S(1))); g.DrawEllipse(ring, box); }
        var points = new PointF[10];
        float cx = box.X + box.Width / 2f, cy = box.Y + box.Height / 2f + S(1), outer = box.Width * 0.32f, inner = outer * 0.45f;
        for (int p = 0; p < 10; p++)
        {
            double angle = -Math.PI / 2 + p * Math.PI / 5; float radius = p % 2 == 0 ? outer : inner;
            points[p] = new PointF(cx + (float)Math.Cos(angle) * radius, cy + (float)Math.Sin(angle) * radius);
        }
        if (on) { using var gold = new SolidBrush(Theme.Accent); g.FillPolygon(gold, points); }
        else { using var outline = new Pen(hot ? Theme.Accent : Color.FromArgb(230, 235, 238, 245), Math.Max(1.4f, S(2) * 0.75f)) { LineJoin = LineJoin.Round }; g.DrawPolygon(outline, points); }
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
            using var gradient = new LinearGradientBrush(art, Theme.Mix(Theme.Surface, Theme.Accent, 0.08f + hue/650f), Theme.ArtEnd, 25f);
            using var artPath = Theme.Round(art, 9); g.FillPath(gradient, artPath);
            string initials = c.Kind == "Folder" ? c.Name.ToUpperInvariant() : string.Concat(c.Name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(w => w[0]));
            var image = artwork.Get(c.ArtworkUrl);
            if (image == null)
                TextRenderer.DrawText(g, initials, artFont, art, Theme.Initials, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            else
            {
                float scale = Math.Min((art.Width-12f)/image.Width, (art.Height-10f)/image.Height);
                int width = Math.Max(1, (int)(image.Width*scale)), height = Math.Max(1, (int)(image.Height*scale));
                var state = g.Save(); g.SetClip(artPath);
                g.DrawImage(image, new Rectangle(art.X+(art.Width-width)/2, art.Y+(art.Height-height)/2, width, height));
                g.Restore(state);
            }
            bool star = HasStar(c);
            // With a star in the corner, the kind badge sits to its left and always names the kind.
            string badge = c.Kind == "Folder" ? "OPEN  ›" : c.Favorite && !star ? "★" : c.Episodes.Count > 0 ? "SERIES" : c.Kind == "Live TV" ? "LIVE" : c.Kind == "Radio" ? "RADIO" : "VOD";
            var starBox = StarBounds(art);
            var badgeBox = star ? new Rectangle(starBox.X-S(70), art.Y+S(10), S(64), S(24)) : new Rectangle(art.Right-S(70), art.Y+S(6), S(64), S(24));
            using (var badgePath = Theme.Round(badgeBox, 7)) using (var badgeFill = new SolidBrush(Color.FromArgb(170, 15, 17, 26))) g.FillPath(badgeFill, badgePath);
            TextRenderer.DrawText(g, badge, c.Favorite && !star ? titleFont : badgeFont, badgeBox, Theme.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
            if (star) PaintStar(g, starBox, c.Favorite, i == hover && hoverStar);
            if (c.Progress > 0)
            {
                var track = new Rectangle(art.X+S(8), art.Bottom-S(12), art.Width-S(16), S(5));
                using var trackPath = Theme.Round(track, 2.5f); using var trackFill = new SolidBrush(Color.FromArgb(200, 15, 17, 26)); g.FillPath(trackFill, trackPath);
                var done = track with { Width = Math.Max(S(5), (int)(track.Width*Math.Clamp(c.Progress, 0, 1))) };
                using var donePath = Theme.Round(done, 2.5f); using var doneFill = new SolidBrush(Theme.Accent); g.FillPath(doneFill, donePath);
            }
            TextRenderer.DrawText(g, c.CardTitle, titleFont, new Rectangle(r.X+S(12), art.Bottom+S(10), r.Width-S(24), S(32)), Theme.Text, TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            TextRenderer.DrawText(g, c.CardSubtitle, subtitleFont, new Rectangle(r.X+S(12), art.Bottom+S(44), r.Width-S(24), S(26)), c.ResumeSummary.StartsWith("Resume") ? Theme.Accent : Theme.Muted, TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            if (i == hover || i == selected) { using var border = new Pen(Theme.Accent, 1.5f); g.DrawPath(border, path); }
        }
    }
}


// A rounded drop-down list. Longer lists get a search box at the top that filters the choices as you type; the first
// choice ("All categories" and the like) always stays so the filter can be cleared in one click.
internal sealed class CategoryPicker : ModernButton
{
    private const int SearchFrom = 9; // lists this long or longer get the search box
    private readonly RoundedCategoryMenu menu = new();
    private readonly ListBox options = new()
    {
        BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Theme.Text,
        DrawMode = DrawMode.OwnerDrawFixed, ItemHeight = 38, IntegralHeight = false,
        Font = new Font("Segoe UI", 10), Dock = DockStyle.Fill
    };
    private readonly TextBox filter = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, Font = new Font("Segoe UI", 10), PlaceholderText = "Search…" };
    private readonly RoundedInputPanel filterBox = new() { Dock = DockStyle.Top, Height = 40, Padding = new Padding(12, 9, 12, 6) };
    private readonly Panel filterGap = new() { Dock = DockStyle.Top, Height = 6 };
    private string[] choices = { "All categories" };
    private string selectedCategory = "All categories";
    public event Action? SelectionChanged;
    [System.ComponentModel.Browsable(false)]
    [System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string SelectedCategory => selectedCategory;
    public CategoryPicker()
    {
        Width = 218; Height = 44; AccessibleName = "Filter by category";
        Text = "All categories  ▾";
        filter.AccessibleName = "Search the list";
        var container = new BufferedPanel { BackColor = Theme.Surface, Padding = new Padding(8), Size = new Size(260, 300) };
        filterBox.Controls.Add(filter);
        container.Controls.Add(options); container.Controls.Add(filterGap); container.Controls.Add(filterBox);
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
            using var fill = new SolidBrush(selected ? Theme.ActiveFill : Theme.Surface);
            e.Graphics.FillPath(fill, path);
            TextRenderer.DrawText(e.Graphics, options.Items[e.Index].ToString(), options.Font, Rectangle.Inflate(row, -10, 0), selected ? Theme.Accent : Theme.Text, TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);
        };
        void Choose()
        {
            if (options.SelectedItem is not string value) return;
            selectedCategory = value; Text = value + "  ▾";
            menu.Close(); Focus(); SelectionChanged?.Invoke();
        }
        void Close() { menu.Close(); Focus(); }
        options.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left && options.IndexFromPoint(e.Location) >= 0) Choose(); };
        options.KeyDown += (_, e) =>
        {
            if (e.KeyCode == Keys.Enter) { Choose(); e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.Escape) { Close(); e.SuppressKeyPress = true; }
            else if (e.KeyCode == Keys.Up && options.SelectedIndex <= 0 && filterBox.Visible) { filter.Focus(); e.SuppressKeyPress = true; }
        };
        // Typing while the list has focus goes to the search box.
        options.KeyPress += (_, e) =>
        {
            if (!filterBox.Visible || char.IsControl(e.KeyChar)) return;
            filter.Focus(); filter.AppendText(e.KeyChar.ToString()); e.Handled = true;
        };
        filter.TextChanged += (_, _) => ShowMatches();
        filter.KeyDown += (_, e) =>
        {
            switch (e.KeyCode)
            {
                case Keys.Down when options.Items.Count > 0:
                    options.Focus(); options.SelectedIndex = Math.Min(options.Items.Count - 1, filter.Text.Length > 0 && options.Items.Count > 1 ? 1 : 0); e.SuppressKeyPress = true; break;
                case Keys.Enter:
                    // With a search typed, Enter takes the best match rather than the "All …" choice above it.
                    if (options.Items.Count > 0) options.SelectedIndex = filter.Text.Length > 0 && options.Items.Count > 1 ? 1 : 0;
                    Choose(); e.SuppressKeyPress = true; break;
                case Keys.Escape:
                    if (filter.Text.Length > 0) filter.Clear(); else Close();
                    e.SuppressKeyPress = true; break;
            }
        };
        Click += (_, _) =>
        {
            if (menu.Visible) { menu.Close(); return; }
            bool searchable = choices.Length >= SearchFrom;
            filterBox.Visible = filterGap.Visible = searchable;
            filter.Text = ""; ShowMatches();
            int searchHeight = searchable ? filterBox.Height + filterGap.Height : 0;
            // Room for the whole list (up to about eight rows), so the height doesn't jump while filtering.
            int height = Math.Min(320 + searchHeight, choices.Length * options.ItemHeight + 16 + searchHeight);
            container.Size = host.Size = new Size(Math.Max(Width, 260), height);
            menu.Size = new Size(host.Width, height);
            options.SelectedItem = selectedCategory;
            menu.Show(this, new Point(0, Height + 6));
            if (searchable) filter.Focus(); else options.Focus();
        };
    }
    // The first choice stays at the top; the others are those containing the search text.
    private void ShowMatches()
    {
        string text = filter.Text.Trim();
        var shown = text.Length == 0 ? choices : choices.Take(1).Concat(choices.Skip(1).Where(c => c.Contains(text, StringComparison.OrdinalIgnoreCase))).ToArray();
        options.BeginUpdate(); options.Items.Clear(); options.Items.AddRange(shown); options.EndUpdate();
        int at = Array.IndexOf(shown, selectedCategory);
        if (text.Length == 0 && at >= 0) options.SelectedIndex = at;
        else if (shown.Length > 0) options.SelectedIndex = shown.Length > 1 ? 1 : 0;
    }
    public void SelectChoice(string choice)
    {
        if (!choices.Contains(choice)) return;
        selectedCategory = choice; Text = choice + "  ▾";
    }
    // "New Releases" is pinned right under "All categories"; the rest are alphabetical.
    public void SetCategories(IEnumerable<string> categories) => SetChoices(categories
        .OrderBy(x => x.Trim().StartsWith("New Release", StringComparison.OrdinalIgnoreCase) ? 0 : 1)
        .ThenBy(x => x, StringComparer.OrdinalIgnoreCase), "All categories");
    public void SetChoices(IEnumerable<string> list, string firstChoice)
    {
        var values = new[] { firstChoice }.Concat(list.Where(x => !x.Equals(firstChoice, StringComparison.OrdinalIgnoreCase)).Distinct(StringComparer.OrdinalIgnoreCase)).ToArray();
        if (!choices.SequenceEqual(values))
        {
            choices = values;
            options.BeginUpdate(); options.Items.Clear(); options.Items.AddRange(values); options.EndUpdate();
        }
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
        using var trackBrush = new SolidBrush(Theme.Track);
        e.Graphics.FillPath(trackBrush, track);
        using var thumb = Theme.Round(Thumb, 5);
        using var thumbBrush = new SolidBrush(hover || dragging ? Theme.Accent : Theme.Thumb);
        e.Graphics.FillPath(thumbBrush, thumb);
    }
}

// "#" and A–Z beside the library's scroll bar. Click or drag along it to jump; letters with no titles are dimmed and
// the letter at the top of the view is highlighted.
internal sealed class AlphabetRail : Control
{
    private HashSet<char> available = new();
    private char current;
    private int hover = -1;
    private bool dragging;
    private char lastChosen;
    private Font? font;
    private float fontSize;
    public event Action<char>? LetterChosen;
    public event Action<int>? WheelMoved;
    public AlphabetRail()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true);
        Width = 24; BackColor = Theme.Background; Cursor = Cursors.Hand; TabStop = false;
        AccessibleName = "Jump to letter"; AccessibleRole = AccessibleRole.ScrollBar;
    }
    public void SetLetters(IEnumerable<char> letters)
    {
        var next = letters.ToHashSet();
        if (next.SetEquals(available)) return;
        available = next; Invalidate();
    }
    public void SetCurrent(char letter) { if (letter != current) { current = letter; Invalidate(); } }
    private float K => DeviceDpi / 96f;
    private float Row => Math.Min(22 * K, Math.Max(1f, Height - 12 * K) / LibrarySort.Letters.Length);
    private float FirstY => (Height - Row * LibrarySort.Letters.Length) / 2;
    private int IndexAt(int y) => Math.Clamp((int)Math.Floor((y - FirstY) / Row), 0, LibrarySort.Letters.Length - 1);
    private void Choose(int y)
    {
        char letter = LibrarySort.Letters[IndexAt(y)];
        if (dragging && letter == lastChosen) return;
        lastChosen = letter; LetterChosen?.Invoke(letter);
    }
    protected override void OnMouseDown(MouseEventArgs e)
    {
        base.OnMouseDown(e);
        if (e.Button != MouseButtons.Left) return;
        lastChosen = '\0'; dragging = true; Capture = true; Choose(e.Y);
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int index = IndexAt(e.Y);
        if (index != hover) { hover = index; Invalidate(); }
        if (dragging) Choose(e.Y);
    }
    protected override void OnMouseUp(MouseEventArgs e) { base.OnMouseUp(e); dragging = false; Capture = false; }
    protected override void OnMouseCaptureChanged(EventArgs e) { base.OnMouseCaptureChanged(e); if (!Capture) dragging = false; }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); if (hover >= 0 && !dragging) { hover = -1; Invalidate(); } }
    protected override void OnMouseWheel(MouseEventArgs e)
    {
        if (e is HandledMouseEventArgs handled) handled.Handled = true;
        WheelMoved?.Invoke(e.Delta);
        base.OnMouseWheel(e);
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        float row = Row, top = FirstY;
        // Point size that fits the row (fonts scale with DPI themselves).
        float size = Math.Clamp(row / K * 0.5f, 6f, 9f);
        if (font == null || Math.Abs(size - fontSize) > 0.05f) { font?.Dispose(); font = new Font("Segoe UI", size, FontStyle.Bold); fontSize = size; }
        var flags = TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine | TextFormatFlags.NoPadding | TextFormatFlags.NoPrefix;
        for (int i = 0; i < LibrarySort.Letters.Length; i++)
        {
            char letter = LibrarySort.Letters[i];
            var cell = new Rectangle(0, (int)(top + i * row), Width, (int)Math.Ceiling(row));
            bool has = available.Contains(letter), isCurrent = letter == current;
            if (isCurrent || i == hover)
            {
                float d = Math.Min(Width - 4 * K, row);
                var dot = new RectangleF((Width - d) / 2, cell.Y + (row - d) / 2, d, d);
                using var fill = new SolidBrush(isCurrent ? Theme.ActiveFill : Theme.Hover);
                g.FillEllipse(fill, dot);
            }
            Color color = isCurrent ? Theme.Accent : has ? Theme.Text : Theme.Mix(Theme.Background, Theme.Muted, 0.45f); // GDI text ignores alpha
            TextRenderer.DrawText(g, letter.ToString(), font, cell, color, flags);
        }
    }
    protected override void Dispose(bool disposing) { if (disposing) font?.Dispose(); base.Dispose(disposing); }
}

internal sealed class RoundedInputPanel : BufferedPanel
{
    public RoundedInputPanel() { Padding = new Padding(12, 10, 12, 8); Height = 44; }
    protected override void OnPaintBackground(PaintEventArgs e) => e.Graphics.Clear(Parent?.BackColor ?? Theme.Background);
    protected override void OnPaint(PaintEventArgs e)
    {
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using var path = Theme.Round(new Rectangle(1, 1, Width-3, Height-3), 10);
        using var fill = new SolidBrush(Theme.Input);
        using var border = new Pen(Theme.Border);
        e.Graphics.FillPath(fill,path); e.Graphics.DrawPath(border,path);
    }
}
