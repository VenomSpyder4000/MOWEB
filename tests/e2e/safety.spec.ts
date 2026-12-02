import { test, expect } from "./fixtures";
import {
  audioSources,
  clearAudio,
  installAudioSpy,
  makeClient,
  makePage,
  say,
  uniqueName,
  waitForAudio,
  waitForPeers,
  waitIdle,
} from "./helpers";

test("a mention plays the notification sound; a bare name does not", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await alice.locator("#login-username").fill(aliceNick);
  await alice.locator("#login-btn").click();
  await expect(alice.locator("#main-screen")).toBeVisible();
  await waitForPeers(alice, aliceNick, bob, bobNick);

  const notificationSources = async () =>
    (await audioSources(alice)).filter((src) => src.endsWith("/sounds/general/notification.mp3"));

  await clearAudio(alice);
  await say(bob, `@${aliceNick}`);
  await expect(alice.locator("#main-log")).toContainText(`@${aliceNick}`);
  await waitForAudio(alice, "/sounds/general/notification.mp3");
  expect(await notificationSources()).toHaveLength(1);

  await clearAudio(alice);
  await say(bob, `hi @${aliceNick}`);
  await expect(alice.locator("#main-log")).toContainText(`hi @${aliceNick}`);
  await waitIdle(alice);
  await alice.waitForTimeout(500);
  expect(await notificationSources()).toHaveLength(0);

  await say(bob, `hello @${aliceNick} `);
  await expect(alice.locator("#main-log")).toContainText(`hello @${aliceNick}`);
  await waitForAudio(alice, "/sounds/general/notification.mp3");
  expect(await notificationSources()).toHaveLength(1);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("NSFW and spoiler flags replace remote sprites and respect toggles", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await alice.evaluate(async () => {
    const app = (window as any).mo.app;
    const meta = await app.assets.character("Narrator");
    if (!meta.nsfw.includes("Narrator01")) meta.nsfw.push("Narrator01");
    meta.spoiler.TestSeries = ["Narrator02"];
  });
  await bob.evaluate(async () => {
    await (window as any).mo.app.selectCharacter("Narrator");
  });
  await say(bob, "nsfw test");
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.users.get(nick)?.currentSprite, bobNick))
    .toBe("Narrator01");
  const overlay = alice.locator("#slot-overlay .sprite");
  await expect(overlay).toHaveCSS("background-image", /RedHerring\/sprites-0\.png/);
  expect(await overlay.evaluate((element) => (element as HTMLElement).style.backgroundPosition)).toContain("-2410px");

  await alice.evaluate(() => (window as any).mo.app.updateSetting("nsfw_mode", false));
  await expect(overlay).toHaveCSS("background-image", /Narrator\/sprites-/);
  await alice.evaluate(() => (window as any).mo.app.updateSetting("nsfw_mode", true));
  await expect(overlay).toHaveCSS("background-image", /RedHerring\/sprites-0\.png/);

  await bob.evaluate(() => (window as any).mo.app.selectSprite("Narrator02"));
  await say(bob, "spoiler test");
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.users.get(nick)?.currentSprite, bobNick))
    .toBe("Narrator02");
  await expect(overlay).toHaveCSS("background-image", /RedHerring\/sprites-0\.png/);
  expect(await overlay.evaluate((element) => (element as HTMLElement).style.backgroundPosition)).toContain("-1808px");

  await alice.evaluate(() => (window as any).mo.app.updateSetting("whitelisted_series", ["TestSeries"]));
  await expect(overlay).toHaveCSS("background-image", /Narrator\/sprites-/);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
