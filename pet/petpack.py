# builds the petting asset bank out of a MyLab dump (elements, anims, effect records, sprites)
#   python petpack.py <mylab rom> [out.bin]
# nothing from the rom lives in this file, it's all walked + copied at run time
import sys, struct

PACK = 0x211000                     # mylab main ARC2
ELEMS = list(range(0x4cb, 0x4e0))   # petting screen elements, kept in id order (code does id + n)
V = 0xf0                            # our bank number
BANK = 0x8000 | V << 7
ARGBITS = (15, 14, 13, 11, 10, 9)   # anim op arg flags, bit 12 isn't one
SCREEN_DX = -16                     # 160 px layout -> 128 px, centre crop
# absolute x for the bits that would hang off the edge otherwise
XFIT = {0x4dc: 119, 0x4dd: 119,     # timer plate + digits
        0x4d8: 8, 0x4d9: 120,       # gauge faces
        0x4da: 22, 0x4db: 105}      # gauge pointer travel


def u16(b, o):
    return struct.unpack_from('<H', b, o)[0]


def u32(b, o):
    return struct.unpack_from('<I', b, o)[0]


class Src:
    def __init__(s, rom, pack=PACK):
        if rom[pack:pack + 4] != b'ARC2':
            raise ValueError('no asset pack at %x' % pack)
        ent = lambda i: (pack + u32(rom, pack + 16 + 16 * i + 4), u32(rom, pack + 16 + 16 * i + 8))
        s.d = rom
        e, n = ent(0)
        s.sec = [e + 2 * u32(rom, e + 4 * i) for i in range(23)] + [e + n]
        s.img, s.imgsz = ent(1)
        s.nimg = u32(rom, s.img) // 4
        s.eoffs = sorted({u16(rom, s.sec[4] + 2 * i) for i in range((s.sec[5] - s.sec[4]) // 2)})

    def elem(s, i):
        o = u16(s.d, s.sec[4] + 2 * i)
        k = s.eoffs.index(o)
        end = s.sec[5] + 2 * s.eoffs[k + 1] if k + 1 < len(s.eoffs) else s.sec[6]
        return bytearray(s.d[s.sec[5] + 2 * o:end])

    def anim(s, i):
        a, b = (s.sec[14] + 4 * u16(s.d, s.sec[13] + 2 * k) for k in (i, i + 1))
        return bytearray(s.d[a:b])

    def fx(s, i):
        return bytearray(s.d[s.sec[2] + 66 * i:s.sec[2] + 66 * i + 66])

    def sprite(s, i):
        a = u32(s.d, s.img + 4 * i)
        b = u32(s.d, s.img + 4 * i + 4) if i + 1 < s.nimg else s.imgsz
        return bytes(s.d[s.img + a:s.img + b])


def anim_ops(rec):
    # yields (opcode, [offset of a0..a5 or None])
    p, end = 2, min(len(rec), 4 * u16(rec, 0))
    while p + 2 <= end:
        w = u16(rec, p); p += 2
        if w & 0xff > 0x24:
            break                       # padding
        at = [None] * 6
        for i, b in enumerate(ARGBITS):
            if w >> b & 1:
                at[i] = p; p += 2
        yield w & 0xff, at


def build(rom):
    src = Src(rom)
    elems = {i: src.elem(i) for i in ELEMS}
    anims, sprites, fxs = {}, {}, {}

    def want(tbl, i, load):
        if i not in tbl:
            tbl[i] = load(i)

    for i, r in elems.items():
        t = u16(r, 0) >> 12
        if t == 1:
            want(sprites, u16(r, 6), src.sprite)
        elif t == 5:
            want(anims, u16(r, 6), src.anim)
        elif t != 2:
            raise ValueError('element %x has type %d, not handled' % (i, t))
    # anims pull in child anims, sprites and effect records
    seen = set()
    stack = list(anims)
    while stack:
        i = stack.pop()
        if i in seen:
            continue
        seen.add(i)
        want(anims, i, src.anim)
        r = anims[i]
        for op, at in anim_ops(r):
            if op in (0x10, 0x01, 0x0f) and at[0] is None:
                raise ValueError('anim %x op %x without a ref' % (i, op))
            if op == 0x10:
                stack.append(u16(r, at[0]))
            elif op == 0x01:
                want(sprites, u16(r, at[0]), src.sprite)
            elif op == 0x0f and u16(r, at[0]):
                want(fxs, u16(r, at[0]), src.fx)
    for r in fxs.values():
        want(sprites, u16(r, 2), src.sprite)        # particle sprite

    amap = {a: BANK | k for k, a in enumerate(sorted(anims))}
    smap = {a: BANK | k for k, a in enumerate(sorted(sprites))}
    fmap = {a: BANK | k for k, a in enumerate(sorted(fxs))}
    emap = {a: BANK | k for k, a in enumerate(ELEMS)}
    if max(len(amap), len(smap), len(fmap), len(emap)) > 128:
        raise ValueError('more than 128 ids of one kind')

    for i, r in elems.items():
        t = u16(r, 0) >> 12
        x = struct.unpack_from('<h', r, 2)[0]
        struct.pack_into('<h', r, 2, XFIT.get(i, x + SCREEN_DX))
        if t == 1:
            struct.pack_into('<H', r, 6, smap[u16(r, 6)])
        elif t == 5:
            struct.pack_into('<H', r, 6, amap[u16(r, 6)])
    for i, r in anims.items():
        for op, at in anim_ops(r):
            m = {0x10: amap, 0x01: smap, 0x0f: fmap}.get(op)
            if m and u16(r, at[0]):
                struct.pack_into('<H', r, at[0], m[u16(r, at[0])])
    for r in fxs.values():
        struct.pack_into('<H', r, 2, smap[u16(r, 2)])

    # element db: 23 section offsets (u16 units) then the sections. only 2, 4, 5, 13, 14, 19, 20 hold anything
    sec = [b''] * 23
    sec[2] = b''.join(bytes(fxs[a]) for a in sorted(fxs))
    idx, body = [], b''
    for i in ELEMS:
        idx.append(len(body) // 2); body += bytes(elems[i])
    sec[4] = struct.pack('<%dH' % len(idx), *idx)
    sec[5] = body
    idx, body = [], b''
    for a in sorted(anims):
        assert len(anims[a]) % 4 == 0
        idx.append(len(body) // 4); body += bytes(anims[a])
    idx.append(len(body) // 4)
    sec[13] = struct.pack('<%dH' % len(idx), *idx)
    sec[14] = body
    sec[19] = struct.pack('<h', V)
    sec[20] = bytes(src.d[src.sec[20]:src.sec[20] + 2])
    offs, blob = [], b''
    for s in sec:
        if len(blob) % 4:
            blob += b'\0' * (4 - len(blob) % 4)         # anim records get read as dwords
        offs.append((23 * 4 + len(blob)) // 2)
        blob += s
    elemdb = struct.pack('<23I', *offs) + blob
    elemdb += b'\0' * (-len(elemdb) % 4)

    order = sorted(sprites)
    tbl, data = [], b''
    for a in order:
        tbl.append(4 * len(order) + len(data))
        data += sprites[a] + b'\0' * (-len(sprites[a]) % 4)
    imgdb = struct.pack('<%dI' % len(tbl), *tbl) + data

    info = dict(elems=emap, anims=amap, sprites=smap, fx=fmap, elemdb=len(elemdb), imgdb=len(imgdb))
    return elemdb, imgdb, info


if __name__ == '__main__':
    e, i, info = build(open(sys.argv[1], 'rb').read())
    print('elemdb %d bytes, imgdb %d bytes' % (len(e), len(i)))
    for k in ('elems', 'anims', 'sprites', 'fx'):
        print(k, ' '.join('%x>%x' % kv for kv in sorted(info[k].items())))
    if len(sys.argv) > 2:
        open(sys.argv[2], 'wb').write(e + i)
