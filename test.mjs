// node test.mjs — the rules every listing hits. Each case is a rejection we have actually had, or nearly had.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "./rules.mjs";
import { planAsc, planPlay, playNotes } from "./stores.mjs";

const ok = { urls: { support: "https://x.co", privacy: "https://x.co/p" },
  locales: [{ asc: ["en-US"], play: ["en-US"], name: "Game", subtitle: "Sub", short_description: "Short", description: "Desc", keywords: "a,b", whats_new: "New" }] };
const errs = (s, o) => check(s, o).filter(f => f.level === "error").map(f => `${f.where} ${f.msg}`);
const loc = (patch) => ({ ...ok, locales: [{ ...ok.locales[0], ...patch }] });

// --- check
assert.deepEqual(errs(ok, { update: true }), []);
assert.match(errs(loc({ subtitle: "x".repeat(31) }))[0], /asc:en-US subtitle is 31 chars, limit 30/);
assert.match(errs(loc({ short_description: "é".repeat(81) }))[0], /play:en-US short_description is 81 chars/);   // counts characters, not bytes
assert.deepEqual(errs(loc({ short_description: "é".repeat(80) })), []);
assert.match(errs(loc({ whats_new: "x".repeat(501) }))[0], /play:en-US whats_new is 501/);                   // Play notes cap at 500, ASC at 4000
assert.match(errs(loc({ whats_new: "" }), { update: true }).join(), /whats_new is required on an update/);    // the 10-locale blocker from 1.1.0
assert.deepEqual(errs(loc({ whats_new: "" })), []);                                                          // fine on a first version
assert.match(errs({ ...ok, urls: { support: "https://x.co" } })[0], /privacy URL missing/);
assert.match(errs(loc({ asc: ["es-419"] }))[0], /asc:es-419 not a locale/);                                    // Play's code, not Apple's
assert.match(errs({ ...ok, locales: [ok.locales[0], { ...ok.locales[0], play: [] }] }).join(), /asc:en-US listed twice/);
assert.ok(check(loc({ keywords: "a, b" })).some(f => f.level === "warn"));
const repeats = (p) => check(loc(p)).filter(f => /keywords repeat/.test(f.msg)).map(f => `${f.where} ${f.msg}`);
assert.deepEqual(repeats({ name: "Lantern Ronin", subtitle: "One tap", keywords: "samurai,Ronin,tap game" }), ["asc:en-US keywords repeat ronin, tap from the name or subtitle"]);
assert.deepEqual(repeats({ name: "Lantern Ronin", subtitle: "One tap", keywords: "samurai,taps" }), []);   // whole words only
assert.match(errs(loc({ overrides: { play: { description: "x".repeat(4001) } } }))[0], /play:en-US description is 4001/);   // overrides are checked too
// every locale's name starts with the brand: a listing copied from another app fails, a "Brand: subtitle" name passes
const two = (name, extra = {}) => ({ ...ok, ...extra, locales: [{ ...ok.locales[0], name: "Game: Time Attack" }, { ...ok.locales[0], asc: ["de-DE"], play: ["de-DE"], name }] });
assert.deepEqual(errs(two("Game: Zeitfahren")), []);
assert.deepEqual(errs(two("Other App")), ['asc:de-DE name "Other App" does not start with the brand "Game"', 'play:de-DE name "Other App" does not start with the brand "Game"']);
assert.match(errs(two("Game: Zeitfahren", { brand: "Gamer" })).join(), /asc:en-US name "Game: Time Attack" does not start with the brand "Gamer"/);   // "brand" wins
assert.match(errs(loc({ overrides: { play: { name: "Other" } } })).join(), /play:en-US name "Other" does not start/);   // overrides too
// Play shots past 2:1 are an error, not a warning: Kessler Sky's 1080x2340 phone shots (12-08-2026). 1080x1920 and 2:1 exactly pass.
const shotsAt = (dir, [w, h]) => {   // a 24-byte PNG header is all pngSize reads
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lk-")); fs.mkdirSync(path.join(root, dir));
  const b = Buffer.alloc(24); b.write("\x89PNG", 0, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  fs.writeFileSync(path.join(root, dir, "1-title.png"), b); return root;
};
assert.match(errs(ok, { shotsDir: shotsAt("play-phone", [1080, 2340]) }).join(), /shots:play-phone\/1-title.png 1080x2340 is past Play's 2:1 ratio limit/);
assert.match(errs(ok, { shotsDir: shotsAt("play-7in", [2340, 1080]) }).join(), /2340x1080 is past Play's 2:1/);   // landscape too, every play size
assert.deepEqual(check(ok, { shotsDir: shotsAt("play-phone", [1080, 1920]) }), []);
assert.deepEqual(errs(ok, { shotsDir: shotsAt("play-10in", [1000, 2000]) }), []);
// a file that is not a numbered shot fails, wherever it sits: KOR's share-card.png landed in a size folder (12-08-2026)
const stray = shotsAt("ios-6.9", [1320, 2868]); fs.copyFileSync(path.join(stray, "ios-6.9", "1-title.png"), path.join(stray, "ios-6.9", "share-card.png"));
fs.writeFileSync(path.join(stray, "ios-6.9", ".DS_Store"), "");
assert.deepEqual(errs(ok, { shotsDir: stray }), ["shots:ios-6.9/share-card.png not a numbered shot (1-name.png); move it out of the store shot folder"]);
const txt = shotsAt("play-phone", [1080, 1920]); fs.writeFileSync(path.join(txt, "play-phone", "notes.txt"), "");
assert.match(errs(ok, { shotsDir: txt }).join(), /shots:play-phone\/notes.txt not a numbered shot/);   // not only pngs

// --- plan: App Store
const live = (state, patch = {}) => ({ state, ver: "v", info: "i", infoEditable: true, firstVersion: false, version: state,
  locales: { "en-US": { _v: "lv", _i: "li", name: "Game", subtitle: "Sub", description: "Desc", keywords: "a,b", promotional_text: "", whats_new: "New",
    support: "https://x.co", privacy: "https://x.co/p", ...patch } } });
assert.match(planAsc(ok, live("WAITING_FOR_REVIEW")).refused, /in review/);                                   // never touch a queued version
assert.deepEqual(planAsc(ok, live("PREPARE_FOR_SUBMISSION")).ops, []);                                       // in sync: nothing to do
assert.equal(planAsc(ok, live("PREPARE_FOR_SUBMISSION", { description: "Old\n" })).ops.length, 1);
assert.deepEqual(planAsc(ok, live("PREPARE_FOR_SUBMISSION", { description: "Desc\n" })).ops, []);              // trailing whitespace is not a change
const onSale = planAsc(loc({ promotional_text: "Promo", subtitle: "New sub" }), { ...live("READY_FOR_SALE"), infoEditable: false });
assert.deepEqual(onSale.ops.map(o => o.what), ["promotionalText"]);                                          // live version: promo text only
assert.ok(onSale.skipped.some(s => /subtitle/.test(s)));
const first = planAsc(loc({ whats_new: "Changed" }), { ...live("PREPARE_FOR_SUBMISSION"), firstVersion: true });
assert.deepEqual(first.ops, []);                                                                             // no release notes on a first version
assert.equal(planAsc(loc({ asc: ["de-DE"], play: [] }), live("PREPARE_FOR_SUBMISSION")).ops.length, 2);         // a new locale: version + info

// --- plan: Play
const pl = { edit: "e", locales: { "en-US": { name: "Game", short_description: "Short", description: "Desc" } } };
assert.deepEqual(planPlay(ok, pl), []);
assert.deepEqual(planPlay(loc({ overrides: { play: { description: "Longer" } } }), pl).map(o => o.what), ["description"]);
assert.deepEqual(playNotes(ok), [{ language: "en-US", text: "New" }]);

// --- a retired app (.preflight-archived, Fathom Dive 12-08-2026) is skipped by listing-kit
{
  const { execFileSync } = await import("node:child_process");
  const fs = await import("node:fs"); const os = await import("node:os"); const path = await import("node:path");
  const here = path.dirname(new URL(import.meta.url).pathname);
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "retired-")); fs.writeFileSync(path.join(app, ".preflight-archived"), "retired\n");
  const run = (bin, args) => execFileSync(bin, args, { cwd: app, encoding: "utf8" });   // throws on a non-zero exit
  for (const c of ["shots", "check", "push"]) assert.match(run("node", [path.join(here, "cli.mjs"), c, "--yes"]), /retired app/);
  fs.rmSync(app, { recursive: true });
}
console.log("listing-kit: ok");
