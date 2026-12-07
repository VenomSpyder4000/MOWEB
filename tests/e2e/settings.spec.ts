import { test, expect, type Page } from "./fixtures";
import { login, makePage, say, uniqueName, waitIdle } from "./helpers";

async function checkSetting(page: Page, label: string): Promise<void> {
  await page.locator("#modal-root label.check", { hasText: label }).locator("input").check();
}

async function setRange(page: Page, label: string, value: number): Promise<void> {
  await page
    .locator("#modal-root .slider-row", { hasText: label })
    .locator('input[type="range"]')
    .evaluate((element, next) => {
      const input = element as HTMLInputElement;
      input.value = String(next);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
}

async function closeTop(page: Page): Promise<void> {
  await page.locator("#modal-root .modal-close").last().click();
}

test("the name tag background follows textbox transparency", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed);
  await login(alice, aliceNick);
  await say(alice, "hello");
  await expect(alice.locator("#name-tag")).toHaveText(aliceNick);

  const opacity = () =>
    alice
      .locator("#name-tag")
      .evaluate((element) => Number.parseFloat(getComputedStyle(element, "::before").opacity));
  expect(await opacity()).toBeCloseTo(0.6, 5);

  await alice.evaluate(() => (window as any).mo.ui.openSettings("other"));
  await setRange(alice, "Textbox transparency", 20);
  await closeTop(alice);
  expect(await opacity()).toBeCloseTo(0.2, 5);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("NVL format stacks recent messages in one large textbox", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed);
  await login(alice, aliceNick);

  await alice.evaluate(() => (window as any).mo.ui.openSettings("display"));
  await checkSetting(alice, "NVL format");
  await closeTop(alice);
  await expect(alice.locator("#textbox")).toHaveClass(/nvl/);

  await say(alice, "First NVL line");
  await waitIdle(alice);
  await say(alice, "Second NVL line");
  await waitIdle(alice);

  const lines = alice.locator("#text-content .nvl-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(0)).toContainText("First NVL line");
  await expect(lines.nth(1)).toContainText("Second NVL line");
  await expect(lines.nth(0).locator(".nvl-speaker")).toHaveText(`${aliceNick}:`);
  await expect(lines.nth(1).locator(".nvl-speaker")).toHaveCount(0);
  await expect(alice.locator("#name-tag")).toBeHidden();

  const boxHeight = await alice
    .locator("#textbox")
    .evaluate((element) => element.getBoundingClientRect().height);
  expect(boxHeight).toBeGreaterThan(250);

  await alice.evaluate(() => (window as any).mo.ui.openSettings("display"));
  await alice.locator("#modal-root label.check", { hasText: "NVL format" }).locator("input").uncheck();
  await closeTop(alice);
  await expect(alice.locator("#textbox")).not.toHaveClass(/nvl/);
  await expect(alice.locator("#text-content .nvl-line")).toHaveCount(0);
  await expect(alice.locator("#text-content")).toContainText("Second NVL line");
  await expect(alice.locator("#name-tag")).toBeVisible();
  await expect(alice.locator("#name-tag")).toHaveText(aliceNick);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("settings, sublocation and inventory survive a reload", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed);

  await alice.locator("#btn-login-settings").click();
  await expect(alice.locator("#modal-root")).toContainText("Settings");
  await checkSetting(alice, "RPG mode");
  await alice.locator('#modal-root .settings-tabs button[data-tab="sound"]').click();
  await setRange(alice, "Blip volume", 25);
  await alice.locator('#modal-root .settings-tabs button[data-tab="other"]').click();
  await checkSetting(alice, "Instant text");
  await setRange(alice, "Textbox speed", 10);
  await setRange(alice, "Textbox transparency", 40);
  await closeTop(alice);

  const saved = await alice.evaluate(() => (window as any).mo.app.settings);
  expect(saved.rpg_mode).toBe(true);
  expect(saved.blip_volume).toBe(25);
  expect(saved.instant_text).toBe(true);
  expect(saved.textbox_speed).toBe(10);
  expect(saved.textbox_transparency).toBe(40);

  await login(alice, aliceNick);
  const subs: string[] = await alice.evaluate(() => (window as any).mo.app.assets.location("Hakuryou").subs);
  const alt = subs.find((sub) => sub !== "Aqua1") ?? subs[0];
  await say(alice, `/subloc ${alt}`);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(alt);
  expect(await alice.evaluate(() => (window as any).mo.app.settings.last_sublocation)).toBe(alt);
  await alice.evaluate(
    (owner) =>
      (window as any).mo.app.addInventoryItem({
        name: "Lamp",
        description: "A small lamp",
        imageLink: "",
        owner,
      }),
    aliceNick,
  );

  await alice.reload();
  await expect(alice.locator("#login-username")).toBeVisible();
  await expect(alice.locator("#login-username")).toHaveValue(aliceNick);
  await alice.locator("#btn-login-settings").click();
  await expect(alice.locator("#modal-root")).toContainText("Settings");
  await expect(alice.locator("#modal-root label.check", { hasText: "RPG mode" }).locator("input")).toBeChecked();
  await alice.locator('#modal-root .settings-tabs button[data-tab="sound"]').click();
  await expect(
    alice.locator("#modal-root .slider-row", { hasText: "Blip volume" }).locator('input[type="range"]'),
  ).toHaveValue("25");
  await alice.locator('#modal-root .settings-tabs button[data-tab="other"]').click();
  await expect(alice.locator("#modal-root label.check", { hasText: "Instant text" }).locator("input")).toBeChecked();
  await expect(
    alice.locator("#modal-root .slider-row", { hasText: "Textbox speed" }).locator('input[type="range"]'),
  ).toHaveValue("10");
  await expect(
    alice.locator("#modal-root .slider-row", { hasText: "Textbox transparency" }).locator('input[type="range"]'),
  ).toHaveValue("40");
  await closeTop(alice);

  const secondNick = uniqueName("Alice");
  await login(alice, secondNick);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(alt);
  expect(
    await alice.evaluate(() =>
      (window as any).mo.app.inventory.some((item: { name: string }) => item.name === "Lamp"),
    ),
  ).toBe(true);
  await alice.keyboard.press("Alt+i");
  await expect(alice.locator("#modal-root .inventory-list")).toContainText("Lamp");
  await closeTop(alice);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
