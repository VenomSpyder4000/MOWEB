import { test as base, expect, type Browser } from "@playwright/test";

type Isolation = { isolatedBrowser: void };

export const test = base.extend<Isolation>({
  // Specs create isolated contexts with browser.newContext(). An auto fixture
  // runs for every test and closes contexts before and after it, so a page from
  // a prior test cannot stay connected and answer the next test's IRC handshake.
  isolatedBrowser: [
    async ({ browser }, use) => {
      await closeContexts(browser);
      await use();
      await closeContexts(browser);
    },
    { auto: true },
  ],
});

export { expect };
export type { Page } from "@playwright/test";

async function closeContexts(browser: Browser): Promise<void> {
  await Promise.all(browser.contexts().map((context) => context.close().catch(() => undefined)));
}
