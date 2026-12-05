/**
 * 打分规则：一个极小的表达式语言（不 eval、不 new Function）。
 *
 * 语法（够用就好）：
 *   field op value            == != >= <= > <
 *   field ~ /regex/i          正则
 *   field in [a, b]           集合
 *   field not in [a, b]
 *   组合： && || ! ( )
 *
 * field 用点路径：up.name / up.mid / up.streakSkip / title / duration /
 *                 views / likes / category / keywords / verdict
 *
 * 设计红线：
 *   - 一条规则写错，只让这条规则失效并记错误，绝不让整轮打分崩掉；
 *   - 规则只读事实，没有副作用，没有函数调用。
 */

class Parser {
  constructor(src) {
    this.s = String(src || '');
    this.i = 0;
  }

  ws() {
    while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++;
  }

  peek(t) {
    this.ws();
    return this.s.startsWith(t, this.i);
  }

  eat(t) {
    if (this.peek(t)) {
      this.i += t.length;
      return true;
    }
    return false;
  }

  fail(msg) {
    throw new Error(`${msg}（第 ${this.i + 1} 个字符）`);
  }

  parse() {
    const node = this.parseOr();
    this.ws();
    if (this.i < this.s.length) this.fail('表达式后面还有多余内容');
    return node;
  }

  parseOr() {
    let left = this.parseAnd();
    while (this.eat('||')) left = { type: 'or', a: left, b: this.parseAnd() };
    return left;
  }

  parseAnd() {
    let left = this.parseUnary();
    while (this.eat('&&')) left = { type: 'and', a: left, b: this.parseUnary() };
    return left;
  }

  parseUnary() {
    if (this.eat('!')) return { type: 'not', a: this.parseUnary() };
    if (this.eat('(')) {
      const node = this.parseOr();
      if (!this.eat(')')) this.fail('缺右括号');
      return node;
    }
    return this.parseAtom();
  }

  parseAtom() {
    const field = this.parseField();
    this.ws();
    if (this.eat('~')) return { type: 'match', field, re: this.parseRegex() };
    for (const op of ['==', '!=', '>=', '<=', '>', '<']) {
      if (this.peek(op)) {
        this.i += op.length;
        return { type: 'cmp', field, op, value: this.parseValue() };
      }
    }
    const save = this.i;
    const word = this.parseWord();
    if (word === 'in') return { type: 'in', field, values: this.parseArray(), neg: false };
    if (word === 'not') {
      if (this.parseWord() === 'in') return { type: 'in', field, values: this.parseArray(), neg: true };
      this.i = save;
      this.fail('not 后面只能跟 in');
    }
    this.i = save;
    this.fail(`缺运算符（支持 == != >= <= > < ~ in，字段是 ${field}）`);
  }

  parseField() {
    this.ws();
    const m = /^[A-Za-z_][A-Za-z0-9_.]*/.exec(this.s.slice(this.i));
    if (!m) this.fail('这里应该是一个字段名');
    this.i += m[0].length;
    return m[0];
  }

  parseWord() {
    this.ws();
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(this.s.slice(this.i));
    if (!m) return '';
    this.i += m[0].length;
    return m[0];
  }

  parseString() {
    const quote = this.s[this.i];
    this.i++;
    let out = '';
    while (this.i < this.s.length) {
      const ch = this.s[this.i];
      if (ch === '\\') {
        out += this.s[this.i + 1] ?? '';
        this.i += 2;
        continue;
      }
      if (ch === quote) {
        this.i++;
        return out;
      }
      out += ch;
      this.i++;
    }
    this.fail('字符串没有闭合');
  }

  parseRegex() {
    this.ws();
    if (this.s[this.i] !== '/') this.fail('~ 后面要跟 /正则/');
    let j = this.i + 1;
    let body = '';
    let closed = false;
    while (j < this.s.length) {
      const ch = this.s[j];
      if (ch === '\\') {
        body += ch + (this.s[j + 1] ?? '');
        j += 2;
        continue;
      }
      if (ch === '/') {
        closed = true;
        j++;
        break;
      }
      body += ch;
      j++;
    }
    if (!closed) this.fail('正则没有闭合');
    const fm = /^[a-z]*/.exec(this.s.slice(j));
    const flags = fm ? fm[0] : '';
    this.i = j + flags.length;
    try {
      return new RegExp(body, flags);
    } catch (e) {
      this.fail('正则写错了：' + e.message);
    }
  }

  parseArray() {
    this.ws();
    if (!this.eat('[')) this.fail('in 后面要跟 [a, b]');
    const out = [];
    while (true) {
      this.ws();
      if (this.eat(']')) break;
      out.push(this.parseValue());
      this.ws();
      if (this.eat(',')) continue;
      if (this.eat(']')) break;
      this.fail('数组要用逗号分隔');
    }
    return out;
  }

  parseValue() {
    this.ws();
    const ch = this.s[this.i];
    if (ch === '"' || ch === "'") return this.parseString();
    if (ch === '/') return this.parseRegex();
    if (ch === '[') return this.parseArray();
    const num = /^-?\d+(?:\.\d+)?/.exec(this.s.slice(this.i));
    if (num) {
      this.i += num[0].length;
      return Number(num[0]);
    }
    const word = this.parseWord();
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (!word) this.fail('这里应该是一个值');
    return word;
  }
}

export function parseRule(src) {
  return new Parser(src).parse();
}

function readPath(ctx, field) {
  let cur = ctx;
  for (const part of field.split('.')) {
    if (cur == null) return undefined;
    cur = cur[part];
  }
  return cur;
}

function compare(a, op, b) {
  const bothNum = typeof a === 'number' && typeof b === 'number';
  if (op === '==') return bothNum ? a === b : String(a) === String(b);
  if (op === '!=') return bothNum ? a !== b : String(a) !== String(b);
  if (!bothNum) {
    const na = Number(a);
    const nb = Number(b);
    if (!Number.isFinite(na) || !Number.isFinite(nb)) {
      throw new Error(`字段 ${typeof a === 'number' ? '' : ''}不是数字，不能用 ${op} 比较`);
    }
    return op === '>' ? na > nb : op === '<' ? na < nb : op === '>=' ? na >= nb : na <= nb;
  }
  return op === '>' ? a > b : op === '<' ? a < b : op === '>=' ? a >= b : a <= b;
}

function evalNode(node, ctx) {
  switch (node.type) {
    case 'or': {
      const l = evalNode(node.a, ctx);
      if (l) return true;
      return evalNode(node.b, ctx);
    }
    case 'and': {
      const l = evalNode(node.a, ctx);
      if (!l) return false;
      return evalNode(node.b, ctx);
    }
    case 'not':
      return !evalNode(node.a, ctx);
    case 'cmp': {
      const v = readPath(ctx, node.field);
      if (v === undefined || v === null) return false;
      return compare(v, node.op, node.value);
    }
    case 'match': {
      const v = readPath(ctx, node.field);
      if (v === undefined || v === null) return false;
      return node.re.test(String(v));
    }
    case 'in': {
      const v = readPath(ctx, node.field);
      if (v === undefined || v === null) return false;
      const hit = node.values.some((x) => (typeof v === 'number' && typeof x === 'number' ? v === x : String(v) === String(x)));
      return node.neg ? !hit : hit;
    }
    default:
      throw new Error('不认识的条件节点：' + node.type);
  }
}

/** 求值：返回 true/false；规则写错就抛错，由调用方记成「这条规则无法判定」。 */
export function evalRule(src, ctx) {
  return evalNode(parseRule(src), ctx);
}

/** 校验一批规则，返回每条的解析错误（空 = 全部合法）。 */
export function validateRules(rules) {
  const out = [];
  for (const r of rules || []) {
    if (!r || typeof r.when !== 'string' || !r.when.trim()) {
      out.push({ id: r?.id, name: r?.name, error: 'when 为空' });
      continue;
    }
    try {
      parseRule(r.when);
    } catch (e) {
      out.push({ id: r?.id, name: r?.name, error: e.message });
    }
  }
  return out;
}
