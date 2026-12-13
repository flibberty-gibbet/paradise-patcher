// index.src.html + the two patchers and their tables -> index.html (one file, no network, nothing from any rom)
const fs = require('fs'), path = require('path');
const here = (f) => path.join(__dirname, f), J = (f) => JSON.parse(fs.readFileSync(here(f), 'utf8'));
const rel = fs.existsSync(here('pet'));   // release repo keeps both patchers inside
const GPD = rel ? 'peach/' : '../paradise-golden-peach/', PETD = rel ? 'pet/' : '../paradise-pet-port/';
const H = J(GPD + 'helper.json');
let html = fs.readFileSync(here('index.src.html'), 'utf8');
const put = (mark, text) => { if (!html.includes(mark)) throw new Error('marker ' + mark + ' missing'); html = html.split(mark).join(text.replace(/<\/script/g, '<\\/script')); };
put('/*GP*/', fs.readFileSync(here(GPD + 'gp.js'), 'utf8'));
put('/*PET*/', fs.readFileSync(here(PETD + 'pet.js'), 'utf8'));
put('/*GP_PROFILES*/null', JSON.stringify(J(GPD + 'profiles.json')));
put('/*GP_HELPER*/null', JSON.stringify({ hex: H.hex, sites: H.sites, slots: H.slots, entries: H.entries }));   // labels are only for the tests
put('/*PET_PROFILES*/null', JSON.stringify(J(PETD + 'profiles.json')));
put('/*PET_RECIPE*/null', JSON.stringify(J(PETD + 'recipe.json')));
fs.writeFileSync(here('index.html'), html);
console.log('index.html', html.length, 'bytes');
