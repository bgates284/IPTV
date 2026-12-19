using System.Drawing.Drawing2D;

namespace STREAM;

/// <summary>
/// An actor's roles, newest first, opened from a cast card on a movie or series page. Titles that are in the
/// playlist are marked and open their details page when clicked.
/// </summary>
internal sealed class PersonBrowser : BufferedPanel
{
    private readonly ModernButton back = new() { Text = "‹  Back", Location = new Point(12, 0), Width = 140 };
    private readonly ModernButton allRoles = new() { Text = "All roles", Width = 120, Active = true };
    private readonly ModernButton libraryOnly = new() { Text = "▶  In your library", Width = 180 };
    private readonly PersonHeader headerView = new() { Dock = DockStyle.Top };
    private readonly RoleList roles = new() { Dock = DockStyle.Fill };
    private readonly Label status = new() { Dock = DockStyle.Bottom, Height = 30, ForeColor = Theme.Muted, AutoEllipsis = true, Visible = false };
    private PeopleDirectory? people;
    private Func<PersonCredit, ChannelItem?>? findInLibrary;
    private List<(PersonCredit Credit, ChannelItem? Card)> all = new();
    private bool onlyLibrary;
    private CancellationTokenSource? request;
    public event Action? BackRequested;
    public event Action<ChannelItem>? OpenRequested;
    public string PersonName { get; private set; } = "";

    public PersonBrowser()
    {
        Dock = DockStyle.Fill; Visible = false; BackColor = Theme.Background;
        var header = new BufferedPanel { Dock = DockStyle.Top, Height = 54 };
        back.Click += (_, _) => BackRequested?.Invoke();
        header.Controls.Add(back);
        allRoles.Click += (_, _) => SetFilter(false);
        libraryOnly.Click += (_, _) => SetFilter(true);
        headerView.Filters.Controls.Add(allRoles); headerView.Filters.Controls.Add(libraryOnly);
        roles.OpenRequested += card => OpenRequested?.Invoke(card);
        status.TextChanged += (_, _) => status.Visible = status.Text.Length > 0;
        Controls.Add(roles); Controls.Add(status); Controls.Add(headerView); Controls.Add(header);
    }
    public void Configure(PeopleDirectory directory, Func<PersonCredit, ChannelItem?> libraryLookup) { people = directory; findInLibrary = libraryLookup; }
    public void SetBackText(string text) => back.Text = text;

    public void ShowPerson(CastMember member)
    {
        request?.Cancel(); request?.Dispose(); request = new CancellationTokenSource();
        PersonName = member.Name; all = new(); onlyLibrary = false;
        headerView.Show(member.Name, member.Photo, member.Character.Length > 0 ? "as " + member.Character : "");
        roles.EmptyMessage = "Finding " + member.Name + "’s roles…"; roles.SetRows(Array.Empty<(PersonCredit, ChannelItem?)>());
        RefreshFilters(); status.Text = "";
        if (people != null) _ = Load(member, request.Token);
    }
    public void CancelLoading() => request?.Cancel();

    private async Task Load(CastMember member, CancellationToken token)
    {
        try
        {
            var result = await people!.Credits(member.Name, token);
            if (token.IsCancellationRequested || IsDisposed) return;
            all = result.Credits.Select(c => (c, findInLibrary?.Invoke(c))).ToList();
            int inLibrary = all.Count(r => r.Item2 != null);
            string summary = string.Join("  ·  ", new[]
            {
                result.BornYear is int born ? "Born " + born : "",
                all.Count == 1 ? "1 role" : $"{all.Count} roles",
                inLibrary > 0 ? $"{inLibrary} in your library" : "none in your library"
            }.Where(s => s.Length > 0));
            headerView.Show(member.Name, member.Photo.Length > 0 ? member.Photo : result.Photo, summary);
            roles.EmptyMessage = onlyLibrary ? "None of " + member.Name + "’s titles are in your playlist." : "No roles were found for " + member.Name + ".";
            RefreshFilters(); ApplyFilter();
        }
        catch (OperationCanceledException) { }
        catch (HttpRequestException)
        {
            if (token.IsCancellationRequested || IsDisposed) return;
            roles.EmptyMessage = "Roles couldn’t be loaded right now. Check your connection and try again.";
            roles.SetRows(Array.Empty<(PersonCredit, ChannelItem?)>());
        }
    }
    private void SetFilter(bool library)
    {
        onlyLibrary = library; RefreshFilters();
        roles.EmptyMessage = library ? "None of " + PersonName + "’s titles are in your playlist." : "No roles were found for " + PersonName + ".";
        ApplyFilter();
    }
    private void RefreshFilters()
    {
        allRoles.Active = !onlyLibrary; libraryOnly.Active = onlyLibrary;
        int count = all.Count(r => r.Card != null);
        libraryOnly.Text = count > 0 ? $"▶  In your library ({count})" : "▶  In your library";
        libraryOnly.Width = TextRenderer.MeasureText(libraryOnly.Text, libraryOnly.Font).Width + (int)(40 * DeviceDpi / 96f);
    }
    private void ApplyFilter() => roles.SetRows(onlyLibrary ? all.Where(r => r.Card != null) : all);
    protected override void Dispose(bool disposing) { if (disposing) { request?.Cancel(); request?.Dispose(); } base.Dispose(disposing); }
}

// Headshot, name and a summary line, with the role filters underneath.
internal sealed class PersonHeader : BufferedPanel
{
    private readonly ArtworkCache photos = new(240, 320, 8);
    private string photo = "", name = "", summary = "";
    private readonly Font nameFont = new("Segoe UI", 24, FontStyle.Bold), summaryFont = new("Segoe UI", 11), initialsFont = new("Segoe UI", 26, FontStyle.Bold);
    public readonly FlowLayoutPanel Filters = new() { WrapContents = false, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Margin = Padding.Empty };
    public PersonHeader()
    {
        photos.Changed += () => { if (!IsDisposed) Invalidate(); };
        Controls.Add(Filters);
        Resize += (_, _) => Arrange();
    }
    private float K => DeviceDpi / 96f;
    private Rectangle PhotoBounds => new((int)(16 * K), (int)(8 * K), (int)(120 * K), (int)(160 * K));
    private void Arrange()
    {
        Height = PhotoBounds.Bottom + (int)(16 * K);
        Filters.Location = new Point(PhotoBounds.Right + (int)(24 * K), PhotoBounds.Bottom - Filters.Height);
    }
    public void Show(string person, string photoUrl, string line) { name = person; photo = photoUrl; summary = line; Arrange(); Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.InterpolationMode = InterpolationMode.HighQualityBicubic;
        var box = PhotoBounds;
        using (var path = Theme.Round(box, 12 * K))
        {
            using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
            var image = photos.Get(photo);
            if (image != null)
            {
                float scale = Math.Max((float)box.Width / image.Width, (float)box.Height / image.Height);
                float w = box.Width / scale, h = box.Height / scale;
                var state = g.Save(); g.SetClip(path);
                g.DrawImage(image, box, new RectangleF((image.Width - w) / 2, Math.Max(0, (image.Height - h) / 3), w, h), GraphicsUnit.Pixel);
                g.Restore(state);
            }
            else
            {
                string initials = string.Concat(name.Split(' ', StringSplitOptions.RemoveEmptyEntries).Take(2).Select(p => char.ToUpperInvariant(p[0])));
                TextRenderer.DrawText(g, initials, initialsFont, box, Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter);
            }
        }
        int x = box.Right + (int)(24 * K), width = Math.Max(1, Width - x - (int)(16 * K));
        var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix;
        TextRenderer.DrawText(g, name, nameFont, new Rectangle(x, box.Y, width, (int)(48 * K)), Theme.Text, flags);
        TextRenderer.DrawText(g, summary, summaryFont, new Rectangle(x, box.Y + (int)(52 * K), width, (int)(26 * K)), Theme.Muted, flags);
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { photos.Dispose(); nameFont.Dispose(); summaryFont.Dispose(); initialsFont.Dispose(); }
        base.Dispose(disposing);
    }
}

// Year, title, kind and character on each row. Rows for titles in the playlist carry an "Open" pill and open on click.
internal sealed class RoleList : Control, IArrowNavigable
{
    public bool CanMove(Keys direction) => rows.Count > 0 && direction switch { Keys.Up => selected > 0, Keys.Down => selected < rows.Count - 1, _ => false };
    private List<(PersonCredit Credit, ChannelItem? Card)> rows = new();
    private readonly RoundedScrollBar scroll = new() { Dock = DockStyle.Right };
    private int hover = -1, selected = -1, wheelDelta;
    private readonly Font titleFont = new("Segoe UI", 11.5f, FontStyle.Bold), lineFont = new("Segoe UI", 10), yearFont = new("Segoe UI", 11, FontStyle.Bold), pillFont = new("Segoe UI", 9, FontStyle.Bold);
    public event Action<ChannelItem>? OpenRequested;
    [System.ComponentModel.Browsable(false), System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public string EmptyMessage { get; set; } = "";
    public RoleList()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        BackColor = Theme.Background; TabStop = true; AccessibleName = "Roles";
        Controls.Add(scroll);
        scroll.ValueChanged += () => { hover = -1; Invalidate(); };
        scroll.WheelMoved += Wheel;
        Resize += (_, _) => UpdateExtent();
    }
    private float K => DeviceDpi / 96f;
    private int RowHeight => (int)(60 * K);
    private int Gutter => (int)(16 * K);
    public void SetRows(IEnumerable<(PersonCredit, ChannelItem?)> source)
    { rows = source.ToList(); hover = selected = -1; scroll.SetValue(0); UpdateExtent(); }
    private void UpdateExtent() { scroll.Configure(rows.Count * RowHeight + (int)(8 * K), ClientSize.Height); Invalidate(); }
    private int Hit(Point p)
    {
        if (p.X >= ClientSize.Width - scroll.Width) return -1;
        int i = (p.Y + scroll.Value) / RowHeight;
        return i >= 0 && i < rows.Count ? i : -1;
    }
    private void Wheel(int delta)
    {
        wheelDelta += delta;
        int steps = wheelDelta / SystemInformation.MouseWheelScrollDelta; wheelDelta %= SystemInformation.MouseWheelScrollDelta;
        scroll.SetValue(scroll.Value - steps * RowHeight * 3);
    }
    protected override void OnMouseWheel(MouseEventArgs e) { base.OnMouseWheel(e); if (e is HandledMouseEventArgs h) h.Handled = true; Wheel(e.Delta); }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        int i = Hit(e.Location);
        if (i == hover) return;
        hover = i; Cursor = i >= 0 && rows[i].Card != null ? Cursors.Hand : Cursors.Default; Invalidate();
    }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); if (hover >= 0) { hover = -1; Invalidate(); } }
    protected override void OnMouseClick(MouseEventArgs e)
    {
        base.OnMouseClick(e); Focus();
        int i = Hit(e.Location); if (i < 0) return;
        selected = i; Invalidate();
        if (e.Button == MouseButtons.Left && rows[i].Card is ChannelItem card) OpenRequested?.Invoke(card);
    }
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Up or Keys.Down or Keys.PageUp or Keys.PageDown or Keys.Home or Keys.End || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (rows.Count == 0) return;
        int page = Math.Max(1, ClientSize.Height / RowHeight);
        int next = e.KeyCode switch { Keys.Down => selected + 1, Keys.Up => selected - 1, Keys.PageDown => selected + page, Keys.PageUp => selected - page, Keys.Home => 0, Keys.End => rows.Count - 1, _ => int.MinValue };
        if (next != int.MinValue)
        {
            selected = Math.Clamp(selected < 0 && next < 0 ? 0 : next, 0, rows.Count - 1);
            int top = selected * RowHeight;
            if (top < scroll.Value) scroll.SetValue(top); else if (top + RowHeight > scroll.Value + ClientSize.Height) scroll.SetValue(top + RowHeight - ClientSize.Height);
            Invalidate(); e.Handled = true;
        }
        if (e.KeyCode == Keys.Enter && selected >= 0 && rows[selected].Card is ChannelItem card) { OpenRequested?.Invoke(card); e.Handled = true; }
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        if (rows.Count == 0)
        {
            TextRenderer.DrawText(g, EmptyMessage, lineFont, Rectangle.Inflate(ClientRectangle, -(int)(24 * K), 0), Theme.Muted, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.WordBreak);
            return;
        }
        int width = ClientSize.Width - scroll.Width - Gutter * 2, yearWidth = (int)(64 * K);
        int first = Math.Max(0, scroll.Value / RowHeight), last = Math.Min(rows.Count, first + ClientSize.Height / RowHeight + 2);
        var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix | TextFormatFlags.VerticalCenter;
        for (int i = first; i < last; i++)
        {
            var (credit, card) = rows[i];
            var row = new Rectangle(Gutter, i * RowHeight - scroll.Value + (int)(2 * K), width, RowHeight - (int)(4 * K));
            if (i == hover || i == selected)
            {
                using var path = Theme.Round(row, 10 * K);
                using var fill = new SolidBrush(card != null && i == hover ? Theme.Hover : Theme.Surface); g.FillPath(fill, path);
                if (i == selected && Focused) { using var pen = new Pen(Color.FromArgb(200, Theme.Accent), 1.5f * K); g.DrawPath(pen, path); }
            }
            TextRenderer.DrawText(g, credit.Year?.ToString() ?? "—", yearFont, new Rectangle(row.X + (int)(10 * K), row.Y, yearWidth, row.Height), Theme.Muted, flags);
            int pillWidth = card != null ? (int)(92 * K) : 0;
            int textX = row.X + (int)(10 * K) + yearWidth, textWidth = Math.Max(1, row.Right - textX - pillWidth - (int)(16 * K));
            TextRenderer.DrawText(g, credit.Title, titleFont, new Rectangle(textX, row.Y + (int)(6 * K), textWidth, (int)(24 * K)), card != null ? Theme.Accent : Theme.Text, flags);
            string line = string.Join("  ·  ", new[] { credit.Character.Length > 0 ? "as " + credit.Character : "", credit.Kind }.Where(s => s.Length > 0));
            TextRenderer.DrawText(g, line, lineFont, new Rectangle(textX, row.Y + (int)(30 * K), textWidth, (int)(20 * K)), Theme.Muted, flags);
            if (card != null)
            {
                var pill = new Rectangle(row.Right - pillWidth - (int)(10 * K), row.Y + (row.Height - (int)(28 * K)) / 2, pillWidth, (int)(28 * K));
                using var path = Theme.Round(pill, 8 * K); using var fill = new SolidBrush(Theme.ActiveFill); g.FillPath(fill, path);
                TextRenderer.DrawText(g, "▶  Open", pillFont, pill, Theme.Accent, TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.SingleLine);
            }
        }
    }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { titleFont.Dispose(); lineFont.Dispose(); yearFont.Dispose(); pillFont.Dispose(); }
        base.Dispose(disposing);
    }
}
