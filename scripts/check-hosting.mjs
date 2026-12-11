#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { checkHosting } from "./hosting.mjs";
import { charactersDir, distDir } from "./paths.mjs";

export { checkHosting };

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  // Warnings only: a missing link never breaks the build or a deploy check.
  checkHosting({ distDir, charactersDir: charactersDir(), logger: console });
}
