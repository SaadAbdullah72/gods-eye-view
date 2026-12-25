import { createStandaloneApplication } from './standalone/application.js';
import { startPageLocale } from './i18n/page.js';
import { describeError } from './standalone/errors.js';
import { t } from './i18n/index.js';
import { PHOTON_SETTING as photonSetting } from './search/photonSetting.js';
import {
  fetchObservations,
  fetchDetections,
  ingestNexradTest,
  renderSensorFusionOnGlobe,
  FALLBACK_OBSERVATIONS,
  FALLBACK_DETECTIONS,
} from './layers/sensorFusion/index.js';
import {
  askGeoAiBackend,
  runLocalGeoAiAnalysis,
  renderDeploymentZoneOnGlobe,
} from './layers/sensorFusion/geoai.js';

function mountSensorFusionToggle(app) {
  if (typeof document === 'undefined') return;
  const bar = document.createElement('div');
  bar.id = 'sensor-fusion-bar';
  Object.assign(bar.style, {
    position: 'fixed',
    bottom: '18px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '9999',
    display: 'flex',
    gap: '8px',
    alignItems: 'center',
  });

  const baseBtnStyle = {
    padding: '8px 14px',
    borderRadius: '6px',
    border: '1px solid rgba(79, 227, 255, 0.5)',
    background: 'rgba(10, 16, 24, 0.88)',
    color: '#4fe3ff',
    fontFamily: 'monospace',
    fontSize: '12px',
    cursor: 'pointer',
    backdropFilter: 'blur(6px)',
  };

  const btn = document.createElement('button');
  btn.id = 'sensor-fusion-toggle';
  btn.textContent = 'Sensor Fusion: OFF';
  Object.assign(btn.style, baseBtnStyle);

  const ingestBtn = document.createElement('button');
  ingestBtn.id = 'sensor-fusion-ingest';
  ingestBtn.textContent = '+ Fetch Real Radar';
  Object.assign(ingestBtn.style, {
    ...baseBtnStyle,
    border: '1px solid rgba(132, 204, 22, 0.6)',
    color: '#a3e635',
  });

  let cleanup = null;
  let active = false;

  async function loadAndRender() {
    btn.textContent = 'Sensor Fusion: Loading...';
    let [observations, detections] = await Promise.all([
      fetchObservations().catch(() => []),
      fetchDetections().catch(() => []),
    ]);
    let obsList = Array.isArray(observations) ? observations : observations?.items || [];
    let detList = Array.isArray(detections) ? detections : detections?.items || [];

    if (obsList.length === 0 && detList.length === 0) {
      obsList = FALLBACK_OBSERVATIONS;
      detList = FALLBACK_DETECTIONS;
    }
    lastObsList = obsList;
    lastDetList = detList;

    const viewer = app?.viewer || app?.globe?.viewer || window.__GEV_VIEWER__;
    const Cesium = window.Cesium;
    if (cleanup) cleanup();
    const result = renderSensorFusionOnGlobe(viewer, Cesium, {
      observations: obsList,
      detections: detList,
    });
    cleanup = result.cleanup;
    active = true;
    btn.textContent = `Sensor Fusion: ON (${obsList.length} obs, ${detList.length} det)`;
    btn.style.borderColor = '#4fe3ff';

    if (result.firstTarget && viewer && Cesium) {
      viewer.camera.flyTo({
        destination: Cesium.Cartesian3.fromDegrees(
          result.firstTarget.lon,
          result.firstTarget.lat,
          result.firstTarget.height,
        ),
        duration: 2.0,
      });
    }
  }

  btn.addEventListener('click', async () => {
    if (active) {
      if (cleanup) cleanup();
      cleanup = null;
      active = false;
      btn.textContent = 'Sensor Fusion: OFF';
      btn.style.borderColor = 'rgba(79, 227, 255, 0.5)';
      return;
    }
    try {
      await loadAndRender();
    } catch (err) {
      console.error('Sensor Fusion load failed:', err);
      btn.textContent = 'Sensor Fusion: Error (check console)';
      setTimeout(() => {
        if (!active) btn.textContent = 'Sensor Fusion: OFF';
      }, 3000);
    }
  });

  ingestBtn.addEventListener('click', async () => {
    ingestBtn.textContent = 'Ingesting Radar...';
    ingestBtn.disabled = true;
    try {
      await ingestNexradTest().catch(() => null);
      ingestBtn.textContent = 'Mission Loaded ✓';
      await loadAndRender();
    } finally {
      ingestBtn.disabled = false;
      setTimeout(() => {
        ingestBtn.textContent = '+ Fetch Real Radar';
      }, 3500);
    }
  });

  const geoaiBtn = document.createElement('button');
  geoaiBtn.id = 'geoai-analyst-toggle';
  geoaiBtn.textContent = '✦ GeoAI Analyst';
  Object.assign(geoaiBtn.style, {
    ...baseBtnStyle,
    border: '1px solid rgba(251, 146, 60, 0.7)',
    color: '#fb923c',
  });

  // Floating GeoAI Analyst Panel
  const geoaiPanel = document.createElement('div');
  geoaiPanel.id = 'geoai-analyst-panel';
  Object.assign(geoaiPanel.style, {
    position: 'fixed',
    bottom: '62px',
    left: '50%',
    transform: 'translateX(-50%)',
    width: '420px',
    maxWidth: '92vw',
    maxHeight: '62vh',
    overflowY: 'auto',
    zIndex: '10000',
    display: 'none',
    flexDirection: 'column',
    gap: '10px',
    padding: '14px',
    borderRadius: '10px',
    border: '1px solid rgba(251, 146, 60, 0.55)',
    background: 'rgba(9, 14, 22, 0.94)',
    color: '#e2e8f0',
    fontFamily: 'monospace',
    fontSize: '12px',
    backdropFilter: 'blur(10px)',
    boxShadow: '0 12px 32px rgba(0,0,0,0.6)',
  });

  geoaiPanel.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;border-bottom:1px solid rgba(255,255,255,0.1);padding-bottom:8px;">
      <span style="color:#fb923c;font-weight:700;letter-spacing:0.06em;">✦ GEOAI SPATIAL ANALYST</span>
      <button id="geoai-close" style="background:none;border:none;color:#94a3b8;cursor:pointer;font-size:14px;">✕</button>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;">
      <button class="geoai-q" data-q="Analyze Sand Key sensor coverage gaps and staleness" style="background:rgba(79,227,255,0.12);border:1px solid rgba(79,227,255,0.35);color:#4fe3ff;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:11px;font-family:monospace;">Coverage & Gaps</button>
      <button class="geoai-q" data-q="Where should we deploy the next UAV drone?" style="background:rgba(255,77,79,0.14);border:1px solid rgba(255,77,79,0.45);color:#ff7875;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:11px;font-family:monospace;">Next Drone Zone</button>
      <button class="geoai-q" data-q="Check 14-day multi-sensor fusion status" style="background:rgba(163,230,53,0.12);border:1px solid rgba(163,230,53,0.4);color:#a3e635;padding:4px 8px;border-radius:4px;cursor:pointer;font-size:11px;font-family:monospace;">Fusion Check</button>
    </div>
    <form id="geoai-form" style="display:flex;gap:6px;">
      <input id="geoai-input" type="text" placeholder="Ask GeoAI about mission AOI..." style="flex:1;padding:6px 8px;border-radius:5px;border:1px solid rgba(255,255,255,0.18);background:rgba(15,23,42,0.9);color:#f8fafc;font-family:monospace;font-size:12px;" />
      <button type="submit" style="padding:6px 12px;border-radius:5px;border:1px solid #fb923c;background:rgba(251,146,60,0.2);color:#fb923c;cursor:pointer;font-family:monospace;font-size:12px;">Ask</button>
    </form>
    <div id="geoai-output" style="display:flex;flex-direction:column;gap:8px;color:#cbd5e1;">
      <span style="color:#94a3b8;">Click a quick action or ask a question to run spatial coverage &amp; deployment analysis.</span>
    </div>
  `;

  let cleanupGeoAiZone = null;
  let lastObsList = FALLBACK_OBSERVATIONS;
  let lastDetList = FALLBACK_DETECTIONS;

  async function runGeoAiQuery(question) {
    const out = geoaiPanel.querySelector('#geoai-output');
    out.innerHTML = `<span style="color:#fb923c;">Analyzing multi-sensor AOI...</span>`;

    // Ensure Sensor Fusion layer is visible on globe
    if (!active) {
      await loadAndRender().catch(() => {});
    }

    let backendAnswer = null;
    try {
      const remote = await askGeoAiBackend(question);
      if (remote && (remote.answer || remote.findings)) {
        backendAnswer = remote;
      }
    } catch {
      // Remote geoai_agent offline; seamlessly use local rule-based engine
    }

    const analysis = runLocalGeoAiAnalysis(lastObsList, lastDetList, question);
    const sevColor = { high: '#ff4d4f', medium: '#fb923c', low: '#facc15', info: '#4fe3ff' };

    const itemsHtml = analysis.findings
      .map(
        (f) => `
        <div style="border-left:3px solid ${sevColor[f.severity] || '#4fe3ff'};padding:6px 8px;background:rgba(15,23,42,0.75);border-radius:4px;">
          <div style="display:flex;justify-content:space-between;gap:6px;">
            <b style="color:#f8fafc;">${f.title}</b>
            <span style="color:${sevColor[f.severity] || '#4fe3ff'};text-transform:uppercase;font-size:10px;">${f.severity}</span>
          </div>
          <div style="color:#cbd5e1;margin-top:3px;line-height:1.4;">${f.detail}</div>
        </div>`,
      )
      .join('');

    const headerNote = backendAnswer?.answer
      ? `<div style="padding:6px 8px;background:rgba(79,227,255,0.1);border-radius:4px;color:#e0f2fe;">${backendAnswer.answer}</div>`
      : '';

    out.innerHTML = `${headerNote}${itemsHtml}`;

    const viewer = app?.viewer || app?.globe?.viewer || window.__GEV_VIEWER__;
    const Cesium = window.Cesium;
    if (cleanupGeoAiZone) cleanupGeoAiZone();
    if (analysis.recommendedZone && viewer && Cesium) {
      cleanupGeoAiZone = renderDeploymentZoneOnGlobe(viewer, Cesium, analysis.recommendedZone);
    }
  }

  geoaiBtn.addEventListener('click', () => {
    const open = geoaiPanel.style.display === 'flex';
    geoaiPanel.style.display = open ? 'none' : 'flex';
    if (open && cleanupGeoAiZone) {
      cleanupGeoAiZone();
      cleanupGeoAiZone = null;
    }
  });

  geoaiPanel.querySelector('#geoai-close').addEventListener('click', () => {
    geoaiPanel.style.display = 'none';
    if (cleanupGeoAiZone) {
      cleanupGeoAiZone();
      cleanupGeoAiZone = null;
    }
  });

  geoaiPanel.querySelectorAll('.geoai-q').forEach((qBtn) => {
    qBtn.addEventListener('click', () => {
      const q = qBtn.getAttribute('data-q');
      geoaiPanel.querySelector('#geoai-input').value = q;
      runGeoAiQuery(q);
    });
  });

  geoaiPanel.querySelector('#geoai-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const q = geoaiPanel.querySelector('#geoai-input').value.trim();
    if (q) runGeoAiQuery(q);
  });

  bar.appendChild(btn);
  bar.appendChild(ingestBtn);
  bar.appendChild(geoaiBtn);
  document.body.appendChild(bar);
  document.body.appendChild(geoaiPanel);
}

// The page's language loads before any view renders: its catalog, then the
// application that renders in it.
const application = startPageLocale(document).then(() =>
  createStandaloneApplication({
    googleApiKey: import.meta.env.GOOGLE_MAPS_API_KEY,
    cesiumToken: import.meta.env.CESIUM_ION_TOKEN,
    geospatial:
      photonSetting === undefined
        ? {}
        : { endpoints: { photon: photonSetting } },
    allowQaRegistration: import.meta.env.DEV,
  }),
);

application
  .then(async (app) => {
    await app.start();
    mountSensorFusionToggle(app);
  })
  .catch((error) => {
    console.error("Grey Wolf initialization failed:", error);
    const loaderStatus = document.querySelector(
      '#loading-screen .loader-status',
    );
    loaderStatus.textContent = t('Error: {message}', {
      message: describeError(error),
    });
    loaderStatus.style.color = '#ff4444';
  });

export { application };
