import { test, expect } from "./fixtures";
import {
  audioSources,
  clearAudio,
  installAudioSpy,
  login,
  makePage,
  uniqueName,
  waitForAudio,
  waitForPeers,
} from "./helpers";

test("PMs show unread, play one alert per burst, and open/close with sounds", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await alice.locator('#right-tabs button[data-tab="online"]').click();
  await bob.locator('#right-tabs button[data-tab="online"]').click();
  const bobRowOnAlice = alice.locator(".online-row", { hasText: bobNick });
  const aliceRowOnBob = bob.locator(".online-row", { hasText: aliceNick });
  const bobPmButton = aliceRowOnBob.getByRole("button", { name: "PM", exact: true });

  await bobRowOnAlice.getByRole("button", { name: "PM", exact: true }).click();
  await expect(alice.locator("#modal-root")).toContainText("Private messages");
  await expect(alice.locator("#modal-root .pm-convo", { hasText: bobNick })).toBeVisible();
  await clearAudio(alice);
  await clearAudio(bob);

  const alicePmInput = alice.locator("#modal-root .pm-input-row input");
  await alicePmInput.fill("hello pm");
  await alicePmInput.press("Enter");
  await expect(alice.locator("#modal-root .pm-history")).toContainText("hello pm");
  await expect(bobPmButton).toHaveClass(/unread/);
  await waitForAudio(bob, "/sounds/general/codeccall.mp3");
  expect(
    (await audioSources(alice)).filter((src) => src.endsWith("/sounds/general/codeccall.mp3")).length,
  ).toBe(0);

  await bobPmButton.click();
  await expect(bob.locator("#modal-root")).toContainText("Private messages");
  await expect(bob.locator("#modal-root .pm-history")).toContainText("hello pm");
  await expect(bob.locator("#modal-root .pm-history .pm-avatar")).toHaveCount(1);
  await expect(bobPmButton).not.toHaveClass(/unread/);
  await waitForAudio(bob, "/sounds/general/codecopen.mp3");

  await clearAudio(alice);
  const bobPmInput = bob.locator("#modal-root .pm-input-row input");
  await bobPmInput.fill("reply pm");
  await bobPmInput.press("Enter");
  await expect(alice.locator("#modal-root .pm-history")).toContainText("reply pm");
  await expect(alice.locator("#modal-root .pm-history .pm-avatar")).toHaveCount(2);
  await expect(bob.locator("#modal-root .pm-history")).toContainText("reply pm");
  expect(
    (await audioSources(alice)).filter((src) => src.endsWith("/sounds/general/codeccall.mp3")).length,
  ).toBe(0);

  await clearAudio(bob);
  await bob.locator("#modal-root .modal-close").click();
  await expect(bob.locator("#modal-root .modal-backdrop")).toHaveCount(0);
  await waitForAudio(bob, "/sounds/general/codecover.mp3");
  await alice.locator("#modal-root .modal-close").click();
  await expect(alice.locator("#modal-root .modal-backdrop")).toHaveCount(0);

  await clearAudio(bob);
  await bobRowOnAlice.getByRole("button", { name: "PM", exact: true }).click();
  await expect(alice.locator("#modal-root")).toContainText("Private messages");
  const alicePmInputAgain = alice.locator("#modal-root .pm-input-row input");
  await alicePmInputAgain.fill("second pm");
  await alicePmInputAgain.press("Enter");
  await expect(bobPmButton).toHaveClass(/unread/);
  await waitForAudio(bob, "/sounds/general/codeccall.mp3");
  const codecCallsAfterSecond = (await audioSources(bob)).filter((src) =>
    src.endsWith("/sounds/general/codeccall.mp3"),
  ).length;
  expect(codecCallsAfterSecond).toBe(1);

  const beforeThird = await bob.evaluate(
    (nick) => (window as any).mo.app.conversations.get(nick)?.length ?? 0,
    aliceNick,
  );
  await alicePmInputAgain.fill("third pm");
  await alicePmInputAgain.press("Enter");
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.conversations.get(nick)?.length ?? 0, aliceNick))
    .toBe(beforeThird + 1);
  await bob.waitForTimeout(300);
  expect(
    (await audioSources(bob)).filter((src) => src.endsWith("/sounds/general/codeccall.mp3")).length,
  ).toBe(codecCallsAfterSecond);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
