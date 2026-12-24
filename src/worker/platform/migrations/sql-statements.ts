export function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = "";
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inBacktickQuote = false;
  let inBracketQuote = false;
  let inLineComment = false;
  let inBlockComment = false;
  let dollarQuoteTag: string | null = null;

  // Trigger / compound block tracking outside strings and comments.
  let seenCreate = false;
  let inCreateTrigger = false;
  let triggerDepth = 0;
  let caseDepth = 0;
  let statementHadTrigger = false;
  let afterDot = false;

  const resetStatementState = () => {
    current = "";
    seenCreate = false;
    inCreateTrigger = false;
    triggerDepth = 0;
    caseDepth = 0;
    statementHadTrigger = false;
    afterDot = false;
  };

  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index]!;
    const next = index + 1 < sql.length ? sql[index + 1] : "";

    if (dollarQuoteTag) {
      if (sql.startsWith(dollarQuoteTag, index)) {
        current += dollarQuoteTag;
        index += dollarQuoteTag.length - 1;
        dollarQuoteTag = null;
      } else {
        current += char;
      }
      continue;
    }

    if (inLineComment) {
      current += char;
      if (char === "\n") inLineComment = false;
      continue;
    }

    if (inBlockComment) {
      if (char === "*" && next === "/") {
        current += "*/";
        index += 1;
        inBlockComment = false;
      } else {
        current += char;
      }
      continue;
    }

    if (inSingleQuote) {
      if (char === "'" && next === "'") {
        current += char + next;
        index += 1;
        continue;
      }
      if (char === "'") inSingleQuote = false;
      current += char;
      continue;
    }

    if (inDoubleQuote) {
      if (char === '"' && next === '"') {
        current += char + next;
        index += 1;
        continue;
      }
      if (char === '"') inDoubleQuote = false;
      current += char;
      continue;
    }

    if (inBacktickQuote) {
      if (char === "`" && next === "`") {
        current += char + next;
        index += 1;
        continue;
      }
      if (char === "`") inBacktickQuote = false;
      current += char;
      continue;
    }

    if (inBracketQuote) {
      if (char === "]") inBracketQuote = false;
      current += char;
      continue;
    }

    if (char === "-" && next === "-") {
      inLineComment = true;
      current += char;
      continue;
    }

    if (char === "/" && next === "*") {
      inBlockComment = true;
      current += "/*";
      index += 1;
      continue;
    }

    if (char === "$") {
      const dollarQuoteMatch = sql.slice(index).match(
        /^\$[A-Za-z_][A-Za-z0-9_]*\$|^\$\$/,
      );
      if (dollarQuoteMatch) {
        dollarQuoteTag = dollarQuoteMatch[0];
        current += dollarQuoteTag;
        index += dollarQuoteTag.length - 1;
        afterDot = false;
        continue;
      }
    }

    // String/identifier quoting uses the SQL standard doubled-quote escape
    // (`''`, `""`, `` `` ``) and SQLite `[...]`, NOT a backslash escape.
    if (char === "'") {
      inSingleQuote = true;
      afterDot = false;
      current += char;
      continue;
    }
    if (char === '"') {
      inDoubleQuote = true;
      afterDot = false;
      current += char;
      continue;
    }
    if (char === "`") {
      inBacktickQuote = true;
      afterDot = false;
      current += char;
      continue;
    }
    if (char === "[") {
      inBracketQuote = true;
      afterDot = false;
      current += char;
      continue;
    }

    if (/[A-Za-z_]/.test(char)) {
      let end = index + 1;
      while (end < sql.length && /[A-Za-z0-9_]/.test(sql[end]!)) {
        end += 1;
      }
      const rawWord = sql.slice(index, end);
      const word = rawWord.toUpperCase();
      current += rawWord;
      index = end - 1;

      if (!afterDot) {
        if (!inCreateTrigger && !statementHadTrigger) {
          if (word === "CREATE") {
            seenCreate = true;
          } else if (seenCreate && (word === "TEMP" || word === "TEMPORARY")) {
            // Keep seenCreate active across CREATE TEMP / TEMPORARY TRIGGER.
          } else if (seenCreate && word === "TRIGGER") {
            inCreateTrigger = true;
            statementHadTrigger = true;
            seenCreate = false;
          } else {
            seenCreate = false;
          }
        } else if (inCreateTrigger) {
          if (word === "BEGIN" && triggerDepth === 0) {
            triggerDepth = 1;
          } else if (word === "CASE" && triggerDepth > 0) {
            caseDepth += 1;
          } else if (word === "END") {
            if (caseDepth > 0) {
              caseDepth -= 1;
            } else if (triggerDepth > 0) {
              triggerDepth -= 1;
              if (triggerDepth === 0) {
                inCreateTrigger = false;
              }
            }
          }
        }
      }
      afterDot = false;
      continue;
    }

    if (char === ".") {
      afterDot = true;
      current += char;
      continue;
    }

    if (!/\s/.test(char)) {
      afterDot = false;
      if (char !== ";") seenCreate = false;
    }

    current += char;
    if (char === ";") {
      if (inCreateTrigger || triggerDepth > 0) {
        continue;
      }
      const trimmed = current.trim();
      if (!trimmed || /^;+$/u.test(trimmed)) {
        resetStatementState();
        continue;
      }
      statements.push(
        statementHadTrigger ? trimmed : trimmed.replace(/;+$/u, ""),
      );
      resetStatementState();
    }
  }

  const trailing = current.trim();
  if (trailing && !/^;+$/u.test(trailing)) {
    statements.push(
      statementHadTrigger ? trailing : trailing.replace(/;+$/u, ""),
    );
  }
  return statements;
}

export function stripLeadingSqlComments(statement: string): string {
  return statement
    .split("\n")
    .filter((line) => !line.trim().startsWith("--"))
    .join("\n")
    .trim();
}
