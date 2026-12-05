/**
 * dsh-up-score — B站 UP 主打分服务（只读事实、只给分数，不替你升级/不改别人插件）
 *
 * 它做的事：
 *   1. 记事实：一轮刷完之后，把「哪个 UP 的哪条视频、什么判定、时长/播放」写进 events.jsonl；
 *   2. 按规则算分：用户自己写的标准（criteria.json）决定加减分，旧账按 90 天半衰；
 *   3. 给结论：谁值得优先看（up_score_top）、这条值几分（up_score_preview）、今天变了多少（up_score_digest）。
 *
 * 设计红线：
 *   - 不改任何别的插件的代码；接入方式是「它来调我的工具」或「往 events.jsonl 追加一行」；
 *   - 分数只影响抽样配比，不封黑、不删数据；
 *   - 规则写错只让那一条失效并留痕，整轮不崩。
 */
import fs from 'node:fs';
import path from 'node:path';
import { appendEvent, readCriteria, readEvents, DSH_HOME } from './lib/store.mjs';
import { aggregate, previewEvent } from './lib/score.mjs';
import { validateRules } from './lib/criteria.mjs';
import { registerRoutes } from './lib/routes.mjs';

export const name = 'dsh-up-score';

const VERSION = '0.1.0';
const SOURCE_DEFAULT = 'dsh-bili-scroll';

function log(evt) {
  try {
    const dir = path.join(DSH_HOME, 'storages', 'up-score');
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, 'up-score.log'), JSON.stringify({ t: new Date().toISOString(), ...evt }) + '\n');
  } catch {
    /* 诊断日志失败不影响主流程 */
  }
}

function computeAll() {
  const { items } = readCriteria();
  const { rows, bad } = readEvents();
  return { ...aggregate(rows, items), badLines: bad };
}

function upQuick(ctxObj, criteria) {
  const { delta, matched } = previewEvent(
    {
      upName: ctxObj.upName,
      title: ctxObj.title,
      duration: ctxObj.duration,
      views: ctxObj.views,
      likes: ctxObj.likes,
      category: ctxObj.category,
      verdict: ctxObj.verdict,
    },
    criteria,
  );
  return { delta, matched };
}

function toolsFor() {
  const eventDef = {
    name: 'up_score_event',
    description:
      '记一条「刷到/看过」的事实，用于给 UP 打分（幂等：同一 source+eventId 只记一次）。写进 <DSH_HOME>/storages/up-score/events.jsonl，不联网、不改任何插件。',
    parameters: {
      type: 'object',
      properties: {
        bvid: { type: 'string', description: 'BV 号（没有就给 eventId）' },
        eventId: { type: 'string', description: '唯一键，默认用 bvid' },
        source: { type: 'string', description: '谁记的，默认 dsh-bili-scroll；以后接别的刷流插件就填它自己的名字' },
        upName: { type: 'string', description: 'UP 主名字' },
        upMid: { type: 'string', description: 'UP 的 uid（可选，有它就不会同名撞车）' },
        title: { type: 'string' },
        duration: { type: 'number', description: '秒' },
        views: { type: 'number', description: '播放量' },
        likes: { type: 'number' },
        category: { type: 'string', description: '分区名，如 科技/知识' },
        keywords: { type: 'string', description: '空格分隔' },
        verdict: { type: 'string', enum: ['keep', 'skip', 'unknown'], description: '这一轮对它做了什么判定' },
        reason: { type: 'string', description: '一句话理由，给以后回看用' },
      },
      required: ['upName', 'verdict'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          duplicate: { type: 'boolean' },
          key: { type: 'string' },
          delta: { type: 'number' },
          matched: { type: 'array' },
          up: { type: 'object' },
          ruleErrors: { type: 'array' },
          message: { type: 'string' },
        },
        required: ['ok'],
      },
      render: (_a, v) => {
        if (!v || !v.ok) return [{ type: 'text', text: '没记上：' + (v?.message || JSON.stringify(v)) }];
        const lines = [
          v.duplicate
            ? `这条已经记过了（${v.key}），没重复写。`
            : `已记录 ${v.key}，这条 ${v.delta >= 0 ? '+' : ''}${v.delta} 分（命中：${(v.matched || []).map((m) => m.name).join('、') || '无规则'}）。`,
        ];
        if (v.up) lines.push(`${v.up.upName} 现在 ${v.up.score} 分（${v.up.count} 条事实，留下 ${v.up.keeps} 条）。`);
        if (v.ruleErrors?.length) lines.push('有规则算不动：' + v.ruleErrors.map((e) => e.name + '：' + e.error).join('；'));
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    async execute(args) {
      const ev = {
        at: Date.now(),
        source: String(args?.source || SOURCE_DEFAULT),
        eventId: args?.eventId || args?.bvid || '',
        bvid: args?.bvid || '',
        upName: args?.upName || '未知UP',
        upMid: args?.upMid || '',
        title: args?.title || '',
        duration: Number(args?.duration) || 0,
        views: Number(args?.views) || 0,
        likes: Number(args?.likes) || 0,
        category: args?.category || '',
        keywords: args?.keywords || '',
        verdict: ['keep', 'skip', 'unknown'].includes(args?.verdict) ? args.verdict : 'unknown',
        reason: args?.reason || '',
      };
      const r = appendEvent(ev);
      if (!r.ok) return { ok: false, message: r.reason };
      const { items } = readCriteria();
      const ruleErrors = validateRules(items);
      const agg = computeAll();
      const key = ev.upMid ? `mid:${ev.upMid}` : `name:${ev.upName}`;
      const up = agg.items.find((u) => u.key === key);
      const scored = upQuick({ ...ev }, items);
      return {
        ok: true,
        duplicate: !!r.duplicate,
        key: r.key,
        delta: scored.delta,
        matched: scored.matched,
        up: up ? { upName: up.upName, score: up.score, count: up.count, keeps: up.keeps, skips: up.skips } : null,
        ruleErrors,
      };
    },
  };

  const topDef = {
    name: 'up_score_top',
    description: '按打分规则排出当前最值得优先看的 UP 主（半衰加权）。只读，不改变任何东西。',
    parameters: {
      type: 'object',
      properties: {
        limit: { type: 'number', description: '返回几条，默认 10' },
        minScore: { type: 'number', description: '只返回分数不低于它的' },
      },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          computedAt: { type: 'number' },
          totalEvents: { type: 'number' },
          items: { type: 'array' },
          ruleErrors: { type: 'array' },
        },
        required: ['ok'],
      },
      render: (_a, v) => {
        if (!v || !v.ok) return [{ type: 'text', text: '取不到榜单：' + JSON.stringify(v) }];
        if (!v.items?.length) return [{ type: 'text', text: `还没有事实（${v.totalEvents || 0} 条），先让刷的那一轮调用 up_score_event 记几条。` }];
        const lines = v.items.map((u, i) => `${i + 1}. ${u.upName} · ${u.score} 分（${u.count} 条，留下 ${u.keeps}，走了 ${u.skips}）`);
        if (v.ruleErrors?.length) lines.push('规则算不动的：' + v.ruleErrors.map((e) => e.name).join('、'));
        return [{ type: 'text', text: `共 ${v.totalEvents} 条事实 / ${v.items.length} 个 UP\n` + lines.join('\n') }];
      },
    },
    async execute(args) {
      const agg = computeAll();
      const limit = Math.min(50, Math.max(1, Number(args?.limit) || 10));
      const min = Number.isFinite(Number(args?.minScore)) ? Number(args.minScore) : -Infinity;
      return { ok: true, computedAt: agg.computedAt, totalEvents: agg.totalEvents, items: agg.items.filter((u) => u.score >= min).slice(0, limit), ruleErrors: agg.ruleErrors };
    },
  };

  const previewDef = {
    name: 'up_score_preview',
    description: '试算一条候选视频值多少分（不写任何事实）。用在「先看分再决定读不读字幕」。',
    parameters: {
      type: 'object',
      properties: {
        upName: { type: 'string' },
        title: { type: 'string' },
        duration: { type: 'number', description: '秒' },
        views: { type: 'number' },
        likes: { type: 'number' },
        category: { type: 'string' },
        verdict: { type: 'string', enum: ['keep', 'skip', 'unknown'] },
      },
      required: ['upName'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, delta: { type: 'number' }, matched: { type: 'array' } },
        required: ['ok'],
      },
      render: (_a, v) => [
        {
          type: 'text',
          text: v?.ok
            ? `${v.delta >= 0 ? '+' : ''}${v.delta} 分（${(v.matched || []).map((m) => m.name).join('、') || '没有规则命中'}）`
            : '试算失败：' + JSON.stringify(v),
        },
      ],
    },
    async execute(args) {
      const { items } = readCriteria();
      const r = previewEvent(args || {}, items);
      return { ok: true, ...r };
    },
  };

  const digestDef = {
    name: 'up_score_digest',
    description: '这一轮/今天给榜单带来了什么变化：新增事实数、分数变动最大的几个 UP、当前前五。只读。',
    parameters: {
      type: 'object',
      properties: { sinceHours: { type: 'number', description: '看最近几小时，默认 24' } },
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          added: { type: 'number' },
          keeps: { type: 'number' },
          skips: { type: 'number' },
          top: { type: 'array' },
          moved: { type: 'array' },
        },
        required: ['ok'],
      },
      render: (_a, v) => {
        if (!v || !v.ok) return [{ type: 'text', text: '取不到摘要：' + JSON.stringify(v) }];
        const lines = [`最近新增 ${v.added} 条（留下 ${v.keeps} / 走了 ${v.skips}）`];
        if (v.top?.length) lines.push('当前前五：' + v.top.map((u) => `${u.upName}(${u.score})`).join('、'));
        if (v.moved?.length) lines.push('这轮动得最多：' + v.moved.map((u) => `${u.upName}${u.delta >= 0 ? '+' : ''}${u.delta}`).join('、'));
        return [{ type: 'text', text: lines.join('\n') }];
      },
    },
    async execute(args) {
      const hours = Math.min(24 * 30, Math.max(1, Number(args?.sinceHours) || 24));
      const since = Date.now() - hours * 3600 * 1000;
      const { rows } = readEvents();
      const fresh = rows.filter((r) => Number(r.at || 0) >= since);
      const agg = computeAll();
      const before = aggregate(rows.filter((r) => Number(r.at || 0) < since), readCriteria().items, Date.now()).items;
      const beforeMap = new Map(before.map((u) => [u.key, u.score]));
      const moved = agg.items
        .map((u) => ({ upName: u.upName, key: u.key, delta: Math.round((u.score - (beforeMap.get(u.key) || 0)) * 10) / 10 }))
        .filter((u) => Math.abs(u.delta) >= 0.5)
        .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
        .slice(0, 5);
      return {
        ok: true,
        added: fresh.length,
        keeps: fresh.filter((r) => r.verdict === 'keep').length,
        skips: fresh.filter((r) => r.verdict === 'skip').length,
        top: agg.items.slice(0, 5).map((u) => ({ upName: u.upName, score: u.score })),
        moved,
      };
    },
  };

  return [eventDef, topDef, previewDef, digestDef];
}

export function apply(ctx) {
  registerRoutes(ctx);
  ctx.inject(['tools'], (toolsCtx) => {
    try {
      const tools = toolsCtx.tools;
      if (!tools || typeof tools.register !== 'function') {
        log({ event: 'tools-unavailable' });
        return;
      }
      for (const def of toolsFor()) {
        toolsCtx.effect(() => tools.register(def), 'dsh-up-score: ' + def.name);
        log({ event: 'registered', tool: def.name });
      }
    } catch (e) {
      log({ event: 'register-failed', error: String((e && e.stack) || e) });
    }
  });
}

export const version = VERSION;
