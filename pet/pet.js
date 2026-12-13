/*
 * PET for Tamagotchi Paradise: MyLab's petting minigame in the tama care menu (FEED / PLAY / CLEAN TAMA / PET).
 * Works on two dumps the user supplies (Paradise target + MyLab donor). Nothing from either firmware lives in this file:
 * code and graphics are copied donor -> target at patch time, re-aimed with the tables in profiles.json + recipe.json.
 * Same thing as petpatch.py, output is byte-identical. Runs in the browser and in node. GPL-3.0-or-later.
 */
(function (root) {
'use strict';

const XIPF = 0x11000, XIP = 0x10000000, MY_OFF = 0x111000, MYLAB_ASSETS = 0x211000;
const MAGIC = 0x5445504b, VERSION = 3;          // 'KPET'
const LABEL_ID = 0x7f77, HDR = 0x60;            // fake text id of the menu row, caught by our stub
const PET_EN = [333, 322, 337];                 // "PET" in the shared glyph encoding
// asset bank (petpack.py)
const ELEM0 = 0x4cb, ELEMN = 21;                // petting screen elements, kept in id order (code does id + n)
const V = 0xf0, BANK = 0x8000 | (V << 7);       // our bank number
const ARGBITS = [15, 14, 13, 11, 10, 9];        // anim op arg flags, bit 12 isn't one
const SCREEN_DX = -16;                          // 160 px layout -> 128 px, centre crop
const XFIT = { 0x4dc: 119, 0x4dd: 119, 0x4d8: 8, 0x4d9: 120, 0x4da: 22, 0x4db: 105 };   // bits that would hang off the edge

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const s16 = (b, o) => (u16(b, o) << 16) >> 16;
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const w16 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; };
const w32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const unhex = (s) => Uint8Array.from(s.match(/../g) || [], (x) => parseInt(x, 16));
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const ascii = (b, o, s) => { for (let i = 0; i < s.length; i++) if (b[o + i] !== s.charCodeAt(i)) return false; return true; };
function concat(parts) { let n = 0; for (const p of parts) n += p.length; const o = new Uint8Array(n); let k = 0; for (const p of parts) { o.set(p, k); k += p.length; } return o; }
const pad4 = (b) => (b.length % 4 ? concat([b, new Uint8Array(4 - b.length % 4)]) : b);
const words16 = (a) => { const b = new Uint8Array(2 * a.length); a.forEach((v, i) => w16(b, 2 * i, v)); return b; };
const words32 = (a) => { const b = new Uint8Array(4 * a.length); a.forEach((v, i) => w32(b, 4 * i, v)); return b; };
const sorted = (m) => Array.from(m.keys()).sort((a, b) => a - b);
class PetError extends Error {}
const fail = (m) => { throw new PetError(m); };

let crcT = null;
function crc32(b, o, n) {
  if (!crcT) { crcT = new Uint32Array(256); for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; crcT[i] = c >>> 0; } }
  let c = 0xffffffff; for (let i = o; i < o + n; i++) c = crcT[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

const fl = (addr) => addr - XIP + XIPF;         // xip addr -> flash offset
const xa = (off) => off - XIPF + XIP;

// ---------------------------------------------------------------- thumb2 bits
function branch(frm, to, link) {                // bl / b.w
  const d = to - frm - 4;
  if (d < -(1 << 24) || d >= (1 << 24) || d & 1) fail('branch out of range');
  const s = (d >> 24) & 1, j1 = 1 ^ ((d >> 23) & 1) ^ s, j2 = 1 ^ ((d >> 22) & 1) ^ s;
  const b = new Uint8Array(4);
  w16(b, 0, 0xf000 | (s << 10) | ((d >> 12) & 0x3ff));
  w16(b, 2, (link ? 0xd000 : 0x9000) | (j1 << 13) | (j2 << 11) | ((d >> 1) & 0x7ff));
  return b;
}
function movSet(code, off, top, v) {            // 16 bit value into the movw (top 0) / movt (top 1) at off, register stays
  let h1 = u16(code, off), h2 = u16(code, off + 2);
  if ((h1 & 0xfbf0) !== (top ? 0xf2c0 : 0xf240) || h2 & 0x8000) fail('expected a movw/movt in the code being patched');
  h1 = (h1 & ~0x040f) | (((v >> 11) & 1) << 10) | (v >> 12);
  h2 = (h2 & ~0x70ff) | (((v >> 8) & 7) << 12) | (v & 0xff);
  w16(code, off, h1); w16(code, off + 2, h2);
}
function movw(reg, v) {
  const b = new Uint8Array(4);
  w16(b, 0, 0xf240 | (((v >> 11) & 1) << 10) | (v >> 12));
  w16(b, 2, (((v >> 8) & 7) << 12) | (reg << 8) | (v & 0xff));
  return b;
}
// apply a recipe fix list to code that will live at xip address `at`
function fixup(code, at, fix, sym, elems) {
  for (const f of fix) {
    const kind = f[0], off = f[1];
    if (kind === 'bl' || kind === 'b') code.set(branch(at + off, sym(f[2], true), kind === 'bl'), off);
    else if (kind === 'mov') { const v = sym(f[2]) >>> 0; movSet(code, off, 0, v & 0xffff); movSet(code, off + 4, 1, v >>> 16); }
    else if (kind === 'elem') code.set(movw(f[2], elems.get(f[3])), off);
    else if (kind === 'bytes') code.set(unhex(f[2]), off);
    else if (kind === 'imm8') code[off] = sym(f[2]);
    else fail('recipe has a fix this version does not know: ' + kind);
  }
  return code;
}

// ---------------------------------------------------------------- asset bank out of the donor
function packSrc(rom, pack) {
  if (!ascii(rom, pack, 'ARC2')) fail('no asset pack at 0x' + pack.toString(16));
  const ent = (i) => [pack + u32(rom, pack + 16 + 16 * i + 4), u32(rom, pack + 16 + 16 * i + 8)];
  const [e, n] = ent(0), sec = [];
  for (let i = 0; i < 23; i++) sec.push(e + 2 * u32(rom, e + 4 * i));
  sec.push(e + n);
  const [img, imgsz] = ent(1), nimg = Math.floor(u32(rom, img) / 4);
  const set = new Set(); for (let i = 0; i < (sec[5] - sec[4]) / 2; i++) set.add(u16(rom, sec[4] + 2 * i));
  const eoffs = Array.from(set).sort((a, b) => a - b);
  return {
    sec,
    elem(i) { const o = u16(rom, sec[4] + 2 * i), k = eoffs.indexOf(o); return rom.slice(sec[5] + 2 * o, k + 1 < eoffs.length ? sec[5] + 2 * eoffs[k + 1] : sec[6]); },
    anim(i) { return rom.slice(sec[14] + 4 * u16(rom, sec[13] + 2 * i), sec[14] + 4 * u16(rom, sec[13] + 2 * i + 2)); },
    fx(i) { return rom.slice(sec[2] + 66 * i, sec[2] + 66 * i + 66); },
    sprite(i) { const a = u32(rom, img + 4 * i), b = i + 1 < nimg ? u32(rom, img + 4 * i + 4) : imgsz; return rom.slice(img + a, img + b); },
  };
}
function animOps(rec) {                         // [opcode, [offset of a0..a5 or null]]
  const out = []; let p = 2; const end = Math.min(rec.length, 4 * u16(rec, 0));
  while (p + 2 <= end) {
    const w = u16(rec, p); p += 2;
    if ((w & 0xff) > 0x24) break;               // padding
    const at = [null, null, null, null, null, null];
    ARGBITS.forEach((b, i) => { if ((w >> b) & 1) { at[i] = p; p += 2; } });
    out.push([w & 0xff, at]);
  }
  return out;
}
function buildPack(mylab) {
  const src = packSrc(mylab, MYLAB_ASSETS);
  const elems = new Map(), anims = new Map(), sprites = new Map(), fxs = new Map();
  const want = (tbl, i, load) => { if (!tbl.has(i)) tbl.set(i, load(i)); };
  for (let i = ELEM0; i < ELEM0 + ELEMN; i++) elems.set(i, src.elem(i));
  for (const [i, r] of elems) {
    const t = u16(r, 0) >> 12;
    if (t === 1) want(sprites, u16(r, 6), src.sprite);
    else if (t === 5) want(anims, u16(r, 6), src.anim);
    else if (t !== 2) fail('donor element 0x' + i.toString(16) + ' has a type this tool does not handle');
  }
  // anims pull in child anims, sprites and effect records
  const seen = new Set(), stack = Array.from(anims.keys());
  while (stack.length) {
    const i = stack.pop(); if (seen.has(i)) continue; seen.add(i);
    want(anims, i, src.anim);
    const r = anims.get(i);
    for (const [op, at] of animOps(r)) {
      if ((op === 0x10 || op === 0x01 || op === 0x0f) && at[0] === null) fail('donor animation without a reference');
      if (op === 0x10) stack.push(u16(r, at[0]));
      else if (op === 0x01) want(sprites, u16(r, at[0]), src.sprite);
      else if (op === 0x0f && u16(r, at[0])) want(fxs, u16(r, at[0]), src.fx);
    }
  }
  for (const r of fxs.values()) want(sprites, u16(r, 2), src.sprite);     // particle sprite
  const number = (m) => new Map(sorted(m).map((a, k) => [a, BANK | k]));
  const amap = number(anims), smap = number(sprites), fmap = number(fxs), emap = number(elems);
  if (Math.max(amap.size, smap.size, fmap.size, emap.size) > 128) fail('more than 128 ids of one kind');
  for (const [i, r] of elems) {
    const t = u16(r, 0) >> 12;
    w16(r, 2, i in XFIT ? XFIT[i] : s16(r, 2) + SCREEN_DX);
    if (t === 1) w16(r, 6, smap.get(u16(r, 6)));
    else if (t === 5) w16(r, 6, amap.get(u16(r, 6)));
  }
  for (const r of anims.values()) for (const [op, at] of animOps(r)) {
    const m = op === 0x10 ? amap : op === 0x01 ? smap : op === 0x0f ? fmap : null;
    if (m && u16(r, at[0])) w16(r, at[0], m.get(u16(r, at[0])));
  }
  for (const r of fxs.values()) w16(r, 2, smap.get(u16(r, 2)));
  // element db: 23 section offsets (u16 units) then the sections. only 2, 4, 5, 13, 14, 19, 20 hold anything
  const sec = []; for (let i = 0; i < 23; i++) sec.push(new Uint8Array(0));
  sec[2] = concat(sorted(fxs).map((a) => fxs.get(a)));
  let idx = [], n = 0, parts = [];
  for (const i of sorted(elems)) { idx.push(n / 2); parts.push(elems.get(i)); n += elems.get(i).length; }
  sec[4] = words16(idx); sec[5] = concat(parts);
  idx = []; n = 0; parts = [];
  for (const a of sorted(anims)) { const r = anims.get(a); if (r.length % 4) fail('donor animation has an odd size'); idx.push(n / 4); parts.push(r); n += r.length; }
  idx.push(n / 4);
  sec[13] = words16(idx); sec[14] = concat(parts);
  sec[19] = words16([V]);
  sec[20] = mylab.slice(src.sec[20], src.sec[20] + 2);
  const offs = []; let blob = new Uint8Array(0);
  for (const s of sec) { blob = pad4(blob); offs.push((23 * 4 + blob.length) / 2); blob = concat([blob, s]); }   // anim records get read as dwords
  const elemdb = pad4(concat([words32(offs), blob]));
  const order = sorted(sprites), tbl = []; let len = 0; parts = [];
  for (const a of order) { tbl.push(4 * order.length + len); const d = pad4(sprites.get(a)); parts.push(d); len += d.length; }
  const imgdb = concat([words32(tbl), ...parts]);
  return { elemdb, imgdb, elems: emap, counts: { elements: emap.size, animations: amap.size, sprites: smap.size, effects: fmap.size } };
}

// ---------------------------------------------------------------- roms
function edition(rom) { for (const p of [0xd85000, 0xd29000, 0xd49000]) { const v = u32(rom, p); if (v >= 1 && v <= 8) return v; } return 0; }
const familyOf = (e) => (e >= 1 && e <= 3 ? 1 : e === 4 ? 4 : e === 5 || e === 6 ? 5 : e === 7 ? 7 : 0);
const EDITIONS = { 1: 'Land', 2: 'Water', 3: 'Sky', 4: 'Jade Forest', 5: 'Tropical', 6: 'Glacier', 7: 'Neon Planets' };
const isParadise = (rom) => rom.length === 0x1000000 && ascii(rom, 0, 'SONIXDEV') && edition(rom) > 0;
const isDonor = (rom) => rom.length >= MYLAB_ASSETS + 16 && ascii(rom, 0, 'SONIXDEV') && ascii(rom, MYLAB_ASSETS, 'ARC2') && edition(rom) === 0;
function installed(rom) { const out = []; for (let p = 0x90000; p < 0x110000; p += 0x1000) if (u32(rom, p) === MAGIC) out.push(p); return out; }
function inspect(rom) {
  const ed = isParadise(rom) ? edition(rom) : 0, at = ed ? installed(rom) : [];
  return { edition: ed, family: familyOf(ed), label: EDITIONS[ed] || null, donor: isDonor(rom), installed: at.length ? u16(rom, at[0] + 4) : 0 };
}
function donorLabel(mylab) {                    // 9 language glyph strings for mylab's PET menu entry
  const arc = MYLAB_ASSETS + u32(mylab, MYLAB_ASSETS + 16 + 2 * 16 + 4);
  if (!ascii(mylab, arc, 'ARC2') || u32(mylab, arc + 12) !== 9) fail('MyLab text archive not found');
  const tabs = []; for (let i = 0; i < 9; i++) tabs.push(arc + u32(mylab, arc + 16 + 16 * i + 4));
  const words = (t, i) => { const out = []; for (let o = t + 2 * u16(mylab, t + 2 * i); u16(mylab, o); o += 2) out.push(u16(mylab, o)); return out; };
  const n = u16(mylab, tabs[1]), ids = [];
  for (let i = 1; i <= n; i++) { const w = words(tabs[1], i); if (w.length === PET_EN.length && w.every((x, k) => x === PET_EN[k])) ids.push(i); }
  if (ids.length !== 1) fail('expected exactly one PET label in MyLab, found ' + ids.length);
  const out = tabs.map((t) => words(t, ids[0]));
  if (out.some((w) => !w.length || w.length > 15)) fail('MyLab PET label has a weird length');
  return { id: ids[0], glyphs: out };
}
function findRoom(rom, size) {                  // blank run in the xip area with a blank page either side
  const n = Math.ceil(size / 0x1000);
  for (let p = 0xe0000; p < 0x100000 - n * 0x1000; p += 0x1000) {
    let ok = true; for (let i = p - 0x1000; i < p + (n + 1) * 0x1000; i++) if (rom[i] !== 0xff) { ok = false; break; }
    if (ok) return p;
  }
  fail('no free flash for the code + graphics');
}

// put the three hooked places back from the header and blank our pages. works for v2 and up (same header)
function remove(target, profiles) {
  if (!isParadise(target)) fail('this is not a 16 MB Tamagotchi Paradise dump');
  const rom = target.slice(), pages = installed(rom);
  if (pages.length !== 1) fail(pages.length ? 'more than one PET install found, not touching it' : 'PET is not installed in this ROM');
  const page = pages[0], ver = u16(rom, page + 4), fam = u16(rom, page + 6), size = u32(rom, page + 12), P = profiles[fam];
  if (ver < 2 || !P || fam !== familyOf(edition(rom)) || size <= 0x60 || size > 0x10000) fail('PET install (version ' + ver + ') is not one this tool can remove');
  const lo = xa(page), hi = lo + size, rec = P.scene_tbl + 28 * P.spare_scene, inPage = (v) => v >= lo && v < hi;
  const orig = rom.slice(page + 16, page + 56), want = new Uint8Array(8); w32(want, 0, P.menu_rows); w32(want, 4, P.menu_count);
  const h = [0, 1, 2, 3, 4].map((i) => u32(rom, fl(rec) + 4 * i));
  // all three must still be ours, and the saved originals must look like originals
  const ours = h[0] === P.spare_scene && h.slice(1).every(inPage)
    && inPage(u32(rom, fl(P.menu_entry))) && u32(rom, fl(P.menu_entry) + 4) === P.menu_count + 1
    && same(rom.subarray(fl(P.text_site), fl(P.text_site) + 4), branch(P.text_site, lo + HDR, true))
    && u32(orig, 0) === P.spare_scene && same(orig.subarray(28, 36), want) && same(orig.subarray(36, 40), branch(P.text_site, P.get_text, true));
  if (!ours) fail('something else changed the places PET hooks, cannot remove it safely');
  rom.set(orig.subarray(0, 28), fl(rec)); rom.set(orig.subarray(28, 36), fl(P.menu_entry)); rom.set(orig.subarray(36, 40), fl(P.text_site));
  const n = (size + 0xfff) & ~0xfff; rom.fill(0xff, page, page + n);
  return { rom, version: ver, page, size, log: ['removed PET version ' + ver + ' (page at flash 0x' + page.toString(16) + ', ' + size + ' bytes)'] };
}

/**
 * target, donor: Uint8Array (16 MB Paradise dump, MyLab dump). profiles, recipe: the two json files.
 * returns { rom, log[], family, label, page, already?, upgradedFrom? }. Throws PetError with a readable reason,
 * the target is never touched.
 */
function apply(target, mylab, profiles, recipe) {
  if (!isParadise(target)) fail('the target is not a 16 MB Tamagotchi Paradise dump');
  if (!isDonor(mylab)) fail('the donor is not a Tamagotchi MyLab dump');
  let rom = target.slice();
  const ed = edition(rom), fam = familyOf(ed), P = profiles[fam], log = [];
  if (!P) fail('edition ' + ed + ' is not supported');
  let old = 0;
  if (installed(rom).length) {
    // same version: nothing to do. older: take it out, then install fresh
    old = u16(rom, installed(rom)[0] + 4);
    if (old === VERSION && installed(rom).length === 1) return { rom, log: ['PET version ' + VERSION + ' is already in this ROM, nothing changed'], family: fam, label: EDITIONS[ed], already: true };
    if (old > VERSION) fail('this ROM has a newer PET (version ' + old + ') than this tool (version ' + VERSION + ')');
    const r = remove(rom, profiles); rom = r.rom; log.push(...r.log);
  }
  const label = donorLabel(mylab);

  // check everything we touch or call still looks like what this was written against, before writing a byte
  const rec = P.scene_tbl + 28 * P.spare_scene, R = (a, n) => rom.slice(fl(a), fl(a) + n);
  const menu = new Uint8Array(8); w32(menu, 0, P.menu_rows); w32(menu, 4, P.menu_count);
  let ok = u32(rom, fl(rec)) === P.spare_scene && same(R(P.menu_entry, 8), menu) && same(R(P.text_site, 4), branch(P.text_site, P.get_text, true));
  const targets = Object.assign({}, P.calls, { add_happy: P.add_happy, reg_elem: P.reg_elem, reg_img: P.reg_img, get_text: P.get_text });
  for (const name of Object.keys(targets)) if (crc32(rom, fl(targets[name]), 16) !== P.crc[name]) ok = false;
  if (!ok) fail('this ' + EDITIONS[ed] + ' firmware is not the version this tool knows (or another mod changed the same places), refusing to patch');
  if (!recipe || recipe.version !== VERSION) fail('recipe.json is missing or from another version');
  const fns = {};
  for (const f of recipe.fns) {
    const lo = MY_OFF + f.lo - XIP;
    if (crc32(mylab, lo, f.len) !== f.crc) fail('the MyLab firmware is not the version this tool was written for (' + f.name + ')');
    fns[f.name] = f;
  }
  if (recipe.calls.length !== Object.keys(P.calls).length || !recipe.calls.every((c) => c in P.calls)) fail('profile is missing calls');

  const pk = buildPack(mylab);

  // layout: header | text stub | glue | clones | rows | glyphs | "%d" | element db | image db
  const order = recipe.fns.map((f) => f.name), stub = unhex(recipe.stub.hex), glue = unhex(recipe.glue.hex), al = (v) => (v + 3) & ~3;
  const lay = (base) => {
    const L = {}; let at = base + HDR;
    L.stub = at; at += stub.length;
    L.glue = at = al(at); at += glue.length;
    for (const n of order) { L[n] = at = al(at); at += fns[n].len; }
    L.rows = at = al(at); at += 12 * (P.menu_count + 1);
    L.glyphs = at; at += 9 * 32;
    L.fmt = at; at += 4;
    L.elemdb = at; at += pk.elemdb.length;
    L.imgdb = at = al(at); at += pk.imgdb.length;
    L.end = at;
    return L;
  };
  const size = lay(0).end, page = findRoom(rom, size), L = lay(xa(page));
  const G = { h0: L.glue, h3: L.glue + 4, eadd: L.glue + 8 };              // glue starts with a jump table
  // a name from the recipe -> address / value on this rom. 'fade' is both a function and a ram variable
  const sym = (n, call) => {
    if (n.startsWith('L:')) return L[n.slice(2)];
    if (n.startsWith('T:')) return L[n.slice(2)] | 1;
    if (n.startsWith('G:')) return G[n.slice(2)];
    if (n === 'elemdb' || n === 'imgdb') return 0x60000000 + fl(L[n]);   // pack pointers: flash mirror, like the game's own packs
    if (n === 'banks') return P.banks;
    if (n === 'banks-1') return P.banks - 1;
    const v = call && n in P.calls ? P.calls[n] : P[n];
    if (typeof v !== 'number') fail('recipe wants "' + n + '", the profile does not have it');
    return v;
  };
  const blob = new Uint8Array(size).fill(0xff), put = (at, d) => blob.set(d, at - xa(page));
  for (const n of order) { const lo = MY_OFF + fns[n].lo - XIP; put(L[n], fixup(mylab.slice(lo, lo + fns[n].len), L[n], fns[n].fix, sym, pk.elems)); }
  const row = new Uint8Array(12); w16(row, 0, LABEL_ID); w16(row, 4, P.spare_scene);
  put(L.stub, fixup(stub, L.stub, recipe.stub.fix, sym));
  put(L.glue, fixup(glue, L.glue, recipe.glue.fix, sym));
  put(L.rows, concat([R(P.menu_rows, 12 * P.menu_count), row]));
  put(L.glyphs, concat(label.glyphs.map((w) => words16(w.concat(new Array(16 - w.length).fill(0))))));
  put(L.fmt, Uint8Array.from([0x25, 0x64, 0, 0]));                        // "%d"
  put(L.elemdb, pk.elemdb);
  put(L.imgdb, pk.imgdb);
  const hdr = new Uint8Array(16); w32(hdr, 0, MAGIC); w16(hdr, 4, VERSION); w16(hdr, 6, fam); w32(hdr, 8, label.id); w32(hdr, 12, size);
  put(xa(page), concat([hdr, R(rec, 28), R(P.menu_entry, 8), R(P.text_site, 4)]));   // originals, for remove
  rom.set(blob, page);

  // hooks: scene record, menu rows, label lookup
  rom.set(words32([P.spare_scene, G.h0 | 1, L.h1 | 1, L.h2 | 1, G.h3 | 1, 0]), fl(rec));
  rom.set(words32([L.rows, P.menu_count + 1]), fl(P.menu_entry));
  rom.set(branch(P.text_site, L.stub, true), fl(P.text_site));
  if (old) log.push('older PET (version ' + old + ') replaced');
  log.push(EDITIONS[ed] + ': PET version ' + VERSION + ' installed');
  log.push('code + graphics page at flash 0x' + page.toString(16) + ', ' + size + ' bytes (' + order.length + ' MyLab functions, '
    + pk.counts.elements + ' elements, ' + pk.counts.animations + ' animations, ' + pk.counts.sprites + ' sprites)');
  log.push('3 places hooked: spare scene ' + P.spare_scene + ', tama menu (now ' + (P.menu_count + 1) + ' rows), menu label lookup');
  return { rom, log, family: fam, label: EDITIONS[ed], page, size, upgradedFrom: old || undefined };
}

const api = { apply, remove, inspect, PetError, VERSION, _: { buildPack, donorLabel, branch, movw, crc32, edition, installed } };
if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PetPort = api;
})(typeof self !== 'undefined' ? self : this);
