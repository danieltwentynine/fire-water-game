// Run: npm run check   -- one file, asserts the sim and the level agree.
// Positions are derived from the level, so editing level1.json re-tests it
// rather than silently invalidating these numbers.
import assert from 'node:assert';
import lv from './level1.json' with { type: 'json' };
import type { Char, Input, Level, State } from './engine.ts';
import {
  NO_INPUT, TILE, BW, BH, CHARS, SNAP_EVERY,
  newState, hostTick, guestTick, reconcile, gemEnts, doorOpen, liftRect,
} from './engine.ts';

const L = lv as unknown as Level;
const I = (s: string): Input => ({ l: s.includes('l'), r: s.includes('r'), j: s.includes('j') });
const feet = (b: { y: number }) => b.y + BH;
const other = (c: Char): Char => (c === 'fire' ? 'water' : 'fire');
const pair = (c: Char, inp: Input) => (c === 'fire' ? { fire: inp, water: NO_INPUT } : { fire: NO_INPUT, water: inp });

const FLOOR = L.tiles.findIndex(r => /[LWG]/.test(r));   // the row hazards sit in
const STAND = FLOOR - 1;                                 // the row a body occupies on it
const col = (ch: string) => L.tiles[FLOOR].indexOf(ch);
const LAVA = col('L'), WATER = col('W'), GOO = col('G');
const ent = (t: string, p: (e: any) => boolean = () => true) =>
  L.entities.find(e => e.type === t && p(e)) as any;

/** Stand `c` on top of the tile below (tx, ty). */
function place(st: State, c: Char, tx: number, ty: number) {
  Object.assign(st[c], { x: tx * TILE + (TILE - BW) / 2, y: (ty + 1) * TILE - BH, vx: 0, vy: 0 });
}
function run(st: State, n: number, f = '', w = '') {
  for (let i = 0; i < n; i++) st = hostTick(L, st, { fire: I(f), water: I(w) });
  return st;
}

// --- level integrity --------------------------------------------------------
assert.equal(L.tiles.length, L.height, 'row count');
for (const r of L.tiles) assert.equal(r.length, L.width, `row width: ${r}`);
for (const c of CHARS) {
  assert.ok(ent('spawn', e => e.char === c), `${c} spawn`);
  assert.ok(ent('exit', e => e.char === c), `${c} exit`);
}
assert.ok(LAVA > 0 && WATER > LAVA && GOO > WATER, 'lava, then water, then goo');

// --- spawns settle on the floor --------------------------------------------
let st = run(newState(L), 30);
for (const c of CHARS) {
  assert.ok(st[c].ground, `${c} settles on ground`);
  assert.equal(feet(st[c]), FLOOR * TILE, `${c} stands on the floor row`);
}

// --- jump envelope: the geometry assumes 4 tiles up, never 5 ---------------
const floorY = feet(newState(L).fire);
let apex = floorY, j = newState(L);
for (let i = 0; i < 90; i++) { j = hostTick(L, j, { fire: I('j'), water: NO_INPUT }); apex = Math.min(apex, feet(j.fire)); }
const upTiles = (floorY - apex) / TILE;
assert.ok(upTiles >= 4.0 && upTiles < 5.0, `jump clears 4 tiles but not 5 (got ${upTiles.toFixed(2)})`);

let tap = newState(L), tapApex = floorY;
for (let i = 0; i < 90; i++) { tap = hostTick(L, tap, { fire: I(i < 4 ? 'j' : ''), water: NO_INPUT }); tapApex = Math.min(tapApex, feet(tap.fire)); }
assert.ok(floorY - tapApex < (floorY - apex) * 0.75, 'short hop is shorter than a full jump');

// --- hazards: immune wades through, vulnerable dies -------------------------
const dip = (c: Char, tx: number) => { let s = newState(L); place(s, c, tx, STAND); return run(s, 60).deaths; };
assert.equal(dip('fire', LAVA), 0, 'fire is safe in lava');
assert.ok(dip('water', LAVA) > 0, 'water dies in lava');
assert.equal(dip('water', WATER), 0, 'water is safe in water');
assert.ok(dip('fire', WATER) > 0, 'fire dies in water');
// GOO..GOO+1 is where the lift rests, so drop them into open goo past it
for (const c of CHARS) assert.ok(dip(c, GOO + 3) > 0, `${c} dies in goo`);

// --- every mandatory jump in the level actually works -----------------------
// The failure this catches: hazards packed close enough that hopping out of one
// drops you into the next.
function crosses(c: Char, from: number, lip: number, past: number) {
  let s = newState(L);
  s.sw.A = true; // the door is not what's under test here
  place(s, c, from, STAND);
  for (let i = 0; i < 400 && s[c].x < lip * TILE; i++) s = hostTick(L, s, pair(c, I('r')));
  assert.ok(s[c].x >= lip * TILE, `${c} reached the lip at ${lip} (got ${(s[c].x / TILE).toFixed(1)})`);
  for (let i = 0; i < 200; i++) {
    s = hostTick(L, s, pair(c, I(i < 30 ? 'rj' : 'r')));
    if (s.deaths || (s[c].ground && s[c].x > past * TILE)) break;
  }
  return s;
}
for (const [c, from, lip, past, what] of [
  ['water', 1, LAVA - 1, LAVA + 2, 'water jumps the lava'],
  ['fire', LAVA + 2, WATER - 1, WATER + 2, 'fire jumps the water'],
] as [Char, number, number, number, string][]) {
  const s = crosses(c, from, lip, past);
  assert.equal(s.deaths, 0, `${what} and survives`);
  assert.ok(s[c].x > past * TILE, `${what} and lands past it (x=${(s[c].x / TILE).toFixed(1)})`);
}

// climbing out of your own pool must not fling you into the next hazard
for (const [c, pool, safeUntil] of [['fire', LAVA, WATER], ['water', WATER, GOO]] as [Char, number, number][]) {
  let s = newState(L);
  s.sw.A = true;
  place(s, c, pool, STAND);
  s = run(s, 30);
  for (let i = 0; i < 200; i++) {
    s = hostTick(L, s, pair(c, I(i < 30 ? 'rj' : 'r')));
    if (s.deaths || (s[c].ground && s[c].x > (pool + 2) * TILE)) break;
  }
  assert.equal(s.deaths, 0, `${c} climbs out of its own pool without dying`);
  assert.ok(s[c].x < safeUntil * TILE, `${c} lands short of the next hazard`);
}

// --- the door gate ----------------------------------------------------------
const door = ent('door'), lever = ent('lever');
let d = newState(L);
assert.ok(!doorOpen(d, door), 'door starts closed');
place(d, 'fire', door.x - 3, STAND);
d = run(d, 250, 'r');
assert.ok(d.fire.x + BW <= door.x * TILE + 0.5, `closed door blocks (stopped at x=${(d.fire.x / TILE).toFixed(2)})`);
assert.equal(d.deaths, 0, 'blocked, not killed');

// the lever sits up on a ledge, so opening the door costs a climb
assert.ok(L.tiles[lever.y + 1][lever.x] === '#', 'lever rests on a platform');
assert.ok(lever.y < STAND, 'lever is above floor level — someone has to climb to it');
// ...and that climb has to be comfortably reachable, not frame-perfect. Walk in
// from the flat ground and jump: a wide band of approach timings should land it.
function climbAttempt(walk: number, hold: number) {
  let s = newState(L);
  place(s, 'fire', LAVA + 2, STAND);
  for (let i = 0; i < walk; i++) s = hostTick(L, s, pair('fire', I('r')));
  for (let i = 0; i < 120; i++) {
    s = hostTick(L, s, pair('fire', I(i < hold ? 'rj' : 'r')));
    if (s.fire.ground && i > hold) break;
  }
  return s.fire.ground && Math.abs(s.fire.y + BH - (lever.y + 1) * TILE) < 2 && s.sw.A;
}
const window = Array.from({ length: 21 }, (_, i) => i * 2).filter(w => climbAttempt(w, 12));
assert.ok(window.length >= 6,
  `the lever ledge is reachable across a forgiving spread of approach timings (${window.length}/21 landed)`);

let o = newState(L);
place(o, 'fire', lever.x - 1, lever.y); // on the platform, just short of the lever
for (let i = 0; i < 60 && !o.sw.A; i++) o = hostTick(L, o, pair('fire', I('r')));
assert.ok(o.sw.A, 'walking over the lever toggled it');
assert.ok(doorOpen(o, door), 'lever opens the door');

// and now the doorway is passable
place(o, 'fire', door.x - 3, STAND);
for (let i = 0; i < 250 && o.fire.x < (door.x + 2) * TILE; i++) o = hostTick(L, o, pair('fire', I('r')));
assert.ok(o.fire.x >= (door.x + 2) * TILE, `fire walked through the open doorway (x=${(o.fire.x / TILE).toFixed(1)})`);
assert.equal(o.deaths, 0, 'no deaths on the way through');

// toggling needs you to step off and back on, not just stand there
let t2 = newState(L);
place(t2, 'fire', lever.x, lever.y);
t2 = run(t2, 60);
assert.ok(t2.sw.A, 'standing on the lever trips it once');
t2 = run(t2, 60);
assert.ok(t2.sw.A, 'standing still does not re-toggle');
for (let i = 0; i < 60 && t2.fire.lever; i++) t2 = hostTick(L, t2, pair('fire', I('l')));
assert.ok(!t2.fire.lever, 'stepped off the lever');
for (let i = 0; i < 60 && !t2.fire.lever; i++) t2 = hostTick(L, t2, pair('fire', I('r')));
assert.ok(!t2.sw.A, 'stepping off and back on toggles again');

// --- the goo gap must not be jumpable --------------------------------------
const lift = ent('lift'), p1 = ent('plate', e => e.id === 'P1'), p2 = ent('plate', e => e.id === 'P2');
let k = newState(L);
k.sw.A = true;
place(k, 'fire', door.x + 1, STAND);
for (let i = 0; i < 200 && k.fire.x < (GOO - 1) * TILE; i++) k = hostTick(L, k, pair('fire', I('r')));
assert.ok(k.fire.x >= (GOO - 1) * TILE, 'run-up reached the near lip at full speed');
for (let i = 0; i < 200 && !k.deaths; i++) k = hostTick(L, k, pair('fire', I(i < 30 ? 'rj' : 'r')));
assert.ok(k.deaths > 0, 'a running jump into the goo is fatal, not a shortcut');
assert.ok(liftRect(lift, 0).x <= GOO * TILE, 'lift reaches the near lip');
assert.ok(liftRect(lift, 1).x + lift.w * TILE >= (GOO + 6) * TILE, 'lift reaches the far lip');

// --- pressure plates drive the lift, and it carries a rider ----------------
let r = newState(L);
r.sw.A = true;
r.fire.x = liftRect(lift, 0).x + 6; r.fire.y = FLOOR * TILE - BH; // aboard
place(r, 'water', p1.x, STAND);                                    // parked on P1
const x0 = r.fire.x;
r = run(r, 260);
assert.ok(r.sw.P1, 'standing on P1 presses it');
assert.ok(r.lifts.LF1 > 0.9, 'a held plate drives the lift across');
assert.ok(r.fire.x - x0 > 3 * TILE, `rider is carried (${((r.fire.x - x0) / TILE).toFixed(1)} tiles)`);
assert.equal(r.deaths, 0, 'the rider never touches the goo');
const far = liftRect(lift, 1);
assert.ok(r.fire.x >= far.x - 1 && r.fire.x + BW <= far.x + far.w + 1, 'rider is still aboard at the far end');

place(r, 'water', p1.x - 4, STAND);
r = run(r, 260);
assert.ok(!r.sw.P1 && r.lifts.LF1 < 0.1, 'releasing the plate sends the lift back');

let f2 = newState(L);
place(f2, 'fire', p2.x, STAND);
f2 = run(f2, 260);
assert.ok(f2.sw.P2 && f2.lifts.LF1 > 0.9, 'the far plate drives it too — that is how player two crosses');

// --- gems are character-gated ----------------------------------------------
const gems = gemEnts(L);
assert.ok(gems.filter(g => g.char === 'fire').length >= 2, 'fire gems');
assert.ok(gems.filter(g => g.char === 'water').length >= 2, 'water gems');
assert.ok(gems.some(g => g.char === 'any'), 'a shared gem');
const fi = gems.findIndex(g => g.char === 'fire' && g.y === FLOOR);
for (const [c, want] of [['water', false], ['fire', true]] as [Char, boolean][]) {
  let g = newState(L);
  place(g, c, gems[fi].x, gems[fi].y);
  g = hostTick(L, g, { fire: NO_INPUT, water: NO_INPUT });
  assert.equal(g.gems[fi], want, `${c} ${want ? 'collects' : 'cannot collect'} a fire gem`);
}

// --- win condition ----------------------------------------------------------
const exitOf = (c: Char) => ent('exit', e => e.char === c);
let win = newState(L);
for (const c of CHARS) place(win, c, exitOf(c).x, exitOf(c).y);
win = hostTick(L, win, { fire: NO_INPUT, water: NO_INPUT });
assert.ok(win.won, 'both in their exits wins');

let half = newState(L);
place(half, 'fire', exitOf('fire').x, exitOf('fire').y);
assert.ok(!hostTick(L, half, { fire: NO_INPUT, water: NO_INPUT }).won, 'one player alone does not win');

let swap = newState(L);
place(swap, 'fire', exitOf('water').x, exitOf('water').y);
place(swap, 'water', exitOf('fire').x, exitOf('fire').y);
assert.ok(!hostTick(L, swap, { fire: NO_INPUT, water: NO_INPUT }).won, 'each character needs its own exit');

// --- netcode ----------------------------------------------------------------
// Guest prediction must track the host closely, or soft reconciliation would
// need replacing with rollback.
let H = newState(L), G = newState(L);
const script = (i: number) => I(i % 90 < 50 ? 'rj' : i % 90 < 70 ? 'l' : '');
for (let i = 0; i < 400; i++) {
  H = hostTick(L, H, { fire: script(i), water: NO_INPUT });
  guestTick(L, G, 'fire', script(i));
  if (i % SNAP_EVERY === 0) reconcile(G, structuredClone(H), 'fire'); // snapshot cadence
}
const drift = Math.hypot(G.fire.x - H.fire.x, G.fire.y - H.fire.y);
assert.ok(drift < 4, `guest tracks host within 4px (drift ${drift.toFixed(2)}px)`);

let H2 = newState(L), G2 = newState(L);
place(H2, 'fire', GOO + 1, STAND);
H2 = hostTick(L, H2, { fire: NO_INPUT, water: NO_INPUT });
reconcile(G2, structuredClone(H2), 'fire');
assert.equal(G2.deaths, H2.deaths, 'guest sees the death');
assert.equal(G2.fire.x, H2.fire.x, 'guest hard-resyncs to the respawn instead of drifting');

let A = newState(L), B = newState(L);
for (let i = 0; i < 400; i++) {
  A = hostTick(L, A, { fire: script(i), water: script(i + 7) });
  B = hostTick(L, B, { fire: script(i), water: script(i + 7) });
}
assert.deepEqual(A, B, 'simulation is deterministic');

console.log('all checks passed');
