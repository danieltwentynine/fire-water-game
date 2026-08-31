// Next.js + the room relay on one port. The relay is a dumb pipe: it routes by
// room and remembers the last snapshot, and never parses the game itself.
import { createServer } from 'node:http';
import next from 'next';
import { WebSocketServer } from 'ws';

const dev = process.env.NODE_ENV !== 'production';
const port = Number(process.env.PORT ?? 3000);
const app = next({ dev });
const handle = app.getRequestHandler();
await app.prepare();

const rooms = new Map(); // code -> { fire, water, snap, reaper }
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I/O/0/1 to read aloud
// §09: never lose progress to a dropout. The level is held for 90s in the UI;
// the room itself outlives that so they can rejoin with the same code later.
const ROOM_TTL = 15 * 60_000;

const other = r => (r === 'fire' ? 'water' : 'fire');
const send = (ws, m) => ws?.readyState === 1 && ws.send(JSON.stringify(m));

function newCode() {
  let c;
  do { c = Array.from({ length: 4 }, () => ALPHABET[(Math.random() * ALPHABET.length) | 0]).join(''); }
  while (rooms.has(c));
  return c;
}

const server = createServer(handle);
const wss = new WebSocketServer({ noServer: true });
// Route upgrades by hand: taking every upgrade would swallow Next's hot reload.
const nextUpgrade = app.getUpgradeHandler();
server.on('upgrade', (req, socket, head) => {
  if (new URL(req.url, 'http://x').pathname === '/ws') wss.handleUpgrade(req, socket, head, ws => wss.emit('connection', ws, req));
  else nextUpgrade(req, socket, head);
});
server.listen(port, () => console.log(`ready on http://localhost:${port}`));

wss.on('connection', ws => {
  ws.on('message', buf => {
    let m; try { m = JSON.parse(buf); } catch { return; }

    if (m.t === 'create') {
      const code = newCode();
      rooms.set(code, { fire: ws, water: null, snap: null, reaper: null });
      ws.room = code; ws.role = 'fire';
      return send(ws, { t: 'joined', code, role: 'fire', peer: false });
    }

    if (m.t === 'join') {
      const code = String(m.code ?? '').toUpperCase().trim();
      const r = rooms.get(code);
      if (!r) return send(ws, { t: 'error', why: 'No room with that code.' });
      // A reconnecting player asks for the seat it held; otherwise take what's free.
      const role = m.role && !r[m.role] ? m.role : !r.fire ? 'fire' : !r.water ? 'water' : null;
      if (!role) return send(ws, { t: 'error', why: 'That room already has two players.' });
      clearTimeout(r.reaper);
      r[role] = ws; ws.room = code; ws.role = role;
      send(ws, { t: 'joined', code, role, peer: !!r[other(role)] });
      // Catch the newcomer up mid-level. If the *host* reconnects it adopts this
      // as its state, which is how a host drop recovers without losing progress.
      if (r.snap) send(ws, r.snap);
      return send(r[other(role)], { t: 'peer', on: true });
    }

    const r = rooms.get(ws.room);
    if (!r || r[ws.role] !== ws) return;
    if (m.t === 'snap') r.snap = m;
    send(r[other(ws.role)], m);
  });

  ws.on('close', () => {
    const r = rooms.get(ws.room);
    if (!r || r[ws.role] !== ws) return;
    r[ws.role] = null;
    send(r[other(ws.role)], { t: 'peer', on: false });
    if (!r.fire && !r.water) r.reaper = setTimeout(() => rooms.delete(ws.room), ROOM_TTL);
  });
});
