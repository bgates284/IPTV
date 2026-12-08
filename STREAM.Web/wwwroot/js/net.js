// Fetch helpers. When the page is served by STREAM.Web, /api/proxy can fetch anything the browser's
// cross-origin rules would block; without it (plain static hosting) requests go direct only.
let serverPromise = null, features = null;
export function hasServer() {
  serverPromise ??= fetch("api/health", { cache: "no-store" })
    .then(async (r) => { if (!r.ok) return false; try { features = await r.json(); } catch { features = null; } return true; })
    .catch(() => false);
  return serverPromise;
}
/** Only STREAM.Web running on your own PC can read the desktop app's files; a hosted copy says nothing here. */
export const canImportDesktop = () => features?.desktopImport === true;
export const proxyUrl = (url, hls = false) => `api/proxy?${hls ? "hls=1&" : ""}url=${encodeURIComponent(url)}`;

function withTimeout(ms, signal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
  signal?.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/** Fetches text directly, then through the proxy if the direct request is blocked or fails. */
export async function fetchText(url, { signal, timeout = 45000, preferProxy = false } = {}) {
  const server = await hasServer();
  const attempts = preferProxy && server ? [proxyUrl(url)] : server ? [url, proxyUrl(url)] : [url];
  let lastError;
  for (const target of attempts) {
    const t = withTimeout(timeout, signal);
    try {
      const response = await fetch(target, { signal: t.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return await response.text();
    } catch (error) {
      if (signal?.aborted) throw error;
      lastError = error;
    } finally { t.done(); }
  }
  throw lastError ?? new Error("Request failed");
}
export async function fetchJson(url, options) { return JSON.parse(await fetchText(url, options)); }

/** For an http: image on an https: page (mixed content), route it through the proxy. */
export function imageUrl(url, server) {
  if (!url) return "";
  return server && location.protocol === "https:" && url.startsWith("http:") ? proxyUrl(url) : url;
}
