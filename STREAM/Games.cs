using System.Diagnostics;
using System.Drawing.Drawing2D;
using System.Text.Json;

namespace STREAM;

// Best scores per game, kept with the rest of STREAM's local data.
internal static class GameScores
{
    private static readonly string FilePath = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "IPTVDashboard", "games.json");
    private static Dictionary<string, int>? scores;
    private static Dictionary<string, int> All
    {
        get
        {
            if (scores != null) return scores;
            try { scores = File.Exists(FilePath) ? JsonSerializer.Deserialize<Dictionary<string, int>>(File.ReadAllText(FilePath)) : null; }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException) { }
            return scores ??= new();
        }
    }
    public static int Best(string game) => All.TryGetValue(game, out int best) ? best : 0;
    /// <summary>Records a score; true if it is a new best.</summary>
    public static bool Submit(string game, int score)
    {
        if (score <= Best(game)) return false;
        All[game] = score;
        try { Directory.CreateDirectory(Path.GetDirectoryName(FilePath)!); File.WriteAllText(FilePath, JsonSerializer.Serialize(All)); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { }
        return true;
    }
}

/// <summary>A game in the menu. Create makes its control: a GameBase, or a WebGameHost for a game that is a web page.</summary>
internal sealed record GameInfo(string Title, string Tagline, string Help, Func<Control> Create, Action<Graphics, RectangleF> Preview)
{
    /// <summary>The line at the foot of the tile, in place of the best score.</summary>
    public string Note { get; init; } = "";
    /// <summary>The heading the tile is listed under in Games.</summary>
    public string Section { get; init; } = "";
}

// The consoles' tiles. Their names, help, pictures and colours are in games/nintendo/consoles.json, which STREAM.Web's
// Games reads too; each picture is a photo of the console's controller (or the machine) on a transparent background.
internal static class ConsoleTiles
{
    public sealed record Console(string Id, string Title, string Tagline, string Help, Action<Graphics, RectangleF> Draw);
    public static IReadOnlyList<Console> All { get; } = Load();

    private static List<Console> Load()
    {
        var list = new List<Console>();
        try
        {
            string folder = Path.Combine(AppContext.BaseDirectory, "games", "nintendo");
            using var doc = JsonDocument.Parse(File.ReadAllText(Path.Combine(folder, "consoles.json")));
            foreach (var c in doc.RootElement.GetProperty("consoles").EnumerateArray())
            {
                string text(string name) => c.TryGetProperty(name, out var v) ? v.GetString() ?? "" : "";
                var bg = c.GetProperty("bg").EnumerateArray().Select(ColorOf).ToArray();
                Image? photo = null;
                try { photo = Image.FromFile(Path.Combine(folder, text("image").Replace('/', Path.DirectorySeparatorChar))); }
                catch (Exception e) when (e is IOException or OutOfMemoryException or ArgumentException) { Debug.WriteLine(e); }
                list.Add(new(text("id"), text("title"), text("tagline"), text("help"), (g, r) => Picture(g, r, bg, photo)));
            }
        }
        catch (Exception e) { Debug.WriteLine(e); }
        return list;
    }

    private static Color ColorOf(JsonElement e)
    {
        string s = e.GetString()!.TrimStart('#'); int v(int at) => Convert.ToInt32(s.Substring(at, 2), 16);
        return Color.FromArgb(s.Length >= 8 ? v(6) : 255, v(0), v(2), v(4));
    }

    // The tile's colours, a soft light behind the middle (so dark controllers stand out), and the photo, fitted and centred.
    private static void Picture(Graphics g, RectangleF r, Color[] bg, Image? photo)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r);
        using (var back = new LinearGradientBrush(r, bg[0], bg[1], 60f)) g.FillRectangle(back, r);
        using (var glow = new GraphicsPath())
        {
            glow.AddEllipse(r.X + r.Width * 0.12f, r.Y - r.Height * 0.05f, r.Width * 0.76f, r.Height * 1.1f);
            using var light = new PathGradientBrush(glow) { CenterColor = Color.FromArgb(78, 255, 255, 255), SurroundColors = [Color.FromArgb(0, 255, 255, 255)] };
            g.FillPath(light, glow);
        }
        if (photo != null)
        {
            float k = Math.Min(r.Width * 0.84f / photo.Width, r.Height * 0.84f / photo.Height), w = photo.Width * k, h = photo.Height * k;
            g.InterpolationMode = InterpolationMode.HighQualityBicubic; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
            g.DrawImage(photo, r.X + (r.Width - w) / 2, r.Y + (r.Height - h) / 2, w, h);
        }
        g.Restore(state);
    }
}

// Shared game loop: fixed logical play area scaled to fit, ~60 fps timer, Space to start, P to pause,
// automatic pause when hidden, and ready / paused / game-over overlays.
internal abstract class GameBase : Control
{
    protected enum Phase { Ready, Playing, Paused, Over }
    protected Phase phase = Phase.Ready;
    protected readonly Random rng = new();
    protected int score;
    protected bool newBest;
    private readonly System.Windows.Forms.Timer timer = new() { Interval = 15 };
    private readonly Stopwatch clock = new();
    private double last;
    protected static Color Accent => Theme.Accent; protected static Color Muted => Theme.Muted;
    protected static readonly Color Pink = Color.FromArgb(255, 77, 141), Violet = Color.FromArgb(155, 109, 255), Amber = Color.FromArgb(255, 184, 77), Mint = Color.FromArgb(72, 230, 160);

    public abstract string Title { get; }
    protected abstract SizeF Logical { get; }
    protected abstract void Restart();
    protected abstract void Step(float dt);
    protected abstract void Render(Graphics g);
    /// <summary>Player 1's input: the keyboard, the mouse and the first controller.</summary>
    protected virtual void Key(Keys key, bool down) { }
    /// <summary>Player 2's input, with the same keys player 1 uses: the second controller, or W A S D, F and G on the keyboard.</summary>
    protected virtual void Key2(Keys key, bool down) { }
    /// <summary>The key a controller button stands for in this game. Directions are the arrow keys; Ⓐ is Space.</summary>
    protected virtual Keys PadKey(Pad button) => button switch
    {
        Pad.Up => Keys.Up, Pad.Down => Keys.Down, Pad.Left => Keys.Left, Pad.Right => Keys.Right, Pad.A => Keys.Space, _ => Keys.None,
    };
    /// <summary>Whether held left and right repeat, as a held key does (Stackfall moves a piece along).</summary>
    protected virtual bool RepeatSideways => false;
    protected virtual string OverTitle => "Game over";
    protected virtual string ScoreLine => $"Score {score:N0}   ·   Best {GameScores.Best(Title):N0}";
    /// <summary>What two players do together, for the start screen: "versus" or "together".</summary>
    protected virtual string TwoPlayerMode => "together";
    /// <summary>1 or 2. A second player joins on the start screen (Ⓐ on a second controller, or 2 on the keyboard).</summary>
    protected int players = 1;
    protected bool Two => players == 2;
    protected static readonly Color P2Color = Color.FromArgb(255, 77, 141);

    /// <summary>The player asked to leave (Ⓑ on the start, pause or game-over screen).</summary>
    public event EventHandler? BackRequested;

    private readonly Pad[] padHeld = new Pad[2];
    private readonly float[] repeatIn = new float[2];

    protected GameBase()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        BackColor = Theme.Background; TabStop = true;
        GamePads.Start();
        for (int p = 0; p < 2; p++) padHeld[p] = GamePads.Read(p); // the press that opened the game doesn’t also start it
        // The loop runs for the game's lifetime (games are disposed when closed); while the game is not on
        // screen it only pauses, so returning shows the pause overlay instead of a lost game.
        timer.Tick += (_, _) =>
        {
            double now = clock.Elapsed.TotalSeconds; float dt = (float)Math.Min(0.05, now - last); last = now;
            if (!Visible) { if (phase == Phase.Playing) Pause(); return; }
            // Controllers work while the app is in front, even if keyboard focus has wandered off the game.
            if (FindForm() is { } form && Form.ActiveForm == form) PollPads(dt);
            if (phase == Phase.Playing) Step(dt);
            Invalidate();
        };
        clock.Start(); timer.Start();
    }

    private void PollPads(float dt)
    {
        for (int p = 0; p < 2; p++)
        {
            Pad now = GamePads.Read(p), was = padHeld[p], pressed = now & ~was;
            if (phase != Phase.Playing)
            {
                padHeld[p] = now;
                if (phase is Phase.Ready or Phase.Over)
                {
                    // A second controller joins with Ⓐ or Start, and leaves again with Ⓑ.
                    if (p == 1 && (pressed & (Pad.A | Pad.Start)) != 0 && !Two) { players = 2; continue; }
                    if (p == 1 && (pressed & Pad.B) != 0 && Two) { players = 1; continue; }
                    if ((pressed & (Pad.A | Pad.Start)) != 0) { Begin(); return; }
                    if (p == 0 && (pressed & Pad.B) != 0) { BackRequested?.Invoke(this, EventArgs.Empty); return; }
                }
                else if (phase == Phase.Paused)
                {
                    if ((pressed & (Pad.A | Pad.Start)) != 0) { Resume(); return; }
                    if ((pressed & Pad.B) != 0) { BackRequested?.Invoke(this, EventArgs.Empty); return; }
                }
                continue;
            }
            if ((pressed & Pad.Start) != 0) { Pause(); return; }
            if (p == 1 && !Two) { padHeld[p] = now; continue; }
            Pad changed = now ^ was;
            foreach (Pad b in Buttons)
            {
                if ((changed & b) == 0) continue;
                var key = PadKey(b);
                if (key != Keys.None) Send(p, key, (now & b) != 0);
                if (phase != Phase.Playing) { padHeld[p] = now; return; }
            }
            padHeld[p] = now;
            // Held left or right repeats like a held key, after a short wait.
            Pad side = now & (Pad.Left | Pad.Right);
            if (!RepeatSideways || side == Pad.None || (pressed & side) != 0) { repeatIn[p] = 0.17f; continue; }
            if ((repeatIn[p] -= dt) <= 0) { repeatIn[p] = 0.05f; Send(p, PadKey(side.HasFlag(Pad.Left) ? Pad.Left : Pad.Right), true); }
        }
    }
    private static readonly Pad[] Buttons = { Pad.Up, Pad.Down, Pad.Left, Pad.Right, Pad.A, Pad.B, Pad.X, Pad.Y, Pad.L1, Pad.R1, Pad.Select };
    private void Send(int player, Keys key, bool down) { if (player == 0) Key(key, down); else Key2(key, down); }
    /// <summary>Lets go of every controller button a game still thinks is held, so nothing sticks across a pause.</summary>
    private void ReleasePads()
    {
        for (int p = 0; p < 2; p++)
        {
            foreach (Pad b in Buttons) if ((padHeld[p] & b) != 0 && PadKey(b) is var key && key != Keys.None) Send(p, key, false);
            padHeld[p] = GamePads.Read(p); // what is still held when play goes on does nothing until it is pressed again
        }
    }
    private void Begin() { if (!Focused) Focus(); score = 0; newBest = false; Restart(); phase = Phase.Playing; for (int p = 0; p < 2; p++) padHeld[p] = GamePads.Read(p); }
    private void Pause() { if (phase != Phase.Playing) return; ReleasePads(); phase = Phase.Paused; }
    private void Resume() { if (!Focused) Focus(); phase = Phase.Playing; for (int p = 0; p < 2; p++) padHeld[p] = GamePads.Read(p); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Pause(); }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); Focus(); }
    /// <summary>Maps a point on the control to the game's logical play area.</summary>
    protected PointF ToLogical(Point p)
    {
        var size = Logical; float scale = Math.Min(Width / size.Width, Height / size.Height);
        if (scale <= 0) return PointF.Empty;
        return new((p.X - (Width - size.Width * scale) / 2) / scale, (p.Y - (Height - size.Height * scale) / 2) / scale);
    }
    protected override bool IsInputKey(Keys keyData) => (keyData & Keys.KeyCode) is Keys.Up or Keys.Down or Keys.Left or Keys.Right or Keys.Space || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e); e.Handled = true; e.SuppressKeyPress = true;
        if (phase is Phase.Ready or Phase.Over)
        {
            if (e.KeyCode is Keys.D1 or Keys.NumPad1) players = 1;
            else if (e.KeyCode is Keys.D2 or Keys.NumPad2) players = 2;
            else if (e.KeyCode is Keys.Space or Keys.Enter) Begin();
            return;
        }
        if (e.KeyCode == Keys.P || (phase == Phase.Paused && e.KeyCode is Keys.Space or Keys.Enter)) { if (phase == Phase.Paused) Resume(); else Pause(); return; }
        if (phase == Phase.Playing) KeyboardKey(e.KeyCode, true);
    }
    protected override void OnKeyUp(KeyEventArgs e) { base.OnKeyUp(e); if (phase == Phase.Playing) KeyboardKey(e.KeyCode, false); }
    /// <summary>With two players, W A S D steer player 2 and F, G and H are their Ⓐ, Ⓑ and Ⓧ; player 1 keeps the arrows and Space.</summary>
    private void KeyboardKey(Keys key, bool down)
    {
        if (!Two) { Key(key, down); return; }
        Pad p2 = key switch { Keys.W => Pad.Up, Keys.S => Pad.Down, Keys.A => Pad.Left, Keys.D => Pad.Right, Keys.F => Pad.A, Keys.G => Pad.B, Keys.H => Pad.X, _ => Pad.None };
        if (p2 == Pad.None) Key(key, down);
        else if (PadKey(p2) is var k && k != Keys.None) Key2(k, down);
    }
    /// <summary>Ends the game. Best scores are kept for one player only.</summary>
    protected void EndGame() { phase = Phase.Over; newBest = !Two && GameScores.Submit(Title, score); ReleasePads(); }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias; g.TextRenderingHint = System.Drawing.Text.TextRenderingHint.AntiAliasGridFit;
        var size = Logical; float scale = Math.Min(Width / size.Width, Height / size.Height);
        if (scale <= 0) return;
        g.TranslateTransform((Width - size.Width * scale) / 2, (Height - size.Height * scale) / 2); g.ScaleTransform(scale, scale);
        using (var frame = Theme.Round(new RectangleF(0, 0, size.Width, size.Height), 18)) using (var fill = new SolidBrush(Color.FromArgb(20, 23, 35))) g.FillPath(fill, frame);
        var state = g.Save(); using (var clip = Theme.Round(new RectangleF(0, 0, size.Width, size.Height), 18)) g.SetClip(clip);
        Render(g);
        g.Restore(state);
        if (phase == Phase.Playing) return;
        using (var dim = new SolidBrush(Color.FromArgb(phase == Phase.Paused ? 150 : 185, 10, 12, 20))) using (var frame = Theme.Round(new RectangleF(0, 0, size.Width, size.Height), 18)) g.FillPath(dim, frame);
        float mid = size.Height / 2;
        string heading = phase switch { Phase.Ready => Title, Phase.Paused => "Paused", _ => OverTitle };
        bool pads = GamePads.Count > 0;
        string line = phase switch { Phase.Ready => pads ? "Press Space or Ⓐ to start" : "Press Space to start", Phase.Paused => pads ? "Press P or Ⓐ to resume   ·   Ⓑ  back to Games" : "Press P to resume", _ => newBest ? "New best!   ·   " + ScoreLine : ScoreLine };
        string hint = phase switch { Phase.Over => pads ? "Press Space or Ⓐ to play again" : "Press Space to play again", Phase.Ready => !Two && GameScores.Best(Title) > 0 ? $"Best {GameScores.Best(Title):N0}" : "", _ => "" };
        Say(g, heading, 40, FontStyle.Bold, Color.White, mid - 60, size.Width);
        Say(g, line, 18, FontStyle.Regular, newBest && phase == Phase.Over ? Accent : Color.FromArgb(210, 214, 228), mid + 2, size.Width);
        if (hint.Length > 0) Say(g, hint, 14, FontStyle.Regular, Muted, mid + 40, size.Width);
        if (phase is Phase.Ready or Phase.Over)
        {
            string who = Two
                ? $"2 players, {TwoPlayerMode}  ·  P2: controller 2, or W A S D + F G  ·  1 for one player"
                : GamePads.Count > 1 ? "Player 2: press Ⓐ on controller 2, or press 2" : "Press 2 for two players";
            Say(g, who, 13, FontStyle.Regular, Two ? P2Color : Muted, mid + 70, size.Width);
        }
    }
    protected static void Say(Graphics g, string text, float size, FontStyle style, Color color, float y, float width, float x = 0, StringAlignment align = StringAlignment.Center)
    {
        using var font = new Font("Segoe UI", size, style, GraphicsUnit.Pixel);
        using var brush = new SolidBrush(color);
        using var format = new StringFormat { Alignment = align, LineAlignment = StringAlignment.Near };
        g.DrawString(text, font, brush, new RectangleF(x, y, width, size * 1.6f), format);
    }
    protected static void Glow(Graphics g, PointF center, float radius, Color color)
    {
        using var path = new GraphicsPath(); path.AddEllipse(center.X - radius * 2.2f, center.Y - radius * 2.2f, radius * 4.4f, radius * 4.4f);
        using var glow = new PathGradientBrush(path) { CenterColor = Color.FromArgb(90, color), SurroundColors = new[] { Color.FromArgb(0, color) } };
        g.FillPath(glow, path);
        using var core = new SolidBrush(color); g.FillEllipse(core, center.X - radius, center.Y - radius, radius * 2, radius * 2);
    }
    protected override void Dispose(bool disposing) { if (disposing) timer.Dispose(); base.Dispose(disposing); }
}

// RALLY — paddle-and-ball duel against the computer. First to 7; the ball speeds up through each rally.
internal sealed class RallyGame : GameBase
{
    private const float W = 800, H = 500, PaddleW = 12, PaddleH = 92, Ball = 12, ToWin = 7;
    private float playerY, cpuY, ballX, ballY, vx, vy, serveDelay;
    private int playerPoints, cpuPoints, rally, longest;
    private bool up, down, up2, down2;
    public override string Title => "Rally";
    protected override string TwoPlayerMode => "versus";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => Two ? (playerPoints > cpuPoints ? "Player 1 wins!" : "Player 2 wins!") : playerPoints > cpuPoints ? "You win!" : "Computer wins";
    protected override string ScoreLine => Two ? $"{playerPoints} – {cpuPoints}   ·   Longest rally {longest}" : $"{playerPoints} – {cpuPoints}   ·   Longest rally {longest}   ·   Best {GameScores.Best(Title)}";
    public RallyGame() { Restart(); }
    protected override void Restart() { up = down = up2 = down2 = false; playerY = cpuY = (H - PaddleH) / 2; playerPoints = cpuPoints = longest = 0; Serve(rng.Next(2) == 0 ? -1 : 1); }
    private void Serve(int direction)
    {
        ballX = W / 2; ballY = H / 2; rally = 0; serveDelay = 0.9f;
        float angle = (float)(rng.NextDouble() * 0.8 - 0.4);
        vx = direction * 380 * MathF.Cos(angle); vy = 380 * MathF.Sin(angle);
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (key is Keys.Up or Keys.W) up = isDown;
        if (key is Keys.Down or Keys.S) down = isDown;
    }
    protected override void Key2(Keys key, bool isDown)
    {
        if (key == Keys.Up) up2 = isDown;
        if (key == Keys.Down) down2 = isDown;
    }
    protected override void Step(float dt)
    {
        playerY = Math.Clamp(playerY + ((down ? 1 : 0) - (up ? 1 : 0)) * 560 * dt, 10, H - PaddleH - 10);
        if (Two) cpuY = Math.Clamp(cpuY + ((down2 ? 1 : 0) - (up2 ? 1 : 0)) * 560 * dt, 10, H - PaddleH - 10);
        else
        {
            // The computer tracks the ball only while it approaches, a little slower than the ball can get.
            float aim = vx > 0 ? ballY - PaddleH / 2 + MathF.Sin(rally * 1.7f) * 22 : (H - PaddleH) / 2;
            float cpuSpeed = Math.Min(330 + rally * 14, 520);
            cpuY = Math.Clamp(cpuY + Math.Clamp(aim - cpuY, -cpuSpeed * dt, cpuSpeed * dt), 10, H - PaddleH - 10);
        }
        if (serveDelay > 0) { serveDelay -= dt; return; }
        ballX += vx * dt; ballY += vy * dt;
        if (ballY < Ball / 2) { ballY = Ball / 2; vy = Math.Abs(vy); }
        if (ballY > H - Ball / 2) { ballY = H - Ball / 2; vy = -Math.Abs(vy); }
        if (vx < 0 && ballX - Ball / 2 <= 34 + PaddleW && ballX > 20 && ballY > playerY - Ball / 2 && ballY < playerY + PaddleH + Ball / 2) Bounce(playerY, 1, 34 + PaddleW + Ball / 2);
        if (vx > 0 && ballX + Ball / 2 >= W - 34 - PaddleW && ballX < W - 20 && ballY > cpuY - Ball / 2 && ballY < cpuY + PaddleH + Ball / 2) Bounce(cpuY, -1, W - 34 - PaddleW - Ball / 2);
        if (ballX < -20) { cpuPoints++; Point(-1); }
        else if (ballX > W + 20) { playerPoints++; Point(1); }
    }
    private void Bounce(float paddleY, int direction, float x)
    {
        // Where the ball meets the paddle sets its angle; every hit adds a little speed.
        float offset = Math.Clamp((ballY - (paddleY + PaddleH / 2)) / (PaddleH / 2), -1, 1);
        float speed = Math.Min(MathF.Sqrt(vx * vx + vy * vy) * 1.06f, 950), angle = offset * 1.0f;
        vx = direction * speed * MathF.Cos(angle); vy = speed * MathF.Sin(angle); ballX = x;
        rally++; longest = Math.Max(longest, rally);
    }
    private void Point(int scorer)
    {
        if (playerPoints >= ToWin || cpuPoints >= ToWin) { score = longest; EndGame(); return; }
        Serve(-scorer);
    }
    protected override void Render(Graphics g)
    {
        using (var line = new SolidBrush(Color.FromArgb(40, Accent))) for (float y = 14; y < H; y += 28) g.FillEllipse(line, W / 2 - 3, y, 6, 6);
        Say(g, playerPoints.ToString(), 64, FontStyle.Bold, Color.FromArgb(60, Accent), 26, W / 2 - 40, 0, StringAlignment.Far);
        Say(g, cpuPoints.ToString(), 64, FontStyle.Bold, Color.FromArgb(60, Muted), 26, W / 2 - 40, W / 2 + 40, StringAlignment.Near);
        Say(g, rally > 1 ? $"rally {rally}" : "", 14, FontStyle.Regular, Muted, H - 34, W);
        using (var p = Theme.Round(new RectangleF(34, playerY, PaddleW, PaddleH), 6)) using (var b = new SolidBrush(Accent)) g.FillPath(b, p);
        using (var p = Theme.Round(new RectangleF(W - 34 - PaddleW, cpuY, PaddleW, PaddleH), 6)) using (var b = new SolidBrush(Two ? P2Color : Color.FromArgb(200, 206, 225))) g.FillPath(b, p);
        if (Two) { Say(g, "P1", 13, FontStyle.Bold, Accent, H - 34, 100, 20, StringAlignment.Near); Say(g, "P2", 13, FontStyle.Bold, P2Color, H - 34, 100, W - 120, StringAlignment.Far); }
        Glow(g, new PointF(ballX, ballY), Ball / 2, Color.White);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        using var line = new SolidBrush(Color.FromArgb(50, Theme.Accent));
        for (float y = r.Top + 8; y < r.Bottom - 6; y += 16) g.FillEllipse(line, r.X + r.Width / 2 - 2, y, 4, 4);
        using var a = new SolidBrush(Theme.Accent); using var c = new SolidBrush(Color.FromArgb(200, 206, 225));
        g.FillRectangle(a, r.X + 18, r.Y + r.Height * 0.3f, 7, r.Height * 0.32f);
        g.FillRectangle(c, r.Right - 25, r.Y + r.Height * 0.45f, 7, r.Height * 0.32f);
        Glow(g, new PointF(r.X + r.Width * 0.62f, r.Y + r.Height * 0.4f), 5, Color.White);
    }
}

// STACKFALL — falling-block puzzle: rotate and place pieces, fill rows to clear them; it speeds up each level.
// Two players get a well each, side by side: clearing two or more rows at once pushes rubbish rows up the other
// player's well, and the first to top out loses.
internal sealed class StackfallGame : GameBase
{
    private const int Cols = 10, Rows = 20; private const float Cell = 28, BoardX = 24, BoardY = 24, Panel = 176;
    private static readonly bool[][,] Shapes =
    {
        new[,] { { false, false, false, false }, { true, true, true, true }, { false, false, false, false }, { false, false, false, false } },
        new[,] { { true, true }, { true, true } },
        new[,] { { false, true, false }, { true, true, true }, { false, false, false } },
        new[,] { { false, true, true }, { true, true, false }, { false, false, false } },
        new[,] { { true, true, false }, { false, true, true }, { false, false, false } },
        new[,] { { true, false, false }, { true, true, true }, { false, false, false } },
        new[,] { { false, false, true }, { true, true, true }, { false, false, false } },
    };
    private static readonly Color[] Colors = { Accent, Amber, Violet, Mint, Pink, Color.FromArgb(90, 140, 255), Color.FromArgb(255, 132, 90) };
    private const int Rubbish = 8; // colour index + 1 of rubbish rows

    /// <summary>One player's well: its stack, falling piece and score.</summary>
    private sealed class Well
    {
        private readonly StackfallGame game;
        public readonly int[,] Board = new int[Rows, Cols]; // 0 empty, else colour index + 1
        public bool[,] Piece = Shapes[0]; public int Kind, Px, Py, Next, Score, Lines, Level = 1, Incoming;
        public bool SoftDrop, Out;
        private readonly List<int> bag = new();
        private float fall, lockTimer;
        public readonly List<(int Row, float Time)> Flashes = new();
        public Well(StackfallGame game) { this.game = game; Next = Draw(); Spawn(); }
        private int Draw() { if (bag.Count == 0) bag.AddRange(Enumerable.Range(0, 7).OrderBy(_ => game.rng.Next())); int k = bag[0]; bag.RemoveAt(0); return k; }
        private void Spawn()
        {
            Kind = Next; Next = Draw(); Piece = (bool[,])Shapes[Kind].Clone();
            Px = (Cols - Piece.GetLength(1)) / 2; Py = Kind == 0 ? -1 : 0; fall = 0; lockTimer = 0;
            if (!Fits(Piece, Px, Py)) Out = true;
        }
        public bool Fits(bool[,] shape, int x, int y)
        {
            for (int r = 0; r < shape.GetLength(0); r++) for (int c = 0; c < shape.GetLength(1); c++)
            {
                if (!shape[r, c]) continue;
                int bx = x + c, by = y + r;
                if (bx < 0 || bx >= Cols || by >= Rows || (by >= 0 && Board[by, bx] != 0)) return false;
            }
            return true;
        }
        private static bool[,] Rotate(bool[,] s)
        {
            int n = s.GetLength(0); var t = new bool[n, n];
            for (int r = 0; r < n; r++) for (int c = 0; c < n; c++) t[c, n - 1 - r] = s[r, c];
            return t;
        }
        public void Key(Keys key, bool isDown)
        {
            if (Out) return;
            if (key == Keys.Down) { SoftDrop = isDown; return; }
            if (!isDown) return;
            if (key == Keys.Left && Fits(Piece, Px - 1, Py)) { Px--; lockTimer = 0; }
            else if (key == Keys.Right && Fits(Piece, Px + 1, Py)) { Px++; lockTimer = 0; }
            else if (key is Keys.Up or Keys.X)
            {
                // Rotate, nudging sideways or up if the turn would hit a wall or the stack.
                var turned = Rotate(Piece);
                foreach (var (dx, dy) in new[] { (0, 0), (-1, 0), (1, 0), (-2, 0), (2, 0), (0, -1) })
                    if (Fits(turned, Px + dx, Py + dy)) { Piece = turned; Px += dx; Py += dy; lockTimer = 0; break; }
            }
            else if (key == Keys.Space) { int d = 0; while (Fits(Piece, Px, Py + 1)) { Py++; d++; } Score += d * 2; Lock(); }
        }
        public void Step(float dt)
        {
            if (Out) return;
            Flashes.RemoveAll(f => f.Time < (float)Environment.TickCount64 / 1000 - 0.25f);
            float interval = SoftDrop ? 0.035f : Math.Max(0.06f, 0.8f - (Level - 1) * 0.07f);
            if (!Fits(Piece, Px, Py + 1)) { lockTimer += dt; if (lockTimer > 0.45f) Lock(); return; }
            fall += dt;
            while (fall >= interval && Fits(Piece, Px, Py + 1)) { fall -= interval; Py++; if (SoftDrop) Score++; }
        }
        private void Lock()
        {
            for (int r = 0; r < Piece.GetLength(0); r++) for (int c = 0; c < Piece.GetLength(1); c++)
                if (Piece[r, c] && Py + r >= 0) Board[Py + r, Px + c] = Kind + 1;
            int cleared = 0;
            for (int r = Rows - 1; r >= 0; r--)
            {
                bool full = true; for (int c = 0; c < Cols; c++) full &= Board[r, c] != 0;
                if (!full) continue;
                cleared++; Flashes.Add((r, (float)Environment.TickCount64 / 1000));
                for (int y = r; y > 0; y--) for (int c = 0; c < Cols; c++) Board[y, c] = Board[y - 1, c];
                for (int c = 0; c < Cols; c++) Board[0, c] = 0;
                r++;
            }
            if (cleared > 0) { Score += new[] { 0, 100, 250, 450, 700 }[cleared] * Level; Lines += cleared; Level = 1 + Lines / 10; }
            // Two or more rows at once send rubbish to the other well; clearing rows first cancels rubbish on its way here.
            int send = cleared >= 2 ? (cleared == 4 ? 4 : cleared - 1) : 0, cancel = Math.Min(send, Incoming);
            Incoming -= cancel; send -= cancel;
            if (send > 0) game.SendRubbish(this, send);
            if (cleared == 0 && Incoming > 0) RaiseRubbish();
            Spawn();
        }
        /// <summary>Pushes the waiting rubbish rows up from the bottom, each with one gap.</summary>
        private void RaiseRubbish()
        {
            int n = Math.Min(Incoming, Rows - 1), gap = game.rng.Next(Cols); Incoming = 0;
            for (int y = 0; y < Rows - n; y++) for (int c = 0; c < Cols; c++) Board[y, c] = Board[y + n, c];
            for (int y = Rows - n; y < Rows; y++) for (int c = 0; c < Cols; c++) Board[y, c] = c == gap ? 0 : Rubbish;
        }
        public void Render(Graphics g, float x0, Color label, string name, bool showBest, bool live)
        {
            using (var well = Theme.Round(new RectangleF(x0 - 4, BoardY - 4, Cols * Cell + 8, Rows * Cell + 8), 10)) using (var b = new SolidBrush(Color.FromArgb(14, 16, 26))) g.FillPath(b, well);
            using (var grid = new Pen(Color.FromArgb(22, 255, 255, 255)))
                for (int c = 1; c < Cols; c++) g.DrawLine(grid, x0 + c * Cell, BoardY, x0 + c * Cell, BoardY + Rows * Cell);
            for (int r = 0; r < Rows; r++) for (int c = 0; c < Cols; c++)
                if (Board[r, c] != 0) Block(g, x0 + c * Cell, BoardY + r * Cell, Cell, Board[r, c] == Rubbish ? Color.FromArgb(96, 102, 128) : Colors[Board[r, c] - 1]);
            if (live && !Out)
            {
                int gy = Py; while (Fits(Piece, Px, gy + 1)) gy++;
                for (int r = 0; r < Piece.GetLength(0); r++) for (int c = 0; c < Piece.GetLength(1); c++)
                {
                    if (!Piece[r, c]) continue;
                    if (gy + r >= 0) using (var ghost = new Pen(Color.FromArgb(90, Colors[Kind]), 1.5f)) g.DrawRectangle(ghost, x0 + (Px + c) * Cell + 3, BoardY + (gy + r) * Cell + 3, Cell - 6, Cell - 6);
                    if (Py + r >= 0) Block(g, x0 + (Px + c) * Cell, BoardY + (Py + r) * Cell, Cell, Colors[Kind]);
                }
            }
            foreach (var (row, _) in Flashes) using (var f = new SolidBrush(Color.FromArgb(120, Color.White))) g.FillRectangle(f, x0, BoardY + row * Cell, Cols * Cell, Cell);
            // Rubbish on its way: a red bar up the side of the well.
            if (Incoming > 0) using (var warn = new SolidBrush(Color.FromArgb(220, Pink))) g.FillRectangle(warn, x0 - 4, BoardY + (Rows - Math.Min(Incoming, Rows)) * Cell, 4, Math.Min(Incoming, Rows) * Cell);
            if (Out) { using (var dim = new SolidBrush(Color.FromArgb(150, 10, 12, 20))) g.FillRectangle(dim, x0, BoardY, Cols * Cell, Rows * Cell); Say(g, "Topped out", 22, FontStyle.Bold, Color.White, BoardY + Rows * Cell / 2 - 16, Cols * Cell, x0); }
            float side = x0 + Cols * Cell + BoardX;
            float y = BoardY;
            if (name.Length > 0) { Say(g, name, 18, FontStyle.Bold, label, y - 2, Panel - 10, side, StringAlignment.Near); y += 34; }
            Say(g, "NEXT", 13, FontStyle.Bold, Muted, y, Panel - 10, side, StringAlignment.Near);
            var next = Shapes[Next]; float ns = 24;
            for (int r = 0; r < next.GetLength(0); r++) for (int c = 0; c < next.GetLength(1); c++)
                if (next[r, c]) Block(g, side + c * ns, y + 28 + r * ns, ns, Colors[Next]);
            y += 150;
            var stats = new List<(string, string)> { ("SCORE", Score.ToString("N0")), ("LEVEL", Level.ToString()), ("LINES", Lines.ToString()) };
            if (showBest) stats.Add(("BEST", GameScores.Best(game.Title).ToString("N0")));
            foreach (var (text, value) in stats)
            {
                Say(g, text, 13, FontStyle.Bold, Muted, y, Panel - 10, side, StringAlignment.Near);
                Say(g, value, 26, FontStyle.Bold, Color.White, y + 18, Panel - 10, side, StringAlignment.Near); y += 70;
            }
        }
    }

    private readonly List<Well> wells = new();
    public override string Title => "Stackfall";
    protected override string TwoPlayerMode => "versus";
    protected override bool RepeatSideways => true;
    protected override Keys PadKey(Pad button) => button switch
    {
        Pad.Up or Pad.A or Pad.B => Keys.X, Pad.X or Pad.Y => Keys.Space, Pad.Down => Keys.Down, Pad.Left => Keys.Left, Pad.Right => Keys.Right, _ => Keys.None,
    };
    private static float WellWidth => BoardX + Cols * Cell + BoardX + Panel;
    protected override SizeF Logical => new(BoardX + WellWidth * Math.Max(1, wells.Count), BoardY * 2 + Rows * Cell);
    protected override string OverTitle => !Two ? "Game over" : wells[0].Out && wells[1].Out ? "Draw" : wells[0].Out ? "Player 2 wins!" : "Player 1 wins!";
    protected override string ScoreLine => Two
        ? $"Player 1  {wells[0].Score:N0}   ·   Player 2  {wells[1].Score:N0}"
        : $"Score {score:N0}   ·   Lines {wells[0].Lines}   ·   Best {GameScores.Best(Title):N0}";
    public StackfallGame() { Restart(); }
    protected override void Restart()
    {
        wells.Clear();
        for (int i = 0; i < players; i++) wells.Add(new Well(this));
    }
    private void SendRubbish(Well from, int rows) { foreach (var w in wells) if (w != from) w.Incoming += rows; }
    protected override void Key(Keys key, bool isDown) { if (wells.Count > 0) wells[0].Key(key, isDown); }
    protected override void Key2(Keys key, bool isDown) { if (wells.Count > 1) wells[1].Key(key, isDown); }
    protected override void Step(float dt)
    {
        foreach (var w in wells) w.Step(dt);
        score = wells[0].Score;
        if (wells.Any(w => w.Out)) EndGame();
    }
    private static void Block(Graphics g, float x, float y, float size, Color color, int alpha = 255)
    {
        var r = new RectangleF(x + 1.5f, y + 1.5f, size - 3, size - 3);
        using var path = Theme.Round(r, 5);
        using var fill = new LinearGradientBrush(r, Color.FromArgb(alpha, ControlPaint.Light(color, 0.35f)), Color.FromArgb(alpha, ControlPaint.Dark(color, 0.15f)), 90f);
        g.FillPath(fill, path);
    }
    protected override void Render(Graphics g)
    {
        // Until a second player's well exists (they join on the start screen), show the one well.
        for (int i = 0; i < wells.Count; i++)
            wells[i].Render(g, BoardX + i * WellWidth, i == 0 ? Accent : P2Color, wells.Count > 1 ? $"Player {i + 1}" : "", wells.Count == 1, phase != Phase.Over);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        float s = Math.Min(r.Width / 12, r.Height / 7);
        float x0 = r.X + (r.Width - 10 * s) / 2, y0 = r.Bottom - s - 6;
        var stack = new (int C, int R, int K)[] { (0, 0, 0), (1, 0, 0), (2, 0, 0), (3, 0, 0), (4, 0, 3), (5, 0, 3), (5, 1, 3), (6, 1, 3), (7, 0, 1), (8, 0, 1), (7, 1, 1), (8, 1, 1), (9, 0, 4), (0, 1, 2), (1, 1, 2), (2, 1, 2), (1, 2, 2) };
        foreach (var (c, rr, k) in stack) Block(g, x0 + c * s, y0 - rr * s, s, Colors[k]);
        foreach (var (c, rr) in new[] { (5, 4), (6, 4), (6, 5), (7, 5) }) Block(g, x0 + c * s, y0 - rr * s, s, Colors[5]);
    }
}

// SIGNAL ORBIT — circle the broadcast tower and hop between three rings: catch signals, dodge static.
// It keeps getting faster; each signal caught in a row is worth more. Two players orbit together from opposite
// sides and share the score; static knocks out whoever touches it, and the game ends when both are out.
internal sealed class SignalOrbitGame : GameBase
{
    private const float W = 760, H = 600, Cx = W / 2, Cy = H / 2 + 10;
    private static readonly float[] Rings = { 95, 165, 235 };
    private sealed class Thing { public int Ring; public float Angle, Age, Life; public bool Static; }
    private sealed class Orbiter { public int Ring = 1; public float Angle, Radius = Rings[1]; public bool Out; public readonly Queue<PointF> Trail = new(); public Color Color; }
    private readonly List<Thing> things = new();
    private readonly List<Orbiter> orbiters = new();
    private int streak;
    private float speed, spawn, elapsed, pulse;
    private string popup = ""; private float popupTime;
    public override string Title => "Signal Orbit";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Signal lost";
    protected override Keys PadKey(Pad button) => button switch
    {
        Pad.Up or Pad.Right or Pad.A => Keys.Up, Pad.Down or Pad.Left or Pad.B => Keys.Down, _ => Keys.None,
    };
    public SignalOrbitGame() { Restart(); }
    protected override void Restart()
    {
        things.Clear(); orbiters.Clear(); streak = 0;
        for (int i = 0; i < players; i++) orbiters.Add(new Orbiter { Angle = -MathF.PI / 2 + i * MathF.PI, Color = i == 0 ? Color.White : P2Color });
        speed = 1.25f; spawn = 0.4f; elapsed = 0; popup = "";
    }
    private static void Hop(Orbiter? o, Keys key, bool isDown)
    {
        if (!isDown || o == null || o.Out) return;
        if (key is Keys.Up or Keys.Right or Keys.W) o.Ring = Math.Min(2, o.Ring + 1);
        if (key is Keys.Down or Keys.Left or Keys.S) o.Ring = Math.Max(0, o.Ring - 1);
    }
    protected override void Key(Keys key, bool isDown) => Hop(orbiters.ElementAtOrDefault(0), key, isDown);
    protected override void Key2(Keys key, bool isDown) => Hop(orbiters.ElementAtOrDefault(1), key, isDown);
    private static PointF At(float r, float a) => new(Cx + r * MathF.Cos(a), Cy + r * MathF.Sin(a));
    protected override void Step(float dt)
    {
        elapsed += dt; pulse += dt; popupTime -= dt;
        speed = 1.25f + elapsed * 0.018f;
        foreach (var o in orbiters)
        {
            if (o.Out) { if (o.Trail.Count > 0) o.Trail.Dequeue(); continue; }
            o.Angle += speed * dt * (165f / o.Radius) * 0.95f; // similar ground speed on every ring
            o.Radius += (Rings[o.Ring] - o.Radius) * Math.Min(1, dt * 14);
            o.Trail.Enqueue(At(o.Radius, o.Angle)); while (o.Trail.Count > 16) o.Trail.Dequeue();
        }
        var live = orbiters.Where(o => !o.Out).ToList();
        spawn -= dt;
        if (spawn <= 0 && live.Count > 0)
        {
            // Spawn ahead of a player, never right on top of them; static becomes more common over time.
            var ahead = live[rng.Next(live.Count)];
            bool isStatic = rng.NextDouble() < Math.Min(0.62, 0.35 + elapsed * 0.006);
            things.Add(new Thing { Ring = rng.Next(3), Angle = ahead.Angle + 1.3f + (float)rng.NextDouble() * (live.Count > 1 ? 1.4f : 3.6f), Life = isStatic ? 7 : 5.5f, Static = isStatic });
            spawn = Math.Max(0.28f, 0.95f - elapsed * 0.012f) * (0.7f + (float)rng.NextDouble() * 0.6f) / (live.Count > 1 ? 1.25f : 1);
        }
        for (int i = things.Count - 1; i >= 0; i--)
        {
            var t = things[i]; t.Age += dt;
            if (t.Static) t.Angle -= 0.25f * speed * dt;
            var p = At(Rings[t.Ring], t.Angle);
            bool gone = false;
            foreach (var o in live)
            {
                if (o.Out) continue;
                var me = At(o.Radius, o.Angle);
                float dx = p.X - me.X, dy = p.Y - me.Y;
                if (dx * dx + dy * dy >= (t.Static ? 15 * 15 : 19 * 19) || t.Age <= 0.3f) continue;
                if (t.Static)
                {
                    o.Out = true;
                    if (orbiters.All(x => x.Out)) { score += (int)elapsed; EndGame(); return; }
                    popup = $"Player {orbiters.IndexOf(o) + 1} is out"; popupTime = 1.2f;
                }
                else
                {
                    streak++; int gain = 10 * Math.Min(streak, 5); score += gain;
                    popup = streak > 1 ? $"+{gain}  ×{Math.Min(streak, 5)}" : $"+{gain}"; popupTime = 0.8f;
                }
                things.RemoveAt(i); gone = true; break;
            }
            if (gone) continue;
            if (t.Age > t.Life) { if (!t.Static) streak = 0; things.RemoveAt(i); }
        }
    }
    protected override void Render(Graphics g)
    {
        for (int i = 0; i < 3; i++) { float r = 24 + ((pulse * 40 + i * 30) % 90); using var wave = new Pen(Color.FromArgb((int)Math.Max(0, 70 - r * 0.75f), Accent), 2); g.DrawEllipse(wave, Cx - r, Cy - r, r * 2, r * 2); }
        Glow(g, new PointF(Cx, Cy), 10, Accent);
        foreach (float r in Rings)
        {
            bool mine = orbiters.Any(o => !o.Out && Rings[o.Ring] == r);
            using var pen = new Pen(Color.FromArgb(mine ? 80 : 34, 140, 146, 172), mine ? 2 : 1.2f); g.DrawEllipse(pen, Cx - r, Cy - r, r * 2, r * 2);
        }
        foreach (var t in things)
        {
            var p = At(Rings[t.Ring], t.Angle); float fade = Math.Clamp(Math.Min(t.Age / 0.3f, (t.Life - t.Age) / 0.6f), 0, 1);
            if (t.Static)
            {
                using var pen = new Pen(Color.FromArgb((int)(230 * fade), Pink), 2.4f);
                for (int k = 0; k < 6; k++) { float a = t.Age * 4 + k * MathF.PI / 3; g.DrawLine(pen, p.X + 5 * MathF.Cos(a), p.Y + 5 * MathF.Sin(a), p.X + 13 * MathF.Cos(a + 0.4f), p.Y + 13 * MathF.Sin(a + 0.4f)); }
            }
            else Glow(g, p, 6 + MathF.Sin(t.Age * 8) * 1.2f, Color.FromArgb((int)(255 * fade), Mint));
        }
        foreach (var o in orbiters)
        {
            var tint = o.Color == Color.White ? Accent : o.Color;
            int n = 0; foreach (var p in o.Trail) { n++; using var b = new SolidBrush(Color.FromArgb(n * 9, tint)); float s = 2 + n * 0.45f; g.FillEllipse(b, p.X - s, p.Y - s, s * 2, s * 2); }
            if (!o.Out) Glow(g, At(o.Radius, o.Angle), 8, o.Color);
        }
        Say(g, score.ToString("N0"), 34, FontStyle.Bold, Color.White, 16, W - 32, 0, StringAlignment.Far);
        Say(g, streak > 1 ? $"streak ×{Math.Min(streak, 5)}" : "", 14, FontStyle.Regular, Mint, 60, W - 32, 0, StringAlignment.Far);
        Say(g, Two ? "2 players" : $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Muted, 22, 300, 28, StringAlignment.Near);
        if (popupTime > 0) Say(g, popup, 18, FontStyle.Bold, Color.FromArgb((int)(255 * Math.Min(1, popupTime * 2)), popup.StartsWith("Player") ? P2Color : Mint), Cy - 70 - (0.8f - popupTime) * 30, W);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        var c = new PointF(r.X + r.Width / 2, r.Y + r.Height / 2);
        foreach (float f in new[] { 0.18f, 0.3f, 0.42f }) { float rr = r.Height * f; using var pen = new Pen(Color.FromArgb(60, 140, 146, 172), 1.2f); g.DrawEllipse(pen, c.X - rr, c.Y - rr, rr * 2, rr * 2); }
        Glow(g, c, 5, Theme.Accent);
        Glow(g, new PointF(c.X + r.Height * 0.3f * 0.8f, c.Y - r.Height * 0.3f * 0.6f), 4, Color.White);
        Glow(g, new PointF(c.X - r.Height * 0.42f * 0.9f, c.Y + r.Height * 0.42f * 0.4f), 4, Mint);
        using var pen2 = new Pen(Pink, 2); var s = new PointF(c.X - r.Height * 0.18f * 0.2f, c.Y + r.Height * 0.18f * 0.98f);
        for (int k = 0; k < 6; k++) { float a = k * MathF.PI / 3; g.DrawLine(pen2, s.X + 3 * MathF.Cos(a), s.Y + 3 * MathF.Sin(a), s.X + 8 * MathF.Cos(a + 0.4f), s.Y + 8 * MathF.Sin(a + 0.4f)); }
    }
}

// COIL — steer a growing line of light to eat signals; golden bonuses are worth more the sooner you reach them.
// Two players each steer a line on the same board: running into a wall, yourself or the other line ends it, and the
// last line still going wins.
internal sealed class CoilGame : GameBase
{
    private const int Cols = 28, Rows = 18; private const float Cell = 28, BoardTop = 52;
    private sealed class Snake
    {
        public readonly LinkedList<Point> Body = new(); // head first
        public readonly Queue<Point> Turns = new();
        public Point Dir; public int Score; public bool Out;
        public Color Head, Tail;
        public void Turn(Keys key)
        {
            Point next = key switch { Keys.Up or Keys.W => new(0, -1), Keys.Down or Keys.S => new(0, 1), Keys.Left or Keys.A => new(-1, 0), Keys.Right or Keys.D => new(1, 0), _ => Point.Empty };
            if (Out || next == Point.Empty || Turns.Count >= 3) return;
            var last = Turns.Count > 0 ? Turns.Last() : Dir;
            if (next != last && (next.X != -last.X || next.Y != -last.Y)) Turns.Enqueue(next);
        }
    }
    private readonly List<Snake> snakes = new();
    private Point food = new(-1, -1), bonus = new(-1, -1);
    private bool bonusOn; private float bonusLeft, stepTimer, pulse; private int eaten;
    public override string Title => "Coil";
    protected override string TwoPlayerMode => "versus";
    protected override SizeF Logical => new(Cols * Cell, BoardTop + Rows * Cell);
    protected override string OverTitle => !Two ? "Game over" : snakes.All(s => s.Out) ? "Draw" : snakes[0].Out ? "Player 2 wins!" : "Player 1 wins!";
    protected override string ScoreLine => Two
        ? $"Player 1  {snakes[0].Score:N0}   ·   Player 2  {snakes[1].Score:N0}"
        : $"Score {score:N0}   ·   Length {snakes[0].Body.Count}   ·   Best {GameScores.Best(Title):N0}";
    public CoilGame() { Restart(); }
    protected override void Restart()
    {
        snakes.Clear(); eaten = 0; bonusOn = false; stepTimer = 0; bonus = new(-1, -1); food = new(-1, -1);
        var one = new Snake { Dir = new(1, 0), Head = Accent, Tail = Violet };
        int row1 = Two ? Rows / 2 - 3 : Rows / 2;
        for (int i = 0; i < 4; i++) one.Body.AddLast(new Point(8 - i, row1));
        snakes.Add(one);
        if (Two)
        {
            var two = new Snake { Dir = new(-1, 0), Head = P2Color, Tail = Amber };
            for (int i = 0; i < 4; i++) two.Body.AddLast(new Point(Cols - 9 + i, Rows / 2 + 3));
            snakes.Add(two);
        }
        food = FreeCell();
    }
    private Point FreeCell()
    {
        var used = new HashSet<Point>(snakes.SelectMany(s => s.Body)) { food, bonus };
        for (int tries = 0; tries < 5000; tries++) { var p = new Point(rng.Next(Cols), rng.Next(Rows)); if (!used.Contains(p)) return p; }
        return new(-1, -1);
    }
    protected override void Key(Keys key, bool isDown) { if (isDown && snakes.Count > 0) snakes[0].Turn(key); }
    protected override void Key2(Keys key, bool isDown) { if (isDown && snakes.Count > 1) snakes[1].Turn(key); }
    protected override void Step(float dt)
    {
        pulse += dt;
        if (bonusOn && (bonusLeft -= dt) <= 0) { bonusOn = false; bonus = new(-1, -1); }
        stepTimer += dt;
        float interval = Math.Max(0.055f, 0.125f - eaten * 0.0018f);
        while (stepTimer >= interval && phase == Phase.Playing) { stepTimer -= interval; Advance(); }
    }
    private void Advance()
    {
        // Every line moves at once: work out where each head goes, then who runs into what.
        var moves = new List<(Snake S, Point Next, bool Grow)>();
        foreach (var s in snakes)
        {
            if (s.Out) continue;
            if (s.Turns.Count > 0) s.Dir = s.Turns.Dequeue();
            var head = s.Body.First!.Value; var next = new Point(head.X + s.Dir.X, head.Y + s.Dir.Y);
            moves.Add((s, next, next == food || (bonusOn && next == bonus)));
        }
        var blocked = new HashSet<Point>();
        foreach (var s in snakes) blocked.UnionWith(s.Body.Take(s.Body.Count - (moves.Any(m => m.S == s && !m.Grow) ? 1 : 0)));
        foreach (var (s, next, _) in moves)
            if (next.X < 0 || next.Y < 0 || next.X >= Cols || next.Y >= Rows || blocked.Contains(next) || moves.Any(m => m.S != s && m.Next == next)) s.Out = true;
        if (moves.Any(m => m.S.Out)) { EndGame(); return; }
        foreach (var (s, next, _) in moves)
        {
            s.Body.AddFirst(next);
            if (next == food)
            {
                s.Score += 10; eaten++; food = FreeCell();
                if (eaten % 5 == 0) { bonusOn = true; bonusLeft = 6; bonus = FreeCell(); }
            }
            else if (bonusOn && next == bonus) { s.Score += 50 + (int)(bonusLeft * 10); bonusOn = false; bonus = new(-1, -1); }
            else s.Body.RemoveLast();
        }
        score = snakes[0].Score;
    }
    private static Color Blend(Color a, Color b, float f) => Color.FromArgb((int)(a.R + (b.R - a.R) * f), (int)(a.G + (b.G - a.G) * f), (int)(a.B + (b.B - a.B) * f));
    private static Color Blend(float f) => Blend(Accent, Violet, f);
    protected override void Render(Graphics g)
    {
        using (var dot = new SolidBrush(Color.FromArgb(18, 255, 255, 255)))
            for (int x = 0; x < Cols; x++) for (int y = 0; y < Rows; y++) g.FillEllipse(dot, x * Cell + Cell / 2 - 1.5f, BoardTop + y * Cell + Cell / 2 - 1.5f, 3, 3);
        using (var edge = new Pen(Color.FromArgb(50, Accent), 1.5f)) g.DrawRectangle(edge, 1, BoardTop, Cols * Cell - 2, Rows * Cell - 1);
        if (snakes.Count > 1)
        {
            Say(g, $"P1  {snakes[0].Score:N0}", 24, FontStyle.Bold, Accent, 10, 300, 16, StringAlignment.Near);
            Say(g, $"P2  {snakes[1].Score:N0}", 24, FontStyle.Bold, P2Color, 10, Cols * Cell - 16, 0, StringAlignment.Far);
        }
        else
        {
            Say(g, score.ToString("N0"), 28, FontStyle.Bold, Color.White, 8, 300, 16, StringAlignment.Near);
            Say(g, $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Muted, 18, Cols * Cell - 16, 0, StringAlignment.Far);
        }
        if (food.X >= 0) Glow(g, new PointF(food.X * Cell + Cell / 2, BoardTop + food.Y * Cell + Cell / 2), 6 + MathF.Sin(pulse * 6) * 1.2f, Mint);
        if (bonusOn && bonus.X >= 0)
        {
            var c = new PointF(bonus.X * Cell + Cell / 2, BoardTop + bonus.Y * Cell + Cell / 2);
            Glow(g, c, 8, Amber);
            using var ring = new Pen(Color.FromArgb(200, Amber), 2); g.DrawArc(ring, c.X - 13, c.Y - 13, 26, 26, -90, 360 * bonusLeft / 6);
        }
        foreach (var s in snakes)
        {
            int i = 0, n = s.Body.Count;
            foreach (var p in s.Body)
            {
                float inset = i == 0 ? 1.5f : 3;
                var color = Blend(s.Head, s.Tail, n <= 1 ? 0 : (float)i / (n - 1));
                if (s.Out) color = Color.FromArgb(110, color);
                using (var path = Theme.Round(new RectangleF(p.X * Cell + inset, BoardTop + p.Y * Cell + inset, Cell - inset * 2, Cell - inset * 2), 7)) using (var b = new SolidBrush(color)) g.FillPath(b, path);
                if (i == 0)
                {
                    using var eye = new SolidBrush(Color.FromArgb(20, 23, 35));
                    float cx = p.X * Cell + Cell / 2 + s.Dir.X * 5, cy = BoardTop + p.Y * Cell + Cell / 2 + s.Dir.Y * 5;
                    g.FillEllipse(eye, cx - 2.5f + s.Dir.Y * 5, cy - 2.5f + s.Dir.X * 5, 5, 5); g.FillEllipse(eye, cx - 2.5f - s.Dir.Y * 5, cy - 2.5f - s.Dir.X * 5, 5, 5);
                }
                i++;
            }
        }
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        float s = Math.Min(r.Width / 14, r.Height / 8); float x0 = r.X + (r.Width - 12 * s) / 2, y0 = r.Y + (r.Height - 6 * s) / 2;
        var cells = new[] { (7, 2), (6, 2), (5, 2), (4, 2), (4, 3), (4, 4), (5, 4), (6, 4), (7, 4), (8, 4) };
        for (int i = 0; i < cells.Length; i++)
        {
            using var path = Theme.Round(new RectangleF(x0 + cells[i].Item1 * s + 2, y0 + cells[i].Item2 * s + 2, s - 4, s - 4), s / 4);
            using var b = new SolidBrush(Blend((float)i / (cells.Length - 1))); g.FillPath(b, path);
        }
        Glow(g, new PointF(x0 + 10 * s + s / 2, y0 + 2 * s + s / 2), s / 4, Mint);
    }
}

// SHATTER — brick breaker: keep the ball in play, clear every brick, and catch falling power-ups.
// Two players each have a paddle on the same line and keep the ball up together; whoever let it fall serves next.
internal sealed class ShatterGame : GameBase
{
    private const float W = 800, H = 600, PaddleY = 556, PaddleH = 14, R = 8, BrickTop = 82, BrickH = 24, Side = 20;
    private const int BCols = 10, BRows = 6;
    private static readonly Color[] RowColors = { Pink, Amber, Mint, Accent, Violet, Color.FromArgb(90, 140, 255) };
    private sealed class Drop { public float X, Y; public bool Wide; }
    private sealed class Spark { public float X, Y, VX, VY, Life; public Color C; }
    private sealed class Paddle { public float X, Width = 110, WideLeft; public bool Left, Right; public Color Color; }
    private readonly int[,] bricks = new int[BRows, BCols];
    private readonly List<Drop> drops = new(); private readonly List<Spark> sparks = new();
    private readonly List<Paddle> paddles = new();
    private float bx, by, vx, vy;
    private bool stuck = true;
    private int lives, level, server; // server: whose paddle holds the ball before a launch
    private static float BrickW => (W - Side * 2) / BCols;
    public override string Title => "Shatter";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Out of balls";
    protected override string ScoreLine => Two ? $"Score {score:N0}   ·   Level {level}" : $"Score {score:N0}   ·   Level {level}   ·   Best {GameScores.Best(Title):N0}";
    protected override Keys PadKey(Pad button) => button switch
    {
        Pad.Left => Keys.Left, Pad.Right => Keys.Right, Pad.A or Pad.B or Pad.Up => Keys.Space, _ => Keys.None,
    };
    public ShatterGame() { Restart(); }
    protected override void Restart()
    {
        lives = 3; level = 1; server = 0; drops.Clear(); sparks.Clear(); paddles.Clear();
        if (Two) { paddles.Add(new Paddle { X = W * 0.33f, Color = Accent }); paddles.Add(new Paddle { X = W * 0.67f, Color = P2Color }); }
        else paddles.Add(new Paddle { X = W / 2, Color = Accent });
        BuildLevel(); ResetBall();
    }
    private void BuildLevel()
    {
        int tough = Math.Min(BRows, level - 1), count = 0;
        for (int r = 0; r < BRows; r++) for (int c = 0; c < BCols; c++)
        {
            bricks[r, c] = level >= 3 && rng.NextDouble() < 0.12 ? 0 : r < tough ? 2 : 1;
            if (bricks[r, c] > 0) count++;
        }
        if (count == 0) bricks[BRows - 1, BCols / 2] = 1;
    }
    private void ResetBall() { stuck = true; server = Math.Min(server, paddles.Count - 1); bx = paddles[server].X; by = PaddleY - R - 1; }
    private float Speed => 400 + (level - 1) * 35;
    private void Launch(int player)
    {
        if (!stuck || player != server) return;
        stuck = false; float a = (float)(rng.NextDouble() * 0.6 - 0.3);
        vx = Speed * MathF.Sin(a); vy = -Speed * MathF.Cos(a);
    }
    private void Control(int player, Keys key, bool isDown)
    {
        if (player >= paddles.Count) return;
        var p = paddles[player];
        if (key is Keys.Left or Keys.A) p.Left = isDown;
        else if (key is Keys.Right or Keys.D) p.Right = isDown;
        else if (isDown && key is Keys.Space or Keys.Up or Keys.W) Launch(player);
    }
    protected override void Key(Keys key, bool isDown) => Control(0, key, isDown);
    protected override void Key2(Keys key, bool isDown) => Control(1, key, isDown);
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (phase == Phase.Playing && paddles.Count > 0) paddles[0].X = Math.Clamp(ToLogical(e.Location).X, paddles[0].Width / 2, W - paddles[0].Width / 2);
    }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); if (phase == Phase.Playing) Launch(0); }
    protected override void Step(float dt)
    {
        foreach (var p in paddles)
        {
            p.X = Math.Clamp(p.X + ((p.Right ? 1 : 0) - (p.Left ? 1 : 0)) * 640 * dt, p.Width / 2, W - p.Width / 2);
            if (p.WideLeft > 0) { p.WideLeft -= dt; p.Width = p.WideLeft > 0 ? 170 : 110; p.X = Math.Clamp(p.X, p.Width / 2, W - p.Width / 2); }
        }
        for (int i = sparks.Count - 1; i >= 0; i--) { var s = sparks[i]; s.X += s.VX * dt; s.Y += s.VY * dt; s.VY += 500 * dt; if ((s.Life -= dt) <= 0) sparks.RemoveAt(i); }
        for (int i = drops.Count - 1; i >= 0; i--)
        {
            var d = drops[i]; d.Y += 170 * dt;
            var catcher = paddles.FirstOrDefault(p => d.Y + 10 >= PaddleY && d.Y - 10 <= PaddleY + PaddleH && Math.Abs(d.X - p.X) <= p.Width / 2 + 14);
            if (catcher != null) { if (d.Wide) { catcher.WideLeft = 12; catcher.Width = 170; } else lives = Math.Min(5, lives + 1); drops.RemoveAt(i); }
            else if (d.Y > H + 20) drops.RemoveAt(i);
        }
        if (stuck) { bx = paddles[server].X; by = PaddleY - R - 1; return; }
        for (int i = 0; i < 3 && phase == Phase.Playing && !stuck; i++) Advance(dt / 3);
    }
    private void Advance(float t)
    {
        bx += vx * t;
        if (bx < R) { bx = R; vx = Math.Abs(vx); }
        if (bx > W - R) { bx = W - R; vx = -Math.Abs(vx); }
        if (HitBrick()) { vx = -vx; bx += vx * t; }
        if (stuck) return;
        by += vy * t;
        if (by < R) { by = R; vy = Math.Abs(vy); }
        if (HitBrick()) { vy = -vy; by += vy * t; }
        if (stuck) return;
        foreach (var p in paddles)
        {
            if (!(vy > 0 && by + R >= PaddleY && by + R <= PaddleY + PaddleH + 10 && bx >= p.X - p.Width / 2 - R && bx <= p.X + p.Width / 2 + R)) continue;
            float offset = Math.Clamp((bx - p.X) / (p.Width / 2), -1, 1), speed = MathF.Sqrt(vx * vx + vy * vy), a = offset * 1.05f;
            vx = speed * MathF.Sin(a); vy = -speed * MathF.Cos(a); by = PaddleY - R;
            break;
        }
        if (by > H + 20)
        {
            if (--lives <= 0) { EndGame(); return; }
            // The player whose side the ball fell on serves next.
            if (paddles.Count > 1) server = Math.Abs(bx - paddles[0].X) <= Math.Abs(bx - paddles[1].X) ? 0 : 1;
            ResetBall();
        }
    }
    private bool HitBrick()
    {
        int c0 = Math.Max(0, (int)MathF.Floor((bx - R - Side) / BrickW)), c1 = Math.Min(BCols - 1, (int)MathF.Floor((bx + R - Side) / BrickW));
        int r0 = Math.Max(0, (int)MathF.Floor((by - R - BrickTop) / BrickH)), r1 = Math.Min(BRows - 1, (int)MathF.Floor((by + R - BrickTop) / BrickH));
        for (int r = r0; r <= r1; r++) for (int c = c0; c <= c1; c++)
        {
            if (bricks[r, c] == 0) continue;
            float x = Side + c * BrickW, y = BrickTop + r * BrickH;
            float nx = Math.Clamp(bx, x, x + BrickW), ny = Math.Clamp(by, y, y + BrickH);
            if ((bx - nx) * (bx - nx) + (by - ny) * (by - ny) > R * R) continue;
            score += 10;
            if (--bricks[r, c] == 0)
            {
                score += 15 * level;
                for (int k = 0; k < 8; k++) sparks.Add(new Spark { X = x + BrickW / 2, Y = y + BrickH / 2, VX = (float)(rng.NextDouble() - 0.5) * 260, VY = (float)(rng.NextDouble() - 0.8) * 220, Life = 0.6f, C = RowColors[r] });
                if (rng.NextDouble() < 0.12) drops.Add(new Drop { X = x + BrickW / 2, Y = y + BrickH / 2, Wide = rng.NextDouble() < 0.7 });
                bool cleared = true; foreach (int b in bricks) cleared &= b == 0;
                if (cleared) { level++; score += 250; drops.Clear(); BuildLevel(); ResetBall(); }
            }
            return true;
        }
        return false;
    }
    protected override void Render(Graphics g)
    {
        for (int r = 0; r < BRows; r++) for (int c = 0; c < BCols; c++)
        {
            if (bricks[r, c] == 0) continue;
            var rect = new RectangleF(Side + c * BrickW + 2, BrickTop + r * BrickH + 2, BrickW - 4, BrickH - 4);
            using var path = Theme.Round(rect, 6);
            using var fill = new LinearGradientBrush(rect, ControlPaint.Light(RowColors[r], 0.3f), ControlPaint.Dark(RowColors[r], 0.1f), 90f);
            g.FillPath(fill, path);
            if (bricks[r, c] > 1) { using var pen = new Pen(Color.FromArgb(220, Color.White), 2); using var inner = Theme.Round(RectangleF.Inflate(rect, -3, -3), 4); g.DrawPath(pen, inner); }
        }
        foreach (var s in sparks) using (var b = new SolidBrush(Color.FromArgb((int)(255 * Math.Clamp(s.Life / 0.6f, 0, 1)), s.C))) g.FillEllipse(b, s.X - 2.5f, s.Y - 2.5f, 5, 5);
        foreach (var d in drops)
        {
            var rect = new RectangleF(d.X - 18, d.Y - 9, 36, 18);
            using (var path = Theme.Round(rect, 9)) using (var b = new SolidBrush(d.Wide ? Mint : Amber)) g.FillPath(b, path);
            Say(g, d.Wide ? "↔" : "+1", 12, FontStyle.Bold, Color.FromArgb(20, 23, 35), rect.Y + 1, rect.Width, rect.X);
        }
        foreach (var p in paddles)
            using (var path = Theme.Round(new RectangleF(p.X - p.Width / 2, PaddleY, p.Width, PaddleH), 7)) using (var b = new SolidBrush(p.WideLeft > 0 ? Mint : p.Color)) g.FillPath(b, path);
        Glow(g, new PointF(bx, by), R, Color.White);
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 18, 300, 22, StringAlignment.Near);
        Say(g, $"Level {level}", 14, FontStyle.Regular, Muted, 28, W, 0);
        for (int i = 0; i < lives; i++) Glow(g, new PointF(W - 30 - i * 22, 36), 6, Accent);
        if (stuck && phase == Phase.Playing)
            Say(g, paddles.Count < 2 ? "Space, Ⓐ or click to launch" : server == 0 ? "Player 1: Space or Ⓐ to launch" : "Player 2: F or Ⓐ to launch", 15, FontStyle.Regular, Muted, PaddleY - 70, W);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        float bw = r.Width / 8, bh = r.Height / 10;
        for (int row = 0; row < 4; row++) for (int c = 0; c < 6; c++)
        {
            if ((row == 3 && c is 1 or 4) || (row == 2 && c == 2)) continue;
            using var path = Theme.Round(new RectangleF(r.X + bw + c * bw + 1.5f, r.Y + bh + row * bh + 1.5f, bw - 3, bh - 3), 3);
            using var b = new SolidBrush(RowColors[row]); g.FillPath(b, path);
        }
        using (var p = Theme.Round(new RectangleF(r.X + r.Width / 2 - bw, r.Bottom - bh * 1.4f, bw * 2, bh * 0.5f), 4)) using (var b = new SolidBrush(Accent)) g.FillPath(b, p);
        Glow(g, new PointF(r.X + r.Width * 0.58f, r.Y + r.Height * 0.66f), 4, Color.White);
    }
}

// DRIFT — pilot a ship through a field of rocks: turn, thrust and fire; big rocks split into smaller, faster ones.
// Two players fly a ship each and share the score; each ship has its own lives, and the game ends when both are lost.
internal sealed class DriftGame : GameBase
{
    private const float W = 800, H = 600;
    private sealed class Rock { public float X, Y, VX, VY, Angle, Spin; public int Size; public float[] Shape = Array.Empty<float>(); }
    private sealed class Shot { public float X, Y, VX, VY, Life; }
    private sealed class Bit { public float X, Y, VX, VY, Life; public Color C; }
    private sealed class Ship
    {
        public float X, Y, VX, VY, A, Cooldown, Invulnerable, HomeX;
        public bool TurnLeft, TurnRight, Thrust, Fire;
        public int Lives = 3; public Color Color;
        public bool Out => Lives <= 0;
    }
    private readonly List<Rock> rocks = new(); private readonly List<Shot> shots = new(); private readonly List<Bit> bits = new();
    private readonly List<Ship> ships = new();
    private readonly PointF[] stars;
    private float flicker;
    private int wave;
    public override string Title => "Drift";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => Two ? "Both ships lost" : "Ship lost";
    protected override string ScoreLine => Two ? $"Score {score:N0}   ·   Wave {wave}" : $"Score {score:N0}   ·   Wave {wave}   ·   Best {GameScores.Best(Title):N0}";
    protected override Keys PadKey(Pad button) => button switch
    {
        Pad.Left => Keys.Left, Pad.Right => Keys.Right, Pad.Up or Pad.B or Pad.R1 => Keys.Up, Pad.A or Pad.X => Keys.Space, _ => Keys.None,
    };
    public DriftGame()
    {
        var seeded = new Random(7); stars = Enumerable.Range(0, 90).Select(_ => new PointF((float)seeded.NextDouble() * W, (float)seeded.NextDouble() * H)).ToArray();
        Restart();
    }
    protected override void Restart()
    {
        wave = 0; rocks.Clear(); shots.Clear(); bits.Clear(); ships.Clear();
        if (Two) { ships.Add(new Ship { HomeX = W * 0.4f, Color = Accent }); ships.Add(new Ship { HomeX = W * 0.6f, Color = P2Color }); }
        else ships.Add(new Ship { HomeX = W / 2, Color = Accent });
        foreach (var s in ships) Respawn(s);
        NextWave();
    }
    private static void Respawn(Ship s) { s.X = s.HomeX; s.Y = H / 2; s.VX = s.VY = 0; s.A = -MathF.PI / 2; s.Invulnerable = 2.5f; }
    private static float Radius(int size) => size == 3 ? 46 : size == 2 ? 27 : 15;
    private void NextWave()
    {
        wave++;
        for (int i = 0; i < 2 + wave; i++)
        {
            float x, y;
            do { x = (float)rng.NextDouble() * W; y = (float)rng.NextDouble() * H; } while (ships.Any(s => !s.Out && (x - s.X) * (x - s.X) + (y - s.Y) * (y - s.Y) < 220 * 220));
            rocks.Add(MakeRock(3, x, y));
        }
    }
    private Rock MakeRock(int size, float x, float y)
    {
        float speed = (30 + (float)rng.NextDouble() * 50) * (1 + wave * 0.07f) * (size == 1 ? 1.6f : size == 2 ? 1.25f : 1f), a = (float)(rng.NextDouble() * Math.PI * 2);
        return new Rock { X = x, Y = y, Size = size, VX = speed * MathF.Cos(a), VY = speed * MathF.Sin(a), Spin = (float)(rng.NextDouble() - 0.5) * 1.6f, Shape = Enumerable.Range(0, 11).Select(_ => 0.72f + (float)rng.NextDouble() * 0.4f).ToArray() };
    }
    private static void Control(Ship? s, Keys key, bool isDown)
    {
        if (s == null) return;
        if (key is Keys.Left or Keys.A) s.TurnLeft = isDown;
        else if (key is Keys.Right or Keys.D) s.TurnRight = isDown;
        else if (key is Keys.Up or Keys.W) s.Thrust = isDown;
        else if (key == Keys.Space) s.Fire = isDown;
    }
    protected override void Key(Keys key, bool isDown) => Control(ships.ElementAtOrDefault(0), key, isDown);
    protected override void Key2(Keys key, bool isDown) => Control(ships.ElementAtOrDefault(1), key, isDown);
    private static void Wrap(ref float x, ref float y, float margin) { if (x < -margin) x += W + margin * 2; else if (x > W + margin) x -= W + margin * 2; if (y < -margin) y += H + margin * 2; else if (y > H + margin) y -= H + margin * 2; }
    private void Burst(float x, float y, Color c, int count)
    {
        for (int i = 0; i < count; i++)
        { float a = (float)(rng.NextDouble() * Math.PI * 2), v = 40 + (float)rng.NextDouble() * 160; bits.Add(new Bit { X = x, Y = y, VX = v * MathF.Cos(a), VY = v * MathF.Sin(a), Life = 0.5f + (float)rng.NextDouble() * 0.5f, C = c }); }
    }
    protected override void Step(float dt)
    {
        flicker += dt;
        foreach (var s in ships)
        {
            if (s.Out) continue;
            s.A += ((s.TurnRight ? 1 : 0) - (s.TurnLeft ? 1 : 0)) * 4.2f * dt;
            if (s.Thrust) { s.VX += MathF.Cos(s.A) * 300 * dt; s.VY += MathF.Sin(s.A) * 300 * dt; }
            float damp = MathF.Pow(0.55f, dt); s.VX *= damp; s.VY *= damp;
            float sp = MathF.Sqrt(s.VX * s.VX + s.VY * s.VY); if (sp > 420) { s.VX *= 420 / sp; s.VY *= 420 / sp; }
            s.X += s.VX * dt; s.Y += s.VY * dt; Wrap(ref s.X, ref s.Y, 12);
            s.Invulnerable -= dt; s.Cooldown -= dt;
            if (s.Fire && s.Cooldown <= 0 && shots.Count < 8 * ships.Count)
            {
                shots.Add(new Shot { X = s.X + MathF.Cos(s.A) * 16, Y = s.Y + MathF.Sin(s.A) * 16, VX = MathF.Cos(s.A) * 560 + s.VX, VY = MathF.Sin(s.A) * 560 + s.VY, Life = 0.95f });
                s.Cooldown = 0.17f;
            }
        }
        for (int i = shots.Count - 1; i >= 0; i--) { var s = shots[i]; s.X += s.VX * dt; s.Y += s.VY * dt; Wrap(ref s.X, ref s.Y, 2); if ((s.Life -= dt) <= 0) shots.RemoveAt(i); }
        for (int i = bits.Count - 1; i >= 0; i--) { var b = bits[i]; b.X += b.VX * dt; b.Y += b.VY * dt; if ((b.Life -= dt) <= 0) bits.RemoveAt(i); }
        foreach (var r in rocks) { r.X += r.VX * dt; r.Y += r.VY * dt; r.Angle += r.Spin * dt; Wrap(ref r.X, ref r.Y, Radius(r.Size)); }
        for (int i = rocks.Count - 1; i >= 0; i--)
        {
            var r = rocks[i]; float rad = Radius(r.Size);
            int hit = shots.FindIndex(s => (s.X - r.X) * (s.X - r.X) + (s.Y - r.Y) * (s.Y - r.Y) < rad * rad);
            if (hit < 0) continue;
            shots.RemoveAt(hit); rocks.RemoveAt(i);
            score += r.Size == 3 ? 20 : r.Size == 2 ? 50 : 100;
            Burst(r.X, r.Y, Color.FromArgb(190, 196, 220), 6 + r.Size * 3);
            if (r.Size > 1) { rocks.Add(MakeRock(r.Size - 1, r.X, r.Y)); rocks.Add(MakeRock(r.Size - 1, r.X, r.Y)); }
        }
        foreach (var s in ships)
        {
            if (s.Out || s.Invulnerable > 0 || !rocks.Any(r => { float reach = Radius(r.Size) * 0.85f + 11; return (r.X - s.X) * (r.X - s.X) + (r.Y - s.Y) * (r.Y - s.Y) < reach * reach; })) continue;
            Burst(s.X, s.Y, s.Color, 26); Burst(s.X, s.Y, Amber, 12);
            s.Lives--; s.Fire = s.Thrust = false;
            if (ships.All(x => x.Out)) { EndGame(); return; }
            if (!s.Out) Respawn(s);
        }
        if (rocks.Count == 0) NextWave();
    }
    private static PointF[] ShipPoints(float x, float y, float a, float s) => new[]
    {
        new PointF(x + MathF.Cos(a) * 16 * s, y + MathF.Sin(a) * 16 * s),
        new PointF(x + MathF.Cos(a + 2.5f) * 12 * s, y + MathF.Sin(a + 2.5f) * 12 * s),
        new PointF(x + MathF.Cos(a + MathF.PI) * 5 * s, y + MathF.Sin(a + MathF.PI) * 5 * s),
        new PointF(x + MathF.Cos(a - 2.5f) * 12 * s, y + MathF.Sin(a - 2.5f) * 12 * s),
    };
    private static PointF[] RockPoints(Rock r)
    {
        float rad = Radius(r.Size); var pts = new PointF[r.Shape.Length];
        for (int i = 0; i < pts.Length; i++) { float a = r.Angle + i * MathF.PI * 2 / pts.Length; pts[i] = new(r.X + MathF.Cos(a) * rad * r.Shape[i], r.Y + MathF.Sin(a) * rad * r.Shape[i]); }
        return pts;
    }
    protected override void Render(Graphics g)
    {
        using (var star = new SolidBrush(Color.FromArgb(70, 255, 255, 255))) foreach (var s in stars) g.FillRectangle(star, s.X, s.Y, 1.6f, 1.6f);
        using (var fill = new SolidBrush(Color.FromArgb(30, 160, 166, 196))) using (var pen = new Pen(Color.FromArgb(200, 170, 176, 204), 2))
            foreach (var r in rocks) { var pts = RockPoints(r); g.FillPolygon(fill, pts); g.DrawPolygon(pen, pts); }
        foreach (var b in bits) using (var br = new SolidBrush(Color.FromArgb((int)(255 * Math.Clamp(b.Life, 0, 1)), b.C))) g.FillEllipse(br, b.X - 2, b.Y - 2, 4, 4);
        foreach (var s in shots) Glow(g, new PointF(s.X, s.Y), 2.6f, Color.White);
        foreach (var s in ships)
        {
            if (phase == Phase.Over || s.Out || (s.Invulnerable > 0 && (int)(flicker * 10) % 2 != 0)) continue;
            if (s.Thrust && phase == Phase.Playing)
            {
                float len = 14 + MathF.Sin(flicker * 40) * 4;
                var flame = new[] { new PointF(s.X + MathF.Cos(s.A + 2.7f) * 8, s.Y + MathF.Sin(s.A + 2.7f) * 8), new PointF(s.X - MathF.Cos(s.A) * len, s.Y - MathF.Sin(s.A) * len), new PointF(s.X + MathF.Cos(s.A - 2.7f) * 8, s.Y + MathF.Sin(s.A - 2.7f) * 8) };
                using var fb = new SolidBrush(Amber); g.FillPolygon(fb, flame);
            }
            var hullPoints = ShipPoints(s.X, s.Y, s.A, 1);
            using var hull = new SolidBrush(Color.FromArgb(20, 23, 35)); g.FillPolygon(hull, hullPoints);
            using var edge = new Pen(s.Color, 2.2f) { LineJoin = LineJoin.Round }; g.DrawPolygon(edge, hullPoints);
        }
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 14, 300, 20, StringAlignment.Near);
        Say(g, $"Wave {wave}", 14, FontStyle.Regular, Muted, 24, W, 0);
        // Lives: player 1's along the top right, player 2's under them.
        for (int k = 0; k < ships.Count; k++)
            using (var life = new Pen(ships[k].Color, 1.6f)) for (int i = 0; i < ships[k].Lives; i++) g.DrawPolygon(life, ShipPoints(W - 30 - i * 26, 34 + k * 30, -MathF.PI / 2, 0.7f));
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        var seeded = new Random(3);
        using (var star = new SolidBrush(Color.FromArgb(70, 255, 255, 255))) for (int i = 0; i < 30; i++) g.FillRectangle(star, r.X + (float)seeded.NextDouble() * r.Width, r.Y + (float)seeded.NextDouble() * r.Height, 1.4f, 1.4f);
        float k = r.Height / 140f;
        using (var pen = new Pen(Color.FromArgb(200, 170, 176, 204), 1.6f))
            foreach (var (fx, fy, size) in new[] { (0.25f, 0.35f, 30f), (0.72f, 0.3f, 18f), (0.78f, 0.72f, 10f), (0.35f, 0.75f, 12f) })
            {
                var pts = new PointF[9];
                for (int i = 0; i < 9; i++) { float a = i * MathF.PI * 2 / 9, rad = size * k * (0.78f + 0.3f * (float)seeded.NextDouble()); pts[i] = new(r.X + r.Width * fx + MathF.Cos(a) * rad, r.Y + r.Height * fy + MathF.Sin(a) * rad); }
                g.DrawPolygon(pen, pts);
            }
        using (var edge = new Pen(Accent, 1.8f)) g.DrawPolygon(edge, ShipPoints(r.X + r.Width * 0.52f, r.Y + r.Height * 0.55f, -0.9f, k * 0.9f));
        Glow(g, new PointF(r.X + r.Width * 0.6f, r.Y + r.Height * 0.4f), 2, Color.White);
    }
}

// NIGHTLINE — run across the rooftops of a city at night: jump the gaps (double jump in the air), clear rooftop
// vents and grab signals. It keeps getting faster. Two players run side by side over the same roofs; whoever stays
// on the skyline longer wins.
internal sealed class NightlineGame : GameBase
{
    private const float W = 900, H = 500, PX = 170, Box = 26;
    private sealed class Roof { public float X, Width, Top, Vent = -1, Coin = -1; public int Seed; public bool Taken; }
    private sealed class Runner
    {
        public float X, Y, VY, OutAt = -1; public bool Grounded; public int Jumps, Bonus; public Color Color;
        public readonly Queue<PointF> Trail = new();
        public bool Out => OutAt >= 0;
        public void Jump()
        {
            if (Out) return;
            if (Grounded) { VY = -780; Grounded = false; Jumps = 1; }
            else if (Jumps < 2) { VY = -680; Jumps = 2; }
        }
    }
    private readonly List<Roof> roofs = new(); private readonly List<Runner> runners = new();
    private readonly (float X, float W, float H)[] skyline;
    private float speed, distance, time;
    public override string Title => "Nightline";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => !Two ? "Off the skyline"
        : runners[0].OutAt == runners[1].OutAt ? "Dead heat" : runners[0].OutAt > runners[1].OutAt ? "Player 1 wins!" : "Player 2 wins!";
    protected override string ScoreLine => Two
        ? $"Player 1  {Ran(runners[0]) / 50:N0} m   ·   Player 2  {Ran(runners[1]) / 50:N0} m   ·   Score {score:N0}"
        : $"Score {score:N0}   ·   {distance / 50:N0} m   ·   Best {GameScores.Best(Title):N0}";
    private float Ran(Runner p) => p.Out ? p.OutAt : distance;
    protected override Keys PadKey(Pad button) => button is Pad.A or Pad.B or Pad.Up ? Keys.Space : Keys.None;
    public NightlineGame()
    {
        var seeded = new Random(11); float x = 0; var list = new List<(float, float, float)>();
        while (x < W * 2) { float w = 30 + (float)seeded.NextDouble() * 70; list.Add((x, w, 60 + (float)seeded.NextDouble() * 140)); x += w + 4; }
        skyline = list.ToArray(); Restart();
    }
    protected override void Restart()
    {
        roofs.Clear(); runners.Clear();
        roofs.Add(new Roof { X = -60, Width = 720, Top = 360, Seed = 1 });
        speed = 330; distance = time = 0;
        while (roofs[^1].X + roofs[^1].Width < W * 2) AddRoof();
        runners.Add(new Runner { X = PX, Color = Accent });
        if (Two) runners.Add(new Runner { X = PX - 70, Color = P2Color });
        foreach (var r in runners) { r.Y = 360 - Box; r.Grounded = true; }
    }
    private void AddRoof()
    {
        var last = roofs[^1];
        float gap = 70 + (float)rng.NextDouble() * (50 + speed * 0.12f), width = 160 + (float)rng.NextDouble() * 280;
        float top = Math.Clamp(last.Top + (float)(rng.NextDouble() * 180 - 90), 230, 420);
        var roof = new Roof { X = last.X + last.Width + gap, Width = width, Top = top, Seed = rng.Next() };
        if (width > 260 && rng.NextDouble() < 0.4) roof.Vent = width * (0.45f + (float)rng.NextDouble() * 0.25f);
        if (rng.NextDouble() < 0.55) roof.Coin = width * (0.2f + (float)rng.NextDouble() * 0.6f);
        roofs.Add(roof);
    }
    protected override void Key(Keys key, bool isDown) { if (isDown && key is Keys.Space or Keys.Up or Keys.W && runners.Count > 0) runners[0].Jump(); }
    protected override void Key2(Keys key, bool isDown) { if (isDown && key is Keys.Space or Keys.Up && runners.Count > 1) runners[1].Jump(); }
    protected override void Step(float dt)
    {
        time += dt; speed = Math.Min(760, speed + 9 * dt);
        float dx = speed * dt; distance += dx;
        foreach (var r in roofs) r.X -= dx;
        roofs.RemoveAll(r => r.X + r.Width < -120);
        while (roofs[^1].X + roofs[^1].Width < W + 400) AddRoof();
        foreach (var p in runners)
        {
            if (p.Out) continue;
            if (Fell(p, dt)) p.OutAt = distance;
            else p.Trail.Enqueue(new PointF(p.X + Box / 2, p.Y + Box / 2));
            while (p.Trail.Count > (p.Out ? 0 : 10)) p.Trail.Dequeue();
        }
        score = (int)(distance / 50) + runners.Sum(p => p.Bonus);
        if (runners.All(p => p.Out)) EndGame();
    }
    /// <summary>Moves a runner one step; true if that step ends their run.</summary>
    private bool Fell(Runner p, float dt)
    {
        float before = p.Y + Box; p.VY += 2300 * dt; p.Y += p.VY * dt; float bottom = p.Y + Box;
        p.Grounded = false;
        foreach (var r in roofs)
        {
            if (p.X + Box <= r.X || p.X >= r.X + r.Width) continue;
            if (p.VY >= 0 && before <= r.Top + 1 && bottom >= r.Top) { p.Y = r.Top - Box; p.VY = 0; p.Grounded = true; p.Jumps = 0; bottom = r.Top; }
            else if (bottom > r.Top + 6) return true; // ran into the side of a building
            if (r.Vent >= 0 && p.X + Box > r.X + r.Vent + 3 && p.X < r.X + r.Vent + 19 && bottom > r.Top - 30) return true;
        }
        foreach (var r in roofs)
            if (r.Coin >= 0 && !r.Taken && Math.Abs(r.X + r.Coin - (p.X + Box / 2)) < 22 && Math.Abs(r.Top - 80 - (p.Y + Box / 2)) < 26) { r.Taken = true; p.Bonus += 25; }
        return p.Y > H + 40;
    }
    protected override void Render(Graphics g)
    {
        using (var sky = new LinearGradientBrush(new RectangleF(0, 0, W, H), Color.FromArgb(12, 14, 30), Color.FromArgb(46, 26, 72), 90f)) g.FillRectangle(sky, 0, 0, W, H);
        Glow(g, new PointF(W - 120, 80), 22, Color.FromArgb(235, 232, 210));
        float span = skyline[^1].X + skyline[^1].W, offset = distance * 0.2f % span;
        using (var far = new SolidBrush(Color.FromArgb(30, 24, 52)))
            foreach (var (x, w, h) in skyline) for (int k = 0; k < 2; k++) { float bx = x - offset + k * span; if (bx < W && bx + w > 0) g.FillRectangle(far, bx, H - h, w, h); }
        foreach (var r in roofs)
        {
            if (r.X > W || r.X + r.Width < 0) continue;
            var rect = new RectangleF(r.X, r.Top, r.Width, H - r.Top + 2);
            using (var body = new LinearGradientBrush(rect, Color.FromArgb(28, 32, 52), Color.FromArgb(16, 18, 30), 90f)) g.FillRectangle(body, rect);
            var lit = new Random(r.Seed);
            using (var window = new SolidBrush(Color.FromArgb(150, Amber))) using (var cool = new SolidBrush(Color.FromArgb(120, Accent)))
                for (float wy = r.Top + 22; wy < H; wy += 30) for (float wx = r.X + 16; wx < r.X + r.Width - 20; wx += 28) { double roll = lit.NextDouble(); if (roll < 0.28) g.FillRectangle(roll < 0.06 ? cool : window, wx, wy, 12, 14); }
            using (var edge = new Pen(Color.FromArgb(180, Accent), 2.5f)) g.DrawLine(edge, r.X, r.Top, r.X + r.Width, r.Top);
            if (r.Vent >= 0) { using var vent = Theme.Round(new RectangleF(r.X + r.Vent, r.Top - 30, 22, 30), 4); using var vb = new SolidBrush(Pink); g.FillPath(vb, vent); }
            if (r.Coin >= 0 && !r.Taken) Glow(g, new PointF(r.X + r.Coin, r.Top - 80 + MathF.Sin(time * 5 + r.Seed % 7) * 4), 7, Mint);
        }
        foreach (var p in runners)
        {
            int n = 0; foreach (var t in p.Trail) { n++; using var tb = new SolidBrush(Color.FromArgb(n * 12, p.Color)); g.FillEllipse(tb, t.X - n * 1.2f - 4, t.Y - 3, 6, 6); }
            if (p.Out) continue;
            using (var runner = Theme.Round(new RectangleF(p.X, p.Y, Box, Box), 7)) using (var rb = new SolidBrush(p.Color)) g.FillPath(rb, runner);
            using (var visor = new SolidBrush(Color.FromArgb(20, 23, 35))) g.FillRectangle(visor, p.X + 14, p.Y + 7, 8, 5);
        }
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 14, 300, 20, StringAlignment.Near);
        if (runners.Count > 1)
        {
            string Status(int i) => runners[i].Out ? $"P{i + 1} out at {runners[i].OutAt / 50:N0} m" : $"P{i + 1} running";
            Say(g, Status(0), 14, FontStyle.Bold, Accent, 18, W - 24, 0, StringAlignment.Far);
            Say(g, Status(1), 14, FontStyle.Bold, P2Color, 40, W - 24, 0, StringAlignment.Far);
        }
        else Say(g, $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Color.FromArgb(170, 176, 200), 24, W - 24, 0, StringAlignment.Far);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        using (var sky = new LinearGradientBrush(r, Color.FromArgb(12, 14, 30), Color.FromArgb(46, 26, 72), 90f)) g.FillRectangle(sky, r);
        Glow(g, new PointF(r.Right - r.Width * 0.15f, r.Y + r.Height * 0.2f), 7, Color.FromArgb(235, 232, 210));
        foreach (var (fx, top, fw) in new[] { (0f, 0.6f, 0.32f), (0.42f, 0.52f, 0.25f), (0.78f, 0.66f, 0.3f) })
        {
            var b = new RectangleF(r.X + r.Width * fx, r.Y + r.Height * top, r.Width * fw, r.Height * (1 - top));
            using (var body = new SolidBrush(Color.FromArgb(28, 32, 52))) g.FillRectangle(body, b);
            using (var edge = new Pen(Accent, 2)) g.DrawLine(edge, b.X, b.Y, b.Right, b.Y);
            using var win = new SolidBrush(Color.FromArgb(150, Amber)); for (int i = 0; i < 3; i++) g.FillRectangle(win, b.X + 8 + i * 14, b.Y + 12, 6, 7);
        }
        using (var runner = Theme.Round(new RectangleF(r.X + r.Width * 0.34f, r.Y + r.Height * 0.32f, 14, 14), 4)) using (var rb = new SolidBrush(Accent)) g.FillPath(rb, runner);
        Glow(g, new PointF(r.X + r.Width * 0.55f, r.Y + r.Height * 0.3f), 4, Mint);
    }
}

// STILL LIFE — time only moves when you move. The game is a 3D web page (three.js, Mixamo characters) shared with
// STREAM.Web and shown in WebGameHost; this draws its tile in the games menu.
internal static class StillLifeTile
{
    private static readonly Color Pink = Color.FromArgb(255, 77, 141), Hot = Color.FromArgb(255, 132, 90), Crate = Color.FromArgb(44, 50, 76), CrateEdge = Color.FromArgb(66, 74, 110), Steel = Color.FromArgb(225, 229, 240);
    private static readonly Dictionary<string, float> GunLength = new() { ["pistol"] = 15, ["shotgun"] = 22 };
    private static Color Darken(Color c, float t) => Color.FromArgb(c.A, (int)(c.R * (1 - t)), (int)(c.G * (1 - t)), (int)(c.B * (1 - t)));
    private static void DrawBody(Graphics g, float x, float y, float ang, Color col, Color head, string gun, Color? trim)
    {
        var state = g.Save(); g.TranslateTransform(x, y);
        using (var shadow = new SolidBrush(Color.FromArgb(90, 0, 0, 0))) g.FillEllipse(shadow, -12, -8, 34, 28);
        g.RotateTransform(ang * 180 / MathF.PI);
        using var hb = new SolidBrush(head);
        using (var gb = new SolidBrush(Steel)) g.FillRectangle(gb, 6, 1, GunLength[gun] + 6, 5);
        g.FillEllipse(hb, 6, 0, 8, 8); g.FillEllipse(hb, 9, -7, 8, 8);
        using (var bb = new SolidBrush(col)) g.FillEllipse(bb, -10, -17, 20, 34);
        using (var hl = new Pen(Color.FromArgb(70, 255, 255, 255), 2)) g.DrawArc(hl, -8, -15, 16, 30, 189, 99);
        g.FillEllipse(hb, -7, -8, 16, 16);
        if (trim is Color t) using (var tp = new Pen(t, 3)) g.DrawArc(tp, -8.5f, -9.5f, 19, 19, 108, 144);
        g.Restore(state);
    }
    private static void DrawStreak(Graphics g, float x, float y, float vx, float vy, Color c, float width)
    {
        float v = MathF.Max(1, MathF.Sqrt(vx * vx + vy * vy)), L = Math.Min(48, v * 0.07f), ux = vx / v, uy = vy / v;
        for (int i = 0; i < 4; i++)
        {
            float a0 = L * (1 - i / 4f), a1 = L * (1 - (i + 1) / 4f);
            using var pen = new Pen(Color.FromArgb(40 + i * 55, c), width) { StartCap = LineCap.Round, EndCap = LineCap.Round };
            g.DrawLine(pen, x - ux * a0, y - uy * a0, x - ux * a1, y - uy * a1);
        }
        using (var b = new SolidBrush(c)) g.FillEllipse(b, x - width, y - width, width * 2, width * 2);
        if (c == Hot) using (var core = new SolidBrush(Color.FromArgb(255, 243, 220))) g.FillEllipse(core, x - 1.6f, y - 1.6f, 3.2f, 3.2f);
    }
    public static void Preview(Graphics g, RectangleF r)
    {
        float s = r.Height / 140, vw = r.Width / s;
        var state = g.Save(); g.TranslateTransform(r.X, r.Y); g.ScaleTransform(s, s);
        using (var dots = new SolidBrush(Color.FromArgb(13, 255, 255, 255))) for (float x = 8; x < vw; x += 18) for (float y = 8; y < 140; y += 18) g.FillRectangle(dots, x, y, 1.6f, 1.6f);
        using (var shadow = new SolidBrush(Color.FromArgb(90, 0, 0, 0))) g.FillRectangle(shadow, vw * 0.56f + 5, 22, 30, 44);
        using (var crate = new SolidBrush(Crate)) g.FillRectangle(crate, vw * 0.56f, 16, 30, 44);
        using (var edge = new SolidBrush(CrateEdge)) g.FillRectangle(edge, vw * 0.56f, 16, 30, 3);
        float px = vw * 0.36f, py = 92, fx = vw * 0.84f, fy = 104, a = MathF.Atan2(py - fy, px - fx);
        DrawBody(g, fx, fy, a, Pink, Darken(Pink, 0.4f), "pistol", null);
        DrawBody(g, vw * 0.14f, 32, MathF.Atan2(py - 32, px - vw * 0.14f), Pink, Darken(Pink, 0.4f), "shotgun", null);
        DrawStreak(g, px + (fx - px) * 0.45f, py + (fy - py) * 0.45f, MathF.Cos(a) * 290, MathF.Sin(a) * 290, Hot, 4);
        DrawBody(g, px, py, -0.3f, Theme.Accent, Darken(Theme.Accent, 0.4f), "pistol", Color.White);
        DrawStreak(g, px + MathF.Cos(-0.3f) * 70, py + MathF.Sin(-0.3f) * 70, MathF.Cos(-0.3f) * 780, MathF.Sin(-0.3f) * 780, Color.White, 3);
        g.Restore(state);
    }
}

// HEADCOUNT — lead a squad down a neon city road, through gates that grow or shrink it, to the Warden. The game is
// a web page in 3D (games/headcount, shared with STREAM.Web) shown in WebGameHost; this draws its menu tile.
internal static class HeadcountTile
{
    public static void Preview(Graphics g, RectangleF r)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r);
        using (var sky = new LinearGradientBrush(r, Color.FromArgb(10, 6, 24), Color.FromArgb(58, 16, 72), LinearGradientMode.Vertical)) g.FillRectangle(sky, r);
        float cx = r.X + r.Width / 2, hy = r.Y + r.Height * 0.3f;
        // Striped sun on the horizon.
        var sun = new RectangleF(cx - r.Height * 0.2f, hy - r.Height * 0.22f, r.Height * 0.4f, r.Height * 0.4f);
        using (var sb = new LinearGradientBrush(sun, Color.FromArgb(255, 214, 90), Color.FromArgb(255, 60, 140), LinearGradientMode.Vertical)) g.FillEllipse(sb, sun);
        using (var gap = new SolidBrush(Color.FromArgb(40, 12, 50))) for (int i = 0; i < 4; i++) g.FillRectangle(gap, sun.X, hy - r.Height * 0.08f + i * r.Height * 0.045f, sun.Width, 1.5f + i);
        using (var ground = new SolidBrush(Color.FromArgb(14, 12, 24))) g.FillRectangle(ground, r.X, hy, r.Width, r.Bottom - hy);
        // Buildings with lit windows either side.
        var rnd = new Random(7);
        using (var wall = new SolidBrush(Color.FromArgb(26, 26, 44)))
            foreach (int side in new[] { -1, 1 })
                for (int i = 0; i < 4; i++)
                {
                    float w = r.Width * 0.09f, h = r.Height * (0.35f + (float)rnd.NextDouble() * 0.4f), x = side < 0 ? r.X + i * w : r.Right - (i + 1) * w;
                    g.FillRectangle(wall, x, r.Bottom - h, w - 2, h);
                    using var lit = new SolidBrush(Color.FromArgb(200, rnd.Next(2) == 0 ? Color.FromArgb(255, 210, 140) : Color.FromArgb(140, 230, 255)));
                    for (float wy = r.Bottom - h + 4; wy < r.Bottom - 4; wy += 6) for (float wx = x + 3; wx < x + w - 5; wx += 5) if (rnd.NextDouble() < 0.3) g.FillRectangle(lit, wx, wy, 2, 3);
                }
        // The road in perspective with glowing edges and gates.
        float topW = r.Width * 0.04f, botW = r.Width * 0.36f;
        var road = new[] { new PointF(cx - topW, hy), new PointF(cx + topW, hy), new PointF(cx + botW, r.Bottom), new PointF(cx - botW, r.Bottom) };
        using (var rb = new SolidBrush(Color.FromArgb(22, 22, 34))) g.FillPolygon(rb, road);
        using (var edge = new Pen(Theme.Accent, 2.5f)) { g.DrawLine(edge, road[0], road[3]); g.DrawLine(edge, road[1], road[2]); }
        float gy = hy + (r.Bottom - hy) * 0.28f, gw = topW + (botW - topW) * 0.28f, gh = r.Height * 0.16f;
        using (var blue = new SolidBrush(Color.FromArgb(120, 70, 170, 255))) g.FillRectangle(blue, cx - gw, gy - gh, gw - 1, gh);
        using (var red = new SolidBrush(Color.FromArgb(120, 255, 60, 110))) g.FillRectangle(red, cx + 1, gy - gh, gw - 1, gh);
        using (var font = new Font("Segoe UI", Math.Max(7f, gh * 0.42f), FontStyle.Bold, GraphicsUnit.Pixel))
        using (var sf = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        {
            g.DrawString("×2", font, Brushes.White, new RectangleF(cx - gw, gy - gh, gw, gh), sf);
            g.DrawString("−8", font, Brushes.White, new RectangleF(cx, gy - gh, gw, gh), sf);
        }
        // The squad.
        using (var squad = new SolidBrush(Theme.Accent))
            for (int i = 0; i < 18; i++)
            {
                float rr = 2.6f * MathF.Sqrt(i), a = i * 2.39996f, sx = cx - r.Width * 0.08f + MathF.Cos(a) * rr * 1.4f, sy = r.Bottom - r.Height * 0.16f + MathF.Sin(a) * rr * 0.7f;
                g.FillEllipse(squad, sx - 2.2f, sy - 2.2f, 4.4f, 4.4f);
            }
        g.Restore(state);
    }
}

// DEAD MILE — a squad against the horde on a two-lane highway. The game is a web page in 3D (games/dead-mile, shared
// with STREAM.Web) shown in WebGameHost; this draws its menu tile.
internal static class DeadMileTile
{
    public static void Preview(Graphics g, RectangleF r)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r);
        float cx = r.X + r.Width / 2, hy = r.Y + r.Height * 0.24f; var rnd = new Random(5);
        float Side(float t) => r.Width * (0.05f + 0.4f * t);
        float At(float t) => hy + (r.Bottom - hy) * t;
        void Fill(Color c, float x, float y, float w, float h) { using var b = new SolidBrush(c); g.FillRectangle(b, x, y, w, h); }
        void Dot(Color c, float x, float y, float s) { using var b = new SolidBrush(c); g.FillEllipse(b, x - s, y - s, s * 2, s * 2); }
        void Quad(Color c, float a, float b, float t0, float t1) { using var brush = new SolidBrush(c); g.FillPolygon(brush, new[] { new PointF(cx + a * Side(t0), At(t0)), new PointF(cx + b * Side(t0), At(t0)), new PointF(cx + b * Side(t1), At(t1)), new PointF(cx + a * Side(t1), At(t1)) }); }
        void Say(string text, float x, float y, float w, float h)
        {
            using var font = new Font("Segoe UI", Math.Max(7f, h * 0.7f), FontStyle.Bold, GraphicsUnit.Pixel);
            using var sf = new StringFormat(StringFormatFlags.NoWrap | StringFormatFlags.NoClip) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
            g.DrawString(text, font, Brushes.White, new RectangleF(x, y, w, h), sf);
        }
        using (var sky = new LinearGradientBrush(new RectangleF(r.X, r.Y, r.Width, hy - r.Y + 1), Color.FromArgb(96, 124, 140), Color.FromArgb(206, 206, 180), LinearGradientMode.Vertical)) g.FillRectangle(sky, r.X, r.Y, r.Width, hy - r.Y);
        for (int i = 0; i < 12; i++) { float w = r.Width * (0.05f + rnd.NextSingle() * 0.06f), h = r.Height * (0.06f + rnd.NextSingle() * 0.16f); Fill(Color.FromArgb(140, 146, 136), r.X + rnd.NextSingle() * r.Width, hy - h, w, h + 2); }
        Fill(Color.FromArgb(94, 98, 80), r.X, hy, r.Width, r.Bottom - hy);
        foreach (int s in new[] { -1, 1 })
            for (int i = 0; i < 2; i++)
            {
                float w = r.Width * 0.11f, x = cx + s * r.Width * (0.33f + i * 0.11f) - w / 2, y = r.Y + r.Height * (0.2f - i * 0.07f);
                Fill(i == 1 ? Color.FromArgb(122, 81, 54) : Color.FromArgb(108, 116, 112), x, y, w, r.Height); Fill(Color.FromArgb(201, 154, 30), x, y + r.Height * 0.12f, w, 3);
            }
        // The highway: hazard edges, asphalt, the barrier between the lanes and their dashes.
        Quad(Color.FromArgb(196, 150, 32), -1.08f, 1.08f, 0, 1); Quad(Color.FromArgb(74, 75, 80), -1, 1, 0, 1); Quad(Color.FromArgb(170, 168, 160), -0.04f, 0.04f, 0, 0.6f);
        foreach (float s in new[] { -0.5f, 0.5f }) for (int i = 0; i < 5; i++) Quad(Color.FromArgb(225, 222, 208), s - 0.012f, s + 0.012f, i * 0.2f, i * 0.2f + 0.09f);
        // Gates down the right lane; the horde and a crate in the left.
        foreach (var (t, text, c) in new[] { (0.12f, "+1", Color.FromArgb(184, 47, 157, 255)), (0.24f, "+3", Color.FromArgb(184, 180, 92, 255)), (0.42f, "+2", Color.FromArgb(184, 47, 157, 255)) })
        { float w = Side(t) * 0.84f, h = r.Height * (0.07f + t * 0.32f), x = cx + Side(t) * 0.08f; Fill(c, x, At(t) - h, w, h); Say(text, x, At(t) - h, w, h); }
        for (int i = 0; i < 26; i++)
        {
            float t = 0.05f + i / 26f * 0.5f, x = cx - Side(t) * (0.12f + rnd.NextSingle() * 0.8f), k = r.Height * (0.012f + t * 0.045f); var c = i % 3 != 0 ? Color.FromArgb(92, 112, 62) : Color.FromArgb(122, 96, 74);
            Fill(c, x - k * 0.8f, At(t) - k * 3.4f, k * 1.6f, k * 3.4f); Dot(c, x, At(t) - k * 4, k * 0.85f);
        }
        float bw = Side(0.4f) * 0.62f, bh = bw * 0.62f, bx = cx - Side(0.4f) * 0.86f, by = At(0.4f) - bh; Fill(Color.FromArgb(150, 100, 52), bx, by, bw, bh);
        using (var edge = new Pen(Color.FromArgb(84, 50, 22), 2)) g.DrawRectangle(edge, bx, by, bw, bh);
        Say("54", bx, by, bw, bh);
        // The squad and its fire.
        float sx = cx - Side(0.86f) * 0.42f, sy = At(0.88f), u = r.Height * 0.026f;
        using (var shot = new Pen(Color.FromArgb(255, 214, 122), 2)) for (int i = 0; i < 7; i++) { float x = sx + (i - 3) * u * 1.5f, y = sy - r.Height * (0.16f + rnd.NextSingle() * 0.2f); g.DrawLine(shot, x, y, x + (cx - x) * 0.03f, y - u * 2); }
        for (int i = 0; i < 9; i++) { float x = sx + (i % 5 - 2 + (i > 4 ? 0.5f : 0)) * u * 2, y = sy + (i > 4 ? u * 2.2f : 0); Fill(Color.FromArgb(44, 58, 70), x - u * 0.75f, y - u * 3, u * 1.5f, u * 3); Dot(Theme.Accent, x, y - u * 3.6f, u * 0.8f); }
        g.Restore(state);
    }
}

// MINESWEEPER — a web page of its own (games/minesweeper, shared with STREAM.Web) shown in WebGameHost; this draws its menu tile.
internal static class MinesweeperTile
{
    // '.' covered, 'F' flag, '*' mine, '0' to '8' open
    private static readonly string[] Rows = { "..1111F.", "..1F1111", "F.211000", ".*100011", "..10001F" };
    private static readonly Color[] Numbers = { Color.Empty, Color.FromArgb(92, 179, 255), Color.FromArgb(95, 227, 154), Color.FromArgb(255, 125, 118) };
    public static void Preview(Graphics g, RectangleF r)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r, CombineMode.Intersect);
        using (var back = new SolidBrush(Color.FromArgb(15, 17, 26))) g.FillRectangle(back, r);
        int n = Rows[0].Length; float c = Math.Max(r.Width / n, r.Height / Rows.Length), x0 = r.X + (r.Width - c * n) / 2, y0 = r.Y + (r.Height - c * Rows.Length) / 2;
        using var font = new Font("Segoe UI", Math.Max(6f, c * 0.6f), FontStyle.Bold, GraphicsUnit.Pixel);
        using var middle = new StringFormat(StringFormatFlags.NoWrap | StringFormatFlags.NoClip) { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center };
        using var red = new SolidBrush(Color.FromArgb(255, 90, 82)); using var dark = new SolidBrush(Color.FromArgb(11, 13, 22)); using var spike = new Pen(dark, c * 0.07f);
        for (int j = 0; j < Rows.Length; j++)
            for (int i = 0; i < n; i++)
            {
                char k = Rows[j][i]; var box = new RectangleF(x0 + i * c + 1, y0 + j * c + 1, c - 2, c - 2); float cx = box.X + box.Width / 2, cy = box.Y + box.Height / 2, d = c * 0.34f;
                using (var fill = new SolidBrush(k == '*' ? Color.FromArgb(255, 64, 56) : k is '.' or 'F' ? Color.FromArgb(69, 77, 114) : Color.FromArgb(23, 26, 39)))
                using (var path = new GraphicsPath())
                {
                    path.AddArc(box.X, box.Y, d, d, 180, 90); path.AddArc(box.Right - d, box.Y, d, d, 270, 90); path.AddArc(box.Right - d, box.Bottom - d, d, d, 0, 90); path.AddArc(box.X, box.Bottom - d, d, d, 90, 90);
                    path.CloseFigure(); g.FillPath(fill, path);
                }
                if (k is >= '1' and <= '3') { using var ink = new SolidBrush(Numbers[k - '0']); g.DrawString(k.ToString(), font, ink, box, middle); }
                else if (k == 'F') { g.FillRectangle(Brushes.White, cx - c * 0.2f, cy - c * 0.3f, c * 0.08f, c * 0.6f); g.FillPolygon(red, new[] { new PointF(cx - c * 0.12f, cy - c * 0.32f), new PointF(cx + c * 0.3f, cy - c * 0.12f), new PointF(cx - c * 0.12f, cy + c * 0.08f) }); }
                else if (k == '*')
                {
                    for (int a = 0; a < 4; a++) { float dx = MathF.Cos(a * MathF.PI / 4) * c * 0.31f, dy = MathF.Sin(a * MathF.PI / 4) * c * 0.31f; g.DrawLine(spike, cx - dx, cy - dy, cx + dx, cy + dy); }
                    g.FillEllipse(dark, cx - c * 0.22f, cy - c * 0.22f, c * 0.44f, c * 0.44f);
                }
            }
        g.Restore(state);
    }
}

// The games menu: tiles under their sections' headings ("Consoles", "Made for STREAM"), each section starting a new row.
// Tiles shrink to fit more across (down to a readable minimum); scroll with the wheel. Arrows + Enter, or click.
internal sealed class GamesMenu : Control
{
    private IReadOnlyList<GameInfo> games;
    private int selected, hover = -1, scrollY;
    public event Action<GameInfo>? GameChosen;
    /// <summary>← on the first column: hand over to the section menu (as the library's cards do).</summary>
    public event Action? LeftEdgeReached;
    public GamesMenu(IReadOnlyList<GameInfo> games)
    {
        this.games = games;
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        BackColor = Theme.Background; TabStop = true; Cursor = Cursors.Hand;
        // A controller moves around the menu too: the D-pad or stick picks a game and Ⓐ starts it.
        GamePads.Start();
        padTimer.Tick += (_, _) => PollPad();
        padTimer.Start();
    }
    /// <summary>Changes the tiles shown, keeping the chosen one when it is still there.</summary>
    public void SetGames(IReadOnlyList<GameInfo> list)
    {
        string? was = games.Count > 0 ? games[Math.Min(selected, games.Count - 1)].Title : null;
        games = list; layout = null; hover = -1;
        selected = Math.Max(0, list.ToList().FindIndex(g => g.Title == was));
        ScrollTo(scrollY); Invalidate();
    }
    private readonly System.Windows.Forms.Timer padTimer = new() { Interval = 30 };
    private Pad padHeld = Pad.A | Pad.Start; // swallow a press still held from before
    private float padRepeat;
    private void PollPad()
    {
        if (!Visible || !Focused || Form.ActiveForm == null || games.Count == 0) { padHeld = Pad.A | Pad.Start; return; }
        Pad now = GamePads.Read(0) | GamePads.Read(1), pressed = now & ~padHeld, dirs = now & Pad.Directions;
        padHeld = now;
        if ((pressed & (Pad.A | Pad.Start)) != 0) { GameChosen?.Invoke(games[selected]); return; }
        // A held direction moves once, then repeats after a short wait.
        if (dirs == Pad.None) return;
        if ((pressed & Pad.Directions) != 0) padRepeat = 0.35f;
        else if ((padRepeat -= 0.03f) > 0) return;
        else padRepeat = 0.12f;
        MoveSelection(dirs.HasFlag(Pad.Right) ? Keys.Right : dirs.HasFlag(Pad.Left) ? Keys.Left : dirs.HasFlag(Pad.Down) ? Keys.Down : Keys.Up);
    }
    protected override void Dispose(bool disposing) { if (disposing) padTimer.Dispose(); base.Dispose(disposing); }
    private float K => DeviceDpi / 96f;
    private int Gap => (int)(18 * K);
    private int HeadingHeight => (int)(46 * K);
    private int TileHeight(int width) => (int)((width - 24 * K) * 0.52f + 148 * K);

    // Where everything goes, before scrolling: each tile, its row and column, and the headings.
    private sealed record Placement(Size For, int Columns, Rectangle[] Tiles, int[] Rows, (string Text, int Y)[] Headings, int Height);
    private Placement? layout;
    private Placement Arrange()
    {
        if (layout != null && layout.For == Size) return layout;
        // As many columns as fit at a readable width, up to the most any section needs.
        int most = games.GroupBy(g => g.Section).Select(s => s.Count()).DefaultIfEmpty(1).Max(), columns = 1;
        while (columns < most && (Width - Gap * columns) / (columns + 1) >= 230 * K) columns++;
        int width = Math.Max(1, Math.Min((int)(420 * K), (Width - Gap * (columns - 1)) / columns)), height = TileHeight(width);
        var tiles = new Rectangle[games.Count]; var rows = new int[games.Count]; var headings = new List<(string, int)>();
        int y = (int)(8 * K), row = -1, column = 0;
        for (int i = 0; i < games.Count; i++)
        {
            if (i == 0 || games[i].Section != games[i - 1].Section)
            {
                if (i > 0) y += height + Gap + (int)(10 * K);
                if (games[i].Section.Length > 0) { headings.Add((games[i].Section, y)); y += HeadingHeight; }
                row++; column = 0;
            }
            else if (column == columns) { y += height + Gap; row++; column = 0; }
            tiles[i] = new Rectangle(column * (width + Gap), y, width, height); rows[i] = row; column++;
        }
        return layout = new Placement(Size, columns, tiles, rows, headings.ToArray(), games.Count == 0 ? 0 : y + height + Gap);
    }
    private int ContentHeight => Arrange().Height;
    private Rectangle Tile(int i) { var r = Arrange().Tiles[i]; r.Offset(0, -scrollY); return r; }
    private void ScrollTo(int value) { int v = Math.Clamp(value, 0, Math.Max(0, ContentHeight - Height)); if (v != scrollY) { scrollY = v; Invalidate(); } }
    protected override void OnResize(EventArgs e) { base.OnResize(e); ScrollTo(scrollY); }
    protected override void OnMouseWheel(MouseEventArgs e) { base.OnMouseWheel(e); ScrollTo(scrollY - e.Delta * (int)(60 * K) / 120); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        using var title = new Font("Segoe UI", 15, FontStyle.Bold); using var body = new Font("Segoe UI", 10); using var heading = new Font("Segoe UI", 13, FontStyle.Bold);
        var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
        foreach (var (text, y) in Arrange().Headings)
            TextRenderer.DrawText(g, text, heading, new Rectangle((int)(4 * K), y - scrollY, Width, HeadingHeight - (int)(8 * K)), Theme.Text, flags | TextFormatFlags.SingleLine | TextFormatFlags.Bottom);
        for (int i = 0; i < games.Count; i++)
        {
            var r = Tile(i); var game = games[i];
            if (r.Bottom < 0 || r.Top > Height) continue;
            using (var path = Theme.Round(r, 16 * K)) using (var fill = new SolidBrush(Theme.Surface)) g.FillPath(fill, path);
            var art = new Rectangle(r.X + (int)(12 * K), r.Y + (int)(12 * K), r.Width - (int)(24 * K), (int)((r.Width - 24 * K) * 0.52f));
            using (var path = Theme.Round(art, 11 * K)) using (var fill = new SolidBrush(Color.FromArgb(14, 16, 26)))
            { g.FillPath(fill, path); var state = g.Save(); g.SetClip(path); game.Preview(g, art); g.Restore(state); }
            TextRenderer.DrawText(g, game.Title, title, new Rectangle(r.X + (int)(16 * K), art.Bottom + (int)(10 * K), r.Width - (int)(32 * K), (int)(34 * K)), Color.White, flags | TextFormatFlags.SingleLine);
            TextRenderer.DrawText(g, game.Tagline, body, new Rectangle(r.X + (int)(16 * K), art.Bottom + (int)(44 * K), r.Width - (int)(32 * K), (int)(64 * K)), Theme.Muted, flags | TextFormatFlags.WordBreak);
            int best = GameScores.Best(game.Title);
            TextRenderer.DrawText(g, game.Note.Length > 0 ? game.Note : best > 0 ? $"Best {best:N0}" : "Not played yet", body, new Rectangle(r.X + (int)(16 * K), r.Bottom - (int)(30 * K), r.Width - (int)(32 * K), (int)(22 * K)), best > 0 ? Theme.Accent : Theme.Muted, flags | TextFormatFlags.SingleLine);
            if (i == hover || (i == selected && Focused)) using (var pen = new Pen(Theme.Accent, 2 * K)) using (var path = Theme.Round(r, 16 * K)) g.DrawPath(pen, path);
        }
    }
    private int HitTest(Point p) => Enumerable.Range(0, games.Count).FirstOrDefault(i => Tile(i).Contains(p), -1);
    protected override void OnMouseMove(MouseEventArgs e) { base.OnMouseMove(e); int h = HitTest(e.Location); if (h != hover) { hover = h; Invalidate(); } }
    protected override void OnMouseLeave(EventArgs e) { base.OnMouseLeave(e); hover = -1; Invalidate(); }
    protected override void OnMouseClick(MouseEventArgs e) { base.OnMouseClick(e); int h = HitTest(e.Location); if (h >= 0) { selected = h; GameChosen?.Invoke(games[h]); } }
    protected override void OnGotFocus(EventArgs e) { base.OnGotFocus(e); Invalidate(); }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); Invalidate(); }
    protected override bool IsInputKey(Keys keyData) => (keyData & Keys.KeyCode) is Keys.Left or Keys.Right or Keys.Up or Keys.Down || base.IsInputKey(keyData);
    protected override void OnKeyDown(KeyEventArgs e)
    {
        base.OnKeyDown(e);
        if (games.Count == 0) return;
        if (e.KeyCode is Keys.Enter or Keys.Space) { GameChosen?.Invoke(games[selected]); return; }
        MoveSelection(e.KeyCode);
    }
    private void MoveSelection(Keys key)
    {
        var at = Arrange(); if (games.Count == 0) return;
        int row = at.Rows[selected], x = at.Tiles[selected].X;
        // Up and down go to the next row, sections included, at the nearest column.
        int Near(int r) => Enumerable.Range(0, games.Count).Where(i => at.Rows[i] == r).MinBy(i => Math.Abs(at.Tiles[i].X - x));
        if (key == Keys.Left && at.Tiles[selected].X == 0) { LeftEdgeReached?.Invoke(); return; }
        if (key == Keys.Right) { if (selected + 1 < games.Count && at.Rows[selected + 1] == row) selected++; else return; }
        else if (key == Keys.Left) selected--;
        else if (key == Keys.Down) { if (row < at.Rows[^1]) selected = Near(row + 1); }
        else if (key == Keys.Up) { if (row > 0) selected = Near(row - 1); }
        else return;
        var tile = Tile(selected);
        // The first row of a section brings its heading into view too.
        int first = Enumerable.Range(0, games.Count).First(i => games[i].Section == games[selected].Section);
        int top = at.Rows[first] == at.Rows[selected] ? tile.Top - HeadingHeight : tile.Top;
        if (top < 0) ScrollTo(scrollY + top - (int)(8 * K));
        else if (tile.Bottom > Height) ScrollTo(scrollY + tile.Bottom - Height + (int)(8 * K));
        Invalidate();
    }
}

// REBOUND — neon dodgeball against the Vanguard with Mixamo characters. The game is a web page in 3D
// (games/rebound, shared with STREAM.Web) shown in WebGameHost; this draws its menu tile: the court from behind your baseline.
internal static class ReboundTile
{
    public static void Preview(Graphics g, RectangleF r)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r);
        Color a = Theme.Accent, p = Color.FromArgb(255, 77, 141);
        using (var bg = new LinearGradientBrush(r, Color.FromArgb(12, 8, 26), Color.FromArgb(6, 5, 14), LinearGradientMode.Vertical)) g.FillRectangle(bg, r);
        // Crowd dots in the stands behind the far end.
        var rnd = new Random(11);
        for (int row = 0; row < 4; row++)
            for (float x = r.X + 4; x < r.Right - 4; x += 7)
            {
                if (rnd.NextDouble() < 0.2) continue;
                var c = rnd.NextDouble() < 0.35 ? Color.FromArgb(150, rnd.NextDouble() < 0.5 ? a : p) : Color.FromArgb(140, 90, 90, 120);
                using var b = new SolidBrush(c);
                g.FillEllipse(b, x + (float)rnd.NextDouble() * 3 - 2, r.Y + r.Height * 0.06f + row * r.Height * 0.05f - 2, 4, 4);
            }
        // The court in perspective: far half pink, near half your colour, a glowing centre line.
        float cx = r.X + r.Width / 2, farY = r.Y + r.Height * 0.3f, midY = r.Y + r.Height * 0.5f, nearY = r.Bottom - r.Height * 0.04f;
        float farW = r.Width * 0.26f, midW = r.Width * 0.34f, nearW = r.Width * 0.48f;
        PointF[] Quad(float y0, float w0, float y1, float w1) => new[] { new PointF(cx - w0, y0), new PointF(cx + w0, y0), new PointF(cx + w1, y1), new PointF(cx - w1, y1) };
        using (var far = new SolidBrush(Color.FromArgb(46, p))) g.FillPolygon(far, Quad(farY, farW, midY, midW));
        using (var near = new SolidBrush(Color.FromArgb(46, a))) g.FillPolygon(near, Quad(midY, midW, nearY, nearW));
        using (var pen = new Pen(Color.FromArgb(220, p), 2f)) g.DrawLines(pen, new[] { new PointF(cx - midW, midY), new PointF(cx - farW, farY), new PointF(cx + farW, farY), new PointF(cx + midW, midY) });
        using (var pen = new Pen(Color.FromArgb(230, a), 2f)) g.DrawLines(pen, new[] { new PointF(cx - midW, midY), new PointF(cx - nearW, nearY), new PointF(cx + nearW, nearY), new PointF(cx + midW, midY) });
        using (var pen = new Pen(Color.FromArgb(242, 230, 225, 255), 2.5f)) g.DrawLine(pen, cx - midW, midY, cx + midW, midY);
        // Players: three of theirs far away, three of yours near, with rings.
        void Player(float x, float y, float s, Color c)
        {
            using var ring = new Pen(Color.FromArgb(220, c), 1.5f); g.DrawEllipse(ring, x - s * 1.3f, y - s * 0.45f, s * 2.6f, s * 0.9f);
            using var body = new SolidBrush(Color.FromArgb(235, c));
            g.FillRectangle(body, x - s * 0.35f, y - s * 2.1f, s * 0.7f, s * 1.9f);
            g.FillEllipse(body, x - s * 0.45f, y - s * 2.95f, s * 0.9f, s * 0.9f);
        }
        foreach (int k in new[] { -1, 0, 1 }) Player(cx + k * farW * 0.6f, farY + r.Height * 0.07f, r.Height * 0.035f, p);
        foreach (int k in new[] { -1, 0, 1 }) Player(cx + k * nearW * 0.55f, nearY - r.Height * 0.12f, r.Height * 0.06f, a);
        // A ball in flight with its arc, from your side toward theirs.
        float x0 = cx + nearW * 0.55f, y0 = nearY - r.Height * 0.26f, x1 = cx - farW * 0.15f, y1 = farY + r.Height * 0.02f;
        using (var arc = new Pen(Color.FromArgb(204, 255, 193, 77), 2f) { DashPattern = new[] { 2f, 2f } })
        {
            var ctrl = new PointF((x0 + x1) / 2, r.Y + r.Height * 0.12f);
            g.DrawBezier(arc, new PointF(x0, y0), new PointF(x0 + (ctrl.X - x0) * 2 / 3, y0 + (ctrl.Y - y0) * 2 / 3), new PointF(x1 + (ctrl.X - x1) * 2 / 3, y1 + (ctrl.Y - y1) * 2 / 3), new PointF(x1, y1));
        }
        float bx = (x0 + x1) / 2 + r.Width * 0.04f, by = r.Y + r.Height * 0.2f, br = Math.Max(3f, r.Height * 0.05f);
        using (var path = new GraphicsPath())
        {
            path.AddEllipse(bx - br, by - br, br * 2, br * 2);
            using var ball = new PathGradientBrush(path) { CenterPoint = new PointF(bx - br * 0.3f, by - br * 0.3f), CenterColor = Color.White, SurroundColors = new[] { Color.FromArgb(255, 122, 61) } };
            g.FillPath(ball, path);
        }
        g.Restore(state);
    }
}

internal static class ShowdownTile
{
    public static void Preview(Graphics g, RectangleF r)
    {
        var state = g.Save(); g.SmoothingMode = SmoothingMode.AntiAlias; g.SetClip(r);
        Color a = Theme.Accent, p = Color.FromArgb(255, 77, 141);
        float cx = r.X + r.Width / 2, bottom = r.Bottom, floorY = r.Y + r.Height * 0.62f;
        using (var sky = new LinearGradientBrush(new RectangleF(r.X, r.Y - 1, r.Width, floorY - r.Y + 2), Color.FromArgb(8, 6, 22), Color.FromArgb(52, 20, 58), LinearGradientMode.Vertical)) g.FillRectangle(sky, r.X, r.Y, r.Width, floorY - r.Y);
        // Stars and a soft moon.
        var rnd = new Random(5);
        using (var star = new SolidBrush(Color.FromArgb(140, 200, 200, 255)))
            for (int i = 0; i < 26; i++) g.FillEllipse(star, r.X + (float)rnd.NextDouble() * r.Width, r.Y + (float)rnd.NextDouble() * r.Height * 0.4f, 1.6f, 1.6f);
        float mx = r.X + r.Width * 0.22f, my = r.Y + r.Height * 0.2f, mr = r.Height * 0.09f;
        using (var halo = new GraphicsPath())
        {
            halo.AddEllipse(mx - mr * 3, my - mr * 3, mr * 6, mr * 6);
            using var hb = new PathGradientBrush(halo) { CenterColor = Color.FromArgb(64, 181, 154, 255), SurroundColors = new[] { Color.FromArgb(0, 181, 154, 255) } };
            g.FillPath(hb, halo);
        }
        using (var moon = new SolidBrush(Color.FromArgb(214, 200, 182))) g.FillEllipse(moon, mx - mr, my - mr, mr * 2, mr * 2);
        // The temple: pillars, a two-tier roof with a neon eave, and lanterns.
        float tw = r.Width * 0.62f, tl = cx - tw / 2, roofY = r.Y + r.Height * 0.3f;
        using (var roof = new SolidBrush(Color.FromArgb(20, 15, 32)))
        {
            g.FillPolygon(roof, new[] { new PointF(cx - tw * 0.28f, r.Y + r.Height * 0.16f), new PointF(cx + tw * 0.28f, r.Y + r.Height * 0.16f), new PointF(cx + tw * 0.38f, roofY - r.Height * 0.07f), new PointF(cx - tw * 0.38f, roofY - r.Height * 0.07f) });
            g.FillPolygon(roof, new[] { new PointF(cx - tw * 0.4f, roofY - r.Height * 0.07f), new PointF(cx + tw * 0.4f, roofY - r.Height * 0.07f), new PointF(cx + tw * 0.56f, roofY), new PointF(cx - tw * 0.56f, roofY) });
        }
        using (var eave = new Pen(Color.FromArgb(220, a), 1.5f)) g.DrawLine(eave, cx - tw * 0.56f, roofY, cx + tw * 0.56f, roofY);
        using (var pillar = new SolidBrush(Color.FromArgb(92, 26, 34)))
            for (int i = 0; i < 6; i++) g.FillRectangle(pillar, tl + (i + 0.5f) * tw / 6 - 2, roofY + 2, 4, floorY - roofY - 2);
        using (var lantern = new SolidBrush(Color.FromArgb(255, 120, 40)))
            for (int i = 0; i < 5; i++) { float lr = Math.Max(1.5f, r.Height * 0.018f); g.FillEllipse(lantern, tl + (i + 1) * tw / 6 - lr, roofY + r.Height * 0.07f - lr, lr * 2, lr * 2); }
        // The floor and its rune circle.
        using (var floor = new SolidBrush(Color.FromArgb(34, 30, 46))) g.FillRectangle(floor, r.X, floorY, r.Width, bottom - floorY);
        float fh = bottom - floorY;
        using (var rune = new Pen(Color.FromArgb(110, a), 1.5f)) g.DrawEllipse(rune, cx - r.Width * 0.4f, floorY + fh * 0.55f - fh * 0.38f, r.Width * 0.8f, fh * 0.76f);
        // Two fighters: yours throwing a punch, theirs in guard; an impact star between them.
        float s = r.Height * 0.17f, baseY = bottom - r.Height * 0.08f;
        void Fighter(float x, int dir, Color c, bool punch)
        {
            float hipY = baseY - s * 1.0f, shX = x + dir * s * 0.14f, shY = baseY - s * 1.75f;
            using (var glow = new GraphicsPath())
            {
                glow.AddEllipse(x - s, baseY - s * 0.3f, s * 2, s * 0.6f);
                using var gb = new PathGradientBrush(glow) { CenterColor = Color.FromArgb(90, c), SurroundColors = new[] { Color.FromArgb(0, c) } };
                g.FillPath(gb, glow);
            }
            Pen P(float w) => new(Color.FromArgb(240, c), w) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round };
            using (var legs = P(s * 0.24f)) g.DrawLines(legs, new[] { new PointF(x - dir * s * 0.5f, baseY), new PointF(x, hipY), new PointF(x + dir * s * 0.55f, baseY) });
            using (var torso = P(s * 0.36f)) g.DrawLine(torso, x, hipY, shX, shY);
            using (var head = new SolidBrush(Color.FromArgb(240, c))) g.FillEllipse(head, shX + dir * s * 0.08f - s * 0.2f, shY - s * 0.36f - s * 0.2f, s * 0.4f, s * 0.4f);
            using var arm = P(s * 0.16f);
            if (punch) g.DrawLine(arm, shX, shY, shX + dir * s * 0.85f, shY);
            else g.DrawLines(arm, new[] { new PointF(shX, shY), new PointF(shX + dir * s * 0.35f, shY + s * 0.15f), new PointF(shX + dir * s * 0.4f, shY - s * 0.2f) });
            g.DrawLines(arm, new[] { new PointF(shX, shY), new PointF(shX + dir * s * 0.25f, shY + s * 0.25f), new PointF(shX + dir * s * 0.32f, shY - s * 0.12f) });
        }
        Fighter(cx - s * 0.75f, 1, a, true); Fighter(cx + s * 0.9f, -1, p, false);
        float ix = cx + s * 0.28f, iy = baseY - s * 1.75f;
        var starPts = new PointF[16];
        for (int i = 0; i < 16; i++) { double ang = i / 16.0 * Math.PI * 2; float rr = i % 2 == 1 ? s * 0.12f : s * 0.38f; starPts[i] = new PointF(ix + (float)Math.Cos(ang) * rr, iy + (float)Math.Sin(ang) * rr); }
        using (var star = new SolidBrush(Color.FromArgb(242, 255, 236, 190))) g.FillPolygon(star, starPts);
        // Health bars.
        float bw = r.Width * 0.36f, by = r.Y + r.Height * 0.05f, bh = Math.Max(4f, r.Height * 0.04f);
        using (var track = new SolidBrush(Color.FromArgb(204, 10, 8, 22))) { g.FillRectangle(track, r.X + r.Width * 0.06f, by, bw, bh); g.FillRectangle(track, r.X + r.Width * 0.94f - bw, by, bw, bh); }
        using (var mine = new SolidBrush(Color.FromArgb(70, 210, 110))) g.FillRectangle(mine, r.X + r.Width * 0.06f, by, bw * 0.75f, bh);
        using (var theirs = new SolidBrush(Color.FromArgb(226, 61, 94))) g.FillRectangle(theirs, r.X + r.Width * 0.94f - bw * 0.3f, by, bw * 0.3f, bh);
        g.Restore(state);
    }
}
