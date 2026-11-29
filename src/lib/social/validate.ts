import { badRequest } from "./http";

// Small hand-rolled validators (the project has no schema library). Each one
// throws a 400 ApiError naming the field.

export function str(v: unknown, field: string, opts: { min?: number; max: number; optional?: false }): string;
export function str(v: unknown, field: string, opts: { min?: number; max: number; optional: true }): string | undefined;
export function str(v: unknown, field: string, opts: { min?: number; max: number; optional?: boolean }) {
  if (v === undefined || v === null || v === "") {
    if (opts.optional) return undefined;
    if ((opts.min ?? 0) === 0 && v === "") return "";
    throw badRequest(`${field} is required.`);
  }
  if (typeof v !== "string") throw badRequest(`${field} must be text.`);
  const s = v.trim();
  if (s.length < (opts.min ?? 0)) throw badRequest(`${field} is too short.`);
  if (s.length > opts.max) throw badRequest(`${field} must be at most ${opts.max} characters.`);
  return s;
}

export function oneOf<T extends string>(v: unknown, field: string, allowed: readonly T[], fallback?: T): T {
  if ((v === undefined || v === null) && fallback !== undefined) return fallback;
  if (typeof v === "string" && (allowed as readonly string[]).includes(v)) return v as T;
  throw badRequest(`${field} must be one of: ${allowed.join(", ")}.`);
}

export function int(v: unknown, field: string, opts: { min?: number; max?: number; optional?: boolean } = {}) {
  if (v === undefined || v === null) {
    if (opts.optional) return undefined;
    throw badRequest(`${field} is required.`);
  }
  const n = typeof v === "string" ? Number(v) : v;
  if (typeof n !== "number" || !Number.isInteger(n)) throw badRequest(`${field} must be a whole number.`);
  if (opts.min !== undefined && n < opts.min) throw badRequest(`${field} must be at least ${opts.min}.`);
  if (opts.max !== undefined && n > opts.max) throw badRequest(`${field} must be at most ${opts.max}.`);
  return n;
}

export function bool(v: unknown, field: string, fallback?: boolean): boolean {
  if (v === undefined || v === null) {
    if (fallback !== undefined) return fallback;
    throw badRequest(`${field} is required.`);
  }
  if (typeof v !== "boolean") throw badRequest(`${field} must be true or false.`);
  return v;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function uuid(v: unknown, field: string): string;
export function uuid(v: unknown, field: string, optional: true): string | undefined;
export function uuid(v: unknown, field: string, optional = false) {
  if ((v === undefined || v === null) && optional) return undefined;
  if (typeof v !== "string" || !UUID_RE.test(v)) throw badRequest(`${field} must be an id.`);
  return v.toLowerCase();
}

export function isUuid(v: string) {
  return UUID_RE.test(v);
}

export function arr<T>(v: unknown, field: string, max: number, each: (x: unknown, i: number) => T): T[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw badRequest(`${field} must be a list.`);
  if (v.length > max) throw badRequest(`${field} can have at most ${max} items.`);
  return v.map(each);
}

export type MediaRef = { mediaType: "anime" | "manga"; malId: number };

export function mediaRef(v: unknown, field: string): MediaRef {
  if (!v || typeof v !== "object") throw badRequest(`${field} must be a media reference.`);
  const o = v as Record<string, unknown>;
  return {
    mediaType: oneOf(o.mediaType, `${field}.mediaType`, ["anime", "manga"] as const),
    malId: int(o.malId, `${field}.malId`, { min: 1 })!,
  };
}

export const mediaKey = (m: MediaRef) => `${m.mediaType}:${m.malId}`;
