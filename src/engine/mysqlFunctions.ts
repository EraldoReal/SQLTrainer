import type { Database, SqlValue } from 'sql.js';

type SqlFunction = (...args: SqlValue[]) => SqlValue;

interface DateValue {
  date: Date;
  hasTime: boolean;
}

const DAY_MS = 86_400_000;
const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

function buildDate(y: number, mo: number, d: number, h = 0, mi = 0, s = 0): Date | null {
  const date = new Date(Date.UTC(2000, 0, 1, h, mi, s));
  date.setUTCFullYear(y, mo - 1, d);
  const valid = date.getUTCMonth() === mo - 1 && date.getUTCDate() === d && h < 24 && mi < 60 && s < 60;
  return valid ? date : null;
}

/** Parses 'YYYY-MM-DD[ HH:MM[:SS]]'. All date arithmetic is done in UTC. */
export function parseDate(value: SqlValue): DateValue | null {
  if (typeof value !== 'string') return null;
  const m = value.trim().match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d+)?)?)?$/);
  if (!m) return null;
  const date = buildDate(+m[1], +m[2], +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0));
  return date ? { date, hasTime: m[4] !== undefined } : null;
}

const formatDay = (d: Date) => `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
const formatTime = (d: Date) => `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
const formatDate = ({ date, hasTime }: DateValue) =>
  hasTime ? `${formatDay(date)} ${formatTime(date)}` : formatDay(date);

const dayNumber = (d: Date) => Math.floor(d.getTime() / DAY_MS);
const dayOfYear = (d: Date) => dayNumber(d) - dayNumber(buildDate(d.getUTCFullYear(), 1, 1)!) + 1;

/** MySQL WEEK() mode 0: weeks start on Sunday, week 1 starts with the first Sunday. */
function weekNumber(d: Date): number {
  return Math.floor((dayOfYear(d) + 6 - d.getUTCDay()) / 7);
}

function addMonths(date: Date, months: number): Date {
  const result = new Date(date.getTime());
  result.setUTCDate(1);
  result.setUTCMonth(result.getUTCMonth() + months);
  const last = new Date(result.getTime());
  last.setUTCMonth(last.getUTCMonth() + 1, 0);
  result.setUTCDate(Math.min(date.getUTCDate(), last.getUTCDate()));
  return result;
}

const UNIT_MS: Record<string, number> = {
  SECOND: 1000, MINUTE: 60_000, HOUR: 3_600_000, DAY: DAY_MS, WEEK: 7 * DAY_MS,
};
const UNIT_MONTHS: Record<string, number> = { MONTH: 1, QUARTER: 3, YEAR: 12 };

function dateAdd(value: SqlValue, amount: SqlValue, unit: SqlValue): SqlValue {
  const parsed = parseDate(value);
  if (!parsed || amount === null) return null;
  const n = Math.trunc(Number(amount));
  const name = String(unit);
  const date = name in UNIT_MONTHS
    ? addMonths(parsed.date, n * UNIT_MONTHS[name])
    : new Date(parsed.date.getTime() + n * UNIT_MS[name]);
  const hasTime = parsed.hasTime || ['SECOND', 'MINUTE', 'HOUR'].includes(name);
  return formatDate({ date, hasTime });
}

function timestampDiff(unit: SqlValue, from: SqlValue, to: SqlValue): SqlValue {
  const a = parseDate(from)?.date;
  const b = parseDate(to)?.date;
  if (!a || !b) return null;
  const name = String(unit);
  if (name in UNIT_MS) return Math.trunc((b.getTime() - a.getTime()) / UNIT_MS[name]);
  // Whole calendar months, counting only completed ones
  let months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth();
  const rest = (d: Date) => d.getTime() - buildDate(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)!.getTime();
  if (months > 0 && rest(b) < rest(a)) months--;
  if (months < 0 && rest(b) > rest(a)) months++;
  return Math.trunc(months / UNIT_MONTHS[name]);
}

function dateFormat(value: SqlValue, format: SqlValue): SqlValue {
  const d = parseDate(value)?.date;
  if (!d || format === null) return null;
  const hour = d.getUTCHours();
  const hour12 = hour % 12 || 12;
  const day = d.getUTCDate();
  const suffix = day % 10 === 1 && day !== 11 ? 'st' : day % 10 === 2 && day !== 12 ? 'nd' : day % 10 === 3 && day !== 13 ? 'rd' : 'th';
  const parts: Record<string, string | number> = {
    Y: pad(d.getUTCFullYear(), 4), y: pad(d.getUTCFullYear() % 100), m: pad(d.getUTCMonth() + 1),
    c: d.getUTCMonth() + 1, d: pad(day), e: day, D: `${day}${suffix}`, H: pad(hour), k: hour,
    h: pad(hour12), I: pad(hour12), l: hour12, i: pad(d.getUTCMinutes()), s: pad(d.getUTCSeconds()),
    S: pad(d.getUTCSeconds()), p: hour < 12 ? 'AM' : 'PM', M: MONTHS[d.getUTCMonth()],
    b: MONTHS[d.getUTCMonth()].slice(0, 3), W: WEEKDAYS[d.getUTCDay()],
    a: WEEKDAYS[d.getUTCDay()].slice(0, 3), w: d.getUTCDay(), j: pad(dayOfYear(d), 3),
    U: pad(weekNumber(d)), T: formatTime(d),
  };
  return String(format).replace(/%(.)/g, (_, key: string) => String(parts[key] ?? key));
}

function strToDate(value: SqlValue, format: SqlValue): SqlValue {
  if (value === null || format === null) return null;
  const keys: string[] = [];
  const pattern = String(format)
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/%(.)/g, (_, key: string) => {
      keys.push(key);
      if (key === 'Y') return '(\\d{4})';
      if (key === 'M' || key === 'b') return '([A-Za-z]+)';
      return '(\\d{1,2})';
    });
  const m = String(value).trim().match(new RegExp(`^${pattern}$`));
  if (!m) return null;
  const got: Record<string, number> = {};
  keys.forEach((key, i) => {
    const text = m[i + 1];
    if (key === 'M' || key === 'b') got.m = MONTHS.findIndex((n) => n.toLowerCase().startsWith(text.toLowerCase())) + 1;
    else if (key === 'y') got.Y = Number(text) + (Number(text) < 70 ? 2000 : 1900);
    else if (key === 'c') got.m = Number(text);
    else if (key === 'e') got.d = Number(text);
    else got[key === 's' ? 'S' : key] = Number(text);
  });
  const date = buildDate(got.Y ?? 0, got.m ?? 0, got.d ?? 0, got.H ?? 0, got.i ?? 0, got.S ?? 0);
  return date ? formatDate({ date, hasTime: ['H', 'i', 's', 'S'].some((k) => keys.includes(k)) }) : null;
}

/** MySQL's default collation ignores case. */
function compareValues(a: SqlValue, b: SqlValue): number {
  if (typeof a === 'number' || typeof b === 'number') return Math.sign(Number(a) - Number(b));
  const x = String(a).toLowerCase();
  const y = String(b).toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function quantified(left: SqlValue, operator: SqlValue, list: SqlValue, all: SqlValue): SqlValue {
  const values = JSON.parse(String(list)) as SqlValue[];
  const isAll = Number(all) === 1;
  let unknown = false;
  for (const value of values) {
    if (left === null || value === null) {
      unknown = true;
      continue;
    }
    const cmp = compareValues(left, value);
    const op = String(operator);
    const holds =
      op === '=' ? cmp === 0 : op === '<' ? cmp < 0 : op === '>' ? cmp > 0 :
      op === '<=' ? cmp <= 0 : op === '>=' ? cmp >= 0 : cmp !== 0;
    if (holds !== isAll) return isAll ? 0 : 1;
  }
  if (unknown) return null;
  return isAll ? 1 : 0;
}

/** Wraps a function so that any NULL argument yields NULL. */
const strict = (fn: SqlFunction): SqlFunction => (...args) =>
  args.some((a) => a === null || a === undefined) ? null : fn(...args);

const onDate = (fn: (d: Date) => SqlValue) => (value: SqlValue) => {
  const parsed = parseDate(value);
  return parsed ? fn(parsed.date) : null;
};

function padString(value: SqlValue, length: SqlValue, fill: SqlValue, left: boolean): SqlValue {
  const text = String(value);
  const n = Number(length);
  if (n < 0) return null;
  if (n <= text.length) return text.slice(0, n);
  if (!String(fill)) return null;
  const padding = String(fill).repeat(n).slice(0, n - text.length);
  return left ? padding + text : text + padding;
}

function localNow(): Date {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
}

export function registerExtendedMySqlFunctions(db: Database): void {
  // sql.js derives the SQLite arity from function.length
  const define = (name: string, arity: number, fn: SqlFunction) => {
    const wrapper: SqlFunction = (...args) => fn(...args);
    Object.defineProperty(wrapper, 'length', { value: arity });
    db.create_function(name, wrapper);
  };
  const variadic = (name: string, fn: SqlFunction) => define(name, -1, fn);

  variadic('CONCAT', strict((...args) => args.map(String).join('')));
  variadic('GREATEST', strict((...args) => args.reduce((a, b) => (compareValues(b, a) > 0 ? b : a))));
  variadic('LEAST', strict((...args) => args.reduce((a, b) => (compareValues(b, a) < 0 ? b : a))));

  define('UPPER', 1, strict((v) => String(v).toUpperCase()));
  define('LOWER', 1, strict((v) => String(v).toLowerCase()));
  define('UCASE', 1, strict((v) => String(v).toUpperCase()));
  define('LCASE', 1, strict((v) => String(v).toLowerCase()));
  define('LEFT', 2, strict((v, n) => String(v).slice(0, Math.max(0, Number(n)))));
  define('RIGHT', 2, strict((v, n) => (Number(n) > 0 ? String(v).slice(-Number(n)) : '')));
  define('MID', 3, strict((v, p, n) => {
    const text = String(v);
    const pos = Number(p);
    if (pos === 0) return '';
    const start = pos > 0 ? pos - 1 : Math.max(0, text.length + pos);
    return text.slice(start, start + Math.max(0, Number(n)));
  }));
  define('LOCATE', 2, strict((needle, hay) => String(hay).toLowerCase().indexOf(String(needle).toLowerCase()) + 1));
  define('LOCATE', 3, strict((needle, hay, from) =>
    Number(from) < 1 ? 0 : String(hay).toLowerCase().indexOf(String(needle).toLowerCase(), Number(from) - 1) + 1));
  define('LPAD', 3, strict((v, n, f) => padString(v, n, f, true)));
  define('RPAD', 3, strict((v, n, f) => padString(v, n, f, false)));
  define('REPEAT', 2, strict((v, n) => String(v).repeat(Math.max(0, Number(n)))));
  define('REVERSE', 1, strict((v) => Array.from(String(v)).reverse().join('')));
  define('SPACE', 1, strict((n) => ' '.repeat(Math.max(0, Number(n)))));
  define('FORMAT', 2, strict((v, n) => {
    const digits = Math.max(0, Math.trunc(Number(n)));
    return Number(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }));
  // SQLite calls regexp(pattern, value) for `value REGEXP pattern`
  define('REGEXP', 2, strict((pattern, v) => (new RegExp(String(pattern), 'iu').test(String(v)) ? 1 : 0)));

  define('FLOOR', 1, strict((v) => Math.floor(Number(v))));
  define('CEIL', 1, strict((v) => Math.ceil(Number(v))));
  define('CEILING', 1, strict((v) => Math.ceil(Number(v))));
  define('SQRT', 1, strict((v) => (Number(v) < 0 ? null : Math.sqrt(Number(v)))));
  define('POW', 2, strict((a, b) => Number(a) ** Number(b)));
  define('POWER', 2, strict((a, b) => Number(a) ** Number(b)));
  define('MOD', 2, strict((a, b) => (Number(b) === 0 ? null : Number(a) % Number(b))));
  define('TRUNCATE', 2, strict((v, n) => {
    const factor = 10 ** Math.trunc(Number(n));
    return Math.trunc(Number((Number(v) * factor).toPrecision(15))) / factor;
  }));
  define('RAND', 0, () => Math.random());

  define('DATEDIFF', 2, (a, b) => {
    const x = parseDate(a);
    const y = parseDate(b);
    return x && y ? dayNumber(x.date) - dayNumber(y.date) : null;
  });
  define('DATE_FORMAT', 2, dateFormat);
  define('STR_TO_DATE', 2, strToDate);
  define('mysql_date_add', 3, dateAdd);
  define('TIMESTAMPDIFF', 3, timestampDiff);
  define('TIMESTAMPADD', 3, (unit, n, v) => dateAdd(v, n, unit));
  define('EXTRACT', 2, (unit, v) => onDate((d) => {
    const parts: Record<string, number> = {
      YEAR: d.getUTCFullYear(), QUARTER: Math.floor(d.getUTCMonth() / 3) + 1, MONTH: d.getUTCMonth() + 1,
      WEEK: weekNumber(d), DAY: d.getUTCDate(), HOUR: d.getUTCHours(), MINUTE: d.getUTCMinutes(),
      SECOND: d.getUTCSeconds(),
    };
    return parts[String(unit)] ?? null;
  })(v));
  define('MONTHNAME', 1, onDate((d) => MONTHS[d.getUTCMonth()]));
  define('DAYNAME', 1, onDate((d) => WEEKDAYS[d.getUTCDay()]));
  define('DAYOFWEEK', 1, onDate((d) => d.getUTCDay() + 1));
  define('WEEKDAY', 1, onDate((d) => (d.getUTCDay() + 6) % 7));
  define('DAYOFYEAR', 1, onDate(dayOfYear));
  define('WEEK', 1, onDate(weekNumber));
  define('QUARTER', 1, onDate((d) => Math.floor(d.getUTCMonth() / 3) + 1));
  define('LAST_DAY', 1, onDate((d) => {
    const last = new Date(d.getTime());
    last.setUTCMonth(last.getUTCMonth() + 1, 0);
    return formatDay(last);
  }));
  define('HOUR', 1, onDate((d) => d.getUTCHours()));
  define('MINUTE', 1, onDate((d) => d.getUTCMinutes()));
  define('SECOND', 1, onDate((d) => d.getUTCSeconds()));
  define('CURTIME', 0, () => formatTime(localNow()));
  define('SYSDATE', 0, () => formatDate({ date: localNow(), hasTime: true }));

  define('mysql_quantified', 4, quantified);
}
