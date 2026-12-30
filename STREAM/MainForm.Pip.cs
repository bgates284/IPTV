using LibVLCSharp.Shared;
using LibVLCSharp.WinForms;

namespace STREAM;

// Picture in picture: what is playing moves into a small window of its own (see PipWindow) and the app is free for
// something else: another channel, a film, radio, Music or a game. Up to four at once, each with its own sound.
public sealed partial class MainForm
{
    private const int MostPips = 4;
    private readonly ModernButton popOut = new() { Text = "⧉  Pop out", Width = 112, AccessibleName = "Pop out" };
    private readonly List<PipWindow> pips = new(); // the newest last
    private Task closingPips = Task.CompletedTask;

    private MediaPlayer CreatePlayer()
    {
        var p = new MediaPlayer(vlc) { EnableKeyInput = false, EnableMouseInput = false };
        // VLC raises these on its own thread; the work happens on the UI thread, for whichever window has the player by then.
        void Sync() => PostToUi(() => { if (p == player) SyncPauseState(); else pips.Find(w => w.Player == p)?.Remind(); });
        p.Paused += (_, _) => Sync(); p.Playing += (_, _) => Sync(); p.Stopped += (_, _) => Sync();
        p.EndReached += (_, _) => PostToUi(() => { if (p == player) OnPlaybackEnded(); else if (pips.Find(w => w.Player == p) is { } pip) OnPipEnded(pip); });
        p.ESAdded += (_, _) => PostToUi(() => { if (p == player) SyncTracks(); });
        return p;
    }
    private void WireVideo(VideoView view)
    {
        view.DoubleClick += (_, _) => { if (view == video) ToggleImmersive(); };
        view.MouseUp += (_, e) => { if (view == video && e.Button == MouseButtons.Right) OpenTracksMenu(Cursor.Position); };
    }

    /// <summary>Moves what is playing into a window of its own; the library comes back unless something takes its place.</summary>
    private void PopOut(Rectangle? at = null)
    {
        if (current == null || resourcesDisposed) return;
        if (at == null && pips.Count >= MostPips) { status.Text = $"{MostPips} are popped out already. Close one first."; return; }
        CaptureProgress();
        if (immersive) ToggleImmersive();
        var pip = new PipWindow(current, player, video, FullVolume, wantPaused)
        {
            PendingResume = pendingResume, ResumeDeadline = resumeDeadline, NextSave = DateTime.UtcNow.AddSeconds(10),
            TracksUntil = DateTime.UtcNow.AddSeconds(player.Time > 15_000 ? 0 : 15),
        };
        pip.Kept.EndedRecorded = endedRecorded;
        pip.ReturnRequested += BringBack; pip.CloseRequested += ClosePip;
        pip.Bounds = at ?? PipPlace();
        // A new player and picture take the place of the ones that left.
        video = new VideoView { Dock = DockStyle.Fill, BackColor = Color.Black }; WireVideo(video);
        playback.Controls.Add(video); playback.Controls.SetChildIndex(video, playback.Controls.GetChildIndex(radioArt) + 1);
        player = CreatePlayer(); video.MediaPlayer = player;
        pendingResume = null; pips.Add(pip); pip.Show(); pip.Raise();
        if (at == null) { ShowLibrary(); status.Text = "Popped out. Choose something else to play, or a game."; }
    }
    // Bottom right of the screen the app is on, each next one above the last, then a new column.
    private Rectangle PipPlace()
    {
        var area = Screen.FromHandle(Handle).WorkingArea; var size = PipWindow.StartSize(DeviceDpi / 96f); int gap = S(12);
        area.Height -= S(72); // clear of the player's controls when the app fills the screen
        for (int x = area.Right - gap - size.Width; x >= area.Left; x -= size.Width + gap)
            for (int y = area.Bottom - gap - size.Height; y >= area.Top; y -= size.Height + gap)
            { var spot = new Rectangle(new Point(x, y), size); if (!pips.Any(p => p.Bounds.IntersectsWith(spot))) return spot; }
        return new Rectangle(new Point(area.Right - gap - size.Width, area.Bottom - gap - size.Height), size);
    }

    /// <summary>Back into the main window. Whatever plays there takes the small window's place.</summary>
    private void BringBack(PipWindow pip)
    {
        if (!pips.Remove(pip)) return;
        if (musicFullScreen) SetMusicFullScreen(false);
        if (youTubeFullScreen) SetYouTubeFullScreen(false);
        if (activeGame != null && fullScreenPage == activeGame) SetPageFullScreen(activeGame, gameView, false);
        if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
        if (current != null) { PopOut(pip.Bounds); pips[^1].Muted = true; }
        var (oldVideo, oldPlayer) = (video, player);
        pip.Release();
        int place = playback.Controls.GetChildIndex(video);
        playback.Controls.Add(pip.Video); playback.Controls.SetChildIndex(pip.Video, place); playback.Controls.Remove(oldVideo);
        video = pip.Video; player = pip.Player; player.Volume = FullVolume;
        // The idle player goes once VLC has finished with it.
        stopping.ContinueWith(_ => PostToUi(() => { oldVideo.MediaPlayer = null; oldVideo.Dispose(); oldPlayer.Dispose(); }), TaskScheduler.Default);
        endedRecorded = pip.Kept.EndedRecorded; pendingResume = pip.PendingResume; resumeDeadline = pip.ResumeDeadline; nextHistorySave = DateTime.UtcNow.AddSeconds(10);
        ShowPlaying(pip.Item, pip.Paused);
        pip.Dispose();
        SyncPauseState(); UpdatePlayback(); Activate();
    }

    private void ClosePip(PipWindow pip)
    {
        if (!pips.Remove(pip)) return;
        SaveProgress(pip.Item, pip.Player, pip.PendingResume, ref pip.Kept.EndedRecorded);
        pip.Hide();
        // Stopping a network stream can take a second, so not on this thread.
        closingPips = Task.WhenAll(closingPips, Task.WhenAll(WatchOf(pip.Player)?.Stopping ?? Task.CompletedTask, Task.Run(pip.Player.Stop)).ContinueWith(_ => PostToUi(() => DisposePip(pip)), TaskScheduler.Default));
        if (library.Visible) { seriesBrowser.RefreshProgress(); movieBrowser.RefreshProgress(); }
    }
    private static void DisposePip(PipWindow pip) { pip.Video.MediaPlayer = null; pip.Dispose(); pip.Player.Dispose(); }
    // As the app closes (their progress is saved in FormClosing, while the players still know it).
    private void SavePips() { foreach (var pip in pips) SaveProgress(pip.Item, pip.Player, pip.PendingResume, ref pip.Kept.EndedRecorded); }
    private void DisposePips()
    {
        try { closingPips.Wait(TimeSpan.FromSeconds(3)); } catch (AggregateException) { }
        foreach (var pip in pips) DisposePip(pip);
        pips.Clear();
    }

    // Once a second: what UpdatePlayback does for the main player.
    private void UpdatePips()
    {
        foreach (var pip in pips.ToList())
        {
            var p = pip.Player; WatchLive(p, pip.Item, pip.Paused);
            if (p.State == VLCState.Ended) { OnPipEnded(pip); if (LiveNote(p) is { Length: > 0 } dropped) pip.ShowNote(dropped); continue; } // in case VLC's event was missed
            if (pip.PendingResume is long resume)
            {
                if (p.IsPlaying && p.IsSeekable && p.Length > resume) { p.Time = resume; pip.PendingResume = null; }
                else if (DateTime.UtcNow > pip.ResumeDeadline && !pip.Paused) pip.PendingResume = null;
            }
            pip.Remind();
            if (DateTime.UtcNow < pip.TracksUntil && p.State == VLCState.Playing)
                ApplyTracks(p, TracksOf(p.AudioTrackDescription), TracksOf(p.SpuDescription), ref pip.Kept.TrackAttempts);
            if (DateTime.UtcNow >= pip.NextSave) { SaveProgress(pip.Item, p, pip.PendingResume, ref pip.Kept.EndedRecorded); pip.NextSave = DateTime.UtcNow.AddSeconds(10); }
            pip.ShowNote(LiveNote(p) is { Length: > 0 } note ? note : p.State == VLCState.Error ? "Playback failed" : p.State == VLCState.Opening ? "Connecting…" : "");
        }
    }
    private string LiveNote(MediaPlayer p) => WatchOf(p) switch { { Reconnecting: true } => "Reconnecting…", { GaveUp: true } => "Channel dropped", _ => "" };
    // An episode goes on to the next one in the same small window; a film, or the last episode, closes it.
    private void OnPipEnded(PipWindow pip)
    {
        if (pip.EndHandled || !pips.Contains(pip) || pip.Player.State != VLCState.Ended) return;
        pip.EndHandled = true;
        SaveProgress(pip.Item, pip.Player, pip.PendingResume, ref pip.Kept.EndedRecorded);
        if (pip.Item.Kind is not ("Movies" or "Series")) { if (LiveNote(pip.Player).Length == 0) pip.ShowNote("Ended"); return; }
        if (NextEpisode(pip.Item).Next is not { } next) { ClosePip(pip); return; }
        pip.Player.Stop(); pip.ShowItem(next);
        pip.Kept.EndedRecorded = pip.EndHandled = false; pip.PendingResume = null; pip.Kept.TrackAttempts = 0;
        pip.TracksUntil = DateTime.UtcNow.AddSeconds(15); pip.NextSave = DateTime.UtcNow.AddSeconds(10);
        using var media = new Media(vlc, next.Url, FromType.FromLocation);
        pip.Player.Play(media); pip.Remind();
    }

    // Two soundtracks at once is noise, so the small windows go quiet when something starts in the main one. Their
    // speaker buttons turn any of them back on, together if wanted. A game leaves them as they are.
    private void QuietPips()
    {
        if (pips.All(p => p.Muted)) return;
        foreach (var pip in pips) pip.Muted = true;
        status.Text = "Popped-out sound muted; click a speaker to hear it too.";
    }
    private void RaisePips() { foreach (var pip in pips) pip.Raise(); }

    // Controller: L2 pops out what is playing, or turns the newest small window's sound on or off; R2 brings it back.
    private bool padL2 = true, padR2 = true;
    private bool PipPad(bool watching, bool act)
    {
        bool l2 = false, r2 = false;
        for (int i = 0; i < GamePads.Count; i++) if (GamePads.ReadState(i) is { } s) { l2 |= s.LeftTrigger > 0.5; r2 |= s.RightTrigger > 0.5; }
        bool left = l2 && !padL2, right = r2 && !padR2; padL2 = l2; padR2 = r2;
        if (!act) return false;
        if (left && watching) { PopOut(); FocusContent(); return true; }
        if (left && pips.Count > 0) { pips[^1].Muted = !pips[^1].Muted; return true; }
        if (right && pips.Count > 0) { BringBack(pips[^1]); return true; }
        return false;
    }
}
