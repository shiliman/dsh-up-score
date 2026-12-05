window.__ModuleLoader__.load({
  id: 'dsh-up-score',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const API = {
      list: '/up-score/list?limit=50',
      criteria: '/up-score/criteria',
      preview: '/up-score/preview',
      summary: '/up-score/summary',
      adapters: '/up-score/adapters',
      adaptersImport: '/up-score/adapters-import',
    };

    const page = { padding: '24px', display: 'grid', gap: '18px', maxWidth: '1000px' };
    const card = {
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '12px',
      padding: '16px',
      display: 'grid',
      gap: '12px',
      background: 'var(--dsw-alias-bg-layer-1, transparent)',
    };
    const titleStyle = { fontSize: '14px', fontWeight: 600, color: 'var(--dsw-alias-label-primary)' };
    const hintStyle = { fontSize: '12px', color: 'var(--dsw-alias-label-secondary)', lineHeight: 1.6 };
    const mono = { fontFamily: 'Consolas, ui-monospace, monospace', fontSize: '12px' };
    const inputStyle = {
      background: 'var(--dsw-alias-bg-layer-2)',
      color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '8px',
      padding: '6px 8px',
      fontSize: '12px',
      boxSizing: 'border-box',
      width: '100%',
    };
    const btn = {
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l1)',
      borderRadius: '8px',
      padding: '5px 12px',
      fontSize: '12px',
      cursor: 'pointer',
    };
    const btnPrimary = {
      background: '#1f6beb',
      color: '#fff',
      border: '1px solid #1f6beb',
      borderRadius: '8px',
      padding: '6px 14px',
      fontSize: '12px',
      fontWeight: 600,
      cursor: 'pointer',
    };

    async function getJson(url) {
      const r = await fetch(url, { credentials: 'same-origin' });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.message || 'HTTP ' + r.status);
      return body;
    }

    async function postJson(url, payload) {
      const r = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body.message || 'HTTP ' + r.status);
      return body;
    }

    function scoreColor(v) {
      return v >= 8 ? '#2ecfa8' : v > 0 ? '#79c46a' : v < -5 ? '#e06b6b' : v < 0 ? '#c79a4a' : 'var(--dsw-alias-label-secondary)';
    }

    const in100 = { ...inputStyle, width: '100%', minWidth: 0, boxSizing: 'border-box' };

    function RuleRow({ rule, onChange, onDelete }) {
      const [draft, setDraft] = React.useState(rule);
      React.useEffect(() => setDraft(rule), [rule.id, rule.when, rule.delta, rule.enabled, rule.name]);
      const commit = () => onChange({ ...draft, delta: Number(draft.delta) || 0 });
      return h(
        'div',
        {
          style: {
            border: '1px solid var(--dsw-alias-border-l1)',
            borderRadius: '10px',
            padding: '10px',
            display: 'grid',
            gap: '8px',
          },
        },
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 64px 58px 40px', gap: '8px', alignItems: 'center' } },
          h('input', {
            style: in100,
            placeholder: '规则名',
            value: draft.name,
            onChange: (e) => setDraft({ ...draft, name: e.target.value }),
            onBlur: commit,
          }),
          h('input', {
            style: { ...in100, textAlign: 'right', color: Number(draft.delta) < 0 ? '#e06b6b' : '#2ecfa8' },
            title: '加减分，可为负数',
            value: draft.delta,
            onChange: (e) => setDraft({ ...draft, delta: e.target.value }),
            onBlur: commit,
          }),
          h(
            'button',
            {
              style: { ...btn, opacity: draft.enabled === false ? 0.55 : 1 },
              title: draft.enabled === false ? '已停用：点一下启用' : '启用中：点一下停用',
              onClick: () => onChange({ ...draft, enabled: draft.enabled === false }),
            },
            draft.enabled === false ? '停用' : '启用',
          ),
          h('button', { style: { ...btn, color: '#e06b6b' }, title: '删掉这条规则', onClick: onDelete }, '删'),
        ),
        h('input', {
          style: { ...in100, ...mono },
          placeholder: '条件，如 duration >= 900、title ~ /DeepSeek/、verdict == "skip"',
          spellCheck: false,
          value: draft.when,
          onChange: (e) => setDraft({ ...draft, when: e.target.value }),
          onBlur: commit,
        }),
      );
    }

    function BoardRow({ u, expanded, onToggle }) {
      return h(
        'div',
        { style: { borderTop: '1px solid var(--dsw-alias-border-l1)', padding: '8px 0', display: 'grid', gap: '6px' } },
        h(
          'div',
          { style: { display: 'grid', gridTemplateColumns: '1fr 80px 150px 130px', gap: '8px', alignItems: 'center', cursor: 'pointer' }, onClick: onToggle },
          h('span', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-primary)' } }, u.upName),
          h('span', { style: { fontSize: '13px', fontWeight: 600, textAlign: 'right', color: scoreColor(u.score) } }, String(u.score)),
          h('span', { style: { ...hintStyle, textAlign: 'right' } }, `${u.count} 条 · 留 ${u.keeps} · 走 ${u.skips}`),
          h('span', { style: { ...hintStyle, textAlign: 'right' } }, u.lastAtText ? u.lastAtText.slice(0, 10) : '—'),
        ),
        expanded
          ? h(
              'div',
              { style: { display: 'grid', gap: '4px', paddingLeft: '4px' } },
              (u.evidence || []).length
                ? u.evidence.map((e, i) =>
                    h(
                      'div',
                      { key: i, style: { ...hintStyle, ...mono } },
                      `${e.delta >= 0 ? '+' : ''}${e.delta} · ${(e.rules || []).join('/') || '—'} · ${(e.title || e.bvid || '').slice(0, 46)}`,
                    ),
                  )
                : h('div', { style: hintStyle }, '没有可展示的证据（都是 0 分事件）。'),
            )
          : null,
      );
    }

    function SettingsPage() {
      const [rules, setRules] = React.useState([]);
      const [board, setBoard] = React.useState(null);
      const [msg, setMsg] = React.useState('');
      const [busy, setBusy] = React.useState(false);
      const [expanded, setExpanded] = React.useState('');
      const [trial, setTrial] = React.useState({ upName: '', title: '', duration: '', verdict: 'unknown' });
      const [trialResult, setTrialResult] = React.useState(null);
      const [adapters, setAdapters] = React.useState(null);
      const [adapterMsg, setAdapterMsg] = React.useState('');
      const [importing, setImporting] = React.useState('');

      React.useEffect(() => {
        getJson(API.adapters)
          .then((r) => setAdapters(r.adapters || []))
          .catch(() => setAdapters([]));
      }, []);

      const importFrom = async (id) => {
        setImporting(id);
        setAdapterMsg('');
        try {
          const r = await postJson(API.adaptersImport, { id });
          setAdapterMsg(`${r.adapter}：新加 ${r.added} 条，已在库里 ${r.duplicate} 条（事件总数 ${r.events}）`);
          const l = await getJson(API.list);
          setBoard(l);
        } catch (e) {
          setAdapterMsg('导入失败：' + e.message);
        } finally {
          setImporting('');
        }
      };

      const load = React.useCallback(async () => {
        setBusy(true);
        try {
          const [c, l] = await Promise.all([getJson(API.criteria), getJson(API.list)]);
          setRules(c.items || []);
          setBoard(l);
          setMsg('');
        } catch (e) {
          setMsg('读取失败：' + e.message);
        } finally {
          setBusy(false);
        }
      }, []);

      React.useEffect(() => {
        load();
      }, [load]);

      const save = async (next) => {
        setBusy(true);
        try {
          const r = await postJson(API.criteria, { items: next });
          setRules(r.items || next);
          setMsg('已保存（' + new Date().toLocaleTimeString() + '），分数会在下次刷新时按新规则重算。');
          const l = await getJson(API.list);
          setBoard(l);
        } catch (e) {
          setMsg('没保存：' + e.message);
        } finally {
          setBusy(false);
        }
      };

      const updateRule = (idx, rule) => {
        const next = rules.map((r, i) => (i === idx ? rule : r));
        setRules(next);
        save(next);
      };

      const addRule = () => {
        const next = [...rules, { id: 'r' + Date.now(), name: '新规则', when: 'duration >= 600', delta: 1, enabled: true, note: '' }];
        setRules(next);
        save(next);
      };

      const removeRule = (idx) => {
        const next = rules.filter((_r, i) => i !== idx);
        setRules(next);
        save(next);
      };

      const doTrial = async () => {
        try {
          const r = await postJson(API.preview, {
            upName: trial.upName,
            title: trial.title,
            duration: Number(trial.duration) || 0,
            verdict: trial.verdict,
          });
          setTrialResult(r);
        } catch (e) {
          setMsg('试算失败：' + e.message);
        }
      };

      return h(
        'div',
        { style: page },
        h(
          'div',
          { style: { display: 'flex', alignItems: 'baseline', gap: '12px', flexWrap: 'wrap' } },
          h('div', { style: { fontSize: '16px', fontWeight: 700, color: 'var(--dsw-alias-label-primary)' } }, 'UP 秤'),
          h('div', { style: hintStyle }, '刷到的事实 → 按你的规则加减分 → 谁值得优先看。只读，不封黑、不改别的插件。'),
          h('div', { style: { flex: 1 } }),
          h('button', { style: btn, onClick: load, disabled: busy }, busy ? '刷新中…' : '刷新'),
          h('button', { style: btnPrimary, onClick: addRule, disabled: busy }, '加一条规则'),
        ),
        msg ? h('div', { style: { ...hintStyle, color: msg.startsWith('没保存') || msg.startsWith('读取') ? '#e06b6b' : '#2ecfa8' } }, msg) : null,

        h(
          'div',
          { style: card },
          h('div', { style: titleStyle }, '规则'),
          h(
            'div',
            { style: hintStyle },
            '写法：',
            h('code', { style: mono }, '字段 运算符 值'),
            '，可用 ',
            h('code', { style: mono }, '&& || ! ( )'),
            '；字段：up.name / up.mid / up.streakSkip / title / duration / views / likes / category / verdict。例：',
            h('code', { style: mono }, 'up.name == "某某"'),
            '、',
            h('code', { style: mono }, 'title ~ /DeepSeek|dsh/i'),
            '、',
            h('code', { style: mono }, 'duration >= 900'),
            '。',
          ),
          rules.length
            ? h(
                'div',
                { style: { display: 'grid', gap: '8px' } },
                rules.map((r, i) => h(RuleRow, { key: r.id || i, rule: r, onChange: (x) => updateRule(i, x), onDelete: () => removeRule(i) })),
              )
            : h('div', { style: hintStyle }, '还没有规则。点右上「加一条规则」。'),
          board?.ruleErrors?.length
            ? h('div', { style: { ...hintStyle, color: '#c79a4a' } }, '有规则算不动：' + board.ruleErrors.map((e) => `${e.name}（${e.error}）`).join('；'))
            : null,
        ),

        h(
          'div',
          { style: card },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px' } },
            h('div', { style: titleStyle }, '榜单'),
            h('div', { style: hintStyle }, board ? `共 ${board.totalEvents ?? 0} 条事实 / ${board.totalUps ?? 0} 个 UP · 90 天半衰 · 点一行看证据` : '读取中…'),
          ),
          board?.items?.length
            ? h('div', null, board.items.map((u) => h(BoardRow, { key: u.key, u, expanded: expanded === u.key, onToggle: () => setExpanded(expanded === u.key ? '' : u.key) })))
            : h('div', { style: hintStyle }, '还没有事实。等刷 B 站那一轮调用 up_score_event，或者先在下面试算一条。'),
        ),

        h(
          'div',
          { style: card },
          h('div', { style: titleStyle }, '试算一条'),
          h('div', { style: { display: 'grid', gap: '8px' } },
            h('div', { style: { display: 'grid', gridTemplateColumns: '160px minmax(0, 1fr)', gap: '8px' } },
              h('input', { style: in100, placeholder: 'UP 名', value: trial.upName, onChange: (e) => setTrial({ ...trial, upName: e.target.value }) }),
              h('input', { style: in100, placeholder: '标题', value: trial.title, onChange: (e) => setTrial({ ...trial, title: e.target.value }) }),
            ),
            h('div', { style: { display: 'grid', gridTemplateColumns: '110px 110px minmax(0, 1fr)', gap: '8px' } },
              h('input', { style: in100, placeholder: '时长(秒)', value: trial.duration, onChange: (e) => setTrial({ ...trial, duration: e.target.value }) }),
              h(
                'select',
                { style: in100, value: trial.verdict, onChange: (e) => setTrial({ ...trial, verdict: e.target.value }) },
                h('option', { value: 'unknown' }, '未判定'),
                h('option', { value: 'keep' }, '留下'),
                h('option', { value: 'skip' }, '跳过'),
              ),
              h('button', { style: btnPrimary, onClick: doTrial }, '试算'),
            ),
          ),
          trialResult
            ? h(
                'div',
                { style: { ...hintStyle, color: scoreColor(trialResult.delta || 0) } },
                `${(trialResult.delta || 0) >= 0 ? '+' : ''}${trialResult.delta || 0} 分 · 命中：` +
                  ((trialResult.matched || []).map((m) => `${m.name}(${m.delta >= 0 ? '+' : ''}${m.delta})`).join('、') || '无'),
              )
            : null,
        ),

        h(
          'div',
          { style: card },
          h('div', { style: { display: 'flex', alignItems: 'baseline', gap: '10px' } },
            h('div', { style: { ...titleStyle, whiteSpace: 'nowrap' } }, '从别的刷流插件导入'),
            h('div', { style: hintStyle }, '只读扫描：不改对方的配置、不装东西；导入的名单按「从别的插件导入」+6 计入。'),
          ),
          adapters === null
            ? h('div', { style: hintStyle }, '扫描中…')
            : adapters.length
              ? h('div', { style: { display: 'grid', gap: '8px' } }, adapters.map((a) => h(
                  'div',
                  { key: a.id, style: { display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 70px 84px', gap: '8px', alignItems: 'center' } },
                  h('div', { style: { minWidth: 0 } },
                    h('div', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-primary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.id),
                    h('div', { style: { ...hintStyle, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, a.file),
                  ),
                  h('div', { style: { ...hintStyle, textAlign: 'right' } }, `${a.count} 人`),
                  h('button', { style: btn, onClick: () => importFrom(a.id), disabled: importing === a.id }, importing === a.id ? '导入中…' : '导入'),
                )))
              : h('div', { style: hintStyle }, '没扫到名单。装了别的刷流插件（比如带 watchUids / 赤石 UP 名单的）之后，这里会自动出现。'),
          adapterMsg ? h('div', { style: hintStyle }, adapterMsg) : null,
        ),
      );
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register({ name: 'settings.section', id: 'up-score', order: 32, label: 'UP 秤' }, SettingsPage),
        );
      },
    };
  },
});
