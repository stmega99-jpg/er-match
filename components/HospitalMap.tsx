"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { useEffect, useRef, useState } from "react";
import type { Map as MlMap, Marker } from "maplibre-gl";
import { specialtyLabel } from "@/lib/specialties";

export type MapHospital = {
  hospital_id: string;
  name: string;
  lon: number;
  lat: number;
  missing: string[];
  status: "green" | "yellow";
  travel_s: number | null;
};

// Public values: the key only allows map display (geo-maps:*) from this site's domains.
const API_KEY = process.env.NEXT_PUBLIC_LOCATION_API_KEY;
const REGION = process.env.NEXT_PUBLIC_LOCATION_REGION ?? "us-east-1";
const COLORS = { green: "#1f9d55", yellow: "#d69e2e" };

export type MapOrigin = { lon: number; lat: number; radius_m: number };

// Every position drawn here comes from the API: hospitals from hospital_coverage
// (public.hospitals.location), the ambulance from the origin the server measured from.
export default function HospitalMap({ hospitals, origin }: { hospitals: MapHospital[]; origin: MapOrigin | null }) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  const ambulance = useRef<Marker | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!API_KEY || !box.current) return;
    let cancelled = false;
    (async () => {
      const maplibre = (await import("maplibre-gl")).default;
      if (cancelled || !box.current) return;
      const m = new maplibre.Map({
        container: box.current,
        style: `https://maps.geo.${REGION}.amazonaws.com/v2/styles/Standard/descriptor?key=${API_KEY}`,
        // Frames every fictional hospital (they spread about 14 km north to south).
        center: [-122.343, 47.61],
        zoom: 11,
        // Keep the map around the fictional city, so one viewer loads a bounded number of
        // tiles (the map tiles are billed per tile after the free tier).
        maxBounds: [
          [-122.52, 47.48],
          [-122.16, 47.74],
        ],
        minZoom: 10,
        maxZoom: 16,
        attributionControl: { compact: true },
      });
      m.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
      m.on("load", () => setReady(true));
      m.on("error", (e) => {
        // A style or tile failure (bad key, referrer not allowed) leaves the list usable.
        if (!m.isStyleLoaded()) setFailed(true);
        console.warn("map error:", e.error?.message);
      });
      map.current = m;
    })();
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    let cancelled = false;
    (async () => {
      const maplibre = (await import("maplibre-gl")).default;
      if (cancelled) return;
      markers.current.forEach((mk) => mk.remove());
      markers.current = hospitals.map((h) => {
        const el = document.createElement("div");
        el.className = `map-pin ${h.status}`;
        el.title = h.name;
        el.style.background = COLORS[h.status];
        const text =
          h.missing.length === 0
            ? "All needed specialties on duty"
            : h.missing.map((s) => `${specialtyLabel(s)} not on duty`).join(", ");
        const popup = new maplibre.Popup({ offset: 12, closeButton: false });
        const body = document.createElement("div");
        const title = document.createElement("strong");
        title.textContent = h.name;
        const line = document.createElement("div");
        line.textContent = text;
        const eta = document.createElement("div");
        eta.textContent =
          h.travel_s == null
            ? "Arrival time n/a"
            : `About ${Math.max(1, Math.round(h.travel_s / 60))} min by car (calculated in advance)`;
        body.append(title, line, eta);
        popup.setDOMContent(body);
        return new maplibre.Marker({ element: el }).setLngLat([h.lon, h.lat]).setPopup(popup).addTo(m);
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [hospitals, ready]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !origin) return;
    let cancelled = false;
    (async () => {
      const maplibre = (await import("maplibre-gl")).default;
      if (cancelled) return;
      ambulance.current?.remove();
      const el = document.createElement("div");
      el.className = "map-ambulance";
      el.textContent = "EMS";
      el.setAttribute("translate", "no");
      el.title = "Ambulance. Distances are measured from here.";
      const popup = new maplibre.Popup({ offset: 14, closeButton: false }).setText(
        "Ambulance (fictional). Distances are measured from here.",
      );
      ambulance.current = new maplibre.Marker({ element: el }).setLngLat([origin.lon, origin.lat]).setPopup(popup).addTo(m);
    })();
    return () => {
      cancelled = true;
    };
  }, [origin, ready]);

  if (!API_KEY || failed) {
    return (
      <div className="mapbox">
        Map unavailable right now. The hospital list below shows the same colors.
      </div>
    );
  }
  return (
    <>
      <div
        ref={box}
        className="map"
        role="region"
        aria-label="Map of fictional hospitals and the ambulance. Green: every needed specialty on duty. Yellow: some missing."
      />
      <div className="map-legend muted">
        <span><span className="map-ambulance legend" translate="no">EMS</span> Ambulance (distances are measured from here)</span>
        <span><span className="dot green" /> Every needed specialty on duty</span>
        <span><span className="dot yellow" /> Some specialties missing</span>
      </div>
    </>
  );
}
