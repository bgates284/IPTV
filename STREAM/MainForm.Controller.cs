using System.Runtime.InteropServices;

namespace STREAM;

// Runs the whole app from a game controller (wired or Bluetooth; either controller works). It turns the controller
// into the keyboard the app already understands, plus a few actions of its own:
//
//   Browsing          D-pad / left stick move · Ⓐ open · Ⓑ back (and to the menu) · Ⓧ favorite · Ⓨ search
//                     L1 / R1 previous / next section · ⋯ full screen · ☰ play / pause what is playing
//   In a game         ☰ + L1 / R1 previous / next section · ☰ + ⋯ leave the game
//   Watching          ← → back / forward 10 s · Ⓐ or ☰ play / pause · Ⓑ back · Ⓧ favorite · Ⓨ audio & subtitles · ⋯ full screen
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
        if (padControlsUntil != default && !PadControlsShowing) { padControlsUntil = default; SyncPauseState(); }
        if (GamePads.Count == 0) { padHeld = Pad.None; return; }
        Pad now = ReadAllPads(), pressed = now & ~padHeld;
        padHeld = now;
        ShowPadHint();
        if (activeGame == null && ActiveForm != null) GamePads.LeadWithPressed();
        var active = ActiveForm;
        if (active == null || IsDisposed) return; // another program is in front
        // A game reads the controllers itself (Ⓑ on its menus comes back here through its own BackRequested);
        // Start and Select together leave it from anywhere, mid-game included, and Start with L1 or R1 moves to the
        // previous or next section (the game pauses, and a console game saves, as it goes out of sight).
        if (active == this && activeGame != null && gameView.Visible)
        {
            const Pad leave = Pad.Start | Pad.Select;
            if ((now & leave) == leave && (pressed & leave) != 0 && activeGame is not WebGameHost { PlaysRoms: true }) ShowGamesMenu();
            else if (now.HasFlag(Pad.Start) && (pressed & (Pad.L1 | Pad.R1)) != 0) StepSection(pressed.HasFlag(Pad.L1) ? -1 : 1);
            return;
        }

        // One direction at a time, repeating while held (like a held arrow key).
        Pad dirs = now & Pad.Directions, step = Pad.None;
        if ((pressed & Pad.Directions) != 0) { padRepeating = pressed & Pad.Directions; padRepeatAt = DateTime.UtcNow + PadFirstRepeat; step = padRepeating; }
        else if (dirs == Pad.None) padRepeating = Pad.None;
        else if ((dirs & padRepeating) != 0 && DateTime.UtcNow >= padRepeatAt) { padRepeatAt = DateTime.UtcNow + PadRepeat; step = dirs & padRepeating; }
        if (step != Pad.None) step = FirstDirection(step);

        if (tracksMenu.Visible)
        {
            if (step is Pad.Up or Pad.Down) SendKey(ArrowFor(step));
            if (pressed.HasFlag(Pad.A)) SendKey(Keys.Enter);
            else if ((pressed & (Pad.B | Pad.Y)) != 0) SendKey(Keys.Escape);
            return;
        }
        if (PipPad(playback.Visible && !library.Visible, active == this)) return;
        if (active != this) { DialogPad(pressed, step); return; }
        if (TrailerOpen) { TrailerPad(pressed, step); return; }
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
        if (pressed.HasFlag(Pad.Select)) { if (current != null) ToggleImmersive(); else NextList(); return; }
        if (pressed.HasFlag(Pad.Start) && current != null) { TogglePause(); return; }
        if (onGamesMenu) return;
        if (step != Pad.None) PadMove(step);
        if (pressed.HasFlag(Pad.A)) { if (FocusedControl() == null) FocusContent(); else SendKey(Keys.Enter); }
        if (pressed.HasFlag(Pad.X))
        {
            if (movieBrowser.Visible && movieBrowser.Current is { } movie) ToggleFavorite(movie);
            else if (seriesBrowser.Visible && seriesBrowser.Current is { } show) ToggleFavorite(show);
            else if (grid.ContainsFocus) SendKey(Keys.F);
        }
        if (pressed.HasFlag(Pad.Y) && searchBox.Visible) { search.Focus(); search.SelectAll(); }
    }

    // ⋯ in the library: the next list (All, Recently watched, Favorites; or the kinds in Favorites).
    private ModernButton? ActiveList => HeaderToggles.FirstOrDefault(b => b.Visible && b.Active);
    private void NextList()
    {
        if (!grid.Visible || !libraryHeader.Visible) return;
        var lists = ShelvesVisible ? shelfButtons.Values.ToList() : view == "Favorites" ? favoriteKindButtons.Values.ToList() : new();
        if (lists.Count > 0) lists[(lists.FindIndex(b => b.Active) + 1) % lists.Count].PerformClick();
    }

    // With a controller connected, the note under the section menu says what its buttons do, by the names on it.
    private string FavoriteHow => GamePads.Count == 0 ? "Right-click a card" : $"Press {(GamePads.N64InHand ? "C-left" : "Ⓧ")} on a card";
    private void ShowPadHint()
    {
        bool n64 = GamePads.N64InHand;
        string text = n64 ? "CONTROLLER\nC-left  Favorite\nC-down  Next list\nC-up  Search" : "CONTROLLER\nⓍ  Favorite\n⋯  Next list\nⓎ  Search";
        if (sidebarHint.Text == text) return;
        sidebarHint.Text = text; UpdateShelfHeader();
    }

    // ---- Moving around --------------------------------------------------------------------------------------
    // A control that moves its own selection (the cards, the cast, the episodes, a person's roles, the section menu,
    // a text box's caret, a web page) gets the arrow while it can still move that way. Otherwise focus goes to the
    // nearest control on screen in that direction, so every button, list and box on a page can be reached.
    private void PadMove(Pad step)
    {
        var focused = FocusedControl();
        if (focused == null || focused == library || focused == this) { FocusContent(); return; }
        Keys key = ArrowFor(step);
        if (HandlesArrow(focused, key)) { SendKey(key); return; }
        // Up from the cards goes to the lists (All, Recently watched, Favorites) rather than whatever is right above.
        if (focused == grid && key == Keys.Up && ActiveList is { } list) { list.KeyboardFocus = true; list.Focus(); return; }
        if (MoveFocus(focused, key)) return;
        if (key == Keys.Left) FocusMenu(); // nothing further left on the page: the section menu
    }

    private bool HandlesArrow(Control c, Keys key) => c switch
    {
        IArrowNavigable list => list.CanMove(key),
        DataGridView table => key switch
        {
            Keys.Up => (table.CurrentCell?.RowIndex ?? 0) > 0,
            Keys.Down => (table.CurrentCell?.RowIndex ?? 0) < table.RowCount - 1,
            _ => false,
        },
        TextBoxBase box => key switch
        {
            Keys.Left => box.SelectionStart > 0 || box.SelectionLength > 0,
            Keys.Right => box.SelectionStart + box.SelectionLength < box.TextLength,
            _ => false,
        },
        ListBox or ComboBox => key is Keys.Up or Keys.Down,
        Microsoft.Web.WebView2.WinForms.WebView2 => true, // Music and YouTube pages move with their own keys (Ⓑ leaves)
        ModernButton b when nav.ContainsValue(b) => key is Keys.Up or Keys.Down or Keys.Right, // the section menu
        _ => false,
    };

    // The control that has the keyboard: the innermost one, including a web page's window inside its WebView2.
    private Control? FocusedControl()
    {
        var handle = GetFocus();
        var c = handle == IntPtr.Zero ? null : Control.FromChildHandle(handle);
        return c != null && c.FindForm() == this ? c : null;
    }

    // Spatial focus: of the controls that take focus and are on screen, the nearest one in the direction pressed
    // (lined-up ones first). Returns false if there is none.
    private bool MoveFocus(Control from, Keys key)
    {
        var a = from.RectangleToScreen(from.ClientRectangle);
        var area = playback.Visible && !library.Visible ? (Control)playback : library;
        var screen = RectangleToScreen(ClientRectangle);
        Control? best = null; double bestScore = double.MaxValue;
        foreach (var c in Focusable(area).Concat(sidebar.Visible ? Focusable(sidebar) : Enumerable.Empty<Control>()))
        {
            if (c == from || c.Contains(from) || from.Contains(c)) continue;
            var b = c.RectangleToScreen(c.ClientRectangle);
            if (b.Width <= 0 || b.Height <= 0 || !b.IntersectsWith(screen)) continue;
            double ax = a.Left + a.Width / 2.0, ay = a.Top + a.Height / 2.0;
            bool ahead = key switch { Keys.Right => b.Left >= ax, Keys.Left => b.Right <= ax, Keys.Down => b.Top >= ay, _ => b.Bottom <= ay };
            if (!ahead) continue;
            double along = key switch { Keys.Right => b.Left - a.Right, Keys.Left => a.Left - b.Right, Keys.Down => b.Top - a.Bottom, _ => a.Top - b.Bottom };
            double across = key is Keys.Left or Keys.Right
                ? Math.Max(0, Math.Max(a.Top - b.Bottom, b.Top - a.Bottom))
                : Math.Max(0, Math.Max(a.Left - b.Right, b.Left - a.Right));
            double score = Math.Max(0, along) + across * 3 + Math.Abs(key is Keys.Left or Keys.Right ? (b.Top + b.Height / 2.0) - ay : (b.Left + b.Width / 2.0) - ax) * 0.05;
            if (score < bestScore) { bestScore = score; best = c; }
        }
        if (best == null) return false;
        if (best is ModernButton button) button.KeyboardFocus = true;
        best.Focus();
        return true;
    }

    // Controls the controller can land on: buttons, boxes, lists and the app's own grids and strips that are showing.
    private static IEnumerable<Control> Focusable(Control root)
    {
        foreach (Control c in root.Controls)
        {
            if (!c.Visible || !c.Enabled) continue;
            bool takes = c.CanSelect && c.TabStop && c is ModernButton or ButtonBase or TextBoxBase or ListControl or DataGridView or IArrowNavigable or GamesMenu or Microsoft.Web.WebView2.WinForms.WebView2;
            if (takes) yield return c;
            if (!takes || c is not (IArrowNavigable or DataGridView or Microsoft.Web.WebView2.WinForms.WebView2))
                foreach (var inner in Focusable(c)) yield return inner;
        }
    }

    // ---- Watching ---------------------------------------------------------------------------------------------
    // ← → skip 10 s, L1 / R1 skip a minute (Live TV: previous / next channel), Ⓐ or ☰ play / pause, Ⓑ stop
    // and go back, Ⓧ favorite, Ⓨ audio and subtitles, ⋯ full screen. In full screen the controls show for a moment after a skip.
    // L2 pops it out and R2 brings the newest small window back (PipPad in MainForm.Pip.cs).
    private DateTime padControlsUntil;
    private void WatchingPad(Pad pressed, Pad step)
    {
        if (pressed.HasFlag(Pad.B)) { PadBack(); return; }
        // Not through the button, which can't be pressed while full screen hides it.
        // Paused on an episode, ↓ picks the next-episode button and ↑ leaves it.
        if (pauseOverlay.Visible && step is Pad.Down or Pad.Up) { pauseOverlay.NextPicked = step == Pad.Down; return; }
        if (pressed.HasFlag(Pad.A) && pauseOverlay.Visible && pauseOverlay.NextPicked) { SkipToNextEpisode(); return; }
        if (pressed.HasFlag(Pad.A) || pressed.HasFlag(Pad.Start)) { TogglePause(); return; }
        if (pressed.HasFlag(Pad.Y)) { OpenTracksMenu(); return; }
        if (pressed.HasFlag(Pad.Select) && current != null) { ToggleImmersive(); return; }
        if (pressed.HasFlag(Pad.X) && current != null) { ToggleFavorite(current); return; }
        bool seekable = player.IsSeekable && player.Length > 0;
        if (pressed.HasFlag(Pad.L1) || pressed.HasFlag(Pad.R1))
        {
            int by = pressed.HasFlag(Pad.R1) ? 1 : -1;
            if (seekable) SkipBy(by * 60_000);
            else if (current?.Kind == "Live TV") ZapChannel(by);
            return;
        }
        if (step is Pad.Left or Pad.Right && seekable) SkipBy(step == Pad.Right ? 10_000 : -10_000);
    }
    private void SkipTen(int by) { if (current != null && player.IsSeekable && player.Length > 0) SkipBy(by * 10_000); }
    // VLC reports the new time a moment after it is asked to move, so quick presses add up from where the last one aimed.
    private (ChannelItem Item, long Time, DateTime At)? skipTarget;
    private void SkipBy(long ms)
    {
        long from = skipTarget is { } last && last.Item == current && DateTime.UtcNow - last.At < TimeSpan.FromMilliseconds(700) ? last.Time : player.Time;
        long to = Math.Clamp(from + ms, 0, Math.Max(0, player.Length - 1000));
        if (current != null) skipTarget = (current, to, DateTime.UtcNow);
        player.Time = to;
        ShowControlsBriefly();
        UpdatePlayback(); // the time and the bar (and the pause card's) follow straight away
    }
    private void ShowControlsBriefly()
    {
        if (!immersive) return;
        padControlsUntil = DateTime.UtcNow + TimeSpan.FromSeconds(2.5);
        SyncPauseState();
    }
    private bool PadControlsShowing => DateTime.UtcNow < padControlsUntil;
    // Live TV: the channel before or after this one in the list it was picked from.
    private void ZapChannel(int by)
    {
        var list = grid.Items.Where(c => c.Kind == "Live TV").ToList();
        int at = current == null ? -1 : list.IndexOf(current);
        if (at < 0 || list.Count < 2) return;
        Play(list[(at + by + list.Count) % list.Count]);
        ShowControlsBriefly();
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
        if (musicFullScreen) { SetMusicFullScreen(false); return; }
        if (youTubeFullScreen) { SetYouTubeFullScreen(false); return; }
        if (immersive) { ToggleImmersive(); return; }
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
    [DllImport("user32.dll")]
    private static extern IntPtr GetFocus();
}
