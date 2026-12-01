import { test, expect } from "@playwright/test";
import {
  clearAudio,
  installAudioSpy,
  login,
  makePage,
  uniqueName,
  waitForAudio,
  waitForPeers,
} from "./helpers";

test("items can be created, presented, received and replaced", async ({ browser }) => {
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const alice = await makePage(browser, "Alice", errors, failed, installAudioSpy);
  const bob = await makePage(browser, "Bob", errors, failed, installAudioSpy);
  await login(alice, aliceNick);
  await login(bob, bobNick);
  await waitForPeers(alice, aliceNick, bob, bobNick);
  const imageUrl = new URL("/assets/characters/RedHerring/avatar.png", alice.url()).toString();

  const field = (page: typeof alice, label: string) =>
    page.locator("#modal-root label.field", { hasText: label }).locator("input");
  const closeTop = async (page: typeof alice) => page.locator("#modal-root .modal-close").last().click();

  await alice.keyboard.press("Alt+i");
  await expect(alice.locator("#modal-root")).toContainText("Inventory");
  await expect(alice.locator("#modal-root")).toContainText("Your inventory is empty.");
  await alice.getByRole("button", { name: "+ New item" }).click();
  await expect(alice.locator("#modal-root")).toContainText("Create item");
  await field(alice, "Name").fill("Sword");
  await field(alice, "Description").fill("A shiny sword");
  await field(alice, "Image link").fill(imageUrl);
  await alice.getByRole("button", { name: "Create" }).click();

  await expect(alice.locator("#modal-root .modal h2").last()).toHaveText("Inventory");
  await expect(alice.locator("#modal-root .inventory-list")).toContainText("Sword");
  await expect(alice.locator("#modal-root .modal")).toHaveCount(1);
  await expect(alice.locator('#toolbar-item option[value="Sword"]')).toHaveCount(1);
  await closeTop(alice);

  await clearAudio(bob);
  await alice.selectOption("#toolbar-item", "Sword");
  await expect(alice.locator("#modal-root")).toContainText(`Sword created by ${aliceNick}`);
  await expect(alice.locator("#modal-root .item-image")).toHaveAttribute("src", imageUrl);
  await expect(alice.locator("#main-log")).toContainText("presented Sword.");
  await expect(bob.locator("#modal-root")).toContainText(`Sword created by ${aliceNick}`);
  await expect(bob.locator("#modal-root .item-desc")).toHaveText("A shiny sword");
  await expect(bob.locator("#modal-root .item-image")).toHaveAttribute("src", imageUrl);
  await expect(bob.locator("#main-log")).toContainText(
    `${aliceNick}: presented Sword and it was added to your inventory.`,
  );
  await waitForAudio(bob, "/sounds/general/takethat.mp3");
  await expect(bob.locator('#toolbar-item option[value="Sword"]')).toHaveCount(1);

  await closeTop(bob);
  await bob.keyboard.press("Alt+i");
  await expect(bob.locator("#modal-root .inventory-list")).toContainText("Sword");
  await bob.locator("#modal-root .inventory-name", { hasText: "Sword" }).click();
  await expect(bob.locator("#modal-root")).toContainText(`Sword created by ${aliceNick}`);
  await closeTop(bob);
  await closeTop(bob);

  await closeTop(alice);
  await alice.keyboard.press("Alt+i");
  await alice.getByRole("button", { name: "+ New item" }).click();
  await field(alice, "Name").fill("Sword");
  await field(alice, "Description").fill("An updated sword");
  await field(alice, "Image link").fill(imageUrl);
  await alice.getByRole("button", { name: "Create" }).click();
  await expect(alice.locator("#modal-root .modal h2").last()).toHaveText("Inventory");
  expect(
    await alice.evaluate(() => (window as any).mo.app.inventory.filter((item: { name: string }) => item.name === "Sword").length),
  ).toBe(1);
  await closeTop(alice);
  await alice.selectOption("#toolbar-item", "Sword");
  await expect(bob.locator("#modal-root .item-desc")).toHaveText("An updated sword");
  expect(
    await bob.evaluate(() => (window as any).mo.app.inventory.filter((item: { name: string }) => item.name === "Sword").length),
  ).toBe(1);
  await closeTop(bob);
  await closeTop(alice);

  await alice.keyboard.press("Alt+i");
  await alice.getByRole("button", { name: "+ New item" }).click();
  await field(alice, "Name").fill("x".repeat(420));
  await alice.getByRole("button", { name: "Create" }).click();
  await expect(alice.locator("#toast")).toHaveText(
    "Name + description + link + owner must be 420 characters or fewer.",
  );
  await closeTop(alice);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});
