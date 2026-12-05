/**
 * 打分的本体：事实 → 分数。
 *
 * 两条重要口径：
 *   1. 分数是「派生值」，任何时候都能从 events.jsonl + criteria.json 全量重算；
 *   2. 旧账按半衰算权重（默认 90 天半衰），所以一个 UP 三个月不出现，分数会落下来，
 *      但不会被清零 —— 它随时可以靠新的一条高分视频回来。
 */
import { evalRule } from './criteria.mjs';

export const HALF_LIFE_DAYS = 90;

function decay(ageMs, halfLifeDays = HALF_LIFE_DAYS) {
  const days = Math.max(0, ageMs) / 86400000;
  return Math.pow(0.5, days / halfLifeDays);
}

/** 把一条事实整理成规则能读的上下文。 */
export function toContext(ev, stat = {}) {
  return {
    up: {
      name: ev.upName || '未知UP',
      mid: ev.upMid || '',
      streakSkip: stat.streakSkip ?? 0,
      keepRatio: stat.keepRatio ?? 0,
      count: stat.count ?? 0,
    },
    title: ev.title || '',
    duration: Number(ev.duration) || 0,
    views: Number(ev.views) || 0,
    likes: Number(ev.likes) || 0,
    category: ev.category || '',
    keywords: Array.isArray(ev.keywords) ? ev.keywords.join(' ') : String(ev.keywords || ''),
    verdict: ev.verdict || 'unknown',
    source: ev.source || 'unknown',
  };
}

/** 单条事实命中哪些规则（规则写错只跳过这一条，并记录错误）。 */
export function scoreEvent(ev, criteria, stat = {}) {
  const ctx = toContext(ev, stat);
  const matched = [];
  const errors = [];
  for (const rule of criteria || []) {
    if (rule.enabled === false) continue;
    try {
      if (evalRule(rule.when, ctx)) matched.push({ id: rule.id, name: rule.name, delta: Number(rule.delta) || 0 });
    } catch (e) {
      errors.push({ id: rule.id, name: rule.name, error: String(e && e.message ? e.message : e) });
    }
  }
  const delta = matched.reduce((a, b) => a + b.delta, 0);
  return { delta, matched, errors, ctx };
}

/** 只算一条候选（还没有事实，用于「先看分再决定要不要读字幕」）。 */
export function previewEvent(candidate, criteria) {
  const ev = {
    upName: candidate.upName,
    title: candidate.title,
    duration: candidate.duration,
    views: candidate.views,
    likes: candidate.likes,
    category: candidate.category,
    verdict: candidate.verdict || 'unknown',
    keywords: candidate.keywords,
  };
  return scoreEvent(ev, criteria, {});
}

/**
 * 全量聚合。
 * @returns 每 UP 的分数、名次、证据，以及无法判定的规则
 */
export function aggregate(events, criteria, now = Date.now()) {
  const ruleErrors = new Map();
  const ups = new Map();
  const sorted = [...events].sort((a, b) => Number(a.at || 0) - Number(b.at || 0));

  // 先按时间顺序算 streak（新→旧的连续 skip 数要到最后才知道，所以这里先攒序列）
  const perUpSeq = new Map();

  for (const ev of sorted) {
    const name = ev.upName || (ev.upMid ? 'UID ' + ev.upMid : '未知UP');
    const key = ev.upMid ? `mid:${ev.upMid}` : `name:${name}`;
    if (!ups.has(key)) {
      ups.set(key, {
        key,
        upMid: ev.upMid || '',
        upName: name,
        score: 0,
        raw: 0,
        count: 0,
        keeps: 0,
        skips: 0,
        lastAt: 0,
        evidence: [],
      });
      perUpSeq.set(key, []);
    }
    const u = ups.get(key);
    perUpSeq.get(key).push(ev);

    const seq = perUpSeq.get(key);
    let streak = 0;
    for (let i = seq.length - 1; i >= 0; i--) {
      if (seq[i].verdict === 'skip') streak++;
      else break;
    }
    const keeps = seq.filter((x) => x.verdict === 'keep').length;
    const stat = { streakSkip: streak, keepRatio: keeps / seq.length, count: seq.length };

    const { delta, matched, errors } = scoreEvent(ev, criteria, stat);
    for (const e of errors) {
      const prev = ruleErrors.get(e.id) || { ...e, count: 0 };
      prev.count++;
      ruleErrors.set(e.id, prev);
    }

    const at = Number(ev.at || 0);
    const weight = decay(now - at);
    u.raw += delta;
    u.score += delta * weight;
    u.count++;
    if (ev.verdict === 'keep') u.keeps++;
    if (ev.verdict === 'skip') u.skips++;
    u.lastAt = Math.max(u.lastAt, at);
    if (delta !== 0) {
      u.evidence.push({ at, bvid: ev.bvid || '', title: ev.title || '', verdict: ev.verdict || '', delta, weight, rules: matched.map((m) => m.name) });
    }
  }

  const items = [...ups.values()].map((u) => {
    const evidence = u.evidence
      .sort((a, b) => Math.abs(b.delta * b.weight) - Math.abs(a.delta * a.weight))
      .slice(0, 5);
    return {
      ...u,
      score: Math.round(u.score * 10) / 10,
      raw: Math.round(u.raw * 10) / 10,
      keepRatio: u.count ? Math.round((u.keeps / u.count) * 100) / 100 : 0,
      evidence,
      lastAtText: u.lastAt ? new Date(u.lastAt).toISOString() : '',
    };
  });

  items.sort((a, b) => b.score - a.score || b.count - a.count);

  return {
    computedAt: now,
    totalEvents: events.length,
    totalUps: items.length,
    halfLifeDays: HALF_LIFE_DAYS,
    items,
    ruleErrors: [...ruleErrors.values()],
  };
}
