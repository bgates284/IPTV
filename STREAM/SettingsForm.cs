namespace STREAM;

public sealed class SettingsForm : Form
{
    private readonly ListBox playlists = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Surface, ForeColor = Theme.Text, IntegralHeight = false };
    private readonly TextBox address = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, PlaceholderText = "https://example.com/playlist.m3u" };
    private readonly TextBox metadataKey = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, UseSystemPasswordChar = true, PlaceholderText = "Optional OMDb API key" };
    private readonly TextBox tmdbKey = new() { Dock = DockStyle.Fill, BorderStyle = BorderStyle.None, BackColor = Theme.Input, ForeColor = Theme.Text, UseSystemPasswordChar = true, PlaceholderText = "Optional TMDb API key or read access token" };
    private readonly CategoryPicker metadataSource = new() { Width = 390 };
    public AppSettings UpdatedSettings { get; }
    public SettingsForm(AppSettings settings, Action? saveTheme = null)
    {
        UpdatedSettings = new AppSettings { Playlists = new(settings.Playlists), LastSelectedIndex = settings.LastSelectedIndex, LoadAllPlaylists = settings.LoadAllPlaylists, ThemeName = settings.ThemeName, CustomThemes = settings.CustomThemes, Favorites = new(settings.Favorites, StringComparer.Ordinal), MetadataSource = settings.MetadataSource,
            WindowBounds = settings.WindowBounds, WindowMaximized = settings.WindowMaximized, LiveLanguage = settings.LiveLanguage, RadioVisuals = settings.RadioVisuals, MovieSort = settings.MovieSort,
            AudioTrack = settings.AudioTrack, SubtitleTrack = settings.SubtitleTrack };
        Text = "Playlists & metadata"; ClientSize = new Size(700, 888); MinimumSize = Size; MaximumSize = Size;
        BackColor = Theme.Background; ForeColor = Theme.Text; Font = new Font("Segoe UI", 11);
        StartPosition = FormStartPosition.CenterParent; FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = MinimizeBox = false;
        Padding = new Padding(26);
        var title = new Label { UseMnemonic = false, Text = "Playlists & metadata", Dock = DockStyle.Top, Height = 54, Font = new Font("Segoe UI", 22, FontStyle.Bold) };
        var help = new Label { Text = "Select the playlist to load first. Changes apply when you save.", Dock = DockStyle.Top, Height = 40, ForeColor = Theme.Muted };
        metadataKey.Text = MetadataApiKeyStore.Read();
        tmdbKey.Text = MetadataApiKeyStore.Read("TMDb");
        var metadataPanel = new BufferedPanel { Dock = DockStyle.Bottom, Height = 374, Padding = new Padding(12, 12, 12, 4), BackColor = Theme.Surface };
        var metadataLabel = new Label { Text = "Optional free OMDb key · IMDb ratings", Dock = DockStyle.Top, Height = 28, ForeColor = Theme.Muted };
        var getKey = new LinkLabel { Text = "Get a free OMDb key · App limit: 900 requests/day", Dock = DockStyle.Bottom, Height = 30, LinkColor = Theme.Accent };
        getKey.LinkClicked += (_, _) => System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://www.omdbapi.com/apikey.aspx") { UseShellExecute = true });
        var keyBox = new RoundedInputPanel { Dock = DockStyle.Top }; keyBox.Controls.Add(metadataKey);
        var sourceTitle = new Label { Text = "Free metadata sources", Dock = DockStyle.Top, Height = 28, ForeColor = Theme.Text };
        var sourceRow = new BufferedPanel { Dock = DockStyle.Top, Height = 48 };
        metadataSource.SetChoices(new[] { "OMDb · Free key · IMDb ratings" }, "TVmaze · Free · No key needed");
        metadataSource.SelectChoice(settings.MetadataSource == "OMDb" ? "OMDb · Free key · IMDb ratings" : "TVmaze · Free · No key needed");
        sourceRow.Controls.Add(metadataSource);
        var freeNote = new Label { Text = "TVmaze works immediately. OMDb and TMDb are optional. No AWS subscription needed.\nMetadata and cast photos: TVmaze (CC BY-SA) · OMDb (CC BY-NC 4.0).\nBanners use the TMDB API but STREAM is not endorsed or certified by TMDB.", Dock = DockStyle.Top, Height = 76, ForeColor = Theme.Muted };
        // TMDb: wide backdrop images for the banner on movie pages (series get theirs from TVmaze without a key).
        var tmdbBox = new RoundedInputPanel { Dock = DockStyle.Top }; tmdbBox.Controls.Add(tmdbKey);
        var tmdbLabel = new Label { Text = "Optional free TMDb key · banner images for movies", Dock = DockStyle.Top, Height = 28, ForeColor = Theme.Muted, Padding = new Padding(0, 6, 0, 0) };
        var getTmdb = new LinkLabel { Text = "Get a free TMDb key (API key or read access token)", Dock = DockStyle.Bottom, Height = 30, LinkColor = Theme.Accent };
        getTmdb.LinkClicked += (_, _) => System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo("https://www.themoviedb.org/settings/api") { UseShellExecute = true });
        metadataPanel.Controls.Add(tmdbBox); metadataPanel.Controls.Add(tmdbLabel); metadataPanel.Controls.Add(getTmdb);
        metadataPanel.Controls.Add(keyBox); metadataPanel.Controls.Add(metadataLabel); metadataPanel.Controls.Add(freeNote); metadataPanel.Controls.Add(sourceRow); metadataPanel.Controls.Add(sourceTitle); metadataPanel.Controls.Add(getKey);
        var entry = new BufferedPanel { Dock = DockStyle.Bottom, Height = 82 };
        var addressBox = new RoundedInputPanel { Dock = DockStyle.Bottom };
        addressBox.Controls.Add(address);
        entry.Controls.Add(addressBox);
        entry.Controls.Add(new Label { Text = "Add playlist URL", ForeColor = Theme.Muted, Dock = DockStyle.Top, Height = 28 });
        var actions = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 62, Padding = new Padding(0, 10, 0, 0) };
        var add = new ModernButton { Text = "+ Add URL", Width = 140 };
        add.Click += (_, _) =>
        {
            if (!Uri.TryCreate(address.Text.Trim(), UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            { MessageBox.Show(this, "Enter a valid HTTP or HTTPS playlist URL.", "Check playlist address"); return; }
            if (!playlists.Items.Contains(address.Text.Trim())) playlists.Items.Add(address.Text.Trim());
            playlists.SelectedItem = address.Text.Trim(); address.Clear();
        };
        var remove = new ModernButton { Text = "Remove", Width = 120 };
        remove.Click += (_, _) => { int i = playlists.SelectedIndex; if (i >= 0) { playlists.Items.RemoveAt(i); if (playlists.Items.Count > 0) playlists.SelectedIndex = Math.Min(i, playlists.Items.Count-1); } };
        var loadAll = new CheckBox { Text = "Then also load my other playlists", Checked = settings.LoadAllPlaylists, AutoSize = true, ForeColor = Theme.Muted, Margin = new Padding(18, 10, 0, 0) };
        actions.Controls.Add(add); actions.Controls.Add(remove); actions.Controls.Add(loadAll);
        var footer = new FlowLayoutPanel { Dock = DockStyle.Bottom, Height = 54, FlowDirection = FlowDirection.RightToLeft };
        var save = new ModernButton { Text = "Save & load", Active = true, Width = 140 };
        save.Click += (_, _) => {
            try { MetadataApiKeyStore.Save(metadataKey.Text); MetadataApiKeyStore.Save(tmdbKey.Text, "TMDb"); }
            catch (System.ComponentModel.Win32Exception) { MessageBox.Show(this, "Could not save the API key to Windows Credential Manager. Settings were not applied.", "Metadata settings"); return; }
            UpdatedSettings.MetadataSource = metadataSource.SelectedCategory.StartsWith("OMDb", StringComparison.Ordinal) ? "OMDb" : "TVmaze";
            UpdatedSettings.Playlists = playlists.Items.Cast<string>().ToList(); UpdatedSettings.LastSelectedIndex = Math.Max(0, playlists.SelectedIndex); UpdatedSettings.LoadAllPlaylists = loadAll.Checked; UpdatedSettings.ThemeName = settings.ThemeName; UpdatedSettings.CustomThemes = settings.CustomThemes; DialogResult = DialogResult.OK; };
        var cancel = new ModernButton { Text = "Cancel", Width = 100, DialogResult = DialogResult.Cancel };
        var themes = new ModernButton { Text = "◐  Themes…", Width = 140, Margin = new Padding(3, 3, 120, 3) };
        themes.Click += (_, _) => { using var dialog = new ThemesForm(settings, saveTheme ?? (() => { })); dialog.ShowDialog(this); };
        footer.Controls.Add(save); footer.Controls.Add(cancel); footer.Controls.Add(themes);
        Controls.Add(playlists); Controls.Add(help); Controls.Add(title); Controls.Add(entry); Controls.Add(actions); Controls.Add(metadataPanel); Controls.Add(footer);
        foreach (string url in settings.Playlists) playlists.Items.Add(url);
        if (playlists.Items.Count > 0) playlists.SelectedIndex = Math.Clamp(settings.LastSelectedIndex, 0, playlists.Items.Count-1);
        CancelButton = cancel;
    }
}
