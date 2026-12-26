'use strict';
/* ===========================================================
   lib/mcp/protocol.js — MCP（模型上下文协议）JSON-RPC 核心
   零依赖：握手 / 版本协商 / tools / resources / prompts / 取消与通知
   =========================================================== */

const SUPPORTED_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];
const LATEST_VERSION = SUPPORTED_VERSIONS[0];

class RpcError extends Error {
  constructor(code, message, data) {
    super(message);
    this.name = 'RpcError';
    this.code = code;
    if (data !== undefined) this.data = data;
  }
}

function errorResponse(id, code, message, data) {
  const err = { code, message };
  if (data !== undefined) err.data = data;
  return { jsonrpc: '2.0', id: id === undefined ? null : id, error: err };
}

function okResponse(id, result) {
  return { jsonrpc: '2.0', id: id === undefined ? null : id, result: result === undefined ? {} : result };
}

function createMcpCore(handlers) {
  const h = handlers || {};
  const serverInfo = h.serverInfo || { name: 'dragoncore-ui-studio', version: '1.0.0' };
  const instructions = h.instructions || '';

  async function dispatch(method, params, session, info) {
    const p = (params && typeof params === 'object' && !Array.isArray(params)) ? params : {};
    switch (method) {
      case 'initialize': {
        const requested = String(p.protocolVersion || '');
        const version = SUPPORTED_VERSIONS.indexOf(requested) >= 0 ? requested : LATEST_VERSION;
        if (session) {
          if (p.clientInfo && typeof p.clientInfo === 'object') {
            session.clientInfo = {
              name: String(p.clientInfo.name || '').slice(0, 80),
              version: String(p.clientInfo.version || '').slice(0, 40)
            };
          }
          session.protocolVersion = version;
        }
        return {
          protocolVersion: version,
          capabilities: {
            tools: { listChanged: false },
            resources: { subscribe: true, listChanged: true },
            prompts: { listChanged: false }
          },
          serverInfo,
          instructions
        };
      }
      case 'ping':
        return {};
      case 'tools/list': {
        if (typeof h.listTools !== 'function') return { tools: [] };
        return await h.listTools(session);
      }
      case 'tools/call': {
        if (typeof p.name !== 'string' || !p.name) throw new RpcError(-32602, '缺少工具名 name');
        const args = (p.arguments && typeof p.arguments === 'object' && !Array.isArray(p.arguments)) ? p.arguments : {};
        if (typeof h.callTool !== 'function') throw new RpcError(-32601, '未提供工具执行器');
        try {
          return await h.callTool(p.name, args, session, {
            requestId: info && info.requestId,
            progressToken: (p._meta && p._meta.progressToken !== undefined) ? p._meta.progressToken : undefined
          });
        } catch (e) {
          return {
            content: [{ type: 'text', text: '工具执行失败：' + ((e && e.message) || String(e)) }],
            isError: true
          };
        }
      }
      case 'resources/list': {
        if (typeof h.listResources !== 'function') return { resources: [] };
        return await h.listResources(session);
      }
      case 'resources/templates/list': {
        if (typeof h.listResourceTemplates !== 'function') return { resourceTemplates: [] };
        return await h.listResourceTemplates(session);
      }
      case 'resources/read': {
        if (typeof p.uri !== 'string' || !p.uri) throw new RpcError(-32602, '缺少资源地址 uri');
        if (typeof h.readResource !== 'function') throw new RpcError(-32601, '不支持读取资源');
        return await h.readResource(p.uri, session);
      }
      case 'resources/subscribe': {
        if (typeof p.uri !== 'string' || !p.uri) throw new RpcError(-32602, '缺少资源地址 uri');
        if (typeof h.subscribe !== 'function') return {};
        await h.subscribe(p.uri, session);
        return {};
      }
      case 'resources/unsubscribe': {
        if (typeof p.uri !== 'string' || !p.uri) throw new RpcError(-32602, '缺少资源地址 uri');
        if (typeof h.unsubscribe !== 'function') return {};
        await h.unsubscribe(p.uri, session);
        return {};
      }
      case 'prompts/list': {
        if (typeof h.listPrompts !== 'function') return { prompts: [] };
        return await h.listPrompts(session);
      }
      case 'prompts/get': {
        if (typeof p.name !== 'string' || !p.name) throw new RpcError(-32602, '缺少提示词名 name');
        if (typeof h.getPrompt !== 'function') throw new RpcError(-32601, '不支持提示词');
        return await h.getPrompt(p.name, (p.arguments && typeof p.arguments === 'object') ? p.arguments : {}, session);
      }
      default:
        throw new RpcError(-32601, '未知方法：' + method);
    }
  }

  /* 处理单条 JSON-RPC 消息；通知返回 null；请求返回响应对象 */
  async function handleMessage(msg, session) {
    if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
      return errorResponse(null, -32600, '无效的 JSON-RPC 请求');
    }
    if (msg.jsonrpc !== '2.0' || typeof msg.method !== 'string' || !msg.method) {
      if (msg.id !== undefined && (typeof msg.method !== 'string' || msg.jsonrpc !== '2.0')) {
        return errorResponse(msg.id, -32600, '无效的 JSON-RPC 请求');
      }
      return null;
    }
    const isNotification = !Object.prototype.hasOwnProperty.call(msg, 'id');
    const id = msg.id;
    const method = msg.method;

    if (method.indexOf('notifications/') === 0) {
      if (method === 'notifications/cancelled' && session) {
        const cancelId = msg.params && msg.params.requestId;
        const reason = (msg.params && msg.params.reason) || '';
        /* 真正通知调用方取消正在执行的工具，并记录便于排查 */
        session.lastCancel = { requestId: cancelId === undefined ? null : cancelId, reason: reason, at: Date.now() };
        if (typeof h.cancel === 'function') {
          try { h.cancel(session, cancelId, reason); } catch (e) { /* ignore */ }
        }
      }
      return null;
    }

    let result;
    try {
      result = await dispatch(method, msg.params, session, { requestId: id });
    } catch (e) {
      if (isNotification) return null;
      if (e instanceof RpcError) return errorResponse(id, e.code, e.message, e.data);
      return errorResponse(id, -32603, (e && e.message) || String(e));
    }
    if (isNotification) return null;
    return okResponse(id, result);
  }

  return {
    serverInfo,
    supportedVersions: SUPPORTED_VERSIONS.slice(),
    handleMessage,
    dispatch
  };
}

module.exports = {
  SUPPORTED_VERSIONS,
  LATEST_VERSION,
  RpcError,
  createMcpCore,
  errorResponse,
  okResponse
};
