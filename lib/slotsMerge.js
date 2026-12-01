/* ===========================================================
   lib/slotsMerge.js — SlotConfig 增量合并纯函数（主进程/探针/单测/渲染层共用）
   输入输出都是普通对象，不碰文件系统与 DOM：
   - serverSlots: 服务端 SlotConfig.yml 解析出的 {identifier: {limit, attribute, skin}}
                  （也接受项目注册表那样的数组）
   - projSlots:   项目注册表 [{identifier, limit, attribute, skin, ...}]
   diffSlots 给出四类：added（项目新增）/ same（两边一致）/ conflict（同名不同配置）/
   serverOnly（服务端独有——合并时永远原样保留，防覆盖手写规则）
   mergeSlots 按勾选的 identifier 用项目版覆盖，未勾选的冲突保留服务端版
   =========================================================== */
'use strict';

/* limit 统一成去掉首尾空格的非空字符串数组，保证 diff 稳定 */
function normLimit(list) {
  return (Array.isArray(list) ? list : [])
    .map((x) => String(x === undefined || x === null ? '' : x).trim())
    .filter(Boolean);
}

/* 两边输入统一规整成 {identifier: {limit:[], attribute:bool, skin:bool}} */
function toMap(slots) {
  const out = {};
  const src = slots && typeof slots === 'object' ? slots : {};
  if (Array.isArray(src)) {
    src.forEach((s) => {
      const id = String((s && (s.identifier || s.id)) || '').trim();
      if (!id) return;
      out[id] = { limit: normLimit(s && s.limit), attribute: !!(s && s.attribute), skin: !!(s && s.skin) };
    });
  } else {
    Object.keys(src).forEach((id) => {
      const v = src[id];
      if (!v || typeof v !== 'object' || Array.isArray(v)) return;
      out[id] = { limit: normLimit(v.limit), attribute: !!v.attribute, skin: !!v.skin };
    });
  }
  return out;
}

function sameEntry(a, b) {
  return a.limit.join('\n') === b.limit.join('\n') && a.attribute === b.attribute && a.skin === b.skin;
}

function diffSlots(serverSlots, projSlots) {
  const sv = toMap(serverSlots);
  const pj = toMap(projSlots);
  const added = [], same = [], conflict = [];
  Object.keys(pj).forEach((id) => {
    if (!(id in sv)) added.push(id);
    else if (sameEntry(sv[id], pj[id])) same.push(id);
    else conflict.push(id);
  });
  const serverOnly = Object.keys(sv).filter((id) => !(id in pj));
  return { added, same, conflict, serverOnly, serverMap: sv, projMap: pj };
}

/* 合并出「服务端 SlotConfig 的槽位映射」：
   - 服务端全部条目打底（serverOnly / same / 未勾选的 conflict 都保持服务端版本）
   - 勾选的 added / conflict 用项目版覆盖
   返回 {identifier: {limit, attribute, skin}}；Script 段由调用方拼（保留服务端或换项目版） */
function mergeSlots(serverSlots, projSlots, selectedIds) {
  const d = diffSlots(serverSlots, projSlots);
  const sel = new Set((selectedIds || []).map(String));
  const merged = {};
  Object.keys(d.serverMap).forEach((id) => { merged[id] = d.serverMap[id]; });
  Object.keys(d.projMap).forEach((id) => {
    if (d.same.indexOf(id) >= 0) return;
    if ((d.added.indexOf(id) >= 0 || d.conflict.indexOf(id) >= 0) && sel.has(id)) {
      merged[id] = d.projMap[id];
    }
  });
  return merged;
}

const api = { toMap, diffSlots, mergeSlots, normLimit };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else if (typeof window !== 'undefined') { window.DC = window.DC || {}; window.DC.slotsMerge = api; }
