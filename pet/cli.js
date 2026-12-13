#!/usr/bin/env node
// node cli.js <paradise rom> <mylab rom> <out rom>   |   node cli.js --remove <patched rom> <out rom>
const fs = require('fs'), path = require('path'), Pet = require('./pet.js');
const J = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, f), 'utf8'));
const rd = (f) => new Uint8Array(fs.readFileSync(f));
const a = process.argv.slice(2);
try {
  if (a.length !== 3) throw new Pet.PetError('usage: cli.js <paradise rom> <mylab rom> <out rom>   |   cli.js --remove <patched rom> <out rom>');
  const r = a[0] === '--remove' ? Pet.remove(rd(a[1]), J('profiles.json')) : Pet.apply(rd(a[0]), rd(a[1]), J('profiles.json'), J('recipe.json'));
  fs.writeFileSync(a[2], r.rom);
  r.log.forEach((l) => console.log(l));
} catch (e) { if (!(e instanceof Pet.PetError)) throw e; console.error('pet: ' + e.message); process.exit(1); }
