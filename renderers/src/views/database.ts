import initSqlJs from "sql.js/dist/sql-wasm-browser.js";
import { plainTable, showTables } from "./sheet";
import type { Table } from "../lib/table";
import { OpenError, type Opener } from "../view";

const LIMIT = 5000;

export const open: Opener = async ({ bytes }, root) => {
  const sql = await initSqlJs({ locateFile: () => "sql-wasm.wasm" });
  const db = new sql.Database(bytes);
  const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;
  let names: string[];
  try {
    names = (db.exec("select name from sqlite_master where type in ('table','view') and name not like 'sqlite_%' order by name")[0]?.values ?? []).map(([name]) => String(name));
  } catch {
    throw new OpenError("damaged", "This database is damaged or locked with a password.");
  }
  if (!names.length) throw new OpenError("empty", "This database has no tables.");
  const cache = new Map<number, Table>();
  const load = (index: number) => {
    const known = cache.get(index);
    if (known) return known;
    const name = names[index]!;
    let result;
    try {
      result = db.exec(`select * from ${quote(name)} limit ${LIMIT}`)[0];
    } catch {
      // Views can depend on functions this copy of SQLite doesn't have.
    }
    const columns = result?.columns ?? db.exec(`pragma table_info(${quote(name)})`)[0]?.values.map((row) => String(row[1])) ?? [];
    const rows = (result?.values ?? []).map((row) => row.map((value) => (value === null ? "" : value instanceof Uint8Array ? `${value.length} bytes` : String(value))));
    const table = plainTable(name, rows, columns.length, columns);
    cache.set(index, table);
    return table;
  };
  return showTables(root, names.map((name) => ({ name })), [`Up to ${LIMIT.toLocaleString()} rows of each table are shown.`], load);
};
