import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { createAssetIndex } from "./asset-index.mjs";
import { charactersDir as defaultCharactersDir, distDir as defaultDistDir } from "./paths.mjs";

function info(logger, message) {
  const write = typeof logger?.info === "function" ? logger.info.bind(logger) : console.log;
  write(message);
}

function warn(logger, message) {
  const write = typeof logger?.warn === "function" ? logger.warn.bind(logger) : console.warn;
  write(message);
}

function safeStat(file) {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

function safeLstat(file) {
  try {
    return fs.lstatSync(file);
  } catch {
    return null;
  }
}

function removePathSafely(target) {
  const stat = safeLstat(target);
  if (!stat) return false;
  // Never recurse through a symlink/junction: that would delete the real packs.
  if (stat.isSymbolicLink() || !stat.isDirectory()) fs.unlinkSync(target);
  else fs.rmSync(target, { recursive: true, force: true });
  return true;
}

/** Remove stale real character folders left by old builds. Links are unlinked, never followed. */
export function cleanupStaleCharacterPaths(outDir, logger = console) {
  const assetsOut = path.join(outDir, "assets");
  for (const name of ["characters", "characters (1)"]) {
    const target = path.join(assetsOut, name);
    const stat = safeLstat(target);
    if (!stat) continue;
    try {
      removePathSafely(target);
      info(
        logger,
        stat.isSymbolicLink()
          ? `[assets] removed stale ${name} link from dist/.`
          : `[assets] removed stale ${name}/ from dist/.`,
      );
    } catch (error) {
      warn(
        logger,
        `[assets] could not remove stale ${name} from dist/: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}

/**
 * Create `dist/assets/characters` as a link to the source character folder.
 *
 * Returns true when the link is (or already was) correct. All failures are
 * warnings: a build without the link is still useful, and `npm run serve` can
 * map the folder explicitly.
 */
export function linkCharacters({
  distAssets,
  source,
  logger = console,
  symlinkSync = fs.symlinkSync,
}) {
  const linkPath = path.join(distAssets, "characters");
  let sourceReal;
  try {
    const sourcePath = path.resolve(source);
    const stat = fs.statSync(sourcePath);
    if (!stat.isDirectory()) {
      warn(logger, `[assets] character source ${sourcePath} is not a directory; skipping characters link.`);
      return false;
    }
    sourceReal = fs.realpathSync(sourcePath);
  } catch (error) {
    warn(
      logger,
      `[assets] character source ${path.resolve(source)} is missing; skipping characters link ` +
        `(${error instanceof Error ? error.message : String(error)}).`,
    );
    return false;
  }

  try {
    fs.mkdirSync(distAssets, { recursive: true });
    const current = safeLstat(linkPath);
    if (current) {
      let currentReal = "";
      try {
        currentReal = fs.realpathSync(linkPath);
      } catch {
        // A dangling link is removed below.
      }
      if (current.isSymbolicLink() && currentReal === sourceReal) {
        info(logger, `[assets] dist/assets/characters already points to ${sourceReal}.`);
        return true;
      }
      removePathSafely(linkPath);
    }

    const relative = path.relative(path.dirname(linkPath), sourceReal);
    const target = path.isAbsolute(relative) ? sourceReal : relative;
    symlinkSync(target, linkPath, "junction");
    info(logger, `[assets] dist/assets/characters -> ${target}`);
    return true;
  } catch (error) {
    warn(
      logger,
      `[assets] could not create dist/assets/characters link to ${sourceReal}: ` +
        `${error instanceof Error ? error.message : String(error)}. ` +
        "The build is still usable. Run `npm run serve`, add a web-server alias for " +
        "/assets/characters/ pointing at the character folder, or set MOWEB_CHARACTERS_DIR " +
        "to a filesystem that supports symlinks.",
    );
    return false;
  }
}

export function writeCharacterJsonEnabled(env = process.env) {
  const value = String(env.MOWEB_WRITE_CHARACTER_JSON ?? "")
    .trim()
    .toLowerCase();
  return !["0", "false", "no", "off"].includes(value);
}

function atlasMtime(dir) {
  let newest = 0;
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.toLowerCase().endsWith(".atlas")) continue;
      const stat = safeStat(path.join(dir, file));
      if (stat && stat.mtimeMs > newest) newest = stat.mtimeMs;
    }
  } catch {
    // Ignore unreadable folders; the index will report them if they matter.
  }
  return newest;
}

function needsCharacterJson(dir) {
  const target = path.join(dir, "character.json");
  const settings = safeStat(path.join(dir, "settings.ini"));
  if (!settings) return false;
  const current = safeLstat(target);
  if (!current || !current.isFile()) return true;
  return current.mtimeMs < Math.max(settings.mtimeMs, atlasMtime(dir));
}

function writeJsonAtomic(target, value) {
  const temp = path.join(
    path.dirname(target),
    `.character.json.${process.pid}.${Date.now().toString(36)}.tmp`,
  );
  try {
    fs.writeFileSync(temp, JSON.stringify(value));
    try {
      fs.renameSync(temp, target);
    } catch (error) {
      // Some Windows filesystems do not replace an existing file with rename.
      if (!fs.existsSync(target)) throw error;
      fs.unlinkSync(target);
      fs.renameSync(temp, target);
    }
  } finally {
    try {
      if (fs.existsSync(temp)) fs.unlinkSync(temp);
    } catch {
      // Best effort cleanup only.
    }
  }
}

/**
 * Write a static `character.json` next to each pack that has a newer
 * `settings.ini`/atlas, using the same indexer as the dev/preview server.
 * This makes characters work on a plain static server that cannot generate
 * JSON on demand.
 */
export function materializeCharacterJson({
  assetsDir,
  charactersDir,
  logger = console,
  enabled = true,
}) {
  const result = { written: 0, checked: 0, failed: 0 };
  if (!enabled) {
    info(logger, "[assets] character.json materialisation disabled.");
    return result;
  }

  const source = path.resolve(charactersDir);
  const stat = safeStat(source);
  if (!stat || !stat.isDirectory()) {
    warn(logger, `[assets] character source ${source} is missing; not writing character.json files.`);
    info(logger, `[assets] wrote ${result.written} character.json file(s)`);
    return result;
  }

  const index = createAssetIndex(assetsDir, { charactersDir: source, logger });
  let names;
  try {
    names = fs
      .readdirSync(source, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch (error) {
    warn(
      logger,
      `[assets] could not scan character source ${source}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    info(logger, `[assets] wrote ${result.written} character.json file(s)`);
    return result;
  }

  for (const name of names) {
    const dir = path.join(source, name);
    if (!needsCharacterJson(dir)) continue;
    result.checked += 1;
    let meta;
    try {
      meta = index.character(name);
      if (!meta) throw new Error("pack could not be indexed");
      writeJsonAtomic(path.join(dir, "character.json"), meta);
      result.written += 1;
    } catch (error) {
      result.failed += 1;
      warn(
        logger,
        `[assets] could not write character.json for ${name}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  info(logger, `[assets] wrote ${result.written} character.json file(s)`);
  return result;
}

function directorySize(dir) {
  let bytes = 0;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    const stat = safeLstat(file);
    if (!stat) continue;
    if (stat.isSymbolicLink()) {
      // Count only the link itself, never the (possibly 11 GB) target.
      bytes += stat.size;
    } else if (stat.isDirectory()) {
      bytes += directorySize(file);
    } else if (stat.isFile()) {
      bytes += stat.size;
    }
  }
  return bytes;
}

function formatBytes(bytes) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

function readManifest(distDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(distDir, "assets", "manifest.json"), "utf8"));
  } catch {
    return null;
  }
}

/**
 * Print a short, non-fatal report proving that a plain server rooted at dist/
 * can see the characters through the link. Used after `vite build` and by
 * `npm run check:hosting`.
 */
export function checkHosting({
  distDir = defaultDistDir,
  charactersDir = defaultCharactersDir(),
  logger = console,
} = {}) {
  const warnings = [];
  const report = (message) => info(logger, `[hosting] ${message}`);
  const issue = (message) => {
    warnings.push(message);
    warn(logger, `[hosting] warning: ${message}`);
  };

  try {
    const source = path.resolve(charactersDir);
    const linkPath = path.join(distDir, "assets", "characters");
    const linkStat = safeLstat(linkPath);

    if (!linkStat) {
      issue(`dist/assets/characters is missing; expected a link to ${source}.`);
    } else if (!linkStat.isSymbolicLink()) {
      issue(`dist/assets/characters is not a symlink/junction (expected ${source}).`);
    } else {
      try {
        const target = fs.readlinkSync(linkPath);
        const resolved = fs.realpathSync(linkPath);
        const sourceReal = fs.realpathSync(source);
        if (resolved === sourceReal) report(`characters link OK: dist/assets/characters -> ${target}`);
        else issue(`dist/assets/characters points to ${resolved}, expected ${sourceReal}.`);
      } catch (error) {
        issue(
          `dist/assets/characters is a broken link: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }

    const manifest = readManifest(distDir);
    const characters = Array.isArray(manifest?.characters) ? manifest.characters : null;
    if (!manifest) {
      issue("dist/assets/manifest.json is missing or unreadable.");
    } else if (!characters) {
      issue("dist/assets/manifest.json has no characters list.");
    } else {
      const missing = [];
      for (const entry of characters) {
        const name = entry && typeof entry.name === "string" ? entry.name : "";
        if (!name) continue;
        const file = path.join(linkPath, name, "character.json");
        const stat = safeStat(file);
        if (!stat || !stat.isFile()) missing.push(name);
      }
      if (missing.length) {
        const shown = missing.slice(0, 5).join(", ");
        issue(
          `${missing.length} manifest character(s) have no character.json through dist/` +
            (shown ? ` (${shown}${missing.length > 5 ? ", …" : ""})` : ""),
        );
      } else {
        report(`manifest lists ${characters.length} character(s); all have character.json.`);
      }
    }

    try {
      const red = path.join(linkPath, "RedHerring", "character.json");
      const data = fs.readFileSync(red);
      if (!data.length) throw new Error("file is empty");
      report("RedHerring/character.json is readable through dist/.");
    } catch (error) {
      issue(
        `RedHerring/character.json cannot be read through dist/: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    const bytes = directorySize(distDir);
    report(`dist/ size estimate: ${formatBytes(bytes)} (link not followed).`);
    return { ok: warnings.length === 0, warnings, distBytes: bytes, characters: characters?.length ?? 0 };
  } catch (error) {
    issue(`self-check failed: ${error instanceof Error ? error.message : String(error)}`);
    return { ok: false, warnings, distBytes: 0, characters: 0 };
  }
}
