// Virtual card grid: thousands of channels, but only the visible rows exist in the DOM. Arrow keys move,
// Enter plays, F favorites, right-click favorites; Left from the first column hands focus to the menu.
import { cardSubtitle, cardTitle, initials } from "./catalog.js";
import { imageUrl } from "./net.js";

export const DEFAULT_EMPTY = "Nothing to show here yet. Try another category or search, or add a playlist in Settings.";
const META = 56, LONG_PRESS_MS = 500;

export class CardGrid {
  constructor(element, { onPlay, onFavorite, onLeftEdge }) {
    this.el = element; this.onPlay = onPlay; this.onFavorite = onFavorite; this.onLeftEdge = onLeftEdge;
    this.items = []; this.selected = 0; this.posterMode = false; this.emptyMessage = DEFAULT_EMPTY; this.server = false;
    this.inner = document.createElement("div"); this.inner.className = "grid-inner"; element.append(this.inner);
    this.empty = document.createElement("div"); this.empty.className = "grid-empty"; this.empty.hidden = true; element.append(this.empty);
    this.nodes = new Map(); this.layoutKey = "";
    element.addEventListener("scroll", () => this.schedule());
    new ResizeObserver(() => { this.layoutKey = ""; this.schedule(); }).observe(element);
    element.addEventListener("click", (e) => {
      if (this.suppressClick) { this.suppressClick = false; return; } // the click that ends a long press
      const i = this.indexOf(e.target); if (i >= 0) { this.select(i, false); this.onPlay(this.items[i]); }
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
    if (!keepScroll) { this.el.scrollTop = 0; this.selected = 0; }
    this.selected = Math.min(this.selected, Math.max(0, this.items.length - 1));
    this.clearNodes(); this.layoutKey = ""; this.render();
  }
  /** Redraws cards in place (titles, favorites, progress) without moving the scroll position. */
  refresh() { this.clearNodes(); this.render(); }
  clearNodes() { for (const n of this.nodes.values()) n.remove(); this.nodes.clear(); }
  schedule() { if (!this.frame) this.frame = requestAnimationFrame(() => { this.frame = 0; this.render(); }); }

  metrics() {
    const width = Math.max(1, this.el.clientWidth - 6);
    // Phones: smaller cards (two channels or three posters across) and tighter gaps.
    const narrow = width < 600, gap = narrow ? 10 : 16;
    const min = this.posterMode ? (narrow ? 104 : 170) : (narrow ? 150 : 236);
    const columns = Math.max(1, Math.floor((width + gap) / (min + gap)));
    const cardW = (width - gap * (columns - 1)) / columns;
    const artH = this.posterMode ? cardW * 1.5 : cardW * 9 / 16;
    return { columns, cardW, artH, gap, cardH: artH + META, rowH: artH + META + gap };
  }

  render() {
    const m = this.metrics(); this.m = m;
    const rows = Math.ceil(this.items.length / m.columns);
    this.inner.style.height = Math.max(0, rows * m.rowH - m.gap + 4) + "px";
    const key = `${m.columns}:${m.cardW.toFixed(1)}:${this.posterMode}`;
    if (key !== this.layoutKey) { this.layoutKey = key; this.clearNodes(); }
    this.empty.hidden = this.items.length > 0; this.empty.textContent = this.emptyMessage;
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
    if (item.favorite) card.append(Object.assign(document.createElement("div"), { className: "fav", textContent: "★" }));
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
    }
  }

  key(e) {
    if (!this.items.length || !this.m) return;
    const cols = this.m.columns, rowsVisible = Math.max(1, Math.floor(this.el.clientHeight / this.m.rowH));
    const moves = { ArrowRight: 1, ArrowDown: cols, ArrowUp: -cols, PageDown: cols * rowsVisible, PageUp: -cols * rowsVisible };
    if (e.key === "ArrowLeft") {
      if (this.selected % cols === 0) { this.onLeftEdge?.(); } else this.select(this.selected - 1);
    } else if (e.key in moves) this.select(this.selected + moves[e.key]);
    else if (e.key === "Home") this.select(0);
    else if (e.key === "End") this.select(this.items.length - 1);
    else if (e.key === "Enter") this.onPlay(this.items[this.selected]);
    else if (e.key === "f" || e.key === "F") this.onFavorite(this.items[this.selected]);
    else return;
    e.preventDefault();
  }
}

// Rounded popup list of choices; arrow keys, Enter and Escape. "All categories" (or the given default) first.
export class Picker {
  constructor(element, { onChange, align = "right" } = {}) {
    this.el = element; this.onChange = onChange; this.choices = []; this.allLabel = "All categories"; this.selected = this.allLabel;
    this.button = document.createElement("button"); this.button.className = "btn"; this.button.type = "button";
    this.label = document.createElement("span"); this.button.append(this.label, Object.assign(document.createElement("b"), { textContent: "▾" }));
    this.pop = document.createElement("div"); this.pop.className = "picker-pop" + (align === "left" ? " left" : ""); this.pop.hidden = true; this.pop.tabIndex = -1;
    element.append(this.button, this.pop);
    this.button.addEventListener("click", () => this.pop.hidden ? this.open() : this.close());
    this.pop.addEventListener("click", (e) => { const d = e.target.closest("div[data-i]"); if (d) this.choose(this.list[Number(d.dataset.i)]); });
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
    this.focus = Math.max(0, this.list.indexOf(this.selected));
    this.pop.replaceChildren(...this.list.map((c, i) => {
      const d = document.createElement("div");
      d.textContent = c; d.title = c; d.dataset.i = i;
      d.className = (c === this.selected ? "selected" : "") + (i === this.focus ? " focus" : "");
      return d;
    }));
    this.pop.hidden = false; this.pop.focus();
    this.pop.children[this.focus]?.scrollIntoView({ block: "nearest" });
  }
  close() { this.pop.hidden = true; }
  key(e) {
    const n = this.list.length;
    if (e.key === "Escape") { this.close(); this.button.focus(); }
    else if (e.key === "Enter") this.choose(this.list[this.focus]);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      this.pop.children[this.focus]?.classList.remove("focus");
      this.focus = (this.focus + (e.key === "ArrowDown" ? 1 : -1) + n) % n;
      this.pop.children[this.focus]?.classList.add("focus"); this.pop.children[this.focus]?.scrollIntoView({ block: "nearest" });
    } else return;
    e.preventDefault(); e.stopPropagation();
  }
}
