import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { CAMPUS_CENTER, CAMPUS_BOUNDARY } from '../config/constants.js';
import { getStatusPinColor, STATUS_LABEL, CATEGORY_LABEL } from '../lib/badges.js';

function escapePopupText(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isPointInsideCampus(lat, lng, polygon = CAMPUS_BOUNDARY) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [yi, xi] = polygon[i];
    const [yj, xj] = polygon[j];
    const intersect = ((yi > lat) !== (yj > lat)) && (lng < ((xj - xi) * (lat - yi)) / ((yj - yi) || 1e-12) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

export function CampusMap({
  reports = [],
  selectedCoords = null,
  onSelectCoords = null,
  onSelectReport = null,
  focusTarget = null,
  visible = true,
  interactiveTarget = true,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const targetMarkerRef = useRef(null);
  const lastValidLatLngRef = useRef({ lat: -6.40827, lng: 108.28155 });
  const reportMarkersLayerRef = useRef(null);
  const reportMarkersMapRef = useRef(new Map());
  const highlightLayerRef = useRef(null);
  const reportsRef = useRef(reports);
  reportsRef.current = reports;
  const onSelectCoordsRef = useRef(onSelectCoords);
  onSelectCoordsRef.current = onSelectCoords;
  const onSelectReportRef = useRef(onSelectReport);
  onSelectReportRef.current = onSelectReport;

  // Inisialisasi instance Leaflet sekali dalam non-reactive ref
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const map = L.map(el, {
      center: CAMPUS_CENTER,
      zoom: 17,
      zoomControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    L.polygon(CAMPUS_BOUNDARY, {
      color: '#1d4ed8',
      weight: 1.5,
      dashArray: '5, 5',
      fillColor: '#1d4ed8',
      fillOpacity: 0.05,
    })
      .addTo(map)
      .bindTooltip('Area kampus Politeknik Negeri Indramayu', { sticky: false });

    const markersLayer = L.layerGroup().addTo(map);
    reportMarkersLayerRef.current = markersLayer;
    mapRef.current = map;

    map.on('popupopen', (e) => {
      const popupEl = e.popup?.getElement?.();
      const btn = popupEl?.querySelector?.('[data-popup-detail-id]');
      if (!btn) return;
      btn.onclick = () => {
        const id = btn.getAttribute('data-popup-detail-id');
        const found = reportsRef.current.find((item) => String(item.id) === String(id));
        if (found) onSelectReportRef.current?.(found, btn);
      };
    });

    if (interactiveTarget) {
      const initialLat = Number.isFinite(Number(selectedCoords?.lat)) ? Number(selectedCoords.lat) : -6.40827;
      const initialLng = Number.isFinite(Number(selectedCoords?.lng)) ? Number(selectedCoords.lng) : 108.28155;

      const targetIcon = L.divIcon({
        className: 'custom-target-pin',
        html: '<div class="target-pin-pulse"></div>',
        iconSize: [22, 22],
        iconAnchor: [11, 11],
      });

      const marker = L.marker([initialLat, initialLng], {
        icon: targetIcon,
        draggable: true,
        keyboard: false,
      }).addTo(map);

      marker.bindPopup('<b>Titik laporan baru</b><br/>Geser pin atau klik peta untuk memindahkan.');

      lastValidLatLngRef.current = { lat: initialLat, lng: initialLng };

      marker.on('dragend', (e) => {
        const pos = e.target.getLatLng();
        if (!isPointInsideCampus(pos.lat, pos.lng)) {
          marker.setLatLng([lastValidLatLngRef.current.lat, lastValidLatLngRef.current.lng]);
          L.popup()
            .setLatLng([pos.lat, pos.lng])
            .setContent("<b>Di luar area kampus!</b><br/>Titik laporan harus di dalam zona Polindra.")
            .openOn(map);
          return;
        }
        lastValidLatLngRef.current = { lat: pos.lat, lng: pos.lng };
        onSelectCoordsRef.current?.(pos.lat, pos.lng);
      });

      map.on('click', (e) => {
        const { lat, lng } = e.latlng;
        if (!isPointInsideCampus(lat, lng)) {
          L.popup()
            .setLatLng([lat, lng])
            .setContent("<b>Di luar area kampus!</b><br/>Pilih titik di dalam garis biru Polindra.")
            .openOn(map);
          return;
        }
        lastValidLatLngRef.current = { lat, lng };
        onSelectCoordsRef.current?.(lat, lng);
      });

      targetMarkerRef.current = marker;
    }

    return () => {
      map.remove();
      mapRef.current = null;
      targetMarkerRef.current = null;
      reportMarkersLayerRef.current = null;
      highlightLayerRef.current = null;
      reportMarkersMapRef.current.clear();
    };
  }, [interactiveTarget]);

  // Sinkronisasi posisi pin target ketika koordinat berubah dari input, preset, atau GPS
  useEffect(() => {
    const marker = targetMarkerRef.current;
    if (!marker || !selectedCoords) return;
    const lat = Number(selectedCoords.lat);
    const lng = Number(selectedCoords.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
    const current = marker.getLatLng();
    if (Math.abs(current.lat - lat) > 1e-6 || Math.abs(current.lng - lng) > 1e-6) {
      if (isPointInsideCampus(lat, lng)) { lastValidLatLngRef.current = { lat, lng }; }
      marker.setLatLng([lat, lng]);
    }
  }, [selectedCoords]);

  // Invalidate ukuran peta & fokus kamera + highlight pin target saat tab peta dibuka
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !visible) return;

    const frame = requestAnimationFrame(() => {
      map.invalidateSize({ animate: false });

      if (!focusTarget) return;
      const lat = Number(focusTarget.lat);
      const lng = Number(focusTarget.lng);
      const zoom = Math.max(Number(focusTarget.zoom) || 19, 19);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      map.flyTo([lat, lng], zoom, { animate: true, duration: 0.65 });

      if (!highlightLayerRef.current) {
        highlightLayerRef.current = L.layerGroup().addTo(map);
      }
      highlightLayerRef.current.clearLayers();

      // Lingkaran highlight ganda agar titik laporan langsung terlihat mencolok
      L.circleMarker([lat, lng], {
        radius: 26,
        color: '#3b82f6',
        weight: 2.5,
        opacity: 0.9,
        fillColor: '#3b82f6',
        fillOpacity: 0.18,
        interactive: false,
      }).addTo(highlightLayerRef.current);

      L.circleMarker([lat, lng], {
        radius: 15,
        color: '#f59e0b',
        weight: 3,
        opacity: 1,
        fillColor: '#f59e0b',
        fillOpacity: 0.25,
        interactive: false,
      }).addTo(highlightLayerRef.current);

      // Buka popup marker laporan yang sesuai (berdasarkan ID atau koordinat terdekat)
      const targetId = focusTarget.reportId ?? focusTarget.id;
      let matched = targetId != null ? reportMarkersMapRef.current.get(String(targetId)) : null;
      if (!matched) {
        let bestDist = 0.0002;
        for (const entry of reportMarkersMapRef.current.values()) {
          const dist = Math.hypot(entry.lat - lat, entry.lng - lng);
          if (dist < bestDist) {
            bestDist = dist;
            matched = entry;
          }
        }
      }
      if (matched?.marker) {
        setTimeout(() => {
          matched.marker.openPopup();
        }, 250);
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [focusTarget, visible, reports]);

  // Render pin seluruh laporan pada layer group
  useEffect(() => {
    const layer = reportMarkersLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    reports.forEach((rep) => {
      const lat = Number(rep.latitude);
      const lng = Number(rep.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;

      const color = getStatusPinColor(rep.status);
      const pinHtml = `
        <div style="
          width: 26px;
          height: 26px;
          background: ${color};
          border: 3px solid #ffffff;
          border-radius: 50% 50% 50% 0;
          transform: rotate(-45deg);
          box-shadow: 0 2px 6px rgba(15,23,42,0.35);
          display: flex;
          align-items: center;
          justify-content: center;
        ">
          <div style="width: 7px; height: 7px; background: #fff; border-radius: 50%; transform: rotate(45deg);"></div>
        </div>
      `;

      const icon = L.divIcon({
        className: 'report-status-pin',
        html: pinHtml,
        iconSize: [26, 26],
        iconAnchor: [13, 26],
        popupAnchor: [0, -24],
      });

      const marker = L.marker([lat, lng], { icon, keyboard: false });
      marker.bindPopup(`
        <div style="min-width: 190px;">
          <div style="font-size: 12px; font-weight: 700; color: ${color}; margin-bottom: 2px;">
            ${escapePopupText(STATUS_LABEL[rep.status] || rep.status)} &bull; ${escapePopupText(CATEGORY_LABEL[rep.category] || rep.category)}
          </div>
          <div style="font-size: 14px; font-weight: 700; color: var(--ink); margin-bottom: 4px;">
            ${escapePopupText(rep.title)}
          </div>
          <div style="font-size: 12px; color: var(--ink-soft); margin-bottom: 6px;">
            ${escapePopupText(rep.description)}
          </div>
          <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px;">
            <span style="font-size: 12px; font-weight: 700; color: var(--brand);">
              ${Number(rep.upvotes || 0)} dukungan
            </span>
            <button type="button" data-popup-detail-id="${escapePopupText(rep.id)}" style="font-size: 12px; font-weight: 700; color: var(--brand); text-decoration: underline; background: none; border: 0; padding: 4px 0; cursor: pointer;">
              Detail
            </button>
          </div>
        </div>
      `);
      reportMarkersMapRef.current.set(String(rep.id), { marker, lat, lng, report: rep });
      marker.addTo(layer);
    });
  }, [reports]);

  return <div id="campus-map" ref={containerRef} role="application" aria-label="Peta kampus Politeknik Negeri Indramayu" />;
}
