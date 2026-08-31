// Two real clients against the running relay: lobby, roles, relay, catch-up, reconnect.
import assert from 'node:assert';

const URL = process.env.URL ?? 'ws://localhost:3000/ws'; // needs `npm run dev` running
// Everything is time-boxed: a relay bug should fail with a location, not hang.
const deadline = (p, what, ms = 5000) => Promise.race([
  p, new Promise((_, rej) => setTimeout(() => rej(new Error(`timed out: ${what}`)), ms)),
]);

// Messages are queued per socket. Attaching a listener only after the previous
// await resolves drops anything that arrives in the same tick — and the server
// sends `joined` and the catch-up snapshot back to back.
function open() {
  const s = new WebSocket(URL);
  const queue = [];
  let waiting = null;
  s.addEventListener('message', e => {
    const m = JSON.parse(e.data);
    if (waiting) { const w = waiting; waiting = null; w(m); } else queue.push(m);
  });
  s.take = what => deadline(new Promise(r => {
    if (queue.length) r(queue.shift()); else waiting = r;
  }), what);
  return deadline(new Promise(r => { s.onopen = () => r(s); }), 'connect');
}
const next = (s, what = 'message') => s.take(what);
const say = (s, m) => s.send(JSON.stringify(m));

// --- create + join ---------------------------------------------------------
const host = await open();
say(host, { t: 'create' });
const a = await next(host, 'host joined');
assert.equal(a.t, 'joined'); assert.equal(a.role, 'fire'); assert.equal(a.peer, false);
assert.match(a.code, /^[A-Z2-9]{4}$/, 'shareable 4-char code');

const guest = await open();
say(guest, { t: 'join', code: a.code.toLowerCase() }); // case-insensitive
const [b, peerUp] = await Promise.all([next(guest, 'guest joined'), next(host, 'host told peer arrived')]);
assert.equal(b.role, 'water'); assert.equal(b.peer, true);
assert.deepEqual(peerUp, { t: 'peer', on: true }, 'host told the guest arrived');

// --- relay both directions -------------------------------------------------
say(host, { t: 'snap', s: { tick: 42, marker: 'from-host' } });
assert.equal((await next(guest, 'host->guest relay')).s.marker, 'from-host');
say(guest, { t: 'in', i: { l: false, r: true, j: false } });
assert.equal((await next(host, 'guest->host relay')).i.r, true);

// --- a third player is refused --------------------------------------------
const third = await open();
say(third, { t: 'join', code: a.code });
assert.equal((await next(third, 'third refused')).t, 'error', 'room capped at two');
third.close();
const nope = await open();
say(nope, { t: 'join', code: 'ZZZZ' });
assert.match((await next(nope, 'bad code refused')).why, /No room/);
nope.close();

// --- guest drops and reclaims its seat, and is caught up mid-level ---------
guest.close();
assert.deepEqual(await next(host, 'host told guest left'), { t: 'peer', on: false }, 'host told the guest left');
const back = await open();
say(back, { t: 'join', code: a.code, role: 'water' });
const rejoined = await next(back, 'guest rejoin');
assert.equal(rejoined.role, 'water', 'reclaimed the same character');
const caughtUp = await next(back, 'guest catch-up snapshot');
assert.equal(caughtUp.s.tick, 42, 'resumed from the last snapshot, not from scratch');

// --- host drops and gets its own state handed back ------------------------
host.close();
await next(back, 'guest told host left'); // peer off
const newHost = await open();
say(newHost, { t: 'join', code: a.code, role: 'fire' });
assert.equal((await next(newHost, 'host rejoin')).role, 'fire', 'host reclaimed its seat');
assert.equal((await next(newHost, 'host recovery snapshot')).s.tick, 42, 'host recovers the level it dropped out of');

back.close(); newHost.close();
console.log('relay checks passed');
