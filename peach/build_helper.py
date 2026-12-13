# helper.s -> helper.json (hex blob + slot/entry offsets). needs keystone-engine
import sys, os, re, json
sys.path.insert(0, os.environ.get('PYLIB', ''))
import keystone

here = os.path.dirname(os.path.abspath(__file__))
src = open(os.path.join(here, 'helper.s')).read()
ks = keystone.Ks(keystone.KS_ARCH_ARM, keystone.KS_MODE_THUMB)
asm = lambda t: bytes(ks.asm(t, 0)[0])

blob = asm(src)
# keystone gives no symbol table: tack a ".word label" list on the end and read it back
names = re.findall(r'^(\w+):', src, re.M)
NL = chr(10)
full = asm(src + NL + '.balign 4' + NL + ''.join('.word %s%s' % (n, NL) for n in names))
tab = full[len(blob) + (-len(blob)) % 4:]
assert full[:len(blob)] == blob and len(tab) == 4 * len(names)
off = {n: int.from_bytes(tab[4*i:4*i+4], 'little') & ~1 for i, n in enumerate(names)}  # code labels carry the thumb bit

assert blob[:4] == b'GPCH' and len(blob) <= 0x1000, len(blob)
entry_names = ['disp', 'h1389', 'heat', 'hany', 'hchain_a', 'hchain_b']
out = {
    'size': len(blob),
    'hex': blob.hex(),
    'sites': off['sites'],
    'slots': {n: off[n] for n in names if n.startswith(('S_', 'T_', 'SITE_'))},
    'entries': {n: off['entries'] + 4 * i for i, n in enumerate(entry_names)},
    'labels': off,
}
json.dump(out, open(os.path.join(here, 'helper.json'), 'w'), indent=1)
print('helper', len(blob), 'bytes;', len(out['slots']), 'slots; code from 0x%x' % off['entries'])
