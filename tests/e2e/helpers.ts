import { expect, type Browser, type Page } from "@playwright/test";

type MOApp = {
  queue: unknown[];
  hooks: { isTextboxDisplaying: () => boolean };
  users: Map<string, { position: string }>;
  local: { hasChoicePopup: boolean } | null;
  activeChoice: unknown;
};

export function uniqueName(prefix: string): string {
  return `${prefix}${Math.random().toString(36).slice(2, 6)}`.slice(0, 16);
}

export async function makePage(
  browser: Browser,
  name: string,
  errors: string[],
  failed: string[],
): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(`${name} console: ${message.text()}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  await page.goto("/");
  await expect(page.locator("#login-username")).toBeVisible();
  return page;
}

export async function login(page: Page, username: string): Promise<void> {
  await page.locator("#login-username").fill(username);
  await page.locator("#login-btn").click();
  await expect(page.locator("#main-screen")).toBeVisible();
  await expect(page.locator("#conn")).toContainText("Connected");
}

export async function makeClient(
  browser: Browser,
  label: string,
  username: string,
  errors: string[],
  failed: string[],
): Promise<Page> {
  const page = await makePage(browser, label, errors, failed);
  await login(page, username);
  return page;
}

export async function say(page: Page, text: string): Promise<void> {
  await page.locator("#msg-input").fill(text);
  await page.locator("#msg-input").press("Enter");
}

export async function waitIdle(page: Page): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const app = (window as unknown as { mo: { app: MOApp } }).mo.app;
          return app.queue.length === 0 && !app.hooks.isTextboxDisplaying();
        }),
      { timeout: 20_000 },
    )
    .toBe(true);
}

export async function waitForUser(page: Page, username: string): Promise<void> {
  await expect
    .poll(() => page.evaluate((name) => !!(window as any).mo.app.users.get(name), username))
    .toBe(true);
}

export async function waitForPeers(first: Page, firstNick: string, second: Page, secondNick: string): Promise<void> {
  await waitForUser(first, secondNick);
  await waitForUser(second, firstNick);
}

export function choiceModal(page: Page) {
  return page.locator("#modal-root .choice");
}

export function choiceButtons(page: Page) {
  return page.locator("#modal-root .choice-option");
}
