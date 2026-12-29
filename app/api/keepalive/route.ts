import { backend } from "@/lib/backend";

// Called every 3 days by .github/workflows/keepalive.yml so the backend counts as used
// (on the free plan a backend unused for 7 days is paused). It also removes practice
// sets unused for 24 hours (cleanup_old_simulations, 0003), which otherwise only happens
// when a new set is created (0011).
//
// Public like the rest of the site: it counts toward the global request limit (0012),
// does a small fixed amount of work, takes no input and returns only counts.
// A paused or unreachable backend answers 5xx, so the workflow run fails and GitHub
// sends its failure email.
export async function POST() {
  const db = backend();
  try {
    const claim = await db.rpc("claim_api_call", { p_sim: null, p_per_minute: 60, p_global_hour: 2000 });
    if (claim.error) throw new Error(claim.error.message);
    if (!(claim.data as { allowed: boolean }).allowed) {
      return Response.json({ ok: false, error: "busy" }, { status: 429, headers: { "retry-after": "60" } });
    }
    const removed = await db.rpc("cleanup_old_simulations", { p_max_age: "24 hours" });
    if (removed.error) throw new Error(removed.error.message);
    return Response.json({ ok: true, removed_practice_sets: removed.data, at: new Date().toISOString() });
  } catch (e) {
    console.error("keepalive failed:", e instanceof Error ? e.message : e);
    return Response.json({ ok: false, error: "backend unavailable" }, { status: 503 });
  }
}
