import type { Char, Level, State } from './engine.ts';
import { TILE, BW, BH, gemEnts, doorOpen, liftRect } from './engine.ts';

// ponytail: single palette object. Reskinning to the Dani & Glei design system
// is an edit here plus globals.css, not a change to any drawing code.
export const P = {
  sky0: '#141a2b', sky1: '#0b0e18',
  rock: '#28324d', rockTop: '#3c4a71', rockLine: '#1b2237',
  lava: '#ff5b2e', lavaLo: '#8f1d05',
  water: '#3aa0ff', waterLo: '#134a86',
  goo: '#7ddc4a', gooLo: '#2f6b1c',
  metal: '#8494b5', metalLo: '#4a5570',
  fire: '#ff7a45', fireLo: '#c0350d', fireGem: '#ff4d6d',
  aqua: '#54c8f5', aquaLo: '#1668a8', waterGem: '#4dd2ff',
  anyGem: '#ffe27a',
  brass: '#c9a227', off: '#5d6b8a',
} as const;

const rr = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath(); c.roundRect(x, y, w, h, r);
};

function liquid(c: CanvasRenderingContext2D, x: number, y: number, hi: string, lo: string, t: number) {
  const g = c.createLinearGradient(0, y, 0, y + TILE);
  g.addColorStop(0, hi); g.addColorStop(1, lo);
  c.fillStyle = g;
  c.beginPath();
  c.moveTo(x, y + 5);
  for (let i = 0; i <= TILE; i += 4) c.lineTo(x + i, y + 5 + Math.sin(t * 3 + (x + i) * 0.09) * 2.5);
  c.lineTo(x + TILE, y + TILE); c.lineTo(x, y + TILE); c.closePath(); c.fill();
}

function diamond(c: CanvasRenderingContext2D, x: number, y: number, r: number, fill: string) {
  c.save(); c.translate(x, y); c.rotate(Math.PI / 4);
  c.fillStyle = fill; rr(c, -r, -r, r * 2, r * 2, 2); c.fill();
  c.fillStyle = 'rgba(255,255,255,.55)'; rr(c, -r, -r, r * 0.8, r * 0.8, 1); c.fill();
  c.restore();
}

function character(c: CanvasRenderingContext2D, b: State['fire'], kind: Char, t: number) {
  const hi = kind === 'fire' ? P.fire : P.aqua;
  const lo = kind === 'fire' ? P.fireLo : P.aquaLo;
  const squash = b.ground ? 1 + Math.sin(t * 12) * (Math.abs(b.vx) > 20 ? 0.03 : 0) : 1;
  const h = BH * squash, y = b.y + (BH - h);

  c.save();
  c.shadowColor = hi; c.shadowBlur = 14;
  const g = c.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, hi); g.addColorStop(1, lo);
  c.fillStyle = g; rr(c, b.x, y, BW, h, 7); c.fill();
  c.restore();

  // crest: a flame lick or a droplet
  c.fillStyle = hi;
  c.beginPath();
  if (kind === 'fire') {
    const w = Math.sin(t * 9) * 1.5;
    c.moveTo(b.x + 6, y); c.quadraticCurveTo(b.x + 10 + w, y - 11, b.x + 15, y); c.closePath();
  } else {
    c.arc(b.x + BW / 2, y - 4, 3.5, 0, Math.PI * 2);
  }
  c.fill();

  c.fillStyle = '#fff';
  const ex = b.x + BW / 2 + b.face * 2.5;
  c.beginPath(); c.arc(ex - 3.5, y + 9, 3, 0, Math.PI * 2); c.arc(ex + 3.5, y + 9, 3, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#14203a';
  c.beginPath(); c.arc(ex - 3.5 + b.face, y + 9.5, 1.4, 0, Math.PI * 2); c.arc(ex + 3.5 + b.face, y + 9.5, 1.4, 0, Math.PI * 2); c.fill();
}

export function draw(c: CanvasRenderingContext2D, lv: Level, st: State, t: number, me: Char | null) {
  const W = lv.width * TILE, H = lv.height * TILE;

  const bg = c.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, P.sky0); bg.addColorStop(1, P.sky1);
  c.fillStyle = bg; c.fillRect(0, 0, W, H);

  for (let ty = 0; ty < lv.height; ty++) {
    for (let tx = 0; tx < lv.width; tx++) {
      const x = tx * TILE, y = ty * TILE;
      switch (lv.tiles[ty][tx]) {
        case '#':
          c.fillStyle = P.rock; c.fillRect(x, y, TILE, TILE);
          if (lv.tiles[ty - 1]?.[tx] !== '#') { c.fillStyle = P.rockTop; c.fillRect(x, y, TILE, 4); }
          c.strokeStyle = P.rockLine; c.lineWidth = 1; c.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
          break;
        case 'L': liquid(c, x, y, P.lava, P.lavaLo, t); break;
        case 'W': liquid(c, x, y, P.water, P.waterLo, t); break;
        case 'G': liquid(c, x, y, P.goo, P.gooLo, t * 0.35); break;
      }
    }
  }

  for (const e of lv.entities) {
    if (e.type === 'lift') {
      const r = liftRect(e, st.lifts[e.id] ?? 0);
      c.fillStyle = P.metal; rr(c, r.x, r.y + 4, r.w, r.h - 8, 4); c.fill();
      c.fillStyle = P.brass; c.fillRect(r.x + 4, r.y + 6, r.w - 8, 3);
    }
    if (e.type === 'door') {
      const open = doorOpen(st, e);
      const h = e.h * TILE, x = e.x * TILE, y = e.y * TILE;
      c.save(); c.globalAlpha = open ? 0.18 : 1;
      c.fillStyle = open ? P.off : P.brass;
      const lift = open ? h - 8 : 0;
      c.fillRect(x + 3, y + lift, TILE - 6, h - lift);
      c.fillStyle = 'rgba(0,0,0,.35)';
      for (let i = y + lift + 6; i < y + h; i += 10) c.fillRect(x + 3, i, TILE - 6, 3);
      c.restore();
    }
    if (e.type === 'plate') {
      const on = st.sw[e.id];
      const y = e.y * TILE + TILE - (on ? 4 : 8);
      c.fillStyle = on ? P.brass : P.off;
      rr(c, e.x * TILE + 4, y, TILE - 8, on ? 4 : 8, 2); c.fill();
    }
    if (e.type === 'lever') {
      const on = st.sw[e.id];
      const x = e.x * TILE + TILE / 2, y = e.y * TILE + TILE;
      c.strokeStyle = P.off; c.lineWidth = 3;
      c.beginPath(); c.moveTo(x - 7, y - 3); c.lineTo(x + 7, y - 3); c.stroke();
      c.strokeStyle = on ? P.brass : P.off; c.lineWidth = 4;
      c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x + (on ? 8 : -8), y - 18); c.stroke();
      c.fillStyle = on ? P.brass : P.off;
      c.beginPath(); c.arc(x + (on ? 8 : -8), y - 18, 4, 0, Math.PI * 2); c.fill();
    }
    if (e.type === 'exit') {
      const hi = e.char === 'fire' ? P.fire : P.aqua;
      const x = e.x * TILE, y = e.y * TILE;
      const ready = st.atExit[e.char];
      c.save(); c.globalAlpha = ready ? 1 : 0.75;
      c.shadowColor = hi; c.shadowBlur = ready ? 22 : 8;
      c.strokeStyle = hi; c.lineWidth = 3;
      c.beginPath(); c.moveTo(x + 5, y + TILE); c.lineTo(x + 5, y + 9);
      c.quadraticCurveTo(x + TILE / 2, y - 3, x + TILE - 5, y + 9); c.lineTo(x + TILE - 5, y + TILE);
      c.stroke(); c.restore();
    }
  }

  gemEnts(lv).forEach((e, i) => {
    if (st.gems[i]) return;
    const bob = Math.sin(t * 2.5 + i) * 2.5;
    const fill = e.char === 'fire' ? P.fireGem : e.char === 'water' ? P.waterGem : P.anyGem;
    c.save(); c.shadowColor = fill; c.shadowBlur = 12;
    diamond(c, e.x * TILE + TILE / 2, e.y * TILE + TILE / 2 + bob, 7, fill);
    c.restore();
  });

  character(c, st.water, 'water', t);
  character(c, st.fire, 'fire', t);

  if (me) { // a soft ring so you never lose track of which one is yours
    const b = st[me];
    c.strokeStyle = 'rgba(255,255,255,.5)'; c.lineWidth = 1.5;
    c.beginPath(); c.ellipse(b.x + BW / 2, b.y + BH + 3, 12, 4, 0, 0, Math.PI * 2); c.stroke();
  }
}
