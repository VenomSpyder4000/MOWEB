import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkHosting,
  cleanupStaleCharacterPaths,
  linkCharacters,
  materializeCharacterJson,
} from "../scripts/hosting.mjs";
import { charactersDir, repoRoot } from "../scripts/paths.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const roots: string[] = [];

function tempRoot(prefix = "mo-hosting-"): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  roots.push(root);
  return root;
}

function quietLogger(): { info: string[]; warn: string[]; logger: { info: (m: string) => void; warn: (m: string) => void } } {
  const info: string[] = [];
  const warn: string[] = [];
  return {
    info,
    warn,
    logger: {
      info: (message: string) => info.push(message),
      warn: (message: string) => warn.push(message),
    },
  };
}

function makeCharacter(dir: string, name: string, display = name): string {
  const character = path.join(dir, name);
  fs.mkdirSync(character, { recursive: true });
  fs.writeFileSync(
    path.join(character, "settings.ini"),
    `[character]\nname = ${display}\nseries = Test\nsprites = sprites.atlas\nicons = icons.atlas\n`,
  );
  fs.writeFileSync(path.join(character, "sprites-0.png"), PNG_1X1);
  fs.writeFileSync(path.join(character, "icons-0.png"), PNG_1X1);
  fs.writeFileSync(
    path.join(character, "sprites.atlas"),
    JSON.stringify({ "sprites-0.png": { 1: [0, 0, 1, 1] } }),
  );
  fs.writeFileSync(
    path.join(character, "icons.atlas"),
    JSON.stringify({ "icons-0.png": { 1: [0, 0, 1, 1] } }),
  );
  return character;
}

function get(port: number, pathname: string): Promise<{ status: number; body: Buffer }> {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: "127.0.0.1", port, path: pathname }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
  });
}

afterEach(() => {
  for (const root of roots.splice(0)) fs.rmSync(root, { recursive: true, force: true });
});

describe("character source paths", () => {
  it("uses public/assets/characters by default and resolves overrides from the repo root", () => {
    expect(charactersDir({})).toBe(path.join(repoRoot, "public", "assets", "characters"));
    expect(charactersDir({ MOWEB_CHARACTERS_DIR: "   " })).toBe(
      path.join(repoRoot, "public", "assets", "characters"),
    );
    expect(charactersDir({ MOWEB_CHARACTERS_DIR: "local/characters" })).toBe(
      path.join(repoRoot, "local", "characters"),
    );
    const absolute = path.join(os.tmpdir(), "mo-characters-absolute");
    expect(charactersDir({ MOWEB_CHARACTERS_DIR: absolute })).toBe(absolute);
  });
});

describe("dist/assets/characters link", () => {
  it("creates a relative link, stays idempotent and leaves the source alone", () => {
    const root = tempRoot();
    const source = path.join(root, "public", "assets", "characters");
    makeCharacter(source, "Test");
    const distAssets = path.join(root, "dist", "assets");
    const { logger, info } = quietLogger();

    expect(linkCharacters({ distAssets, source, logger })).toBe(true);
    const link = path.join(distAssets, "characters");
    expect(fs.lstatSync(link).isSymbolicLink()).toBe(true);
    expect(fs.readlinkSync(link)).toBe(path.relative(distAssets, source));
    expect(fs.existsSync(path.join(link, "Test", "settings.ini"))).toBe(true);

    expect(linkCharacters({ distAssets, source, logger })).toBe(true);
    expect(info.join("\n")).toContain("already points");
  });

  it("replaces a stale real characters directory without touching source packs", () => {
    const root = tempRoot();
    const source = path.join(root, "public", "assets", "characters");
    makeCharacter(source, "Test");
    fs.writeFileSync(path.join(source, "Test", "sentinel.txt"), "keep me");
    const distAssets = path.join(root, "dist", "assets");
    const stale = path.join(distAssets, "characters", "Old");
    fs.mkdirSync(stale, { recursive: true });
    fs.writeFileSync(path.join(stale, "copied.bin"), "old build copy");
    const { logger } = quietLogger();

    expect(linkCharacters({ distAssets, source, logger })).toBe(true);
    expect(fs.lstatSync(path.join(distAssets, "characters")).isSymbolicLink()).toBe(true);
    expect(fs.existsSync(path.join(distAssets, "characters", "Old"))).toBe(false);
    expect(fs.readFileSync(path.join(source, "Test", "sentinel.txt"), "utf8")).toBe("keep me");
  });

  it("replaces a wrong or dangling link", () => {
    const root = tempRoot();
    const source = path.join(root, "public", "assets", "characters");
    makeCharacter(source, "Test");
    const distAssets = path.join(root, "dist", "assets");
    fs.mkdirSync(distAssets, { recursive: true });
    const link = path.join(distAssets, "characters");
    fs.symlinkSync(path.join(root, "gone"), link, "junction");
    const { logger } = quietLogger();

    expect(linkCharacters({ distAssets, source, logger })).toBe(true);
    expect(fs.realpathSync(link)).toBe(fs.realpathSync(source));
  });

  it("warns and continues when the source is missing", () => {
    const root = tempRoot();
    const distAssets = path.join(root, "dist", "assets");
    const source = path.join(root, "missing-characters");
    const { logger, warn } = quietLogger();

    expect(linkCharacters({ distAssets, source, logger })).toBe(false);
    expect(fs.existsSync(path.join(distAssets, "characters"))).toBe(false);
    expect(warn.join("\n")).toContain("is missing");
  });

  it("falls back with instructions when symlink creation fails", () => {
    const root = tempRoot();
    const source = path.join(root, "public", "assets", "characters");
    makeCharacter(source, "Test");
    const distAssets = path.join(root, "dist", "assets");
    const { logger, warn } = quietLogger();
    let calls = 0;

    const result = linkCharacters({
      distAssets,
      source,
      logger,
      symlinkSync: () => {
        calls += 1;
        throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
      },
    });

    expect(result).toBe(false);
    expect(calls).toBe(1);
    expect(fs.existsSync(path.join(distAssets, "characters"))).toBe(false);
    const text = warn.join("\n");
    expect(text).toContain("npm run serve");
    expect(text).toContain("alias");
    expect(text).toContain("MOWEB_CHARACTERS_DIR");
  });

  it("never follows the link during stale cleanup or an empty-outDir rebuild", () => {
    const root = tempRoot();
    const source = path.join(root, "public", "assets", "characters");
    makeCharacter(source, "Test");
    const sentinel = path.join(source, "Test", "sentinel.txt");
    fs.writeFileSync(sentinel, "do not delete");
    const dist = path.join(root, "dist");
    const distAssets = path.join(dist, "assets");
    const { logger } = quietLogger();

    for (let i = 0; i < 3; i += 1) {
      linkCharacters({ distAssets, source, logger });
      expect(fs.existsSync(sentinel)).toBe(true);
      cleanupStaleCharacterPaths(dist, logger);
      expect(fs.existsSync(sentinel)).toBe(true);
      // Recreate the link, then remove dist/ recursively like Vite's
      // emptyOutDir would. A good implementation removes the link itself
      // instead of descending into the source folder.
      linkCharacters({ distAssets, source, logger });
      fs.rmSync(dist, { recursive: true, force: true });
      expect(fs.existsSync(sentinel)).toBe(true);
      expect(fs.existsSync(path.join(source, "Test", "settings.ini"))).toBe(true);
    }
  });
});

describe("character.json materialisation", () => {
  it("writes missing metadata, skips fresh files, rewrites stale files and reports broken packs", () => {
    const root = tempRoot();
    const assetsDir = path.join(root, "public", "assets");
    const source = path.join(assetsDir, "characters");
    const hero = makeCharacter(source, "Hero", "Hero Display");
    const { logger, info, warn } = quietLogger();

    const first = materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    expect(first).toEqual({ written: 1, checked: 1, failed: 0 });
    const heroJson = path.join(hero, "character.json");
    expect(JSON.parse(fs.readFileSync(heroJson, "utf8")).display).toBe("Hero Display");
    expect(fs.readFileSync(heroJson, "utf8")).not.toContain("\n");
    expect(info.join("\n")).toContain("[assets] wrote 1 character.json file(s)");

    const before = fs.statSync(heroJson).mtimeMs;
    const second = materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    expect(second.written).toBe(0);
    expect(fs.statSync(heroJson).mtimeMs).toBe(before);

    fs.writeFileSync(
      path.join(hero, "settings.ini"),
      `[character]\nname = Hero Updated\nseries = Test\nsprites = sprites.atlas\nicons = icons.atlas\n`,
    );
    const old = new Date(Date.now() - 10_000);
    fs.utimesSync(heroJson, old, old);
    const third = materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    expect(third.written).toBe(1);
    expect(JSON.parse(fs.readFileSync(heroJson, "utf8")).display).toBe("Hero Updated");

    const broken = path.join(source, "Broken");
    fs.mkdirSync(path.join(broken, "settings.ini"), { recursive: true });
    makeCharacter(source, "Second", "Second Display");
    const fourth = materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    expect(fourth.written).toBe(1);
    expect(fourth.failed).toBe(1);
    expect(warn.join("\n")).toContain("Broken");
    expect(fs.existsSync(path.join(source, "Second", "character.json"))).toBe(true);
    expect(fs.existsSync(path.join(broken, "character.json"))).toBe(false);

    const leftovers = fs.readdirSync(hero).filter((file) => file.endsWith(".tmp"));
    expect(leftovers).toEqual([]);
  });
});

describe("hosting self-check", () => {
  it("reports a working link and counts dist without following it", () => {
    const root = tempRoot();
    const assetsDir = path.join(root, "public", "assets");
    const source = path.join(assetsDir, "characters");
    makeCharacter(source, "RedHerring", "Red Herring");
    makeCharacter(source, "Other", "Other");
    fs.writeFileSync(path.join(source, "RedHerring", "large.bin"), Buffer.alloc(1024 * 1024));
    const { logger } = quietLogger();
    materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    const dist = path.join(root, "dist");
    const distAssets = path.join(dist, "assets");
    fs.mkdirSync(distAssets, { recursive: true });
    fs.writeFileSync(
      path.join(distAssets, "manifest.json"),
      JSON.stringify({ characters: [{ name: "RedHerring" }, { name: "Other" }] }),
    );
    linkCharacters({ distAssets, source, logger });

    const capture = quietLogger();
    const result = checkHosting({ distDir: dist, charactersDir: source, logger: capture.logger });
    const text = [...capture.info, ...capture.warn].join("\n");
    expect(result.ok).toBe(true);
    expect(result.warnings).toEqual([]);
    expect(result.characters).toBe(2);
    expect(result.distBytes).toBeLessThan(100 * 1024);
    expect(text).toContain("characters link OK");
    expect(text).toContain("all have character.json");
    expect(text).toContain("RedHerring/character.json is readable through dist/");
    expect(text).toContain("link not followed");
  });

  it("reports a broken setup without throwing", () => {
    const root = tempRoot();
    const dist = path.join(root, "dist");
    const distAssets = path.join(dist, "assets");
    fs.mkdirSync(path.join(distAssets, "characters"), { recursive: true });
    fs.writeFileSync(
      path.join(distAssets, "manifest.json"),
      JSON.stringify({ characters: [{ name: "Missing" }] }),
    );
    const capture = quietLogger();

    const result = checkHosting({
      distDir: dist,
      charactersDir: path.join(root, "characters"),
      logger: capture.logger,
    });
    const text = [...capture.info, ...capture.warn].join("\n");
    expect(result.ok).toBe(false);
    expect(result.warnings.length).toBeGreaterThan(0);
    expect(text).toContain("is not a symlink/junction");
    expect(text).toContain("Missing");
    expect(text).toContain("RedHerring/character.json cannot be read");
  });
});

describe("plain static server regression", () => {
  it("serves character JSON, atlases and PNGs through dist/ only", async () => {
    const root = tempRoot();
    const assetsDir = path.join(root, "public", "assets");
    const source = path.join(assetsDir, "characters");
    makeCharacter(source, "RedHerring", "Red Herring");
    const { logger } = quietLogger();
    materializeCharacterJson({ assetsDir, charactersDir: source, logger });
    const dist = path.join(root, "dist");
    const distAssets = path.join(dist, "assets");
    fs.mkdirSync(distAssets, { recursive: true });
    fs.writeFileSync(
      path.join(distAssets, "manifest.json"),
      JSON.stringify({ characters: [{ name: "RedHerring" }] }),
    );
    linkCharacters({ distAssets, source, logger });

    // Deliberately dumb: no asset index, only files below dist/. readFile
    // follows the characters link exactly like nginx, Caddy or python -m http.server.
    const server = http.createServer((req, res) => {
      let pathname: string;
      try {
        pathname = decodeURIComponent(new URL(req.url || "/", "http://localhost").pathname);
      } catch {
        res.writeHead(400);
        res.end();
        return;
      }
      const file = path.resolve(dist, `.${pathname}`);
      if (file !== dist && !file.startsWith(dist + path.sep)) {
        res.writeHead(403);
        res.end();
        return;
      }
      fs.readFile(file, (error, data) => {
        if (error) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.writeHead(200);
        res.end(data);
      });
    });

    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const address = server.address();
      if (!address || typeof address === "string") throw new Error("server did not bind to a port");
      const port = address.port;

      const manifest = await get(port, "/assets/manifest.json");
      expect(manifest.status).toBe(200);
      expect(JSON.parse(manifest.body.toString("utf8")).characters[0].name).toBe("RedHerring");

      const json = await get(port, "/assets/characters/RedHerring/character.json");
      expect(json.status).toBe(200);
      expect(JSON.parse(json.body.toString("utf8")).display).toBe("Red Herring");

      const atlas = await get(port, "/assets/characters/RedHerring/sprites.atlas");
      expect(atlas.status).toBe(200);
      expect(atlas.body.toString("utf8")).toContain("sprites-0.png");

      const png = await get(port, "/assets/characters/RedHerring/sprites-0.png");
      expect(png.status).toBe(200);
      expect(png.body.subarray(1, 4).toString("ascii")).toBe("PNG");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
