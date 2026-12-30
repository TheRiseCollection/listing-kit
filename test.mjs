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
// Play shots past 2.3:1 are an error, not a warning. 1080x1920, a phone's own 1080x2340 and 2.3:1 exactly pass.
const shotsAt = (dir, [w, h]) => {   // a 24-byte PNG header is all pngSize reads
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "lk-")); fs.mkdirSync(path.join(root, dir));
  const b = Buffer.alloc(24); b.write("\x89PNG", 0, "latin1"); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20);
  fs.writeFileSync(path.join(root, dir, "1-title.png"), b); return root;
};
assert.match(errs(ok, { shotsDir: shotsAt("play-phone", [1000, 2301]) }).join(), /shots:play-phone\/1-title.png 1000x2301 is past Play's 2.3:1 ratio limit/);
assert.match(errs(ok, { shotsDir: shotsAt("play-7in", [2500, 1080]) }).join(), /2500x1080 is past Play's 2.3:1/);   // landscape too, every play size
assert.deepEqual(check(ok, { shotsDir: shotsAt("play-phone", [1080, 1920]) }), []);
for (const size of [[1080, 2340], [1000, 2300]]) assert.deepEqual(errs(ok, { shotsDir: shotsAt("play-10in", size) }), []);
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
// a field store.json does not mention is left alone on both stores; "" clears it
const { subtitle: _s, keywords: _k, ...bare } = ok.locales[0]; const lean = { ...ok, locales: [bare] };
assert.deepEqual(planAsc(lean, live("PREPARE_FOR_SUBMISSION", { promotional_text: "Promo" })).ops, []);
assert.deepEqual(planAsc(loc({ subtitle: "", keywords: "" }), live("PREPARE_FOR_SUBMISSION")).ops.map(o => o.what), ["keywords", "subtitle"]);
{
  const sent = []; const client = { call: async (...a) => { sent.push(a); } };
  for (const o of planPlay(loc({ description: "Longer" }), pl)) await o.run(client);
  for (const o of planPlay(loc({ asc: [], play: ["de-DE"] }), pl)) await o.run(client);
  assert.deepEqual(sent, [["PATCH", "/edits/e/listings/en-US", { language: "en-US", fullDescription: "Longer" }],
    ["PUT", "/edits/e/listings/de-DE", { language: "de-DE", title: "Game", shortDescription: "Short", fullDescription: "Desc" }]]);
}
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
// --- the store clients, the read and apply steps and the CLI, against a recorded fetch.
import crypto from "node:crypto";
import { execFileSync as exec } from "node:child_process";
import { creds, asc, play, readAsc, planAscShots, readPlay, planPlayShots } from "./stores.mjs";
{
  const calls = []; const routes = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, { method, headers, body } = {}) => {
    calls.push({ method, url, headers, body });
    const hit = routes.find(([m, re]) => m === method && re.test(url));
    const [status, json] = hit ? hit[2] : [404, { errors: [{ detail: "no route" }] }];
    return { ok: status < 300, status, text: async () => (json === undefined ? "" : typeof json === "string" ? json : JSON.stringify(json)) };
  };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lk-net-"));

  // asc(): an ES256 JWT that verifies with the key's public half, sent as a Bearer token
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const p8 = path.join(tmp, "AuthKey_K.p8"); fs.writeFileSync(p8, ec.privateKey.export({ type: "pkcs8", format: "pem" }));
  const a = asc({ keyId: "K", issuer: "I", keyPath: p8 });
  routes.push(["GET", /\/v1\/apps\?filter/, [200, { data: [{ id: "app1" }] }]]);
  routes.push(["GET", /\/v1\/apps\/app1\/appStoreVersions/, [200, { data: [{ id: "v1", attributes: { appStoreState: "PREPARE_FOR_SUBMISSION", versionString: "1.2" } }, { id: "v0", attributes: {} }] }]]);
  routes.push(["GET", /\/v1\/apps\/app1\/appInfos/, [200, { data: [{ id: "live", attributes: { appStoreState: "READY_FOR_SALE" } }, { id: "next", attributes: { appStoreState: "PREPARE_FOR_SUBMISSION" } }] }]]);
  routes.push(["GET", /appStoreVersions\/v1\/appStoreVersionLocalizations/, [200, { data: [{ id: "vl", attributes: { locale: "en-US", supportUrl: "https://x.co", description: "Desc", keywords: "a,b", whatsNew: "New" } }] }]]);
  routes.push(["GET", /appInfos\/next\/appInfoLocalizations/, [200, { data: [{ id: "il", attributes: { locale: "en-US", name: "Game", subtitle: "Sub", privacyPolicyUrl: "https://x.co/p" } }] }]]);
  const live = await readAsc(a, "com.x");
  assert.deepEqual({ app: live.app, ver: live.ver, info: live.info, infoEditable: live.infoEditable, first: live.firstVersion, version: live.version },
    { app: "app1", ver: "v1", info: "next", infoEditable: true, first: false, version: "1.2 PREPARE_FOR_SUBMISSION" });   // the editable appInfo, not the live one
  assert.deepEqual(live.locales["en-US"], { _v: "vl", support: "https://x.co", marketing: undefined, description: "Desc", keywords: "a,b", promotional_text: undefined, whats_new: "New", _i: "il", name: "Game", subtitle: "Sub", privacy: "https://x.co/p" });
  const [h, pl, sig] = calls[0].headers.Authorization.replace("Bearer ", "").split(".");
  assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "ES256", kid: "K", typ: "JWT" });
  assert.equal(JSON.parse(Buffer.from(pl, "base64url")).aud, "appstoreconnect-v1");
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${pl}`), { key: ec.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig, "base64url")));
  routes.length = 0; routes.push(["GET", /\/v1\/apps\?filter/, [200, { data: [] }]]);
  await assert.rejects(readAsc(a, "com.none"), /no App Store Connect app for com.none/);
  routes.length = 0; routes.push(["GET", /\/v1\/apps\?filter/, [403, { errors: [{ detail: "forbidden" }] }]]);
  await assert.rejects(readAsc(a, "com.x"), /GET https:\/\/api.appstoreconnect.apple.com\/v1\/apps -> 403 .*forbidden/);   // the query string is not echoed

  // planAsc ops: PATCH an existing localization, POST a new one tied to the version / appInfo
  const { planAsc: plan } = await import("./stores.mjs");
  const done = [];
  const rec = { call: async (m, p, b) => { done.push([m, p, b.data.attributes]); return {}; } };
  const st = loc({ description: "New desc", subtitle: "New sub" });
  for (const o of plan(st, live).ops) await o.run(rec);
  assert.deepEqual(done, [["PATCH", "/v1/appStoreVersionLocalizations/vl", { description: "New desc" }], ["PATCH", "/v1/appInfoLocalizations/il", { subtitle: "New sub" }]]);
  done.length = 0;
  for (const o of plan(loc({ asc: ["fr-FR"], play: [] }), live).ops) await o.run(rec);
  assert.deepEqual(done.map(d => [d[0], d[1], d[2].locale]), [["POST", "/v1/appStoreVersionLocalizations", "fr-FR"], ["POST", "/v1/appInfoLocalizations", "fr-FR"]]);

  // planAscShots: a set whose checksums match is left alone; a different one is replaced whole, uploaded part by part
  const sd = path.join(tmp, "shots"); fs.mkdirSync(path.join(sd, "ios-6.9"), { recursive: true });
  const png = Buffer.from("png-bytes-1"); fs.writeFileSync(path.join(sd, "ios-6.9", "1-a.png"), png);
  const md5 = crypto.createHash("md5").update(png).digest("hex");
  const shotClient = (sum) => ({ get: async (p) => /appScreenshotSets$/.test(p) ? { data: [{ id: "set1", attributes: { screenshotDisplayType: "APP_IPHONE_67" } }] } : { data: [{ id: "old", attributes: { sourceFileChecksum: sum } }] } });
  const { ASC_SHOT_TYPES } = await import("./rules.mjs");
  assert.equal(ASC_SHOT_TYPES["ios-6.9"], "APP_IPHONE_67");
  assert.deepEqual(await planAscShots(shotClient(md5), ok, live, sd), []);
  const shotOps = await planAscShots(shotClient("stale"), ok, live, sd);
  assert.deepEqual(shotOps.map(o => o.what), ["APP_IPHONE_67 1 screenshots"]);
  assert.deepEqual(await planAscShots(shotClient("stale"), ok, { ...live, state: "READY_FOR_SALE" }, sd), []);   // live version: no shot edits
  const sc = []; routes.length = 0; routes.push(["PUT", /upload\.example/, [200, undefined]]);
  await shotOps[0].run({ call: async (m, p, b) => { sc.push([m, p]); return m === "POST" ? { data: { id: "new", attributes: { uploadOperations: [{ method: "PUT", url: "https://upload.example/1", offset: 0, length: 4, requestHeaders: [{ name: "X", value: "1" }] }] } } } : {}; } });
  assert.deepEqual(sc, [["POST", "/v1/appScreenshots"], ["PATCH", "/v1/appScreenshots/new"], ["DELETE", "/v1/appScreenshots/old"]]);   // old goes last
  const up = calls.at(-1); assert.equal(up.url, "https://upload.example/1"); assert.equal(Buffer.from(up.body).toString(), "png-");   // bytes offset..offset+length
  // a failed upload removes its own half-made screenshot and keeps the old one
  const upload = { data: { id: "new", attributes: { uploadOperations: [{ method: "PUT", url: "https://upload.example/1", offset: 0, length: 4, requestHeaders: [] }] } } };
  const shotCall = async (m, p) => { sc.push([m, p]); return m === "POST" ? upload : {}; };
  sc.length = 0; routes.length = 0; routes.push(["PUT", /upload\.example/, [500, {}]]);
  await assert.rejects(shotOps[0].run({ call: shotCall }), /500/);
  assert.deepEqual(sc, [["POST", "/v1/appScreenshots"], ["DELETE", "/v1/appScreenshots/new"]]);
  // a full set (Apple's 10) makes room for one at a time
  const full = Array.from({ length: 10 }, (_, i) => ({ id: `o${i}`, attributes: { sourceFileChecksum: "x" } }));
  const [fullOp] = await planAscShots({ get: async (p) => /Sets$/.test(p) ? shotClient("x").get(p) : { data: full } }, ok, live, sd);
  sc.length = 0; routes.length = 0; routes.push(["PUT", /upload\.example/, [200, undefined]]);
  await fullOp.run({ call: shotCall });
  assert.deepEqual(sc.slice(0, 4).map(c => c[0]), ["DELETE", "POST", "PATCH", "DELETE"]); assert.equal(sc.filter(c => c[0] === "DELETE").length, 10);

  // play(): an RS256 assertion exchanged for a token, then calls on the package; readPlay reads listings and notes
  const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const saf = path.join(tmp, "sa.json"); fs.writeFileSync(saf, JSON.stringify({ client_email: "sa@x", token_uri: "https://oauth.example/token", private_key: rsa.privateKey.export({ type: "pkcs8", format: "pem" }) }));
  routes.length = 0;
  routes.push(["POST", /oauth\.example\/token/, [200, { access_token: "T" }]]);
  routes.push(["POST", /applications\/com\.x\/edits$/, [200, { id: "E" }]]);
  routes.push(["GET", /edits\/E\/listings$/, [200, { listings: [{ language: "en-US", title: "Game", shortDescription: "Short", fullDescription: "Desc" }] }]]);
  routes.push(["GET", /edits\/E\/tracks\/production/, [200, { releases: [{ name: "7", status: "completed", releaseNotes: [{ language: "en-US", text: "New" }] }] }]]);
  routes.push(["GET", /listings\/en-US\/phoneScreenshots/, [200, { images: [] }]]);
  routes.push(["DELETE", /listings\/en-US\/phoneScreenshots/, [200, {}]]);
  routes.push(["POST", /upload\/androidpublisher.*phoneScreenshots\?uploadType=media/, [200, {}]]);
  const p = await play(saf, "com.x");
  const tokenCall = calls.find(c => c.url === "https://oauth.example/token");
  const assertion = new URLSearchParams(tokenCall.body).get("assertion").split(".");
  assert.ok(crypto.verify("sha256", Buffer.from(`${assertion[0]}.${assertion[1]}`), rsa.publicKey, Buffer.from(assertion[2], "base64url")));
  assert.equal(JSON.parse(Buffer.from(assertion[1], "base64url")).scope, "https://www.googleapis.com/auth/androidpublisher");
  const pLive = await readPlay(p);
  assert.deepEqual(pLive, { edit: "E", version: "7 completed", locales: { "en-US": { name: "Game", short_description: "Short", description: "Desc", whats_new: "New" } } });
  assert.equal(calls.at(-1).headers.Authorization, "Bearer T");
  fs.mkdirSync(path.join(sd, "play-phone")); fs.writeFileSync(path.join(sd, "play-phone", "1-a.png"), png);
  const pOps = await planPlayShots(p, ok, pLive, sd);
  assert.deepEqual(pOps.map(o => o.what), ["phoneScreenshots 1 images"]);
  const n0 = calls.length; await pOps[0].run(p);
  assert.deepEqual(calls.slice(n0).map(c => c.method), ["DELETE", "POST"]);
  assert.equal(calls.at(-1).headers["Content-Type"], "image/png");

  // creds(): env wins and ~ expands; nothing set means no clients
  const env = { ...process.env };
  Object.assign(process.env, { ASC_KEY_ID: "K9", ASC_ISSUER: "I9", ASC_KEY_PATH: "~/k9.p8", PLAY_SERVICE_ACCOUNT: "~/sa.json" });
  const c = creds();
  assert.deepEqual(c.asc, { keyId: "K9", issuer: "I9", keyPath: path.join(os.homedir(), "k9.p8") });
  assert.equal(c.play, path.join(os.homedir(), "sa.json"));
  process.env = env;
  globalThis.fetch = realFetch;

  // the CLI: exit codes are what scripts and CI read
  const app = fs.mkdtempSync(path.join(os.tmpdir(), "lk-cli-"));
  const cli = (args) => { try { return { code: 0, out: exec("node", [path.join(path.dirname(new URL(import.meta.url).pathname), "cli.mjs"), ...args], { cwd: app, encoding: "utf8", env: { PATH: process.env.PATH, HOME: app } }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };
  assert.deepEqual([cli([]).code, cli(["nope"]).code], [0, 2]);
  assert.match(cli([]).out, /usage: listing-kit check/);
  for (const f of ["--help", "-h"]) { assert.equal(cli([f]).code, 0); assert.match(cli([f]).out, /usage: listing-kit check/); }
  assert.equal(cli(["--version"]).out.trim(), JSON.parse(fs.readFileSync(new URL("package.json", import.meta.url), "utf8")).version);
  assert.match(cli(["check"]).out, /no store.json/); assert.equal(cli(["check"]).code, 2);
  fs.writeFileSync(path.join(app, "store.json"), JSON.stringify(ok));
  assert.deepEqual([cli(["check"]).code, /ready\./.test(cli(["check"]).out)], [0, true]);
  assert.equal(cli(["check", "--update"]).code, 0);
  fs.writeFileSync(path.join(app, "bad.json"), JSON.stringify(loc({ subtitle: "x".repeat(31) })));
  const bad = cli(["check", "--file", "bad.json"]);
  assert.equal(bad.code, 1); assert.match(bad.out, /1 error\(s\): the stores would reject this/);
  assert.match(cli(["push", "--yes", "--file", "bad.json"]).out, /Nothing was pushed/);
  assert.equal(cli(["push", "--yes", "--file", "bad.json"]).code, 1);
  const noIds = cli(["diff"]);   // no bundleId / package in store.json: both stores say why they were skipped, nothing pending
  assert.equal(noIds.code, 2); assert.match(noIds.out, /ios: no ios.bundleId in store.json, skipped/); assert.match(noIds.out, /android: no android.package/);
  fs.writeFileSync(path.join(app, "store.json"), JSON.stringify({ ...ok, ios: { bundleId: "com.x" }, android: { package: "com.x" } }));
  const noCreds = cli(["push"]);   // no --yes: shows the plan; no credentials in HOME or env: both skipped
  const noKey = cli(["push", "--yes"]);   // asked to write and wrote nothing
  assert.equal(noKey.code, 2); assert.match(noKey.out, /nothing was pushed: no store was read/);
  assert.match(noCreds.out, /push writes to the live stores/); assert.match(noCreds.out, /no ASC credentials/); assert.match(noCreds.out, /no Play service account/);
  assert.match(cli(["diff", "--ios"]).out, /^\s*ios: no ASC credentials/m); assert.doesNotMatch(cli(["diff", "--ios"]).out, /android/);

  // a live version, against a stand-in Apple: text that cannot be sent is not "matches", and a push of only that is not a success
  const apple = path.join(app, "apple.mjs");
  fs.writeFileSync(apple, `const item = (id, attributes) => ({ id, attributes });
    const routes = [[/filter.bundleId/, [item("a", {})]], [/appStoreVersions\\?filter.platform.=IOS&/, [item("v", { appStoreState: "READY_FOR_SALE", versionString: "1" }), item("v0", {})]],
      [/appInfos$/, [item("i", { appStoreState: "READY_FOR_SALE" })]], [/VersionLocalizations/, [item("vl", { locale: "en-US", supportUrl: "https://x.co", description: process.env.LIVE_DESC, keywords: "a,b", whatsNew: "New" })]],
      [/InfoLocalizations/, [item("il", { locale: "en-US", name: "Game", subtitle: "Sub", privacyPolicyUrl: "https://x.co/p" })]]];
    globalThis.fetch = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify({ data: routes.find(([re]) => re.test(url))[1] }) });`);
  const onApple = (args, desc) => { try { return { code: 0, out: exec("node", ["--import", apple, path.join(path.dirname(new URL(import.meta.url).pathname), "cli.mjs"), ...args, "--ios"], { cwd: app, encoding: "utf8", env: { PATH: process.env.PATH, HOME: app, ASC_KEY_ID: "K", ASC_ISSUER: "I", ASC_KEY_PATH: p8, LIVE_DESC: desc } }) }; } catch (e) { return { code: e.status, out: `${e.stdout}${e.stderr}` }; } };
  const same = onApple(["diff"], "Desc"); assert.equal(same.code, 0, same.out); assert.match(same.out, /matches store.json/);
  for (const [args, code] of [[["diff"], 1], [["push", "--yes"], 2]]) {
    const r = onApple(args, "Old"); assert.equal(r.code, code, r.out);
    assert.match(r.out, /skipped en-US description/); assert.doesNotMatch(r.out, /matches store.json/);
  }

  // shots: an unknown size is an error, and a crash midway leaves the last good set in the folder
  const pw = path.join(app, "node_modules/@playwright/test"); fs.mkdirSync(pw, { recursive: true }); fs.writeFileSync(path.join(app, "package.json"), "{}");
  fs.writeFileSync(path.join(pw, "index.js"), `const fs = require("fs"); const page = { on() {}, goto() {}, waitForFunction() {}, waitForTimeout() {}, close() {}, screenshot: ({ path }) => fs.writeFileSync(path, "new") };
    exports.chromium = { launch: async () => ({ newPage: async () => page, close() {} }) };`);
  const scenes = (second) => fs.writeFileSync(path.join(app, "listing.shots.mjs"), `export default { url: "x", sizes: { "ios-6.9": [1, 1] }, scenes: [{ name: "a", setup() {} }, { name: "b", setup() { ${second} } }] }`);
  const set = path.join(app, "store/shots/ios-6.9"); fs.mkdirSync(set, { recursive: true }); fs.writeFileSync(path.join(set, "1-old.png"), "old");
  scenes("throw new Error('scene broke')");
  assert.equal(cli(["shots", "--size", "ios-69"]).code, 2); assert.match(cli(["shots", "--size", "ios-69"]).out, /no size "ios-69"; sizes: ios-6.9/);
  assert.equal(cli(["shots"]).code, 2); assert.deepEqual(fs.readdirSync(set), ["1-old.png"]);
  scenes(""); assert.equal(cli(["shots"]).code, 0); assert.deepEqual(fs.readdirSync(set), ["1-a.png", "2-b.png"]);
  fs.rmSync(app, { recursive: true }); fs.rmSync(tmp, { recursive: true });
}
console.log("listing-kit: ok");
