import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildIndex, extractSymbols, graphHtml, graphHtmlFromData, graphQuery, loadIndex, navCacheFile, queryIndex } from "../nav.js";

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

test("buildIndex extracts call/import edges with confidence, and graph/path/explain answer from them", () => {
  const root = mkdtempSync(join(tmpdir(), "softart-graph-"));
  try {
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(
      join(root, "src", "auth.ts"),
      ["export function hashPassword(pw: string) { return pw.length; }", "export function login(user: string) { return hashPassword(user); }", ""].join("\n"),
    );
    writeFileSync(
      join(root, "src", "api.ts"),
      [
        'import { login } from "./auth";',
        "export function handleRequest(req: string) {",
        "  return login(req);",
        "}",
        "export function unused() { return 1; }",
        "",
      ].join("\n"),
    );
    const index = buildIndex(root);
    assert.ok(Array.isArray(index.edges) && index.edges.length >= 2, JSON.stringify(index.edges));

    const callEdge = index.edges.find((e) => e.kind === "call" && e.to === "src/auth.ts:hashPassword");
    assert.ok(callEdge, JSON.stringify(index.edges));
    assert.equal(callEdge.confidence, "EXTRACTED");
    assert.equal(callEdge.file, "src/auth.ts");

    const importEdge = index.edges.find((e) => e.kind === "import" && e.to === "src/auth.ts");
    assert.ok(importEdge, JSON.stringify(index.edges));

    // graph BFS around login: callers include handleRequest, callees include hashPassword
    const graph = graphQuery(index, { action: "graph", query: "login", depth: 1 });
    assert.equal(graph.center.name, "login");
    assert.ok(graph.callees.some((n) => n.name === "hashPassword"), JSON.stringify(graph.callees));
    assert.ok(graph.callers.some((n) => n.name === "handleRequest"), JSON.stringify(graph.callers));
    assert.ok(graph.hubs.length > 0);
    assert.match(queryIndex(index, { action: "graph", query: "login", depth: 1 }), /login/);

    // shortest path handleRequest -> hashPassword goes through login
    const path = graphQuery(index, { action: "path", query: "handleRequest -> hashPassword" });
    assert.equal(path.found, true);
    assert.deepEqual(path.path, ["src/api.ts:handleRequest", "src/auth.ts:login", "src/auth.ts:hashPassword"]);
    assert.match(queryIndex(index, { action: "path", query: "handleRequest", target: "hashPassword" }), /Path handleRequest/);

    // explain lists callers/callees
    const explain = graphQuery(index, { action: "explain", query: "login" });
    assert.match(explain.lines.join("\n"), /callers \(1\): handleRequest/);
    assert.match(queryIndex(index, { action: "explain", query: "login" }), /Explain: login/);

    // stats mentions edges; unknown names fail gracefully
    assert.match(queryIndex(index, { action: "stats" }), /graph edge\(s\)/);
    assert.equal(graphQuery(index, { action: "path", query: "login -> doesNotExist" }).found, false);

    // Poisoned-cache regression: ":undefined" endpoints are dropped, never labeled "undefined"
    const poisoned = {
      ...index,
      edges: [
        ...index.edges,
        { from: "src/api.ts:handleRequest", to: "src/auth.ts:undefined", kind: "call", confidence: "EXTRACTED", file: "src/api.ts", line: 3 },
        { from: "src/auth.ts:undefined", to: "src/api.ts:handleRequest", kind: "call", confidence: "EXTRACTED", file: "src/auth.ts", line: 2 },
      ],
    };
    const clean = graphQuery(poisoned, { action: "graph", query: "", depth: 1 });
    assert.ok(clean.center && clean.center.label !== "undefined", JSON.stringify(clean.center));
    assert.ok(clean.hubs.every((h) => h.label && h.label !== "undefined"), JSON.stringify(clean.hubs));
    assert.doesNotMatch(clean.lines.join("\n"), /undefined/);

    // Interactive 3D export embeds the graph and no template placeholder remains
    const html = graphHtml(index, { query: "login", depth: 2 });
    assert.match(html, /SoftART Code Graph — 3D/);
    assert.match(html, /Three\.js Authors|three@0\.147\.0/);
    assert.match(html, /src\/auth\.ts:login/);
    assert.doesNotMatch(html, /__GRAPH_DATA__|__THREE_INLINE__/);
    const emptyHtml = graphHtmlFromData({ centerId: null, nodes: [], edges: [] });
    assert.match(emptyHtml, /id="empty"/);
    assert.match(emptyHtml, /No nodes to show yet/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
