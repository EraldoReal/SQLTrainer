import { describe, expect, it } from 'vitest';
import { SqlEngine } from '../sqlEngine';

async function engine() {
  const e = new SqlEngine();
  await e.init();
  return e;
}

const WORKBENCH_DUMP = `CREATE DATABASE  IF NOT EXISTS \`rad\` /*!40100 DEFAULT CHARACTER SET utf8 */;
USE \`rad\`;
-- MySQL dump
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
DROP TABLE IF EXISTS \`modelle\`;
CREATE TABLE \`modelle\` (
  \`nr\` int(11) NOT NULL AUTO_INCREMENT,
  \`name\` varchar(50) CHARACTER SET utf8 COLLATE utf8_bin DEFAULT NULL COMMENT 'Name, (lang)',
  \`art\` enum('a','b') DEFAULT 'a',
  \`artnr\` int(11) NOT NULL,
  PRIMARY KEY (\`nr\`),
  UNIQUE KEY \`u\` (\`name\`(10)),
  KEY \`fk_a\` (\`artnr\`),
  CONSTRAINT \`fk_a\` FOREIGN KEY (\`artnr\`) REFERENCES \`arten\` (\`artnr\`) ON DELETE NO ACTION ON UPDATE NO ACTION
) ENGINE=InnoDB AUTO_INCREMENT=3 DEFAULT CHARSET=utf8 COMMENT='x';
LOCK TABLES \`modelle\` WRITE;
/*!40000 ALTER TABLE \`modelle\` DISABLE KEYS */;
INSERT INTO \`modelle\` VALUES (1,'O\\'Brien; \\\\ x','a',1);
UNLOCK TABLES;
# MySQL comment with an apostrophe ' here
DROP TABLE IF EXISTS \`arten\`;
CREATE TABLE \`arten\` (\`artnr\` int(11) NOT NULL, PRIMARY KEY (\`artnr\`)) ENGINE=InnoDB;
INSERT INTO \`arten\` VALUES (1);
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;`;

describe('MySQL dump import', () => {
  it('loads a Workbench dump with forward references', async () => {
    const e = await engine();
    e.loadSql(WORKBENCH_DUMP, 'mysql');
    expect(e.execute('SELECT name FROM modelle', 'mysql')[0].values).toEqual([["O'Brien; \\ x"]]);
    expect(e.execute('PRAGMA foreign_keys', 'sqlite')[0].values).toEqual([[1]]);
  });

  it('runs the same dump repeatedly from the editor', async () => {
    const e = await engine();
    e.execute(WORKBENCH_DUMP, 'mysql');
    e.execute(WORKBENCH_DUMP, 'mysql');
    expect(e.execute('SELECT count(*) FROM modelle', 'mysql')[0].values).toEqual([[1]]);
  });

  it('handles schema-qualified forward engineering scripts', async () => {
    const e = await engine();
    e.loadSql(
      `CREATE SCHEMA IF NOT EXISTS \`mydb\` DEFAULT CHARACTER SET utf8 ;
       USE \`mydb\` ;
       CREATE TABLE IF NOT EXISTS \`mydb\`.\`ort\` (\`id\` INT NOT NULL AUTO_INCREMENT, \`n\` VARCHAR(6) NULL,
         PRIMARY KEY (\`id\`), INDEX \`i\` (\`n\` ASC) VISIBLE) ENGINE = InnoDB;
       INSERT INTO \`mydb\`.\`ort\` (n) VALUES ('mydb.x');`,
      'mysql'
    );
    expect(e.execute('SELECT * FROM ort', 'mysql')[0].values).toEqual([[1, 'mydb.x']]);
  });

  it('merges phpMyAdmin ALTER TABLE keys', async () => {
    const e = await engine();
    e.loadSql(
      `SET SQL_MODE = "NO_AUTO_VALUE_ON_ZERO";
       SET AUTOCOMMIT = 0;
       START TRANSACTION;
       CREATE TABLE \`a\` (\`id\` int(11) NOT NULL, \`n\` text) ENGINE=InnoDB;
       INSERT INTO \`a\` (\`id\`, \`n\`) VALUES (1, 'x');
       ALTER TABLE \`a\` ADD PRIMARY KEY (\`id\`), ADD KEY \`n\` (\`n\`(5));
       ALTER TABLE \`a\` MODIFY \`id\` int(11) NOT NULL AUTO_INCREMENT, AUTO_INCREMENT=2;
       COMMIT;`,
      'mysql'
    );
    e.execute("INSERT INTO a (n) VALUES ('y')", 'mysql');
    expect(e.execute('SELECT id FROM a ORDER BY id', 'mysql')[0].values).toEqual([[1], [2]]);
  });
});

describe('schema-qualified scripts without CREATE SCHEMA', () => {
  it('runs a separate INSERT file that names the schema', async () => {
    const e = await engine();
    e.loadSql('CREATE SCHEMA IF NOT EXISTS `yoga`;\nUSE `yoga`;\nCREATE TABLE IF NOT EXISTS `yoga`.`ort` (`ortnr` INT NOT NULL, `Ort` VARCHAR(30), PRIMARY KEY (`ortnr`));', 'mysql');
    e.execute("INSERT INTO `yoga`.`ort` (`ortnr`, `Ort`) VALUES ('1', 'Wangen');\nINSERT INTO `yoga`.`ort` (`ortnr`, `Ort`) VALUES ('2', 'Kißlegg');", 'mysql');
    expect(e.execute('SELECT count(*) FROM ort', 'mysql')[0].values).toEqual([[2]]);
  });
});
