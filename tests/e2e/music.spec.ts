import { test, expect } from "./fixtures";
import {
  clearAudio,
  installAudioSpy,
  login,
  makePage,
  uniqueName,
  waitForAudio,
  waitForPeers,
} from "./helpers";

test("a music URL plays locally and is broadcast to the room", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  const musicUrl = await alice.evaluate(
    () => new URL("assets/sounds/general/login.mp3", window.location.href).href,
  );
  await alice.locator('#right-tabs button[data-tab="music"]').click();
  const url = alice.locator('#right-panel input[placeholder^="https://"]');
  await url.fill(musicUrl);
  await clearAudio(alice);
  await clearAudio(bob);
  await alice.locator("#right-panel .music-controls button", { hasText: "Play" }).click();

  await expect(alice.locator("#playing")).toContainText("Playing: URL Track");
  await waitForAudio(alice, "/assets/sounds/general/login.mp3");
  await expect(alice.locator("#main-log")).toContainText("You: changed the music.");
  await expect(bob.locator("#main-log")).toContainText(`${aliceNick}: changed the music.`);
  await expect(bob.locator("#playing")).toContainText("Playing: URL Track");
  await waitForAudio(bob, "/assets/sounds/general/login.mp3");

  await alice.locator("#right-panel .music-controls button", { hasText: "Stop" }).click();
  await expect(alice.locator("#playing")).toHaveText("Playing: ");
  await expect(bob.locator("#playing")).toHaveText("Playing: ");
  await expect(bob.locator("#main-log")).toContainText(`${aliceNick}: stopped the music.`);

  await alice.locator('#left-tabs button[data-tab="music"]').click();
  const panel = alice.locator("#left-panel");
  await expect(panel).toContainText("[Umineko no naku koro ni]");
  await expect(panel).toContainText("[Higurashi no naku koro ni]");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.musicSections.length))
    .toBeGreaterThan(0);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("music list sections, subsections and search filter tracks", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  const musicUrl = await alice.evaluate(
    () => new URL("assets/sounds/general/login.mp3", window.location.href).href,
  );
  await alice.evaluate((url) => {
    const app = (window as any).mo.app;
    app.musicSections = [
      {
        name: "Alpha Section",
        tracks: [
          { type: "track", name: "Alpha Song", url },
          { type: "label", text: "A note" },
        ],
        subsections: [{ name: "Subsection", items: [{ type: "track", name: "Beta Song", url }] }],
      },
      {
        name: "Beta Section",
        tracks: [{ type: "track", name: "Gamma Song", url }],
        subsections: [],
      },
    ];
    app.hooks.musicListChanged(app.musicSections);
  }, musicUrl);
  await alice.locator('#left-tabs button[data-tab="music"]').click();
  const panel = alice.locator("#left-panel");
  await expect(panel).toContainText("[Alpha Section]");
  await expect(panel).toContainText("[Beta Section]");

  await panel.locator(".music-section-head", { hasText: "[Alpha Section]" }).click();
  await expect(panel).toContainText("Alpha Song");
  await expect(panel).toContainText("\\A note");
  await expect(panel).toContainText("<Subsection>");
  await expect(panel).toContainText("Beta Song");

  const search = panel.locator('input[placeholder^="Search tracks"]');
  await search.fill("Al");
  await search.press("Enter");
  await expect(panel).toContainText("Alpha Song");
  await expect(panel).not.toContainText("Beta Song");

  await search.fill("[Beta");
  await search.press("Enter");
  await expect(panel).toContainText("[Beta Section]");
  await expect(panel).toContainText("Gamma Song");

  await search.fill("<Sub");
  await search.press("Enter");
  await expect(panel).toContainText("Beta Song");

  await search.fill("zzz");
  await search.press("Enter");
  await expect(panel).toContainText("No matching tracks.");
  await panel.getByRole("button", { name: "Clear" }).click();
  await expect(panel).toContainText("[Alpha Section]");

  await clearAudio(alice);
  await panel.locator(".music-track", { hasText: "Alpha Song" }).dblclick();
  await expect(alice.locator("#playing")).toContainText("Playing: Alpha Song");
  await waitForAudio(alice, "/assets/sounds/general/login.mp3");
  await alice.evaluate(() => (window as any).mo.app.stopMusic());
  await panel.locator(".music-track", { hasText: "Beta Song" }).locator(".play-btn").click();
  await expect(alice.locator("#playing")).toContainText("Playing: Beta Song");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("YouTube links use the iframe player while watch.mp3 stays audio", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  const musicUrl = await alice.evaluate(
    () => new URL("assets/sounds/general/login.mp3", window.location.href).href,
  );
  await alice.locator('#right-tabs button[data-tab="music"]').click();
  const input = alice.locator('#right-panel input[placeholder^="https://"]');
  const play = alice.locator("#right-panel .music-controls button", { hasText: "Play" });
  const stop = alice.locator("#right-panel .music-controls button", { hasText: "Stop" });

  await input.fill(`${musicUrl}?watch=1`);
  await clearAudio(alice);
  await play.click();
  await expect(alice.locator("#playing")).toContainText("Playing: URL Track");
  await waitForAudio(alice, "login.mp3?watch=1");
  await stop.click();
  await expect(alice.locator("#playing")).toHaveText("Playing: ");

  await alice.evaluate(() => {
    const w = window as any;
    w.__ytIds = [];
    w.YT = {
      Player: class {
        constructor(_element: HTMLElement, options: any) {
          w.__ytIds.push(options.videoId);
          window.setTimeout(() => options.events.onReady({ target: this }), 0);
        }
        setVolume() {}
        loadVideoById(id: string) {
          w.__ytIds.push(id);
        }
        stopVideo() {}
        destroy() {}
      },
    };
  });
  await input.fill("https://youtu.be/dQw4w9WgXcQ");
  await play.click();
  await expect(alice.locator("#playing")).toContainText("Playing: URL Track");
  await expect(alice.locator(".yt-player")).toHaveCount(1);
  expect(await alice.evaluate(() => (window as any).__ytIds)).toEqual(["dQw4w9WgXcQ"]);
  await stop.click();
  await expect(alice.locator("#playing")).toHaveText("Playing: ");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
