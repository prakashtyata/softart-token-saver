import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, extractSymbols, loadIndex, navCacheFile, queryIndex } from "../nav.js";

function makeProject() {
  const root = mkdtempSync(join(tmpdir(), "softart-nav-"));
  mkdirSync(join(root, "src"), { recursive: true });
  mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
  writeFileSync(
    join(root, "src", "util.ts"),
    [
      "export function helperFunction(x: number) {",
      "  return x + 1;",
      "}",
      "",
      "export class Widget {",
      "  render() {",
      "    return helperFunction(1);",
      "  }",
      "  async loadData(id: string) {",
      "    return id;",
      "  }",
      "}",
      "",
      "export interface WidgetOptions {",
      "  size: number;",
      "}",
      "const arrowFn = (a: number) => a * 2;",
      "export const exportedArrow = () => helperFunction(2);",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "src", "app.py"),
    ["class Service:", "    def run(self):", "        return helper()", "", "def helper():", "    return 1", ""].join("\n"),
  );
  writeFileSync(join(root, "src", "main.go"), "package main\nfunc main() {\n}\ntype Config struct{}\n");
  writeFileSync(join(root, "src", "lib.rs"), "pub fn run_it() {}\nstruct Thing;\nimpl Thing {\n    fn method_a(&self) {}\n}\n");
  writeFileSync(join(root, "node_modules", "pkg", "index.js"), "export function ignoredThing() {}\n");
  writeFileSync(join(root, "src", "notes.txt"), "not source\n");
  return root;
}

test("extractSymbols finds functions, classes, methods and types", () => {
  const ts = extractSymbols(
    "export function a() {}\nexport default class B {}\nconst c = () => 1;\nexport const d = async () => 2;\ninterface E {}\n",
    "x.ts",
  );
  const names = ts.map((s) => `${s.kind}:${s.name}`);
  assert.deepEqual(names, ["function:a", "class:B", "function:c", "function:d", "type:E"]);
  assert.equal(ts[0].exported, true);

  const py = extractSymbols("class A:\n    def run(self):\n        pass\ndef top():\n    pass\n", "m.py");
  assert.deepEqual(py.map((s) => `${s.kind}:${s.name}`), ["class:A", "method:run", "function:top"]);
  const go = extractSymbols("func main() {}\nfunc (s *Srv) Serve() {}\ntype T struct{}\n", "m.go");
  assert.deepEqual(go.map((s) => `${s.kind}:${s.name}`), ["function:main", "method:Serve", "type:T"]);
  const rs = extractSymbols("pub fn go_now() {}\nstruct S;\nimpl S {\n    fn step(&self) {}\n}\n", "m.rs");
  assert.deepEqual(rs.map((s) => `${s.kind}:${s.name}`), ["function:go_now", "type:S", "impl:S", "method:step"]);
});

test("buildIndex walks source files, skips node_modules, and answers outline/symbol/refs queries", () => {
  const root = makeProject();
  try {
    const index = buildIndex(root);
    assert.deepEqual(index.files.map((f) => f.path).sort(), ["src/app.py", "src/lib.rs", "src/main.go", "src/util.ts"]);
    const util = index.files.find((f) => f.path === "src/util.ts");
    assert.deepEqual(util.symbols.map((s) => s.name), [
      "helperFunction",
      "Widget",
      "render",
      "loadData",
      "WidgetOptions",
      "arrowFn",
      "exportedArrow",
    ]);

    const symbol = queryIndex(index, { action: "symbol", query: "widget" });
    assert.match(symbol, /src\/util\.ts:5 class Widget/);
    assert.match(symbol, /src\/util\.ts:14 type WidgetOptions/);

    const outline = queryIndex(index, { action: "outline", query: "util" });
    assert.match(outline, /^src\/util\.ts \(7 symbols\)/);
    assert.match(outline, /\n {2}1 function helperFunction/);

    const regex = queryIndex(index, { action: "symbol", query: "/^load/" });
    assert.equal(regex.trim(), "src/util.ts:9 method loadData");

    const refs = queryIndex(index, { action: "refs", query: "helperFunction" });
    assert.match(refs, /src\/util\.ts:7: return helperFunction\(1\);/);
    assert.match(refs, /src\/util\.ts:18: export const exportedArrow/);
    assert.doesNotMatch(refs, /src\/util\.ts:1:/);

    assert.match(queryIndex(index, { action: "stats" }), /Indexed 4 source file\(s\)/);
    assert.match(queryIndex(index, { action: "symbol", query: "doesNotExist" }), /No symbol matches/);
    assert.match(queryIndex(index, { action: "nope" }), /Unknown nav action/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadIndex caches to disk and refreshes when forced", () => {
  const root = makeProject();
  try {
    const cacheFile = navCacheFile(join(root, ".cache"), root);
    const first = loadIndex(root, { cacheFile });
    assert.equal(first.cached, false);
    const second = loadIndex(root, { cacheFile });
    assert.equal(second.cached, true);
    assert.equal(second.index.files.length, 4);

    writeFileSync(join(root, "src", "extra.js"), "export function addedLater() {}\n");
    const forced = loadIndex(root, { cacheFile, force: true });
    assert.equal(forced.cached, false);
    assert.equal(forced.index.files.length, 5);
    assert.match(queryIndex(forced.index, { action: "symbol", query: "addedLater" }), /src\/extra\.js:1 function addedLater/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
