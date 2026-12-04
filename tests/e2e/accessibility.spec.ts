import { test, expect } from "./fixtures";
import { login, makeClient, makePage, uniqueName, waitForPeers } from "./helpers";

test("logs are live regions and reduced motion renders text instantly", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed);
  await alice.emulateMedia({ reducedMotion: "reduce" });
  await login(alice, aliceNick);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await expect(alice.locator("#main-log")).toHaveAttribute("role", "log");
  await expect(alice.locator("#main-log")).toHaveAttribute("aria-live", "polite");
  await expect(alice.locator("#ooc-log")).toHaveAttribute("role", "log");
  await expect(alice.locator("#ooc-log")).toHaveAttribute("aria-live", "polite");
  await expect(alice.locator("#toast")).toHaveAttribute("role", "status");
  await expect(alice.locator("#login-status")).toHaveAttribute("role", "status");

  const rendered = await alice.evaluate(() => {
    const ui = (window as any).mo.ui;
    const text = `Reduced motion ${"x".repeat(160)}`;
    ui.displayText({
      username: "Bob",
      displayName: "Bob",
      content: text,
      colorId: 0,
      instantText: false,
      speed: 5,
      transparency: 60,
      suppressRainbow: false,
      rpgMode: false,
    });
    const content = document.getElementById("text-content")?.textContent ?? "";
    return { complete: content.includes(text), typing: ui.isTextboxDisplaying() };
  });
  expect(rendered.complete).toBe(true);
  expect(rendered.typing).toBe(false);

  await alice.locator('#right-tabs button[data-tab="online"]').click();
  await alice.locator(".online-row", { hasText: bobNick }).getByRole("button", { name: "PM", exact: true }).click();
  await expect(alice.locator("#modal-root .pm-chat")).toHaveAttribute("role", "log");
  await expect(alice.locator("#modal-root .pm-chat")).toHaveAttribute("aria-live", "polite");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("modals trap focus and restore it when closed", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const page = await makePage(browser, "Alice", errors, failed);
  const trigger = page.locator("#btn-login-settings");
  await trigger.focus();
  await trigger.click();

  const dialog = page.locator('#modal-root [role="dialog"]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const labelledBy = await dialog.getAttribute("aria-labelledby");
  expect(labelledBy).toBeTruthy();
  await expect(page.locator(`#${labelledBy}`)).toHaveCount(1);

  const insideDialog = () =>
    page.evaluate(() => !!document.activeElement?.closest('#modal-root [role="dialog"]'));
  expect(await insideDialog()).toBe(true);
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    expect(await insideDialog()).toBe(true);
  }
  await page.keyboard.press("Shift+Tab");
  expect(await insideDialog()).toBe(true);

  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
