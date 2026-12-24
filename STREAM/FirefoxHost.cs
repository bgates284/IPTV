using System.Diagnostics;
using System.Runtime.InteropServices;
using Windows.Media.Control;

namespace STREAM;

// Runs YouTube in a private Firefox instance (its own profile, with uBlock Origin) and lays its window,
// frameless and without a taskbar button, exactly over a region of STREAM. Firefox cannot be embedded as a
// child window, and cross-process parent/owner windows share input queues (one app hanging can freeze the
// other), so the two stay separate top-level windows and STREAM keeps Firefox positioned and stacked above it.
internal sealed class FirefoxHost : IDisposable
{
    public const string HomeUrl = "https://www.youtube.com/";
    private const string UBlockId = "uBlock0@raymondhill.net";
    private const string UBlockUrl = "https://addons.mozilla.org/firefox/downloads/latest/ublock-origin/latest.xpi";
    private readonly string profileDir;
    private readonly HttpClient http = new() { Timeout = TimeSpan.FromSeconds(60) };
    private Process? launcher;
    private IntPtr window;
    private IntPtr styledWindow;
    private bool shown;
    private Rectangle target;
    private Task<bool>? starting;

    public FirefoxHost(string profileDir) { this.profileDir = profileDir; http.DefaultRequestHeaders.UserAgent.ParseAdd("STREAM-IPTV/1.0"); }
    public string Problem { get; private set; } = "";
    public bool IsRunning => window != IntPtr.Zero && IsWindow(window);

    /// <summary>Starts Firefox if needed and waits for its window; false (with <see cref="Problem"/>) on failure.</summary>
    public async Task<bool> EnsureStartedAsync()
    {
        if (IsRunning) return true;
        starting ??= StartAsync();
        try { return await starting; } finally { starting = null; }
    }

    private async Task<bool> StartAsync()
    {
        Problem = "";
        string? firefox = FindFirefox();
        if (firefox == null) { Problem = "Firefox isn't installed. Install it from mozilla.org/firefox, then open YouTube again."; return false; }
        try { await PrepareProfileAsync(); }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException) { Problem = "The YouTube browser profile couldn't be prepared."; return false; }
        window = IntPtr.Zero; styledWindow = IntPtr.Zero;
        try
        {
            var start = new ProcessStartInfo(firefox) { UseShellExecute = false };
            // A separate instance with its own profile; -wait-for-browser keeps the launcher alive so the
            // browser process (its child) can be identified and its window found.
            foreach (string arg in new[] { "-profile", profileDir, "-no-remote", "-wait-for-browser", HomeUrl }) start.ArgumentList.Add(arg);
            launcher?.Dispose(); launcher = Process.Start(start);
        }
        catch (Exception ex) when (ex is System.ComponentModel.Win32Exception or InvalidOperationException)
        { Problem = "Firefox could not be started."; return false; }
        if (launcher == null) { Problem = "Firefox could not be started."; return false; }
        for (int i = 0; i < 150 && window == IntPtr.Zero; i++)
        {
            await Task.Delay(200);
            window = FindWindow(launcher.Id);
            if (window == IntPtr.Zero && launcher.HasExited && i > 10) break;
        }
        if (window == IntPtr.Zero) { Problem = "Firefox started but its window didn't appear. If this profile is already open elsewhere, close it and try again."; return false; }
        Apply();
        return true;
    }

    // A dedicated profile: no toolbars or tabs (userChrome.css), YouTube as the home page, dark pages,
    // no first-run screens, and uBlock Origin placed in the profile so Firefox installs it on first start.
    private async Task PrepareProfileAsync()
    {
        Directory.CreateDirectory(Path.Combine(profileDir, "chrome"));
        Directory.CreateDirectory(Path.Combine(profileDir, "extensions"));
        string[] prefs =
        {
            "toolkit.legacyUserProfileCustomizations.stylesheets\", true",
            "extensions.autoDisableScopes\", 0", "extensions.enabledScopes\", 15",
            "browser.shell.checkDefaultBrowser\", false",
            "browser.startup.homepage\", \"" + HomeUrl + "\"", "browser.startup.page\", 1",
            "browser.startup.homepage_override.mstone\", \"ignore\"", "startup.homepage_welcome_url\", \"\"",
            "startup.homepage_welcome_url.additional\", \"\"", "browser.aboutwelcome.enabled\", false",
            "trailhead.firstrun.didSeeAboutWelcome\", true", "datareporting.policy.dataSubmissionPolicyBypassNotification\", true",
            "browser.tabs.warnOnClose\", false", "browser.warnOnQuit\", false", "browser.warnOnQuitShortcut\", false",
            "browser.sessionstore.resume_from_crash\", false", "browser.tabs.inTitlebar\", 0",
            "ui.key.menuAccessKeyFocuses\", false", "browser.toolbars.bookmarks.visibility\", \"never\"",
            "layout.css.prefers-color-scheme.content-override\", 0", "browser.theme.content-theme\", 0", "browser.theme.toolbar-theme\", 0",
            // Links that would open new windows or tabs open in place, since there is no tab strip.
            "browser.link.open_newwindow\", 1", "browser.link.open_newwindow.restriction\", 0",
            "browser.translations.automaticallyPopup\", false", "full-screen-api.warning.timeout\", 0",
            "browser.download.alwaysOpenPanel\", false",
            // Lets STREAM pause YouTube when you leave it, through Windows' media controls.
            "media.hardwaremediakeys.enabled\", true",
            // Firefox stops decoding video in a hidden window; resuming after a trip to another section would then
            // bring back the sound with a frozen picture. YouTube is paused while hidden, so this costs nothing.
            "media.suspend-bkgnd-video.enabled\", false"
        };
        await File.WriteAllTextAsync(Path.Combine(profileDir, "user.js"), string.Concat(prefs.Select(p => "user_pref(\"" + p + ");\n")));
        await File.WriteAllTextAsync(Path.Combine(profileDir, "chrome", "userChrome.css"),
            "@namespace url(\"http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul\");\n" +
            "#navigator-toolbox, #titlebar, #TabsToolbar, #nav-bar, #PersonalToolbar, #toolbar-menubar,\n" +
            "#sidebar-main, #sidebar-box, #sidebar-splitter { visibility: collapse !important; }\n" +
            ":root { background-color: #0F111A !important; }\n");
        string xpi = Path.Combine(profileDir, "extensions", UBlockId + ".xpi");
        if (File.Exists(xpi) || Directory.Exists(Path.Combine(profileDir, "extensions", UBlockId))) return;
        try
        {
            byte[] data = await http.GetByteArrayAsync(UBlockUrl);
            if (data.Length < 1024 || data[0] != (byte)'P' || data[1] != (byte)'K') throw new InvalidDataException();
            await File.WriteAllBytesAsync(xpi + ".part", data);
            File.Move(xpi + ".part", xpi, true);
        }
        catch (Exception ex) when (ex is HttpRequestException or TaskCanceledException or InvalidDataException or IOException or UnauthorizedAccessException)
        { Problem = "uBlock Origin couldn't be downloaded, so ads may appear. It will be retried next time."; }
    }

    // Pausing and resuming go through Windows' media controls (the play/pause that media keys use), which Firefox
    // supports. The session is matched to this window by the video's title, since an everyday Firefox playing
    // something else reports under the same app name.
    private GlobalSystemMediaTransportControlsSession? pausedSession;
    /// <summary>Pauses the video or music playing in this Firefox, if any, and remembers it for <see cref="ResumeMediaAsync"/>.</summary>
    public async Task PauseMediaAsync()
    {
        pausedSession = null;
        var session = await FindPlayingAsync();
        try { if (session != null && await session.TryPauseAsync()) pausedSession = session; }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException) { }
    }
    /// <summary>Whether a video is playing with sound in this Firefox (muted previews have no media controls).</summary>
    public async Task<bool> IsPlayingAsync() => await FindPlayingAsync() != null;
    private async Task<GlobalSystemMediaTransportControlsSession?> FindPlayingAsync()
    {
        if (!IsRunning) return null;
        var text = new System.Text.StringBuilder(512); GetWindowText(window, text, text.Capacity);
        string title = text.ToString();
        try
        {
            var manager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            var playing = new List<(GlobalSystemMediaTransportControlsSession Session, string Title)>();
            foreach (var session in manager.GetSessions())
            {
                if (session.GetPlaybackInfo()?.PlaybackStatus != GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing) continue;
                // STREAM's own Music player, which may be playing the very song whose video is open here.
                if ((session.SourceAppUserModelId ?? "").Contains("msedgewebview2", StringComparison.OrdinalIgnoreCase)) continue;
                var props = await session.TryGetMediaPropertiesAsync();
                playing.Add((session, props?.Title ?? ""));
            }
            // Firefox's ID in Windows depends on where it is installed, so the window's title (the video's) decides;
            // failing that, the only Firefox that is playing.
            static bool IsFirefox(GlobalSystemMediaTransportControlsSession s) => (s.SourceAppUserModelId ?? "") is var id && (id.Contains("firefox", StringComparison.OrdinalIgnoreCase) || id.Contains("308046B0AF4A39CB", StringComparison.OrdinalIgnoreCase));
            var firefoxes = playing.Where(p => IsFirefox(p.Session)).ToList();
            return playing.FirstOrDefault(p => p.Title.Length > 3 && title.Contains(p.Title, StringComparison.OrdinalIgnoreCase)).Session
                ?? (firefoxes.Count == 1 && title.Contains("YouTube", StringComparison.OrdinalIgnoreCase) ? firefoxes[0].Session : null);
        }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException) { return null; }
    }
    /// <summary>Plays again what <see cref="PauseMediaAsync"/> paused, if it is still paused.</summary>
    public async Task ResumeMediaAsync()
    {
        var session = pausedSession; pausedSession = null;
        if (session == null) return;
        try { if (session.GetPlaybackInfo()?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Paused) await session.TryPlayAsync(); }
        catch (Exception ex) when (ex is COMException or InvalidOperationException or UnauthorizedAccessException) { }
    }

    /// <summary>STREAM's main window, which Firefox must stay directly above.</summary>
    public IntPtr Anchor { get; set; }
    /// <summary>Shows Firefox over <paramref name="screenBounds"/> (physical pixels), above STREAM.</summary>
    public void Show(Rectangle screenBounds) { target = screenBounds; shown = true; Apply(); _ = SettleAsync(); }
    // Clicking STREAM's sidebar can leave Firefox stacked under STREAM a moment after it is shown (the click
    // finishes activating STREAM afterwards), which left only the message beneath it on view; check again shortly.
    private async Task SettleAsync()
    {
        foreach (int ms in new[] { 120, 400, 1000 }) { await Task.Delay(ms); if (shown && IsRunning && IsBelowAnchor()) Restack(); }
    }
    public void Hide()
    {
        shown = false;
        if (IsRunning && IsWindowVisible(window)) ShowWindow(window, SW_HIDE);
    }
    /// <summary>Keeps Firefox stacked just above STREAM after STREAM is activated (handing it the focus if that is the only way).</summary>
    public void Raise() { if (shown && IsRunning) _ = RaiseSoonAsync(); }
    // Activation is still settling (and a click may be in progress) when STREAM hears of it; wait a moment.
    private async Task RaiseSoonAsync() { await Task.Delay(150); if (shown && IsRunning && IsBelowAnchor()) Restack(); }
    // Puts Firefox directly above STREAM: under whatever is above STREAM, so it never jumps over other apps.
    private void Restack()
    {
        IntPtr above = Anchor == IntPtr.Zero ? IntPtr.Zero : GetWindow(Anchor, GW_HWNDPREV);
        if (above == window) return;
        // Above STREAM sits nothing, or only always-on-top windows (the taskbar, say): then simply go to the top.
        bool topmost = above != IntPtr.Zero && (GetWindowLongPtr(above, GWL_EXSTYLE).ToInt64() & WS_EX_TOPMOST) != 0;
        SetWindowPos(window, above == IntPtr.Zero || topmost ? HWND_TOP : above, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
        // Windows quietly refuses to raise another program's window above STREAM (the call "succeeds" and nothing
        // moves); it only lets it rise by taking the focus. STREAM may hand over the focus while it has it itself,
        // so when YouTube is on screen and still underneath, Firefox becomes the active window. Not while a mouse
        // button is down, so dragging STREAM's title bar or a click in progress is never interrupted.
        if (IsBelowAnchor() && GetForegroundWindow() == Anchor && Control.MouseButtons == MouseButtons.None)
            SetForegroundWindow(window);
    }
    private bool IsBelowAnchor()
    {
        if (Anchor == IntPtr.Zero) return false;
        IntPtr h = GetWindow(window, GW_HWNDPREV);
        for (int n = 0; h != IntPtr.Zero && n < 4000; n++, h = GetWindow(h, GW_HWNDPREV))
            if (h == Anchor) return true;
        return false;
    }

    /// <summary>Called periodically: returns false once Firefox has been closed; re-applies placement if Firefox moved itself.</summary>
    public bool Poll()
    {
        if (window == IntPtr.Zero) return false;
        if (!IsWindow(window))
        {
            // Firefox may replace its window (e.g. after a restart); look for a new one before giving up.
            window = launcher != null && !launcher.HasExited ? FindWindow(launcher.Id) : IntPtr.Zero;
            if (window == IntPtr.Zero) return false;
        }
        if (shown && GetWindowRect(window, out var r))
        {
            var current = Rectangle.FromLTRB(r.Left, r.Top, r.Right, r.Bottom);
            // A fullscreen video covers its monitor; leave it until Firefox restores itself.
            bool fullscreen = current == Screen.FromHandle(window).Bounds;
            if (!fullscreen && current != target) Apply();
            else if (!fullscreen && IsBelowAnchor()) Restack();
        }
        return true;
    }

    private void Apply()
    {
        if (!IsRunning) return;
        if (!shown) { if (IsWindowVisible(window)) ShowWindow(window, SW_HIDE); return; }
        if (IsZoomed(window) || IsIconic(window)) ShowWindow(window, SW_SHOWNOACTIVATE);
        uint flags = SWP_NOACTIVATE | SWP_SHOWWINDOW;
        if (styledWindow != window)
        {
            // Frameless, and a tool window so it has no taskbar button or Alt+Tab entry of its own.
            // Style changes that affect the taskbar only apply while the window is hidden.
            ShowWindow(window, SW_HIDE);
            long style = GetWindowLongPtr(window, GWL_STYLE).ToInt64() & ~(WS_CAPTION | WS_THICKFRAME | WS_SYSMENU | WS_MINIMIZEBOX | WS_MAXIMIZEBOX);
            SetWindowLongPtr(window, GWL_STYLE, new IntPtr(style | WS_POPUP));
            long ex = (GetWindowLongPtr(window, GWL_EXSTYLE).ToInt64() & ~WS_EX_APPWINDOW) | WS_EX_TOOLWINDOW;
            SetWindowLongPtr(window, GWL_EXSTYLE, new IntPtr(ex));
            styledWindow = window; flags |= SWP_FRAMECHANGED;
        }
        SetWindowPos(window, HWND_TOP, target.X, target.Y, Math.Max(1, target.Width), Math.Max(1, target.Height), flags);
        if (IsBelowAnchor()) Restack();
    }

    // The browser's main window: a visible, unowned Firefox top-level window belonging to the launcher or its
    // descendants (the browser and content processes); the largest if there are several.
    private static IntPtr FindWindow(int launcherId)
    {
        var processes = ProcessTree(launcherId);
        IntPtr best = IntPtr.Zero; long bestArea = 0;
        EnumWindows((hwnd, _) =>
        {
            GetWindowThreadProcessId(hwnd, out uint pid);
            if (!processes.Contains(pid) || GetWindow(hwnd, GW_OWNER) != IntPtr.Zero) return true;
            var name = new System.Text.StringBuilder(64); GetClassName(hwnd, name, name.Capacity);
            if (name.ToString() != "MozillaWindowClass" || !GetWindowRect(hwnd, out var r)) return true;
            long area = (long)(r.Right - r.Left) * (r.Bottom - r.Top);
            if (IsWindowVisible(hwnd) && area > bestArea) { best = hwnd; bestArea = area; }
            return true;
        }, IntPtr.Zero);
        return best;
    }
    private static HashSet<uint> ProcessTree(int rootId)
    {
        var parents = new List<(uint Id, uint Parent)>();
        IntPtr snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if (snapshot == new IntPtr(-1)) return new() { (uint)rootId };
        try
        {
            var entry = new PROCESSENTRY32 { dwSize = (uint)Marshal.SizeOf<PROCESSENTRY32>() };
            if (Process32First(snapshot, ref entry))
                do parents.Add((entry.th32ProcessID, entry.th32ParentProcessID)); while (Process32Next(snapshot, ref entry));
        }
        finally { CloseHandle(snapshot); }
        var tree = new HashSet<uint> { (uint)rootId };
        for (bool added = true; added;)
        {
            added = false;
            foreach (var (id, parent) in parents) if (tree.Contains(parent) && tree.Add(id)) added = true;
        }
        return tree;
    }

    internal static string? FindFirefox()
    {
        foreach (var root in new[] { Microsoft.Win32.Registry.CurrentUser, Microsoft.Win32.Registry.LocalMachine })
        {
            using var key = root.OpenSubKey(@"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\firefox.exe");
            if (key?.GetValue(null) is string path && File.Exists(path.Trim('"'))) return path.Trim('"');
        }
        return new[] { Environment.SpecialFolder.ProgramFiles, Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.LocalApplicationData }
            .Select(folder => Path.Combine(Environment.GetFolderPath(folder), "Mozilla Firefox", "firefox.exe")).FirstOrDefault(File.Exists);
    }

    /// <summary>Closes Firefox normally (it saves its session and sign-in) when STREAM exits.</summary>
    public void Dispose()
    {
        if (IsRunning) PostMessage(window, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        launcher?.Dispose(); http.Dispose();
    }

    private const int GWL_STYLE = -16, GWL_EXSTYLE = -20, SW_HIDE = 0, SW_SHOWNOACTIVATE = 4, WM_CLOSE = 0x0010;
    private const uint GW_OWNER = 4, GW_HWNDPREV = 3, TH32CS_SNAPPROCESS = 0x2;
    private const long WS_CAPTION = 0x00C00000, WS_THICKFRAME = 0x00040000, WS_SYSMENU = 0x00080000, WS_MINIMIZEBOX = 0x00020000, WS_MAXIMIZEBOX = 0x00010000, WS_POPUP = 0x80000000;
    private const long WS_EX_APPWINDOW = 0x00040000, WS_EX_TOOLWINDOW = 0x00000080, WS_EX_TOPMOST = 0x00000008;
    private const uint SWP_NOSIZE = 0x1, SWP_NOMOVE = 0x2, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20, SWP_SHOWWINDOW = 0x40;
    private static readonly IntPtr HWND_TOP = IntPtr.Zero;
    [StructLayout(LayoutKind.Sequential)] private struct RECT { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct PROCESSENTRY32
    {
        public uint dwSize, cntUsage, th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID, cntThreads, th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
    }
    private delegate bool EnumWindowsProc(IntPtr hwnd, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumWindowsProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint processId);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int max);
    [DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr hwnd, uint command);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] private static extern bool IsWindow(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowText(IntPtr hwnd, System.Text.StringBuilder text, int max);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsZoomed(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);
    [DllImport("user32.dll", EntryPoint = "GetWindowLongPtrW")] private static extern IntPtr GetWindowLongPtr(IntPtr hwnd, int index);
    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtrW")] private static extern IntPtr SetWindowLongPtr(IntPtr hwnd, int index, IntPtr value);
    [DllImport("user32.dll")] private static extern bool PostMessage(IntPtr hwnd, int message, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")] private static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint processId);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool Process32First(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] private static extern bool Process32Next(IntPtr snapshot, ref PROCESSENTRY32 entry);
    [DllImport("kernel32.dll")] private static extern bool CloseHandle(IntPtr handle);
}
