using System.Runtime.CompilerServices;
using LibVLCSharp.Shared;

namespace STREAM;

// A live channel or station that drops (common where a free channel goes to its adverts) is connected again by itself,
// in the main window and in the small ones. LiveWatch decides when.
public sealed partial class MainForm
{
    private readonly ConditionalWeakTable<MediaPlayer, LiveWatch> liveWatches = new();
    private readonly Label liveNote = new() { Dock = DockStyle.Fill, Visible = false, TextAlign = ContentAlignment.MiddleCenter, BackColor = Color.Black, ForeColor = Color.White, Font = new Font("Segoe UI", 16), UseMnemonic = false };

    private LiveWatch? WatchOf(MediaPlayer p) => liveWatches.TryGetValue(p, out var w) ? w : null;
    private ChannelItem? ItemOf(MediaPlayer p) => p == player ? current : pips.Find(w => w.Player == p)?.Item;

    /// <summary>Once a second for each player with something live in it.</summary>
    private void WatchLive(MediaPlayer p, ChannelItem item, bool paused)
    {
        if (resourcesDisposed || !LiveWatch.Watches(item.Kind, item.Url)) return;
        var watch = liveWatches.GetValue(p, _ => new LiveWatch());
        if (watch.Busy) return;
        var status = p.State switch
        {
            VLCState.Playing => LiveWatch.Status.Running,
            VLCState.Paused => LiveWatch.Status.Paused,
            VLCState.Ended or VLCState.Error or VLCState.Stopped => LiveWatch.Status.Dropped,
            _ => LiveWatch.Status.Opening,
        };
        long pictures = 0, sound = 0;
        using (var media = p.Media) if (media != null) { var stats = media.Statistics; pictures = stats.DecodedVideo; sound = stats.DecodedAudio; }
        if (watch.Check(DateTime.UtcNow, status, pictures, sound, paused) == LiveWatch.Step.Reconnect) Reconnect(p, item, watch);
    }
    private void Reconnect(MediaPlayer p, ChannelItem item, LiveWatch watch)
    {
        watch.Busy = true;
        // Stopping a stuck stream can take seconds, so not on this thread. It is stopped first: many providers allow one connection.
        var stop = watch.Stopping = Task.Run(p.Stop);
        stopping = Task.WhenAll(stopping, stop); closingPips = Task.WhenAll(closingPips, stop);
        stop.ContinueWith(_ => PostToUi(() =>
        {
            watch.Busy = false;
            if (WatchOf(p) != watch || ItemOf(p) != item) return; // something else was chosen meanwhile
            if (p == player) trackAttempts = 0;
            else if (pips.Find(w => w.Player == p) is { } pip) { pip.EndHandled = false; pip.Kept.TrackAttempts = 0; pip.TracksUntil = DateTime.UtcNow.AddSeconds(15); }
            using var media = new Media(vlc, item.Url, FromType.FromLocation);
            p.Play(media); if (p == player) p.Volume = FullVolume;
        }), TaskScheduler.Default);
    }
    /// <summary>The message in place of the picture while the main window's channel reconnects.</summary>
    private void ShowLiveNote()
    {
        var watch = current == null ? null : WatchOf(player);
        bool show = watch is { Reconnecting: true } or { GaveUp: true };
        if (show) timing.Text = watch!.GaveUp ? "Playback failed" : "Reconnecting…";
        show &= current?.Kind != "Radio"; // the station's card stays
        if (show) liveNote.Text = watch!.GaveUp ? "The channel dropped and didn't come back.\nPress Play to try again." : "The channel dropped. Reconnecting…";
        if (liveNote.Visible == show) return;
        playback.SuspendLayout(); liveNote.Visible = show; if (show) liveNote.BringToFront(); if (current != null && current.Kind != "Radio") video.Visible = !show; playback.ResumeLayout(true);
    }
}
