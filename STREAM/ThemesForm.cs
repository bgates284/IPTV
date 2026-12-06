using System.Drawing.Drawing2D;

namespace STREAM;

// Themes: pick a built-in or custom theme (applied live as you click), or create and edit your own.
// Built-in themes are read-only; "New theme" makes an editable copy of the selected one. Cancel restores
// the theme and custom themes as they were when the dialog opened.
internal sealed class ThemesForm : Form
{
    private readonly AppSettings settings;
    private readonly Action save;
    private readonly List<ThemePalette> customs;
    private readonly string originalName;
    private readonly List<ThemePalette> originalCustoms;
    private readonly ThemeList list = new() { Dock = DockStyle.Fill };
    private readonly TextBox name = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, MaxLength = 40 };
    private readonly Label note = new() { Dock = DockStyle.Top, Height = 52, ForeColor = Theme.Muted };
    private readonly ModernButton delete = new() { Text = "Delete", Width = 110 };
    private readonly List<(string Role, ColorSwatch Swatch, TextBox Hex)> rows = new();
    private readonly Panel editor = new() { Dock = DockStyle.Fill, Padding = new Padding(24, 0, 0, 0) };
    private bool loading, committed;

    private static readonly (string Role, string Label)[] Roles =
    {
        ("Background", "Background"), ("Surface", "Panels and cards"), ("Accent", "Accent"), ("Text", "Text"), ("Muted", "Secondary text"),
    };

    public ThemesForm(AppSettings settings, Action save)
    {
        this.settings = settings; this.save = save;
        originalName = settings.ThemeName;
        originalCustoms = settings.CustomThemes.Select(t => t.Copy(t.Name)).ToList();
        customs = settings.CustomThemes.Select(t => t.Copy(t.Name)).ToList();
        // Laid out in 96-DPI units and scaled to the display, so it reads the same at any Windows scale setting.
        SuspendLayout();
        AutoScaleDimensions = new SizeF(96F, 96F); AutoScaleMode = AutoScaleMode.Dpi;
        Text = "Themes"; ClientSize = new Size(860, 620);
        BackColor = Theme.Background; ForeColor = Theme.Text; Font = new Font("Segoe UI", 11);
        StartPosition = FormStartPosition.CenterParent; FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false; ShowInTaskbar = false;
        Padding = new Padding(26);
        var title = new Label { Text = "Themes", Dock = DockStyle.Top, Height = 54, Font = new Font("Segoe UI", 22, FontStyle.Bold) };
        var help = new Label { Text = "Click a theme to try it. Make your own with New theme.", Dock = DockStyle.Top, Height = 38, ForeColor = Theme.Muted };

        var left = new Panel { Dock = DockStyle.Left, Width = 330 };
        var listActions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 58, Padding = new Padding(0, 10, 0, 0) };
        var create = new ModernButton { Text = "+  New theme", Width = 160 };
        create.Click += (_, _) => NewTheme();
        delete.Click += (_, _) => DeleteTheme();
        listActions.Controls.Add(create); listActions.Controls.Add(delete);
        left.Controls.Add(list); left.Controls.Add(listActions);

        // Editor: name, then one row per base color (swatch opens the color picker; or type a hex code).
        var fields = new TableLayoutPanel { Dock = DockStyle.Top, Height = 6 * 56, ColumnCount = 3, RowCount = 6 };
        fields.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 170)); fields.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute, 64)); fields.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
        for (int i = 0; i < 6; i++) fields.RowStyles.Add(new RowStyle(SizeType.Absolute, 56));
        fields.Controls.Add(new Label { Text = "Name", ForeColor = Theme.Muted, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft }, 0, 0);
        var nameBox = new RoundedInputPanel { Dock = DockStyle.Fill, Margin = new Padding(0, 6, 0, 6) }; nameBox.Controls.Add(name);
        fields.Controls.Add(nameBox, 1, 0); fields.SetColumnSpan(nameBox, 2);
        for (int i = 0; i < Roles.Length; i++)
        {
            var (role, label) = Roles[i];
            var swatch = new ColorSwatch { Dock = DockStyle.Fill, Margin = new Padding(0, 8, 14, 8), AccessibleName = label + " color" };
            var hex = new TextBox { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, MaxLength = 7, AccessibleName = label + " hex" };
            var hexBox = new RoundedInputPanel { Dock = DockStyle.Fill, Margin = new Padding(0, 6, 0, 6) }; hexBox.Controls.Add(hex);
            fields.Controls.Add(new Label { Text = label, ForeColor = Theme.Muted, Dock = DockStyle.Fill, TextAlign = ContentAlignment.MiddleLeft }, 0, i + 1);
            fields.Controls.Add(swatch, 1, i + 1); fields.Controls.Add(hexBox, 2, i + 1);
            swatch.Click += (_, _) => PickColor(role);
            hex.TextChanged += (_, _) => { if (!loading && TryHex(hex.Text, out var c)) SetColor(role, c, fromHex: true); };
            hex.Leave += (_, _) => ShowEditor();
            rows.Add((role, swatch, hex));
        }
        editor.Controls.Add(note); editor.Controls.Add(fields);

        var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 58, FlowDirection = FlowDirection.RightToLeft, Padding = new Padding(0, 10, 0, 0) };
        var done = new ModernButton { Text = "Done", Active = true, Width = 120 };
        done.Click += (_, _) => { Commit(); DialogResult = DialogResult.OK; };
        var cancel = new ModernButton { Text = "Cancel", Width = 110, DialogResult = DialogResult.Cancel };
        footer.Controls.Add(done); footer.Controls.Add(cancel);
        Controls.Add(editor); Controls.Add(left); Controls.Add(help); Controls.Add(title); Controls.Add(footer);
        CancelButton = cancel;

        name.TextChanged += (_, _) => Rename();
        list.Picked += palette => { Theme.Apply(palette); ShowEditor(); };
        RefreshList(Find(settings.ThemeName));
        ShowEditor();
        ResumeLayout(false); PerformLayout(); // applies the DPI scaling
    }

    private IEnumerable<ThemePalette> All => Theme.BuiltIn.Concat(customs);
    private bool IsCustom(ThemePalette p) => customs.Contains(p);
    private ThemePalette Find(string themeName) => All.FirstOrDefault(t => t.Name.Equals(themeName, StringComparison.OrdinalIgnoreCase)) ?? Theme.BuiltIn[0];
    private void RefreshList(ThemePalette select) { list.SetItems(All.ToList(), customs, select); }

    private void ShowEditor()
    {
        var p = list.Selected; if (p == null) return;
        loading = true;
        bool custom = IsCustom(p);
        name.Text = p.Name; name.ReadOnly = !custom;
        foreach (var (role, swatch, hex) in rows)
        {
            var c = Theme.Parse(Get(p, role), Color.Black);
            swatch.Color = c; swatch.Enabled = custom; hex.Text = Theme.Hex(c); hex.ReadOnly = !custom;
        }
        delete.Enabled = custom;
        note.Text = custom ? "Changes apply as you edit. Click a swatch to pick a color, or type a hex code like #00F2FE."
                           : "Built-in themes can't be changed. Click New theme to make an editable copy of this one.";
        loading = false;
    }
    private static string Get(ThemePalette p, string role) => role switch { "Background" => p.Background, "Surface" => p.Surface, "Accent" => p.Accent, "Text" => p.Text, _ => p.Muted };
    private static void Put(ThemePalette p, string role, string hex)
    {
        switch (role) { case "Background": p.Background = hex; break; case "Surface": p.Surface = hex; break; case "Accent": p.Accent = hex; break; case "Text": p.Text = hex; break; default: p.Muted = hex; break; }
    }
    private static bool TryHex(string text, out Color color)
    {
        color = Color.Empty; text = text.Trim();
        if (!text.StartsWith('#')) text = "#" + text;
        if (text.Length != 7 || !text.Skip(1).All(Uri.IsHexDigit)) return false;
        color = Theme.Parse(text, Color.Empty); return color != Color.Empty;
    }
    private void SetColor(string role, Color color, bool fromHex = false)
    {
        var p = list.Selected; if (p == null || !IsCustom(p)) return;
        Put(p, role, Theme.Hex(color));
        var row = rows.First(r => r.Role == role); row.Swatch.Color = color;
        if (!fromHex) { loading = true; row.Hex.Text = Theme.Hex(color); loading = false; }
        Theme.Apply(p); list.Invalidate();
    }
    private void PickColor(string role)
    {
        var p = list.Selected; if (p == null || !IsCustom(p)) return;
        using var dialog = new ColorDialog { FullOpen = true, AnyColor = true, Color = Theme.Parse(Get(p, role), Color.Black) };
        if (dialog.ShowDialog(this) == DialogResult.OK) SetColor(role, dialog.Color);
    }
    private string UniqueName(string wanted, ThemePalette? self = null)
    {
        string baseName = string.IsNullOrWhiteSpace(wanted) ? "My theme" : wanted.Trim(), candidate = baseName;
        for (int n = 2; All.Any(t => t != self && t.Name.Equals(candidate, StringComparison.OrdinalIgnoreCase)); n++) candidate = $"{baseName} {n}";
        return candidate;
    }
    private void NewTheme()
    {
        var source = list.Selected ?? Theme.BuiltIn[0];
        var copy = source.Copy(UniqueName(IsCustom(source) ? source.Name : "My " + source.Name));
        customs.Add(copy); RefreshList(copy); Theme.Apply(copy); ShowEditor();
        name.Focus(); name.SelectAll();
    }
    private void Rename()
    {
        var p = list.Selected; if (loading || p == null || !IsCustom(p)) return;
        p.Name = UniqueName(name.Text, p); list.Invalidate();
    }
    private void DeleteTheme()
    {
        var p = list.Selected; if (p == null || !IsCustom(p)) return;
        if (MessageBox.Show(this, $"Delete the theme \"{p.Name}\"?", "Delete theme", MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return;
        customs.Remove(p); var next = Theme.BuiltIn[0]; RefreshList(next); Theme.Apply(next); ShowEditor();
    }
    private void Commit()
    {
        committed = true;
        var chosen = list.Selected ?? Theme.BuiltIn[0];
        settings.ThemeName = chosen.Name; settings.CustomThemes = customs.Select(t => t.Copy(t.Name)).ToList();
        save();
    }
    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        // Closed without Done: put back the theme that was active when the dialog opened.
        if (!committed) Theme.Apply(originalCustoms.Concat(Theme.BuiltIn).FirstOrDefault(t => t.Name.Equals(originalName, StringComparison.OrdinalIgnoreCase)) ?? Theme.BuiltIn[0]);
        base.OnFormClosed(e);
    }
    /// <summary>The saved theme (custom or built-in) for these settings.</summary>
    public static ThemePalette Saved(AppSettings settings) =>
        Theme.BuiltIn.Concat(settings.CustomThemes).FirstOrDefault(t => t.Name.Equals(settings.ThemeName, StringComparison.OrdinalIgnoreCase)) ?? Theme.BuiltIn[0];
}

// A clickable color chip for the theme editor.
internal sealed class ColorSwatch : Control
{
    private Color color = Color.Black;
    public ColorSwatch() { SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw, true); Cursor = Cursors.Hand; }
    [System.ComponentModel.Browsable(false), System.ComponentModel.DesignerSerializationVisibility(System.ComponentModel.DesignerSerializationVisibility.Hidden)]
    public Color Color { get => color; set { color = value; Invalidate(); } }
    protected override void OnEnabledChanged(EventArgs e) { base.OnEnabledChanged(e); Cursor = Enabled ? Cursors.Hand : Cursors.Default; Invalidate(); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        var r = new RectangleF(1, 1, Width - 3, Height - 3);
        using var path = Theme.Round(r, 8); using var fill = new SolidBrush(color); e.Graphics.FillPath(fill, path);
        using var pen = new Pen(Enabled ? Theme.Border : Color.FromArgb(90, Theme.Border), 1.5f); e.Graphics.DrawPath(pen, path);
    }
}

// The theme list: name, "Custom" tag, and the five colors as chips. Click or arrow keys select.
internal sealed class ThemeList : Control
{
    private List<ThemePalette> items = new();
    private HashSet<ThemePalette> custom = new();
    private int selected, scroll;
    public event Action<ThemePalette>? Picked;
    public ThemePalette? Selected => selected >= 0 && selected < items.Count ? items[selected] : null;
    public ThemeList()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        TabStop = true; Cursor = Cursors.Hand;
    }
    private float K => DeviceDpi / 96f;
    private int RowHeight => (int)(62 * K);
    public void SetItems(List<ThemePalette> themes, IEnumerable<ThemePalette> customThemes, ThemePalette select)
    {
        items = themes; custom = customThemes.ToHashSet(); selected = Math.Max(0, items.IndexOf(select)); EnsureVisible(); Invalidate();
    }
    private void EnsureVisible()
    {
        int top = selected * RowHeight, max = Math.Max(0, items.Count * RowHeight - Height);
        if (top < scroll) scroll = top; else if (top + RowHeight > scroll + Height) scroll = top + RowHeight - Height;
        scroll = Math.Clamp(scroll, 0, max);
    }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.Clear(Theme.Background);
        using var nameFont = new Font("Segoe UI", 11, FontStyle.Bold); using var tagFont = new Font("Segoe UI", 8.5f);
        for (int i = 0; i < items.Count; i++)
        {
            var r = new Rectangle(0, i * RowHeight - scroll, Width - (int)(10 * K), RowHeight - (int)(8 * K));
            if (r.Bottom < 0 || r.Top > Height) continue;
            var p = items[i]; bool isSelected = i == selected;
            using (var path = Theme.Round(r, 12 * K)) using (var fill = new SolidBrush(isSelected ? Theme.ActiveFill : Theme.Surface)) g.FillPath(fill, path);
            if (isSelected) using (var path = Theme.Round(RectangleF.Inflate(r, -1, -1), 12 * K)) using (var pen = new Pen(Theme.Accent, 1.6f * K)) g.DrawPath(pen, path);
            var textArea = new Rectangle(r.X + (int)(14 * K), r.Y, r.Width - (int)(112 * K), r.Height);
            bool tagged = custom.Contains(p);
            TextRenderer.DrawText(g, p.Name, nameFont, tagged ? textArea with { Height = r.Height * 3 / 5 } : textArea, isSelected ? Theme.Accent : Theme.Text, TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.SingleLine | TextFormatFlags.NoPrefix);
            if (tagged) TextRenderer.DrawText(g, "Custom", tagFont, new Rectangle(textArea.X, r.Y + r.Height / 2, textArea.Width, r.Height / 2 - (int)(4 * K)), Theme.Muted, TextFormatFlags.Top | TextFormatFlags.SingleLine);
            // Five chips: background, surface, accent, text, muted.
            float chip = 14 * K, x = r.Right - 5 * (chip + 3 * K) - 10 * K, y = r.Y + (r.Height - chip) / 2f;
            foreach (var hex in new[] { p.Background, p.Surface, p.Accent, p.Text, p.Muted })
            {
                using var b = new SolidBrush(Theme.Parse(hex, Color.Black)); g.FillEllipse(b, x, y, chip, chip);
                using var ring = new Pen(Theme.Border, 1); g.DrawEllipse(ring, x, y, chip, chip);
                x += chip + 3 * K;
            }
        }
    }
    private void Pick(int index)
    {
        if (index < 0 || index >= items.Count) return;
        bool changed = index != selected; selected = index; EnsureVisible(); Invalidate();
        if (changed) Picked?.Invoke(items[index]);
    }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); Focus(); int i = (e.Y + scroll) / RowHeight; if (i < items.Count) Pick(i); }
    protected override void OnMouseWheel(MouseEventArgs e) { base.OnMouseWheel(e); scroll = Math.Clamp(scroll - e.Delta / 3, 0, Math.Max(0, items.Count * RowHeight - Height)); Invalidate(); }
    protected override bool IsInputKey(Keys keyData) => keyData is Keys.Up or Keys.Down || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (e.KeyCode == Keys.Down) Pick(selected + 1); else if (e.KeyCode == Keys.Up) Pick(selected - 1);
    }
    protected override void OnResize(EventArgs e) { base.OnResize(e); EnsureVisible(); }
}
