/**
 * 事实库与派生存档。
 *
 * 布局（都在 <DSH_HOME>/storages/up-score/ 下）：
 *   events.jsonl      唯一事实表，append-only；每行一条判定
 *   criteria.json     打分规则（用户可改）
 *   scores.json       派生结果（随时可整体重算，不是事实）
 *   adapters/*.json   将来接别的刷流插件时登记的只读来源
 *   export/up-score.json  给别的插件读的快照
 *
 * 红线：
 *   - events.jsonl 只追加，不重写、不压缩（要合并另写脚本，别在这儿悄悄动）；
 *   - 去重键 = source + eventId，重复提交直接返回 duplicate，不写第二行；
 *   - 任何读失败都降级成空集 + 记一行 note，不抛给调用方。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DSH_HOME = process.env.DSH_HOME || path.join(os.homedir(), '.dsh');
export const ROOT = path.join(DSH_HOME, 'storages', 'up-score');
export const FILES = {
  events: path.join(ROOT, 'events.jsonl'),
  criteria: path.join(ROOT, 'criteria.json'),
  scores: path.join(ROOT, 'scores.json'),
  adapters: path.join(ROOT, 'adapters'),
  export: path.join(ROOT, 'export', 'up-score.json'),
  log: path.join(ROOT, 'up-score.log'),
};

export const DEFAULT_CRITERIA = [
  { id: 'seed-up', name: '点名的人', when: 'up.name == "西天玄冰鸿运"', delta: 8, enabled: true, note: '作者本人（B站同昵称），默认优先。换成你自己在跟的 UP：改 when 里的名字即可' },
  { id: 'long-form', name: '长片优先', when: 'duration >= 900', delta: 3, enabled: true, note: '15 分钟以上，通常是有信息量的东西' },
  { id: 'keyword', name: '关键词', when: 'title ~ /DeepSeek|dsh|harness|插件/i', delta: 5, enabled: true, note: '跟 DSH 这条线有关的' },
  { id: 'category', name: '分区', when: 'category in ["科技", "知识", "数码"]', delta: 2, enabled: true, note: '分区名按 search 返回的 tname' },
  { id: 'skip-me', name: '我看走了', when: 'verdict == "skip"', delta: -3, enabled: true, note: '读完了但没看完/不值得' },
  { id: 'keep-me', name: '我留下了', when: 'verdict == "keep"', delta: 4, enabled: true, note: '挑中了，说明这一支对路' },
  { id: 'streak-skip', name: '连走三家', when: 'up.streakSkip >= 3', delta: -10, enabled: true, note: '同一个 UP 连续三轮都没留下东西' },
  { id: 'seed-import', name: '从别的插件导入', when: 'verdict == "seed"', delta: 6, enabled: true, note: '别的刷流插件里你已经在跟的 UP；导入不会改对方配置' },
];

export function ensureDir(p = ROOT) {
  try {
    fs.mkdirSync(p, { recursive: true });
    return true;
  } catch {
    return false;
  }
}

export function log(evt) {
  try {
    ensureDir();
    fs.appendFileSync(FILES.log, JSON.stringify({ t: new Date().toISOString(), ...evt }) + '\n');
  } catch {
    /* 日志写不进不影响主流程 */
  }
}

export function readJson(file, fallback) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return { ok: true, value: fallback, note: 'empty' };
    return { ok: true, value: JSON.parse(raw) };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { ok: true, value: fallback, note: 'missing' };
    return { ok: false, value: fallback, note: String(e && e.message ? e.message : e) };
  }
}

export function writeJson(file, value) {
  ensureDir(path.dirname(file));
  const tmp = file + '.tmp-' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(tmp, file);
}

export function readCriteria() {
  const r = readJson(FILES.criteria, null);
  if (r.value && Array.isArray(r.value.items)) {
    const items = r.value.items.slice();
    // 迁移（只做一次）：老文件（schema<2）补上后来新增的默认规则。
    // 用户删掉的规则不会被补回，因为写回时带 schema:2。
    if ((r.value.schema || 1) < 2) {
      const have = new Set(items.map((x) => x && x.id));
      let merged = false;
      for (const d of DEFAULT_CRITERIA) {
        if (!have.has(d.id)) { items.push({ ...d }); merged = true; }
      }
      if (merged) {
        try { writeCriteria(items, r.value.updatedAt || Date.now()); } catch { /* 只读环境也不影响返回 */ }
      }
      return { items, updatedAt: r.value.updatedAt || 0, note: r.note, merged };
    }
    return { items, updatedAt: r.value.updatedAt || 0, note: r.note };
  }
  return { items: DEFAULT_CRITERIA.map((x) => ({ ...x })), updatedAt: 0, note: r.note || 'defaults' };
}

export function writeCriteria(items, updatedAt = Date.now()) {
  writeJson(FILES.criteria, { schema: 2, version: 1, updatedAt, items });
}

const eventCache = { mtime: -1, size: -1, rows: [], bad: 0 };

export function readEvents(force = false) {
  let st;
  try {
    st = fs.statSync(FILES.events);
  } catch {
    return { rows: [], bad: 0 };
  }
  if (!force && st.mtimeMs === eventCache.mtime && st.size === eventCache.size) {
    return { rows: eventCache.rows, bad: eventCache.bad };
  }
  const rows = [];
  let bad = 0;
  let text = '';
  try {
    text = fs.readFileSync(FILES.events, 'utf8');
  } catch (e) {
    log({ event: 'events-read-failed', error: String(e) });
    return { rows: [], bad: 0 };
  }
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const v = JSON.parse(line);
      if (v && typeof v === 'object') rows.push(v);
      else bad++;
    } catch {
      bad++;
    }
  }
  eventCache.mtime = st.mtimeMs;
  eventCache.size = st.size;
  eventCache.rows = rows;
  eventCache.bad = bad;
  return { rows, bad };
}

export function eventKey(ev) {
  const id = String(ev.eventId ?? ev.bvid ?? '').trim();
  const source = String(ev.source || 'unknown').trim();
  return id ? `${source}|${id}` : '';
}

/** 追加一条事实；重复键直接返回 duplicate（幂等）。 */
export function appendEvent(ev) {
  const key = eventKey(ev);
  if (!key) return { ok: false, reason: '缺 eventId / bvid，无法去重' };
  const { rows } = readEvents();
  if (rows.some((r) => eventKey(r) === key)) return { ok: true, duplicate: true, key };
  ensureDir();
  fs.appendFileSync(FILES.events, JSON.stringify({ ...ev, key }) + '\n');
  return { ok: true, duplicate: false, key };
}

export function writeScores(payload) {
  writeJson(FILES.scores, payload);
  try {
    writeJson(FILES.export, payload.export || payload);
  } catch {
    /* export 失败不影响主结果 */
  }
}
