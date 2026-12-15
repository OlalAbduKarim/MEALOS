import { DatasetColumnSchema } from '../types';

export type FormulaScalar = number | string | boolean | null;

export interface FormulaEvalResult {
  value: FormulaScalar;
  error?: string;
}

type Token =
  | { type: 'number'; value: number }
  | { type: 'string'; value: string }
  | { type: 'boolean'; value: boolean }
  | { type: 'colref'; name: string }
  | { type: 'ident'; name: string }
  | { type: 'op'; value: string }
  | { type: 'paren'; value: '(' | ')' }
  | { type: 'comma' };

function tokenizeFormula(expr: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const s = expr.trim().replace(/^=+/, '');

  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }

    // Column reference: {Column Name} or [Column Name]
    if (ch === '{' || ch === '[') {
      const closer = ch === '{' ? '}' : ']';
      const end = s.indexOf(closer, i + 1);
      if (end === -1) {
        throw new Error(`Unclosed column reference starting with ${ch}`);
      }
      const name = s.slice(i + 1, end).trim();
      if (!name) throw new Error('Empty column reference');
      tokens.push({ type: 'colref', name });
      i = end + 1;
      continue;
    }

    // Quoted string literal
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let str = '';
      i++;
      while (i < s.length && s[i] !== quote) {
        if (s[i] === '\\' && i + 1 < s.length) {
          str += s[i + 1];
          i += 2;
        } else {
          str += s[i];
          i++;
        }
      }
      if (i >= s.length) throw new Error('Unclosed string literal');
      i++; // consume closing quote
      tokens.push({ type: 'string', value: str });
      continue;
    }

    // Number literal
    if (/[0-9]/.test(ch) || (ch === '.' && i + 1 < s.length && /[0-9]/.test(s[i + 1]))) {
      let numStr = '';
      while (i < s.length && /[0-9.]/.test(s[i])) {
        numStr += s[i];
        i++;
      }
      const num = Number(numStr);
      if (!Number.isFinite(num)) throw new Error(`Invalid number "${numStr}"`);
      tokens.push({ type: 'number', value: num });
      continue;
    }

    // Multi-char operators
    const two = s.slice(i, i + 2);
    if (two === '>=' || two === '<=' || two === '!=' || two === '<>' || two === '==') {
      tokens.push({ type: 'op', value: two === '<>' ? '!=' : two === '==' ? '=' : two });
      i += 2;
      continue;
    }

    if ('+-*/%^><='.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i++;
      continue;
    }

    if (ch === '(' || ch === ')') {
      tokens.push({ type: 'paren', value: ch });
      i++;
      continue;
    }

    if (ch === ',') {
      tokens.push({ type: 'comma' });
      i++;
      continue;
    }

    // Function or bare identifier
    if (/[A-Za-z_]/.test(ch)) {
      let ident = '';
      while (i < s.length && /[A-Za-z0-9_.]/.test(s[i])) {
        ident += s[i];
        i++;
      }
      const upper = ident.toUpperCase();
      if (upper === 'TRUE') tokens.push({ type: 'boolean', value: true });
      else if (upper === 'FALSE') tokens.push({ type: 'boolean', value: false });
      else if (upper === 'NULL') tokens.push({ type: 'string', value: '' });
      else tokens.push({ type: 'ident', name: ident });
      continue;
    }

    throw new Error(`Unexpected character "${ch}" in formula`);
  }

  return tokens;
}

function toNumber(v: FormulaScalar): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'na' || lower === 'n/a' || lower === 'null' || lower === 'none' || lower === '-') {
    return null;
  }
  const n = Number(s.replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
}

function toBoolean(v: FormulaScalar): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return v !== 0 && Number.isFinite(v);
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    return s !== '' && s !== 'false' && s !== '0' && s !== 'no';
  }
  return false;
}

function isBlank(v: FormulaScalar): boolean {
  return v === null || v === undefined || (typeof v === 'string' && v.trim() === '');
}

function compareScalars(a: FormulaScalar, op: string, b: FormulaScalar): boolean {
  if (op === '=' || op === '!=') {
    const na = toNumber(a);
    const nb = toNumber(b);
    const eq =
      na !== null && nb !== null
        ? na === nb
        : String(a ?? '').trim().toLowerCase() === String(b ?? '').trim().toLowerCase();
    return op === '=' ? eq : !eq;
  }
  const na = toNumber(a);
  const nb = toNumber(b);
  if (na === null || nb === null) return false;
  switch (op) {
    case '>':
      return na > nb;
    case '>=':
      return na >= nb;
    case '<':
      return na < nb;
    case '<=':
      return na <= nb;
    default:
      return false;
  }
}

function callFormulaFunction(name: string, args: FormulaScalar[]): FormulaScalar {
  const fn = name.toUpperCase();
  const nums = args.map(toNumber).filter((n): n is number => n !== null);

  switch (fn) {
    case 'SUM':
      return nums.reduce((acc, x) => acc + x, 0);
    case 'AVG':
    case 'AVERAGE':
      return nums.length > 0 ? nums.reduce((acc, x) => acc + x, 0) / nums.length : null;
    case 'MIN':
      return nums.length > 0 ? Math.min(...nums) : null;
    case 'MAX':
      return nums.length > 0 ? Math.max(...nums) : null;
    case 'COUNT':
      return nums.length;
    case 'COUNTA':
      return args.filter((a) => !isBlank(a)).length;
    case 'ABS': {
      const n = toNumber(args[0] ?? null);
      return n !== null ? Math.abs(n) : null;
    }
    case 'ROUND': {
      const n = toNumber(args[0] ?? null);
      const decimals = toNumber(args[1] ?? 0) ?? 0;
      if (n === null) return null;
      const factor = Math.pow(10, Math.max(0, Math.min(8, Math.trunc(decimals))));
      return Math.round(n * factor) / factor;
    }
    case 'SQRT': {
      const n = toNumber(args[0] ?? null);
      if (n === null || n < 0) return null;
      return Math.sqrt(n);
    }
    case 'POW':
    case 'POWER': {
      const a = toNumber(args[0] ?? null);
      const b = toNumber(args[1] ?? null);
      if (a === null || b === null) return null;
      return Math.pow(a, b);
    }
    case 'PCT':
    case 'PERCENT': {
      const num = toNumber(args[0] ?? null);
      const den = toNumber(args[1] ?? null);
      if (num === null || den === null || den === 0) return null;
      return (num / den) * 100;
    }
    case 'IF': {
      const cond = toBoolean(args[0] ?? null);
      return cond ? (args[1] ?? null) : (args[2] ?? null);
    }
    case 'AND':
      return args.every(toBoolean);
    case 'OR':
      return args.some(toBoolean);
    case 'NOT':
      return !toBoolean(args[0] ?? null);
    case 'ISBLANK':
      return isBlank(args[0] ?? null);
    case 'COALESCE':
    case 'IFBLANK': {
      for (const a of args) {
        if (!isBlank(a)) return a;
      }
      return null;
    }
    case 'CONCAT':
      return args.map((a) => (a === null || a === undefined ? '' : String(a))).join('');
    case 'LEN':
      return args[0] === null || args[0] === undefined ? 0 : String(args[0]).length;
    default:
      throw new Error(`Unknown function "${name}"`);
  }
}

export function evaluateFormulaExpression(
  expression: string,
  resolveColumn: (colName: string) => FormulaScalar
): FormulaEvalResult {
  const trimmed = (expression || '').trim();
  if (!trimmed) return { value: null };

  try {
    const tokens = tokenizeFormula(trimmed);
    if (tokens.length === 0) return { value: null };

    let pos = 0;
    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    const parseComparison = (): FormulaScalar => {
      let left = parseAddSub();
      while (peek()?.type === 'op' && ['=', '!=', '>', '>=', '<', '<='].includes((peek() as any).value)) {
        const op = (consume() as { type: 'op'; value: string }).value;
        const right = parseAddSub();
        left = compareScalars(left, op, right);
      }
      return left;
    };

    const parseAddSub = (): FormulaScalar => {
      let left = parseMulDiv();
      while (peek()?.type === 'op' && ((peek() as any).value === '+' || (peek() as any).value === '-')) {
        const op = (consume() as { type: 'op'; value: string }).value;
        const right = parseMulDiv();
        if (op === '+' && (typeof left === 'string' || typeof right === 'string') && (toNumber(left) === null || toNumber(right) === null)) {
          left = `${left ?? ''}${right ?? ''}`;
        } else {
          const nl = toNumber(left);
          const nr = toNumber(right);
          if (nl === null && nr === null) left = null;
          else {
            const a = nl ?? 0;
            const b = nr ?? 0;
            left = op === '+' ? a + b : a - b;
          }
        }
      }
      return left;
    };

    const parseMulDiv = (): FormulaScalar => {
      let left = parsePower();
      while (peek()?.type === 'op' && ['*', '/', '%'].includes((peek() as any).value)) {
        const op = (consume() as { type: 'op'; value: string }).value;
        const right = parsePower();
        const nl = toNumber(left);
        const nr = toNumber(right);
        if (nl === null || nr === null) {
          left = null;
        } else if (op === '*') {
          left = nl * nr;
        } else if (op === '/') {
          if (nr === 0) throw new Error('#DIV/0!');
          left = nl / nr;
        } else {
          if (nr === 0) throw new Error('#DIV/0!');
          left = nl % nr;
        }
      }
      return left;
    };

    const parsePower = (): FormulaScalar => {
      const base = parseUnary();
      if (peek()?.type === 'op' && (peek() as any).value === '^') {
        consume();
        const exp = parsePower();
        const nb = toNumber(base);
        const ne = toNumber(exp);
        if (nb === null || ne === null) return null;
        return Math.pow(nb, ne);
      }
      return base;
    };

    const parseUnary = (): FormulaScalar => {
      if (peek()?.type === 'op' && ((peek() as any).value === '-' || (peek() as any).value === '+')) {
        const op = (consume() as { type: 'op'; value: string }).value;
        const val = parseUnary();
        const n = toNumber(val);
        if (n === null) return null;
        return op === '-' ? -n : n;
      }
      return parsePrimary();
    };

    const resolveChecked = (colName: string): FormulaScalar => {
      const val = resolveColumn(colName);
      if (typeof val === 'string' && (val === '#CIRC!' || val === '#DIV/0!' || val.startsWith('#ERR'))) {
        throw new Error(val);
      }
      return val;
    };

    const parsePrimary = (): FormulaScalar => {
      const tok = peek();
      if (!tok) throw new Error('Unexpected end of formula');

      if (tok.type === 'number' || tok.type === 'string' || tok.type === 'boolean') {
        consume();
        return tok.value;
      }

      if (tok.type === 'colref') {
        consume();
        return resolveChecked(tok.name);
      }

      if (tok.type === 'ident') {
        consume();
        if (peek()?.type === 'paren' && (peek() as any).value === '(') {
          consume(); // '('
          const args: FormulaScalar[] = [];
          if (!(peek()?.type === 'paren' && (peek() as any).value === ')')) {
            args.push(parseComparison());
            while (peek()?.type === 'comma') {
              consume();
              args.push(parseComparison());
            }
          }
          if (!(peek()?.type === 'paren' && (peek() as any).value === ')')) {
            throw new Error(`Missing closing ")" for ${tok.name}()`);
          }
          consume(); // ')'
          return callFormulaFunction(tok.name, args);
        }
        // Bare identifier treated as column reference if not followed by '('
        return resolveChecked(tok.name);
      }

      if (tok.type === 'paren' && tok.value === '(') {
        consume();
        const val = parseComparison();
        if (!(peek()?.type === 'paren' && (peek() as any).value === ')')) {
          throw new Error('Missing closing ")"');
        }
        consume();
        return val;
      }

      throw new Error('Invalid expression syntax');
    };

    const value = parseComparison();
    if (pos < tokens.length) {
      throw new Error('Unexpected trailing tokens in formula');
    }
    return { value: typeof value === 'number' && !Number.isFinite(value) ? null : value };
  } catch (err: any) {
    return { value: null, error: err?.message || '#ERR' };
  }
}

export function resolveRowWithFormulas(
  rowData: Record<string, any>,
  schema: DatasetColumnSchema[]
): Record<string, any> {
  const result: Record<string, any> = { ...(rowData || {}) };
  const formulaCols = schema.filter((c) => c.type === 'formula' && c.formulaExpression);
  if (formulaCols.length === 0) return result;

  // Map normalized label/key lookup for forgiving {Column Name} matching
  const lookupKey = (name: string): string | undefined => {
    const target = name.trim().toLowerCase();
    const match = schema.find(
      (c) => c.key.trim().toLowerCase() === target || c.label.trim().toLowerCase() === target
    );
    return match?.key;
  };

  const cache = new Map<string, FormulaScalar>();
  const visiting = new Set<string>();

  const evalCol = (colKey: string): FormulaScalar => {
    if (cache.has(colKey)) return cache.get(colKey) ?? null;

    const colDef = schema.find((c) => c.key === colKey);
    if (!colDef || colDef.type !== 'formula' || !colDef.formulaExpression) {
      const raw = result[colKey];
      return raw === undefined ? null : raw;
    }

    if (visiting.has(colKey)) {
      return '#CIRC!';
    }

    visiting.add(colKey);
    const evalRes = evaluateFormulaExpression(colDef.formulaExpression, (refName) => {
      const targetKey = lookupKey(refName) ?? refName;
      if (targetKey === colKey) return '#CIRC!';
      return evalCol(targetKey);
    });
    visiting.delete(colKey);

    const out = evalRes.error ? evalRes.error : evalRes.value;
    cache.set(colKey, out);
    return out;
  };

  for (const col of formulaCols) {
    const val = evalCol(col.key);
    result[col.key] = val === null || val === undefined ? '' : val;
  }

  return result;
}
