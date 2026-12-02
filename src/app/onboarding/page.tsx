"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "framer-motion";
import { createClient } from "@/lib/supabase/client";
import { GENRES } from "@/lib/genres";
import { ImportPanel } from "@/components/ImportPanel";
import { PalettePicker } from "@/components/PalettePicker";
import { ModePicker } from "@/components/ModePicker";
import { api, ClientApiError } from "@/components/social/api";

// Account setup after the account exists. Email signups arrive here from the
// signup form (step 1) and start at the color step; Google sign-ins also do the
// profile step (username + date of birth) the signup form would have asked for.
// Middleware keeps new accounts here until /api/onboarding/complete succeeds.

type Step = "profile" | "color" | "genres" | "import";
interface State { pending: boolean; needsProfile: boolean; userId: string; username: string }

export default function OnboardingPage() {
  const router = useRouter();
  const supabase = createClient();
  const [state, setState] = useState<State | null>(null);
  const [step, setStep] = useState<Step>("color");
  const [loadError, setLoadError] = useState<string | null>(null);

  // profile step
  const [username, setUsername] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [profileError, setProfileError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // genres step
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [savingGenres, setSavingGenres] = useState(false);

  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);

  useEffect(() => {
    api<State>("/api/onboarding")
      .then((s) => {
        if (!s.pending) { router.replace("/dashboard"); return; }
        setState(s);
        setUsername(s.username);
        setStep(s.needsProfile ? "profile" : "color");
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : "Couldn't load your account."));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setProfileError(null);
    setSavingProfile(true);
    try {
      await api("/api/onboarding/profile", { body: { username, birthDate } });
      setStep("color");
    } catch (err) {
      if (err instanceof ClientApiError && err.code === "under_13") { window.location.href = "/"; return; }
      setProfileError(err instanceof Error ? err.message : "Couldn't save that.");
    } finally {
      setSavingProfile(false);
    }
  }

  function toggleGenre(g: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(g)) next.delete(g); else next.add(g);
      return next;
    });
  }

  async function saveGenres(skip: boolean) {
    setSavingGenres(true);
    if (!skip && selected.size > 0 && state) {
      await supabase.from("profiles").update({ favorite_genres: [...selected] }).eq("id", state.userId);
    }
    setSavingGenres(false);
    setStep("import");
  }

  async function finish() {
    setFinishing(true);
    setFinishError(null);
    try {
      await api("/api/onboarding/complete", { body: {} });
      // Pick up the new "onboarding done" claim before navigating, or
      // middleware would bounce us straight back here.
      await supabase.auth.refreshSession();
      router.refresh();
      router.push("/dashboard");
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : "Couldn't finish setup.");
      setFinishing(false);
    }
  }

  if (loadError) {
    return <Shell><p className="text-sm text-center" style={{ color: "var(--destructive)" }}>{loadError}</p></Shell>;
  }
  if (!state) return <Shell><p className="text-sm text-center" style={{ color: "var(--text-muted)" }}>Loading…</p></Shell>;

  // Step numbers line up with the email signup form, which is step 1.
  const stepNo = { profile: 1, color: 2, genres: 3, import: 4 }[step];

  if (step === "profile") {
    return (
      <Shell narrow>
        <Header step={stepNo} title="Set up your profile" sub="Pick the username people will see. Your date of birth is never shown." />
        <form onSubmit={saveProfile} className="card p-6 space-y-4">
          <div>
            <label className="eyebrow block mb-1.5" htmlFor="ob-username">Username</label>
            <input
              id="ob-username" type="text" required minLength={3} maxLength={30} pattern="[a-zA-Z0-9_]+"
              value={username} onChange={(e) => setUsername(e.target.value)}
              className="w-full px-3.5 py-2 text-sm" style={{ backgroundColor: "var(--surface-2)" }}
            />
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Letters, numbers and underscores.</p>
          </div>
          <div>
            <label className="eyebrow block mb-1.5" htmlFor="ob-dob">Date of birth</label>
            <input
              id="ob-dob" type="date" required value={birthDate}
              max={new Date().toISOString().slice(0, 10)} onChange={(e) => setBirthDate(e.target.value)}
              className="w-full px-3.5 py-2 text-sm" style={{ backgroundColor: "var(--surface-2)" }}
            />
            <p className="text-xs mt-1" style={{ color: "var(--text-muted)" }}>Used for safety features. Never shown on your profile.</p>
          </div>
          {profileError && <p className="text-sm" style={{ color: "var(--destructive)" }}>{profileError}</p>}
          <button type="submit" disabled={savingProfile} className="btn btn-primary w-full">
            {savingProfile ? "Saving…" : "Continue"}
          </button>
        </form>
      </Shell>
    );
  }

  if (step === "color") {
    return (
      <Shell>
        <Header step={stepNo} title="Pick your colors" sub="Light or dark, and a color scheme. You can change these any time in Settings." />
        <div className="mb-5"><ModePicker /></div>
        <div className="mb-8"><PalettePicker /></div>
        <button onClick={() => setStep("genres")} className="btn btn-primary w-full py-2.5">Continue</button>
      </Shell>
    );
  }

  if (step === "genres") {
    return (
      <Shell>
        <Header step={stepNo} title="What do you like?" sub="Pick your favourite genres — we'll use these on your profile." />
        <div className="flex flex-wrap gap-2 mb-8 justify-center">
          {GENRES.map((g) => {
            const on = selected.has(g);
            return (
              <motion.button
                key={g} type="button" onClick={() => toggleGenre(g)}
                whileTap={{ scale: 0.94 }} animate={{ scale: on ? 1.05 : 1 }}
                transition={{ type: "spring", stiffness: 500, damping: 30 }}
                aria-pressed={on}
                className="px-4 py-2 rounded-full text-sm font-medium cursor-pointer transition-colors"
                style={{
                  backgroundColor: on ? "var(--accent)" : "var(--surface)",
                  color: on ? "var(--on-accent)" : "var(--text-muted)",
                  border: `1px solid ${on ? "var(--accent)" : "var(--border)"}`,
                }}
              >
                {g}
              </motion.button>
            );
          })}
        </div>
        <div className="flex gap-3">
          <button onClick={() => saveGenres(false)} disabled={savingGenres || selected.size === 0} className="btn btn-primary flex-1 py-2.5 disabled:opacity-40">
            {savingGenres ? "Saving…" : `Continue with ${selected.size > 0 ? selected.size + " selected" : "selection"}`}
          </button>
          <button onClick={() => saveGenres(true)} disabled={savingGenres} className="btn btn-ghost px-4 py-2.5">Skip</button>
        </div>
      </Shell>
    );
  }

  return (
    <Shell>
      <Header step={stepNo} title="Import your list" sub="Already tracking anime elsewhere? Bring it all in — or skip and start fresh." />
      <ImportPanel userId={state.userId} onDone={finish} />
      {finishError && <p className="text-sm mt-3 text-center" style={{ color: "var(--destructive)" }}>{finishError}</p>}
      <button onClick={finish} disabled={finishing} className="btn btn-ghost w-full mt-4 py-2.5">
        {finishing ? "Finishing…" : "Skip — start fresh"}
      </button>
    </Shell>
  );
}

function Shell({ children, narrow }: { children: React.ReactNode; narrow?: boolean }) {
  return (
    <div className="min-h-screen flex items-center justify-center px-4 py-12">
      <div className={`w-full ${narrow ? "max-w-sm" : "max-w-lg"}`}>{children}</div>
    </div>
  );
}

function Header({ step, title, sub }: { step: number; title: string; sub: string }) {
  return (
    <div className="text-center mb-8">
      <p className="eyebrow mb-2">Step {step} of 4</p>
      <h1 className="text-2xl font-bold mb-2">{title}</h1>
      <p className="text-sm" style={{ color: "var(--text-muted)" }}>{sub}</p>
    </div>
  );
}
