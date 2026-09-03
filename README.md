# Dani & Glei

A two-player cooperative puzzle-platformer for **remote** play — one couple, two
cities, one internet connection. Dani is fire, Glei is water, and each of you sits
at your own computer.

Built to `Dani and Glei - Design System.dc.html` (Claude Design handoff bundle).

```bash
npm install
npm run dev          # http://localhost:3000  (Next.js + the room relay, one process)
```

One of you clicks **Create room** and texts over the four-letter code (or the invite
link). Both mark ready, then start. Move with `←`/`→` or `A`/`D`, jump with `↑`/`W`/
`Space`, `Esc` pauses, `R` restarts. You each use the same keys — you're on different
keyboards. On a phone or iPad, hold it sideways: on-screen controls appear for touch.

## The design system

`§` numbers below refer to sections of the handoff document.

**Colour (§02)** — both elemental ramps, the goo ramp, neutrals and status colours are
defined once in `:root` in `globals.css` and once in the `P` object in `render.ts`.
Nothing else picks a colour. Fire Core is never used for a status; it belongs to Dani.

**Shape coding (§03)** — the accessibility spine, and a functional requirement rather
than decoration. Every element owns a silhouette (fire a triangle, water a circle, goo
a hexagon), a surface pattern (45° hatch, vertical bars, stipple) and a motion. Each
character wears their shape above their head and beside their name. The rule the design
sets is *"strip all colour from the screen and the level must still be solvable"* — that
is verified, not assumed: the browser test desaturates the running game and captures it,
and all three hazards stay distinguishable by pattern and badge alone. Players can hide
the badges with the toggle under the frame; the choice persists per browser.

**Type (§04)** — Outfit at 700–800 for headings, Nunito Sans for everything else,
self-hosted through `next/font` so there's no render-blocking font request.

**Art (§06)** — flat vector, two or three tones per object, with the specified signature:
a 4px rim light on every solid. The two drawn characters are the only detailed art, and
the scenery deliberately stays flat underneath them.

**Motion (§07)** — implemented to the table: lava hatch scrolls at 14px/s, water bars
drift at 8px/s over a 0.4Hz surface sine, goo bulges once every 5s, the lever throws 48°
in 120ms with a 15% overshoot, the plate sinks 3px in 60ms and springs back over 180ms,
the door opens over 400ms ease-out, the lift runs linear along a visible rail so the cause
is legible, gems bob on 2.4s and shimmer on 2s offset per gem, and the reconnect spinner
turns once per 1.8s — never a fake progress bar. These are presentation-only smoothing in
`render.ts`; the simulation still sees plain booleans.

**Voice** — every string follows §04's rule: "Glei dropped out. Holding the level."
rather than "Peer connection lost (code 1006)".

## Networking: WebSocket relay + host authority

The transport was the smaller half of this decision; the bigger half is **who owns
the physics**.

- **Player 1's browser runs the only simulation.** Player 2 sends inputs and receives
  30Hz state snapshots, predicting its own character locally so its own movement has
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

The design's §09 rules are implemented as written: **pause is a right, not a request**
(either player, instantly, and the screen names who did it), **ghosting over
rubber-banding** (a partner whose updates stop for 250ms freezes at 45% opacity instead
of being extrapolated into lava), **never lose progress to a dropout** (the level is held
for 90 seconds, the room outlives that so the same code still works later, and a death
during a dropout does not cost an attempt), and **latency shown, not hidden** (both pings
sit permanently in the HUD, amber past 150ms and red past 400ms).

**Known ceiling:** the host is a browser tab. If that player backgrounds their tab,
`requestAnimationFrame` throttles and the level stalls for both players until they
return. Moving the simulation server-side is the fix if that turns out to matter.

## Deploying

The relay is a long-lived WebSocket process, so the app needs a host that keeps a
Node server running. Vercel's serverless functions cannot hold a socket open, so
`vercel deploy` would ship a lobby that never connects. `npm start` honours `PORT`,
which is all Railway, Render or Fly need:

```bash
npm run build && npm start                 # what the host runs; check it locally first

npm i -g @railway/cli && railway login && railway init && railway up   # Railway
fly launch --now                                                        # Fly.io (detects Node, builds, deploys)
# Render: new Web Service from the repo, build `npm ci && npm run build`, start `npm start`
```

If you want the front-end on Vercel anyway, host `server.mjs` elsewhere and point the
socket URL in `useRoom.ts` at it; that line is the only coupling.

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
restarting it. Plus the design's screens: room code, lobby with ready toggles, in-game
HUD, pause, level complete, and partner-dropped.

Not built, as agreed: level editor, leaderboards, sound, more levels.

### Deviations from the design, and why

- **The frame is 20:9, not the 16:9 the header calls for.** The level is 40×18 tiles.
  Padding it to 16:9 means five more rows of empty sky above a level whose upper third
  is already empty, which looks worse, not better. The honest fix is level design —
  more vertical content — not letterboxing. Changing it is a `level1.json` edit.
- **The lava rim flickers gently, not at full 10Hz amplitude.** §07 asks for a rim light
  flickering "around 10 Hz". High-contrast flashing in that band is a photosensitive
  seizure risk, so it is implemented at ±15% brightness. Worth a decision from you
  before it ships, given how much the rest of the document cares about accessibility.
- **The goo hexagon is pointy-topped.** §03's prose says "flat-topped", but every SVG in
  the document draws a vertex at the top. The drawings won.
- **Level select is not built.** It is one of the prototype's seven screens, but it lists
  twelve levels and this build has one.

## Files

| | |
|---|---|
| `src/game/engine.ts` | the whole simulation — pure, no DOM, no React, no network |
| `src/game/render.ts` | canvas drawing; the palette, shape coding and motion table |
| `src/app/globals.css` | design tokens and the UI component vocabulary |
| `public/dani.png`, `glei.png` | the two drawn characters, from the handoff bundle |
| `src/game/useRoom.ts` | socket, room identity, reconnect. Knows nothing about the game |
| `src/game/Game.tsx` | the loop, input, and lobby UI |
| `server.mjs` | Next.js + the relay on one port |
