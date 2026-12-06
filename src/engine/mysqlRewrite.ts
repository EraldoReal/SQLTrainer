/**
 * Token-based rewrites for MySQL syntax that SQLite cannot express with plain
 * functions (INTERVAL, DIV, ALL/ANY, INSERT ... SET, multi-table UPDATE/DELETE).
 */

interface Node {
  kind: 'word' | 'ident' | 'string' | 'number' | 'punct' | 'group';
  text: string;
  /** Whitespace and comments preceding the node. */
  pre: string;
  children?: Node[];
  /** Whitespace before the closing parenthesis of a group. */
  post?: string;
}

const TOKEN =
  /(\s+|--[^\n]*|\/\*[\s\S]*?\*\/)|('(?:[^']|'')*')|(`[^`]*`|"(?:[^"]|"")*"|\[[^\]]*\])|(\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|([\p{L}_@$][\p{L}\p{N}_$]*)|(<=>|<=|>=|<>|!=|&&|\|\||[^\s])/uy;

function parse(sql: string): { nodes: Node[]; tail: string } {
  const root: Node = { kind: 'group', text: '', pre: '', children: [] };
  const stack: Node[] = [root];
  let pre = '';
  TOKEN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while (TOKEN.lastIndex < sql.length && (match = TOKEN.exec(sql))) {
    const [text, space, str, ident, num, word] = match;
    if (space) {
      pre += space;
      continue;
    }
    const top = stack[stack.length - 1];
    if (text === '(') {
      const group: Node = { kind: 'group', text: '', pre, children: [] };
      top.children!.push(group);
      stack.push(group);
    } else if (text === ')' && stack.length > 1) {
      stack.pop()!.post = pre;
    } else {
      const kind = str ? 'string' : ident ? 'ident' : num ? 'number' : word ? 'word' : 'punct';
      top.children!.push({ kind, text, pre });
    }
    pre = '';
  }
  return { nodes: root.children!, tail: pre };
}

function print(nodes: Node[]): string {
  return nodes
    .map((n) => n.pre + (n.kind === 'group' ? `(${print(n.children!)}${n.post ?? ''})` : n.text))
    .join('');
}

function text(nodes: Node[]): string {
  return print(nodes).trim();
}

function raw(value: string, pre = ' '): Node {
  return { kind: 'word', text: value, pre };
}

function isWord(node: Node | undefined, ...words: string[]): boolean {
  return node?.kind === 'word' && words.includes(node.text.toUpperCase());
}

const KEYWORDS = new Set(
  ('SELECT FROM WHERE AND OR NOT IN IS ON BY GROUP ORDER HAVING LIMIT AS SET VALUES UNION ALL ' +
    'DISTINCT WHEN THEN ELSE CASE END EXISTS BETWEEN LIKE JOIN LEFT RIGHT INNER OUTER CROSS ' +
    'UPDATE DELETE INSERT INTO REGEXP ANY SOME DIV MOD INTERVAL').split(' ')
);

/** Index where the operand ending at `end` begins. */
function operandStart(nodes: Node[], end: number): number {
  let start = end;
  const node = nodes[end];
  if (isWord(node, 'END')) {
    let depth = 0;
    for (let i = end; i >= 0; i--) {
      if (isWord(nodes[i], 'END')) depth++;
      if (isWord(nodes[i], 'CASE') && --depth === 0) return i;
    }
  }
  if (node.kind === 'group') {
    const name = nodes[end - 1];
    const isCall =
      name?.kind === 'word' &&
      (!KEYWORDS.has(name.text.toUpperCase()) || isWord(name, 'LEFT', 'RIGHT', 'MOD'));
    if (!isCall) return end;
    start = end - 1;
  }
  while (nodes[start - 1]?.text === '.' && start >= 2) start -= 2;
  return start;
}

/** Start of a chain `a * b / c` (for the given operators) ending at `end`. */
function chainStart(nodes: Node[], end: number, operators: string[]): number {
  let start = operandStart(nodes, end);
  while (start >= 2 && operators.includes(nodes[start - 1].text)) {
    start = operandStart(nodes, start - 2);
  }
  return start;
}

/** Index of the last node of the operand beginning at `start`. */
function operandEnd(nodes: Node[], start: number): number {
  let end = start;
  while (nodes[end]?.text === '-' || nodes[end]?.text === '+') end++;
  if (isWord(nodes[end], 'CASE')) {
    let depth = 0;
    for (let i = end; i < nodes.length; i++) {
      if (isWord(nodes[i], 'CASE')) depth++;
      if (isWord(nodes[i], 'END') && --depth === 0) return i;
    }
  }
  while (nodes[end + 1]?.text === '.') end += 2;
  if (nodes[end]?.kind === 'word' && nodes[end + 1]?.kind === 'group') end++;
  return Math.min(end, nodes.length - 1);
}

const UNITS = ['SECOND', 'MINUTE', 'HOUR', 'DAY', 'WEEK', 'MONTH', 'QUARTER', 'YEAR'];

function unitName(node: Node | undefined): string {
  const unit = node?.text.toUpperCase().replace(/^SQL_TSI_/, '') ?? '';
  if (!UNITS.includes(unit)) {
    throw new Error(`Nicht unterstützte Zeiteinheit / unsupported time unit: ${node?.text ?? '?'}`);
  }
  return unit;
}

function splitCommas(nodes: Node[]): Node[][] {
  const parts: Node[][] = [[]];
  for (const node of nodes) {
    if (node.text === ',') parts.push([]);
    else parts[parts.length - 1].push(node);
  }
  return parts;
}

function call(name: string, args: string, pre: string): Node[] {
  return [raw(name, pre), { kind: 'group', text: '', pre: '', children: [raw(args, '')] }];
}

function rewriteNodes(input: Node[]): Node[] {
  const nodes = input.map((n) =>
    n.kind === 'group' ? { ...n, children: rewriteNodes(n.children!) } : n
  );

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];
    const next = nodes[i + 1];

    if (node.text === '/') {
      // MySQL division always yields a decimal result
      nodes[i] = { ...node, text: '*1.0/' };
    } else if (node.text === '&&') {
      nodes[i] = { ...node, kind: 'word', text: 'AND' };
    } else if (node.text === '<=>') {
      nodes[i] = { ...node, kind: 'word', text: 'IS' };
    } else if (isWord(node, 'RLIKE')) {
      nodes[i] = { ...node, text: 'REGEXP' };
    } else if (isWord(node, 'MOD') && next && next.kind !== 'group' && i > 0) {
      nodes[i] = { ...node, kind: 'punct', text: '%' };
    } else if (isWord(node, 'DIV') && i > 0 && next) {
      const start = chainStart(nodes, i - 1, ['*', '/', '*1.0/', '%']);
      const end = operandEnd(nodes, i + 1);
      const left = text(nodes.slice(start, i));
      const right = text(nodes.slice(i + 1, end + 1));
      const replacement = call('CAST', `(${left}) *1.0/ (${right}) AS INTEGER`, nodes[start].pre);
      nodes.splice(start, end - start + 1, ...replacement);
      i = start + 1;
    } else if (isWord(node, 'SEPARATOR') && next) {
      // GROUP_CONCAT(x SEPARATOR ', ') -> GROUP_CONCAT(x, ', ')
      const distinct = isWord(nodes[0], 'DISTINCT');
      const separator = text(nodes.slice(i + 1));
      if (distinct) {
        throw new Error(
          'GROUP_CONCAT(DISTINCT … SEPARATOR …) wird nicht unterstützt / is not supported.'
        );
      }
      nodes.splice(i, nodes.length - i, { kind: 'punct', text: ',', pre: '' }, raw(separator));
      break;
    } else if (isWord(node, 'ROLLUP') && isWord(nodes[i - 1], 'WITH')) {
      throw new Error('WITH ROLLUP wird im Trainer nicht unterstützt / is not supported.');
    } else if (isWord(node, 'TIMESTAMPDIFF', 'TIMESTAMPADD') && next?.kind === 'group') {
      const [unit, ...rest] = splitCommas(next.children!);
      nodes[i + 1] = {
        ...next,
        children: [raw(`'${unitName(unit[0])}', ${rest.map(text).join(', ')}`, '')],
      };
    } else if (isWord(node, 'EXTRACT') && next?.kind === 'group') {
      const inner = next.children!;
      if (isWord(inner[1], 'FROM')) {
        nodes[i + 1] = {
          ...next,
          children: [raw(`'${unitName(inner[0])}', ${text(inner.slice(2))}`, '')],
        };
      }
    } else if (
      isWord(node, 'DATE_ADD', 'DATE_SUB', 'ADDDATE', 'SUBDATE') &&
      next?.kind === 'group'
    ) {
      const args = splitCommas(next.children!);
      if (args.length === 2) {
        const sign = isWord(node, 'DATE_SUB', 'SUBDATE') ? -1 : 1;
        const interval = args[1];
        const hasInterval = isWord(interval[0], 'INTERVAL');
        const amount = hasInterval ? text(interval.slice(1, -1)) : text(interval);
        const unit = hasInterval ? unitName(interval[interval.length - 1]) : 'DAY';
        nodes.splice(
          i,
          2,
          ...call('mysql_date_add', `${text(args[0])}, (${amount}) * ${sign}, '${unit}'`, node.pre)
        );
      }
    } else if (isWord(node, 'INTERVAL') && ['+', '-'].includes(nodes[i - 1]?.text) && i >= 2) {
      let unitAt = i + 2;
      while (unitAt < nodes.length && !UNITS.includes(nodes[unitAt].text.toUpperCase())) unitAt++;
      const unit = unitName(nodes[unitAt]);
      const start = operandStart(nodes, i - 2);
      const sign = nodes[i - 1].text === '-' ? -1 : 1;
      const args = `${text(nodes.slice(start, i - 1))}, (${text(nodes.slice(i + 1, unitAt))}) * ${sign}, '${unit}'`;
      nodes.splice(start, unitAt - start + 1, ...call('mysql_date_add', args, nodes[start].pre));
      i = start + 1;
    } else if (
      isWord(node, 'ALL', 'ANY', 'SOME') &&
      next?.kind === 'group' &&
      isWord(next.children![0], 'SELECT', 'WITH') &&
      ['=', '<', '>', '<=', '>=', '<>', '!='].includes(nodes[i - 1]?.text) &&
      i >= 2
    ) {
      const start = chainStart(nodes, i - 2, ['*', '/', '*1.0/', '%', '+', '-']);
      const left = text(nodes.slice(start, i - 1));
      const list = `(WITH __q(__v) AS (${text(next.children!)}) SELECT json_group_array(__v) FROM __q)`;
      const args = `${left}, '${nodes[i - 1].text}', ${list}, ${isWord(node, 'ALL') ? 1 : 0}`;
      nodes.splice(start, i + 2 - start, ...call('mysql_quantified', args, nodes[start].pre));
      i = start + 1;
    }
  }
  return nodes;
}

function hasAlias(item: Node[]): boolean {
  const last = item[item.length - 1];
  const before = item[item.length - 2];
  if (!before || !['word', 'ident', 'string'].includes(last.kind)) return false;
  if (isWord(before, 'AS')) return true;
  if (isWord(last, 'END', 'NULL', 'TRUE', 'FALSE')) return false;
  if (before.kind === 'punct') return false;
  return !(before.kind === 'word' && KEYWORDS.has(before.text.toUpperCase()));
}

/** Rewrites a SELECT list, keeping the column headers the user typed. */
function rewriteStatement(nodes: Node[]): Node[] {
  if (!isWord(nodes[0], 'SELECT')) return rewriteNodes(nodes);
  let from = 1;
  while (isWord(nodes[from], 'DISTINCT', 'ALL')) from++;
  let end = nodes.findIndex(
    (n, i) => i >= from && (isWord(n, 'FROM', 'WHERE', 'ORDER', 'LIMIT', 'UNION') || n.text === ';')
  );
  if (end === -1) end = nodes.length;

  const list: Node[] = [];
  splitCommas(nodes.slice(from, end)).forEach((item, index) => {
    if (index > 0) list.push({ kind: 'punct', text: ',', pre: '' });
    const rewritten = rewriteNodes(item);
    list.push(...rewritten);
    if (item.length > 0 && !hasAlias(item) && text(rewritten) !== text(item)) {
      list.push(raw('AS'), raw(`"${text(item).replace(/"/g, '""')}"`));
    }
  });
  return [...nodes.slice(0, from), ...list, ...rewriteNodes(nodes.slice(end))];
}

/** INSERT INTO t SET a = 1, b = 2 -> INSERT INTO t (a, b) VALUES (1, 2) */
function rewriteInsertSet(nodes: Node[]): Node[] {
  if (!isWord(nodes[0], 'INSERT', 'REPLACE')) return nodes;
  const set = nodes.findIndex((n) => isWord(n, 'SET'));
  if (set === -1 || nodes.slice(0, set).some((n) => n.kind === 'group' || isWord(n, 'VALUES', 'SELECT'))) {
    return nodes;
  }
  const body = nodes.slice(set + 1).filter((n) => n.text !== ';');
  const pairs = splitCommas(body).map((pair) => {
    const eq = pair.findIndex((n) => n.text === '=');
    return { column: text(pair.slice(0, eq)), value: text(pair.slice(eq + 1)) };
  });
  return [
    ...nodes.slice(0, set),
    raw(`(${pairs.map((p) => p.column).join(', ')}) VALUES (${pairs.map((p) => p.value).join(', ')})`),
  ];
}

/** UPDATE a JOIN b ON ... SET a.x = ... -> UPDATE a SET x = ... FROM b WHERE ... */
function rewriteUpdateJoin(nodes: Node[]): Node[] {
  if (!isWord(nodes[0], 'UPDATE')) return nodes;
  const set = nodes.findIndex((n) => isWord(n, 'SET'));
  const source = nodes.slice(1, set).filter((n) => !isWord(n, 'INNER'));
  if (set === -1 || !source.some((n) => isWord(n, 'JOIN') || n.text === ',')) return nodes;
  if (source.some((n) => isWord(n, 'LEFT', 'RIGHT', 'OUTER'))) {
    throw new Error('UPDATE mit LEFT/RIGHT JOIN wird nicht unterstützt / is not supported.');
  }

  const tables: { table: string; alias: string }[] = [];
  const conditions: string[] = [];
  let segment: Node[] = [];
  const flush = () => {
    if (segment.length === 0) return;
    const on = segment.findIndex((n) => isWord(n, 'ON', 'USING'));
    const ref = (on === -1 ? segment : segment.slice(0, on)).filter((n) => !isWord(n, 'AS'));
    const table = text(ref.slice(0, 1));
    const alias = ref.length > 1 ? text(ref.slice(-1)) : table;
    if (on !== -1) {
      if (isWord(segment[on], 'USING')) {
        const previous = tables[tables.length - 1].alias;
        for (const column of splitCommas(segment[on + 1].children!).map(text)) {
          conditions.push(`${previous}.${column} = ${alias}.${column}`);
        }
      } else {
        conditions.push(`(${text(segment.slice(on + 1))})`);
      }
    }
    tables.push({ table, alias });
    segment = [];
  };
  for (const node of source) {
    if (isWord(node, 'JOIN') || node.text === ',') flush();
    else segment.push(node);
  }
  flush();

  const rest = nodes.slice(set + 1).filter((n) => n.text !== ';');
  const where = rest.findIndex((n) => isWord(n, 'WHERE'));
  const assignments = splitCommas(where === -1 ? rest : rest.slice(0, where));
  const targets = new Set<string>();
  const cleaned = assignments.map((assignment) => {
    if (assignment[1]?.text === '.') {
      targets.add(text(assignment.slice(0, 1)).replace(/`/g, ''));
      return text(assignment.slice(2));
    }
    return text(assignment);
  });
  if (targets.size > 1) {
    throw new Error('UPDATE kann nur eine Tabelle ändern / can only change one table at a time.');
  }
  const targetName = Array.from(targets)[0];
  const target =
    tables.find((t) => t.alias.replace(/`/g, '') === targetName) ?? tables[0];
  const others = tables.filter((t) => t !== target);
  if (where !== -1) conditions.push(`(${text(rest.slice(where + 1))})`);

  const ref = (t: { table: string; alias: string }) =>
    t.alias === t.table ? t.table : `${t.table} AS ${t.alias}`;
  return [
    raw(
      `UPDATE ${ref(target)} SET ${cleaned.join(', ')} FROM ${others.map(ref).join(', ')}` +
        (conditions.length ? ` WHERE ${conditions.join(' AND ')}` : ''),
      nodes[0].pre
    ),
  ];
}

/** DELETE a FROM t a JOIN ... -> DELETE FROM t WHERE rowid IN (SELECT a.rowid FROM ...) */
function rewriteDeleteJoin(nodes: Node[]): Node[] {
  if (!isWord(nodes[0], 'DELETE') || isWord(nodes[1], 'FROM')) return nodes;
  const from = nodes.findIndex((n) => isWord(n, 'FROM'));
  if (from === -1) return nodes;
  if (from !== 2) {
    throw new Error('DELETE kann nur aus einer Tabelle löschen / can only delete from one table.');
  }
  const alias = nodes[1].text;
  const bare = (value: string) => value.replace(/`/g, '').toLowerCase();
  const source = nodes.slice(from + 1).filter((n) => n.text !== ';');
  let table: string | null = null;
  for (let i = 0; i < source.length; i++) {
    if (i !== 0 && !isWord(source[i - 1], 'JOIN') && source[i - 1].text !== ',') continue;
    const aliasAt = isWord(source[i + 1], 'AS') ? i + 2 : i + 1;
    const candidate = source[aliasAt];
    const hasOwnAlias =
      candidate &&
      (candidate.kind === 'ident' ||
        (candidate.kind === 'word' && !KEYWORDS.has(candidate.text.toUpperCase())));
    if (bare(hasOwnAlias ? candidate.text : source[i].text) === bare(alias)) {
      table = source[i].text;
    }
  }
  if (!table) throw new Error(`Unbekannte Tabelle / unknown table: ${alias}`);
  return [
    raw(
      `DELETE FROM ${table} WHERE rowid IN (SELECT ${alias}.rowid FROM ${text(source)})`,
      nodes[0].pre
    ),
  ];
}

const NEEDS_REWRITE =
  /\/|&&|<=>|\b(?:INTERVAL|DIV|MOD|RLIKE|ALL|ANY|SOME|SEPARATOR|ROLLUP|TIMESTAMPDIFF|TIMESTAMPADD|EXTRACT|DATE_ADD|DATE_SUB|ADDDATE|SUBDATE)\b|^\s*(?:INSERT|REPLACE|UPDATE|DELETE)\b/i;

/** Rewrites one MySQL statement (without leading comments) into SQLite syntax. */
export function rewriteMySqlSyntax(sql: string): string {
  if (!NEEDS_REWRITE.test(sql)) return sql;
  // Plain INSERT ... VALUES lists of dumps can be huge and need no rewriting
  if (sql.length > 20000 && /^\s*(?:INSERT|REPLACE)\b[^']*\bVALUES\b/i.test(sql)) return sql;
  const { nodes, tail } = parse(sql);
  const restructured = rewriteDeleteJoin(rewriteUpdateJoin(rewriteInsertSet(nodes)));
  return print(rewriteStatement(restructured)) + tail;
}
