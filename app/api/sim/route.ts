import { backend } from "@/lib/backend";
import { CITY, CLOCK_PRESETS, SPECIALTY_CODES } from "@/lib/specialties";

// One endpoint, a fixed list of actions. Every value is validated here before it
// reaches the database functions, which validate again.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CONDITIONS = ["all_required", "at_least_2"];

class BadRequest extends Error {}
// The viewer's practice set was removed (unused for 24 hours, migration 0011).
class Expired extends Error {}
const EXPIRED_TEXT = "Your practice data expired. A new one was created.";
// Over a request limit (migration 0012). demo: the page should switch to the offline demo.
class TooMany extends Error {
  constructor(readonly reason: string, readonly demo: boolean) {
    super(reason);
  }
}
const LIMITS = { perMinute: 60, globalHour: 2000, new24h: 400 };
type Claim = { allowed: boolean; reason?: string };

function uuid(v: unknown, name: string): string {
  if (typeof v !== "string" || !UUID.test(v)) throw new BadRequest(`${name} must be a UUID`);
  return v;
}

function specialties(v: unknown): string[] {
  if (!Array.isArray(v) || v.length < 1 || v.length > 5) throw new BadRequest("pick 1 to 5 specialties");
  for (const s of v) if (typeof s !== "string" || !SPECIALTY_CODES.includes(s)) throw new BadRequest("unknown specialty");
  return [...new Set(v as string[])].sort();
}

function check<T>(res: { data: T | null; error: { message: string } | null }): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

type Coverage = { name: string; status: string; distance_m: number } & Record<string, unknown>;
type Travel = { hospital_name: string; duration_s: number; distance_m: number; computed_at: string };

// Adds the precomputed travel time to each hospital. Order: green hospitals first,
// fastest arrival first; then yellow ones, also fastest first. A hospital without a
// travel time (should not happen) goes last in its group, by straight-line distance.
function withTravelTimes(coverage: Coverage[], travel: Travel[]) {
  const byName = new Map(travel.map((t) => [t.hospital_name, t]));
  const rows = coverage.map((c) => {
    const t = byName.get(c.name);
    return { ...c, travel_s: t?.duration_s ?? null, road_m: t?.distance_m ?? null };
  });
  const rank = (s: string) => (s === "green" ? 0 : 1);
  return rows.sort(
    (a, b) =>
      rank(a.status) - rank(b.status) ||
      (a.travel_s ?? Infinity) - (b.travel_s ?? Infinity) ||
      a.distance_m - b.distance_m,
  );
}

async function state(sim: string, required: string[]) {
  const db = backend();
  const [simRow, coverage, hospitals, requests, targets, doubles, travel] = await Promise.all([
    db.from("simulations").select("sim_time").eq("sim_id", sim).maybeSingle(),
    db.rpc("hospital_coverage", {
      p_sim: sim, p_required: required, p_lon: CITY.lon, p_lat: CITY.lat, p_radius_m: CITY.radiusM,
    }),
    db.from("hospitals").select("hospital_id,name").eq("sim_id", sim),
    db.from("requests")
      .select("request_id,request_no,required_specialties,condition,status,confirmed_hospital_id,created_at")
      .eq("sim_id", sim).order("request_no", { ascending: false }).limit(10),
    db.from("request_targets").select("request_id,hospital_id,status,missing").eq("sim_id", sim).limit(1000),
    db.rpc("double_assignment_count", { p_sim: sim }),
    // Precomputed on the real road network (migration 0008); no routing call at run time.
    db.from("travel_times").select("hospital_name,duration_s,distance_m,computed_at"),
  ]);
  const simData = check(simRow);
  if (!simData) return null;
  return {
    sim_id: sim,
    // The ambulance position. hospital_coverage measures every distance from this point.
    origin: { lon: CITY.lon, lat: CITY.lat, radius_m: CITY.radiusM },
    sim_time: (simData as { sim_time: string }).sim_time,
    coverage: withTravelTimes(check(coverage) as Coverage[], check(travel) as Travel[]),
    travel_computed_at: (check(travel) as Travel[])[0]?.computed_at ?? null,
    hospitals: check(hospitals),
    requests: check(requests),
    targets: check(targets),
    double_assignments: check(doubles),
  };
}

export async function POST(request: Request) {
  try {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const db = backend();
    const action = body.action;

    // Counts one action toward the limits. Unknown set: Expired (a new one is made on init).
    const claim = async (p_sim: string | null) => {
      const c = check(await db.rpc("claim_api_call", {
        p_sim, p_per_minute: LIMITS.perMinute, p_global_hour: LIMITS.globalHour,
      })) as unknown as Claim;
      if (c.allowed) return;
      if (c.reason === "unknown_simulation") throw new Expired();
      throw new TooMany(c.reason ?? "limit", c.reason !== "per_sim_limit");
    };

    if (action === "init") {
      // Reuse the viewer's simulation when it still exists; otherwise make a new one.
      const known = typeof body.sim_id === "string" && UUID.test(body.sim_id) ? body.sim_id : null;
      let reuse = known !== null;
      if (known) {
        try {
          await claim(known);
        } catch (e) {
          if (!(e instanceof Expired)) throw e;
          reuse = false;
        }
      }
      if (known && reuse) {
        // Mark it as used, so a set that is only being looked at is not removed.
        const alive = check(await db.rpc("touch_simulation", { p_sim: known })) as unknown as boolean;
        const s = alive ? await state(known, specialties(body.required ?? ["neurosurgery", "oral_surgery", "plastic_surgery"])) : null;
        if (s) return Response.json(s);
      }
      // A new practice set: at most 400 in 24 hours, so the cap of 500 never pushes out a set in use.
      const n = check(await db.rpc("claim_new_simulation", { p_max_24h: LIMITS.new24h })) as unknown as Claim;
      if (!n.allowed) throw new TooMany(n.reason ?? "new_set_limit", true);
      await claim(null);
      const sim = check(await db.rpc("create_simulation", {})) as unknown as string;
      return Response.json(await state(sim, specialties(body.required ?? ["neurosurgery", "oral_surgery", "plastic_surgery"])));
    }

    const sim = uuid(body.sim_id, "sim_id");
    await claim(sim);
    const required = specialties(body.required ?? ["neurosurgery", "oral_surgery", "plastic_surgery"]);
    let result: unknown = null;

    switch (action) {
      case "state":
        break;
      case "send": {
        const condition = String(body.condition);
        if (!CONDITIONS.includes(condition)) throw new BadRequest("invalid condition");
        result = check(await db.rpc("send_request", {
          p_sim: sim, p_required: required, p_condition: condition,
          p_lon: CITY.lon, p_lat: CITY.lat, p_radius_m: CITY.radiusM,
        }));
        break;
      }
      case "accept":
        result = check(await db.rpc("accept_request", {
          p_sim: sim, p_request: uuid(body.request_id, "request_id"), p_hospital: uuid(body.hospital_id, "hospital_id"),
        }));
        break;
      case "leave": {
        const code = String(body.specialty);
        if (!SPECIALTY_CODES.includes(code)) throw new BadRequest("unknown specialty");
        result = check(await db.rpc("doctor_leaves", {
          p_sim: sim, p_hospital: uuid(body.hospital_id, "hospital_id"), p_specialty: code,
        }));
        break;
      }
      case "clock": {
        const preset = CLOCK_PRESETS.find((p) => p.iso === body.time);
        if (!preset) throw new BadRequest("unknown clock time");
        // The clock only moves forward (set_sim_time refuses too). Reset goes back to 14:00.
        const now = check(await db.from("simulations").select("sim_time").eq("sim_id", sim).maybeSingle()) as
          | { sim_time: string }
          | null;
        if (!now) throw new Expired();
        if (new Date(preset.iso) < new Date(now.sim_time)) {
          throw new BadRequest("The clock only moves forward. Press Reset to start over from 14:00.");
        }
        check(await db.rpc("set_sim_time", { p_sim: sim, p_time: preset.iso }));
        break;
      }
      case "incident":
        result = check(await db.rpc("run_incident", {
          p_sim: sim, p_ambulances: 10, p_required: ["neurosurgery", "oral_surgery", "plastic_surgery"],
          p_lon: CITY.lon, p_lat: CITY.lat, p_radius_m: CITY.radiusM,
        }));
        break;
      case "reset":
        check(await db.rpc("reset_simulation", { p_sim: sim }));
        break;
      default:
        throw new BadRequest("unknown action");
    }

    const s = await state(sim, required);
    if (!s) throw new Expired();
    return Response.json({ ...s, result });
  } catch (e) {
    if (e instanceof BadRequest) return Response.json({ error: e.message }, { status: 400 });
    if (e instanceof TooMany) {
      return Response.json(
        e.demo
          ? { error: "The server is busy right now, so this page is showing the offline demo.", demo: true, reason: e.reason }
          : { error: "Too many actions in a short time. Please wait a minute.", demo: false, reason: e.reason },
        { status: 429, headers: { "retry-after": "60" } },
      );
    }
    // A database function raises "unknown simulation" for a set that no longer exists.
    if (e instanceof Expired || (e instanceof Error && e.message.includes("unknown simulation"))) {
      return Response.json({ error: EXPIRED_TEXT, expired: true }, { status: 410 });
    }
    console.error("api/sim failed:", e instanceof Error ? e.message : e);
    return Response.json({ error: "Something went wrong. Please try again." }, { status: 500 });
  }
}
