// Works a Minesweeper board out the way a careful player does, from the numbers showing. It is used to make boards that
// never need a guess, and to give hints.

/** The squares around each square, for a board `w` by `h`. */
export function neighbours(w, h) {
  const around = [];
  for (let i = 0; i < w * h; i++) {
    const x = i % w, y = (i / w) | 0, list = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++)
      if ((dx || dy) && x + dx >= 0 && x + dx < w && y + dy >= 0 && y + dy < h) list.push((y + dy) * w + x + dx);
    around.push(list);
  }
  return around;
}
export const countAll = (mines, around) => around.map((list) => list.reduce((n, j) => n + mines[j], 0));

/**
 * What can be proved: { safe, mines }, lists of squares. `open[i]` says a square shows its number `num[i]`, and `known[i]`
 * that it has already been proved a mine. Easy proofs are tried first, so harder ones are only made when needed.
 */
export function deduce(open, num, known, around, total) {
  const safe = new Set(), mines = new Set(), edge = [], at = new Map();
  let covered = 0, left = total;
  for (let i = 0; i < open.length; i++) {
    if (!open[i]) { if (known[i]) left--; else covered++; continue; }
    if (!num[i]) continue;
    const cells = []; let need = num[i];
    for (const j of around[i]) if (known[j]) need--; else if (!open[j]) cells.push(j);
    if (!cells.length) continue;
    if (need === 0) cells.forEach((c) => safe.add(c)); else if (need === cells.length) cells.forEach((c) => mines.add(c));
    at.set(i, edge.length); edge.push({ i, cells, need });
  }
  if (safe.size || mines.size) return { safe: [...safe], mines: [...mines] };
  // The mine counter, at the end.
  if (covered && (left === 0 || left === covered)) { const rest = []; for (let i = 0; i < open.length; i++) if (!open[i] && !known[i]) rest.push(i); return left ? { safe: [], mines: rest } : { safe: rest, mines: [] }; }
  // Two numbers that share squares: when one needs more than the other by as many squares as only it has, those are all
  // mines, and the squares only the other has are all safe.
  for (const a of edge) {
    const near = new Set(); for (const c of a.cells) for (const j of around[c]) if (j !== a.i && at.has(j)) near.add(at.get(j));
    for (const k of near) {
      const b = edge[k], onlyA = a.cells.filter((c) => !b.cells.includes(c));
      if (a.need - b.need !== onlyA.length) continue;
      onlyA.forEach((c) => mines.add(c)); for (const c of b.cells) if (!a.cells.includes(c)) safe.add(c);
    }
  }
  return { safe: [...safe], mines: [...mines] };
}

/** Plays a board from `start`; returns what was opened and proved, and whether that was everything. */
export function solve(mines, num, around, start, total) {
  const n = mines.length, open = new Uint8Array(n), known = new Uint8Array(n); let opened = 0;
  const dig = (i) => { const stack = [i]; while (stack.length) { const c = stack.pop(); if (open[c]) continue; open[c] = 1; opened++; if (!num[c]) for (const j of around[c]) if (!open[j]) stack.push(j); } };
  dig(start);
  while (opened < n - total) {
    const found = deduce(open, num, known, around, total);
    if (!found.safe.length && !found.mines.length) break;
    found.mines.forEach((i) => { known[i] = 1; }); found.safe.forEach(dig);
  }
  return { open, known, solved: opened === n - total };
}

/**
 * Lays `total` mines so the board can be solved from `start` without a guess; the square there and those around it are
 * clear. Where the solver gets stuck, a mine beside the stuck part is moved elsewhere and it tries again. `fair` is
 * false if no such board turned up in `ms`.
 */
export function makeBoard(w, h, total, start, ms = 1500) {
  const around = neighbours(w, h), n = w * h, clear = new Set([start, ...around[start]]), end = performance.now() + ms, pick = (list) => list[(Math.random() * list.length) | 0];
  let mines, num, tries = 0;
  do {
    const free = []; for (let i = 0; i < n; i++) if (!clear.has(i)) free.push(i);
    for (let i = free.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [free[i], free[j]] = [free[j], free[i]]; }
    mines = new Uint8Array(n); free.slice(0, total).forEach((i) => { mines[i] = 1; }); num = countAll(mines, around);
    for (let fix = 0; fix < 80 && performance.now() < end; fix++) {
      tries++;
      const s = solve(mines, num, around, start, total); if (s.solved) return { mines, num, around, fair: true, tries };
      const beside = [], away = [], other = [];
      for (let i = 0; i < n; i++) if (!s.open[i] && !s.known[i]) { const edge = around[i].some((j) => s.open[j]); if (mines[i]) { if (edge) beside.push(i); else other.push(i); } else if (!edge && !clear.has(i)) away.push(i); }
      // Nothing left away from the edge to swap with: use any free covered or opened square instead.
      if (!away.length) for (let i = 0; i < n; i++) if (!mines[i] && !clear.has(i)) away.push(i);
      const from = pick(beside.length ? beside : other); if (from === undefined || !away.length) break;
      mines[from] = 0; mines[pick(away)] = 1; num = countAll(mines, around);
    }
  } while (performance.now() < end);
  return { mines, num, around, fair: false, tries };
}
