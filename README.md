# Mystery Online Web (MOWEB)

**Live site: <http://mystery.lyricaltokarev.com/>**

A browser client for **Mystery Online**, the IRC-based visual-novel chatroom
([Moe-Team/MysteryOnline](https://github.com/Moe-Team/MysteryOnline)). It speaks the
desktop client's wire protocol (v1.3.4), so browser users and desktop users can share
the same IRC channel and see each other correctly.

Stack: TypeScript, Vite, plain DOM/CSS (no UI framework), Web Audio. Tests use Vitest.

## What you need

- **Node.js 16.16.0 or newer** and npm. The toolchain is pinned to Vite 4,
  Vitest 0.34 and Playwright 1.44 so the oldest supported release is Node 16.16.0
  (see `.nvmrc`); newer Node releases work too.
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
3. Click **Log in**. Both tabs join `#mysterychannel` on the local server.
4. Type in one tab; the message appears on the stage in both. Press Enter on an empty
   input to change your sprite without speaking.

Stop everything with `Ctrl+C`.

On `localhost` the defaults match the local stack (gateway `ws://127.0.0.1:8090`,
channel `#mysterychannel`), so no configuration is needed. Hosted builds default to
the public gateway `ws://lyricaltokarev.com:8090` and the original MO channel
`#mysterychannel`.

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
| Edit your framing | Settings → Display → **Edit my character position…** |
| OOC chat | Right panel, OOC tab. Start with `;` for location-only chat |
| Greentext | Start a message with `>` |

Slash commands: `/roll 2d6+3`, `/roll 4dF`, `/clear`, `/color red 'text'`, `/refresh`,
`/choice @user "Question?" "Yes;No"`, `/move <Location>`, `/subloc <name>`,
`/random char|subloc|music`, `/help`.

### Character framing

Edit mode lets you drag your own sprite, resize it from a corner, and rotate it from
the top handle. Mouse, pen and touch all work; the keyboard also supports arrows,
`+`/`-`, `[`/`]`, Enter to apply and Esc to cancel. Framing is saved per character in
localStorage and applies to every sprite of that character.

The setting is shared with other MOWEB users through `<channel>-web` (for example
`#mysterychannel-web`), a companion IRC channel that desktop MO and older web builds
never join. They keep seeing the normal placement and no extra chat text. The two
Display checkboxes control sharing your framing and showing other players' framing.

## Other scripts

```bash
npm test            # run the unit tests once
npm run test:watch  # re-run tests on change
npm run test:e2e    # full Playwright suite (starts dev:local automatically)
npm run build       # typecheck then app build; character packs stay in public/assets
npm run check:hosting # verify the dist character link, manifest and readable JSON
npm run preview     # serve dist/ plus the shared character folder
npm run serve       # same server, for static hosting (--host/--port/--characters)
```

The end-to-end test needs Playwright's Chromium build once:

```bash
npx playwright install chromium
```

## Assets

The client loads characters, locations, sounds, music metadata and images from
`public/assets/`. The dev and preview servers scan that folder and generate
`manifest.json` plus character metadata on demand; `public/assets/manifest.json` is kept
as a static fallback for plain static hosting. The build also writes a missing or stale
`character.json` next to each character pack, so a plain static server can load it
without the live scanner. The repo ships characters **RedHerring** and **Narrator**, the
**Hakuryou** location, the general sounds, and the original MO `musiclist.txt`.

Only those two characters are redistributed in this repository. Additional character
folders are ignored by git; keep them local or host them separately, and do not commit
community character art without permission.

Assets are served by the web server and fetched on demand; visitors do not install or
download a character pack. Startup fetches the manifest, the small login avatar, and
metadata for the fallback characters. Character metadata and atlas sheets are requested
when a character is selected, and only the sheet needed for the current sprite or icon
page is fetched.

To add more content, copy character and location folders directly into
`public/assets/characters/` and `public/assets/locations/`. Character folders need a
`settings.ini` plus their atlases (or an existing `character.json`); location folders
need image files. The dev and preview servers pick them up without an asset-build step:
use `/refresh` in the client (Alt+R by default) or reload the page. A plain static host
sees the manifest and `character.json` files written at build time; rerun `npm run build`
after adding folders, or use `npm run dev`, `npm run preview`, or `npm run serve` for a
live scanner.

Only use art you are allowed to redistribute: the upstream code is GPL-3.0 but the
community art belongs to its creators.

The public repository only ships Narrator and RedHerring. Locally added packs can stay
in `public/assets/characters/`; that folder is ignored by git except those two, so local
art cannot be committed by accident. Add or remove folders while `npm run dev` or
`npm run preview` is running, then use `/refresh` (Alt+R) or reload. The build leaves
those packs in place, and the preview server serves them from the same folder. You can
also host them elsewhere and use the asset-base setting below.

## Hosting

### One character folder for dev and static hosting

`public/assets/characters/` is the only character source. Set
`MOWEB_CHARACTERS_DIR` (absolute, or relative to the repository root) to keep the
packs on another drive; `npm run serve -- --characters /mnt/characters` does the
same for the preview/static server.

`npm run dev` serves the source directly and scans the folders on disk, so new
characters and locations appear after `/refresh` (Alt+R) without restarting the
server. `npm run build`:

- writes a missing or stale `character.json` next to each pack (same generator as
  the live server; disable with `MOWEB_WRITE_CHARACTER_JSON=0`);
- copies the small non-character assets (manifest, locations, sounds, music lists);
- creates `dist/assets/characters` as a **relative symlink/junction** to the source
  folder, so no pack is copied; and
- runs `npm run check:hosting` logic automatically and prints the result.

This keeps `dist/` small even when the collection is many gigabytes; there is
deliberately no build mode that copies character packs into `dist/`.

```bash
npm run build
npm run check:hosting   # link, manifest, RedHerring JSON and dist size
npm run preview
```

Any static server pointed at `dist/` can now load characters without extra
configuration **if it follows symlinks**: nginx, Caddy, `python3 -m http.server`,
`npx serve` and this project's server do. Apache needs `Options +FollowSymLinks`.
If the filesystem cannot create links (FAT/exFAT, some Docker mounts), the build
still succeeds and prints three alternatives: run `npm run serve`, add a web-server
alias for `/assets/characters/`, or set `MOWEB_CHARACTERS_DIR` to a filesystem that
supports symlinks.

Ready-to-use examples are in [`deploy/`](deploy/): nginx, Apache, Caddy and a
systemd unit for `npm run serve`. A compact nginx alternative is:

```nginx
root /path/to/moweb/dist;
location /assets/characters/ {
    # Normally no alias is needed: dist/assets/characters is the link.
    alias /path/to/moweb/public/assets/characters/;
}
```

> **Warning:** tools that follow links when copying will copy the whole character
> collection. Do not use `cp -rL`, `rsync -L`, `scp -r` or zip tools that dereference
> links. Use `rsync -a` (keeps the link) and copy the characters separately, or serve
> from the machine that has `public/`.

On a static host, adding or removing character folders requires `npm run build`
again so the manifest and `character.json` files are refreshed. `npm run serve`
rescans live instead. Dedicated examples: [`deploy/nginx.conf`](deploy/nginx.conf),
[`deploy/apache.conf`](deploy/apache.conf), [`deploy/Caddyfile`](deploy/Caddyfile).

To move assets to object storage or a CDN instead, point the client at the directory
that contains `manifest.json`:

```bash
# Build-time
VITE_ASSET_BASE_URL=https://cdn.example.com/mo/assets/ npm run build
```

```html
<!-- Runtime override in index.html -->
<meta name="mo-asset-base" content="https://cdn.example.com/mo/assets/" />
```

`window.__MO_ASSET_BASE__ = "https://cdn.example.com/mo/assets/"` also works if set
before `src/main.ts` loads. A trailing slash is optional. The asset host must allow
cross-origin `fetch` for `manifest.json` and `character.json` files (for example,
`Access-Control-Allow-Origin: *`). Use long cache lifetimes for atlas sheets, avatars
and audio, and revalidate the small JSON files when asset packs change.

## Project layout

```
src/protocol/   wire format: types, parse, serialize, escape, dice (pure, unit-tested)
src/net/irc.ts  IRC over WebSocket: join, NAMES, PART/KICK/NICK, reconnect with backoff
src/core/       assets (manifest, atlases), audio (Web Audio), settings (localStorage)
src/app.ts      application state, message queue, commands, inventory, PMs, choices
src/ui.ts       all DOM/UI: login, stage, panels, modals
src/styles.css  styling
scripts/        asset-index, paths, hosting/check-hosting, dev-irc, gateway, dev-stack, serve
deploy/         nginx, Apache, Caddy and systemd hosting examples
tests/          Vitest unit tests + e2e/ Playwright suite
public/assets/  characters (shared by dev and preview), locations, sounds, manifest.json
dist/           generated app; assets/characters is a link, never a copy
```

## Troubleshooting

- **"Not connected to IRC" or stuck on connecting:** the gateway isn't running or the
  WebSocket URL in **Choose server** is wrong. `npm run dev:local` starts it for you.
- **`Could not load character … (404 for /assets/characters/…/character.json)`:** open
  that exact URL in the browser. On a build served from `dist/`, the web server must
  follow `dist/assets/characters` (Apache: `Options +FollowSymLinks`) or add an alias
  for `/assets/characters/`; see [Hosting](#hosting). Locally, make sure the asset server
  is running (`npm run dev` or `npm run preview`) and the pack is under
  `public/assets/characters/` or `MOWEB_CHARACTERS_DIR`.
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
