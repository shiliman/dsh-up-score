/**
 * HTTP 路由：设置页「UP 打分」的数据接口。
 *
 * 约束（抄 dsh-plugin-usage 踩过的坑）：
 *   1. webServer 可能晚于插件就绪，用 ctx.inject(['webServer']) 等；
 *   2. disposer 必须交给 ctx.effect，否则重载后 duplicate exact route。
 */
import { aggregate, previewEvent } from './score.mjs';
import { appendEvent, readCriteria, writeCriteria, readEvents, writeScores, FILES } from './store.mjs';
import { validateRules } from './criteria.mjs';
import { detectAdapters, importAdapter } from './adapters.mjs';

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        try { req.destroy(); } catch { /* ignore */ }
        resolve('');
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', () => resolve(''));
  });
}

function json(res, code, body) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function compute() {
  const { items } = readCriteria();
  const { rows, bad } = readEvents();
  const result = aggregate(rows, items);
  writeScores({ ...result, eventsFile: FILES.events, badLines: bad, export: { generatedAt: result.computedAt, items: result.items.map((u) => ({ upMid: u.upMid, upName: u.upName, score: u.score, count: u.count, lastAt: u.lastAt })) } });
  return { ...result, badLines: bad };
}

export function registerRoutes(ctx) {
  const whenWebServer = (route) => {
    try {
      ctx.inject(['webServer'], (webCtx) => {
        const server = webCtx.webServer;
        if (!server || typeof server.register !== 'function') return;
        try {
          webCtx.effect(() => server.register(route), 'dsh-up-score: ' + route.path);
        } catch (err) {
          console.error('[dsh-up-score] 路由注册失败 ' + route.path, err);
        }
      });
    } catch {
      /* 没有 webServer：工具仍可用 */
    }
  };

  whenWebServer({
    kind: 'exact',
    path: '/up-score/list',
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, message: '只接受 GET' });
      try {
        const url = new URL(req.url, 'http://local');
        const limit = Math.min(200, Math.max(1, Number(url.searchParams.get('limit')) || 30));
        const r = compute();
        return json(res, 200, { ok: true, ...r, items: r.items.slice(0, limit) });
      } catch (e) {
        return json(res, 500, { ok: false, message: String(e && e.message ? e.message : e) });
      }
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/criteria',
    handler: async (req, res) => {
      if (req.method === 'GET' || req.method === 'HEAD') {
        const c = readCriteria();
        return json(res, 200, { ok: true, items: c.items, updatedAt: c.updatedAt, errors: validateRules(c.items) });
      }
      if (req.method !== 'POST') return json(res, 405, { ok: false, message: '只接受 GET / POST' });
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return json(res, 400, { ok: false, message: 'body 不是合法 JSON' });
      }
      if (!Array.isArray(body.items)) return json(res, 400, { ok: false, message: 'items 必须是数组' });
      if (body.items.length > 200) return json(res, 400, { ok: false, message: '规则最多 200 条' });
      const clean = body.items.map((r, i) => ({
        id: String(r.id || `rule-${i + 1}`).slice(0, 64),
        name: String(r.name || `规则 ${i + 1}`).slice(0, 60),
        when: String(r.when || '').slice(0, 300),
        delta: Math.max(-100, Math.min(100, Number(r.delta) || 0)),
        enabled: r.enabled !== false,
        note: String(r.note || '').slice(0, 200),
      }));
      const errors = validateRules(clean);
      if (errors.length) return json(res, 400, { ok: false, message: '有规则解析不了，没保存', errors });
      writeCriteria(clean);
      return json(res, 200, { ok: true, items: clean, updatedAt: Date.now() });
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/preview',
    handler: async (req, res) => {
      if (req.method !== 'POST') return json(res, 405, { ok: false, message: '只接受 POST' });
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return json(res, 400, { ok: false, message: 'body 不是合法 JSON' });
      }
      const { items } = readCriteria();
      const r = previewEvent(body, items);
      return json(res, 200, { ok: true, ...r });
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/event',
    handler: async (req, res) => {
      if (req.method !== 'POST') return json(res, 405, { ok: false, message: '只接受 POST' });
      const raw = await readBody(req);
      let body;
      try {
        body = JSON.parse(raw || '{}');
      } catch {
        return json(res, 400, { ok: false, message: 'body 不是合法 JSON' });
      }
      const verdict = ['keep', 'skip', 'unknown'].includes(body.verdict) ? body.verdict : 'unknown';
      const r = appendEvent({
        at: Date.now(),
        source: String(body.source || 'http'),
        eventId: body.eventId || body.bvid || '',
        bvid: body.bvid || '',
        upName: body.upName || '未知UP',
        upMid: body.upMid || '',
        title: body.title || '',
        duration: Number(body.duration) || 0,
        views: Number(body.views) || 0,
        likes: Number(body.likes) || 0,
        category: body.category || '',
        keywords: body.keywords || '',
        verdict,
        reason: body.reason || '',
      });
      if (!r.ok) return json(res, 400, { ok: false, message: r.reason });
      return json(res, 200, { ok: true, ...r });
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/summary',
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, message: '只接受 GET' });
      try {
        const r = compute();
        const dayStart = new Date();
        dayStart.setHours(0, 0, 0, 0);
        const { rows } = readEvents();
        const today = rows.filter((x) => Number(x.at || 0) >= dayStart.getTime());
        return json(res, 200, {
          ok: true,
          computedAt: r.computedAt,
          totalEvents: r.totalEvents,
          totalUps: r.totalUps,
          todayEvents: today.length,
          todayKeeps: today.filter((x) => x.verdict === 'keep').length,
          top: r.items.slice(0, 5).map((u) => ({ upName: u.upName, score: u.score, count: u.count, keeps: u.keeps })),
          ruleErrors: r.ruleErrors,
        });
      } catch (e) {
        return json(res, 500, { ok: false, message: String(e && e.message ? e.message : e) });
      }
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/adapters',
    handler: async (req, res) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { ok: false, message: '只接受 GET' });
      try {
        const list = detectAdapters().map((a) => ({
          id: a.id,
          file: a.file,
          count: a.count,
          sample: a.items.slice(0, 5),
        }));
        return json(res, 200, { ok: true, adapters: list, note: '只读扫描：不改对方配置，不装任何东西' });
      } catch (e) {
        return json(res, 500, { ok: false, message: String(e && e.message ? e.message : e) });
      }
    },
  });

  whenWebServer({
    kind: 'exact',
    path: '/up-score/adapters-import',
    handler: async (req, res) => {
      if (req.method !== 'POST') return json(res, 405, { ok: false, message: '只接受 POST' });
      let body = {};
      try { body = JSON.parse((await readBody(req)) || '{}'); } catch { body = {}; }
      const id = typeof body.id === 'string' ? body.id.trim() : '';
      if (!id) return json(res, 400, { ok: false, message: '缺少适配器 id' });
      try {
        const r = importAdapter({ id });
        if (!r.ok) return json(res, 404, r);
        compute();
        return json(res, 200, r);
      } catch (e) {
        return json(res, 500, { ok: false, message: String(e && e.message ? e.message : e) });
      }
    },
  });
}
