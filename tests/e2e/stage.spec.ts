import { test, expect } from "@playwright/test";
import { makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

async function flipTransform(page: import("@playwright/test").Page, slot: string): Promise<string> {
  return page.locator(`${slot} .sprite`).evaluate((element) => (element as HTMLElement).style.transform);
}

test.describe("nullposts, flip and dance", () => {
  test("an empty nullpost applies flip without posting chat", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await alice.selectOption("#left-panel select >> nth=0", "left");
    const flip = alice.locator('#left-panel label.check', { hasText: "Flip" }).locator("input");
    await flip.check();
    const logBefore = await bob.locator("#main-log").textContent();

    await alice.locator("#msg-input").press("Enter");
    await expect(bob.locator("#slot-left")).toBeVisible();
    await expect.poll(() => flipTransform(bob, "#slot-left")).toContain("scaleX(-1)");
    await bob.waitForTimeout(300);
    expect(await bob.locator("#main-log").textContent()).toBe(logBefore);

    await alice.waitForTimeout(300);
    await flip.uncheck();
    await alice.locator("#msg-input").press("Enter");
    await expect.poll(() => flipTransform(bob, "#slot-left")).not.toContain("scaleX(-1)");
    expect(await bob.locator("#main-log").textContent()).toBe(logBefore);

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("dance makes both dancers flip together", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await alice.selectOption("#left-panel select >> nth=0", "left");
    await bob.selectOption("#left-panel select >> nth=0", "right");
    await say(alice, "Alice left");
    await expect(bob.locator("#text-content")).toContainText("Alice left");
    await waitIdle(bob);
    await say(bob, "Bob right");
    await expect(alice.locator("#text-content")).toContainText("Bob right");
    await waitIdle(alice);

    await alice.locator('#left-tabs button[data-tab="other"]').click();
    await bob.locator('#left-tabs button[data-tab="other"]').click();
    const danceA = alice.locator('#left-panel label.check', { hasText: "Dance" }).locator("input");
    const danceB = bob.locator('#left-panel label.check', { hasText: "Dance" }).locator("input");
    await danceA.check();
    await alice.waitForTimeout(300);
    await danceB.check();
    await expect
      .poll(() => alice.evaluate((name) => (window as any).mo.app.users.get(name)?.dance, bobNick))
      .toBe(true);

    await alice.locator('#left-tabs button[data-tab="preview"]').click();
    const flipA = alice.locator('#left-panel label.check', { hasText: "Flip" }).locator("input");
    await flipA.check();
    await alice.locator("#msg-input").press("Enter");

    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(0);
    await expect.poll(() => flipTransform(bob, "#slot-right")).toContain("scaleX(-1)");
    await expect.poll(() => flipTransform(alice, "#slot-left")).toContain("scaleX(-1)");

    await alice.waitForTimeout(300);
    await flipA.uncheck();
    await alice.locator("#msg-input").press("Enter");
    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(1);
    await expect.poll(() => flipTransform(bob, "#slot-right")).not.toContain("scaleX(-1)");

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });
});
