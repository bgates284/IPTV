namespace STREAM;

/// <summary>
/// Decides when a live channel or station has dropped and should be connected again: when it ends or fails after having
/// played, or its picture (for radio, its sound) stands still. Tries at once, then with growing waits, and gives up in
/// the end. It only decides; MainForm.Live.cs does the stopping and starting. A channel that never started is left
/// alone, since trying again seldom helps there. The web app's version of this is in player.js.
/// </summary>
internal sealed class LiveWatch
{
    public enum Status { Opening, Running, Paused, Dropped }
    public enum Step { Nothing, Reconnect, GiveUp }

    public const int MostTries = 12;
    private static readonly int[] Waits = { 0, 2, 4, 8, 15 }; // seconds; then 30 each time
    private static readonly TimeSpan Frozen = TimeSpan.FromSeconds(12), FrozenPicture = TimeSpan.FromSeconds(20), OpeningTakes = TimeSpan.FromSeconds(20);

    private int tries;
    private long pictures = -1, sound = -1;
    private bool paused;
    private DateTime moved, soundMoved, up, started, lastPictureFix;
    private DateTime? retryAt;

    /// <summary>The player is being stopped to start again; nothing is decided meanwhile.</summary>
    public bool Busy { get; set; }
    /// <summary>The last stop asked of the player, which must be over before it is disposed.</summary>
    public Task Stopping { get; set; } = Task.CompletedTask;
    public bool HasPlayed { get; private set; }
    public bool Reconnecting { get; private set; }
    public bool GaveUp { get; private set; }

    /// <summary>Live channels and stations; not a recording that a playlist lists among its channels.</summary>
    public static bool Watches(string kind, string url)
    {
        if (kind == "Radio") return true;
        if (kind != "Live TV") return false;
        string path = url.Split('?', '#')[0];
        return !new[] { ".mp4", ".m4v", ".mkv", ".avi", ".mov", ".webm", ".wmv" }.Any(e => path.EndsWith(e, StringComparison.OrdinalIgnoreCase));
    }

    /// <summary>Called about once a second with how many pictures and pieces of sound have been decoded.</summary>
    public Step Check(DateTime now, Status status, long decodedPictures, long decodedSound, bool wantPaused)
    {
        if (Busy) return Step.Nothing;
        if (GaveUp) { if (status != Status.Running) return Step.Nothing; GaveUp = false; tries = 0; HasPlayed = false; } // Play was pressed
        bool newPicture = decodedPictures > 0 && decodedPictures != pictures, newSound = decodedSound > 0 && decodedSound != sound;
        pictures = decodedPictures; sound = decodedSound;
        if (newSound) soundMoved = now;
        bool running = status is Status.Running or Status.Paused, moving = decodedPictures > 0 ? newPicture : newSound;

        if (!HasPlayed || Reconnecting)
        {
            if (running && (moving || status == Status.Paused)) { HasPlayed = true; Reconnecting = false; retryAt = null; moved = up = now; paused = wantPaused; return Step.Nothing; }
            if (!HasPlayed) return Step.Nothing;
            if (retryAt is { } at) { if (now < at) return Step.Nothing; return Start(now); }
            return status == Status.Dropped || now - started > OpeningTakes ? Again(now) : Step.Nothing;
        }
        // One that ends while paused stays stopped; Play starts it again.
        if (status == Status.Dropped) return paused ? Step.Nothing : Again(now);
        paused = wantPaused;
        if (paused || moving) moved = now;
        if (tries > 0 && now - up > TimeSpan.FromSeconds(30)) tries = 0; // it has settled
        if (now - moved <= Frozen) return Step.Nothing;
        // Sound going on without a picture can be how a channel is (a still page): try that only now and then.
        if (decodedPictures > 0 && now - soundMoved < TimeSpan.FromSeconds(4))
        {
            if (now - moved <= FrozenPicture || now - lastPictureFix < TimeSpan.FromMinutes(5)) return Step.Nothing;
            lastPictureFix = now;
        }
        return Again(now);
    }

    private Step Again(DateTime now)
    {
        if (++tries > MostTries) { Reconnecting = false; GaveUp = true; return Step.GiveUp; }
        Reconnecting = true;
        int wait = tries <= Waits.Length ? Waits[tries - 1] : 30;
        if (wait == 0) return Start(now);
        retryAt = now.AddSeconds(wait); return Step.Nothing;
    }
    private Step Start(DateTime now) { retryAt = null; started = now; pictures = sound = -1; return Step.Reconnect; }
}
