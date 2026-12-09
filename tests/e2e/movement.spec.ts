import { test, expect } from "./fixtures";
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

test("the online tab can join another user's sublocation", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await say(alice, "/subloc Bus1");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local?.chosenSublocation))
    .toBe("Bus1");
  await say(alice, "Alice is on the bus");
  await expect(bob.locator("#text-content")).toContainText("Alice is on the bus");
  await waitIdle(bob);
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.users.get(nick)?.sublocation, aliceNick))
    .toBe("Bus1");

  await say(bob, "/subloc Aqua1");
  await expect
    .poll(() => bob.evaluate(() => (window as any).mo.app.local?.chosenSublocation))
    .toBe("Aqua1");

  await bob.locator('#right-tabs button[data-tab="online"]').click();
  const aliceRow = bob.locator(".online-row", { hasText: aliceNick });
  await expect(aliceRow).toContainText("Bus1");
  const join = aliceRow.getByRole("button", { name: "Join", exact: true });
  await expect(join).toBeVisible();
  await expect(join).toHaveAttribute("title", /Bus1/);
  await join.click();

  await expect
    .poll(() => bob.evaluate(() => (window as any).mo.app.local?.chosenSublocation))
    .toBe("Bus1");
  await expect(bob.locator(".preview-bg")).toHaveAttribute("src", /locations\/Hakuryou\/Bus1\.jpg/);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("the location menu shows sublocation thumbnails and moves to the chosen scene", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);

  await alice.evaluate(() => {
    const locations = (window as any).mo.app.assets.manifest.locations;
    locations.TestArea = {
      subs: ["TestA", "TestB"],
      files: {
        TestA: "locations/Hakuryou/Aqua1.jpg",
        TestB: "locations/Hakuryou/Aqua2.jpg",
      },
      foreground: {},
    };
  });

  const modal = alice.locator("#modal-root .modal");
  const openLocationMenu = async () => {
    await alice.locator("#menu-btn-2").click();
    await alice.locator(".context-menu button", { hasText: "Location" }).click();
    await expect(modal).toBeVisible();
  };

  await openLocationMenu();
  await expect(modal.locator("h2")).toHaveText("Move to location");
  const testLocation = modal.locator(".location-choice", { hasText: "TestArea" });
  await expect(testLocation).toHaveCount(1);
  await testLocation.click();

  const cards = modal.locator(".sublocation-card");
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText("TestA");
  await expect(cards.nth(1)).toContainText("TestB");
  await expect(cards.nth(0).locator("img")).toHaveAttribute("src", /locations\/Hakuryou\/Aqua1\.jpg/);
  await expect(cards.nth(1).locator("img")).toHaveAttribute("src", /locations\/Hakuryou\/Aqua2\.jpg/);
  await expect
    .poll(() => cards.nth(1).locator("img").evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);

  await cards.nth(1).click();
  await expect(modal).toBeHidden();
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local?.location))
    .toBe("TestArea");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local?.chosenSublocation))
    .toBe("TestB");
  await expect(alice.locator(".preview-bg")).toHaveAttribute("src", /locations\/Hakuryou\/Aqua2\.jpg/);
  await expect(alice.locator("#main-log")).toContainText("moved to TestArea.");

  await openLocationMenu();
  await expect(testLocation).toHaveAttribute("aria-pressed", "true");
  await expect(modal.locator(".sublocation-card.active")).toContainText("TestB");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
