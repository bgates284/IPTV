using System.Runtime.InteropServices;

namespace STREAM;

// Runs the whole app from a game controller (wired or Bluetooth; either controller works). It turns the controller
// into the keyboard the app already understands, plus a few actions of its own:
//
//   Browsing          D-pad / left stick move · Ⓐ open · Ⓑ back (and to the menu) · Ⓧ favorite · Ⓨ search
//                     L1 / R1 previous / next section · ⋯ full screen · ☰ play / pause what is playing
//   Watching          ← → back / forward 10 s · ↑ ↓ volume · Ⓐ or ☰ play / pause · Ⓑ back · Ⓧ favorite · ⋯ full screen
//   Dialogs           D-pad moves between controls · Ⓐ press · Ⓑ close
//
// Games read the controllers themselves, so the bridge stands aside while one is open. Keys are only sent while a
// STREAM window is the active window.
public sealed partial class MainForm
{
    private readonly System.Windows.Forms.Timer padTimer = new() { Interval = 30 };
    private Pad padHeld;
    private Pad padRepeating;
    private DateTime padRepeatAt;
    private static readonly TimeSpan PadFirstRepeat = TimeSpan.FromMilliseconds(380), PadRepeat = TimeSpan.FromMilliseconds(110);

    private void StartControllerNavigation()
    {
        GamePads.Start();
        padHeld = ReadAllPads(); // whatever is held as the app opens does nothing until pressed again
        padTimer.Tick += (_, _) => PollControllerNavigation();
        padTimer.Start();
    }

    private static Pad ReadAllPads()
    {
        Pad all = Pad.None;
        int count = GamePads.Count;
        for (int i = 0; i < count; i++) all |= GamePads.Read(i);
        return all;
    }

    private void PollControllerNavigation()
    {
        if (GamePads.Count == 0) { padHeld = Pad.None; return; }
        Pad now = ReadAllPads(), pressed = now & ~padHeld;
        padHeld = now;
        var active = ActiveForm;
        if (active == null || IsDisposed) return; // another program is in front
        // A game reads the controllers itself (Ⓑ on its menus comes back here through its own BackRequested).
        if (active == this && activeGame != null && gameView.Visible) return;

        // One direction at a time, repeating while held (like a held arrow key).
        Pad dirs = now & Pad.Directions, step = Pad.None;
        if ((pressed & Pad.Directions) != 0) { padRepeating = pressed & Pad.Directions; padRepeatAt = DateTime.UtcNow + PadFirstRepeat; step = padRepeating; }
        else if (dirs == Pad.None) padRepeating = Pad.None;
        else if ((dirs & padRepeating) != 0 && DateTime.UtcNow >= padRepeatAt) { padRepeatAt = DateTime.UtcNow + PadRepeat; step = dirs & padRepeating; }
        if (step != Pad.None) step = FirstDirection(step);

        if (active != this) { DialogPad(pressed, step); return; }
        if (playback.Visible && !library.Visible) WatchingPad(pressed, step);
        else BrowsingPad(pressed, step);
    }

    private static Pad FirstDirection(Pad d) =>
        (d & Pad.Up) != 0 ? Pad.Up : (d & Pad.Down) != 0 ? Pad.Down : (d & Pad.Left) != 0 ? Pad.Left : Pad.Right;

    private static Keys ArrowFor(Pad d) => d switch { Pad.Up => Keys.Up, Pad.Down => Keys.Down, Pad.Left => Keys.Left, _ => Keys.Right };

    private void BrowsingPad(Pad pressed, Pad step)
    {
        bool onGamesMenu = gamesPanel.Visible && gamesMenu.Focused; // the focused games list reads the controller itself
        if (pressed.HasFlag(Pad.L1)) { StepSection(-1); return; }
        if (pressed.HasFlag(Pad.R1)) { StepSection(1); return; }
        if (pressed.HasFlag(Pad.B)) { PadBack(); return; }
        if (pressed.HasFlag(Pad.Select) && current != null) { ToggleImmersive(); return; }
        if (pressed.HasFlag(Pad.Start) && current != null) { pause.PerformClick(); return; }
        if (onGamesMenu) return;
        if (step != Pad.None)
        {
            // Nothing focused yet (or focus on the window itself): the first press lands on the content.
            if (ActiveControl == null || ActiveControl == library) { FocusContent(); return; }
            SendKey(ArrowFor(step));
        }
        if (pressed.HasFlag(Pad.A)) { if (ActiveControl == null) FocusContent(); else SendKey(Keys.Enter); }
        if (pressed.HasFlag(Pad.X) && grid.ContainsFocus) SendKey(Keys.F);
        if (pressed.HasFlag(Pad.Y) && searchBox.Visible) { search.Focus(); search.SelectAll(); }
    }

    private void WatchingPad(Pad pressed, Pad step)
    {
        if (pressed.HasFlag(Pad.B)) { PadBack(); return; }
        if (pressed.HasFlag(Pad.A) || pressed.HasFlag(Pad.Start)) { pause.PerformClick(); return; }
        if (pressed.HasFlag(Pad.Select) && current != null) { ToggleImmersive(); return; }
        if (pressed.HasFlag(Pad.X) && favorite.Visible) { favorite.PerformClick(); return; }
        if (step is Pad.Left or Pad.Right && player.IsSeekable && player.Length > 0)
        {
            long to = Math.Clamp(player.Time + (step == Pad.Right ? 10_000 : -10_000), 0, Math.Max(0, player.Length - 1000));
            player.Time = to;
        }
        if (step is Pad.Up or Pad.Down)
        {
            volumeSlider.Value = Math.Clamp(volumeSlider.Value + (step == Pad.Up ? 5 : -5), volumeSlider.Minimum, volumeSlider.Maximum);
            player.Volume = volumeSlider.Value;
        }
    }

    // Settings, Themes and the other dialogs: the D-pad walks through their controls the way Tab does.
    // Ⓐ presses a button or ticks a box (Space), opens a drop-down list (Alt+↓) and otherwise confirms (Enter).
    private static void DialogPad(Pad pressed, Pad step)
    {
        var focused = ActiveForm?.ActiveControl;
        while (focused is ContainerControl { ActiveControl: { } inner }) focused = inner;
        bool inList = focused is ListBox or ComboBox { DroppedDown: true };
        if (inList && step is Pad.Up or Pad.Down) SendKey(step == Pad.Up ? Keys.Up : Keys.Down);
        else if (step is Pad.Up or Pad.Left) SendKey(Keys.Tab, shift: true);
        else if (step is Pad.Down or Pad.Right) SendKey(Keys.Tab);
        if (pressed.HasFlag(Pad.A))
        {
            if (focused is ButtonBase) SendKey(Keys.Space);
            else if (focused is ComboBox { DroppedDown: false } combo) combo.DroppedDown = true;
            else SendKey(Keys.Enter);
        }
        if (pressed.HasFlag(Pad.B)) SendKey(Keys.Escape);
    }

    // Ⓑ: whatever Esc does here (close details, leave News, leave full screen, back to the games list); with nothing
    // to close, the player returns to the library and the library hands focus to the section menu.
    private void PadBack()
    {
        if (activeGame != null && gameView.Visible) { ShowGamesMenu(); return; }
        if (immersive) { ToggleImmersive(); return; }
        if (fullscreen) { SetFullscreen(); return; }
        if (playback.Visible && !library.Visible) { ShowLibrary(); return; }
        if (library.Visible && (seriesBrowser.Visible || movieBrowser.Visible || personBrowser.Visible)) { DetailsBack(); return; }
        if (inNews && library.Visible && grid.Visible) { ExitNews(); return; }
        if (search.Focused && search.Text.Length > 0) { search.Text = ""; return; }
        FocusMenu();
    }

    // L1 / R1: the section above or below in the menu (Settings opens a dialog, so it is skipped).
    private void StepSection(int by)
    {
        var order = NavNames.Where(n => n != "Settings" && nav[n].Visible).ToList();
        int at = order.IndexOf(view);
        if (at < 0) return;
        string next = order[(at + by + order.Count) % order.Count];
        if (playback.Visible && !library.Visible) return;
        nav[next].PerformClick();
        FocusContent();
    }

    // ---- Sending keys ----------------------------------------------------------------------------------------
    // Real key presses (SendInput) reach every part of the app the same way the keyboard does, including the web
    // pages in Music and YouTube. They are only sent while one of STREAM's windows is in front (checked above).
    private static void SendKey(Keys key, bool shift = false)
    {
        var inputs = new List<INPUT>();
        if (shift) inputs.Add(KeyInput(Keys.ShiftKey, up: false));
        inputs.Add(KeyInput(key, up: false));
        inputs.Add(KeyInput(key, up: true));
        if (shift) inputs.Add(KeyInput(Keys.ShiftKey, up: true));
        SendInput((uint)inputs.Count, inputs.ToArray(), Marshal.SizeOf<INPUT>());
    }
    private static INPUT KeyInput(Keys key, bool up)
    {
        bool extended = key is Keys.Up or Keys.Down or Keys.Left or Keys.Right;
        return new INPUT { type = 1, ki = new KEYBDINPUT { wVk = (ushort)key, dwFlags = (up ? 2u : 0u) | (extended ? 1u : 0u) } };
    }
    [StructLayout(LayoutKind.Sequential)]
    private struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
    // INPUT's union is as large as MOUSEINPUT; the padding keeps the size Windows expects.
    [StructLayout(LayoutKind.Sequential)]
    private struct INPUT { public uint type; public KEYBDINPUT ki; private readonly long pad1; }
    [DllImport("user32.dll", SetLastError = true)]
    private static extern uint SendInput(uint count, INPUT[] inputs, int size);
}
