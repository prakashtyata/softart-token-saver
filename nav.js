// Lightweight, dependency-free structural code navigation ("nav" layer).
// Inspired by Token Savior's symbol/call-graph navigation, reduced to what a
// single JS plugin can do reliably: an outline index of symbols per file,
// symbol search, and reference lookup. No OpenCode imports here.

import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync, existsSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve, sep } from "node:path";

export const SOURCE_EXTENSIONS = new Set([
  ".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts",
  ".py", ".go", ".rs", ".java", ".kt", ".kts", ".rb", ".php", ".cs",
  ".c", ".h", ".cc", ".cpp", ".hpp", ".swift", ".scala", ".sh", ".bash", ".ps1", ".vue", ".svelte",
]);

const SKIP_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "out", ".next", ".nuxt", ".svelte-kit",
  "coverage", "vendor", "target", ".cache", ".turbo", ".vercel", "__pycache__",
  ".venv", "venv", ".idea", ".vscode", ".output", "tmp", "temp",
]);

const MAX_FILES = 2000;
const MAX_FILE_BYTES = 160_000;
const MAX_SYMBOLS_PER_FILE = 80;
const MAX_EDGES = 20000;
const MAX_GRAPH_TEXT_CHARS = 32_000_000;
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;
export const INDEX_VERSION = 3;

const JS_EXT = new Set([".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx", ".mts", ".cts", ".vue", ".svelte"]);
const C_EXT = new Set([".c", ".h", ".cc", ".cpp", ".hpp"]);

const CONTROL_WORDS = new Set([
  "if", "for", "while", "switch", "catch", "return", "function", "else", "do", "try",
  "new", "typeof", "await", "throw", "with", "super", "constructor", "import", "export",
]);

function cleanName(name) {
  return typeof name === "string" ? name.trim() : "";
}

function extractJsLike(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 300) continue;
    let m;
    if ((m = /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/.exec(line))) {
      out.push({ name: m[2], kind: "function", line: i + 1, exported: Boolean(m[1]) });
    } else if ((m = /^(export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      out.push({ name: m[2], kind: "class", line: i + 1, exported: Boolean(m[1]) });
    } else if ((m = /^(export\s+)?(?:declare\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/.exec(line))) {
      out.push({ name: m[2], kind: "type", line: i + 1, exported: Boolean(m[1]) });
    } else if ((m = /^(export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s*)?(?:function\b|\([^)]*\)\s*(?::[^=]+)?=>|[A-Za-z_$][\w$]*\s*=>)/.exec(line))) {
      out.push({ name: m[2], kind: "function", line: i + 1, exported: Boolean(m[1]) });
    } else if ((m = /^ {2,}(?:static\s+|public\s+|private\s+|protected\s+|readonly\s+|override\s+|async\s+|get\s+|set\s+|\*\s*)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{\s*$/.exec(line))) {
      if (!CONTROL_WORDS.has(m[1]) && isClassBodyContext(lines, i)) {
        out.push({ name: m[1], kind: "method", line: i + 1, exported: false });
      }
    }
  }
  return out;
}

// A rough check that the nearest less-indented declaration is a class, so
// object literals and plain blocks do not produce fake methods.
function isClassBodyContext(lines, index) {
  const indent = lines[index].length - lines[index].trimStart().length;
  for (let i = index - 1; i >= 0 && i >= index - 200; i--) {
    const line = lines[i];
    if (!line.trim()) continue;
    const own = line.length - line.trimStart().length;
    if (own >= indent) continue;
    return /(?:^|\s)(?:class|interface|object)\s+[A-Za-z_$]/.test(line) || /\bclass\s*\{/.test(line) || /^\s*class\b/.test(line);
  }
  return false;
}

function extractPython(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 300) continue;
    let m;
    if ((m = /^(\s*)(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(line))) {
      out.push({ name: m[2], kind: m[1].length > 0 ? "method" : "function", line: i + 1, exported: true });
    } else if ((m = /^(\s*)class\s+([A-Za-z_]\w*)/.exec(line))) {
      out.push({ name: m[2], kind: "class", line: i + 1, exported: true });
    }
  }
  return out;
}

function extractGo(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_]\w*)\s*[\[(]/.exec(line))) {
      out.push({ name: m[1], kind: /^func\s+\(/.test(line) ? "method" : "function", line: i + 1, exported: /^[A-Z]/.test(m[1]) });
    } else if ((m = /^type\s+([A-Za-z_]\w*)\s+(struct|interface)/.exec(line))) {
      out.push({ name: m[1], kind: "type", line: i + 1, exported: /^[A-Z]/.test(m[1]) });
    }
  }
  return out;
}

function extractRust(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;
    if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:default\s+)?(?:const\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)/.exec(line))) {
      out.push({ name: m[1], kind: /^\s+/.test(line) ? "method" : "function", line: i + 1, exported: /^\s*pub\b/.test(line) });
    } else if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|mod)\s+([A-Za-z_]\w*)/.exec(line))) {
      out.push({ name: m[1], kind: "type", line: i + 1, exported: /^\s*pub\b/.test(line) });
    } else if ((m = /^\s*(?:pub(?:\([^)]*\))?\s+)?impl(?:<[^>]*>)?\s+(?:[A-Za-z_][\w:<>]*\s+for\s+)?([A-Za-z_]\w*)/.exec(line))) {
      out.push({ name: m[1], kind: "impl", line: i + 1, exported: false });
    }
  }
  return out;
}

function extractJvmLike(text) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 300) continue;
    let m;
    if ((m = /^\s*(?:(?:public|private|protected|internal|static|final|abstract|sealed|open|data|enum|annotation|inner|export|default)\s+)*(?:class|interface|enum|record|object)\s+([A-Za-z_]\w*)/.exec(line))) {
      out.push({ name: m[1], kind: "type", line: i + 1, exported: !/private/.test(line) });
    } else if ((m = /^\s{2,}(?:(?:public|private|protected|internal|static|final|abstract|override|suspend|synchronized|native|virtual|async|inline|operator)\s+)*(?:fun\s+)?(?:<[^>]+>\s*)?(?:[A-Za-z_][\w<>\[\],.?]*\s+)?([A-Za-z_]\w*)\s*\([^;]*$/.exec(line))) {
      if (!CONTROL_WORDS.has(m[1]) && !/^(class|interface|enum|record|object|if|for|while|switch|catch|return|new)\b/.test(line.trim())) {
        out.push({ name: m[1], kind: "method", line: i + 1, exported: !/private/.test(line) });
      }
    }
  }
  return out;
}

function extractDynamic(text, patterns) {
  const out = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.length > 300) continue;
    for (const [regex, kind] of patterns) {
      const m = regex.exec(line);
      if (m && !CONTROL_WORDS.has(m[1])) {
        out.push({ name: m[1], kind, line: i + 1, exported: true });
        break;
      }
    }
  }
  return out;
}

const RUBY_PATTERNS = [
  [/^\s*def\s+(?:self\.)?([A-Za-z_]\w*[?!]?)/, "method"],
  [/^\s*(?:class|module)\s+([A-Za-z_]\w*)/, "class"],
];
const PHP_PATTERNS = [
  [/^\s*(?:(?:public|private|protected|static|final|abstract)\s+)*function\s+&?\s*([A-Za-z_]\w*)/, "function"],
  [/^\s*(?:(?:final|abstract|readonly)\s+)*(?:class|interface|trait|enum)\s+([A-Za-z_]\w*)/, "class"],
];
const SHELL_PATTERNS = [
  [/^\s*(?:function\s+)?([A-Za-z_][\w-]*)\s*\(\s*\)\s*\{?/, "function"],
];
const C_PATTERNS = [
  [/^(?:static\s+|inline\s+|extern\s+|virtual\s+|constexpr\s+|const\s+|unsigned\s+|signed\s+|struct\s+)*[A-Za-z_][\w:<>]*[\s*&]+([A-Za-z_]\w*)\s*\([^;]*$/, "function"],
  [/^\s*(?:class|struct|enum(?:\s+class)?|union|namespace)\s+([A-Za-z_]\w*)\s*[{:;]?/, "type"],
  [/^\s*(?:typedef\s+)?(?:struct|enum)\s+([A-Za-z_]\w*)/, "type"],
];
const SWIFT_PATTERNS = [
  [/^\s*(?:(?:public|private|fileprivate|internal|open|static|final|override|class|mutating|async)\s+)*func\s+([A-Za-z_]\w*)/, "function"],
  [/^\s*(?:(?:public|private|fileprivate|internal|open|final)\s+)*(?:class|struct|enum|protocol|actor)\s+([A-Za-z_]\w*)/, "type"],
];
const SQL_PATTERNS = [
  [/^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:TABLE|VIEW|FUNCTION|PROCEDURE|INDEX|TYPE)\s+(?:IF\s+NOT\s+EXISTS\s+)?([A-Za-z_][\w.]*)/i, "type"],
];

/** Extract symbols from one source file's text. */
export function extractSymbols(text, filePath) {
  const ext = extname(filePath).toLowerCase();
  let symbols = [];
  if (JS_EXT.has(ext)) symbols = extractJsLike(text);
  else if (ext === ".py") symbols = extractPython(text);
  else if (ext === ".go") symbols = extractGo(text);
  else if (ext === ".rs") symbols = extractRust(text);
  else if ([".java", ".kt", ".kts", ".cs", ".scala"].includes(ext)) symbols = extractJvmLike(text);
  else if (ext === ".rb") symbols = extractDynamic(text, RUBY_PATTERNS);
  else if (ext === ".php") symbols = extractDynamic(text, PHP_PATTERNS);
  else if (ext === ".sh" || ext === ".bash" || ext === ".ps1") symbols = extractDynamic(text, SHELL_PATTERNS);
  else if (C_EXT.has(ext)) symbols = extractDynamic(text, C_PATTERNS);
  else if (ext === ".swift") symbols = extractDynamic(text, SWIFT_PATTERNS);

  const seen = new Set();
  const out = [];
  for (const symbol of symbols) {
    const name = cleanName(symbol.name);
    if (!name || name.length > 80) continue;
    const key = `${symbol.line}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ name, kind: symbol.kind, line: symbol.line, exported: Boolean(symbol.exported) });
    if (out.length >= MAX_SYMBOLS_PER_FILE) break;
  }
  return out;
}

function toPosix(value) {
  return value.split(sep).join("/");
}

function collectSourceFiles(root) {
  const files = [];
  const stack = [root];
  let visited = 0;
  while (stack.length && files.length < MAX_FILES && visited < 20000) {
    const dir = stack.pop();
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const entry of entries) {
      visited++;
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(join(dir, entry.name));
        continue;
      }
      if (!entry.isFile()) continue;
      const ext = extname(entry.name).toLowerCase();
      if (!SOURCE_EXTENSIONS.has(ext)) continue;
      files.push(join(dir, entry.name));
      if (files.length >= MAX_FILES) break;
    }
  }
  return files.sort();
}

const CALL_RE = /\b([A-Za-z_$][\w$]*)\s*\(/g;

/** Call sites in a file: `{ name, line }` for `name(` / `.name(` occurrences. */
export function extractCallSites(text) {
  const out = [];
  const seen = new Set();
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    CALL_RE.lastIndex = 0;
    let match;
    while ((match = CALL_RE.exec(line)) !== null) {
      const name = match[1];
      if (name.length < 2 || CONTROL_WORDS.has(name)) continue;
      const key = `${i + 1}:${name}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ name, line: i + 1 });
    }
  }
  return out;
}

/** Import specifiers for JS/TS (`from`, `require`, dynamic import) and Python. */
export function extractImportSpecifiers(text, filePath) {
  const ext = extname(filePath).toLowerCase();
  const out = [];
  if (JS_EXT.has(ext)) {
    const re = /(?:from\s+|require\(\s*|import\(\s*|import\s+)["']([^"']+)["']/g;
    let match;
    while ((match = re.exec(text)) !== null) out.push(match[1]);
  } else if (ext === ".py") {
    const re = /^\s*(?:from|import)\s+([\w.]+)/gm;
    let match;
    while ((match = re.exec(text)) !== null) out.push(match[1]);
  }
  return [...new Set(out)];
}

function resolveImportTarget(fromRelPath, specifier, fileSet) {
  if (specifier.startsWith(".")) {
    const dir = dirname(fromRelPath);
    const base = toPosix(join(dir, specifier));
    const candidates = [
      base,
      ...[".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".py"].map((ext) => base + ext),
      `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`, `${base}/index.jsx`, `${base}/__init__.py`,
    ];
    for (const candidate of candidates) if (fileSet.has(candidate)) return candidate;
    return null;
  }
  const parts = specifier.split("/").filter(Boolean);
  if (parts.length >= 2) {
    const candidate = `${parts[0]}/${parts.slice(1).join("/")}.py`;
    if (fileSet.has(candidate)) return candidate;
  }
  return null;
}

/** Build graph edges (calls + imports) from indexed files and their texts. */
function buildEdges(files, texts) {
  const byName = new Map();
  for (const file of files) {
    for (const symbol of file.symbols) {
      const list = byName.get(symbol.name) ?? [];
      list.push({ path: file.path, line: symbol.line, kind: symbol.kind, name: symbol.name });
      byName.set(symbol.name, list);
    }
  }
  const fileSet = new Set(files.map((f) => f.path));
  const edges = [];
  const seenEdge = new Set();
  const pushEdge = (edge) => {
    const key = `${edge.from} ${edge.to} ${edge.kind}`;
    if (seenEdge.has(key) || edges.length >= MAX_EDGES) return;
    seenEdge.add(key);
    edges.push(edge);
  };
  for (let fi = 0; fi < files.length; fi++) {
    const file = files[fi];
    const text = texts[fi];
    if (typeof text !== "string") continue;
    const defsByLine = new Map();
    for (const sym of file.symbols) {
      if (!defsByLine.has(sym.line)) defsByLine.set(sym.line, new Set());
      defsByLine.get(sym.line).add(sym.name);
    }
    const callerAt = (line) => {
      let caller = null;
      for (const symbol of file.symbols) {
        if (symbol.line <= line) caller = symbol;
        else break;
      }
      return caller && typeof caller.name === "string" && caller.name.length > 0 ? `${file.path}:${caller.name}` : file.path;
    };
    for (const call of extractCallSites(text)) {
      // Skip the definition occurrence itself, but keep other calls on the
      // same line (one-liner bodies like `function f() { return g(); }`).
      if (defsByLine.get(call.line)?.has(call.name)) continue;
      const defs = (byName.get(call.name) ?? []).filter((d) => typeof d.name === "string" && d.name.length > 0);
      if (defs.length === 0) continue;
      const from = callerAt(call.line);
      const confidence = defs.length === 1 ? "EXTRACTED" : "AMBIGUOUS";
      for (const def of defs.slice(0, 3)) {
        const to = `${def.path}:${def.name}`;
        if (to === from) continue;
        pushEdge({ from, to, kind: "call", confidence, file: file.path, line: call.line });
      }
    }
    for (const specifier of extractImportSpecifiers(text, file.path)) {
      const target = resolveImportTarget(file.path, specifier, fileSet);
      if (target && target !== file.path) {
        pushEdge({ from: file.path, to: target, kind: "import", confidence: "EXTRACTED", file: file.path, line: 1 });
      }
    }
  }
  return edges;
}

/** Build a fresh symbol + graph index for a workspace root. */
export function buildIndex(root, options = {}) {
  const absRoot = resolve(root);
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const fileList = options.files ?? collectSourceFiles(absRoot);
  const files = [];
  const texts = [];
  let symbolCount = 0;
  let textChars = 0;
  for (const file of fileList) {
    let stat;
    try {
      stat = statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > maxFileBytes) continue;
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\u0000")) continue;
    const symbols = extractSymbols(text, file);
    symbolCount += symbols.length;
    files.push({
      path: toPosix(relative(absRoot, file)),
      size: stat.size,
      mtimeMs: Math.round(stat.mtimeMs),
      symbols,
    });
    textChars += text.length;
    texts.push(textChars <= MAX_GRAPH_TEXT_CHARS ? text : null);
  }
  const edges = buildEdges(files, texts);
  return { version: INDEX_VERSION, root: absRoot, builtAt: Date.now(), files, symbolCount, edges };
}

/** Load a cached index when it is fresh, otherwise rebuild and persist it. */
export function loadIndex(root, options = {}) {
  const absRoot = resolve(root);
  const cacheFile = options.cacheFile;
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
  const force = options.force === true;
  if (cacheFile && !force && existsSync(cacheFile)) {
    try {
      const cached = JSON.parse(readFileSync(cacheFile, "utf8"));
      if (
        cached &&
        cached.version === INDEX_VERSION &&
        cached.root === absRoot &&
        Array.isArray(cached.files) &&
        typeof cached.builtAt === "number" &&
        Date.now() - cached.builtAt <= maxAgeMs
      ) {
        return { index: cached, cached: true };
      }
    } catch {
      // fall through to rebuild
    }
  }
  const index = buildIndex(absRoot, options);
  if (cacheFile) {
    try {
      mkdirSync(dirname(cacheFile), { recursive: true });
      writeFileSync(cacheFile, JSON.stringify(index), "utf8");
    } catch {
      // Cache persistence is best effort.
    }
  }
  return { index, cached: false };
}

function fileMatches(file, query) {
  if (!query) return true;
  return file.path.toLowerCase().includes(query.toLowerCase());
}

function formatSymbol(file, symbol) {
  return `${file.path}:${symbol.line} ${symbol.kind} ${symbol.name}`;
}

function regexFromQuery(query) {
  if (typeof query === "string" && query.length > 2 && query.startsWith("/") && query.endsWith("/")) {
    try {
      return new RegExp(query.slice(1, -1), "i");
    } catch {
      return null;
    }
  }
  return null;
}

function clamp(text, maxChars) {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(0, maxChars - 70))}\n[... nav output truncated to ${maxChars} chars ...]`;
}

/** Run a nav query against an index. Returns a compact plain-text report. */
function graphNodeMap(index) {
  const nodes = new Map();
  const ensure = (id) => {
    if (!nodes.has(id)) {
      const colon = id.lastIndexOf(":");
      const isSymbol = colon > 0 && !id.slice(0, colon).includes("://");
      const path = isSymbol ? id.slice(0, colon) : id;
      const name = isSymbol ? id.slice(colon + 1) : basename(path);
      const safeName = name && name !== "undefined" ? name : basename(path);
      nodes.set(id, { id, label: safeName, name: safeName, path, line: 0, kind: isSymbol ? "symbol" : "file" });
    }
    return nodes.get(id);
  };
  for (const file of index?.files ?? []) {
    ensure(file.path);
    for (const symbol of file.symbols ?? []) {
      const id = `${file.path}:${symbol.name}`;
      nodes.set(id, { id, label: symbol.name, name: symbol.name, path: file.path, line: symbol.line, kind: symbol.kind });
    }
  }
  // Drop malformed endpoints (e.g. ":undefined" from a poisoned cache build).
  const edges = (Array.isArray(index?.edges) ? index.edges : []).filter(
    (e) =>
      e &&
      typeof e.from === "string" &&
      typeof e.to === "string" &&
      !e.from.endsWith(":undefined") &&
      !e.to.endsWith(":undefined"),
  );
  for (const edge of edges) {
    ensure(edge.from);
    ensure(edge.to);
  }
  return { nodes, edges };
}

function resolveGraphNode(nodes, query) {
  const q = typeof query === "string" ? query.trim() : "";
  if (!q) return null;
  if (nodes.has(q)) return nodes.get(q);
  const lower = q.toLowerCase();
  let best = null;
  let bestScore = 0;
  for (const node of nodes.values()) {
    let score = 0;
    if (node.kind !== "file" && node.name === q) score = 4;
    else if (node.kind !== "file" && node.name.toLowerCase() === lower) score = 3;
    else if (node.kind !== "file" && node.name.toLowerCase().startsWith(lower)) score = 2;
    else if (node.path.toLowerCase().includes(lower)) score = 1;
    if (score > bestScore) {
      best = node;
      bestScore = score;
      if (score >= 4) break;
    }
  }
  return best;
}

function graphHubs(nodes, edges, limit = 8) {
  const degree = new Map();
  for (const edge of edges) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  return [...degree.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id, deg]) => ({ id, label: nodes.get(id)?.label ?? id, degree: deg }));
}

/**
 * Structured graph queries over the nav index: BFS neighborhood (`graph`),
 * shortest path between two nodes (`path`), and one node's blast radius
 * (`explain`). Returns text `lines` plus structured data for the GUI.
 */
export function graphQuery(index, request = {}) {
  const action = String(request.action || "graph").toLowerCase();
  const depth = Math.max(1, Math.min(3, Math.floor(Number(request.depth) || 2)));
  const { nodes, edges } = graphNodeMap(index);
  const hubs = graphHubs(nodes, edges);
  const outEdges = new Map();
  const inEdges = new Map();
  for (const edge of edges) {
    if (!outEdges.has(edge.from)) outEdges.set(edge.from, []);
    if (!inEdges.has(edge.to)) inEdges.set(edge.to, []);
    outEdges.get(edge.from).push(edge);
    inEdges.get(edge.to).push(edge);
  }
  const summarize = (edge, otherId) => {
    const node = nodes.get(otherId);
    return node
      ? { ...node, edgeKind: edge.kind, confidence: edge.confidence, file: edge.file, line: edge.line }
      : null;
  };
  const neighborsOf = (id) => {
    const callers = (inEdges.get(id) ?? []).map((e) => summarize(e, e.from)).filter(Boolean);
    const callees = (outEdges.get(id) ?? []).map((e) => summarize(e, e.to)).filter(Boolean);
    return { callers, callees };
  };

  if (action === "path") {
    const rawQuery = typeof request.query === "string" ? request.query : "";
    const parts = rawQuery.split(/\s*->\s*|\s*\|\s*/).map((s) => s.trim()).filter(Boolean);
    const a = resolveGraphNode(nodes, parts[0] || "");
    const b = resolveGraphNode(nodes, typeof request.target === "string" && request.target ? request.target : parts[1] || "");
    if (!a || !b) {
      const missing = !a ? parts[0] || "(empty)" : request.target || parts[1] || "(empty)";
      const lines = [`No path: could not resolve "${missing}" to an indexed symbol or file.`];
      return { action, center: a, found: false, path: [], edges: [], hubs, lines };
    }
    const bfs = (directed) => {
      const prev = new Map([[a.id, null]]);
      const queue = [a.id];
      while (queue.length) {
        const cur = queue.shift();
        if (cur === b.id) break;
        const next = directed
          ? (outEdges.get(cur) ?? []).map((e) => e.to)
          : [...(outEdges.get(cur) ?? []).map((e) => e.to), ...(inEdges.get(cur) ?? []).map((e) => e.from)];
        for (const nxt of next) {
          if (!prev.has(nxt)) {
            prev.set(nxt, cur);
            queue.push(nxt);
          }
        }
      }
      if (!prev.has(b.id)) return null;
      const ids = [];
      for (let cur = b.id; cur; cur = prev.get(cur)) ids.unshift(cur);
      return ids;
    };
    const ids = bfs(true) ?? bfs(false);
    if (!ids) {
      return { action, center: a, found: false, path: [a.id, b.id], edges: [], hubs, lines: [`No connection found between ${a.label} and ${b.label} in the indexed graph.`] };
    }
    const pathEdges = [];
    for (let i = 0; i + 1 < ids.length; i++) {
      const edge =
        (outEdges.get(ids[i]) ?? []).find((e) => e.to === ids[i + 1]) ??
        (inEdges.get(ids[i + 1]) ?? []).find((e) => e.from === ids[i]) ??
        (outEdges.get(ids[i + 1]) ?? []).find((e) => e.to === ids[i]) ??
        null;
      if (edge) pathEdges.push(edge);
    }
    const lines = [`Path ${a.label} → ${b.label} (${ids.length - 1} hop(s)):`];
    for (let i = 0; i + 1 < ids.length; i++) {
      const edge = pathEdges[i];
      const from = nodes.get(ids[i]);
      const to = nodes.get(ids[i + 1]);
      lines.push(`  ${from?.label} -> ${to?.label} ${edge ? `${edge.file}:${edge.line} [${edge.confidence}]` : ""}`.trimEnd());
    }
    return { action, center: a, found: true, path: ids, edges: pathEdges, hubs, lines };
  }

  const center =
    resolveGraphNode(nodes, typeof request.query === "string" ? request.query : "") ??
    (hubs[0] ? nodes.get(hubs[0].id) : null);
  if (!center) {
    return { action, center: null, found: false, nodes: [], edges: [], callers: [], callees: [], hubs, lines: ["No indexed symbols yet — run code_nav with refresh=true to build the graph."] };
  }
  const { callers, callees } = neighborsOf(center.id);
  const visited = new Map([[center.id, { depth: 0, edge: null, parent: null }]]);
  const queue = [center.id];
  const bfsEdges = [];
  while (queue.length) {
    const cur = queue.shift();
    const curDepth = visited.get(cur).depth;
    if (curDepth >= depth) continue;
    const adjacent = [];
    for (const e of outEdges.get(cur) ?? []) adjacent.push({ edge: e, next: e.to });
    for (const e of inEdges.get(cur) ?? []) adjacent.push({ edge: e, next: e.from });
    for (const { edge, next } of adjacent) {
      if (visited.has(next)) continue;
      visited.set(next, { depth: curDepth + 1, edge, parent: cur });
      bfsEdges.push(edge);
      queue.push(next);
      if (visited.size >= 80) break;
    }
    if (visited.size >= 80) break;
  }
  const nodeList = [...visited.entries()].map(([id, info]) => ({ ...nodes.get(id), depth: info.depth }));
  const lines = [
    `Graph around ${center.label} (${center.path}${center.line ? ":" + center.line : ""}) — depth ${depth}: ${visited.size} node(s), ${bfsEdges.length} edge(s)`,
  ];
  for (const edge of bfsEdges.slice(0, 60)) {
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    lines.push(`  ${from?.label} -> ${to?.label} ${edge.file}:${edge.line} [${edge.confidence}]`);
  }
  if (action === "explain") {
    lines.length = 0;
    lines.push(`Explain: ${center.label} (${center.path}${center.line ? ":" + center.line : ""}, ${center.kind})`);
    lines.push(`  callers (${callers.length}): ${callers.map((c) => c.label).join(", ") || "none"}`);
    lines.push(`  callees (${callees.length}): ${callees.map((c) => c.label).join(", ") || "none"}`);
    lines.push(`  graph degree: ${callers.length + callees.length} direct edge(s)`);
  }
  return {
    action,
    center,
    found: true,
    depth,
    nodes: nodeList,
    edges: bfsEdges,
    callers,
    callees,
    hubs,
    lines,
    stats: { nodes: visited.size, edges: bfsEdges.length, totalEdges: edges.length, totalNodes: nodes.size },
  };
}

/**
 * Self-contained interactive 3D graph page (Three.js via CDN): orbit/zoom,
 * drag nodes, hover to highlight neighbors, click to inspect, search to fly
 * to a node. Data is embedded; the file works offline except the CDN import.
 */
export function graphHtml(index, request = {}) {
  const result = graphQuery(index, { action: "graph", query: request.query ?? "", depth: request.depth ?? 2 });
  const degree = new Map();
  for (const node of result.nodes ?? []) degree.set(node.id, 0);
  for (const edge of result.edges ?? []) {
    degree.set(edge.from, (degree.get(edge.from) ?? 0) + 1);
    degree.set(edge.to, (degree.get(edge.to) ?? 0) + 1);
  }
  let nodes = (result.nodes ?? []).map((n) => ({ ...n, degree: degree.get(n.id) ?? 0 }));
  nodes.sort((a, b) => b.degree - a.degree);
  if (nodes.length > 220) nodes = nodes.slice(0, 220);
  const keep = new Set(nodes.map((n) => n.id));
  const indexOf = new Map(nodes.map((n, i) => [n.id, i]));
  const edges = (result.edges ?? [])
    .filter((e) => keep.has(e.from) && keep.has(e.to))
    .slice(0, 900)
    .map((e) => ({ s: indexOf.get(e.from), t: indexOf.get(e.to), c: e.confidence, k: e.kind }));
  const data = {
    centerId: result.center ? result.center.id : null,
    nodes: nodes.map((n) => ({ id: n.id, label: n.label, path: n.path, line: n.line, kind: n.kind, degree: n.degree })),
    edges,
  };
  return graphHtmlFromData(data);
}

/** Render the interactive 3D page from pre-shaped { centerId, nodes, edges } data. */
export function graphHtmlFromData(data) {
  let threeJs;
  try {
    const code = readFileSync(new URL("./vendor/three.min.js", import.meta.url), "utf8");
    threeJs = "<script>\n" + code + "\n</script>";
  } catch {
    threeJs = '<script src="https://unpkg.com/three@0.147.0/build/three.min.js"></script>';
  }
  return GRAPH_HTML_TEMPLATE.replace("__GRAPH_DATA__", () => JSON.stringify(data)).replace("__THREE_INLINE__", () => threeJs);
}

const GRAPH_HTML_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>SoftART Code Graph — 3D</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: #0b0b12; color: #e5e7eb; font-family: system-ui, sans-serif; }
  #app { position: fixed; inset: 0; }
  #hud { position: fixed; top: 12px; left: 12px; z-index: 10; background: rgba(17,16,28,.88); border: 1px solid #2d2d3a; border-radius: 12px; padding: 12px 14px; max-width: 340px; }
  #hud h1 { font-size: 15px; margin: 0 0 4px; }
  #hud p { font-size: 12px; color: #9ca3af; margin: 4px 0; line-height: 1.5; }
  #hud input { width: 100%; box-sizing: border-box; margin-top: 8px; padding: 7px 9px; border-radius: 8px; border: 1px solid #2d2d3a; background: #15141e; color: #e5e7eb; }
  #hud button { margin-top: 8px; margin-right: 6px; padding: 6px 10px; border-radius: 8px; border: 1px solid #2d2d3a; background: #1c1b27; color: #e5e7eb; cursor: pointer; }
  #panel { position: fixed; top: 12px; right: 12px; z-index: 10; width: 300px; background: rgba(17,16,28,.92); border: 1px solid #2d2d3a; border-radius: 12px; padding: 12px 14px; font-size: 12px; max-height: calc(100% - 24px); overflow: auto; }
  #panel h2 { font-size: 14px; margin: 0 0 4px; word-break: break-word; }
  #panel .sub { color: #9ca3af; margin-bottom: 8px; word-break: break-all; }
  #panel h3 { font-size: 11px; letter-spacing: .08em; color: #9ca3af; margin: 10px 0 4px; }
  #panel ul { margin: 0; padding-left: 16px; }
  #panel li { margin: 2px 0; cursor: pointer; }
  #panel li:hover { color: #a78bfa; }
  #tip { position: fixed; z-index: 20; pointer-events: none; background: rgba(17,16,28,.95); border: 1px solid #2d2d3a; border-radius: 8px; padding: 6px 9px; font-size: 12px; display: none; }
  #empty { position: fixed; inset: 0; display: none; align-items: center; justify-content: center; z-index: 5; pointer-events: none; }
  #empty div { background: rgba(17,16,28,.92); border: 1px solid #2d2d3a; border-radius: 12px; padding: 16px 20px; font-size: 14px; text-align: center; max-width: 420px; line-height: 1.6; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 5px; margin-right: 5px; }
  @media (max-width: 760px) {
    #hud { max-width: calc(100% - 24px); box-sizing: border-box; }
    #panel { top: auto; bottom: 12px; left: 12px; right: 12px; width: auto; max-height: 36%; }
  }
</style>
__THREE_INLINE__
</head>
<body>
<div id="app"></div>
<div id="hud">
  <h1>SoftART Code Graph — 3D</h1>
  <p>Drag to orbit, scroll to zoom, drag a node to move it, click a node to highlight its connections.</p>
  <p><span class="dot" style="background:#22c55e"></span>EXTRACTED edge
     <span class="dot" style="background:#f59e0b"></span>AMBIGUOUS edge</p>
  <input id="search" type="text" placeholder="Search node name… (Enter to fly)" />
  <button id="reset" type="button">Reset view</button>
  <button id="labels" type="button">Toggle labels</button>
  <button type="button" data-edgefilter="all">All edges</button>
  <button type="button" data-edgefilter="links">Links only</button>
  <button type="button" data-edgefilter="related">Related only</button>
  <button type="button" data-edgefilter="hubs">Spaces only</button>
  <div id="legend" style="margin-top:8px"></div>
</div>
<div id="empty"><div>No nodes to show yet.<br>For the code graph: rebuild the index from the Graph panel.<br>For the memory graph: sync docs into the local brain first.</div></div>
<div id="tip"></div>
<script>
(function () {
"use strict";
var DATA = __GRAPH_DATA__;
var nodes = DATA.nodes;
var edges = DATA.edges;
var byId = {};
nodes.forEach(function (n, i) { byId[n.id] = i; });
if (!nodes.length) { document.getElementById("empty").style.display = "flex"; }

var KIND_COLORS = { "function": 0x7dd3fc, "method": 0xa78bfa, "class": 0xf472b6, "type": 0xfacc15, "file": 0x34d399, "space": 0xfbbf24, "memory": 0x93c5fd, "fact": 0x86efac, "decision": 0xfca5a5, "bug": 0xfb7185, "pattern": 0xc4b5fd, "command": 0x67e8f9 };
function colorFor(kind) { return KIND_COLORS[kind] || 0xe5e7eb; }

var container = document.getElementById("app");
var scene = new THREE.Scene();
scene.background = new THREE.Color(0x0b0b12);
scene.fog = new THREE.FogExp2(0x0b0b12, 0.0045);
var camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 2000);
camera.position.set(55, 42, 75);
var renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(innerWidth, innerHeight);
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
container.appendChild(renderer.domElement);
var orbit = { theta: 0.7, phi: 1.05, radius: 95 };
var target = new THREE.Vector3(0, 0, 0);
var orbiting = false;
var lastX = 0;
var lastY = 0;
function updateCamera() {
  var sp = Math.sin(orbit.phi);
  camera.position.set(
    target.x + orbit.radius * sp * Math.sin(orbit.theta),
    target.y + orbit.radius * Math.cos(orbit.phi),
    target.z + orbit.radius * sp * Math.cos(orbit.theta)
  );
  camera.lookAt(target);
}
scene.add(new THREE.AmbientLight(0xffffff, 0.85));
var light = new THREE.PointLight(0xffffff, 0.9, 0, 0);
light.position.set(60, 80, 60);
scene.add(light);

// init positions clustered by space / top-level folder so communities separate
var pos = [];
var clusterCenters = {};
function clusterCenter(key) {
  if (!clusterCenters[key]) {
    var idx = Object.keys(clusterCenters).length;
    var phi = Math.acos(1 - 2 * (idx + 0.5) / 12);
    var theta = Math.sqrt(12 * Math.PI) * phi;
    clusterCenters[key] = new THREE.Vector3(30 * Math.sin(phi) * Math.cos(theta), 30 * Math.sin(phi) * Math.sin(theta), 30 * Math.cos(phi));
  }
  return clusterCenters[key];
}
nodes.forEach(function (n, i) {
  var key = n.space || (n.path || "").split("/")[0] || "root";
  var c = clusterCenter(key);
  var a = i * 2.399963;
  var rr = 5 + (i % 9);
  pos.push(new THREE.Vector3(c.x + rr * Math.cos(a), c.y + (rr % 5) - 2, c.z + rr * Math.sin(a)));
});
var vel = nodes.map(function () { return new THREE.Vector3(); });

// edges grouped by kind so they can be filtered (links / related / hubs)
var edgeGroups = { links: [], related: [], hubs: [] };
edges.forEach(function (e) {
  var g = e.k === "related" ? "related" : e.k === "space" ? "hubs" : "links";
  edgeGroups[g].push(e);
});
function makeEdgeGroup(list, color, opacity) {
  var geo = new THREE.BufferGeometry();
  var arr = new Float32Array(list.length * 6);
  var colArr = new Float32Array(list.length * 6);
  var c = new THREE.Color(color);
  list.forEach(function (e, i) { colArr.set([c.r, c.g, c.b, c.r, c.g, c.b], i * 6); });
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  geo.setAttribute("color", new THREE.BufferAttribute(colArr, 3));
  var lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: opacity }));
  lines.frustumCulled = false;
  scene.add(lines);
  return { lines: lines, pos: arr, list: list };
}
var groupLines = {
  links: makeEdgeGroup(edgeGroups.links, 0x22c55e, 0.65),
  related: makeEdgeGroup(edgeGroups.related, 0xf59e0b, 0.4),
  hubs: makeEdgeGroup(edgeGroups.hubs, 0x64748b, 0.35),
};
var hlGeo = new THREE.BufferGeometry();
var hlPos = new Float32Array(edges.length * 6);
hlGeo.setAttribute("position", new THREE.BufferAttribute(hlPos, 3));
var hlLines = new THREE.LineSegments(hlGeo, new THREE.LineBasicMaterial({ color: 0xfde047, transparent: true, opacity: 0.95 }));
hlLines.frustumCulled = false;
scene.add(hlLines);

// nodes
function colorForNode(n) { return n.color != null ? n.color : (KIND_COLORS[n.kind] || 0xe5e7eb); }
function sizeFor(n) {
  var d = n.degree || 0;
  return d >= 20 ? 1.9 : d >= 10 ? 1.5 : d >= 5 ? 1.15 : d >= 2 ? 0.85 : 0.55;
}
var sphereGeo = new THREE.SphereGeometry(1, 20, 14);
var meshes = nodes.map(function (n, i) {
  var size = sizeFor(n);
  var mesh = new THREE.Mesh(sphereGeo, new THREE.MeshStandardMaterial({ color: colorForNode(n), roughness: 0.35, metalness: 0.1 }));
  mesh.scale.setScalar(size);
  mesh.position.copy(pos[i]);
  mesh.userData.index = i;
  scene.add(mesh);
  return mesh;
});

// text sprites for well-connected nodes
function makeLabel(text) {
  var canvas = document.createElement("canvas");
  canvas.width = 512; canvas.height = 96;
  var ctx = canvas.getContext("2d");
  ctx.font = "600 40px system-ui, sans-serif";
  ctx.textAlign = "center";
  ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 8;
  ctx.fillStyle = "#f3f4f6";
  ctx.fillText(text.slice(0, 34), 256, 60);
  var tex = new THREE.CanvasTexture(canvas);
  var sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
  sprite.scale.set(11, 2.06, 1);
  return sprite;
}
var labelGroup = new THREE.Group();
scene.add(labelGroup);
var labels = nodes.map(function (n, i) {
  if ((n.degree || 0) < 5 && n.id !== DATA.centerId) return null;
  var s = makeLabel(n.label);
  labelGroup.add(s);
  return s;
});

// adjacency
var adj = nodes.map(function () { return []; });
edges.forEach(function (e) { adj[e.s].push(e.t); adj[e.t].push(e.s); });

var tip = document.getElementById("tip");
var selected = -1;
function select(i) {
  selected = i;
}


var raycaster = new THREE.Raycaster();
var pointer = new THREE.Vector2();
var hovered = -1;
var dragging = -1;
var dragPlane = new THREE.Plane();
var dragPoint = new THREE.Vector3();
function pick(ev) {
  pointer.x = (ev.clientX / innerWidth) * 2 - 1;
  pointer.y = -(ev.clientY / innerHeight) * 2 + 1;
  raycaster.setFromCamera(pointer, camera);
  var hits = raycaster.intersectObjects(meshes);
  return hits.length ? hits[0].object.userData.index : -1;
}
renderer.domElement.addEventListener("pointermove", function (ev) {
  if (dragging >= 0) {
    raycaster.ray.intersectPlane(dragPlane, dragPoint);
    if (dragPoint) pos[dragging].copy(dragPoint);
    return;
  }
  if (orbiting) {
    orbit.theta -= (ev.clientX - lastX) * 0.005;
    orbit.phi = Math.max(0.15, Math.min(Math.PI - 0.15, orbit.phi - (ev.clientY - lastY) * 0.005));
    lastX = ev.clientX;
    lastY = ev.clientY;
    return;
  }
  var i = pick(ev);
  hovered = i;
  if (i >= 0) {
    var n = nodes[i];
    tip.style.display = "block";
    tip.style.left = (ev.clientX + 12) + "px";
    tip.style.top = (ev.clientY + 12) + "px";
    tip.textContent = n.label + " — " + n.path + ":" + n.line;
    renderer.domElement.style.cursor = "pointer";
  } else {
    tip.style.display = "none";
    renderer.domElement.style.cursor = "";
  }
});
renderer.domElement.addEventListener("pointerdown", function (ev) {
  var i = pick(ev);
  if (i >= 0) {
    dragging = i;
    var normal = new THREE.Vector3();
    camera.getWorldDirection(normal);
    dragPlane.setFromNormalAndCoplanarPoint(normal, pos[i]);
    select(i);
  } else {
    orbiting = true;
    lastX = ev.clientX;
    lastY = ev.clientY;
  }
});
renderer.domElement.addEventListener("wheel", function (ev) {
  ev.preventDefault();
  orbit.radius = Math.max(18, Math.min(280, orbit.radius * Math.exp(ev.deltaY * 0.001)));
}, { passive: false });
addEventListener("pointerup", function () { dragging = -1; orbiting = false; });
renderer.domElement.addEventListener("click", function (ev) {
  var i = pick(ev);
  if (i >= 0) select(i);
});
document.getElementById("search").addEventListener("keydown", function (ev) {
  if (ev.key !== "Enter") return;
  var q = ev.target.value.toLowerCase();
  var found = nodes.findIndex(function (n) { return n.label.toLowerCase().includes(q) || n.id.toLowerCase().includes(q); });
  if (found >= 0) { select(found); target.copy(pos[found]); }
});
document.getElementById("reset").addEventListener("click", function () {
  orbit.theta = 0.7; orbit.phi = 1.05; orbit.radius = 95; target.set(0, 0, 0);
});
document.getElementById("labels").addEventListener("click", function () { labelGroup.visible = !labelGroup.visible; });
if (DATA.centerId && byId[DATA.centerId] !== undefined) select(byId[DATA.centerId]);

if (DATA.meta && Array.isArray(DATA.meta.spaces) && DATA.meta.spaces.length) {
  var legend = document.getElementById("legend");
  legend.innerHTML = DATA.meta.spaces.map(function (s) {
    var hex = "#" + (s.color >>> 0).toString(16).padStart(6, "0");
    return '<span class="dot" style="background:' + hex + '"></span>' + s.name + " (" + s.count + ") ";
  }).join("<br>");
}
document.querySelectorAll("[data-edgefilter]").forEach(function (btn) {
  btn.addEventListener("click", function () {
    var mode = btn.dataset.edgefilter;
    groupLines.links.visible = mode === "all" || mode === "links";
    groupLines.related.visible = mode === "all" || mode === "related";
    groupLines.hubs.visible = mode === "all" || mode === "hubs";
  });
});
addEventListener("resize", function () {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

var tmp = new THREE.Vector3();
function stepPhysics() {
  var i; var j; var d; var f;
  for (i = 0; i < nodes.length; i++) {
    for (j = i + 1; j < nodes.length; j++) {
      tmp.subVectors(pos[i], pos[j]);
      var distSq = Math.max(4, tmp.lengthSq());
      var force = Math.min(0.6, 260 / distSq);
      tmp.normalize().multiplyScalar(force * 0.14);
      vel[i].add(tmp); vel[j].sub(tmp);
    }
  }
  edges.forEach(function (e) {
    tmp.subVectors(pos[e.t], pos[e.s]);
    var len = Math.max(0.001, tmp.length());
    var diff = (len - 15) * 0.012;
    tmp.normalize().multiplyScalar(diff);
    vel[e.s].add(tmp); vel[e.t].sub(tmp);
  });
  for (i = 0; i < nodes.length; i++) {
    vel[i].multiplyScalar(0.82);
    vel[i].add(tmp.copy(pos[i]).multiplyScalar(-0.0015));
    if (i !== dragging) pos[i].add(vel[i]);
  }
}
function syncMeshes() {
  var hlCount = 0;
  for (var i = 0; i < nodes.length; i++) {
    meshes[i].position.copy(pos[i]);
    var s = meshes[i].scale.x;
    var target = sizeFor(nodes[i]) * (i === selected || i === hovered ? 1.5 : 1);
    meshes[i].scale.setScalar(s + (target - s) * 0.2);
    if (labels[i]) labels[i].position.copy(pos[i]).y += meshes[i].scale.x + 1.6;
  }
  Object.keys(groupLines).forEach(function (gk) {
    var g = groupLines[gk];
    g.list.forEach(function (e, k) {
      g.pos.set([pos[e.s].x, pos[e.s].y, pos[e.s].z, pos[e.t].x, pos[e.t].y, pos[e.t].z], k * 6);
    });
    g.lines.geometry.attributes.position.needsUpdate = true;
  });
  edges.forEach(function (e) {
    if (selected >= 0 && (e.s === selected || e.t === selected)) {
      hlPos.set([pos[e.s].x, pos[e.s].y, pos[e.s].z, pos[e.t].x, pos[e.t].y, pos[e.t].z], hlCount * 6);
      hlCount++;
    }
  });
  hlGeo.setDrawRange(0, hlCount * 2);
  hlGeo.attributes.position.needsUpdate = true;
}
function animate() {
  requestAnimationFrame(animate);
  stepPhysics();
  syncMeshes();
  updateCamera();
  renderer.render(scene, camera);
}
animate();
})();
</script>
</body>
</html>
`;

export function queryIndex(index, request = {}) {
  const action = String(request.action || "symbol").toLowerCase();
  const query = typeof request.query === "string" ? request.query.trim() : "";
  const maxResults = Math.max(1, Math.min(120, Math.floor(Number(request.limit) || 40)));
  const maxChars = Math.max(800, Math.min(12000, Math.floor(Number(request.maxChars) || 5000)));
  const files = index?.files ?? [];

  if (action === "stats") {
    const symbolCount = files.reduce((sum, file) => sum + file.symbols.length, 0);
    const edgeCount = Array.isArray(index.edges) ? index.edges.length : 0;
    return clamp(
      `Indexed ${files.length} source file(s), ${symbolCount} symbol(s), ${edgeCount} graph edge(s) under ${index.root}\nBuilt at ${new Date(index.builtAt).toISOString()}${edgeCount ? "" : "\n(Re-run with refresh=true to build graph edges.)"}`,
      maxChars,
    );
  }

  if (action === "graph" || action === "path" || action === "explain") {
    const result = graphQuery(index, { ...request, action });
    return clamp(result.lines.join("\n"), maxChars);
  }

  if (action === "outline" || action === "file") {
    const matched = files.filter((file) => fileMatches(file, query));
    if (!matched.length) return `No indexed file matches "${query}".`;
    const out = [];
    for (const file of matched.slice(0, action === "file" ? 1 : 12)) {
      out.push(`${file.path} (${file.symbols.length} symbols)`);
      for (const symbol of file.symbols.slice(0, action === "outline" && query ? 60 : 30)) {
        out.push(`  ${symbol.line} ${symbol.kind} ${symbol.name}`);
      }
    }
    if (matched.length > 12 && action !== "file") out.push(`... and ${matched.length - 12} more file(s)`);
    return clamp(out.join("\n"), maxChars);
  }

  if (action === "symbol") {
    if (!query) return "query is required for action=symbol";
    const regex = regexFromQuery(query);
    const needle = query.toLowerCase();
    const hits = [];
    for (const file of files) {
      for (const symbol of file.symbols) {
        const match = regex ? regex.test(symbol.name) : symbol.name.toLowerCase().includes(needle);
        if (!match) continue;
        const score = symbol.name.toLowerCase() === needle ? 3 : symbol.name.toLowerCase().startsWith(needle) ? 2 : 1;
        hits.push({ score, file, symbol });
      }
    }
    if (!hits.length) return `No symbol matches "${query}".`;
    hits.sort((a, b) => b.score - a.score || a.symbol.name.localeCompare(b.symbol.name));
    const out = hits.slice(0, maxResults).map((hit) => formatSymbol(hit.file, hit.symbol));
    if (hits.length > maxResults) out.push(`... and ${hits.length - maxResults} more match(es)`);
    return clamp(out.join("\n"), maxChars);
  }

  if (action === "refs" || action === "references" || action === "callers") {
    if (!query) return "query is required for action=refs";
    const safe = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`\\b${safe}\\b`, "g");
    const hits = [];
    for (const file of files) {
      if (hits.length >= maxResults * 2) break;
      let text;
      try {
        text = readFileSync(join(index.root, file.path), "utf8");
      } catch {
        continue;
      }
      const lines = text.split(/\r?\n/);
      const isDefinition = new Set(file.symbols.filter((s) => s.name === query).map((s) => s.line));
      for (let i = 0; i < lines.length; i++) {
        if (isDefinition.has(i + 1)) continue;
        wordRe.lastIndex = 0;
        if (!wordRe.test(lines[i])) continue;
        const preview = lines[i].trim().slice(0, 140);
        hits.push(`${file.path}:${i + 1}: ${preview}`);
        if (hits.length >= maxResults) break;
      }
    }
    if (!hits.length) return `No references to "${query}" found in indexed files.`;
    return clamp(hits.join("\n"), maxChars);
  }

  return `Unknown nav action "${action}". Use stats, outline, symbol, refs, graph, path, or explain.`;
}

/** Default cache file path for a workspace under dataDir. */
export function navCacheFile(dataDir, root) {
  const abs = resolve(root);
  const key = basename(abs).replace(/[^a-zA-Z0-9_-]/g, "-").toLowerCase() || "root";
  let hash = 0;
  const lower = abs.toLowerCase();
  for (let i = 0; i < lower.length; i++) hash = (hash * 31 + lower.charCodeAt(i)) >>> 0;
  return join(dataDir, "nav", `${key}-${hash.toString(36)}.json`);
}
