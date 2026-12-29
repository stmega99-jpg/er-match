// In-browser demo: a copy of the server rules for the four things the offline demo
// shows (colors, the Accident button, moving the clock to 23:00, Reset).
//
// The real rules live in the database functions (migrations 0002-0011). This copy is
// for the page when the server is unavailable. It has no row locks, so it does not
// show the server's protection against simultaneous presses; it only reproduces the
// results of one user's actions. db/tests/demo-parity.mjs runs the same steps on the
// database and on this file and fails if they differ. Change both together.
import { DEMO_DATA } from './demo-data.mjs';

export const DEMO_ORIGIN = { lon: -122.33, lat: 47.6, radius_m: 20000 }; // lib/specialties.ts CITY
export const DEMO_START = '2027-01-11T14:00:00.000Z';
const TRIO = ['neurosurgery', 'oral_surgery', 'plastic_surgery'];

// Seed order and rules from seed_simulation (0003, positions 0004).
const SEED_NAMES = [
  'Northbridge General Hospital', 'Lantern Bay Medical Center', 'Kestrel Ridge Hospital',
  'Mossgate Memorial Hospital', 'Alder Point Clinic Hospital', 'Saltmarsh Regional Hospital',
  'Copperfield Medical Center', 'Willowmere Hospital', 'Foxglove Heights Hospital',
  'Driftwood Community Hospital', 'Brindle Hill Medical Center', 'Ironwood Bay Hospital',
  'Quillstone Hospital', 'Marrow Creek Medical Center', 'Tidewater Park Hospital'];
const CODES = ['neurosurgery', 'oral_surgery', 'plastic_surgery', 'obstetrics', 'emergency', 'pediatrics', 'ent'];
const BASE = Date.parse('2027-01-11T00:00:00Z');
const HOUR = 3600 * 1000;

// Great-circle distance in meters (PostGIS uses the spheroid; the difference is < 0.5%).
function distanceM(lon1, lat1, lon2, lat2) {
  const r = 6371008.8;
  const rad = Math.PI / 180;
  const dLat = (lat2 - lat1) * rad;
  const dLon = (lon2 - lon1) * rad;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * rad) * Math.cos(lat2 * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * r * Math.asin(Math.sqrt(a));
}

function seed() {
  const byName = new Map(DEMO_DATA.hospitals.map((h) => [h.name, h]));
  const hospitals = SEED_NAMES.map((name, idx) => {
    const d = byName.get(name);
    if (!d) throw new Error(`demo data has no hospital ${name}`);
    return { hospital_id: `demo-h${idx + 1}`, name, lon: d.lon, lat: d.lat, travel_s: d.travel_s, road_m: d.road_m };
  });
  const shifts = [];
  hospitals.forEach((h, idx) => {
    const i = idx + 1;
    CODES.forEach((code, kdx) => {
      const k = kdx + 1;
      if ((i + k) % 5 !== 0) shifts.push({ h: h.hospital_id, code, start: BASE + 8 * HOUR, end: BASE + 20 * HOUR });
      if ((i + 2 * k) % 3 === 0) {
        shifts.push({ h: h.hospital_id, code, start: BASE - 4 * HOUR, end: BASE + 8 * HOUR });
        shifts.push({ h: h.hospital_id, code, start: BASE + 20 * HOUR, end: BASE + 32 * HOUR });
      }
    });
  });
  shifts.forEach((s, n) => Object.assign(s, { id: `demo-s${n + 1}`, status: 'open' }));
  return { now: Date.parse(DEMO_START), hospitals, shifts, requests: [], targets: [], assignments: [], nextNo: 1 };
}

const sortedUnique = (codes) => [...new Set(codes)].sort();
const onDuty = (st, h, code) =>
  st.shifts.find((s) => s.h === h && s.code === code && s.status === 'open' && s.start <= st.now && st.now < s.end);

function coverage(st, required) {
  const req = sortedUnique(required);
  const rows = st.hospitals
    .map((h) => {
      const present = req.filter((c) => onDuty(st, h.hospital_id, c));
      const missing = req.filter((c) => !onDuty(st, h.hospital_id, c));
      return {
        hospital_id: h.hospital_id, name: h.name, lon: h.lon, lat: h.lat,
        distance_m: distanceM(DEMO_ORIGIN.lon, DEMO_ORIGIN.lat, h.lon, h.lat),
        present, missing, status: missing.length === 0 ? 'green' : 'yellow',
        travel_s: h.travel_s, road_m: h.road_m,
      };
    })
    .filter((c) => c.distance_m <= DEMO_ORIGIN.radius_m);
  // Same order as /api/sim: green first, fastest arrival first; then yellow, fastest first.
  const rank = (s) => (s === 'green' ? 0 : 1);
  return rows.sort((a, b) => rank(a.status) - rank(b.status) || a.travel_s - b.travel_s || a.distance_m - b.distance_m);
}

// accept_request: all needed slots or nothing.
function accept(st, req, hospitalId) {
  if (req.status !== 'sending') return 'already_decided';
  const target = st.targets.find((t) => t.request_id === req.request_id && t.hospital_id === hospitalId);
  if (!target || target.status !== 'pending') return 'not_target';
  const slots = req.required_specialties.map((c) => onDuty(st, hospitalId, c)).filter(Boolean);
  if (slots.length < req.required_specialties.length) {
    target.status = 'unavailable';
    target.missing = req.required_specialties.filter((c) => !onDuty(st, hospitalId, c));
    return 'unavailable';
  }
  for (const s of slots) {
    s.status = 'reserved';
    st.assignments.push({ request_id: req.request_id, hospital_id: hospitalId, shift_id: s.id });
  }
  req.status = 'confirmed';
  req.confirmed_hospital_id = hospitalId;
  for (const t of st.targets) {
    if (t.request_id === req.request_id && t.status === 'pending') t.status = t.hospital_id === hospitalId ? 'accepted' : 'withdrawn';
  }
  return 'accepted';
}

// run_incident (0009): 10 requests for the three specialties, hospitals fastest first.
function incident(st) {
  const created = [];
  for (let n = 0; n < 10; n++) {
    const req = {
      request_id: `demo-r${st.nextNo}`, request_no: st.nextNo++, required_specialties: TRIO,
      condition: 'all_required', status: 'sending', confirmed_hospital_id: null, created_at: new Date().toISOString(),
    };
    st.requests.push(req);
    for (const c of coverage(st, TRIO)) {
      if (c.missing.length === 0) st.targets.push({ request_id: req.request_id, hospital_id: c.hospital_id, status: 'pending', missing: null });
    }
    created.push(req);
  }
  const travel = new Map(st.hospitals.map((h) => [h.hospital_id, h.travel_s]));
  let confirmed = 0;
  let unmatched = 0;
  const steps = created.map((req, n) => {
    const order = st.targets
      .filter((t) => t.request_id === req.request_id && t.status === 'pending')
      .sort((a, b) => travel.get(a.hospital_id) - travel.get(b.hospital_id));
    let winner = null;
    for (const t of order) {
      if (accept(st, req, t.hospital_id) === 'accepted') { winner = t.hospital_id; break; }
    }
    if (winner) confirmed++;
    else {
      unmatched++;
      req.status = 'withdrawn';
      for (const t of st.targets) if (t.request_id === req.request_id && t.status === 'pending') t.status = 'withdrawn';
    }
    return { step: n + 1, request_id: req.request_id, result: winner ? 'accepted' : 'no_hospital', hospital_id: winner };
  });
  return { ambulances: 10, confirmed, unmatched, double_assignments: doubleAssignments(st), steps };
}

function doubleAssignments(st) {
  const seen = new Map();
  for (const a of st.assignments) seen.set(a.shift_id, (seen.get(a.shift_id) ?? 0) + 1);
  return [...seen.values()].filter((n) => n > 1).length;
}

// The page-facing API: same shape as /api/sim answers.
export function createDemo() {
  let st = seed();
  const snapshot = (required, result = null) => ({
    sim_id: 'demo',
    origin: DEMO_ORIGIN,
    sim_time: new Date(st.now).toISOString(),
    coverage: coverage(st, required),
    travel_computed_at: DEMO_DATA.travel_computed_at,
    hospitals: st.hospitals.map((h) => ({ hospital_id: h.hospital_id, name: h.name })),
    requests: [...st.requests].sort((a, b) => b.request_no - a.request_no).slice(0, 10),
    targets: st.targets,
    double_assignments: doubleAssignments(st),
    result,
  });
  return {
    // body: { action, required, time } as sent to /api/sim. Returns { status, json }.
    handle(body) {
      const required = Array.isArray(body.required) && body.required.length > 0 ? body.required : TRIO;
      switch (body.action) {
        case 'init':
        case 'state':
          return { status: 200, json: snapshot(required) };
        case 'incident':
          return { status: 200, json: snapshot(required, incident(st)) };
        case 'clock': {
          const t = Date.parse(body.time);
          if (Number.isNaN(t)) return { status: 400, json: { error: 'unknown clock time' } };
          if (t < st.now) return { status: 400, json: { error: 'The clock only moves forward. Press Reset to start over from 14:00.' } };
          st.now = t;
          return { status: 200, json: snapshot(required) };
        }
        case 'reset':
          st = seed();
          return { status: 200, json: snapshot(required) };
        default:
          return { status: 400, json: { error: 'Not available in the offline demo.' } };
      }
    },
  };
}

// For db/tests/demo-parity.mjs.
export const _internal = { seed, coverage, incident };
