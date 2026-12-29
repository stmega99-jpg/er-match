import { backend } from "@/lib/backend";
import { aiCodes, MAX_TEXT, ruleBasedCodes } from "@/lib/suggest";

// Specialty suggestions for the paramedic. Every Bedrock call first claims one unit of
// the daily limits in the database (migration 0010); over a limit, or if the model
// fails, simple keyword rules answer instead. The text is never stored or logged.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const sim = body.sim_id;
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (typeof sim !== "string" || !UUID.test(sim)) {
    return Response.json({ error: "sim_id must be a UUID" }, { status: 400 });
  }
  if (text.length < 3 || text.length > MAX_TEXT) {
    return Response.json({ error: `Describe the symptoms in 3 to ${MAX_TEXT} characters.` }, { status: 400 });
  }

  const claim = await backend().rpc("claim_ai_call", { p_sim: sim, p_per_sim: 10, p_global: 200 });
  if (claim.error) {
    console.error("claim_ai_call failed:", claim.error.message);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
  const c = claim.data as { allowed: boolean; reason?: string; sim_calls_today?: number; sim_limit?: number };
  if (c.reason === "unknown_simulation") {
    return Response.json({ error: "Your practice data expired. A new one was created.", expired: true }, { status: 410 });
  }

  if (!c.allowed) {
    const why =
      c.reason === "per_sim_limit"
        ? "AI limit for this practice set reached today (10)."
        : "AI limit for the whole app reached today.";
    return Response.json({
      source: "rules",
      specialties: ruleBasedCodes(text),
      note: `${why} Using simple keyword rules instead.`,
    });
  }

  try {
    const { codes, reason } = await aiCodes(text);
    return Response.json({
      source: "ai",
      specialties: codes,
      reason,
      remaining_today: (c.sim_limit ?? 10) - (c.sim_calls_today ?? 0),
    });
  } catch (e) {
    console.error("bedrock suggestion failed:", e instanceof Error ? e.name : "error");
    return Response.json({
      source: "rules",
      specialties: ruleBasedCodes(text),
      note: "The AI could not answer. Using simple keyword rules instead.",
    });
  }
}
