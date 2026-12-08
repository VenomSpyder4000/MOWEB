import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Vite normally copies every file in `public/` into `dist/`. Character packs can
 * be many gigabytes, so the default build leaves `public/assets/characters/`
 * in place and copies only the small assets the app needs. The preview/static
 * server maps `/assets/characters/` to that folder.
 *
 * `vite build --mode all` copies the character folders too, producing a
 * self-contained deployment.
 */
function publicAssets(includeCharacters: boolean): Plugin {
  let outDir = "";
  let publicDir = "";
  let logger = console;
  let shouldWrite = true;

  return {
    name: "mo-public-assets",
    apply: "build",
    configResolved(config) {
      outDir = config.build.outDir;
      publicDir = config.publicDir;
      logger = config.logger;
      shouldWrite = config.build.write !== false;
    },
    closeBundle() {
      if (!shouldWrite || !publicDir || !fs.existsSync(publicDir)) return;
      fs.mkdirSync(outDir, { recursive: true });

      let files = 0;
      let bytes = 0;

      const shouldCopy = (src: string): boolean => {
        const parts = path.relative(publicDir, src).split(path.sep);

        // Ignore the accidental duplicate folder created by downloading the
        // same character pack twice.
        if (parts[0] === "assets" && parts[1] === "characters (1)") return false;

        // Keep the whole character tree out of the default build. It is served
        // from public/assets/characters by the preview/static server instead.
        if (!includeCharacters && parts[0] === "assets" && parts[1] === "characters") {
          return false;
        }

        return path.basename(src) !== ".DS_Store";
      };

      const copyTree = (src: string, dest: string): void => {
        if (!shouldCopy(src)) return;
        const stat = fs.statSync(src);

        if (stat.isDirectory()) {
          fs.mkdirSync(dest, { recursive: true });
          for (const entry of fs.readdirSync(src)) {
            copyTree(path.join(src, entry), path.join(dest, entry));
          }
          return;
        }

        if (!stat.isFile()) return;
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.copyFileSync(src, dest);
        files += 1;
        bytes += stat.size;
      };

      logger.info(
        `[assets] copying public assets (${includeCharacters ? "including" : "excluding"} character packs)...`,
      );
      copyTree(publicDir, outDir);

      if (includeCharacters) {
        logger.info(`[assets] copied ${files} file(s), ${formatBytes(bytes)}.`);
        return;
      }

      const charactersDir = path.join(publicDir, "assets", "characters");
      const skippedCharacters = fs.existsSync(charactersDir)
        ? fs.readdirSync(charactersDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).length
        : 0;

      logger.info(
        `[assets] copied ${files} file(s), ${formatBytes(bytes)}; ` +
          `${skippedCharacters} character folder(s) stay in public/assets/characters.`,
      );
      logger.info(
        "[assets] serve that folder at /assets/characters (npm run preview does this), " +
          "or use npm run build:all for a self-contained dist.",
      );
    },
  };
}

export default defineConfig(({ mode }) => ({
  server: {
    port: 5173,
    host: "127.0.0.1",
  },
  build: {
    target: "es2022",
    copyPublicDir: false,
  },
  plugins: [publicAssets(mode === "all")],
}));
