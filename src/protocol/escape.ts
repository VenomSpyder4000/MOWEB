/**
 * Kivy markup escaping used by the desktop client for IC chat content.
 * Sending: & -> &amp; first, then [ -> &bl; and ] -> &br;.
 * Receiving: reverse, with &amp; last so we never double-unescape.
 */
export function escapeKivy(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/\[/g, "&bl;").replace(/\]/g, "&br;");
}

export function unescapeKivy(text: string): string {
  return text.replace(/&bl;/g, "[").replace(/&br;/g, "]").replace(/&amp;/g, "&");
}

/**
 * The dispatch order tests for >= 8 '#' before OOC/LOOC/choice/item, so a '#'
 * in those free-text fields would make desktop clients misparse the payload as
 * IC chat. Replace it with a visually similar full-width hash on the wire.
 */
export function sanitizeFreeText(text: string): string {
  return text.replace(/\r?\n|\r/g, " ").replace(/#/g, "\uFF03");
}

export function stripLineBreaks(text: string): string {
  return text.replace(/\r?\n|\r/g, " ");
}

/** Split choice options on ';' not preceded by a backslash, then unescape '\;'. */
export function splitChoiceOptions(options: string): string[] {
  return options
    .split(/(?<!\\);/)
    .map((s) => s.replace(/\\;/g, ";"))
    .filter((s) => s.length > 0);
}

export function joinChoiceOptions(options: string[]): string {
  return options.map((o) => o.replace(/;/g, "\\;")).join(";");
}
