import { test, expect } from "./fixtures";
import { login, makePage, uniqueName } from "./helpers";

test("narrow screens stack the panels without horizontal clipping", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const alice = await makePage(browser, "Alice", errors, failed);
  await alice.setViewportSize({ width: 375, height: 800 });

  const card = await alice.locator(".login-card").boundingBox();
  expect(card).not.toBeNull();
  expect(card!.x).toBeGreaterThanOrEqual(0);
  expect(card!.x + card!.width).toBeLessThanOrEqual(376);

  await login(alice, uniqueName("Alice"));
  const center = await alice.locator(".center-col").boundingBox();
  const left = await alice.locator(".left-col").boundingBox();
  const right = await alice.locator(".right-col").boundingBox();
  expect(center).not.toBeNull();
  expect(left).not.toBeNull();
  expect(right).not.toBeNull();
  for (const box of [center!, left!, right!]) {
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(376);
  }
  expect(left!.y).toBeGreaterThanOrEqual(center!.y + center!.height - 1);
  expect(right!.y).toBeGreaterThanOrEqual(left!.y + left!.height - 1);
  await expect(alice.locator("#msg-input")).toBeVisible();
  await expect(alice.locator("#send-btn")).toBeVisible();
  await expect(alice.locator("#stage-wrap")).toBeVisible();

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
