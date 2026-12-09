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

test("Truths archives red, blue, gold and purple while leaving the chat log intact", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await say(alice, "/color purple 'purple before tab'");
  await expect(bob.locator("#main-log")).toContainText("purple before tab");
  await waitIdle(bob);

  const logTab = bob.locator('#log-tabs button[data-log-tab="log"]');
  const truthsTab = bob.locator('#log-tabs button[data-log-tab="truths"]');
  await truthsTab.click();
  await expect(truthsTab).toHaveAttribute("aria-selected", "true");
  await expect(bob.locator("#truths-log")).toBeVisible();
  await expect(bob.locator("#main-log")).toBeHidden();
  await expect(bob.locator("#truths-log")).toContainText("purple before tab");

  await say(alice, "/color red 'red while truths'");
  await say(alice, "/color blue 'blue while truths'");
  await say(alice, "/color golden 'gold while truths'");
  await say(alice, "/color green 'green while truths'");
  await say(alice, "plain while truths");
  await waitIdle(bob);

  const truths = bob.locator("#truths-log");
  await expect(truths).toContainText("red while truths");
  await expect(truths).toContainText("blue while truths");
  await expect(truths).toContainText("gold while truths");
  await expect(truths).not.toContainText("green while truths");
  await expect(truths).not.toContainText("plain while truths");
  expect(await truths.locator(".log-text").allTextContents()).toEqual([
    "purple before tab",
    "red while truths",
    "blue while truths",
    "gold while truths",
  ]);

  await logTab.click();
  await expect(logTab).toHaveAttribute("aria-selected", "true");
  await expect(bob.locator("#main-log")).toBeVisible();
  await expect(bob.locator("#truths-log")).toBeHidden();
  await expect(bob.locator("#main-log")).toContainText("purple before tab");
  await expect(bob.locator("#main-log")).toContainText("red while truths");
  await expect(bob.locator("#main-log")).toContainText("blue while truths");
  await expect(bob.locator("#main-log")).toContainText("gold while truths");
  await expect(bob.locator("#main-log")).toContainText("green while truths");
  await expect(bob.locator("#main-log")).toContainText("plain while truths");

  await truthsTab.click();
  await expect(truths).toContainText("purple before tab");
  await expect(truths).toContainText("gold while truths");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
