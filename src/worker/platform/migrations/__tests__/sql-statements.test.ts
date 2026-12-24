import { test } from "bun:test";
import { assertEquals } from "@takos/test/assert";

import { splitSqlStatements } from "../sql-statements.ts";

test("splitSqlStatements splits multiple statements while preserving quoted semicolons", () => {
  const statements = splitSqlStatements(`
    CREATE TABLE demo (id INTEGER PRIMARY KEY, note TEXT);
    INSERT INTO demo (note) VALUES ('hello; world');
    UPDATE demo SET note = 'done' WHERE id = 1;
  `);

  assertEquals(statements, [
    "CREATE TABLE demo (id INTEGER PRIMARY KEY, note TEXT)",
    "INSERT INTO demo (note) VALUES ('hello; world')",
    "UPDATE demo SET note = 'done' WHERE id = 1",
  ]);
});

test("splitSqlStatements ignores empty statements", () => {
  const statements = splitSqlStatements(" ; SELECT 1; ; ");

  assertEquals(statements, ["SELECT 1"]);
});

test("splitSqlStatements handles doubled-quote escapes (no backslash escape)", () => {
  // Standard SQL `''` escape inside a literal must NOT terminate the literal.
  assertEquals(
    splitSqlStatements("INSERT INTO t (v) VALUES ('it''s; fine'); SELECT 1"),
    ["INSERT INTO t (v) VALUES ('it''s; fine')", "SELECT 1"],
  );
});

test("splitSqlStatements treats trailing backslash in a literal as data, not an escape", () => {
  // A literal ending in `\` before the closing quote must still close the
  // string; the previous backslash-escape logic left the parser in-string and
  // merged the next statement into it.
  assertEquals(
    splitSqlStatements("INSERT INTO t (p) VALUES ('C:\\'); SELECT 2"),
    ["INSERT INTO t (p) VALUES ('C:\\')", "SELECT 2"],
  );
});

test("splitSqlStatements handles doubled double-quote in identifiers", () => {
  assertEquals(
    splitSqlStatements('SELECT "weird""col" FROM t; SELECT 3'),
    ['SELECT "weird""col" FROM t', "SELECT 3"],
  );
});

test("splitSqlStatements preserves CREATE TEMP/TEMPORARY TRIGGER with nested CASE..END and qualified NEW.end/OLD.begin", () => {
  const sql = `
    CREATE TEMPORARY TRIGGER trg_audit AFTER UPDATE ON items
    BEGIN
      INSERT INTO audit(val, flag, prev_begin)
      VALUES (
        CASE WHEN NEW.end > 0 THEN NEW.end ELSE 0 END,
        CASE WHEN OLD.case IS NOT NULL THEN 1 ELSE 0 END,
        OLD.begin
      );
      UPDATE items SET touched = 1 WHERE id = NEW.id;
    END;
    CREATE TEMP TRIGGER trg_del AFTER DELETE ON items
    BEGIN
      DELETE FROM audit WHERE val = OLD.end;
    END;
    SELECT 42;
  `;

  const statements = splitSqlStatements(sql);
  assertEquals(statements.length, 3);
  assertEquals(
    statements[0]!.startsWith("CREATE TEMPORARY TRIGGER trg_audit"),
    true,
  );
  assertEquals(statements[0]!.endsWith("END;"), true);
  assertEquals(statements[1]!.startsWith("CREATE TEMP TRIGGER trg_del"), true);
  assertEquals(statements[1]!.endsWith("END;"), true);
  assertEquals(statements[2], "SELECT 42");
});

test("splitSqlStatements handles 3-char /*/ inside block comments and ignores extra BEGIN inside trigger bodies", () => {
  const blockSql = "/*/; SELECT 1; */ SELECT 2; /**/ SELECT 3;";
  assertEquals(splitSqlStatements(blockSql), [
    "/*/; SELECT 1; */ SELECT 2",
    "/**/ SELECT 3",
  ]);

  const triggerSql = `
    CREATE TRIGGER trg_begin AFTER INSERT ON items
    BEGIN
      UPDATE items SET note = begin WHERE id = NEW.id;
    END;
    SELECT 99;
  `;
  const statements = splitSqlStatements(triggerSql);
  assertEquals(statements.length, 2);
  assertEquals(statements[0]!.startsWith("CREATE TRIGGER trg_begin"), true);
  assertEquals(statements[0]!.endsWith("END;"), true);
  assertEquals(statements[1], "SELECT 99");
});
