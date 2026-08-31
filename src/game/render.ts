import type { Char, Level, State } from './engine.ts';
import { TILE, BW, BH, gemEnts, doorOpen, liftRect } from './engine.ts';

/** Design system §02. The only place colour is decided. */
export const P = {
  // Fire — Dani. Core is Dani's identity colour and the only orange on a button.
  fireGlow: '#FFE0B2', fireEmber: '#FFB43D', fireCore: '#FF6B2C', fireDeep: '#C2331A',
  fireTop: '#FF8A3D', fireName: '#FFC98F',
  // Water — Glei. Same four roles mirrored; Spray leans cyan on purpose.
  waterMist: '#CDEEFF', waterSpray: '#6BE3E8', waterCore: '#2CB4FF', waterDeep: '#1A5CC2',
  waterTop: '#48C6FF', waterName: '#A5DCFF',
  // Goo — deliberately unlovely, outside both ramps.
  gooRim: '#B9C755', gooCore: '#8D9A3C', gooDeep: '#4A5220',
  // Neutral UI
  void: '#0B0E11', base: '#14181C', panel: '#212A33', edge: '#3A444F', muted: '#8E9AA6', text: '#E6EBF0',
  // Scenery
  rock: '#2A323C', rockRim: '#39434F', metal: '#55636F', metalRim: '#79879A',
  lever: '#4D5A68', leverArm: '#8E9AA6', door: '#24303C',
  // Status
  gem: '#FFD65C', gemFacet: '#FFEAA0', connected: '#4ED88A', reconnecting: '#FFB43D', dropped: '#FF5A5A',
} as const;

const TAU = Math.PI * 2;
export const tint = (c: Char) => (c === 'fire' ? P.fireCore : P.waterCore);
export const nameOf = (c: Char) => (c === 'fire' ? 'Dani' : 'Glei');

// --- shape coding (§03) -----------------------------------------------------
// Colour is never the only signal: each element owns a silhouette. Strip all
// colour from the screen and the level must still be solvable.
export type Shape = 'triangle' | 'circle' | 'hex';
export const SHAPE: Record<string, Shape> = { L: 'triangle', W: 'circle', G: 'hex' };
export const shapeOf = (c: Char): Shape => (c === 'fire' ? 'triangle' : 'circle');

/** Draws one silhouette centred at (x,y), sized to fit a box of `s`. */
export function shape(c: CanvasRenderingContext2D, kind: Shape, x: number, y: number, s: number, fill: string) {
  const r = s / 2;
  c.beginPath();
  if (kind === 'triangle') { c.moveTo(x, y - r); c.lineTo(x + r * 0.95, y + r * 0.8); c.lineTo(x - r * 0.95, y + r * 0.8); c.closePath(); }
  else if (kind === 'circle') c.arc(x, y, r * 0.9, 0, TAU);
  else { for (let i = 0; i < 6; i++) { const a = -Math.PI / 2 + (i * TAU) / 6; const px = x + Math.cos(a) * r, py = y + Math.sin(a) * r; i ? c.lineTo(px, py) : c.moveTo(px, py); } c.closePath(); }
  c.fillStyle = fill; c.fill();
}

/** Hazard badge: 26px box, 14px glyph. Smaller and the hexagon reads as a circle. */
function badge(c: CanvasRenderingContext2D, kind: Shape, x: number, y: number, stroke: string, fill: string) {
  c.fillStyle = 'rgba(11,14,17,.82)';
  c.strokeStyle = stroke; c.lineWidth = 1.5;
  c.beginPath(); c.roundRect(x - 13, y - 13, 26, 26, 6); c.fill(); c.stroke();
  shape(c, kind, x, y, 14, fill);
}

// --- motion (§07) -----------------------------------------------------------
// Boolean sim state, smoothed here for presentation only. The simulation never
// sees these; they exist so a lever visibly throws instead of teleporting.
const anim = new Map<string, number>();
let lastT = 0;
function ease(id: string, on: boolean, upMs: number, downMs: number, dt: number) {
  const cur = anim.get(id) ?? (on ? 1 : 0);
  const rate = dt * 1000 / (on ? upMs : downMs);
  const next = Math.max(0, Math.min(1, cur + (on ? rate : -rate)));
  anim.set(id, next);
  return next;
}
const easeOut = (p: number) => 1 - (1 - p) ** 3;
/** 15% overshoot, per the lever spec. */
const overshoot = (p: number) => (p >= 1 ? 1 : easeOut(p) * 1.15 - 0.15 * easeOut(p) ** 3);
/** Goo: one viscous bulge every 5s. */
const gooBulge = (t: number) => { const u = t % 5; return u > 1 ? 0 : Math.sin(u * Math.PI) ** 2; };

// --- character art ----------------------------------------------------------
const imgs: Partial<Record<Char, HTMLImageElement>> = {};
function sprite(c: Char) {
  if (typeof Image === 'undefined') return null;
  if (!imgs[c]) { const i = new Image(); i.src = c === 'fire' ? '/dani.png' : '/glei.png'; imgs[c] = i; }
  const i = imgs[c]!;
  return i.complete && i.naturalWidth ? i : null;
}

// --- hazards ----------------------------------------------------------------
type Run = { k: string; x0: number; x1: number; y: number };
const runCache = new WeakMap<Level, Run[]>();
/** Contiguous hazard tiles, so surface patterns and motion run across a whole pool. */
function hazardRuns(lv: Level): Run[] {
  const hit = runCache.get(lv);
  if (hit) return hit;
  const out: Run[] = [];
  lv.tiles.forEach((row, y) => {
    let i = 0;
    while (i < row.length) {
      const k = row[i];
      if (!SHAPE[k]) { i++; continue; }
      let j = i;
      while (j + 1 < row.length && row[j + 1] === k) j++;
      out.push({ k, x0: i, x1: j, y });
      i = j + 1;
    }
  });
  runCache.set(lv, out);
  return out;
}

function hazard(c: CanvasRenderingContext2D, r: Run, t: number) {
  const x = r.x0 * TILE, w = (r.x1 - r.x0 + 1) * TILE, y = r.y * TILE, h = TILE;
  // Water breathes on a slow 0.4Hz sine; goo bulges; lava sits flat.
  const surf = r.k === 'W' ? Math.sin(t * 0.4 * TAU) * 2 : r.k === 'G' ? -gooBulge(t) * 6 : 0;
  const top = y + 4 + surf;

  const [hi, lo, rim] =
    r.k === 'L' ? [P.fireTop, P.fireDeep, P.fireEmber] :
    r.k === 'W' ? [P.waterTop, P.waterDeep, P.waterSpray] : [P.gooCore, P.gooDeep, P.gooRim];

  const g = c.createLinearGradient(0, top, 0, y + h);
  g.addColorStop(0, hi); g.addColorStop(1, lo);
  c.save();
  c.beginPath(); c.rect(x, top, w, y + h - top); c.clip();
  c.fillStyle = g; c.fillRect(x, top, w, y + h - top);

  // Surface pattern — the second signal after silhouette.
  c.strokeStyle = 'rgba(255,255,255,.26)';
  if (r.k === 'L') {              // 45° hatch, scrolling up at 14px/s
    c.lineWidth = 4; c.strokeStyle = 'rgba(255,255,255,.28)';
    const off = (t * 14) % 11;
    for (let i = -h; i < w + h; i += 11) {
      c.beginPath(); c.moveTo(x + i + off, y + h); c.lineTo(x + i + off + h, top); c.stroke();
    }
  } else if (r.k === 'W') {       // vertical bars drifting sideways at 8px/s
    c.lineWidth = 6;
    const off = (t * 8) % 16;
    for (let i = 0; i < w + 16; i += 16) { c.beginPath(); c.moveTo(x + i + off, top); c.lineTo(x + i + off, y + h); c.stroke(); }
  } else {                        // static stipple
    c.fillStyle = 'rgba(255,255,255,.32)';
    for (let py = top + 5; py < y + h; py += 10)
      for (let px = x + 6; px < x + w; px += 10) { c.beginPath(); c.arc(px, py, 1.5, 0, TAU); c.fill(); }
  }
  c.restore();

  // Rim light. Lava flickers ~10Hz, kept low-amplitude on purpose (see README).
  const flick = r.k === 'L' ? 0.85 + 0.15 * Math.sin(t * 10 * TAU) : 1;
  c.globalAlpha = flick; c.fillStyle = rim; c.fillRect(x, top, w, 3); c.globalAlpha = 1;
}

// --- the level --------------------------------------------------------------
export function draw(
  c: CanvasRenderingContext2D, lv: Level, st: State, t: number,
  me: Char | null, ghost: Record<Char, boolean>, shapes: boolean,
) {
  const dt = Math.max(0, Math.min(0.1, t - lastT)); lastT = t;
  const W = lv.width * TILE, H = lv.height * TILE;

  const sky = c.createRadialGradient(W / 2, H * 0.08, 0, W / 2, H * 0.08, W * 0.75);
  sky.addColorStop(0, '#1E2632'); sky.addColorStop(0.55, '#12171D'); sky.addColorStop(1, P.void);
  c.fillStyle = sky; c.fillRect(0, 0, W, H);
  c.fillStyle = 'rgba(255,255,255,.022)';
  for (let x = 0; x < W; x += TILE) c.fillRect(x, 0, 1, H);
  for (let y = 0; y < H; y += TILE) c.fillRect(0, y, W, 1);

  // Solids: flat fill plus one rim light. That 4px rim is the whole art signature.
  for (let ty = 0; ty < lv.height; ty++)
    for (let tx = 0; tx < lv.width; tx++) {
      if (lv.tiles[ty][tx] !== '#') continue;
      const x = tx * TILE, y = ty * TILE;
      c.fillStyle = P.rock; c.fillRect(x, y, TILE, TILE);
      if (lv.tiles[ty - 1]?.[tx] !== '#') { c.fillStyle = P.rockRim; c.fillRect(x, y, TILE, 4); }
    }

  for (const r of hazardRuns(lv)) hazard(c, r, t);
  if (shapes)
    for (const r of hazardRuns(lv)) {
      const mid = (r.x0 + (r.x1 - r.x0 + 1) / 2) * TILE;
      const col = r.k === 'L' ? P.fireCore : r.k === 'W' ? P.waterCore : P.gooRim;
      badge(c, SHAPE[r.k], mid, r.y * TILE - 20, col, col);
    }

  for (const e of lv.entities) {
    if (e.type === 'lift') {
      // A visible rail, so the cause of the motion is legible.
      const a = liftRect(e, 0), b = liftRect(e, 1);
      c.strokeStyle = P.rockRim; c.lineWidth = 2; c.setLineDash([6, 6]);
      c.beginPath(); c.moveTo(a.x + a.w / 2, a.y + TILE / 2); c.lineTo(b.x + b.w / 2, b.y + TILE / 2); c.stroke();
      c.setLineDash([]);
      const r = liftRect(e, st.lifts[e.id] ?? 0);
      c.fillStyle = P.metal; c.beginPath(); c.roundRect(r.x, r.y + 4, r.w, r.h - 6, 3); c.fill();
      c.fillStyle = P.metalRim; c.fillRect(r.x + 2, r.y + 4, r.w - 4, 4);
    }

    if (e.type === 'door') {                       // the gated barrier
      const p = ease(`d${e.id}`, doorOpen(st, e), 400, 400, dt);
      const x = e.x * TILE, y = e.y * TILE, h = e.h * TILE;
      const lift = easeOut(p) * (h - 6);
      c.fillStyle = P.metal;
      c.fillRect(x + 3, y + lift, TILE - 6, h - lift);
      c.fillStyle = 'rgba(0,0,0,.32)';
      for (let i = y + lift + 6; i < y + h; i += 9) c.fillRect(x + 3, i, TILE - 6, 3);
      c.fillStyle = P.metalRim; c.fillRect(x + 3, y + lift, TILE - 6, 3);
    }

    if (e.type === 'plate') {                      // down 3px in 60ms, up over 180ms
      const p = ease(`p${e.id}`, !!st.sw[e.id], 60, 180, dt);
      const x = e.x * TILE, y = e.y * TILE + TILE - 9 + p * 3;
      c.fillStyle = P.lever; c.beginPath(); c.roundRect(x + 5, y, TILE - 10, 6, 2); c.fill();
      c.fillStyle = st.sw[e.id] ? P.waterCore : P.edge; c.fillRect(x + 5, y, TILE - 10, 2.5);
    }

    if (e.type === 'lever') {                      // 48° in 120ms with 15% overshoot
      const p = ease(`l${e.id}`, !!st.sw[e.id], 120, 120, dt);
      const a = (-24 + overshoot(p) * 48) * Math.PI / 180;
      const x = e.x * TILE + TILE / 2, y = e.y * TILE + TILE;
      c.fillStyle = P.lever; c.beginPath(); c.roundRect(x - 8, y - 8, 16, 7, 2); c.fill();
      c.save(); c.translate(x, y - 6); c.rotate(a);
      c.strokeStyle = P.leverArm; c.lineWidth = 4; c.lineCap = 'round';
      c.beginPath(); c.moveTo(0, 0); c.lineTo(0, -20); c.stroke();
      c.fillStyle = P.fireCore; c.beginPath(); c.arc(0, -22, 5, 0, TAU); c.fill();
      c.restore();
    }

    if (e.type === 'exit') {                       // door, tinted per character
      const hue = tint(e.char);
      const x = e.x * TILE, y = e.y * TILE, w = TILE - 8, h = TILE + 10;
      c.save();
      if (st.atExit[e.char]) { c.shadowColor = hue; c.shadowBlur = 18; }
      c.beginPath();
      c.moveTo(x + 4, y + h); c.lineTo(x + 4, y + 13);
      c.quadraticCurveTo(x + TILE / 2, y - 3, x + 4 + w, y + 13); c.lineTo(x + 4 + w, y + h);
      c.closePath();
      c.fillStyle = P.door; c.fill();
      c.strokeStyle = hue; c.lineWidth = 2; c.stroke();
      c.restore();
      if (shapes) shape(c, shapeOf(e.char), x + TILE / 2, y + 17, 11, hue);
    }
  }

  gemEnts(lv).forEach((e, i) => {
    if (st.gems[i]) return;
    const bob = Math.sin(t * (TAU / 2.4) + i) * 2.5;           // 2.4s loop
    const sh = 0.55 + 0.45 * (0.5 + 0.5 * Math.sin(t * (TAU / 2) + i * 0.8)); // 2s shimmer
    const x = e.x * TILE + TILE / 2, y = e.y * TILE + TILE / 2 + bob;
    c.save(); c.globalAlpha = sh; c.shadowColor = P.gem; c.shadowBlur = 12;
    c.beginPath(); c.moveTo(x, y - 9); c.lineTo(x + 7, y); c.lineTo(x, y + 9); c.lineTo(x - 7, y); c.closePath();
    c.fillStyle = P.gem; c.fill();
    c.beginPath(); c.moveTo(x, y - 9); c.lineTo(x + 3, y); c.lineTo(x, y + 9); c.lineTo(x - 3, y); c.closePath();
    c.fillStyle = P.gemFacet; c.fill();
    c.restore();
  });

  for (const ch of ['water', 'fire'] as Char[]) character(c, st, ch, t, ghost[ch], shapes, me === ch);
}

function character(c: CanvasRenderingContext2D, st: State, ch: Char, t: number, ghosted: boolean, shapes: boolean, mine: boolean) {
  const b = st[ch], hue = tint(ch);
  const cx = b.x + BW / 2, feet = b.y + BH;

  c.save();
  // A frozen partner is information; a partner teleporting into lava is a betrayal.
  if (ghosted) c.globalAlpha = 0.45;

  if (mine) {
    c.strokeStyle = 'rgba(255,255,255,.45)'; c.lineWidth = 1.5;
    c.beginPath(); c.ellipse(cx, feet + 3, 13, 4, 0, 0, TAU); c.stroke();
  }

  const img = sprite(ch);
  const h = 44;
  c.shadowColor = hue; c.shadowBlur = ghosted ? 0 : 10;
  if (img) {
    const w = h * (img.naturalWidth / img.naturalHeight);
    c.drawImage(img, cx - w / 2, feet - h, w, h);
  } else {
    c.fillStyle = hue;
    c.beginPath(); c.roundRect(b.x, b.y, BW, BH, 7); c.fill();
  }
  c.shadowBlur = 0;

  // Your shape rides above your head, so you always know which pool is yours.
  if (shapes) shape(c, shapeOf(ch), cx, feet - h - 9, 12, hue);
  c.restore();
}
