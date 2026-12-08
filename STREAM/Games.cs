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
internal sealed record GameInfo(string Title, string Tagline, string Help, Func<Control> Create, Action<Graphics, RectangleF> Preview);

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
    protected virtual void Key(Keys key, bool down) { }
    protected virtual string OverTitle => "Game over";
    protected virtual string ScoreLine => $"Score {score:N0}   ·   Best {GameScores.Best(Title):N0}";

    protected GameBase()
    {
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        BackColor = Theme.Background; TabStop = true;
        // The loop runs for the game's lifetime (games are disposed when closed); while the game is not on
        // screen it only pauses, so returning shows the pause overlay instead of a lost game.
        timer.Tick += (_, _) =>
        {
            double now = clock.Elapsed.TotalSeconds; float dt = (float)Math.Min(0.05, now - last); last = now;
            if (!Visible) { if (phase == Phase.Playing) phase = Phase.Paused; return; }
            if (phase == Phase.Playing) Step(dt);
            Invalidate();
        };
        clock.Start(); timer.Start();
    }
    protected override void OnLostFocus(EventArgs e) { base.OnLostFocus(e); if (phase == Phase.Playing) phase = Phase.Paused; }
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
        if (phase is Phase.Ready or Phase.Over) { if (e.KeyCode is Keys.Space or Keys.Enter) { score = 0; newBest = false; Restart(); phase = Phase.Playing; } return; }
        if (e.KeyCode == Keys.P || (phase == Phase.Paused && e.KeyCode is Keys.Space or Keys.Enter)) { phase = phase == Phase.Paused ? Phase.Playing : Phase.Paused; return; }
        if (phase == Phase.Playing) Key(e.KeyCode, true);
    }
    protected override void OnKeyUp(KeyEventArgs e) { base.OnKeyUp(e); if (phase == Phase.Playing) Key(e.KeyCode, false); }
    protected void EndGame() { phase = Phase.Over; newBest = GameScores.Submit(Title, score); }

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
        string line = phase switch { Phase.Ready => "Press Space to start", Phase.Paused => "Press P to resume", _ => newBest ? "New best!   ·   " + ScoreLine : ScoreLine };
        string hint = phase switch { Phase.Over => "Press Space to play again", Phase.Ready => GameScores.Best(Title) > 0 ? $"Best {GameScores.Best(Title):N0}" : "", _ => "" };
        Say(g, heading, 40, FontStyle.Bold, Color.White, mid - 60, size.Width);
        Say(g, line, 18, FontStyle.Regular, newBest && phase == Phase.Over ? Accent : Color.FromArgb(210, 214, 228), mid + 2, size.Width);
        if (hint.Length > 0) Say(g, hint, 14, FontStyle.Regular, Muted, mid + 40, size.Width);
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
    private bool up, down;
    public override string Title => "Rally";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => playerPoints > cpuPoints ? "You win!" : "Computer wins";
    protected override string ScoreLine => $"{playerPoints} – {cpuPoints}   ·   Longest rally {longest}   ·   Best {GameScores.Best(Title)}";
    public RallyGame() { Restart(); }
    protected override void Restart() { playerY = cpuY = (H - PaddleH) / 2; playerPoints = cpuPoints = longest = 0; Serve(rng.Next(2) == 0 ? -1 : 1); }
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
    protected override void Step(float dt)
    {
        playerY = Math.Clamp(playerY + ((down ? 1 : 0) - (up ? 1 : 0)) * 560 * dt, 10, H - PaddleH - 10);
        // The computer tracks the ball only while it approaches, a little slower than the ball can get.
        float aim = vx > 0 ? ballY - PaddleH / 2 + MathF.Sin(rally * 1.7f) * 22 : (H - PaddleH) / 2;
        float cpuSpeed = Math.Min(330 + rally * 14, 520);
        cpuY = Math.Clamp(cpuY + Math.Clamp(aim - cpuY, -cpuSpeed * dt, cpuSpeed * dt), 10, H - PaddleH - 10);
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
        using (var p = Theme.Round(new RectangleF(W - 34 - PaddleW, cpuY, PaddleW, PaddleH), 6)) using (var b = new SolidBrush(Color.FromArgb(200, 206, 225))) g.FillPath(b, p);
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
internal sealed class StackfallGame : GameBase
{
    private const int Cols = 10, Rows = 20; private const float Cell = 28, BoardX = 24, BoardY = 24;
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
    private readonly int[,] board = new int[Rows, Cols]; // 0 empty, else colour index + 1
    private bool[,] piece = Shapes[0]; private int pieceKind, px, py, nextKind;
    private readonly List<int> bag = new();
    private float fall, lockTimer; private bool softDrop;
    private int lines, level = 1;
    private readonly List<(int Row, float Time)> flashes = new();
    public override string Title => "Stackfall";
    protected override SizeF Logical => new(BoardX * 2 + Cols * Cell + 200, BoardY * 2 + Rows * Cell);
    protected override string ScoreLine => $"Score {score:N0}   ·   Lines {lines}   ·   Best {GameScores.Best(Title):N0}";
    public StackfallGame() { Restart(); }
    private int Draw() { if (bag.Count == 0) bag.AddRange(Enumerable.Range(0, 7).OrderBy(_ => rng.Next())); int k = bag[0]; bag.RemoveAt(0); return k; }
    protected override void Restart()
    {
        Array.Clear(board); bag.Clear(); lines = 0; level = 1; flashes.Clear();
        nextKind = Draw(); Spawn();
    }
    private void Spawn()
    {
        pieceKind = nextKind; nextKind = Draw(); piece = (bool[,])Shapes[pieceKind].Clone();
        px = (Cols - piece.GetLength(1)) / 2; py = pieceKind == 0 ? -1 : 0; fall = 0; lockTimer = 0;
        if (!Fits(piece, px, py)) EndGame();
    }
    private bool Fits(bool[,] shape, int x, int y)
    {
        for (int r = 0; r < shape.GetLength(0); r++) for (int c = 0; c < shape.GetLength(1); c++)
        {
            if (!shape[r, c]) continue;
            int bx = x + c, by = y + r;
            if (bx < 0 || bx >= Cols || by >= Rows || (by >= 0 && board[by, bx] != 0)) return false;
        }
        return true;
    }
    private static bool[,] Rotate(bool[,] s)
    {
        int n = s.GetLength(0); var t = new bool[n, n];
        for (int r = 0; r < n; r++) for (int c = 0; c < n; c++) t[c, n - 1 - r] = s[r, c];
        return t;
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (key == Keys.Down) { softDrop = isDown; return; }
        if (!isDown) return;
        if (key == Keys.Left && Fits(piece, px - 1, py)) { px--; lockTimer = 0; }
        else if (key == Keys.Right && Fits(piece, px + 1, py)) { px++; lockTimer = 0; }
        else if (key is Keys.Up or Keys.X)
        {
            // Rotate, nudging sideways or up if the turn would hit a wall or the stack.
            var turned = Rotate(piece);
            foreach (var (dx, dy) in new[] { (0, 0), (-1, 0), (1, 0), (-2, 0), (2, 0), (0, -1) })
                if (Fits(turned, px + dx, py + dy)) { piece = turned; px += dx; py += dy; lockTimer = 0; break; }
        }
        else if (key == Keys.Space) { int d = 0; while (Fits(piece, px, py + 1)) { py++; d++; } score += d * 2; Lock(); }
    }
    protected override void Step(float dt)
    {
        flashes.RemoveAll(f => f.Time < (float)Environment.TickCount64 / 1000 - 0.25f);
        float interval = softDrop ? 0.035f : Math.Max(0.06f, 0.8f - (level - 1) * 0.07f);
        if (!Fits(piece, px, py + 1)) { lockTimer += dt; if (lockTimer > 0.45f) Lock(); return; }
        fall += dt;
        while (fall >= interval && Fits(piece, px, py + 1)) { fall -= interval; py++; if (softDrop) score++; }
    }
    private void Lock()
    {
        for (int r = 0; r < piece.GetLength(0); r++) for (int c = 0; c < piece.GetLength(1); c++)
            if (piece[r, c] && py + r >= 0) board[py + r, px + c] = pieceKind + 1;
        int cleared = 0;
        for (int r = Rows - 1; r >= 0; r--)
        {
            bool full = true; for (int c = 0; c < Cols; c++) full &= board[r, c] != 0;
            if (!full) continue;
            cleared++; flashes.Add((r, (float)Environment.TickCount64 / 1000));
            for (int y = r; y > 0; y--) for (int c = 0; c < Cols; c++) board[y, c] = board[y - 1, c];
            for (int c = 0; c < Cols; c++) board[0, c] = 0;
            r++;
        }
        if (cleared > 0) { score += new[] { 0, 100, 250, 450, 700 }[cleared] * level; lines += cleared; level = 1 + lines / 10; }
        Spawn();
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
        using (var well = Theme.Round(new RectangleF(BoardX - 4, BoardY - 4, Cols * Cell + 8, Rows * Cell + 8), 10)) using (var b = new SolidBrush(Color.FromArgb(14, 16, 26))) g.FillPath(b, well);
        using (var grid = new Pen(Color.FromArgb(22, 255, 255, 255)))
            for (int c = 1; c < Cols; c++) g.DrawLine(grid, BoardX + c * Cell, BoardY, BoardX + c * Cell, BoardY + Rows * Cell);
        for (int r = 0; r < Rows; r++) for (int c = 0; c < Cols; c++)
            if (board[r, c] != 0) Block(g, BoardX + c * Cell, BoardY + r * Cell, Cell, Colors[board[r, c] - 1]);
        if (phase != Phase.Over)
        {
            int gy = py; while (Fits(piece, px, gy + 1)) gy++;
            for (int r = 0; r < piece.GetLength(0); r++) for (int c = 0; c < piece.GetLength(1); c++)
            {
                if (!piece[r, c]) continue;
                if (gy + r >= 0) using (var ghost = new Pen(Color.FromArgb(90, Colors[pieceKind]), 1.5f)) g.DrawRectangle(ghost, BoardX + (px + c) * Cell + 3, BoardY + (gy + r) * Cell + 3, Cell - 6, Cell - 6);
                if (py + r >= 0) Block(g, BoardX + (px + c) * Cell, BoardY + (py + r) * Cell, Cell, Colors[pieceKind]);
            }
        }
        foreach (var (row, _) in flashes) using (var f = new SolidBrush(Color.FromArgb(120, Color.White))) g.FillRectangle(f, BoardX, BoardY + row * Cell, Cols * Cell, Cell);
        float side = BoardX * 2 + Cols * Cell;
        Say(g, "NEXT", 13, FontStyle.Bold, Muted, BoardY, 180, side, StringAlignment.Near);
        var next = Shapes[nextKind]; float ns = 24;
        for (int r = 0; r < next.GetLength(0); r++) for (int c = 0; c < next.GetLength(1); c++)
            if (next[r, c]) Block(g, side + c * ns, BoardY + 28 + r * ns, ns, Colors[nextKind]);
        float y = BoardY + 150;
        foreach (var (label, value) in new[] { ("SCORE", score.ToString("N0")), ("LEVEL", level.ToString()), ("LINES", lines.ToString()), ("BEST", GameScores.Best(Title).ToString("N0")) })
        {
            Say(g, label, 13, FontStyle.Bold, Muted, y, 180, side, StringAlignment.Near);
            Say(g, value, 26, FontStyle.Bold, Color.White, y + 18, 180, side, StringAlignment.Near); y += 70;
        }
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
// It keeps getting faster; each signal caught in a row is worth more.
internal sealed class SignalOrbitGame : GameBase
{
    private const float W = 760, H = 600, Cx = W / 2, Cy = H / 2 + 10;
    private static readonly float[] Rings = { 95, 165, 235 };
    private sealed class Thing { public int Ring; public float Angle, Age, Life; public bool Static; }
    private readonly List<Thing> things = new();
    private readonly Queue<PointF> trail = new();
    private int ring = 1, streak;
    private float angle, radius = Rings[1], speed, spawn, elapsed, pulse;
    private string popup = ""; private float popupTime;
    public override string Title => "Signal Orbit";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Signal lost";
    public SignalOrbitGame() { Restart(); }
    protected override void Restart()
    {
        things.Clear(); trail.Clear(); ring = 1; radius = Rings[1]; angle = -MathF.PI / 2; streak = 0;
        speed = 1.25f; spawn = 0.4f; elapsed = 0; popup = "";
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (!isDown) return;
        if (key is Keys.Up or Keys.Right or Keys.W) ring = Math.Min(2, ring + 1);
        if (key is Keys.Down or Keys.Left or Keys.S) ring = Math.Max(0, ring - 1);
    }
    private PointF At(float r, float a) => new(Cx + r * MathF.Cos(a), Cy + r * MathF.Sin(a));
    protected override void Step(float dt)
    {
        elapsed += dt; pulse += dt; popupTime -= dt;
        speed = 1.25f + elapsed * 0.018f;
        angle += speed * dt * (165f / radius) * 0.95f; // similar ground speed on every ring
        radius += (Rings[ring] - radius) * Math.Min(1, dt * 14);
        trail.Enqueue(At(radius, angle)); while (trail.Count > 16) trail.Dequeue();
        spawn -= dt;
        if (spawn <= 0)
        {
            // Spawn ahead of the player, never right on top of them; static becomes more common over time.
            bool isStatic = rng.NextDouble() < Math.Min(0.62, 0.35 + elapsed * 0.006);
            things.Add(new Thing { Ring = rng.Next(3), Angle = angle + 1.3f + (float)rng.NextDouble() * 3.6f, Life = isStatic ? 7 : 5.5f, Static = isStatic });
            spawn = Math.Max(0.28f, 0.95f - elapsed * 0.012f) * (0.7f + (float)rng.NextDouble() * 0.6f);
        }
        var me = At(radius, angle);
        for (int i = things.Count - 1; i >= 0; i--)
        {
            var t = things[i]; t.Age += dt;
            if (t.Static) t.Angle -= 0.25f * speed * dt;
            var p = At(Rings[t.Ring], t.Angle);
            float dx = p.X - me.X, dy = p.Y - me.Y;
            if (dx * dx + dy * dy < (t.Static ? 15 * 15 : 19 * 19) && t.Age > 0.3f)
            {
                if (t.Static) { score += (int)elapsed; EndGame(); return; }
                streak++; int gain = 10 * Math.Min(streak, 5); score += gain;
                popup = streak > 1 ? $"+{gain}  ×{Math.Min(streak, 5)}" : $"+{gain}"; popupTime = 0.8f;
                things.RemoveAt(i); continue;
            }
            if (t.Age > t.Life) { if (!t.Static) streak = 0; things.RemoveAt(i); }
        }
    }
    protected override void Render(Graphics g)
    {
        for (int i = 0; i < 3; i++) { float r = 24 + ((pulse * 40 + i * 30) % 90); using var wave = new Pen(Color.FromArgb((int)Math.Max(0, 70 - r * 0.75f), Accent), 2); g.DrawEllipse(wave, Cx - r, Cy - r, r * 2, r * 2); }
        Glow(g, new PointF(Cx, Cy), 10, Accent);
        foreach (float r in Rings) using (var pen = new Pen(Color.FromArgb(r == Rings[ring] ? 80 : 34, 140, 146, 172), r == Rings[ring] ? 2 : 1.2f)) g.DrawEllipse(pen, Cx - r, Cy - r, r * 2, r * 2);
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
        int n = 0; foreach (var p in trail) { n++; using var b = new SolidBrush(Color.FromArgb(n * 9, Accent)); float s = 2 + n * 0.45f; g.FillEllipse(b, p.X - s, p.Y - s, s * 2, s * 2); }
        Glow(g, At(radius, angle), 8, Color.White);
        Say(g, score.ToString("N0"), 34, FontStyle.Bold, Color.White, 16, W - 32, 0, StringAlignment.Far);
        Say(g, streak > 1 ? $"streak ×{Math.Min(streak, 5)}" : "", 14, FontStyle.Regular, Mint, 60, W - 32, 0, StringAlignment.Far);
        Say(g, $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Muted, 22, 300, 28, StringAlignment.Near);
        if (popupTime > 0) Say(g, popup, 18, FontStyle.Bold, Color.FromArgb((int)(255 * Math.Min(1, popupTime * 2)), Mint), Cy - 70 - (0.8f - popupTime) * 30, W);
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
internal sealed class CoilGame : GameBase
{
    private const int Cols = 28, Rows = 18; private const float Cell = 28, BoardTop = 52;
    private readonly LinkedList<Point> body = new(); // head first
    private readonly Queue<Point> turns = new();
    private Point dir = new(1, 0), food = new(-1, -1), bonus = new(-1, -1);
    private bool bonusOn; private float bonusLeft, stepTimer, pulse; private int eaten;
    public override string Title => "Coil";
    protected override SizeF Logical => new(Cols * Cell, BoardTop + Rows * Cell);
    protected override string ScoreLine => $"Score {score:N0}   ·   Length {body.Count}   ·   Best {GameScores.Best(Title):N0}";
    public CoilGame() { Restart(); }
    protected override void Restart()
    {
        body.Clear(); turns.Clear(); dir = new(1, 0); eaten = 0; bonusOn = false; stepTimer = 0; bonus = new(-1, -1);
        for (int i = 0; i < 4; i++) body.AddLast(new Point(8 - i, Rows / 2));
        food = FreeCell();
    }
    private Point FreeCell()
    {
        var used = new HashSet<Point>(body) { food, bonus };
        for (int tries = 0; tries < 5000; tries++) { var p = new Point(rng.Next(Cols), rng.Next(Rows)); if (!used.Contains(p)) return p; }
        return new(-1, -1);
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (!isDown) return;
        Point next = key switch { Keys.Up or Keys.W => new(0, -1), Keys.Down or Keys.S => new(0, 1), Keys.Left or Keys.A => new(-1, 0), Keys.Right or Keys.D => new(1, 0), _ => Point.Empty };
        if (next == Point.Empty || turns.Count >= 3) return;
        var last = turns.Count > 0 ? turns.Last() : dir;
        if (next != last && (next.X != -last.X || next.Y != -last.Y)) turns.Enqueue(next);
    }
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
        if (turns.Count > 0) dir = turns.Dequeue();
        var head = body.First!.Value; var next = new Point(head.X + dir.X, head.Y + dir.Y);
        bool grow = next == food || (bonusOn && next == bonus);
        if (next.X < 0 || next.Y < 0 || next.X >= Cols || next.Y >= Rows || body.Take(body.Count - (grow ? 0 : 1)).Contains(next)) { EndGame(); return; }
        body.AddFirst(next);
        if (next == food)
        {
            score += 10; eaten++; food = FreeCell();
            if (eaten % 5 == 0) { bonusOn = true; bonusLeft = 6; bonus = FreeCell(); }
        }
        else if (bonusOn && next == bonus) { score += 50 + (int)(bonusLeft * 10); bonusOn = false; bonus = new(-1, -1); }
        else body.RemoveLast();
    }
    private static Color Blend(float f) => Color.FromArgb((int)(Accent.R + (Violet.R - Accent.R) * f), (int)(Accent.G + (Violet.G - Accent.G) * f), (int)(Accent.B + (Violet.B - Accent.B) * f));
    protected override void Render(Graphics g)
    {
        using (var dot = new SolidBrush(Color.FromArgb(18, 255, 255, 255)))
            for (int x = 0; x < Cols; x++) for (int y = 0; y < Rows; y++) g.FillEllipse(dot, x * Cell + Cell / 2 - 1.5f, BoardTop + y * Cell + Cell / 2 - 1.5f, 3, 3);
        using (var edge = new Pen(Color.FromArgb(50, Accent), 1.5f)) g.DrawRectangle(edge, 1, BoardTop, Cols * Cell - 2, Rows * Cell - 1);
        Say(g, score.ToString("N0"), 28, FontStyle.Bold, Color.White, 8, 300, 16, StringAlignment.Near);
        Say(g, $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Muted, 18, Cols * Cell - 16, 0, StringAlignment.Far);
        if (food.X >= 0) Glow(g, new PointF(food.X * Cell + Cell / 2, BoardTop + food.Y * Cell + Cell / 2), 6 + MathF.Sin(pulse * 6) * 1.2f, Mint);
        if (bonusOn && bonus.X >= 0)
        {
            var c = new PointF(bonus.X * Cell + Cell / 2, BoardTop + bonus.Y * Cell + Cell / 2);
            Glow(g, c, 8, Amber);
            using var ring = new Pen(Color.FromArgb(200, Amber), 2); g.DrawArc(ring, c.X - 13, c.Y - 13, 26, 26, -90, 360 * bonusLeft / 6);
        }
        int i = 0, n = body.Count;
        foreach (var p in body)
        {
            float inset = i == 0 ? 1.5f : 3;
            using (var path = Theme.Round(new RectangleF(p.X * Cell + inset, BoardTop + p.Y * Cell + inset, Cell - inset * 2, Cell - inset * 2), 7)) using (var b = new SolidBrush(Blend(n <= 1 ? 0 : (float)i / (n - 1)))) g.FillPath(b, path);
            if (i == 0)
            {
                using var eye = new SolidBrush(Color.FromArgb(20, 23, 35));
                float cx = p.X * Cell + Cell / 2 + dir.X * 5, cy = BoardTop + p.Y * Cell + Cell / 2 + dir.Y * 5;
                g.FillEllipse(eye, cx - 2.5f + dir.Y * 5, cy - 2.5f + dir.X * 5, 5, 5); g.FillEllipse(eye, cx - 2.5f - dir.Y * 5, cy - 2.5f - dir.X * 5, 5, 5);
            }
            i++;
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
internal sealed class ShatterGame : GameBase
{
    private const float W = 800, H = 600, PaddleY = 556, PaddleH = 14, R = 8, BrickTop = 82, BrickH = 24, Side = 20;
    private const int BCols = 10, BRows = 6;
    private static readonly Color[] RowColors = { Pink, Amber, Mint, Accent, Violet, Color.FromArgb(90, 140, 255) };
    private sealed class Drop { public float X, Y; public bool Wide; }
    private sealed class Spark { public float X, Y, VX, VY, Life; public Color C; }
    private readonly int[,] bricks = new int[BRows, BCols];
    private readonly List<Drop> drops = new(); private readonly List<Spark> sparks = new();
    private float paddleX = W / 2, paddleW = 110, wideLeft, bx, by, vx, vy;
    private bool stuck = true, left, right;
    private int lives, level;
    private static float BrickW => (W - Side * 2) / BCols;
    public override string Title => "Shatter";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Out of balls";
    protected override string ScoreLine => $"Score {score:N0}   ·   Level {level}   ·   Best {GameScores.Best(Title):N0}";
    public ShatterGame() { Restart(); }
    protected override void Restart() { lives = 3; level = 1; paddleW = 110; wideLeft = 0; left = right = false; drops.Clear(); sparks.Clear(); BuildLevel(); ResetBall(); }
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
    private void ResetBall() { stuck = true; bx = paddleX; by = PaddleY - R - 1; }
    private float Speed => 400 + (level - 1) * 35;
    private void Launch()
    {
        if (!stuck) return;
        stuck = false; float a = (float)(rng.NextDouble() * 0.6 - 0.3);
        vx = Speed * MathF.Sin(a); vy = -Speed * MathF.Cos(a);
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (key is Keys.Left or Keys.A) left = isDown;
        else if (key is Keys.Right or Keys.D) right = isDown;
        else if (isDown && key is Keys.Space or Keys.Up or Keys.W) Launch();
    }
    protected override void OnMouseMove(MouseEventArgs e)
    {
        base.OnMouseMove(e);
        if (phase == Phase.Playing) paddleX = Math.Clamp(ToLogical(e.Location).X, paddleW / 2, W - paddleW / 2);
    }
    protected override void OnMouseDown(MouseEventArgs e) { base.OnMouseDown(e); if (phase == Phase.Playing) Launch(); }
    protected override void Step(float dt)
    {
        paddleX = Math.Clamp(paddleX + ((right ? 1 : 0) - (left ? 1 : 0)) * 640 * dt, paddleW / 2, W - paddleW / 2);
        if (wideLeft > 0) { wideLeft -= dt; paddleW = wideLeft > 0 ? 170 : 110; paddleX = Math.Clamp(paddleX, paddleW / 2, W - paddleW / 2); }
        for (int i = sparks.Count - 1; i >= 0; i--) { var s = sparks[i]; s.X += s.VX * dt; s.Y += s.VY * dt; s.VY += 500 * dt; if ((s.Life -= dt) <= 0) sparks.RemoveAt(i); }
        for (int i = drops.Count - 1; i >= 0; i--)
        {
            var d = drops[i]; d.Y += 170 * dt;
            if (d.Y + 10 >= PaddleY && d.Y - 10 <= PaddleY + PaddleH && Math.Abs(d.X - paddleX) <= paddleW / 2 + 14)
            { if (d.Wide) { wideLeft = 12; paddleW = 170; } else lives = Math.Min(5, lives + 1); drops.RemoveAt(i); }
            else if (d.Y > H + 20) drops.RemoveAt(i);
        }
        if (stuck) { bx = paddleX; by = PaddleY - R - 1; return; }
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
        if (vy > 0 && by + R >= PaddleY && by + R <= PaddleY + PaddleH + 10 && bx >= paddleX - paddleW / 2 - R && bx <= paddleX + paddleW / 2 + R)
        {
            float offset = Math.Clamp((bx - paddleX) / (paddleW / 2), -1, 1), speed = MathF.Sqrt(vx * vx + vy * vy), a = offset * 1.05f;
            vx = speed * MathF.Sin(a); vy = -speed * MathF.Cos(a); by = PaddleY - R;
        }
        if (by > H + 20)
        {
            if (--lives <= 0) { EndGame(); return; }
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
        using (var p = Theme.Round(new RectangleF(paddleX - paddleW / 2, PaddleY, paddleW, PaddleH), 7)) using (var b = new SolidBrush(wideLeft > 0 ? Mint : Accent)) g.FillPath(b, p);
        Glow(g, new PointF(bx, by), R, Color.White);
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 18, 300, 22, StringAlignment.Near);
        Say(g, $"Level {level}", 14, FontStyle.Regular, Muted, 28, W, 0);
        for (int i = 0; i < lives; i++) Glow(g, new PointF(W - 30 - i * 22, 36), 6, Accent);
        if (stuck && phase == Phase.Playing) Say(g, "Space or click to launch", 15, FontStyle.Regular, Muted, PaddleY - 70, W);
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
internal sealed class DriftGame : GameBase
{
    private const float W = 800, H = 600;
    private sealed class Rock { public float X, Y, VX, VY, Angle, Spin; public int Size; public float[] Shape = Array.Empty<float>(); }
    private sealed class Shot { public float X, Y, VX, VY, Life; }
    private sealed class Bit { public float X, Y, VX, VY, Life; public Color C; }
    private readonly List<Rock> rocks = new(); private readonly List<Shot> shots = new(); private readonly List<Bit> bits = new();
    private readonly PointF[] stars;
    private float sx, sy, svx, svy, sa, cooldown, invulnerable, flicker;
    private bool turnLeft, turnRight, thrust, fire;
    private int lives, wave;
    public override string Title => "Drift";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Ship lost";
    protected override string ScoreLine => $"Score {score:N0}   ·   Wave {wave}   ·   Best {GameScores.Best(Title):N0}";
    public DriftGame()
    {
        var seeded = new Random(7); stars = Enumerable.Range(0, 90).Select(_ => new PointF((float)seeded.NextDouble() * W, (float)seeded.NextDouble() * H)).ToArray();
        Restart();
    }
    protected override void Restart() { lives = 3; wave = 0; rocks.Clear(); shots.Clear(); bits.Clear(); turnLeft = turnRight = thrust = fire = false; Respawn(); NextWave(); }
    private void Respawn() { sx = W / 2; sy = H / 2; svx = svy = 0; sa = -MathF.PI / 2; invulnerable = 2.5f; }
    private static float Radius(int size) => size == 3 ? 46 : size == 2 ? 27 : 15;
    private void NextWave()
    {
        wave++;
        for (int i = 0; i < 2 + wave; i++)
        {
            float x, y;
            do { x = (float)rng.NextDouble() * W; y = (float)rng.NextDouble() * H; } while ((x - sx) * (x - sx) + (y - sy) * (y - sy) < 220 * 220);
            rocks.Add(MakeRock(3, x, y));
        }
    }
    private Rock MakeRock(int size, float x, float y)
    {
        float speed = (30 + (float)rng.NextDouble() * 50) * (1 + wave * 0.07f) * (size == 1 ? 1.6f : size == 2 ? 1.25f : 1f), a = (float)(rng.NextDouble() * Math.PI * 2);
        return new Rock { X = x, Y = y, Size = size, VX = speed * MathF.Cos(a), VY = speed * MathF.Sin(a), Spin = (float)(rng.NextDouble() - 0.5) * 1.6f, Shape = Enumerable.Range(0, 11).Select(_ => 0.72f + (float)rng.NextDouble() * 0.4f).ToArray() };
    }
    protected override void Key(Keys key, bool isDown)
    {
        if (key is Keys.Left or Keys.A) turnLeft = isDown;
        else if (key is Keys.Right or Keys.D) turnRight = isDown;
        else if (key is Keys.Up or Keys.W) thrust = isDown;
        else if (key == Keys.Space) fire = isDown;
    }
    private static void Wrap(ref float x, ref float y, float margin) { if (x < -margin) x += W + margin * 2; else if (x > W + margin) x -= W + margin * 2; if (y < -margin) y += H + margin * 2; else if (y > H + margin) y -= H + margin * 2; }
    private void Burst(float x, float y, Color c, int count)
    {
        for (int i = 0; i < count; i++)
        { float a = (float)(rng.NextDouble() * Math.PI * 2), v = 40 + (float)rng.NextDouble() * 160; bits.Add(new Bit { X = x, Y = y, VX = v * MathF.Cos(a), VY = v * MathF.Sin(a), Life = 0.5f + (float)rng.NextDouble() * 0.5f, C = c }); }
    }
    protected override void Step(float dt)
    {
        flicker += dt;
        sa += ((turnRight ? 1 : 0) - (turnLeft ? 1 : 0)) * 4.2f * dt;
        if (thrust) { svx += MathF.Cos(sa) * 300 * dt; svy += MathF.Sin(sa) * 300 * dt; }
        float damp = MathF.Pow(0.55f, dt); svx *= damp; svy *= damp;
        float sp = MathF.Sqrt(svx * svx + svy * svy); if (sp > 420) { svx *= 420 / sp; svy *= 420 / sp; }
        sx += svx * dt; sy += svy * dt; Wrap(ref sx, ref sy, 12);
        invulnerable -= dt; cooldown -= dt;
        if (fire && cooldown <= 0 && shots.Count < 8)
        {
            shots.Add(new Shot { X = sx + MathF.Cos(sa) * 16, Y = sy + MathF.Sin(sa) * 16, VX = MathF.Cos(sa) * 560 + svx, VY = MathF.Sin(sa) * 560 + svy, Life = 0.95f });
            cooldown = 0.17f;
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
        if (invulnerable <= 0 && rocks.Any(r => { float reach = Radius(r.Size) * 0.85f + 11; return (r.X - sx) * (r.X - sx) + (r.Y - sy) * (r.Y - sy) < reach * reach; }))
        {
            Burst(sx, sy, Accent, 26); Burst(sx, sy, Amber, 12);
            if (--lives <= 0) { EndGame(); return; }
            Respawn();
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
        if (phase != Phase.Over && (invulnerable <= 0 || (int)(flicker * 10) % 2 == 0))
        {
            if (thrust && phase == Phase.Playing)
            {
                float len = 14 + MathF.Sin(flicker * 40) * 4;
                var flame = new[] { new PointF(sx + MathF.Cos(sa + 2.7f) * 8, sy + MathF.Sin(sa + 2.7f) * 8), new PointF(sx - MathF.Cos(sa) * len, sy - MathF.Sin(sa) * len), new PointF(sx + MathF.Cos(sa - 2.7f) * 8, sy + MathF.Sin(sa - 2.7f) * 8) };
                using var fb = new SolidBrush(Amber); g.FillPolygon(fb, flame);
            }
            var ship = ShipPoints(sx, sy, sa, 1);
            using var hull = new SolidBrush(Color.FromArgb(20, 23, 35)); g.FillPolygon(hull, ship);
            using var edge = new Pen(Accent, 2.2f) { LineJoin = LineJoin.Round }; g.DrawPolygon(edge, ship);
        }
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 14, 300, 20, StringAlignment.Near);
        Say(g, $"Wave {wave}", 14, FontStyle.Regular, Muted, 24, W, 0);
        using (var life = new Pen(Accent, 1.6f)) for (int i = 0; i < lives; i++) g.DrawPolygon(life, ShipPoints(W - 30 - i * 26, 34, -MathF.PI / 2, 0.7f));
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
// vents and grab signals. It keeps getting faster.
internal sealed class NightlineGame : GameBase
{
    private const float W = 900, H = 500, PX = 170, Box = 26;
    private sealed class Roof { public float X, Width, Top, Vent = -1, Coin = -1; public int Seed; public bool Taken; }
    private readonly List<Roof> roofs = new(); private readonly Queue<PointF> trail = new();
    private readonly (float X, float W, float H)[] skyline;
    private float py, vy, speed, distance, time; private bool grounded; private int jumps, bonus;
    public override string Title => "Nightline";
    protected override SizeF Logical => new(W, H);
    protected override string OverTitle => "Off the skyline";
    protected override string ScoreLine => $"Score {score:N0}   ·   {distance / 50:N0} m   ·   Best {GameScores.Best(Title):N0}";
    public NightlineGame()
    {
        var seeded = new Random(11); float x = 0; var list = new List<(float, float, float)>();
        while (x < W * 2) { float w = 30 + (float)seeded.NextDouble() * 70; list.Add((x, w, 60 + (float)seeded.NextDouble() * 140)); x += w + 4; }
        skyline = list.ToArray(); Restart();
    }
    protected override void Restart()
    {
        roofs.Clear(); trail.Clear();
        roofs.Add(new Roof { X = -60, Width = 720, Top = 360, Seed = 1 });
        speed = 330; distance = time = 0; bonus = 0;
        while (roofs[^1].X + roofs[^1].Width < W * 2) AddRoof();
        py = 360 - Box; vy = 0; grounded = true; jumps = 0;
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
    protected override void Key(Keys key, bool isDown)
    {
        if (!isDown || key is not (Keys.Space or Keys.Up or Keys.W)) return;
        if (grounded) { vy = -780; grounded = false; jumps = 1; }
        else if (jumps < 2) { vy = -680; jumps = 2; }
    }
    protected override void Step(float dt)
    {
        time += dt; speed = Math.Min(760, speed + 9 * dt);
        float dx = speed * dt; distance += dx;
        foreach (var r in roofs) r.X -= dx;
        roofs.RemoveAll(r => r.X + r.Width < -120);
        while (roofs[^1].X + roofs[^1].Width < W + 400) AddRoof();
        float before = py + Box; vy += 2300 * dt; py += vy * dt; float bottom = py + Box;
        grounded = false;
        foreach (var r in roofs)
        {
            if (PX + Box <= r.X || PX >= r.X + r.Width) continue;
            if (vy >= 0 && before <= r.Top + 1 && bottom >= r.Top) { py = r.Top - Box; vy = 0; grounded = true; jumps = 0; bottom = r.Top; }
            else if (bottom > r.Top + 6) { EndGame(); return; } // ran into the side of a building
            if (r.Vent >= 0 && PX + Box > r.X + r.Vent + 3 && PX < r.X + r.Vent + 19 && bottom > r.Top - 30) { EndGame(); return; }
        }
        foreach (var r in roofs)
            if (r.Coin >= 0 && !r.Taken && Math.Abs(r.X + r.Coin - (PX + Box / 2)) < 22 && Math.Abs(r.Top - 80 - (py + Box / 2)) < 26) { r.Taken = true; bonus += 25; }
        if (py > H + 40) { EndGame(); return; }
        score = (int)(distance / 50) + bonus;
        trail.Enqueue(new PointF(PX + Box / 2, py + Box / 2)); while (trail.Count > 10) trail.Dequeue();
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
        int n = 0; foreach (var p in trail) { n++; using var tb = new SolidBrush(Color.FromArgb(n * 12, Accent)); g.FillEllipse(tb, p.X - n * 1.2f - 4, p.Y - 3, 6, 6); }
        using (var runner = Theme.Round(new RectangleF(PX, py, Box, Box), 7)) using (var rb = new SolidBrush(Accent)) g.FillPath(rb, runner);
        using (var visor = new SolidBrush(Color.FromArgb(20, 23, 35))) g.FillRectangle(visor, PX + 14, py + 7, 8, 5);
        Say(g, score.ToString("N0"), 26, FontStyle.Bold, Color.White, 14, 300, 20, StringAlignment.Near);
        Say(g, $"Best {GameScores.Best(Title):N0}", 14, FontStyle.Regular, Color.FromArgb(170, 176, 200), 24, W - 24, 0, StringAlignment.Far);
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
// (down to a readable minimum) and scroll with the wheel beyond that. Arrows + Enter, or click.
internal sealed class GamesMenu : Control
{
    private readonly IReadOnlyList<GameInfo> games;
    private int selected, hover = -1, scrollY;
    public event Action<GameInfo>? GameChosen;
    public GamesMenu(IReadOnlyList<GameInfo> games)
    {
        this.games = games;
        SetStyle(ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer | ControlStyles.ResizeRedraw | ControlStyles.Selectable, true);
        BackColor = Theme.Background; TabStop = true; Cursor = Cursors.Hand;
    }
    private float K => DeviceDpi / 96f;
    private int Gap => (int)(18 * K);
    private int TileHeight(int width) => (int)((width - 24 * K) * 0.52f + 148 * K);
    // The fewest columns whose rows all fit the height; past the narrowest readable tile, the most columns that fit.
    private (int Columns, int Width, int Height) Grid()
    {
        var best = (Columns: 1, Width: Math.Max(1, Width), Height: TileHeight(Math.Max(1, Width)));
        for (int c = 1; c <= games.Count; c++)
        {
            int width = Math.Min((int)(420 * K), (Width - Gap * (c - 1)) / c);
            if (c > 1 && width < 200 * K) break;
            best = (c, width, TileHeight(width));
            if ((games.Count + c - 1) / c * (best.Height + Gap) <= Height) break;
        }
        return best;
    }
    private int ContentHeight { get { var grid = Grid(); return (int)(8 * K) + (games.Count + grid.Columns - 1) / grid.Columns * (grid.Height + Gap); } }
    private Rectangle Tile(int i)
    {
        var (columns, width, height) = Grid();
        return new Rectangle(i % columns * (width + Gap), (int)(8 * K) + i / columns * (height + Gap) - scrollY, width, height);
    }
    private void ScrollTo(int value) { int v = Math.Clamp(value, 0, Math.Max(0, ContentHeight - Height)); if (v != scrollY) { scrollY = v; Invalidate(); } }
    protected override void OnResize(EventArgs e) { base.OnResize(e); ScrollTo(scrollY); }
    protected override void OnMouseWheel(MouseEventArgs e) { base.OnMouseWheel(e); ScrollTo(scrollY - e.Delta * (int)(60 * K) / 120); }
    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        var g = e.Graphics; g.SmoothingMode = SmoothingMode.AntiAlias;
        using var title = new Font("Segoe UI", 15, FontStyle.Bold); using var body = new Font("Segoe UI", 10);
        var flags = TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix;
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
            TextRenderer.DrawText(g, best > 0 ? $"Best {best:N0}" : "Not played yet", body, new Rectangle(r.X + (int)(16 * K), r.Bottom - (int)(30 * K), r.Width - (int)(32 * K), (int)(22 * K)), best > 0 ? Theme.Accent : Theme.Muted, flags | TextFormatFlags.SingleLine);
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
        int columns = Grid().Columns;
        if (e.KeyCode == Keys.Right) selected = Math.Min(games.Count - 1, selected + 1);
        else if (e.KeyCode == Keys.Left) selected = Math.Max(0, selected - 1);
        else if (e.KeyCode == Keys.Down) selected = Math.Min(games.Count - 1, selected + columns);
        else if (e.KeyCode == Keys.Up) selected = Math.Max(0, selected - columns);
        else if (e.KeyCode is Keys.Enter or Keys.Space) { GameChosen?.Invoke(games[selected]); return; }
        var tile = Tile(selected);
        if (tile.Top < 0) ScrollTo(scrollY + tile.Top - (int)(8 * K));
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
