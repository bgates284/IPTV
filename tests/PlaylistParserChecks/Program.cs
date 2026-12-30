using STREAM;

int checks = 0;
void Equal<T>(T actual, T expected, string description)
{
    if (!EqualityComparer<T>.Default.Equals(actual, expected)) throw new Exception($"{description}: expected '{expected}', got '{actual}'");
    checks++;
}
foreach (string group in new[] { "SPORTS | Football", "Sports: Football", "Sports/Football", "Sports > Football", "Sports;Football", "Sports - Football" })
    Equal(PlaylistParser.RootCategory(group), "Sports", group);
Equal(PlaylistParser.RootCategory("Sci-Fi | Classics"), "Sci-Fi", "Keep hyphenated names");
Equal(PlaylistParser.RootCategory(" ;;  "), "Other", "Empty segments");
Equal(PlaylistParser.RootCategory("  "), "Other", "Missing group");
foreach (var (group, root) in new[] { ("Kids | Preschool", "Kids"), ("Movies > Kids", "Movies"), ("Children's: Learning", "Children's"), ("Preschool / English", "Preschool") })
{
    Equal(PlaylistParser.RootCategory(group), root, "Condense children's category path");
    Equal(PlaylistParser.IsKidsCategory(group), true, "Detect kids before condensation");
}
Equal(PlaylistParser.IsKidsCategory("Animation | Adult"), false, "Do not assume all animation is kids content");
Equal(PlaylistParser.IsKidsCategory("Sports | Football"), false, "General content is not kids content");
var entries = PlaylistParser.Parse("""
#EXTM3U
#EXTINF:-1 tvg-logo="https://img.example/poster.jpg?a=1&amp;b=2" group-title="US | Movies",Film, The Sequel
#EXTVLCOPT:http-referrer=https://example.com
https://stream.example/movie/1
#EXTINF:-1 group-title="Movies | Kids" tvg-logo="file:///tmp/private.png",Kids film
https://stream.example/movie/2
#EXTINF:-1 group-title="Drama | Series" tvg-logo="not-a-url",Series title
https://stream.example/series/3
#EXTINF:-1 group-title="Sports | Football",Live channel
https://stream.example/live/4
#EXTINF:-1 group-title="News",Invalid stream
file:///tmp/invalid
""");
Equal(entries.Count, 4, "Only supported stream schemes");
Equal(entries[0].Name, "Film, The Sequel", "Commas in title");
Equal(entries[0].ArtworkUrl, "https://img.example/poster.jpg?a=1&b=2", "Decode artwork URL entities");
Equal(entries[0].Group, "Us", "Root category");
Equal(entries[0].SourceGroup, "US | Movies", "Preserve original category");
Equal(entries[0].Kind, "Movies", "Infer type before category condensation");
Equal(entries[1].Group, "Movies", "Kids category condenses");
Equal(entries[1].IsKids, true, "Kids marker survives condensation");
Equal(LibraryFilter.InView(entries[1], "Kids"), true, "Kids appear in Kids menu");
Equal(LibraryFilter.InView(entries[1], "Movies"), false, "Kids excluded from general Movies menu");
Equal(LibraryFilter.InView(entries[0], "Kids"), false, "General movies excluded from Kids menu");
Equal(LibraryFilter.InView(entries[0], "Movies"), true, "General movies remain in Movies");
entries[1].Favorite = true;
Equal(LibraryFilter.InView(entries[1], "Favorites"), true, "Favorites retain favorited kids content");
Equal(entries[1].ArtworkUrl, "", "Reject file artwork");
Equal(entries[2].Kind, "Series", "Series classification");
Equal(entries[2].ArtworkUrl, "", "Reject malformed artwork");
Equal(entries[3].Group, "Sports", "Sports category condenses");
Equal(entries[3].Kind, "Live TV", "Live TV classification");
var series = PlaylistParser.Parse("""
#EXTM3U
#EXTINF:-1 group-title="Series | Drama",The Example S02E10 - Finale
https://example.com/series/210
#EXTINF:-1 group-title="Series | Drama",The Example S01 E02 - Second Episode
https://example.com/series/102
#EXTINF:-1 group-title="Series | Drama",The Example 1x01 - Pilot
https://example.com/series/101
#EXTINF:-1 group-title="Series | Drama",Another Show Season 1 Episode 3 - Third
https://example.com/series/103
#EXTINF:-1 group-title="Series | Drama",Unknown standalone title
https://example.com/series/unknown
#EXTINF:-1 group-title="Series | Drama" series-name="Metadata Show" season-number="0" episode-number="1",Christmas special
https://example.com/series/special
#EXTINF:-1 group-title="Kids | Series",The Example S01E01 - Kids version
https://example.com/series/kids101
""");
var cards = SeriesCatalog.Cards(series, "").ToList();
Equal(cards.Count, 5, "One card per show; kids remain separate");
var show = cards.Single(c => c.Name == "The Example" && !c.IsKids);
Equal(show.Episodes.Count, 3, "All seasons consolidated");
Equal(show.Url, "", "Series card is never a playable stream");
Equal(show.Episodes[0].EpisodeNumber, 1, "Sort episodes numerically");
Equal(show.Episodes[1].EpisodeNumber, 2, "Second episode in order");
Equal(show.Episodes[2].SeasonNumber, 2, "Sort seasons numerically");
Equal(show.Episodes[0].EpisodeTitle, "Pilot", "Extract episode title");
Equal(show.Episodes[0].Url, "https://example.com/series/101", "Retain actual playback URL");
var seasonSearch = SeriesCatalog.Cards(series, "Finale").Single();
Equal(seasonSearch.Episodes.Count, 3, "Episode search retains complete show");
Equal(SeriesCatalog.SeasonLabel(0), "Specials", "Season zero is specials");
Equal(SeriesCatalog.SeasonLabel(null), "Other episodes", "Unknown season remains available");
Equal(cards.Single(c => c.Name == "Unknown standalone title").Episodes[0].SeasonNumber, null, "Do not invent season metadata");
Equal(cards.Single(c => c.Name == "Metadata Show").Episodes[0].SeasonNumber, 0, "Explicit metadata overrides title inference");
Equal(series[3].SeriesTitle, "Another Show", "Long season episode naming");
foreach (string name in new[] { "Show_S01E02", "Show.S01.E02", "Show S01/E02" })
{
    var episode = new ChannelItem { Name = name, Kind = "Series" };
    SeriesCatalog.Enrich(episode);
    Equal(episode.SeriesTitle, "Show", "Handle episode separators");
    Equal(episode.EpisodeNumber, 2, "Extract episode after separator");
}
Equal(SeriesCatalog.Cards(series.Where(c => LibraryFilter.InView(c, "Series")), "").Count(), 4, "General Series excludes kids shows");
foreach (string name in new[] { "Title S2013 E23", "Title S2013E23", "Title 2013x23", "Title Season 2013 Episode 23" })
{
    var episode = new ChannelItem { Name = name, Kind = "Series" };
    SeriesCatalog.Enrich(episode);
    Equal(episode.SeriesTitle, "Title", "Four-digit season show title");
    Equal(episode.SeasonNumber, 2013, "Four-digit season number");
    Equal(episode.EpisodeNumber, 23, "Four-digit season episode");
}
var sampleShow = new ChannelItem { Name = "The Example", SeriesTitle = "The Example", Episodes = show.Episodes };
var firstEpisode = SeriesCatalog.FirstEpisode(sampleShow.Episodes)!;
Equal(firstEpisode.EpisodeNumber, 1, "Watch starts at episode one");
Equal(firstEpisode.SeasonNumber, 1, "Watch starts at season one");
string historyPath = Path.Combine(AppContext.BaseDirectory, "test-history-" + Guid.NewGuid() + ".json");
var history = new WatchHistory(historyPath);
Equal(history.Save(firstEpisode, 123456, 1800000), true, "Save progress");
var restartedHistory = new WatchHistory(historyPath);
var savedProgress = restartedHistory.Get(sampleShow)!;
Equal(savedProgress.PositionMs, 123456L, "Restart preserves timestamp");
Equal(WatchHistory.Resolve(sampleShow, savedProgress).Episode!.Url, firstEpisode.Url, "Resume correct episode");
Equal(WatchHistory.Resolve(sampleShow, savedProgress).Position, 123456L, "Resume correct position");
var replacedUrl = new ChannelItem { Name = sampleShow.Name, SeriesTitle = sampleShow.SeriesTitle, Episodes = new() { new ChannelItem { Name = firstEpisode.Name, SeasonNumber = 1, EpisodeNumber = 1, Url = "https://new.example/1" } } };
Equal(WatchHistory.Resolve(replacedUrl, savedProgress).Episode!.Url, "https://new.example/1", "Resume survives playlist URL rotation");
history.Save(firstEpisode, 1790000, 1800000);
Equal(history.Get(sampleShow)!.Completed, true, "Mark finished episode");
Equal(WatchHistory.Resolve(sampleShow, history.Get(sampleShow)).Episode!.EpisodeNumber, 2, "Finished episode resumes next episode");
var finalEpisode = sampleShow.Episodes.Last(); history.Save(finalEpisode, 1800000, 1800000, true);
Equal(WatchHistory.Resolve(sampleShow, history.Get(sampleShow)).Episode, null, "Finished final episode does not restart");
var kidsShow = new ChannelItem { Name = sampleShow.Name, IsKids = true };
Equal(history.Get(kidsShow), null, "Kids history remains separate");
var resumeMovie = new ChannelItem { Name = "The Example Movie (2020)", Kind = "Movies", Url = "https://example.com/resumeMovie" };
Equal(WatchHistory.ResumeTarget(resumeMovie, history.Get(resumeMovie)).Item, null, "Unwatched resumeMovie has nothing to resume");
Equal(history.Save(resumeMovie, 2_400_000, 7_200_000), true, "Save movie progress");
var restartedMovie = new WatchHistory(historyPath).Get(resumeMovie)!;
Equal(restartedMovie.PositionMs, 2_400_000L, "Movie progress survives app restart");
Equal(WatchHistory.ResumeTarget(resumeMovie, restartedMovie).Position, 2_400_000L, "Movie resumes at saved position");
var rotatedMovie = new ChannelItem { Name = resumeMovie.Name, Kind = "Movies", Url = "https://new.example/resumeMovie" };
Equal(WatchHistory.ResumeTarget(rotatedMovie, history.Get(rotatedMovie)).Item!.Url, rotatedMovie.Url, "Movie resume survives playlist URL rotation");
Equal(history.Get(new ChannelItem { Name = resumeMovie.Name, Kind = "Movies", IsKids = true }), null, "Kids resumeMovie history remains separate");
Equal(history.Get(sampleShow)!.Url, finalEpisode.Url, "Movie and series history do not collide");
history.Save(resumeMovie, 6_900_000, 7_200_000);
Equal(history.Get(resumeMovie)!.Completed, true, "Movie in its credits counts as watched");
Equal(WatchHistory.ResumeTarget(resumeMovie, history.Get(resumeMovie)).Item, null, "Watched resumeMovie does not offer resume");
history.Save(new ChannelItem { Name = "News Channel", Kind = "Live TV", Url = "https://example.com/live" }, 60_000, 0);
Equal(history.Get(new ChannelItem { Name = "News Channel", Kind = "Live TV" }), null, "Live TV is not added to watch history");
Equal(WatchHistory.FormatTime(3_725_000), "1:02:05", "Long resume time format");
Equal(WatchHistory.FormatTime(125_000), "2:05", "Short resume time format");
File.WriteAllText(historyPath, "invalid json");
Equal(new WatchHistory(historyPath).Get(sampleShow), null, "Corrupt history does not block playback");
var stations = RadioDirectory.Parse("""
[{"stationuuid":"a1","name":" Jazz FM ","url":"http://x.example/jazz","url_resolved":"https://x.example/jazz.mp3","favicon":"https://x.example/logo.png","country":"United Kingdom","tags":"jazz,smooth jazz,soul"},
 {"stationuuid":"a2","name":"Duplicate","url":"https://x.example/jazz.mp3","url_resolved":"","favicon":"data:image/png;base64,AA","country":"","tags":""},
 {"stationuuid":"a3","name":"Bad","url":"rtsp://x.example/bad","url_resolved":"","favicon":"","country":"France","tags":""}]
""");
Equal(stations.Count, 1, "Radio stations: duplicates and non-web streams skipped");
Equal(stations[0].Url, "https://x.example/jazz.mp3", "Radio prefers resolved stream URL");
Equal(stations[0].Name, "Jazz FM", "Radio name trimmed");
Equal(stations[0].CardSubtitle, "United Kingdom  ·  jazz  ·  smooth jazz", "Radio card shows country and genres");
Equal(stations[0].Kind == "Radio" && stations[0].StationId == "a1", true, "Radio kind and station id kept");
Equal(LibraryFilter.InView(stations[0], "Live TV"), false, "Radio stays out of Live TV");
var newsList = NewsDirectory.Parse("""
#EXTM3U
#EXTINF:-1 tvg-id="AlJazeera.qa@English" tvg-logo="https://logo.example/aje.png" group-title="News",Al Jazeera English (1080p)
https://other.example/aje.m3u8
#EXTINF:-1 tvg-id="Local24.de@SD" tvg-logo="https://logo.example/l24.png" group-title="News",Local 24, Evening (720p)
https://local.example/live.m3u8
#EXTINF:-1 tvg-id="FoxNewsChannel.us@SD" group-title="News",Fox News Channel (1080p)
https://cdn.example/fox.m3u8
#EXTINF:-1 tvg-id="Some.us@SD" group-title="News",Some News (720p)
https://freem3u.xyz/api/live/play.m3u8?vid=1
#EXTINF:-1 tvg-id="Blocked.za@SD" group-title="News",Blocked News (720p) [Geo-blocked]
https://ok.example/blocked.m3u8
#EXTINF:-1 tvg-id="Opt.fr@SD" group-title="News",Needs Options
#EXTVLCOPT:http-user-agent=Mozilla
https://ok.example/opt.m3u8
#EXTINF:-1 tvg-id="" group-title="News",No Country
https://ok.example/none.m3u8
""");
var featuredCount = NewsDirectory.FeaturedOnly().Count;
Equal(newsList.Count, featuredCount + 2, "News: paid networks, re-stream hosts, geo-blocked and option-only feeds skipped");
Equal(newsList[0].Name == "CBS News 24/7" && newsList[0].Group == NewsDirectory.Featured, true, "News: featured channels come first");
Equal(newsList.First(n => n.Name == "Al Jazeera English").ArtworkUrl, "https://logo.example/aje.png", "News: featured channel takes the catalogue logo by id");
Equal(newsList.First(n => n.Name == "Al Jazeera English").Url.Contains("getaj.net"), true, "News: featured channel keeps its official URL");
var local = newsList.First(n => n.Name == "Local 24, Evening");
Equal(local.Group, "Germany", "News: country from tvg-id, name keeps commas and drops quality");
Equal(local.CardSubtitle, "Germany  ·  news", "News card subtitle shows country");
Equal(newsList.Last().Group, "Worldwide", "News: missing country is Worldwide");
Equal(LibraryFilter.InView(local, "Live TV") && local.IsNews, true, "News channels are Live TV items");
const string metadataJson = """
{"id":123,"name":"The Example","url":"https://www.tvmaze.com/shows/123/example","premiered":"2013-01-01","summary":"<p>A show &amp; its story.</p>","genres":["Drama"],"language":"English","status":"Ended","runtime":42,"image":{"original":"https://images.example/poster.jpg"},"rating":{"average":8.7},"network":{"name":"Example network"},"_embedded":{"cast":[{"person":{"name":"An Actor"},"character":{"name":"A Character"}}],"episodes":[{"season":2013,"number":23,"name":"The Finale","summary":"<p>The episode story.</p>","airdate":"2013-05-01","runtime":42,"rating":{"average":9.1}}]}}
""";
using (var json = System.Text.Json.JsonDocument.Parse(metadataJson))
{
    var info = SeriesMetadataClient.Parse(json.RootElement);
    Equal(info.Description, "A show & its story.", "Strip markup and decode summary");
    Equal(info.Cast, "An Actor as A Character", "Cast information");
    Equal(info.CastMembers.Single().Character, "A Character", "Cast members parsed for headshot strip");
    Equal(CastMember.FromText("An Actor, Another Actor").Select(m => m.Name).Last(), "Another Actor", "OMDb cast names split");
    Equal(CastMember.FromText("An Actor as A Character\nN/A").Single().Character, "A Character", "Cast text roles kept, N/A dropped");
    Equal(info.Facts.Contains("8.7 / 10"), true, "Show rating");
    Equal(info.Episodes.Single().Season, 2013, "Metadata supports year seasons");
    Equal(info.Episodes.Single().Description, "The episode story.", "Episode descriptions");
}
string cachePath = Path.Combine(AppContext.BaseDirectory, "metadata-check-" + Guid.NewGuid());
var handler = new MetadataHandler(metadataJson);
using (var metadataClient = new SeriesMetadataClient(cachePath, handler))
{
    Equal((await metadataClient.Search("The Example", CancellationToken.None)).Single().Id, 123, "Search results parsed");
    var info = await metadataClient.Details(123, CancellationToken.None);
    Equal(info.Poster, "https://images.example/poster.jpg", "Poster returned");
    Equal((await metadataClient.Details(123, CancellationToken.None)).Cast, info.Cast, "Cached metadata preserved");
    Equal(info.Backdrop, "https://images.example/bg.jpg", "Main background image chosen at full size for the banner");
    Equal(handler.Requests, 3, "Cached details avoid extra network requests (search, details, images)");
    metadataClient.Remember(sampleShow, 123);
}
using (var metadataClient = new SeriesMetadataClient(cachePath, new MetadataHandler(metadataJson)))
    Equal(metadataClient.SelectedId(sampleShow), 123, "Metadata choice survives restart");
const string omdbShowJson = """
{"Title":"The Example","Year":"2013–2015","Rated":"TV-14","Released":"01 Jan 2013","Runtime":"42 min","Genre":"Drama","Director":"N/A","Writer":"A Writer","Actors":"An Actor, Another Actor","Plot":"A complete series description.","Language":"English","Country":"USA","Awards":"One award","Poster":"https://images.example/omdb.jpg","Ratings":[{"Source":"Internet Movie Database","Value":"8.9/10"}],"imdbRating":"8.9","imdbVotes":"12,345","imdbID":"tt1234567","Type":"series","totalSeasons":"3","Response":"True"}
""";
const string omdbEpisodeJson = """
{"Title":"A Year Episode","Released":"12 Nov 2013","Runtime":"43 min","Actors":"Episode Actor","Writer":"Episode Writer","Director":"Episode Director","Plot":"The full episode description.","imdbRating":"9.1","imdbVotes":"500","imdbID":"tt7654321","Type":"episode","seriesID":"tt1234567","Season":"2013","Episode":"23","Response":"True"}
""";
using (var doc = System.Text.Json.JsonDocument.Parse(omdbShowJson))
{
    var parsed = OmdbMetadataClient.ParseSeries(doc.RootElement);
    Equal(parsed.ImdbId,"tt1234567","OMDb IMDb identifier");
    Equal(parsed.Provider,"OMDb","Accurate provider attribution");
    Equal(parsed.Facts.Contains("IMDb rating: 8.9 / 10"),true,"IMDb rating labeled");
    Equal(parsed.Facts.Contains("Director: N/A"),false,"Missing values omitted");
    Equal(parsed.Cast,"An Actor, Another Actor","OMDb series cast");
}
using (var doc = System.Text.Json.JsonDocument.Parse(omdbEpisodeJson))
{
    var parsed = OmdbMetadataClient.ParseEpisode(doc.RootElement);
    Equal(parsed.Season,2013,"OMDb year season"); Equal(parsed.Number,23,"OMDb episode number");
    Equal(parsed.Runtime,"43","OMDb runtime in minutes"); Equal(parsed.RatingSource,"IMDb","Episode rating source");
    Equal(parsed.Cast,"Episode Actor","OMDb episode cast");
    Equal(parsed.Facts.Contains("Episode Director"),true,"Episode director retained");
}
string omdbCache = Path.Combine(AppContext.BaseDirectory,"omdb-test-"+Guid.NewGuid());
var omdbHandler = new OmdbHandler(omdbShowJson,omdbEpisodeJson);
using (var omdb = new OmdbMetadataClient(omdbCache,()=>"test-key-only",omdbHandler))
{
    var found = await omdb.Search("The Example",CancellationToken.None);
    Equal(found.Single().ImdbId,"tt1234567","OMDb series search");
    var info = await omdb.Details("tt1234567",CancellationToken.None);
    Equal(info.Description,"A complete series description.","OMDb full plot");
    var ep = await omdb.Episode(info.ImdbId,2013,23,CancellationToken.None);
    Equal(ep.Description,"The full episode description.","Individual episode full plot");
    await omdb.Details("tt1234567",CancellationToken.None); await omdb.Episode(info.ImdbId,2013,23,CancellationToken.None);
    Equal(omdbHandler.Requests,3,"Show and episode cache avoids repeated API calls");
    Equal(File.ReadAllText(Path.Combine(omdbCache,"omdb-tt1234567.json")).Contains("test-key-only"),false,"API key excluded from metadata cache");
    omdb.Remember(sampleShow,"tt1234567");
    using var combined = new SeriesMetadataClient(Path.Combine(omdbCache,"tvmaze"),new MetadataHandler(metadataJson));
    combined.UseOmdb(omdb); combined.PreferOmdb = true;
    Equal((await combined.Search("The Example",CancellationToken.None)).Single().Provider,"OMDb","Configured OMDb preferred");
}
using (var omdb = new OmdbMetadataClient(omdbCache,()=>"test-key-only",new OmdbHandler(omdbShowJson,omdbEpisodeJson)))
    Equal(omdb.SelectedId(sampleShow),"tt1234567","IMDb match persists across runs");
var noKeyHandler = new OmdbHandler(omdbShowJson,omdbEpisodeJson);
using (var omdb = new OmdbMetadataClient(omdbCache,()=>"",noKeyHandler))
{
    try { await omdb.Search("Example",CancellationToken.None); throw new Exception("Missing key must fail"); }
    catch (HttpRequestException) { checks++; }
    Equal(noKeyHandler.Requests,0,"No requests without API key");
}
var quotaHandler = new OmdbHandler(omdbShowJson,omdbEpisodeJson) { Error = "Request limit reached!" };
using (var omdb = new OmdbMetadataClient(omdbCache,()=>"test-key-only",quotaHandler))
{
    for (int i=0;i<2;i++) { try { await omdb.Search("Example",CancellationToken.None); throw new Exception("Quota must fail"); } catch (HttpRequestException ex) { Equal(ex.Message.Contains("limit"),true,"Quota error understandable"); } }
    Equal(quotaHandler.Requests,1,"Stop repeated calls after quota failure");
}
using (var omdb = new OmdbMetadataClient(Path.Combine(omdbCache,"mismatch"),()=>"test-key-only",new OmdbHandler(omdbShowJson,omdbEpisodeJson.Replace("tt1234567","tt9999999"))))
{
    try { await omdb.Episode("tt1234567",2013,23,CancellationToken.None); throw new Exception("Wrong parent series must fail"); }
    catch (HttpRequestException) { checks++; }
}
using (var omdb = new OmdbMetadataClient(omdbCache,()=>"test-key-only",new OmdbHandler(omdbShowJson,omdbEpisodeJson)))
using (var freeDefault = new SeriesMetadataClient(Path.Combine(omdbCache,"free-default"),new MetadataHandler(metadataJson)))
{
    freeDefault.UseOmdb(omdb);
    Equal(freeDefault.OmdbConfigured,false,"OMDb is opt-in even with a saved key");
    Equal((await freeDefault.Search("The Example",CancellationToken.None)).Single().Provider,"TVmaze","Free no-key provider is default");
}
string budgetCache = Path.Combine(AppContext.BaseDirectory,"free-budget-"+Guid.NewGuid());
var budgetHandler = new OmdbHandler(omdbShowJson,omdbEpisodeJson);
using (var omdb = new OmdbMetadataClient(budgetCache,()=>"fixture-key",budgetHandler,dailyLimit:2))
{
    await omdb.Details("tt1234567",CancellationToken.None);
    await omdb.Episode("tt1234567",2013,23,CancellationToken.None);
    try { await omdb.Search("Example",CancellationToken.None); throw new Exception("Free allowance must stop requests"); }
    catch (HttpRequestException ex) { Equal(ex.Message.Contains("allowance"),true,"Daily allowance message"); }
    Equal(budgetHandler.Requests,2,"Only permitted requests reach provider");
}
var restartedBudgetHandler = new OmdbHandler(omdbShowJson,omdbEpisodeJson);
using (var omdb = new OmdbMetadataClient(budgetCache,()=>"fixture-key",restartedBudgetHandler,dailyLimit:2))
{
    try { await omdb.Search("Example",CancellationToken.None); throw new Exception("Restart must preserve allowance"); }
    catch (HttpRequestException) { checks++; }
    Equal((await omdb.Details("tt1234567",CancellationToken.None)).Name,"The Example","Cached details usable after allowance exhausted");
    Equal(restartedBudgetHandler.Requests,0,"Restart does not reset request allowance");
}
Equal(MovieCatalog.Lookup("EN | The Example (2020) [1080p]").Title,"The Example","Movie lookup removes provider and quality tags");
Equal(MovieCatalog.Lookup("EN | The Example (2020) [1080p]").Year,"2020","Movie lookup preserves release year");
// Several results for one title: closest name and year first, then the one with the most information.
Equal(TitleMatch.Closeness("The Example (2020)","The Example","2020"),0,"Same name and year is closest");
Equal(TitleMatch.Closeness("The Example (2020)","The Example","2021"),1,"A year out is nearly as close");
Equal(TitleMatch.Closeness("The Example (2020)","The Example","1984") > TitleMatch.SureUpTo,true,"A remake from another year is only a guess");
Equal(TitleMatch.Closeness("Law & Order","Law and Order","1990"),2,"And and & are the same");
Equal(TitleMatch.Closeness("Office","The Office","2005"),2,"A leading article may be missing");
Equal(TitleMatch.Closeness("The 'Burbs (1989)","The ’Burbs","1989"),0,"Apostrophe styles are the same");
Equal(TitleMatch.Closeness("Heat (1995)","Cheat","1995"),null,"Another title is not a match");
Equal(TitleMatch.Closeness("Heat (1995)","Heat Wave","2022"),null,"A longer title from another year is not a match");
{
    MovieMetadata Film(string id,string name,string year,string plot="",string facts="") => new() { ImdbId=id,Name=name,Year=year,Description=plot,Facts=facts };
    var sparse=Film("a","The Example","2020"); var full=Film("b","The Example","2020","A long description of the film.","IMDb votes: 250,000\nGenres: Drama"); var other=Film("c","The Example Returns","2020",new string('x',600),"IMDb votes: 2,000,000");
    async Task<TitleMatch.Pick<MovieMetadata>> Best(string title,Func<MovieMetadata,Task<double>> info,params MovieMetadata[] found) => await TitleMatch.Choose(found,m=>TitleMatch.Closeness(title,m.Name,m.Year),_=>0,info,CancellationToken.None);
    Task<double> Info(MovieMetadata m) => Task.FromResult(TitleMatch.Information(m));
    var pick=await Best("The Example (2020)",Info,other,sparse,full);
    Equal(pick.Best?.ImdbId,"b","The namesake with the most information wins, never a less close title"); Equal(pick.Sure,true,"A same-name pick is remembered"); Equal(pick.Tied,2,"Both namesakes are counted");
    pick=await Best("The Example (2020)",m=>m==full ? throw new HttpRequestException() : Info(m),sparse,full);
    Equal(pick.Best?.ImdbId,"a","A result that fails to load is passed over"); Equal(pick.Sure,false,"An incomplete comparison is not remembered");
    Equal((await Best("Something Else",Info,sparse,full)).Best,null,"Nothing similar: no pick");
    var early=new SeriesMetadata { Description=new string('x',600),Episodes=new() { new() { Season=1 } } }; var late=new SeriesMetadata { Episodes=new() { new() { Season=9 } } };
    Equal(TitleMatch.Information(late,0,8) > TitleMatch.Information(early,100,8),true,"A show with too few seasons for the playlist loses");
}
const string movieJson = """
{"Title":"The Example","Year":"2020","Rated":"PG-13","Released":"02 May 2020","Runtime":"125 min","Genre":"Adventure","Director":"Movie Director","Writer":"Movie Writer","Actors":"Movie Actor","Plot":"A complete movie description.","imdbRating":"8.4","imdbID":"tt2222222","Type":"movie","Response":"True"}
""";
string movieCache=Path.Combine(AppContext.BaseDirectory,"movie-check-"+Guid.NewGuid());
var movieHandler=new OmdbHandler(movieJson,omdbEpisodeJson);
using(var movieClient=new OmdbMetadataClient(movieCache,()=>"fixture-key",movieHandler))
{
    Equal((await movieClient.SearchMovies("The Example (2020)",CancellationToken.None)).Single().ImdbId,"tt2222222","Search movie title and year");
    var details=await movieClient.MovieDetails("tt2222222",CancellationToken.None);
    Equal(details.Description,"A complete movie description.","Movie full plot");
    Equal(details.Facts.Contains("Runtime: 125 min"),true,"Movie runtime displayed");
    Equal(details.Cast,"Movie Actor","Movie cast displayed");
    await movieClient.MovieDetails("tt2222222",CancellationToken.None);
    Equal(movieHandler.Requests,2,"Movie details reuse cache");
    var movie=new ChannelItem { Name="The Example (2020)",Kind="Movies" };
    movieClient.RememberMovie(movie,"tt2222222"); Equal(movieClient.SelectedMovieId(movie),"tt2222222","Movie match saved independently of series");
}
using(var wrongMovieClient=new OmdbMetadataClient(Path.Combine(movieCache,"mismatch"),()=>"fixture-key",new OmdbHandler(omdbShowJson,omdbEpisodeJson)))
{
    try { await wrongMovieClient.MovieDetails("tt1234567",CancellationToken.None); throw new Exception("Series response must not be accepted as a movie"); }
    catch(HttpRequestException) { checks++; }
}
if (args.Contains("--live"))
{
    using var live = new SeriesMetadataClient(Path.Combine(AppContext.BaseDirectory, "live-metadata"));
    var matches = await live.Search("Breaking Bad", CancellationToken.None);
    var actual = await live.Details(matches.First(m => m.Name == "Breaking Bad").Id, CancellationToken.None);
    Equal(actual.Description.Length > 0 && actual.Cast.Length > 0 && actual.Episodes.Count > 0 && actual.Poster.StartsWith("https://"), true, "Live TVmaze poster, summary, cast, and episodes returned");
}
// Alphabetical library order and the letter rail's buckets.
Equal(LibrarySort.MakeKey("The Matrix"), "MATRIX", "Leading 'The' ignored");
Equal(LibrarySort.MakeKey("US: CNN"), "CNN", "Channel tag ignored");
Equal(LibrarySort.MakeKey("[UK] BBC One"), "BBC ONE", "Bracketed tag ignored");
Equal(LibrarySort.MakeKey("|CA| CBC"), "CBC", "Piped tag ignored");
Equal(LibrarySort.MakeKey("Élite"), "ELITE", "Accents ignored");
Equal(LibrarySort.MakeKey("'Allo 'Allo!"), "ALLO 'ALLO!", "Leading punctuation ignored");
Equal(LibrarySort.MakeKey("Theodore"), "THEODORE", "Only the word 'The' is dropped");
Equal(LibrarySort.Letter(new ChannelItem { Name = "24" }), '#', "Digits go under #");
Equal(LibrarySort.Letter(new ChannelItem { Name = "Москва" }), '#', "Non-Latin titles go under #");
Equal(LibrarySort.Letter(new ChannelItem { Name = "the office" }), 'O', "Letter from the sort key");
var sorted = LibrarySort.Order(new[] { "Zorro", "The Avengers", "24", "babylon 5", "Élite", "US: CNN" }.Select(n => new ChannelItem { Name = n })).Select(c => c.Name).ToList();
Equal(string.Join(" | ", sorted), "24 | The Avengers | babylon 5 | US: CNN | Élite | Zorro", "A–Z order with # first");
var renamed = new ChannelItem { Name = "Alpha" }; _ = renamed.SortKey; renamed.Name = "Zulu";
Equal(renamed.SortKey, "ZULU", "Sort key follows a renamed item");
// Live TV languages: by iptv-org feed, main feed, the tvg-id's country, then a country tag in the name.
var languageIndex = new LanguageIndex();
languageIndex.Feeds["CNN.us@SD"] = new[] { "English" }; languageIndex.Feeds["TVE.es"] = new[] { "Spanish", "Catalan" };
languageIndex.Countries["FR"] = "French"; languageIndex.Countries["DE"] = "German";
string Langs(ChannelItem c) => string.Join("/", languageIndex.For(c));
Equal(Langs(new ChannelItem { TvgId = "CNN.us@SD" }), "English", "Language from the exact feed");
Equal(Langs(new ChannelItem { TvgId = "TVE.es@HD" }), "Spanish/Catalan", "Unknown feed falls back to the channel's main feed");
Equal(Langs(new ChannelItem { TvgId = "Arte.fr@SD" }), "French", "Unlisted channel uses its country's language");
Equal(Langs(new ChannelItem { Name = "DE: Das Erste" }), "German", "Country tag in the name");
Equal(Langs(new ChannelItem { Name = "|AR| MBC 1" }), "Arabic", "Language tag in the name");
Equal(Langs(new ChannelItem { Name = "Some Channel" }), "", "No clue means unknown");
Equal(PlaylistParser.Parse("#EXTM3U\n#EXTINF:-1 tvg-id=\"CNN.us@SD\" group-title=\"News\",CNN\nhttps://s.example/live/1\n").Single().TvgId, "CNN.us@SD", "tvg-id parsed");
// Audio tracks and subtitles: readable names, and the remembered choice found again in another film.
var tracks = TrackChoice.Name(new (int, string?)[] { (-1, "Disable"), (1, "Track 1 - [English]"), (2, "Commentary - [English]"), (3, "Track 3 - [Spanish]"), (4, "Track 4 - [English]"), (5, null) });
Equal(string.Join("|", tracks.Select(t => t.Id + ":" + t.Name)), "1:English|2:Commentary - [English]|3:Spanish|4:English (2)|5:Track 5", "Track names");
Equal(TrackChoice.Find(tracks, "spanish"), 3, "Same name");
Equal(TrackChoice.Find(tracks, "Commentary - [Spanish]"), 3, "Same language");
Equal(TrackChoice.Find(tracks, "English (2)"), 4, "Numbered name");
Equal(TrackChoice.Find(tracks, "French"), null, "No match leaves the stream's choice");
Equal(TrackChoice.Find(tracks, ""), null, "Nothing remembered");
// A live channel that drops: when it is connected again. `Run` plays `seconds` seconds, one check a second, and lists when a reconnect was asked for.
{
    var clock = new DateTime(2026, 1, 1); long pictures = 0, sound = 0;
    List<int> Run(LiveWatch w, int seconds, LiveWatch.Status status, bool picture, bool heard, bool paused = false, List<LiveWatch.Step>? steps = null)
    {
        var at = new List<int>();
        for (int i = 1; i <= seconds; i++)
        {
            clock = clock.AddSeconds(1); if (picture) pictures += 25; if (heard) sound += 40;
            var step = w.Check(clock, status, pictures, sound, paused); steps?.Add(step);
            if (step == LiveWatch.Step.Reconnect) { at.Add(i); pictures = sound = 0; }
        }
        return at;
    }
    const LiveWatch.Status On = LiveWatch.Status.Running, Off = LiveWatch.Status.Dropped, Opening = LiveWatch.Status.Opening, Held = LiveWatch.Status.Paused;
    LiveWatch Playing() { pictures = sound = 0; var w = new LiveWatch(); Equal(Run(w, 60, On, true, true).Count, 0, "A playing channel is left alone"); return w; }
    Equal(Run(new LiveWatch(), 60, Off, false, false).Count, 0, "A channel that never started is not retried");
    var live = Playing();
    Equal(string.Join(",", Run(live, 40, Off, false, false)), "1,4,9,18,34", "Reconnects at once, then with growing waits");
    Equal(live.Reconnecting, true, "Says it is reconnecting"); Run(live, 2, On, true, true); Equal(live.Reconnecting, false, "Playing again ends it");
    Run(live, 40, On, true, true); Equal(Run(live, 1, Off, false, false).Count, 1, "After it settles, the next drop is tried at once again");
    live = Playing(); Equal(string.Join(",", Run(live, 14, On, false, false)), "13", "A frozen channel is connected again");
    live = Playing(); Equal(Run(live, 10, Opening, false, false).Count, 0, "A short stall is left to recover"); Equal(Run(live, 30, On, true, true).Count, 0, "and it does");
    live = Playing(); Run(live, 1, Off, false, false); Equal(string.Join(",", Run(live, 25, Opening, false, false)), "23", "A reconnect that hangs is tried again");
    live = Playing(); Equal(Run(live, 600, Held, false, false, paused: true).Count, 0, "A paused channel is left alone"); Equal(Run(live, 60, Off, false, false).Count, 0, "also when it ends while paused");
    live = Playing(); Equal(Run(live, 280, On, false, true).Count, 1, "Sound without a picture is only tried now and then");
    pictures = sound = 0; live = new LiveWatch(); Equal(Run(live, 60, On, false, true).Count, 0, "Radio plays on sound alone"); Equal(Run(live, 14, On, false, false).Count, 1, "and reconnects when it goes silent");
    live = Playing(); var steps = new List<LiveWatch.Step>(); int tries = Run(live, 600, Off, false, false, steps: steps).Count;
    Equal(tries, LiveWatch.MostTries, "Gives up after enough tries"); Equal(steps.Count(s => s == LiveWatch.Step.GiveUp), 1, "Gives up once"); Equal(live.GaveUp && !live.Reconnecting, true, "Says it gave up");
    Run(live, 3, On, true, true); Equal(live.GaveUp, false, "Play starts it over"); Equal(Run(live, 1, Off, false, false).Count, 1, "and it is watched again");
    Equal(LiveWatch.Watches("Live TV", "https://a.example/live.m3u8?x=1.mp4"), true, "Watches channels"); Equal(LiveWatch.Watches("Live TV", "https://a.example/show.MP4?token=1"), false, "Not a recording among them");
    Equal(LiveWatch.Watches("Radio", "https://a.example/stream.mp3"), true, "Watches stations"); Equal(LiveWatch.Watches("Movies", "https://a.example/film.m3u8"), false, "Not films");
}
Console.WriteLine($"Passed {checks} playlist/series/metadata/resume/sort/language/reconnect checks.");

internal sealed class MetadataHandler(string json) : HttpMessageHandler
{
    public int Requests { get; private set; }
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        Requests++;
        string path = request.RequestUri!.AbsolutePath;
        string data = path.Contains("search") ? "[{\"show\":" + json + "}]"
            : path.EndsWith("/images") ? """[{"type":"poster","main":true,"resolutions":{"original":{"url":"https://images.example/p.jpg"}}},{"type":"background","main":false,"resolutions":{"original":{"url":"https://images.example/bg2.jpg"}}},{"type":"background","main":true,"resolutions":{"medium":{"url":"https://images.example/bg-medium.jpg"},"original":{"url":"https://images.example/bg.jpg"}}}]"""
            : json;
        return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content = new StringContent(data) });
    }
}

internal sealed class OmdbHandler(string show, string episode) : HttpMessageHandler
{
    public int Requests { get; private set; }
    public string Error { get; set; } = "";
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
    {
        Requests++;
        string json = Error.Length > 0 ? System.Text.Json.JsonSerializer.Serialize(new { Response="False", Error }) : request.RequestUri!.Query.Contains("s=") ? "{\"Search\":["+show+"],\"Response\":\"True\"}" : request.RequestUri.Query.Contains("Season=") ? episode : show;
        return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK) { Content=new StringContent(json) });
    }
}
