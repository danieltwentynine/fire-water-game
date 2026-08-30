'use client';
import { useEffect, useRef, useState } from 'react';
import levelJson from './level1.json';
import type { Char, Input, Level, State } from './engine.ts';
import { DT, TILE, NO_INPUT, newState, hostTick, guestTick, reconcile } from './engine.ts';
import { draw } from './render.ts';
import { useRoom } from './useRoom.ts';

const LEVEL = levelJson as unknown as Level;
const SNAP_EVERY = 3;        // ticks between snapshots -> 20Hz
const INPUT_TIMEOUT = 0.5;   // s of peer silence before we assume keys released
const KEYS: Record<string, keyof Input> = {
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
  ArrowUp: 'j', KeyW: 'j', Space: 'j',
};

const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

export default function Game() {
  const cv = useRef<HTMLCanvasElement>(null);
  const st = useRef<State>(newState(LEVEL));
  const input = useRef<Input>({ ...NO_INPUT });
  const peerInput = useRef({ inp: { ...NO_INPUT }, age: 0 });
  const snap = useRef<State | null>(null);
  const role = useRef<Char | null>(null);
  const running = useRef(false);
  const [hud, setHud] = useState({ gems: 0, total: 0, deaths: 0, t: 0, won: false });
  const [codeIn, setCodeIn] = useState('');
  const [copied, setCopied] = useState(false);

  const { conn, create, join, send } = useRoom(m => {
    if (m.t === 'in') { peerInput.current = { inp: m.i, age: 0 }; return; }
    if (m.t === 'restart') { st.current = newState(LEVEL, st.current.deaths); return; }
    if (m.t === 'snap') {
      // A host only ever receives a snapshot when it has just reconnected:
      // that's the server handing back the level it dropped out of.
      if (role.current === 'fire') st.current = m.s;
      else snap.current = m.s;
    }
  });

  role.current = conn.role;
  running.current = conn.status === 'in' && conn.peer;

  useEffect(() => { setCodeIn(new URLSearchParams(location.search).get('r')?.toUpperCase() ?? ''); }, []);

  // --- the loop -------------------------------------------------------------
  useEffect(() => {
    const c = cv.current!.getContext('2d')!;
    const dpr = Math.min(2, devicePixelRatio || 1);
    cv.current!.width = LEVEL.width * TILE * dpr;
    cv.current!.height = LEVEL.height * TILE * dpr;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    let raf = 0, last = performance.now(), acc = 0;
    const frame = (now: number) => {
      raf = requestAnimationFrame(frame);
      acc = Math.min(0.25, acc + (now - last) / 1000); // cap so a background tab
      last = now;                                      // doesn't fast-forward
      const me = role.current;
      while (acc >= DT) {
        acc -= DT;
        if (!me || !running.current) continue;
        if (me === 'fire') {
          peerInput.current.age += DT;
          const them = peerInput.current.age > INPUT_TIMEOUT ? NO_INPUT : peerInput.current.inp;
          st.current = hostTick(LEVEL, st.current, { fire: input.current, water: them });
          if (st.current.tick % SNAP_EVERY === 0) send({ t: 'snap', s: st.current });
        } else {
          if (snap.current) { reconcile(st.current, snap.current, me); snap.current = null; }
          guestTick(LEVEL, st.current, me, input.current);
          send({ t: 'in', i: input.current });
        }
      }
      draw(c, LEVEL, st.current, now / 1000, me);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [send]);

  // --- input ----------------------------------------------------------------
  useEffect(() => {
    const set = (e: KeyboardEvent, v: boolean) => {
      if (e.repeat) return;
      if (e.code === 'KeyR' && v) {
        send({ t: 'restart' });
        if (role.current === 'fire') st.current = newState(LEVEL, st.current.deaths);
        return;
      }
      const k = KEYS[e.code];
      if (!k) return;
      e.preventDefault();
      input.current[k] = v;
    };
    const down = (e: KeyboardEvent) => set(e, true);
    const up = (e: KeyboardEvent) => set(e, false);
    const drop = () => { input.current = { ...NO_INPUT }; }; // don't run off on blur
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', drop);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', drop); };
  }, [send]);

  useEffect(() => {
    const id = setInterval(() => {
      const s = st.current;
      setHud({ gems: s.gems.filter(Boolean).length, total: s.gems.length, deaths: s.deaths, t: s.t, won: s.won });
    }, 100);
    return () => clearInterval(id);
  }, []);

  const link = conn.code ? `${typeof location === 'undefined' ? '' : location.origin}/?r=${conn.code}` : '';
  const overlay =
    conn.status === 'in' && hud.won ? 'won'
    : conn.status === 'in' && !conn.peer ? 'waiting'
    : conn.status === 'lost' ? 'lost'
    : conn.status === 'in' ? null
    : 'lobby';

  return (
    <main>
      <header>
        <h1>Fire <span>&amp;</span> Water</h1>
        {conn.role && <span className={`badge ${conn.role}`}>you are {conn.role}</span>}
        <div className="spacer" />
        {conn.status === 'in' && (
          <>
            <span className="stat">💎 {hud.gems}/{hud.total}</span>
            <span className="stat">☠ {hud.deaths}</span>
            <span className="stat">⏱ {mmss(hud.t)}</span>
            <span className={`dot ${conn.peer ? 'ok' : 'off'}`} title={conn.peer ? 'partner connected' : 'partner offline'} />
          </>
        )}
      </header>

      <div className="stage">
        <canvas ref={cv} />

        {overlay === 'lobby' && (
          <div className="veil">
            <div className="card">
              <h2>Play with a friend</h2>
              <p>One of you starts a room and shares the code. You each play one character from your own computer.</p>
              <button className="primary" onClick={create} disabled={conn.status === 'connecting'}>
                {conn.status === 'connecting' ? 'Connecting…' : 'Start a room'}
              </button>
              <div className="or">or</div>
              <form onSubmit={e => { e.preventDefault(); if (codeIn.trim()) join(codeIn); }}>
                <input value={codeIn} onChange={e => setCodeIn(e.target.value.toUpperCase())}
                  placeholder="CODE" maxLength={4} aria-label="Room code" spellCheck={false} />
                <button type="submit" disabled={codeIn.trim().length < 4}>Join</button>
              </form>
              {conn.error && <p className="err">{conn.error}</p>}
              <p className="keys">Move with <kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd> · jump with <kbd>↑</kbd> / <kbd>W</kbd> / <kbd>Space</kbd> · <kbd>R</kbd> restarts</p>
            </div>
          </div>
        )}

        {overlay === 'waiting' && (
          <div className="veil">
            <div className="card">
              <h2>Waiting for your partner</h2>
              <p>Send them this code — or the whole link.</p>
              <div className="code">{conn.code}</div>
              <button className="primary" onClick={() => {
                navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); });
              }}>{copied ? 'Copied' : 'Copy invite link'}</button>
              <p className="keys">The level is paused until they arrive.</p>
            </div>
          </div>
        )}

        {overlay === 'lost' && (
          <div className="veil">
            <div className="card">
              <h2>Reconnecting…</h2>
              <p>Lost the connection. Rejoining room <b>{conn.code}</b> — your progress is held for two minutes.</p>
            </div>
          </div>
        )}

        {overlay === 'won' && (
          <div className="veil">
            <div className="card win">
              <h2>Level complete</h2>
              <p>{LEVEL.name}</p>
              <div className="score">
                <div><b>{hud.gems}/{hud.total}</b><span>gems</span></div>
                <div><b>{hud.deaths}</b><span>deaths</span></div>
                <div><b>{mmss(hud.t)}</b><span>time</span></div>
              </div>
              <button className="primary" onClick={() => {
                send({ t: 'restart' });
                if (role.current === 'fire') st.current = newState(LEVEL, 0);
              }}>Play again</button>
            </div>
          </div>
        )}
      </div>
    </main>
  );
}
