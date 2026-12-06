using System.Drawing.Drawing2D;

namespace STREAM;

/// <summary>A theme: five base colors as hex (so it saves cleanly to settings). Every other shade is derived.</summary>
public sealed class ThemePalette
{
    public string Name { get; set; } = "";
    public string Background { get; set; } = "#0F111A";
    public string Surface { get; set; } = "#181B28";
    public string Accent { get; set; } = "#00F2FE";
    public string Text { get; set; } = "#FFFFFF";
    public string Muted { get; set; } = "#8C92AC";
    public ThemePalette Copy(string name) => new() { Name = name, Background = Background, Surface = Surface, Accent = Accent, Text = Text, Muted = Muted };
}

// The live palette. Controls read these colors when they paint (so a theme change repaints correctly), and
// colors already assigned to control properties are swapped by Recolor when the theme changes.
internal static class Theme
{
    public static readonly ThemePalette[] BuiltIn =
    {
        new() { Name = "Midnight", Background = "#0F111A", Surface = "#181B28", Accent = "#00F2FE", Text = "#FFFFFF", Muted = "#8C92AC" },
        new() { Name = "Ember", Background = "#140F0E", Surface = "#221917", Accent = "#FF7A45", Text = "#FFF4EE", Muted = "#A8948C" },
        new() { Name = "Forest", Background = "#0C1310", Surface = "#15201B", Accent = "#4ADE80", Text = "#F0FFF6", Muted = "#8BA597" },
        new() { Name = "Royal", Background = "#100D1B", Surface = "#1C1730", Accent = "#A78BFA", Text = "#F5F3FF", Muted = "#9C94B8" },
        new() { Name = "Rose", Background = "#150D12", Surface = "#24161E", Accent = "#FF5C9D", Text = "#FFF0F6", Muted = "#A88E9B" },
        new() { Name = "Graphite", Background = "#111111", Surface = "#1D1D1F", Accent = "#F5C542", Text = "#F5F5F5", Muted = "#9A9A9E" },
        new() { Name = "Ocean", Background = "#0A1220", Surface = "#122036", Accent = "#3B9EFF", Text = "#EEF5FF", Muted = "#8A9BB5" },
        new() { Name = "Daylight", Background = "#EEF1F6", Surface = "#FFFFFF", Accent = "#0A6CFF", Text = "#141821", Muted = "#5F6878" },
    };
    public static string Name { get; private set; } = "Midnight";
    public static Color Background { get; private set; }
    public static Color Surface { get; private set; }
    public static Color Accent { get; private set; }
    public static Color Text { get; private set; }
    public static Color Muted { get; private set; }
    // Derived shades, mixed toward the text color so they work on dark and light themes alike.
    public static Color Raised { get; private set; }      // buttons
    public static Color Hover { get; private set; }       // hovered buttons
    public static Color Input { get; private set; }       // text boxes
    public static Color Border { get; private set; }
    public static Color ActiveFill { get; private set; }  // selected button / row
    public static Color Track { get; private set; }       // scroll track
    public static Color Thumb { get; private set; }       // scroll thumb
    public static Color Initials { get; private set; }    // card placeholder letters
    public static Color ArtEnd { get; private set; }      // card placeholder gradient end
    /// <summary>Increments on every change, for controls that cache rendered surfaces.</summary>
    public static int Version { get; private set; }

    static Theme() => Set(BuiltIn[0]);

    public static Color Parse(string hex, Color fallback)
    {
        try { var c = ColorTranslator.FromHtml(hex.Trim()); return Color.FromArgb(255, c.R, c.G, c.B); }
        catch (Exception ex) when (ex is ArgumentException or FormatException or IndexOutOfRangeException) { return fallback; }
    }
    public static string Hex(Color c) => $"#{c.R:X2}{c.G:X2}{c.B:X2}";
    public static Color Mix(Color a, Color b, float t) => Color.FromArgb(255, (int)(a.R + (b.R - a.R) * t), (int)(a.G + (b.G - a.G) * t), (int)(a.B + (b.B - a.B) * t));
    public static bool IsLight(Color c) => (c.R * 299 + c.G * 587 + c.B * 114) / 1000 > 150;

    private static Color[] Roles() => new[] { Background, Surface, Accent, Text, Muted, Raised, Hover, Input, Border, ActiveFill, Track, Thumb, Initials, ArtEnd };
    private static void Set(ThemePalette p)
    {
        var d = BuiltIn[0];
        Name = p.Name;
        Background = Parse(p.Background, Parse(d.Background, Color.Black));
        Surface = Parse(p.Surface, Parse(d.Surface, Color.Black));
        Accent = Parse(p.Accent, Parse(d.Accent, Color.Cyan));
        Text = Parse(p.Text, Color.White);
        Muted = Parse(p.Muted, Color.Gray);
        bool light = IsLight(Surface);
        // Light themes: buttons sit a shade darker than the page so they read on white panels and the background alike.
        Raised = light ? Mix(Background, Text, 0.06f) : Mix(Surface, Text, 0.045f);
        Hover = light ? Mix(Background, Text, 0.12f) : Mix(Surface, Text, 0.1f);
        Input = light ? Mix(Background, Text, 0.03f) : Mix(Background, Surface, 0.45f);
        Border = Mix(Surface, Text, light ? 0.18f : 0.16f);
        ActiveFill = Mix(Surface, Accent, light ? 0.14f : 0.18f);
        Track = Mix(Surface, Text, 0.03f);
        Thumb = Mix(Surface, Accent, 0.5f);
        Initials = Mix(Text, Accent, 0.2f);
        ArtEnd = Mix(Background, Surface, 0.6f);
        Version++;
    }

    /// <summary>Makes <paramref name="palette"/> the live theme and recolors every open window.</summary>
    public static void Apply(ThemePalette palette, Control? alsoRecolor = null)
    {
        var before = Roles();
        Set(palette);
        var after = Roles();
        var map = new Dictionary<int, Color>();
        for (int i = 0; i < before.Length; i++) map.TryAdd(before[i].ToArgb(), after[i]);
        // Plain white text (ForeColor = Color.White) follows the text color too.
        map.TryAdd(Color.White.ToArgb(), Text);
        var roots = Application.OpenForms.Cast<Control>().ToList();
        if (alsoRecolor != null && !roots.Contains(alsoRecolor)) roots.Add(alsoRecolor);
        foreach (var root in roots) { root.SuspendLayout(); Recolor(root, map); root.ResumeLayout(); root.Invalidate(true); }
    }
    private static Color Swap(Color c, Dictionary<int, Color> map) => c.A == 255 && map.TryGetValue(c.ToArgb(), out var n) ? n : c;
    private static void Recolor(Control control, Dictionary<int, Color> map)
    {
        if (control.GetType().Name == "VideoView") return; // video stays black
        control.BackColor = Swap(control.BackColor, map);
        control.ForeColor = Swap(control.ForeColor, map);
        if (control is DataGridView grid)
            foreach (var style in new[] { grid.DefaultCellStyle, grid.ColumnHeadersDefaultCellStyle, grid.RowHeadersDefaultCellStyle, grid.AlternatingRowsDefaultCellStyle })
            {
                style.BackColor = Swap(style.BackColor, map); style.ForeColor = Swap(style.ForeColor, map);
                style.SelectionBackColor = Swap(style.SelectionBackColor, map); style.SelectionForeColor = Swap(style.SelectionForeColor, map);
            }
        if (control is DataGridView g2) { g2.BackgroundColor = Swap(g2.BackgroundColor, map); g2.GridColor = Swap(g2.GridColor, map); }
        foreach (Control child in control.Controls) Recolor(child, map);
    }

    public static GraphicsPath Round(RectangleF r, float radius = 14)
    {
        var p = new GraphicsPath();
        if (r.Width <= 0 || r.Height <= 0) return p;
        float d = Math.Min(radius * 2, Math.Min(r.Width, r.Height));
        p.AddArc(r.X, r.Y, d, d, 180, 90); p.AddArc(r.Right-d, r.Y, d, d, 270, 90);
        p.AddArc(r.Right-d, r.Bottom-d, d, d, 0, 90); p.AddArc(r.X, r.Bottom-d, d, d, 90, 90); p.CloseFigure(); return p;
    }
}
