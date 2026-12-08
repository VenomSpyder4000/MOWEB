import fs from "node:fs";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";

const SHIPPED_CHARACTERS = new Set(["Narrator", "RedHerring"]);

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`;
}

/**
 * Vite normally copies every file in `public/` into `dist/`. Local character
 * packs can be many gigabytes, so only copy the two characters this repo
 * ships unless the build is explicitly run with `--mode all`.
 */
function shippedPublicAssets(fullBuild: boolean): Plugin {
  let outDir = "";
  let publicDir = "";
  let logger = console;
  let shouldWrite = true;

  return {
    name: "mo-shipped-public-assets",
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
      let skippedCharacters = 0;

      const shouldCopy = (src: string): boolean => {
        const parts = path.relative(publicDir, src).split(path.sep);

        // Ignore the accidental duplicate folder created by downloading the
        // same character pack twice.
        if (parts[0] === "assets" && parts[1] === "characters (1)") return false;

        if (parts[0] === "assets" && parts[1] === "characters" && parts.length >= 3) {
          const name = parts[2];
          if (!fullBuild && !SHIPPED_CHARACTERS.has(name)) {
            if (parts.length === 3) skippedCharacters += 1;
            return false;
          }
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

      logger.info(`[assets] copying ${fullBuild ? "all" : "shipped"} public assets...`);
      copyTree(publicDir, outDir);

      const manifestPath = path.join(outDir, "assets", "manifest.json");
      if (!fullBuild && fs.existsSync(manifestPath)) {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8")) as {
          characters?: Array<{ name?: string }>;
        };
        if (Array.isArray(manifest.characters)) {
          manifest.characters = manifest.characters.filter(
            (character) => typeof character.name === "string" && SHIPPED_CHARACTERS.has(character.name),
          );
          fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
        }
      }

      const skipped = skippedCharacters ? `, skipped ${skippedCharacters} extra character folder(s)` : "";
      logger.info(`[assets] copied ${files} file(s), ${formatBytes(bytes)}${skipped}.`);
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
  plugins: [shippedPublicAssets(mode === "all")],
}));
