// Pure safety heuristics (no server imports) so they can be unit-tested.

// Adult↔teen messages matching these are held for review instead of delivered.
// Deliberately broad: a false positive costs a short delay, a miss can cost far more.
export const OFF_PLATFORM = [
  /\b(snap(chat)?|discord|telegram|whats\s?app|kik|signal app|wickr|insta(gram)?|tik\s?tok|skype|line id)\b/i,
  /\b(add|dm|message|text|call|hit) me (on|at)\b/i,
  /\b(phone|cell)\s?(number|#)|\bnumber\?/i,
  /\b(where do you live|your address|what school|which school|home alone|send (me )?(a )?(pic|photo|selfie)s?)\b/i,
  /\b(don'?t tell|keep (this|it) (a )?secret|our (little )?secret|delete (this|these) (chat|messages))\b/i,
  /\b\d{3}[\s.-]?\d{3}[\s.-]?\d{4}\b/,
  /\b[\w.+-]+@[\w-]+\.[\w.]+\b/,
];

/** True when an adult↔teen message tries to move off-platform or asks for personal info. */
export function isOffPlatformAttempt(body: string): boolean {
  return OFF_PLATFORM.some((re) => re.test(body));
}
