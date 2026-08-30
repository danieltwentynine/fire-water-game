# Fire & Water

A two-player co-op puzzle platformer for **remote** play — each player sits at their
own computer and controls one character.

```bash
npm install
npm run dev          # http://localhost:3000  (Next.js + the room relay, one process)
```

One player clicks **Start a room** and shares the 4-letter code (or the invite link).
Move with `←`/`→` or `A`/`D`, jump with `↑`/`W`/`Space`, `R` restarts. Both players
use the same keys — they're on different keyboards.

## Networking: WebSocket relay + host authority

The transport was the smaller half of this decision; the bigger half is **who owns
the physics**.

- **Player 1's browser runs the only simulation.** Player 2 sends inputs and receives
  20Hz state snapshots, predicting its own character locally so its own movement has
  zero input lag, then easing toward the authoritative position.
- **Transport is a ~60-line `ws` relay** that routes by room code and never parses the
  game. Two hops instead of one costs ~20–50ms, which is invisible here.

**Why not WebRTC, as originally planned:** peer-to-peer still needs a signaling server,
*plus* STUN, *plus* a TURN relay for the ~10–15% of player pairs behind symmetric NAT
or CGNAT. "P2P avoids a server" is false — it's strictly more infrastructure than the
one relay, for latency this game can't feel. If you later want the extra hop back,
`useRoom.ts` is the only file that changes.

**Shared physics objects are not a sync hazard here** — that was the reason to pick
host authority. When both characters crowd a pressure plate there is no disagreement
to resolve, because the guest never computes plate state at all; it reads it from
snapshots. The cost is latency, not correctness: the guest sees its own plate press
about half a round-trip late, so the lift starts moving a beat after you step on.

**Known ceiling:** the host is a browser tab. If that player backgrounds their tab,
`requestAnimationFrame` throttles and the level stalls for both players until they
return. Moving the simulation server-side is the fix if that turns out to matter.

## Levels

`src/game/level1.json` — a character grid plus entity placements. Adding a level
means adding a JSON file; no game logic knows anything about level 1.

```
"tiles": ["####...", ...]     # '#' solid  '.' empty  'L' lava  'W' water  'G' goo
"entities": [ spawn | exit | gem | lever | plate | door | lift ]
```

Hazards are asymmetric: lava kills water, water kills fire, goo kills both. Gems are
tagged `fire` / `water` / `any`, so a gem sitting in the lava is fire's alone.

Geometry has to respect the jump envelope: a jump clears **4 tiles up, never 5**, and
about 5 tiles across at a run. Two rules follow, both enforced by `npm run check`:
nothing may overhang a spot where a jump is mandatory (you'd bonk your head mid-arc),
and hazards need enough clear ground between them that climbing out of one doesn't
drop you into the next.

## Checks

```bash
npm run check       # the simulation and the level: physics, hazards, puzzle, netcode
npm run check:net   # the relay, with two live clients (needs `npm run dev` running)
```

`check` covers the jump envelope, each hazard against each character, every mandatory
jump in the level, the door gate, the lift and both plates, gem gating, the win
condition, guest-vs-host prediction drift, and determinism. Positions are derived from
the level file, so editing the level re-tests it rather than invalidating the numbers.

## What's in this build

Everything in the MVP: one level, both characters spawning and moving in sync, a
switch-and-door puzzle, and a level-complete screen. Beyond it, because each was cheap
once the simulation existed: all three hazards, pressure plates, a plate-driven lift
(the actual co-op puzzle — one player holds a plate while the other rides across),
gems, and disconnect/reconnect that resumes the level in progress rather than
restarting it.

Not built, as agreed: level editor, leaderboards, sound, more levels, touch controls.

## Files

| | |
|---|---|
| `src/game/engine.ts` | the whole simulation — pure, no DOM, no React, no network |
| `src/game/render.ts` | canvas drawing; all colours in one `P` object |
| `src/game/useRoom.ts` | socket, room identity, reconnect. Knows nothing about the game |
| `src/game/Game.tsx` | the loop, input, and lobby UI |
| `server.mjs` | Next.js + the relay on one port |
