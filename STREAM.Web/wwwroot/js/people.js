// An actor's roles, from two free sources that need no key: Wikidata (films and series, with the character when
// it is recorded) and TVmaze (TV roles with character names). Results are cached for a week per person.
// Ported from PeopleDirectory.cs. Only the person's name is sent.
import { cacheGet, cacheSet } from "./store.js";

const WEEK = 7 * 24 * 3600 * 1000;
export const normalize = (text) => text.replace(/[^\p{L}\p{N}]/gu, "").toUpperCase();
/** "Film", "TV film", "TV series", "Miniseries", "Animated series" and so on: is it something with episodes? */
export const isTelevision = (credit) => /series/i.test(credit.kind);

async function json(url, signal) {
  const timeout = AbortSignal.timeout(25000);
  const options = { signal: signal ? AbortSignal.any([signal, timeout]) : timeout, headers: { accept: "application/json" } };
  let response = await fetch(url, options);
  if (response.status === 429) { await new Promise((r) => setTimeout(r, 2000)); response = await fetch(url, options); }
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

/** { name, photo, bornYear, credits: [{ title, year, character, kind }] }, newest role first. Throws when neither source answers. */
export async function credits(name, signal) {
  const key = "person:" + normalize(name), cached = cacheGet(key, WEEK);
  if (cached?.fresh && cached.value.credits.length > 0) return cached.value;
  const result = { name, photo: "", bornYear: null, credits: [] };
  // Both sources are asked at once; either one failing still leaves the other's roles.
  const [films, shows] = await Promise.allSettled([wikidataCredits(name, result, signal), tvmazeCredits(name, signal)]);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
  if (films.status === "rejected" && shows.status === "rejected") {
    if (cached) return cached.value;
    throw new Error("Role information is unavailable right now.");
  }
  result.credits = merge(films.value ?? [], shows.value ?? []);
  cacheSet(key, result);
  return result;
}

// TV roles from TVmaze carry character names more often; they fill in or add to Wikidata's list.
function merge(wiki, tv) {
  const list = wiki.slice();
  for (const show of tv) {
    const same = list.find((c) => isTelevision(c) && normalize(c.title) === normalize(show.title));
    if (!same) { list.push(show); continue; }
    if (!same.character) same.character = show.character;
    same.year ??= show.year;
  }
  return list.sort((a, b) => (b.year ?? -Infinity) - (a.year ?? -Infinity) || a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
}

const KINDS = `(wd:Q11424 "Film") (wd:Q506240 "TV film") (wd:Q5398426 "TV series") (wd:Q1259759 "Miniseries")
  (wd:Q581714 "Animated series") (wd:Q202866 "Animated film") (wd:Q526877 "Web series") (wd:Q24862 "Short film")
  (wd:Q17517379 "Short film") (wd:Q1261214 "TV special")`;
const ENTITY = /^Q\d+$/;
const value = (row, field) => row?.[field]?.value ?? "";
const sparql = (query, signal) => json("https://query.wikidata.org/sparql?format=json&query=" + encodeURIComponent(query), signal);

async function wikidataCredits(name, person, signal) {
  const label = name.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  // The person is the human with this English name who appears in the most casts, so a namesake isn't chosen.
  // (Asked separately: folded into the credits query, the service planned it badly and timed out.)
  const who = await sparql(`SELECT ?person (COUNT(?w) AS ?n) (SAMPLE(?img) AS ?image) (MIN(YEAR(?b)) AS ?born) WHERE {
      ?person rdfs:label "${label}"@en. ?person wdt:P31 wd:Q5. ?w wdt:P161 ?person.
      OPTIONAL { ?person wdt:P18 ?img. } OPTIONAL { ?person wdt:P569 ?b. }
    } GROUP BY ?person ORDER BY DESC(?n) LIMIT 1`, signal);
  const found = who.results?.bindings?.[0];
  if (!found) return [];
  const id = value(found, "person").split("/").pop();
  if (!ENTITY.test(id)) return [];
  if (value(found, "image")) person.photo = value(found, "image").replace("http://", "https://") + "?width=320";
  const born = parseInt(value(found, "born"), 10);
  if (Number.isFinite(born)) person.bornYear = born;

  const doc = await sparql(`SELECT ?work ?workLabel ?kind ?year ?roleName ?roleItemLabel WHERE {
      { SELECT ?work (SAMPLE(?k) AS ?kind) (MIN(?y) AS ?year) (SAMPLE(?rn) AS ?roleName) (SAMPLE(?ri) AS ?roleItem) WHERE {
          ?work p:P161 ?st. ?st ps:P161 wd:${id}. ?work wdt:P31 ?type.
          VALUES (?type ?k) { ${KINDS} }
          OPTIONAL { ?work wdt:P577 ?date. BIND(YEAR(?date) AS ?y) }
          OPTIONAL { ?st pq:P453 ?ri. }
          OPTIONAL { ?st pq:P4633 ?rn. }
        } GROUP BY ?work }
      SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }
    }`, signal);
  const list = [];
  for (const row of doc.results?.bindings ?? []) {
    const title = value(row, "workLabel");
    if (!title || ENTITY.test(title)) continue; // no readable name
    // The character's item label is English; the free-text name is sometimes in the film's own language.
    const item = value(row, "roleItemLabel"), year = parseInt(value(row, "year"), 10);
    list.push({ title, year: Number.isFinite(year) ? year : null, character: item && !ENTITY.test(item) ? item : value(row, "roleName"), kind: value(row, "kind") });
  }
  return list;
}

async function tvmazeCredits(name, signal) {
  const found = await json("https://api.tvmaze.com/search/people?q=" + encodeURIComponent(name), signal);
  const key = normalize(name);
  const match = found.map((r) => r.person).find((p) => normalize(p?.name ?? "") === key);
  if (!match) return [];
  const rows = await json(`https://api.tvmaze.com/people/${match.id}/castcredits?embed[]=show&embed[]=character`, signal);
  const list = [];
  for (const credit of rows) {
    const show = credit._embedded?.show;
    if (!show?.name) continue;
    let character = credit._embedded?.character?.name ?? "";
    if (credit.voice === true && character) character += " (voice)";
    const year = parseInt((show.premiered ?? "").slice(0, 4), 10);
    list.push({ title: show.name, character, year: Number.isFinite(year) ? year : null, kind: show.type === "Animation" ? "Animated series" : "TV series" });
  }
  // The same show can be listed once per character; keep one row and join the characters.
  const byShow = new Map();
  for (const credit of list) {
    const k = normalize(credit.title), first = byShow.get(k);
    if (!first) { byShow.set(k, { ...credit, characters: credit.character ? [credit.character] : [] }); continue; }
    if (credit.character && !first.characters.includes(credit.character)) first.characters.push(credit.character);
  }
  return [...byShow.values()].map(({ characters, ...credit }) => ({ ...credit, character: characters.join(" / ") }));
}
