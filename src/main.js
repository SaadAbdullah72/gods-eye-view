import { createStandaloneApplication } from './standalone/application.js';
import { startPageLocale } from './i18n/page.js';
import { describeError } from './standalone/errors.js';
import { t } from './i18n/index.js';
import { PHOTON_SETTING as photonSetting } from './search/photonSetting.js';
import {
  fetchObservations,
  fetchDetections,
  renderSensorFusionOnGlobe,
} from './layers/sensorFusion/index.js';

function mountSensorFusionToggle(app) {
  if (typeof document === 'undefined') return;
  const btn = document.createElement('button');
  btn.id = 'sensor-fusion-toggle';
  btn.textContent = 'Sensor Fusion: OFF';
  Object.assign(btn.style, {
    position: 'fixed',
    bottom: '18px',
    left: '50%',
    transform: 'translateX(-50%)',
    zIndex: '9999',
    padding: '8px 14px',
    borderRadius: '6px',
    border: '1px solid rgba(79, 227, 255, 0.5)',
    background: 'rgba(10, 16, 24, 0.88)',
    color: '#4fe3ff',
    fontFamily: 'monospace',
    fontSize: '12px',
    cursor: 'pointer',
    backdropFilter: 'blur(6px)',
  });

  let cleanup = null;
  let active = false;

  btn.addEventListener('click', async () => {
    if (active) {
      if (cleanup) cleanup();
      cleanup = null;
      active = false;
      btn.textContent = 'Sensor Fusion: OFF';
      btn.style.borderColor = 'rgba(79, 227, 255, 0.5)';
      return;
    }

    btn.textContent = 'Sensor Fusion: Loading...';
    try {
      const [observations, detections] = await Promise.all([
        fetchObservations().catch(() => []),
        fetchDetections().catch(() => []),
      ]);
      const viewer = app?.viewer || window.__GEV_VIEWER__;
      const Cesium = window.Cesium;
      cleanup = renderSensorFusionOnGlobe(viewer, Cesium, {
        observations: Array.isArray(observations) ? observations : observations?.items || [],
        detections: Array.isArray(detections) ? detections : detections?.items || [],
      });
      active = true;
      const obsCount = Array.isArray(observations) ? observations.length : (observations?.items?.length || 0);
      const detCount = Array.isArray(detections) ? detections.length : (detections?.items?.length || 0);
      btn.textContent = `Sensor Fusion: ON (${obsCount} obs, ${detCount} det)`;
      btn.style.borderColor = '#4fe3ff';
    } catch (err) {
      console.error('Sensor Fusion load failed:', err);
      btn.textContent = 'Sensor Fusion: Error (check console)';
      setTimeout(() => {
        if (!active) btn.textContent = 'Sensor Fusion: OFF';
      }, 3000);
    }
  });

  document.body.appendChild(btn);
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
    console.error("God's Eye View initialization failed:", error);
    const loaderStatus = document.querySelector(
      '#loading-screen .loader-status',
    );
    loaderStatus.textContent = t('Error: {message}', {
      message: describeError(error),
    });
    loaderStatus.style.color = '#ff4444';
  });

export { application };
