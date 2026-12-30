const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node
  },
  platform: process.platform,
  saveFile: (opt) => ipcRenderer.invoke('save-file', opt),
  openRecent: (p) => ipcRenderer.invoke('open-recent-file', p),
  flushDone: () => ipcRenderer.invoke('flush-done'),
  ready: () => ipcRenderer.send('renderer-ready'),
  zipBegin: (opt) => ipcRenderer.invoke('zip-begin', opt),
  zipBeginAt: (opt) => ipcRenderer.invoke('zip-begin-at', opt),
  zipAdd: (opt) => ipcRenderer.invoke('zip-add', opt),
  zipEnd: (opt) => ipcRenderer.invoke('zip-end', opt),
  zipAbort: (opt) => ipcRenderer.invoke('zip-abort', opt),
  backupAll: (opt) => ipcRenderer.invoke('backup-all', opt),
  pickFolder: (opt) => ipcRenderer.invoke('pick-folder', opt),
  readPackAssets: (opt) => ipcRenderer.invoke('read-pack-assets', opt),
  readAssetFolder: (opt) => ipcRenderer.invoke('read-asset-folder', opt || {}),
  setKeymap: (km) => ipcRenderer.send('set-keymap', km),
  userData: process.env.DC_USERDATA || '',
  runtime: {
    status: () => ipcRenderer.invoke('runtime:status'),
    packages: (kind) => ipcRenderer.invoke('runtime:packages', kind),
    bundled: () => ipcRenderer.invoke('runtime:bundled'),
    importBundled: () => ipcRenderer.invoke('runtime:import-bundled'),
    importPackage: (kind, filePath) => ipcRenderer.invoke('runtime:import-package', kind, filePath),
    importCombined: (filePath) => ipcRenderer.invoke('runtime:import-combined', filePath),
    loadProject: (projectId) => ipcRenderer.invoke('runtime:load-project', projectId),
    saveProject: (projectId, patch) => ipcRenderer.invoke('runtime:save-project', projectId, patch),
    env: (projectId) => ipcRenderer.invoke('runtime:env', projectId),
    detectLaunchers: () => ipcRenderer.invoke('runtime:detect-launchers'),
    pickFile: (kind) => ipcRenderer.invoke('runtime:pick-file', kind),
    pickFolder: (opts) => ipcRenderer.invoke('runtime:pick-folder', opts),
    openPath: (p) => ipcRenderer.invoke('runtime:open-path', p),
    copyAddress: (port) => ipcRenderer.invoke('runtime:copy-address', port),
    copyText: (text) => ipcRenderer.invoke('runtime:copy-text', text),
    start: (projectId, opts) => ipcRenderer.invoke('runtime:start', projectId, opts),
    stop: () => ipcRenderer.invoke('runtime:stop'),
    restart: () => ipcRenderer.invoke('runtime:restart'),
    command: (cmd) => ipcRenderer.invoke('runtime:command', cmd),
    logs: (limit) => ipcRenderer.invoke('runtime:logs', limit),
    clearLogs: () => ipcRenderer.invoke('runtime:clear-logs'),
    openLauncher: (projectId) => ipcRenderer.invoke('runtime:open-launcher', projectId),
    launchClient: (projectId, opts) => ipcRenderer.invoke('runtime:launch-client', projectId, opts),
    stopClient: () => ipcRenderer.invoke('runtime:stop-client'),
    clientLog: (limit) => ipcRenderer.invoke('runtime:client-log', limit),
    clearClientLogs: () => ipcRenderer.invoke('runtime:clear-client-logs'),
    syncProject: (projectId, payload) => ipcRenderer.invoke('runtime:sync-project', projectId, payload),
    readServerSlotConfig: () => ipcRenderer.invoke('runtime:read-slot-config'),
    restoreFiles: (projectId, files) => ipcRenderer.invoke('runtime:restore-files', projectId, files),
    papiStatus: (projectId) => ipcRenderer.invoke('runtime:papi-status', projectId),
    installPapi: (id) => ipcRenderer.invoke('runtime:papi-install', id),
    deploy: (projectId, files) => ipcRenderer.invoke('runtime:deploy', projectId, files),
    resetInstance: (projectId) => ipcRenderer.invoke('runtime:reset-instance', projectId),
    prepareInstance: (projectId) => ipcRenderer.invoke('runtime:prepare-instance', projectId),
    projectDir: (projectId) => ipcRenderer.invoke('runtime:project-dir', projectId),
    root: () => ipcRenderer.invoke('runtime:root'),
    onEvent: (cb) => {
      const h = (e, payload) => cb(payload);
      ipcRenderer.on('runtime:event', h);
      return () => ipcRenderer.removeListener('runtime:event', h);
    }
  },
  onMenu: (cb) => {
    const h = (e, action, payload) => cb(action, payload);
    ipcRenderer.on('menu-action', h);
    return () => ipcRenderer.removeListener('menu-action', h);
  },
  mcp: {
    onRequest: (cb) => {
      const h = (e, req) => cb(req);
      ipcRenderer.on('mcp:request', h);
      return () => ipcRenderer.removeListener('mcp:request', h);
    },
    onCancel: (cb) => {
      const h = (e, payload) => cb(payload);
      ipcRenderer.on('mcp:cancel', h);
      return () => ipcRenderer.removeListener('mcp:cancel', h);
    },
    respond: (id, payload) => ipcRenderer.invoke('mcp:request-response', Object.assign({ id: id }, payload || {})),
    progress: (id, payload) => { ipcRenderer.send('mcp:request-progress', Object.assign({ id: id }, payload || {})); },
    status: () => ipcRenderer.invoke('mcp:status'),
    setEnabled: (on) => ipcRenderer.invoke('mcp:set-enabled', !!on),
    setConfig: (patch) => ipcRenderer.invoke('mcp:set-config', patch || {}),
    regenerateToken: () => ipcRenderer.invoke('mcp:regenerate-token'),
    recentCalls: () => ipcRenderer.invoke('mcp:recent-calls'),
    test: () => ipcRenderer.invoke('mcp:test'),
    capturePage: (payload) => ipcRenderer.invoke('mcp:capture', payload || {}),
    publishChange: (info) => ipcRenderer.invoke('mcp:publish-change', info || {}),
    openAuditLog: () => ipcRenderer.invoke('mcp:open-audit-log'),
    clientConfigs: () => ipcRenderer.invoke('mcp:client-configs'),
    writeClientConfig: (payload) => ipcRenderer.invoke('mcp:write-client-config', payload || {}),
    restoreClientConfig: (payload) => ipcRenderer.invoke('mcp:restore-client-config', payload || {}),
    onEvent: (cb) => {
      const h = (e, payload) => cb(payload);
      ipcRenderer.on('mcp:event', h);
      return () => ipcRenderer.removeListener('mcp:event', h);
    }
  }
});
