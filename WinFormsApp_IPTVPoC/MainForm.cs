using System;
using System.Collections.Generic;
using System.Drawing;
using System.Linq;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;

using LibVLCSharp.Shared;
using LibVLCSharp.WinForms;


namespace WinFormsApp_IPTVPoC
{
    public class MainForm : Form
    {
        #region UI Controls

        private Panel overlayPanel;
        private Panel sidePanel;

        private TextBox txtSearch;
        private ListBox lstCategories;
        private ListView lstChannels;

        private VideoView videoView;

        private Label lblNowPlaying;

        private Button btnSettings;
        private Button btnFullscreen;
        private Button btnClose;

        private bool keepOverlayOpen = false;

        private System.Windows.Forms.Timer overlayTimer;

        #endregion


        #region VLC

        private LibVLC _libVLC;
        private MediaPlayer _mediaPlayer;

        #endregion


        #region Data

        private List<ChannelItem> allChannels = new();

        private AppSettings _appSettings;

        private bool overlayVisible = true;

        #endregion


        #region Dragging

        private bool dragging;
        private Point dragOffset;

        #endregion


        public MainForm()
        {
            Text = "IPTV Player";

            FormBorderStyle = FormBorderStyle.None;
            WindowState = FormWindowState.Normal;

            MinimumSize = new Size(1100, 650);

            StartPosition = FormStartPosition.CenterScreen;

            BackColor = Color.FromArgb(18, 18, 18);

            KeyPreview = true;


            KeyDown += MainForm_KeyDown;

            MouseClick += MainForm_MouseClick;



            BuildUI();



            //
            // VLC initialization
            //

            Core.Initialize();

            _libVLC = new LibVLC();

            _mediaPlayer = new MediaPlayer(_libVLC);

            videoView.MediaPlayer = _mediaPlayer;


            LoadAppSettings();


            overlayTimer = new System.Windows.Forms.Timer
            {
                Interval = 3500
            };


            overlayTimer.Tick += (s, e) =>
            {
                if (!keepOverlayOpen)
                {
                    HideOverlay();
                }
            };


            ShowOverlay();
        }


        private void BuildUI()
        {

            SuspendLayout();

            //
            // VIDEO BACKGROUND
            //

            videoView = new VideoView
            {
                Dock = DockStyle.Fill,

                BackColor = Color.Black
            };

            videoView.MouseClick += MainForm_MouseClick;

            Controls.Add(videoView);

            //
            // TOP OVERLAY BAR
            //

            overlayPanel = new Panel
            {
                Dock = DockStyle.Top,

                Height = 55,

                BackColor = Color.FromArgb(220, 25, 25, 25)
            };


            overlayPanel.MouseDown += OverlayPanel_MouseDown;
            overlayPanel.MouseMove += OverlayPanel_MouseMove;
            overlayPanel.MouseUp += OverlayPanel_MouseUp;


            Controls.Add(overlayPanel);

            //
            // APP TITLE
            //

            var title = new Label
            {
                Text = "IPTV Player",

                ForeColor = Color.White,

                Font = new Font("Segoe UI",16,FontStyle.Bold),

                AutoSize = true,

                Location = new Point(20, 15)
            };


            overlayPanel.Controls.Add(title);



            //
            // SEARCH BOX
            //

            txtSearch = new TextBox
            {
                Width = 280,

                Height = 32,

                Location = new Point(220, 12),

                Font = new Font("Segoe UI",11),

                BackColor = Color.FromArgb(45, 45, 45),

                ForeColor = Color.White,

                BorderStyle = BorderStyle.FixedSingle,

                PlaceholderText = "Search channels..."
            };


            txtSearch.TextChanged += TxtSearch_TextChanged;


            overlayPanel.Controls.Add(txtSearch);

            txtSearch.Enter += Navigation_Enter;
            txtSearch.Leave += Navigation_Leave;
            txtSearch.MouseEnter += Navigation_MouseEnter;
            txtSearch.MouseLeave += Navigation_MouseLeave;

            //
            // BUTTONS
            //

            btnSettings = CreateButton("⚙", BtnSettings_Click);

            btnSettings.Location = new Point(720, 12);

            btnFullscreen = CreateButton("⛶", BtnFullscreen_Click);

            btnFullscreen.Location = new Point(770, 12);

            btnClose = CreateButton("X",BtnClose_Click);

            btnClose.Location = new Point(820, 12);



            overlayPanel.Controls.Add(btnSettings);
            overlayPanel.Controls.Add(btnFullscreen);
            overlayPanel.Controls.Add(btnClose);





            //
            // LEFT NAVIGATION PANEL
            //

            sidePanel = new Panel
            {
                Width = 300,

                Dock = DockStyle.Left,

                BackColor = Color.FromArgb(30, 30, 30)
            };


            Controls.Add(sidePanel);



            //
            // CATEGORY LIST
            //

            lstCategories = new ListBox
            {
                Dock = DockStyle.Top,

                Height = 180,

                BackColor = Color.FromArgb(30, 30, 30),

                ForeColor = Color.White,

                BorderStyle = BorderStyle.None,

                Font = new Font("Segoe UI",11)
            };


            lstCategories.SelectedIndexChanged +=
                LstCategories_SelectedIndexChanged;


            sidePanel.Controls.Add(lstCategories);

            lstCategories.Enter += Navigation_Enter;
            lstCategories.Leave += Navigation_Leave;
            lstCategories.MouseEnter += Navigation_MouseEnter;
            lstCategories.MouseLeave += Navigation_MouseLeave;

            //
            // CHANNEL LIST
            //

            lstChannels = new ListView
            {
                Dock = DockStyle.Fill,

                View = View.List,

                BackColor = Color.FromArgb(20, 20, 20),

                ForeColor = Color.White,

                BorderStyle = BorderStyle.None,

                Font = new Font("Segoe UI", 11),

                FullRowSelect = true,

                Padding = new Padding(0, 10, 0, 0)
            };

            lstChannels.DoubleClick +=
                LstChannels_DoubleClick;

            var channelPanel = new Panel
            {
                Dock = DockStyle.Fill,
                Padding = new Padding(0,15,0,0),
                BackColor = Color.FromArgb(20, 20, 20)
            };

            channelPanel.Controls.Add(lstChannels);

            sidePanel.Controls.Add(channelPanel);

            lstChannels.Enter += Navigation_Enter;
            lstChannels.Leave += Navigation_Leave;
            lstChannels.MouseEnter += Navigation_MouseEnter;
            lstChannels.MouseLeave += Navigation_MouseLeave;

            //
            // NOW PLAYING
            //

            lblNowPlaying = new Label
            {
                Dock = DockStyle.Bottom,

                Height = 35,

                Text = "Now Playing: None",

                TextAlign = ContentAlignment.MiddleCenter,

                ForeColor = Color.White,

                BackColor = Color.FromArgb(40, 40, 40),

                Font = new Font("Segoe UI",10,FontStyle.Bold)
            };


            Controls.Add(lblNowPlaying);

            lblNowPlaying.BringToFront();

            overlayPanel.BringToFront();

            sidePanel.BringToFront();

            ResumeLayout();
        }

        private string GetRootCategory(string group)
        {
            if (string.IsNullOrWhiteSpace(group))
                return "Other";

            char[] separators = {';',':','|','/','>'};

            var root = group.Split(separators,StringSplitOptions.RemoveEmptyEntries).First().Trim();

            return root.ToUpperInvariant() switch
            {
                "SPORTS" => "Sports",
                "NEWS" => "News",
                "MOVIES" => "Movies",
                "KIDS" => "Kids",
                _ =>
                    char.ToUpper(root[0]) + root.Substring(1).ToLower()
            };
        }

        #region Channel Data Model

        public class ChannelItem
        {
            public string Name { get; set; }

            public string Group { get; set; }

            public string Url { get; set; }


            public override string ToString()
            {
                return Name;
            }
        }

        #endregion


        #region Channel Loading


        private async Task LoadPlaylistAndPopulateAsync(string playlistUrl)
        {
            try
            {
                using var http = new HttpClient();

                var data = await http.GetStringAsync(playlistUrl);

                allChannels.Clear();

                var lines =
                    data.Split(
                        new[] { '\r', '\n' },
                        StringSplitOptions.RemoveEmptyEntries);

                for (int i = 0; i < lines.Length; i++)
                {

                    string line =
                        lines[i].Trim();

                    if (!line.StartsWith("#EXTINF:",
                        StringComparison.OrdinalIgnoreCase))
                        continue;

                    string group = "Other";

                    var groupMatch =
                        Regex.Match(
                            line,
                            @"group-title\s*=\s*""([^""]+)""",
                            RegexOptions.IgnoreCase);

                    if (groupMatch.Success)
                    {
                        group =
                            GetRootCategory(
                                groupMatch.Groups[1]
                                .Value);
                    }

                    string name =
                        "Unknown Channel";

                    if (line.Contains(","))
                    {
                        name =
                            line.Substring(
                                line.LastIndexOf(',') + 1)
                            .Trim();
                    }



                    if (i + 1 < lines.Length)
                    {

                        string url =
                            lines[i + 1].Trim();



                        if (url.StartsWith("http",
                            StringComparison.OrdinalIgnoreCase))
                        {

                            allChannels.Add(
                                new ChannelItem
                                {
                                    Name = name,

                                    Group = group,

                                    Url = url
                                });
                        }
                    }
                }

                BeginInvoke(new Action(() =>
                {
                    PopulateCategories();

                    PopulateChannels(allChannels);
                }));


            }
            catch (Exception ex)
            {

                MessageBox.Show(
                    $"Failed loading playlist:\n\n{ex.Message}",
                    "Playlist Error",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);

            }
        }

        #endregion

        #region Category / Channel Population

        private void PopulateCategories()
        {

            lstCategories.Items.Clear();


            var groups =
                allChannels
                .Select(x => x.Group)
                .Distinct()
                .OrderBy(x => x);



            foreach (var group in groups)
            {
                lstCategories.Items.Add(group);
            }


            lstCategories.Items.Insert(
                0,
                "All Channels");


        }


        private void PopulateChannels(
            IEnumerable<ChannelItem> channels)
        {

            lstChannels.BeginUpdate();

            lstChannels.Items.Clear();

            foreach (var channel in channels)
            {

                var item =
                    new ListViewItem(channel.Name)
                    {
                        Tag = channel
                    };


                lstChannels.Items.Add(item);

            }

            lstChannels.EndUpdate();

        }

        #endregion


        #region Search



        private void TxtSearch_TextChanged(
            object sender,
            EventArgs e)
        {
            keepOverlayOpen = true;


            string search =
                NormalizeSearch(txtSearch.Text);



            IEnumerable<ChannelItem> results;



            if (string.IsNullOrWhiteSpace(search))
            {
                results = allChannels;
            }
            else
            {
                results =
                    allChannels.Where(c =>
                        NormalizeSearch(c.Name)
                        .Contains(search));
            }



            PopulateChannels(results);
        }

        private string NormalizeSearch(string input)
        {
            if (string.IsNullOrWhiteSpace(input))
                return string.Empty;


            return Regex.Replace(
                    input.ToLowerInvariant(),
                    @"[^a-z0-9]",
                    "");
        }

        #endregion

        #region Category Selection

        private void LstCategories_SelectedIndexChanged(
            object sender,
            EventArgs e)
        {

            if (lstCategories.SelectedItem == null)
                return;



            string category =
                lstCategories.SelectedItem.ToString();



            if (category == "All Channels")
            {

                PopulateChannels(allChannels);

                return;

            }

            var filtered =
                allChannels
                .Where(c =>
                    c.Group.Equals(
                        category,
                        StringComparison.OrdinalIgnoreCase));

            PopulateChannels(filtered);

        }

        private void Navigation_Enter(object sender, EventArgs e)
        {
            keepOverlayOpen = true;
            ShowOverlay();
        }


        private void Navigation_Leave(object sender, EventArgs e)
        {
            keepOverlayOpen = false;

            RestartOverlayTimer();
        }


        private void Navigation_MouseEnter(object sender, EventArgs e)
        {
            keepOverlayOpen = true;
            ShowOverlay();
        }


        private void Navigation_MouseLeave(object sender, EventArgs e)
        {
            keepOverlayOpen = false;

            RestartOverlayTimer();
        }

        #endregion

        #region Channel Selection

        private void LstChannels_DoubleClick(
            object sender,
            EventArgs e)
        {

            if (lstChannels.SelectedItems.Count == 0)
                return;

            var item =
                lstChannels.SelectedItems[0];

            if (item.Tag is ChannelItem channel)
            {

                PlayChannel(channel);


            }

        }


        private void PlayChannel(
            ChannelItem channel)
        {

            if (_mediaPlayer.IsPlaying)
            {
                _mediaPlayer.Stop();
            }


            using var media =
                new Media(
                    _libVLC,
                    channel.Url,
                    FromType.FromLocation);

            _mediaPlayer.Play(media);

            lblNowPlaying.Text =
                $"Now Playing: {channel.Name}";

        }

        #endregion


        private Button CreateButton(
            string text,
            EventHandler handler)
        {

            var button = new Button
            {
                Text = text,

                Width = 40,

                Height = 32,

                FlatStyle = FlatStyle.Flat,

                BackColor =
                    Color.FromArgb(55, 55, 55),

                ForeColor =
                    Color.White,

                Font =
                    new Font(
                        "Segoe UI",
                        12)
            };


            button.FlatAppearance.BorderSize = 0;


            button.Click += handler;


            return button;
        }


        #region Overlay Controls


        private void MainForm_MouseClick(
            object sender,
            MouseEventArgs e)
        {
            ToggleOverlay();
        }


        private void MainForm_KeyDown(
            object sender,
            KeyEventArgs e)
        {

            switch (e.KeyCode)
            {

                case Keys.Space:

                    ToggleOverlay();

                    e.Handled = true;

                    break;



                case Keys.F:

                    ToggleFullscreen();

                    break;



                case Keys.Escape:

                    if (WindowState == FormWindowState.Maximized)
                    {
                        ToggleFullscreen();
                    }

                    break;



                case Keys.Up:

                    MoveChannelSelection(-1);

                    break;



                case Keys.Down:

                    MoveChannelSelection(1);

                    break;



                case Keys.Enter:

                    PlaySelectedChannel();

                    break;



                case Keys.Back:

                    txtSearch.Clear();

                    break;
            }

        }


        private void ToggleOverlay()
        {

            if (overlayVisible)
                HideOverlay();

            else
                ShowOverlay();

        }



        private void ShowOverlay()
        {
            overlayVisible = true;

            overlayPanel.Visible = true;

            sidePanel.Visible = true;


            RestartOverlayTimer();
        }

        private void RestartOverlayTimer()
        {
            overlayTimer.Stop();

            if (!keepOverlayOpen)
            {
                overlayTimer.Start();
            }
        }

        private void HideOverlay()
        {

            overlayVisible = false;

            overlayPanel.Visible = false;

            sidePanel.Visible = false;

            overlayTimer.Stop();

        }

        #endregion

        #region Keyboard Navigation


        private void MoveChannelSelection(
            int direction)
        {

            if (lstChannels.Items.Count == 0)
                return;

            int index =
                lstChannels.SelectedIndices.Count > 0
                ?
                lstChannels.SelectedIndices[0]
                :
                0;

            index += direction;

            if (index < 0)
                index = 0;

            if (index >= lstChannels.Items.Count)
                index =
                    lstChannels.Items.Count - 1;



            lstChannels.Items[index]
                .Selected = true;



            lstChannels.Select();



        }

        private void PlaySelectedChannel()
        {

            if (lstChannels.SelectedItems.Count == 0)
                return;



            if (lstChannels.SelectedItems[0]
                .Tag is ChannelItem channel)
            {

                PlayChannel(channel);

            }

        }

        #endregion

        #region Fullscreen


        private bool fullscreen;



        private void ToggleFullscreen()
        {

            if (!fullscreen)
            {

                fullscreen = true;

                FormBorderStyle =
                    FormBorderStyle.None;

                WindowState =
                    FormWindowState.Maximized;

                btnFullscreen.Text = "❐";

            }
            else
            {

                fullscreen = false;


                FormBorderStyle =
                    FormBorderStyle.None;


                WindowState =
                    FormWindowState.Normal;


                btnFullscreen.Text = "⛶";

            }

        }


        private void BtnFullscreen_Click(
            object sender,
            EventArgs e)
        {

            ToggleFullscreen();

        }

        #endregion


        #region Window Dragging

        private void OverlayPanel_MouseDown(
            object sender,
            MouseEventArgs e)
        {

            if (e.Button == MouseButtons.Left)
            {

                dragging = true;

                dragOffset = e.Location;

            }

        }

        private void OverlayPanel_MouseMove(
            object sender,
            MouseEventArgs e)
        {

            if (!dragging)
                return;



            Point current =
                PointToScreen(e.Location);



            Location =
                new Point(
                    current.X - dragOffset.X,
                    current.Y - dragOffset.Y);

        }

        private void OverlayPanel_MouseUp(
            object sender,
            MouseEventArgs e)
        {

            dragging = false;

        }


        #endregion


        #region Buttons


        private void BtnClose_Click(
            object sender,
            EventArgs e)
        {

            Close();

        }

        private void BtnSettings_Click(
            object sender,
            EventArgs e)
        {

            using (var settings =
                new SettingsForm(_appSettings))
            {

                if (settings.ShowDialog()
                    == DialogResult.OK)
                {

                    _appSettings =
                        settings.UpdatedSettings;

                }

            }

        }

        #endregion


        #region Application Settings



        private void LoadAppSettings()
        {

            _appSettings =
                new AppSettings
                {

                    Playlists =
                    new List<string>
                    {
                "https://iptv-org.github.io/iptv/index.m3u"
                    },


                    LastSelectedIndex = 0

                };



            if (_appSettings.Playlists.Count > 0)
            {

                _ = LoadPlaylistAndPopulateAsync(
                    _appSettings.Playlists[0]);

            }

        }

        #endregion

    }


    public class AppSettings
    {
        public List<string> Playlists { get; set; }
            = new List<string>();

        public int LastSelectedIndex { get; set; }
            = -1;
    }
}