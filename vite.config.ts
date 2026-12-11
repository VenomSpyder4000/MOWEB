import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import { createAssetIndex, dynamicAssetPayload } from "./scripts/asset-index.mjs";
import {
  checkHosting,
  cleanupStaleCharacterPaths,
  linkCharacters,
  materializeCharacterJson,
  writeCharacterJsonEnabled,
} from "./scripts/hosting.mjs";
import { charactersDir } from "./scripts/paths.mjs";

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

const ASSET_MIME = new Map(
  Object.entries({
    ".json": "application/json; charset=utf-8",
    ".atlas": "text/plain; charset=utf-8",
    ".ini": "text/plain; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".svg": "image/svg+xml",
    ".ico": "image/x-icon",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
  }),
);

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
      // them behind or emptyOutDir was disabled. Never recurse through a link.
      cleanupStaleCharacterPaths(outDir, logger);

      const assetsSource = path.join(publicDir, "assets");
      const sourceCharacters = charactersDir();
      materializeCharacterJson({
        assetsDir: assetsSource,
        charactersDir: sourceCharacters,
        logger,
        enabled: writeCharacterJsonEnabled(),
      });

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
      const index = createAssetIndex(assetsSource, { logger, charactersDir: sourceCharacters });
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

      // A plain server rooted at dist/ can follow this link, so characters do
      // not need copying or a web-server alias.
      linkCharacters({ distAssets: assetsOut, source: sourceCharacters, logger });
      logger.info(
        "[assets] dist/ never contains character packs; dist/assets/characters is a link to " +
          `${sourceCharacters} (npm run preview/serve maps it explicitly).`,
      );
      checkHosting({ distDir: outDir, charactersDir: sourceCharacters, logger });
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
  let sourceCharacters = "";

  return {
    name: "mo-dynamic-assets",
    apply: "serve",
    configResolved(config) {
      sourceCharacters = charactersDir();
      index = createAssetIndex(path.join(config.publicDir, "assets"), {
        logger: config.logger,
        charactersDir: sourceCharacters,
      });
    },
    configureServer(server) {
      // Generated JSON first, so a stale on-disk character.json does not win
      // over a newer settings.ini/atlas in dev.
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

      // Vite only serves publicDir. Map character files from charactersDir()
      // too, so `npm run dev` works when MOWEB_CHARACTERS_DIR points elsewhere.
      const prefix = "/assets/characters/";
      server.middlewares.use((req, res, next) => {
        if ((req.method !== "GET" && req.method !== "HEAD") || !sourceCharacters) return next();
        let pathname: string;
        try {
          pathname = new URL(req.url || "/", "http://localhost").pathname;
        } catch {
          return next();
        }
        if (!pathname.startsWith(prefix)) return next();

        let rel: string;
        try {
          rel = decodeURIComponent(pathname.slice(prefix.length));
        } catch {
          return next();
        }
        const file = path.resolve(sourceCharacters, rel);
        if (file !== sourceCharacters && !file.startsWith(sourceCharacters + path.sep)) {
          res.statusCode = 403;
          res.end("Forbidden");
          return;
        }

        let stat;
        try {
          stat = fs.statSync(file);
        } catch {
          return next();
        }
        if (!stat.isFile()) return next();

        res.statusCode = 200;
        res.setHeader("Content-Type", ASSET_MIME.get(path.extname(file).toLowerCase()) || "application/octet-stream");
        res.setHeader("Content-Length", String(stat.size));
        res.setHeader("Cache-Control", "no-cache");
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        fs.createReadStream(file).pipe(res);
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
