import { test, expect } from "@playwright/test";
import { makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

test("/subloc updates the preview and /move resets it before the next chat", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  const subs: string[] = await alice.evaluate(
    () => (window as any).mo.app.assets.location("Hakuryou").subs,
  );
  const firstSub: string = await alice.evaluate(() =>
    (window as any).mo.app.assets.firstSublocation("Hakuryou", (window as any).mo.app.settings.last_sublocation),
  );
  const current: string = await alice.evaluate(() => (window as any).mo.app.local.chosenSublocation);
  const alt = subs.find((sub) => sub !== current && sub !== firstSub) ?? subs.find((sub) => sub !== current);
  expect(alt).toBeTruthy();

  await say(alice, `/subloc ${alt}`);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(alt);
  await expect(alice.locator(".preview-bg")).toHaveAttribute("src", new RegExp(alt!));
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.users.get(nick)?.sublocation, aliceNick))
    .toBe(current);
  await expect(bob.locator("#stage-bg")).not.toHaveAttribute("src", new RegExp(alt!));

  await say(alice, "subloc test");
  await expect(bob.locator("#text-content")).toContainText("subloc test");
  await waitIdle(bob);
  await expect.poll(() => bob.evaluate(() => (window as any).mo.app.scene?.sublocation)).toBe(alt);
  await expect(bob.locator("#stage-bg")).toHaveAttribute("src", new RegExp(alt!));
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.scene?.sublocation)).toBe(alt);

  const partial = alt!.slice(0, 3);
  const partialMatch = subs.find((sub) => sub.toLowerCase().includes(partial.toLowerCase()));
  await say(alice, `/subloc ${partial}`);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(partialMatch);

  await say(alice, "/subloc zzzzz");
  await expect(alice.locator("#toast")).toHaveText('No sublocation matches "zzzzz".');
  await say(alice, "/subloc");
  await expect(alice.locator("#toast")).toHaveText("Usage: /subloc <name>");

  await say(alice, `/subloc ${alt}`);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(alt);
  await alice.evaluate(
    (sub) => (window as any).mo.app.settingsStore.set("last_sublocation", sub),
    firstSub,
  );
  await say(alice, "/move Hakuryou");
  await expect(alice.locator("#main-log")).toContainText("moved to Hakuryou.");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(firstSub);
  await expect(alice.locator(".preview-bg")).toHaveAttribute("src", new RegExp(firstSub));
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.users.get(nick)?.sublocation, aliceNick))
    .toBe(firstSub);
  await expect.poll(() => bob.evaluate(() => (window as any).mo.app.scene?.sublocation)).toBe(alt);

  await say(alice, "after move");
  await expect(bob.locator("#text-content")).toContainText("after move");
  await waitIdle(bob);
  await expect.poll(() => bob.evaluate(() => (window as any).mo.app.scene?.sublocation)).toBe(firstSub);
  await expect(bob.locator("#stage-bg")).toHaveAttribute("src", new RegExp(firstSub));

  await say(alice, "/move hakuryou");
  await expect(alice.locator("#toast")).toHaveText("Unknown location: hakuryou");
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.local.location)).toBe("Hakuryou");
  await say(alice, "/move Nope");
  await expect(alice.locator("#toast")).toHaveText("Unknown location: Nope");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
