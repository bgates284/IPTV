// Virtual card grid: thousands of channels, but only the visible rows exist in the DOM. Arrow keys move,
// Enter plays, F favorites, right-click favorites; Left from the first column hands focus to the menu.
// An A to Z list gets a letter rail beside it for jumping to a letter.
import { LETTERS, cardSubtitle, cardTitle, initials, letterOf } from "./catalog.js";
import { imageUrl } from "./net.js";

export const DEFAULT_EMPTY = "Nothing to show here yet. Try another category or search, or add a playlist in Settings.";
const META = 56, LONG_PRESS_MS = 500;
// Live channels and radio stations have a star in the artwork's corner: click it to add or remove the favorite
// without opening the channel.
const hasStar = (item) => item.kind === "Live TV" || item.kind === "Radio";

export class CardGrid {
  constructor(element, { onPlay, onFavorite, onLeftEdge, onTopEdge }) {
    this.el = element; this.onPlay = onPlay; this.onFavorite = onFavorite; this.onLeftEdge = onLeftEdge; this.onTopEdge = onTopEdge;
    this.items = []; this.selected = 0; this.posterMode = false; this.emptyMessage = DEFAULT_EMPTY; this.server = false;
    /** The items are in A to Z order: show the letter rail beside the list. */
    this.alphabetical = false;
    this.inner = document.createElement("div"); this.inner.className = "grid-inner"; element.append(this.inner);
    this.empty = document.createElement("div"); this.empty.className = "grid-empty"; this.empty.hidden = true; element.append(this.empty);
    this.nodes = new Map(); this.layoutKey = "";
    this.buildRail();
    // The card at the top of the view, and how far its row is scrolled past. Hiding the list, or another width, loses the
    // browser's own scroll position, so the place is kept by card; only scrolling changes it.
    this.anchor = { index: 0, part: 0 }; this.width = 0; this.placedAt = null; this.replace = false;
    element.addEventListener("scroll", () => { this.remember(); this.schedule(); });
    new ResizeObserver(() => { if (!element.clientWidth) { this.width = 0; return; } if (element.clientWidth !== this.width) this.replace = true; this.layoutKey = ""; this.schedule(); }).observe(element);
    element.addEventListener("click", (e) => {
      if (this.suppressClick) { this.suppressClick = false; return; } // the click that ends a long press
      const i = this.indexOf(e.target); if (i < 0) return;
      this.select(i, false); this.remember();
      if (e.target.closest(".star")) this.onFavorite(this.items[i]); else this.onPlay(this.items[i]);
    });
    element.addEventListener("contextmenu", (e) => {
      const i = this.indexOf(e.target); if (i < 0) return;
      e.preventDefault();
      if (Date.now() - (this.longPressAt ?? 0) < 1000) return; // Android also reports the long press as a context menu
      this.select(i, false); this.onFavorite(this.items[i]);
    });
    // Touch: press and hold a card to favorite it (there is no right-click).
    element.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse") return;
      const i = this.indexOf(e.target); if (i < 0) return;
      const card = e.target.closest(".card"), start = [e.clientX, e.clientY];
      card.classList.add("pressed");
      const cancel = () => { clearTimeout(timer); card.classList.remove("pressed"); element.removeEventListener("pointermove", move); element.removeEventListener("pointerup", cancel); element.removeEventListener("pointercancel", cancel); element.removeEventListener("scroll", cancel); };
      const move = (m) => { if (Math.hypot(m.clientX - start[0], m.clientY - start[1]) > 10) cancel(); };
      const timer = setTimeout(() => {
        cancel(); this.longPressAt = Date.now(); this.suppressClick = true;
        setTimeout(() => { this.suppressClick = false; }, 800);
        navigator.vibrate?.(15);
        this.select(i, false); this.onFavorite(this.items[i], true);
      }, LONG_PRESS_MS);
      element.addEventListener("pointermove", move); element.addEventListener("pointerup", cancel); element.addEventListener("pointercancel", cancel); element.addEventListener("scroll", cancel, { passive: true });
    });
    element.addEventListener("keydown", (e) => this.key(e));
  }
  indexOf(target) { const card = target.closest?.(".card"); return card ? Number(card.dataset.index) : -1; }

  setItems(items, keepScroll = false) {
    this.items = [...items];
    if (keepScroll) this.replace = true; else { this.el.scrollTop = 0; this.selected = 0; this.anchor = { index: 0, part: 0 }; this.placedAt = null; this.replace = this.replace || !this.el.clientWidth; }
    this.selected = Math.min(this.selected, Math.max(0, this.items.length - 1));
    this.indexLetters();
    this.clearNodes(); this.layoutKey = ""; this.render();
  }
  /** Redraws cards in place (titles, favorites, progress) without moving the scroll position. */
  refresh() { this.clearNodes(); this.render(); }
  clearNodes() { for (const n of this.nodes.values()) n.remove(); this.nodes.clear(); }
  schedule() { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); }); }

  /** Notes the place in the list, unless it is hidden, being laid out, or was put there by render(). */
  remember() {
    const at = this.el.scrollTop, m = this.m;
    if (!m || this.replace || this.el.clientWidth !== this.width || (this.placedAt != null && Math.abs(at - this.placedAt) < 1)) return;
    const row = Math.floor(at / m.rowH);
    this.anchor = { index: row * m.columns, part: at / m.rowH - row }; this.placedAt = null;
  }

  metrics() {
    // The list is padded so the cards at its edges have room for their outline (see .grid in app.css).
    const style = getComputedStyle(this.el);
    const width = Math.max(1, this.el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 2);
    // Phones: smaller cards (two channels or three posters across) and tighter gaps.
    const narrow = width < 600, gap = narrow ? 10 : 16;
    const min = this.posterMode ? (narrow ? 104 : 170) : (narrow ? 150 : 236);
    const columns = Math.max(1, Math.floor((width + gap) / (min + gap)));
    const cardW = (width - gap * (columns - 1)) / columns;
    const artH = this.posterMode ? cardW * 1.5 : cardW * 9 / 16;
    return { columns, cardW, artH, gap, cardH: artH + META, rowH: artH + META + gap };
  }

  render() {
    if (!this.el.clientWidth) return; // hidden: laid out when it is shown again
    const m = this.metrics(); this.m = m; this.width = this.el.clientWidth;
    const rows = Math.ceil(this.items.length / m.columns);
    this.inner.style.height = Math.max(0, rows * m.rowH - m.gap + 4) + "px";
    const key = `${m.columns}:${m.cardW.toFixed(1)}:${this.posterMode}`;
    if (key !== this.layoutKey) { this.layoutKey = key; this.clearNodes(); }
    this.empty.hidden = this.items.length > 0; this.empty.textContent = this.emptyMessage;
    if (this.replace) {
      this.replace = false;
      this.el.scrollTop = (Math.floor(this.anchor.index / m.columns) + this.anchor.part) * m.rowH; this.placedAt = this.el.scrollTop;
    }
    const top = this.el.scrollTop, height = this.el.clientHeight;
    const first = Math.max(0, Math.floor(top / m.rowH) - 1), last = Math.min(rows - 1, Math.ceil((top + height) / m.rowH) + 1);
    const wanted = new Set();
    for (let r = first; r <= last; r++)
      for (let c = 0; c < m.columns; c++) {
        const i = r * m.columns + c;
        if (i >= this.items.length) break;
        wanted.add(i);
        if (!this.nodes.has(i)) { const node = this.build(i, m); node.style.transform = ""; node.style.left = c * (m.cardW + m.gap) + "px"; node.style.top = r * m.rowH + "px"; this.inner.append(node); this.nodes.set(i, node); }
      }
    for (const [i, node] of this.nodes) if (!wanted.has(i)) { node.remove(); this.nodes.delete(i); }
    this.updateRail(rows * m.rowH, top, height);
  }

  build(i, m) {
    const item = this.items[i];
    const card = document.createElement("div");
    card.className = "card" + (this.posterMode ? " poster" : "") + (item.kind === "Folder" ? " folder" : "") + (i === this.selected ? " selected" : "");
    card.dataset.index = i; card.setAttribute("role", "option");
    card.style.width = m.cardW + "px"; card.style.height = m.cardH + "px";
    const art = document.createElement("div"); art.className = "art"; art.style.height = m.artH + "px";
    const fallback = () => { art.replaceChildren(Object.assign(document.createElement("div"), { className: "initials", textContent: item.kind === "Folder" ? "◉" : initials(item.name) })); };
    if (item.artworkUrl && item.kind !== "Folder") {
      const img = document.createElement("img");
      img.loading = "lazy"; img.decoding = "async"; img.referrerPolicy = "no-referrer"; img.alt = "";
      img.onerror = fallback; img.src = imageUrl(item.artworkUrl, this.server);
      art.append(img);
    } else fallback();
    card.append(art);
    if (item.progress > 0) {
      const bar = document.createElement("div"); bar.className = "progress"; bar.style.top = (m.artH - 4) + "px";
      const fill = document.createElement("i"); fill.style.width = Math.min(100, item.progress * 100) + "%"; bar.append(fill); card.append(bar);
    }
    const meta = document.createElement("div"); meta.className = "meta";
    const title = document.createElement("div"); title.className = "title"; title.textContent = cardTitle(item); title.title = item.name;
    const sub = document.createElement("div"); sub.className = "sub"; sub.textContent = cardSubtitle(item);
    meta.append(title, sub); card.append(meta);
    if (hasStar(item)) {
      const star = Object.assign(document.createElement("button"), { type: "button", className: "star" + (item.favorite ? " on" : ""), textContent: item.favorite ? "★" : "☆", tabIndex: -1 });
      star.title = item.favorite ? "Remove from Favorites" : "Add to Favorites"; star.setAttribute("aria-label", star.title);
      card.append(star);
    } else if (item.favorite) card.append(Object.assign(document.createElement("div"), { className: "fav", textContent: "★" }));
    return card;
  }

  select(i, scroll = true) {
    if (!this.items.length) return;
    i = Math.max(0, Math.min(this.items.length - 1, i));
    this.nodes.get(this.selected)?.classList.remove("selected");
    this.selected = i;
    this.nodes.get(i)?.classList.add("selected");
    if (scroll && this.m) {
      const row = Math.floor(i / this.m.columns), y = row * this.m.rowH;
      if (y < this.el.scrollTop) this.el.scrollTop = y;
      else if (y + this.m.cardH > this.el.scrollTop + this.el.clientHeight) this.el.scrollTop = y + this.m.cardH - this.el.clientHeight + 4;
      this.remember();
    }
  }

  key(e) {
    if (!this.items.length || !this.m) return;
    const cols = this.m.columns, rowsVisible = Math.max(1, Math.floor(this.el.clientHeight / this.m.rowH));
    const moves = { ArrowRight: 1, ArrowDown: cols, ArrowUp: -cols, PageDown: cols * rowsVisible, PageUp: -cols * rowsVisible };
    if (e.key === "ArrowLeft") {
      if (this.selected % cols === 0) { this.onLeftEdge?.(); } else this.select(this.selected - 1);
    } else if (e.key === "ArrowUp" && this.selected < cols) { if (!this.onTopEdge?.()) return; // out of the cards, to what is above
    } else if (e.key in moves) this.select(this.selected + moves[e.key]);
    else if (e.key === "Home") this.select(0);
    else if (e.key === "End") this.select(this.items.length - 1);
    else if (e.key === "Enter") this.onPlay(this.items[this.selected]);
    else if (e.key === "f" || e.key === "F") this.onFavorite(this.items[this.selected]);
    else return;
    e.preventDefault();
  }

  // ---- Letter rail ----------------------------------------------------------------------------------------
  // "#" and A to Z beside the list. Click or drag along it to jump; letters with no titles are dimmed and the
  // letter at the top of the view is highlighted.
  buildRail() {
    const wrap = document.createElement("div"); wrap.className = "grid-wrap";
    this.el.before(wrap);
    this.rail = document.createElement("div"); this.rail.className = "letter-rail"; this.rail.hidden = true;
    this.rail.setAttribute("aria-label", "Jump to letter");
    this.railLetters = [...LETTERS].map((letter) => Object.assign(document.createElement("span"), { textContent: letter }));
    this.rail.append(...this.railLetters);
    wrap.append(this.el, this.rail);
    this.letterStart = new Array(LETTERS.length).fill(-1); this.currentLetter = -1;
    let dragging = false, last = -1;
    const at = (e) => {
      const box = this.railLetters[0].getBoundingClientRect(), end = this.railLetters[LETTERS.length - 1].getBoundingClientRect();
      const row = (end.bottom - box.top) / LETTERS.length;
      return Math.max(0, Math.min(LETTERS.length - 1, Math.floor((e.clientY - box.top) / Math.max(1, row))));
    };
    const choose = (e) => { const rank = at(e); if (rank !== last) { last = rank; this.jumpToLetter(rank); } };
    this.rail.addEventListener("pointerdown", (e) => { e.preventDefault(); dragging = true; last = -1; this.rail.setPointerCapture(e.pointerId); choose(e); });
    this.rail.addEventListener("pointermove", (e) => { if (dragging) choose(e); });
    const stop = () => { dragging = false; };
    this.rail.addEventListener("pointerup", stop); this.rail.addEventListener("pointercancel", stop);
    this.rail.addEventListener("wheel", (e) => { this.el.scrollTop += e.deltaY; }, { passive: true });
  }
  /** Where each letter's titles start, for the rail. */
  indexLetters() {
    this.letterStart.fill(-1);
    if (!this.alphabetical) return;
    for (let i = 0; i < this.items.length; i++) {
      const item = this.items[i];
      if (item.kind === "Folder") continue;
      const rank = LETTERS.indexOf(letterOf(item));
      if (this.letterStart[rank] < 0) this.letterStart[rank] = i;
    }
    this.railLetters.forEach((span, rank) => span.classList.toggle("none", this.letterStart[rank] < 0));
  }
  updateRail(contentHeight, top, height) {
    // The rail needs room for its 27 letters and only helps when the list scrolls.
    const show = this.alphabetical && height >= LETTERS.length * 12 && contentHeight > height;
    if (this.rail.hidden === show) this.rail.hidden = !show; // the list's width changes, and it is laid out again
    if (!show || !this.m) return;
    let i = Math.floor(top / this.m.rowH) * this.m.columns;
    if (this.items[i]?.kind === "Folder") i++;
    const rank = this.items[i] ? LETTERS.indexOf(letterOf(this.items[i])) : -1;
    if (rank === this.currentLetter) return;
    this.railLetters[this.currentLetter]?.classList.remove("current");
    this.currentLetter = rank;
    this.railLetters[rank]?.classList.add("current");
  }
  /** Scrolls to the first card under the letter (or the next letter that has any) and selects it for the arrow keys. */
  jumpToLetter(rank) {
    if (!this.m) return;
    let index = -1;
    for (let r = rank; r < LETTERS.length && index < 0; r++) index = this.letterStart[r];
    if (index < 0) return;
    this.select(index, false);
    this.el.scrollTop = Math.floor(index / this.m.columns) * this.m.rowH;
    this.render();
    this.select(index, false);
  }
}

// A rounded drop-down list of choices; arrow keys, Enter and Escape. "All categories" (or the given default) comes
// first. Longer lists get a search box at the top that filters the choices as you type; the first choice always
// stays, so the filter can be cleared in one click.
const SEARCH_FROM = 9; // lists this long or longer get the search box
export class Picker {
  constructor(element, { onChange, align = "right" } = {}) {
    this.el = element; this.onChange = onChange; this.choices = []; this.allLabel = "All categories"; this.selected = this.allLabel;
    this.button = document.createElement("button"); this.button.className = "btn"; this.button.type = "button";
    this.label = document.createElement("span"); this.button.append(this.label, Object.assign(document.createElement("b"), { textContent: "▾" }));
    this.pop = document.createElement("div"); this.pop.className = "picker-pop" + (align === "left" ? " left" : ""); this.pop.hidden = true; this.pop.tabIndex = -1;
    this.filter = Object.assign(document.createElement("input"), { type: "search", className: "picker-search", placeholder: "Search…", autocomplete: "off", spellcheck: false });
    this.filter.setAttribute("aria-label", "Search the list");
    this.filter.addEventListener("input", () => this.fill(this.filter.value));
    this.options = document.createElement("section");
    this.pop.append(this.filter, this.options);
    this.shown = [];
    element.append(this.button, this.pop);
    this.button.addEventListener("click", () => this.pop.hidden ? this.open() : this.close());
    this.options.addEventListener("click", (e) => { const d = e.target.closest("div[data-i]"); if (d) this.choose(this.shown[Number(d.dataset.i)]); });
    this.pop.addEventListener("keydown", (e) => this.key(e));
    document.addEventListener("pointerdown", (e) => { if (!element.contains(e.target)) this.close(); });
    this.update();
  }
  get list() { return [this.allLabel, ...this.choices]; }
  /** Sorted, distinct categories; keeps the selection if it is still offered. */
  setCategories(values) {
    const seen = new Map();
    for (const v of values) if (v && !seen.has(v.toLowerCase())) seen.set(v.toLowerCase(), v);
    this.setChoices([...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })), "All categories");
  }
  setChoices(choices, allLabel) {
    this.choices = choices; this.allLabel = allLabel;
    if (!this.list.some((c) => c.toLowerCase() === this.selected.toLowerCase())) this.selected = allLabel;
    this.update();
  }
  selectChoice(value) { const match = this.list.find((c) => c.toLowerCase() === value.toLowerCase()); if (match) { this.selected = match; this.update(); } }
  update() { this.label.textContent = this.selected; this.button.title = this.selected; }
  choose(value) { this.close(); this.button.focus(); if (value !== this.selected) { this.selected = value; this.update(); this.onChange?.(value); } }
  open() {
    const searchable = this.list.length >= SEARCH_FROM;
    this.filter.hidden = !searchable; this.filter.value = "";
    this.fill("");
    this.pop.hidden = false; (searchable ? this.filter : this.pop).focus();
    this.options.children[this.focus]?.scrollIntoView({ block: "nearest" });
  }
  // The first choice stays at the top; the others are those containing the search text.
  fill(text) {
    const q = text.trim().toLowerCase();
    this.shown = q ? [this.allLabel, ...this.choices.filter((c) => c.toLowerCase().includes(q))] : this.list;
    // With a search typed, Enter takes the best match rather than the "All …" choice above it.
    this.focus = q ? Math.min(1, this.shown.length - 1) : Math.max(0, this.shown.indexOf(this.selected));
    this.options.replaceChildren(...this.shown.map((c, i) => {
      const d = document.createElement("div");
      d.textContent = c; d.title = c; d.dataset.i = i;
      d.className = (c === this.selected ? "selected" : "") + (i === this.focus ? " focus" : "");
      return d;
    }));
  }
  close() { this.pop.hidden = true; }
  key(e) {
    const n = this.shown.length;
    if (e.key === "Escape") { this.close(); this.button.focus(); }
    else if (e.key === "Enter") this.choose(this.shown[this.focus]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      this.options.children[this.focus]?.classList.remove("focus");
      this.focus = (this.focus + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      this.options.children[this.focus]?.classList.add("focus"); this.options.children[this.focus]?.scrollIntoView({ block: "nearest" });
    } else {
      // Typing while the list has focus goes to the search box.
      if (!this.filter.hidden && e.target !== this.filter && e.key.length === 1 && !e.ctrlKey && !e.metaKey) this.filter.focus();
      e.stopPropagation(); // the page's own shortcuts (Space pauses, F favorites) don't apply in here
      return;
    }
    e.preventDefault(); e.stopPropagation();
  }
}
