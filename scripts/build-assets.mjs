#!/usr/bin/env node
/**
 * Build the static asset manifest for Mystery Online Web.
 *
 * The desktop client reads folders from disk. Browsers cannot, so this script
 * scans an asset source (a MysteryOnline checkout or an asset host folder),
 * copies the files into `public/assets` and writes JSON manifests.
 *
 * Usage:
 *   node scripts/build-assets.mjs [--source ../mo-ref] [--out public/assets] [--no-copy]
 *
 * Only run this against assets you are allowed to use. The upstream repo is
 * GPL-3.0 but its art belongs to the community creators; see the README.
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const source = path.resolve(arg("--source", process.env.MO_ASSETS || "../mo-ref"));
const out = path.resolve(arg("--out", "public/assets"));
const noCopy = args.includes("--no-copy");

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png"]);
const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac", ".m4a"]);

function log(...a) {
  console.log("[assets]", ...a);
}
function fail(msg) {
  console.error("[assets] ERROR:", msg);
  process.exit(1);
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

/** Minimal INI reader (sections, `key = value`, ; and # comments). */
function readIni(file) {
  const text = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const sections = {};
  let current = sections;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith(";") || line.startsWith("#")) continue;
    const sec = line.match(/^\[(.+)\]$/);
    if (sec) {
      current = sections[sec[1].trim()] = sections[sec[1].trim()] || {};
      continue;
    }
    // Python's configparser (used by Kivy) accepts both `key = value` and
    // `key: value`. Some community settings.ini files use the colon form.
    const pair = line.match(/^([^=:]+?)\s*[=:]\s*(.*)$/);
    if (!pair) continue;
    const key = pair[1].trim();
    let value = pair[2].trim();
    // Strip a trailing inline comment only when it is clearly one.
    value = value.replace(/\s+;[^;]*$/, "");
    current[key] = value;
  }
  return sections;
}

/** Read PNG dimensions from the IHDR chunk. */
function pngSize(file) {
  const buf = fs.readFileSync(file);
  if (buf.length < 24 || buf.toString("ascii", 1, 4) !== "PNG") {
    throw new Error(`not a PNG: ${file}`);
  }
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function readAtlas(file, kind) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const regions = {};
  const sheets = {};
  for (const [sheet, entries] of Object.entries(raw)) {
    const sheetPath = path.join(path.dirname(file), sheet);
    if (!fs.existsSync(sheetPath)) {
      log(`warning: ${file} references missing sheet ${sheet}`);
      continue;
    }
    const { width: sheetW, height: sheetH } = pngSize(sheetPath);
    sheets[sheet] = { width: sheetW, height: sheetH };
    for (const [name, box] of Object.entries(entries)) {
      if (!Array.isArray(box) || box.length < 4) continue;
      const [x, y, w, h] = box.map(Number);
      // Kivy atlases use a bottom-left origin.
      regions[name] = { sheet, x, y: sheetH - y - h, w, h };
    }
  }
  return { kind, sheets, regions };
}

function readMusicList(file) {
  const buf = fs.readFileSync(file);
  let text;
  if (buf[0] === 0xff && buf[1] === 0xfe) text = buf.toString("utf16le", 2);
  else if (buf[0] === 0xfe && buf[1] === 0xff) {
    text = Buffer.from(buf.subarray(2)).swap16().toString("utf16le");
  } else text = buf.toString("utf8").replace(/^\uFEFF/, "");
  text = text.replace(/^\uFEFF/, "");

  const sections = [];
  let section = null;
  let subsection = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line.length < 3) continue;
    if (line.startsWith("[") && line.endsWith("]")) {
      section = { name: line.slice(1, -1), subsections: [], tracks: [] };
      sections.push(section);
      subsection = null;
      continue;
    }
    if (line.startsWith("<") && line.endsWith(">")) {
      if (!section) {
        section = { name: "Music", subsections: [], tracks: [] };
        sections.push(section);
      }
      subsection = { name: line.slice(1, -1), items: [] };
      section.subsections.push(subsection);
      continue;
    }
    if (!section) {
      section = { name: "Music", subsections: [], tracks: [] };
      sections.push(section);
    }
    if (line.startsWith("\\")) {
      // The desktop file closes labels with a backslash; Python's universal
      // newline handling removes it with the line ending. Match that here.
      const item = { type: "label", text: line.slice(1).replace(/\\$/, "") };
      if (subsection) subsection.items.push(item);
      else section.tracks.push(item);
      continue;
    }
    const colon = line.indexOf(":");
    if (colon < 0) continue;
    const name = line.slice(0, colon).trim();
    const url = line.slice(colon + 1).trim();
    if (!name || !url) continue;
    const item = { type: "track", name, url };
    if (subsection) subsection.items.push(item);
    else section.tracks.push(item);
  }
  return sections;
}

if (!fs.existsSync(source)) fail(`asset source not found: ${source}`);
for (const required of ["characters/RedHerring", "characters/Narrator", "locations/Hakuryou"]) {
  if (!fs.existsSync(path.join(source, required))) {
    fail(`missing mandatory asset folder ${required} in ${source}`);
  }
}

fs.mkdirSync(out, { recursive: true });

if (!noCopy) {
  for (const dir of ["characters", "locations", "sounds", "misc_img"]) {
    const src = path.join(source, dir);
    if (fs.existsSync(src)) {
      fs.cpSync(src, path.join(out, dir), { recursive: true });
      log(`copied ${dir}/`);
    }
  }
  for (const file of ["help.txt", "rules.txt", "musiclist.txt"]) {
    const src = path.join(source, file);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(out, file));
  }
}

// --- characters -----------------------------------------------------------
const charRoot = path.join(source, "characters");
const characterIndex = [];
for (const entry of fs.readdirSync(charRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const name = entry.name;
  const dir = path.join(charRoot, name);
  const iniPath = path.join(dir, "settings.ini");
  const avatar = path.join(dir, "avatar.png");
  let ini = {};
  try {
    ini = readIni(iniPath);
  } catch {
    log(`warning: ${name} has no readable settings.ini, skipping`);
    continue;
  }
  const ch = ini.character || {};
  const series = splitList(ch.series || "OC");
  const mainSeries = series[0] || "OC";
  const extraSeries = series.slice(1);
  const spritesName = ch.sprites || "sprites.atlas";
  const iconsName = ch.icons || "icons.atlas";
  const spritesPath = path.join(dir, spritesName);
  const iconsPath = path.join(dir, iconsName);

  let sprites = { kind: "sprites", sheets: {}, regions: {} };
  let icons = { kind: "icons", sheets: {}, regions: {} };
  try {
    if (fs.existsSync(spritesPath)) sprites = readAtlas(spritesPath, "sprites");
    if (fs.existsSync(iconsPath)) icons = readAtlas(iconsPath, "icons");
  } catch (err) {
    log(`warning: ${name} atlas problem: ${err.message}`);
  }

  const nsfw = splitList((ini.nsfw || {}).sprites);
  const cg = splitList((ini.CG || {}).sprites);
  // Spoiler keys map to [mainSeries, ...extraSeries] in sorted key order.
  const spoiler = {};
  const spoilerSection = ini.spoiler || {};
  const spoilerKeys = Object.keys(spoilerSection).sort();
  const spoilerSeries = [mainSeries, ...extraSeries];
  spoilerKeys.forEach((key, i) => {
    const s = spoilerSeries[i];
    if (s) spoiler[s] = splitList(spoilerSection[key]);
  });

  const meta = {
    name,
    display: ch.name || name,
    series: mainSeries,
    extraSeries,
    link: ch.download || "",
    version: ch.ver || ch.version || "",
    avatar: fs.existsSync(avatar) ? `characters/${name}/avatar.png` : null,
    sprites,
    icons,
    nsfw,
    spoiler,
    cg,
  };
  fs.writeFileSync(path.join(out, "characters", name, "character.json"), JSON.stringify(meta));
  characterIndex.push({
    name,
    display: meta.display,
    series: meta.series,
    extraSeries,
    link: meta.link,
    version: meta.version,
    avatar: meta.avatar,
    spriteCount: Object.keys(sprites.regions).length,
  });
  log(`character ${name}: ${Object.keys(sprites.regions).length} sprites, ${Object.keys(icons.regions).length} icons`);
}
characterIndex.sort((a, b) => a.name.localeCompare(b.name));

// --- locations ------------------------------------------------------------
const locRoot = path.join(source, "locations");
const locations = {};
for (const entry of fs.readdirSync(locRoot, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const name = entry.name;
  const dir = path.join(locRoot, name);
  const files = {};
  const foreground = {};
  for (const file of fs.readdirSync(dir)) {
    const ext = path.extname(file).toLowerCase();
    if (!IMAGE_EXT.has(ext)) continue;
    const base = file.slice(0, -ext.length);
    if (base.endsWith("_foreground")) {
      foreground[base.slice(0, -"_foreground".length)] = `locations/${name}/${file}`;
    } else {
      files[base] = `locations/${name}/${file}`;
    }
  }
  const subs = Object.keys(files).sort();
  if (!subs.length) {
    log(`warning: location ${name} has no sublocations, skipping`);
    continue;
  }
  locations[name] = { subs, files, foreground };
  log(`location ${name}: ${subs.length} sublocations`);
}

// --- sounds ---------------------------------------------------------------
const sounds = { general: {}, sfx: [] };
const generalDir = path.join(source, "sounds", "general");
if (fs.existsSync(generalDir)) {
  for (const file of fs.readdirSync(generalDir).sort()) {
    if (AUDIO_EXT.has(path.extname(file).toLowerCase())) {
      sounds.general[file.replace(/\.[^.]+$/, "")] = `sounds/general/${file}`;
    }
  }
}
const sfxDir = path.join(source, "sounds", "sfx");
if (fs.existsSync(sfxDir)) {
  sounds.sfx = fs
    .readdirSync(sfxDir)
    .filter((f) => f.toLowerCase().endsWith(".wav"))
    .sort();
}

// --- music list -----------------------------------------------------------
let musicList = null;
// Prefer the source checkout, but allow the copy already tracked in the output
// tree so the music index survives source trees that omit musiclist.txt.
const sourceMusicSrc = path.join(source, "musiclist.txt");
const outputMusicSrc = path.join(out, "musiclist.txt");
const musicSrc = fs.existsSync(sourceMusicSrc) ? sourceMusicSrc : outputMusicSrc;
if (fs.existsSync(musicSrc)) {
  const sections = readMusicList(musicSrc);
  fs.writeFileSync(path.join(out, "musiclist.json"), JSON.stringify(sections));
  musicList = "musiclist.json";
  log(`music list: ${sections.length} sections`);
}

const manifest = {
  version: 1,
  generated: new Date().toISOString(),
  source: path.basename(source),
  characters: characterIndex,
  locations,
  sounds,
  musicList,
  misc: {
    textbox: "misc_img/TextBox.png",
    boxChar: "misc_img/BoxChar.png",
    title: "misc_img/MOTitle.png",
    missingno: "misc_img/Missingno.jpg",
    loginBg: "misc_img/loginBG.jpg",
    background: "misc_img/background.jpg",
    transparent: "misc_img/transparent.png",
  },
};
fs.writeFileSync(path.join(out, "manifest.json"), JSON.stringify(manifest, null, 2));
log(`wrote ${path.relative(process.cwd(), path.join(out, "manifest.json"))} (${characterIndex.length} characters, ${Object.keys(locations).length} locations)`);
