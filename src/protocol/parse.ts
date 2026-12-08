import type { MOEvent, TransformEvent } from "./types";
import { clampTransform } from "../core/transform";
import { splitChoiceOptions, unescapeKivy, stripLineBreaks } from "./escape";

/**
 * Split on `sep`, keeping the remainder in the last part (Python's
 * str.split(sep, maxsplit) semantics). JS split(sep, limit) would discard it.
 */
function splitMax(text: string, sep: string, maxParts: number): string[] {
  const out: string[] = [];
  let rest = text;
  while (out.length < maxParts - 1) {
    const idx = rest.indexOf(sep);
    if (idx < 0) break;
    out.push(rest.slice(0, idx));
    rest = rest.slice(idx + sep.length);
  }
  out.push(rest);
  return out;
}

/**
 * Parse one channel PRIVMSG payload into an MO event.
 *
 * Dispatch order is authoritative (brief §3.1): the >= 8 '#' test runs first,
 * so it intentionally wins over every prefix test. Anything unrecognized is an
 * OOC line containing the raw payload.
 */
export function parseMessage(raw: string, sender: string): MOEvent {
  const hashCount = countHashes(raw);
  if (hashCount >= 8) {
    const parts = splitMax(raw, "#", 9);
    if (parts.length === 9) {
      const [location, sublocation, character, sprite, position, colorId, spriteOption, sfx, content] = parts;
      return {
        type: "chat",
        sender,
        location,
        sublocation,
        character,
        sprite,
        position,
        colorId,
        spriteOption,
        sfx: sfx === "0" || sfx === "" ? null : sfx,
        content: unescapeKivy(content),
      };
    }
    // Malformed "chat": be forgiving and show it as OOC rather than dropping it.
    return { type: "ooc", sender, content: stripLineBreaks(raw) };
  }

  if (raw.startsWith("sc#")) {
    const parts = splitMax(raw.slice(3), "#", 7);
    if (parts.length >= 6) {
      const [location, sublocation, character, sprite, position, spriteOption, dance] = parts;
      return {
        type: "icon",
        sender,
        location,
        sublocation,
        character,
        sprite,
        position,
        spriteOption,
        dance: dance === "True" || dance === "true" || dance === "1",
      };
    }
    return { type: "ooc", sender, content: stripLineBreaks(raw) };
  }

  if (raw.startsWith("c#")) {
    const parts = splitMax(raw.slice(2), "#", 3);
    return {
      type: "character",
      sender,
      character: parts[0] ?? "",
      link: parts[1] ?? "",
      version: parts[2] ?? "",
    };
  }

  if (raw.startsWith("LOOC#")) {
    const parts = splitMax(raw.slice(5), "#", 2);
    return {
      type: "looc",
      sender,
      location: parts[0] ?? "",
      content: stripLineBreaks(parts[1] ?? ""),
    };
  }

  if (raw.startsWith("OOC#")) {
    return { type: "ooc", sender, content: stripLineBreaks(raw.slice(4)) };
  }

  if (raw.startsWith("m#")) {
    const parts = splitMax(raw.slice(2), "#", 2);
    const track = parts[0] === "0" || parts[0] === "" ? null : parts[0];
    const url = parts[1] === "0" || parts[1] === "" || parts[1] === undefined ? null : parts[1];
    return { type: "music", sender, track, url };
  }

  if (raw.startsWith("l#")) {
    return { type: "location", sender, location: raw.slice(2) };
  }

  if (raw.startsWith("r#")) {
    return { type: "roll", sender, result: raw.slice(2) };
  }

  if (raw.startsWith("i#")) {
    const parts = splitMax(raw.slice(2), "#", 4);
    return {
      type: "item",
      sender,
      name: parts[0] ?? "",
      description: parts[1] ?? "",
      imageLink: parts[2] ?? "",
      owner: parts[3] ?? sender,
    };
  }

  if (raw.startsWith("cl#")) {
    return { type: "clear", sender, location: raw.slice(3) };
  }

  if (raw.startsWith("ch2#")) {
    const parts = splitMax(raw.slice(4), "#", 3);
    return {
      type: "choiceAnswer",
      sender,
      questioner: parts[0] ?? "",
      whisper: parts[1] ?? "False",
      option: parts[2] ?? "",
    };
  }

  if (raw.startsWith("ch#")) {
    const parts = splitMax(raw.slice(3), "#", 3);
    const usersRaw = parts[2] ?? "everyone";
    const everyone = usersRaw.trim() === "everyone";
    return {
      type: "choice",
      sender,
      text: parts[0] ?? "",
      options: splitChoiceOptions(parts[1] ?? ""),
      users: everyone
        ? []
        : usersRaw
            .replace(/@/g, "")
            .split(",")
            .map((s) => s.trim())
            .filter(Boolean),
      everyone,
    };
  }

  return { type: "ooc", sender, content: stripLineBreaks(raw) };
}

/**
 * Parse a companion-channel transform line. Unlike parseMessage this never
 * falls back to OOC: the companion channel must not leak raw text into chat.
 */
export function parseCompanionMessage(raw: string, sender: string): TransformEvent | null {
  if (!raw.startsWith("xf")) return null;
  // xf1#x#y#scale#rotation#flags#character — character is last and may contain #.
  const parts = splitMax(raw, "#", 7);
  if (parts.length !== 7 || parts[0] !== "xf1") return null;
  const [version, xRaw, yRaw, scaleRaw, rotationRaw, flagsRaw, character] = parts;
  if (version !== "xf1" || !character) return null;

  const x = Number(xRaw);
  const y = Number(yRaw);
  const scale = Number(scaleRaw);
  const rotation = Number(rotationRaw);
  const flags = Number(flagsRaw);
  if (![x, y, scale, rotation, flags].every(Number.isFinite)) return null;
  const normalizedFlags = Math.max(0, Math.trunc(flags));
  const transform = clampTransform({ x: Math.round(x), y: Math.round(y), scale, rotation });
  return {
    type: "transform",
    sender,
    x: transform.x,
    y: transform.y,
    scale: transform.scale,
    rotation: transform.rotation,
    live: (normalizedFlags & 1) !== 0,
    identity: (normalizedFlags & 2) !== 0,
    character,
  };
}

function countHashes(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 35) n++;
  return n;
}
