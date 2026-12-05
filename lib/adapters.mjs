/**
 * 适配器：把别的刷流插件里「已经在跟的 UP 名单」读成 up-score 的一条事实（种子）。
 *
 * 原则：只读，不改对方的配置，不写回，不安装任何东西。
 * 认得的形态（按目录扫小 JSON 文件，找看起来像 UP 名单的数组）：
 *   - `watchUids: [123, 456]`            （只给 uid，没有名字）
 *   - `upList: [{mid, name}]` / `ups` / `specialUps` / `redstoneUps`
 *   - `upNames: ["某某"]`                （只给名字）
 * 导入后写成 verdict='seed' 的事件，默认规则里 `verdict == "seed"` 给 +6。
 */
import fs from 'node:fs';
import path from 'node:path';
import { appendEvent, readEvents, DSH_HOME } from './store.mjs';

const MAX_FILE_BYTES = 256 * 1024;
const MAX_DEPTH = 3;
const MAX_FILES = 400;

const UP_LIST_KEY = /^(watchUids|watchUps|upList|ups|upNames|specialUps|redstoneUps|followUps|subscribeUps)$/i;
const NAME_RE = /(name|uname|nickname|title)$/i;
const MID_RE = /^(mid|uid|upMid|upUid)$/i;

function listJsonFiles(root, depth = 0, acc = []) {
  if (depth > MAX_DEPTH || acc.length >= MAX_FILES) return acc;
  let entries = [];
  try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { return acc; }
  for (const e of entries) {
    if (acc.length >= MAX_FILES) break;
    const full = path.join(root, e.name);
    if (e.isDirectory()) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      listJsonFiles(full, depth + 1, acc);
    } else if (/\.json$/i.test(e.name)) {
      try { if (fs.statSync(full).size <= MAX_FILE_BYTES) acc.push(full); } catch { /* ignore */ }
    }
  }
  return acc;
}

function normalizeItem(item) {
  if (typeof item === 'string') {
    const s = item.trim();
    if (!s) return null;
    if (/^\d+$/.test(s)) return { mid: s, name: '' };
    return { mid: '', name: s };
  }
  if (typeof item === 'number') return { mid: String(item), name: '' };
  if (!item || typeof item !== 'object') return null;
  let mid = '';
  let name = '';
  for (const [k, v] of Object.entries(item)) {
    if (mid || name) break;
    if (typeof v !== 'string' && typeof v !== 'number') continue;
    if (MID_RE.test(k)) mid = String(v);
    else if (NAME_RE.test(k)) name = String(v);
  }
  if (!mid && !name) return null;
  return { mid, name };
}

/** 扫一遍候选目录，返回 [{id, file, items:[{mid,name}]}]。 */
export function detectAdapters({ dshHome = DSH_HOME } = {}) {
  const roots = [path.join(dshHome, 'plugins'), path.join(dshHome, 'storages')];
  const found = [];
  const seen = new Set();
  for (const root of roots) {
    for (const file of listJsonFiles(root)) {
      let json = null;
      try { json = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { continue; }
      const items = [];
      const walk = (node, key) => {
        if (!node || typeof node !== 'object' || items.length > 500) return;
        if (Array.isArray(node)) {
          if (key && UP_LIST_KEY.test(key)) {
            for (const x of node) {
              const n = normalizeItem(x);
              if (n) items.push(n);
            }
          }
          return;
        }
        for (const [k, v] of Object.entries(node)) walk(v, k);
      };
      walk(json, '');
      if (!items.length) continue;
      const id = path.basename(path.dirname(file)) + '/' + path.basename(file);
      if (seen.has(id)) continue;
      seen.add(id);
      found.push({ id, file, items: items.slice(0, 200), count: items.length });
    }
  }
  return found;
}

/** 导入一个适配器的名单，写成 verdict='seed' 事件；返回新增/重复条数。 */
export function importAdapter({ dshHome = DSH_HOME, id = '' } = {}) {
  const all = detectAdapters({ dshHome });
  const target = all.find((a) => a.id === id);
  if (!target) return { ok: false, reason: '没找到这个适配器（可能文件已变或没有名单）' };
  const source = 'adapter:' + target.id;
  let added = 0;
  let duplicate = 0;
  for (const item of target.items) {
    if (!item.mid && !item.name) continue;
    const r = appendEvent({
      source,
      eventId: 'seed:' + (item.mid || item.name),
      upName: item.name || '',
      upMid: item.mid || '',
      verdict: 'seed',
      reason: '从 ' + target.id + ' 的名单导入',
    });
    if (r && r.ok && r.duplicate) duplicate += 1;
    else if (r && r.ok) added += 1;
  }
  const after = readEvents();
  return {
    ok: true,
    adapter: target.id,
    file: target.file,
    total: target.items.length,
    added,
    duplicate,
    events: after && Array.isArray(after.rows) ? after.rows.length : 0,
  };
}
