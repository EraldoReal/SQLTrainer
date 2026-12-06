import type { Database } from 'sql.js';
import {
  bareName,
  findClosingParen,
  maskLiteralsAndComments,
  splitTopLevel,
  translateMySqlDdl,
} from './mysqlCompat';

const CONSTRAINT_START = /^(?:CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)\b/i;
const IDENT = String.raw`(?:\x60[^\x60]+\x60|"[^"]+"|\[[^\]]+\]|[\p{L}\p{N}_$]+)`;

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`;
const literal = (value: string) => `'${value.replace(/'/g, "''")}'`;
const clean = (identifier: string) => identifier.replace(/^[`"[]|[`"\]]$/g, '');

function fail(de: string, en: string): never {
  throw new Error(`${de} / ${en}`);
}

function columnName(item: string): string | null {
  if (CONSTRAINT_START.test(item)) return null;
  const match = item.match(new RegExp(`^${IDENT}`, 'u'));
  return match ? bareName(clean(match[0])) : null;
}

/**
 * Executes ALTER TABLE clauses SQLite does not support (MODIFY, CHANGE, adding or
 * dropping constraints, AFTER/FIRST) by rebuilding the table.
 */
export function alterMySqlTable(db: Database, table: string, body: string): void {
  const lookup = db.exec(
    `SELECT name, sql FROM sqlite_master WHERE type='table' AND lower(name)=lower(${literal(table)});`
  );
  if (lookup.length === 0) fail(`Tabelle '${table}' existiert nicht`, `Table '${table}' doesn't exist`);
  let name = String(lookup[0].values[0][0]);

  const { masked, restore } = maskLiteralsAndComments(body);
  const clauses = splitTopLevel(masked).map((c) => restore(c).trim()).filter(Boolean);

  // DDL needs an implicit commit in MySQL as well
  try {
    db.run('COMMIT;');
  } catch {
    // No open transaction
  }
  const keysEnabled = db.exec('PRAGMA foreign_keys;')[0].values[0][0] === 1;
  const violations = () => db.exec('PRAGMA foreign_key_check;')[0]?.values.length ?? 0;
  db.run('PRAGMA foreign_keys = OFF;');
  try {
    db.run('BEGIN;');
    const before = violations();
    let renameTo: string | null = null;
    const edits: ((items: string[]) => void)[] = [];

    for (const clause of clauses) {
      let m: RegExpMatchArray | null;
      if ((m = clause.match(new RegExp(`^RENAME\\s+COLUMN\\s+(${IDENT})\\s+TO\\s+(${IDENT})$`, 'iu')))) {
        db.run(`ALTER TABLE ${quote(name)} RENAME COLUMN ${quote(clean(m[1]))} TO ${quote(clean(m[2]))};`);
      } else if ((m = clause.match(new RegExp(`^RENAME(?:\\s+(?:TO|AS))?\\s+(${IDENT})$`, 'iu')))) {
        renameTo = clean(m[1]);
      } else if ((m = clause.match(new RegExp(`^(?:MODIFY|CHANGE)(?:\\s+COLUMN)?\\s+(${IDENT})\\s+([\\s\\S]+)$`, 'iu')))) {
        const oldName = clean(m[1]);
        let definition = /^CHANGE/i.test(clause) ? m[2] : `${m[1]} ${m[2]}`;
        const position = definition.match(new RegExp(`\\s+(FIRST|AFTER\\s+${IDENT})$`, 'iu'))?.[1];
        if (position) definition = definition.slice(0, -position.length).trim();
        const newName = clean(definition.match(new RegExp(`^${IDENT}`, 'u'))![0]);
        if (newName !== oldName) {
          db.run(`ALTER TABLE ${quote(name)} RENAME COLUMN ${quote(oldName)} TO ${quote(newName)};`);
        }
        edits.push((items) => {
          const index = items.findIndex((i) => columnName(i) === bareName(newName));
          if (index === -1) fail(`Unbekannte Spalte '${oldName}'`, `Unknown column '${oldName}'`);
          // Keys declared on the column survive a MODIFY in MySQL
          let next = definition;
          const old = items[index];
          if (/\bPRIMARY\s+KEY\b/i.test(old) && !/\bPRIMARY\s+KEY\b/i.test(next)) next += ' PRIMARY KEY';
          if (/\bUNIQUE\b/i.test(old) && !/\bUNIQUE\b/i.test(next)) next += ' UNIQUE';
          const reference = old.match(/\bREFERENCES\b[\s\S]*$/i)?.[0];
          if (reference && !/\bREFERENCES\b/i.test(next)) next += ` ${reference}`;
          items.splice(index, 1);
          insertColumn(items, next, position, index);
        });
      } else if (/^DROP\s+PRIMARY\s+KEY$/i.test(clause)) {
        edits.push((items) => {
          for (let i = items.length - 1; i >= 0; i--) {
            if (/^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\b/i.test(items[i])) items.splice(i, 1);
            else items[i] = items[i].replace(/\s+PRIMARY\s+KEY(?:\s+AUTOINCREMENT)?\b/i, '');
          }
        });
      } else if ((m = clause.match(new RegExp(`^DROP\\s+(FOREIGN\\s+KEY|CONSTRAINT|INDEX|KEY|CHECK)\\s+(${IDENT})$`, 'iu')))) {
        const constraint = bareName(clean(m[2]));
        const isIndex = /^(?:INDEX|KEY)$/i.test(m[1]);
        edits.push((items) => {
          const index = items.findIndex((i) => {
            const found = i.match(new RegExp(`^CONSTRAINT\\s+(${IDENT})`, 'iu'));
            return found !== null && bareName(clean(found[1])) === constraint;
          });
          if (index !== -1) items.splice(index, 1);
          else if (!isIndex) fail(`Constraint '${m![2]}' nicht gefunden`, `Constraint '${m![2]}' not found`);
          else db.run(`DROP INDEX IF EXISTS ${quote(clean(m![2]))};`);
        });
      } else if ((m = clause.match(new RegExp(`^DROP(?:\\s+COLUMN)?\\s+(${IDENT})$`, 'iu')))) {
        const column = clean(m[1]);
        edits.push((items) => {
          const index = items.findIndex((i) => columnName(i) === bareName(column));
          if (index === -1) fail(`Unbekannte Spalte '${column}'`, `Unknown column '${column}'`);
          items.splice(index, 1);
        });
      } else if ((m = clause.match(/^ADD\s+(?:(?:FULLTEXT|SPATIAL)\s+)?(?:INDEX|KEY)\b\s*([^(]*)(\([\s\S]*\))$/i))) {
        const columns = m[2].replace(/\(\s*\d+\s*\)/g, '');
        const index = clean(m[1].trim()) || `idx_${name}_${Date.now().toString(36)}`;
        edits.push(() => db.run(`CREATE INDEX ${quote(index)} ON ${quote(name)} ${columns};`));
      } else if (
        (m = clause.match(/^ADD\s+((?:CONSTRAINT\b|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK\b)[\s\S]*)$/i))
      ) {
        let constraint = m[1]
          .replace(/^CONSTRAINT\s+(?=(?:PRIMARY|UNIQUE|FOREIGN|CHECK)\b)/i, '')
          .replace(/\bFOREIGN\s+KEY\s+[`"]?\w+[`"]?\s*\(/i, 'FOREIGN KEY (');
        const unique = constraint.match(/^UNIQUE(?:\s+(?:KEY|INDEX))?\s*([^(]*)(\([\s\S]*\))$/i);
        if (unique) {
          const label = unique[1].trim();
          constraint = `${label ? `CONSTRAINT ${label} ` : ''}UNIQUE ${unique[2]}`;
        }
        edits.push((items) => {
          if (/\bPRIMARY\s+KEY\b/i.test(constraint) && items.some((i) => /\bPRIMARY\s+KEY\b/i.test(i))) {
            fail('Die Tabelle hat bereits einen Primärschlüssel', 'Multiple primary key defined');
          }
          items.push(constraint);
        });
      } else if ((m = clause.match(/^ADD(?:\s+COLUMN)?\s+([\s\S]+)$/i))) {
        let definition = m[1].trim();
        const position = definition.match(new RegExp(`\\s+(FIRST|AFTER\\s+${IDENT})$`, 'iu'))?.[1];
        if (position) definition = definition.slice(0, -position.length).trim();
        edits.push((items) => {
          const added = columnName(definition);
          if (items.some((i) => columnName(i) === added)) {
            fail(`Spalte '${added}' existiert bereits`, `Duplicate column name '${added}'`);
          }
          insertColumn(items, definition, position);
        });
      } else if (!/^(?:AUTO_INCREMENT|ENGINE|DEFAULT|CHARACTER|CHARSET|COLLATE|CONVERT|COMMENT|DISABLE|ENABLE)\b/i.test(clause)) {
        fail(`ALTER TABLE: '${clause}' wird nicht unterstützt`, 'unsupported clause');
      }
    }

    if (edits.length > 0) rebuild(db, name, edits);
    if (renameTo) {
      db.run(`ALTER TABLE ${quote(name)} RENAME TO ${quote(renameTo)};`);
      name = renameTo;
    }
    if (keysEnabled && violations() > before) {
      fail(
        'Vorhandene Daten verletzen den Fremdschlüssel',
        'Cannot add or update a child row: a foreign key constraint fails'
      );
    }
    db.run('COMMIT;');
  } catch (err) {
    try {
      db.run('ROLLBACK;');
    } catch {
      // Already rolled back
    }
    throw err;
  } finally {
    db.run('PRAGMA legacy_alter_table = OFF;');
    if (keysEnabled) db.run('PRAGMA foreign_keys = ON;');
  }
}

function insertColumn(items: string[], definition: string, position?: string, fallback?: number): void {
  let index = fallback ?? items.findIndex((i) => columnName(i) === null);
  if (position && /^FIRST$/i.test(position)) {
    index = 0;
  } else if (position) {
    const after = bareName(clean(position.replace(/^AFTER\s+/i, '')));
    const found = items.findIndex((i) => columnName(i) === after);
    if (found === -1) fail(`Unbekannte Spalte '${after}'`, `Unknown column '${after}'`);
    index = found + 1;
  }
  items.splice(index === -1 ? items.length : index, 0, definition);
}

function rebuild(db: Database, name: string, edits: ((items: string[]) => void)[]): void {
  const object = db.exec(`SELECT sql FROM sqlite_master WHERE type='table' AND name=${literal(name)};`);
  const { masked, restore } = maskLiteralsAndComments(String(object[0].values[0][0]));
  // Drop comments so they cannot swallow the commas added below
  const bare = masked.replace(/__SQL_TOKEN_(\d+)__/g, (token) => (/^(?:--|\/\*)/.test(restore(token)) ? ' ' : token));
  const open = bare.indexOf('(');
  const close = findClosingParen(bare, open);
  const items = splitTopLevel(bare.slice(open + 1, close)).map((i) => restore(i).trim());
  const columns = () =>
    db.exec(`PRAGMA table_info(${quote(name)});`)[0].values.map((row) => String(row[1]));
  const oldColumns = columns();
  const dependents =
    db.exec(
      `SELECT sql FROM sqlite_master WHERE tbl_name=${literal(name)} AND type IN ('index','trigger') AND sql IS NOT NULL;`
    )[0]?.values.map((row) => String(row[0])) ?? [];

  for (const edit of edits) edit(items);

  const temp = `__alter_${name}`;
  db.run(translateMySqlDdl(`CREATE TABLE ${quote(temp)} (\n  ${items.join(',\n  ')}\n)`));
  const kept = new Set(
    db.exec(`PRAGMA table_info(${quote(temp)});`)[0].values.map((row) => String(row[1]).toLowerCase())
  );
  const shared = oldColumns.filter((c) => kept.has(c.toLowerCase())).map(quote).join(', ');
  db.run(`INSERT INTO ${quote(temp)} (${shared}) SELECT ${shared} FROM ${quote(name)};`);
  // Views must keep pointing at the table name while it is swapped
  db.run('PRAGMA legacy_alter_table = ON;');
  db.run(`DROP TABLE ${quote(name)};`);
  db.run(`ALTER TABLE ${quote(temp)} RENAME TO ${quote(name)};`);
  for (const sql of dependents) {
    try {
      db.run(sql);
    } catch {
      // The index or trigger referred to a dropped column
    }
  }
}
