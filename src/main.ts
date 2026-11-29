import "./styles.css";
import { App } from "./app";
import { UI } from "./ui";

async function boot(): Promise<void> {
  const app = new App();
  const ui = new UI(app);
  ui.mount();
  try {
    await app.init(ui);
    ui.onReady();
  } catch (err) {
    console.error(err);
    ui.fatal(
      `${err instanceof Error ? err.message : String(err)}\n\n` +
        "Build the asset folder first: npm run assets -- --source <path to a MysteryOnline checkout>",
    );
  }
  // Handy for debugging from the console; no application logic depends on it.
  (window as unknown as { mo: { app: App; ui: UI } }).mo = { app, ui };
}

void boot();
