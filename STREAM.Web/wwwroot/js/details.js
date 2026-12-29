// Series and movie details pages (SeriesBrowser / MovieBrowser / TitleOverview in the desktop app):
// poster and key facts on the left; title, description, cast and watch buttons on the right.
// Series also have an episode table filtered by season. A wide banner image, when there is one, lies across the
// top and fades behind the poster and title. Cast cards open the actor's page (PersonBrowser): their roles,
// newest first, with the titles that are in the playlist marked and opening their own page.
import { formatTime, initials, movieLookup, resolveSeries, resumeTarget, seasonLabel, firstEpisode } from "./catalog.js";
import { Picker } from "./grid.js";
import { imageUrl } from "./net.js";
import * as meta from "./metadata.js";
import * as people from "./people.js";

const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c != null)); return e; };
const button = (text, onClick, cls = "btn") => { const b = el("button", { className: cls, type: "button", textContent: text }); b.addEventListener("click", onClick); return b; };
const year = (date) => (date ?? "").slice(0, 4);
// "2019-03-02" or "02 Mar 2019" as "Mar 2, 2019"; anything else as given.
function airDate(text) {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  const date = iso ? new Date(+iso[1], +iso[2] - 1, +iso[3]) : new Date(text);
  return Number.isNaN(date.getTime()) ? text : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export class Details {
  constructor(root, { history, settings, onBack, onPlay, onResume, onFavorite, onPerson, onOpen, onTrailer, findInLibrary }) {
    Object.assign(this, { root, history, settings, onBack, onPlay, onResume, onFavorite, onPerson, onOpen, onTrailer, findInLibrary });
    this.server = false; this.version = 0; this.item = null; this.mode = null;
  }
  get visible() { return !this.root.hidden; }
  hide() { this.cancel(); this.root.hidden = true; this.root.replaceChildren(); this.root.classList.remove("has-banner"); this.item = null; this.person = null; this.mode = null; this.episodesPage = null; this.table = null; }
  cancel() { this.version++; this.abort?.abort(); this.abort = new AbortController(); this.observer?.disconnect(); }
  img(url) { return imageUrl(url, this.server); }

  // ---- Shared layout --------------------------------------------------------------------------------------
  build(headerButtons) {
    this.cancel();
    this.header = el("div", { className: "details-header" }, ...headerButtons);
    this.poster = el("div", { className: "poster-box" });
    this.facts = el("div", { className: "facts" });
    this.title = el("h2");
    this.description = el("div", { className: "description" });
    this.cast = el("div", { className: "cast" });
    this.actions = el("div", { className: "actions" });
    this.attribution = el("div", { className: "attribution" });
    this.overview = el("div", { className: "overview" },
      el("div", { className: "column" }, this.poster, this.facts),
      el("div", { className: "copy" }, this.title, this.description, this.cast, this.actions, this.attribution));
    this.status = el("div", { className: "details-status" });
    this.banner = el("div", { className: "details-banner", hidden: true });
    this.root.classList.remove("has-banner"); this.bannerUrl = "";
    this.root.replaceChildren(this.banner, this.header, this.overview, this.status);
    this.root.hidden = false;
  }
  // A second, wide image (not the poster) across the top of the page. Its lower part lies behind the poster and
  // title and fades into the page. It takes no room, and changes nothing, until one has loaded.
  setBanner(url) {
    url = (url || "").replace("/medium_landscape/", "/original_untouched/"); // TVmaze: older copies kept the medium size
    if (url === this.bannerUrl) return;
    this.bannerUrl = url;
    const banner = this.banner, clear = () => { banner.hidden = true; banner.style.backgroundImage = ""; this.root.classList.remove("has-banner"); };
    if (!url) { clear(); return; }
    const img = new Image(); img.referrerPolicy = "no-referrer";
    img.onload = () => {
      if (this.bannerUrl !== url || this.banner !== banner) return;
      banner.style.backgroundImage = `url("${img.src.replace(/"/g, "%22")}")`;
      banner.hidden = false; this.root.classList.add("has-banner");
    };
    img.onerror = () => { if (this.bannerUrl === url && this.banner === banner) clear(); };
    img.src = this.img(url);
  }
  // Movies (and series TVmaze has no background for) get a TMDb backdrop, with the optional free TMDb key.
  async loadBanner(imdbId, title, year, series, version, signal) {
    if (!meta.tmdbConfigured()) return;
    try { const url = await meta.tmdbBackdrop(imdbId, title, year, series, signal); if (version === this.version) this.setBanner(url); }
    catch (e) { if (version === this.version && !signal.aborted && e.message?.startsWith("The TMDb key")) this.status.textContent ||= e.message; }
  }
  setPoster(url, label) {
    const fallback = () => this.poster.replaceChildren(label);
    this.posterUrl = url || ""; // the best poster known for the page (the player's pause screen uses it too)
    if (!url) { fallback(); return; }
    const img = el("img", { alt: "", referrerPolicy: "no-referrer" });
    img.onerror = () => { if (this.posterFallback && img.dataset.fallback !== "1" && this.posterFallback !== url) { img.dataset.fallback = "1"; img.src = this.img(this.posterFallback); } else fallback(); };
    img.src = this.img(url);
    this.poster.replaceChildren(img);
  }
  setFacts(lines) { this.facts.replaceChildren(...lines.filter((l) => l && l.trim()).flatMap((l, i) => i ? [el("br"), l] : [l])); }
  showCast(members) {
    const version = this.version;
    this.cast.replaceChildren(...members.slice(0, 40).map((m) => {
      const photo = el("div", { className: "photo", textContent: initials(m.name) });
      const set = (url) => { if (!url) return; m.photo = url; const img = el("img", { alt: "", referrerPolicy: "no-referrer", loading: "lazy" }); img.onerror = () => img.remove(); img.src = this.img(url); photo.replaceChildren(img); };
      if (m.photo) set(m.photo); else m.lookup = set;
      // A cast card opens that person's other roles.
      const card = el("div", { className: "cast-member", tabIndex: 0, title: (m.character ? `${m.name} as ${m.character}` : m.name) + " · see their roles" }, photo, el("div", { textContent: m.name }), m.character ? el("div", { className: "character", textContent: m.character }) : null);
      const open = () => this.onPerson?.({ name: m.name, character: m.character ?? "", photo: m.photo ?? "" });
      card.setAttribute("role", "button");
      card.addEventListener("click", open);
      card.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); open(); } });
      return card;
    }));
    // Headshots for names without one (OMDb lists names only), looked up one at a time.
    (async () => {
      for (const m of members.slice(0, 24)) {
        if (!m.lookup) continue;
        try { const url = await meta.personPhoto(m.name, this.abort.signal); if (version !== this.version) return; m.lookup(url); }
        catch { return; }
      }
    })();
  }
  setAttribution(provider, url) {
    const link = (text, href) => el("a", { href, target: "_blank", rel: "noopener", textContent: text });
    this.attribution.replaceChildren(...(provider === "OMDb"
      ? ["Information from ", link("OMDb", "https://www.omdbapi.com/"), " (CC BY-NC 4.0)", url ? " · " : "", url ? link("IMDb page", url) : ""]
      : provider === "TVmaze" ? ["Information from ", link("TVmaze", url || "https://www.tvmaze.com/"), " (CC BY-SA)"] : []));
  }

  // ---- Movies ---------------------------------------------------------------------------------------------
  showMovie(movie, { nested = false } = {}) {
    this.mode = "movie"; this.item = movie; this.person = null; this.posterFallback = movie.artworkUrl;
    this.matchPicker = new Picker(el("div", { className: "picker" }), { onChange: (label) => this.chooseMovie(label) });
    this.matchPicker.el.hidden = true;
    this.build([button(nested ? "‹  Back" : "‹  Library", () => this.onBack()), button("Match movie", () => this.loadMovie(true)), el("div", { className: "grow" }), this.matchPicker.el]);
    this.favorite = button("", () => { this.onFavorite(this.item); this.refreshFavorite(); });
    this.resume = button("▶  Resume", () => { const t = resumeTarget(this.item, this.history.get(this.item)); if (t.item) this.onResume(t.item, t.position); });
    this.watch = button("▶  Watch movie", () => this.onPlay(this.item));
    const named = movieLookup(movie.name); this.film = { title: named.title || movie.name, year: named.year };
    this.trailer = button("▷  Trailer", () => this.playTrailer());
    this.actions.append(this.favorite, this.trailer, this.resume, this.watch);
    this.title.textContent = movie.name; this.setPoster(movie.artworkUrl, "MOVIE"); this.setFacts([]); this.showCast([]);
    this.description.textContent = "Loading description…";
    this.refreshFavorite(); this.refreshProgress(); this.loadMovie(false);
  }
  async playTrailer() {
    const b = this.trailer; b.disabled = true; b.textContent = "Finding trailer…";
    const found = await this.onTrailer(this.item, this.film, () => this.trailer === b && this.visible); // false: there is none
    b.disabled = found === false; b.textContent = found === false ? "No trailer found" : "▷  Trailer";
  }
  async loadMovie(force) {
    this.cancel(); const version = this.version, signal = this.abort.signal, movie = this.item;
    if (!meta.omdbConfigured()) {
      this.description.textContent = "No movie description is available yet.\n\nYou can watch this movie or add it to Favorites. A free OMDb key in Settings enables descriptions, cast, ratings, and other movie information.";
      this.status.textContent = "Playlist artwork and playback are available.";
      // Without OMDb there is no IMDb id; the playlist title and year still find most banners.
      const lookup = movieLookup(movie.name); this.loadBanner("", lookup.title, lookup.year, false, version, signal); return;
    }
    this.status.textContent = "Loading movie information…";
    try {
      const id = meta.rememberedMovie(movie);
      if (id && !force) { await this.movieDetails(id, version, signal); return; }
      this.movieMatches = await meta.omdbSearchMovies(movie.name, signal);
      if (version !== this.version) return;
      const labels = this.movieMatches.map((m) => `${m.name} (${m.year}) · ${m.imdbId}`);
      this.matchPicker.setChoices(labels, "Choose movie match"); this.matchPicker.el.hidden = !labels.length;
      const show = async (imdbId, note) => {
        this.matchPicker.selectChoice(labels[this.movieMatches.findIndex((m) => m.imdbId === imdbId)] ?? "");
        await this.movieDetails(imdbId, version, signal); if (version === this.version) this.status.textContent = note;
      };
      if (id) return await show(id, "Choose another match above if this one isn't right."); // Match movie: keep the earlier choice until another is picked
      const pick = await meta.chooseMatch(movie.name, this.movieMatches, (m) => meta.omdbMovieDetails(m.imdbId, signal), signal);
      if (version !== this.version) return;
      if (pick.best) { if (pick.sure) meta.rememberMovie(movie, pick.best.imdbId); await show(pick.best.imdbId, meta.matchNote(pick)); }
      else {
        this.status.textContent = labels.length ? "Choose the matching movie above. Watch and Favorites are available." : "No movie match found. Watch and Favorites are available.";
        this.description.textContent = labels.length ? "Select the matching movie above to see its description, cast, rating, and other details." : "No movie description was found. You can still watch this movie or add it to Favorites.";
      }
    } catch (e) {
      if (version !== this.version || signal.aborted) return;
      this.status.textContent = (e.message?.startsWith("OMDb") || e.message?.includes("allowance") ? e.message + " " : "Movie metadata unavailable. ") + "Watch and Favorites are available.";
      this.description.textContent = "No movie description could be loaded. You can still watch this movie or add it to Favorites.";
    }
  }
  async chooseMovie(label) {
    const match = this.movieMatches?.find((m) => `${m.name} (${m.year}) · ${m.imdbId}` === label);
    if (!match) return;
    meta.rememberMovie(this.item, match.imdbId);
    this.cancel(); await this.movieDetails(match.imdbId, this.version, this.abort.signal).catch(() => { this.status.textContent = "Movie information unavailable. Playback remains available."; });
  }
  async movieDetails(id, version, signal) {
    const r = await meta.omdbMovieDetails(id, signal);
    if (version !== this.version) return;
    this.film = { title: r.name, year: (r.year ?? "").slice(0, 4) };
    this.title.textContent = r.name + (r.year ? ` (${r.year})` : "");
    this.description.textContent = r.description || "No description available.";
    const f = (l) => meta.fact(r.facts, l), rating = f("IMDb rating");
    this.setFacts([f("Genres").replaceAll(", ", "  ·  "), [f("Certificate"), f("Runtime")].filter(Boolean).join("  ·  "), f("Released"), rating ? "★  " + rating : ""]);
    this.showCast(r.castMembers);
    if (r.poster) this.setPoster(r.poster, "MOVIE");
    this.loadBanner(id, r.name, (r.year ?? "").slice(0, 4), false, version, signal);
    this.setAttribution("OMDb", `https://www.imdb.com/title/${id}/`);
    this.status.textContent = "";
  }

  // ---- Series ---------------------------------------------------------------------------------------------
  showSeries(series, { nested = false } = {}) {
    this.mode = "series"; this.item = series; this.person = null; this.posterFallback = series.artworkUrl; this.metadata = null; this.attempted = new Set();
    this.matchPicker = new Picker(el("div", { className: "picker" }), { onChange: (label) => this.chooseSeries(label) });
    this.matchPicker.el.hidden = true;
    this.favorite = button("", () => { this.onFavorite(this.item); this.refreshFavorite(); });
    this.build([button(nested ? "‹  Back" : "‹  All series", () => this.onBack()), button("Match show", () => this.findSeries(true)), this.favorite, el("div", { className: "grow" }), this.matchPicker.el]);
    this.watch = button("▶  Watch from start", () => { const first = firstEpisode(this.item.episodes); if (first) this.onPlay(first); });
    this.resume = button("Resume", () => { const t = resolveSeries(this.item, this.history.get(this.item)); if (t.item) this.onResume(t.item, t.position); });
    this.actions.append(button("All episodes", () => this.showEpisodes()), this.watch, this.resume);
    this.title.textContent = series.name; this.setPoster(series.artworkUrl, "SERIES"); this.showCast([]);
    this.description.textContent = "Loading description…"; this.setFacts([this.episodeCounts()]);
    this.refreshFavorite(); this.refreshProgress(); this.findSeries(false);
  }
  episodeCounts() {
    const eps = this.item.episodes, seasons = new Set(eps.filter((e) => e.seasonNumber > 0).map((e) => e.seasonNumber)).size;
    const text = eps.length === 1 ? "1 episode" : `${eps.length} episodes`;
    return seasons === 0 ? text : (seasons === 1 ? "1 season" : `${seasons} seasons`) + "  ·  " + text;
  }
  async findSeries(force) {
    this.cancel(); const version = this.version, signal = this.abort.signal, series = this.item;
    const preferOmdb = this.settings().metadataSource === "OMDb" && meta.omdbConfigured();
    this.warning = "";
    try {
      if (!force && preferOmdb && meta.rememberedOmdbSeries(series)) return await this.seriesDetails({ provider: "OMDb", imdbId: meta.rememberedOmdbSeries(series) }, version, signal);
      if (!force && !preferOmdb && meta.rememberedTvmaze(series) != null) return await this.seriesDetails({ provider: "TVmaze", id: meta.rememberedTvmaze(series) }, version, signal);
      let found = [];
      if (preferOmdb) {
        try { found = await meta.omdbSearchSeries(series.name, signal); }
        catch (e) { if (signal.aborted) return; this.warning = (e.message || "OMDb unavailable") + " · Using TVmaze."; }
      }
      if (!found.length) found = await meta.tvmazeSearch(series.name, signal);
      if (version !== this.version) return;
      this.seriesMatches = found;
      this.matchPicker.setChoices(found.map(meta.matchLabel), "Choose metadata match"); this.matchPicker.el.hidden = !found.length;
      const show = async (match, note) => {
        this.matchPicker.selectChoice(meta.matchLabel(match)); await this.seriesDetails(match, version, signal);
        if (version === this.version) this.status.textContent = [this.warning, note].filter(Boolean).join(" ");
      };
      // Match show: keep the earlier choice until another is picked.
      const kept = found.find((m) => m.provider === "OMDb" ? m.imdbId === meta.rememberedOmdbSeries(series) : m.id === meta.rememberedTvmaze(series));
      if (kept) return await show(kept, "Choose another match above if this one isn't right.");
      const lastSeason = Math.max(0, ...series.episodes.map((e) => e.seasonNumber ?? 0).filter((n) => n < 1900));
      const pick = await meta.chooseMatch(series.name, found, (m) => m.provider === "OMDb" ? meta.omdbSeriesDetails(m.imdbId, signal) : meta.tvmazeDetails(m.id, signal), signal, lastSeason);
      if (version !== this.version) return;
      if (pick.best) { if (pick.sure) meta.rememberSeries(series, pick.best); await show(pick.best, meta.matchNote(pick)); }
      else this.noDetails(found.length ? "Choose a metadata match above. Playback is available now." : "No metadata match found. Playlist episodes are available.");
    } catch {
      if (version === this.version && !signal.aborted) this.noDetails("Metadata unavailable. You can still watch playlist episodes.");
    }
  }
  async chooseSeries(label) {
    const match = this.seriesMatches?.find((m) => meta.matchLabel(m) === label);
    if (!match) return;
    meta.rememberSeries(this.item, match);
    this.cancel(); await this.seriesDetails(match, this.version, this.abort.signal).catch(() => this.noDetails("Metadata unavailable. Playlist episodes remain playable."));
  }
  async seriesDetails(ref, version, signal) {
    const r = ref.provider === "OMDb" ? await meta.omdbSeriesDetails(ref.imdbId, signal) : await meta.tvmazeDetails(ref.id, signal);
    if (version !== this.version) return;
    this.metadata = r;
    this.description.textContent = r.description || "No description available.";
    const f = (l) => meta.fact(r.facts, l);
    const years = r.provider === "OMDb" ? (r.premiered || "").replace("–", " – ")
      : year(r.premiered) ? year(r.premiered) + (year(f("Ended")) ? (year(f("Ended")) === year(r.premiered) ? "" : " – " + year(f("Ended"))) : f("Status") === "Running" ? " – present" : "") : "";
    const rating = ["TVmaze rating", "IMDb rating"].map(f).find(Boolean) ?? "";
    this.setFacts([f("Genres").replaceAll(", ", "  ·  "), f("Network"), this.episodeCounts(), years, rating ? "★  " + rating : ""]);
    this.showCast(r.castMembers);
    if (r.poster) this.setPoster(r.poster, "SERIES");
    // Banner: TVmaze's background art at full size, else TMDb's backdrop.
    if (r.backdrop) this.setBanner(r.backdrop);
    else { this.setBanner(""); this.loadBanner(r.imdbId ?? "", r.name, year(r.premiered), true, version, signal); }
    this.setAttribution(r.provider, r.sourceUrl);
    this.status.textContent = this.warning;
    if (this.table) this.fillTable();
  }
  noDetails(message) { this.status.textContent = message; if (!this.metadata) this.description.textContent = "No description available."; }

  // ---- People ---------------------------------------------------------------------------------------------
  /** An actor's roles, newest first. member: { name, character, photo } from a cast card. */
  showPerson(member) {
    this.cancel(); const version = this.version, signal = this.abort.signal;
    this.mode = "person"; this.item = null; this.person = member; this.favorite = null; this.episodesPage = null; this.table = null;
    this.root.classList.remove("has-banner");
    let all = [], onlyLibrary = false;
    const photo = el("div", { className: "person-photo", textContent: initials(member.name) });
    const setPhoto = (url) => { if (!url) return; const img = el("img", { alt: "", referrerPolicy: "no-referrer" }); img.onerror = () => img.remove(); img.src = this.img(url); photo.replaceChildren(img); };
    setPhoto(member.photo);
    const summary = el("div", { className: "person-summary", textContent: member.character ? "as " + member.character : "" });
    const list = el("div", { className: "roles", tabIndex: 0 });
    const message = (text) => list.replaceChildren(el("div", { className: "roles-empty", textContent: text }));
    const allRoles = button("All roles", () => { onlyLibrary = false; render(); }), libraryOnly = button("▶  In your library", () => { onlyLibrary = true; render(); });
    const render = () => {
      allRoles.classList.toggle("active", !onlyLibrary); libraryOnly.classList.toggle("active", onlyLibrary);
      const count = all.filter((r) => r.card).length;
      libraryOnly.textContent = count > 0 ? `▶  In your library (${count})` : "▶  In your library";
      const rows = onlyLibrary ? all.filter((r) => r.card) : all;
      if (!rows.length) { message(onlyLibrary ? `None of ${member.name}’s titles are in your playlist.` : `No roles were found for ${member.name}.`); return; }
      list.replaceChildren(...rows.map(({ credit, card }) => {
        const row = el("div", { className: "role" + (card ? " in-library" : "") },
          el("div", { className: "role-year", textContent: credit.year ?? "—" }),
          el("div", { className: "role-title" }, el("b", { textContent: (card ? "▶  " : "") + credit.title }), el("span", { textContent: credit.kind })),
          el("div", { className: "role-character", textContent: credit.character ? "as " + credit.character : "" }));
        if (card) {
          row.tabIndex = 0; row.title = "In your library: open its page"; row.setAttribute("role", "button");
          row.addEventListener("click", () => this.onOpen?.(card));
          row.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); this.onOpen?.(card); } });
        }
        return row;
      }));
    };
    this.status = el("div", { className: "details-status" });
    this.root.replaceChildren(
      el("div", { className: "details-header" }, button("‹  Back", () => this.onBack())),
      el("div", { className: "person-header" }, photo, el("div", { className: "person-text" }, el("h2", { textContent: member.name }), summary, el("div", { className: "person-filters" }, allRoles, libraryOnly))),
      list, this.status);
    this.root.hidden = false;
    message(`Finding ${member.name}’s roles…`);
    (async () => {
      try {
        const result = await people.credits(member.name, signal);
        if (version !== this.version) return;
        all = result.credits.map((credit) => ({ credit, card: this.findInLibrary?.(credit) ?? null }));
        const inLibrary = all.filter((r) => r.card).length;
        summary.textContent = [result.bornYear ? "Born " + result.bornYear : "", all.length === 1 ? "1 role" : `${all.length} roles`, inLibrary > 0 ? `${inLibrary} in your library` : "none in your library"].filter(Boolean).join("  ·  ");
        if (!member.photo) setPhoto(result.photo);
        render();
      } catch {
        if (version !== this.version || signal.aborted) return;
        message("Roles couldn’t be loaded right now. Check your connection and try again.");
      }
    })();
  }

  refreshFavorite() {
    if (!this.favorite || !this.item) return;
    this.favorite.textContent = this.item.favorite ? "★  In Favorites" : "☆  Add to Favorites";
    this.favorite.classList.toggle("active", !!this.item.favorite);
  }
  refreshProgress() {
    if (!this.item) return;
    const progress = this.history.get(this.item);
    if (this.mode === "movie") {
      const t = resumeTarget(this.item, progress);
      this.resume.hidden = !t.item; this.resume.textContent = t.item ? `▶  Resume from ${formatTime(t.position)}` : "▶  Resume";
      this.resume.classList.toggle("active", !!t.item); this.watch.classList.toggle("active", !t.item);
      this.watch.textContent = t.item ? "▶  Watch from start" : progress?.completed ? "▶  Watch again" : "▶  Watch movie";
    } else if (this.mode === "series") {
      const t = resolveSeries(this.item, progress), eps = this.item.episodes;
      this.resume.disabled = !t.item;
      this.resume.textContent = t.item ? `▶  Resume S${t.item.seasonNumber ?? "?"} E${t.item.episodeNumber ?? "?"} · ${formatTime(t.position)}` : progress?.completed ? "Series completed" : "No saved progress";
      this.resume.classList.toggle("active", !!t.item); this.watch.classList.toggle("active", !t.item);
      this.watch.textContent = eps.some((e) => e.seasonNumber === 1 && e.episodeNumber === 1) ? "▶  Watch S1 E1" : "▶  Watch first available";
      this.watch.disabled = !eps.length;
      this.refreshEpisodeTags();
    }
  }

  // ---- Episode list -----------------------------------------------------------------------------------------
  // Each episode is a card: a badge with the season and episode number, the title (with a Resume or Up next tag on
  // the episode the show continues from), the description, and rating, air date and length on the right.
  showEpisodes() {
    const eps = this.item.episodes;
    const seasons = [...new Set(eps.map((e) => e.seasonNumber))].sort((a, b) => (a ?? Infinity) - (b ?? Infinity)).map(seasonLabel);
    this.seasonPicker = new Picker(el("div", { className: "picker" }), { onChange: () => this.fillTable(), align: "left" });
    this.seasonPicker.setChoices(seasons, "All seasons");
    if (seasons.length > 1) this.seasonPicker.selectChoice(seasons[0]);
    this.table = el("div", { className: "episode-list", role: "listbox", ariaLabel: "Episodes" });
    this.info = el("div", { className: "episode-info", textContent: "Select an episode for its details." });
    this.summary = el("div", { className: "episodes-summary" });
    this.tableWrap = el("div", { className: "episode-table-wrap" }, this.table);
    this.episodesPage = el("div", { className: "episodes" },
      el("div", { className: "episodes-header" }, button("‹  Series details", () => this.closeEpisodes()), this.seasonPicker.el, button("▶  Play episode", () => this.playSelected()), this.summary),
      this.tableWrap, this.info);
    this.overview.hidden = true; this.overview.after(this.episodesPage);
    this.table.addEventListener("click", (e) => {
      const row = e.target.closest(".ep-row"); if (!row) return;
      const i = Number(row.dataset.i);
      // Touch has no double-click: tapping the selected episode again plays it.
      if (matchMedia("(pointer: coarse)").matches && i === this.selectedRow) { this.playSelected(); return; }
      this.selectRow(i);
    });
    this.table.addEventListener("dblclick", (e) => { const row = e.target.closest(".ep-row"); if (row) { this.selectRow(Number(row.dataset.i)); this.playSelected(); } });
    this.tableWrap.tabIndex = 0;
    this.tableWrap.addEventListener("keydown", (e) => {
      if (e.key === "Enter") this.playSelected();
      else if (e.key === "ArrowDown" || e.key === "ArrowUp") this.selectRow(Math.max(0, Math.min(this.rows.length - 1, (this.selectedRow ?? -1) + (e.key === "ArrowDown" ? 1 : -1))), true);
      else return;
      e.preventDefault();
    });
    this.fillTable(); this.tableWrap.focus();
    this.onEpisodes?.(true);
  }
  closeEpisodes() { if (!this.episodesPage) return; this.onEpisodes?.(false); this.observer?.disconnect(); this.episodesPage?.remove(); this.episodesPage = null; this.table = null; this.overview.hidden = false; this.refreshProgress(); }
  get episodesOpen() { return !!this.episodesPage; }
  episodeInfo(ep) { return this.metadata?.episodes.find((m) => m.season === ep.seasonNumber && m.number === ep.episodeNumber && m.number != null) ?? null; }
  fillTable() {
    if (!this.table) return;
    const selected = this.seasonPicker.selected;
    this.rows = this.item.episodes.filter((e) => selected === "All seasons" || seasonLabel(e.seasonNumber) === selected);
    this.selectedRow = null;
    this.resumeAt = resolveSeries(this.item, this.history.get(this.item));
    this.table.replaceChildren(...this.rows.map((ep, i) => this.row(ep, i)));
    this.summary.textContent = `${this.item.name}   ·   ${this.rows.length === 1 ? "1 episode" : `${this.rows.length} episodes`}`;
    this.info.textContent = "Select an episode for its details.";
    this.watchRows();
  }
  /** After watching: moves the Resume / Up next tag to the episode the show now continues from. */
  refreshEpisodeTags() {
    if (!this.table || !this.rows) return;
    const before = this.resumeAt?.item, now = resolveSeries(this.item, this.history.get(this.item));
    this.resumeAt = now;
    this.rows.forEach((ep, i) => { if (ep !== before && ep !== now.item) return; const fresh = this.row(ep, i); this.table.children[i]?.replaceWith(fresh); this.observer?.observe(fresh); });
    if (this.selectedRow != null) this.table.children[this.selectedRow]?.classList.add("selected");
  }
  row(ep, i) {
    const info = this.episodeInfo(ep), next = this.resumeAt?.item === ep;
    const title = info?.name || ep.episodeTitle || ep.name;
    const tag = next ? (this.resumeAt.position > 0 ? `▶  Resume ${formatTime(this.resumeAt.position)}` : "▶  Up next") : "";
    const rating = info?.rating
      ? el("div", { className: "ep-rating" }, el("span", { className: "star", textContent: "★" }), el("b", { textContent: info.rating }), el("small", { textContent: info.ratingSource }))
      : this.metadata?.provider === "OMDb" && !info ? el("div", { className: "ep-rating loading", textContent: "Loading…" }) : null;
    const row = el("div", { className: "ep-row" + (next ? " next" : ""), role: "option" },
      el("div", { className: "ep-badge" }, el("small", { textContent: ep.seasonNumber == null ? "EP" : ep.seasonNumber === 0 ? "SPECIAL" : `S${ep.seasonNumber}` }), el("b", { textContent: ep.episodeNumber ?? "–" })),
      el("div", { className: "ep-main" },
        el("div", { className: "ep-title" }, el("span", { className: "ep-name", textContent: title }), tag ? el("span", { className: "ep-tag", textContent: tag }) : null),
        el("div", { className: "ep-desc", textContent: info?.description || (this.metadata ? "No episode description available." : "Episode information unavailable.") })),
      el("div", { className: "ep-meta" }, rating,
        info?.airDate ? el("div", { textContent: airDate(info.airDate) }) : null,
        info?.runtime ? el("div", { textContent: `${info.runtime} min` }) : null));
    row.dataset.i = i;
    if (i === this.selectedRow) row.classList.add("selected");
    return row;
  }
  selectRow(i, scroll = false) {
    if (!this.rows?.[i]) return;
    this.table.children[this.selectedRow]?.classList.remove("selected");
    this.selectedRow = i; const tr = this.table.children[i]; tr.classList.add("selected");
    if (scroll) tr.scrollIntoView({ block: "nearest" });
    const info = this.episodeInfo(this.rows[i]);
    this.info.textContent = (info?.description || "No episode description available.") + (info?.cast ? "\n\nCast: " + info.cast : "") + (info?.facts ? "\n\n" + info.facts : "");
  }
  playSelected() { if (this.selectedRow != null && this.rows[this.selectedRow]) this.onPlay(this.rows[this.selectedRow]); }

  // OMDb episode details load only for rows on screen, one request at a time.
  watchRows() {
    this.observer?.disconnect();
    if (this.metadata?.provider !== "OMDb") return;
    this.queue = new Set();
    this.observer = new IntersectionObserver((entries) => {
      for (const e of entries) { const i = Number(e.target.dataset.i); if (e.isIntersecting) this.queue.add(i); else this.queue.delete(i); }
      this.pump();
    }, { root: this.tableWrap });
    for (const tr of this.table.children) this.observer.observe(tr);
  }
  async pump() {
    if (this.pumping) return;
    this.pumping = true;
    const version = this.version, show = this.metadata, signal = this.abort.signal;
    try {
      while (version === this.version && this.metadata === show && this.table) {
        const i = [...this.queue].sort((a, b) => a - b).find((n) => { const ep = this.rows[n]; return ep && ep.seasonNumber != null && ep.episodeNumber != null && !this.episodeInfo(ep) && !this.attempted.has(`${ep.seasonNumber}:${ep.episodeNumber}`); });
        if (i == null) break;
        const ep = this.rows[i]; this.attempted.add(`${ep.seasonNumber}:${ep.episodeNumber}`);
        try {
          const info = await meta.omdbEpisode(show.imdbId, ep.seasonNumber, ep.episodeNumber, signal);
          if (this.metadata !== show || !this.table) break;
          show.episodes.push(info);
        } catch (e) { if (signal.aborted) break; this.status.textContent = e.message || "Episode metadata unavailable. Playback remains available."; }
        const tr = this.table?.children[i]; if (tr) { const fresh = this.row(ep, i); tr.replaceWith(fresh); this.observer.observe(fresh); if (i === this.selectedRow) this.selectRow(i); }
      }
    } finally { this.pumping = false; }
  }
}
