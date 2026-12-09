import { test, expect } from "./fixtures";
import { makeClient, say, uniqueName, waitForPeers } from "./helpers";

function slotHas(page: import("./fixtures").Page, nick: string): Promise<boolean> {
  return page.evaluate((name) => {
    const app = (window as any).mo.app;
    const slots = app.slots as Map<
      string,
      { left: string[]; center: string[]; right: string[]; overlay: string[] }
    >;
    return [...slots.values()].some((lists) =>
      lists.left.includes(name) ||
      lists.center.includes(name) ||
      lists.right.includes(name) ||
      lists.overlay.includes(name),
    );
  }, nick);
}

test("PART removes a user from the list and stage", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await bob.selectOption("#left-panel select >> nth=0", "left");
  await say(bob, "presence test");
  await expect.poll(() => slotHas(alice, bobNick)).toBe(true);

  await bob.evaluate(() => {
    const irc = (window as any).mo.app.irc;
    irc.sendRaw(`PART ${irc.channel} :bye`);
  });
  await expect.poll(() => alice.evaluate((nick) => (window as any).mo.app.users.has(nick), bobNick)).toBe(false);
  await expect.poll(() => slotHas(alice, bobNick)).toBe(false);
  await expect(alice.locator("#main-log")).toContainText(`${bobNick}: has disconnected.`);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("the online tab shows each user's character avatar below their username", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await bob.locator('#right-tabs button[data-tab="online"]').click();
  const aliceRow = bob.locator(".online-row", { hasText: aliceNick });
  const avatar = aliceRow.locator(".online-avatar");
  await expect(aliceRow.locator(".online-user")).toHaveText(aliceNick);
  await expect(aliceRow).toContainText("Red Herring");
  await expect(avatar).toBeVisible();
  await expect(avatar).toHaveAttribute("src", /characters\/RedHerring\/avatar\.png$/);

  const positions = await aliceRow.evaluate((row) => {
    const username = row.querySelector(".online-user")!.getBoundingClientRect();
    const image = row.querySelector(".online-avatar")!.getBoundingClientRect();
    return { usernameBottom: username.bottom, avatarTop: image.top };
  });
  expect(positions.avatarTop).toBeGreaterThanOrEqual(positions.usernameBottom - 1);

  await alice.evaluate(() => (window as any).mo.app.selectCharacter("Narrator"));
  await expect(avatar).toHaveAttribute("src", /characters\/Narrator\/avatar\.png$/);
  await expect(aliceRow).toContainText("Narrator");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("NICK renames a user in the list, stage and PM entries", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const newNick = uniqueName("Bobby");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await bob.selectOption("#left-panel select >> nth=0", "left");
  await say(bob, "presence test");
  await expect.poll(() => slotHas(alice, bobNick)).toBe(true);

  await alice.locator('#right-tabs button[data-tab="online"]').click();
  await alice.locator(".online-row", { hasText: bobNick }).getByRole("button", { name: "PM", exact: true }).click();
  const pmInput = alice.locator("#modal-root .pm-input-row input");
  await pmInput.fill("rename this conversation");
  await pmInput.press("Enter");
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.conversations.get(nick)?.length ?? 0, bobNick))
    .toBeGreaterThan(0);
  await alice.locator("#modal-root .modal-close").click();
  await expect(alice.locator("#modal-root .modal-backdrop")).toHaveCount(0);

  await bob.evaluate((nick) => {
    const irc = (window as any).mo.app.irc;
    irc.sendRaw(`NICK ${nick}`);
  }, newNick);
  await expect.poll(() => bob.evaluate(() => (window as any).mo.app.local.username)).toBe(newNick);
  await expect.poll(() => bob.evaluate(() => (window as any).mo.app.irc.nick)).toBe(newNick);
  await expect.poll(() => alice.evaluate((nick) => (window as any).mo.app.users.has(nick), newNick)).toBe(true);
  await expect.poll(() => alice.evaluate((nick) => (window as any).mo.app.users.has(nick), bobNick)).toBe(false);
  await expect.poll(() => slotHas(alice, newNick)).toBe(true);
  await expect.poll(() => slotHas(alice, bobNick)).toBe(false);
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.conversations.has(nick), newNick))
    .toBe(true);
  await expect
    .poll(() => alice.evaluate((nick) => (window as any).mo.app.conversations.has(nick), bobNick))
    .toBe(false);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("a self KICK returns the victim to the login screen", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await bob.evaluate((nick) => {
    const irc = (window as any).mo.app.irc;
    irc.sendRaw(`KICK ${irc.channel} ${nick} :test kick`);
  }, aliceNick);
  await expect(alice.locator("#login-screen")).toBeVisible();
  await expect(alice.locator("#main-screen")).toBeHidden();
  await expect(alice.locator("#login-status")).toContainText("kicked");
  await expect.poll(() => alice.evaluate(() => (window as any).mo.app.connected)).toBe(false);
  expect(await alice.evaluate(() => (window as any).mo.app.local)).toBeNull();
  await expect.poll(() => bob.evaluate((nick) => (window as any).mo.app.users.has(nick), aliceNick)).toBe(false);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
