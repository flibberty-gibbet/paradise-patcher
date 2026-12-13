#!/usr/bin/env python3
# Adds PET to the Paradise tama care menu (FEED / PLAY / CLEAN TAMA / PET): MyLab's petting minigame, ported over.
# usage: petpatch.py <paradise rom> <mylab rom (donor)> <out rom>      (an older PET in the rom is replaced)
#        petpatch.py --remove <patched rom> <out rom>
# Ships no firmware: code + graphics are cloned/copied from the two roms you pass in.
# No extra modules needed. pet.js is the same thing for the browser, both read profiles.json + recipe.json.
import sys, os, struct, zlib, json
import petpack

XIP_OFF = 0x11000           # paradise: flash offset of xip addr 0x10000000
MY_OFF = 0x111000           # mylab app: same thing
MAGIC = 0x5445504b          # 'KPET'
VERSION = 3
LABEL_ID = 0x7f77           # fake text id the menu row uses, caught by our stub
HAPPY = 10                  # win reward, same as ARROW's best result
WORK = 0x50                 # mylab's scene struct; our bank bookkeeping sits right after it
SAVE = 0x6c
HERE = os.path.dirname(os.path.abspath(__file__))

# ---- target side, per firmware family (1 land/water/sky, 4 jade, 5 tropical/glacier, 7 neon).
# addresses of the engine's twins of the donor's calls + the few tables we hook. made by mkprofile.py
PROFILES = {int(k): v for k, v in json.load(open(os.path.join(HERE, 'profiles.json'))).items()}
# ---- donor side: which MyLab functions to copy and what to re-aim in each copy, + our own glue. made by mkrecipe.py
RECIPE = json.load(open(os.path.join(HERE, 'recipe.json'))) if os.path.exists(os.path.join(HERE, 'recipe.json')) else None
MYLAB_ASSETS = 0x211000
PET_EN = [333, 322, 337]    # "PET" in the shared glyph encoding


def die(msg):
    sys.exit('petpatch: ' + msg)


def u16(b, o):
    return struct.unpack_from('<H', b, o)[0]


def u32(b, o):
    return struct.unpack_from('<I', b, o)[0]


def fl(addr):
    # xip addr -> flash offset
    return addr - 0x10000000 + XIP_OFF


def xa(off):
    return off - XIP_OFF + 0x10000000


def branch(frm, to, link=True):
    # thumb2 bl / b.w
    d = to - frm - 4
    assert -(1 << 24) <= d < (1 << 24) and d % 2 == 0
    s = (d >> 24) & 1
    j1 = 1 ^ ((d >> 23) & 1) ^ s
    j2 = 1 ^ ((d >> 22) & 1) ^ s
    return struct.pack('<HH', 0xf000 | (s << 10) | ((d >> 12) & 0x3ff),
                       (0xd000 if link else 0x9000) | (j1 << 13) | (j2 << 11) | ((d >> 1) & 0x7ff))


def mov_set(code, off, top, v):
    # put a 16 bit value into the movw (top=0) / movt (top=1) at off, register stays
    h1, h2 = struct.unpack_from('<HH', code, off)
    if h1 & 0xfbf0 != (0xf2c0 if top else 0xf240) or h2 & 0x8000:
        die('expected a movw/movt in the code being patched')
    h1 = (h1 & ~0x040f) | (v >> 11 & 1) << 10 | v >> 12
    h2 = (h2 & ~0x70ff) | (v >> 8 & 7) << 12 | (v & 0xff)
    struct.pack_into('<HH', code, off, h1, h2)


def movw(reg, v):
    return struct.pack('<HH', 0xf240 | (v >> 11 & 1) << 10 | v >> 12, (v >> 8 & 7) << 12 | reg << 8 | (v & 0xff))


def fixup(code, at, fix, sym, elems=None):
    # apply a recipe fix list to code that will live at xip address `at`
    for f in fix:
        kind, off = f[0], f[1]
        if kind in ('bl', 'b'):
            code[off:off + 4] = branch(at + off, sym(f[2], True), link=kind == 'bl')
        elif kind == 'mov':
            v = sym(f[2])
            mov_set(code, off, 0, v & 0xffff)
            mov_set(code, off + 4, 1, v >> 16)
        elif kind == 'elem':
            code[off:off + 4] = movw(f[2], elems[f[3]])
        elif kind == 'bytes':
            b = bytes.fromhex(f[2])
            code[off:off + len(b)] = b
        elif kind == 'imm8':
            code[off] = sym(f[2])
        else:
            die('recipe has a fix this version does not know: %s' % kind)
    return bytes(code)


def edition(rom):
    for p in (0xd85000, 0xd29000, 0xd49000):
        v = u32(rom, p)
        if 1 <= v <= 8:
            return v
    return 0


def family(rom):
    e = edition(rom)
    return 1 if 1 <= e <= 3 else 4 if e == 4 else 5 if e in (5, 6) else 7 if e == 7 else 0


def donor_label(mylab):
    # 9 language glyph strings for mylab's PET menu entry
    ent = MYLAB_ASSETS + 16 + 2 * 16
    arc = MYLAB_ASSETS + u32(mylab, ent + 4)
    if mylab[arc:arc + 4] != b'ARC2' or u32(mylab, arc + 12) != 9:
        die('MyLab text archive not found')
    tabs = [arc + u32(mylab, arc + 16 + 16 * i + 4) for i in range(9)]

    def words(t, i):
        o = t + 2 * u16(mylab, t + 2 * i)
        out = []
        while u16(mylab, o):
            out.append(u16(mylab, o))
            o += 2
        return out

    n = u16(mylab, tabs[1])
    ids = [i for i in range(1, n + 1) if words(tabs[1], i) == PET_EN]
    if len(ids) != 1:
        die('expected exactly one PET label in MyLab, found %d' % len(ids))
    out = [words(t, ids[0]) for t in tabs]
    if any(not 0 < len(w) <= 15 for w in out):
        die('MyLab PET label has a weird length')
    return ids[0], out


def find_room(rom, size):
    # blank run in the xip area with a blank page either side
    n = (size + 0xfff) // 0x1000
    ff = b'\xff' * 0x1000
    for p in range(0xe0000, 0x100000 - n * 0x1000, 0x1000):
        if rom[p - 0x1000:p + (n + 1) * 0x1000] == ff * (n + 2):
            return p
    die('no free flash for the code + graphics')


def installed(rom):
    return [p for p in range(0x90000, 0x110000, 0x1000) if u32(rom, p) == MAGIC]


def uninstall(rom):
    # put the three hooked places back from the header and blank our pages. works for v2 and up (same header)
    rom = bytearray(rom)
    pages = installed(rom)
    if len(pages) != 1:
        die('PET is not installed' if not pages else 'more than one PET install found, not touching it')
    page = pages[0]
    _, ver, fam, _, size = struct.unpack_from('<IHHII', rom, page)
    P = PROFILES.get(fam)
    if ver < 2 or not P or fam != family(rom) or not 0x60 < size <= 0x10000:
        die('PET install (version %d) is not one this tool can remove' % ver)
    lo, hi = xa(page), xa(page) + size
    rec = P['scene_tbl'] + 28 * P['spare_scene']
    h = struct.unpack_from('<5I', rom, fl(rec))
    rows, cnt = struct.unpack_from('<II', rom, fl(P['menu_entry']))
    orig = bytes(rom[page + 16:page + 16 + 40])
    # all three must still be ours, and the saved originals must look like originals
    ours = (h[0] == P['spare_scene'] and all(lo <= v < hi for v in h[1:])
            and lo <= rows < hi and cnt == P['menu_count'] + 1
            and bytes(rom[fl(P['text_site']):fl(P['text_site']) + 4]) == branch(P['text_site'], lo + 0x60)
            and u32(orig, 0) == P['spare_scene'] and orig[28:36] == struct.pack('<II', P['menu_rows'], P['menu_count'])
            and orig[36:40] == branch(P['text_site'], P['get_text']))
    if not ours:
        die('something else changed the places PET hooks, cannot remove it safely')
    rom[fl(rec):fl(rec) + 28] = orig[:28]
    rom[fl(P['menu_entry']):fl(P['menu_entry']) + 8] = orig[28:36]
    rom[fl(P['text_site']):fl(P['text_site']) + 4] = orig[36:40]
    n = (size + 0xfff) & ~0xfff
    rom[page:page + n] = b'\xff' * n
    return bytes(rom), dict(page=page, size=size, version=ver)


def crc16b(b, off):
    return zlib.crc32(bytes(b[off:off + 16]))


def patch(rom, mylab):
    rom = bytearray(rom)
    if len(rom) != 0x1000000 or rom[:8] != b'SONIXDEV':
        die('not a 16MB Paradise dump')
    if mylab[:8] != b'SONIXDEV' or mylab[MYLAB_ASSETS:MYLAB_ASSETS + 4] != b'ARC2':
        die('donor is not a MyLab dump')
    fam = family(rom)
    P = PROFILES.get(fam)
    if not P:
        die('edition %d not supported' % edition(rom))
    old = None
    if installed(rom):
        # same version: nothing to do. older: take it out, then install fresh
        old = u16(rom, installed(rom)[0] + 4)
        if old == VERSION and len(installed(rom)) == 1:
            return bytes(rom), dict(already=VERSION)
        if old > VERSION:
            die('this rom has a newer PET (version %d) than this tool (version %d)' % (old, VERSION))
        rom = bytearray(uninstall(rom)[0])
    text_id, glyphs = donor_label(mylab)

    # check everything we touch or call still looks like what this was written against, before writing a byte
    rec = P['scene_tbl'] + 28 * P['spare_scene']

    def R(a, n):
        return bytes(rom[fl(a):fl(a) + n])

    ok = (u32(rom, fl(rec)) == P['spare_scene']
          and R(P['menu_entry'], 8) == struct.pack('<II', P['menu_rows'], P['menu_count'])
          and R(P['text_site'], 4) == branch(P['text_site'], P['get_text']))
    targets = dict(P['calls'], add_happy=P['add_happy'], reg_elem=P['reg_elem'], reg_img=P['reg_img'], get_text=P['get_text'])
    for name, a in targets.items():
        if crc16b(rom, fl(a)) != P['crc'].get(name):
            ok = False
    if not ok:
        die('firmware does not match the %s profile, refusing to patch' % P['name'])
    R_ = RECIPE
    if not R_ or R_['version'] != VERSION:
        die('recipe.json is missing or from another version (make it with mkrecipe.py)')
    xip = mylab[MY_OFF:MY_OFF + 0x90000]
    fns = {}
    for f in R_['fns']:
        lo = f['lo'] - 0x10000000
        if zlib.crc32(xip[lo:lo + f['len']]) != f['crc']:
            die('donor MyLab firmware is not the version this was written for (%s)' % f['name'])
        fns[f['name']] = f
    if set(R_['calls']) != set(P['calls']):
        die('profile is missing calls')

    elemdb, imgdb, pk = petpack.build(mylab)

    # layout: header | text stub | glue | clones | rows | glyphs | "%d" | element db | image db
    HDR = 0x60
    order = [f['name'] for f in R_['fns']]
    sizes = {n: fns[n]['len'] for n in order}
    stub_len, glue_len = len(R_['stub']['hex']) // 2, len(R_['glue']['hex']) // 2

    def lay(base):
        L = {}
        at = base + HDR
        L['stub'] = at
        at += stub_len
        L['glue'] = at = (at + 3) & ~3
        at += glue_len
        for n in order:
            L[n] = at = (at + 3) & ~3
            at += sizes[n]
        L['rows'] = at = (at + 3) & ~3
        at += 12 * (P['menu_count'] + 1)
        L['glyphs'] = at
        at += 9 * 32
        L['fmt'] = at
        at += 4
        L['elemdb'] = at
        at += len(elemdb)
        L['imgdb'] = at = (at + 3) & ~3
        at += len(imgdb)
        L['end'] = at
        return L

    size = lay(0)['end']
    page = find_room(rom, size)
    L = lay(xa(page))
    G = dict(h0=L['glue'], h3=L['glue'] + 4, eadd=L['glue'] + 8)       # glue starts with a jump table

    def sym(n, call=False):
        # a name from the recipe -> address / value on this rom. 'fade' is both a function and a ram variable
        if n.startswith('L:'):
            return L[n[2:]]
        if n.startswith('T:'):
            return L[n[2:]] | 1
        if n.startswith('G:'):
            return G[n[2:]]
        if n in ('elemdb', 'imgdb'):
            return 0x60000000 + fl(L[n])                               # pack pointers: flash mirror, like the game's own packs
        if n == 'banks':
            return P['banks']
        if n == 'banks-1':
            return P['banks'] - 1
        return P['calls'][n] if call and n in P['calls'] else P[n]

    blob = bytearray(b'\xff' * size)

    def put(at, data):
        blob[at - xa(page):at - xa(page) + len(data)] = data

    for n in order:
        lo = fns[n]['lo'] - 0x10000000
        put(L[n], fixup(bytearray(xip[lo:lo + sizes[n]]), L[n], fns[n]['fix'], sym, pk['elems']))
    rows = R(P['menu_rows'], 12 * P['menu_count']) + struct.pack('<HHHHI', LABEL_ID, 0, P['spare_scene'], 0, 0)
    put(L['stub'], fixup(bytearray.fromhex(R_['stub']['hex']), L['stub'], R_['stub']['fix'], sym))
    put(L['glue'], fixup(bytearray.fromhex(R_['glue']['hex']), L['glue'], R_['glue']['fix'], sym))
    put(L['rows'], rows)
    put(L['glyphs'], b''.join(struct.pack('<16H', *(w + [0] * (16 - len(w)))) for w in glyphs))
    put(L['fmt'], b'%d\0\0')
    put(L['elemdb'], elemdb)
    put(L['imgdb'], imgdb)
    hdr = struct.pack('<IHHII', MAGIC, VERSION, fam, text_id, size)
    hdr += R(rec, 28) + R(P['menu_entry'], 8) + R(P['text_site'], 4)      # originals, for uninstall
    put(xa(page), hdr.ljust(HDR, b'\xff'))
    rom[page:page + size] = blob

    # hooks: scene record, menu rows, label lookup
    newrec = struct.pack('<6I', P['spare_scene'], G['h0'] | 1, L['h1'] | 1, L['h2'] | 1, G['h3'] | 1, 0) + R(rec, 28)[24:]
    rom[fl(rec):fl(rec) + 28] = newrec
    rom[fl(P['menu_entry']):fl(P['menu_entry']) + 8] = struct.pack('<II', L['rows'], P['menu_count'] + 1)
    rom[fl(P['text_site']):fl(P['text_site']) + 4] = branch(P['text_site'], L['stub'])
    info = dict(L, page=page, size=size, text_id=text_id, **{'g_' + k: v for k, v in G.items()})
    if old:
        info['upgraded_from'] = old
    return bytes(rom), info


def sigs(mylab):
    # prints the donor crc table pasted below (target crcs: mkprofile.py)
    print('DONOR_CRC.update(%r)' % {n: v[2] for n, v in donor_fns(mylab)[1].items()})


if __name__ == '__main__':
    if len(sys.argv) == 4 and sys.argv[1] == '--remove':
        out, info = uninstall(open(sys.argv[2], 'rb').read())
        open(sys.argv[3], 'wb').write(out)
        print('removed PET version %(version)d (page %(page)x, %(size)d bytes)' % info)
        sys.exit()
    if len(sys.argv) != 4:
        die('usage: petpatch.py <paradise rom> <mylab rom> <out rom>   |   petpatch.py --remove <rom> <out rom>')
    rom = open(sys.argv[1], 'rb').read()
    mylab = open(sys.argv[2], 'rb').read()
    out, info = patch(rom, mylab)
    open(sys.argv[3], 'wb').write(out)
    if 'already' in info:
        print('PET version %d is already in this rom, nothing changed' % info['already'])
    else:
        print('patched ok:', ' '.join('%s=%x' % kv for kv in info.items()))
