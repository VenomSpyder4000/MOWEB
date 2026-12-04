import { test, expect, type Page } from "./fixtures";
import { makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

const ALICE = uniqueName("Alice");
const BOB = uniqueName("Bob");

async function spriteCenters(page: Page) {
  return page.evaluate(() => {
    const stage = document.getElementById("stage")!.getBoundingClientRect();
    const left = document.querySelector("#slot-left .sprite")!.getBoundingClientRect();
    const right = document.querySelector("#slot-right .sprite")!.getBoundingClientRect();
    return {
      stageX: stage.x,
      stageWidth: stage.width,
      leftCenter: left.x + left.width / 2,
      rightCenter: right.x + right.width / 2,
      leftWidth: left.width,
      rightWidth: right.width,
    };
  });
}

test("two clients can chat, position sprites, use OOC, roll and choices", async ({ browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const failed: string[] = [];

  const alice = await makeClient(browser, "Alice", ALICE, errors, failed);
  const bob = await makeClient(browser, "Bob", BOB, errors, failed);

  // The joining client announces its location, character and current sprite.
  await waitForPeers(alice, ALICE, bob, BOB);
  const chosenSprite = await alice.evaluate(() => (window as any).mo.app.local.chosenSprite);
  await expect
    .poll(() => bob.evaluate((name) => (window as any).mo.app.users.get(name)?.currentSprite, ALICE))
    .toBe(chosenSprite);

  // Position is sent with the next message (nullpost/chat), not on select.
  await alice.selectOption("#left-panel select >> nth=0", "left");
  await bob.selectOption("#left-panel select >> nth=0", "right");
  await say(alice, "Alice on the left");
  await expect(bob.locator("#text-content")).toContainText("Alice on the left");
  await waitIdle(bob);
  await say(bob, "Bob on the right");
  await expect(alice.locator("#text-content")).toContainText("Bob on the right");
  await waitIdle(alice);

  for (const page of [alice, bob]) {
    await expect(page.locator("#slot-left")).toBeVisible();
    await expect(page.locator("#slot-right")).toBeVisible();
    const centers = await spriteCenters(page);
    expect(centers.leftWidth).toBeGreaterThan(0);
    expect(centers.rightWidth).toBeGreaterThan(0);
    expect(Math.abs(centers.leftCenter - (centers.stageX + centers.stageWidth * 0.25))).toBeLessThan(2);
    expect(Math.abs(centers.rightCenter - (centers.stageX + centers.stageWidth * 0.75))).toBeLessThan(2);
  }

  await alice.selectOption("#toolbar-color", { label: "golden" });
  await say(alice, "golden hello");
  await expect(bob.locator("#text-content")).toContainText("golden hello");
  const goldenColor = await bob
    .locator("#text-content span")
    .first()
    .evaluate((element) => getComputedStyle(element).color);
  expect(goldenColor).toBe("rgb(255, 215, 0)");

  await alice.selectOption("#toolbar-color", { label: "rainbow" });
  await say(alice, "rainbow hello");
  await expect(bob.locator("#text-content")).toContainText("rainbow hello");
  const rainbowColors = await bob
    .locator("#text-content span")
    .evaluateAll((elements) => [...new Set(elements.map((element) => getComputedStyle(element).color))]);
  expect(rainbowColors.length).toBeGreaterThan(1);

  const oocInput = alice.locator('#right-panel input[placeholder^="OOC"]');
  await oocInput.fill("OOC from Alice");
  await oocInput.press("Enter");
  await expect(bob.locator("#ooc-log")).toContainText("OOC from Alice");

  await oocInput.fill(";local from Alice");
  await oocInput.press("Enter");
  await expect(bob.locator("#ooc-log .looc")).toContainText("local from Alice");

  await bob.locator('#right-tabs button[data-tab="online"]').click();
  const aliceRow = bob.locator(".online-row", { hasText: ALICE });
  await expect(aliceRow).toContainText("Red Herring");
  await expect(aliceRow.getByRole("button", { name: "PM", exact: true })).toBeVisible();
  await expect(aliceRow.getByRole("button", { name: "Mute" })).toBeVisible();

  await say(bob, "/roll 2d6+3");
  await expect(bob.locator("#main-log")).toContainText("rolled 2 d6");

  await alice.screenshot({ path: "/tmp/opencode/moweb-e2e-stage.png" });
  await say(alice, '/choice "Pick one" "Yes;No"');
  const modal = bob.locator("#modal-root");
  await expect(modal).toContainText(`Choice from ${ALICE}`);
  await expect(modal.locator(".choice-question")).toHaveText("Pick one");
  await expect(modal.locator(".choice-option")).toHaveCount(2);
  await expect(modal.locator(".choice-option").nth(0)).toHaveText("Yes");
  await expect(modal.locator(".choice-option").nth(1)).toHaveText("No");
  await expect(modal.locator('.choice input[type="checkbox"]')).toBeVisible();
  await bob.screenshot({ path: "/tmp/opencode/moweb-e2e-choice.png" });

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
