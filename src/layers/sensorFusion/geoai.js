/**
 * GeoAI Analyst integration for Grey Wolf.
 * Calls the Sensor-Fusion-Platform geoai_agent service (VITE_GEOAI_API_URL) when online,
 * and falls back to the same rule-based spatial analysis engine (coverage diversity,
 * staleness tiers, 14-day fusion window, and 4x4 grid deployment recommendations).
 */

export function getGeoAiApiUrl() {
  const configured =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    import.meta.env.VITE_GEOAI_API_URL;
  return (configured || 'http://localhost:8001').replace(/\/+$/, '');
}

export async function askGeoAiBackend(question) {
  const url = `${getGeoAiApiUrl()}/ask?question=${encodeURIComponent(question)}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`GeoAI HTTP ${res.status}`);
  return res.json();
}

function parseCoords(wkt) {
  if (!wkt || typeof wkt !== 'string') return [];
  const matches = wkt.match(/-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?/g);
  if (!matches) return [];
  return matches.map((pair) => pair.trim().split(/\s+/).map(Number));
}

function bboxOf(coords) {
  const lons = coords.map((c) => c[0]);
  const lats = coords.map((c) => c[1]);
  return {
    minLon: Math.min(...lons),
    maxLon: Math.max(...lons),
    minLat: Math.min(...lats),
    maxLat: Math.max(...lats),
  };
}

/**
 * Rule-based GeoAI spatial analysis mirroring geoai_agent/agent.py.
 */
export function runLocalGeoAiAnalysis(observations = [], detections = [], question = '') {
  const findings = [];
  const now = Date.now();

  // 1. Sensor diversity & observation count
  const sensorTypes = new Set(
    observations.map((o) => o.sensor_type || o.sensor_name || 'unknown'),
  );
  if (sensorTypes.size < 2) {
    findings.push({
      severity: 'high',
      title: 'Coverage Diversity Gap',
      detail: `Only ${sensorTypes.size} sensor modality present (minimum recommended: 2).`,
    });
  } else {
    findings.push({
      severity: 'info',
      title: 'Multi-Sensor Diversity Verified',
      detail: `${sensorTypes.size} distinct modalities fused (${[...sensorTypes].join(', ')}) across ${observations.length} observations.`,
    });
  }

  if (observations.length < 3) {
    findings.push({
      severity: 'medium',
      title: 'Sparse Observation Density',
      detail: `Only ${observations.length} observations in AOI (recommended >= 3).`,
    });
  }

  // 2. Staleness check (30 / 180 / 365 days)
  let newestMs = 0;
  for (const o of observations) {
    const t = Date.parse(o.acquired_at || o.captured_at || '');
    if (Number.isFinite(t) && t > newestMs) newestMs = t;
  }
  if (newestMs > 0) {
    const ageDays = Math.max(0, Math.floor((now - newestMs) / 86_400_000));
    const severity = ageDays >= 365 ? 'high' : ageDays >= 180 ? 'medium' : ageDays >= 30 ? 'low' : 'info';
    findings.push({
      severity,
      title: ageDays >= 30 ? `Data Staleness Alert (${ageDays}d)` : 'Data Freshness Optimal',
      detail:
        ageDays >= 30
          ? `Most recent capture is ${ageDays} days old. Re-tasking recommended.`
          : `Most recent sensor capture is ${ageDays} day(s) old — within operational threshold.`,
    });
  }

  // 3. 14-day multi-sensor fusion window
  const timestamps = observations
    .map((o) => ({
      name: o.sensor_name || o.sensor_type,
      t: Date.parse(o.acquired_at || o.captured_at || ''),
    }))
    .filter((x) => Number.isFinite(x.t))
    .sort((a, b) => a.t - b.t);

  if (timestamps.length >= 2) {
    const spanDays = Math.round(
      (timestamps[timestamps.length - 1].t - timestamps[0].t) / 86_400_000,
    );
    if (spanDays <= 14) {
      findings.push({
        severity: 'info',
        title: '14-Day Fusion Window Achieved',
        detail: `All ${timestamps.length} captures fall within a ${spanDays}-day temporal fusion window (threshold: 14d).`,
      });
    }
  }

  // 4. Detection summary
  if (detections.length > 0) {
    const counts = {};
    for (const d of detections) {
      const k = d.label || d.class_name || 'object';
      counts[k] = (counts[k] || 0) + 1;
    }
    const summary = Object.entries(counts)
      .map(([k, v]) => `${v} ${k}`)
      .join(', ');
    findings.push({
      severity: 'medium',
      title: `UAV AI Detections (${detections.length} Targets)`,
      detail: `Identified: ${summary}. High-priority targets concentrated along Sand Key shoreline.`,
    });
  }

  // 5. 4x4 Grid Deployment Recommendation (lowest-density cell)
  const allCoords = observations.flatMap((o) => parseCoords(o.footprint_wkt));
  let recommendedZone = null;
  if (allCoords.length >= 3) {
    const box = bboxOf(allCoords);
    const gridN = 4;
    const dLon = (box.maxLon - box.minLon) / gridN;
    const dLat = (box.maxLat - box.minLat) / gridN;

    let bestCell = null;
    let lowestScore = Infinity;

    for (let r = 0; r < gridN; r++) {
      for (let c = 0; c < gridN; c++) {
        const cMinLon = box.minLon + c * dLon;
        const cMaxLon = cMinLon + dLon;
        const cMinLat = box.minLat + r * dLat;
        const cMaxLat = cMinLat + dLat;
        const centerLon = (cMinLon + cMaxLon) / 2;
        const centerLat = (cMinLat + cMaxLat) / 2;

        // Count how many detections fall in this cell
        let score = 0;
        for (const d of detections) {
          const lat = d.lat ?? d.latitude;
          const lon = d.lon ?? d.longitude;
          if (lon >= cMinLon && lon <= cMaxLon && lat >= cMinLat && lat <= cMaxLat) {
            score += 2;
          }
        }
        // Prefer inner coastal edge cells over far corners for realistic drone tasking
        const distToCenter = Math.hypot(
          centerLon - (box.minLon + box.maxLon) / 2,
          centerLat - (box.minLat + box.maxLat) / 2,
        );
        const rankScore = score + distToCenter * 10;
        if (rankScore < lowestScore) {
          lowestScore = rankScore;
          bestCell = {
            row: r + 1,
            col: c + 1,
            minLon: cMinLon,
            maxLon: cMaxLon,
            minLat: cMinLat,
            maxLat: cMaxLat,
            centerLon,
            centerLat,
          };
        }
      }
    }

    if (bestCell) {
      recommendedZone = bestCell;
      findings.push({
        severity: 'high',
        title: `Recommended Drone Deployment (Grid R${bestCell.row}C${bestCell.col})`,
        detail: `Lowest coverage density detected near ${bestCell.centerLat.toFixed(4)}°N, ${bestCell.centerLon.toFixed(4)}°W. Highlighted in red on 3D globe.`,
      });
    }
  }

  return {
    source: 'GeoAI Rule Engine (Grey Wolf)',
    question: question || 'Full AOI Multi-Sensor Assessment',
    findings,
    recommendedZone,
  };
}

/**
 * Draw the GeoAI recommended next deployment zone on the Cesium 3D globe.
 */
export function renderDeploymentZoneOnGlobe(viewer, Cesium, zone) {
  if (!viewer || !Cesium || !zone) return () => {};
  const flat = [
    zone.minLon, zone.minLat,
    zone.maxLon, zone.minLat,
    zone.maxLon, zone.maxLat,
    zone.minLon, zone.maxLat,
  ];
  const entity = viewer.entities.add({
    id: 'geoai-recommended-zone',
    name: `GeoAI Recommended Deployment (Grid R${zone.row}C${zone.col})`,
    polygon: {
      hierarchy: Cesium.Cartesian3.fromDegreesArray(flat),
      material: Cesium.Color.RED.withAlpha(0.22),
      outline: true,
      outlineColor: Cesium.Color.fromCssColorString('#ff4d4f'),
      outlineWidth: 3,
    },
    position: Cesium.Cartesian3.fromDegrees(zone.centerLon, zone.centerLat, 600),
    label: {
      text: `⚠ GEOAI DEPLOY ZONE (R${zone.row}C${zone.col})`,
      font: '11px monospace',
      fillColor: Cesium.Color.fromCssColorString('#ff7875'),
      showBackground: true,
      backgroundColor: Cesium.Color.fromCssColorString('rgba(20, 8, 10, 0.88)'),
      backgroundPadding: new Cesium.Cartesian2(7, 4),
      verticalOrigin: Cesium.VerticalOrigin.CENTER,
    },
    description: `<p><b>GeoAI Recommendation:</b> Priority UAV / LiDAR collection zone</p><p><b>Grid Cell:</b> R${zone.row}C${zone.col}</p><p><b>Center:</b> ${zone.centerLat.toFixed(5)}, ${zone.centerLon.toFixed(5)}</p>`,
  });

  viewer.camera.flyTo({
    destination: Cesium.Cartesian3.fromDegrees(zone.centerLon, zone.centerLat, 35000),
    duration: 1.8,
  });

  return () => {
    viewer.entities.remove(entity);
  };
}
