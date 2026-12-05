/**
 * 自检：不等宿主，先把打分本体测干净。
 * 跑法：node test.mjs（会把 DSH_HOME 指到临时目录，不碰真实数据）
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'up-score-test-'));
process.env.DSH_HOME = tmpHome;

const { parseRule, evalRule, validateRules } = await import('./lib/criteria.mjs');
const { aggregate, previewEvent, scoreEvent } = await import('./lib/score.mjs');
const store = await import('./lib/store.mjs');

let n = 0;
const ok = (label) => {
  n++;
  console.log('  ✓ ' + label);
};

// ── 1. 规则解析与求值 ───────────────────────────────────────────────────────
const ctx = {
  up: { name: '某某是只猫', mid: '123', streakSkip: 3, keepRatio: 0.5, count: 4 },
  title: 'DeepSeek Harness 插件教程',
  duration: 1200,
  views: 10000,
  likes: 300,
  category: '科技',
  keywords: 'dsh 插件',
  verdict: 'keep',
};

assert.equal(evalRule('up.name == "某某是只猫"', ctx), true);
assert.equal(evalRule("up.name == '别人'", ctx), false);
assert.equal(evalRule('up.name != "别人"', ctx), true);
assert.equal(evalRule('duration >= 900', ctx), true);
assert.equal(evalRule('duration < 900', ctx), false);
assert.equal(evalRule('title ~ /DeepSeek|dsh/i', ctx), true);
assert.equal(evalRule('title ~ /bilibili/i', ctx), false);
assert.equal(evalRule('category in ["科技", "知识"]', ctx), true);
assert.equal(evalRule('category not in ["科技"]', ctx), false);
assert.equal(evalRule('up.streakSkip >= 3', ctx), true);
assert.equal(evalRule('duration >= 900 && title ~ /DeepSeek/i', ctx), true);
assert.equal(evalRule('duration > 5000 || category == "科技"', ctx), true);
assert.equal(evalRule('!(duration > 5000) && verdict == "keep"', ctx), true);
assert.equal(evalRule('(up.name == "别人" || category == "科技") && duration > 60', ctx), true);
// 字段缺失 → false，不抛
assert.equal(evalRule('views > 1', ctx), true);
assert.equal(evalRule('missing.field == 1', ctx), false);
// 写错 → 抛错，由调用方记「这条规则算不动」
assert.throws(() => evalRule('duration >= ', ctx));
assert.throws(() => evalRule('duration >= 900 &&', ctx));
assert.throws(() => evalRule('title ~ /[/', ctx));
ok('规则解析/求值 21 条断言');

const bad = validateRules([{ id: 'a', name: '坏规则', when: 'duration >' }, { id: 'b', name: '好规则', when: 'duration >= 1' }]);
assert.equal(bad.length, 1);
assert.equal(bad[0].id, 'a');
ok('非法规则被单独挑出来');

// ── 2. 事实库：幂等 ────────────────────────────────────────────────────────
const e1 = { source: 'test', bvid: 'BV1', upName: 'UP-A', upMid: '1', title: 't1', duration: 1200, verdict: 'keep' };
assert.equal(store.appendEvent({ ...e1, at: Date.now() }).duplicate, false);
assert.equal(store.appendEvent({ ...e1, at: Date.now() }).duplicate, true);
assert.equal(store.readEvents(true).rows.length, 1);
ok('同一 source+bvid 只写一次');

assert.equal(store.appendEvent({ source: 'test', bvid: '', upName: 'X', verdict: 'skip' }).ok, false);
ok('没有 bvid/eventId 的拒绝写入（去重键不能空）');

// ── 3. 打分与半衰 ──────────────────────────────────────────────────────────
const criteria = [
  { id: 'keep', name: '留下', when: 'verdict == "keep"', delta: 10, enabled: true },
  { id: 'skip', name: '走了', when: 'verdict == "skip"', delta: -4, enabled: true },
  { id: 'long', name: '长片', when: 'duration >= 900', delta: 2, enabled: true },
  { id: 'off', name: '停用的', when: 'duration >= 0', delta: 100, enabled: false },
  { id: 'broken', name: '坏规则', when: 'duration > ', delta: 50, enabled: true },
];
const now = Date.now();
const fresh = { at: now - 1 * 3600 * 1000, upName: 'UP-A', upMid: '1', bvid: 'BV2', duration: 1200, verdict: 'keep' };
const one = scoreEvent(fresh, criteria, {});
assert.equal(one.delta, 12);
assert.deepEqual(one.errors.map((x) => x.id), ['broken']);
assert.equal(one.matched.length, 2);
ok('单条打分 = 命中规则求和；坏规则单独报错');

const old = { at: now - 90 * 86400000, upName: 'UP-A', upMid: '1', bvid: 'BV3', duration: 60, verdict: 'keep' };
const agg = aggregate([fresh, old], criteria, now);
assert.equal(agg.items.length, 1);
const u = agg.items[0];
assert.equal(u.count, 2);
// fresh: +12 * ~1；old: +10 * 0.5 = 5 → 合计 ≈ 17
assert.ok(Math.abs(u.score - 17) < 0.2, `期望 ≈17，实际 ${u.score}`);
ok('90 天半衰：旧账按 0.5 权重计入');

const skipEv = { at: now - 1000, upName: 'UP-B', upMid: '2', bvid: 'BV4', duration: 60, verdict: 'skip' };
const agg2 = aggregate([skipEv, { ...skipEv, at: now - 2000, bvid: 'BV5' }, { ...skipEv, at: now - 3000, bvid: 'BV6' }], criteria, now);
assert.equal(agg2.items[0].skips, 3);
const streakCtx = { up: { name: 'UP-B', streakSkip: 3 }, duration: 60, verdict: 'skip' };
assert.equal(evalRule('up.streakSkip >= 3', streakCtx), true);
ok('连续跳过可被规则读到（streakSkip）');

const pv = previewEvent({ upName: 'UP-C', title: 'DeepSeek 教程', duration: 1000, verdict: 'unknown' }, criteria);
assert.equal(pv.delta, 2);
ok('试算：不写事实也能出分');

// ── 4. 默认规则能解析 ──────────────────────────────────────────────────────
const errs = validateRules(store.DEFAULT_CRITERIA);
assert.deepEqual(errs, []);
ok(`默认 ${store.DEFAULT_CRITERIA.length} 条规则全部可解析`);

// ── 5. 落盘与清理 ──────────────────────────────────────────────────────────
store.writeCriteria([{ id: 'x', name: 'X', when: 'duration >= 0', delta: 1, enabled: true }]);
assert.equal(store.readCriteria().items.length, 1);
ok('criteria 读写往返');

fs.rmSync(tmpHome, { recursive: true, force: true });
console.log(`\n全部通过：${n} 组断言`);
