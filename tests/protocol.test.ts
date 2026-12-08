import { describe, expect, it } from "vitest";
import { parseCompanionMessage, parseMessage } from "../src/protocol/parse";
import {
  serializeChat,
  serializeIcon,
  serializeCharacter,
  serializeLocation,
  serializeOOC,
  serializeLOOC,
  serializeMusic,
  serializeRoll,
  serializeItem,
  serializeClear,
  serializeChoice,
  serializeChoiceAnswer,
  serializeTransform,
  utf8Bytes,
  payloadFits,
} from "../src/protocol/serialize";
import { companionChannel } from "../src/core/settings";
import { identityTransform } from "../src/core/transform";
import { escapeKivy, unescapeKivy, splitChoiceOptions } from "../src/protocol/escape";
import { rollDice } from "../src/protocol/dice";

const S = "Alice";

describe("dispatch order", () => {
  it("parses an IC chat message with a # in the content", () => {
    const e = parseMessage("Hakuryou#Aqua1#RedHerring#3#center#0#1#0#Hello # world", S);
    expect(e.type).toBe("chat");
    if (e.type !== "chat") return;
    expect(e.location).toBe("Hakuryou");
    expect(e.sublocation).toBe("Aqua1");
    expect(e.character).toBe("RedHerring");
    expect(e.sprite).toBe("3");
    expect(e.position).toBe("center");
    expect(e.colorId).toBe("0");
    expect(e.spriteOption).toBe("1");
    expect(e.sfx).toBeNull();
    expect(e.content).toBe("Hello # world");
  });

  it("treats >=8 hashes as IC even when the payload looks like OOC", () => {
    const e = parseMessage("OOC#a#b#c#d#e#f#g#h", S);
    expect(e.type).toBe("chat");
  });

  it("parses the brief's escaped bracket fixture", () => {
    const e = parseMessage(
      "Hakuryou#Hill#Narrator#Narrator07#center#5#-1#found.wav#Rainbow with &bl;brackets&br;",
      S,
    );
    expect(e.type).toBe("chat");
    if (e.type !== "chat") return;
    expect(e.content).toBe("Rainbow with [brackets]");
    expect(e.sfx).toBe("found.wav");
  });

  it("parses icon nullposts, with and without dance", () => {
    const modern = parseMessage("sc#Hakuryou#Aqua1#RedHerring#3#left#0#True", S);
    expect(modern).toMatchObject({ type: "icon", dance: true, spriteOption: "0", position: "left" });
    const old = parseMessage("sc#Hakuryou#Aqua1#RedHerring#3#left#0", S);
    expect(old).toMatchObject({ type: "icon", dance: false });
  });

  it("parses character announcements with missing fields", () => {
    expect(parseMessage("c#Narrator##", S)).toMatchObject({
      type: "character",
      character: "Narrator",
      link: "",
      version: "",
    });
    expect(parseMessage("c#Foo#https://example.com/Foo.zip#1.2", S)).toMatchObject({
      type: "character",
      link: "https://example.com/Foo.zip",
      version: "1.2",
    });
  });

  it("parses OOC/LOOC/music/location/roll/item/clear", () => {
    expect(parseMessage("OOC#hello everyone", S)).toMatchObject({ type: "ooc", content: "hello everyone" });
    expect(parseMessage("LOOC#Hakuryou#only here", S)).toMatchObject({
      type: "looc",
      location: "Hakuryou",
      content: "only here",
    });
    expect(parseMessage("m#My Song#https://example.com/a.mp3", S)).toMatchObject({
      type: "music",
      track: "My Song",
      url: "https://example.com/a.mp3",
    });
    expect(parseMessage("m#stop#0", S)).toMatchObject({ type: "music", track: "stop", url: null });
    expect(parseMessage("l#Hakuryou", S)).toMatchObject({ type: "location", location: "Hakuryou" });
    expect(parseMessage("r#2 d6 (3, 5) + 0 = 8", S)).toMatchObject({ type: "roll", result: "2 d6 (3, 5) + 0 = 8" });
    expect(parseMessage("i#Key#A rusty key#https://example.com/key.png#Alice", S)).toMatchObject({
      type: "item",
      name: "Key",
      description: "A rusty key",
      imageLink: "https://example.com/key.png",
      owner: "Alice",
    });
    expect(parseMessage("cl#Hakuryou", S)).toMatchObject({ type: "clear", location: "Hakuryou" });
  });

  it("parses choice questions and escaped option separators", () => {
    expect(parseMessage("ch#Is this cool?#Yes;No#everyone", S)).toMatchObject({
      type: "choice",
      text: "Is this cool?",
      options: ["Yes", "No"],
      everyone: true,
    });
    expect(parseMessage("ch#Pick one#A\\;B;C#@Bob, @Carol", S)).toMatchObject({
      type: "choice",
      options: ["A;B", "C"],
      users: ["Bob", "Carol"],
      everyone: false,
    });
  });

  it("parses choice answers strictly", () => {
    expect(parseMessage("ch2#Alice#True#Yes", S)).toMatchObject({
      type: "choiceAnswer",
      questioner: "Alice",
      whisper: "True",
      option: "Yes",
    });
  });

  it("falls back to OOC for unknown payloads", () => {
    expect(parseMessage("hello there", S)).toMatchObject({ type: "ooc", content: "hello there" });
    expect(parseMessage("not#a#known#type", S)).toMatchObject({ type: "ooc" });
  });
});

describe("serialization", () => {
  it("escapes Kivy markup only for IC content", () => {
    expect(escapeKivy("a & b [c]")).toBe("a &amp; b &bl;c&br;");
    expect(unescapeKivy("a &amp; b &bl;c&br;")).toBe("a & b [c]");
    expect(serializeChat({
      location: "Hakuryou",
      sublocation: "Aqua1",
      character: "RedHerring",
      sprite: "3",
      position: "center",
      colorId: 0,
      spriteOption: 1,
      sfx: null,
      content: "[hi] & bye",
    })).toBe("Hakuryou#Aqua1#RedHerring#3#center#0#1#0#&bl;hi&br; &amp; bye");
    expect(serializeOOC("[raw] & # not escaped")).toContain("[raw] & ");
  });

  it("round-trips IC content through escape/parse", () => {
    const payload = serializeChat({
      location: "Hakuryou",
      sublocation: "Aqua1",
      character: "RedHerring",
      sprite: "3",
      position: "center",
      colorId: 1,
      spriteOption: 0,
      sfx: "found.wav",
      content: "Text with [brackets], & ampersands, and # hashes",
    });
    const e = parseMessage(payload, S);
    expect(e.type).toBe("chat");
    if (e.type !== "chat") return;
    expect(e.content).toBe("Text with [brackets], & ampersands, and # hashes");
    expect(e.colorId).toBe("1");
    expect(e.spriteOption).toBe("0");
    expect(e.sfx).toBe("found.wav");
  });

  it("sanitizes # in free-text fields so desktop clients do not misparse", () => {
    const ooc = serializeOOC("tag # one");
    expect(ooc.startsWith("OOC#")).toBe(true);
    expect(ooc.split("#").length - 1).toBe(1);
    expect(parseMessage(ooc, S)).toMatchObject({ type: "ooc", content: "tag ＃ one" });
    const item = serializeItem("a#b", "c#d", "https://x/y#z", "me");
    expect(item.split("#").length - 1).toBe(4);
  });

  it("serializes icon, character, location, music, roll, clear, choice, answer", () => {
    expect(serializeIcon({
      location: "Hakuryou",
      sublocation: "Aqua1",
      character: "RedHerring",
      sprite: "3",
      position: "left",
      spriteOption: 0,
      dance: true,
    })).toBe("sc#Hakuryou#Aqua1#RedHerring#3#left#0#True");
    expect(serializeCharacter("Narrator")).toBe("c#Narrator##");
    expect(serializeLocation("Hakuryou")).toBe("l#Hakuryou");
    expect(serializeMusic("stop", null)).toBe("m#stop#0");
    expect(serializeRoll("1 d6 (4) + 0 = 4")).toBe("r#1 d6 (4) + 0 = 4");
    expect(serializeClear("Hakuryou")).toBe("cl#Hakuryou");
    expect(serializeChoice("Q?", ["A;B", "C"], ["Bob"])).toBe("ch#Q?#A\\;B;C#@Bob");
    expect(serializeChoiceAnswer("Alice", true, "Yes")).toBe("ch2#Alice#True#Yes");
  });

  it("counts IRC line bytes as UTF-8 and trims chat content", () => {
    expect(utf8Bytes("é")).toBe(2);
    const payload = serializeChat({
      location: "Hakuryou",
      sublocation: "Aqua1",
      character: "RedHerring",
      sprite: "3",
      position: "center",
      colorId: 0,
      spriteOption: 1,
      sfx: null,
      content: "x".repeat(250),
    });
    expect(payloadFits(payload, "#mysterychannel")).toBe(true);
    const longUnicode = serializeChat({
      location: "Hakuryou",
      sublocation: "Aqua1",
      character: "RedHerring",
      sprite: "3",
      position: "center",
      colorId: 0,
      spriteOption: 1,
      sfx: null,
      content: "あ".repeat(250),
    });
    expect(payloadFits(longUnicode, "#mysterychannel")).toBe(false);
  });

  it("splits choice options on unescaped semicolons only", () => {
    expect(splitChoiceOptions("A\\;B;C;;D")).toEqual(["A;B", "C", "D"]);
  });
});

describe("companion transform protocol", () => {
  it("round-trips a transform with a # and non-ASCII in the character name", () => {
    const payload = serializeTransform({ x: -120, y: 40, scale: 0.85, rotation: -5.5 }, "Akiha#灯", true);
    expect(payload).toBe("xf1#-120#40#0.85#-5.5#1#Akiha#灯");
    expect(parseCompanionMessage(payload, "Alice")).toEqual({
      type: "transform",
      sender: "Alice",
      x: -120,
      y: 40,
      scale: 0.85,
      rotation: -5.5,
      live: true,
      identity: false,
      character: "Akiha#灯",
    });
  });

  it("serializes and parses identity and reset flags", () => {
    const payload = serializeTransform({ x: 5, y: 6, scale: 2, rotation: 7 }, "RedHerring", false, true);
    expect(payload).toBe("xf1#0#0#1#0#2#RedHerring");
    expect(parseCompanionMessage(payload, "Alice")).toMatchObject({ identity: true, live: false });
    expect(companionChannel("#mysterychannel")).toBe("#mysterychannel-web");
  });

  it("clamps values on both sides", () => {
    const payload = serializeTransform(
      { x: 9999, y: -9999, scale: 99, rotation: 999 },
      "RedHerring",
    );
    expect(payload).toBe("xf1#800#-600#4#180#0#RedHerring");
    expect(
      parseCompanionMessage("xf1#9999#-9999#99#999#0#RedHerring", "Alice"),
    ).toMatchObject({ x: 800, y: -600, scale: 4, rotation: 180 });
  });

  it("returns null for garbage, wrong versions, non-finite values or missing fields", () => {
    expect(parseCompanionMessage("hello", "Alice")).toBeNull();
    expect(parseCompanionMessage("xf2#0#0#1#0#0#RedHerring", "Alice")).toBeNull();
    expect(parseCompanionMessage("xf1#NaN#0#1#0#0#RedHerring", "Alice")).toBeNull();
    expect(parseCompanionMessage("xf1#0#0#Infinity#0#0#RedHerring", "Alice")).toBeNull();
    expect(parseCompanionMessage("xf1#0#0#1#0#0", "Alice")).toBeNull();
    expect(parseCompanionMessage("xf1#0#0#1#0#0#", "Alice")).toBeNull();
  });

  it("never feeds companion text into the main-channel OOC parser", () => {
    expect(parseMessage(serializeTransform(identityTransform(), "RedHerring"), "Alice").type).toBe("ooc");
    expect(parseCompanionMessage("OOC#hello", "Alice")).toBeNull();
  });
});

describe("dice", () => {
  const seq = (values: number[]) => {
    let i = 0;
    return () => values[i++ % values.length];
  };

  it("formats standard dice like the desktop client", () => {
    const out = rollDice("2d6+3", seq([0.3, 0.8]));
    expect(out).toEqual({ ok: true, text: "2 d6 (2, 5) + 3 = 10" });
  });

  it("defaults the count and modifier", () => {
    const out = rollDice("d6", seq([0.5]));
    expect(out).toEqual({ ok: true, text: "1 d6 (4) + 0 = 4" });
  });

  it("formats Fate dice", () => {
    const out = rollDice("4dF", seq([0, 0.4, 0.9, 0.5]));
    expect(out).toEqual({ ok: true, text: "4 Fate dice (+, -, 0, -) + 0 = -1" });
  });

  it("guards d0 and absurd counts", () => {
    expect(rollDice("1d0")).toMatchObject({ ok: false });
    const out = rollDice("999999999d6");
    expect(out.ok).toBe(true);
    if (out.ok) expect(out.text).toBe("too much");
  });

  it("rejects malformed rolls", () => {
    expect(rollDice("banana")).toMatchObject({ ok: false });
    expect(rollDice("2d")).toMatchObject({ ok: false });
    expect(rollDice("2d6+")).toMatchObject({ ok: false });
  });
});
