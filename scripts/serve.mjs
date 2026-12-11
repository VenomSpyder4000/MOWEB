#!/usr/bin/env node
/**
 * Static server for a built MOWEB app.
 *
 * The build never copies character packs into `dist/`. This server serves the
 * app from `dist/` and maps `/assets/characters/` to
 * `public/assets/characters/`, so local dev and static hosting share one copy.
 *
 *   npm run preview
 *   npm run serve -- --host 0.0.0.0 --port 8080
 *   npm run serve -- --characters /mnt/characters
 *
 * `--characters <dir>` overrides MOWEB_CHARACTERS_DIR for live scanning.
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import process from "node:process";
import { createAssetIndex, dynamicAssetPayload } from "./asset-index.mjs";
import { charactersDir, distDir, repoRoot } from "./paths.mjs";

const charactersPrefix = "/assets/characters/";

const args = process.argv.slice(2);
function arg(name, fallback) {
  const i = args.indexOf(name);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
}
const host = arg("--host", process.env.HOST || "127.0.0.1");
const port = Number(arg("--port", process.env.PORT || "4173"));
const characterArg = arg("--characters", null);
const sharedCharactersDir = characterArg
  ? path.resolve(repoRoot, characterArg)
  : charactersDir();
const assetIndex = createAssetIndex(path.join(repoRoot, "public", "assets"), {
  charactersDir: sharedCharactersDir,
});

const MIME = new Map(
  Object.entries({
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".txt": "text/plain; charset=utf-8",
    ".atlas": "text/plain; charset=utf-8",
    ".ini": "text/plain; charset=utf-8",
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
    ".woff": "font/woff",
    ".woff2": "font/woff2",
  }),
);

function contentType(file) {
  return MIME.get(path.extname(file).toLowerCase()) || "application/octet-stream";
}

function candidates(pathname) {
  if (pathname.startsWith(charactersPrefix)) {
    return [{ root: sharedCharactersDir, rel: pathname.slice(charactersPrefix.length) }];
  }
  return [{ root: distDir, rel: pathname.replace(/^\/+/, "") }];
}

function resolveFile(rootDir, rel) {
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    return null;
  }
  const file = path.resolve(rootDir, decoded);
  if (file !== rootDir && !file.startsWith(rootDir + path.sep)) return null;
  return file;
}

function findFile(pathname) {
  for (const { root: rootDir, rel } of candidates(pathname)) {
    const file = resolveFile(rootDir, rel || "index.html");
    if (!file) continue;

    try {
      const stat = fs.statSync(file);
      if (stat.isFile()) return { file, stat };
      if (stat.isDirectory()) {
        const index = path.join(file, "index.html");
        const indexStat = fs.statSync(index);
        if (indexStat.isFile()) return { file: index, stat: indexStat };
      }
    } catch {
      // Try the next root.
    }
  }
  return null;
}

function parseRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/.exec(String(header || "").trim());
  if (!match) return null;

  let start = match[1] ? Number(match[1]) : null;
  let end = match[2] ? Number(match[2]) : null;

  if (start === null) {
    if (end === null) return null;
    start = Math.max(size - end, 0);
    end = size - 1;
  } else {
    end = end === null ? size - 1 : Math.min(end, size - 1);
  }

  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return null;
  return { start, end };
}

const server = http.createServer((req, res) => {
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405, { Allow: "GET, HEAD" });
    res.end("Method Not Allowed");
    return;
  }

  let pathname;
  try {
    pathname = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`).pathname;
  } catch {
    res.writeHead(400);
    res.end("Bad Request");
    return;
  }

  let payload;
  try {
    payload = dynamicAssetPayload(pathname, assetIndex);
  } catch (error) {
    console.error("[serve] asset index error:", error);
  }
  if (payload !== undefined) {
    res.writeHead(200, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    res.end(req.method === "HEAD" ? undefined : JSON.stringify(payload));
    return;
  }

  const found = findFile(pathname);
  if (!found) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
    return;
  }

  const { file, stat } = found;
  const headers = {
    "Content-Type": contentType(file),
    "Cache-Control": /\.(?:png|jpe?g|webp|gif|svg|ico|mp3|wav|ogg|flac|m4a|woff2?)$/i.test(file)
      ? "public, max-age=3600"
      : "no-cache",
    "Accept-Ranges": "bytes",
  };

  const range = req.headers.range ? parseRange(req.headers.range, stat.size) : null;
  if (req.headers.range && !range) {
    res.writeHead(416, { "Content-Range": `bytes */${stat.size}` });
    res.end();
    return;
  }

  if (range) {
    const length = range.end - range.start + 1;
    res.writeHead(206, {
      ...headers,
      "Content-Length": String(length),
      "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
    });
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    fs.createReadStream(file, { start: range.start, end: range.end }).pipe(res);
    return;
  }

  res.writeHead(200, { ...headers, "Content-Length": String(stat.size) });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(file).pipe(res);
});

if (!fs.existsSync(distDir)) {
  console.error("[serve] dist/ does not exist. Run `npm run build` first.");
  process.exit(1);
}

if (!fs.existsSync(sharedCharactersDir)) {
  console.warn(`[serve] ${sharedCharactersDir} does not exist; character requests will 404.`);
}

server.on("error", (error) => {
  if (error.code === "EADDRINUSE") {
    console.error(`[serve] ${host}:${port} is already in use. Use --port <n> or PORT=<n>.`);
  } else {
    console.error("[serve]", error);
  }
  process.exit(1);
});

server.listen(port, host, () => {
  console.log(`[serve] http://${host}:${port}`);
  console.log(`[serve] app: ${distDir}`);
  console.log(`[serve] characters: ${sharedCharactersDir}`);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
