"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CLOCK_PRESETS, SPECIALTIES, specialtyLabel } from "@/lib/specialties";
import HospitalMap from "@/components/HospitalMap";
import HowItWorks from "@/components/HowItWorks";
import { createDemo } from "@/lib/demo-engine.mjs";
import { SAMPLES, type Sample } from "@/lib/samples";

type Coverage = {
  hospital_id: string;
  name: string;
  lon: number;
  lat: number;
  distance_m: number;
  travel_s: number | null;
  road_m: number | null;
  present: string[];
  missing: string[];
  status: "green" | "yellow";
};
type RequestRow = {
  request_id: string;
  request_no: number;
  required_specialties: string[];
  condition: "all_required" | "at_least_2";
  status: "sending" | "confirmed" | "withdrawn";
  confirmed_hospital_id: string | null;
  created_at: string;
};
type Target = { request_id: string; hospital_id: string; status: string; missing: string[] | null };
type Snapshot = {
  sim_id: string;
  origin: { lon: number; lat: number; radius_m: number };
  sim_time: string;
  coverage: Coverage[];
  travel_computed_at: string | null;
  hospitals: { hospital_id: string; name: string }[];
  requests: RequestRow[];
  targets: Target[];
  double_assignments: number;
  result?: Record<string, unknown> | number | null;
};
type IncidentStep = { step: number; request_id: string; result: string; hospital_id: string | null };
type Incident = {
  ambulances: number;
  confirmed: number;
  unmatched: number;
  double_assignments: number;
  steps: IncidentStep[];
};

function arrivalText(h: { travel_s: number | null; road_m: number | null }) {
  if (h.travel_s == null) return "arrival time n/a";
  const road = h.road_m == null ? "" : `, ${(h.road_m / 1000).toFixed(1)} km by road`;
  return `${Math.max(1, Math.round(h.travel_s / 60))} min${road}`;
}

function missingText(missing: string[] | null | undefined) {
  const m = missing ?? [];
  return m.length === 0 ? "" : m.map((s) => `${specialtyLabel(s)} not on duty`).join(", ");
}

const STORAGE_KEY = "er-match-sim-id";
const EXPIRED_TEXT = "Your practice data expired. A new one was created.";
const DEMO_SWITCH_TEXT = "The server is not available, so the page switched to the offline demo.";
// The server could not answer: no response at all, or a 5xx. 4xx answers (bad input,
// expired data) are normal app answers and never switch to the demo.
const serverDown = (status: number | null) => status === null || status >= 500;
const DEFAULT_REQUIRED = ["neurosurgery", "oral_surgery", "plastic_surgery"];

// Browser translators replace text nodes with their own elements, so React keeps
// updating nodes that are no longer on screen. Two defenses:
// - <Num>: numbers and times are marked translate="no", so nothing replaces them.
// - <Live>: text that changes is keyed by its value, so a change mounts a new element.
function Num({ children }: { children: string | number }) {
  return <span translate="no">{children}</span>;
}
function Live({ text, className }: { text: string; className?: string }) {
  return (
    <span key={text} className={className}>
      {text}
    </span>
  );
}

function clockLabel(iso: string) {
  const d = new Date(iso);
  return `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

export default function Simulator() {
  const [snap, setSnap] = useState<Snapshot | null>(null);
  const [required, setRequired] = useState<string[]>(DEFAULT_REQUIRED);
  const [condition, setCondition] = useState<"all_required" | "at_least_2">("all_required");
  const [leaving, setLeaving] = useState<Record<string, string>>({});
  const [incident, setIncident] = useState<Incident | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [symptom, setSymptom] = useState("");
  const [aiNote, setAiNote] = useState<string | null>(null);
  // Offline demo (lib/demo-engine.mjs): colors, Accident, 23:00 and Reset run in the browser.
  const demo = useRef<ReturnType<typeof createDemo> | null>(null);
  const [demoMode, setDemoMode] = useState(false);
  const enterDemo = useCallback((req: string[]) => {
    demo.current = createDemo();
    setDemoMode(true);
    return demo.current.handle({ action: "init", required: req }).json as unknown as Snapshot;
  }, []);

  const call = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      if (demo.current) {
        const r = demo.current.handle({ required, ...body });
        setBusy(false);
        if (r.status !== 200) {
          setError((r.json as { error?: string }).error ?? "Not available in the offline demo.");
          return null;
        }
        setSnap(r.json as unknown as Snapshot);
        return r.json as unknown as Snapshot;
      }
      try {
        const res = await fetch("/api/sim", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ required, ...body }),
        }).catch(() => null);
        if (!res || serverDown(res.status)) {
          const s = enterDemo(required);
          setSnap(s);
          setIncident(null);
          setMessage(DEMO_SWITCH_TEXT);
          return s;
        }
        let json = await res.json();
        if (res.status === 429) {
          // Over a request limit (migration 0012). Busy server: show the offline demo.
          if (json.demo) {
            const s = enterDemo(required);
            setSnap(s);
            setIncident(null);
            setMessage(json.error);
            return s;
          }
          throw new Error(json.error ?? "Too many actions in a short time. Please wait a minute.");
        }
        if (res.status === 410) {
          // The practice set was removed after 24 hours unused: start a new one.
          const fresh = await fetch("/api/sim", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ action: "init", required }),
          });
          json = await fresh.json();
          if (!fresh.ok) throw new Error(json.error ?? "Request failed");
          setIncident(null);
          setMessage(EXPIRED_TEXT);
        } else if (!res.ok) {
          throw new Error(json.error ?? "Request failed");
        }
        setSnap(json as Snapshot);
        localStorage.setItem(STORAGE_KEY, json.sim_id);
        return json as Snapshot;
      } catch (e) {
        setError(e instanceof Error ? e.message : "Request failed");
        return null;
      } finally {
        setBusy(false);
      }
    },
    [required, enterDemo],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // ?demo=1 opens the offline demo directly (for checking it while the server is up).
      if (new URLSearchParams(window.location.search).get("demo") === "1") {
        if (!cancelled) setSnap(enterDemo(DEFAULT_REQUIRED));
        return;
      }
      try {
        const res = await fetch("/api/sim", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "init", sim_id: localStorage.getItem(STORAGE_KEY), required: DEFAULT_REQUIRED }),
        }).catch(() => null);
        if (!res || serverDown(res.status) || res.status === 429) {
          const busy = res && res.status === 429 ? ((await res.json().catch(() => ({}))) as { error?: string }).error : null;
          if (!cancelled) {
            setSnap(enterDemo(DEFAULT_REQUIRED));
            setMessage(busy ?? DEMO_SWITCH_TEXT);
          }
          return;
        }
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Request failed");
        if (cancelled) return;
        const stored = localStorage.getItem(STORAGE_KEY);
        if (stored && stored !== json.sim_id) setMessage(EXPIRED_TEXT);
        setSnap(json as Snapshot);
        localStorage.setItem(STORAGE_KEY, json.sim_id);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Request failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [enterDemo]);
  const act = async (body: Record<string, unknown>) => {
    if (!snap) return null;
    return call({ sim_id: snap.sim_id, ...body });
  };

  const toggle = (code: string) => {
    const next = required.includes(code) ? required.filter((c) => c !== code) : [...required, code];
    if (next.length < 1 || next.length > 5) return;
    setRequired(next);
    if (next.length < 2) setCondition("all_required");
    if (snap) void call({ action: "state", sim_id: snap.sim_id, required: next });
  };
  // AI proposes specialties only; the paramedic edits them and sends the request.
  const suggest = async () => {
    if (!snap) return;
    setBusy(true);
    setError(null);
    setAiNote(null);
    try {
      const res = await fetch("/api/suggest", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sim_id: snap.sim_id, text: symptom }),
      });
      const json = await res.json();
      if (res.status === 410) {
        setBusy(false);
        await call({ action: "state", sim_id: snap.sim_id });
        return;
      }
      if (!res.ok) throw new Error(json.error ?? "Request failed");
      const codes = (json.specialties as string[]).slice(0, 5);
      setRequired(codes);
      if (codes.length < 2) setCondition("all_required");
      const labels = codes.map(specialtyLabel).join(", ");
      setAiNote(
        json.source === "ai"
          ? `AI suggestion: ${labels}.${json.reason ? ` ${json.reason}` : ""} Check and edit before sending.`
          : `${json.note} Suggestion: ${labels}. Check and edit before sending.`,
      );
      setBusy(false);
      await call({ action: "state", sim_id: snap.sim_id, required: codes });
    } catch (e) {
      // fetch itself failing ("Failed to fetch") is a network problem, not a message for the viewer.
      setError(e instanceof TypeError ? "Could not reach the server. Please try again." : e instanceof Error ? e.message : "Request failed");
    } finally {
      setBusy(false);
    }
  };

  // Sample buttons: fixed text and specialties, no AI call. Condition: every specialty.
  const applySample = async (s: Sample) => {
    if (!snap) return;
    setSymptom(s.text);
    setRequired(s.specialties);
    setCondition("all_required");
    setAiNote(`Sample "${s.label}": ${s.specialties.map(specialtyLabel).join(", ")}. No AI was used. Check and edit before sending.`);
    await call({ action: "state", sim_id: snap.sim_id, required: s.specialties });
  };

  const names = new Map(snap?.hospitals.map((h) => [h.hospital_id, h.name]));
  const numberOf = new Map(snap?.requests.map((r) => [r.request_id, r.request_no]));
  const targetsOf = (id: string) => (snap?.targets ?? []).filter((t) => t.request_id === id);
  const greens = snap?.coverage.filter((c) => c.status === "green").length ?? 0;

  const send = async () => {
    setMessage(null);
    const s = await act({ action: "send", condition });
    const r = s?.result as { target_count?: number; request_no?: number } | undefined;
    if (r) setMessage(`Ambulance #${r.request_no ?? "?"}: request sent to ${r.target_count ?? 0} hospital(s).`);
  };

  // Moving the clock or a doctor leaving re-checks every waiting hospital in the database.
  const pendingCount = (s: Snapshot | null) => (s?.targets ?? []).filter((t) => t.status === "pending").length;
  const afterRecheck = (before: number, s: Snapshot | null, what: string) => {
    if (!s) return;
    const lost = before - pendingCount(s);
    setMessage(
      lost > 0
        ? `${what} ${lost} waiting hospital(s) can no longer accept and are marked unavailable.`
        : `${what} No waiting hospital was affected.`,
    );
  };
  const moveClock = async (iso: string, label: string) => {
    const before = pendingCount(snap);
    afterRecheck(before, await act({ action: "clock", time: iso }), `Clock moved to ${label}.`);
  };
  const doctorLeaves = async (hospital_id: string, specialty: string) => {
    const before = pendingCount(snap);
    const who = names.get(hospital_id) ?? "Hospital";
    afterRecheck(before, await act({ action: "leave", hospital_id, specialty }), `${specialtyLabel(specialty)} doctor left ${who}.`);
  };

  const accept = async (request_id: string, hospital_id: string) => {
    const s = await act({ action: "accept", request_id, hospital_id });
    const r = s?.result as { result?: string; missing?: string[] } | undefined;
    const who = names.get(hospital_id) ?? "Hospital";
    if (r?.result === "accepted") setMessage(`${who} accepted. All needed doctor slots are booked together.`);
    else if (r?.result === "unavailable")
      setMessage(`${who} cannot accept: ${missingText(r.missing)}. Nothing was booked.`);
    else if (r?.result === "already_decided") setMessage("Already decided. Another hospital accepted first.");
    else if (r?.result) setMessage(`Result: ${r.result}`);
  };

  const runIncident = async () => {
    setMessage(null);
    const s = await act({ action: "incident" });
    if (s?.result) setIncident(s.result as unknown as Incident);
  };

  const reset = async () => {
    setIncident(null);
    setMessage("Reset: the clock is back to 14:00 and every request was cleared.");
    await act({ action: "reset" });
  };

  return (
    <>
      <div className="banner">
        Fictional demo with made-up data. It cannot be used in a real emergency.
      </div>
      <main className="wrap">
        {demoMode && (
          <div className="card demo-banner" role="note">
            <strong>Offline demo: this view is a reproduction running in your browser.</strong>
            <div>
              The real all-or-nothing booking and the protection against simultaneous presses run on the
              server. This view only reproduces the results in your browser and saves nothing.
            </div>
            <div className="muted">
              Available here: colors, the Accident button, moving the clock to 23:00, and Reset. Reload the page
              to try the server again.
            </div>
          </div>
        )}
        <HowItWorks />
        <header className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h1 style={{ margin: 0 }}>ER Match</h1>
            <div className="muted">Emergency room acceptance matching simulator (city of Northbridge, fictional)</div>
          </div>
          <div className="row">
            <div className="muted">Clock (UTC)</div>
            <strong style={{ fontSize: "1.3rem" }}><Num>{snap ? clockLabel(snap.sim_time) : "--:--"}</Num></strong>
            {CLOCK_PRESETS.map((p) => (
              <button
                key={p.label}
                disabled={!snap || busy || new Date(p.iso) <= new Date(snap.sim_time)}
                title={snap && new Date(p.iso) < new Date(snap.sim_time) ? "The clock only moves forward. Press Reset to go back to 14:00." : undefined}
                onClick={() => moveClock(p.iso, p.label)}
              >
                Go to <Num>{p.label}</Num>
              </button>
            ))}
          </div>
        </header>
        <div className="muted" style={{ marginTop: "-0.6rem" }}>
          The clock only moves forward. To go back to daytime, press Reset (it starts every request over).
        </div>

        {error && <div className="error" role="alert"><Live text={error} /></div>}
        {message && <div role="status"><Live text={message} /></div>}

        <div className="cols">
          <section className="card">
            <h2>
              Hospitals: <Num>{greens}</Num> green of <Num>{snap?.coverage.length ?? 0}</Num>
            </h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Arrival times were calculated in advance on real roads (Amazon Location Service, ordinary car,
              traffic not included). They are not live and do not change with the clock. Green hospitals are
              listed fastest first.
            </p>
            <HospitalMap hospitals={snap?.coverage ?? []} origin={snap?.origin ?? null} />
            {snap?.coverage.map((h) => (
              <div key={h.hospital_id} className={`hospital ${h.status}`}>
                <div className="name">
                  <span className={`dot ${h.status}`} />
                  {h.name}
                </div>
                <div className="muted">
                  <Num>{arrivalText(h)}</Num>
                </div>
                <div className="detail">
                  <Live
                    text={
                      h.missing.length === 0
                        ? "All needed specialties on duty"
                        : h.missing.map((m) => `${specialtyLabel(m)} not on duty`).join(", ")
                    }
                  />
                </div>
                {h.present.length > 0 && (
                  <div className="detail row">
                    <select
                      aria-label={`Doctor leaving ${h.name}`}
                      value={leaving[h.hospital_id] ?? h.present[0]}
                      onChange={(e) => setLeaving({ ...leaving, [h.hospital_id]: e.target.value })}
                    >
                      {h.present.map((p) => (
                        <option key={p} value={p}>{specialtyLabel(p)}</option>
                      ))}
                    </select>
                    <button
                      className="small"
                      disabled={busy || demoMode}
                      onClick={() => doctorLeaves(h.hospital_id, leaving[h.hospital_id] ?? h.present[0])}
                    >
                      Doctor leaves
                    </button>
                  </div>
                )}
              </div>
            ))}
          </section>

          <div style={{ display: "grid", gap: "1rem", alignContent: "start" }}>
            <section className="card">
              <h2>Paramedic request</h2>
              <div className="row" role="group" aria-label="Sample cases" style={{ marginBottom: "0.3rem" }}>
                <span className="muted">Samples:</span>
                {SAMPLES.map((s) => (
                  <button key={s.id} className="small" disabled={!snap || busy || demoMode} onClick={() => applySample(s)}>
                    {s.label}
                  </button>
                ))}
              </div>
              <p className="muted" style={{ marginTop: 0 }}>
                The specialty combinations are samples to show how the system works. They are not medical judgments.
              </p>
              <label className="muted" htmlFor="symptom">Symptoms (fictional, text only)</label>
              <textarea
                id="symptom"
                rows={3}
                maxLength={500}
                value={symptom}
                onChange={(e) => setSymptom(e.target.value)}
                placeholder="e.g. Fell from a bicycle, deep cut on the cheek, broken teeth, hit the head."
                style={{ width: "100%", font: "inherit", marginBottom: "0.4rem" }}
              />
              <div className="row" style={{ marginBottom: "0.4rem" }}>
                <button disabled={!snap || busy || demoMode || symptom.trim().length < 3} onClick={suggest}>
                  Suggest specialties
                </button>
                <span className="muted">
                  AI suggests specialties only. The paramedic decides. Do not enter real patient information.
                </span>
              </div>
              {aiNote && (
                <p role="status" className="muted">
                  <Live text={aiNote} />
                </p>
              )}
              <div className="checks" role="group" aria-label="Needed specialties">
                {SPECIALTIES.map((s) => (
                  <label key={s.code}>
                    <input type="checkbox" checked={required.includes(s.code)} onChange={() => toggle(s.code)} />
                    {s.label}
                  </label>
                ))}
              </div>
              <p className="muted">
                The specialty list is a way to show how the system works. It is not a medical judgment.
              </p>
              <div className="row">
                <select
                  aria-label="Condition"
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as "all_required" | "at_least_2")}
                >
                  <option value="all_required">Only hospitals with every specialty</option>
                  <option value="at_least_2" disabled={required.length < 2}>Hospitals with 2 or more</option>
                </select>
                <button className="primary" disabled={!snap || busy || demoMode} onClick={send}>Send request to all</button>
              </div>
            </section>

            <section className="card">
              <h2>Hospital responses</h2>
              {snap?.requests.length === 0 && <div className="muted">No requests yet.</div>}
              {(snap?.requests ?? []).map((r) => {
                const targets = targetsOf(r.request_id);
                const waiting = targets.filter((t) => t.status === "pending").length;
                const summary =
                  r.status === "confirmed"
                    ? `Accepted by ${names.get(r.confirmed_hospital_id ?? "") ?? "a hospital"}`
                    : r.status === "withdrawn"
                      ? "No hospital could accept"
                      : waiting === 0
                        ? "No hospital can accept now"
                        : `Waiting for ${waiting} hospital(s)`;
                return (
                  <div key={r.request_id} className="request">
                    <div className="row" style={{ justifyContent: "space-between" }}>
                      <strong>
                        Ambulance #<Num>{r.request_no}</Num>
                      </strong>
                      <Live
                        className={`tag ${r.status === "confirmed" ? "accepted" : r.status === "withdrawn" ? "withdrawn" : ""}`}
                        text={r.status}
                      />
                    </div>
                    <div className="muted">
                      {r.required_specialties.map(specialtyLabel).join(" + ")}
                      {r.condition === "at_least_2" ? " (2 or more)" : " (all)"}
                    </div>
                    <div>
                      <Live text={summary} />
                    </div>
                    {r.status === "sending" &&
                      targets.map((t) => (
                        <div className="target" key={t.hospital_id}>
                          <span>
                            {names.get(t.hospital_id) ?? t.hospital_id}
                            {t.status === "unavailable" && t.missing && t.missing.length > 0 && (
                              <span className="muted">
                                {" "}
                                <Live text={`(${missingText(t.missing)})`} />
                              </span>
                            )}
                          </span>
                          {t.status === "pending" ? (
                            <button className="small" disabled={busy || demoMode} onClick={() => accept(r.request_id, t.hospital_id)}>
                              Accept
                            </button>
                          ) : (
                            <Live className={`tag ${t.status}`} text={t.status} />
                          )}
                        </div>
                      ))}
                  </div>
                );
              })}
            </section>
            <section className="card">
              <h2>Accident and reset</h2>
              <div className="row">
                <button className="danger" disabled={!snap || busy} onClick={runIncident}>
                  Accident: 10 ambulances at once
                </button>
                <button disabled={!snap || busy} onClick={reset}>Reset</button>
              </div>
              {incident && (
                <>
                  <p>
                    <Num>{incident.confirmed}</Num> matched, <Num>{incident.unmatched}</Num> without a hospital.
                  </p>
                  <ol className="incident-steps">
                    {incident.steps.map((st) => (
                      <li key={st.request_id}>
                        Ambulance #<Num>{numberOf.get(st.request_id) ?? st.step}</Num>:{" "}
                        <Live
                          text={
                            st.result === "accepted"
                              ? (names.get(st.hospital_id ?? "") ?? "accepted")
                              : "no hospital"
                          }
                        />
                      </li>
                    ))}
                  </ol>
                </>
              )}
              <div>
                Double assignments:{" "}
                <span className={`counter ${snap && snap.double_assignments === 0 ? "ok" : "bad"}`}>
                  <Num>{snap ? snap.double_assignments : "-"}</Num>
                </span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
