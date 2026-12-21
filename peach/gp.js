/*
 * Golden Peach port for Tamagotchi Paradise: Tropical/Glacier feature -> Land / Water / Sky / Jade Forest.
 * Works on two dumps the user supplies (target + donor). Nothing from either firmware lives in this file:
 * assets are copied donor -> target at patch time, new behaviour is our own helper page (helper.s).
 * Runs in the browser and in node. GPL-3.0-or-later.
 * Archive / sprite pack / script layout follows GMMan's tama-para-research and what Paramix Studio (mameise) documents.
 */
(function (root) {
'use strict';

const ASSET = 0x111000, XIPF = 0x11000, XIP = 0x10000000, ARC2 = 0x32435241;
const MAGIC = 0x48435047, VERSION = 2;          // 'GPCH'. 2: evolution reads the scribble count
const PAGES = [0x104000, 0x103000, 0x102000, 0x101000, 0x105000, 0x106000, 0x100000];   // helper page candidates
const ITEM = 6048, REC = 46, PART = 66;

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const w16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; };
const w32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const hex = (b, o, n) => Array.from(b.subarray(o, o + n), (x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }
const words = (t) => { const a = []; for (let i = 0; i + 1 < t.length; i += 2) a.push(u16(t, i)); return a; };
const bytes = (a) => { const b = new Uint8Array(2 * a.length); a.forEach((v, i) => w16(b, 2 * i, v)); return b; };
class GpError extends Error {}
const fail = (m) => { throw new GpError(m); };

// ---------------------------------------------------------------- containers
function arc2Parse(b, off) {
  if (off + 16 > b.length || u32(b, off) !== ARC2) fail('no asset archive at 0x' + off.toString(16));
  const n = u32(b, off + 12), ents = [];
  for (let i = 0; i < n; i++) { const e = off + 16 + 16 * i; ents.push({ flags: u32(b, e), offset: u32(b, e + 4), clen: u32(b, e + 8), ulen: u32(b, e + 12) }); }
  return { chk: u32(b, off + 4), length: u32(b, off + 8), ents };
}
function arc2Sum(b, off, length) { let s = 0; for (let i = off + 8; i < off + 16 + length; i++) s = (s + b[i]) >>> 0; return s; }
const arc2Files = (b, off) => arc2Parse(b, off).ents.map((e) => b.slice(off + e.offset, off + e.offset + e.ulen));
function arc2Build(files) {
  let pos = 16 + 16 * files.length; const ents = [], body = [];
  for (const f of files) {
    const pad = (4 - pos % 4) % 4; if (pad) { body.push(new Uint8Array(pad)); pos += pad; }
    const al = f.length + ((4 - f.length % 4) % 4);
    ents.push([0, pos, al, f.length]); body.push(f); if (al > f.length) body.push(new Uint8Array(al - f.length)); pos += al;
  }
  const out = new Uint8Array(pos);
  w32(out, 0, ARC2); w32(out, 8, pos - 16); w32(out, 12, files.length);
  ents.forEach((e, i) => e.forEach((v, k) => w32(out, 16 + 16 * i + 4 * k, v)));
  out.set(concat(body), 16 + 16 * files.length);
  w32(out, 4, arc2Sum(out, 0, pos - 16));
  return out;
}
// data pack: u32 offsets in words, last one = end
function dpSplit(d) { const n = u32(d, 0) / 2 - 1, t = []; for (let i = 0; i < n; i++) t.push(d.slice(u32(d, 4 * i) * 2, u32(d, 4 * i + 4) * 2)); return t; }
function dpJoin(tabs) { const h = new Uint8Array(4 * (tabs.length + 1)); let pos = h.length; tabs.forEach((t, i) => { w32(h, 4 * i, pos / 2); pos += t.length; }); w32(h, 4 * tabs.length, pos / 2); return concat([h, ...tabs]); }
// sprite pack: u32 byte offsets
function packSplit(p) { const n = u32(p, 0) / 4, o = []; for (let i = 0; i < n; i++) o.push(u32(p, 4 * i)); return o.map((a, i) => p.slice(a, i + 1 < n ? o[i + 1] : p.length)); }
function packJoin(es) {
  let pos = 4 * es.length; const offs = [], parts = [];
  for (const e of es) { const pad = (4 - pos % 4) % 4; if (pad) { parts.push(new Uint8Array(pad)); pos += pad; } offs.push(pos); parts.push(e); pos += e.length; }
  const h = new Uint8Array(4 * es.length); offs.forEach((o, i) => w32(h, 4 * i, o));
  return concat([h, ...parts]);
}

const FELD_MAGIC = 0x444C4546;
function menuClaims(rom, end) {
  const claims = [];
  for (let p = 0x90000; p < 0x110000; p += 0x1000) {
    const c = p + 0x140; if (u32(rom, c) !== FELD_MAGIC) continue;
    const ver = u32(rom, c + 4), at = [u32(rom, c + 8)];
    if (ver >= 2) at.push(u32(rom, c + 272));
    if (ver >= 4) at.push(u32(rom, c + 364));
    if (ver >= 11) at.push(u32(rom, c + 612));
    if (ver >= 12) at.push(u32(rom, c + 624), u32(rom, c + 632));
    for (const a of at) if (a >= ASSET && a < rom.length && a % 0x1000 === 0 && a >= (end & ~0xfff)) claims.push(a);
  }
  return claims;
}

/* what else sits in the code area (for the log only; every site we touch is byte-checked anyway) */
function others(rom) {
  const found = [], tag = (p, n) => String.fromCharCode(...rom.subarray(p, p + n));
  for (let p = 0x90000; p < 0x110000; p += 0x1000) {
    if (u32(rom, p + 0x140) === FELD_MAGIC) found.push('Paramix/ParaLab menu at 0x' + p.toString(16));
    if (tag(p, 4) === 'PSF1') found.push('ParaLab special food at 0x' + p.toString(16));
    if (tag(p, 4) === 'KPET') found.push('PET menu patch at 0x' + p.toString(16));
    if (tag(p + 0x80, 7) === 'ZHLANG0') found.push('ParaLab language patch at 0x' + p.toString(16));
  }
  if (u32(rom, 0x10F000) === 0x31584953) found.push('Paramix extra fields (SIX1) at 0x10f000');
  return found;
}

function open(rom) {
  if (rom.length !== 0x1000000) fail('expected a 16 MB flash dump, got ' + rom.length + ' bytes');
  if (String.fromCharCode(...rom.subarray(0, 8)) !== 'SONIXDEV') fail('not a Paradise flash dump (SONIXDEV header missing)');
  const R = arc2Parse(rom, ASSET);
  if (R.ents.length !== 3) fail('unexpected asset archive (' + R.ents.length + ' files)');
  if (arc2Sum(rom, ASSET, R.length) !== R.chk) fail('asset archive checksum is wrong, bad dump?');
  const files = arc2Files(rom, ASSET);
  const end = ASSET + 16 + R.length;
  let limit = (end + 0xfff) & ~0xfff;
  const blank = (p) => { for (let i = p; i < p + 0x1000; i++) if (rom[i] !== 0xff) return false; return true; };
  while (limit < rom.length && blank(limit)) limit += 0x1000;
  // Paramix/ParaLab menu: its save slots / catalog start right behind the assets, blank until the menu uses them
  const menu = menuClaims(rom, end); if (menu.length) limit = Math.min(limit, ...menu);
  return { menu: menu.length > 0, rom, files, tabs: dpSplit(files[0]), entries: packSplit(files[1]), texts: arc2Files(files[2], 0), end, limit };
}
const assemble = (A) => arc2Build([dpJoin(A.tabs), packJoin(A.entries), arc2Build(A.texts)]);

// ---------------------------------------------------------------- firmware checks
function matchFamily(rom, P) {
  for (const k of Object.keys(P.families)) {
    const st = P.families[k].sites.map((s) => { const h = hex(rom, XIPF + s.off, s.orig.length / 2); return h === s.orig ? 0 : (s.kind === 'bytes' && h === s.new) ? 1 : 2; });
    if (st.every((x) => x === 0)) return { family: k, state: 'stock' };
  }
  return null;
}
const isDonor = (rom, P) => P.donor.checks.every((c) => hex(rom, XIPF + c.off, c.orig.length / 2) === c.orig);
function findInstall(rom) { for (let p = XIPF; p < ASSET; p += 0x1000) if (u32(rom, p) === MAGIC) return { page: p, version: u32(rom, p + 4) }; return null; }
const FAMID = { gen1: 1, jade: 2 }, NSITES = 14;
// family of an older install that can be brought up to date: helper says which, the 'fix' sites are still stock
function oldInstall(rom, P, inst) {
  if (!inst || inst.version >= VERSION) return null;
  const k = Object.keys(P.families).find((f) => FAMID[f] === u32(rom, inst.page + 8));
  if (!k || !P.families[k].sites.every((s) => s.kind !== 'fix' || hex(rom, XIPF + s.off, s.orig.length / 2) === s.orig)) return null;
  return k;
}
function inspect(rom, P) {
  let a; try { a = open(rom); } catch (e) { return { ok: false, why: e.message }; }
  const inst = findInstall(rom), fam = matchFamily(rom, P), donor = isDonor(rom, P), old = oldInstall(rom, P, inst);
  return { ok: true, installed: inst, upgrade: old, family: fam ? fam.family : null, label: fam ? P.families[fam.family].label : old ? P.families[old].label : donor ? P.donor.label : null, donor, free: a.limit - a.end };
}
// older install -> current: only the sites added since, no donor needed
function upgrade(target, P, H, inst, k) {
  const out = target.slice(), F = P.families[k], tab = inst.page + H.sites, todo = [];
  let e = 0; while (e < NSITES && u32(out, tab + 16 * e)) e++;
  for (const s of F.sites.filter((s) => s.kind === 'fix')) {
    const fo = XIPF + s.off, n = s.orig.length / 2;
    if (hex(out, fo, n) !== s.orig) fail('code at ' + s.id + ' is not what we expect');
    if (e >= NSITES) fail('no room left in the helper page to note the change');
    todo.push([fo, unhex(s.new), tab + 16 * e++]);
  }
  for (const [fo, nb, at] of todo) { w32(out, at, fo); w32(out, at + 4, nb.length); out.set(out.subarray(fo, fo + nb.length), at + 8); out.set(nb, fo); }
  w32(out, inst.page + 4, VERSION);
  const log = ['older Golden Peach patch found (version ' + inst.version + '), brought up to version ' + VERSION,
    todo.length + ' code sites: evolution now counts the care mistakes that are left'];
  return { rom: out, log, family: k, label: F.label, page: inst.page, upgraded: true };
}

// ---------------------------------------------------------------- thumb branches
function encBl(from, to) {
  const off = to - (from + 4); if (off < -0x1000000 || off >= 0x1000000 || off & 1) fail('bl out of range');
  const S = off < 0 ? 1 : 0, I1 = (off >> 23) & 1, I2 = (off >> 22) & 1, J1 = (~(I1 ^ S)) & 1, J2 = (~(I2 ^ S)) & 1;
  const b = new Uint8Array(4); w16(b, 0, 0xF000 | (S << 10) | ((off >> 12) & 0x3ff)); w16(b, 2, 0xD000 | (J1 << 13) | (J2 << 11) | ((off >> 1) & 0x7ff)); return b;
}
function decBl(b, o, from) {
  const h1 = u16(b, o), h2 = u16(b, o + 2); if ((h1 & 0xF800) !== 0xF000 || (h2 & 0xD000) !== 0xD000) return null;
  const S = (h1 >> 10) & 1, J1 = (h2 >> 13) & 1, J2 = (h2 >> 11) & 1, I1 = (~(J1 ^ S)) & 1, I2 = (~(J2 ^ S)) & 1;
  let off = (S << 24) | (I1 << 23) | (I2 << 22) | ((h1 & 0x3ff) << 12) | ((h2 & 0x7ff) << 1); if (S) off -= 1 << 25;
  return from + 4 + off;
}
function encBcc(from, to, cond) {   // b<cond>.w, +-1 MB
  const off = to - (from + 4); if (off < -0x100000 || off >= 0x100000 || off & 1) fail('helper page too far from a hook');
  const S = off < 0 ? 1 : 0, b = new Uint8Array(4);
  w16(b, 0, 0xF000 | (S << 10) | (cond << 6) | ((off >> 12) & 0x3f)); w16(b, 2, 0x8000 | (((off >> 18) & 1) << 13) | (((off >> 19) & 1) << 11) | ((off >> 1) & 0x7ff)); return b;
}
function decBcc(b, o, from) {
  const h1 = u16(b, o), h2 = u16(b, o + 2); if ((h1 & 0xF800) !== 0xF000 || (h2 & 0xD000) !== 0x8000) return null;
  const S = (h1 >> 10) & 1; let off = (S << 20) | (((h2 >> 11) & 1) << 19) | (((h2 >> 13) & 1) << 18) | ((h1 & 0x3f) << 12) | ((h2 & 0x7ff) << 1); if (S) off -= 1 << 21;
  return { to: from + 4 + off, cond: (h1 >> 6) & 15 };
}

// ---------------------------------------------------------------- asset port
const key = (e) => { let h = 2166136261; for (let i = 0; i < e.length; i++) h = Math.imul(h ^ e[i], 16777619); return e.length + ':' + (h >>> 0); };
function scriptsOf(tabs) { const ix = words(tabs[13]), w = words(tabs[14]); return { ix, w, get: (a) => w.slice(2 * ix[a], a + 1 < ix.length ? 2 * ix[a + 1] : w.length) }; }
function parseScript(s) {
  const ops = []; let i = 1;
  while (i < s.length) {
    const op = s[i]; if (op === 0xFCBD && i === s.length - 1) break;
    let n = 0; for (let m = op >> 8; m; m >>= 1) n += m & 1;
    ops.push({ op: op & 255, mask: op >> 8, p: s.slice(i + 1, i + 1 + n) }); i += 1 + n;
  }
  return ops;
}
/* copies sprites / scripts / particle records donor -> target, reusing whatever the target already has */
function importer(D, T, log) {
  const have = new Map(); T.entries.forEach((e, i) => { const k = key(e); if (!have.has(k)) have.set(k, []); have.get(k).push(i); });
  const sprites = new Map(), anims = new Map(), parts = new Map();
  const S = scriptsOf(D.tabs), X = scriptsOf(T.tabs), made = [];
  const tparts = []; for (let o = 0; o + PART <= T.tabs[2].length; o += PART) tparts.push(T.tabs[2].slice(o, o + PART));
  const sprite = (i) => {
    if (sprites.has(i)) return sprites.get(i);
    const e = D.entries[i]; if (!e) fail('donor picture ' + i + ' missing');
    let id = (have.get(key(e)) || []).find((j) => same(T.entries[j], e));
    if (id === undefined) { id = T.entries.length; T.entries.push(e); have.set(key(e), [id]); log.push('picture ' + i + ' copied as ' + id); }
    sprites.set(i, id); return id;
  };
  const particle = (i) => {
    if (parts.has(i)) return parts.get(i);
    const r = D.tabs[2].slice(PART * i, PART * i + PART); if (r.length !== PART) fail('donor effect ' + i + ' missing');
    if (u16(r, 4) !== 0xFFFF) fail('donor effect ' + i + ' has a layout we do not know');
    w16(r, 2, sprite(u16(r, 2)));
    let id = tparts.findIndex((t) => same(t, r));
    if (id < 0) { id = tparts.length; tparts.push(r); log.push('effect ' + i + ' copied as ' + id); }
    parts.set(i, id); return id;
  };
  const anim = (a) => {
    if (anims.has(a)) return anims.get(a);
    if (a >= S.ix.length) fail('donor script ' + a + ' missing');
    const id = X.ix.length + made.length; anims.set(a, id); made.push(null);
    const s = S.get(a), out = [s[0]];
    for (const o of parseScript(s)) {
      const p = o.p.slice();
      if (o.mask & 0x80 && p.length) { if (o.op === 16) p[0] = anim(p[0]); else if (o.op === 1) p[0] = sprite(p[0]); else if (o.op === 15) p[0] = particle(p[0]); }
      out.push(o.op | (o.mask << 8), ...p);
    }
    if (out.length & 1) out.push(0xFCBD);
    made[id - X.ix.length] = out; return id;
  };
  const done = () => {
    const ix = X.ix.slice(), w = X.w.slice(); if (w.length & 1) fail('script table has an odd length');
    for (const o of made) { if (w.length / 2 > 0xFFFF) fail('script table full'); ix.push(w.length / 2); w.push(...o); }
    T.tabs[13] = bytes(ix); T.tabs[14] = bytes(w); T.tabs[2] = concat(tparts);
    if (made.length) log.push(made.length + ' scripts copied');
  };
  return { sprite, anim, done };
}
function itemFind(tab, id) { for (let o = 0; o + REC <= tab.length; o += REC) if (u16(tab, o) === id) return o; return -1; }
function txtWords(t, i) { const out = []; for (let o = 2 * u16(t, 2 * i); o + 1 < t.length; o += 2) { const c = u16(t, o); if (!c) break; out.push(c); } return out; }
/* text table: n offsets (words), then the strings. entry 0 is no string: two offsets, to a block that sits behind the
 * last string and to the end of the table. the new string goes in front of that block and both offsets move with it */
function textAppend(t, ws) {
  const n = u16(t, 0), end = t.length / 2; if (t.length & 1) fail('text table has an odd length');
  const e0 = u16(t, 2 * 0), last = u16(t, 2 * (n - 1));
  // the two offsets of entry 0 are taken from the layout, not from the file: Paramix's rename leaves them stale
  const tail = last + txtWords(t, n - 1).length + 1, fin = end;
  if (e0 !== n || u16(t, 2) !== n + 2 || tail > end) fail('text table has a layout we do not know');
  const add = ws.length + 1; if (end + 1 + add > 0xFFFF) fail('text table full');
  const h = new Uint8Array(2 * (n + 1)); for (let i = 0; i < n; i++) w16(h, 2 * i, u16(t, 2 * i) + 1);
  w16(h, 2 * n, tail + 1);
  const body = t.slice(2 * n, 2 * tail); w16(body, 0, tail + 1 + add); w16(body, 2, fin + 1 + add);
  return concat([h, body, bytes(ws.concat([0])), t.subarray(2 * tail)]);
}

// ---------------------------------------------------------------- the patch
/**
 * target, donor: Uint8Array flash dumps. P: profiles.json, H: helper.json. opt: { odds: true }
 * returns { rom, log[], family, page }. Throws GpError with a readable reason, the target is never touched.
 */
function apply(target, donor, P, H, opt) {
  opt = Object.assign({ odds: true }, opt || {});
  const log = [];
  const inst = findInstall(target);
  if (inst) {
    const k = oldInstall(target, P, inst);
    if (!k) fail(inst.version >= VERSION ? 'this ROM already has the Golden Peach patch' : 'this ROM has an older Golden Peach patch that cannot be updated here, start from the unpatched ROM');
    return upgrade(target, P, H, inst, k);
  }
  if (isDonor(target, P)) fail('the ROM to patch is a Tropical/Glacier one, it already has Golden Peaches');
  const m = matchFamily(target, P); if (!m) fail('unknown firmware in the ROM to patch (not stock Land / Water / Sky / Jade Forest, or other mods moved the code we hook)');
  if (!isDonor(donor, P)) fail('the donor has to be a Tropical or Glacier dump');
  const F = P.families[m.family], T = open(target), D = open(donor);
  if (!same(assemble(T), target.subarray(ASSET, T.end))) fail('asset archive of the ROM to patch has a layout we cannot rebuild');
  log.push('target: ' + F.label + ', donor: ' + P.donor.label);

  // --- assets
  const oth = others(target); if (oth.length) log.push('also in this ROM: ' + oth.join(', '));
  const imp = importer(D, T, log);
  const drec = itemFind(D.tabs[10], ITEM); if (drec < 0) fail('donor has no item ' + ITEM);
  const rec = D.tabs[10].slice(drec, drec + REC);
  if (u16(rec, 4) !== P.donor.pic) fail('donor item picture is not the one we expect');
  const pic = imp.sprite(P.donor.pic);
  const script = imp.anim(P.donor.script); imp.done();
  for (const p of F.bigegg) { const e = T.entries[p]; if (!e || e[8] !== 64 || e[9] !== 64) fail('field egg picture ' + p + ' is not where we expect it'); }
  // name, all languages
  const dn = u16(rec, 2) + 1; if (D.texts.length !== T.texts.length) fail('language count differs');
  const tn = u16(T.texts[0], 0);
  T.texts = T.texts.map((t, i) => {
    if (u16(t, 0) !== tn) fail('text tables differ in length');
    const ws = txtWords(D.texts[i], dn); if (!ws.length) fail('donor item name missing (language ' + i + ')');
    const seen = new Set(); for (let o = 2 * tn; o + 1 < t.length; o += 2) seen.add(u16(t, o));
    const miss = ws.filter((c) => !seen.has(c)); if (miss.length) log.push('note: language ' + i + ' name uses ' + miss.length + ' glyphs this ROM never uses itself');
    return textAppend(t, ws);
  });
  // item record: text + picture renumbered, rest as the donor has it
  w16(rec, 2, tn - 1); w16(rec, 4, pic); w16(rec, 6, pic);
  let it = T.tabs[10]; const at = itemFind(it, ITEM);
  if (at >= 0) { if (u16(it, at + 2) || u16(it, at + 4)) fail('item ' + ITEM + ' already exists in this ROM'); it = it.slice(); it.set(rec, at); log.push('item ' + ITEM + ' filled into its empty record'); }
  else { if (it.length % REC) fail('item table has an odd size'); it = concat([it, rec]); log.push('item ' + ITEM + ' appended'); }
  T.tabs[10] = it;
  const arc = assemble(T), end = ASSET + arc.length;
  if (end > T.limit) fail('no room: assets would end at 0x' + end.toString(16) + ', free space ends at 0x' + T.limit.toString(16) + (T.menu ? '. The Paramix/ParaLab menu keeps its save slots right behind the assets. Patch the stock ROM with this tool first, then add the menu.' : ''));
  log.push('assets grow by ' + (end - T.end) + ' bytes');

  // --- helper page
  const out = target.slice();
  const blank = (p) => { for (let i = p; i < p + 0x1000; i++) if (out[i] !== 0xff) return false; return true; };
  // lowest free page behind the code: ParaLab/Paramix look for their own room from the top down to the first used page,
  // so sitting at the bottom keeps their free run in one piece (the old fixed 0x104000 split it and they refused)
  let low = 0x90000; while (low < 0x10e000 && !blank(low)) low += 0x1000;
  const page = [low].concat(PAGES).find((p) => p < 0x10f000 && blank(p)); if (page === undefined) fail('no free code page left for the helper');
  const base = XIP + page - XIPF, blob = unhex(H.hex);
  if (u32(blob, 0) !== MAGIC) fail('helper blob is broken');
  w32(blob, 4, VERSION); w32(blob, 8, m.family === 'jade' ? 2 : 1); w32(blob, 12, opt.odds ? 1 : 0);
  const slot = (n, v) => { if (!(n in H.slots)) fail('helper has no slot ' + n); w32(blob, H.slots[n], v >>> 0); };
  for (const k of Object.keys(F.slots)) slot(k, F.slots[k]);
  slot('S_PEACHPIC', pic); slot('S_SCRIPT', script);
  F.bigegg.forEach((v, i) => w16(blob, H.slots.T_BIGEGG + 2 * i, v));
  if (F.slots.S_EGGTAB) {   // jade: the fw's small egg script per field, plus Paramix's "Sky in the Water slot" row
    const eg = [0, 1, 2].map((k) => u16(out, XIPF + F.slots.S_EGGTAB - XIP + 2 * k));
    [eg[0], eg[1], eg[2], eg[0], F.eggalt, eg[2]].forEach((v, i) => w16(blob, H.slots.T_EGGSCR + 2 * i, v));
  }
  F.siteA.forEach((v, i) => w32(blob, H.slots.SITE_A + 4 * i, v)); F.siteB.forEach((v, i) => w32(blob, H.slots.SITE_B + 4 * i, v));

  // --- hooks: everything checked first, then written
  const sites = F.sites.filter((s) => opt.odds || s.kind !== 'bytes'), todo = [];
  if (sites.length > NSITES) fail('too many sites for the helper page');
  sites.forEach((s, i) => {
    const fo = XIPF + s.off, pc = XIP + s.off, n = s.orig.length / 2;
    if (hex(out, fo, n) !== s.orig) fail('code at ' + s.id + ' is not what we expect');
    let nb;
    if (s.kind === 'bytes' || s.kind === 'fix') nb = unhex(s.new);
    else {
      const to = base + H.entries[s.entry];
      if (s.kind === 'bl') { if (decBl(out, fo, pc) === null) fail(s.id + ' is not a call'); nb = encBl(pc, to); if (decBl(nb, 0, pc) !== to) fail('bl encoder is off'); }
      else { const d = decBcc(out, fo, pc); if (!d) fail(s.id + ' is not a branch'); nb = encBcc(pc, to, d.cond); const c = decBcc(nb, 0, pc); if (!c || c.to !== to || c.cond !== d.cond) fail('branch encoder is off'); }
    }
    const e = H.sites + 16 * i; w32(blob, e, fo); w32(blob, e + 4, n); blob.set(out.subarray(fo, fo + n), e + 8);
    todo.push([fo, nb]);
  });
  out.set(blob, page);
  for (const [fo, nb] of todo) out.set(nb, fo);
  out.set(arc, ASSET);
  log.push('helper page at flash 0x' + page.toString(16) + ' (' + blob.length + ' bytes), ' + todo.length + ' code sites' + (opt.odds ? ', 9 egg roll 10% -> 50%' : ''));

  // --- re-read what we wrote
  const V = open(out);
  if (itemFind(V.tabs[10], ITEM) < 0 || u16(V.texts[0], 0) !== tn + 1 || V.entries.length !== T.entries.length) fail('self check failed');
  const O = open(target).texts;
  V.texts.forEach((t, i) => {
    const n = u16(t, 0), ws = txtWords(D.texts[i], dn);
    if (u16(t, 2 * n + 2) !== t.length / 2 || u16(t, 2 * n) !== u16(t, 2 * (n - 1)) + ws.length + 1 || !same(txtWords(t, n - 1), ws)) fail('text self check failed');
    for (let j = 1; j < tn; j++) if (!same(txtWords(t, j), txtWords(O[i], j))) fail('text ' + j + ' moved');
  });
  return { rom: out, log, family: m.family, label: F.label, page, pic, script, text: tn };
}

const api = { apply, inspect, open, assemble, GpError, VERSION, _: { encBl, decBl, encBcc, decBcc, scriptsOf, parseScript, itemFind, txtWords, dpSplit, packSplit, arc2Files, arc2Sum, arc2Parse, hex, u16, u32 } };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.GoldenPeach = api;
})(typeof self !== 'undefined' ? self : this);
