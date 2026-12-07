using System.Reflection;
using STREAM;

internal static class Program
{
    [STAThread]
    private static void Main()
    {
        Application.EnableVisualStyles();
        var assembly = typeof(ChannelItem).Assembly;
        Control Make(string type) => (Control)Activator.CreateInstance(assembly.GetType("STREAM." + type)!, true)!;
        object? Call(object target, string method, params object[] args) => target.GetType().GetMethod(method, BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance)!.Invoke(target, args);
        int checks = 0;
        void Check(bool condition, string message) { if (!condition) throw new Exception(message); checks++; }
        using var canvas = new Panel { Size = new Size(1120, 700), BackColor = ColorTranslator.FromHtml("#0F111A") };
        string[] names = { "Live TV", "Movies", "Series", "Kids", "Favorites", "Settings" };
        using (var keyboardButton = new ModernButton())
        {
            canvas.Controls.Add(keyboardButton); keyboardButton.CreateControl();
            int clicks = 0; keyboardButton.Click += (_, _) => clicks++;
            Call(keyboardButton, "ProcessDialogKey", Keys.Enter);
            Call(keyboardButton, "OnKeyDown", new KeyEventArgs(Keys.Space));
            Check(clicks == 1, "Space does not click until released");
            Call(keyboardButton, "OnKeyUp", new KeyEventArgs(Keys.Space));
            Check(clicks == 2, "Enter and Space each activate once");
            keyboardButton.Enabled = false; keyboardButton.PerformClick();
            Check(clicks == 2, "Disabled button cannot activate");
            keyboardButton.Enabled = true;
            foreach (string state in new[] { "OnMouseEnter", "OnMouseLeave" })
            {
                Call(keyboardButton, state, EventArgs.Empty);
                using var image = new Bitmap(keyboardButton.Width, keyboardButton.Height);
                keyboardButton.DrawToBitmap(image, keyboardButton.ClientRectangle);
                Check(image.GetPixel(0,0).ToArgb() == canvas.BackColor.ToArgb(), "Rounded corner preserves parent background in " + state);
            }
        }
        using (var dialog = new Form())
        using (var cancel = new ModernButton { DialogResult = DialogResult.Cancel })
        {
            dialog.Controls.Add(cancel); dialog.CancelButton = cancel;
            dialog.ShowInTaskbar = false; dialog.StartPosition = FormStartPosition.Manual;
            dialog.Location = new Point(-10000,-10000); dialog.Show();
            cancel.PerformClick();
            Check(dialog.DialogResult == DialogResult.Cancel, "Custom button preserves dialog cancel behavior");
        }
        for (int i = 0; i < names.Length; i++)
        {
            var button = Make("ModernButton"); button.Text = names[i]; button.SetBounds(16, 20+i*58, 188, 48);
            if (i == 0) button.GetType().GetProperty("Active")!.SetValue(button, true);
            canvas.Controls.Add(button); button.CreateControl();
            Check(button.Region == null && !(bool)Call(button,"ContainsRoundedPoint",new Point(0,0))! && (bool)Call(button,"ContainsRoundedPoint",new Point(94,24))!, "Smooth rounded paint with rounded hit testing: " + names[i]);
        }
        int iconX = 960;
        foreach (var kind in new[] { WindowControlKind.Minimize, WindowControlKind.Maximize, WindowControlKind.Close })
        {
            var button = new WindowControlButton { Kind = kind, Location = new Point(iconX,20) };
            canvas.Controls.Add(button); button.CreateControl(); iconX += 40;
            Check(button.Font.Name == "Segoe MDL2 Assets" && button.Width == 36 && button.Height == 30,"Compact system icon: "+kind);
            Check(button.AccessibleName == kind+" window","Window icon accessible name");
            if (kind == WindowControlKind.Maximize)
            { button.Kind = WindowControlKind.Restore; Check(button.AccessibleName == "Restore window","Maximize switches to restore icon label"); button.Kind = kind; }
        }
        using (var edgePreview = new Bitmap(800,330))
        using (var graphics = Graphics.FromImage(edgePreview))
        {
            graphics.Clear(ColorTranslator.FromHtml("#0F111A"));
            int previewY=16;
            foreach (float scale in new[] { 1f,1.5f,2f })
            {
                using var shape = ModernButton.RenderSurface(new Size((int)(188*scale),(int)(48*scale)),scale,ColorTranslator.FromHtml("#1D2231"));
                int partial=0;
                for(int py=0;py<Math.Min(shape.Height,(int)(16*scale));py++)
                    for(int px=0;px<Math.Min(shape.Width,(int)(16*scale));px++)
                    { int alpha=shape.GetPixel(px,py).A; if(alpha>0 && alpha<255) partial++; }
                Check(shape.GetPixel(0,0).A == 0 && partial>0,"Fractional-alpha rounded edges at "+(int)(96*scale)+" DPI");
                graphics.DrawImageUnscaled(shape,16,previewY);
                using var font=new Font("Segoe UI",10*scale);
                TextRenderer.DrawText(graphics,"Movies",font,new Rectangle(16,previewY,shape.Width,shape.Height),Color.White,TextFormatFlags.HorizontalCenter|TextFormatFlags.VerticalCenter);
                TextRenderer.DrawText(graphics,(int)(scale*100)+"%",SystemFonts.DefaultFont,new Point(shape.Width+40,previewY+16),Color.White);
                previewY+=shape.Height+14;
            }
            edgePreview.Save(Path.Combine(AppContext.BaseDirectory,"button-edges-dpi.png"));
        }
        var picker = Make("CategoryPicker"); picker.Location = new Point(230, 20); canvas.Controls.Add(picker);
        Call(picker, "SetCategories", new object[] { new[] { "News", "Sports" } });
        var grid = Make("ChannelGrid"); grid.SetBounds(224, 90, 880, 590); canvas.Controls.Add(grid);
        var items = Enumerable.Range(0, 1000).Select(i => new ChannelItem { Name = "Channel " + i, Group = i%2 == 0 ? "News" : "Sports" }).ToList();
        Call(grid, "SetItems", items);
        canvas.CreateControl(); grid.CreateControl(); canvas.PerformLayout();
        var bar = grid.GetType().GetField("scroll", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(grid)!;
        int Value() => (int)bar.GetType().GetProperty("Value")!.GetValue(bar)!;
        Call(grid, "OnMouseWheel", new HandledMouseEventArgs(MouseButtons.None, 0, 400, 200, -120));
        Check(Value() > 0, "Mouse wheel scrolls");
        Call(grid, "OnKeyDown", new KeyEventArgs(Keys.End)); int max = Value();
        Check(max > 10000, "End reaches bottom of long playlist");
        Call(grid, "OnKeyDown", new KeyEventArgs(Keys.PageUp)); Check(Value() < max, "Page Up scrolls");
        Call(grid, "OnKeyDown", new KeyEventArgs(Keys.Home)); Check(Value() == 0, "Home reaches start");
        var thumb = (Rectangle)bar.GetType().GetProperty("Thumb", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(bar)!;
        int x = thumb.X+thumb.Width/2, y = thumb.Y+thumb.Height/2;
        Call(bar, "OnMouseDown", new MouseEventArgs(MouseButtons.Left, 1, x, y, 0));
        Call(bar, "OnMouseMove", new MouseEventArgs(MouseButtons.Left, 0, x, y+120, 0));
        Check(Value() > 0, "Dragging thumb scrolls");
        Call(bar, "OnMouseUp", new MouseEventArgs(MouseButtons.Left, 1, x, y+120, 0));
        Call(grid, "OnKeyDown", new KeyEventArgs(Keys.Home));
        using var bitmap = new Bitmap(canvas.Width, canvas.Height);
        canvas.DrawToBitmap(bitmap, canvas.ClientRectangle);
        string preview = Path.Combine(AppContext.BaseDirectory, "rounded-controls.png"); bitmap.Save(preview);
        var posterItems = Enumerable.Range(0, 12).Select(i => new ChannelItem { Name = "Example Movie " + i, Kind = "Movies", Group = "Drama", Favorite = i == 1,
            ResumeSummary = i == 0 ? "Resume · 42:10 left" : i == 2 ? "Watched" : "", Progress = i == 0 ? 0.6 : 0 }).ToList();
        grid.GetType().GetProperty("PosterMode")!.SetValue(grid, true);
        Call(grid, "SetItems", posterItems);
        int RowHeight() => (int)grid.GetType().GetProperty("RowHeight", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(grid)!;
        Check(RowHeight() > 330, "Poster mode uses tall poster cards");
        using (var posterBitmap = new Bitmap(canvas.Width, canvas.Height))
        { canvas.DrawToBitmap(posterBitmap, canvas.ClientRectangle); posterBitmap.Save(Path.Combine(AppContext.BaseDirectory, "poster-grid.png")); }
        grid.GetType().GetProperty("PosterMode")!.SetValue(grid, false);
        Call(grid, "SetItems", items);
        Call(grid, "SetItems", new List<ChannelItem>());
        Check(Value() == 0 && !((Control)bar).Visible, "Empty result resets and hides scrollbar");
        using var seriesCanvas = new Panel { Size = new Size(1120, 700), BackColor = canvas.BackColor };
        var browser = Make("SeriesBrowser"); seriesCanvas.Controls.Add(browser); browser.Visible = true;
        seriesCanvas.CreateControl(); browser.CreateControl(); seriesCanvas.PerformLayout();
        var show = new ChannelItem { Name = "The Example", Kind = "Series" };
        for (int season = 1; season <= 3; season++)
            for (int episode = 1; episode <= 5; episode++)
                show.Episodes.Add(new ChannelItem { Name = $"The Example S{season:00}E{episode:00} - Episode title", SeriesTitle = "The Example", EpisodeTitle = "Episode title", SeasonNumber = season, EpisodeNumber = episode, Kind = "Series", Url = $"https://example.com/{season}/{episode}" });
        int plays = 0;
        ChannelItem? requestedEpisode = null;
        browser.GetType().GetEvent("PlayRequested")!.AddEventHandler(browser, (Action<ChannelItem>)(item => { plays++; requestedEpisode = item; }));
        Call(browser, "ShowSeries", show);
        Check(plays == 0, "Opening a show does not start playback");
        var table = (DataGridView)browser.GetType().GetField("table", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(browser)!;
        List<ChannelItem> EpisodeItems() => (List<ChannelItem>)browser.GetType().GetField("visibleEpisodes", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(browser)!;
        Check(EpisodeItems().Count == 15, "All episodes initially available");
        IEnumerable<Control> Descendants(Control root) => root.Controls.Cast<Control>().SelectMany(c => new[] { c }.Concat(Descendants(c)));
        var watch = Descendants(browser).Single(c => c.Text.StartsWith("▶  Watch"));
        Call(watch, "OnClick", EventArgs.Empty);
        Check(plays == 1, "Watch starts without requiring episode selection");
        Check(requestedEpisode?.SeasonNumber == 1 && requestedEpisode?.EpisodeNumber == 1, "Watch selects season one episode one");
        var savedHistory = new WatchHistory(Path.Combine(AppContext.BaseDirectory, "ui-history-"+Guid.NewGuid()+".json"));
        savedHistory.Save(show.Episodes[6], 60000, 1800000);
        browser.GetType().GetField("history", BindingFlags.NonPublic | BindingFlags.Instance)!.SetValue(browser, savedHistory);
        Call(browser, "RefreshProgress");
        long resumedAt = -1;
        browser.GetType().GetEvent("ResumeRequested")!.AddEventHandler(browser, (Action<ChannelItem,long>)((item, position) => { requestedEpisode = item; resumedAt = position; }));
        var resume = (Control)browser.GetType().GetField("resume", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(browser)!;
        Check(resume.Enabled, "Resume enabled for saved series");
        Call(resume, "OnClick", EventArgs.Empty);
        Check(requestedEpisode?.SeasonNumber == 2 && requestedEpisode?.EpisodeNumber == 2 && resumedAt == 60000, "Resume uses saved episode and offset");
        Call(browser, "ApplyMetadata", new SeriesMetadata
        {
            Name = "The Example", Premiered = "2013-01-01", Description = "A thoughtful ensemble drama following a group of friends as they rebuild their lives in a new city.",
            Facts = "Rating: 8.7 / 10\nGenres: Drama, Comedy\nLanguage: English\nStatus: Ended\nRuntime: 42 minutes\nNetwork: Example Network",
            Cast = "Example Actor as Alex\nAnother Actor as Morgan", Episodes = new() { new EpisodeMetadata { Season = 2, Number = 1, Name = "A New Beginning", Description = "The friends return to the city and discover that everything has changed.", Rating = "8.9", AirDate = "2014-01-01", Runtime = "42" } }
        });
        using (var overviewBitmap = new Bitmap(seriesCanvas.Width, seriesCanvas.Height))
        { seriesCanvas.DrawToBitmap(overviewBitmap, seriesCanvas.ClientRectangle); overviewBitmap.Save(Path.Combine(AppContext.BaseDirectory, "series-details.png")); }
        Call(Descendants(browser).Single(c => c.Text == "All episodes"), "OnClick", EventArgs.Empty);
        var seasonPicker = browser.GetType().GetField("seasons", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(browser)!;
        var seasonOptions = (ListBox)seasonPicker.GetType().GetField("options", BindingFlags.NonPublic | BindingFlags.Instance)!.GetValue(seasonPicker)!;
        seasonOptions.SelectedItem = "Season 2";
        Call(seasonOptions, "OnKeyDown", new KeyEventArgs(Keys.Enter));
        Check(EpisodeItems().Count == 5 && EpisodeItems().All(c => c.SeasonNumber == 2), "Season menu filters episode table");
        Check(table.Rows[0].Cells[3].Value?.ToString()?.Contains("everything has changed") == true, "Table shows episode description");
        table.CurrentCell = table.Rows[0].Cells[0];
        Call(table, "OnCellDoubleClick", new DataGridViewCellEventArgs(0, 0));
        Check(plays == 2, "Choosing an episode requests playback");
        using var seriesBitmap = new Bitmap(seriesCanvas.Width, seriesCanvas.Height);
        seriesCanvas.DrawToBitmap(seriesBitmap, seriesCanvas.ClientRectangle);
        string seriesPreview = Path.Combine(AppContext.BaseDirectory, "series-browser.png"); seriesBitmap.Save(seriesPreview);
        using (var settings = new SettingsForm(new AppSettings()))
        using (var settingsHost = new Panel { Size = settings.Size })
        using (var settingsBitmap = new Bitmap(settings.Width,settings.Height))
        {
            settings.TopLevel = false; settings.FormBorderStyle = FormBorderStyle.None;
            settingsHost.Controls.Add(settings); settings.Visible = true;
            settingsHost.CreateControl(); settings.CreateControl(); settingsHost.PerformLayout();
            var keyBoxes = Descendants(settings).OfType<TextBox>().Where(t => t.UseSystemPasswordChar).ToList();
            if (keyBoxes.Count != 2) throw new Exception($"Settings: expected masked OMDb and TMDb key boxes, found {keyBoxes.Count}");
            foreach (var box in keyBoxes) box.Text = "fixture-key-masked";
            settingsHost.DrawToBitmap(settingsBitmap,settingsHost.ClientRectangle);
            settingsBitmap.Save(Path.Combine(AppContext.BaseDirectory,"metadata-settings.png"));
            var sourcePicker = (CategoryPicker)settings.GetType().GetField("metadataSource",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(settings)!;
            Check(sourcePicker.SelectedCategory.StartsWith("TVmaze"),"Settings defaults to free no-key source");
            Check(new AppSettings().MetadataSource == "TVmaze","Default source persists in settings model");
            foreach (var field in keyBoxes) Check(field.Bounds.Height>0 && field.Visible,"Masked metadata key inputs (OMDb, TMDb) are present");
        }
        using (var omdb = new OmdbMetadataClient(Path.Combine(AppContext.BaseDirectory,"ui-omdb-"+Guid.NewGuid()),()=>"fixture-key",new UiOmdbHandler()))
        using (var metadataService = new SeriesMetadataClient(Path.Combine(AppContext.BaseDirectory,"ui-tvmaze-"+Guid.NewGuid())))
        {
            metadataService.UseOmdb(omdb); metadataService.PreferOmdb = true;
            Call(browser,"Configure",metadataService,savedHistory,null!);
            Call(browser,"ShowSeries",show);
            void PumpUntil(Func<bool> ready)
            {
                var deadline = DateTime.UtcNow.AddSeconds(5);
                while (!ready() && DateTime.UtcNow < deadline) { Application.DoEvents(); Thread.Sleep(5); }
                Check(ready(),"Async metadata reaches UI");
            }
            PumpUntil(() => ((SeriesMetadata?)browser.GetType().GetField("metadata",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(browser))?.Provider == "OMDb");
            var omdbInfo = (SeriesMetadata)browser.GetType().GetField("metadata",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(browser)!;
            Check(omdbInfo.Episodes.Count==0,"No episode requests on details page");
            Call(Descendants(browser).Single(c=>c.Text=="All episodes"),"OnClick",EventArgs.Empty);
            PumpUntil(() => !(bool)browser.GetType().GetField("loadingEpisodes",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(browser)!);
            Check(omdbInfo.Episodes.Count>0 && omdbInfo.Episodes.Count<show.Episodes.Count,"Only visible episode details loaded");
            Check(table.Rows[0].Cells[4].Value?.ToString()?.StartsWith("IMDb") == true,"Episode IMDb rating labeled");
            Check(table.Rows[0].Cells[7].Value?.ToString()=="Episode Actor","Episode cast displayed");
            using var omdbBitmap = new Bitmap(seriesCanvas.Width,seriesCanvas.Height);
            seriesCanvas.DrawToBitmap(omdbBitmap,seriesCanvas.ClientRectangle);
            omdbBitmap.Save(Path.Combine(AppContext.BaseDirectory,"omdb-episodes.png"));
        }
        using(var movieCanvas=new Panel { Size=new Size(1120,700),BackColor=canvas.BackColor })
        {
            var movieBrowser=new MovieBrowser(); movieCanvas.Controls.Add(movieBrowser); movieBrowser.Visible=true;
            movieCanvas.CreateControl(); movieBrowser.CreateControl(); movieCanvas.PerformLayout();
            var movie=new ChannelItem { Name="The Example (2020)",Kind="Movies",Url="https://example.com/movie" };
            int moviePlays=0, favoriteChanges=0;
            movieBrowser.PlayRequested+=item=> { Check(item.Url==movie.Url,"Movie Watch requests original stream"); moviePlays++; };
            movieBrowser.FavoriteRequested+=item=> { item.Favorite=!item.Favorite; favoriteChanges++; };
            using var movieClient=new OmdbMetadataClient(Path.Combine(AppContext.BaseDirectory,"ui-movie-"+Guid.NewGuid()),()=>"fixture-key",new UiOmdbHandler(movies:true));
            movieBrowser.Configure(movieClient); movieBrowser.ShowMovie(movie);
            var movieDeadline=DateTime.UtcNow.AddSeconds(5);
            var movieOverview=(TitleOverview)movieBrowser.GetType().GetField("overview",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(movieBrowser)!;
            var movieDescription=(Label)typeof(TitleOverview).GetField("description",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(movieOverview)!;
            while(movieDescription.Text.StartsWith("Loading") && DateTime.UtcNow<movieDeadline) { Application.DoEvents(); Thread.Sleep(5); }
            Check(!movieDescription.Text.StartsWith("Loading") && movieDescription.Text != "No description available.","Movie metadata loads through configured client");
            Check(moviePlays==0,"Opening movie details and loading metadata never autoplays");
            Call(movieBrowser,"ApplyMetadata",new MovieMetadata { Name="The Example",Year="2020",Description="A sweeping adventure following an unlikely group of travelers on their journey home.",Cast="Example Actor as Alex, Another Actor as Morgan",Facts="IMDb rating: 8.4 / 10\nGenres: Adventure, Drama\nRuntime: 125 min\nReleased: 02 May 2020\nDirector: Example Director\nCertificate: PG-13" });
            var favoriteButton=(ModernButton)movieBrowser.GetType().GetField("favorite",BindingFlags.NonPublic|BindingFlags.Instance)!.GetValue(movieBrowser)!;
            Call(favoriteButton,"OnClick",EventArgs.Empty);
            Check(movie.Favorite && favoriteButton.Active && favoriteChanges==1,"Movie details can add to Favorites without playback");
            using(var movieBitmap=new Bitmap(movieCanvas.Width,movieCanvas.Height))
            { movieCanvas.DrawToBitmap(movieBitmap,movieCanvas.ClientRectangle); movieBitmap.Save(Path.Combine(AppContext.BaseDirectory,"movie-details.png")); }
            Call(favoriteButton,"OnClick",EventArgs.Empty);
            Check(!movie.Favorite && !favoriteButton.Active,"Movie details can remove favorite");
            var watchButton=Descendants(movieBrowser).Single(c=>c.Text=="▶  Watch movie");
            Call(watchButton,"OnClick",EventArgs.Empty); Check(moviePlays==1,"Only Watch starts the movie");
        }
        using(var plain=ModernButton.RenderSurface(new Size(188,48),1,Color.FromArgb(29,34,49)))
        {
            bool unwantedStroke=false;
            for(int py=0;py<plain.Height;py++) for(int px=0;px<plain.Width;px++)
            { var color=plain.GetPixel(px,py); if(color.A==255 && (Math.Abs(color.R-29)>2 || Math.Abs(color.G-34)>2 || Math.Abs(color.B-49)>2)) unwantedStroke=true; }
            Check(!unwantedStroke,"Rounded surface contains no outline or accent-stripe colors");
        }
                // Category drop-down search: the first choice stays; the rest are filtered as you type.
        using (var searchPicker = new CategoryPicker())
        {
            searchPicker.SetChoices(new[] { "English", "Spanish", "French", "German", "Japanese", "Danish", "Polish", "Hindi", "Arabic", "Swahili" }, "All languages");
            var flags = BindingFlags.NonPublic | BindingFlags.Instance;
            var filterBox = (TextBox)typeof(CategoryPicker).GetField("filter", flags)!.GetValue(searchPicker)!;
            var list = (ListBox)typeof(CategoryPicker).GetField("options", flags)!.GetValue(searchPicker)!;
            filterBox.Text = "sh";
            Check(string.Join(",", list.Items.Cast<string>()) == "All languages,English,Spanish,Danish,Polish", "Search keeps the first choice and filters the rest: " + string.Join(",", list.Items.Cast<string>()));
            Check(list.SelectedIndex == 1, "First match is selected for Enter");
            filterBox.Text = "";
            Check(list.Items.Count == 11, "Clearing the search shows every choice");
            searchPicker.SelectChoice("Hindi"); Check(searchPicker.SelectedCategory == "Hindi", "Choice selectable by name");
        }        Console.WriteLine($"Passed {checks} control checks. Previews: {preview}; {seriesPreview}");
    }
}

internal sealed class UiOmdbHandler(bool movies = false) : HttpMessageHandler
{
    protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request,CancellationToken token)
    {
        string query=request.RequestUri!.Query;
        int season=int.TryParse(System.Text.RegularExpressions.Regex.Match(query,"Season=(\\d+)").Groups[1].Value,out var s)?s:1;
        int episode=int.TryParse(System.Text.RegularExpressions.Regex.Match(query,"Episode=(\\d+)").Groups[1].Value,out var e)?e:1;
        var show=new { Title="The Example",Year=movies ? "2020" : "2013",imdbID="tt1234567",Type=movies ? "movie" : "series",Plot="Series plot",Actors="Show Actor",imdbRating="8.9",Response="True" };
        string json=query.Contains("s=")?System.Text.Json.JsonSerializer.Serialize(new { Search=new[]{show},Response="True" }):query.Contains("Season=")?System.Text.Json.JsonSerializer.Serialize(new { Title="Episode "+episode,Season=season.ToString(),Episode=episode.ToString(),seriesID="tt1234567",imdbID="tt7654321",Type="episode",Plot="Full episode plot from OMDb.",Actors="Episode Actor",Runtime="43 min",Released="12 Nov 2013",imdbRating="9.1",Response="True" }):System.Text.Json.JsonSerializer.Serialize(show);
        return Task.FromResult(new HttpResponseMessage(System.Net.HttpStatusCode.OK){Content=new StringContent(json)});
    }
}
