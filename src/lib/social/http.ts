import { NextResponse } from "next/server";

/** A failure the API reports to the client as `{ error: { code, message } }`. */
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public retryAfter?: number,
  ) {
    super(message);
  }
}

export const unauthorized = () => new ApiError(401, "unauthorized", "Log in to do that.");
export const forbidden = (msg = "You can't do that.") => new ApiError(403, "forbidden", msg);
export const notFound = (what = "That") => new ApiError(404, "not_found", `${what} isn't available.`);
export const badRequest = (msg: string, code = "invalid") => new ApiError(400, code, msg);

type Handler<C> = (req: Request, ctx: C) => Promise<Response | unknown>;

/**
 * Wrap a route handler: plain return values become JSON, ApiErrors become
 * error JSON, anything else is logged and returned as a generic 500.
 */
export function route<C = unknown>(fn: Handler<C>) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const out = await fn(req, ctx);
      if (out instanceof Response) return out;
      if (out === undefined) return new NextResponse(null, { status: 204 });
      return NextResponse.json(out);
    } catch (e) {
      if (e instanceof ApiError) {
        const headers: Record<string, string> = {};
        if (e.retryAfter) headers["Retry-After"] = String(e.retryAfter);
        return NextResponse.json(
          { error: { code: e.code, message: e.message, retryAfter: e.retryAfter } },
          { status: e.status, headers },
        );
      }
      console.error("[social] unhandled error:", e);
      return NextResponse.json(
        { error: { code: "server_error", message: "Something went wrong. Please try again." } },
        { status: 500 },
      );
    }
  };
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    /* fallthrough */
  }
  throw badRequest("Request body must be a JSON object.");
}

/** Throws when a Supabase call fails, so callers never silently proceed on error. */
export function must<T>(res: { data: T; error: { message: string } | null }, ctx: string): T {
  if (res.error) {
    console.error(`[social] ${ctx}:`, res.error.message);
    throw new ApiError(500, "db_error", "Something went wrong. Please try again.");
  }
  return res.data;
}

/** Like `must`, for `.single()` writes: also throws if no row came back. */
export function mustRow<R extends { data: unknown; error: { message: string } | null }>(res: R, ctx: string): NonNullable<R["data"]> {
  const data = must(res, ctx);
  if (data === null || data === undefined) {
    console.error(`[social] ${ctx}: no row returned`);
    throw new ApiError(500, "db_error", "Something went wrong. Please try again.");
  }
  return data as NonNullable<R["data"]>;
}
