# Continuing work on MOWEB (instructions for an AI assistant)

Project: **Mystery Online Web**, a TypeScript/Vite browser client for the MysteryOnline IRC
visual-novel chat. Repo: https://github.com/VenomSpyder4000/MOWEB. This file supersedes the
original build brief for day-to-day work. The brief (`MysteryOnline-Web-Build-Brief.md`) is
still the reference for protocol and behavior details; this file says where the project
stands and what to do next.

Read `README.md` first for setup. Upstream for behavior questions:
https://github.com/Moe-Team/MysteryOnline (Python/Kivy, GPL-3.0). When the brief and the
upstream code disagree, upstream code wins.

---

## 1. Status snapshot (checked 2026-12-10, `main`)

### Done since the last check (2026-12-04)
- Static hosting no longer needs a web-server alias. `npm run build` writes missing/stale
  `character.json` files next to packs, links `dist/assets/characters` to the source folder
  (relative symlink/junction, never a copy), and prints a non-fatal hosting self-check.
  `MOWEB_CHARACTERS_DIR`, `npm run serve -- --characters <dir>`, and `scripts/paths.mjs`
  give dev/build/serve one character source; `deploy/` has nginx, Apache, Caddy and systemd
  examples. The client's `Could not load character` error now includes the failing URL and
  HTTP status.

### Done since the last check (2026-11-30)
- Hygiene: duplicate README removed, `LICENSE` added, `.gitignore` hardened. `node_modules/`
  is no longer tracked; `package-lock.json` is tracked, so use `npm ci` for reproducible
  installs. Generated `public/assets` stays tracked on purpose.
- CI: `.github/workflows/ci.yml` runs `npm ci`, `tsc --noEmit`, `vitest`, `vite build`, and
  Playwright.
- E2E: 32 Playwright tests across 19 specs. One worker, isolated contexts per client, console
  errors and HTTP 4xx responses fail the run. An auto fixture closes every browser context
  before and after each test; module-level hooks were skipped for some tests and leaked live
  pages into the next test. Covers join/handshake, two-way IC, positions, golden/rainbow,
  OOC/LOOC, online list, `/roll`, choice answers, mute, SFX, nullpost/flip/dance, `/move`,
  `/subloc`, `/clear`, `/color`/greentext, PMs, inventory, settings reload,
  reconnect/re-announce, manual logout/login, PART/NICK/self-KICK, the Narrator overlay, CG
  sprites hiding the normal slots, character select/favorites (including Alt+P and touch
  long-press), the self-echo regression, remote duplicate-frame suppression, mentions,
  NSFW/spoiler censor fallbacks, direct music URLs, the bundled music tree/search (including
  the touch-friendly play button), `/refresh`, Alt+R, `/random`, live-region log semantics,
  reduced-motion text rendering, the YouTube/audio player split, modal focus
  trapping/restoration, and narrow-screen panel stacking.
- Bug fix: colored-message sounds. The protocol color is `golden` but the asset is `gold.mp3`;
  audio now resolves sound names through `manifest.json` (`AudioManager.setSoundResolver`).
- Bug fix: sprite positions. Slots are now full-stage (800x600) layers and each sprite is
  centered on 25% / 50% / 75% with `translateX(-50%)`.
- Reconnect keeps the current character, sprite, position, flip, dance and pending choices,
  clears stale presence while offline, and re-announces on rejoin. Disconnect now returns to
  the login screen and allows a fresh login.
- PART removes a user from the list and stage; NICK renames their list, stage and PM entries
  on every client; a self-KICK returns the victim to the login screen with the reason.
- Character changes reset a remote user's sprite to the new character's first sprite. Narrator
  renders in the overlay above the foreground; a CG-flagged sprite hides every normal slot.
- Character select works from the login screen and in-game; right-clicking or long-pressing
  toggles a favorite without selecting the character, and the post-long-press click is
  suppressed; favorites persist and reorder sublocations; Alt+P is login-aware.
- Asset policy: only **RedHerring** and **Narrator** are redistributed in this repository.
  Additional character folders under `public/assets/characters/` are gitignored and must be
  hosted separately; never commit community character art without permission. The asset builder
  accepts both `key = value` and Python/Kivy `key: value` INI lines.
- Asset hosting is server-side and lazy: the client loads the manifest first, then character
  metadata on selection, then only the atlas sheet needed for the current sprite/icon page.
  `VITE_ASSET_BASE_URL`, `window.__MO_ASSET_BASE__` and `<meta name="mo-asset-base">` can point
  the same client at a separate static host/CDN instead of shipping assets per user.
- Bug fix: own channel echoes are ignored. IRC servers echo a client's PRIVMSG back to it, and
  the client already enqueues its own sends with the `SELF` sender. Treating the echo as a
  remote user created a duplicate self entry with stale sprite state.
- Bug fix: remote channel messages are no longer shown twice in the browser. Socket callbacks
  are invalidated by a generation counter so an old socket left over from a reconnect cannot
  keep delivering frames alongside the new one, and identical channel frames from the same
  sender within 500 ms are dropped as proxy/history duplicates.
- Defaults match the public service: `ws://lyricaltokarev.com:8090` and `#mysterychannel`.
  A `localhost`/`127.0.0.1` page still defaults to the offline `ws://127.0.0.1:8090` stack,
  so development and the e2e suite stay isolated. LocalStorage created by the old empty-state
  defaults is migrated on hosted pages; custom server settings are left alone.
- Mentions follow the upstream rule (`@name`, or `@name ` anywhere in the message) and play the
  notification sound. NSFW/spoiler sprites fall back to RedHerring's placeholders and respect
  their toggles and the spoiler-series whitelist.
- Direct music URLs play locally and are broadcast; Stop is broadcast too. The original
  MysteryOnline `musiclist.txt` (UTF-16) ships under `public/assets/`, along with the generated
  `musiclist.json` index. The music tree renders sections/subsections, supports `[section` and
  `<subsection` searches, and plays tracks from a double-click or a labelled play button.
  `/refresh` and Alt+R reload assets, and `/random char|music|subloc` works.
- Accessibility: the chat, OOC and PM logs expose `role="log"`/`aria-live`, the toast and login
  status are live regions, `prefers-reduced-motion: reduce` renders textbox text instantly, and
  modals are labelled dialogs that trap focus and restore it on close.
- Dependencies: Vitest was upgraded from 2.x to 5.1.2, removing its bundled vulnerable Vite 5,
  esbuild and tinypool copies. `npm audit` now reports zero vulnerabilities.
- Bug fix: YouTube detection. `youtu.be`, `watch`, `embed` and `shorts` links are recognized by
  host, while ordinary audio URLs containing `watch` stay on the audio player. The iframe path
  is tested with a stubbed `YT.Player`.

### Verified working (typecheck, unit tests, build, and the e2e suite)
- `tsc --noEmit` clean; `npm test` 63/63 (protocol, audio URL detection, asset-host URL
  resolution, default/migration behavior, IRC duplicate/stale-socket delivery and the
  hosting link/materialisation/static-server regression tests); `vite build` succeeds;
  `npm run test:e2e` 44/44.
- The e2e harness ignores only Chromium's own headless AudioContext device error; real app
  console errors and 4xx responses still fail the test.
- Two tabs: login, join handshake, IC chat with typewriter, speaker name tag, sprites.
- **Positions:** with Alice on `left` and Bob on `right`, both clients draw both sprites, with
  sprite centers at 25% and 75% of the stage.
- **Colors:** `golden` and `rainbow` render correctly in the textbox and the log.
- `/roll 2d6+3` logs `Bob: rolled 2 d6 (3, 2) + 3 = 8.`
- OOC reaches the other tab; `;text` (LOOC) reaches a user in the same location; the Online
  tab lists `Alice: Red Herring · Aqua1` with PM and Mute buttons.
- `/choice "Pick one" "Yes;No"` opens a popup on the other client with options and a
  "Whisper the answer" checkbox; the asker logs "gave everyone a choice."
- No console errors and no failed or 4xx requests during the run (the earlier missing
  `gold` sound is gone).

### Implemented in code but NOT yet exercised (treat as unverified)
- Live YouTube iframe playback against the real API (the integration is covered with a stubbed
  player; hosted audio is exercised).
- Interop with a real IRC network and the desktop client; see `docs/interop.md`.
- A cross-origin CDN/object-storage asset host. URL resolution is unit-tested and same-origin
  loading is exercised, but no real CDN deployment has been exercised.

Headless runs also cannot prove sound is audible.

### Not implemented or missing
- Character **zip import** for DLC (no zip handling; the DLC modal only lists advertised
  characters).
- Remaining accessibility work: there is no visible favorite control, so favorites still depend
  on a mouse right-click or touch long-press (both are tested). The basic 375px stacked layout is
  covered by `tests/e2e/responsive.spec.ts`.
- Unit tests beyond the protocol/audio/assets/settings/IRC coverage: `app.ts`, `ui.ts` and the
  `assets.ts` loaders are covered by e2e flows but not by unit tests.
- Only RedHerring, Narrator, the Hakuryou location and the original MO music list ship; other
  characters remain external.
- Never tested against a real IRC network or the real desktop client.

### Security follow-ups
- `ass`/`ass.pub` were committed in history and removed from HEAD. Rotate them and, with the
  repository owner's approval, purge history before publishing.
- `npm audit` is clean after upgrading Vitest to 5.1.2.

## 2. Do these first

1. Run `npm ci`, `npx tsc --noEmit`, `npm test`, `npm run build`, and `npm run test:e2e`.
   A fresh machine also needs `npx playwright install chromium`.
2. Get owner approval, then rotate the leaked `ass` keys and purge them from git history.
3. Continue with the remaining unverified features in section 6, then real-client interop.

## 3. Architecture map

```
src/main.ts          boot: new App -> new UI -> app.init(ui); fatal screen if assets are missing
src/app.ts (~1530)   App: user table, "chosen vs current" state, FIFO message queue, message
                     execution, commands, PMs, choices, inventory (localStorage key
                     mysteryonline-web-inventory-v1), DLC list; talks to UI via UIHooks
src/ui.ts (~2160)    UI: all DOM. Login, stage (slots/foreground/overlay), textbox/typewriter,
                     icon grid, toolbar, tabs, OOC, online list, modals, settings, context menu
src/core/assets.ts   configurable asset base (env/runtime), on-demand manifest/character/atlas
                     loading (bottom-left Y origin converted), sprite lookup, soundUrl()
src/core/audio.ts    Web Audio blips/SFX/music (+ YouTube iframe), volume curve (v/100)^2,
                     setSoundResolver()
src/core/settings.ts defaults + localStorage persistence (SettingsStore), companion channel
src/core/transform.ts sprite transform type, clamping and CSS string builder (pure, unit-tested)
src/editmode.ts      mouse/touch/keyboard overlay for moving, scaling and rotating the local sprite
src/net/irc.ts       IRC over WebSocket: register, main + companion channels, NAMES,
                     PART/KICK/NICK, nick-in-use, reconnect with backoff, PING
src/protocol/        types, parse (dispatch order), serialize (limits, # sanitizing, byte
                     length), escape (Kivy &bl; &br; &amp;), dice
scripts/             asset-index.mjs, paths.mjs, hosting.mjs, check-hosting.mjs,
                     dev-irc.mjs, gateway.mjs, dev-stack.mjs, serve.mjs
deploy/              nginx/Apache/Caddy/systemd examples for dist/ + the link
tests/               protocol/audio/assets unit tests + e2e/ (Playwright, helpers/fixtures)
public/assets/       characters/, locations/, sounds/, misc_img/, manifest.json, help/rules
```

Useful element ids for tests: `#login-username #login-btn #main-screen #msg-input #send-btn
#toolbar-color #toolbar-item #toolbar-sfx #stage #slot-left #slot-center #slot-right
#slot-overlay #stage-fg #stage-cg #textbox #name-tag #text-content #main-log #ooc-log
#right-tabs #right-panel #left-panel #icon-grid #modal-root #toast #conn`, plus
`button[data-tab]` for tabs and `.online-row` for the user list.

`app.ts` and `ui.ts` are large single files. Splitting them (for example `commands.ts`,
`queue.ts`, `stage.ts`, `modals/*.ts`) will make later work safer; do it as a pure refactor
with tests passing before and after, never mixed with feature changes.

## 4. Rules you must not break (wire compatibility)

These come from the desktop client; breaking them corrupts other people's screens. Full detail
is in the build brief, sections 3 and 4.

- **Never add or change message types or field order.** Unknown payloads show up as junk OOC
  text on desktop clients.
- Dispatch order on receive: 8 or more `#` means IC chat; then the prefixes `sc# c# LOOC#
  OOC# m# l# r# i# cl# ch# ch2#`; anything else is OOC.
- IC `content` is Kivy-escaped on the wire (`&`, `[`, `]`); OOC/LOOC/PM/item text is raw, but
  `#` must be sanitized in those free-text fields.
- Atlas coordinates have a **bottom-left origin**; convert with `yTop = sheetHeight - y - h`.
- Own messages are not echoed by IRC; enqueue them locally.
- IC messages block the queue while the textbox is still typing (re-queue at the head).
- Limits: username 16, IC 250, OOC/LOOC/PM 400, whole IRC line 512 **bytes** (UTF-8).
- Never insert chat or IRC-supplied text with `innerHTML`. Only auto-link `http(s)://`.
- Never auto-download or execute anything from a character download link.
- **Protocol names are not always asset names.** The `golden` color needed `gold.mp3`. When you
  add or touch anything that maps a protocol value to a file, check that the URL actually
  loads (watch for 404s in the Network panel or with a `response` listener in Playwright).

## 5. Working loop

Always run these before and after a change; do not report a task done unless they pass:

```bash
npm ci
npx tsc --noEmit
npm test
npm run build
```

For anything user-visible, also run the local stack and look at it:

```bash
npm run dev:local        # irc :6667, gateway :8090, vite :5173
```

Then drive two tabs with a browser script and **look at the screenshots**; a passing selector
does not prove the stage looks right. This pattern is what I used to verify the status above
(Playwright; `#left-panel select` first match is the Position dropdown):

```js
const { chromium } = require('playwright');
const browser = await chromium.launch();
const errors = [], failed = [];
const mk = async (name) => {
  const p = await (await browser.newContext({ viewport: { width: 1500, height: 900 } })).newPage();
  p.on('pageerror', e => errors.push(name + ' ' + e.message));
  p.on('console', m => m.type() === 'error' && errors.push(name + ' ' + m.text()));
  p.on('response', r => r.status() >= 400 && failed.push(r.status() + ' ' + r.url()));
  await p.goto('http://127.0.0.1:5173/'); await p.waitForSelector('#login-username'); return p;
};
const [a, b] = [await mk('A'), await mk('B')];
for (const [p, n] of [[a, 'Alice'], [b, 'Bob']]) {
  await p.fill('#login-username', n); await p.click('#login-btn');
  await p.waitForSelector('#main-screen:not([hidden])');
}
const say = async (p, t) => { await p.fill('#msg-input', t); await p.press('#msg-input', 'Enter'); };
await a.selectOption('#left-panel select >> nth=0', 'left');
await b.selectOption('#left-panel select >> nth=0', 'right');
await say(a, 'Alice on the left'); await b.waitForTimeout(2200);   // typewriter blocks the queue
await say(b, 'Bob on the right');  await a.waitForTimeout(2200);
await a.selectOption('#toolbar-color', { label: 'golden' });
await a.screenshot({ path: 'a.png' });
// assert: errors.length === 0 && failed.length === 0
```

Turn this into a committed Playwright test suite in `tests/e2e/` (start `dev:local` from the
test config) and run it in CI. Note the gotcha above: after `npm ci` the sandbox may have no
network; install dependencies first.

Rules of thumb:
- Put pure logic in `src/protocol` or small modules and unit-test it with Vitest first.
- For UI changes, use the real page in the two-tab setup and check console and network.
- Keep commits small, one concern each, with messages that say why.
- When behavior is unclear, read the upstream Python file named in the brief's section 14
  instead of guessing.

## 6. What to do next (in order)

**1. Hygiene (section 2).** Done: `.gitignore` hardened, duplicate README removed, LICENSE
added, this file is tracked, and `npm audit` is clean after the Vitest upgrade. The remaining
security follow-up is the leaked `ass` keys.

**2. Lock in what works with automation.** Done: `tests/e2e/` has 32 tests and CI runs
`npm ci`, `tsc`, `vitest`, `vite build`, and Playwright. The shared fixture closes client
contexts before and after each test; real console errors and HTTP 4xx responses still fail
the run.

**3. Verify the unexercised features** (section 1) one by one, adding an e2e check and fixing
whatever breaks. Done: choice answers, flip + nullpost + dance, mute, SFX, `/move` and
`/subloc`, `/clear`, `/color` and `>` greentext, PM send/receive and the unread tint, inventory
present/receive, settings persistence, reconnect/re-announce, logout/login, PART/NICK/
self-KICK, the Narrator overlay, CG hiding, character select/favorites, mentions, NSFW/
spoiler, direct music URLs, the music tree/search, `/refresh`, Alt+R, `/random`, live-region
semantics, reduced-motion text, modal focus management, narrow-screen stacking, touch
long-press favorites, the music play button and the stubbed YouTube player path. Remaining:
live YouTube playback, then real-client interop.

**4. Interop with the real desktop client.** `docs/interop.md` records protocol-parser parity
against the upstream Python classes. Run the desktop client (Python 3.6+, Kivy; see upstream
CONTRIBUTING.md) against the same local IRC channel and confirm both directions render
identically: IC, nullposts, colors, SFX, LOOC, rolls, items, choices. Update `docs/interop.md`
and fix any difference in the web client.

**5. Content.** Done: the character index stays metadata-only and atlases load on demand.
Only Narrator and RedHerring are redistributed here; additional characters can stay local in
`public/assets/characters/` (ignored by git) or live on a separate asset host.
`VITE_ASSET_BASE_URL` / runtime metadata can serve that external asset tree from a separate
host or CDN. The real `musiclist.txt` is tracked now; `scripts/asset-index.mjs` converts it
to `musiclist.json` on demand for the dev/preview server and at build time for `dist/`.
Character and location folders dropped into `public/assets/` are picked up by `/refresh`
(Alt+R) or a page reload without restarting the server.

**6. DLC import.** "Import character .zip" via a file picker (JSZip, store in IndexedDB, merge
into the character index). No network fetches of user-supplied links.

**7. Quality.** Done: `aria-live` log/OOC/PM regions, reduced-motion text rendering, modal focus
trapping/restoration, the 375px stacked layout, touch long-press favorites, and the music play
button. Remaining: a visible/keyboard-discoverable favorite control.

**8. Structure and tooling.** Split `app.ts` and `ui.ts`; add ESLint and Prettier.

**9. Deployment.** Static hosting is documented in README → Hosting with ready-to-use
nginx/Apache/Caddy/systemd examples; the build links `dist/assets/characters` to the source
and self-checks it. Still to document/verify: a locked-down gateway (`ALLOWED_HOSTS`, TLS,
authentication, rate limits). Never expose `scripts/gateway.mjs` as is.

## 7. How to report back

When you finish a task, state: what changed (files), what you ran (commands and results), what
you looked at in the browser, and anything still unverified. Say plainly when something was
not tested. Do not claim a feature works because the code exists.
