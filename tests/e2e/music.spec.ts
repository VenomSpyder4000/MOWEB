import { test, expect } from "./fixtures";
import {
  clearAudio,
  installAudioSpy,
  login,
  makePage,
  say,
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
  await expect(alice.locator("#left-panel")).toContainText("No music list is installed.");
  await say(alice, "/random music");
  await expect(alice.locator("#toast")).toContainText("No music list is loaded.");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
