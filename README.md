# Mystery Online Web (MOWEB)

A browser client for **Mystery Online**, the IRC-based visual-novel chatroom
([Moe-Team/MysteryOnline](https://github.com/Moe-Team/MysteryOnline)). It speaks the
desktop client's wire protocol (v1.3.4), so browser users and desktop users can share
the same IRC channel and see each other correctly.

Stack: TypeScript, Vite, plain DOM/CSS (no UI framework), Web Audio. Tests use Vitest.

## What you need

- **Node.js 18 or newer** (developed and checked on Node 22) and npm
- A modern desktop browser

Nothing else. No Python and no IRC server install: a tiny local IRC server ships in `scripts/`.

## Quick start (local, offline)

```bash
git clone https://github.com/VenomSpyder4000/MOWEB.git
cd MOWEB
npm install
npm run dev:local
```

`dev:local` starts three things at once and prints their logs with a tag each:

| Tag | What | Address |
|---|---|---|
| `[irc]` | Tiny local IRC server | `127.0.0.1:6667` |
| `[gateway]` | WebSocket to IRC bridge | `ws://127.0.0.1:8090` |
| `[vite]` | The web client | `http://127.0.0.1:5173` |

Then:

1. Open **http://127.0.0.1:5173** in two browser tabs (or two different browsers).
2. In each tab enter a different username (2 to 16 characters; letters, digits, `_`, `-`).
3. Click **Log in**. Both tabs join `##mysteryonlinetest` on the local server.
4. Type in one tab; the message appears on the stage in both. Press Enter on an empty
   input to change your sprite without speaking.

Stop everything with `Ctrl+C`.

The defaults already match the local stack (gateway `ws://127.0.0.1:8090`, channel
`##mysteryonlinetest`), so no configuration is needed.

## Running the pieces separately

```bash
npm run dev-irc     # local IRC server only (PORT=6667 by default)
npm run gateway     # WebSocket gateway only (see below for env vars)
npm run dev         # web client only (Vite on 127.0.0.1:5173)
```

## Connecting to a real IRC server

Browsers can't open raw TCP sockets, so a real IRC network needs a WebSocket gateway
in front of it. This repo includes a minimal one.

```bash
# plain TCP (the desktop client's default network)
IRC_HOST=irc.swiftirc.net IRC_PORT=6666 npm run gateway

# TLS
IRC_HOST=irc.example.net IRC_PORT=6697 IRC_TLS=1 npm run gateway
```

Gateway environment variables: `GATEWAY_PORT` (8090), `GATEWAY_BIND` (127.0.0.1),
`IRC_HOST`, `IRC_PORT`, `IRC_TLS` (`1` or `true`), `ALLOWED_HOSTS` (comma list).
A client can also pick the target per connection:
`ws://127.0.0.1:8090/?host=irc.swiftirc.net&port=6666&tls=0`.

In the app, open **Choose server** on the login screen to set the WebSocket URL,
channel and channel password.

> **Security:** the gateway is a general-purpose TCP proxy. Keep it bound to
> `127.0.0.1` for local use. If you ever expose it publicly, set `ALLOWED_HOSTS`
> and add authentication first.

If your IRC network offers IRC over WebSocket natively, skip the gateway and point
the client at that URL (the client negotiates the `text.ircv3.net` subprotocol and
falls back to a plain WebSocket).

## Using it

| Action | How |
|---|---|
| Speak | Type, press Enter (250 characters max) |
| Change sprite without speaking | Pick an icon, then press Enter on an empty input |
| Pick character | Context menu (right-click) or the login screen, or Alt+P |
| Inventory / refresh | Alt+I / Alt+R (browsers reserve Ctrl+P, Ctrl+R) |
| OOC chat | Right panel, OOC tab. Start with `;` for location-only chat |
| Greentext | Start a message with `>` |

Slash commands: `/roll 2d6+3`, `/roll 4dF`, `/clear`, `/color red 'text'`, `/refresh`,
`/choice @user "Question?" "Yes;No"`, `/move <Location>`, `/subloc <name>`,
`/random char|subloc|music`, `/help`.

## Other scripts

```bash
npm test            # run the unit tests once
npm run test:watch  # re-run tests on change
npm run test:e2e    # two-tab Playwright test (starts dev:local automatically)
npm run build       # typecheck (tsc) then production build into dist/
npm run preview     # serve the production build locally
npm run assets -- --source <path>   # regenerate public/assets from a MysteryOnline checkout
```

The end-to-end test needs Playwright's Chromium build once:

```bash
npx playwright install chromium
```

## Assets

The client loads characters, locations, sounds and images from `public/assets/`,
described by `public/assets/manifest.json`. The repo currently ships only what the
upstream project does: characters **RedHerring** and **Narrator**, the **Hakuryou**
location, and the general sounds.

To add more content, drop community characters/locations into a MysteryOnline-style
folder and run:

```bash
npm run assets -- --source ../path-to-your-MysteryOnline-folder
```

(`--source` defaults to `../mo-ref` or the `MO_ASSETS` environment variable; `--out`
defaults to `public/assets`.) Only use art you are allowed to redistribute: the
upstream code is GPL-3.0 but the community art belongs to its creators.

## Project layout

```
src/protocol/   wire format: types, parse, serialize, escape, dice (pure, unit-tested)
src/net/irc.ts  IRC over WebSocket: join, NAMES, PART/KICK/NICK, reconnect with backoff
src/core/       assets (manifest, atlases), audio (Web Audio), settings (localStorage)
src/app.ts      application state, message queue, commands, inventory, PMs, choices
src/ui.ts       all DOM/UI: login, stage, panels, modals
src/styles.css  styling
scripts/        build-assets, dev-irc, gateway, dev-stack
tests/          Vitest tests (protocol layer)
public/assets/  characters, locations, sounds, manifest.json
```

## Troubleshooting

- **"Not connected to IRC" or stuck on connecting:** the gateway isn't running or the
  WebSocket URL in **Choose server** is wrong. `npm run dev:local` starts it for you.
- **Fatal error "Build the asset folder first":** `public/assets/manifest.json` is
  missing or stale. Run `npm run assets -- --source <MysteryOnline checkout>`.
- **Port already in use:** something else holds 5173, 6667 or 8090. Stop it, or run the
  pieces separately with different ports (`PORT`, `GATEWAY_PORT`).
- **No sound:** browsers block audio until you interact with the page. Logging in counts;
  if it still fails, click anywhere and send a message.
- **Two tabs show the same username:** the second one is renamed with a trailing `_`
  by the nick-in-use handling. Use different names to avoid confusion.

## License

GPL-3.0-or-later (see `package.json`). Derived from the protocol and behavior of
[MysteryOnline](https://github.com/Moe-Team/MysteryOnline) by Moe-Team; credit them if you
redistribute.
