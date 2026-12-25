/**
 * Sensor Fusion Platform integration layer for Grey Wolf.
 * Connects to the Sensor-Fusion-Platform FastAPI backend (VITE_SENSOR_FUSION_API_URL)
 * to fetch multi-sensor observations (Sentinel-1/2, LiDAR, NEXRAD, UAV) and drone object detections,
 * with a built-in multi-sensor mission fallback if the remote backend is sleeping or empty.
 */

export function getSensorFusionApiUrl() {
  const configured =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_SENSOR_FUSION_API_URL;
  return (configured || 'http://localhost:8000').replace(/\/+$/, '');
}

export const FALLBACK_OBSERVATIONS = [
  {
    observation_id: 101,
    sensor_name: 'NEXRAD KTBW',
    sensor_type: 'radar',
    acquired_at: '2026-12-20T06:00:00Z',
    location_name: 'Tampa Bay / Sand Key, FL',
    resolution_m: 250,
    footprint_wkt:
      'POLYGON((-83.05 27.80, -82.60 27.80, -82.60 28.15, -83.05 28.15, -83.05 27.80))',
  },
  {
    observation_id: 102,
    sensor_name: 'Sentinel-2 MSI',
    sensor_type: 'optical_satellite',
    acquired_at: '2026-12-19T16:12:00Z',
    location_name: 'Sand Key Coastal Zone, FL',
    resolution_m: 10,
    footprint_wkt:
      'POLYGON((-82.92 27.90, -82.74 27.90, -82.74 28.04, -82.92 28.04, -82.92 27.90))',
  },
  {
    observation_id: 103,
    sensor_name: 'Sentinel-1 SAR',
    sensor_type: 'sar_satellite',
    acquired_at: '2026-12-19T11:28:00Z',
    location_name: 'Clearwater Pass Maritime Sector',
    resolution_m: 15,
    footprint_wkt:
      'POLYGON((-82.96 27.92, -82.78 27.92, -82.78 28.02, -82.96 28.02, -82.96 27.92))',
  },
  {
    observation_id: 104,
    sensor_name: 'USGS 3DEP LiDAR',
    sensor_type: 'lidar',
    acquired_at: '2026-12-18T14:40:00Z',
    location_name: 'Sand Key Shoreline Elevation',
    resolution_m: 1,
    footprint_wkt:
      'POLYGON((-82.86 27.94, -82.81 27.94, -82.81 27.98, -82.86 27.98, -82.86 27.94))',
  },
];

export const FALLBACK_DETECTIONS = [
  { id: 1, label: 'vessel', confidence: 0.94, lat: 27.9720, lon: -82.8480 },
  { id: 2, label: 'boat', confidence: 0.93, lat: 27.9680, lon: -82.8210 },
  { id: 3, label: 'vehicle', confidence: 0.91, lat: 27.9585, lon: -82.8315 },
  { id: 4, label: 'person', confidence: 0.86, lat: 27.9510, lon: -82.8390 },
  { id: 5, label: 'vehicle', confidence: 0.88, lat: 27.9460, lon: -82.8240 },
  { id: 6, label: 'structure', confidence: 0.96, lat: 27.9635, lon: -82.8330 },
];

async function fetchJson(path, options = {}) {
  const url = `${getSensorFusionApiUrl()}${path}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(2500),
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`Sensor Fusion API ${res.status}: ${text.slice(0, 140)}`);
  }
  return res.json();
}

export function fetchSensors() {
  return fetchJson('/sensors');
}

export function fetchObservations(params = {}) {
  const qs = new URLSearchParams(params).toString();
  return fetchJson(`/observations${qs ? `?${qs}` : ''}`);
}

export function fetchDetections(observationId) {
  const path = observationId
    ? `/detections?observation_id=${encodeURIComponent(observationId)}`
    : '/detections';
  return fetchJson(path);
}

export function ingestNexradTest() {
  return fetchJson('/fetch-and-ingest/nexrad-test', { method: 'POST' });
}

export function ingestNoaaLidarTest() {
  return fetchJson('/fetch-and-ingest/noaa-lidar-test', { method: 'POST' });
}

export function getReportDownloadUrl(bbox) {
  const qs = new URLSearchParams(bbox).toString();
  return `${getSensorFusionApiUrl()}/reports/pdf?${qs}`;
}

function parseWktCoords(wkt) {
  if (!wkt || typeof wkt !== 'string') return [];
  const matches = wkt.match(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/g);
  if (!matches) return [];
  return matches.map((pair) => {
    const [lon, lat] = pair.trim().split(/\s+/).map(Number);
    return [lon, lat];
  });
}

function getSensorColor(Cesium, sensorType = '') {
  const t = String(sensorType).toLowerCase();
  if (t.includes('radar') || t.includes('nexrad')) return Cesium.Color.LIME;
  if (t.includes('lidar')) return Cesium.Color.YELLOW;
  if (t.includes('sar')) return Cesium.Color.DEEPSKYBLUE;
  if (t.includes('uav') || t.includes('drone')) return Cesium.Color.MAGENTA;
  return Cesium.Color.CYAN;
}

/**
 * Plot Sensor Fusion observations (WKT polygons or lat/lon) and drone detections onto a Cesium Viewer.
 * Returns { cleanup, firstTarget }.
 */
export function renderSensorFusionOnGlobe(
  viewer,
  Cesium,
  { observations = [], detections = [] } = {},
) {
  if (!viewer || !Cesium) return { cleanup: () => {}, firstTarget: null };
  const added = [];
  let firstTarget = null;

  for (const obs of observations) {
    const id = obs.observation_id ?? obs.id;
    const color = getSensorColor(Cesium, obs.sensor_type || obs.sensor_name);
    const coords = parseWktCoords(obs.footprint_wkt);
    const title = `${obs.sensor_name || obs.sensor_type || 'Sensor'} #${id}`;
    const desc =
      `<p><b>Sensor:</b> ${obs.sensor_name || obs.sensor_type || 'Unknown'}</p>` +
      `<p><b>Location:</b> ${obs.location_name || 'N/A'}</p>` +
      `<p><b>Acquired:</b> ${obs.acquired_at || obs.captured_at || 'N/A'}</p>` +
      (obs.resolution_m ? `<p><b>Resolution:</b> ${obs.resolution_m} m</p>` : '');

    if (coords.length >= 3) {
      const flat = coords.flatMap(([lon, lat]) => [lon, lat]);
      const minLon = Math.min(...coords.map((c) => c[0]));
      const maxLat = Math.max(...coords.map((c) => c[1]));
      const avgLon = coords.reduce((s, c) => s + c[0], 0) / coords.length;
      const avgLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
      if (!firstTarget) firstTarget = { lon: avgLon, lat: avgLat, height: 14000 };

      const poly = viewer.entities.add({
        id: `sf-obs-poly-${id}`,
        name: title,
        polygon: {
          hierarchy: Cesium.Cartesian3.fromDegreesArray(flat),
          material: color.withAlpha(0.16),
          outline: true,
          outlineColor: color.withAlpha(0.95),
          outlineWidth: 2,
        },
        position: Cesium.Cartesian3.fromDegrees(minLon, maxLat, 500),
        label: {
          text: title,
          font: '11px monospace',
          fillColor: color,
          showBackground: true,
          backgroundColor: Cesium.Color.fromCssColorString('rgba(10, 16, 24, 0.82)'),
          backgroundPadding: new Cesium.Cartesian2(6, 4),
          horizontalOrigin: Cesium.HorizontalOrigin.LEFT,
          verticalOrigin: Cesium.VerticalOrigin.TOP,
          pixelOffset: new Cesium.Cartesian2(6, 6),
        },
        description: desc,
      });
      added.push(poly);
    } else if (coords.length === 1 || (obs.lat != null && obs.lon != null)) {
      const [lon, lat] = coords.length === 1 ? coords[0] : [Number(obs.lon), Number(obs.lat)];
      if (!firstTarget) firstTarget = { lon, lat, height: 25000 };
      const pt = viewer.entities.add({
        id: `sf-obs-${id}`,
        name: title,
        position: Cesium.Cartesian3.fromDegrees(lon, lat, 50),
        point: {
          pixelSize: 12,
          color: color.withAlpha(0.9),
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 2,
        },
        description: desc,
      });
      added.push(pt);
    }
  }

  for (const det of detections) {
    const lat = det.lat ?? det.latitude;
    const lon = det.lon ?? det.longitude;
    if (lat == null || lon == null) continue;
    firstTarget = { lon: Number(lon), lat: Number(lat), height: 18000 };

    const entity = viewer.entities.add({
      id: `sf-det-${det.id ?? det.detection_id}`,
      name: `Detection: ${det.label || det.class_name || 'Object'} (${Math.round((det.confidence || 0) * 100)}%)`,
      position: Cesium.Cartesian3.fromDegrees(Number(lon), Number(lat), 15),
      point: {
        pixelSize: 12,
        color: Cesium.Color.ORANGE.withAlpha(0.95),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
      },
      label: {
        text: `${det.label || det.class_name || 'Object'} (${Math.round((det.confidence || 0) * 100)}%)`,
        font: '11px monospace',
        fillColor: Cesium.Color.WHITE,
        showBackground: true,
        backgroundColor: Cesium.Color.fromCssColorString('rgba(10, 16, 24, 0.85)'),
        backgroundPadding: new Cesium.Cartesian2(6, 3),
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -12),
      },
      description: `<p><b>Label:</b> ${det.label || det.class_name || 'Object'}</p><p><b>Confidence:</b> ${Math.round((det.confidence || 0) * 100)}%</p><p><b>Coordinates:</b> ${Number(lat).toFixed(5)}, ${Number(lon).toFixed(5)}</p>`,
    });
    added.push(entity);
  }

  return {
    firstTarget,
    cleanup: () => {
      for (const entity of added) {
        viewer.entities.remove(entity);
      }
    },
  };
}
