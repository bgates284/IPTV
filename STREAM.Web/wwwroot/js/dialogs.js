// Settings (playlists, metadata source, OMDb key) and Themes dialogs.
import * as theme from "./theme.js";
import { omdbKey, setOmdbKey } from "./metadata.js";
import { DEFAULT_PLAYLIST } from "./store.js";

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

/** Resolves to the updated settings, or null when cancelled. */
export function openSettings(settings, importDesktop = null) {
  return new Promise((resolve) => {
    let playlists = [...settings.playlists], selected = Math.min(settings.lastSelectedIndex, Math.max(0, playlists.length - 1));
    const list = el("div", { className: "playlist-list" });
    const render = () => {
      list.replaceChildren(...playlists.map((url, i) => {
        const radio = el("input", { type: "radio", name: "active-playlist", checked: i === selected, title: "Load this playlist first" });
        radio.addEventListener("change", () => { selected = i; });
        return el("div", { className: "playlist-item" }, radio, el("div", { className: "url", textContent: url, title: url }),
          button("Remove", () => { playlists.splice(i, 1); if (selected >= playlists.length) selected = Math.max(0, playlists.length - 1); render(); }));
      }));
      if (!playlists.length) list.append(el("div", { className: "small-note", textContent: "No playlists. Add an M3U address below." }));
    };
    render();
    const input = el("input", { type: "url", placeholder: "https://example.com/playlist.m3u" });
    const error = el("div", { className: "small-note" });
    const add = () => {
      const url = input.value.trim();
      try { const u = new URL(url); if (u.protocol !== "http:" && u.protocol !== "https:") throw 0; } catch { error.textContent = "Enter an http:// or https:// address."; return; }
      if (playlists.includes(url)) { error.textContent = "That playlist is already listed."; return; }
      playlists.push(url); selected = playlists.length - 1; input.value = ""; error.textContent = ""; render();
    };
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); add(); } });
    const loadAll = el("input", { type: "checkbox", checked: settings.loadAllPlaylists });
    const tvmaze = el("input", { type: "radio", name: "metadata", checked: settings.metadataSource !== "OMDb" });
    const omdb = el("input", { type: "radio", name: "metadata", checked: settings.metadataSource === "OMDb" });
    const key = el("input", { type: "password", value: omdbKey(), placeholder: "OMDb API key (optional)", autocomplete: "off" });
    const link = (text, href) => el("a", { href, target: "_blank", rel: "noopener", textContent: text });

    const { backdrop, close } = modal("Settings", [
      el("h3", { textContent: "PLAYLISTS" }), list,
      el("div", { className: "row" }, input, button("Add", add)), error,
      el("div", { className: "row" }, button("Add the free iptv-org playlist", () => { if (!playlists.includes(DEFAULT_PLAYLIST)) { playlists.push(DEFAULT_PLAYLIST); render(); } })),
      el("label", { className: "choice" }, loadAll, "After the selected playlist, also load the others and merge them in"),
      el("p", { className: "small-note", textContent: "The selected playlist loads first. Availability of individual streams depends on their provider." }),
      el("h3", { textContent: "FREE METADATA SOURCES" }),
      el("label", { className: "choice" }, tvmaze, "TVmaze · Free · No key needed"),
      el("label", { className: "choice" }, omdb, "OMDb · Free key · IMDb ratings and movie details"),
      el("div", { className: "row" }, key),
      el("p", { className: "small-note" }, "Request a free key from ", link("OMDb", "https://www.omdbapi.com/apikey.aspx"),
        " (a separate service, not affiliated with IMDb). The key is kept in this browser's local storage, never in settings exports. The app uses at most 900 uncached requests per day. Clear the field and save to remove it. A saved key also enables movie details; series use OMDb only when it is selected above."),
      importDesktop ? el("h3", { textContent: "DESKTOP APP" }) : null,
      importDesktop ? el("div", { className: "row" }, button("Import from desktop app", () => { close(); resolve(null); importDesktop(); })) : null,
      importDesktop ? el("p", { className: "small-note", textContent: "Copies the desktop STREAM app's playlists, favorites, watch history, radio favorites, scores, themes and OMDb key from this computer into this browser." }) : null,
    ], [
      button("Cancel", () => backdrop.dispatchEvent(new Event("cancel"))),
      button("Save", () => {
        setOmdbKey(key.value);
        close();
        resolve({ ...settings, playlists, lastSelectedIndex: selected, loadAllPlaylists: loadAll.checked, metadataSource: omdb.checked ? "OMDb" : "TVmaze" });
      }, "btn primary"),
    ]);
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
