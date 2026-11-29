export interface RollResult {
  ok: true;
  text: string;
}
export interface RollError {
  ok: false;
  error: string;
}
export type RollOutcome = RollResult | RollError;

const MAX_DICE = 1000;

/**
 * Roll dice exactly like the desktop client's dicegame.py.
 * Accepted: [N]dX[+/-M] and [N]dF[+/-M].
 * The original crashes on d0 and can be made to allocate absurd arrays; both
 * are guarded here.
 */
export function rollDice(input: string, rng: () => number = Math.random): RollOutcome {
  const m = input.trim().match(/^(\d*)\s*(d[\d\w]*)\s*([+-]\s*\d*)?$/i);
  if (!m) return { ok: false, error: "Rolling format is: xdy+z" };

  const countRaw = m[1];
  const dieType = m[2];
  const modRaw = m[3] ?? "";

  let count = countRaw ? Number.parseInt(countRaw, 10) : 1;
  if (!Number.isFinite(count) || count < 1) count = 1;
  if (count > MAX_DICE) count = MAX_DICE;

  let mod = 0;
  let op = "+";
  if (modRaw) {
    const compact = modRaw.replace(/\s+/g, "");
    op = compact[0] === "-" ? "-" : "+";
    const num = compact.slice(1);
    if (num === "") return { ok: false, error: "Rolling format is: xdy+z" };
    mod = Number.parseInt(num, 10);
    if (!Number.isFinite(mod)) return { ok: false, error: "Rolling format is: xdy+z" };
  }

  const isFate = dieType.slice(1).toLowerCase() === "f";
  const isNumeric = /^d\d+$/.test(dieType.toLowerCase());
  if (!isFate && !isNumeric) return { ok: false, error: "Rolling format is: xdy+z" };

  if (isFate) {
    const rolls: string[] = [];
    let value = 0;
    for (let i = 0; i < count; i++) {
      const kind = ["+", "-", "0"][Math.floor(rng() * 3)] ?? "0";
      rolls.push(kind);
      if (kind === "+") value += 1;
      else if (kind === "-") value -= 1;
    }
    value += op === "+" ? mod : -mod;
    const text = `${count} Fate dice (${rolls.join(", ")}) ${op} ${mod} = ${value}`;
    return { ok: true, text: text.length > 420 ? "too much" : text };
  }

  const sides = Number.parseInt(dieType.slice(1), 10);
  if (!Number.isFinite(sides) || sides < 1) {
    return { ok: false, error: "A die needs at least one side" };
  }

  const rolls: number[] = [];
  let value = 0;
  for (let i = 0; i < count; i++) {
    const roll = 1 + Math.floor(rng() * sides);
    rolls.push(roll);
    value += roll;
  }
  value += op === "+" ? mod : -mod;
  const text = `${count} ${dieType} (${rolls.join(", ")}) ${op} ${mod} = ${value}`;
  return { ok: true, text: text.length > 420 ? "too much" : text };
}
