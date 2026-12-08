import type { ChatFields, IconFields } from "./types";
import { clampTransform, identityTransform, type SpriteTransform } from "../core/transform";
import { escapeKivy, sanitizeFreeText, joinChoiceOptions } from "./escape";

const encoder = new TextEncoder();

export function utf8Bytes(text: string): number {
  return encoder.encode(text).length;
}

/** RFC 1459 line limit, including CRLF. */
export const MAX_IRC_LINE_BYTES = 512;
/** Bytes reserved for the server-added :nick!user@host prefix. */
const PREFIX_HEADROOM = 100;

export function ircLineBytes(payload: string, channel: string): number {
  return utf8Bytes(`PRIVMSG ${channel} :${payload}\r\n`);
}

/** True when the payload fits the IRC line budget with room for the prefix. */
export function payloadFits(payload: string, channel: string): boolean {
  return ircLineBytes(payload, channel) + PREFIX_HEADROOM <= MAX_IRC_LINE_BYTES;
}

/** Trim a string to at most `bytes` UTF-8 bytes without splitting a code point. */
export function trimToBytes(text: string, bytes: number): string {
  if (utf8Bytes(text) <= bytes) return text;
  let out = "";
  for (const ch of text) {
    if (utf8Bytes(out + ch) > bytes) break;
    out += ch;
  }
  return out;
}

export function serializeChat(f: ChatFields): string {
  return [
    f.location,
    f.sublocation,
    f.character,
    f.sprite,
    f.position,
    String(f.colorId),
    String(f.spriteOption),
    f.sfx && f.sfx !== "0" ? f.sfx : "0",
    escapeKivy(f.content),
  ].join("#");
}

/**
 * Serialize a chat message, trimming its content so the whole IRC line stays
 * within budget. Returns null if even an empty content field does not fit.
 */
export function serializeChatFitted(f: ChatFields, channel: string): string | null {
  let payload = serializeChat(f);
  if (payloadFits(payload, channel)) return payload;

  // The escaped content is the last field; binary-search a fitting length.
  let lo = 0;
  let hi = f.content.length;
  let best: string | null = null;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const candidate = serializeChat({ ...f, content: f.content.slice(0, mid) });
    if (payloadFits(candidate, channel)) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

export function serializeIcon(f: IconFields): string {
  return [
    "sc",
    f.location,
    f.sublocation,
    f.character,
    f.sprite,
    f.position,
    String(f.spriteOption),
    f.dance ? "True" : "False",
  ].join("#");
}

export function serializeCharacter(character: string, link = "", version = ""): string {
  return `c#${character}#${link}#${version}`;
}

export function serializeLocation(location: string): string {
  return `l#${location}`;
}

export function serializeOOC(content: string): string {
  return `OOC#${sanitizeFreeText(content)}`;
}

export function serializeLOOC(location: string, content: string): string {
  return `LOOC#${location}#${sanitizeFreeText(content)}`;
}

export function serializeMusic(track: string | null, url: string | null): string {
  return `m#${track && track !== "0" ? track : "0"}#${url && url !== "0" ? url : "0"}`;
}

export function serializeRoll(result: string): string {
  return `r#${result}`;
}

export function serializeItem(name: string, description: string, imageLink: string, owner: string): string {
  return [
    "i",
    sanitizeFreeText(name),
    sanitizeFreeText(description),
    sanitizeFreeText(imageLink),
    sanitizeFreeText(owner),
  ].join("#");
}

export function serializeClear(location: string): string {
  return `cl#${location}`;
}

export function serializeChoice(text: string, options: string[], users: string[] | "everyone"): string {
  const userField = users === "everyone" ? "everyone" : users.map((u) => `@${u}`).join(", ");
  return `ch#${sanitizeFreeText(text)}#${sanitizeFreeText(joinChoiceOptions(options))}#${userField}`;
}

export function serializeChoiceAnswer(
  questioner: string,
  whisper: boolean | "Busy" | "Refused",
  option: string,
): string {
  const w = typeof whisper === "boolean" ? (whisper ? "True" : "False") : whisper;
  return `ch2#${questioner}#${w}#${sanitizeFreeText(option)}`;
}

/** Serialize a web-client-only sprite transform for the companion channel. */
export function serializeTransform(
  transform: SpriteTransform,
  character: string,
  live = false,
  identity = false,
): string {
  const current = identity ? identityTransform() : clampTransform(transform);
  const flags = (live ? 1 : 0) | (identity ? 2 : 0);
  const round = (value: number, places: number): string => {
    const factor = 10 ** places;
    return String(Math.round(value * factor) / factor);
  };
  return [
    "xf1",
    String(Math.round(current.x)),
    String(Math.round(current.y)),
    round(current.scale, 3),
    round(current.rotation, 1),
    String(flags),
    String(character).replace(/[\r\n]/g, " "),
  ].join("#");
}
