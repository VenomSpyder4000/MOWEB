import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { createAssetIndex, dynamicAssetPayload } from "./scripts/asset-index.mjs";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Vite normally copies every file in `public/` into `dist/`. Character packs can
 * be many gigabytes, so the build never copies `public/assets/characters/`;
 * only the small assets the app needs go into `dist/`. The preview/static
 * server maps `/assets/characters/` to that folder.
 */
function publicAssets(): Plugin {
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

      // Character packs must never end up in dist/, even if a stale build left
      // them behind or emptyOutDir was disabled.
      for (const name of ["characters", "characters (1)"]) {
        const stale = path.join(outDir, "assets", name);
        if (fs.existsSync(stale)) {
          fs.rmSync(stale, { recursive: true, force: true });
          logger.info(`[assets] removed stale ${name}/ from dist/.`);
        }
      }

      let files = 0;
      let bytes = 0;

      const shouldCopy = (src: string): boolean => {
        const parts = path.relative(publicDir, src).split(path.sep);

        // Character packs are always served from public/assets/characters by
        // the preview/static server; never copy them into dist/.
        if (parts[0] === "assets" && (parts[1] === "characters" || parts[1] === "characters (1)")) {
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

      logger.info("[assets] copying public assets without character packs...");
      copyTree(publicDir, outDir);

      const assetsOut = path.join(outDir, "assets");
      const index = createAssetIndex(path.join(publicDir, "assets"), { logger });
      const manifest = index.manifest();
      fs.mkdirSync(assetsOut, { recursive: true });
      fs.writeFileSync(path.join(assetsOut, "manifest.json"), JSON.stringify(manifest, null, 2));
      if (manifest.musicList) {
        fs.writeFileSync(path.join(assetsOut, "musiclist.json"), JSON.stringify(index.musicListJson()));
      }

      logger.info(
        `[assets] copied ${files} file(s), ${formatBytes(bytes)}; manifest lists ` +
          `${manifest.characters.length} character(s) and ${Object.keys(manifest.locations).length} location(s).`,
      );
      logger.info(
        "[assets] dist/ never contains character packs; serve public/assets/characters " +
          "at /assets/characters (npm run preview does this).",
      );
    },
  };
}

/**
 * In dev, serve a manifest and character metadata generated from the folders
 * currently on disk. Vite's normal public-file middleware still serves avatars,
 * atlases, locations and audio; this only replaces the JSON index files.
 */
function dynamicAssets(): Plugin {
  let index: ReturnType<typeof createAssetIndex> | null = null;

  return {
    name: "mo-dynamic-assets",
    apply: "serve",
    configResolved(config) {
      index = createAssetIndex(path.join(config.publicDir, "assets"), { logger: config.logger });
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (!index || (req.method !== "GET" && req.method !== "HEAD")) return next();

        let pathname: string;
        try {
          pathname = new URL(req.url || "/", "http://localhost").pathname;
        } catch {
          return next();
        }

        let payload: unknown;
        try {
          payload = dynamicAssetPayload(pathname, index);
        } catch (error) {
          server.config.logger.error(
            `[assets] ${error instanceof Error ? error.message : String(error)}`,
          );
          return next();
        }
        if (payload === undefined) return next();

        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache");
        if (req.method === "HEAD") res.end();
        else res.end(JSON.stringify(payload));
      });
    },
  };
}

export default defineConfig({
  server: {
    port: 5173,
    host: "127.0.0.1",
  },
  build: {
    target: "es2022",
    copyPublicDir: false,
  },
  plugins: [publicAssets(), dynamicAssets()],
});
