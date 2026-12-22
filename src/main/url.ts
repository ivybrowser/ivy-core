// SPDX-License-Identifier: Apache-2.0
// Turning what the user types into an address, and deciding when two addresses are the same page.
import { pathToFileURL } from 'node:url';
import { pref } from './prefs';

const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|mc_cid|mc_eid|igshid|igsh|si|ref_src|ref_url|_hsenc|_hsmi|mkt_tok|yclid|twclid|spm|vero_id|oly_anon_id|oly_enc_id|__s)$/i;

/** Search engines to choose from. The first is the default. */
export const SEARCH_ENGINES: { id: string; name: string; url: string }[] = [
  { id: 'google', name: 'Google', url: 'https://www.google.com/search?q=' },
  { id: 'brave', name: 'Brave Search', url: 'https://search.brave.com/search?q=' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { id: 'ecosia', name: 'Ecosia', url: 'https://www.ecosia.org/search?q=' },
  { id: 'bing', name: 'Bing', url: 'https://www.bing.com/search?q=' },
  { id: 'qwant', name: 'Qwant', url: 'https://www.qwant.com/?q=' },
  { id: 'kagi', name: 'Kagi', url: 'https://kagi.com/search?q=' },
];
/** The engine asked for when it is known, else the one in the settings ('searchEngine'), else the first. */
export function searchEngine(id?: string) { const want = id && SEARCH_ENGINES.some(e => e.id === id) ? id : pref<string>('searchEngine', 'google'); return SEARCH_ENGINES.find(e => e.id === want) ?? SEARCH_ENGINES[0]; }
/** What every search address starts with. */
export const searchUrl = (engineId?: string) => searchEngine(engineId).url;

/** Local files that open in a tab. */
export const OPENABLE_FILE = /\.(pdf|html?|xhtml|png|jpe?g|gif|webp|avif|bmp|ico|mp4|webm|mov|m4v|mkv|mp3|wav|ogg|flac)$/i;
/** A Windows path on a drive, typed or pasted (also in quotes), as a file: address. Null for anything else. */
export function pathToUrl(input: string): string | null {
  const p = input.trim().replace(/^"(.*)"$/, '$1').trim();
  if (!/^[a-z]:[\\/]/i.test(p)) return null;
  try { return pathToFileURL(p, { windows: true }).href; } catch { return null; }
}

/** Text from the address/command bar → URL to load, or null if it's a search. */
export function toUrl(input: string): string | null {
  const t = input.trim();
  if (!t) return null;
  const local = pathToUrl(t);
  if (local) return local;
  if (/^file:/i.test(t)) return t;
  if (/^(https?|about|data):/i.test(t)) return t;
  if (/^localhost(:\d+)?(\/.*)?$/i.test(t) || /^\d{1,3}(\.\d{1,3}){3}(:\d+)?(\/.*)?$/.test(t)) return 'http://' + t;
  if (!/\s/.test(t) && /^[\w-]+(\.[\w-]+)*\.[a-z]{2,}(:\d+)?([/?#].*)?$/i.test(t)) return 'https://' + t;
  return null;
}

export function resolveInput(input: string, engineId?: string): string {
  if (!input.trim()) return 'about:blank'; // nothing typed: never a search
  return toUrl(input) ?? searchUrl(engineId) + encodeURIComponent(input.trim());
}

/** Strips tracking parameters (link cleaning). Returns the input unchanged if it isn't a URL. */
export function cleanUrl(raw: string): string {
  if (typeof raw !== 'string' || !raw.includes('?')) return raw; // no query to clean
  let u: URL;
  try { u = new URL(raw); } catch { return raw; }
  if (!/^https?:$/.test(u.protocol)) return raw;
  let changed = false;
  for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) { u.searchParams.delete(k); changed = true; }
  return changed ? u.toString() : raw;
}

/** Key used to find duplicate tabs: same page, ignoring #sections, tracking bits, www. and a trailing slash. */
export function pageKey(raw: string): string {
  let u: URL;
  try { u = new URL(cleanUrl(raw)); } catch { return raw; }
  if (!/^https?:$/.test(u.protocol)) return raw.split('#')[0];
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  const params = [...u.searchParams.entries()].sort(([a], [b]) => a.localeCompare(b));
  const q = params.length ? '?' + params.map(p => p.map(encodeURIComponent).join('=')).join('&') : '';
  const p = u.pathname.replace(/\/+$/, '') || '';
  return `${host}${u.port ? ':' + u.port : ''}${p}${q}`;
}

export function hostOf(raw: string): string {
  try { return new URL(raw).hostname.replace(/^www\./, ''); } catch { return ''; }
}
