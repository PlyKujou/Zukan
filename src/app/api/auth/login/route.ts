import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Username + password login. The username → email lookup happens here, with
 * the service role, so the email never leaves the server. (It used to be the
 * public `get_email_by_username` RPC, which let anyone holding the anon key
 * read any user's email address — see supabase/migrations/003.)
 *
 * Unknown usernames and wrong passwords get the same response, so this
 * endpoint can't be used to tell which usernames have password accounts.
 */
const BAD_CREDENTIALS = "Incorrect email/username or password.";

export async function POST(request: NextRequest) {
  let body: { username?: unknown; password?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const username = typeof body.username === "string" ? body.username.trim() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (!username || !password || username.length > 64) {
    return NextResponse.json({ error: BAD_CREDENTIALS }, { status: 401 });
  }

  const admin = getAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "Username login is unavailable right now — log in with your email instead." },
      { status: 503 },
    );
  }

  const { data: profile } = await admin
    .from("profiles")
    .select("id")
    .eq("username", username)
    .maybeSingle();
  const email = profile
    ? (await admin.auth.admin.getUserById(profile.id)).data.user?.email
    : undefined;
  if (!email) {
    return NextResponse.json({ error: BAD_CREDENTIALS }, { status: 401 });
  }

  // Signing in through the cookie-bound server client sets the session cookies
  // on this response, exactly like a browser-side signInWithPassword would.
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) {
    const msg = error.message.toLowerCase();
    if (msg.includes("email not confirmed")) {
      return NextResponse.json({ error: "Please confirm your email before logging in." }, { status: 401 });
    }
    return NextResponse.json({ error: BAD_CREDENTIALS }, { status: 401 });
  }
  if (!data.session) {
    return NextResponse.json({ error: "Login failed — please try again." }, { status: 401 });
  }
  return NextResponse.json({ ok: true });
}
