// runs the built page's scripts headless with a fake DOM and compares what it would download with the cli patchers
//   node test.js <dir with the stock dumps> <mylab rom>      (PEACH_V1=<land rom with the old peach patch> adds the update checks)
const fs = require('fs'), vm = require('vm'), path = require('path'), cp = require('child_process'), os = require('os');
const [DIR, MYLAB] = process.argv.slice(2);
const ROM = { jade: 'Tamagotchi_Paradise_Jade_Forest.BIN', land: 'Tamagotchi_Paradise_Land_MX25L12835F.bin', glacier: 'Tamagotchi_Paradise_Glacier.bin',
  tropical: 'Tamagotchi_Paradise_Tropical.bin', neon: 'Paradise Neon Planets.bin' };
const P = (k) => (k === 'mylab' ? MYLAB : ROM[k] ? path.join(DIR, ROM[k]) : k);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ppw-'));
const cli = (tool, args) => { const out = path.join(tmp, 'o' + Math.random().toString(36).slice(2) + '.bin'); cp.execFileSync('node', [path.join(__dirname, tool)].concat(args.map(P), [out]), { stdio: 'pipe' }); return out; };
const rel = fs.existsSync(path.join(__dirname, 'pet')), PETD = rel ? 'pet/' : '../paradise-pet-port/', GPD = rel ? 'peach/' : '../paradise-golden-peach/';
const pet = (rom) => cli(PETD + 'cli.js', [rom, 'mylab']), unpet = (rom) => cli(PETD + 'cli.js', ['--remove', rom]);
const peach = (rom) => cli(GPD + 'cli.js', [rom, 'tropical']);

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
function page() {
  const els = {}, ids = [...html.matchAll(/ id="(\w+)"/g)].map((m) => m[1]);
  const el = (id) => { if (!ids.includes(id)) throw new Error('page has no #' + id); return els[id] || (els[id] = { id, files: [], hidden: / id="\w+" hidden|hidden>/.test(html.match(new RegExp('<[^>]* id="' + id + '"[^>]*>'))[0]),
    checked: new RegExp('id="' + id + '" checked').test(html), disabled: false, className: '', textContent: '', listeners: {}, addEventListener(t, f) { this.listeners[t] = f; } }); };
  const st = { blob: null };
  const ctx = { self: null, document: { getElementById: el }, URL: { createObjectURL: (b) => { st.blob = b; return 'blob:x'; }, revokeObjectURL() {} }, Blob: function (p) { this.parts = p; }, Uint8Array, Uint32Array, console };
  ctx.self = ctx; vm.createContext(ctx); scripts.forEach((s) => vm.runInContext(s, ctx));
  const file = (k) => ({ name: path.basename(P(k)), arrayBuffer: async () => { const b = fs.readFileSync(P(k)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.length); } });
  return {
    el, st,
    async pick(id, k) { el(id).files = [file(k)]; await el(id).listeners.change({ target: el(id) }); },
    tick(id, on) { el(id).checked = on; el(id).listeners.change({ target: el(id) }); },
    go() { st.blob = null; el('go').listeners.click(); return st.blob ? Buffer.from(st.blob.parts[0]) : null; },
  };
}
let bad = 0;
const check = (name, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + name + (extra ? '  [' + extra + ']' : '')); if (!ok) bad++; };
const same = (buf, f) => !!buf && buf.equals(fs.readFileSync(P(f)));

(async () => {
  let p = page();
  check('nothing loaded: button off', p.el('go').disabled, p.el('why').textContent);
  await p.pick('ft', 'jade');
  check('jade alone: button off, says what is missing', p.el('go').disabled && /MyLab/.test(p.el('why').textContent) && /Tropical/.test(p.el('why').textContent), p.el('why').textContent);
  await p.pick('fm', 'mylab'); await p.pick('fd', 'tropical');
  check('jade + both donors: button on', !p.el('go').disabled, p.el('st').textContent + ' | ' + p.el('sm').textContent + ' | ' + p.el('sd').textContent);
  let out = p.go();
  check('jade, peach + pet == cli peach then cli pet', same(out, pet(peach('jade'))), p.el('dl').download);
  p.tick('peach', false); out = p.go();
  check('jade, pet only == cli pet', same(out, pet('jade')), p.el('dl').download);
  p.tick('peach', true); p.tick('pet', false); out = p.go();
  check('jade, peach only == cli peach', same(out, peach('jade')), p.el('dl').download);

  p = page(); await p.pick('ft', 'neon'); await p.pick('fm', 'mylab');
  check('neon: peach not offered, pet on', p.el('peach').disabled && p.el('gbox').hidden && !p.el('go').disabled, p.el('gnote').textContent);
  check('neon pet == cli', same(p.go(), pet('neon')), p.el('dl').download);

  p = page(); await p.pick('ft', 'glacier'); await p.pick('fm', 'mylab');
  check('glacier: peach built in', p.el('peach').disabled && /built in/.test(p.el('gnote').textContent), p.el('gnote').textContent);
  check('glacier pet == cli', same(p.go(), pet('glacier')));

  const landPet = pet('land');
  p = page(); await p.pick('ft', landPet);
  check('land with pet: pet shown as inside, remove offered', p.el('pet').disabled && !p.el('prmbox').hidden && p.el('go').disabled, p.el('st').textContent + ' | ' + p.el('pnote').textContent);
  await p.pick('fd', 'tropical');
  check('land with pet + peach == cli peach on it', same(p.go(), peach(landPet)), p.el('dl').download);
  p.tick('peach', false); p.tick('petrm', true);
  check('remove button label', p.el('go').textContent === 'Remove PET');
  check('land remove pet == stock land', same(p.go(), 'land'), p.el('dl').download);
  p.tick('peach', true);
  check('land remove pet + add peach == cli peach on stock', same(p.go(), peach('land')), p.el('dl').download);

  const both = pet(peach('jade'));
  p = page(); await p.pick('ft', both); await p.pick('fm', 'mylab'); await p.pick('fd', 'tropical');
  check('rom with both: nothing to do', p.el('go').disabled && /Nothing to do/.test(p.el('why').textContent), p.el('st').textContent);

  p = page(); await p.pick('ft', 'mylab');
  check('mylab as target refused', p.el('go').disabled && /MyLab dump/.test(p.el('st').textContent), p.el('st').textContent);
  await p.pick('ft', 'jade'); await p.pick('fm', 'tropical'); await p.pick('fd', 'mylab');
  check('donors swapped: both flagged, button off', p.el('go').disabled && p.el('sm').className === 'st bad' && p.el('sd').className === 'st bad', p.el('sm').textContent + ' | ' + p.el('sd').textContent);

  if (process.env.PET_V2) {     // a rom patched with the old v2 patcher
    p = page(); await p.pick('ft', process.env.PET_V2); await p.pick('fm', 'mylab'); p.tick('peach', false);
    check('v2 rom: update == fresh v3', same(p.go(), pet('jade')), p.el('pnote').textContent);
  }
  if (process.env.PEACH_V1) {   // a land rom patched before the evolution fix (helper version 1)
    p = page(); await p.pick('ft', process.env.PEACH_V1); p.tick('pet', false);
    check('old peach rom: update offered, no donor needed', !p.el('go').disabled && p.el('gbox').hidden && /updated/.test(p.el('gnote').textContent), p.el('gnote').textContent);
    const up = p.go();
    check('old peach rom: update == fresh peach', same(up, peach('land')), p.el('dl').download);
    const f = path.join(tmp, 'up.bin'); fs.writeFileSync(f, up);
    p = page(); await p.pick('ft', f); p.tick('pet', false);
    check('updated rom: nothing to do', p.el('go').disabled && /Already in this ROM/.test(p.el('gnote').textContent), p.el('gnote').textContent);
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(bad ? bad + ' FAILED' : 'all ok');
  process.exit(bad ? 1 : 0);
})();
