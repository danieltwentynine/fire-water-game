// Two real clients against the running relay: lobby, roles, relay, catch-up, reconnect.
import assert from 'node:assert';

const URL = process.env.URL ?? 'ws://localhost:3000/ws'; // needs `npm run dev` running
const open = () => new Promise(r => { const s = new WebSocket(URL); s.onopen = () => r(s); });
const next = s => new Promise(r => s.addEventListener('message', e => r(JSON.parse(e.data)), { once: true }));
const say = (s, m) => s.send(JSON.stringify(m));

// --- create + join ---------------------------------------------------------
const host = await open();
say(host, { t: 'create' });
const a = await next(host);
assert.equal(a.t, 'joined'); assert.equal(a.role, 'fire'); assert.equal(a.peer, false);
assert.match(a.code, /^[A-Z2-9]{4}$/, 'shareable 4-char code');

const guest = await open();
say(guest, { t: 'join', code: a.code.toLowerCase() }); // case-insensitive
const [b, peerUp] = await Promise.all([next(guest), next(host)]);
assert.equal(b.role, 'water'); assert.equal(b.peer, true);
assert.deepEqual(peerUp, { t: 'peer', on: true }, 'host told the guest arrived');

// --- relay both directions -------------------------------------------------
say(host, { t: 'snap', s: { tick: 42, marker: 'from-host' } });
assert.equal((await next(guest)).s.marker, 'from-host');
say(guest, { t: 'in', i: { l: false, r: true, j: false } });
assert.equal((await next(host)).i.r, true);

// --- a third player is refused --------------------------------------------
const third = await open();
say(third, { t: 'join', code: a.code });
assert.equal((await next(third)).t, 'error', 'room capped at two');
third.close();
const nope = await open();
say(nope, { t: 'join', code: 'ZZZZ' });
assert.match((await next(nope)).why, /No room/);
nope.close();

// --- guest drops and reclaims its seat, and is caught up mid-level ---------
guest.close();
assert.deepEqual(await next(host), { t: 'peer', on: false }, 'host told the guest left');
const back = await open();
say(back, { t: 'join', code: a.code, role: 'water' });
const rejoined = await next(back);
assert.equal(rejoined.role, 'water', 'reclaimed the same character');
const caughtUp = await next(back);
assert.equal(caughtUp.s.tick, 42, 'resumed from the last snapshot, not from scratch');

// --- host drops and gets its own state handed back ------------------------
host.close();
await next(back); // peer off
const newHost = await open();
say(newHost, { t: 'join', code: a.code, role: 'fire' });
assert.equal((await next(newHost)).role, 'fire', 'host reclaimed its seat');
assert.equal((await next(newHost)).s.tick, 42, 'host recovers the level it dropped out of');

back.close(); newHost.close();
console.log('relay checks passed');
