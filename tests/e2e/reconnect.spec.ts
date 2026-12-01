import { test, expect } from "./fixtures";
import { login, makeClient, say, uniqueName, waitForPeers, waitForUser } from "./helpers";

type LocalSnapshot = {
  username: string;
  character: string;
  chosenSprite: string;
  chosenPosition: string;
  chosenOption: number;
  dance: boolean;
  chosenSublocation: string;
  location: string;
};

test("a dropped socket reconnects and re-announces the current state", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  const subs: string[] = await alice.evaluate(() => (window as any).mo.app.assets.location("Hakuryou").subs);
  const alt = subs.find((sub) => sub !== "Aqua1") ?? subs[0];
  await say(alice, `/subloc ${alt}`);
  await expect
    .poll(() => alice.evaluate(() => (window as any).mo.app.local.chosenSublocation))
    .toBe(alt);
  await alice.evaluate(async () => {
    const app = (window as any).mo.app;
    await app.selectCharacter("Narrator");
    app.setPosition("right");
    app.setFlip(true);
  });
  await alice.waitForTimeout(300);
  await alice.evaluate(() => (window as any).mo.app.setDance(true));

  const snapshot = (page: typeof alice): Promise<LocalSnapshot> =>
    page.evaluate(() => {
      const local = (window as any).mo.app.local;
      return {
        username: local.username,
        character: local.character,
        chosenSprite: local.chosenSprite,
        chosenPosition: local.chosenPosition,
        chosenOption: local.chosenOption,
        dance: local.dance,
        chosenSublocation: local.chosenSublocation,
        location: local.location,
      };
    });
  const before = await snapshot(alice);
  expect(before.character).toBe("Narrator");
  expect(before.chosenPosition).toBe("right");
  expect(before.chosenOption).toBe(0);
  expect(before.dance).toBe(true);
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.users.get(nick)?.character, aliceNick))
    .toBe("Narrator");

  await alice.evaluate(() => {
    const irc = (window as any).mo.app.irc;
    irc.ws.close();
  });
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.connected)).toBe(false);
  expect(await alice.evaluate(() => (window as any).mo.app.users.size)).toBe(0);
  expect(
    await alice.evaluate(() => {
      const slots = (window as any).mo.app.slots as Map<
        string,
        { left: string[]; center: string[]; right: string[]; overlay: string[] }
      >;
      return [...slots.values()].reduce(
        (count, lists) => count + lists.left.length + lists.center.length + lists.right.length + lists.overlay.length,
        0,
      );
    }),
  ).toBe(0);
  await expect(alice.locator("#conn")).toContainText("Reconnecting");

  await expect(alice.locator("#conn")).toContainText("Connected", { timeout: 15_000 });
  const after = await snapshot(alice);
  expect(after.username).toBe(before.username);
  expect(after.character).toBe(before.character);
  expect(after.chosenSprite).toBe(before.chosenSprite);
  expect(after.chosenPosition).toBe(before.chosenPosition);
  expect(after.chosenOption).toBe(before.chosenOption);
  expect(after.dance).toBe(before.dance);
  expect(after.chosenSublocation).toBe(before.chosenSublocation);
  expect(after.location).toBe(before.location);
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.users.has(nick), bobNick))
    .toBe(true);
  await expect
    .poll(() =>
      bob.evaluate(
        (nick) => {
          const user = (window as any).mo.app.users.get(nick);
          if (!user) return null;
          return {
            character: user.character,
            position: user.position,
            sprite: user.currentSprite,
            option: user.spriteOption,
            dance: user.dance,
            sub: user.sublocation,
            location: user.location,
          };
        },
        after.username,
      ),
    )
    .toEqual({
      character: before.character,
      position: before.chosenPosition,
      sprite: before.chosenSprite,
      option: before.chosenOption,
      dance: before.dance,
      sub: before.chosenSublocation,
      location: before.location,
    });

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("Disconnect returns to the login screen and allows a fresh login", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await alice.locator("#menu-btn-2").click();
  await alice.getByRole("button", { name: "Disconnect" }).click();
  await expect(alice.locator("#login-screen")).toBeVisible();
  await expect(alice.locator("#main-screen")).toBeHidden();
  await expect(alice.locator("#login-username")).toHaveValue(aliceNick);
  await expect(alice.locator("#login-status")).toContainText("Disconnected.");
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.connected)).toBe(false);
  expect(await alice.evaluate(() => (window as any).mo.app.local)).toBeNull();
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.users.has(nick), aliceNick))
    .toBe(false);

  await login(alice, aliceNick);
  await expect(alice.locator("#main-screen")).toBeVisible();
  await waitForUser(bob, aliceNick);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
