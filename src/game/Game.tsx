'use client';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import Image from 'next/image';
import levelJson from './level1.json';
import type { Char, Input, Level, State } from './engine.ts';
import { DT, TILE, SNAP_EVERY, NO_INPUT, newState, hostTick, guestTick, reconcile } from './engine.ts';
import { draw, nameOf } from './render.ts';
import { useRoom } from './useRoom.ts';

const LEVEL = levelJson as unknown as Level;
const GHOST_AFTER = 0.25;  // §09: freeze and fade a partner whose updates stopped
const HOLD_SECONDS = 90;   // §09: how long a dropped partner's level is held
const PING_EVERY = 1000;
const KEYS: Record<string, keyof Input> = {
  ArrowLeft: 'l', KeyA: 'l', ArrowRight: 'r', KeyD: 'r',
  ArrowUp: 'j', KeyW: 'j', Space: 'j',
};

const other = (c: Char): Char => (c === 'fire' ? 'water' : 'fire');
const mmss = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const store = (k: string, v?: string) => {
  try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch { /* private window */ }
  return null;
};

/** Ping sits in the HUD permanently: "the game is laggy" becomes "my wifi is bad". */
function Ping({ ms }: { ms: number | null }) {
  if (ms === null) return <span className="ping">—</span>;
  return <span className={`ping ${ms > 400 ? 'bad' : ms > 150 ? 'warn' : ''}`}>{ms}ms</span>;
}

function Avatar({ c, size }: { c: Char; size: number }) {
  return <Image src={c === 'fire' ? '/dani.png' : '/glei.png'} alt={nameOf(c)} width={size} height={size}
    className="avatar" style={{ height: size, width: 'auto' }} unoptimized />;
}

/** On-screen controls for coarse pointers. Writes the same input ref the keyboard does. */
function Pad({ input, hidden }: { input: RefObject<Input>; hidden: boolean }) {
  const el = useRef<HTMLDivElement>(null);
  const held = useRef(new Map<number, keyof Input>()); // pointerId -> button under it
  const sync = () => {
    const on = new Set(held.current.values());
    for (const k of ['l', 'r', 'j'] as const) input.current[k] = on.has(k);
    el.current?.querySelectorAll<HTMLElement>('[data-k]').forEach(b => b.classList.toggle('on', on.has(b.dataset.k as keyof Input)));
  };
  // Tracked per pointer via elementFromPoint, so a thumb can slide from ◀ to ▶
  // without lifting, and holding ▶ while tapping ▲ with the other thumb works.
  const track = (e: React.PointerEvent) => {
    if (e.type === 'pointermove' && !held.current.has(e.pointerId)) return;
    const lifted = e.type === 'pointerup' || e.type === 'pointercancel';
    const k = lifted ? undefined : (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.dataset.k as keyof Input | undefined;
    if (k) held.current.set(e.pointerId, k); else held.current.delete(e.pointerId);
    sync();
  };
  // A veil over the pad mid-touch would otherwise leave a direction stuck on.
  useEffect(() => { if (hidden) { held.current.clear(); sync(); } }, [hidden]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={el} className="pad" hidden={hidden}
      onPointerDown={track} onPointerMove={track} onPointerUp={track} onPointerCancel={track}>
      <div className="dpad">
        <button data-k="l" aria-label="Left">◀</button>
        <button data-k="r" aria-label="Right">▶</button>
      </div>
      <button className="jump" data-k="j" aria-label="Jump">▲</button>
    </div>
  );
}

export default function Game() {
  const cv = useRef<HTMLCanvasElement>(null);
  const st = useRef<State>(newState(LEVEL));
  const input = useRef<Input>({ ...NO_INPUT });
  const peerInput = useRef({ inp: { ...NO_INPUT }, age: 0 });
  const snap = useRef<State | null>(null);
  const sinceSnap = useRef(0);
  const role = useRef<Char | null>(null);
  const live = useRef(false);
  const shapesRef = useRef(true);
  const peerLostAt = useRef<number | null>(null);

  const [hud, setHud] = useState({ gems: 0, total: 0, deaths: 0, t: 0, won: false, paused: null as Char | null });
  const [codeIn, setCodeIn] = useState('');
  const [copied, setCopied] = useState(false);
  const [shapes, setShapes] = useState(true);
  const [rtt, setRtt] = useState<{ mine: number | null; peer: number | null }>({ mine: null, peer: null });
  const [ready, setReady] = useState<Record<Char, boolean>>({ fire: false, water: false });
  const [started, setStarted] = useState(false);
  const [held, setHeld] = useState(HOLD_SECONDS);

  const { conn, create, join, send } = useRoom(m => {
    const me = role.current;
    switch (m.t) {
      case 'in': peerInput.current = { inp: m.i, age: 0 }; break;
      case 'snap':
        // A host only receives a snapshot when it has just reconnected: the
        // server handing back the level it dropped out of.
        if (me === 'fire') st.current = m.s; else { snap.current = m.s; sinceSnap.current = 0; }
        break;
      case 'restart': st.current = newState(LEVEL, st.current.deaths); break;
      case 'pause': st.current.paused = m.by; break;
      case 'ready': setReady(r => ({ ...r, [m.who]: m.v })); break;
      case 'start': setStarted(true); break;
      // Whoever is already in the level tells the arriving partner so, or a
      // reconnecting player lands back in the lobby mid-run.
      case 'sync':
        setStarted(v => v || m.started);
        setReady(r => ({ fire: r.fire || m.ready.fire, water: r.water || m.ready.water }));
        break;
      case 'ping': send({ t: 'pong', ts: m.ts }); setRtt(r => ({ ...r, peer: m.rtt ?? r.peer })); break;
      case 'pong': setRtt(r => ({ ...r, mine: Date.now() - m.ts })); break;
    }
  });

  role.current = conn.role;
  const me = conn.role;
  const you = me ? other(me) : null;
  live.current = conn.status === 'in' && conn.peer && started && !hud.won && !hud.paused;

  useEffect(() => {
    setCodeIn(new URLSearchParams(location.search).get('r')?.toUpperCase() ?? '');
    const s = store('dg:shapes');
    if (s === '0') { setShapes(false); shapesRef.current = false; }
  }, []);

  // Track how long the partner has been gone, for the 90s hold.
  useEffect(() => {
    if (conn.peer || !started) { peerLostAt.current = null; setHeld(HOLD_SECONDS); return; }
    peerLostAt.current = Date.now();
    const id = setInterval(() => {
      const gone = (Date.now() - (peerLostAt.current ?? Date.now())) / 1000;
      setHeld(Math.max(0, Math.round(HOLD_SECONDS - gone)));
    }, 500);
    return () => clearInterval(id);
  }, [conn.peer, started]);

  useEffect(() => {
    if (conn.status !== 'in' || !conn.peer) return;
    const id = setInterval(() => send({ t: 'ping', ts: Date.now(), rtt: rtt.mine }), PING_EVERY);
    return () => clearInterval(id);
  }, [conn.status, conn.peer, send, rtt.mine]);

  // Catch a partner up the moment they appear. Sent by both sides so it works
  // whichever of the two dropped.
  const lobbyState = useRef({ ready, started });
  lobbyState.current = { ready, started };
  useEffect(() => {
    if (!conn.peer) return;
    const { ready: r, started: s } = lobbyState.current;
    send({ t: 'sync', ready: r, started: s });
  }, [conn.peer, send]);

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
      acc = Math.min(0.25, acc + (now - last) / 1000);
      last = now;
      const mine = role.current;
      const ghost = { fire: false, water: false };
      while (acc >= DT) {
        acc -= DT;
        if (!mine || !live.current) continue;
        if (mine === 'fire') {
          peerInput.current.age += DT;
          const stale = peerInput.current.age > GHOST_AFTER;
          st.current = hostTick(LEVEL, st.current,
            { fire: input.current, water: stale ? NO_INPUT : peerInput.current.inp }, stale);
          if (st.current.tick % SNAP_EVERY === 0) send({ t: 'snap', s: st.current });
        } else {
          sinceSnap.current += DT;
          if (snap.current) { reconcile(st.current, snap.current, mine); snap.current = null; }
          guestTick(LEVEL, st.current, mine, input.current);
          send({ t: 'in', i: input.current });
        }
      }
      if (mine === 'fire') ghost.water = peerInput.current.age > GHOST_AFTER;
      if (mine === 'water') ghost.fire = sinceSnap.current > GHOST_AFTER;
      draw(c, LEVEL, st.current, now / 1000, mine, ghost, shapesRef.current);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [send]);

  // --- input ----------------------------------------------------------------
  const togglePause = useCallback(() => {
    const mine = role.current;
    if (!mine || !started) return;
    const by = st.current.paused ? null : mine;
    st.current.paused = by;
    send({ t: 'pause', by });
  }, [send, started]);

  useEffect(() => {
    const set = (e: KeyboardEvent, v: boolean) => {
      if (e.repeat || (e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (v && e.code === 'Escape') { togglePause(); return; }
      if (v && e.code === 'KeyR') {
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
    const drop = () => { input.current = { ...NO_INPUT }; };
    addEventListener('keydown', down); addEventListener('keyup', up); addEventListener('blur', drop);
    return () => { removeEventListener('keydown', down); removeEventListener('keyup', up); removeEventListener('blur', drop); };
  }, [send, togglePause]);

  useEffect(() => {
    const id = setInterval(() => {
      const s = st.current;
      setHud({ gems: s.gems.filter(Boolean).length, total: s.gems.length, deaths: s.deaths, t: s.t, won: s.won, paused: s.paused });
    }, 100);
    return () => clearInterval(id);
  }, []);

  const setShapeCoding = (v: boolean) => { setShapes(v); shapesRef.current = v; store('dg:shapes', v ? '1' : '0'); };
  const toggleReady = () => {
    if (!me) return;
    const v = !ready[me];
    setReady(r => ({ ...r, [me]: v }));
    send({ t: 'ready', who: me, v });
  };
  const startGame = () => { if (ready.fire && ready.water) { setStarted(true); send({ t: 'start' }); } };
  const restart = () => {
    send({ t: 'restart' });
    if (role.current === 'fire') st.current = newState(LEVEL, st.current.deaths);
  };

  const link = conn.code ? `${typeof location === 'undefined' ? '' : location.origin}/?r=${conn.code}` : '';
  const screen =
    conn.status === 'lost' ? 'reconnecting'
    : conn.status !== 'in' ? 'code'
    : !conn.peer && started ? 'drop'
    : !started ? 'lobby'
    : hud.won ? 'complete'
    : hud.paused ? 'pause'
    : null;

  return (
    <main>
      <div className="rotate"><b>⟳</b>Turn your phone sideways to play</div>
      <div className="stage">
        <canvas ref={cv} />

        {/* ---- in-game HUD, over the frame ---- */}
        {screen === null || screen === 'pause' || screen === 'complete' ? (
          <div className="hud">
            <div>
              <div className="label">Chapter one &middot; level 1 of 1</div>
              <div className="hud-title">{LEVEL.name}</div>
            </div>
            <div className="pills">
              {(['fire', 'water'] as Char[]).map(c => (
                <div key={c} className={`pill ${c}`}>
                  <Avatar c={c} size={26} />
                  <span className="glyph" aria-hidden>{c === 'fire' ? '▲' : '●'}</span>
                  <span className="who">{nameOf(c)}</span>
                  <Ping ms={c === me ? rtt.mine : rtt.peer} />
                </div>
              ))}
            </div>
            <div className="hud-right">
              <div className="gems">
                <i className="gem" aria-hidden />
                <span>{hud.gems} / {hud.total}</span>
              </div>
              <button className="pause-btn" onClick={togglePause} aria-label="Pause">❚❚</button>
            </div>
          </div>
        ) : null}

        {screen === null && (
          <div className="foot">Esc to pause &nbsp;&middot;&nbsp; you each need your own door</div>
        )}
        <Pad input={input} hidden={screen !== null} />

        {/* ---- room code ---- */}
        {screen === 'code' && (
          <div className="veil">
            <div className="split">
              <div>
                <div className="label">One of you starts</div>
                <h3>Open a room</h3>
                <p>We&rsquo;ll hand you a four-letter word to text over.</p>
                <button className="btn fire" onClick={create} disabled={conn.status === 'connecting'}>
                  {conn.status === 'connecting' ? 'Connecting…' : 'Create room'}
                </button>
              </div>
              <div className="rule" />
              <div>
                <div className="label">The other joins</div>
                <h3>Type the code</h3>
                <p>Four letters, any case.</p>
                <form onSubmit={e => { e.preventDefault(); if (codeIn.trim().length === 4) join(codeIn); }}>
                  <input className="code-in" value={codeIn} onChange={e => setCodeIn(e.target.value.toUpperCase())}
                    placeholder="CODE" maxLength={4} aria-label="Room code" spellCheck={false} />
                  <button className="btn water" type="submit" disabled={codeIn.trim().length !== 4}>Join</button>
                </form>
                {conn.error && <p className="err">{conn.error}</p>}
              </div>
            </div>
          </div>
        )}

        {/* ---- lobby ---- */}
        {screen === 'lobby' && (
          <div className="veil col">
            <div className="center">
              <div className="room-chip"><span className="label">Room</span><b>{conn.code}</b></div>
              <h3>{!conn.peer ? `Waiting on ${you ? nameOf(you) : 'your partner'}`
                : ready.fire && ready.water ? 'Both of you are ready'
                : `Waiting on ${nameOf(ready.fire ? 'water' : 'fire')}`}</h3>
            </div>

            <div className="slots">
              {(['fire', 'water'] as Char[]).map(c => {
                const here = c === me || conn.peer;
                return (
                  <div key={c} className={`slot ${c} ${ready[c] ? 'on' : ''}`}>
                    <div className="slot-head">
                      <div className={`slot-art ${c}`}><Avatar c={c} size={52} /></div>
                      <div>
                        <div className={`slot-name ${c}`}>{nameOf(c)}</div>
                        <div className="muted">{c === 'fire' ? 'Fire · host' : here ? 'Water · joined' : 'Water · invited'}</div>
                      </div>
                    </div>
                    <div className={`status ${here ? 'ok' : 'wait'}`}>
                      <span className="dot" aria-hidden />
                      {here ? <>Connected <Ping ms={c === me ? rtt.mine : rtt.peer} /></> : 'Not here yet'}
                    </div>
                    {c === me
                      ? <button className={`ready ${ready[c] ? `on ${c}` : ''}`} onClick={toggleReady}>{ready[c] ? 'Ready' : 'Not ready yet'}</button>
                      : <div className={`ready ghost ${ready[c] ? `on ${c}` : ''}`}>{ready[c] ? 'Ready' : 'Not ready yet'}</div>}
                  </div>
                );
              })}
            </div>

            {!conn.peer
              ? <button className="btn ghost" onClick={() => { navigator.clipboard?.writeText(link).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>
                  {copied ? 'Copied' : 'Copy invite link'}
                </button>
              : <button className="btn both" onClick={startGame} disabled={!(ready.fire && ready.water)}>Start playing</button>}
          </div>
        )}

        {/* ---- pause ---- */}
        {screen === 'pause' && (
          <div className="veil">
            <div className="card">
              <div className="label">Paused by {hud.paused ? nameOf(hud.paused) : ''}</div>
              <h3>Take your time</h3>
              <p>{you ? nameOf(hud.paused === me ? you : me!) : 'Your partner'} is waiting. Nothing moves until you&rsquo;re both back.</p>
              <div className="stack">
                <button className="btn fire" onClick={togglePause}>Resume</button>
                <button className="btn quiet" onClick={() => { restart(); togglePause(); }}>Restart level</button>
              </div>
            </div>
          </div>
        )}

        {/* ---- level complete ---- */}
        {screen === 'complete' && (
          <div className="veil win">
            <div className="center wide">
              <div className="gem-row">
                {Array.from({ length: hud.total }, (_, i) => <i key={i} className={`gem big ${i < hud.gems ? '' : 'empty'}`} />)}
              </div>
              <div className="label">Level 1 &middot; {LEVEL.name}</div>
              <h2>You two did it</h2>
              <p>{hud.deaths === 0 ? 'First try. Neither of you slipped once.' : `${hud.deaths + 1} tries. Worth it.`}</p>
              <div className="stats">
                <div><b>{mmss(hud.t)}</b><span>Time</span></div>
                <div><b className="gold">{hud.gems} / {hud.total}</b><span>Gems</span></div>
                <div><b>{hud.deaths + 1}</b><span>Attempts</span></div>
              </div>
              <button className="btn water" onClick={restart}>
                {hud.gems < hud.total ? 'Replay for the gems' : 'Play it again'}
              </button>
            </div>
          </div>
        )}

        {/* ---- partner dropped ---- */}
        {screen === 'drop' && (
          <div className="veil">
            <div className="card warn">
              <div className="spinner" aria-hidden />
              <h3>{you ? nameOf(you) : 'Your partner'} dropped out</h3>
              <p>Holding the level exactly where it is. {held > 0
                ? `${held} seconds to come back before we save and quit.`
                : 'Saved. Same code still works whenever you two are ready.'}</p>
              <div className="bar"><i style={{ width: `${(held / HOLD_SECONDS) * 100}%` }} /></div>
              <div className="muted small">Room {conn.code} &middot; this death won&rsquo;t count as an attempt</div>
            </div>
          </div>
        )}

        {/* ---- own connection lost ---- */}
        {screen === 'reconnecting' && (
          <div className="veil">
            <div className="card warn">
              <div className="spinner" aria-hidden />
              <h3>Finding our way back</h3>
              <p>Your connection dropped. Rejoining room <b>{conn.code}</b> — nothing is lost.</p>
            </div>
          </div>
        )}
      </div>

      <div className="under">
        <span>Move with <kbd>←</kbd><kbd>→</kbd> or <kbd>A</kbd><kbd>D</kbd> &middot; jump <kbd>↑</kbd> <kbd>W</kbd> <kbd>Space</kbd> &middot; <kbd>R</kbd> restarts</span>
        <label className="toggle">
          <input type="checkbox" checked={shapes} onChange={e => setShapeCoding(e.target.checked)} />
          Hazard shape badges
        </label>
      </div>
    </main>
  );
}
