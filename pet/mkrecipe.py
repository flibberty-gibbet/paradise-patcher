#!/usr/bin/env python3
# makes recipe.json for petpatch.py / pet.js: where the donor (MyLab) functions are, what to re-aim in each copy,
# and our own glue code assembled once. Holds offsets, names, checksums and our code, nothing from the rom.
#   python mkrecipe.py <mylab rom>          needs: pip install capstone keystone-engine
import sys, os, re, struct, zlib, json
sys.path.insert(0, os.environ.get('PYLIB', ''))
import capstone, keystone
import petpack
from petpatch import MY_OFF, LABEL_ID, HAPPY, WORK, SAVE, VERSION, PROFILES, die

# ---- donor (mylab) side: the petting scene and everything only it uses
MY_WORK, MY_FADE = 0x180119f8, 0x1801be24
MY_FMT = 0x1007b3f5         # "%d"
DONOR = dict(h0=0x10010bd0, h1=0x10010c3c, h2=0x10010b70, h3=0x10010b88, state=0x1003131c,
             intro=0x10020f64, hand=0x10054e10, gauge=0x1004915c, digits=0x10060ed8,
             anim_cb=0x10000c44, hand_anim_cb=0x10045e30)
WIN_SITE = 0x10031878       # movs r0,#87 ; bl request_scene   (GETPRESENT)
ADDW_SITE = 0x100552e0      # addw r2, r3, #0x4cd  (reaction element = base + level)
ALLOC_SITE = 0x10010bd4     # movs r0,#0x50
CB_SITE = 0x10000c64        # mylab-only flag test (ram below), swapped for "tama = own pet"
MY_FLAG = 0x18000674
# engine calls, by what they do (mylab address). each profile says where its twin lives
CALLS = dict(
    alloc=0x100121c8, free=0x100120d8, memset=0x1001892c, ctx_new=0x10008be4, ctx_draw=0x10008cb4,
    ctx_update=0x10008cf4, ctx_free=0x10008e1c, obj_free=0x10008e64, obj_set_cb=0x100086fc,
    obj_a=0x100084f0, obj_b=0x100087e0, root_new=0x100002cc, root_free=0x10000308,
    scene_init=0x10044340, scene_exit=0x10044338, scene_tick=0x10044368, set_state=0x100442ec, wait=0x10044308,
    fade=0x1005349c, fade2=0x10053434, colour=0x10053cf4, idle_reset=0x10018ba0, idle_set=0x10018be8,
    prev_scene=0x100029b8, request_scene=0x10002b28, held=0x100055ec, sound=0x100167d8, anim_done=0x100185c8,
    elem_x=0x10016300, elem_y=0x10016340, make_elem=0x10057020, make_text=0x10057354, group_new=0x1004751c,
    anim_set_cb=0x100022b4, set_text=0x100402e4, lerp=0x10041ba4, set_pos=0x10041cd0, move_to=0x10041d48,
    isqrt=0x10022464, ldiv=0x10068a48, die=0x10043ed4,
)

TAMA_FLAGS = 0x16           # tama part flag byte, same in all four families (mkprofile checks)
BR = re.compile(r'^(b|b(eq|ne|gt|lt|ge|le|hi|ls|mi|pl|hs|lo|vs|vc))(\.w)?$|^cbn?z$')
md = capstone.Cs(capstone.CS_ARCH_ARM, capstone.CS_MODE_THUMB | capstone.CS_MODE_MCLASS)
ks = keystone.Ks(keystone.KS_ARCH_ARM, keystone.KS_MODE_THUMB)


def asm(src, at=0):
    enc, _ = ks.asm(src, at)
    return bytes(enc)


def imm_of(ops):
    return int(ops.rsplit('#', 1)[1], 0)


def fn_end(xip, lo):
    # sweep to the return past the furthest local branch
    far = lo
    for a, sz, mn, ops in md.disasm_lite(xip[lo - 0x10000000:lo - 0x10000000 + 0x2000], lo):
        if BR.match(mn):
            far = max(far, imm_of(ops))
        if a >= far and (mn == 'pop' and 'pc' in ops or (mn == 'bx' and ops == 'lr')):
            return a + sz
    die('no end for donor function %x' % lo)


def plan(xip, lo, hi, calls, ptrs, elems, sites):
    # what to change in a copy of donor function lo..hi, as (kind, offset, ...) in the order it gets applied.
    # the rest is position independent (checked)
    code = xip[lo - 0x10000000:hi - 0x10000000]
    ins = list(md.disasm_lite(bytes(code), lo))
    if ins[-1][0] + ins[-1][1] != hi:
        die('donor function %x does not decode cleanly' % lo)
    fix = []
    skip = None
    for k, (a, sz, mn, ops) in enumerate(ins):
        if a in sites:
            fix.append([sites[a][0], a - lo, sites[a][1]])
            continue
        if a == skip:
            continue
        if 'pc' in ops and mn not in ('pop', 'tbb', 'tbh'):
            die('pc-relative insn in donor code at %x' % a)
        if mn in ('bl', 'blx') and ops.startswith('#'):
            t = imm_of(ops)
            if t not in calls:
                die('donor call %x -> %x has no twin' % (a, t))
            fix.append(['bl', a - lo, calls[t]])
        elif BR.match(mn):
            if not lo <= imm_of(ops) < hi:
                die('branch leaves donor function at %x' % a)
        elif mn == 'movw' and k + 1 < len(ins) and ins[k + 1][2] == 'movt' \
                and ins[k + 1][3].split(',')[0] == ops.split(',')[0]:
            v = imm_of(ops) | imm_of(ins[k + 1][3]) << 16
            if v in ptrs:
                fix.append(['mov', a - lo, ptrs[v]])
            elif v >> 24 in (0x10, 0x18, 0x60):
                die('donor code at %x uses %08x, no idea what that is here' % (a, v))
            skip = ins[k + 1][0]
        elif re.search(r'#-?(0x)?[0-9a-f]+$', ops) and imm_of(ops) in elems:
            if mn not in ('movw', 'mov.w') or ops.count(',') != 1:
                die('element id used in a way we do not handle at %x: %s %s' % (a, mn, ops))
            reg = ops.split(',')[0]
            fix.append(['elem', a - lo, {'sb': 9, 'sl': 10, 'fp': 11, 'ip': 12}.get(reg) or int(reg[1:]), imm_of(ops)])
    return fix


def template(src, syms, imm8=()):
    # assemble our own code with marker values, then note where each marker landed.
    # syms: name -> ('mov' | 'bl' | 'b'). imm8: (insn text, name) for byte immediates that differ per family
    base = 0x10400000
    mark = {n: (0x5a000000 + 0x101 * (i + 1)) if k == 'mov' else base + 0x100000 + 0x100 * i for i, (n, k) in enumerate(syms.items())}
    vals = {}
    for n, v in mark.items():
        vals[n] = '0x%x' % v
        vals[n + '.lo'], vals[n + '.hi'] = '0x%x' % (v & 0xffff), '0x%x' % (v >> 16)
    code = asm(src % vals, base)
    back = {v: n for n, v in mark.items()}
    fix, seen = [], set()
    ins = list(md.disasm_lite(code, base))
    if ins[-1][0] + ins[-1][1] != base + len(code):
        die('own code does not decode')
    for k, (a, sz, mn, ops) in enumerate(ins):
        if mn == 'movw' and k + 1 < len(ins) and ins[k + 1][2] == 'movt':
            v = imm_of(ops) | imm_of(ins[k + 1][3]) << 16
            if v in back:
                fix.append(['mov', a - base, back[v]]); seen.add(back[v])
        elif mn in ('bl', 'b.w', 'b') and ops.startswith('#') and imm_of(ops) in back:
            n = back[imm_of(ops)]
            fix.append([syms[n], a - base, n]); seen.add(n)
        for text, name in imm8:
            if '%s %s' % (mn, ops) == text:
                fix.append(['imm8', a - base, name]); seen.add(name)
    if seen != set(syms) | {n for _, n in imm8}:
        die('markers lost in our code: %s' % (set(syms) | {n for _, n in imm8}) - seen)
    return dict(hex=code.hex(), fix=fix)


GLUE = '''
        b.w h0
        b.w h3
        b.w eadd
    h0: push {r4, lr}
        bl %(c_h0)s
        mov r4, r0
        %(work)s ldr r0, [r0]
        adds r0, #%(WORK)d
        bl reg
        mov r0, r4
        pop {r4, pc}
    h3: push {r4, lr}
        %(work4)s ldr r0, [r4]
        cbz r0, h3a
        adds r0, #%(WORK)d
        bl unreg
    h3a: bl %(c_h3)s
        movs r1, #0
        str r1, [r4]
        pop {r4, pc}
    @ r2 = reaction element for level r3
    eadd: movw r2, #%(ebase)d
        add r2, r3
        bx lr
    @ r0 = save area. put our bank in the slot map: reuse an entry with our V, else append, else borrow the last one
    reg: push {r4, r5, r6, r7, lr}
        mov r4, r0
        %(map5)s
        ldrh r6, [r5, #4]
        strh r6, [r4]
        movs r1, #0
    r1: cmp r1, r6
        bge r2
        add.w r2, r5, r1, lsl #1
        ldrb r3, [r2, #6]
        cmp r3, #%(V)d
        beq r5
        adds r1, #1
        b r1
    r2: cmp r6, #%(NB)d
        blt r3
    rb: movs r1, #%(LAST)d
        b r5
    r3: movs r7, #%(LAST)d
    r4: movs r1, #0
    r4a: cmp r1, r6
        bge r4c
        add.w r2, r5, r1, lsl #1
        ldrb r3, [r2, #7]
        and r3, r3, #0x7f
        cmp r3, r7
        beq r4b
        adds r1, #1
        b r4a
    r4b: subs r7, #1
        bne r4
        b rb
    r4c: mov r1, r6
        adds r6, #1
        strh r6, [r5, #4]
        b r6
    r5: add.w r2, r5, r1, lsl #1
        ldrb r7, [r2, #7]
        and r7, r7, #0x7f
    r6: add.w r2, r5, r1, lsl #1
        strb r1, [r4, #2]
        strb r7, [r4, #3]
        ldrh r3, [r2, #6]
        strh r3, [r4, #4]
        movs r3, #%(V)d
        strb r3, [r2, #6]
        orr r3, r7, #0x80
        strb r3, [r2, #7]
        %(ptr2)s
        ldr.w r3, [r2, r7, lsl #2]
        str r3, [r4, #8]
        %(img2)s
        ldr.w r3, [r2, r7, lsl #2]
        str r3, [r4, #12]
        %(tbl2)s
        movs r3, #0x5c
        mla r2, r7, r3, r2
        add.w r0, r4, #16
    r7: ldr r1, [r2], #4
        str r1, [r0], #4
        subs r3, #4
        bne r7
        %(edb0)s
        mov r1, r7
        bl %(reg_elem)s
        %(idb0)s
        mov r1, r7
        bl %(reg_img)s
        pop {r4, r5, r6, r7, pc}
    @ r0 = save area. put everything back how reg found it
    unreg: push {r4, r5, r6, r7, lr}
        mov r4, r0
        %(map5)s
        ldrb r1, [r4, #2]
        ldrb r7, [r4, #3]
        add.w r2, r5, r1, lsl #1
        ldrh r3, [r4, #4]
        strh r3, [r2, #6]
        ldrh r3, [r4]
        strh r3, [r5, #4]
        %(ptr2)s
        ldr r3, [r4, #8]
        str.w r3, [r2, r7, lsl #2]
        %(img2)s
        ldr r3, [r4, #12]
        str.w r3, [r2, r7, lsl #2]
        %(tbl2)s
        movs r3, #0x5c
        mla r2, r7, r3, r2
        add.w r0, r4, #16
    u1: ldr r1, [r0], #4
        str r1, [r2], #4
        subs r3, #4
        bne u1
        pop {r4, r5, r6, r7, pc}
'''


def ld(r, name):
    return 'movw %s, #%%(%s.lo)s; movt %s, #%%(%s.hi)s;' % (r, name, r, name)


def recipe(mylab):
    xip = mylab[MY_OFF:MY_OFF + 0x90000]
    fns = {}
    for name, lo in DONOR.items():
        fns[name] = (lo, fn_end(xip, lo))
    expect = {WIN_SITE: '5720', ADDW_SITE: '03f2cd42', ALLOC_SITE: '5020', CB_SITE: '40f27460'}
    for a, hx in expect.items():
        if xip[a - 0x10000000:a - 0x10000000 + len(hx) // 2].hex() != hx:
            die('donor patch site %x is not what we expect' % a)
    calls = {a: n for n, a in CALLS.items()}
    calls.update({lo: 'L:' + n for n, (lo, hi) in fns.items()})
    ptrs = {MY_WORK: 'work', MY_FADE: 'fade', MY_FMT: 'L:fmt',
            MY_FLAG: 'work'}                                            # dead code after the CB_SITE skip
    ptrs.update({lo | 1: 'T:' + n for n, (lo, hi) in fns.items()})
    # anim data says character 0: mylab reads that as the pet, paradise as the first character in the rom.
    # tag the tama part as "pet slot 0" like paradise's own scenes do, then skip the mylab-only rest
    cb = 'ldr r0, [sp, #0xc]; ldr r1, [r0, #0x1c]; ldrb r0, [r1, #%d]; movs r2, #3; ands r0, r2;' \
         ' movs r2, #2; orrs r0, r2; strb r0, [r1, #%d]; b 0x%%x' % (TAMA_FLAGS, TAMA_FLAGS)
    if asm(cb % 0x1000003a, 0x10000000) != asm(cb % 0x1234503a, 0x12345000):
        die('cb site code moves with its address')
    sites = {
        WIN_SITE: ('bytes', asm('movs r0, #%d' % HAPPY).hex()),         # no GETPRESENT; h0 already queued "back"
        WIN_SITE + 2: ('bl', 'add_happy'),
        ADDW_SITE: ('bl', 'G:eadd'),                                    # banked ids don't fit an addw
        ALLOC_SITE: ('bytes', asm('movs r0, #%d' % (WORK + SAVE)).hex()),
        CB_SITE: ('bytes', asm(cb % 0x1000003a, 0x10000000).hex()),
    }
    elems = set(petpack.ELEMS)
    out = dict(version=VERSION, calls=sorted(CALLS), fns=[])
    for name, (lo, hi) in fns.items():
        out['fns'].append(dict(name=name, lo=lo, len=hi - lo, crc=zlib.crc32(xip[lo - 0x10000000:hi - 0x10000000]),
                               fix=plan(xip, lo, hi, calls, ptrs, elems, sites)))
    g = GLUE % dict(c_h0='%(L:h0)s', c_h3='%(L:h3)s', WORK=WORK, V=petpack.V, NB=0x29, LAST=0x28, ebase=petpack.BANK | 2,
                    work=ld('r0', 'work'), work4=ld('r4', 'work'), map5=ld('r5', 'slot_map'),
                    ptr2=ld('r2', 'ptr_list'), img2=ld('r2', 'img_tbl'), tbl2=ld('r2', 'bank_tbl'),
                    edb0=ld('r0', 'elemdb'), idb0=ld('r0', 'imgdb'), reg_elem='%(reg_elem)s', reg_img='%(reg_img)s')
    out['glue'] = template(g, {'L:h0': 'bl', 'L:h3': 'bl', 'reg_elem': 'bl', 'reg_img': 'bl', 'work': 'mov', 'slot_map': 'mov',
                               'ptr_list': 'mov', 'img_tbl': 'mov', 'bank_tbl': 'mov', 'elemdb': 'mov', 'imgdb': 'mov'},
                           [('cmp r6, #0x29', 'banks'), ('movs r1, #0x28', 'banks-1'), ('movs r7, #0x28', 'banks-1')])
    # label lookup: our fake id -> the donor's PET glyphs for the current language, anything else -> the real get_text
    st = 'movw r1, #0x%x; cmp r0, r1; beq ours; b.w %%(get_text)s; ours: %s ldrb r1, [r1]; subs r1, #1; cmp r1, #8;' \
         ' it hi; movhi r1, #1; %s add.w r0, r0, r1, lsl #5; bx lr' % (LABEL_ID, ld('r1', 'lang_var'), ld('r0', 'L:glyphs'))
    out['stub'] = template(st, {'get_text': 'b', 'lang_var': 'mov', 'L:glyphs': 'mov'})
    return out


if __name__ == '__main__':
    if len(sys.argv) != 2:
        die('usage: mkrecipe.py <mylab rom>')
    r = recipe(open(sys.argv[1], 'rb').read())
    for P in PROFILES.values():
        if set(r['calls']) != set(P['calls']):
            die('profile %s is missing calls' % P['name'])
    json.dump(r, open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'recipe.json'), 'w'), indent=1)
    print('recipe.json: %d functions, %d fixups, glue %d bytes, stub %d bytes' % (
        len(r['fns']), sum(len(f['fix']) for f in r['fns']), len(r['glue']['hex']) // 2, len(r['stub']['hex']) // 2))
