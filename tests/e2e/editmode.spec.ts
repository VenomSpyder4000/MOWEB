import net from "node:net";
import { test, expect, type Page } from "./fixtures";
import { login, makeClient, say, uniqueName, waitForPeers, waitIdle } from "./helpers";

async function rawDesktopClient(channel: string): Promise<{ lines: string[]; close: () => void }> {
  return new Promise((resolve, reject) => {
    const lines: string[] = [];
    const nick = `Raw${Date.now().toString(36)}`.slice(0, 16);
    const socket = net.createConnection({ host: "127.0.0.1", port: 6667 }, () => {
      socket.write(`NICK ${nick}\r\nUSER raw 0 * :raw desktop\r\n`);
    });
    socket.setEncoding("utf8");
    let buffer = "";
    let joined = false;
    socket.on("data", (chunk) => {
      buffer += chunk;
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() ?? "";
      for (const line of parts) {
        lines.push(line);
        if (!joined && / 001 /.test(line)) socket.write(`JOIN ${channel}\r\n`);
        if (!joined && / 366 /.test(line)) {
          joined = true;
          resolve({ lines, close: () => socket.end() });
        }
      }
    });
    socket.on("error", reject);
  });
}

async function startEdit(page: Page): Promise<void> {
  await page.evaluate(() => (window as any).mo.ui.openSettings("display"));
  await page.locator("#modal-root button", { hasText: "Edit my character position" }).click();
  await expect(page.locator("#edit-overlay")).toBeVisible();
}

async function boxCenter(page: Page): Promise<{ x: number; y: number; width: number; height: number }> {
  const box = await page.locator("#edit-box").boundingBox();
  if (!box) throw new Error("edit box is not visible");
  return box;
}

async function stageScale(page: Page): Promise<number> {
  const stage = await page.locator("#stage").boundingBox();
  if (!stage) throw new Error("stage is not visible");
  return stage.width / 800;
}

async function dragStage(page: Page, dx: number, dy: number): Promise<void> {
  const box = await boxCenter(page);
  const k = await stageScale(page);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx * k, y + dy * k, { steps: 6 });
  await page.mouse.up();
}

async function transform(page: Page): Promise<{ x: number; y: number; scale: number; rotation: number }> {
  return page.evaluate(() => (window as any).mo.app.editTransform.transform);
}

test("edit mode moves in stage units at different scales and persists on apply", async ({ browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const failed: string[] = [];
  const nick = uniqueName("Edit");
  const page = await makeClient(browser, "Edit", nick, errors, failed);

  await startEdit(page);
  await dragStage(page, 100, -40);
  await expect.poll(async () => Math.round((await transform(page)).x)).toBe(100);
  await expect.poll(async () => Math.round((await transform(page)).y)).toBe(-40);

  await page.locator("#edit-cancel").click();
  await expect(page.locator("#edit-overlay")).toBeHidden();
  await expect(page.locator("#slot-center .sprite")).toHaveCSS("transform", "matrix(1, 0, 0, 1, -300, 0)");

  await page.setViewportSize({ width: 1000, height: 780 });
  await expect.poll(() => stageScale(page)).toBeLessThan(1);
  await startEdit(page);
  await dragStage(page, 100, -40);
  await expect.poll(async () => Math.round((await transform(page)).x)).toBe(100);
  await expect.poll(async () => Math.round((await transform(page)).y)).toBe(-40);

  // Shrink with a corner handle, then rotate with the top handle.
  const beforeScale = (await transform(page)).scale;
  const box = await boxCenter(page);
  const handle = await page.locator(".edit-handle.se").boundingBox();
  if (!handle) throw new Error("scale handle is missing");
  const pivotX = box.x + box.width / 2;
  const pivotY = box.y + box.height;
  const hx = handle.x + handle.width / 2;
  const hy = handle.y + handle.height / 2;
  await page.mouse.move(hx, hy);
  await page.mouse.down();
  await page.mouse.move(pivotX + (hx - pivotX) * 0.55, pivotY + (hy - pivotY) * 0.55, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await transform(page)).scale).toBeLessThan(beforeScale);

  const rotationBox = await boxCenter(page);
  const rotate = await page.locator(".edit-rotate").boundingBox();
  if (!rotate) throw new Error("rotate handle is missing");
  const rx = rotate.x + rotate.width / 2;
  const ry = rotate.y + rotate.height / 2;
  const rxPivotX = rotationBox.x + rotationBox.width / 2;
  const rxPivotY = rotationBox.y + rotationBox.height;
  const radius = Math.hypot(rx - rxPivotX, ry - rxPivotY);
  await page.mouse.move(rx, ry);
  await page.mouse.down();
  await page.mouse.move(rxPivotX + radius, rxPivotY, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await transform(page)).rotation).toBeGreaterThan(60);

  // Chat and sprite changes must not end the edit.
  await say(page, "chat while editing");
  await expect(page.locator("#main-log")).toContainText("chat while editing");
  await expect(page.locator("#edit-overlay")).toBeVisible();

  const beforeSpriteChange = await transform(page);
  const icons = page.locator("#icon-grid .icon-cell");
  if ((await icons.count()) > 1) {
    await icons.nth(1).click();
    await page.locator("#msg-input").press("Enter");
    await page.waitForTimeout(250);
    expect(await transform(page)).toEqual(beforeSpriteChange);
    await expect(page.locator("#edit-overlay")).toBeVisible();
  }

  const savedBeforeApply = await transform(page);
  await page.locator("#edit-apply").click();
  await expect(page.locator("#edit-overlay")).toBeHidden();
  await expect
    .poll(() => page.evaluate(() => (window as any).mo.app.settings.sprite_transforms.RedHerring))
    .toMatchObject(savedBeforeApply);

  await page.reload();
  await expect(page.locator("#login-username")).toBeVisible();
  await login(page, nick);
  await expect.poll(() => page.locator("#slot-center .sprite").evaluate((el) => (el as HTMLElement).style.transform)).toContain(
    "rotate(",
  );

  // Cancel restores the applied transform; Reset returns to identity.
  await startEdit(page);
  await dragStage(page, 20, 0);
  await page.locator("#edit-cancel").click();
  await expect
    .poll(() => page.evaluate(() => (window as any).mo.app.settings.sprite_transforms.RedHerring))
    .toMatchObject(savedBeforeApply);

  await startEdit(page);
  await page.locator("#edit-reset").click();
  await expect.poll(() => page.evaluate(() => (window as any).mo.app.settings.sprite_transforms.RedHerring)).toBeUndefined();
  await page.locator("#edit-apply").click();
  await expect(page.locator("#slot-center .sprite")).toHaveCSS("transform", "matrix(1, 0, 0, 1, -300, 0)");

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("shared transforms reach other clients, late joiners, and respect opt-out", async ({ browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const failed: string[] = [];
  const aliceNick = uniqueName("Alice");
  const bobNick = uniqueName("Bob");
  const carolNick = uniqueName("Carol");
  const alice = await makeClient(browser, "Alice", aliceNick, errors, failed);
  const bob = await makeClient(browser, "Bob", bobNick, errors, failed);
  await waitForPeers(alice, aliceNick, bob, bobNick);

  await alice.selectOption("#left-panel select >> nth=0", "left");
  await bob.selectOption("#left-panel select >> nth=0", "right");
  await say(alice, "Alice left");
  await expect(bob.locator("#text-content")).toContainText("Alice left");
  await waitIdle(bob);
  await say(bob, "Bob right");
  await expect(alice.locator("#text-content")).toContainText("Bob right");
  await waitIdle(alice);

  await startEdit(alice);
  await dragStage(alice, 90, -35);
  await expect
    .poll(() => bob.evaluate((nick) => (window as any).mo.app.remoteTransforms.get(nick.toLowerCase())?.transform.x, aliceNick))
    .toBe(90);
  await expect
    .poll(() => bob.locator("#slot-left .sprite").evaluate((el) => (el as HTMLElement).style.transform))
    .toContain("translate(90px, -35px)");
  await alice.locator("#edit-apply").click();

  const carol = await makeClient(browser, "Carol", carolNick, errors, failed);
  await waitForPeers(alice, aliceNick, carol, carolNick);
  await expect
    .poll(() => carol.evaluate((nick) => (window as any).mo.app.remoteTransforms.get(nick.toLowerCase())?.transform.x, aliceNick))
    .toBe(90);

  await alice.evaluate(() => (window as any).mo.app.setShareTransform(false));
  await expect
    .poll(() => carol.evaluate((nick) => (window as any).mo.app.remoteTransforms.has(nick.toLowerCase()), aliceNick))
    .toBe(false);
  await alice.evaluate(() => (window as any).mo.app.setShareTransform(true));
  await expect
    .poll(() => carol.evaluate((nick) => (window as any).mo.app.remoteTransforms.get(nick.toLowerCase())?.transform.x, aliceNick))
    .toBe(90);

  await bob.evaluate(() => (window as any).mo.app.setShowRemoteTransforms(false));
  await expect
    .poll(() => bob.locator("#slot-left .sprite").evaluate((el) => (el as HTMLElement).style.transform))
    .not.toContain("translate(90px");

  await alice.evaluate(async () => {
    const next = (window as any).mo.app.assets.characterIndex.find(
      (entry: { name: string }) => entry.name !== "RedHerring",
    );
    await (window as any).mo.app.selectCharacter(next.name);
    return next.name;
  });
  await expect
    .poll(() => carol.evaluate((nick) => (window as any).mo.app.remoteTransforms.has(nick.toLowerCase()), aliceNick))
    .toBe(false);

  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});

test("a desktop-style client in the main channel never sees transform lines", async ({ browser }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  const failed: string[] = [];
  const desktop = await rawDesktopClient("#mysterychannel");
  try {
    const alice = await makeClient(browser, "Alice", uniqueName("Alice"), errors, failed);
    await startEdit(alice);
    await dragStage(alice, 75, 25);
    await alice.locator("#edit-apply").click();
    await alice.waitForTimeout(700);
    expect(desktop.lines.filter((line) => line.includes("xf1"))).toEqual([]);
  } finally {
    desktop.close();
  }
  expect(errors, errors.join("\n")).toEqual([]);
  expect(failed, failed.join("\n")).toEqual([]);
});