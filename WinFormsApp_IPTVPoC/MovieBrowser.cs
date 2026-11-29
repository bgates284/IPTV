namespace WinFormsApp_IPTVPoC;

internal sealed class MovieBrowser : BufferedPanel
{
    private readonly Label title = new() { Dock=DockStyle.Top, Height=60, ForeColor=Color.White, Font=new Font("Segoe UI",22,FontStyle.Bold), AutoEllipsis=true, UseMnemonic=false };
    private readonly Label status = new() { Dock=DockStyle.Bottom, Height=30, ForeColor=Theme.Muted, AutoEllipsis=true };
    private readonly PosterView poster = new() { Text="MOVIE", Dock=DockStyle.Left, Width=210 };
    private readonly MetadataTable information = new();
    private readonly ModernButton watch = new() { Text="▶  Watch movie", Active=true, Width=170 };
    private readonly ModernButton favorite = new() { Text="☆  Add to Favorites", Width=190 };
    private readonly CategoryPicker matchPicker = new() { Width=310, AccessibleName="Choose matching movie" };
    private ChannelItem? movie;
    private OmdbMetadataClient? client;
    private List<MovieMetadata> matches = new();
    private CancellationTokenSource? request;
    private int version;
    public event Action? BackRequested;
    public event Action<ChannelItem>? PlayRequested;
    public event Action<ChannelItem>? FavoriteRequested;
    public MovieBrowser()
    {
        Dock=DockStyle.Fill; Visible=false; BackColor=Theme.Background;
        var header=new BufferedPanel { Dock=DockStyle.Top, Height=54 };
        var back=new ModernButton { Text="‹  Library", Location=new Point(12,0), Width=140 };
        back.Click+=(_,_)=>BackRequested?.Invoke();
        var rematch=new ModernButton { Text="Match movie", Location=new Point(170,0), Width=130 };
        rematch.Click+=(_,_)=> { if(movie!=null) BeginLoad(movie,true); };
        header.Controls.Add(back); header.Controls.Add(rematch); header.Controls.Add(matchPicker);
        header.Resize+=(_,_)=>matchPicker.Location=new Point(Math.Max(320,header.Width-matchPicker.Width-12),0);
        matchPicker.SelectionChanged+=async ()=>
        {
            var match=matches.FirstOrDefault(m=>m.MatchLabel==matchPicker.SelectedCategory);
            if(match!=null && movie!=null && client!=null && request!=null)
            { client.RememberMovie(movie,match.ImdbId); await LoadDetails(match.ImdbId,request.Token,++version); }
        };
        var body=new BufferedPanel { Dock=DockStyle.Fill, Padding=new Padding(12,16,12,12) };
        var copy=new BufferedPanel { Dock=DockStyle.Fill, Padding=new Padding(24,0,0,0) };
        var actions=new FlowLayoutPanel { Dock=DockStyle.Bottom, Height=96, Padding=new Padding(0,8,0,0) };
        watch.Click+=(_,_)=> { if(movie!=null) PlayRequested?.Invoke(movie); };
        favorite.Click+=(_,_)=> { if(movie!=null) { FavoriteRequested?.Invoke(movie); RefreshFavorite(); } };
        actions.Controls.Add(watch); actions.Controls.Add(favorite);
        copy.Controls.Add(information); copy.Controls.Add(actions); copy.Controls.Add(title);
        body.Controls.Add(copy); body.Controls.Add(poster);
        var attribution=new LinkLabel { Text="Movie metadata: OMDb · CC BY-NC 4.0", Dock=DockStyle.Bottom, Height=28, LinkColor=Theme.Accent };
        attribution.LinkClicked+=(_,_)=>System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://www.omdbapi.com/") { UseShellExecute=true });
        Controls.Add(body); Controls.Add(status); Controls.Add(attribution); Controls.Add(header);
    }
    public void Configure(OmdbMetadataClient metadataClient) => client=metadataClient;
    public void ShowMovie(ChannelItem selected)
    {
        movie=selected; title.Text=selected.Name; poster.ResetUrl(selected.ArtworkUrl);
        information.ShowMessage("Movie details are loading. You can add this movie to Favorites or choose Watch at any time.");
        matches.Clear(); matchPicker.Visible=false; RefreshFavorite(); BeginLoad(selected,false);
    }
    public void RefreshFavorite()
    {
        favorite.Active=movie?.Favorite==true;
        favorite.Text=movie?.Favorite==true ? "★  In Favorites" : "☆  Add to Favorites";
    }
    public void CancelLoading() { version++; request?.Cancel(); }
    private void BeginLoad(ChannelItem selected,bool force)
    {
        request?.Cancel(); request?.Dispose(); request=new CancellationTokenSource(); int current=++version;
        if(client?.IsConfigured!=true)
        {
            information.ShowMessage("No movie description is available yet.\n\nYou can watch this movie or add it to Favorites. A free OMDb key in Settings enables descriptions, cast, ratings, and other movie information.");
            status.Text="Playlist artwork and playback are available."; return;
        }
        status.Text="Loading movie information…"; _=FindMovie(selected,force,request.Token,current);
    }
    private async Task FindMovie(ChannelItem selected,bool force,CancellationToken token,int current)
    {
        try
        {
            string id=client!.SelectedMovieId(selected);
            if(id.Length>0 && !force) { await LoadDetails(id,token,current); return; }
            var found=await client.SearchMovies(selected.Name,token); token.ThrowIfCancellationRequested(); if(current!=version) return;
            matches=found; matchPicker.SetChoices(matches.Select(m=>m.MatchLabel),"Choose movie match"); matchPicker.Visible=matches.Count>0;
            var exact=matches.Where(m=>MovieCatalog.IsExactMatch(selected.Name,m)).ToList();
            if(exact.Count==1)
            { client.RememberMovie(selected,exact[0].ImdbId); matchPicker.SelectChoice(exact[0].MatchLabel); await LoadDetails(exact[0].ImdbId,token,current); }
            else
            {
                status.Text=matches.Count>0 ? "Choose the matching movie above. Watch and Favorites are available." : "No movie match found. Watch and Favorites are available.";
                information.ShowMessage(matches.Count>0 ? "Select the matching movie above to see its description, cast, rating, and other details." : "No movie description was found. You can still watch this movie or add it to Favorites.");
            }
        }
        catch(OperationCanceledException) { if(!token.IsCancellationRequested && current==version) status.Text="Movie lookup timed out. Playback remains available."; }
        catch(Exception ex) when(ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if(!token.IsCancellationRequested && current==version) { status.Text="Movie metadata unavailable. Watch and Favorites are available."; information.ShowMessage("No movie description could be loaded. You can still watch this movie or add it to Favorites."); } }
    }
    private async Task LoadDetails(string id,CancellationToken token,int current)
    {
        try
        {
            var result=await client!.MovieDetails(id,token); token.ThrowIfCancellationRequested(); if(current!=version) return; ApplyMetadata(result);
        }
        catch(OperationCanceledException) { if(!token.IsCancellationRequested && current==version) status.Text="Movie information timed out. Playback remains available."; }
        catch(Exception ex) when(ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if(!token.IsCancellationRequested && current==version) { status.Text="Movie information unavailable. Playback remains available."; information.ShowMessage("You can watch this movie or add it to Favorites while metadata is unavailable."); } }
    }
    private void ApplyMetadata(MovieMetadata result)
    {
        title.Text=result.Name+(result.Year.Length>0 ? " ("+result.Year+")" : "");
        information.ShowMetadata(result.Description, result.Facts, result.Cast);
        if(result.Poster.Length>0) poster.SetUrl(result.Poster);
        status.Text="OMDb movie information · Choose Watch when ready.";
    }
    protected override void Dispose(bool disposing) { if(disposing) { request?.Cancel(); request?.Dispose(); } base.Dispose(disposing); }
}

