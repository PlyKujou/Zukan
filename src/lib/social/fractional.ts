// Fractional indexing for collaborative list ordering: every item gets a string
// key that sorts lexicographically (collate "C"); inserting between two items
// only writes the moved item, so concurrent editors rarely conflict.

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const BASE = DIGITS.length;

function midpoint(a: string, b: string | null): string {
  // a < b (b null = +infinity); returns c with a < c < b
  let i = 0;
  let out = "";
  for (;;) {
    const da = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const db = b !== null && i < b.length ? DIGITS.indexOf(b[i]) : BASE;
    if (da === db) { out += DIGITS[da]; i++; continue; }
    const mid = Math.floor((da + db) / 2);
    if (mid > da) return out + DIGITS[mid];
    // adjacent digits: keep a's digit and find room further right
    out += DIGITS[da];
    return out + midpoint(a.slice(i + 1), null);
  }
}

/** A key strictly between `before` and `after` (either may be null for the ends). */
export function keyBetween(before: string | null, after: string | null): string {
  if (before !== null && after !== null && before >= after) throw new Error("keyBetween: before must sort before after");
  if (before === null && after === null) return "V";
  if (before === null) {
    // before the first item
    const first = DIGITS.indexOf(after![0]);
    if (first > 1) return DIGITS[Math.floor(first / 2)];
    return "0" + midpoint("", after!.slice(1) || null);
  }
  return midpoint(before, after);
}
