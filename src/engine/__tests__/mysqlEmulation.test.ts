import { beforeEach, describe, expect, it } from 'vitest';
import { SqlEngine } from '../sqlEngine';

let engine: SqlEngine;
const run = (sql: string) => engine.execute(sql, 'mysql').at(-1)!;
const rows = (sql: string) => run(sql).values;
const one = (sql: string) => rows(sql)[0][0];

beforeEach(async () => {
  engine = new SqlEngine();
  await engine.init();
  engine.loadSql(
    `CREATE TABLE t(id INT PRIMARY KEY AUTO_INCREMENT, n VARCHAR(20), d DATE, p DECIMAL(8,2));
     INSERT INTO t(n,d,p) VALUES ('Anna','2015-09-19',10.5),('bob','2015-10-06',3);`,
    'mysql'
  );
});

describe('MySQL behaviour', () => {
  it('divides as decimals and keeps the typed column header', () => {
    expect(run('SELECT 7/2').values).toEqual([[3.5]]);
    expect(run('SELECT 7/2').columns).toEqual(['7/2']);
    expect(run('SELECT 7/2 AS x, id FROM t').columns).toEqual(['x', 'id']);
    expect(one('SELECT 7 DIV 2')).toBe(3);
    expect(one('SELECT 2*7 DIV 3')).toBe(4);
    expect(one('SELECT 7 MOD 2')).toBe(1);
    expect(one("SELECT '1/2'")).toBe('1/2');
  });

  it('compares text case-insensitively', () => {
    expect(rows("SELECT n FROM t WHERE n = 'anna'")).toEqual([['Anna']]);
    expect(rows("SELECT n FROM t WHERE n REGEXP '^b'")).toEqual([['bob']]);
    expect(one("SELECT UPPER('müller')")).toBe('MÜLLER');
  });

  it.each<[string, unknown]>([
    ["DATEDIFF('2015-09-23','2015-09-19')", 4],
    ["DATE_FORMAT('2015-09-19','%d.%m.%Y')", '19.09.2015'],
    ["DATE_ADD('2015-01-31', INTERVAL 1 MONTH)", '2015-02-28'],
    ["DATE_SUB('2015-01-01', INTERVAL 1 DAY)", '2014-12-31'],
    ["'2015-09-19' + INTERVAL 2 WEEK", '2015-10-03'],
    ["TIMESTAMPDIFF(YEAR,'2000-06-15','2015-06-14')", 14],
    ["EXTRACT(MONTH FROM '2015-09-19')", 9],
    ["STR_TO_DATE('19.09.2015','%d.%m.%Y')", '2015-09-19'],
    ["MONTHNAME('2015-09-19')", 'September'],
    ["WEEKDAY('2015-09-19')", 5],
    ["LAST_DAY('2016-02-01')", '2016-02-29'],
    ["LEFT('Anna',2)", 'An'],
    ["RIGHT('Anna',2)", 'na'],
    ["LOCATE('n','Anna')", 2],
    ["LPAD(7,3,'0')", '007'],
    ['FORMAT(1234.5,2)', '1,234.50'],
    ['TRUNCATE(10.999,1)', 10.9],
    ["CONCAT('a','b','c','d','e','f','g','h','i','j')", 'abcdefghij'],
    ["CONCAT('a',NULL)", null],
  ])('%s', (expression, expected) => {
    expect(one(`SELECT ${expression}`)).toEqual(expected);
  });

  it('supports ALL/ANY including aggregates in HAVING', () => {
    expect(rows('SELECT n FROM t WHERE p >= ALL (SELECT p FROM t)')).toEqual([['Anna']]);
    expect(rows('SELECT n FROM t WHERE p > ANY (SELECT p FROM t)')).toEqual([['Anna']]);
    run("INSERT INTO t(n) VALUES ('bob')");
    expect(
      rows('SELECT n FROM t GROUP BY n HAVING COUNT(*) >= ALL (SELECT COUNT(*) FROM t GROUP BY n)')
    ).toEqual([['bob']]);
  });

  it('supports GROUP_CONCAT SEPARATOR, SHOW and INSERT ... SET', () => {
    expect(one("SELECT GROUP_CONCAT(n SEPARATOR '; ') FROM t")).toBe('Anna; bob');
    run("INSERT INTO t SET n = 'Cem', p = 1");
    expect(rows('SELECT id FROM `t` WHERE n = "Cem"')).toEqual([[3]]);
    expect(String(rows('SHOW CREATE TABLE t')[0][1])).toContain('CREATE TABLE');
    expect(run('SHOW DATABASES').rowCount).toBe(1);
  });

  it('supports multi-table UPDATE and DELETE', () => {
    run('CREATE TABLE s(tid INT, bonus INT)');
    run('INSERT INTO s VALUES (2, 5)');
    run('UPDATE t a JOIN s b ON a.id = b.tid SET a.p = a.p + b.bonus');
    expect(rows('SELECT p FROM t ORDER BY id')).toEqual([[10.5], [8]]);
    run('DELETE a FROM t a JOIN s ON s.tid = a.id WHERE s.bonus = 5');
    expect(rows('SELECT n FROM t')).toEqual([['Anna']]);
  });

  it('alters tables like MySQL', () => {
    run('ALTER TABLE t ADD COLUMN x INT AFTER n');
    expect(run('SELECT * FROM t').columns).toEqual(['id', 'n', 'x', 'd', 'p']);
    run('ALTER TABLE t CHANGE x y VARCHAR(5), MODIFY n VARCHAR(50) NOT NULL');
    expect(run('SELECT * FROM t').columns).toEqual(['id', 'n', 'y', 'd', 'p']);
    run("INSERT INTO t(n) VALUES ('Dana')");
    expect(rows("SELECT id FROM t WHERE n = 'dana'")).toEqual([[3]]);
    expect(() => run('INSERT INTO t(n) VALUES (NULL)')).toThrow(/NOT NULL/);
    run('ALTER TABLE t DROP COLUMN y, RENAME TO u');
    expect(run('SELECT * FROM u').rowCount).toBe(3);
  });

  it('adds and drops constraints, rejecting violating data', () => {
    run('CREATE TABLE k(id INT, tid INT)');
    run('INSERT INTO k VALUES (1, 99)');
    const addKey = 'ALTER TABLE k ADD CONSTRAINT fk FOREIGN KEY (tid) REFERENCES t(id)';
    expect(() => run(addKey)).toThrow(/foreign key/i);
    run('UPDATE k SET tid = 1');
    run(addKey);
    expect(() => run('INSERT INTO k VALUES (2, 99)')).toThrow(/FOREIGN KEY/i);
    run('ALTER TABLE k DROP FOREIGN KEY fk');
    run('INSERT INTO k VALUES (2, 99)');
    run('ALTER TABLE k ADD PRIMARY KEY (id)');
    expect(() => run('INSERT INTO k VALUES (2, 1)')).toThrow(/UNIQUE/i);
    expect(rows('SELECT count(*) FROM k')).toEqual([[2]]);
  });

  it('explains unsupported syntax', () => {
    expect(() => run('SELECT n, COUNT(*) FROM t GROUP BY n WITH ROLLUP')).toThrow(/ROLLUP/);
  });
});
