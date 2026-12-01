import { test, expect } from "@playwright/test";
import {
  audioSources,
  clearAudio,
  installAudioSpy,
  login,
  makePage,
  say,
  uniqueName,
  waitForAudio,
  waitForPeers,
  waitIdle,
} from "./helpers";

test("the SFX dropdown plays a one-shot sound on recipients", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await expect(alice.locator('#toolbar-sfx option[value="found.wav"]')).toHaveCount(1);
  await clearAudio(bob);
  await alice.selectOption("#toolbar-sfx", "found.wav");
  await expect(alice.locator("#toolbar-sfx")).toHaveValue("found.wav");

  await say(alice, "sfx test");
  await expect(bob.locator("#text-content")).toContainText("sfx test");
  await waitIdle(bob);
  await waitForAudio(bob, "/sounds/sfx/found.wav");
  await expect(alice.locator("#toolbar-sfx")).toHaveValue("None");

  const playedAfterFirst = (await audioSources(bob)).filter((src) => src.endsWith("/sounds/sfx/found.wav")).length;
  await say(alice, "no sfx now");
  await expect(bob.locator("#text-content")).toContainText("no sfx now");
  await waitIdle(bob);
  await bob.waitForTimeout(300);
  expect((await audioSources(bob)).filter((src) => src.endsWith("/sounds/sfx/found.wav")).length).toBe(playedAfterFirst);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
