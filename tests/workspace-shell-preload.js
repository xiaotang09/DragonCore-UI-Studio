const { contextBridge } = require('electron');

const syncCalls = [];
const eventListeners = [];
let clientLogText = '';
let projectConfig = {};
function decodeBytes(data) {
  if (typeof data === 'string') return data;
  if (data && data.type === 'Buffer' && Array.isArray(data.data)) data = data.data;
  if (data instanceof ArrayBuffer) data = new Uint8Array(data);
  if (ArrayBuffer.isView(data)) data = Array.from(data);
  if (Array.isArray(data)) return Buffer.from(data).toString('utf8');
  if (data && typeof data === 'object') return Buffer.from(Object.keys(data).sort((a, b) => Number(a) - Number(b)).map((key) => data[key])).toString('utf8');
  return '';
}

const runtime = {
  status: async () => ({ ok: true, packages: [], server: { running: false }, client: { running: false }, root: '' }),
  loadProject: async () => ({ ok: true, config: projectConfig, packages: [] }),
  saveProject: async (id, patch) => {
    projectConfig = Object.assign({}, projectConfig, patch || {});
    return { ok: true, config: projectConfig };
  },
  __projectConfig: () => projectConfig,
  logs: async () => [],
  clientLog: async () => ({ ok: true, text: clientLogText }),
  clearClientLogs: async () => { clientLogText = ''; return { ok: true }; },
  __setClientLog: (text) => { clientLogText = String(text || ''); },
  bundled: async () => ({ ok: true, bundled: false }),
  env: async () => ({ ok: true }),
  detectLaunchers: async () => ({ ok: true, launchers: [] }),
  syncProject: async (id, payload) => {
    const gui = (payload && payload.gui || []).map((file) => ({ name: file.name, data: decodeBytes(file.data) }));
    syncCalls.push({ id, gui, slotConfig: decodeBytes(payload && payload.slotConfig) });
    return { ok: true, gui: gui.length, written: gui.length, removed: 0, skipped: 0, mirrored: true, files: { written: gui.map((file) => file.name), removed: [], skipped: 0 } };
  },
  __syncCalls: () => syncCalls.splice(0),
  prepareInstance: async () => ({ ok: true }),
  deploy: async () => ({ ok: true, report: { written: 1, skipped: 0, running: true, failed: [], fullOlds: { '背包.yml': 'old-gui' } } }),
  papiStatus: async () => ({ ok: true, papiInstalled: false }),
  onEvent: (cb) => {
    eventListeners.push(cb);
    return () => {
      const index = eventListeners.indexOf(cb);
      if (index >= 0) eventListeners.splice(index, 1);
    };
  },
  __emit: (event) => eventListeners.slice().forEach((cb) => cb(event))
};

if (!location.pathname.endsWith('/tests/selftest.html')) {
  contextBridge.exposeInMainWorld('runtimeAPI', { runtime });
}
