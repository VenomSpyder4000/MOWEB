import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAssetIndex } from "../scripts/asset-index.mjs";

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

let root: string | null = null;

function makeCharacter(name: string, display: string): void {
  const dir = path.join(root!, "characters", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "settings.ini"),
    `[character]\nname = ${display}\nseries = Test\nsprites = sprites.atlas\nicons = icons.atlas\n`,
  );
  fs.writeFileSync(path.join(dir, "sprites-0.png"), PNG_1X1);
  fs.writeFileSync(path.join(dir, "icons-0.png"), PNG_1X1);
  fs.writeFileSync(path.join(dir, "sprites.atlas"), JSON.stringify({ "sprites-0.png": { 1: [0, 0, 1, 1] } }));
  fs.writeFileSync(path.join(dir, "icons.atlas"), JSON.stringify({ "icons-0.png": { 1: [0, 0, 1, 1] } }));
}

describe("dynamic asset index", () => {
  afterEach(() => {
    if (root) fs.rmSync(root, { recursive: true, force: true });
    root = null;
  });

  it("discovers characters, locations, sounds and music added while running", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mo-assets-"));
    makeCharacter("Hero", "Hero Display");

    const location = path.join(root, "locations", "Test Place");
    fs.mkdirSync(location, { recursive: true });
    fs.writeFileSync(path.join(location, "Room.png"), PNG_1X1);
    fs.writeFileSync(path.join(location, "Room_foreground.png"), PNG_1X1);

    fs.mkdirSync(path.join(root, "sounds", "general"), { recursive: true });
    fs.mkdirSync(path.join(root, "sounds", "sfx"), { recursive: true });
    fs.writeFileSync(path.join(root, "sounds", "general", "blip.ogg"), "");
    fs.writeFileSync(path.join(root, "sounds", "sfx", "found.wav"), "");
    fs.writeFileSync(
      path.join(root, "musiclist.txt"),
      "[Section]\n<Subsection>\nTrack Name: https://example.com/track.ogg\n",
    );

    const index = createAssetIndex(root);
    const first = index.manifest();
    expect(first.characters.map((character: { name: string }) => character.name)).toEqual(["Hero"]);
    expect(first.characters[0].display).toBe("Hero Display");
    expect(first.characters[0].spriteCount).toBe(1);
    expect(first.locations["Test Place"]).toEqual({
      subs: ["Room"],
      files: { Room: "locations/Test Place/Room.png" },
      foreground: { Room: "locations/Test Place/Room_foreground.png" },
    });
    expect(first.sounds.general).toEqual({ blip: "sounds/general/blip.ogg" });
    expect(first.sounds.sfx).toEqual(["found.wav"]);
    expect(first.musicList).toBe("musiclist.json");

    expect(index.character("Hero")?.display).toBe("Hero Display");
    expect(index.musicListJson()).toEqual([
      {
        name: "Section",
        subsections: [
          {
            name: "Subsection",
            items: [{ type: "track", name: "Track Name", url: "https://example.com/track.ogg" }],
          },
        ],
        tracks: [],
      },
    ]);

    makeCharacter("Added Later", "Added Later Display");
    const second = index.manifest();
    expect(second.characters.map((character: { name: string }) => character.name)).toEqual([
      "Added Later",
      "Hero",
    ]);
    expect(index.character("Added Later")?.display).toBe("Added Later Display");
  });

  it("accepts an external character directory override", () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "mo-assets-"));
    const assets = path.join(root, "assets");
    fs.mkdirSync(assets, { recursive: true });
    const external = path.join(root, "characters");
    makeCharacter("Offsite", "Offsite Display");

    const index = createAssetIndex(assets, { charactersDir: external });
    expect(index.manifest().characters.map((character: { name: string }) => character.name)).toEqual([
      "Offsite",
    ]);
    expect(index.character("Offsite")?.display).toBe("Offsite Display");
  });
});
