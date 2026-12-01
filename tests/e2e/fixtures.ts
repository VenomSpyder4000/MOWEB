import { test as base, expect } from "@playwright/test";

export const test = base;
export { expect };
export type { Page } from "@playwright/test";

// Specs create isolated contexts with browser.newContext(); close them after each
// test so pages, timers and audio contexts do not accumulate across the run.
test.afterEach(async ({ browser }) => {
  await Promise.all(browser.contexts().map((context) => context.close().catch(() => undefined)));
});
