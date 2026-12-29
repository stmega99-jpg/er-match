"use client";

import { useCallback, useEffect, useState } from "react";
import { CLOCK_PRESETS, SPECIALTIES, specialtyLabel } from "@/lib/specialties";

type Coverage = {
  hospital_id: string;
  name: string;
  distance_m: number;
  present: string[];
  missing: string[];
  status: "green" | "yellow";
};
type RequestRow = {
  request_id: string;
  required_specialties: string[];
  condition: "all_required" | "at_least_2";
  status: "sending" | "confirmed" | "withdrawn";
  confirmed_hospital_id: string | null;
  created_at: string;
};
type Target = { request_id: string; hospital_id: string; status: string };
type Snapshot = {
  sim_id: string;
  sim_time: string;
  coverage: Coverage[];
  hospitals: { hospital_id: string; name: string }[];
  requests: RequestRow[];
  targets: Target[];
  double_assignments: number;
  result?: Record<string, unknown> | number | null;
};
type Incident = { ambulances: number; confirmed: number; unmatched: number; double_assignments: number };

const STORAGE_KEY = "er-match-sim-id";
const DEFAULT_REQUIRED = ["neurosurgery", "oral_surgery", "plastic_surgery"];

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

  const call = useCallback(
    async (body: Record<string, unknown>) => {
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/sim", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ required, ...body }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Request failed");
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
    [required],
  );

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/sim", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ action: "init", sim_id: localStorage.getItem(STORAGE_KEY), required: DEFAULT_REQUIRED }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error ?? "Request failed");
        if (cancelled) return;
        setSnap(json as Snapshot);
        localStorage.setItem(STORAGE_KEY, json.sim_id);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Request failed");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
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
  const names = new Map(snap?.hospitals.map((h) => [h.hospital_id, h.name]));
  const targetsOf = (id: string) => (snap?.targets ?? []).filter((t) => t.request_id === id);
  const greens = snap?.coverage.filter((c) => c.status === "green").length ?? 0;

  const send = async () => {
    setMessage(null);
    const s = await act({ action: "send", condition });
    const r = s?.result as { target_count?: number } | undefined;
    if (r) setMessage(`Request sent to ${r.target_count ?? 0} hospital(s).`);
  };

  const accept = async (request_id: string, hospital_id: string) => {
    const s = await act({ action: "accept", request_id, hospital_id });
    const r = s?.result as { result?: string; missing?: string[] } | undefined;
    const who = names.get(hospital_id) ?? "Hospital";
    if (r?.result === "accepted") setMessage(`${who} accepted. All needed doctor slots are booked together.`);
    else if (r?.result === "unavailable")
      setMessage(`${who} cannot accept: ${(r.missing ?? []).map(specialtyLabel).join(", ")} not on duty. Nothing was booked.`);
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
    setMessage("Reset to the starting state.");
    await act({ action: "reset" });
  };

  return (
    <>
      <div className="banner">
        Fictional demo with made-up data. It cannot be used in a real emergency.
      </div>
      <main className="wrap">
        <header className="row" style={{ justifyContent: "space-between" }}>
          <div>
            <h1 style={{ margin: 0 }}>ER Match</h1>
            <div className="muted">Emergency room acceptance matching simulator (city of Northbridge, fictional)</div>
          </div>
          <div className="row">
            <div className="muted">Clock (UTC)</div>
            <strong style={{ fontSize: "1.3rem" }}>{snap ? clockLabel(snap.sim_time) : "--:--"}</strong>
            {CLOCK_PRESETS.map((p) => (
              <button key={p.label} disabled={!snap || busy} onClick={() => act({ action: "clock", time: p.iso })}>
                Go to {p.label}
              </button>
            ))}
          </div>
        </header>

        {error && <div className="error" role="alert">{error}</div>}
        {message && <div role="status">{message}</div>}

        <div className="cols">
          <section className="card">
            <h2>Hospitals ({greens} green of {snap?.coverage.length ?? 0})</h2>
            <div className="mapbox" style={{ marginBottom: "0.6rem" }}>Map area (added in a later step)</div>
            {snap?.coverage.map((h) => (
              <div key={h.hospital_id} className={`hospital ${h.status}`}>
                <div className="name">
                  <span className={`dot ${h.status}`} />
                  {h.name}
                </div>
                <div className="muted">{(h.distance_m / 1000).toFixed(1)} km</div>
                <div className="detail">
                  {h.missing.length === 0
                    ? "All needed specialties on duty"
                    : h.missing.map((m) => `${specialtyLabel(m)} not on duty`).join(", ")}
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
                      disabled={busy}
                      onClick={() => act({ action: "leave", hospital_id: h.hospital_id, specialty: leaving[h.hospital_id] ?? h.present[0] })}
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
                <button className="primary" disabled={!snap || busy} onClick={send}>Send request to all</button>
              </div>
            </section>

            <section className="card">
              <h2>Hospital responses</h2>
              {snap?.requests.length === 0 && <div className="muted">No requests yet.</div>}
              {snap?.requests.slice(0, 3).map((r) => (
                <div key={r.request_id} style={{ marginBottom: "0.8rem" }}>
                  <div>
                    <strong>{r.required_specialties.map(specialtyLabel).join(" + ")}</strong>{" "}
                    <span className={`tag ${r.status === "confirmed" ? "accepted" : r.status === "withdrawn" ? "withdrawn" : ""}`}>
                      {r.status}
                    </span>
                  </div>
                  {targetsOf(r.request_id).map((t) => (
                    <div className="target" key={t.hospital_id}>
                      <span>{names.get(t.hospital_id) ?? t.hospital_id}</span>
                      {t.status === "pending" ? (
                        <button className="small" disabled={busy} onClick={() => accept(r.request_id, t.hospital_id)}>
                          Accept
                        </button>
                      ) : (
                        <span className={`tag ${t.status}`}>{t.status}</span>
                      )}
                    </div>
                  ))}
                </div>
              ))}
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
                <p>
                  {incident.confirmed} matched, {incident.unmatched} without a hospital.
                </p>
              )}
              <div>
                Double assignments:{" "}
                <span className={`counter ${snap && snap.double_assignments === 0 ? "ok" : "bad"}`}>
                  {snap ? snap.double_assignments : "-"}
                </span>
              </div>
            </section>
          </div>
        </div>
      </main>
    </>
  );
}
