@ golden peach helper page. original code, no firmware in here.
@ position independent: every game address comes from the slot table, filled in by the patcher.
@ built with build_helper.py (keystone), thumb2 / cortex-m3
.syntax unified
.thumb

@ ---------------------------------------------------------------- header
hdr:
    .ascii "GPCH"
    .word 0             @ version
    .word 0             @ family id
    .word 0             @ options
sites:
    .space 16*14        @ hook backups: flash off, len, 8 bytes original

@ ---------------------------------------------------------------- entry points (fixed order, see build_helper.py)
entries:
    b.w  disp
    b.w  h1389
    b.w  heat
    b.w  hany
    b.w  hchain_a
    b.w  hchain_b

@ ---------------------------------------------------------------- hunt: extra states 0x138a..0x138e
@ replaces the `bl hunt_state` in the scene update
disp:
    ldr.w   r0, S_OBJP
    ldr     r0, [r0]
    ldr     r1, [r0]
    movw    r2, #0x138a
    subs    r1, r1, r2
    cmp     r1, #4
    bhi     disp_orig
    push    {r4, r5, r6, r7, lr}
    sub     sp, #12
    mov     r4, r0                  @ r4 = hunt object
    ldr.w   r5, S_O_ICON0
    adds    r5, r5, r4              @ r5 = &icon[0]
    ldr.w   r0, S_O_COUNT
    ldrsh   r6, [r4, r0]            @ r6 = eggs shown
    cmp     r1, #0
    beq     st_a
    cmp     r1, #1
    beq     st_b
    cmp     r1, #2
    beq     st_c
    cmp     r1, #3
    beq.w   st_d
    b.w     st_e
disp_orig:
    ldr.w   r12, S_HUNT
    bx      r12

@ fade the item icons out
st_a:
    movs    r7, #0
a_loop:
    cmp     r7, r6
    bge     wait_next
    ldr.w   r0, [r5, r7, lsl #2]
    bl      fade_to_0
    adds    r7, #1
    b       a_loop

@ drop the icons, put the big field egg in the middle (invisible)
st_b:
    movs    r7, #0
b_loop:
    cmp     r7, r6
    bge     b_egg
    ldr.w   r0, [r5, r7, lsl #2]
    cbz     r0, b_skip
    mov     r1, r0                  @ free(owner, object)
    ldr.w   r0, [r1, #0x114]
    ldr.w   r12, S_FREE
    blx     r12
    movs    r0, #0
    str.w   r0, [r5, r7, lsl #2]
b_skip:
    adds    r7, #1
    b       b_loop
b_egg:
    ldr.w   r0, S_LAY_ICON4
    ldr.w   r12, S_POSX
    blx     r12
    mov     r6, r0
    ldr.w   r0, S_LAY_ICON4
    ldr.w   r12, S_POSY
    blx     r12
    mov     r7, r0
    bl      field
    adr.w   r1, T_BIGEGG
    ldrh.w  r1, [r1, r0, lsl #1]
    str     r1, [sp]
    movs    r1, #0
    str     r1, [sp, #4]
    str     r1, [sp, #8]
    ldr     r0, [r4, #0x18]
    mov     r2, r6
    mov     r3, r7
    ldr.w   r12, S_SPRCREATE
    blx     r12
    str     r0, [r5, #4]            @ parked in icon slot 1, it's free now
    adds    r0, #0x9c
    movs    r1, #0
    ldr.w   r12, S_SETVAL
    blx     r12
    b       next

@ fade the big egg in
st_c:
    ldr     r0, [r5, #4]
    ldr     r1, [r4, #0x18]
    ldr     r1, [r1, #4]
    str     r1, [sp]
    mov.w   r1, #0x10000
    str     r1, [sp, #4]
    ldrsh.w r2, [r0, #0x9e]
    adds    r0, #0x9c
    movs    r1, #3
    mov.w   r3, #0x100
    ldr.w   r12, S_TWEEN
    blx     r12
    b       wait_next

wait_next:
    mov     r0, r4
    movs    r1, #0x14
    ldr.w   r12, S_TIMERSET
    blx     r12
next:
    ldr     r1, [r4]
    adds    r1, #1
    sxth    r1, r1
    mov     r0, r4
    ldr.w   r12, S_SETSTATE
    blx     r12
done:
    add     sp, #12
    pop     {r4, r5, r6, r7, pc}

@ swap the big egg for a small one that opens, peach icon behind it, item into the bag
st_d:
    ldr.w   r0, S_FAMILY
    cbnz    r0, d_land
    ldr.w   r0, S_POS_IMG4
    ldr.w   r12, S_POSX
    blx     r12
    mov     r6, r0
    ldr.w   r0, S_POS_IMG4
    ldr.w   r12, S_POSY
    blx     r12
    mov     r7, r0
    bl      field
    adr.w   r1, T_EGGSCR
    ldrh.w  r1, [r1, r0, lsl #1]
    movs    r0, #0
    str     r0, [sp]
    str     r0, [sp, #4]
    ldr.w   r0, S_O_IMG0
    ldr     r0, [r4, r0]
    mov     r2, r6
    mov     r3, r7
    ldr.w   r12, S_IMGLOAD
    blx     r12
    bl      drop_big
    ldr.w   r0, S_O_IMG0
    ldr     r0, [r4, r0]
    ldr     r0, [r0, #4]
    ldr.w   r1, S_CB
    movs    r2, #0
    ldr.w   r12, S_ANIMCB
    blx     r12
    b       d_icon
d_land:
    bl      drop_big
    ldr.w   r6, S_O_EGG0
    adds    r6, r6, r4              @ r6 = &egg object[0]
    ldr     r0, [r6]
    cbz     r0, d_new
    mov     r1, r0                  @ free(owner, object)
    ldr.w   r0, [r1, #0x114]
    ldr.w   r12, S_FREE
    blx     r12
d_new:
    bl      field
    mov     r7, r0
    movs    r0, #0
    str     r0, [sp]
    ldr     r0, [r4, #0x18]
    ldr.w   r1, S_O_CONT
    ldr     r1, [r4, r1]
    ldr.w   r2, S_LAY_EGG0
    adds    r2, r2, r7
    movs    r3, #0
    ldr.w   r12, S_LAYOUT
    blx     r12
    str     r0, [r6]
    ldr.w   r0, S_POS_EGG4
    ldr.w   r12, S_POSX
    blx     r12
    lsls    r1, r0, #16
    add.w   r2, r7, r7, lsl #3
    sub.w   r1, r1, r2, lsl #18
    sub.w   r1, r1, #0x1c0000
    ldr     r0, [r6]
    adds    r0, #0x14
    ldr.w   r12, S_SETFIX
    blx     r12
    ldr.w   r0, S_POS_EGG4
    ldr.w   r12, S_POSY
    blx     r12
    lsls    r1, r0, #16
    sub.w   r1, r1, #0x200000
    ldr     r0, [r6]
    adds    r0, #0x38
    ldr.w   r12, S_SETFIX
    blx     r12
    ldr.w   r1, S_O_IDX0
    adds    r1, r1, r4
    movs    r0, #0
    strh    r0, [r1]                @ callback shows icon[0]
    ldr     r0, [r6]
    ldr.w   r0, [r0, #0x120]
    ldr.w   r2, [r0, #0x134]
    str.w   r1, [r2, #0x11c]
    ldr.w   r1, S_CB
    movs    r2, #0
    ldr.w   r12, S_ANIMCB
    blx     r12
d_icon:
    movs    r0, #0
    str     r0, [sp]
    ldr     r0, [r4, #0x18]
    ldr.w   r1, S_O_CONT
    ldr     r1, [r4, r1]
    ldr.w   r2, S_LAY_ICON4
    movs    r3, #0
    ldr.w   r12, S_LAYOUT
    blx     r12
    str     r0, [r5]
    ldr.w   r1, S_PEACHPIC
    strh    r1, [r0, #0x12]
    ldr.w   r0, S_ITEM
    movs    r1, #1
    ldr.w   r12, S_GIVE
    blx     r12
    ldr     r0, [r5]
    adds    r0, #0x9c
    movs    r1, #0
    ldr.w   r12, S_SETVAL
    blx     r12
    b       next

@ hold, then leave like the normal result screen does
st_e:
    ldr.w   r1, S_O_TIMER
    ldrsh   r0, [r4, r1]
    adds    r2, r0, #1
    strh    r2, [r4, r1]
    cmp     r0, #0x63
    ble     done
    ldrsh   r0, [r4, r1]
    cmp     r0, #0xc7
    bgt     e_out
    movs    r0, #0xf
    ldr.w   r12, S_BUTTON
    blx     r12
    cmp     r0, #0
    beq     done
e_out:
    ldr.w   r1, S_O_TIMER
    movs    r0, #0
    strh    r0, [r4, r1]
    mov     r0, r4
    movw    r1, #0x7fe0
    ldr.w   r12, S_SETSTATE
    blx     r12
    b       done

@ r0 = object: tween its alpha from where it is to 0
fade_to_0:
    push    {r4, lr}
    sub     sp, #8
    ldr.w   r1, S_OBJP
    ldr     r1, [r1]
    ldr     r1, [r1, #0x18]
    ldr     r1, [r1, #4]
    str     r1, [sp]
    mov.w   r1, #0x10000
    str     r1, [sp, #4]
    ldrsh.w r2, [r0, #0x9e]
    adds    r0, #0x9c
    movs    r1, #3
    movs    r3, #0
    ldr.w   r12, S_TWEEN
    blx     r12
    add     sp, #8
    pop     {r4, pc}

@ hide + free the big egg (r5 = &icon[0])
drop_big:
    push    {r4, lr}
    ldr     r0, [r5, #4]
    cbz     r0, db_out
    adds    r0, #0x9c
    movs    r1, #0
    ldr.w   r12, S_SETVAL
    blx     r12
    ldr     r0, [r5, #4]
    mov     r1, r0                  @ free(owner, object)
    ldr.w   r0, [r1, #0x114]
    ldr.w   r12, S_FREE
    blx     r12
    movs    r0, #0
    str     r0, [r5, #4]
db_out:
    pop     {r4, pc}

@ r0 = index into T_BIGEGG: field 0..2 (anything else -> 0), +3 when Paramix's "other fields" set is on. keeps r1-r3
field:
    push    {r1, r2, r3}
    ldr.w   r0, S_FIELDP
    ldrb    r0, [r0]
    cmp     r0, #2
    it      hi
    movhi   r0, #0
    ldr.w   r1, S_SIXP
    cmp     r1, #0
    beq     f_done
    ldr     r2, [r1]
    ldr.w   r3, S_SIXMAGIC
    cmp     r2, r3
    bne     f_done
    ldr.w   r1, S_SIXSET
    ldrb    r1, [r1]
    cmp     r1, #1
    it      eq
    addeq   r0, #3
f_done:
    pop     {r1, r2, r3}
    bx      lr

@ ---------------------------------------------------------------- hunt: end of the result state
@ replaces `bl set_state` (r0 = object, r1 = 0x7fe0). 9 eggs -> go on to the peach states
h1389:
    ldr.w   r2, S_O_TIMER
    movs    r3, #0
    strh    r3, [r0, r2]
    ldr.w   r2, S_O_FLAG
    ldrsh   r2, [r0, r2]
    cbnz    r2, h1389_go
    movw    r1, #0x138a
h1389_go:
    ldr.w   r12, S_SETSTATE
    bx      r12

@ ---------------------------------------------------------------- eating: ids past the fw's switch
@ replaces `bhi.w default`. r0 = item id - 6002
@ event 0x26 (38) is ours: gen3's number for this (0x1b) already means something else on the older fw, 35-39 are unused there
heat:
    cmp     r0, #0x2e
    bne     heat_out
    movs    r0, #0x26
    ldr.w   r12, S_REQUEST
    blx     r12
heat_out:
    ldr.w   r12, S_EATDEF
    bx      r12

@ ---------------------------------------------------------------- "any reaction waiting" checks
@ replaces `bl is_pending` with r0 = 0x18
hany:
    push    {r4, lr}
    ldr.w   r12, S_ISPEND
    blx     r12
    cbnz    r0, hany_out
    movs    r0, #0x26
    ldr.w   r12, S_ISPEND
    blx     r12
hany_out:
    pop     {r4, pc}

@ ---------------------------------------------------------------- reaction chains
@ replaces `bl is_pending` with r0 = 0x18 at the head of the if/else chain
hchain_a:
    adr.w   r3, SITE_A
    b       hchain
hchain_b:
    adr.w   r3, SITE_B
hchain:
    push    {r4, r5, r6, lr}
    mov     r4, r3
    ldr.w   r12, S_ISPEND
    blx     r12
    cbnz    r0, hchain_ret
    movs    r0, #0x26
    ldr.w   r12, S_ISPEND
    blx     r12
    cbz     r0, hchain_ret
    ldr.w   r1, S_CMP               @ one care miss less
    ldrb    r0, [r1]
    cbz     r0, hchain_clr
    subs    r0, #1
    strb    r0, [r1]
hchain_clr:
    movs    r0, #0x26
    ldr.w   r12, S_CLEARREQ
    blx     r12
    ldr     r0, [r4]
    ldr     r0, [r0]
    ldr     r1, [r4, #4]
    ldr     r0, [r0, r1]
    ldr.w   r1, S_SCRIPT
    sub     sp, #8
    movs    r2, #0
    str     r2, [sp]
    movs    r2, #0x40
    movs    r3, #0x40
    ldr.w   r12, S_PLAY
    blx     r12
    add     sp, #8
    ldr     r3, [r4, #8]
    mov     r12, r3
    pop     {r4, r5, r6}
    pop     {r3}
    mov     lr, r3
    bx      r12                     @ skip the rest of the chain
hchain_ret:
    pop     {r4, r5, r6, pc}

.balign 4
@ ---------------------------------------------------------------- slots (behind the code: the fw only ever loads literals forward, so do we)
S_OBJP:      .word 0    @ addr of the hunt scene object pointer
S_HUNT:      .word 0    @ original hunt state fn
S_SETSTATE:  .word 0
S_TIMERSET:  .word 0
S_TWEEN:     .word 0
S_FREE:      .word 0
S_POSX:      .word 0
S_POSY:      .word 0
S_SPRCREATE: .word 0
S_SETVAL:    .word 0
S_IMGLOAD:   .word 0
S_ANIMCB:    .word 0
S_CB:        .word 0    @ the game's own egg-opened callback
S_LAYOUT:    .word 0
S_GIVE:      .word 0
S_BUTTON:    .word 0
S_SETFIX:    .word 0
S_REQUEST:   .word 0
S_ISPEND:    .word 0
S_CLEARREQ:  .word 0
S_PLAY:      .word 0
S_EATDEF:    .word 0    @ default case of the eat switch
S_O_CONT:    .word 0    @ offsets in the hunt object
S_O_ICON0:   .word 0
S_O_COUNT:   .word 0
S_O_FLAG:    .word 0
S_O_TIMER:   .word 0
S_O_IMG0:    .word 0
S_O_EGG0:    .word 0
S_O_IDX0:    .word 0
S_FAMILY:    .word 0    @ 0 = eggs are image slots (jade), 1 = eggs are layout objects (land)
S_FIELDP:    .word 0    @ addr of the current field byte
S_CMP:       .word 0    @ addr of the care miss counter
S_EGGTAB:    .word 0    @ fw table field -> egg script
S_LAY_ICON4: .word 0    @ layout id of the middle item icon
S_POS_IMG4:  .word 0    @ position id of the middle egg image
S_LAY_EGG0:  .word 0
S_POS_EGG4:  .word 0
S_PEACHPIC:  .word 0
S_SCRIPT:    .word 0    @ reaction script
S_ITEM:      .word 0
S_SIXP:      .word 0    @ jade: where Paramix's six-field helper page starts (0 = not a thing here)
S_SIXMAGIC:  .word 0
S_SIXSET:    .word 0    @ its set byte in ram (1 = alternative fields)
T_BIGEGG:    .short 0, 0, 0, 0, 0, 0
T_EGGSCR:    .short 0, 0, 0, 0, 0, 0   @ small egg script per field, then the same for Paramix's other set (jade)
SITE_A:      .word 0, 0, 0   @ scene obj ptr addr, layer offset, chain end
SITE_B:      .word 0, 0, 0

