// Pure logic for SoftART Token Saver. No OpenCode imports here so it can be
// unit-tested with plain Node.
//
// One plugin that combines:
//  - dynamic context pruning (DCP): dedupe, superseded reads, old errors, budget
//  - openslimedit / opencode-snip: slim tool schemas, compact read/edit output
//  - Token Savior: shell rewrite + output compactors, code nav, project memory
//  - Ponytail: the off / lite / full / ultra band UI (see gui/)

export const PLUGIN_ID = "softart-token-saver";
export const PLUGIN_NAME = "SoftART Token Saver";
export const PLUGIN_VERSION = "2.5.0";
export const TOOL_NAME = "token_saver";
export const RPC_ID = "softart-token-saver";
export const PRESET_NAMES = Object.freeze(["off", "lite", "full", "ultra"]);

// Operation counters shown in the band and the stats tool.
export const OPTIMIZER_KINDS = Object.freeze([
  "toolDescriptions",
  "readCompact",
  "diffRead",
  "editCompact",
  "editRange",
  "shellRewrite",
  "shellCompact",
  "genericCompact",
  "nav",
  "memory",
]);

export const DEFAULT_CONFIG = Object.freeze({
  enabled: true,
  debug: false,
  preset: "full",
  applyToSubAgents: true,
  minSavingsTokens: 12,
  // Extra tool-name globs. Built-in protections (question, todo, subagent,
  // task, skill, token_saver, code_nav, memory) are always applied as well.
  protectedTools: Object.freeze([]),
  protectedFilePatterns: Object.freeze([]),
  readOnlyTools: Object.freeze([
    "read",
    "read_file",
    "view",
    "grep",
    "glob",
    "list",
    "ls",
    "webfetch",
    "fetch",
    "websearch",
    "search",
    "find",
    "codesearch",
  ]),
  // Path patterns whose tool outputs are pruned hardest (any turn, budget-style).
  excludedPaths: Object.freeze([]),
  // Keep the stable system prefix byte-identical for prompt caching: dedupe
  // identical system parts and keep volatile SoftART parts at the end.
  cacheStablePrefix: true,
  // Automatically step the effective preset up/down with context pressure.
  autoPreset: Object.freeze({ enabled: false }),
  // 30-day spend guardrail in USD (0 = off): the band toasts when crossed.
  guardrailMonthlyUsd: 0,
  // Convert attached/read documents to Markdown via the local markitdown CLI.
  markitdown: Object.freeze({ enabled: false }),
  strategies: Object.freeze({
    dedupe: Object.freeze({ enabled: true }),
    supersededReads: Object.freeze({ enabled: true }),
    purgeErrors: Object.freeze({ enabled: true, afterTurns: 3 }),
    budget: Object.freeze({ enabled: true, maxTokens: 50000, keepTurns: 1 }),
  }),
  slim: Object.freeze({
    enabled: true,
    toolDescriptions: true,
    compactReads: true,
    compactEdits: true,
    editLineRanges: true,
    diffReads: true,
    genericCompact: true,
  }),
  shellFilter: Object.freeze({
    enabled: true,
    rewriteCommands: true,
    compactOutput: true,
    failureOnly: false,
    maxLines: 240,
    maxChars: 18000,
  }),
  nav: Object.freeze({ enabled: true }),
  memory: Object.freeze({ enabled: true, injectDigest: true, maxDigestItems: 8, relevanceGate: true, brain: true, autoSync: true }),
});

// Mode presets shown in the band (off / lite / full / ultra). Explicit options
// in opencode.jsonc are layered on top of the selected preset.
export const PRESETS = Object.freeze({
  off: Object.freeze({
    enabled: false,
    minSavingsTokens: 12,
    strategies: Object.freeze({
      dedupe: Object.freeze({ enabled: false }),
      supersededReads: Object.freeze({ enabled: false }),
      purgeErrors: Object.freeze({ enabled: false, afterTurns: 3 }),
      budget: Object.freeze({ enabled: false, maxTokens: 50000, keepTurns: 1 }),
    }),
    slim: Object.freeze({
      enabled: false,
      toolDescriptions: false,
      compactReads: false,
      compactEdits: false,
      editLineRanges: false,
      diffReads: false,
      genericCompact: false,
    }),
    shellFilter: Object.freeze({
      enabled: false,
      rewriteCommands: false,
      compactOutput: false,
      failureOnly: false,
      maxLines: 240,
      maxChars: 18000,
    }),
    nav: Object.freeze({ enabled: false }),
    memory: Object.freeze({ enabled: false, injectDigest: false, maxDigestItems: 8, relevanceGate: false, brain: false, autoSync: false }),
    cacheStablePrefix: false,
    autoPreset: Object.freeze({ enabled: false }),
  }),
  lite: Object.freeze({
    enabled: true,
    minSavingsTokens: 16,
    strategies: Object.freeze({
      dedupe: Object.freeze({ enabled: true }),
      supersededReads: Object.freeze({ enabled: true }),
      purgeErrors: Object.freeze({ enabled: false, afterTurns: 3 }),
      budget: Object.freeze({ enabled: false, maxTokens: 50000, keepTurns: 1 }),
    }),
    slim: Object.freeze({
      enabled: true,
      toolDescriptions: true,
      compactReads: true,
      compactEdits: true,
      editLineRanges: false,
      diffReads: false,
      genericCompact: false,
    }),
    // Conservative: rewrite noisy shell commands before they run, never compact output.
    shellFilter: Object.freeze({
      enabled: true,
      rewriteCommands: true,
      compactOutput: false,
      failureOnly: false,
      maxLines: 240,
      maxChars: 18000,
    }),
    nav: Object.freeze({ enabled: false }),
    memory: Object.freeze({ enabled: true, injectDigest: false, maxDigestItems: 6, relevanceGate: false, brain: false, autoSync: false }),
    cacheStablePrefix: false,
    autoPreset: Object.freeze({ enabled: false }),
  }),
  full: Object.freeze({
    enabled: true,
    minSavingsTokens: 12,
    strategies: Object.freeze({
      dedupe: Object.freeze({ enabled: true }),
      supersededReads: Object.freeze({ enabled: true }),
      purgeErrors: Object.freeze({ enabled: true, afterTurns: 3 }),
      budget: Object.freeze({ enabled: true, maxTokens: 50000, keepTurns: 1 }),
    }),
    slim: Object.freeze({
      enabled: true,
      toolDescriptions: true,
      compactReads: true,
      compactEdits: true,
      editLineRanges: true,
      diffReads: true,
      genericCompact: true,
    }),
    shellFilter: Object.freeze({
      enabled: true,
      rewriteCommands: true,
      compactOutput: true,
      failureOnly: false,
      maxLines: 240,
      maxChars: 18000,
    }),
    nav: Object.freeze({ enabled: true }),
    memory: Object.freeze({ enabled: true, injectDigest: true, maxDigestItems: 8, relevanceGate: true, brain: true, autoSync: true }),
    cacheStablePrefix: true,
    autoPreset: Object.freeze({ enabled: false }),
  }),
  ultra: Object.freeze({
    enabled: true,
    minSavingsTokens: 8,
    strategies: Object.freeze({
      dedupe: Object.freeze({ enabled: true }),
      supersededReads: Object.freeze({ enabled: true }),
      purgeErrors: Object.freeze({ enabled: true, afterTurns: 1 }),
      budget: Object.freeze({ enabled: true, maxTokens: 24000, keepTurns: 1 }),
    }),
    slim: Object.freeze({
      enabled: true,
      toolDescriptions: true,
      compactReads: true,
      compactEdits: true,
      editLineRanges: true,
      diffReads: true,
      genericCompact: true,
    }),
    shellFilter: Object.freeze({
      enabled: true,
      rewriteCommands: true,
      compactOutput: true,
      failureOnly: true,
      maxLines: 120,
      maxChars: 8000,
    }),
    nav: Object.freeze({ enabled: true }),
    memory: Object.freeze({ enabled: true, injectDigest: true, maxDigestItems: 12, relevanceGate: true, brain: true, autoSync: true }),
    cacheStablePrefix: true,
    autoPreset: Object.freeze({ enabled: false }),
  }),
});

export const ALWAYS_PROTECTED_TOOLS = Object.freeze([
  "question",
  "todo",
  "todoread",
  "todowrite",
  "subagent",
  "task",
  "skill",
  "token_saver",
  "code_nav",
  "memory",
  "context_prune",
]);

const SKIPPED_AGENTS = new Set(["title", "compaction", "summary"]);
export const PLACEHOLDER_PREFIX = "[token-saver]";
// Placeholders written by the earlier context-prune plugin are recognized too,
// so both are never pruned twice.
export const LEGACY_PLACEHOLDER_PREFIX = "[context-prune]";
const IGNORED_SIGNATURE_KEYS = new Set(["description", "title", "timeout", "timeout_ms"]);

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

function readBool(value, fallback, name, warn) {
  if (value === undefined) return fallback;
  if (typeof value === "boolean") return value;
  warn(`${name} must be a boolean; using ${fallback}`);
  return fallback;
}

function readInt(value, fallback, name, min, warn) {
  if (value === undefined) return fallback;
  if (typeof value === "number" && Number.isFinite(value)) {
    const next = Math.floor(value);
    if (next >= min) return next;
    warn(`${name} must be an integer >= ${min}; using ${fallback}`);
    return fallback;
  }
  warn(`${name} must be an integer >= ${min}; using ${fallback}`);
  return fallback;
}

function readStringArray(value, fallback, name, warn) {
  if (value === undefined) return [...fallback];
  if (!Array.isArray(value)) {
    warn(`${name} must be an array of strings; using the default`);
    return [...fallback];
  }
  const next = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim().length > 0) next.push(item.trim());
    else warn(`${name} contains a non-string or empty entry; it was skipped`);
  }
  return next;
}

function readStrategy(value, defaults, name, warn) {
  if (value === undefined) return { out: { ...defaults }, source: {} };
  if (typeof value === "boolean") return { out: { ...defaults, enabled: value }, source: {} };
  if (!isObject(value)) {
    warn(`${name} must be an object or boolean; using the preset's settings`);
    return { out: { ...defaults }, source: {} };
  }
  for (const key of Object.keys(value)) {
    if (!(key in defaults)) warn(`${name}.${key} is not a recognized option and was ignored`);
  }
  return { out: { ...defaults }, source: value };
}

function warnUnknownKeys(value, defaults, name, warn) {
  for (const key of Object.keys(value)) {
    if (!(key in defaults)) warn(`${name}.${key} is not a recognized option and was ignored`);
  }
}

/**
 * Validate and merge user options over a mode preset (off / lite / full /
 * ultra). Never throws: invalid values fall back to the preset with a warning.
 */
export function resolveConfig(raw, warn = () => {}) {
  const input = isObject(raw) ? raw : {};
  if (raw !== undefined && !isObject(raw)) warn("options must be an object; using defaults");

  const known = new Set([
    "enabled",
    "debug",
    "preset",
    "applyToSubAgents",
    "minSavingsTokens",
    "protectedTools",
    "protectedFilePatterns",
    "readOnlyTools",
    "strategies",
    "slim",
    "shellFilter",
    "nav",
    "memory",
    "excludedPaths",
    "cacheStablePrefix",
    "autoPreset",
    "guardrailMonthlyUsd",
    "markitdown",
  ]);
  for (const key of Object.keys(input)) {
    if (!known.has(key)) warn(`options.${key} is not a recognized option and was ignored`);
  }

  let preset = DEFAULT_CONFIG.preset;
  if (input.preset !== undefined) {
    if (typeof input.preset === "string" && Object.prototype.hasOwnProperty.call(PRESETS, input.preset)) {
      preset = input.preset;
    } else {
      warn(`preset must be one of ${Object.keys(PRESETS).join(", ")}; using ${preset}`);
    }
  }
  const base = PRESETS[preset];

  const config = {
    enabled: readBool(input.enabled, base.enabled, "enabled", warn),
    debug: readBool(input.debug, DEFAULT_CONFIG.debug, "debug", warn),
    preset,
    applyToSubAgents: readBool(
      input.applyToSubAgents,
      DEFAULT_CONFIG.applyToSubAgents,
      "applyToSubAgents",
      warn,
    ),
    minSavingsTokens: readInt(
      input.minSavingsTokens,
      base.minSavingsTokens,
      "minSavingsTokens",
      0,
      warn,
    ),
    protectedTools: readStringArray(
      input.protectedTools,
      DEFAULT_CONFIG.protectedTools,
      "protectedTools",
      warn,
    ),
    protectedFilePatterns: readStringArray(
      input.protectedFilePatterns,
      DEFAULT_CONFIG.protectedFilePatterns,
      "protectedFilePatterns",
      warn,
    ),
    readOnlyTools: readStringArray(
      input.readOnlyTools,
      DEFAULT_CONFIG.readOnlyTools,
      "readOnlyTools",
      warn,
    ),
    excludedPaths: readStringArray(input.excludedPaths, [], "excludedPaths", warn),
    guardrailMonthlyUsd: readInt(input.guardrailMonthlyUsd, 0, "guardrailMonthlyUsd", 0, warn),
    markitdown: { enabled: false },
    cacheStablePrefix: readBool(
      input.cacheStablePrefix,
      base.cacheStablePrefix ?? false,
      "cacheStablePrefix",
      warn,
    ),
    strategies: {},
    slim: {},
    shellFilter: {},
    nav: {},
    memory: {},
  };

  // --- strategies -----------------------------------------------------------
  const rawStrategies = input.strategies;
  if (rawStrategies !== undefined && !isObject(rawStrategies)) {
    warn("strategies must be an object; using the preset's strategies");
  }
  const strategies = isObject(rawStrategies) ? rawStrategies : {};
  for (const key of Object.keys(strategies)) {
    if (!(key in DEFAULT_CONFIG.strategies)) {
      warn(`strategies.${key} is not a recognized strategy and was ignored`);
    }
  }

  const dedupe = readStrategy(strategies.dedupe, base.strategies.dedupe, "strategies.dedupe", warn);
  config.strategies.dedupe = dedupe.out;
  const superseded = readStrategy(
    strategies.supersededReads,
    base.strategies.supersededReads,
    "strategies.supersededReads",
    warn,
  );
  config.strategies.supersededReads = superseded.out;

  const purge = readStrategy(
    strategies.purgeErrors,
    base.strategies.purgeErrors,
    "strategies.purgeErrors",
    warn,
  );
  config.strategies.purgeErrors = {
    enabled: purge.out.enabled,
    afterTurns: readInt(
      purge.source.afterTurns,
      base.strategies.purgeErrors.afterTurns,
      "strategies.purgeErrors.afterTurns",
      1,
      warn,
    ),
  };

  const budget = readStrategy(strategies.budget, base.strategies.budget, "strategies.budget", warn);
  config.strategies.budget = {
    enabled: budget.out.enabled,
    maxTokens: readInt(
      budget.source.maxTokens,
      base.strategies.budget.maxTokens,
      "strategies.budget.maxTokens",
      1,
      warn,
    ),
    keepTurns: readInt(
      budget.source.keepTurns,
      base.strategies.budget.keepTurns,
      "strategies.budget.keepTurns",
      1,
      warn,
    ),
  };

  // --- slim -----------------------------------------------------------------
  {
    let source = {};
    const value = input.slim;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") {
      source = value
        ? { enabled: true }
        : { enabled: false, toolDescriptions: false, compactReads: false, compactEdits: false, editLineRanges: false };
    } else if (isObject(value)) source = value;
    else warn("slim must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.slim, "slim", warn);
    config.slim = {
      enabled: readBool(source.enabled, base.slim.enabled, "slim.enabled", warn),
      toolDescriptions: readBool(
        source.toolDescriptions,
        base.slim.toolDescriptions,
        "slim.toolDescriptions",
        warn,
      ),
      compactReads: readBool(source.compactReads, base.slim.compactReads, "slim.compactReads", warn),
      compactEdits: readBool(source.compactEdits, base.slim.compactEdits, "slim.compactEdits", warn),
      editLineRanges: readBool(
        source.editLineRanges,
        base.slim.editLineRanges,
        "slim.editLineRanges",
        warn,
      ),
      diffReads: readBool(source.diffReads, base.slim.diffReads ?? false, "slim.diffReads", warn),
      genericCompact: readBool(source.genericCompact, base.slim.genericCompact ?? false, "slim.genericCompact", warn),
    };
  }

  // --- shellFilter ----------------------------------------------------------
  {
    let source = {};
    const value = input.shellFilter;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") {
      source = { enabled: value, rewriteCommands: value, compactOutput: value };
    } else if (isObject(value)) source = value;
    else warn("shellFilter must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.shellFilter, "shellFilter", warn);
    config.shellFilter = {
      enabled: readBool(source.enabled, base.shellFilter.enabled, "shellFilter.enabled", warn),
      rewriteCommands: readBool(
        source.rewriteCommands,
        base.shellFilter.rewriteCommands,
        "shellFilter.rewriteCommands",
        warn,
      ),
      compactOutput: readBool(
        source.compactOutput,
        base.shellFilter.compactOutput,
        "shellFilter.compactOutput",
        warn,
      ),
      failureOnly: readBool(
        source.failureOnly,
        base.shellFilter.failureOnly ?? false,
        "shellFilter.failureOnly",
        warn,
      ),
      maxLines: readInt(source.maxLines, base.shellFilter.maxLines, "shellFilter.maxLines", 20, warn),
      maxChars: readInt(source.maxChars, base.shellFilter.maxChars, "shellFilter.maxChars", 400, warn),
    };
  }

  // --- nav ------------------------------------------------------------------
  {
    let source = {};
    const value = input.nav;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") source = { enabled: value };
    else if (isObject(value)) source = value;
    else warn("nav must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.nav, "nav", warn);
    config.nav = { enabled: readBool(source.enabled, base.nav.enabled, "nav.enabled", warn) };
  }

  // --- memory ---------------------------------------------------------------
  {
    let source = {};
    const value = input.memory;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") source = { enabled: value, injectDigest: value };
    else if (isObject(value)) source = value;
    else warn("memory must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.memory, "memory", warn);
    config.memory = {
      enabled: readBool(source.enabled, base.memory.enabled, "memory.enabled", warn),
      injectDigest: readBool(
        source.injectDigest,
        base.memory.injectDigest,
        "memory.injectDigest",
        warn,
      ),
      maxDigestItems: readInt(
        source.maxDigestItems,
        base.memory.maxDigestItems,
        "memory.maxDigestItems",
        0,
        warn,
      ),
      relevanceGate: readBool(
        source.relevanceGate,
        base.memory.relevanceGate ?? false,
        "memory.relevanceGate",
        warn,
      ),
      brain: readBool(source.brain, base.memory.brain ?? false, "memory.brain", warn),
      autoSync: readBool(source.autoSync, base.memory.autoSync ?? false, "memory.autoSync", warn),
    };
  }

  // --- markitdown -----------------------------------------------------------
  {
    let source = {};
    const value = input.markitdown;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") source = { enabled: value };
    else if (isObject(value)) source = value;
    else warn("markitdown must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.markitdown ?? { enabled: false }, "markitdown", warn);
    config.markitdown = {
      enabled: readBool(source.enabled, base.markitdown?.enabled ?? false, "markitdown.enabled", warn),
    };
  }

  // --- autoPreset -----------------------------------------------------------
  {
    let source = {};
    const value = input.autoPreset;
    if (value === undefined) source = {};
    else if (typeof value === "boolean") source = { enabled: value };
    else if (isObject(value)) source = value;
    else warn("autoPreset must be an object or boolean; using the preset's settings");
    warnUnknownKeys(source, base.autoPreset ?? { enabled: false }, "autoPreset", warn);
    config.autoPreset = {
      enabled: readBool(source.enabled, base.autoPreset?.enabled ?? false, "autoPreset.enabled", warn),
    };
  }

  return config;
}

export function shouldSkipAgent(agent) {
  return typeof agent === "string" && SKIPPED_AGENTS.has(agent.toLowerCase());
}

// ---------------------------------------------------------------------------
// Small utilities

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toolGlobToRegExp(pattern) {
  let source = "";
  for (const char of pattern) {
    if (char === "*") source += ".*";
    else if (char === "?") source += ".";
    else source += escapeRegex(char);
  }
  return new RegExp(`^${source}$`, "i");
}

function pathGlobToRegExp(pattern) {
  let glob = pattern.trim().replace(/\\/g, "/");
  while (glob.startsWith("./")) glob = glob.slice(2);
  let source = "";
  for (let i = 0; i < glob.length; i++) {
    const char = glob[i];
    if (char === "*") {
      if (glob[i + 1] === "*") {
        while (glob[i + 1] === "*") i++;
        if (glob[i + 1] === "/") {
          i++;
          source += "(?:.*/)?";
        } else {
          source += ".*";
        }
      } else {
        source += "[^/]*";
      }
    } else if (char === "?") {
      source += "[^/]";
    } else {
      source += escapeRegex(char);
    }
  }
  return new RegExp(`^${source}$`, "i");
}

function isRelativePathPattern(pattern) {
  const glob = pattern.trim().replace(/\\/g, "/");
  return !glob.startsWith("/") && !glob.startsWith("**") && !/^[a-zA-Z]:/.test(glob);
}

function matchesCompiledTool(name, compiled) {
  if (!name) return false;
  return compiled.some((regex) => regex.test(name));
}

function normalizePath(value) {
  let path = value.trim().replace(/\\/g, "/");
  while (path.startsWith("./")) path = path.slice(2);
  return path;
}

function matchesCompiledPath(paths, compiled) {
  if (paths.length === 0 || compiled.length === 0) return false;
  for (const rawPath of paths) {
    const path = normalizePath(rawPath);
    for (const entry of compiled) {
      if (entry.regex.test(path)) return true;
      if (entry.relative) {
        let slash = path.indexOf("/");
        while (slash !== -1) {
          if (entry.regex.test(path.slice(slash + 1))) return true;
          slash = path.indexOf("/", slash + 1);
        }
      }
    }
  }
  return false;
}

const MARKITDOWN_EXTENSIONS = new Set([".pdf", ".docx", ".pptx", ".xlsx", ".xls", ".html", ".htm", ".csv", ".json", ".xml", ".epub"]);
const MARKITDOWN_MIMES = new Set([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.ms-excel",
  "text/html",
  "application/xhtml+xml",
  "text/csv",
  "application/json",
  "application/xml",
  "text/xml",
  "application/epub+zip",
]);

/** File extension (lowercase, with dot) of a name/URI, or "" when none. */
export function markitdownExtension(name) {
  const clean = String(name || "").split(/[?#]/)[0];
  const match = /\.([a-z0-9]+)$/i.exec(clean);
  return match ? "." + match[1].toLowerCase() : "";
}

/** True when a filename or a message file-part looks like a convertible document. */
export function isMarkitdownDocument(candidate) {
  if (typeof candidate === "string") return MARKITDOWN_EXTENSIONS.has(markitdownExtension(candidate));
  if (!candidate || typeof candidate !== "object") return false;
  const mime = String(candidate.mime ?? "").trim().toLowerCase();
  if (MARKITDOWN_MIMES.has(mime)) return true;
  const label = candidate.name ?? candidate.filename ?? candidate.uri ?? candidate.url ?? candidate.path ?? "";
  return MARKITDOWN_EXTENSIONS.has(markitdownExtension(label));
}

/** Local filesystem path carried by a file part (file:// URI or path-ish fields). */
export function localPathFromFilePart(part) {
  if (!part || typeof part !== "object") return null;
  const uri = part.uri ?? part.url;
  if (typeof uri === "string" && uri.startsWith("file://")) {
    try {
      let pathname = decodeURIComponent(new URL(uri).pathname);
      if (/^\/[a-zA-Z]:/.test(pathname)) pathname = pathname.slice(1);
      return pathname || null;
    } catch {
      return null;
    }
  }
  for (const key of ["path", "filepath", "filePath", "filename", "name"]) {
    const value = part[key];
    if (typeof value === "string" && value.trim() && (/[\\/]/.test(value) || markitdownExtension(value))) return value.trim();
  }
  return null;
}

export function estimateTokens(text) {
  return typeof text === "string" && text.length > 0 ? Math.ceil(text.length / 4) : 0;
}

/** Cheap stable hash (FNV-1a) — identifies one output across dispatches. */
function hashText(text) {
  let hash = 0x811c9dc5;
  const str = typeof text === "string" ? text : "";
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/** Identity of one transcript output across repeated dispatches (unique counting). */
function entryKey(entry) {
  return `${entry.signature ?? entry.qualifiedName ?? ""}\u0000${entry.turn ?? 0}\u0000${hashText(entry.outputText)}`;
}

function stringifyValue(value) {
  if (typeof value === "string") return value;
  if (value === undefined) return "";
  try {
    return JSON.stringify(value) ?? String(value);
  } catch {
    return String(value);
  }
}

export function toolResultToText(result) {
  if (!result || typeof result !== "object") return "";
  switch (result.type) {
    case "text":
    case "json":
    case "error":
      return stringifyValue(result.value);
    case "content":
      if (!Array.isArray(result.value)) return stringifyValue(result.value);
      return result.value
        .map((item) => {
          if (item && item.type === "text") return typeof item.text === "string" ? item.text : "";
          if (item && item.type === "file") {
            return `[file mime=${item.mime ?? "?"} name=${item.name ?? "?"} uri=${item.uri ?? "?"}]`;
          }
          return stringifyValue(item);
        })
        .filter(Boolean)
        .join("\n");
    default:
      return stringifyValue(result.value);
  }
}

function hasMediaContent(result) {
  return (
    result?.type === "content" &&
    Array.isArray(result.value) &&
    result.value.some((item) => item && item.type === "file")
  );
}

function normalizeInput(input) {
  if (Array.isArray(input)) return input.map(normalizeInput);
  if (isObject(input)) {
    const out = {};
    for (const key of Object.keys(input).sort()) {
      if (IGNORED_SIGNATURE_KEYS.has(key)) continue;
      const value = input[key];
      if (value === undefined || value === null) continue;
      out[key] = normalizeInput(value);
    }
    return out;
  }
  return input;
}

function signatureFor(qualifiedName, input) {
  try {
    return `${qualifiedName}\u0000${JSON.stringify(normalizeInput(input)) ?? "undefined"}`;
  } catch {
    return `${qualifiedName}\u0000${String(input)}`;
  }
}

const PATH_KEYS = /^(file|filepath|file_path|path|paths|target|directory|dir|filename|workdir|workingdirectory|cwd)$/i;

function collectPaths(value, out, depth = 0) {
  if (depth > 6 || value === null || value === undefined) return;
  if (Array.isArray(value)) {
    for (const item of value) collectPaths(item, out, depth + 1);
    return;
  }
  if (!isObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child === "string") {
      if (PATH_KEYS.test(key) && child.trim()) out.push(child);
    } else {
      collectPaths(child, out, depth + 1);
    }
  }
}

const HINT_KEYS = [
  "filePath",
  "file_path",
  "path",
  "file",
  "command",
  "cmd",
  "pattern",
  "query",
  "url",
  "prompt",
  "description",
  "name",
  "id",
];

function shorten(value, max) {
  const collapsed = value.replace(/\s+/g, " ").trim();
  if (collapsed.length <= max) return collapsed;
  return `${collapsed.slice(0, Math.max(0, max - 1))}…`;
}

function inputHint(input) {
  if (typeof input === "string") return shorten(input, 60);
  if (!isObject(input)) return "";
  for (const key of HINT_KEYS) {
    const value = input[key];
    if (typeof value === "string" && value.trim()) return shorten(value, 60);
  }
  for (const value of Object.values(input)) {
    if (typeof value === "string" && value.trim()) return shorten(value, 60);
  }
  return "";
}

function qualifyName(name, namespace) {
  if (!namespace) return name;
  return `${namespace}_${name}`;
}

function formatTokenCount(tokens) {
  if (tokens >= 1000) return `${(tokens / 1000).toFixed(1)}k`;
  return String(tokens);
}

// ---------------------------------------------------------------------------
// Transcript scanning

/**
 * Collect every assistant tool call and every tool result from an outbound
 * transcript. Tolerant of missing or unexpected shapes.
 */
export function scanTranscript(messages) {
  const calls = new Map();

  for (const message of messages) {
    if (!message || !Array.isArray(message.content)) continue;
    if (message.role !== "assistant") continue;
    for (const part of message.content) {
      if (!part || part.type !== "tool-call" || typeof part.id !== "string") continue;
      calls.set(part.id, {
        name: typeof part.name === "string" ? part.name : "",
        namespace: typeof part.namespace === "string" ? part.namespace : "",
        input: part.input,
        providerExecuted: part.providerExecuted === true,
      });
    }
  }

  const userMessages = messages.filter((message) => message && message.role === "user").length;
  const entries = [];
  let turn = 0;
  for (let messageIndex = 0; messageIndex < messages.length; messageIndex++) {
    const message = messages[messageIndex];
    if (!message) continue;
    if (message.role === "user") {
      turn++;
      continue;
    }
    if (!Array.isArray(message.content)) continue;
    if (message.role !== "tool") continue;
    for (let partIndex = 0; partIndex < message.content.length; partIndex++) {
      const part = message.content[partIndex];
      if (!part || part.type !== "tool-result" || typeof part.id !== "string") continue;
      const result = part.result;
      if (!result || typeof result !== "object") continue;
      const call = calls.get(part.id);
      const knownTypes = new Set(["text", "json", "error", "content"]);
      if (!knownTypes.has(result.type)) continue;
      const name = call?.name || (typeof part.name === "string" ? part.name : "");
      const namespace = call?.namespace ?? (typeof part.namespace === "string" ? part.namespace : "");
      const outputText = toolResultToText(result);
      entries.push({
        messageIndex,
        partIndex,
        callId: part.id,
        linked: Boolean(call),
        name,
        namespace,
        qualifiedName: qualifyName(name, namespace),
        input: call?.input,
        providerExecuted: call?.providerExecuted === true || part.providerExecuted === true,
        running: part.running === true,
        isError: result.type === "error",
        hasMedia: hasMediaContent(result),
        resultType: result.type,
        outputText,
        turn,
      });
    }
  }

  return { entries, calls, userMessages, currentTurn: userMessages };
}

// ---------------------------------------------------------------------------
// Pruning planner

function placeholderFor(entry, reason, currentTurn) {
  const label = entry.label;
  const tokens = `~${formatTokenCount(entry.originalTokens)} tokens`;
  switch (reason) {
    case "dedupe":
      return `${PLACEHOLDER_PREFIX} Omitted duplicate ${label} output (${tokens}); an identical newer result is kept below.`;
    case "supersededReads":
      return `${PLACEHOLDER_PREFIX} Omitted ${label} output (${tokens}); a newer call with the same input is kept below. Re-run if needed.`;
    case "purgeErrors":
      // NOTE: intentionally static text — a relative "N turns ago" changes
      // every dispatch and busts the provider prompt cache from this point on.
      return `${PLACEHOLDER_PREFIX} Omitted old error output from ${label} (${tokens}).`;
    case "budget":
      return `${PLACEHOLDER_PREFIX} Omitted old ${label} output (${tokens}, turn ${entry.turn}) to save context. Re-run if needed.`;
    default:
      return `${PLACEHOLDER_PREFIX} Output omitted to save context.`;
  }
}

function replacementFor(entry) {
  if (entry.isError) return { type: "error", value: entry.placeholder };
  return { type: "text", value: entry.placeholder };
}

function emptyByReason() {
  return { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 };
}

/**
 * Compute a pruned copy of an outbound transcript. The input messages are
 * never mutated. Stored history is untouched because this only runs on the
 * request object's `context` hook.
 *
 * @param {Array} messages
 * @param {ReturnType<typeof resolveConfig>} config
 */
export function pruneTranscript(messages, config) {
  const result = {
    messages,
    stats: {
      toolResults: 0,
      rawTokens: 0,
      finalTokens: 0,
      savedTokens: 0,
      missedTokens: 0,
      pruneEvents: [],
      missedEvents: [],
      preview: [],
      excludedCount: 0,
      prunedCount: 0,
      byReason: emptyByReason(),
      byReasonTokens: emptyByReason(),
      currentTurn: 0,
    },
  };
  if (!Array.isArray(messages) || messages.length === 0) return result;

  const scan = scanTranscript(messages);
  const { entries, currentTurn } = scan;
  result.stats.toolResults = entries.length;
  result.stats.currentTurn = currentTurn;

  const protectedToolRes = [...ALWAYS_PROTECTED_TOOLS, ...config.protectedTools].map(toolGlobToRegExp);
  const protectedPathCompiled = config.protectedFilePatterns.map((pattern) => ({
    regex: pathGlobToRegExp(pattern),
    relative: isRelativePathPattern(pattern),
  }));
  const excludedPathCompiled = (Array.isArray(config.excludedPaths) ? config.excludedPaths : []).map((pattern) => ({
    regex: pathGlobToRegExp(pattern),
    relative: isRelativePathPattern(pattern),
  }));
  const readOnlyRes = config.readOnlyTools.map(toolGlobToRegExp);

  for (const entry of entries) {
    entry.originalTokens = estimateTokens(entry.outputText);
    entry.placeholderTokens = 0;
    entry.netSaved = 0;
    entry.reason = null;
    entry.placeholder = "";
    entry.isPrunedPlaceholder =
      entry.outputText.startsWith(PLACEHOLDER_PREFIX) || entry.outputText.startsWith(LEGACY_PLACEHOLDER_PREFIX);
    const paths = [];
    collectPaths(entry.input, paths);
    entry.paths = paths;
    entry.excluded = excludedPathCompiled.length > 0 && matchesCompiledPath(paths, excludedPathCompiled);
    entry.label = inputHint(entry.input)
      ? `${entry.qualifiedName}(${inputHint(entry.input)})`
      : entry.qualifiedName || "tool";
    const protectedByName =
      matchesCompiledTool(entry.qualifiedName, protectedToolRes) ||
      matchesCompiledTool(entry.name, protectedToolRes);
    const protectedByPath = matchesCompiledPath(paths, protectedPathCompiled);
    entry.readOnly = matchesCompiledTool(entry.qualifiedName, readOnlyRes) || matchesCompiledTool(entry.name, readOnlyRes);
    entry.signature = signatureFor(entry.qualifiedName, entry.input);
    // A result is a candidate for automatic removal only when it is complete,
    // originated from this client, is not protected, is not multimodal, and is
    // not already a placeholder.
    entry.candidate =
      entry.originalTokens > 0 &&
      !entry.running &&
      !entry.providerExecuted &&
      !entry.hasMedia &&
      !protectedByName &&
      !protectedByPath &&
      !entry.isPrunedPlaceholder;
    // Dedupe/superseded need the matching tool call so we can compare inputs.
    entry.autoCandidate = entry.candidate && entry.linked;
  }

  const rawTokens = entries.reduce((sum, entry) => sum + entry.originalTokens, 0);

  const mark = (entry, reason) => {
    if (entry.reason) return false;
    const placeholder = placeholderFor(entry, reason, currentTurn);
    const placeholderTokens = estimateTokens(placeholder);
    const netSaved = entry.originalTokens - placeholderTokens;
    if (netSaved < config.minSavingsTokens) return false;
    entry.reason = reason;
    entry.placeholder = placeholder;
    entry.placeholderTokens = placeholderTokens;
    entry.netSaved = netSaved;
    return true;
  };

  // 1) Dedupe: same tool + same normalized input + identical output. Keep the
  // newest occurrence so the model still sees the result.
  if (config.strategies.dedupe.enabled) {
    const groups = new Map();
    for (const entry of entries) {
      if (!entry.autoCandidate || entry.isError) continue;
      const key = `${entry.signature}\u0000${entry.outputText}`;
      const list = groups.get(key);
      if (list) list.push(entry);
      else groups.set(key, [entry]);
    }
    for (const list of groups.values()) {
      if (list.length < 2) continue;
      for (let i = 0; i < list.length - 1; i++) mark(list[i], "dedupe");
    }
  }

  // 2) Superseded reads: repeated read-only calls with the same input. Keep
  // the newest call's result and replace every earlier result, even if the
  // file/URL content changed between calls.
  if (config.strategies.supersededReads.enabled) {
    const latestBySignature = new Map();
    for (const entry of entries) {
      if (!entry.autoCandidate || !entry.readOnly) continue;
      const previous = latestBySignature.get(entry.signature);
      // A diff/unchanged placeholder as the newest result relies on the older
      // full copy staying in context, so never supersede into a placeholder.
      if (previous && !entry.isPrunedPlaceholder) mark(previous, "supersededReads");
      latestBySignature.set(entry.signature, entry);
    }
  }

  // 3) Error purge: failed tool calls become less useful as the conversation
  // moves on. Only prune after the configured number of turns.
  if (config.strategies.purgeErrors.enabled) {
    const { afterTurns } = config.strategies.purgeErrors;
    for (const entry of entries) {
      if (!entry.candidate || !entry.isError) continue;
      if (currentTurn - entry.turn < afterTurns) continue;
      mark(entry, "purgeErrors");
    }
  }

  // 4) Budget: cap the standing tool-output footprint. Never touch outputs
  // from the kept recent turns, and prune oldest first until under budget.
  let remaining = entries.reduce(
    (sum, entry) => sum + (entry.reason ? entry.placeholderTokens : entry.originalTokens),
    0,
  );
  if (config.strategies.budget.enabled) {
    const { maxTokens, keepTurns } = config.strategies.budget;
    if (remaining > maxTokens) {
      const eligible = entries
        .filter(
          (entry) =>
            entry.candidate &&
            !entry.reason &&
            currentTurn - entry.turn >= keepTurns,
        )
        .sort((a, b) => a.messageIndex - b.messageIndex || a.partIndex - b.partIndex);
      for (const entry of eligible) {
        if (remaining <= maxTokens) break;
        const before = entry.originalTokens;
        if (!mark(entry, "budget")) continue;
        remaining -= before - entry.placeholderTokens;
      }
    }
  }

  // 4b) Exclude rules: outputs under user-excluded paths are pruned hardest,
  // regardless of turn age (still subject to the minimum-savings threshold).
  for (const entry of entries) {
    if (entry.candidate && entry.excluded && !entry.reason) mark(entry, "budget");
  }

  const marked = entries.filter((entry) => entry.reason);
  const savedTokens = marked.reduce((sum, entry) => sum + entry.netSaved, 0);
  const finalTokens = rawTokens - savedTokens;
  const byReason = emptyByReason();
  const byReasonTokens = emptyByReason();
  for (const entry of marked) {
    byReason[entry.reason]++;
    byReasonTokens[entry.reason] += entry.netSaved;
  }

  // Tokens a stricter preset (ultra: budget/purge after 1 turn) would likely
  // prune from this dispatch — the basis for the Review "what-if" forecast.
  const missedEntries = entries.filter((entry) => entry.candidate && !entry.reason && currentTurn - entry.turn >= 1);
  const missedTokens = missedEntries.reduce((sum, entry) => sum + Math.max(0, entry.originalTokens - 30), 0);
  // Per-output events so session stats can count each output exactly once,
  // however many dispatches it survives in (see recordDispatch).
  const pruneEvents = marked.map((entry) => ({
    key: entryKey(entry),
    reason: entry.reason,
    tokens: entry.netSaved,
    excluded: entry.excluded === true,
  }));
  const missedEvents = missedEntries.map((entry) => ({
    key: entryKey(entry),
    tokens: Math.max(0, entry.originalTokens - 30),
  }));

  result.stats = {
    toolResults: entries.length,
    rawTokens,
    finalTokens,
    savedTokens,
    missedTokens,
    pruneEvents,
    missedEvents,
    preview: marked.slice(0, 20).map((entry) => ({
      label: entry.label,
      reason: entry.reason,
      beforeTokens: entry.originalTokens,
      afterTokens: entry.placeholderTokens,
    })),
    excludedCount: marked.filter((entry) => entry.excluded).length,
    prunedCount: marked.length,
    byReason,
    byReasonTokens,
    currentTurn,
  };

  if (marked.length === 0) return result;

  // Build replacement messages without touching the original message objects.
  const marksByMessage = new Map();
  for (const entry of marked) {
    let list = marksByMessage.get(entry.messageIndex);
    if (!list) {
      list = new Map();
      marksByMessage.set(entry.messageIndex, list);
    }
    list.set(entry.partIndex, entry);
  }

  const nextMessages = messages.slice();
  for (const [messageIndex, partMarks] of marksByMessage) {
    const message = messages[messageIndex];
    let changed = false;
    const content = message.content.map((part, partIndex) => {
      const entry = partMarks.get(partIndex);
      if (!entry) return part;
      changed = true;
      return { ...part, result: replacementFor(entry) };
    });
    if (changed) nextMessages[messageIndex] = { ...message, content };
  }
  result.messages = nextMessages;
  return result;
}

// ---------------------------------------------------------------------------
// Stats helpers

export function createOptimizerStats() {
  const optimizer = {
    savedTokens: 0,
    calls: 0,
    checked: {},
    lastAt: null,
  };
  for (const kind of OPTIMIZER_KINDS) {
    optimizer[kind] = 0;
    optimizer.checked[kind] = 0;
  }
  return optimizer;
}

/** Count an optimizer evaluation that did not shrink anything (vs never ran). */
export function noteOptimizerCheck(stats, kind) {
  if (!stats) return stats;
  if (!stats.optimizer) stats.optimizer = createOptimizerStats();
  const optimizer = stats.optimizer;
  if (!optimizer.checked || typeof optimizer.checked !== "object") optimizer.checked = {};
  if (typeof optimizer.checked[kind] === "number") optimizer.checked[kind] += 1;
  return stats;
}

export function createSessionStats(now = Date.now()) {
  return {
    since: now,
    dispatches: 0,
    modifiedDispatches: 0,
    prunedOutputs: 0,
    tokensSaved: 0,
    byReason: emptyByReason(),
    byReasonTokens: emptyByReason(),
    optimizer: createOptimizerStats(),
    turns: 0,
    missedTokens: 0,
    prunedOnce: {},
    missedOnce: {},
    lastPreview: [],
    overridePreset: null,
    memoryGate: { at: null, injected: 0, total: 0, relevant: false },
    cacheDedupedParts: 0,
    autoSwitches: 0,
    autoLast: null,
    nudgedTools: false,
    last: null,
  };
}

/** Count one per-call optimization (slim, shell filter, nav, memory). */
export function recordOptimization(stats, kind, savedTokens = 0) {
  if (!stats) return stats;
  if (!stats.optimizer) stats.optimizer = createOptimizerStats();
  const optimizer = stats.optimizer;
  if (Object.prototype.hasOwnProperty.call(optimizer, kind) && typeof optimizer[kind] === "number") {
    optimizer[kind] += 1;
    optimizer.calls += 1;
  }
  if (Number.isFinite(savedTokens) && savedTokens > 0) {
    optimizer.savedTokens += Math.round(savedTokens);
  }
  optimizer.lastAt = Date.now();
  return stats;
}

// --- Local-brain health counters (live, process-wide) ----------------------
export function createBrainHealth() {
  return {
    autoSyncs: 0,
    lastAutoSyncAt: null,
    lastSyncAt: null,
    lastSyncAdded: 0,
    lastSyncUpdated: 0,
    recallRequests: 0,
    injectedRequests: 0,
    lastRecallAt: null,
    lastRecallInjected: 0,
    lastRecallTotal: 0,
    pickerLast: null,
  };
}

export function noteBrainSync(health, { added = 0, updated = 0, at = Date.now(), auto = false } = {}) {
  if (!health) return health;
  health.lastSyncAt = at;
  health.lastSyncAdded = Math.max(0, Math.floor(added) || 0);
  health.lastSyncUpdated = Math.max(0, Math.floor(updated) || 0);
  if (auto) {
    health.autoSyncs = (health.autoSyncs || 0) + 1;
    health.lastAutoSyncAt = at;
  }
  return health;
}

export function noteBrainRecall(health, { injected = 0, total = 0, at = Date.now(), gated = true } = {}) {
  if (!health || !gated) return health;
  health.recallRequests = (health.recallRequests || 0) + 1;
  if (injected > 0) health.injectedRequests = (health.injectedRequests || 0) + 1;
  health.lastRecallAt = at;
  health.lastRecallInjected = Math.max(0, Math.floor(injected) || 0);
  health.lastRecallTotal = Math.max(0, Math.floor(total) || 0);
  return health;
}

export function noteBrainPick(health, result, at = Date.now()) {
  if (!health) return health;
  health.pickerLast = { at, result: String(result || "unknown") };
  return health;
}

export function recordDispatch(stats, dispatchStats, now = Date.now()) {
  stats.dispatches++;
  stats.lastPreview = Array.isArray(dispatchStats.preview) ? dispatchStats.preview : [];
  if (!stats.prunedOnce) stats.prunedOnce = {};
  if (!stats.missedOnce) stats.missedOnce = {};
  // Unique counting: an output pruned in this dispatch stays pruned in every
  // later dispatch, but its savings are counted only the first time — so the
  // session totals reflect unique outputs, not per-request recounts.
  if (Array.isArray(dispatchStats.missedEvents)) {
    for (const ev of dispatchStats.missedEvents) {
      if (ev && ev.key && !stats.missedOnce[ev.key]) {
        stats.missedOnce[ev.key] = 1;
        stats.missedTokens = (stats.missedTokens ?? 0) + Math.max(0, Math.round(ev.tokens) || 0);
      }
    }
  } else if (Number.isFinite(dispatchStats.missedTokens)) {
    stats.missedTokens = (stats.missedTokens ?? 0) + Math.max(0, Math.round(dispatchStats.missedTokens));
  }
  if (dispatchStats.prunedCount > 0) {
    stats.modifiedDispatches++;
  }
  if (Array.isArray(dispatchStats.pruneEvents)) {
    for (const ev of dispatchStats.pruneEvents) {
      if (!ev || !ev.key || stats.prunedOnce[ev.key]) continue;
      stats.prunedOnce[ev.key] = 1;
      stats.prunedOutputs += 1;
      stats.tokensSaved += Math.max(0, Math.round(ev.tokens) || 0);
      if (Object.prototype.hasOwnProperty.call(stats.byReason, ev.reason)) {
        stats.byReason[ev.reason] += 1;
        stats.byReasonTokens[ev.reason] += Math.max(0, Math.round(ev.tokens) || 0);
      }
    }
  } else if (dispatchStats.prunedCount > 0) {
    // Fallback for dispatch stats built without per-output events.
    stats.prunedOutputs += dispatchStats.prunedCount;
    stats.tokensSaved += dispatchStats.savedTokens;
    for (const key of Object.keys(emptyByReason())) {
      stats.byReason[key] += dispatchStats.byReason[key] ?? 0;
      stats.byReasonTokens[key] += dispatchStats.byReasonTokens[key] ?? 0;
    }
  }
  if (Number.isFinite(dispatchStats.currentTurn)) {
    stats.turns = Math.max(stats.turns ?? 0, dispatchStats.currentTurn);
  }
  stats.last = {
    at: now,
    toolResults: dispatchStats.toolResults,
    rawTokens: dispatchStats.rawTokens,
    finalTokens: dispatchStats.finalTokens,
    savedTokens: dispatchStats.savedTokens,
    prunedCount: dispatchStats.prunedCount,
    byReason: { ...dispatchStats.byReason },
    byReasonTokens: { ...dispatchStats.byReasonTokens },
    currentTurn: dispatchStats.currentTurn,
  };
  return stats;
}

const REASON_LABELS = {
  dedupe: "duplicate",
  supersededReads: "superseded-read",
  purgeErrors: "old-error",
  budget: "over-budget",
};

const OPTIMIZER_LABELS = {
  toolDescriptions: "slim schemas",
  readCompact: "compact reads",
  diffRead: "diff re-reads",
  editCompact: "compact edits",
  editRange: "edit line ranges",
  shellRewrite: "shell rewrites",
  shellCompact: "shell compaction",
  genericCompact: "generic compaction",
  nav: "code nav",
  memory: "memory",
};

function describeReasons(byReason) {
  return Object.entries(byReason)
    .filter(([, count]) => count > 0)
    .map(([reason, count]) => `${REASON_LABELS[reason] ?? reason}: ${count}`)
    .join(", ");
}

function describeOptimizer(optimizer) {
  if (!optimizer) return "";
  return OPTIMIZER_KINDS.filter((kind) => optimizer[kind] > 0)
    .map((kind) => `${OPTIMIZER_LABELS[kind] ?? kind}: ${optimizer[kind]}`)
    .join(", ");
}

export function formatStats(stats, config) {
  if (!stats || stats.dispatches === 0) {
    return `${PLUGIN_NAME} is loaded, but no model request has been observed in this session yet. Send at least one message and ask again.`;
  }
  const lines = [];
  lines.push(`${PLUGIN_NAME} stats (token estimates are approximate, ~4 characters per token)`);
  if (config?.preset) lines.push(`Mode preset: ${config.preset}`);
  const last = stats.last;
  if (last) {
    lines.push(
      `Last request: ${last.prunedCount} tool output(s) pruned; tool-output tokens ~${last.rawTokens} -> ~${last.finalTokens} (net ~${last.savedTokens} saved).`,
    );
    if (last.prunedCount > 0) lines.push(`  strategies: ${describeReasons(last.byReason)}`);
    if (config?.strategies?.budget?.enabled) {
      lines.push(
        `  budget cap: ~${config.strategies.budget.maxTokens} tokens, keeping the last ${config.strategies.budget.keepTurns} turn(s) untouched.`,
      );
    }
  }
  lines.push(
    `Since server start: ${stats.dispatches} request(s) observed, ${stats.modifiedDispatches} modified, ${stats.prunedOutputs} unique output(s) replaced, ~${stats.tokensSaved} tokens kept out of requests.`,
  );
  const reasons = describeReasons(stats.byReason);
  if (reasons) lines.push(`  by strategy: ${reasons}`);
  const optimizerLine = describeOptimizer(stats.optimizer);
  if (optimizerLine) {
    const saved = stats.optimizer?.savedTokens ? `, ~${stats.optimizer.savedTokens} tokens saved in-call/output` : "";
    lines.push(`Optimizer layer: ${optimizerLine}${saved}.`);
  }
  lines.push(
    "Only the outbound transcript is changed; stored session history is intact. Native compaction is unchanged. Re-run a tool if a pruned placeholder is not enough.",
  );
  return lines.join("\n");
}

export function statsSummary(stats) {
  if (!stats || !stats.last) return null;
  return {
    dispatches: stats.dispatches,
    modifiedDispatches: stats.modifiedDispatches,
    prunedOutputs: stats.prunedOutputs,
    tokensSaved: stats.tokensSaved,
    turns: stats.turns ?? 0,
    byReason: { ...stats.byReason },
    byReasonTokens: { ...(stats.byReasonTokens ?? emptyByReason()) },
    optimizer: { ...(stats.optimizer ?? createOptimizerStats()) },
    missedTokens: stats.missedTokens ?? 0,
    lastPreview: Array.isArray(stats.lastPreview) ? [...stats.lastPreview] : [],
    overridePreset: stats.overridePreset ?? null,
    memoryGate: { ...(stats.memoryGate ?? {}) },
    cacheDedupedParts: stats.cacheDedupedParts ?? 0,
    autoSwitches: stats.autoSwitches ?? 0,
    autoLast: stats.autoLast ? { ...stats.autoLast } : null,
    last: {
      ...stats.last,
      byReason: { ...stats.last.byReason },
      byReasonTokens: { ...stats.last.byReasonTokens },
    },
  };
}
