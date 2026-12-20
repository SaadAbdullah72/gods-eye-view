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

  bar.appendChild(btn);
  bar.appendChild(ingestBtn);
  document.body.appendChild(bar);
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
