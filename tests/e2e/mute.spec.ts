import { test, expect } from "@playwright/test";
import {
  makeClient,
  say,
  sendOoc,
  uniqueName,
  waitForOoc,
  waitForPeers,
  waitIdle,
} from "./helpers";

test("mute hides IC, nullposts, LOOC and PMs but not global OOC", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await alice.selectOption("#left-panel select >> nth=0", "left");
  await bob.selectOption("#left-panel select >> nth=0", "right");
  await say(alice, "Alice visible");
  await expect(bob.locator("#text-content")).toContainText("Alice visible");
  await waitIdle(bob);
  await say(bob, "Bob visible");
  await expect(alice.locator("#text-content")).toContainText("Bob visible");
  await waitIdle(alice);
  await expect(bob.locator("#slot-left")).toBeVisible();

  await bob.locator('#right-tabs button[data-tab="online"]').click();
  const aliceRow = bob.locator(".online-row", { hasText: aliceNick });
  await aliceRow.getByRole("button", { name: "Mute" }).click();
  await expect(aliceRow.getByRole("button", { name: "Unmute" })).toBeVisible();
  await expect(bob.locator("#slot-left")).toBeHidden();

  await say(alice, "muted ic");
  await sendOoc(alice, "barrier ic");
  await waitForOoc(bob, "barrier ic");
  await expect(bob.locator("#main-log")).not.toContainText("muted ic");
  await expect(bob.locator("#slot-left")).toBeHidden();

  await sendOoc(alice, ";muted looc");
  await sendOoc(alice, "barrier looc");
  await waitForOoc(bob, "barrier looc");
  const hasMutedLooc = await bob.evaluate(() =>
    (window as any).mo.ui.oocEntries.some((entry: { text: string; looc: boolean }) => entry.looc && entry.text === "muted looc"),
  );
  expect(hasMutedLooc).toBe(false);

  await alice.evaluate((nick) => (window as any).mo.app.sendPM(nick, "muted pm"), bobNick);
  await sendOoc(alice, "barrier pm");
  await waitForOoc(bob, "barrier pm");
  const hasConversation = await bob.evaluate(
    (nick) => (window as any).mo.app.conversations.has(nick),
    aliceNick,
  );
  expect(hasConversation).toBe(false);

  const flip = alice.locator('#left-panel label.check', { hasText: "Flip" }).locator("input");
  await flip.check();
  await alice.locator("#msg-input").press("Enter");
  await sendOoc(alice, "barrier nullpost");
  await waitForOoc(bob, "barrier nullpost");
  await expect(bob.locator("#slot-left")).toBeHidden();

  await aliceRow.getByRole("button", { name: "Unmute" }).click();
  await expect(bob.locator("#slot-left")).toBeVisible();
  await say(alice, "after unmute");
  await expect(bob.locator("#text-content")).toContainText("after unmute");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
