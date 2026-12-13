// node cli.js <target rom> <donor rom> <out rom> [--keep-odds]
const fs = require('fs'), path = require('path');
const GP = require('./gp.js');
const P = require('./profiles.json'), H = require('./helper.json');
const a = process.argv.slice(2).filter((x) => !x.startsWith('--'));
if (a.length < 3) { console.log('usage: node cli.js <target rom> <donor rom> <out rom> [--keep-odds]'); process.exit(1); }
try {
  const r = GP.apply(new Uint8Array(fs.readFileSync(a[0])), new Uint8Array(fs.readFileSync(a[1])), P, H, { odds: !process.argv.includes('--keep-odds') });
  fs.mkdirSync(path.dirname(path.resolve(a[2])), { recursive: true });
  fs.writeFileSync(a[2], r.rom);
  r.log.forEach((l) => console.log('  ' + l));
  console.log('wrote', a[2]);
} catch (e) { if (e instanceof GP.GpError) { console.error('refused: ' + e.message); process.exit(2); } throw e; }
