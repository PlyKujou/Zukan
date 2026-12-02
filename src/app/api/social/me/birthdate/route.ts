import { route, readJson } from "@/lib/social/http";
import { requireActor } from "@/lib/social/pipeline";
import { saveBirthDate } from "@/lib/account/birthdate";

// POST /api/social/me/birthdate { birthDate: "YYYY-MM-DD" }
// One-time age confirmation for accounts created before the age gate.
export const POST = route(async (req) => {
  const actor = await requireActor({ needsAge: false });
  const { isTeen } = await saveBirthDate(actor, (await readJson(req)).birthDate);
  return { ok: true, isTeen };
});
