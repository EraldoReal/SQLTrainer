/** True for scripts that build a whole database (e.g. MySQL Workbench / phpMyAdmin dumps). */
export function looksLikeDatabaseScript(sql: string): boolean {
  if (/^\s*(?:--\s*(?:MySQL|MariaDB) dump|--\s*phpMyAdmin SQL Dump|CREATE\s+(?:DATABASE|SCHEMA)\b)/im.test(sql)) {
    return true;
  }
  return /^\s*CREATE\s+TABLE\b/im.test(sql) && /^\s*INSERT\s+(?:IGNORE\s+)?INTO\b/im.test(sql);
}

export function databaseNameFromFile(fileName: string): string {
  return fileName.replace(/\.(sql|sqlite3?|db)$/i, '').trim() || fileName;
}
