using System.ComponentModel;
using System.Runtime.InteropServices;
using LibVLCSharp.Shared;
using LibVLCSharp.WinForms;

namespace STREAM;

/// <summary>
/// Something popped out of the player (a channel, film, episode or station) that keeps playing in a small window above
/// everything else. It takes over the running VLC player with the surface it draws on, so nothing reconnects, and hands
/// both back when it returns to the main window. It never takes the keyboard focus: a game underneath keeps running.
/// </summary>
internal sealed class PipWindow : Form
{
    private readonly Panel strip = new() { Dock = DockStyle.Bottom, BackColor = Theme.Surface };
    private readonly Label title = new() { Dock = DockStyle.Fill, AutoEllipsis = true, UseMnemonic = false, TextAlign = ContentAlignment.MiddleLeft, ForeColor = Theme.Text, Font = new Font("Segoe UI", 9) };
    private readonly ModernButton pause = IconButton(), sound = IconButton(), back = IconButton(), close = IconButton();
    private readonly RadioArtView art = new() { Dock = DockStyle.Fill };
    private readonly ToolTip tips = new() { ShowAlways = true }; // the window is never the active one
    private bool wantPaused, muted;
    private int volume;
    private Point? dragFrom;

    public ChannelItem Item { get; private set; }
    public MediaPlayer Player { get; }
    public VideoView Video { get; }
    public event Action<PipWindow>? ReturnRequested, CloseRequested;

    // Kept by MainForm, which saves the progress and carries out a pending resume as it does for its own player.
    internal long? PendingResume;
    internal DateTime ResumeDeadline, NextSave, TracksUntil;
    internal bool EndHandled;
    internal sealed class State { public bool EndedRecorded; public int TrackAttempts; }
    internal readonly State Kept = new();

    public PipWindow(ChannelItem item, MediaPlayer player, VideoView video, int volume, bool paused)
    {
        Item = item; Player = player; Video = video; this.volume = volume; wantPaused = paused;
        AutoScaleMode = AutoScaleMode.None; FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; TopMost = true;
        StartPosition = FormStartPosition.Manual; BackColor = Theme.Raised; Text = "STREAM: " + item.Name;
        close.Text = "\uE8BB"; close.AccessibleName = "Close"; back.Text = "\uE740"; back.AccessibleName = "Back to the main window";
        tips.SetToolTip(close, "Stop and close"); tips.SetToolTip(back, "Back to the main window (or double-click the picture)");
        pause.Click += (_, _) => Paused = !Paused;
        sound.Click += (_, _) => Muted = !Muted;
        back.Click += (_, _) => ReturnRequested?.Invoke(this);
        close.Click += (_, _) => CloseRequested?.Invoke(this);
        strip.Controls.Add(title);
        foreach (var b in new[] { pause, sound, back, close }) { b.Dock = DockStyle.Right; strip.Controls.Add(b); }
        Controls.Add(video); Controls.Add(art); Controls.Add(strip);
        foreach (Control c in new Control[] { video, art, title })
        { c.MouseDown += DragStart; c.MouseMove += DragMove; c.MouseUp += DragEnd; c.DoubleClick += PictureDoubleClick; }
        foreach (Control c in new Control[] { this, video, art, title, strip, pause, sound, back, close }) c.MouseWheel += Wheel;
        ShowItem(item); ShowState(); ApplySound();
    }
    private static ModernButton IconButton() => new() { Font = new Font("Segoe MDL2 Assets", 9), TabStop = false, BackColor = Theme.Surface };

    public void ShowItem(ChannelItem item)
    {
        Item = item; title.Text = item.Name; Text = "STREAM: " + item.Name;
        bool radio = item.Kind == "Radio";
        if (radio) art.ShowStation(item);
        art.Visible = radio; Video.Visible = !radio;
    }
    public void ShowNote(string note) { string text = note.Length > 0 ? note + "  ·  " + Item.Name : Item.Name; if (title.Text != text) title.Text = text; }

    [Browsable(false), DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
    public bool Paused
    {
        get => wantPaused;
        set
        {
            wantPaused = value;
            if (Player.State is VLCState.Error or VLCState.Stopped or VLCState.Ended) { wantPaused = false; Player.Stop(); Player.Play(); }
            else Player.SetPause(value);
            ShowState();
        }
    }
    [Browsable(false), DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
    public bool Muted { get => muted; set { muted = value; ApplySound(); ShowState(); } }
    [Browsable(false), DesignerSerializationVisibility(DesignerSerializationVisibility.Hidden)]
    public int Volume { get => volume; set { volume = Math.Clamp(value, 0, 100); muted = volume == 0; ApplySound(); ShowState(); } }

    /// <summary>VLC carries out a pause or a volume later, and drops one made while a stream is opening; it is reminded.</summary>
    public void Remind()
    {
        if (wantPaused && Player.State == VLCState.Playing && Player.CanPause) Player.SetPause(true);
        else if (!wantPaused && Player.State == VLCState.Paused) Player.SetPause(false);
        ApplySound();
    }
    private void ApplySound()
    {
        if (Player.Volume != volume) Player.Volume = volume;
        if (Player.Mute != muted) Player.Mute = muted;
    }
    private void ShowState()
    {
        pause.Text = wantPaused ? "\uE768" : "\uE769"; pause.AccessibleName = wantPaused ? "Play" : "Pause"; tips.SetToolTip(pause, pause.AccessibleName);
        sound.Text = muted ? "\uE74F" : "\uE767"; sound.AccessibleName = muted ? "Unmute" : "Mute"; sound.Active = !muted;
        tips.SetToolTip(sound, muted ? "Unmute" : $"Mute (volume {volume}; the mouse wheel changes it)");
    }

    /// <summary>Gives the player and its picture back; the window is of no more use after this.</summary>
    public void Release()
    {
        foreach (Control c in new Control[] { Video })
        { c.MouseDown -= DragStart; c.MouseMove -= DragMove; c.MouseUp -= DragEnd; c.DoubleClick -= PictureDoubleClick; c.MouseWheel -= Wheel; }
        Player.Mute = false;
    }

    private void Wheel(object? sender, MouseEventArgs e) { if (e is HandledMouseEventArgs h) h.Handled = true; Volume = (muted ? 0 : volume) + Math.Sign(e.Delta) * 5; }
    private void PictureDoubleClick(object? sender, EventArgs e) => ReturnRequested?.Invoke(this);
    private void DragStart(object? sender, MouseEventArgs e) { if (e.Button == MouseButtons.Left) { var p = Cursor.Position; dragFrom = new Point(p.X - Left, p.Y - Top); } }
    private void DragMove(object? sender, MouseEventArgs e) { if (dragFrom is { } from) { var p = Cursor.Position; Location = new Point(p.X - from.X, p.Y - from.Y); } }
    private void DragEnd(object? sender, MouseEventArgs e) => dragFrom = null;

    public static Size StartSize(float scale) => new((int)(384 * scale), (int)(250 * scale));
    protected override void OnLayout(LayoutEventArgs e)
    {
        float k = DeviceDpi / 96f; int h = (int)(32 * k);
        Padding = new Padding((int)(4 * k)); strip.Height = h; strip.Padding = new Padding((int)(6 * k), 0, 0, 0);
        foreach (var b in new[] { pause, sound, back, close }) b.Width = h;
        MinimumSize = new Size((int)(220 * k), (int)(150 * k));
        base.OnLayout(e);
    }
    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        int round = 2; _ = DwmSetWindowAttribute(Handle, 33, ref round, sizeof(int)); // rounded corners (Windows 11)
    }
    /// <summary>Back above a full screen page of the app, without taking the focus.</summary>
    public void Raise() { if (IsHandleCreated) SetWindowPos(Handle, new IntPtr(-1), 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010); }

    protected override bool ShowWithoutActivation => true;
    protected override CreateParams CreateParams
    { get { var cp = base.CreateParams; cp.ExStyle |= 0x08000000 | 0x00000080; return cp; } } // never activated, not in Alt+Tab
    protected override void WndProc(ref Message m)
    {
        if (m.Msg == 0x0021) { m.Result = new IntPtr(3); return; } // WM_MOUSEACTIVATE: the click counts, the focus stays
        if (m.Msg == 0x0084) // WM_NCHITTEST: the edges resize
        {
            long at = m.LParam.ToInt64(); var p = PointToClient(new Point((short)(at & 0xffff), (short)((at >> 16) & 0xffff)));
            int grip = Padding.Left * 3; bool l = p.X < grip, r = p.X >= Width - grip, t = p.Y < grip, b = p.Y >= Height - grip;
            m.Result = new IntPtr(t && l ? 13 : t && r ? 14 : b && l ? 16 : b && r ? 17 : l ? 10 : r ? 11 : t ? 12 : b ? 15 : 1); return;
        }
        base.WndProc(ref m);
    }
    protected override void Dispose(bool disposing) { if (disposing) tips.Dispose(); base.Dispose(disposing); }
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
    [DllImport("dwmapi.dll")] private static extern int DwmSetWindowAttribute(IntPtr hWnd, int attribute, ref int value, int size);
}
