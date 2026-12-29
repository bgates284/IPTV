namespace STREAM;

internal sealed class MovieBrowser : BufferedPanel
{
    private readonly TitleOverview overview=new() { Dock=DockStyle.Fill };
    // Status line for loading, match prompts, and errors; hidden once details load.
    private readonly Label status = new() { Dock=DockStyle.Bottom, Height=30, ForeColor=Theme.Muted, AutoEllipsis=true, Visible=false };
    private readonly ModernButton resume = new() { Text="▶  Resume", Active=true, Width=220, Visible=false };
    private readonly ModernButton watch = new() { Text="▶  Watch movie", Active=true, Width=170 };
    private WatchHistory? history;
    public event Action<ChannelItem, long>? ResumeRequested;
    private readonly ModernButton favorite = new() { Text="☆  Add to Favorites", Width=190 };
    private readonly ModernButton trailer = new() { Text=TrailerText, Width=150 };
    private const string TrailerText="▷  Trailer";
    private (string Title,string Year) known; // the film as matched, or as the playlist names it
    /// <summary>The trailer of a movie, by its title and year.</summary>
    public event Action<ChannelItem,string,string>? TrailerRequested;
    private readonly CategoryPicker matchPicker = new() { Width=310, AccessibleName="Choose matching movie" };
    private ChannelItem? movie;
    private OmdbMetadataClient? client;
    private List<MovieMetadata> matches = new();
    private CancellationTokenSource? request;
    private int version;
    public event Action? BackRequested;
    public event Action<ChannelItem>? PlayRequested;
    public event Action<ChannelItem>? FavoriteRequested;
    public event Action<CastMember>? PersonRequested;
    private readonly ModernButton back = new() { Text="‹  Library", Location=new Point(12,0), Width=140 };
    public ChannelItem? Current => movie;
    public string PosterUrl => overview.Poster.Url;
    public void SetBackText(string text) => back.Text=text;
    public MovieBrowser()
    {
        Dock=DockStyle.Fill; Visible=false; BackColor=Theme.Background;
        var header=new BufferedPanel { Dock=DockStyle.Top, Height=54 };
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
        watch.Click+=(_,_)=> { if(movie!=null) PlayRequested?.Invoke(movie); };
        resume.Click+=(_,_)=>
        {
            if(movie==null) return;
            var target=WatchHistory.ResumeTarget(movie,history?.Get(movie));
            if(target.Item!=null) ResumeRequested?.Invoke(target.Item,target.Position);
        };
        favorite.Click+=(_,_)=> { if(movie!=null) { FavoriteRequested?.Invoke(movie); RefreshFavorite(); } };
        trailer.Click+=(_,_)=> { if(movie!=null) TrailerRequested?.Invoke(movie,known.Title,known.Year); };
        overview.Cast.PersonClicked+=m=>PersonRequested?.Invoke(m);
        overview.Poster.Text="MOVIE"; overview.AddActions(favorite, trailer, resume, watch);
        status.TextChanged+=(_,_)=>status.Visible=status.Text.Length>0;
        Controls.Add(overview); Controls.Add(status); Controls.Add(header);
    }
    // Headshots come from TVmaze people search, since OMDb lists cast names only.
    private TmdbImages? images;
    public void Configure(OmdbMetadataClient metadataClient, WatchHistory? watchHistory=null, SeriesMetadataClient? people=null, TmdbImages? bannerImages=null) { client=metadataClient; history=watchHistory; images=bannerImages; overview.Cast.SetPhotoLookup(people==null ? null : people.PersonPhoto); }
    public void ShowMovie(ChannelItem selected)
    {
        movie=selected; var lookup=MovieCatalog.Lookup(selected.Name); known=(lookup.Title.Length>0 ? lookup.Title : selected.Name,lookup.Year); ShowTrailerState(selected);
        overview.Title.Text=selected.Name; overview.Poster.ResetUrl(selected.ArtworkUrl); overview.SetBanner(""); overview.ShowCast(Array.Empty<CastMember>()); overview.SetFacts(Array.Empty<string>());
        overview.SetDescription("Loading description…"); status.Text="";
        matches.Clear(); matchPicker.Visible=false; RefreshFavorite(); RefreshProgress(); BeginLoad(selected,false);
    }
    public void RefreshProgress()
    {
        var progress=movie==null ? null : history?.Get(movie);
        var target=movie==null ? (null,0) : WatchHistory.ResumeTarget(movie,progress);
        resume.Visible=target.Item!=null;
        resume.Text=target.Item!=null ? $"▶  Resume from {WatchHistory.FormatTime(target.Position)}" : "▶  Resume";
        watch.Active=target.Item==null;
        watch.Text=target.Item!=null ? "▶  Watch from start" : progress?.Completed==true ? "▶  Watch again" : "▶  Watch movie";
    }
    public void RefreshFavorite()
    {
        favorite.Active=movie?.Favorite==true;
        favorite.Text=movie?.Favorite==true ? "★  In Favorites" : "☆  Add to Favorites";
    }
    /// <summary>What the Trailer button says while a movie's trailer is looked up, or when there is none.</summary>
    public void ShowTrailerState(ChannelItem of,string? text=null,bool enabled=true) { if(movie!=of) return; trailer.Text=text ?? TrailerText; trailer.Enabled=enabled; }
    public void FocusTrailer() { if(trailer.CanSelect) trailer.Focus(); }
    public void CancelLoading() { version++; request?.Cancel(); }
    private void BeginLoad(ChannelItem selected,bool force)
    {
        request?.Cancel(); request?.Dispose(); request=new CancellationTokenSource(); int current=++version;
        if(client?.IsConfigured!=true)
        {
            overview.SetDescription("No movie description is available yet.\n\nYou can watch this movie or add it to Favorites. A free OMDb key in Settings enables descriptions, cast, ratings, and other movie information.");
            status.Text="Playlist artwork and playback are available.";
            // Without OMDb there is no IMDb id; the playlist title and year still find most banners.
            var lookup=MovieCatalog.Lookup(selected.Name); _=LoadBanner("",lookup.Title,lookup.Year,request.Token,current); return;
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
            if(id.Length>0) // Match movie: keep what was chosen before until another one is picked
            {
                if(matches.FirstOrDefault(m=>m.ImdbId==id) is { } kept) matchPicker.SelectChoice(kept.MatchLabel);
                await LoadDetails(id,token,current); if(current==version && status.Text.Length==0) status.Text="Choose another match above if this one isn't right."; return;
            }
            var pick=await TitleMatch.Choose(matches,m=>TitleMatch.Closeness(selected.Name,m.Name,m.Year),_=>0,async m=>TitleMatch.Information(await client.MovieDetails(m.ImdbId,token)),token);
            if(current!=version) return;
            if(pick.Best!=null)
            {
                if(pick.Sure) client.RememberMovie(selected,pick.Best.ImdbId);
                matchPicker.SelectChoice(pick.Best.MatchLabel); await LoadDetails(pick.Best.ImdbId,token,current);
                if(current==version && status.Text.Length==0) status.Text=TitleMatch.Note(pick);
            }
            else
            {
                status.Text=matches.Count>0 ? "Choose the matching movie above. Watch and Favorites are available." : "No movie match found. Watch and Favorites are available.";
                overview.SetDescription(matches.Count>0 ? "Select the matching movie above to see its description, cast, rating, and other details." : "No movie description was found. You can still watch this movie or add it to Favorites.");
            }
        }
        catch(OperationCanceledException) { if(!token.IsCancellationRequested && current==version) status.Text="Movie lookup timed out. Playback remains available."; }
        catch(Exception ex) when(ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if(!token.IsCancellationRequested && current==version) { status.Text="Movie metadata unavailable. Watch and Favorites are available."; overview.SetDescription("No movie description could be loaded. You can still watch this movie or add it to Favorites."); } }
    }
    private async Task LoadDetails(string id,CancellationToken token,int current)
    {
        try
        {
            var result=await client!.MovieDetails(id,token); token.ThrowIfCancellationRequested(); if(current!=version) return; ApplyMetadata(result);
        }
        catch(OperationCanceledException) { if(!token.IsCancellationRequested && current==version) status.Text="Movie information timed out. Playback remains available."; }
        catch(Exception ex) when(ex is HttpRequestException or System.Text.Json.JsonException or InvalidOperationException)
        { if(!token.IsCancellationRequested && current==version) { status.Text="Movie information unavailable. Playback remains available."; overview.SetDescription("You can watch this movie or add it to Favorites while metadata is unavailable."); } }
    }
    private void ApplyMetadata(MovieMetadata result)
    {
        var film=(result.Name,result.Year.Length>=4 ? result.Year[..4] : "");
        if(film!=known) { known=film; if(movie!=null && trailer.Text!="Finding trailer…") ShowTrailerState(movie); }
        overview.Title.Text=result.Name+(result.Year.Length>0 ? " ("+result.Year+")" : "");
        overview.SetDescription(result.Description.Length>0 ? result.Description : "No description available.");
        string Fact(string label)=>TitleOverview.Fact(result.Facts,label);
        string rating=Fact("IMDb rating");
        overview.SetFacts(new[] { Fact("Genres").Replace(", ","  ·  "), string.Join("  ·  ",new[] { Fact("Certificate"),Fact("Runtime") }.Where(v=>v.Length>0)), Fact("Released"), rating.Length>0 ? "★  "+rating : "" });
        overview.ShowCast(CastMember.FromText(result.Cast));
        if(result.Poster.Length>0) overview.Poster.SetUrl(result.Poster);
        if(request!=null) _=LoadBanner(result.ImdbId,result.Name,result.Year,request.Token,version);
        status.Text="";
    }
    // The banner is a wide TMDb backdrop (needs a free TMDb key in Settings); without one the page has no banner.
    private async Task LoadBanner(string imdbId,string title,string year,CancellationToken token,int current)
    {
        if(images?.IsConfigured!=true) return;
        try
        {
            string url=await images.Backdrop(imdbId,title,year,false,token);
            if(!token.IsCancellationRequested && current==version) overview.SetBanner(url);
        }
        catch(Exception ex) when(ex is HttpRequestException or System.Text.Json.JsonException or OperationCanceledException) { }
    }
    protected override void Dispose(bool disposing) { if(disposing) { request?.Cancel(); request?.Dispose(); } base.Dispose(disposing); }
}

