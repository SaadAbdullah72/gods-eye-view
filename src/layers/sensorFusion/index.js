/**
 * Sensor Fusion Platform integration layer for God's Eye View.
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
    throw new Error(`Sensor Fusion API error ${res.status}: ${res.statusText}`);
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
  const path = observationId ? `/detections?observation_id=${encodeURIComponent(observationId)}` : '/detections';
  return fetchJson(path);
}

export function getReportDownloadUrl(bbox) {
  const qs = new URLSearchParams(bbox).toString();
  return `${getSensorFusionApiUrl()}/reports/pdf?${qs}`;
}

/**
 * Plot Sensor Fusion observations and drone detections onto a Cesium Viewer.
 * Returns a cleanup function that removes all added entities.
 */
export function renderSensorFusionOnGlobe(viewer, Cesium, { observations = [], detections = [] } = {}) {
  if (!viewer || !Cesium) return () => {};
  const added = [];

  for (const obs of observations) {
    if (obs.lat == null || obs.lon == null) continue;
    const entity = viewer.entities.add({
      id: `sf-obs-${obs.id}`,
      name: `${obs.sensor_type || 'Sensor'} Observation #${obs.id}`,
      position: Cesium.Cartesian3.fromDegrees(Number(obs.lon), Number(obs.lat), 50),
      point: {
        pixelSize: 10,
        color: Cesium.Color.CYAN.withAlpha(0.85),
        outlineColor: Cesium.Color.BLACK,
        outlineWidth: 2,
      },
      description: `<p><b>Sensor:</b> ${obs.sensor_type || 'Unknown'}</p><p><b>Captured:</b> ${obs.captured_at || 'N/A'}</p>`,
    });
    added.push(entity);
  }

  for (const det of detections) {
    if (det.lat == null || det.lon == null) continue;
    const entity = viewer.entities.add({
      id: `sf-det-${det.id}`,
      name: `Detection: ${det.label || 'Object'} (${Math.round((det.confidence || 0) * 100)}%)`,
      position: Cesium.Cartesian3.fromDegrees(Number(det.lon), Number(det.lat), 15),
      point: {
        pixelSize: 12,
        color: Cesium.Color.ORANGE.withAlpha(0.95),
        outlineColor: Cesium.Color.WHITE,
        outlineWidth: 2,
      },
      label: {
        text: det.label || 'Object',
        font: '12px sans-serif',
        fillColor: Cesium.Color.WHITE,
        style: Cesium.LabelStyle.FILL_AND_OUTLINE,
        outlineWidth: 2,
        verticalOrigin: Cesium.VerticalOrigin.BOTTOM,
        pixelOffset: new Cesium.Cartesian2(0, -14),
      },
      description: `<p><b>Label:</b> ${det.label || 'Object'}</p><p><b>Confidence:</b> ${Math.round((det.confidence || 0) * 100)}%</p>`,
    });
    added.push(entity);
  }

  return () => {
    for (const entity of added) {
      viewer.entities.remove(entity);
    }
  };
}
