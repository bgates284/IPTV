namespace STREAM;

// Trailers: the Trailer button on a movie's page looks the film up on YouTube (TrailerFinder) and plays it over the page
// (TrailerHost). Back, Esc, Ⓑ or the end of the trailer returns to the page.
public sealed partial class MainForm
{
    private readonly HttpClient trailerSearch = MusicCatalog.CreateClient();
    private readonly BufferedPanel trailerPanel = new() { Dock = DockStyle.Fill, Visible = false, BackColor = Color.Black }, trailerBody = new() { Dock = DockStyle.Fill, BackColor = Color.Black };
    private readonly Label trailerTitle = Label("", 13, Theme.Text);
    private TrailerHost? trailer;
    private bool TrailerOpen => trailer != null;

    private void BuildTrailers()
    {
        var header = new BufferedPanel { Dock = DockStyle.Top, Height = 54, BackColor = Theme.Background };
        var back = Button("‹  Back", 110, CloseTrailer); back.Location = new Point(12, 0);
        var full = Button("⛶  Fullscreen", 130, () => SetTrailerFullScreen(true)); full.Anchor = AnchorStyles.Top | AnchorStyles.Right; full.Location = new Point(header.Width - full.Width - 12, 0);
        trailerTitle.AutoSize = false; trailerTitle.AutoEllipsis = true; trailerTitle.TextAlign = ContentAlignment.MiddleLeft;
        trailerTitle.SetBounds(back.Right + 14, 0, full.Left - back.Right - 28, back.Height); trailerTitle.Anchor = AnchorStyles.Left | AnchorStyles.Top | AnchorStyles.Right;
        header.Controls.Add(back); header.Controls.Add(trailerTitle); header.Controls.Add(full);
        trailerPanel.Controls.Add(trailerBody); trailerPanel.Controls.Add(header); library.Controls.Add(trailerPanel);
        movieBrowser.TrailerRequested += PlayTrailer;
    }
    private async void PlayTrailer(ChannelItem movie, string title, string year)
    {
        movieBrowser.ShowTrailerState(movie, "Finding trailer…", false);
        IReadOnlyList<string> ids;
        try { ids = await TrailerFinder.FindAsync(trailerSearch, title, year); }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or System.Text.Json.JsonException or InvalidOperationException)
        {
            if (IsDisposed || resourcesDisposed) return;
            movieBrowser.ShowTrailerState(movie); status.Text = TrailerFinder.Problem(ex); return;
        }
        if (IsDisposed || resourcesDisposed) return;
        movieBrowser.ShowTrailerState(movie, ids.Count == 0 ? "No trailer found" : null, ids.Count > 0);
        // Gone somewhere else meanwhile.
        if (ids.Count == 0 || TrailerOpen || movieBrowser.Current != movie || !movieBrowser.Visible) return;
        musicWeb?.PauseMedia(); QuietPips();
        trailerTitle.Text = "Trailer  ·  " + title + (year.Length > 0 ? $" ({year})" : "");
        var host = trailer = new TrailerHost(ids) { Dock = DockStyle.Fill };
        host.Said += said => BeginInvoke(() =>
        {
            if (trailer != host) return;
            if (said is "ended") CloseTrailer();
            else if (said == "back") { if (fullScreenPage == host) SetTrailerFullScreen(false); else CloseTrailer(); }
            else if (said == "fullscreen") SetTrailerFullScreen(fullScreenPage != host);
        });
        trailerBody.Controls.Add(host); trailerPanel.Visible = true; trailerPanel.BringToFront(); host.Focus();
    }
    private void SetTrailerFullScreen(bool on)
    {
        if (trailer == null || on == (fullScreenPage == trailer)) return;
        SetPageFullScreen(trailer, trailerBody, on); trailer.Focus();
    }
    private void CloseTrailer()
    {
        if (trailer == null) return;
        SetTrailerFullScreen(false);
        var old = trailer; trailer = null;
        trailerPanel.Visible = false; trailerBody.Controls.Remove(old); old.Dispose();
        if (movieBrowser.Visible && library.Visible) movieBrowser.FocusTrailer();
    }
    private void TrailerPad(Pad pressed, Pad step)
    {
        if (pressed.HasFlag(Pad.B)) { if (fullScreenPage == trailer) SetTrailerFullScreen(false); else CloseTrailer(); }
        else if (pressed.HasFlag(Pad.A) || pressed.HasFlag(Pad.Start)) trailer?.TogglePause();
        else if (pressed.HasFlag(Pad.Select)) SetTrailerFullScreen(fullScreenPage != trailer);
        else if (step is Pad.Left or Pad.Right) trailer?.Skip(step == Pad.Right ? 10 : -10);
    }
}
