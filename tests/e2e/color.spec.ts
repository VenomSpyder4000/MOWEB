import { test, expect } from "@playwright/test";
import {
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

test("/color and the > shortcut send colored text and sounds", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await clearAudio(bob);
  await say(alice, "/color red 'red command'");
  await expect(bob.locator("#text-content")).toContainText("red command");
  await waitIdle(bob);
  expect(await bob.locator("#text-content span").first().evaluate((element) => getComputedStyle(element).color)).toBe(
    "rgb(255, 51, 51)",
  );
  await waitForAudio(bob, "/sounds/general/red.mp3");
  await expect(alice.locator("#toolbar-color")).toHaveValue("normal");

  await clearAudio(bob);
  await say(alice, ">greentext hello");
  await expect(bob.locator("#text-content")).toContainText(">greentext hello");
  await waitIdle(bob);
  expect(await bob.locator("#text-content span").first().evaluate((element) => getComputedStyle(element).color)).toBe(
    "rgb(0, 205, 0)",
  );
  await waitForAudio(bob, "/sounds/general/green.mp3");
  await expect(alice.locator("#toolbar-color")).toHaveValue("normal");

  await clearAudio(bob);
  await alice.selectOption("#toolbar-color", { label: "blue" });
  await expect(alice.locator("#toolbar-color")).toHaveValue("blue");
  await say(alice, "blue hello");
  await expect(bob.locator("#text-content")).toContainText("blue hello");
  await waitIdle(bob);
  expect(await bob.locator("#text-content span").first().evaluate((element) => getComputedStyle(element).color)).toBe(
    "rgb(0, 173, 252)",
  );
  await waitForAudio(bob, "/sounds/general/blue.mp3");
  await expect(alice.locator("#toolbar-color")).toHaveValue("normal");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
