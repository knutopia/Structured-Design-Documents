import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { expect, it } from "vitest";

const root = path.resolve(".");
const permitted = /^(?:bundle\/v[^/]+\/examples\/|examples\/rendered\/v[^/]+\/|tests\/fixtures\/)/;

function forbiddenInputs(text: string): string[] {
  const source = ts.createSourceFile("test.ts", text, ts.ScriptTarget.Latest, true);
  const failures: string[] = [];
  function visit(node: ts.Node): void {
    if (ts.isStringLiteralLike(node)) {
      const value = node.text.replaceAll("\\\\", "/");
      if (value.endsWith(".sdd")) {
        const relative = path.relative(root, path.resolve(value)).replaceAll("\\\\", "/");
        const parent = node.parent;
        const declaredSource = ts.isPropertyAssignment(parent) && parent.name.getText(source) === "source";
        const directRead = ts.isCallExpression(parent) && parent.arguments[0] === node &&
          /(?:readFile|readFileSync|proofFile)$/.test(parent.expression.getText(source));
        // Constructed in-memory names and temporary documents need no disk fixture.
        const repositoryInput = !relative.startsWith("../") &&
          (existsSync(path.resolve(value)) || declaredSource || directRead);
        if (repositoryInput && !permitted.test(relative)) failures.push(value);
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return failures;
}

it("keeps default test document inputs in canonical examples or test fixtures", () => {
  const visited = new Set<string>();
  const violations: string[] = [];
  function inspect(file: string): void {
    if (visited.has(file)) return;
    visited.add(file);
    const text = readFileSync(file, "utf8");
    violations.push(...forbiddenInputs(text).map(input => path.relative(root, file) + " → " + input));
    const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    for (const statement of source.statements) {
      if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier)) continue;
      const specifier = statement.moduleSpecifier.text;
      if (!specifier.startsWith(".")) continue;
      const dependency = path.resolve(path.dirname(file), specifier.replace(/\.js$/, ".ts"));
      if (dependency.startsWith(path.join(root, "tests") + path.sep) && existsSync(dependency)) inspect(dependency);
    }
  }
  function inspectDirectory(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) inspectDirectory(file);
      else if (/\.(?:spec|test)\.ts$/.test(entry.name)) inspect(file);
    }
  }
  inspectDirectory(path.join(root, "tests"));
  expect(violations, "Use a canonical example or a fixture under tests/fixtures for a disk input.").toEqual([]);
});

it("rejects a root document declaration even after the file is moved", () => {
  const name = ["accidental", "exploration.sdd"].join("-");
  expect(forbiddenInputs('const fixture = { source: "' + name + '" };')).toEqual([name]);
  expect(forbiddenInputs('readFile("real_world_exploration/' + name + '")')).toHaveLength(1);
});

it("allows fixture paths and names used only for in-memory compilation", () => {
  expect(forbiddenInputs('readFile("tests/fixtures/render/example.sdd"); compileSource({path: "memory.sdd", text: input});')).toEqual([]);
});
