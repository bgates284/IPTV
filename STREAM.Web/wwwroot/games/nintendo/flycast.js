// The Dreamcast emulator's web build was made without its zip library and stops where it needs one: to unpack the
// Dreamcast's font, which it carries inside itself and uses when there is no original start-up program. This gives it
// the few zip functions that takes.

/** What to add to the emulator's settings before it starts; heap() is its memory, once it has started. */
export function withZip(heap) {
  const things = [null], add = (thing) => things.push(thing) - 1; // the emulator is handed numbers for them
  const number = (n, like) => (typeof like === "bigint" ? BigInt(n) : n);
  const functions = {
    _zip_source_buffer_create: (at, size) => add(new Uint8Array(heap().slice(at, at + Number(size)))),
    _zip_open_from_source: (source) => { try { return add(entries(things[source])); } catch { return 0; } },
    _zip_source_free: () => {},
    _zip_get_num_entries: (zip) => BigInt(things[zip].length),
    _zip_fopen_index: (zip, index) => { const entry = things[zip][Number(index)]; return entry ? add({ data: entry.method ? inflate(entry.packed, entry.size) : entry.packed, at: 0 }) : 0; },
    _zip_stat_index(zip, index, ...rest) {
      const entry = things[zip][Number(index)], at = rest.at(-1); if (!entry) return -1;
      const stat = new DataView(heap().buffer, at, 64); for (let i = 0; i < 64; i += 4) stat.setUint32(i, 0, true); // zip_stat_t
      stat.setUint32(24, entry.size, true); stat.setUint32(32, entry.packed.length, true); stat.setUint32(48, entry.crc, true);
      return 0;
    },
    _zip_fread(file, to, length) {
      const f = things[file], part = f.data.subarray(f.at, f.at + Number(length)); heap().set(part, to); f.at += part.length;
      return number(part.length, length);
    },
    _zip_fclose: (file) => { things[file] = null; return 0; },
    _zip_close: (zip) => { things[zip] = null; return 0; },
  };
  return (imports) => { for (const group of Object.values(imports)) for (const key in group) if (functions[group[key]?.name]) group[key] = functions[group[key].name]; };
}

/** RetroArch asks the graphics about something this kind lacks, and gives up over the "invalid enum" that earns: keep that one to ourselves. */
export function calmGraphics(canvas) {
  const open = canvas.getContext.bind(canvas);
  canvas.getContext = (...how) => {
    const gl = open(...how); if (!gl?.getError || gl.calm) return gl;
    const ask = gl.getError.bind(gl); gl.calm = true; gl.getError = () => { const error = ask(); return error === gl.INVALID_ENUM ? gl.NO_ERROR : error; };
    return gl;
  };
}

/** The whole memory card. The emulator is slow to finish writing its file, but a snapshot has all of it: the part that is most like the file. */
export function wholeCard(file, snapshot) {
  const root = 255 * 512; let best = null, most = file.length * 0.9; // a card's last block begins with sixteen 0x55s
  for (let at = snapshot.indexOf(0x55); at >= 0; at = snapshot.indexOf(0x55, at + 1)) {
    let n = 1; while (n < 16 && snapshot[at + n] === 0x55) n++;
    if (n === 16 && at >= root) {
      const card = snapshot.subarray(at - root, at - root + file.length); let same = 0;
      for (let i = 0; i < card.length; i++) if (card[i] === file[i]) same++;
      if (same > most) { most = same; best = card; }
    }
    at += n - 1;
  }
  return best ? best.slice() : file;
}

function entries(bytes) {
  const view = new DataView(bytes.buffer), all = []; let end = bytes.length - 22;
  while (view.getUint32(end, true) !== 0x06054b50) end--;
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    const start = view.getUint32(at + 42, true), data = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true);
    all.push({ method: view.getUint16(at + 10, true), crc: view.getUint32(at + 16, true), size: view.getUint32(at + 24, true), packed: bytes.subarray(data, data + view.getUint32(at + 20, true)) });
    at += 46 + view.getUint16(at + 28, true) + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return all;
}

/** Unpacks deflated data at once: the browser's own way makes one wait, which the emulator can't. */
function inflate(from, size) {
  const to = new Uint8Array(size); let at = 0, out = 0, held = 0, count = 0;
  const bits = (n) => { while (count < n) { held |= from[at++] << count; count += 8; } const v = held & ((1 << n) - 1); held >>>= n; count -= n; return v; };
  const codes = (lengths) => { const counts = new Array(16).fill(0), next = [0, 0], symbols = []; for (const l of lengths) counts[l]++; counts[0] = 0; for (let i = 1; i < 15; i++) next[i + 1] = next[i] + counts[i]; lengths.forEach((l, s) => { if (l) symbols[next[l]++] = s; }); return { counts, symbols }; };
  const read = ({ counts, symbols }) => { let code = 0, first = 0, index = 0; for (let l = 1; l < 16; l++) { code |= bits(1); if (code - counts[l] < first) return symbols[index + code - first]; index += counts[l]; first = (first + counts[l]) << 1; code <<= 1; } throw new Error("Damaged zip data."); };
  const LENGTHS = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LENGTH_BITS = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const BACK = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], backBits = (s) => (s < 4 ? 0 : (s >> 1) - 1);
  for (let last = 0; !last;) {
    last = bits(1); const kind = bits(2);
    if (kind === 0) { held = count = 0; const n = from[at] | from[at + 1] << 8; at += 4; to.set(from.subarray(at, at + n), out); at += n; out += n; continue; }
    let letters, backs;
    if (kind === 1) { letters = codes(Array.from({ length: 288 }, (_, i) => (i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8))); backs = codes(new Array(30).fill(5)); }
    else {
      const nl = bits(5) + 257, nb = bits(5) + 1, nc = bits(4) + 4, small = new Array(19).fill(0), all = [];
      for (let i = 0; i < nc; i++) small[[16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15][i]] = bits(3);
      const how = codes(small);
      while (all.length < nl + nb) { const s = read(how); if (s < 16) all.push(s); else { const v = s === 16 ? all.at(-1) : 0; for (let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); n > 0; n--) all.push(v); } }
      letters = codes(all.slice(0, nl)); backs = codes(all.slice(nl));
    }
    for (let s = read(letters); s !== 256; s = read(letters)) {
      if (s < 256) { to[out++] = s; continue; }
      let n = LENGTHS[s - 257] + bits(LENGTH_BITS[s - 257]); const b = read(backs), back = BACK[b] + bits(backBits(b));
      for (; n > 0; n--, out++) to[out] = to[out - back];
    }
  }
  return to;
}
