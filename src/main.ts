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
        "Add character and location folders under public/assets/ and make sure the asset server is running (npm run dev or npm run preview). " +
        "If this site is hosted from dist/, /assets/characters must point to public/assets/characters (see README → Hosting).",
    );
  }
  // Handy for debugging from the console; no application logic depends on it.
  (window as unknown as { mo: { app: App; ui: UI } }).mo = { app, ui };
}

void boot();
