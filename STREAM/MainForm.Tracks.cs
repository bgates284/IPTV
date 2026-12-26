using LibVLCSharp.Shared;

namespace STREAM;

// Audio tracks and subtitles of what is playing: the Audio & subtitles button, a right-click on the picture, the keys
// A (next audio track) and S (subtitles on / off), and Ⓨ on a controller. The choice is remembered, so the next
// episode or film starts the same way whenever it has a matching track.
public sealed partial class MainForm
{
    private readonly ModernButton tracksButton = new() { Text = "Audio & subtitles", Width = 160, Visible = false, AccessibleName = "Audio and subtitles" };
    private readonly ContextMenuStrip tracksMenu = new() { ShowImageMargin = false, ShowCheckMargin = false, Font = new Font("Segoe UI", 11), Renderer = new TrackMenuRenderer() };
    private List<TrackInfo> audioTracks = new(), subtitleTracks = new();
    private string trackSignature = "";
    private int trackAttempts;
    private string lastSubtitles = ""; // what S turns back on

    private void ResetTracks()
    {
        audioTracks = new(); subtitleTracks = new(); trackSignature = ""; trackAttempts = 0;
        tracksMenu.Close(); tracksButton.Visible = false;
    }

    // Tracks turn up one by one as a stream opens, and VLC picks its own; the remembered choice is put back then.
    private void SyncTracks()
    {
        if (resourcesDisposed || IsDisposed || current == null || current.Kind == "Radio") return;
        if (player.State is not (VLCState.Playing or VLCState.Paused)) return;
        audioTracks = TracksOf(player.AudioTrackDescription);
        subtitleTracks = TracksOf(player.SpuDescription);
        string signature = string.Join("|", audioTracks) + "#" + string.Join("|", subtitleTracks);
        if (signature != trackSignature) { trackSignature = signature; trackAttempts = 0; }
        bool offer = audioTracks.Count > 1 || subtitleTracks.Count > 0;
        if (tracksButton.Visible != offer && playerControls.Visible) 
        {
            // Together, or the bar wraps to a second row for a moment and keeps its height.
            playerControls.SuspendLayout(); tracksButton.Visible = offer; FitSeekBar(); playerControls.ResumeLayout(true);
        }
        ApplyTracks(player, audioTracks, subtitleTracks, ref trackAttempts);
    }
    private static List<TrackInfo> TracksOf(LibVLCSharp.Shared.Structures.TrackDescription[] tracks) => TrackChoice.Name(tracks.Select(t => (t.Id, (string?)t.Name)));
    private void ApplyTracks(MediaPlayer player, List<TrackInfo> audioTracks, List<TrackInfo> subtitleTracks, ref int attempts)
    {
        if (attempts >= 5) return; // a track VLC won't switch to is not asked for forever
        bool asked = false;
        if (TrackChoice.Find(audioTracks, settings.AudioTrack) is int audio && player.AudioTrack != audio) { player.SetAudioTrack(audio); asked = true; }
        int? subtitles = settings.SubtitleTrack == TrackChoice.Off ? (subtitleTracks.Count > 0 ? -1 : null) : TrackChoice.Find(subtitleTracks, settings.SubtitleTrack);
        if (subtitles is int spu && player.Spu != spu) { player.SetSpu(spu); asked = true; }
        if (asked) attempts++;
    }

    private void ChooseAudio(TrackInfo track)
    {
        settings.AudioTrack = track.Name; SaveSettings(); trackAttempts = 0;
        player.SetAudioTrack(track.Id); ShowOnPicture("Audio: " + track.Name);
    }
    private void ChooseSubtitles(TrackInfo? track)
    {
        settings.SubtitleTrack = track?.Name ?? TrackChoice.Off; SaveSettings(); trackAttempts = 0;
        player.SetSpu(track?.Id ?? -1); ShowOnPicture("Subtitles: " + (track?.Name ?? "Off"));
    }
    private void NextAudio()
    {
        SyncTracks();
        if (audioTracks.Count < 2) { ShowOnPicture("No other audio tracks"); return; }
        int at = audioTracks.FindIndex(t => t.Id == player.AudioTrack);
        ChooseAudio(audioTracks[(at + 1) % audioTracks.Count]);
    }
    private void ToggleSubtitles()
    {
        SyncTracks();
        if (subtitleTracks.Count == 0) { ShowOnPicture("No subtitles available"); return; }
        int at = subtitleTracks.FindIndex(t => t.Id == player.Spu);
        if (at >= 0) { lastSubtitles = subtitleTracks[at].Name; ChooseSubtitles(null); return; }
        int id = TrackChoice.Find(subtitleTracks, lastSubtitles) ?? subtitleTracks[0].Id;
        ChooseSubtitles(subtitleTracks.First(t => t.Id == id));
    }

    // A line over the picture for two seconds, drawn by VLC (nothing of the app's own can sit on top of the video).
    private void ShowOnPicture(string text)
    {
        player.SetMarqueeInt(VideoMarqueeOption.Enable, 1);
        player.SetMarqueeInt(VideoMarqueeOption.Position, 8); // bottom centre
        player.SetMarqueeInt(VideoMarqueeOption.Y, 40);
        player.SetMarqueeInt(VideoMarqueeOption.Size, 32);
        player.SetMarqueeInt(VideoMarqueeOption.Timeout, 2000);
        player.SetMarqueeString(VideoMarqueeOption.Text, text);
    }

    private void OpenTracksMenu(Point? at = null)
    {
        if (current == null || current.Kind == "Radio") return;
        SyncTracks();
        tracksMenu.Items.Clear(); tracksMenu.BackColor = Theme.Surface;
        ToolStripItem? selected = null;
        void Header(string text) => tracksMenu.Items.Add(new ToolStripLabel(text) { ForeColor = Theme.Muted, Font = new Font("Segoe UI Semibold", 9), Margin = new Padding(6, 6, 6, 2) });
        void Choice(string text, bool on, Action choose)
        {
            var item = new ToolStripMenuItem((on ? "●   " : "○   ") + text.Replace("&", "&&")) { ForeColor = on ? Theme.Accent : Theme.Text, Padding = new Padding(4, 5, 4, 5) };
            item.Click += (_, _) => choose();
            tracksMenu.Items.Add(item); if (on) selected ??= item;
        }
        int audio = player.AudioTrack, spu = player.Spu;
        Header("AUDIO");
        if (audioTracks.Count == 0) Header("None found");
        foreach (var t in audioTracks) Choice(t.Name, t.Id == audio, () => ChooseAudio(t));
        tracksMenu.Items.Add(new ToolStripSeparator());
        Header("SUBTITLES");
        Choice(subtitleTracks.Count > 0 ? "Off" : "None available", !subtitleTracks.Any(t => t.Id == spu), () => { if (subtitleTracks.Count > 0) ChooseSubtitles(null); });
        foreach (var t in subtitleTracks) Choice(t.Name, t.Id == spu, () => ChooseSubtitles(t));
        if (at is { } point) tracksMenu.Show(point);
        else if (tracksButton.Visible) tracksMenu.Show(tracksButton, new Point(0, -S(6)), ToolStripDropDownDirection.AboveRight);
        else tracksMenu.Show(playback, new Point(playback.Width / 2, playback.Height - S(40)), ToolStripDropDownDirection.AboveRight);
        selected?.Select();
    }

    private sealed class TrackMenuRenderer : ToolStripRenderer
    {
        protected override void OnRenderToolStripBackground(ToolStripRenderEventArgs e) => e.Graphics.Clear(Theme.Surface);
        protected override void OnRenderToolStripBorder(ToolStripRenderEventArgs e)
        { using var pen = new Pen(Theme.Border); e.Graphics.DrawRectangle(pen, 0, 0, e.ToolStrip.Width - 1, e.ToolStrip.Height - 1); }
        protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
        {
            if (!e.Item.Selected) return;
            using var fill = new SolidBrush(Theme.ActiveFill); e.Graphics.FillRectangle(fill, new Rectangle(3, 0, e.Item.Width - 6, e.Item.Height));
        }
        protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
        { using var pen = new Pen(Theme.Border); e.Graphics.DrawLine(pen, 8, e.Item.Height / 2, e.Item.Width - 8, e.Item.Height / 2); }
        protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e) { e.TextColor = e.Item.ForeColor; base.OnRenderItemText(e); }
    }
}
