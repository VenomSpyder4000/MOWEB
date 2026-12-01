import { test, expect } from "@playwright/test";
import {
  choiceButtons,
  choiceModal,
  makeClient,
  say,
  uniqueName,
  waitForPeers,
  waitIdle,
} from "./helpers";

test.describe("choice answers", () => {
  test("a public answer posts the selected option as chat", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await say(alice, '/choice "Pick one" "Yes;No"');
    await expect(bob.locator("#modal-root")).toContainText(`Choice from ${aliceNick}`);
    await choiceButtons(bob).filter({ hasText: "Yes" }).click();

    await expect(alice.locator("#text-content")).toContainText("Yes");
    await waitIdle(alice);
    await expect(alice.locator("#main-log")).toContainText(`${bobNick}: Yes`);
    await expect(bob.locator("#main-log")).toContainText(`${bobNick}: Yes`);
    await expect(bob.locator("#modal-root .modal-backdrop")).toHaveCount(0);

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("a whisper is private and closing the popup refuses", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await say(alice, '/choice "Whisper?" "Yes;No"');
    await expect(bob.locator("#modal-root")).toContainText(`Choice from ${aliceNick}`);
    await choiceModal(bob).locator('input[type="checkbox"]').check();
    await choiceButtons(bob).filter({ hasText: "Yes" }).click();

    await expect(alice.locator("#main-log")).toContainText('whispered "Yes" to you.');
    await expect(alice.locator("#main-log")).not.toContainText(`${bobNick}: Yes`);

    await say(alice, '/choice "Refuse?" "Yes;No"');
    await expect(bob.locator("#modal-root")).toContainText(`Choice from ${aliceNick}`);
    await bob.locator("#modal-root .modal-close").click();
    await expect(bob.locator("#modal-root .modal-backdrop")).toHaveCount(0);
    await expect(alice.locator("#main-log")).toContainText("refused to answer.");

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });

  test("a second choice gets Busy without replacing the open popup", async ({ browser }) => {
    const errors: string[] = [];
    const failed: string[] = [];
    const aliceNick = uniqueName("Alice");
    const bobNick = uniqueName("Bob");
    const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
    const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
    await waitForPeers(alice, aliceNick, bob, bobNick);

    await say(alice, '/choice "First?" "Yes;No"');
    await expect(choiceModal(bob).locator(".choice-question")).toHaveText("First?");

    await say(alice, '/choice "Second?" "Yes;No"');
    await expect(alice.locator("#main-log")).toContainText("was busy and didn't receive the question.");
    await expect(choiceModal(bob).locator(".choice-question")).toHaveText("First?");
    await expect(bob.locator("#modal-root .choice")).toHaveCount(1);

    await bob.locator("#modal-root .modal-close").click();
    await expect(alice.locator("#main-log")).toContainText("refused to answer.");

    expect(errors, errors.join("\n")).toEqual([]);
    expect(failed, failed.join("\n")).toEqual([]);
  });
});
