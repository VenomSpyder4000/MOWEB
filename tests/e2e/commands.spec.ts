import { test, expect } from "./fixtures";
import { makeClient, say, uniqueName } from "./helpers";

test("/refresh, Alt+R and /random work from the chat input", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);

  const refreshCount = () =>
    alice.evaluate(
      () =>
        (window as any).mo.ui.logEntries.filter(
          (entry: { text: string }) => entry.text === "Refreshed locations, characters, sounds and music.",
        ).length,
    );

  const expectedCharacter = await alice.evaluate(() => (window as any).mo.app.assets.characterIndex[0].name);
  await alice.evaluate(() => {
    Math.random = () => 0;
  });
  await say(alice, "/random char");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.character))
    .toBe(expectedCharacter);

  const expectedSublocation = await alice.evaluate(() => {
    const app = (window as any).mo.app;
    const subs: string[] = app.assets.location(app.local.location).subs;
    return subs[Math.floor(0.5 * subs.length)];
  });
  await alice.evaluate(() => {
    Math.random = () => 0.5;
  });
  await say(alice, "/random subloc");
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(expectedSublocation);

  await say(alice, "/refresh");
  await expect.poll(refreshCount).toBe(1);
  await alice.keyboard.press("Alt+r");
  await expect.poll(refreshCount).toBe(2);

  await alice.locator('#left-tabs button[data-tab="other"]').click();
  const refreshButton = alice.locator("#left-panel button", { hasText: "Refresh assets" });
  await expect(refreshButton).toBeVisible();
  await refreshButton.click();
  await expect.poll(refreshCount).toBe(3);

  await say(alice, "/random nonsense");
  await expect(alice.locator("#toast")).toContainText("Usage: /random char|subloc|music");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
