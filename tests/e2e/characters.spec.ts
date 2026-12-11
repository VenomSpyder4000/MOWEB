import { test, expect } from "./fixtures";
import { login, makePage, uniqueName } from "./helpers";

test("character select, favorites and Alt+P survive a reload", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const secondNick = uniqueName("Alice");
  const alice = await makePage(browser, "Alice", errors, failed);

  await alice.locator("#btn-choose-char").click();
  await expect(alice.locator("#modal-root")).toContainText("Choose character");
  await alice.locator('#modal-root .char-cell[title="RedHerring"]').first().click({ button: "right" });
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.settings.fav_characters.includes("RedHerring")))
    .toBe(true);
  const favorites = alice.locator("#modal-root .char-section", { hasText: "Favorites" });
  await expect(favorites).toContainText("Red Herring");
  await expect(alice.locator('#modal-root .char-cell[title="RedHerring"]')).toHaveCount(2);

  await alice.locator('#modal-root .char-cell[title="Narrator"]').click();
  await expect(alice.locator("#modal-root .modal-backdrop")).toHaveCount(0);
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.loginCharacter)).toBe("Narrator");
  await expect(alice.locator("#login-char")).toContainText("Character: Narrator");

  await login(alice, aliceNick);
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.local.character)).toBe("Narrator");
  await expect(alice.locator("#slot-overlay")).toBeVisible();

  await alice.locator("#menu-btn-2").click();
  await alice.getByRole("button", { name: "Settings" }).click();
  await alice.locator('#modal-root .settings-tabs button[data-tab="favorites"]').click();
  await expect(
    alice.locator("#modal-root label.check", { hasText: "Red Herring" }).locator("input"),
  ).toBeChecked();
  const hill = alice
    .locator("#modal-root label.check")
    .filter({ hasText: /^\s*Hill\s*$/ })
    .locator("input");
  await hill.check();
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.settings.fav_subloc.includes("Hakuryou_Hill")))
    .toBe(true);
  await alice.locator("#modal-root .modal-close").click();
  await expect(alice.locator("#left-panel .subloc-select option").first()).toHaveText("Hill");

  await alice.reload();
  await expect(alice.locator("#login-char")).toContainText("Character: Narrator");
  await expect(alice.locator("#login-username")).toHaveValue(aliceNick);
  await login(alice, secondNick);
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.local.character)).toBe("Narrator");
  await expect(alice.locator("#left-panel .subloc-select option").first()).toHaveText("Hill");

  await alice.keyboard.press("Alt+p");
  await expect(alice.locator("#modal-root")).toContainText("Choose character");
  await expect(alice.locator("#modal-root .char-section", { hasText: "Favorites" })).toContainText(
    "Red Herring",
  );
  await expect(alice.locator('#modal-root .char-cell[title="RedHerring"]')).toHaveCount(2);
  await alice.locator('#modal-root .char-cell[title="RedHerring"]').first().click();
  await expect(alice.locator("#modal-root .modal-backdrop")).toHaveCount(0);
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.local.character)).toBe("RedHerring");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.settings.last_character))
    .toBe("RedHerring");
  await expect(alice.locator("#slot-overlay")).toBeHidden();

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("character search matches series names as well as character names", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const alice = await makePage(browser, "Alice", errors, failed);

  await alice.locator("#btn-choose-char").click();
  const modal = alice.locator("#modal-root");
  const search = modal.locator(".search-row input");
  const results = modal.locator(".char-section", { hasText: "Search results" });

  await search.fill("oc");
  await expect(results.locator('.char-cell[title="RedHerring"]')).toBeVisible();
  await expect(results.locator('.char-cell[title="Narrator"]')).toBeVisible();

  await search.fill("narr");
  await expect(results.locator('.char-cell[title="Narrator"]')).toBeVisible();
  await expect(results.locator('.char-cell[title="RedHerring"]')).toHaveCount(0);

  await search.fill("no-such-series");
  await expect(results.locator(".char-cell")).toHaveCount(0);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("long-press toggles a character favorite without selecting it", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const alice = await makePage(browser, "Alice", errors, failed);
  await alice.locator("#btn-choose-char").click();
  await expect(alice.locator("#modal-root")).toContainText("Choose character");

  const cell = alice.locator('#modal-root .char-cell[title="RedHerring"]').first();
  await cell.dispatchEvent("touchstart");
  await alice.waitForTimeout(650);
  await cell.dispatchEvent("touchend");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.settings.fav_characters.includes("RedHerring")))
    .toBe(true);
  await expect(alice.locator("#modal-root")).toContainText("Choose character");
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.loginCharacter)).toBe("RedHerring");

  const favorite = alice.locator('#modal-root .char-cell[title="RedHerring"]').first();
  await favorite.dispatchEvent("touchstart");
  await alice.waitForTimeout(650);
  await favorite.dispatchEvent("touchend");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.settings.fav_characters.includes("RedHerring")))
    .toBe(false);
  await expect(alice.locator("#modal-root")).toContainText("Choose character");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
