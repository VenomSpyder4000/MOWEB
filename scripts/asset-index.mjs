import fs from "node:fs";
import path from "node:path";

const IMAGE_EXT = new Set([".jpg", ".jpeg", ".png"]);
const AUDIO_EXT = new Set([".wav", ".mp3", ".ogg", ".flac", ".m4a"]);

const MISC = {
  textbox: "misc_img/TextBox.png",
  boxChar: "misc_img/BoxChar.png",
  title: "misc_img/MOTitle.png",
  missingno: "misc_img/Missingno.jpg",
  loginBg: "misc_img/loginBG.jpg",
  background: "misc_img/background.jpg",
  transparent: "misc_img/transparent.png",
};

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
    value = value.replace(/\s+;[^;]*$/, "");
    current[key] = value;
  }
  return sections;
}

/** Read PNG dimensions from the IHDR chunk without loading the whole file. */
function pngSize(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(24);
    const read = fs.readSync(fd, buf, 0, 24, 0);
    if (read < 24 || buf.toString("ascii", 1, 4) !== "PNG") {
      throw new Error(`not a PNG: ${file}`);
    }
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } finally {
    fs.closeSync(fd);
  }
}

function splitList(value) {
  return String(value || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function readAtlas(file, kind, warn) {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  const regions = {};
  const sheets = {};
  for (const [sheet, entries] of Object.entries(raw)) {
    const sheetPath = path.join(path.dirname(file), sheet);
    if (!fs.existsSync(sheetPath)) {
      warn?.(`${file} references missing sheet ${sheet}`);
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

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function statSafe(file) {
  try {
    return fs.statSync(file);
  } catch {
    return null;
  }
}

function dirNames(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
}

function isSafeName(name) {
  return (
    typeof name === "string" &&
    name.length > 0 &&
    name !== "." &&
    name !== ".." &&
    !name.includes("/") &&
    !name.includes("\\")
  );
}

function isAtlas(value) {
  return Boolean(
    value &&
      typeof value === "object" &&
      value.sheets &&
      typeof value.sheets === "object" &&
      value.regions &&
      typeof value.regions === "object",
  );
}

function emptyAtlas(kind) {
  return { kind, sheets: {}, regions: {} };
}

function indexEntry(meta) {
  return {
    name: meta.name,
    display: meta.display,
    series: meta.series,
    extraSeries: meta.extraSeries,
    link: meta.link,
    version: meta.version,
    avatar: meta.avatar,
    spriteCount: Object.keys(meta.sprites?.regions ?? {}).length,
  };
}

function normalizeMeta(name, dir, value) {
  const avatarPath = path.join(dir, "avatar.png");
  return {
    name,
    display: typeof value.display === "string" && value.display ? value.display : name,
    series: typeof value.series === "string" && value.series ? value.series : "OC",
    extraSeries: Array.isArray(value.extraSeries)
      ? value.extraSeries.filter((series) => typeof series === "string")
      : [],
    link: typeof value.link === "string" ? value.link : "",
    version: typeof value.version === "string" ? value.version : "",
    avatar:
      typeof value.avatar === "string"
        ? value.avatar
        : fs.existsSync(avatarPath)
          ? `characters/${name}/avatar.png`
          : null,
    sprites: isAtlas(value.sprites) ? value.sprites : emptyAtlas("sprites"),
    icons: isAtlas(value.icons) ? value.icons : emptyAtlas("icons"),
    nsfw: Array.isArray(value.nsfw) ? value.nsfw.filter((entry) => typeof entry === "string") : [],
    spoiler:
      value.spoiler && typeof value.spoiler === "object" && !Array.isArray(value.spoiler)
        ? value.spoiler
        : {},
    cg: Array.isArray(value.cg) ? value.cg.filter((entry) => typeof entry === "string") : [],
  };
}

function deriveMeta(name, dir, warn) {
  let ini;
  try {
    ini = readIni(path.join(dir, "settings.ini"));
  } catch {
    return null;
  }

  const ch = ini.character || {};
  const series = splitList(ch.series || "OC");
  const mainSeries = series[0] || "OC";
  const extraSeries = series.slice(1);
  const spritesPath = path.join(dir, ch.sprites || "sprites.atlas");
  const iconsPath = path.join(dir, ch.icons || "icons.atlas");

  let sprites = emptyAtlas("sprites");
  let icons = emptyAtlas("icons");
  try {
    if (fs.existsSync(spritesPath)) sprites = readAtlas(spritesPath, "sprites", warn);
    if (fs.existsSync(iconsPath)) icons = readAtlas(iconsPath, "icons", warn);
  } catch (error) {
    warn?.(`${name} atlas problem: ${error instanceof Error ? error.message : String(error)}`);
  }

  const nsfw = splitList((ini.nsfw || {}).sprites);
  const cg = splitList((ini.CG || {}).sprites);
  const spoiler = {};
  const spoilerSection = ini.spoiler || {};
  const spoilerKeys = Object.keys(spoilerSection).sort();
  const spoilerSeries = [mainSeries, ...extraSeries];
  spoilerKeys.forEach((key, i) => {
    const entry = spoilerSeries[i];
    if (entry) spoiler[entry] = splitList(spoilerSection[key]);
  });

  const avatarPath = path.join(dir, "avatar.png");
  return {
    name,
    display: ch.name || name,
    series: mainSeries,
    extraSeries,
    link: ch.download || "",
    version: ch.ver || ch.version || "",
    avatar: fs.existsSync(avatarPath) ? `characters/${name}/avatar.png` : null,
    sprites,
    icons,
    nsfw,
    spoiler,
    cg,
  };
}

function atlasMtime(dir) {
  let mtime = 0;
  try {
    for (const file of fs.readdirSync(dir)) {
      if (!file.toLowerCase().endsWith(".atlas")) continue;
      const stat = statSafe(path.join(dir, file));
      if (stat && stat.mtimeMs > mtime) mtime = stat.mtimeMs;
    }
  } catch {
    // ignore
  }
  return mtime;
}

function sourceMtime(dir) {
  const dirStat = statSafe(dir);
  let mtime = dirStat ? dirStat.mtimeMs : 0;
  for (const name of ["settings.ini", "character.json"]) {
    const stat = statSafe(path.join(dir, name));
    if (stat && stat.mtimeMs > mtime) mtime = stat.mtimeMs;
  }
  const atlas = atlasMtime(dir);
  if (atlas > mtime) mtime = atlas;
  return mtime;
}

/**
 * Build a live view of the asset tree. Results are cached until the relevant
 * files change, so adding a folder is picked up without restarting a server.
 */
export function createAssetIndex(assetsDir, { logger = console, charactersDir: charactersOverride } = {}) {
  const charactersDir = charactersOverride
    ? path.resolve(charactersOverride)
    : path.join(assetsDir, "characters");
  const locationsDir = path.join(assetsDir, "locations");
  const soundsDir = path.join(assetsDir, "sounds");
  const musicTxt = path.join(assetsDir, "musiclist.txt");
  const musicJson = path.join(assetsDir, "musiclist.json");

  const characterCache = new Map();
  const warned = new Set();
  let baseCache = { mtimeMs: -1, size: -1, value: null };
  let musicCache = { key: "", value: [] };

  function warnOnce(key, message) {
    if (warned.has(key)) return;
    warned.add(key);
    const write = typeof logger?.warn === "function" ? logger.warn.bind(logger) : console.warn;
    write(`[assets] ${message}`);
  }

  function readBaseManifest() {
    const file = path.join(assetsDir, "manifest.json");
    const stat = statSafe(file);
    if (!stat) return null;
    if (baseCache.mtimeMs === stat.mtimeMs && baseCache.size === stat.size) return baseCache.value;
    const value = readJson(file);
    baseCache = { mtimeMs: stat.mtimeMs, size: stat.size, value };
    return value;
  }

  function loadMeta(name, dir) {
    const characterPath = path.join(dir, "character.json");
    const settingsPath = path.join(dir, "settings.ini");
    const characterStat = statSafe(characterPath);
    const settingsStat = statSafe(settingsPath);
    const atlasTime = atlasMtime(dir);
    const fresh =
      characterStat &&
      (!settingsStat || characterStat.mtimeMs >= Math.max(settingsStat.mtimeMs, atlasTime));

    if (fresh) {
      const value = readJson(characterPath);
      if (value && isAtlas(value.sprites) && isAtlas(value.icons)) {
        return normalizeMeta(name, dir, value);
      }
    }

    if (settingsStat) {
      const value = deriveMeta(name, dir, (message) => warnOnce(`${name}:atlas`, message));
      if (value) return value;
    }

    if (characterStat) {
      const value = readJson(characterPath);
      if (value) return normalizeMeta(name, dir, value);
    }

    return null;
  }

  function characterInfo(name) {
    if (!isSafeName(name)) return null;
    const dir = path.join(charactersDir, name);
    const stat = statSafe(dir);
    if (!stat || !stat.isDirectory()) return null;

    const mtime = sourceMtime(dir);
    const cached = characterCache.get(name);
    if (cached && cached.sourceMtime === mtime && cached.meta !== undefined) return cached;

    const meta = loadMeta(name, dir);
    const entry = cached?.entry ?? (meta ? indexEntry(meta) : null);
    const info = { sourceMtime: mtime, meta, entry };
    characterCache.set(name, info);
    return info;
  }

  function scanCharacters() {
    const base = readBaseManifest();
    const baseByName = new Map(
      (Array.isArray(base?.characters) ? base.characters : [])
        .filter((entry) => entry && typeof entry.name === "string")
        .map((entry) => [entry.name, entry]),
    );
    const baseTime = Date.parse(base?.generated ?? "") || 0;
    const characters = [];

    for (const name of dirNames(charactersDir)) {
      const dir = path.join(charactersDir, name);
      const mtime = sourceMtime(dir);
      const cached = characterCache.get(name);
      let entry = null;

      if (cached && cached.sourceMtime === mtime) {
        entry = cached.entry;
      } else if (baseByName.has(name) && mtime <= baseTime) {
        entry = baseByName.get(name);
        characterCache.set(name, { sourceMtime: mtime, entry });
      } else {
        entry = characterInfo(name)?.entry ?? null;
      }

      if (entry) characters.push(entry);
    }

    characters.sort((a, b) => a.name.localeCompare(b.name));
    return characters;
  }

  function scanLocations() {
    const locations = {};
    for (const name of dirNames(locationsDir)) {
      const dir = path.join(locationsDir, name);
      const files = {};
      const foreground = {};
      let entries;
      try {
        entries = fs.readdirSync(dir);
      } catch {
        continue;
      }
      for (const file of entries) {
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
        warnOnce(`location:${name}`, `location ${name} has no sublocations, skipping`);
        continue;
      }
      locations[name] = { subs, files, foreground };
    }
    return locations;
  }

  function scanSounds() {
    const general = {};
    const generalDir = path.join(soundsDir, "general");
    try {
      for (const file of fs.readdirSync(generalDir).sort()) {
        if (AUDIO_EXT.has(path.extname(file).toLowerCase())) {
          general[file.replace(/\.[^.]+$/, "")] = `sounds/general/${file}`;
        }
      }
    } catch {
      // ignore
    }

    let sfx = [];
    try {
      sfx = fs
        .readdirSync(path.join(soundsDir, "sfx"))
        .filter((file) => file.toLowerCase().endsWith(".wav"))
        .sort();
    } catch {
      // ignore
    }

    return { general, sfx };
  }

  function musicListJson() {
    const textStat = statSafe(musicTxt);
    const jsonStat = statSafe(musicJson);
    const file = textStat ? musicTxt : jsonStat ? musicJson : null;
    const stat = textStat || jsonStat;
    if (!file || !stat) return [];

    const key = `${file}:${stat.mtimeMs}:${stat.size}`;
    if (musicCache.key === key) return musicCache.value;

    let value = [];
    if (file === musicTxt) {
      try {
        value = readMusicList(musicTxt);
      } catch (error) {
        warnOnce("musiclist", `musiclist.txt problem: ${error instanceof Error ? error.message : String(error)}`);
      }
    } else {
      const parsed = readJson(musicJson);
      value = Array.isArray(parsed) ? parsed : [];
    }
    musicCache = { key, value };
    return value;
  }

  function manifest() {
    const hasMusic = fs.existsSync(musicTxt) || fs.existsSync(musicJson);
    return {
      version: 1,
      generated: new Date().toISOString(),
      source: path.basename(assetsDir) || "assets",
      characters: scanCharacters(),
      locations: scanLocations(),
      sounds: scanSounds(),
      musicList: hasMusic ? "musiclist.json" : null,
      misc: { ...MISC },
    };
  }

  return {
    manifest,
    character(name) {
      return characterInfo(name)?.meta ?? null;
    },
    musicListJson,
  };
}

/**
 * Return the dynamic JSON payload for a request path, or `undefined` when the
 * request should fall through to normal static file serving.
 */
export function dynamicAssetPayload(pathname, index) {
  if (pathname === "/assets/manifest.json") return index.manifest();
  if (pathname === "/assets/musiclist.json") return index.musicListJson();

  const match = /^\/assets\/characters\/([^/]+)\/character\.json$/.exec(pathname);
  if (!match) return undefined;

  let name;
  try {
    name = decodeURIComponent(match[1]);
  } catch {
    return undefined;
  }
  return index.character(name) ?? undefined;
}
