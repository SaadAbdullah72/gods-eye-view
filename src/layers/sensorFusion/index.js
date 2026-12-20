/**
 * Sensor Fusion Platform integration layer for Grey Wolf.
 * Connects to the Sensor-Fusion-Platform FastAPI backend (VITE_SENSOR_FUSION_API_URL)
 * to fetch multi-sensor observations (Sentinel-1/2, LiDAR, NEXRAD, UAV) and drone object detections.
 */

export function getSensorFusionApiUrl() {
  const configured =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_SENSOR_FUSION_API_URL;
  return (configured || 'http://localhost:8000').replace(/\/+$/, '');
}

async function fetchJson(path, options = {}) {
  const url = `${getSensorFusionApiUrl()}${path}`;
  const res = await fetch(url, {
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

/**
 * Parse a simple WKT POLYGON or POINT string into an array of [lon, lat] pairs.
 */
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
      const avgLon = coords.reduce((s, c) => s + c[0], 0) / coords.length;
      const avgLat = coords.reduce((s, c) => s + c[1], 0) / coords.length;
      if (!firstTarget) firstTarget = { lon: avgLon, lat: avgLat, height: 180000 };

      const poly = viewer.entities.add({
        id: `sf-obs-poly-${id}`,
        name: title,
        polygon: {
          hierarchy: Cesium.Cartesian3.fromDegreesArray(flat),
          material: color.withAlpha(0.28),
          outline: true,
          outlineColor: color.withAlpha(0.95),
          outlineWidth: 2,
        },
        position: Cesium.Cartesian3.fromDegrees(avgLon, avgLat, 500),
        label: {
          text: title,
          font: '12px monospace',
          fillColor: Cesium.Color.WHITE,
          style: Cesium.LabelStyle.FILL_AND_OUTLINE,
          outlineWidth: 2,
          verticalOrigin: Cesium.VerticalOrigin.CENTER,
        },
        description: desc,
      });
      added.push(poly);
    } else if (coords.length === 1 || (obs.lat != null && obs.lon != null)) {
      const [lon, lat] = coords.length === 1 ? coords[0] : [Number(obs.lon), Number(obs.lat)];
      if (!firstTarget) firstTarget = { lon, lat, height: 50000 };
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
    if (!firstTarget) firstTarget = { lon: Number(lon), lat: Number(lat), height: 2500 };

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
        text: det.label || det.class_name || 'Object',
        font: '12px monospace',
        fillColor: Cesium.Color.WHITE,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        outlineWidth: 2,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -14),
      },
      description: `<p><b>Label:</b> ${det.label || det.class_name || 'Object'}</p><p><b>Confidence:</b> ${Math.round((det.confidence || 0) * 100)}%</p>`,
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
