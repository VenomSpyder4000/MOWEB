/** Message types of the MysteryOnline wire protocol (channel PRIVMSG payloads). */

export const COLOR_IDS = [
  "ffffff", // 0 normal
  "ff3333", // 1 red
  "00adfc", // 2 blue
  "ffd700", // 3 golden
  "00cd00", // 4 green
  "rainbow", // 5
  "8b6fba", // 6 purple
] as const;

export const COLOR_NAMES = ["normal", "red", "blue", "golden", "green", "rainbow", "purple"] as const;
export type ColorName = (typeof COLOR_NAMES)[number];

export const RAINBOW_COLORS = ["ff3333", "ffa500", "ffff00", "33cc33", "00adfc", "8b6fba", "ee82ee"] as const;
export const RAINBOW_PASTEL = ["ff8181", "ffd689", "ffff89", "a1e7a1", "86d9ff", "b6a4d3", "f093f0"] as const;

export type Position = "center" | "left" | "right";
export const POSITIONS: Position[] = ["center", "right", "left"];

export interface ChatEvent {
  type: "chat";
  sender: string;
  location: string;
  sublocation: string;
  character: string;
  sprite: string;
  position: string;
  colorId: string;
  spriteOption: string;
  sfx: string | null;
  /** Kivy-unescaped content. */
  content: string;
}

export interface IconEvent {
  type: "icon";
  sender: string;
  location: string;
  sublocation: string;
  character: string;
  sprite: string;
  position: string;
  spriteOption: string;
  dance: boolean;
}

export interface CharacterEvent {
  type: "character";
  sender: string;
  character: string;
  link: string;
  version: string;
}

export interface LocationEvent {
  type: "location";
  sender: string;
  location: string;
}

export interface OOCEvent {
  type: "ooc";
  sender: string;
  content: string;
}

export interface LOOCEvent {
  type: "looc";
  sender: string;
  location: string;
  content: string;
}

export interface MusicEvent {
  type: "music";
  sender: string;
  track: string | null;
  url: string | null;
}

export interface RollEvent {
  type: "roll";
  sender: string;
  result: string;
}

export interface ItemEvent {
  type: "item";
  sender: string;
  name: string;
  description: string;
  imageLink: string;
  owner: string;
}

export interface ClearEvent {
  type: "clear";
  sender: string;
  location: string;
}

export interface ChoiceEvent {
  type: "choice";
  sender: string;
  text: string;
  options: string[];
  users: string[];
  everyone: boolean;
}

export interface ChoiceAnswerEvent {
  type: "choiceAnswer";
  sender: string;
  questioner: string;
  whisper: "True" | "False" | "Busy" | "Refused" | string;
  option: string;
}

/**
 * Web-only companion-channel message. It is deliberately not part of MOEvent:
 * main-channel parsing must keep treating unknown payloads as OOC text.
 */
export interface TransformEvent {
  type: "transform";
  sender: string;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  live: boolean;
  identity: boolean;
  character: string;
}

export type MOEvent =
  | ChatEvent
  | IconEvent
  | CharacterEvent
  | LocationEvent
  | OOCEvent
  | LOOCEvent
  | MusicEvent
  | RollEvent
  | ItemEvent
  | ClearEvent
  | ChoiceEvent
  | ChoiceAnswerEvent;

/** Fields needed to serialize an IC chat message. */
export interface ChatFields {
  location: string;
  sublocation: string;
  character: string;
  sprite: string;
  position: string;
  colorId: number | string;
  spriteOption: number | string;
  sfx?: string | null;
  content: string;
}

export interface IconFields {
  location: string;
  sublocation: string;
  character: string;
  sprite: string;
  position: string;
  spriteOption: number | string;
  dance: boolean;
}
