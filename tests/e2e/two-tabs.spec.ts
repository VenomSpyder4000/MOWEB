import { test, expect, type Browser, type Page } from "@playwright/test";

type MOApp = {
  queue: unknown[];
  hooks: { isTextboxDisplaying: () => boolean };
  users: Map<string, { position: string }>;
};

const suffix = Math.random().toString(36).slice(2, 6);
const ALICE = `Alice${suffix}`.slice(0, 16);
const BOB = `Bob${suffix}`.slice(0, 16);

async function makePage(browser: Browser, name: string, errors: string[], failed: string[]): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${name} console: ${message.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("/");
  await expect(page.locator("#login-username")).toBeVisible();
  return page;
}

async function login(page: Page, username: string): Promise<void> {
  await page.locator("#login-username").fill(username);
  await page.locator("#login-btn").click();
  await expect(page.locator("#main-screen")).toBeVisible();
  await expect(page.locator("#conn")).toContainText("Connected");
}

async function say(page: Page, text: string): Promise<void> {
  await page.locator("#msg-input").fill(text);
  await page.locator("#msg-input").press("Enter");
}

async function waitIdle(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const app = (window as unknown as { mo: { app: MOApp } }).mo.app;
          return app.queue.length === 0 && !app.hooks.isTextboxDisplaying();
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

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

  const alice = await makePage(browser, "Alice", errors, failed);
  const bob = await makePage(browser, "Bob", errors, failed);
  await login(alice, ALICE);
  await login(bob, BOB);

  // The joining client announces its location and character; the other answers.
  await expect
    .poll(() => alice.evaluate((name) => !!(window as any).mo.app.users.get(name), BOB))
    .toBe(true);
  await expect
    .poll(() => bob.evaluate((name) => !!(window as any).mo.app.users.get(name), ALICE))
    .toBe(true);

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
  await expect(aliceRow.getByRole("button", { name: "PM" })).toBeVisible();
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
