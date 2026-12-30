// Store rules as data: field limits, locale codes, screenshot sizes and types. Everything `check` knows lives here.
import fs from "node:fs";
import path from "node:path";

export const LIMITS = {
  asc: { name: 30, subtitle: 30, promotional_text: 170, keywords: 100, description: 4000, whats_new: 4000 },
  play: { name: 30, short_description: 80, description: 4000, whats_new: 500 },
};

export const ASC_LOCALES = new Set(("ar-SA ca cs da de-DE el en-AU en-CA en-GB en-US es-ES es-MX fi fr-CA fr-FR he hi hr hu id it ja ko " +
  "ms nl-NL no pl pt-BR pt-PT ro ru sk sv th tr uk vi zh-Hans zh-Hant").split(" "));
const PLAY_LOCALE = /^[a-z]{2,3}(-[A-Z]{2}|-419)?$/;   // en-US, es-419, fil, zh-CN ...

// Screenshot folders: accepted pixel sizes (portrait; landscape is the pair swapped) and the store type each uploads as.
export const SHOT_SIZES = {
  "ios-6.9": [[1320, 2868], [1290, 2796], [1260, 2736]],
  "ios-6.5": [[1284, 2778], [1242, 2688]],
  "ios-ipad-13": [[2064, 2752], [2048, 2732]],
  "ios-duo": [[2007, 2853]],
};
export const ASC_SHOT_TYPES = { "ios-6.9": "APP_IPHONE_67", "ios-6.5": "APP_IPHONE_65", "ios-ipad-13": "APP_IPAD_PRO_3GEN_129", "ios-duo": "APP_IPHONE_DUO" };
export const PLAY_SHOT_TYPES = { "play-phone": "phoneScreenshots", "play-7in": "sevenInchScreenshots", "play-10in": "tenInchScreenshots" };
export const MAX_SHOTS = { ios: 10, play: 8 };

/** A locale's value for one store: `overrides.<store>.<field>` wins, e.g. a longer Play description. */
export const field = (loc, store, f) => loc.overrides?.[store]?.[f] ?? loc[f] ?? "";

/** False when store.json does not mention the field at all: push then leaves the store's text alone. "" clears it. */
export const hasField = (loc, store, f) => (loc.overrides?.[store]?.[f] ?? loc[f]) != null;

/** PNG width/height from the IHDR chunk; no image library needed. */
export function pngSize(file) {
  const b = Buffer.alloc(24); const fd = fs.openSync(file, "r"); fs.readSync(fd, b, 0, 24, 0); fs.closeSync(fd);
  if (b.toString("ascii", 1, 4) !== "PNG") return null;
  return [b.readUInt32BE(16), b.readUInt32BE(20)];
}

const len = (s) => [...(s || "")].length;   // characters, not UTF-16 units: Apple and Google count characters

/** Every problem with a listing, as { level: "error"|"warn", where, msg }. Pure apart from reading screenshot headers. */
export function check(store, { update = false, shotsDir = null } = {}) {
  const out = []; const err = (where, msg) => out.push({ level: "error", where, msg }); const warn = (where, msg) => out.push({ level: "warn", where, msg });
  const urls = store.urls || {};
  for (const k of ["support", "privacy"]) if (!/^https:\/\//.test(urls[k] || "")) err("urls", `${k} URL missing or not https (both stores block submission without it)`);
  const seen = { asc: new Set(), play: new Set() };
  // Every locale's name starts with the brand: "brand", else the first locale's name up to a ":" ("Kessler Sky: ...").
  // Catches a listing copied from another app (a title rsynced from Lantern Ronin kept its locales, 12-08-2026).
  const brand = store.brand ?? (store.locales?.[0]?.name || "").split(":")[0].trim();
  for (const [i, loc] of (store.locales || []).entries()) {
    const id = (loc.asc || loc.play || [`#${i}`])[0];
    for (const st of ["asc", "play"]) {
      for (const code of loc[st] || []) {
        const where = `${st}:${code}`;
        if (st === "asc" ? !ASC_LOCALES.has(code) : !PLAY_LOCALE.test(code)) err(where, "not a locale this store accepts");
        if (seen[st].has(code)) err(where, "listed twice"); seen[st].add(code);
      }
      if (!(loc[st] || []).length) continue;
      const where = `${st}:${id}`; const v = (f) => field(loc, st, f);
      for (const [f, max] of Object.entries(LIMITS[st])) { const n = len(v(f)); if (n > max) err(where, `${f} is ${n} chars, limit ${max}`); }
      if (!v("name") || !v("description")) err(where, "name and description are required");
      else if (brand && !v("name").startsWith(brand)) err(where, `name "${v("name")}" does not start with the brand "${brand}"`);
      if (st === "play" && !v("short_description")) err(where, "short_description is required on Play");
      if (update && !v("whats_new")) (st === "asc" ? err : warn)(where, st === "asc" ? "whats_new is required on an update (Add for Review is blocked per locale)" : "no whats_new: Play shows the default language's notes");
    }
    if (/,\s/.test(field(loc, "asc", "keywords"))) warn(`asc:${id}`, "keywords have spaces after commas; each one costs a character of the 100");
    // Apple already indexes every word of the name and subtitle, so a keyword that repeats one wastes characters.
    const words = (s) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
    const named = new Set(words(`${field(loc, "asc", "name")} ${field(loc, "asc", "subtitle")}`));
    const again = [...new Set(words(field(loc, "asc", "keywords")).filter(w => named.has(w)))];
    if ((loc.asc || []).length && again.length) warn(`asc:${id}`, `keywords repeat ${again.join(", ")} from the name or subtitle`);
  }
  if (!seen.asc.size && !seen.play.size) err("locales", "no locales");
  if (shotsDir && fs.existsSync(shotsDir)) {
    for (const dir of fs.readdirSync(shotsDir).sort()) {
      if (!fs.statSync(path.join(shotsDir, dir)).isDirectory()) continue;
      const files = fs.readdirSync(path.join(shotsDir, dir)).filter(f => f.endsWith(".png")).sort();
      const where = `shots:${dir}`; const ios = dir in SHOT_SIZES;
      if (!ios && !(dir in PLAY_SHOT_TYPES)) { warn(where, "unknown folder, not uploaded"); continue; }
      // every png here is uploaded, so a stray file (KOR's share-card.png, 12-08-2026) would ship as a screenshot
      for (const f of fs.readdirSync(path.join(shotsDir, dir))) if (!f.startsWith(".") && !/^\d+-[\w-]+\.png$/.test(f)) err(`${where}/${f}`, "not a numbered shot (1-name.png); move it out of the store shot folder");
      if (files.length > MAX_SHOTS[ios ? "ios" : "play"]) err(where, `${files.length} screenshots, max ${MAX_SHOTS[ios ? "ios" : "play"]}`);
      for (const f of files) {
        const s = pngSize(path.join(shotsDir, dir, f)); if (!s) { err(`${where}/${f}`, "not a PNG"); continue; }
        const [w, h] = s, lo = Math.min(w, h), hi = Math.max(w, h);
        if (ios && !SHOT_SIZES[dir].some(([a, b]) => a === lo && b === hi)) err(`${where}/${f}`, `${w}x${h} is not an accepted size (${SHOT_SIZES[dir].map(p => p.join("x")).join(", ")})`);
        if (!ios && (lo < 320 || hi > 3840)) err(`${where}/${f}`, `${w}x${h}: Play needs both sides between 320 and 3840`);
        // Play caps the long side at 2.3 times the short one. RISE renders phone shots 9:16 at 1080x1920 (padded, never cropped).
        else if (!ios && hi > 2.3 * lo) err(`${where}/${f}`, `${w}x${h} is past Play's 2.3:1 ratio limit; pad to 1080x1920`);
      }
    }
  }
  return out;
}
