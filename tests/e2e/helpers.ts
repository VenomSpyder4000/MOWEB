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

// Chromium's headless audio device can fail under parallel/context churn. This is
// emitted by the browser itself, not the app, so it must not mask real errors.
const IGNORED_CONSOLE_ERRORS = [
  "The AudioContext encountered an error from the audio device or the WebAudio renderer.",
];

export async function makePage(
  browser: Browser,
  name: string,
  errors: string[],
  failed: string[],
  setup?: (page: Page) => Promise<void>,
): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`${name} pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() !== "error") return;
    const text = message.text();
    if (IGNORED_CONSOLE_ERRORS.some((ignored) => text.includes(ignored))) return;
    errors.push(`${name} console: ${text}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
  });
  if (setup) await setup(page);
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

export async function sendOoc(page: Page, text: string): Promise<void> {
  const input = page.locator('#right-panel input[placeholder^="OOC"]');
  await input.fill(text);
  await input.press("Enter");
}

export async function waitForOoc(page: Page, text: string): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(
        (expected) => (window as any).mo.ui.oocEntries.some((entry: { text: string }) => entry.text === expected),
        text,
      ),
    )
    .toBe(true);
}

export async function installAudioSpy(page: Page): Promise<void> {
  await page.addInitScript(() => {
    (window as any).__audioPlayed = [];
    const originalPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      (window as any).__audioPlayed.push(this.src);
      return originalPlay.call(this).catch(() => undefined);
    };
  });
}

export async function clearAudio(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as any).__audioPlayed = [];
  });
}

export async function audioSources(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as any).__audioPlayed as string[]);
}

export async function waitForAudio(page: Page, suffix: string): Promise<void> {
  await expect.poll(async () => (await audioSources(page)).some((src) => src.endsWith(suffix))).toBe(true);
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
