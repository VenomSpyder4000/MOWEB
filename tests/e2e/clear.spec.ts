import { test, expect } from "@playwright/test";
import { makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

test("/clear only works while your own message is the current textbox speaker", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await say(alice, "Alice last");
  await expect(bob.locator("#text-content")).toContainText("Alice last");
  await waitIdle(alice);
  await waitIdle(bob);

  await say(alice, "/clear");
  await expect(alice.locator("#text-content")).toHaveText("");
  await expect(bob.locator("#text-content")).toHaveText("");
  await expect(alice.locator("#main-log")).toContainText("Alice last");
  await expect(bob.locator("#main-log")).toContainText("Alice last");

  await say(bob, "Bob last");
  await expect(alice.locator("#text-content")).toContainText("Bob last");
  await waitIdle(alice);
  await waitIdle(bob);

  await say(alice, "/clear");
  await alice.waitForTimeout(300);
  await expect(alice.locator("#text-content")).toContainText("Bob last");
  await expect(bob.locator("#text-content")).toContainText("Bob last");

  await say(alice, "Alice again");
  await expect(bob.locator("#text-content")).toContainText("Alice again");
  await waitIdle(alice);
  await waitIdle(bob);
  await say(alice, "/clear");
  await expect(alice.locator("#text-content")).toHaveText("");
  await expect(bob.locator("#text-content")).toHaveText("");
  await expect(alice.locator("#main-log")).toContainText("Bob last");
  await expect(alice.locator("#main-log")).toContainText("Alice again");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
