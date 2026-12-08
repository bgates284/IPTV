// Settings ("Playlists & metadata": playlists, metadata source, OMDb and TMDb keys) and Themes dialogs.
// The settings dialog follows SettingsForm in the desktop app.
import * as theme from "./theme.js";
import { omdbKey, setOmdbKey, setTmdbKey, tmdbKey } from "./metadata.js";
import { Picker } from "./grid.js";

const el = (tag, props = {}, ...children) => { const e = Object.assign(document.createElement(tag), props); e.append(...children.filter((c) => c != null)); return e; };
const button = (text, onClick, cls = "btn") => { const b = el("button", { className: cls, type: "button", textContent: text }); b.addEventListener("click", onClick); return b; };

function modal(title, body, footer) {
  const root = document.getElementById("modal-root");
  const box = el("div", { className: "modal", role: "dialog", ariaModal: "true" }, el("h2", { textContent: title }), ...body, el("div", { className: "footer" }, ...footer));
  const backdrop = el("div", { className: "modal-backdrop" }, box);
  root.replaceChildren(backdrop);
  const close = () => { root.replaceChildren(); document.removeEventListener("keydown", onKey, true); };
  const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); backdrop.dispatchEvent(new Event("cancel")); } };
  document.addEventListener("keydown", onKey, true);
  backdrop.addEventListener("pointerdown", (e) => { if (e.target === backdrop) backdrop.dispatchEvent(new Event("cancel")); });
  setTimeout(() => box.querySelector("input, button")?.focus(), 0);
  return { box, backdrop, close };
}

const TVMAZE_CHOICE = "TVmaze · Free · No key needed", OMDB_CHOICE = "OMDb · Free key · IMDb ratings";

/**
 * "Playlists & metadata". Resolves to the updated settings, or null when cancelled.
 * openThemes opens the Themes dialog; importDesktop (only when STREAM.Web runs on this PC) copies the desktop app's data.
 */
export function openSettings(settings, { openThemes: showThemes = null, importDesktop = null } = {}) {
  return new Promise((resolve) => {
    let playlists = [...settings.playlists], selected = Math.min(settings.lastSelectedIndex, Math.max(0, playlists.length - 1));
    // Click a playlist to select it: the selected one loads first.
    const list = el("div", { className: "playlist-list", tabIndex: 0, role: "listbox" });
    list.setAttribute("aria-label", "Playlists");
    const render = () => {
      list.replaceChildren(...playlists.map((url, i) => {
        const row = el("div", { className: "playlist-item" + (i === selected ? " selected" : ""), textContent: url, title: url });
        row.setAttribute("role", "option"); row.setAttribute("aria-selected", i === selected);
        row.addEventListener("click", () => { selected = i; render(); });
        return row;
      }));
      if (!playlists.length) list.append(el("div", { className: "small-note", textContent: "No playlists. Add an M3U address below." }));
    };
    list.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp" || !playlists.length) return;
      e.preventDefault(); selected = Math.max(0, Math.min(playlists.length - 1, selected + (e.key === "ArrowDown" ? 1 : -1))); render();
      list.children[selected]?.scrollIntoView({ block: "nearest" });
    });
    render();
    const input = el("input", { type: "url", placeholder: "https://example.com/playlist.m3u" });
    const error = el("div", { className: "small-note" });
    const add = () => {
      const url = input.value.trim();
      try { const u = new URL(url); if (u.protocol !== "http:" && u.protocol !== "https:") throw 0; } catch { error.textContent = "Enter a valid HTTP or HTTPS playlist URL."; return; }
      if (!playlists.includes(url)) playlists.push(url);
      selected = playlists.indexOf(url); input.value = ""; error.textContent = ""; render();
    };
    const remove = () => {
      if (!playlists.length) return;
      playlists.splice(selected, 1); selected = Math.max(0, Math.min(selected, playlists.length - 1)); render();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    const loadAll = el("input", { type: "checkbox", checked: settings.loadAllPlaylists });
    const source = new Picker(el("div", { className: "picker" }), { align: "left" });
    source.setChoices([OMDB_CHOICE], TVMAZE_CHOICE);
    source.selectChoice(settings.metadataSource === "OMDb" ? OMDB_CHOICE : TVMAZE_CHOICE);
    const omdb = el("input", { type: "password", value: omdbKey(), placeholder: "Optional OMDb API key", autocomplete: "off" });
    const tmdb = el("input", { type: "password", value: tmdbKey(), placeholder: "Optional TMDb API key or read access token", autocomplete: "off" });
    const link = (text, href) => el("a", { href, target: "_blank", rel: "noopener", textContent: text });
    const label = (text) => el("div", { className: "field-label", textContent: text });
    const cancel = () => backdrop.dispatchEvent(new Event("cancel"));

    const { backdrop, close } = modal("Playlists & metadata", [
      el("p", { className: "small-note lead", textContent: "Select the playlist to load first. Changes apply when you save." }),
      list,
      label("Add playlist URL"),
      el("div", { className: "row" }, input), error,
      el("div", { className: "row wrap" }, button("+ Add URL", add), button("Remove", remove),
        el("label", { className: "choice" }, loadAll, "Then also load my other playlists")),
      el("div", { className: "panel" },
        el("div", { className: "panel-title", textContent: "Free metadata sources" }),
        el("div", { className: "row" }, source.el),
        el("p", { className: "small-note" }, "TVmaze works immediately. OMDb and TMDb are optional.", el("br"),
          "Metadata and cast photos: TVmaze (CC BY-SA) · OMDb (CC BY-NC 4.0).", el("br"),
          "Banners use the TMDB API but STREAM is not endorsed or certified by TMDB.", el("br"),
          "Keys are kept in this browser only."),
        label("Optional free OMDb key · IMDb ratings"),
        el("div", { className: "row" }, omdb),
        label("Optional free TMDb key · banner images for movies"),
        el("div", { className: "row" }, tmdb),
        el("p", { className: "small-note links" }, link("Get a free OMDb key · App limit: 900 requests/day", "https://www.omdbapi.com/apikey.aspx"), el("br"),
          link("Get a free TMDb key (API key or read access token)", "https://www.themoviedb.org/settings/api"))),
      importDesktop ? el("div", { className: "row wrap desktop-import" }, button("Import from desktop app", () => { close(); resolve(null); importDesktop(); }),
        el("span", { className: "small-note", textContent: "Copies the desktop app's playlists, favorites, watch history, scores, themes and keys from this computer into this browser." })) : null,
    ], [
      showThemes ? button("◐  Themes…", () => { close(); resolve(null); showThemes(); }, "btn themes") : null,
      button("Cancel", cancel),
      button("Save & load", () => {
        setOmdbKey(omdb.value); setTmdbKey(tmdb.value);
        close();
        resolve({ ...settings, playlists, lastSelectedIndex: selected, loadAllPlaylists: loadAll.checked, metadataSource: source.selected === OMDB_CHOICE ? "OMDb" : "TVmaze" });
      }, "btn primary"),
    ].filter(Boolean));
    backdrop.addEventListener("cancel", () => { close(); resolve(null); });
  });
}

/** Lets the person pick a theme (applied immediately) or make their own from five colors. */
export function openThemes(settings, persist) {
  const original = settings.themeName;
  const grid = el("div", { className: "theme-list" });
  const editor = el("div");
  const render = () => {
    grid.replaceChildren(...[...theme.BUILT_IN, ...settings.customThemes].map((t) => {
      const custom = settings.customThemes.includes(t);
      const tile = el("div", { className: "theme-swatch" + (t.name === settings.themeName ? " selected" : ""), tabIndex: 0, title: t.name },
        el("div", { textContent: t.name }),
        el("div", { className: "dots" }, ...[t.background, t.surface, t.accent, t.text, t.muted].map((c) => { const i = el("i"); i.style.background = c; return i; })),
        custom ? button("×", (e) => { e.stopPropagation(); settings.customThemes = settings.customThemes.filter((x) => x !== t); if (settings.themeName === t.name) choose(theme.BUILT_IN[0]); else { persist(); render(); } }, "del") : null);
      tile.style.background = t.surface; tile.style.color = t.text;
      tile.addEventListener("click", () => choose(t));
      tile.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(t); } });
      return tile;
    }));
  };
  const choose = (t) => { settings.themeName = t.name; theme.apply(t); persist(); render(); };
  const showEditor = () => {
    const base = theme.current;
    const name = el("input", { type: "text", value: "My theme", maxLength: 30 });
    const fields = ["background", "surface", "accent", "text", "muted"].map((role) => {
      const input = el("input", { type: "color", value: base[role].length === 7 ? base[role] : "#000000" });
      const value = el("span", { className: "muted", textContent: input.value.toUpperCase() });
      input.addEventListener("input", () => { value.textContent = input.value.toUpperCase(); theme.apply(palette()); });
      return { role, input, row: el("div", { className: "color-row" }, el("span", { textContent: role[0].toUpperCase() + role.slice(1) }), input, value) };
    });
    const palette = () => Object.fromEntries([["name", name.value.trim() || "My theme"], ...fields.map((f) => [f.role, f.input.value.toUpperCase()])]);
    editor.replaceChildren(el("h3", { textContent: "NEW THEME" }), el("div", { className: "row" }, name), ...fields.map((f) => f.row),
      el("div", { className: "row" },
        button("Save theme", () => {
          const p = palette(); let n = p.name, k = 2;
          while ([...theme.BUILT_IN, ...settings.customThemes].some((t) => t.name.toLowerCase() === n.toLowerCase())) n = `${p.name} ${k++}`;
          p.name = n; settings.customThemes = [...settings.customThemes, p]; editor.replaceChildren(); choose(p);
        }, "btn primary"),
        button("Discard", () => { editor.replaceChildren(); theme.apply(theme.find(settings.themeName, settings.customThemes)); })));
  };
  render();
  const { backdrop, close } = modal("Themes", [grid, el("div", { className: "row", style: "margin-top:14px" }, button("+  New theme from current colors", showEditor)), editor],
    [button("Done", () => backdrop.dispatchEvent(new Event("cancel")), "btn primary")]);
  backdrop.addEventListener("cancel", () => {
    close();
    theme.apply(theme.find(settings.themeName, settings.customThemes)); // drops an unsaved editor preview
    if (settings.themeName !== original) persist();
  });
}
