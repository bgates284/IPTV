// Free directories: Radio Browser (worldwide internet radio) and free live news (featured broadcaster
// streams plus iptv-org's news playlist). Ported from RadioDirectory.cs and NewsDirectory.cs.
import { fetchJson, fetchText } from "./net.js";
import { cacheGet, cacheSet, load, save } from "./store.js";
import { attribute, isWeb, newItem, quoteAwareComma } from "./catalog.js";

const DAY = 24 * 3600 * 1000;

// ---- Radio ----------------------------------------------------------------------------------------------
const FALLBACK_SERVERS = ["de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info"];
const FILTER = "hidebroken=true&order=clickcount&reverse=true";
let server = null;

async function pickServer(signal) {
  try {
    const list = await fetchJson("https://all.api.radio-browser.info/json/servers", { signal, timeout: 8000 });
    const names = [...new Set(list.map((s) => s.name).filter((n) => /\.api\.radio-browser\.info$/i.test(n ?? "")))];
    if (names.length) return names[Math.floor(Math.random() * names.length)];
  } catch (e) { if (signal?.aborted) throw e; }
  return FALLBACK_SERVERS[Math.floor(Math.random() * FALLBACK_SERVERS.length)];
}
async function radioGet(path, signal) {
  for (let attempt = 0; ; attempt++) {
    server ??= await pickServer(signal);
    try { return await fetchJson(`https://${server}/${path}`, { signal, timeout: 20000 }); }
    catch (e) {
      if (signal?.aborted || attempt > 0) throw e;
      const failed = server; server = FALLBACK_SERVERS.filter((s) => s !== failed)[Math.floor(Math.random() * 2)];
    }
  }
}
export function parseStations(json) {
  const seen = new Set(); const out = [];
  for (const s of json) {
    const url = s.url_resolved || s.url;
    if (!isWeb(url) || seen.has(url)) continue;
    seen.add(url);
    out.push(newItem({
      kind: "Radio", url, stationId: s.stationuuid ?? "", name: (s.name ?? "").trim() || "Unnamed station",
      artworkUrl: isWeb(s.favicon ?? "") ? s.favicon : "", group: (s.country ?? "").trim() || "Worldwide", sourceGroup: s.tags ?? "",
    }));
  }
  return out;
}
/** The most-played working stations worldwide, cached for a day (stale copy used when offline). */
export async function popularStations(signal) {
  const cached = cacheGet("radio-popular", DAY);
  if (cached?.fresh) return parseStations(cached.value);
  try {
    const json = await radioGet(`json/stations/search?${FILTER}&limit=2500`, signal);
    // Keep only the fields used, so the cache fits comfortably in localStorage.
    cacheSet("radio-popular", json.map(({ name, url, url_resolved, favicon, country, tags, stationuuid }) => ({ name, url, url_resolved, favicon, country, tags, stationuuid })));
    return parseStations(json);
  } catch (e) { if (cached && !signal?.aborted) return parseStations(cached.value); throw e; }
}
/** Searches every station by name and by genre tag. */
export async function searchStations(text, signal) {
  const q = encodeURIComponent(text.trim());
  const [byName, byTag] = await Promise.all([
    radioGet(`json/stations/search?name=${q}&${FILTER}&limit=250`, signal),
    radioGet(`json/stations/search?tag=${q}&${FILTER}&limit=250`, signal),
  ]);
  const seen = new Set();
  return [...parseStations(byName), ...parseStations(byTag)].filter((s) => !seen.has(s.url) && seen.add(s.url));
}
/** Reports a play, as the directory asks; failures are ignored. */
export function countClick(stationId) { if (stationId) radioGet("json/url/" + encodeURIComponent(stationId)).catch(() => {}); }

export function loadRadioFavorites() {
  return (load("radio-favorites", []) ?? []).filter((s) => isWeb(s.url)).map((s) => newItem({ kind: "Radio", name: s.name, url: s.url, artworkUrl: s.artworkUrl, group: s.country, sourceGroup: s.tags, stationId: s.stationId, favorite: true }));
}
export function saveRadioFavorites(stations) {
  return save("radio-favorites", stations.map((s) => ({ name: s.name, url: s.url, artworkUrl: s.artworkUrl, country: s.group, tags: s.sourceGroup, stationId: s.stationId })));
}

// ---- News -----------------------------------------------------------------------------------------------
export const FEATURED = "Featured";
const CATALOGUE = "https://iptv-org.github.io/iptv/categories/news.m3u";
const FEATURED_CHANNELS = [
  ["CBS News 24/7", "CBSNews247.us", "https://jmp2.uk/plu-6350fdd266e9ea0007bedec5.m3u8"],
  ["ABC News Live", "ABCNewsLive1.us", "https://abcnews-livestreams.akamaized.net/out/v1/42a9b78d0a1f4b6599bbdfb1ae512bc4/abcn-live-01-cmaf-manifest/abcn-live-01-index.m3u8"],
  ["NBC News NOW", "NBCNewsNOW.us", "https://d1si3n1st4nkgb.cloudfront.net/10502/88896001/hls/master.m3u8?ads.xumo_channelId=88896001"],
  ["LiveNOW from FOX", "LiveNOWfromFOX.us", "https://aka-live1050.delivery.roku.com/eaf7d889-16e0-4c14-a299-a2932df9f467/t2-origin/out/v1/live.m3u8"],
  ["Scripps News", "ScrippsNews.us", "https://aka-live1050.delivery.roku.com/a48b72c9-5755-4ede-9dac-9e51e4ca5cc8/t2-origin/out/v1/live.m3u8"],
  ["Newsmax", "NewsmaxTV.us", "https://nmx1ota.akamaized.net/hls/live/2107010/Live_1/index.m3u8"],
  ["Bloomberg Television", "BloombergTV.us", "https://www.bloomberg.com/media-manifest/streams/us.m3u8"],
  ["Reuters", "ReutersTV.us", "https://amg00453-reuters-amg00453c1-rakuten-uk-2110.playouts.now.amagi.tv/playlist/amg00453-reuters-reuters-rakutenuk/playlist.m3u8"],
  ["Cheddar News", "CheddarNews.us", "https://hls.livecdn.io/cheddar.com/cheddar/playlist.m3u8"],
  ["Free Speech TV", "FreeSpeechTV.us", "https://na.linear.zype.com/f2f02a72-71d0-45f3-829f-4ae51f721102/86ef0177-697d-41c4-be57-c4d1a2b83cad-hls4/live.m3u8"],
  ["CBC News", "CBCNewsNetwork.ca", "https://aka-live1050.delivery.roku.com/0c24a9ef-e9c3-485c-bf68-3f1ae5ef3e85/t2-origin/out/v1/live.m3u8"],
  ["Al Jazeera English", "AlJazeera.qa", "https://live-hls-apps-aje-fa.getaj.net/AJE/index.m3u8"],
  ["DW English", "DW.de", "https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8"],
  ["France 24 English", "France24.fr", "https://live.france24.com/hls/live/2037218-b/F24_EN_HI_HLS/master_5000.m3u8"],
  ["Euronews English", "EuronewsEnglish.fr", "https://jmp2.uk/plu-61de96114757070008d33cae.m3u8"],
  ["GB News", "GBNews.uk", "https://amg01076-lightningintern-gbnewsau-samsungau-et7fz.amagi.tv/playlist/amg01076-lightningintern-gbnewsau-samsungau/playlist.m3u8"],
  ["Africanews", "AfricanewsEnglish.fr", "https://cdn-euronews.akamaized.net/live/eds/africanews-en/25049/index.m3u8"],
  ["TRT World", "TRTWorld.tr", "https://tv-trtworld.medya.trt.com.tr/master.m3u8"],
  ["Al Arabiya English", "AlArabiyaEnglish.sa", "https://live.alarabiya.net/alarabiapublish/english/playlist_dvr.m3u8"],
  ["i24NEWS English", "i24NEWSEnglishWorld.il", "https://hlspackager.akamaized.net/live/DB/i24_ENGLISH/HLS/i24_ENGLISH.m3u8"],
  ["NHK World-Japan", "NHKWorldJapan.jp", "https://masterpl.hls.nhkworld.jp/hls/w/live/smarttv.m3u8"],
  ["CNA", "CNA.sg", "https://d2e1asnsl7br7b.cloudfront.net/7782e205e72f43aeb4a48ec97f66ebbe/index.m3u8"],
  ["WION", "WION.in", "http://vg-zeefta.akamaized.net/ptnr-yupptv/title-wion/v1/master/611d79b11b77e2f571934fd80ca1413453772ac7/20c3c0d9-0256-43fe-bca6-70fdd490b957/main.m3u8"],
  ["Arirang TV", "ArirangTV.kr", "http://amdlive-ch01.ctnd.com.edgesuite.net/arirang_1ch/smil:arirang_1ch.smil/playlist.m3u8"],
  ["CGTN", "CGTN.cn", "https://amg00405-rakutentv-cgtn-rakuten-i9tar.amagi.tv/master.m3u8"],
  ["ABC News Australia", "ABCNews.au", "https://abc-news-dmd-streams-1.akamaized.net/out/v1/701126012d044971b3fa89406a440133/index.m3u8"],
  ["Sky News Extra", "SkyNewsExtra3.au", "https://skynewsau-live.akamaized.net/hls/live/2002691/skynewsau-extra3/master.m3u8"],
];
// Unofficial re-broadcast hosts, and subscription networks whose free-looking copies are re-streams.
const BLOCKED_HOSTS = ["aynaott", "freem3u", "antik.sk", "mcquack", "smartplaytv", "pishow", "bozztv", "ssh101"];
const PAID = /^(CNN( HD| Headlines| International.*)?|Fox News Channel|Fox Business.*|MSNBC|CNBC|HLN|BBC News (UK|North America|Europe|South Asia|Africa).*)$/i;
const QUALITY = /\s*\((\d{3,4}[pi])\)\s*$/;
const regionNames = typeof Intl.DisplayNames === "function" ? new Intl.DisplayNames(["en"], { type: "region" }) : null;

const newsItem = (name, url, group, logo, id) => newItem({ name, url, kind: "Live TV", group, sourceGroup: "News", artworkUrl: logo, stationId: id, isNews: true });
export const featuredNews = () => FEATURED_CHANNELS.map(([name, id, url]) => newsItem(name, url, FEATURED, "", id));

export function newsCountry(id) {
  const dot = id.lastIndexOf(".");
  let code = dot >= 0 ? id.slice(dot + 1).toUpperCase() : "";
  if (code === "UK") code = "GB";
  if (code.length !== 2 || !regionNames) return "Worldwide";
  try { const name = regionNames.of(code); return name && name !== code ? name : "Worldwide"; } catch { return "Worldwide"; }
}

export function parseNews(playlist) {
  const featured = featuredNews();
  const featuredIds = new Set(FEATURED_CHANNELS.map(([, id]) => id.toLowerCase()));
  const seen = new Set(featured.map((f) => f.url));
  const names = new Set(featured.map((f) => f.name.toLowerCase()));
  const logos = new Map(); const worldwide = [];
  const lines = playlist.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!/^#EXTINF/i.test(line)) continue;
    let needsOptions = false, j = i + 1;
    for (; j < lines.length && lines[j].trimStart().startsWith("#"); j++) needsOptions ||= /^#EXTVLCOPT/i.test(lines[j].trimStart());
    if (j >= lines.length) break;
    const url = lines[j].trim(); i = j;
    const id = attribute(line, "tvg-id").trim(), baseId = id.split("@")[0], logo = attribute(line, "tvg-logo").trim();
    if (baseId && logo && !logos.has(baseId.toLowerCase())) logos.set(baseId.toLowerCase(), logo);
    const comma = quoteAwareComma(line);
    let name = comma >= 0 ? line.slice(comma + 1).trim() : "";
    if (!name || name.includes("[Geo-blocked]") || name.includes("[Not 24/7]") || needsOptions) continue;
    let host; try { const u = new URL(url); if (u.protocol !== "http:" && u.protocol !== "https:") continue; host = u.host.toLowerCase(); } catch { continue; }
    if (BLOCKED_HOSTS.some((h) => host.includes(h))) continue;
    name = name.replace(QUALITY, "");
    if (PAID.test(name) || featuredIds.has(baseId.toLowerCase()) || names.has(name.toLowerCase()) || seen.has(url)) continue;
    names.add(name.toLowerCase()); seen.add(url);
    worldwide.push(newsItem(name, url, newsCountry(baseId), logo, baseId));
  }
  for (const f of featured) { const logo = logos.get(f.stationId.toLowerCase()); if (logo) f.artworkUrl = logo; }
  const cmp = (a, b) => a.localeCompare(b, undefined, { sensitivity: "base" });
  return [...featured, ...worldwide.sort((a, b) => cmp(a.group, b.group) || cmp(a.name, b.name))];
}

/** Featured channels (with logos when the catalogue has them) followed by worldwide news, cached for a day. */
export async function loadNews(signal) {
  const cached = cacheGet("news-m3u", DAY);
  if (cached?.fresh) return parseNews(cached.value);
  try {
    const text = await fetchText(CATALOGUE, { signal, timeout: 20000 });
    if (!text.trimStart().startsWith("#EXTM3U")) throw new Error("Not a playlist");
    cacheSet("news-m3u", text);
    return parseNews(text);
  } catch (e) { if (cached && !signal?.aborted) return parseNews(cached.value); throw e; }
}
