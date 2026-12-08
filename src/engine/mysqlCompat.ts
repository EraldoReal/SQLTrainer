import type { Database, SqlValue } from 'sql.js';
import { registerExtendedMySqlFunctions } from './mysqlFunctions';
import { rewriteMySqlSyntax } from './mysqlRewrite';

export type PreprocessedQuery =
  | { type: 'sql'; sql: string }
  | { type: 'describe'; table: string }
  | { type: 'skip' }
  | { type: 'alter'; table: string; body: string };

/**
 * Splits a SQL script into individual statements, respecting single-quoted,
 * double-quoted, and backtick-quoted strings as well as `--` and `/* ... *\/` comments.
 */
export function splitSqlStatements(sql: string, backslashEscapes = true): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktick = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      current += ch;
      if (ch === '\n') {
        inLineComment = false;
      }
      continue;
    }

    if (inBlockComment) {
      current += ch;
      if (ch === '*' && next === '/') {
        current += next;
        i++;
        inBlockComment = false;
      }
      continue;
    }

    if (inSingleQuote) {
      current += ch;
      if (ch === "'" && next === "'") {
        current += next;
        i++;
      } else if (backslashEscapes && ch === '\\' && next !== undefined) {
        current += next;
        i++;
      } else if (ch === "'") {
        inSingleQuote = false;
      }
      continue;
    }

    if (inDoubleQuote) {
      current += ch;
      if (ch === '"' && next === '"') {
        current += next;
        i++;
      } else if (backslashEscapes && ch === '\\' && next !== undefined) {
        current += next;
        i++;
      } else if (ch === '"') {
        inDoubleQuote = false;
      }
      continue;
    }

    if (inBacktick) {
      current += ch;
      if (ch === '`') {
        inBacktick = false;
      }
      continue;
    }

    if (ch === '-' && next === '-') {
      inLineComment = true;
      current += ch + next;
      i++;
      continue;
    }

    if (backslashEscapes && ch === '#') {
      // MySQL line comment; rewritten so SQLite understands it
      inLineComment = true;
      current += '--';
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      current += ch + next;
      i++;
      continue;
    }

    if (ch === "'") {
      inSingleQuote = true;
      current += ch;
      continue;
    }

    if (ch === '"') {
      inDoubleQuote = true;
      current += ch;
      continue;
    }

    if (ch === '`') {
      inBacktick = true;
      current += ch;
      continue;
    }

    if (ch === ';') {
      if (isOpenTriggerBody(current)) {
        current += ch;
        continue;
      }
      const trimmed = current.trim();
      if (trimmed && !isCommentOnly(trimmed)) {
        statements.push(trimmed);
      }
      current = '';
      continue;
    }

    current += ch;
  }

  const trimmed = current.trim();
  if (trimmed && !isCommentOnly(trimmed)) {
    statements.push(trimmed);
  }

  return statements;
}

/**
 * True while a CREATE TRIGGER statement still has an unclosed BEGIN ... END body,
 * so inner semicolons must not split the statement.
 */
function isOpenTriggerBody(current: string): boolean {
  // Cheap pre-check: dumps contain statements of several megabytes
  if (!/^CREATE\s+(?:TEMP(?:ORARY)?\s+)?TRIGGER\b/i.test(stripLeadingComments(current))) {
    return false;
  }
  const text = current
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:''|[^'])*'/g, "''");
  const begins = (text.match(/\bBEGIN\b/gi) ?? []).length;
  if (begins === 0) return false;
  const opens = begins + (text.match(/\bCASE\b/gi) ?? []).length;
  const ends = (text.match(/\bEND\b/gi) ?? []).length;
  return ends < opens;
}

function isCommentOnly(sql: string): boolean {
  const withoutBlock = sql.replace(/\/\*[\s\S]*?\*\//g, '');
  const withoutLine = withoutBlock.replace(/--[^\n]*/g, '');
  return withoutLine.trim().length === 0;
}

function stripLeadingComments(sql: string): string {
  let rest = sql.trimStart();
  while (true) {
    if (rest.startsWith('--')) {
      const newlineIdx = rest.indexOf('\n');
      rest = newlineIdx === -1 ? '' : rest.slice(newlineIdx + 1).trimStart();
    } else if (rest.startsWith('/*')) {
      const endIdx = rest.indexOf('*/');
      rest = endIdx === -1 ? '' : rest.slice(endIdx + 2).trimStart();
    } else {
      break;
    }
  }
  return rest;
}

/**
 * Replaces string literals and comments with placeholders so DDL regexes
 * never mutate literal text or comments.
 */
export function maskLiteralsAndComments(sql: string): {
  masked: string;
  restore: (text: string) => string;
} {
  const tokens: string[] = [];
  const pattern =
    /('(?:''|[^'])*'|"(?:""|[^"])*"|--[^\n]*|\/\*[\s\S]*?\*\/)/g;
  const masked = sql.replace(pattern, (match) => {
    const id = `__SQL_TOKEN_${tokens.length}__`;
    tokens.push(match);
    return id;
  });

  return {
    masked,
    restore: (text: string) =>
      text.replace(/__SQL_TOKEN_(\d+)__/g, (_, idx) => tokens[Number(idx)] ?? ''),
  };
}

export function translateMySqlDdl(sql: string): string {
  const { masked, restore } = maskLiteralsAndComments(sql);

  let out = masked;

  out = normalizeCreateTable(out);

  out = out.replace(/\bAUTO_INCREMENT\s*=\s*\d+\b/gi, '');
  out = out.replace(/\bDEFAULT\s+CHARSET\s*=\s*[\w-]+\b/gi, '');
  out = out.replace(/\bCHARSET\s*=\s*[\w-]+\b/gi, '');
  out = out.replace(/\bCOLLATE\s*=\s*[\w-]+\b/gi, '');
  out = out.replace(/\bENGINE\s*=\s*\w+\b/gi, '');
  out = out.replace(/\bUNSIGNED\b|\bZEROFILL\b/gi, '');
  out = out.replace(/\b(?:CHARACTER\s+SET|CHARSET)\s+\w+/gi, '');
  out = out.replace(/\bCOLLATE\s+(?!(?:NOCASE|BINARY|RTRIM)\b)\w+/gi, '');
  out = out.replace(/\bCOMMENT\s+__SQL_TOKEN_\d+__/gi, '');
  out = out.replace(/\bON\s+UPDATE\s+(?:CURRENT_TIMESTAMP|NOW)(?:\s*\(\s*\d*\s*\))?/gi, '');
  out = out.replace(/\b(?:ENUM|SET)\s*\(\s*__SQL_TOKEN_\d+__(?:\s*,\s*__SQL_TOKEN_\d+__)*\s*\)/gi, 'TEXT');

  // Remaining AUTO_INCREMENT (e.g. in composite keys) has no SQLite equivalent
  out = out.replace(/\s*\bAUTO_?INCREMENT\b(?<!KEY\s+AUTOINCREMENT)/gi, '');

  // Column data types (only in type position, never for column names such as `date`)
  const NON_TYPE_PRECEDERS =
    /\b(?:ADD|COLUMN|TO|ON|DROP|TABLE|EXISTS|SELECT|FROM|WHERE|AND|OR|BY|INDEX|KEY|JOIN|UPDATE|SET)\s+$/i;
  const replaceTypes = (input: string, pattern: RegExp, replacement: string): string =>
    input.replace(pattern, (match: string, ...rest: unknown[]) => {
      const offset = rest[rest.length - 2] as number;
      const before = input.slice(0, offset);
      const inTypePosition = /[\w`"\]]\s+$/.test(before) && !NON_TYPE_PRECEDERS.test(before);
      return inTypePosition ? replacement : match;
    });

  out = replaceTypes(out, /\b(?:N?VARCHAR|CHAR)\s*\(\s*\d+\s*\)/gi, 'TEXT');
  out = replaceTypes(out, /\b(?:LONGTEXT|MEDIUMTEXT|TINYTEXT)\b/gi, 'TEXT');
  out = replaceTypes(out, /\b(?:BIGINT|MEDIUMINT|SMALLINT|TINYINT|INT)\s*\(\s*\d+\s*\)/gi, 'INTEGER');
  out = replaceTypes(out, /\b(?:BIGINT|MEDIUMINT|SMALLINT|TINYINT|INT)\b/gi, 'INTEGER');
  out = replaceTypes(out, /\b(?:BOOLEAN|BOOL)\b/gi, 'INTEGER');
  out = replaceTypes(out, /\b(?:DECIMAL|NUMERIC)\s*\(\s*\d+(?:\s*,\s*\d+)?\s*\)/gi, 'REAL');
  out = replaceTypes(out, /\b(?:DECIMAL|NUMERIC|DOUBLE|FLOAT)\b/gi, 'REAL');
  out = replaceTypes(out, /\b(?:DATETIME|TIMESTAMP|DATE)\b/gi, 'TEXT');

  out = ignoreCaseInTextColumns(out);

  // Clean up extra spaces introduced by stripped clauses
  out = out.replace(/[ \t]{2,}/g, ' ').replace(/\s+;/g, ';').trim();

  return restore(out);
}

const INT_TYPE = String.raw`(?:BIGINT|INTEGER|INT|SMALLINT|TINYINT|MEDIUMINT)(?:\s*\(\s*\d+\s*\))?(?:\s+UNSIGNED)?(?:\s+ZEROFILL)?`;

/** Index of the parenthesis closing the one at `open`, or -1. Expects masked SQL. */
export function findClosingParen(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Splits on commas that are not nested in parentheses. Expects masked SQL. */
export function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let last = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(last, i));
      last = i + 1;
    }
  }
  parts.push(text.slice(last));
  return parts;
}

export function bareName(identifier: string): string {
  return identifier.replace(/[`"]/g, '').trim().toLowerCase();
}

/** Removes MySQL-only index syntax from a column list: prefix lengths, ASC/DESC. */
function cleanKeyColumns(columns: string): string {
  return columns.replace(/\(\s*\d+\s*\)/g, '').replace(/\s+(?:ASC|DESC)\b/gi, '');
}

/**
 * Rewrites the body of a CREATE TABLE statement: drops index definitions and table
 * options and maps AUTO_INCREMENT keys onto SQLite's INTEGER PRIMARY KEY.
 */
function normalizeCreateTable(masked: string): string {
  const head = masked.match(
    /^(?:\s|__SQL_TOKEN_\d+__)*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\b[^(]*\(/i
  );
  if (!head || /\bAS\s*(?:\(\s*)?$|\bAS\s+SELECT\b/i.test(head[0])) return masked;
  const open = head[0].length - 1;
  const close = findClosingParen(masked, open);
  if (close === -1) return masked;

  const items: string[] = [];
  for (const raw of splitTopLevel(masked.slice(open + 1, close))) {
    const comments = raw.match(/^(?:\s|__SQL_TOKEN_\d+__(?=\s))*/)?.[0] ?? '';
    const item = raw.slice(comments.length);
    const isIndex =
      /^(?:(?:FULLTEXT|SPATIAL)(?:\s+(?:KEY|INDEX))?|KEY|INDEX)\b[^(]*\(/i.test(item) &&
      // A column may be called "key" or "index" and is then followed by its type
      !/^(?:KEY|INDEX)\s+(?:N?VARCHAR|CHAR|INT|INTEGER|DECIMAL|NUMERIC|ENUM)\s*\(/i.test(item);
    if (isIndex) continue;
    const unique = item.match(
      /^(?:CONSTRAINT(?:\s+([`"]?\w+[`"]?))?\s+)?UNIQUE(?:\s+(?:KEY|INDEX))?(?:\s+([`"]?\w+[`"]?))?\s*(\([\s\S]*\))/i
    );
    if (unique) {
      const label = unique[2] ?? unique[1];
      const prefix = label ? `CONSTRAINT ${label} ` : '';
      items.push(`${comments}${prefix}UNIQUE ${cleanKeyColumns(unique[3])}`);
      continue;
    }
    if (/^(?:CONSTRAINT(?:\s+[`"]?\w+[`"]?)?\s+)?PRIMARY\s+KEY\s*\(/i.test(item)) {
      items.push(comments + cleanKeyColumns(item).replace(/\s+USING\s+\w+/i, ''));
      continue;
    }
    items.push(raw);
  }

  const inlinePk = new RegExp(
    String.raw`\b${INT_TYPE}(\s+NOT\s+NULL)?\s+(?:AUTO_INCREMENT\s+PRIMARY\s+KEY|PRIMARY\s+KEY\s+AUTO_INCREMENT)\b`,
    'i'
  );
  const autoColumn = new RegExp(
    String.raw`([\`"]?\w+[\`"]?)\s+${INT_TYPE}(\s+NOT\s+NULL)?(?:\s+DEFAULT\s+NULL)?\s+AUTO_INCREMENT\b`,
    'i'
  );
  for (let i = 0; i < items.length; i++) {
    items[i] = items[i].replace(
      inlinePk,
      (_, notNull?: string) => `INTEGER PRIMARY KEY AUTOINCREMENT${notNull ?? ''}`
    );
  }

  const autoIndex = items.findIndex((item) => autoColumn.test(item));
  if (autoIndex !== -1) {
    const column = bareName(items[autoIndex].match(autoColumn)![1]);
    const pkIndex = items.findIndex((item) => {
      const pk = item.match(/PRIMARY\s+KEY\s*\(([^)]*)\)/i);
      return pk !== null && bareName(pk[1]) === column;
    });
    if (pkIndex !== -1) {
      items[autoIndex] = items[autoIndex].replace(
        autoColumn,
        (_, name: string, notNull?: string) =>
          `${name} INTEGER PRIMARY KEY AUTOINCREMENT${notNull ?? ''}`
      );
      items.splice(pkIndex, 1);
    }
  }

  // Everything after the closing parenthesis is MySQL table options (ENGINE=..., CHARSET=...)
  const tail = masked.slice(close + 1);
  const keep = tail.match(/\b(?:WITHOUT\s+ROWID|STRICT)\b/i)?.[0];
  const suffix = `${keep ? ` ${keep}` : ''}${/;\s*$/.test(tail) ? ';' : ''}`;
  return `${masked.slice(0, open + 1)}${items.join(',')}\n)${suffix}`;
}

/** MySQL compares text case-insensitively by default; SQLite needs it per column. */
function ignoreCaseInTextColumns(masked: string): string {
  const column = /^((?:\s|__SQL_TOKEN_\d+__)*(?:[`"]\w[^`"]*[`"]|__SQL_TOKEN_\d+__|[\p{L}\p{N}_]+)\s+TEXT\b(?:\s+(?:NOT\s+NULL|NULL|DEFAULT\s+(?:__SQL_TOKEN_\d+__|[\w.+-]+(?:\(\))?))(?![\w]))*)(?![\s\S]*\bCOLLATE\b)/iu;
  const apply = (item: string) => item.replace(column, '$1 COLLATE NOCASE');

  const create = masked.match(/^(?:\s|__SQL_TOKEN_\d+__)*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\b[^(]*\(/i);
  if (create) {
    const open = create[0].length - 1;
    const close = findClosingParen(masked, open);
    if (close === -1) return masked;
    const items = splitTopLevel(masked.slice(open + 1, close)).map(apply);
    return masked.slice(0, open + 1) + items.join(',') + masked.slice(close);
  }
  return masked.replace(
    /(\bADD\s+(?:COLUMN\s+)?)([\s\S]+)$/i,
    (_, add: string, definition: string) => add + apply(definition)
  );
}

/** Converts MySQL backslash escapes inside string literals into SQLite syntax. */
function convertStringEscapes(sql: string): string {
  if (!sql.includes('\\')) return sql;
  return sql.replace(
    /--[^\n]*|\/\*[\s\S]*?\*\/|`[^`]*`|'(?:[^'\\]|\\[\s\S]|'')*'|"(?:[^"\\]|\\[\s\S]|"")*"/g,
    (token) => {
      const quote = token[0];
      if ((quote !== "'" && quote !== '"') || !token.includes('\\')) return token;
      return token.replace(/\\([\s\S])/g, (match, ch: string) => {
        if (ch === quote) return quote + quote;
        if (ch === 'n') return '\n';
        if (ch === 'r') return '\r';
        if (ch === 't') return '\t';
        if (ch === '0' || ch === 'Z') return '';
        if (ch === '%' || ch === '_') return match;
        return ch;
      });
    }
  );
}

/** Appends keys added via ALTER TABLE (phpMyAdmin dumps) to the matching CREATE TABLE. */
function mergeAlterKeys(statements: string[]): string[] {
  const result: (string | null)[] = [...statements];
  const creates = new Map<string, number>();

  statements.forEach((stmt, index) => {
    const body = stripLeadingComments(stmt);
    const create = body.match(/^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"]?\w+[`"]?)\s*\(/i);
    if (create) {
      creates.set(bareName(create[1]), index);
      return;
    }
    const alter = body.match(/^ALTER\s+TABLE\s+([`"]?\w+[`"]?)\s+((?:ADD|MODIFY)\b[\s\S]+)$/i);
    if (!alter) return;
    const target = creates.get(bareName(alter[1]));
    if (target === undefined) return;
    const { masked, restore } = maskLiteralsAndComments(alter[2]);
    const clauses = splitTopLevel(masked).map((c) => c.trim());
    const mergeable = clauses.every(
      (c) =>
        /^ADD\s+(?:PRIMARY\s+KEY|UNIQUE|KEY|INDEX|FULLTEXT|CONSTRAINT|FOREIGN\s+KEY)\b/i.test(c) ||
        /^MODIFY\b[\s\S]*\bAUTO_INCREMENT\b/i.test(c) ||
        /^AUTO_INCREMENT\s*=\s*\d+$/i.test(c)
    );
    if (!mergeable) return;

    const additions = clauses
      .filter((c) => /^ADD\b/i.test(c))
      .map((c) => restore(c.replace(/^ADD\s+/i, '')));
    if (additions.length > 0) {
      const created = maskLiteralsAndComments(result[target]!);
      const open = created.masked.indexOf('(');
      const close = findClosingParen(created.masked, open);
      if (close === -1) return;
      const before = created.restore(created.masked.slice(0, close).trimEnd());
      const after = created.restore(created.masked.slice(close));
      result[target] = `${before},\n  ${additions.join(',\n  ')}\n${after}`;
    }
    result[index] = null;
  });

  return result.filter((stmt): stmt is string => stmt !== null);
}

/** Removes `schema.` prefixes outside string literals. */
function stripSchemaQualifiers(statements: string[]): string[] {
  const schemas = new Set<string>();
  for (const stmt of statements) {
    const match = stripLeadingComments(stmt).match(
      /^(?:CREATE\s+(?:DATABASE|SCHEMA)\s+(?:IF\s+NOT\s+EXISTS\s+)?|USE\s+)[`"]?(\w+)/i
    );
    if (match) schemas.add(match[1]);
    // Scripts without CREATE SCHEMA (e.g. a separate INSERT file) still name the schema
    const qualified = stripLeadingComments(stmt).match(
      /^(?:(?:INSERT|REPLACE)\s+(?:IGNORE\s+)?INTO|UPDATE|DELETE\s+FROM|(?:CREATE|DROP|ALTER)\s+TABLE(?:\s+IF\s+(?:NOT\s+)?EXISTS)?|TRUNCATE(?:\s+TABLE)?)\s+[`"]?(\w+)[`"]?\s*\.\s*[`"A-Za-z_]/i
    );
    if (qualified) schemas.add(qualified[1]);
  }
  if (schemas.size === 0) return statements;
  const names = Array.from(schemas).join('|');
  const pattern = new RegExp(
    String.raw`(--[^\n]*|\/\*[\s\S]*?\*\/|'(?:[^'\\]|\\[\s\S]|'')*')|(?:\`(?:${names})\`|\b(?:${names}))\s*\.\s*(?=[\`A-Za-z_])`,
    'g'
  );
  const strip = (text: string) => text.replace(pattern, (_, literal?: string) => literal ?? '');
  return statements.map((stmt) => {
    // Only the head of an INSERT can name a table; skip its (possibly huge) value list
    const values = /^\s*(?:INSERT|REPLACE)\b/i.test(stmt) ? stmt.search(/\bVALUES\b/i) : -1;
    return values === -1 ? strip(stmt) : strip(stmt.slice(0, values)) + stmt.slice(values);
  });
}

/**
 * Splits a MySQL script (e.g. a Workbench or phpMyAdmin dump) into statements and
 * removes constructs that only make sense on a MySQL server.
 */
export function splitMySqlScript(sql: string): string[] {
  // Stored routines wrapped in DELIMITER blocks are not supported by SQLite
  const withoutRoutines = sql.replace(
    /^[ \t]*DELIMITER[ \t]+(?!;[ \t]*\r?$)\S+[\s\S]*?(?:^[ \t]*DELIMITER[ \t]+;[ \t]*\r?$|(?![\s\S]))/gim,
    ''
  );
  return mergeAlterKeys(stripSchemaQualifiers(splitSqlStatements(withoutRoutines, true)));
}

/** Server administration statements that have no effect in a local SQLite database. */
function isServerOnlyStatement(sql: string): boolean {
  return (
    /^(?:CREATE|DROP|ALTER)\s+(?:DATABASE|SCHEMA)\b/i.test(sql) ||
    /^(?:USE|LOCK\s+TABLES?|UNLOCK\s+TABLES?|SET|GRANT|REVOKE|FLUSH)\b/i.test(sql) ||
    /^ALTER\s+TABLE\s+\S+\s+(?:DISABLE|ENABLE)\s+KEYS$/i.test(sql)
  );
}

/**
 * Preprocesses a single MySQL-dialect SQL statement into a SQLite-compatible
 * SQL statement or a metadata instruction (e.g. for DESCRIBE / DESC).
 */
export function preprocessMySqlQuery(
  sql: string,
  dbName = 'sql_trainer'
): PreprocessedQuery {
  const converted = convertStringEscapes(sql);
  const cleaned = stripLeadingComments(converted).trim();
  const withoutSemicolon = cleaned.replace(/;+\s*$/, '').trim();

  if (!cleaned) {
    return { type: 'skip' };
  }

  const foreignKeyChecks = withoutSemicolon.match(
    /^SET\s+(?:SESSION\s+|@@(?:SESSION\.)?)?FOREIGN_KEY_CHECKS\s*=\s*([01])$/i
  );
  if (foreignKeyChecks) {
    return { type: 'sql', sql: `PRAGMA foreign_keys = ${foreignKeyChecks[1]};` };
  }
  if (isServerOnlyStatement(withoutSemicolon)) {
    return { type: 'skip' };
  }
  if (/^START\s+TRANSACTION$/i.test(withoutSemicolon)) {
    return { type: 'sql', sql: 'BEGIN;' };
  }
  const truncate = withoutSemicolon.match(/^TRUNCATE\s+(?:TABLE\s+)?([`"]?\w+[`"]?)$/i);
  if (truncate) {
    return { type: 'sql', sql: `DELETE FROM ${truncate[1]};` };
  }

  if (/^SHOW\s+(?:DATABASES|SCHEMAS)$/i.test(withoutSemicolon)) {
    return { type: 'sql', sql: `SELECT '${dbName.replace(/'/g, "''")}' AS "Database";` };
  }
  const showCreate = withoutSemicolon.match(/^SHOW\s+CREATE\s+(?:TABLE|VIEW)\s+[`"]?([\p{L}\p{N}_]+)[`"]?$/iu);
  if (showCreate) {
    return {
      type: 'sql',
      sql: `SELECT name AS "Table", sql AS "Create Table" FROM sqlite_master WHERE lower(name) = lower('${showCreate[1]}');`,
    };
  }

  // SHOW TABLES
  if (/^SHOW\s+(?:FULL\s+)?TABLES$/i.test(withoutSemicolon)) {
    const safeDb = dbName.replace(/"/g, '') || 'sql_trainer';
    return {
      type: 'sql',
      sql: `SELECT name AS "Tables_in_${safeDb}" FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name;`,
    };
  }

  // DESCRIBE <table> / DESC <table> / SHOW COLUMNS FROM <table>
  const descMatch =
    withoutSemicolon.match(/^(?:DESCRIBE|DESC)\s+[`"]?([A-Za-z_][A-Za-z0-9_]*)[`"]?$/i) ??
    withoutSemicolon.match(/^SHOW\s+COLUMNS\s+FROM\s+[`"]?([A-Za-z_][A-Za-z0-9_]*)[`"]?$/i);
  if (descMatch) {
    return {
      type: 'describe',
      table: descMatch[1],
    };
  }

  // Views are queries: only their expressions need rewriting
  if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?VIEW\b/i.test(withoutSemicolon)) {
    return { type: 'sql', sql: rewriteMySqlSyntax(cleaned.replace(/\bOR\s+REPLACE\s+/i, '')) };
  }

  const alter = withoutSemicolon.match(/^ALTER\s+TABLE\s+(?:`([^`]+)`|"([^"]+)"|([\p{L}\p{N}_]+))\s+([\s\S]+)$/iu);
  if (alter) {
    return { type: 'alter', table: alter[1] ?? alter[2] ?? alter[3], body: alter[4] };
  }

  // Translate DDL statements (CREATE / ALTER)
  if (/^(?:CREATE|ALTER)\b/i.test(withoutSemicolon)) {
    return {
      type: 'sql',
      sql: translateMySqlDdl(converted),
    };
  }

  if (/^(?:CREATE|DROP)\b/i.test(cleaned)) {
    return { type: 'sql', sql: converted };
  }
  const statement = /^INSERT\s+IGNORE\b/i.test(cleaned)
    ? cleaned.replace(/^INSERT\s+IGNORE\b/i, 'INSERT OR IGNORE')
    : cleaned;
  return { type: 'sql', sql: rewriteMySqlSyntax(statement) };
}

function parseDateParts(value: SqlValue): { year: number; month: number; day: number } | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return null;
  const str = String(value).trim();
  if (!str || /^-?\d+(?:\.\d+)?$/.test(str)) return null;

  const isoMatch = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const year = Number(isoMatch[1]);
    const month = Number(isoMatch[2]);
    const day = Number(isoMatch[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return { year, month, day };
  }

  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return null;
  return {
    year: parsed.getFullYear(),
    month: parsed.getMonth() + 1,
    day: parsed.getDate(),
  };
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/**
 * Registers common MySQL scalar functions on a sql.js Database instance.
 */
export function registerMySqlFunctions(db: Database): void {
  db.create_function('YEAR', (val: SqlValue) => {
    const parts = parseDateParts(val);
    return parts ? parts.year : null;
  });

  db.create_function('MONTH', (val: SqlValue) => {
    const parts = parseDateParts(val);
    return parts ? parts.month : null;
  });

  const dayFn = (val: SqlValue) => {
    const parts = parseDateParts(val);
    return parts ? parts.day : null;
  };
  db.create_function('DAY', dayFn);
  db.create_function('DAYOFMONTH', dayFn);

  db.create_function('NOW', () => {
    const d = new Date();
    return (
      `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ` +
      `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
    );
  });

  db.create_function('CURDATE', () => {
    const d = new Date();
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  });

  db.create_function('IFNULL', (a: SqlValue, b: SqlValue) => {
    return a !== null && a !== undefined ? a : b;
  });

  // MySQL SUBSTRING is 1-indexed: SUBSTRING(str, pos) and SUBSTRING(str, pos, len)
  const substringImpl = (val: SqlValue, posVal: SqlValue, lenVal?: SqlValue): SqlValue => {
    if (val === null || val === undefined || posVal === null || posVal === undefined) {
      return null;
    }
    const str = String(val);
    const pos = Math.trunc(Number(posVal));
    if (Number.isNaN(pos) || pos === 0) {
      return '';
    }
    const start = pos > 0 ? pos - 1 : Math.max(0, str.length + pos);
    if (lenVal === undefined) {
      return str.slice(start);
    }
    if (lenVal === null) {
      return null;
    }
    const len = Math.trunc(Number(lenVal));
    if (Number.isNaN(len) || len <= 0) {
      return '';
    }
    return str.slice(start, start + len);
  };
  db.create_function('SUBSTRING', (val: SqlValue, posVal: SqlValue) =>
    substringImpl(val, posVal)
  );
  db.create_function('SUBSTRING', (val: SqlValue, posVal: SqlValue, lenVal: SqlValue) =>
    substringImpl(val, posVal, lenVal)
  );

  const charLengthFn = (val: SqlValue) => {
    if (val === null || val === undefined) return null;
    return String(val).length;
  };
  db.create_function('CHAR_LENGTH', charLengthFn);
  db.create_function('CHARACTER_LENGTH', charLengthFn);

  registerExtendedMySqlFunctions(db);
}
