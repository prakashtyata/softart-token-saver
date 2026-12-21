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
const DEFAULT_MAX_AGE_MS = 5 * 60 * 1000;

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

/** Build a fresh symbol index for a workspace root. */
export function buildIndex(root, options = {}) {
  const absRoot = resolve(root);
  const maxFileBytes = options.maxFileBytes ?? MAX_FILE_BYTES;
  const fileList = options.files ?? collectSourceFiles(absRoot);
  const files = [];
  let symbolCount = 0;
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
  }
  return { root: absRoot, builtAt: Date.now(), files, symbolCount };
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
export function queryIndex(index, request = {}) {
  const action = String(request.action || "symbol").toLowerCase();
  const query = typeof request.query === "string" ? request.query.trim() : "";
  const maxResults = Math.max(1, Math.min(120, Math.floor(Number(request.limit) || 40)));
  const maxChars = Math.max(800, Math.min(12000, Math.floor(Number(request.maxChars) || 5000)));
  const files = index?.files ?? [];

  if (action === "stats") {
    const symbolCount = files.reduce((sum, file) => sum + file.symbols.length, 0);
    return clamp(
      `Indexed ${files.length} source file(s), ${symbolCount} symbol(s) under ${index.root}\nBuilt at ${new Date(index.builtAt).toISOString()}`,
      maxChars,
    );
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

  return `Unknown nav action "${action}". Use stats, outline, symbol, or refs.`;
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
