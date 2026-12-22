// SPDX-License-Identifier: Apache-2.0
// Spell-check languages: the ones the system is set to, as far as Chromium has a dictionary for them, plus any the app adds.
import { app, type Session } from 'electron';

let extraLanguages: () => string[] = () => [];
/** Adds languages the app wants checked besides the system's. */
export function setSpellExtraLanguages(fn: () => string[]) { extraLanguages = fn; }
/** Picks the dictionary codes (as `available` spells them) for the wanted languages, in order, each once; English (US) when nothing fits. */
export function spellLanguages(available: string[], wanted: string[]): string[] {
  const norm = (s: string) => s.toLowerCase().replace('_', '-');
  const pick = (code: string) => available.find(a => norm(a) === norm(code)) ?? available.find(a => norm(a).split('-')[0] === norm(code).split('-')[0]);
  const out: string[] = [];
  for (const c of wanted) { const p = c ? pick(c) : undefined; if (p && !out.includes(p)) out.push(p); }
  if (!out.length) { const en = pick('en-US'); if (en) out.push(en); }
  return out.slice(0, 4);
}

/** What the session should spell-check in right now. */
export function wantedSpellLanguages(ses: Session): string[] {
  let system: string[] = [];
  try { system = app.getPreferredSystemLanguages(); } catch { /* keep none */ }
  return spellLanguages(ses.availableSpellCheckerLanguages, [...system, ...extraLanguages()]);
}

/** Sets a session's spell-check languages (call it for every session). */
export function followSpellcheckLanguages(ses: Session) {
  try { const langs = wantedSpellLanguages(ses); if (langs.length) ses.setSpellCheckerLanguages(langs); } catch { /* no dictionary list yet */ }
}
