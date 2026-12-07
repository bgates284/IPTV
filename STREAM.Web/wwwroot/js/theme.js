// Themes: five base colors per theme; every other shade is derived, as in the desktop Theme class.
export const BUILT_IN = [
  { name: "Midnight", background: "#0F111A", surface: "#181B28", accent: "#00F2FE", text: "#FFFFFF", muted: "#8C92AC" },
  { name: "Ember", background: "#140F0E", surface: "#221917", accent: "#FF7A45", text: "#FFF4EE", muted: "#A8948C" },
  { name: "Forest", background: "#0C1310", surface: "#15201B", accent: "#4ADE80", text: "#F0FFF6", muted: "#8BA597" },
  { name: "Royal", background: "#100D1B", surface: "#1C1730", accent: "#A78BFA", text: "#F5F3FF", muted: "#9C94B8" },
  { name: "Rose", background: "#150D12", surface: "#24161E", accent: "#FF5C9D", text: "#FFF0F6", muted: "#A88E9B" },
  { name: "Graphite", background: "#111111", surface: "#1D1D1F", accent: "#F5C542", text: "#F5F5F5", muted: "#9A9A9E" },
  { name: "Ocean", background: "#0A1220", surface: "#122036", accent: "#3B9EFF", text: "#EEF5FF", muted: "#8A9BB5" },
  { name: "Daylight", background: "#EEF1F6", surface: "#FFFFFF", accent: "#0A6CFF", text: "#141821", muted: "#5F6878" },
];

const parse = (hex, fallback) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex).trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255];
};
const hex = (c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");
export const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
export const isLight = (c) => (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 > 150;

export let current = { ...BUILT_IN[0] };
export const colors = {}; // rgb arrays for canvas drawing (games)

export function apply(palette) {
  const d = BUILT_IN[0];
  const bg = parse(palette.background, parse(d.background)), surface = parse(palette.surface, parse(d.surface));
  const accent = parse(palette.accent, parse(d.accent)), text = parse(palette.text, [255, 255, 255]), muted = parse(palette.muted, [128, 128, 128]);
  const light = isLight(surface);
  const roles = {
    bg, surface, accent, text, muted,
    raised: light ? mix(bg, text, 0.06) : mix(surface, text, 0.045),
    hover: light ? mix(bg, text, 0.12) : mix(surface, text, 0.1),
    input: light ? mix(bg, text, 0.03) : mix(bg, surface, 0.45),
    border: mix(surface, text, light ? 0.18 : 0.16),
    active: mix(surface, accent, light ? 0.14 : 0.18),
    track: mix(surface, text, 0.03),
    thumb: mix(surface, accent, 0.5),
    initials: mix(text, accent, 0.2),
    "art-end": mix(bg, surface, 0.6),
    "on-accent": isLight(accent) ? [15, 17, 26] : [255, 255, 255],
  };
  const style = document.documentElement.style;
  for (const [name, value] of Object.entries(roles)) { style.setProperty("--" + name, hex(value)); colors[name] = value; }
  style.colorScheme = isLight(bg) ? "light" : "dark";
  current = { ...palette };
}

export function find(name, custom) { return [...BUILT_IN, ...custom].find((t) => t.name === name) ?? BUILT_IN[0]; }
