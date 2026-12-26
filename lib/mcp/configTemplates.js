'use strict';
/* ===========================================================
   lib/mcp/configTemplates.js — 常见客户端 MCP 连接配置生成
   =========================================================== */

function buildConfigs(info) {
  const url = info.url;
  const sseUrl = info.sseUrl;
  const token = info.token;
  const auth = { Authorization: 'Bearer ' + token };
  const stdioServer = {
    command: info.execPath,
    args: [info.bridgePath, '--url', url, '--token', token],
    env: { ELECTRON_RUN_AS_NODE: '1' }
  };
  return {
    http: { mcpServers: { dragoncore: { url: url, headers: Object.assign({}, auth) } } },
    sse: { mcpServers: { dragoncore: { type: 'sse', url: sseUrl, headers: Object.assign({}, auth) } } },
    stdio: { mcpServers: { dragoncore: stdioServer } },
    vscodeHttp: { servers: { dragoncore: { type: 'http', url: url, headers: Object.assign({}, auth) } } },
    vscodeSse: { servers: { dragoncore: { type: 'sse', url: sseUrl, headers: Object.assign({}, auth) } } },
    urlOnly: { url: url, token: token }
  };
}

function stringifyConfig(obj) {
  return JSON.stringify(obj, null, 2);
}

module.exports = { buildConfigs, stringifyConfig };
