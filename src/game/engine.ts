// Pure, framework-free simulation. No DOM, no React, no network.
// Fixed timestep so host and guest run bit-identical physics from identical inputs.

export const TILE = 32;
export const DT = 1 / 60;
export const SNAP_EVERY = 2; // host ticks between snapshots -> 30Hz
export const BW = 20; // body width
export const BH = 28; // body height

// Tuned so a full jump clears 4 tiles (128px) but never 5 (160px), and a running
// jump covers ~5 tiles horizontally. The level geometry depends on both numbers.
const GRAVITY = 1800;
const MAXFALL = 1100;
const RUN = 200;
const ACCEL = 1800;
const AIR_ACCEL = 1100;
const FRICTION = 2200;
const AIR_DRAG = 400;
const JUMP = 720;
const JUMP_CUT = 0.4; // release early -> upward speed clamped to this fraction
const COYOTE = 0.1; // grace after walking off a ledge
const BUFFER = 0.12; // grace for pressing jump before landing

export type Char = 'fire' | 'water';
export const CHARS: Char[] = ['fire', 'water'];
export type Input = { l: boolean; r: boolean; j: boolean };
export const NO_INPUT: Input = { l: false, r: false, j: false };

export type Rect = { x: number; y: number; w: number; h: number };

export type Ent =
  | { type: 'spawn'; char: Char; x: number; y: number }
  | { type: 'exit'; char: Char; x: number; y: number }
  | { type: 'gem'; char: Char | 'any'; x: number; y: number }
  | { type: 'lever'; id: string; x: number; y: number }
  | { type: 'plate'; id: string; x: number; y: number; both?: boolean }
  | { type: 'door'; id: string; x: number; y: number; h: number; openedBy: string[] }
  | { type: 'lift'; id: string; x: number; y: number; w: number; dx: number; dy: number; speed: number; activeWhen: string[] };

export type Level = {
  name: string;
  width: number;
  height: number;
  tiles: string[];
  entities: Ent[];
};

export type Body = {
  x: number; y: number; vx: number; vy: number;
  ground: boolean; face: number;
  coyote: number; buf: number; held: boolean;
  lever: string | null; // lever currently overlapped, so touching toggles once
};

export type State = {
  tick: number; t: number; deaths: number; won: boolean;
  paused: Char | null; // who pressed it — the pause screen names them
  fire: Body; water: Body;
  gems: boolean[];               // parallel to gemEnts(level)
  sw: Record<string, boolean>;   // levers and plates share one namespace
  lifts: Record<string, number>; // 0..1 progress along dx/dy
  atExit: Record<Char, boolean>;
};

// --- geometry ---------------------------------------------------------------

const overlap = (a: Rect, b: Rect) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

export const bodyRect = (b: Body): Rect => ({ x: b.x, y: b.y, w: BW, h: BH });
const tileRect = (e: { x: number; y: number }): Rect => ({ x: e.x * TILE, y: e.y * TILE, w: TILE, h: TILE });

export const tileAt = (lv: Level, tx: number, ty: number) =>
  ty < 0 ? '.' : (lv.tiles[ty]?.[tx] ?? '#'); // off-map is solid, above-map is open

const KILLS: Record<string, Char[]> = { L: ['water'], W: ['fire'], G: ['fire', 'water'] };

export const gemEnts = (lv: Level) => lv.entities.filter(e => e.type === 'gem') as Extract<Ent, { type: 'gem' }>[];
const find = <T extends Ent['type']>(lv: Level, t: T, p: (e: any) => boolean) =>
  lv.entities.find(e => e.type === t && p(e)) as Extract<Ent, { type: T }> | undefined;

export const liftRect = (e: Extract<Ent, { type: 'lift' }>, p: number): Rect => ({
  x: (e.x + e.dx * p) * TILE, y: (e.y + e.dy * p) * TILE, w: e.w * TILE, h: TILE,
});

export const doorOpen = (st: State, e: Extract<Ent, { type: 'door' }>) => e.openedBy.some(id => st.sw[id]);

/** Every solid that isn't a tile: closed doors and lifts. */
export function movers(lv: Level, st: State): Rect[] {
  const out: Rect[] = [];
  for (const e of lv.entities) {
    if (e.type === 'door' && !doorOpen(st, e)) out.push({ x: e.x * TILE, y: e.y * TILE, w: TILE, h: e.h * TILE });
    if (e.type === 'lift') out.push(liftRect(e, st.lifts[e.id] ?? 0));
  }
  return out;
}

// --- state ------------------------------------------------------------------

function spawnBody(lv: Level, c: Char): Body {
  const s = find(lv, 'spawn', e => e.char === c)!;
  return {
    x: s.x * TILE + (TILE - BW) / 2, y: (s.y + 1) * TILE - BH,
    vx: 0, vy: 0, ground: false, face: 1, coyote: 0, buf: 0, held: false, lever: null,
  };
}

export function newState(lv: Level, deaths = 0): State {
  const sw: Record<string, boolean> = {};
  const lifts: Record<string, number> = {};
  for (const e of lv.entities) {
    if (e.type === 'lever' || e.type === 'plate') sw[e.id] = false;
    if (e.type === 'lift') lifts[e.id] = 0;
  }
  return {
    tick: 0, t: 0, deaths, won: false, paused: null,
    fire: spawnBody(lv, 'fire'), water: spawnBody(lv, 'water'),
    gems: gemEnts(lv).map(() => false),
    sw, lifts, atExit: { fire: false, water: false },
  };
}

// --- simulation -------------------------------------------------------------

const approach = (v: number, target: number, step: number) =>
  v < target ? Math.min(target, v + step) : Math.max(target, v - step);

const ridesOn = (b: Body, r: Rect) =>
  Math.abs(b.y + BH - r.y) < 4 && b.x + BW > r.x && b.x < r.x + r.w;

/**
 * Advances every lift and carries any body standing on one.
 * `riders` is explicit because the guest only owns its own body.
 */
export function stepLifts(lv: Level, st: State, riders: Body[]) {
  for (const e of lv.entities) {
    if (e.type !== 'lift') continue;
    const p0 = st.lifts[e.id] ?? 0;
    const active = e.activeWhen.some(id => st.sw[id]);
    const p = Math.max(0, Math.min(1, p0 + (active ? 1 : -1) * DT / e.speed));
    if (p === p0) continue;
    st.lifts[e.id] = p;
    const r0 = liftRect(e, p0), r1 = liftRect(e, p);
    for (const b of riders) if (ridesOn(b, r0)) { b.x += r1.x - r0.x; b.y += r1.y - r0.y; }
  }
}

function resolve(lv: Level, st: State, b: Body, axis: 'x' | 'y') {
  const hit = (r: Rect) => {
    if (!overlap(bodyRect(b), r)) return;
    if (axis === 'x') {
      const left = r.x - BW - b.x, right = r.x + r.w - b.x;
      // vx===0 happens when a lift or closing door pushes you into geometry:
      // eject along whichever side is nearer instead of embedding.
      b.x += b.vx > 0 ? left : b.vx < 0 ? right : Math.abs(left) < Math.abs(right) ? left : right;
      b.vx = 0;
    } else {
      const up = r.y - BH - b.y, down = r.y + r.h - b.y;
      if (b.vy > 0 || (b.vy === 0 && Math.abs(up) < Math.abs(down))) { b.y += up; b.ground = true; }
      else b.y += down;
      b.vy = 0;
    }
  };
  const x0 = Math.floor(b.x / TILE), x1 = Math.floor((b.x + BW - 0.001) / TILE);
  const y0 = Math.floor(b.y / TILE), y1 = Math.floor((b.y + BH - 0.001) / TILE);
  for (let ty = y0; ty <= y1; ty++)
    for (let tx = x0; tx <= x1; tx++)
      if (tileAt(lv, tx, ty) === '#') hit({ x: tx * TILE, y: ty * TILE, w: TILE, h: TILE });
  for (const r of movers(lv, st)) hit(r);
}

/** One body, one tick. Both host and guest run this identically. */
export function stepBody(lv: Level, st: State, c: Char, inp: Input) {
  const b = st[c];
  const dir = (inp.r ? 1 : 0) - (inp.l ? 1 : 0);
  if (dir) { b.vx = approach(b.vx, dir * RUN, (b.ground ? ACCEL : AIR_ACCEL) * DT); b.face = dir; }
  else b.vx = approach(b.vx, 0, (b.ground ? FRICTION : AIR_DRAG) * DT);

  b.coyote = b.ground ? COYOTE : Math.max(0, b.coyote - DT);
  b.buf = inp.j && !b.held ? BUFFER : Math.max(0, b.buf - DT);
  b.held = inp.j;
  if (b.buf > 0 && b.coyote > 0) { b.vy = -JUMP; b.buf = 0; b.coyote = 0; b.ground = false; }
  if (!inp.j && b.vy < -JUMP * JUMP_CUT) b.vy = -JUMP * JUMP_CUT;

  b.vy = Math.min(MAXFALL, b.vy + GRAVITY * DT);
  b.x += b.vx * DT; resolve(lv, st, b, 'x');
  b.y += b.vy * DT; b.ground = false; resolve(lv, st, b, 'y');
}

/** Hazard hitbox is inset so grazing a lava edge doesn't kill. */
function inHazard(lv: Level, b: Body, c: Char) {
  const r = { x: b.x + 6, y: b.y + 6, w: BW - 12, h: BH - 12 };
  for (let ty = Math.floor(r.y / TILE); ty <= Math.floor((r.y + r.h - 0.001) / TILE); ty++)
    for (let tx = Math.floor(r.x / TILE); tx <= Math.floor((r.x + r.w - 0.001) / TILE); tx++)
      if (KILLS[tileAt(lv, tx, ty)]?.includes(c)) return true;
  return false;
}

/** Levers, plates, gems, hazards, exits. Host only — the guest takes these from snapshots. */
export function stepTriggers(lv: Level, st: State): 'ok' | 'die' {
  const gems = gemEnts(lv);
  for (const e of lv.entities) {
    if (e.type === 'plate') {
      const n = CHARS.filter(c => overlap(bodyRect(st[c]), tileRect(e))).length;
      st.sw[e.id] = e.both ? n === 2 : n > 0;
    }
  }
  for (const c of CHARS) {
    const b = st[c];
    const l = find(lv, 'lever', e => overlap(bodyRect(b), tileRect(e)));
    const id = l?.id ?? null;
    if (id && id !== b.lever) st.sw[id] = !st.sw[id];
    b.lever = id;
  }
  gems.forEach((e, i) => {
    if (st.gems[i]) return;
    for (const c of CHARS)
      if ((e.char === 'any' || e.char === c) && overlap(bodyRect(st[c]), tileRect(e))) st.gems[i] = true;
  });
  for (const c of CHARS) if (inHazard(lv, st[c], c)) return 'die';
  for (const c of CHARS) {
    const e = find(lv, 'exit', x => x.char === c)!;
    st.atExit[c] = overlap(bodyRect(st[c]), tileRect(e));
  }
  // Not latched: you can step back out of an exit, so nobody can soft-lock the level.
  if (st.atExit.fire && st.atExit.water) st.won = true;
  return 'ok';
}

/**
 * Authoritative tick. Returns a fresh state on death (level restarts, attempts persist).
 * `ghosted` means a player's updates have stopped: a death while the connection is
 * gone is the network's fault, so it restarts the level without costing an attempt.
 */
export function hostTick(lv: Level, st: State, inputs: Record<Char, Input>, ghosted = false): State {
  if (st.won || st.paused) return st;
  st.tick++; st.t += DT;
  stepLifts(lv, st, [st.fire, st.water]);
  for (const c of CHARS) stepBody(lv, st, c, inputs[c]);
  if (stepTriggers(lv, st) !== 'die') return st;
  return newState(lv, ghosted ? st.deaths : st.deaths + 1);
}

/** Guest tick: predicts only its own body. World state arrives via snapshots. */
export function guestTick(lv: Level, st: State, me: Char, inp: Input) {
  if (st.won || st.paused) return;
  st.tick++; st.t += DT;
  stepLifts(lv, st, [st[me]]);
  stepBody(lv, st, me, inp);
}

/**
 * Fold an authoritative snapshot into the guest's predicted state.
 * ponytail: soft position correction, not rollback netcode. Ceiling is visible
 * rubber-banding above ~150ms RTT; upgrade to input-replay rollback if that bites.
 */
export function reconcile(st: State, snap: State, me: Char) {
  const them: Char = me === 'fire' ? 'water' : 'fire';
  const hard = snap.deaths !== st.deaths || snap.tick < st.tick - 30;

  st.tick = snap.tick; st.t = snap.t; st.deaths = snap.deaths; st.won = snap.won;
  st.paused = snap.paused;
  st.gems = snap.gems; st.sw = snap.sw; st.lifts = snap.lifts; st.atExit = snap.atExit;

  // Remote body is purely presentational here, so ease it in rather than snapping.
  const o = st[them], s = snap[them];
  Object.assign(o, s, { x: o.x + (s.x - o.x) * 0.35, y: o.y + (s.y - o.y) * 0.35 });

  const mine = st[me], sm = snap[me];
  if (hard || Math.hypot(mine.x - sm.x, mine.y - sm.y) > 24) Object.assign(mine, sm);
  else { mine.x += (sm.x - mine.x) * 0.15; mine.y += (sm.y - mine.y) * 0.15; mine.ground = sm.ground; }
}
