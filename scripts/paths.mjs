import path from "node:path";
import { fileURLToPath } from "node:url";

/** Repository root (the folder that contains package.json and vite.config.ts). */
export const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Production build output; hosting tools default to this folder. */
export const distDir = path.join(repoRoot, "dist");

/**
 * Resolve a path the same way for the environment variable and the CLI flag:
 * relative paths are relative to the repository root, absolute paths are kept.
 */
export function resolveFromRepo(value) {
  return path.resolve(repoRoot, value);
}

/**
 * Folder that contains the character packs.
 *
 * `MOWEB_CHARACTERS_DIR` is mainly for hosts that keep the packs on an external
 * drive. Relative values are resolved against the repository, not the current
 * working directory, so `npm run build` behaves the same from any folder.
 */
export function charactersDir(env = process.env) {
  const configured = String(env.MOWEB_CHARACTERS_DIR || "").trim();
  return configured
    ? resolveFromRepo(configured)
    : path.join(repoRoot, "public", "assets", "characters");
}
