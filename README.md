# STREAM — WinForms IPTV dashboard

The application uses a code-first layout; no designer file or additional UI package is required. Existing LibVLCSharp dependencies provide playback.

## Run

Install the .NET 9 SDK on Windows, then run `dotnet run --project STREAM`. The default public M3U loads on first launch. Open Settings to add HTTP/HTTPS sources, select the active source, and save. Availability of individual streams depends on their provider.

## Source layout

- `MainForm.cs`: window chrome, dashboard layout, combined filters, M3U parsing, player controls, fullscreen, and preference persistence.
- `DashboardControls.cs`: theme, rounded custom buttons, buffered containers, and a virtual responsive card grid.
- `SettingsForm.cs`: playlist management and source selection.

Preferences and favorite stream URLs are saved to `%LOCALAPPDATA%/IPTVDashboard/settings.json`.

## Interaction

Select a card to play. Right-click a card to toggle its favorite status. With the grid focused, use arrow keys to navigate, Enter to play, and F to favorite. In the player, Space pauses/resumes. Expand keeps the player header and controls while hiding the dashboard. Fullscreen (or F11 / double-clicking video) shows video only, including the taskbar area, on the current monitor. Escape returns to the previous player view; Escape again exits Expand. Both the title-bar maximize and Expand resolve the current monitor on every maximize, including monitors positioned left of or above the primary display. Seeking is enabled only for seekable media. Returning to the library stops playback and releases the current stream. Select a card to start watching again.

Movies and Series are inferred from playlist groups and common `/movie/` or `/series/` URL paths. Other entries appear under Live TV. Cards display playlist-provided `tvg-logo` artwork for channel logos and VOD posters, preserving aspect ratio. Missing or unsupported images fall back to initials. Downloads are limited to six at a time, 4 MB per image, with a bounded memory cache of poster-size thumbnails; only visible cards request images. No external metadata account is needed for playlist artwork. Categories condense to the first segment separated by `;`, `:`, `|`, `/`, `>`, or a spaced dash; all paths, including kids categories, use the same condensed roots. Content in categories explicitly mentioning kids, children, or preschool appears in the separate Kids sidebar section and is excluded from the general Live TV, Movies, and Series sections. Favorites include all explicitly favorited content. The rounded dark category popup lists only categories in the current section and supports arrow keys, Enter, and Escape. Original category names are retained for media-type classification. This is category organization, not a parental filter. The Guide drawer explains when XMLTV data is unavailable; EPG ingestion is not implemented.

## Smooth rendering and switching

The form and custom containers enable double buffering. The card grid draws only the visible rows in one buffered surface instead of constructing thousands of child controls. Search is debounced. Views are created once and switched with `Visible` inside `SuspendLayout`/`ResumeLayout`, preserving the VLC surface and avoiding repeated initialization. Hover uses a subtle card expansion and accent outline.

The playback controls occupy a dedicated bottom strip, with wrapping at smaller widths. Keeping this strip outside the native VLC video surface avoids WinForms/native-video overlay airspace conflicts. Avoid enabling whole-window `WS_EX_COMPOSITED` around native video controls.

The palette is defined in `Theme` (`#0F111A`, `#181B28`, `#00F2FE`, `#8C92AC`). Change `Theme.Accent` to `#E50914` for a red variant.


Parser regression checks: `dotnet run --project tests/PlaylistParserChecks`. Movie posters absent from the playlist would require an additional metadata integration (for example TMDB); movie title matching is not enabled; series metadata uses TVmaze as described below.

The library uses a painted rounded scrollbar with a dark track, muted teal thumb, and cyan hover/drag state. Mouse wheel, thumb dragging, track paging, and Home/End/Page Up/Page Down are supported. Menu buttons use four-times-sampled rounded surfaces with fractional-alpha edges, rounded hit testing without a hard window Region, and filled hover/focus states. Run `dotnet run --project tests/DashboardControlChecks` for interaction checks and an offscreen rendering preview.

## Series browsing, metadata, and resume

Each show opens a details page with a poster, description, rating out of ten, cast, genres, status, language, network, dates, runtime, and schedule where supplied. Metadata comes from [TVmaze](https://www.tvmaze.com/api) (CC BY-SA, linked within the application), without an API key. Only show titles are sent to search; playlist stream URLs and watch history remain local. A single exact title match is selected automatically. Ambiguous matches can be chosen from the metadata match picker; Match show searches again to correct a selection. The selected match and show data are cached under `%LOCALAPPDATA%/IPTVDashboard/metadata`. Details refresh after seven days, with cached information used after network failures. Playback remains usable without metadata. Poster downloads use TVmaze's resized image when available, falling back to playlist artwork.

Watch starts at S1 E1, or the earliest available regular episode if S1 E1 is missing. All episodes opens a season-filtered table with episode titles, descriptions, ratings, air dates, and runtime. Double-click an episode or select it and use Play episode. Descriptions are matched only to the same season/episode numbers; missing metadata is labeled. The table contains playable entries from the playlist, not every episode in the external database. Specials (season zero) and Other episodes (unknown seasons) remain accessible.

Episode parsing recognizes `S01E02`, `S01 E02`, `1x02`, `Season 1 Episode 2`, and four-digit seasons such as `Title S2013 E23`, plus optional attributes `series-name`, `season-number`, and `episode-number`. Unrecognized entries remain available without invented numbers. Language/year prefixes and Kids separation are retained. Right-click a show card to favorite all its episodes, or use the player's favorite button for a single episode.

Watch history is stored atomically in `%LOCALAPPDATA%/IPTVDashboard/watch-history.json`. Progress saves every ten seconds, when changing episodes, on return to the library, and on closing the application. Resume selects the last episode and seeks after the stream becomes ready; timestamp seeking requires a seekable stream. Completed episodes advance the Resume target to the next available episode. The series grid places recently watched shows first and shows a resume hint. Library stops streaming and returns to the same series page or episode table; Series details returns from the table, and All series returns to the show grid.

Checks: `dotnet run --project tests/PlaylistParserChecks` and `dotnet run --project tests/DashboardControlChecks`. Add `-- --live` to the parser checks to verify the TVmaze integration against a public show. The control checks render offscreen details/table previews.

## IMDb ratings via optional OMDb

IMDb's official API is a licensed AWS Data Exchange product. This application instead offers optional [OMDb](https://www.omdbapi.com/) integration (a separate service, not affiliated with IMDb) for IMDb IDs/ratings and its supplied plots, cast, dates, runtimes, writers, directors, certificates, awards, votes, and other ratings. Request a key from [OMDb](https://www.omdbapi.com/apikey.aspx), then enter it in Settings → IMDb ratings via OMDb. The advertised free tier allows 1,000 requests/day. The masked key is stored in Windows Credential Manager under `STREAM.IPTV/OMDb`, excluded from project files, metadata caches, and settings JSON. Clearing the field and saving removes it.

TVmaze is the default source and requires no account or key. Settings → Free metadata sources can explicitly select OMDb with a free key for IMDb ratings. A saved key alone does not enable OMDb. Without a key, or after an OMDb search failure, TVmaze remains available. Select Match show to correct ambiguous matches. Series and episode responses are cached for seven days, with stale cache fallback on connection errors. Episode requests happen only when the table shows those rows, sequentially, rather than downloading an entire series. Missing data stays blank or clearly labeled; IMDb and TVmaze ratings retain their own labels. OMDb data is attributed in the application under CC BY-NC 4.0. Free daily quotas or invalid-key responses pause requests briefly instead of repeatedly consuming calls.

The episode table includes Cast, and selecting a row shows the full plot and additional credits/facts below it. Episodes are validated against the parent IMDb series ID and exact season/episode numbers, including four-digit seasons. Fixture tests exercise API responses without a real key; live OMDb verification requires a configured personal key.

## Free-provider defaults

Settings defaults to **TVmaze · Free · No key needed**, including existing settings files that lack a source preference. **OMDb · Free key · IMDb ratings** is optional and must be selected explicitly. There is no AWS/paid IMDb integration in this app. Existing local metadata and watch-history caches remain in use.

The OMDb client reserves at most 900 uncached requests per UTC day under the application's metadata directory (`omdb-free-usage.json`). A file lock shares this allowance across running copies and preserves it through restarts. The app stops requests if it cannot track usage, or if its allowance has been reached; cached data remains available and show search can fall back to TVmaze. This local allowance does not measure requests made with the same key by other applications, and the provider's own limits still apply. The application does not purchase or upgrade subscriptions.

## Button edges and window icons

Button geometry is rendered at four times the target size, reduced by averaging alpha coverage while preserving the solid fill color, and cached until its size, DPI, or state changes. Text is rendered separately at native resolution. Removing the hard Windows Region preserves soft edge pixels while rounded hit testing remains intact. Per-monitor V2 DPI awareness is enabled at startup.

The compact 36×30 title-bar buttons use Microsoft's built-in Segoe MDL2 Assets icon font (ChromeMinimize, ChromeMaximize, ChromeRestore, ChromeClose), with tooltips and accessible labels. Maximize changes to Restore with the window state, and Close has a red hover state. No additional icon package or font download is required. The control checks include edge rendering at 100%, 150%, and 200% scales.

## Movie details and borderless button styling

Selecting a movie card opens its details page, including from Kids or Favorites. Playback starts only after Watch movie is selected. The page shows playlist artwork immediately and, with the configured free OMDb key, loads the matched movie's poster, full plot, IMDb ratings, cast, runtime, release date, certificate, and other returned facts. Ambiguous matches offer a movie/year picker. Movie requests share the existing local cache, credential store, and daily request allowance. A missing or unavailable metadata service does not disable Watch or Favorites. The details page can add or remove the movie from the persisted Favorites list. Returning from playback stops streaming and restores the movie page; Library or Escape returns to the grid.

Menu/action buttons now use rounded fills without outline strokes, accent stripes, or focus rings. Hover, selection, and keyboard focus use fill colors. Window controls are unframed icons with a filled hover state and a red close hover. Fractional-alpha edge painting is retained. Input-field borders and card hover outlines are separate from button styling.

## Continue watching, shelves, and window sizing

Movie and episode progress is saved every ten seconds, when returning to the library, and when the app closes, so playback can be resumed after a restart. Movies count as watched in their final 5% (credits); episodes in their final 2% or 30 seconds. Movie details offer **Resume from …** alongside **Watch from start**.

Movies and Series have three shelves: **All**, **Recently watched** (most recent first; selecting a card resumes immediately, or plays the next episode after a finished one), and **Favorites** (a show appears when any of its episodes is favorited). Movies and Series use large 2:3 poster cards with a progress bar on anything in progress; Live TV keeps 16:9 cards.

The window can be resized from any edge or corner down to 480×300 and supports Windows Snap (Win+Arrow keys, or dragging the title bar to a screen edge or corner). Below 1000 px wide the sidebar collapses to icons; during playback in a small window the sidebar and search bar hide and the player controls condense. Window size, position, and maximized state are restored on the next launch.

## Web app (STREAM.Web)

`STREAM.Web` is the same dashboard as a browser app: Live TV with the News folder, Movies, Series, Radio, Kids, Favorites, YouTube, Games, Settings and Themes, with the same shelves (All / Recently watched / Favorites), series and movie details pages (TVmaze, optional OMDb), resume, category picker and keyboard navigation (arrows, Enter, F, right-click, F11, Esc).

Run `dotnet run --project STREAM.Web`, then open http://localhost:5180. It needs no packages beyond the .NET 9 SDK and listens on localhost only (pass `--urls` to change that).

- **Playback.** Browsers can't use VLC, so the page picks a player per stream: hls.js for HLS (`.m3u8`), mpegts.js for MPEG-TS and FLV, and the browser's own `<video>` for MP4/WebM/MKV files and radio. Unlabeled addresses are probed by the server (`/api/probe`). If one method fails, the next is tried. Codecs the browser can't decode (for example some HEVC or AC-3 streams) won't play, though VLC could play them. While something plays, the screen stays on (the browser's screen wake lock; in the desktop app, Windows is told to keep the display on and not sleep), and that is released as soon as playback stops.
- **Radio visuals.** The Visuals button (shown while a radio station plays, in both apps) steps through Off, Psychedelic, Spectrum, Oscilloscope and Rings. The drawing is `wwwroot/js/visualizer.js`. The web app analyses the sound with Web Audio, playing the station through its own `<audio>` element by way of the proxy so it can be read; if a station can't be read, the visuals move on their own and say so. The desktop app shows `wwwroot/visuals/index.html` in WebView2 and feeds it what the speakers play (Windows loopback capture, through NAudio), so other sounds from the PC move the visuals too.
- **Proxy.** Most IPTV servers don't allow cross-origin requests, so `/api/proxy` fetches streams, playlists and images for the page. It forwards Range requests for seeking and rewrites HLS playlists so their segments and keys also come through it.
- **Storage.** Settings, favorites, watch history, metadata caches, game scores and the OMDb key are kept in the browser's localStorage (not `%LOCALAPPDATA%` or Credential Manager), so each browser has its own library state.
- **YouTube.** YouTube can't be shown inside another page, so the YouTube section opens it in its own tab. Paste a link or video ID to watch it in STREAM's player through YouTube's privacy-enhanced embed. Recently played videos are listed. Unlike the desktop app, there is no Firefox profile or uBlock Origin. In the desktop app, YouTube runs in its own Firefox window; leaving the YouTube section pauses whatever it is playing (through Windows' media controls) and coming back resumes it.
- **Games.** Seven games are ported to canvas, with the same controls and best scores. Still Life and Headcount are 3D pages of their own (three.js, in `wwwroot/games/still-life` and `wwwroot/games/headcount`, sharing still-life's copy of three.js) that both apps use: the web app shows them in a frame and the desktop app in WebView2. Still Life's characters and motions come from Mixamo and are included in `wwwroot/games/still-life/models` (its README lists them and how to swap one). It has overhead, first-person and third-person views (V), with mouse-look that locks the pointer until Esc or P. Headcount runs a squad down a neon city road at night (bloom, a mirror-wet road, flying traffic, neon arches) with power-ups (Frenzy, Shield, Airstrike), recruits, gem trails, mystery gates, saws, turrets and a boss with a telegraphed slam. Its sound effects are synthesized with Web Audio; M turns them off.
- **Static hosting.** `wwwroot` also works as a plain static site, but without the proxy only CORS-enabled streams will play.
- **Importing from the desktop app.** The first time the web app opens in a browser, it imports the desktop app's playlists (including provider logins in their addresses), favorites, watch history, radio favorites, game scores, themes and OMDb key. The local server reads these from `%LOCALAPPDATA%/IPTVDashboard` and Windows Credential Manager (`/api/desktop-import`, answered only for localhost and without CORS headers). Nothing is copied into the project. Settings → Import from desktop app repeats the import later.
- **Phones and tablets.** Below 640 px wide, the sections move to a bottom tab bar (Live TV, Movies, Series, Radio, Favorites, and More for Kids, YouTube, Games, Settings and Themes). Cards show two channels or three posters across. Press and hold a card to favorite it. Details pages stack, and episodes become a list: tap an episode to select it, tap again to play. Games show on-screen buttons on touch screens (tap to start, swipe to steer in Coil, tap to jump in Nightline, tap to shoot where you tap in Still Life, drag to steer in Headcount). The phone's Back button closes the player, details, episode list, a game or the News folder, one at a time. To use it from a phone on your network, start the server with `--urls http://0.0.0.0:5180` and open `http://<this computer's address>:5180`. The stream proxy is then reachable by other devices on your network; the desktop import stays limited to this computer.
