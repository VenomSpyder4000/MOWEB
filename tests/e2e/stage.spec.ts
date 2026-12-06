import { test, expect } from "./fixtures";
import { makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

async function flipTransform(page: import("@playwright/test").Page, slot: string): Promise<string> {
  return page.locator(`${slot} .sprite`).evaluate((element) => (element as HTMLElement).style.transform);
}

function slotFor(page: import("./fixtures").Page, nick: string): Promise<string | null> {
  return page.evaluate((name) => {
    const app = (window as any).mo.app;
    const slots = app.slots as Map<
      string,
      { left: string[]; center: string[]; right: string[]; overlay: string[] }
    >;
    for (const lists of slots.values()) {
      for (const slot of ["left", "center", "right", "overlay"] as const) {
        if (lists[slot].includes(name)) return slot;
      }
    }
    return null;
  }, nick);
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
    await expect
      .poll(() => bob.evaluate((name) => (window as any).mo.app.users.get(name)?.dance, aliceNick))
      .toBe(true);
    // Enabling Dance with no Flip choice yet should flip visibly.
    await expect.poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenOption)).toBe(0);
    await expect.poll(() => flipTransform(alice, "#slot-left")).toContain("scaleX(-1)");

    await alice.locator('#left-tabs button[data-tab="preview"]').click();
    const flipA = alice.locator('#left-panel label.check', { hasText: "Flip" }).locator("input");
    await flipA.check();
    await say(alice, "Alice dances");
    await expect(bob.locator("#text-content")).toContainText("Alice dances");
    await waitIdle(alice);
    await waitIdle(bob);

    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(0);
    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.chosenOption)).toBe(0);
    for (const [page, slot] of [
      [alice, "#slot-left"],
      [alice, "#slot-right"],
      [bob, "#slot-left"],
      [bob, "#slot-right"],
    ] as const) {
      await expect.poll(() => flipTransform(page, slot)).toContain("scaleX(-1)");
    }

    await flipA.uncheck();
    await say(alice, "Alice stops");
    await expect(bob.locator("#text-content")).toContainText("Alice stops");
    await waitIdle(alice);
    await waitIdle(bob);

    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(1);
    for (const [page, slot] of [
      [alice, "#slot-left"],
      [alice, "#slot-right"],
      [bob, "#slot-left"],
      [bob, "#slot-right"],
    ] as const) {
      await expect.poll(() => flipTransform(page, slot)).not.toContain("scaleX(-1)");
    }

    // Each dancing nullpost is a step: it alternates the pose every time.
    await alice.locator("#msg-input").press("Enter");
    await waitIdle(alice);
    await waitIdle(bob);
    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(0);
    for (const [page, slot] of [
      [alice, "#slot-left"],
      [alice, "#slot-right"],
      [bob, "#slot-left"],
      [bob, "#slot-right"],
    ] as const) {
      await expect.poll(() => flipTransform(page, slot)).toContain("scaleX(-1)");
    }

    await alice.locator("#msg-input").press("Enter");
    await waitIdle(alice);
    await waitIdle(bob);
    await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.spriteOption)).toBe(1);
    for (const [page, slot] of [
      [alice, "#slot-left"],
      [alice, "#slot-right"],
      [bob, "#slot-left"],
      [bob, "#slot-right"],
    ] as const) {
      await expect.poll(() => flipTransform(page, slot)).not.toContain("scaleX(-1)");
    }

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("toggling Dance announces the dance state even right after a nullpost", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    // Let the join nullpost leave the throttle window, then immediately send
    // another nullpost and toggle Dance. The dance announcement must still go out.
    await alice.waitForTimeout(300);
    await alice.evaluate(() => {
      const app = (window as any).mo.app;
      app.sendNullpost();
      app.setDance(true);
    });

    await expect
      .poll(() => bob.evaluate((name) => (window as any).mo.app.users.get(name)?.dance, aliceNick))
      .toBe(true);

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("the Narrator draws in the overlay above the foreground", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await bob.evaluate(async () => {
      await (window as any).mo.app.selectCharacter("Narrator");
    });
    await expect
      .poll(() => alice.evaluate((nick) => (window as any).mo.app.users.get(nick)?.character, bobNick))
      .toBe("Narrator");
    await expect.poll(() => slotFor(alice, bobNick)).toBe("overlay");
    await expect(alice.locator("#slot-overlay")).toBeVisible();
    await expect(alice.locator("#slot-overlay .sprite")).toHaveCSS("background-image", /Narrator/);
    await expect(bob.locator("#slot-overlay")).toBeVisible();
    await expect(bob.locator("#slot-overlay .sprite")).toHaveCSS("background-image", /Narrator/);

    const zOverlay = await alice
      .locator("#slot-overlay")
      .evaluate((element) => Number.parseInt(getComputedStyle(element).zIndex, 10));
    const zForeground = await alice
      .locator("#stage-fg")
      .evaluate((element) => Number.parseInt(getComputedStyle(element).zIndex, 10));
    expect(zOverlay).toBeGreaterThan(zForeground);

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("a CG-flagged sprite hides the other stage slots", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    // The shipped test assets have no CG sprite, so flag one on the observer.
    await alice.evaluate(async () => {
      const app = (window as any).mo.app;
      const meta = await app.assets.character("RedHerring");
      if (!meta.cg.includes("2")) meta.cg.push("2");
    });
    await bob.evaluate(() => (window as any).mo.app.selectSprite("2"));
    await say(bob, "cg test");

    await expect(alice.locator("#stage-cg")).toBeVisible();
    await expect(alice.locator("#stage-cg")).toHaveCSS("background-image", /RedHerring\/sprites-0\.png/);
    for (const id of ["#slot-left", "#slot-center", "#slot-right", "#slot-overlay"]) {
      await expect(alice.locator(id)).toBeHidden();
    }
    await expect(alice.locator("#stage-fg")).toBeHidden();

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });
});

test("the preview sprite follows the chosen position", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const alice = await makeClient(browser, "Alice", uniqueName("Alice"), errors, failed);
  await alice.locator('#left-tabs button[data-tab="preview"]').click();

  const sprite = alice.locator(".preview-sprite");
  await expect
    .poll(() => sprite.evaluate((element) => element.getBoundingClientRect().width))
    .toBeGreaterThan(0);

  const position = alice.locator("#left-panel select").first();
  for (const [value, fraction] of [
    ["left", 0.25],
    ["center", 0.5],
    ["right", 0.75],
  ] as const) {
    await position.selectOption(value);
    const centers = await alice.evaluate((f) => {
      const stage = document.querySelector(".preview-stage")!.getBoundingClientRect();
      const preview = document.querySelector(".preview-sprite")!.getBoundingClientRect();
      return { expected: stage.x + stage.width * f, actual: preview.x + preview.width / 2 };
    }, fraction);
    expect(Math.abs(centers.actual - centers.expected)).toBeLessThan(2);
  }

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
