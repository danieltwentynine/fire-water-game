'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Char } from './engine.ts';

export type Conn = {
  status: 'idle' | 'connecting' | 'in' | 'lost' | 'error';
  code: string | null; role: Char | null; peer: boolean; error: string | null;
};
const IDLE: Conn = { status: 'idle', code: null, role: null, peer: false, error: null };

/** Owns the socket, the room identity, and reconnecting. Knows nothing about the game. */
export function useRoom(onMsg: (m: any) => void) {
  const [conn, setConn] = useState<Conn>(IDLE);
  const ws = useRef<WebSocket | null>(null);
  const want = useRef<{ code?: string; role?: Char } | null>(null); // replayed on reconnect
  const alive = useRef(true);
  const cb = useRef(onMsg);
  cb.current = onMsg;

  const open = useCallback(() => {
    const s = new WebSocket(`${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/ws`);
    ws.current = s;
    s.onopen = () => s.send(JSON.stringify(want.current?.code ? { t: 'join', ...want.current } : { t: 'create' }));
    s.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'joined') {
        want.current = { code: m.code, role: m.role }; // so a drop reclaims this seat
        return setConn({ status: 'in', code: m.code, role: m.role, peer: m.peer, error: null });
      }
      if (m.t === 'peer') return setConn(p => ({ ...p, peer: m.on }));
      if (m.t === 'error') { want.current = null; setConn({ ...IDLE, status: 'error', error: m.why }); return s.close(); }
      cb.current(m);
    };
    s.onclose = () => {
      if (!alive.current) return;
      setConn(p => (p.status === 'error' ? p : { ...p, status: p.code ? 'lost' : 'idle', peer: false }));
      if (want.current) setTimeout(() => alive.current && open(), 1000);
    };
  }, []);

  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; ws.current?.close(); };
  }, []);

  return {
    conn,
    create: useCallback(() => { want.current = null; setConn({ ...IDLE, status: 'connecting' }); open(); }, [open]),
    join: useCallback((code: string) => {
      want.current = { code: code.toUpperCase().trim() };
      setConn({ ...IDLE, status: 'connecting' }); open();
    }, [open]),
    send: useCallback((m: any) => { if (ws.current?.readyState === 1) ws.current.send(JSON.stringify(m)); }, []),
  };
}
