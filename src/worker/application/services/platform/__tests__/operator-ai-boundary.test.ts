// The operator pays for `env.AI` and `env.VECTORIZE`, so product code gets them
// from `openOperatorAi`, which names an account and checks its app membership.
import { Glob } from "bun";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import ts from "typescript";

const SOURCE_ROOT = resolve(import.meta.dir, "../../../../..");
const BINDINGS = new Set(["AI", "VECTORIZE"]);

const READERS = new Set([
  // Checks the account and hands out the model and the index.
  "worker/application/services/platform/operator-ai-authorization.ts",
  // Reports whether they are bound; it never calls them.
  "worker/platform/runtime-capabilities.ts",
]);

/** Each place that takes a binding out of an object: `x.AI`, `x["AI"]`, `{ AI }`. */
function bindingReads(source: string): string[] {
  const file = ts.createSourceFile("source.ts", source, ts.ScriptTarget.Latest, true);
  const reads: string[] = [];
  const check = (node: ts.Node, name: ts.Node | undefined) => {
    if (
      name && (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) &&
      BINDINGS.has(name.text)
    ) {
      const { line } = file.getLineAndCharacterOfPosition(node.getStart());
      reads.push(`${line + 1}: ${node.getText()}`);
    }
  };
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node)) check(node, node.name);
    if (ts.isElementAccessExpression(node)) check(node, node.argumentExpression);
    if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
      const name = node.propertyName ?? node.name;
      check(node, ts.isComputedPropertyName(name) ? name.expression : name);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return reads;
}

test("product code reaches the model and the vector index only through openOperatorAi", async () => {
  const readers: string[] = [];
  const violations: string[] = [];
  for await (const path of new Glob("**/*.{ts,tsx}").scan({ cwd: SOURCE_ROOT })) {
    if (/(^|\/)__tests__\/|[._]test\.tsx?$/u.test(path)) continue;
    const source = await readFile(resolve(SOURCE_ROOT, path), "utf8");
    if (!/\b(?:AI|VECTORIZE)\b/u.test(source)) continue;
    const reads = bindingReads(source);
    if (reads.length === 0) continue;
    if (READERS.has(path)) readers.push(path);
    else violations.push(...reads.map((read) => `${path}:${read}`));
  }
  expect(violations).toEqual([]);
  // The allowlist names files that exist and still need it.
  expect(readers.sort()).toEqual([...READERS].sort());
});

test("the scan sees every way to read a binding and ignores types and setup", () => {
  for (const source of [
    "await env.AI.run(model, input);",
    "await c.env?.VECTORIZE?.query(vector);",
    "(env as any).AI.run(model, input);",
    'env["AI"].run(model, input);',
    "env[`VECTORIZE`].upsert([]);",
    "const { AI } = env;",
    "const { AI: model, ...rest } = env;",
    'const { "VECTORIZE": index } = env;',
    'const { ["AI"]: model } = env;',
    "function embed({ env: { AI } }: Context) {}",
  ]) {
    expect({ source, reads: bindingReads(source).length }).toEqual({ source, reads: 1 });
  }
  for (const source of [
    'type Model = Env["AI"];',
    'type Bound = Pick<Env, "AI" | "VECTORIZE">;',
    "const env = { AI: binding, VECTORIZE: index };",
    "// env.AI.run",
  ]) {
    expect({ source, reads: bindingReads(source) }).toEqual({ source, reads: [] });
  }
});
