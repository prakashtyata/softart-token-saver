// SoftART Token Saver — OpenCode V2 server plugin.
//
// One plugin, five layers (plus the band UI in ./gui):
//   1. Context pruning   (DCP ideas)      — outbound-only transcript pruning
//   2. Tool/code slimming (openslimedit)  — shorter schemas, compact read/edit output
//   3. Shell filter       (Token Savior)  — safe command rewrites + output compactors
//   4. Code navigation    (Token Savior)  — symbol outline / search / references
//   5. Project memory     (Token Savior)  — persistent JSONL memory, progressive disclosure
//
// Mode presets off / lite / full / ultra mirror the band UI.

import { exec, execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, mkdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { brainGraphData, brainSpaces as computeBrainSpaces } from "./memory.js";
import { createServer } from "node:http";
import { homedir, platform } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Plugin } from "@opencode/plugin";
import {
  ALWAYS_PROTECTED_TOOLS,
  PLUGIN_ID,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PRESET_NAMES,
  RPC_ID,
  TOOL_NAME,
  createBrainHealth,
  createSessionStats,
  createOptimizerStats,
  estimateTokens,
  formatStats,
  isMarkitdownDocument,
  localPathFromFilePart,
  markitdownExtension,
  pruneTranscript,
  recordDispatch,
  noteBrainPick,
  noteBrainRecall,
  noteBrainSync,
  noteOptimizerCheck,
  recordOptimization,
  resolveConfig,
  shouldSkipAgent,
  statsSummary,
} from "./lib.js";
import {
  buildDiffReadResult,
  compactEditOutput,
  compactGenericOutput,
  compactReadOutput,
  compactShellOutput,
  parseReadOutput,
  rewriteCommand,
  slimDescriptionFor,
} from "./optimize.js";
import { graphHtml, graphHtmlFromData, graphQuery, loadIndex, navCacheFile, queryIndex } from "./nav.js";
import {
  addBrainRecord,
  addMemory,
  brainDigest,
  brainStats,
  clearMemory,
  ingestExternalDoc,
  listWorkspaceDocs,
  forgetBrainDoc,
  forgetBrainRecord,
  forgetMemory,
  linkBrainRecords,
  loadBrainRecords,
  loadMemory,
  memoryDigest,
  memoryDigestRelevant,
  memoryGetText,
  memoryIndexText,
  memorySearchText,
  memoryStorePath,
  memorySummary,
  syncLocalDoc,
  syncLocalDocs,
} from "./memory.js";

const MAX_TRACKED_SESSIONS = 500;
const MAX_SUBAGENT_CACHE = 1000;
const LINE_RANGE_RE = /^(\d+)(?:\s*-\s*(\d+))?$/;

function opencodeDataDirCandidates() {
  const home = homedir();
  const candidates = [];
  if (process.env.OPENCODE_DATA_DIR) candidates.push(process.env.OPENCODE_DATA_DIR);
  if (process.env.XDG_DATA_HOME) candidates.push(join(process.env.XDG_DATA_HOME, "opencode"));
  candidates.push(join(home, ".local", "share", "opencode"));
  if (platform() === "darwin") candidates.push(join(home, "Library", "Application Support", "opencode"));
  if (platform() === "win32" && process.env.APPDATA) candidates.push(join(process.env.APPDATA, "opencode"));
  return [...new Set(candidates)];
}

let resolvedDataDir = null;
let resolvedDataDirAt = 0;
function opencodeDataDir() {
  if (resolvedDataDir && Date.now() - resolvedDataDirAt < 300000) return resolvedDataDir;
  const candidates = opencodeDataDirCandidates();
  // Prefer the candidate holding the most recently modified message store:
  // machines with both CLI and desktop installs can have two DBs, and only
  // the active app's is fresh (desktop data dir also differs per platform).
  let best = null;
  for (const dir of candidates) {
    try {
      const dbPath = join(dir, "opencode.db");
      if (!existsSync(dbPath)) continue;
      const mtime = statSync(dbPath).mtimeMs;
      if (!best || mtime > best.mtime) best = { dir, mtime };
    } catch {
      // Try the next candidate.
    }
  }
  resolvedDataDir = best ? best.dir : candidates[0];
  resolvedDataDirAt = Date.now();
  return resolvedDataDir;
}

function openDbReadOnly(path) {
  const DatabaseSync = globalThis.__softartSqlite;
  if (!DatabaseSync) return null;
  const attempts = [{ readOnly: true }, { readonly: true }, {}];
  for (const opts of attempts) {
    try {
      return new DatabaseSync(path, opts);
    } catch {
      // Try the next option spelling (node:sqlite vs bun:sqlite).
    }
  }
  return null;
}

function opencodeLogDir() {
  return join(opencodeDataDir(), "log");
}

// Token-usage windows (last 5h / 7d / 30d) read from OpenCode's own message
// store. Read-only and fail-open: where node:sqlite or the DB is unavailable
// the band simply omits the windows row. Cached for 30s.
let windowsCache = { at: 0, value: null };
let sqliteModulePromise = null;

function emptyWindow() {
  return { tokens: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0, steps: 0, oldestAt: null, peak: 0 };
}

function usageWindows() {
  const now = Date.now();
  if (windowsCache.value && now - windowsCache.at < 30000) return windowsCache.value;
  let value = null;
  try {
    const dbPath = join(opencodeDataDir(), "opencode.db");
    // node:sqlite is loaded lazily at first use inside the plugin closure via
    // globalThis.__softartSqlite (set by the loader below); fall back quietly.
    const DatabaseSync = globalThis.__softartSqlite;
    const db = DatabaseSync ? openDbReadOnly(dbPath) : null;
    if (db) {
      try {
        const since30d = now - 30 * 24 * 3600 * 1000;
        const cols = `time_created AS t,
                    json_extract(data, '$.tokens.input') AS inp,
                    json_extract(data, '$.tokens.output') AS out,
                    json_extract(data, '$.tokens.reasoning') AS rea,
                    json_extract(data, '$.tokens.cache.read') AS cr,
                    json_extract(data, '$.tokens.cache.write') AS cw,
                    json_extract(data, '$.cost') AS cost`;
        let rows;
        try {
          // Current schema: session_message with a type column.
          rows = db
            .prepare(`SELECT ${cols} FROM session_message WHERE time_created >= ? AND type = 'assistant' AND json_extract(data, '$.tokens.input') IS NOT NULL`)
            .all(since30d);
        } catch {
          // Older schema: message table with role embedded in the payload.
          rows = db
            .prepare(`SELECT ${cols} FROM message WHERE time_created >= ? AND json_extract(data, '$.role') = 'assistant'`)
            .all(since30d);
        }
        const cuts = { h5: now - 5 * 3600 * 1000, w7: now - 7 * 24 * 3600 * 1000, m30: since30d };
        value = { asOf: now, h5: emptyWindow(), w7: emptyWindow(), m30: emptyWindow() };
        const hourly = new Map();
        for (const row of rows) {
          const t = Number(row.t) || 0;
          const rowTokens =
            (Number(row.inp) || 0) + (Number(row.out) || 0) + (Number(row.rea) || 0) + (Number(row.cr) || 0) + (Number(row.cw) || 0);
          if (t > 0) {
            const hour = Math.floor(t / 3600000);
            hourly.set(hour, (hourly.get(hour) || 0) + rowTokens);
          }
          const add = (w) => {
            w.input += Number(row.inp) || 0;
            w.output += Number(row.out) || 0;
            w.reasoning += Number(row.rea) || 0;
            w.cacheRead += Number(row.cr) || 0;
            w.cacheWrite += Number(row.cw) || 0;
            w.cost += Number(row.cost) || 0;
            w.steps += 1;
            w.tokens = w.input + w.output + w.reasoning + w.cacheRead + w.cacheWrite;
            if (t > 0 && (w.oldestAt === null || t < w.oldestAt)) w.oldestAt = t;
          };
          if (t >= cuts.m30) add(value.m30);
          if (t >= cuts.w7) add(value.w7);
          if (t >= cuts.h5) add(value.h5);
        }
        // Peak rolling-window usage (last 30d, hourly buckets) — used as the
        // 100% mark when no explicit usageLimits are configured.
        value.m30.peak = value.m30.tokens;
        if (hourly.size > 0) {
          const keys = [...hourly.keys()];
          const minH = Math.min(...keys);
          const maxH = Math.max(...keys);
          const n = Math.min(maxH - minH + 1, 24 * 31);
          const arr = new Array(n).fill(0);
          for (const [h, v] of hourly) {
            const idx = h - minH;
            if (idx >= 0 && idx < n) arr[idx] = v;
          }
          const prefix = new Array(n + 1).fill(0);
          for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + arr[i];
          const peakFor = (span) => {
            let best = 0;
            for (let i = 0; i < n; i++) {
              const from = Math.max(0, i - span + 1);
              const sum = prefix[i + 1] - prefix[from];
              if (sum > best) best = sum;
            }
            return best;
          };
          value.h5.peak = peakFor(5);
          value.w7.peak = peakFor(168);
        }
      } finally {
        db.close();
      }
    }
  } catch {
    value = null;
  }
  windowsCache = { at: now, value };
  return value;
}

// ---------------------------------------------------------------------------
// Real OpenCode Go allowance meters for API-key sign-ins (the server's own
// /api/experimental/usage/limits only reports Go for Console account
// sign-ins; the GUI covers that path). Key is read from the local credential
// store; the Zen endpoint 403s non-browser signatures, hence the UA header.
// Cached 60s, fail-open to null.
// ---------------------------------------------------------------------------
const GO_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
let goQuotaCache = { at: 0, value: null, inflight: false };

function readGoApiKey() {
  try {
    const DatabaseSync = globalThis.__softartSqlite;
    if (!DatabaseSync) return null;
    const db = openDbReadOnly(join(opencodeDataDir(), "opencode.db"));
    if (!db) return null;
    try {
      const row = db
        .prepare("SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1 ORDER BY time_updated DESC LIMIT 1")
        .get();
      if (!row || typeof row.value !== "string") return null;
      const raw = row.value.trim();
      try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") return parsed.key || parsed.apiKey || parsed.token || raw;
      } catch {
        // Raw key string.
      }
      return raw.replace(/^"|"$/g, "") || null;
    } finally {
      db.close();
    }
  } catch {
    return null;
  }
}

function normalizeGoMeter(meter) {
  if (!meter || typeof meter !== "object") return null;
  const percent = Number(meter.percent);
  const resetsAt = typeof meter.resetsAt === "string" ? Date.parse(meter.resetsAt) : Number(meter.resetsAt);
  if (!Number.isFinite(percent) || !Number.isFinite(resetsAt)) return null;
  return {
    percent: Math.max(0, Math.min(100, percent)),
    limited: typeof meter.limited === "boolean" ? meter.limited : String(meter.status || "ok").toLowerCase() !== "ok",
    resetsAt,
  };
}

function refreshGoQuotaCache(force = false) {
  const now = Date.now();
  if (goQuotaCache.inflight) {
    // Self-heal a stuck fetch (e.g. a runtime where the request never settles).
    if (goQuotaCache.startedAt && now - goQuotaCache.startedAt > 20000) {
      goQuotaCache.inflight = false;
      appendLog("INFO", "go quota fetch timed out; retrying", {});
    } else {
      return goQuotaCache.value;
    }
  }
  if (!force && goQuotaCache.at && now - goQuotaCache.at < 60000) return goQuotaCache.value;
  goQuotaCache.inflight = true;
  goQuotaCache.startedAt = now;
  (async () => {
    try {
      const key = readGoApiKey();
      if (!key) {
        appendLog("INFO", "go quota: no active opencode-go API key credential found", {});
        goQuotaCache = { at: Date.now(), value: null, inflight: false };
        return;
      }
      let body = null;
      try {
        const res = await fetch("https://opencode.ai/zen/go/v1/usage", {
          headers: { Authorization: `Bearer ${key}`, Accept: "application/json", "User-Agent": GO_UA },
          signal: typeof AbortSignal !== "undefined" && AbortSignal.timeout ? AbortSignal.timeout(10000) : undefined,
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        body = await res.json();
      } catch (fetchError) {
        // Some runtimes/networks get Cloudflare-challenged on fetch; curl
        // with a browser UA passes where direct fetch may not.
        body = await new Promise((resolveCurl) => {
          execFile(
            "curl",
            [
              "-s",
              "--max-time",
              "15",
              "-H",
              `Authorization: Bearer ${key}`,
              "-H",
              "Accept: application/json",
              "-H",
              `User-Agent: ${GO_UA}`,
              "https://opencode.ai/zen/go/v1/usage",
            ],
            { timeout: 20000, windowsHide: true },
            (error, stdout) => {
              if (error || !stdout) return resolveCurl(null);
              try {
                resolveCurl(JSON.parse(stdout));
              } catch {
                resolveCurl(null);
              }
            },
          );
        });
        if (!body) throw fetchError;
        appendLog("INFO", "go quota fetched via curl fallback", {});
      }
      const usage = body && typeof body === "object" ? body.usage || body : null;
      const meters = {
        rolling: normalizeGoMeter(usage?.rolling),
        weekly: normalizeGoMeter(usage?.weekly),
        monthly: normalizeGoMeter(usage?.monthly),
      };
      const ok = Boolean(meters.rolling || meters.weekly || meters.monthly);
      appendLog("INFO", ok ? "go quota fetched (API key)" : "go quota response had no usable meters", {
        rolling: meters.rolling?.percent ?? null,
        weekly: meters.weekly?.percent ?? null,
        monthly: meters.monthly?.percent ?? null,
      });
      goQuotaCache = { at: Date.now(), value: ok ? meters : null, inflight: false };
    } catch (error) {
      appendLog("INFO", "go quota fetch failed", { error: String(error?.message || error) });
      goQuotaCache = { at: Date.now(), value: goQuotaCache.value, inflight: false };
    }
  })();
  return goQuotaCache.value;
}

function formatLogValue(value) {
  const str = typeof value === "string" ? value : JSON.stringify(value);
  if (typeof str === "string" && /^[^\s="\\]+$/.test(str)) return str;
  return JSON.stringify(str ?? String(value));
}

function appendLog(level, message, data) {
  const parts = [
    `timestamp=${new Date().toISOString()}`,
    `level=${level}`,
    `component=${PLUGIN_ID}`,
    `message=${formatLogValue(message)}`,
  ];
  if (data) {
    for (const [key, value] of Object.entries(data)) {
      if (value === undefined) continue;
      parts.push(`${key}=${formatLogValue(value)}`);
    }
  }
  const line = `${parts.join(" ")}\n`;
  try {
    const dir = opencodeLogDir();
    mkdirSync(dir, { recursive: true });
    appendFileSync(join(dir, "opencode.log"), line);
  } catch {
    try {
      process.stderr.write(line);
    } catch {
      // Logging must never break a model request.
    }
  }
}

function createLogger(debug) {
  return {
    info(message, data) {
      appendLog("INFO", message, data);
    },
    warn(message, data) {
      appendLog("WARN", message, data);
    },
    debug(message, data) {
      if (debug) appendLog("DEBUG", message, data);
    },
  };
}

function errorText(error) {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

function modelLabel(model) {
  if (!model || typeof model !== "object") return "unknown";
  return `${model.providerID ?? "?"}/${model.id ?? "?"}`;
}

function readResultText(result) {
  if (typeof result === "string") return { prop: "__self__", text: result };
  if (!result || typeof result !== "object") return null;
  if (typeof result.output === "string") return { prop: "output", text: result.output };
  if (typeof result.content === "string") return { prop: "content", text: result.content };
  if (typeof result.text === "string") return { prop: "text", text: result.text };
  const parts = Array.isArray(result.content)
    ? result.content
    : Array.isArray(result.parts)
      ? result.parts
      : Array.isArray(result)
        ? result
        : null;
  if (parts) {
    const textParts = parts.filter((part) => part && typeof part.text === "string");
    if (textParts.length > 0) {
      return { prop: "__parts__", text: textParts.map((part) => part.text).join(""), parts: textParts };
    }
  }
  if (result.output && typeof result.output === "object") {
    if (typeof result.output.text === "string") return { prop: "__targetText__", text: result.output.text, target: result.output };
    if (typeof result.output.content === "string") return { prop: "__targetContent__", text: result.output.content, target: result.output };
  }
  return null;
}

function replaceResultText(event, result, info, text) {
  const prop = info?.prop;
  try {
    if (prop === "__self__") {
      event.result = text;
      return event.result === text;
    }
    if (prop === "__parts__" && Array.isArray(info.parts) && info.parts.length > 0) {
      info.parts[0].text = text;
      for (let i = 1; i < info.parts.length; i++) info.parts[i].text = "";
      return info.parts[0].text === text;
    }
    if (prop === "__targetText__" && info.target) {
      info.target.text = text;
      return info.target.text === text;
    }
    if (prop === "__targetContent__" && info.target) {
      info.target.content = text;
      return info.target.content === text;
    }
    result[prop] = text;
    if (result[prop] === text) return true;
  } catch {
    // Fall through to replacing the result object.
  }
  try {
    event.result = { ...result, [prop]: text };
    return true;
  } catch {
    return false;
  }
}

export default Plugin.define({
  id: PLUGIN_ID,
  async setup(ctx) {
    // Optional: enable token-usage windows where the host runtime ships a
    // SQLite driver (node:sqlite, or bun:sqlite on Bun-based hosts).
    if (!globalThis.__softartSqlite) {
      try {
        const sqlite = await import("node:sqlite");
        if (sqlite && typeof sqlite.DatabaseSync === "function") globalThis.__softartSqlite = sqlite.DatabaseSync;
      } catch {
        try {
          const bunSqlite = await import("bun:sqlite");
          if (bunSqlite && typeof bunSqlite.Database === "function") globalThis.__softartSqlite = bunSqlite.Database;
        } catch {
          globalThis.__softartSqlite = null;
        }
      }
    }
    // (data-dir + sqlite diagnostics are logged with "plugin loaded" below)
    const directory = ctx.location?.directory ?? process.cwd();
    const pluginDataDir = join(opencodeDataDir(), PLUGIN_ID);
    const stateFile = join(pluginDataDir, "state.json");
    const rawOptions = ctx.options && typeof ctx.options === "object" ? ctx.options : {};

    const readSavedState = () => {
      try {
        const saved = JSON.parse(readFileSync(stateFile, "utf8"));
        return saved && typeof saved === "object" ? saved : {};
      } catch {
        // No saved state yet.
        return {};
      }
    };
    const saveState = (patch) => {
      try {
        mkdirSync(dirname(stateFile), { recursive: true });
        const next = { ...readSavedState(), ...patch, updatedAt: new Date().toISOString() };
        writeFileSync(stateFile, JSON.stringify(next, null, 2), "utf8");
      } catch {
        // Persisting band choices is best effort.
      }
    };
    const savedState = readSavedState();
    const savedPreset =
      rawOptions.preset === undefined && PRESET_NAMES.includes(savedState.preset) ? savedState.preset : null;
    // Runtime toggles saved from the band (exclude rules, auto-preset) are
    // re-applied after every resolveConfig so preset switches keep them.
    const applySavedOverrides = (cfg) => {
      if (Array.isArray(savedState.excludedPaths)) {
        cfg.excludedPaths = savedState.excludedPaths.filter((p) => typeof p === "string" && p.length > 0).slice(0, 50);
      }
      if (typeof savedState.autoPresetEnabled === "boolean") cfg.autoPreset.enabled = savedState.autoPresetEnabled;
      if (Number.isFinite(savedState.guardrailMonthlyUsd)) cfg.guardrailMonthlyUsd = Math.max(0, savedState.guardrailMonthlyUsd);
      if (typeof savedState.brainEnabled === "boolean") cfg.memory.brain = savedState.brainEnabled;
      if (typeof savedState.markitdownEnabled === "boolean" && cfg.markitdown) cfg.markitdown.enabled = savedState.markitdownEnabled;
      return cfg;
    };

    const initialWarnings = [];
    const initialRaw = savedPreset ? { ...rawOptions, preset: savedPreset } : rawOptions;
    let config = applySavedOverrides(resolveConfig(initialRaw, (message) => initialWarnings.push(message)));
    const logger = createLogger(config.debug);

    // ---------------------------------------------------------------------
    // GitHub auto-update (clone installs only): periodically fetch origin,
    // fast-forward pull when the working tree is clean, and surface a
    // "pending reload" state to the band. Fail-open everywhere.
    const pluginDir = dirname(fileURLToPath(import.meta.url));
    const updateStateFile = join(pluginDataDir, "update-state.json");
    const readHeadSha = () => {
      try {
        const gitDir = join(pluginDir, ".git");
        const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
        if (head.startsWith("ref:")) {
          const ref = head.slice(4).trim();
          const refFile = join(gitDir, ref);
          if (existsSync(refFile)) return readFileSync(refFile, "utf8").trim() || null;
          const packed = readFileSync(join(gitDir, "packed-refs"), "utf8");
          const line = packed.split("\n").find((entry) => entry.endsWith(" " + ref));
          return line ? line.split(" ")[0] : null;
        }
        return head.length >= 7 ? head : null;
      } catch {
        return null;
      }
    };
    const loadedSha = readHeadSha();
    const readUpdateState = () => {
      try {
        const parsed = JSON.parse(readFileSync(updateStateFile, "utf8"));
        return parsed && typeof parsed === "object" ? parsed : {};
      } catch {
        return {};
      }
    };
    const writeUpdateState = (patch) => {
      try {
        mkdirSync(dirname(updateStateFile), { recursive: true });
        writeFileSync(updateStateFile, JSON.stringify({ ...readUpdateState(), ...patch }, null, 2), "utf8");
      } catch {
        // Best effort.
      }
    };
    const runGit = (args) =>
      new Promise((resolveGit) => {
        execFile("git", args, { cwd: pluginDir, timeout: 30000, windowsHide: true }, (error, stdout) => {
          resolveGit(error ? null : String(stdout ?? "").trim());
        });
      });
    const checkForUpdate = async (force = false) => {
      try {
        if (rawOptions.autoUpdate === false) return;
        if (!existsSync(join(pluginDir, ".git"))) return;
        const now = Date.now();
        const state = readUpdateState();
        if (!force && state.lastCheckAt && now - state.lastCheckAt < 3600000) return;
        if (globalThis.__softartUpdateLock && now - globalThis.__softartUpdateLock < (force ? 60000 : 3600000)) return;
        globalThis.__softartUpdateLock = now;
        await runGit(["fetch", "--quiet", "origin", "main"]);
        const local = readHeadSha();
        const remote = await runGit(["rev-parse", "origin/main"]);
        writeUpdateState({ lastCheckAt: now, remoteSha: remote ?? state.remoteSha ?? null, loadedSha: local });
        if (!remote || !local || remote === local) return;
        const dirty = await runGit(["status", "--porcelain"]);
        if (!force && (dirty === null || dirty !== "")) {
          logger.info("auto-update skipped: working tree is not clean", { local: local.slice(0, 7), remote: remote.slice(0, 7) });
          return;
        }
        const ancestor = await runGit(["merge-base", "--is-ancestor", local, remote]);
        if (ancestor === null) {
          logger.info("auto-update skipped: not a fast-forward", { local: local.slice(0, 7), remote: remote.slice(0, 7) });
          return;
        }
        const pulled = await runGit(["pull", "--ff-only", "origin", "main"]);
        if (pulled !== null) {
          writeUpdateState({ lastCheckAt: now, remoteSha: remote, appliedSha: remote, appliedAt: now, result: "applied" });
          logger.info("auto-update applied — reload the plugin to activate", { from: local.slice(0, 7), to: remote.slice(0, 7) });
        }
      } catch (error) {
        logger.debug("auto-update check skipped", { error: errorText(error) });
      }
    };
    const updateTimers = [];
    if (rawOptions.autoUpdate !== false && existsSync(join(pluginDir, ".git"))) {
      const first = setTimeout(() => void checkForUpdate(), 15000);
      first.unref?.();
      const repeat = setInterval(() => void checkForUpdate(), 3600000);
      repeat.unref?.();
      updateTimers.push(first, repeat);
    }
    for (const message of initialWarnings) logger.warn("config warning", { detail: message });
    if (savedPreset) logger.info("restored mode preset from band state", { preset: savedPreset });

    // ---------------------------------------------------------------------
    // Per-session bookkeeping

    const sessions = new Map();
    const subAgentCache = new Map();
    const schemaSaving = { tools: new Map() };
    // Last raw read result per session+path+range, for diff re-reads.
    const readCache = new Map();
    // Cached resolved configs for per-session preset overrides.
    const sessionConfigs = new Map();
    // Workspace roots already auto-synced into the brain this process run.
    const brainAutoSyncedRoots = new Set();
    // Live local-brain health counters for the popup health matrix.
    const brainHealthLive = createBrainHealth();
    // Open a URL/file in the OS default browser (best effort, fire-and-forget).
    const openInBrowser = (target) => {
      const quoted = `"${String(target).replace(/"/g, "")}"`;
      const command =
        platform() === "win32" ? `start "" ${quoted}` : platform() === "darwin" ? `open ${quoted}` : `xdg-open ${quoted}`;
      exec(command, (error) => {
        if (error) logger.debug("could not auto-open browser", { error: errorText(error) });
      });
    };

    // In-memory loopback page server for the interactive 3D graph: the
    // generated HTML is served over 127.0.0.1 and never written to disk.
    let graphServer = null;
    let graphToken = "";
    let graphHtmlCurrent = "";
    const ensureGraphServer = () =>
      new Promise((resolvePromise) => {
        if (graphServer) {
          resolvePromise(`http://127.0.0.1:${graphServer.address().port}/graph/${graphToken}`);
          return;
        }
        graphToken = randomUUID();
        const server = createServer((req, res) => {
          if (req.url === `/graph/${graphToken}` && graphHtmlCurrent) {
            res.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" });
            res.end(graphHtmlCurrent);
          } else {
            res.writeHead(404, { "content-type": "text/plain" });
            res.end("not found");
          }
        });
        server.once("error", () => resolvePromise(null));
        server.listen(0, "127.0.0.1", () => {
          graphServer = server;
          resolvePromise(`http://127.0.0.1:${server.address().port}/graph/${graphToken}`);
        });
      });

    // Recent feature activity for the board's live feed (newest last, capped).
    const recentEvents = [];
    const pushEvent = (kind, title, detail, savedTokens = 0) => {
      recentEvents.push({ at: Date.now(), kind, title, detail: detail ?? "", savedTokens: Math.max(0, Math.round(savedTokens) || 0) });
      if (recentEvents.length > 60) recentEvents.splice(0, recentEvents.length - 60);
    };

    // MarkItDown conversion via the local CLI (stdout Markdown), cached by
    // path+mtime+size so repeated dispatches don't reconvert attachments.
    const execFileText = (file, args, timeout) =>
      new Promise((resolvePromise, rejectPromise) => {
        execFile(file, args, { timeout, maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (error, stdout) => {
          if (error) rejectPromise(error);
          else resolvePromise(String(stdout || ""));
        });
      });
    const markitdownCache = new Map();
    const markitdownFailures = new Set();
    const resolveDocPath = (raw) => {
      const value = String(raw || "");
      return /^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("/") ? value : join(directory, value);
    };
    let markitdownCmd = null;
    async function resolveMarkitdownCommand() {
      if (markitdownCmd) return markitdownCmd;
      const candidates = [
        { file: "markitdown", prefix: [] },
        { file: "python", prefix: ["-m", "markitdown"] },
        { file: "py", prefix: ["-3.12", "-m", "markitdown"] },
        { file: "py", prefix: ["-3.11", "-m", "markitdown"] },
        { file: "py", prefix: ["-m", "markitdown"] },
      ];
      for (const candidate of candidates) {
        for (const args of [["--version"], ["--help"]]) {
          try {
            await execFileText(candidate.file, [...candidate.prefix, ...args], 8000);
            markitdownCmd = candidate;
            return candidate;
          } catch {}
        }
      }
      return null;
    }
    async function probeMarkitdown() {
      return Boolean(await resolveMarkitdownCommand());
    }
    let markitdownHealthCache = { at: 0, result: null };
    async function findPythonForMarkitdown() {
      const candidates = [
        { file: "python", prefix: [] },
        { file: "py", prefix: ["-3.12"] },
        { file: "py", prefix: ["-3.11"] },
        { file: "py", prefix: [] },
      ];
      for (const candidate of candidates) {
        try {
          const out = await execFileText(candidate.file, [...candidate.prefix, "--version"], 5000);
          const m = /Python\s+(\d+)\.(\d+)/i.exec(out || "");
          if (m) return { ...candidate, version: `${m[1]}.${m[2]}` };
          return { ...candidate, version: "unknown" };
        } catch {}
      }
      return null;
    }
    function tinyPdfBytes() {
      const stream = "BT /F1 18 Tf 72 720 Td (MarkItDown OK) Tj ET\n";
      const objects = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
      ];
      let pdf = "%PDF-1.4\n";
      const offsets = [];
      objects.forEach((body, i) => {
        offsets.push(pdf.length);
        pdf += `${i + 1} 0 obj\n${body}\nendobj\n`;
      });
      const xref = pdf.length;
      pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      for (const offset of offsets) pdf += `${String(offset).padStart(10, "0")} 00000 n \n`;
      pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return Buffer.from(pdf, "utf8");
    }
    async function checkMarkitdownHealth(force = false) {
      const now = Date.now();
      if (!force && markitdownHealthCache.result && now - markitdownHealthCache.at < 60_000) {
        return markitdownHealthCache.result;
      }
      const items = [];
      const cmd = await resolveMarkitdownCommand().catch(() => null);
      items.push({
        key: "cli",
        label: "MarkItDown CLI",
        status: cmd ? "ok" : "missing",
        detail: cmd ? `${cmd.file} ${cmd.prefix.join(" ")}markitdown`.trim() : "not found (markitdown / python -m markitdown)",
        fix: 'py -3.12 -m pip install "markitdown[all]"',
      });
      const python = await findPythonForMarkitdown().catch(() => null);
      const pyMajorMinor = python ? python.version.split(".").map((n) => parseInt(n, 10) || 0) : [0, 0];
      const pythonOk = python && (pyMajorMinor[0] > 3 || (pyMajorMinor[0] === 3 && pyMajorMinor[1] >= 11));
      items.push({
        key: "python",
        label: "Python ≥ 3.11",
        status: python ? (pythonOk ? "ok" : "missing") : "missing",
        detail: python ? `${python.file} ${python.prefix.join(" ")}→ Python ${python.version}`.trim() : "no python/py launcher found",
        fix: "Install Python 3.11+ from https://www.python.org/downloads/ (tick “Add to PATH”)",
      });
      const pyPrefix = python ? [python.file, ...python.prefix] : ["py", "-3.12"];
      const pipFix = (extra) => `${pyPrefix.join(" ")} -m pip install "${extra}"`;
      // PDF sample conversion (actual end-to-end probe).
      let pdfOk = false;
      let pdfDetail = "not tested (CLI missing)";
      if (cmd) {
        const samplePath = join(pluginDataDir, "markitdown-health-sample.pdf");
        try {
          mkdirSync(pluginDataDir, { recursive: true });
          writeFileSync(samplePath, tinyPdfBytes());
          const out = await execFileText(cmd.file, [...cmd.prefix, samplePath], 60_000);
          pdfOk = /MarkItDown OK/.test(out);
          pdfDetail = pdfOk ? "sample PDF converted" : "conversion returned unexpected output";
        } catch (error) {
          pdfDetail = errorText(error).split("\n")[0].slice(0, 120);
        } finally {
          try {
            unlinkSync(samplePath);
          } catch {}
        }
      }
      items.push({
        key: "pdf",
        label: "PDF support",
        status: pdfOk ? "ok" : "missing",
        detail: pdfDetail,
        fix: pipFix("markitdown[pdf]"),
      });
      // Office converters import probe.
      let officeOk = false;
      let officeDetail = "not tested";
      try {
        await execFileText(pyPrefix[0], [...pyPrefix.slice(1), "-c", "import mammoth, pptx, openpyxl; print('ok')"], 30_000);
        officeOk = true;
        officeDetail = "mammoth / pptx / openpyxl importable";
      } catch (error) {
        officeDetail = errorText(error).split("\n")[0].slice(0, 120);
      }
      items.push({
        key: "office",
        label: "Office support (docx/pptx/xlsx)",
        status: officeOk ? "ok" : "missing",
        detail: officeDetail,
        fix: pipFix("markitdown[docx,pptx,xlsx]"),
      });
      const result = { checkedAt: now, items, ok: items.every((i) => i.status === "ok") };
      markitdownHealthCache = { at: now, result };
      return result;
    }
    async function convertWithMarkitdown(absPath) {
      let stat;
      try {
        stat = statSync(absPath);
      } catch {
        return null;
      }
      const key = `${absPath}|${Math.round(stat.mtimeMs)}|${stat.size}`;
      if (markitdownCache.has(key)) return markitdownCache.get(key);
      if (markitdownFailures.has(key)) return null;
      try {
        const cmd = await resolveMarkitdownCommand();
        if (!cmd) {
          markitdownFailures.add(key);
          return null;
        }
        const stdout = await execFileText(cmd.file, [...cmd.prefix, absPath], 120_000);
        if (!stdout.trim()) {
          markitdownFailures.add(key);
          return null;
        }
        const capped =
          stdout.length > 250000 ? stdout.slice(0, 250000) + "\n\n[... truncated by SoftART MarkItDown cap ...]" : stdout;
        if (markitdownCache.size >= 30) markitdownCache.delete(markitdownCache.keys().next().value);
        markitdownCache.set(key, capped);
        return capped;
      } catch (error) {
        markitdownFailures.add(key);
        logger.warn("markitdown conversion failed", { path: absPath, error: errorText(error) });
        return null;
      }
    }
    async function convertAttachmentPart(part) {
      let absPath = localPathFromFilePart(part);
      let cleanupPath = null;
      if (!absPath) {
        const uri = part.uri ?? part.url ?? "";
        const match = typeof uri === "string" ? /^data:([^;,]+);base64,(.*)$/s.exec(uri) : null;
        if (!match) return null;
        const ext = markitdownExtension(part.name ?? part.filename ?? "") || (match[1].includes("pdf") ? ".pdf" : ".bin");
        const bytes = Buffer.from(match[2], "base64");
        if (!bytes.length || bytes.length > 20 * 1024 * 1024) return null;
        mkdirSync(join(pluginDataDir, "markitdown-uploads"), { recursive: true });
        cleanupPath = join(pluginDataDir, "markitdown-uploads", `${randomUUID()}${ext}`);
        writeFileSync(cleanupPath, bytes);
        absPath = cleanupPath;
      } else {
        absPath = resolveDocPath(absPath);
      }
      try {
        return await convertWithMarkitdown(absPath);
      } finally {
        if (cleanupPath) {
          try {
            unlinkSync(cleanupPath);
          } catch {}
        }
      }
    }

    const touchStats = (sessionID) => {
      const key = typeof sessionID === "string" && sessionID ? sessionID : "__unknown__";
      let stats = sessions.get(key);
      if (!stats) {
        stats = createSessionStats();
        sessions.set(key, stats);
        if (sessions.size > MAX_TRACKED_SESSIONS) {
          const oldest = sessions.keys().next().value;
          if (oldest !== undefined) sessions.delete(oldest);
        }
      }
      return stats;
    };

    // Effective config for a session: its override preset when set, else global.
    const configFor = (sessionID) => {
      const stats = typeof sessionID === "string" ? sessions.get(sessionID) : null;
      const override = stats?.overridePreset;
      if (!override || !PRESET_NAMES.includes(override)) return config;
      const cached = sessionConfigs.get(sessionID);
      if (cached && cached.preset === override) return cached.cfg;
      const cfg = applySavedOverrides(resolveConfig({ ...rawOptions, preset: override }, () => {}));
      sessionConfigs.set(sessionID, { preset: override, cfg });
      if (sessionConfigs.size > MAX_TRACKED_SESSIONS) sessionConfigs.clear();
      return cfg;
    };

    const unwrapSession = (response) => {
      if (response && typeof response === "object" && "data" in response && response.data && typeof response.data === "object") {
        return response.data;
      }
      return response;
    };

    const isSubAgent = async (sessionID) => {
      if (!sessionID) return false;
      if (subAgentCache.has(sessionID)) return subAgentCache.get(sessionID);
      let result = false;
      try {
        const info = unwrapSession(await ctx.session.get({ sessionID }));
        result = typeof info?.parentID === "string" && info.parentID.length > 0;
      } catch {
        result = false;
      }
      if (subAgentCache.size > MAX_SUBAGENT_CACHE) subAgentCache.clear();
      subAgentCache.set(sessionID, result);
      return result;
    };

    const skippedForSession = async (sessionID) => {
      if (config.applyToSubAgents) return false;
      return isSubAgent(sessionID);
    };

    const schemaSavedTokens = () => {
      let chars = 0;
      for (const entry of schemaSaving.tools.values()) chars += Math.max(0, entry.before - entry.after);
      return Math.ceil(chars / 4);
    };

    const memoryFile = () => memoryStorePath(pluginDataDir, directory);
    const navFile = () => navCacheFile(pluginDataDir, directory);

    const buildStatus = (sessionID) => {
      const stats = sessionID ? sessions.get(sessionID) : null;
      const summary = stats ? statsSummary(stats) ?? {
        dispatches: stats.dispatches,
        modifiedDispatches: stats.modifiedDispatches,
        prunedOutputs: stats.prunedOutputs,
        tokensSaved: stats.tokensSaved,
        turns: stats.turns ?? 0,
        byReason: { ...stats.byReason },
        optimizer: { ...(stats.optimizer ?? createOptimizerStats()) },
        missedTokens: stats.missedTokens ?? 0,
        lastPreview: Array.isArray(stats.lastPreview) ? [...stats.lastPreview] : [],
        overridePreset: stats.overridePreset ?? null,
        memoryGate: { ...(stats.memoryGate ?? {}) },
        cacheDedupedParts: stats.cacheDedupedParts ?? 0,
        autoSwitches: stats.autoSwitches ?? 0,
        autoLast: stats.autoLast ? { ...stats.autoLast } : null,
        last: null,
      } : null;
      const sumReasons = (target, source) => {
        if (!source || typeof source !== "object") return;
        for (const key of Object.keys(target)) {
          target[key] += Number(source[key]) || 0;
        }
      };
      let aggregate = {
        sessions: sessions.size,
        dispatches: 0,
        prunedOutputs: 0,
        tokensSaved: 0,
        missedTokens: 0,
        autoSwitches: 0,
        turns: 0,
        optimizerSaved: 0,
        optimizerCalls: 0,
        optimizer: { ...createOptimizerStats() },
        byReason: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
        byReasonTokens: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
      };
      const recent = [];
      for (const [id, entry] of sessions) {
        aggregate.dispatches += entry.dispatches;
        aggregate.prunedOutputs += entry.prunedOutputs;
        aggregate.tokensSaved += entry.tokensSaved;
        aggregate.missedTokens += entry.missedTokens ?? 0;
        aggregate.autoSwitches += entry.autoSwitches ?? 0;
        aggregate.turns += entry.turns ?? 0;
        sumReasons(aggregate.byReason, entry.byReason);
        sumReasons(aggregate.byReasonTokens, entry.byReasonTokens);
        const opt = entry.optimizer ?? createOptimizerStats();
        aggregate.optimizerSaved += opt.savedTokens ?? 0;
        aggregate.optimizerCalls += opt.calls ?? 0;
        for (const kind of Object.keys(aggregate.optimizer)) {
          if (typeof aggregate.optimizer[kind] === "number" && typeof opt[kind] === "number") {
            aggregate.optimizer[kind] += opt[kind];
          }
        }
        if (aggregate.optimizer.checked && opt.checked) {
          for (const kind of Object.keys(aggregate.optimizer.checked)) {
            aggregate.optimizer.checked[kind] += Number(opt.checked[kind]) || 0;
          }
        }
        recent.push({
          sessionID: id,
          dispatches: entry.dispatches,
          prunedOutputs: entry.prunedOutputs,
          tokensSaved: entry.tokensSaved,
          optimizerSaved: opt.savedTokens ?? 0,
          optimizerCalls: opt.calls ?? 0,
          turns: entry.turns ?? 0,
          lastAt: entry.last?.at ?? null,
        });
      }
      recent.sort((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
      aggregate.optimizerSavedTotal = aggregate.optimizerSaved;
      const schema = { tools: schemaSaving.tools.size, savedTokens: schemaSavedTokens() };
      const optimizerSaved = summary?.optimizer?.savedTokens ?? 0;
      let memoryRecords = 0;
      try {
        memoryRecords = loadMemory(memoryFile(), directory).length;
      } catch {
        memoryRecords = 0;
      }
      let brain = null;
      let brainRecent = [];
      let brainRecordsList = [];
      let brainDocs = [];
      let brainSpacesList = [];
      try {
        if (config.memory?.brain) {
          const allBrain = loadBrainRecords(pluginDataDir, directory);
          brain = brainStats(allBrain);
          brainSpacesList = computeBrainSpaces(allBrain);
          brainRecordsList = [...allBrain]
            .sort((a, b) => b.ts - a.ts)
            .slice(0, 120)
            .map((r) => ({
              id: r.id,
              title: r.title,
              text: String(r.text || "").slice(0, 280),
              kind: r.kind,
              space: r.space || "workspace",
              scope: r.scope || "project",
              source: r.source || "memory",
              ts: r.ts,
              links: r.links || [],
              files: r.files || [],
            }));
          brainRecent = [...allBrain]
            .sort((a, b) => b.ts - a.ts)
            .slice(0, 24)
            .map((r) => ({
              id: r.id,
              title: r.title,
              space: r.space || "workspace",
              scope: r.scope || "project",
              source: r.source || "memory",
              ts: r.ts,
            }));
          const docCounts = new Map();
          for (const record of allBrain) {
            if (record.source === "doc" && record.files?.[0]) {
              docCounts.set(record.files[0], (docCounts.get(record.files[0]) || 0) + 1);
            }
          }
          brainDocs = listWorkspaceDocs(directory).map((doc) => ({ ...doc, ingested: docCounts.get(doc.path) || 0 }));
        }
      } catch {
        brain = null;
        brainRecent = [];
        brainRecordsList = [];
        brainDocs = [];
        brainSpacesList = [];
      }
      return {
        enabled: Boolean(config.enabled),
        preset: config.preset,
        presets: [...PRESET_NAMES],
        version: PLUGIN_VERSION,
        directory,
        features: {
          pruning: Boolean(config.enabled),
          slimDescriptions: Boolean(config.enabled && config.slim.enabled && config.slim.toolDescriptions),
          compactReads: Boolean(config.enabled && config.slim.enabled && config.slim.compactReads),
          compactEdits: Boolean(config.enabled && config.slim.enabled && config.slim.compactEdits),
          editLineRanges: Boolean(config.enabled && config.slim.enabled && config.slim.editLineRanges),
          shellRewrite: Boolean(config.enabled && config.shellFilter.enabled && config.shellFilter.rewriteCommands),
          shellCompact: Boolean(config.enabled && config.shellFilter.enabled && config.shellFilter.compactOutput),
          failureOnly: Boolean(config.enabled && config.shellFilter.enabled && config.shellFilter.compactOutput && config.shellFilter.failureOnly),
          genericCompact: Boolean(config.enabled && config.slim.enabled && config.slim.genericCompact),
          diffReads: Boolean(config.enabled && config.slim.enabled && config.slim.compactReads && config.slim.diffReads),
          cacheStablePrefix: Boolean(config.enabled && config.cacheStablePrefix),
          relevanceGate: Boolean(config.enabled && config.memory.enabled && config.memory.injectDigest && config.memory.relevanceGate),
          nav: Boolean(config.enabled && config.nav.enabled),
          memory: Boolean(config.enabled && config.memory.enabled),
          brain: Boolean(config.enabled && config.memory.enabled && config.memory.brain),
          markitdown: Boolean(config.markitdown?.enabled),
        },
        autoPreset: {
          enabled: Boolean(config.autoPreset?.enabled),
          state: config.preset,
          switches: aggregate.autoSwitches ?? 0,
          last: stats?.autoLast ?? null,
        },
        excludedPaths: [...(Array.isArray(config.excludedPaths) ? config.excludedPaths : [])],
        guardrailMonthlyUsd: config.guardrailMonthlyUsd ?? 0,
        activity: recentEvents.slice(-30).reverse(),
        sessionID: sessionID ?? null,
        session: summary,
        since: stats?.since ?? null,
        lastAt: stats?.last?.at ?? null,
        aggregate,
        recent: recent.slice(0, 8),
        schema,
        config: { ...config },
        tokensSavedTotal: (summary?.tokensSaved ?? 0) + optimizerSaved + schema.savedTokens,
        memoryRecords,
        brain,
        brainRecent,
        brainRecords: brainRecordsList,
        brainDocs,
        brainSpaces: brainSpacesList,
        brainHealth: { ...brainHealthLive },
        markitdown: { enabled: Boolean(config.markitdown?.enabled) },
        windows: usageWindows(),
        goQuota: refreshGoQuotaCache(),
        usageLimits: (() => {
          const lim = rawOptions.usageLimits && typeof rawOptions.usageLimits === "object" ? rawOptions.usageLimits : {};
          const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);
          return { h5: num(lim.h5), w7: num(lim.w7), m30: num(lim.m30) };
        })(),
        update: (() => {
          const st = readUpdateState();
          // Compare against the tree's CURRENT HEAD, not just recorded state:
          // a pull applies new code to disk while this instance keeps running
          // the old code — pendingReload is exactly that gap. (Stale state
          // files from manual resets must not resurrect a phantom reload.)
          const headSha = readHeadSha();
          const pendingReload = Boolean(headSha && loadedSha && headSha !== loadedSha);
          if (pendingReload && st.appliedSha !== headSha) {
            writeUpdateState({ appliedSha: headSha, appliedAt: Date.now(), result: "applied" });
          }
          return {
            autoUpdate: rawOptions.autoUpdate !== false,
            isGitClone: existsSync(join(pluginDir, ".git")),
            loadedSha,
            headSha,
            remoteSha: st.remoteSha ?? null,
            appliedSha: pendingReload ? headSha : null,
            lastCheckAt: st.lastCheckAt ?? null,
            available: Boolean(st.remoteSha && headSha && st.remoteSha !== headSha),
            pendingReload,
          };
        })(),
        limits: {
          budgetTokens: config.strategies.budget.enabled ? config.strategies.budget.maxTokens : null,
          shellMaxLines: config.shellFilter.maxLines,
          shellMaxChars: config.shellFilter.maxChars,
        },
      };
    };

    const applyPreset = (preset, persist = true) => {
      if (typeof preset !== "string" || !PRESET_NAMES.includes(preset)) {
        return { ok: false, preset: config.preset, enabled: Boolean(config.enabled), message: `unknown preset "${String(preset)}"` };
      }
      config = applySavedOverrides(resolveConfig({ ...rawOptions, preset }, (message) => logger.warn("config warning", { detail: message })));
      if (persist) saveState({ preset });
      logger.info("mode preset changed", { preset, enabled: config.enabled });
      return { ok: true, preset: config.preset, enabled: Boolean(config.enabled), message: `SoftART Token Saver mode: ${config.preset}` };
    };

    // ---------------------------------------------------------------------
    // 1) Context hook: outbound pruning + optional memory digest

    // Last user message text (for relevance-gated memory injection).
    const lastUserText = (messages) => {
      const parts = [];
      for (let i = messages.length - 1; i >= 0 && parts.length === 0; i--) {
        const message = messages[i];
        if (!message || message.role !== "user") continue;
        if (typeof message.content === "string") parts.push(message.content);
        else if (Array.isArray(message.content)) {
          for (const part of message.content) {
            if (typeof part?.text === "string") parts.push(part.text);
            else if (typeof part?.value === "string" && part.type === "text") parts.push(part.value);
          }
        }
      }
      return parts.join("\n").slice(0, 4000);
    };

    // Prompt-cache stability: dedupe identical system parts (keep first) and
    // move SoftART's volatile parts (memory digest, context hint) to the end
    // so the stable prefix stays byte-identical across requests.
    const stabilizeSystemParts = (system, stats) => {
      const seen = new Set();
      const stable = [];
      const memory = [];
      const hint = [];
      let deduped = 0;
      for (const part of system) {
        const text = typeof part?.text === "string" ? part.text : null;
        if (text !== null) {
          if (seen.has(text)) {
            deduped++;
            continue;
          }
          seen.add(text);
          if (text.includes("[SoftART project memory]") || text.includes("[SoftART local brain]")) {
            memory.push(part);
            continue;
          }
          if (text.includes("[SoftART context hint]")) {
            hint.push(part);
            continue;
          }
        }
        stable.push(part);
      }
      if (deduped > 0 && stats) stats.cacheDedupedParts = (stats.cacheDedupedParts ?? 0) + deduped;
      return [...stable, ...memory, ...hint];
    };

    const AUTO_RANK = { lite: 0, full: 1, ultra: 2 };
    const suggestedAutoPreset = (toolTokens) => {
      if (toolTokens >= 60000) return "ultra";
      if (toolTokens >= 20000) return "full";
      return "lite";
    };
    const maybeAutoPreset = (stats, toolTokens) => {
      if (stats?.overridePreset) return; // manual per-session choice wins
      if (!config.enabled || !config.autoPreset?.enabled) return;
      const current = config.preset;
      if (!(current in AUTO_RANK)) return; // off: auto stays out of the way
      const suggested = suggestedAutoPreset(toolTokens);
      const lowerThreshold = current === "ultra" ? 60000 : current === "full" ? 20000 : 0;
      const shouldUp = AUTO_RANK[suggested] > AUTO_RANK[current];
      const shouldDown = AUTO_RANK[suggested] < AUTO_RANK[current] && toolTokens < lowerThreshold * 0.65;
      if (!shouldUp && !shouldDown) return;
      const from = current;
      applyPreset(suggested, false);
      stats.autoSwitches = (stats.autoSwitches ?? 0) + 1;
      stats.autoLast = { from, to: suggested, at: Date.now(), toolTokens };
      pushEvent("auto", "Auto-preset switched", `${from} → ${suggested} · ~${Math.round(toolTokens)} tool tokens`, 0);
      logger.info("auto-preset switched mode", { from, to: suggested, toolTokens });
    };

    // Volatile injections (digest/hints) go at the END of the last user
    // message, never into the system prompt: system + history stays a
    // byte-stable cacheable prefix and only this turn's tail changes.
    const lastUserMessage = (messages) => {
      if (!Array.isArray(messages)) return null;
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i] && messages[i].role === "user") return messages[i];
      }
      return null;
    };
    const contentCarries = (content, marker) => {
      if (typeof content === "string") return content.includes(marker);
      if (Array.isArray(content)) {
        return content.some(
          (part) => part && ((typeof part.text === "string" && part.text.includes(marker)) || contentCarries(part.content, marker)),
        );
      }
      return false;
    };
    const appendVolatileToLastUser = (messages, text) => {
      const message = lastUserMessage(messages);
      if (!message) return false;
      if (typeof message.content === "string") {
        message.content = message.content + "\n\n" + text;
        return true;
      }
      if (Array.isArray(message.content)) {
        message.content = [...message.content, { type: "text", text }];
        return true;
      }
      return false;
    };

    const handleContext = async (event) => {
      try {
        if (!event || !Array.isArray(event.messages) || event.messages.length === 0) return;
        if (shouldSkipAgent(event.agent)) return;
        if (await skippedForSession(event.sessionID)) {
          logger.debug("skipped sub-agent session", { sessionID: event.sessionID, agent: event.agent });
          return;
        }

        const cfg = configFor(event.sessionID);
        // MarkItDown: convert document attachments to Markdown before the
        // model (and pruning) sees them; cached per file so turns stay cheap.
        if (cfg.markitdown?.enabled && Array.isArray(event.messages)) {
          let convertedCount = 0;
          for (const message of event.messages) {
            if (!message || message.role !== "user" || !Array.isArray(message.content)) continue;
            for (let i = 0; i < message.content.length; i++) {
              const part = message.content[i];
              if (!part || typeof part !== "object" || !isMarkitdownDocument(part)) continue;
              const markdown = await convertAttachmentPart(part);
              if (markdown) {
                message.content[i] = {
                  type: "text",
                  text: `[SoftART MarkItDown] ${part.name ?? part.filename ?? "document"}\n\n${markdown}`,
                };
                convertedCount++;
              }
            }
          }
          if (convertedCount > 0) {
            pushEvent("markitdown", `MarkItDown converted ${convertedCount} attachment(s)`, "", 0);
          }
        }
        let dispatchStats;
        if (cfg.enabled) {
          const result = pruneTranscript(event.messages, cfg);
          dispatchStats = result.stats;
          if (result.stats.prunedCount > 0) {
            // Only the outbound transcript is modified; stored history is untouched.
            for (let i = 0; i < result.messages.length; i++) {
              if (result.messages[i] !== event.messages[i]) event.messages[i] = result.messages[i];
            }
          }
        } else {
          dispatchStats = {
            toolResults: 0,
            rawTokens: 0,
            finalTokens: 0,
            savedTokens: 0,
            missedTokens: 0,
            prunedCount: 0,
            byReason: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
            byReasonTokens: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
            currentTurn: event.messages.filter((message) => message && message.role === "user").length,
          };
        }

        const stats = touchStats(event.sessionID);
        const prunedBefore = stats.prunedOutputs ?? 0;
        const savedBefore = stats.tokensSaved ?? 0;
        recordDispatch(stats, dispatchStats, Date.now());
        maybeAutoPreset(stats, dispatchStats.rawTokens ?? 0);
        // One-time nudge: the model often never discovers code_nav/memory on
        // its own, leaving those layers idle while broad reads/greps pile up.
        if (
          cfg.enabled &&
          !stats.nudgedTools &&
          (stats.optimizer?.nav || 0) === 0 &&
          (stats.optimizer?.memory || 0) === 0 &&
          (dispatchStats.rawTokens ?? 0) > 8000 &&
          Array.isArray(event.system)
        ) {
          stats.nudgedTools = true;
          const nudgeText =
            "[SoftART hint] Prefer code_nav (symbol/graph/path/refs) over broad file reads or greps when exploring code, and the memory tool for durable facts — both return budgeted, cited answers.";
          if (!appendVolatileToLastUser(event.messages, nudgeText) && Array.isArray(event.system)) {
            event.system = [...event.system, { type: "text", text: nudgeText }];
          }
        }
        // Automatic brain upkeep: ingest workspace docs once per root per run.
        if (cfg.enabled && cfg.memory.brain && cfg.memory.autoSync && directory && !brainAutoSyncedRoots.has(directory)) {
          brainAutoSyncedRoots.add(directory);
          try {
            const synced = syncLocalDocs(pluginDataDir, directory);
            noteBrainSync(brainHealthLive, { added: synced.added, updated: synced.updated, at: Date.now(), auto: true });
            if (synced.added > 0 || synced.updated > 0) {
              pushEvent(
                "memory",
                "Local brain auto-synced",
                `${synced.added} added · ${synced.updated} updated · ${synced.files} doc(s)`,
                0,
              );
              logger.info("local brain auto-synced", { ...synced });
            }
          } catch (error) {
            logger.debug("local brain auto-sync skipped", { error: errorText(error) });
          }
        }
        const newPruned = (stats.prunedOutputs ?? 0) - prunedBefore;
        if (newPruned > 0) {
          const parts = Object.entries(dispatchStats.byReason || {})
            .filter(([, n]) => n > 0)
            .map(([reason, n]) => `${n} ${reason}`)
            .join(" · ");
          pushEvent(
            "prune",
            `Pruned ${newPruned} new output(s)`,
            parts + (dispatchStats.excludedCount > 0 ? ` · ${dispatchStats.excludedCount} via exclude rules` : ""),
            Math.max(0, (stats.tokensSaved ?? 0) - savedBefore),
          );
        }

        // Local brain digest (titles only, appended once): project + global
        // stores, linked expansion. With relevanceGate on, only records
        // matching the latest user message are injected; no match = no tokens.
        if (cfg.enabled && cfg.memory.enabled && cfg.memory.injectDigest && Array.isArray(event.system)) {
          try {
            const brainOn = cfg.memory.brain === true;
            const records = brainOn ? loadBrainRecords(pluginDataDir, directory) : loadMemory(memoryFile(), directory);
            const gated = cfg.memory.relevanceGate === true;
            const digest = gated
              ? brainOn
                ? brainDigest(records, lastUserText(event.messages), directory, cfg.memory.maxDigestItems)
                : memoryDigestRelevant(records, lastUserText(event.messages), cfg.memory.maxDigestItems)
              : memoryDigest(records, cfg.memory.maxDigestItems);
            const injectedItems = digest ? digest.split("\n").filter((line) => line.startsWith("- ")).length : 0;
            stats.memoryGate = {
              at: Date.now(),
              injected: injectedItems,
              total: records.length,
              relevant: gated ? injectedItems > 0 : true,
              gated,
            };
            if (gated) {
              noteBrainRecall(brainHealthLive, { injected: injectedItems, total: records.length, at: Date.now(), gated: true });
              pushEvent(
                "memory",
                "Memory digest gated",
                injectedItems > 0 ? `injected ${injectedItems} of ${records.length} record(s)` : `no relevant records — digest skipped`,
                0,
              );
            }
            const lastUser = lastUserMessage(event.messages);
            const alreadyInjected =
              event.system.some(
                (part) =>
                  typeof part?.text === "string" &&
                  (part.text.includes("[SoftART project memory]") || part.text.includes("[SoftART local brain]")),
              ) ||
              (lastUser &&
                (contentCarries(lastUser.content, "[SoftART project memory]") || contentCarries(lastUser.content, "[SoftART local brain]")));
            if (digest && !alreadyInjected) {
              if (!appendVolatileToLastUser(event.messages, digest) && Array.isArray(event.system)) {
                event.system = [...event.system, { type: "text", text: digest }];
              }
            }
          } catch (error) {
            logger.debug("memory digest skipped", { error: errorText(error) });
          }
        }

        // Context-pressure hint: once the outbound transcript is routinely
        // large, nudge the agent toward structural navigation and targeted
        // reads. Appended once per request (marker-checked), outbound-only.
        if (
          cfg.enabled &&
          cfg.preset !== "lite" &&
          dispatchStats.rawTokens > 60000 &&
          !event.system.some((part) => typeof part?.text === "string" && part.text.includes("[SoftART context hint]")) &&
          !contentCarries(lastUserMessage(event.messages)?.content, "[SoftART context hint]")
        ) {
          const saved = stats.tokensSaved ?? 0;
          const hintText = `[SoftART context hint] This session's outbound context is large. Prefer code_nav (outline / symbol / refs) and targeted grep/read ranges over whole-file reads, and avoid repeating reads of unchanged files.`;
          if (!appendVolatileToLastUser(event.messages, hintText) && Array.isArray(event.system)) {
            event.system = [...event.system, { type: "text", text: hintText }];
          }
          logger.info("context hint injected", { sessionID: event.sessionID, rawTokens: dispatchStats.rawTokens, savedTokens: saved });
        }

        if (cfg.enabled && cfg.cacheStablePrefix && Array.isArray(event.system)) {
          const beforeDeduped = stats.cacheDedupedParts ?? 0;
          event.system = stabilizeSystemParts(event.system, stats);
          const dedupedNow = (stats.cacheDedupedParts ?? 0) - beforeDeduped;
          if (dedupedNow > 0) pushEvent("cache", "Cache-stable prefix", `deduped ${dedupedNow} identical system part(s)`, 0);
        }

        if (dispatchStats.prunedCount > 0) {
          logger.info("pruned outbound context", {
            sessionID: event.sessionID,
            agent: event.agent,
            model: modelLabel(event.model),
            preset: config.preset,
            toolResults: dispatchStats.toolResults,
            pruned: dispatchStats.prunedCount,
            savedTokens: dispatchStats.savedTokens,
            rawTokens: dispatchStats.rawTokens,
            finalTokens: dispatchStats.finalTokens,
            dedupe: dispatchStats.byReason.dedupe,
            supersededReads: dispatchStats.byReason.supersededReads,
            purgeErrors: dispatchStats.byReason.purgeErrors,
            budget: dispatchStats.byReason.budget,
          });
        } else {
          logger.debug("dispatch unchanged", {
            sessionID: event.sessionID,
            agent: event.agent,
            model: modelLabel(event.model),
            preset: config.preset,
            toolResults: dispatchStats.toolResults,
            toolTokens: dispatchStats.rawTokens,
          });
        }
      } catch (error) {
        logger.warn("context hook failed; passing transcript through unchanged", {
          sessionID: event?.sessionID,
          error: errorText(error),
        });
      }
    };

    const contextRegistration = await ctx.session.hook("context", handleContext);

    // ---------------------------------------------------------------------
    // 2) Tool transform: slim descriptions + register our own tools

    const TOKEN_SAVER_DESCRIPTION =
      "SoftART Token Saver: report context-pruning and optimizer statistics for this session, or switch the optimizer mode (off, lite, full, ultra). Input: action = stats (default) | status | set_preset (needs preset).";

    const CODE_NAV_DESCRIPTION =
      "Structural code navigation over workspace source files (outline, symbol search, references, call/import graph) — cheaper than reading whole files. Actions: outline [query = path filter], symbol [query = name substring or /regex/], refs [query = identifier], file [query = exact path], graph [query = symbol/file, depth 1-3: BFS neighborhood as annotated hops], path [query = \"A -> B\" or query=A + target=B: shortest connection], explain [query = symbol: callers/callees/blast radius], stats. Graph edges carry EXTRACTED/AMBIGUOUS confidence with file:line citations. refresh=true rebuilds the index.";

    const MEMORY_DESCRIPTION =
      "Persistent local brain that survives across sessions and projects (100% on-disk, no network). Progressive disclosure: action=index lists recent titles; action=search with query=... finds matches across project + global stores; action=get with id=... returns full text; action=add with title=... and text=... saves (optional kind, tags, files, space, links, scope=global to share across projects); action=sync ingests local README/AGENTS/docs into the brain; action=link with id + targetId connects two records so recall can expand through links; action=forget with id=...; action=clear clears the project store.";

    const makeTokenSaverTool = () => ({
      name: TOOL_NAME,
      description: TOKEN_SAVER_DESCRIPTION,
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["stats", "status", "set_preset"] },
          preset: { type: "string", enum: [...PRESET_NAMES] },
          sessionID: { type: "string" },
        },
        additionalProperties: false,
      },
      options: { codemode: true, permission: TOOL_NAME },
      execute: async (input, toolContext) => {
        const action = typeof input?.action === "string" ? input.action : "stats";
        const sessionID = toolContext?.sessionID;
        if (action === "set_preset") {
          const result = applyPreset(input?.preset);
          return {
            content: result.ok
              ? `${result.message}. Layers now: ${JSON.stringify(buildStatus(sessionID).features)}`
              : `Could not switch mode: ${result.message}. Valid presets: ${PRESET_NAMES.join(", ")}.`,
            metadata: { ok: result.ok, preset: result.preset, enabled: result.enabled },
          };
        }
        if (action === "status") {
          return { content: JSON.stringify(buildStatus(sessionID), null, 2), metadata: buildStatus(sessionID) };
        }
        const stats = sessions.get(sessionID);
        const eff = configFor(sessionID);
        return {
          content: formatStats(stats, eff),
          metadata: { ...(statsSummary(stats) ?? {}), preset: eff.preset, enabled: Boolean(eff.enabled) },
        };
      },
    });

    const makeCodeNavTool = () => ({
      name: "code_nav",
      description: CODE_NAV_DESCRIPTION,
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["outline", "symbol", "refs", "file", "stats", "graph", "path", "explain"] },
          query: { type: "string" },
          target: { type: "string" },
          depth: { type: "integer", minimum: 1, maximum: 3 },
          limit: { type: "integer", minimum: 1, maximum: 120 },
          maxChars: { type: "integer", minimum: 800, maximum: 12000 },
          refresh: { type: "boolean" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      options: { codemode: true, permission: "code_nav" },
      execute: async (input, toolContext) => {
        const cfg = configFor(toolContext?.sessionID);
        if (!cfg.enabled || !cfg.nav.enabled) {
          return { content: `code_nav is disabled in mode "${cfg.preset}".`, metadata: { enabled: false, preset: cfg.preset } };
        }
        try {
          const loaded = loadIndex(directory, { cacheFile: navFile(), force: input?.refresh === true });
          const text = queryIndex(loaded.index, input ?? {});
          recordOptimization(touchStats(toolContext?.sessionID), "nav");
          if (input?.action === "graph" || input?.action === "path" || input?.action === "explain") {
            pushEvent(
              "graph",
              `Graph ${input.action}`,
              `${input.query ?? ""}${input.target ? " -> " + input.target : ""}`.trim().slice(0, 80),
              0,
            );
          }
          const symbolCount = loaded.index.files.reduce((sum, file) => sum + file.symbols.length, 0);
          logger.debug("code_nav query", {
            action: input?.action,
            files: loaded.index.files.length,
            cached: loaded.cached,
            chars: text.length,
          });
          return {
            content: text,
            metadata: { cached: loaded.cached, files: loaded.index.files.length, symbols: symbolCount, builtAt: loaded.index.builtAt },
          };
        } catch (error) {
          logger.warn("code_nav failed", { error: errorText(error) });
          return { content: `code_nav failed: ${errorText(error)}`, metadata: { error: errorText(error) } };
        }
      },
    });

    const makeMemoryTool = () => ({
      name: "memory",
      description: MEMORY_DESCRIPTION,
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["index", "search", "get", "add", "forget", "clear", "sync", "link"] },
          query: { type: "string" },
          id: { type: "string" },
          targetId: { type: "string" },
          title: { type: "string" },
          text: { type: "string" },
          kind: { type: "string", enum: ["decision", "pattern", "bug", "command", "fact", "note"] },
          tags: { type: "array", items: { type: "string" } },
          files: { type: "array", items: { type: "string" } },
          space: { type: "string" },
          links: { type: "array", items: { type: "string" } },
          scope: { type: "string", enum: ["project", "global"] },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["action"],
        additionalProperties: false,
      },
      options: { codemode: true, permission: "memory" },
      execute: async (input, toolContext) => {
        const cfg = configFor(toolContext?.sessionID);
        if (!cfg.enabled || !cfg.memory.enabled) {
          return { content: `memory is disabled in mode "${cfg.preset}".`, metadata: { enabled: false, preset: cfg.preset } };
        }
        const action = typeof input?.action === "string" ? input.action : "index";
        const file = memoryFile();
        try {
          const stats = touchStats(toolContext?.sessionID);
          const brainOn = cfg.memory.brain === true;
          if (action === "add") {
            const record = brainOn
              ? addBrainRecord(pluginDataDir, directory, {
                  title: input.title,
                  text: input.text,
                  kind: input.kind,
                  tags: input.tags,
                  files: input.files,
                  space: input.space,
                  links: input.links,
                  scope: input.scope,
                })
              : addMemory(file, directory, {
                  title: input.title,
                  text: input.text,
                  kind: input.kind,
                  tags: input.tags,
                  files: input.files,
                });
            recordOptimization(stats, "memory");
            logger.info("memory added", { id: record.id, kind: record.kind, title: record.title });
            return { content: `Saved ${record.id} [${record.kind}] ${record.title}`, metadata: memorySummary(record) };
          }
          if (action === "sync") {
            const result = brainOn
              ? syncLocalDocs(pluginDataDir, directory)
              : { added: 0, updated: 0, skipped: 0, files: 0, total: 0 };
            recordOptimization(stats, "memory");
            pushEvent(
              "memory",
              "Local brain synced",
              `${result.added} added · ${result.updated} updated · ${result.files} doc(s)`,
              0,
            );
            return {
              content: `Local brain sync: ${result.added} added, ${result.updated} updated, ${result.skipped} skipped from ${result.files} doc(s); ${result.total} project record(s) total.`,
              metadata: { ...result },
            };
          }
          if (action === "link") {
            const linked = brainOn ? linkBrainRecords(pluginDataDir, directory, input.id, input.targetId) : null;
            recordOptimization(stats, "memory");
            return {
              content: linked
                ? `Linked ${linked.a.id} <-> ${linked.b.id}.`
                : `Could not link records (both ids must exist and differ).`,
              metadata: { linked: Boolean(linked) },
            };
          }
          const records = brainOn ? loadBrainRecords(pluginDataDir, directory) : loadMemory(file, directory);
          recordOptimization(stats, "memory");
          if (action === "search") {
            return { content: memorySearchText(records, input.query ?? "", input.limit ?? 8), metadata: { records: records.length } };
          }
          if (action === "get") {
            return { content: memoryGetText(records, input.id), metadata: { records: records.length } };
          }
          if (action === "forget") {
            const removed = brainOn ? forgetBrainRecord(pluginDataDir, directory, input.id) : forgetMemory(file, directory, input.id);
            return {
              content: removed ? `Forgot ${removed.id} [${removed.kind}] ${removed.title}` : `No memory record with id "${String(input.id ?? "")}".`,
              metadata: { removed: Boolean(removed), id: removed?.id ?? null },
            };
          }
          if (action === "clear") {
            const count = clearMemory(file, directory);
            return { content: `Cleared ${count} project memory record(s) (global brain untouched).`, metadata: { cleared: count } };
          }
          if (action !== "index") {
            return { content: `Unknown memory action "${action}". Use index, search, get, add, forget, clear, sync, or link.`, metadata: { records: records.length } };
          }
          return { content: memoryIndexText(records, input.limit ?? 20), metadata: { records: records.length } };
        } catch (error) {
          logger.warn("memory tool failed", { action, error: errorText(error) });
          return { content: `memory ${action} failed: ${errorText(error)}`, metadata: { error: errorText(error) } };
        }
      },
    });

    let toolTransformRegistration;
    try {
      toolTransformRegistration = await ctx.tool.transform((tools) => {
        if (config.enabled && config.slim.enabled && config.slim.toolDescriptions) {
          for (const tool of tools.list()) {
            const slim = slimDescriptionFor(tool.id);
            if (!slim || tool.description === slim) continue;
            const before = typeof tool.description === "string" ? tool.description.length : 0;
            if (before > slim.length) {
              tools.update(tool.id, (t) => {
                t.description = slim;
              });
              schemaSaving.tools.set(tool.id, { before, after: slim.length });
            }
          }
        }
        tools.add(makeTokenSaverTool());
        tools.add(makeCodeNavTool());
        tools.add(makeMemoryTool());
      });
    } catch (error) {
      logger.warn("failed to register SoftART Token Saver tools", { error: errorText(error) });
    }

    // ---------------------------------------------------------------------
    // 3) execute.before: shell rewrite + edit line-range expansion

    const expandEditLineRange = (event) => {
      const input = event.input;
      if (!input || typeof input !== "object") return;
      if (typeof input.filePath !== "string" || typeof input.oldString !== "string") return;
      const range = input.oldString.trim().match(LINE_RANGE_RE);
      if (!range) return;
      noteOptimizerCheck(touchStats(event.sessionID), "editRange");
      const filePath = isAbsolute(input.filePath) ? resolve(input.filePath) : resolve(directory, input.filePath);
      let content;
      try {
        content = readFileSync(filePath, "utf8");
      } catch {
        return;
      }
      // A literal match always wins; only then interpret "N" / "N-M" as a range.
      if (content.includes(input.oldString)) return;
      const lines = content.split("\n");
      const startLine = Number.parseInt(range[1], 10);
      const endLine = range[2] ? Number.parseInt(range[2], 10) : startLine;
      if (startLine < 1 || endLine > lines.length || startLine > endLine) return;
      const replacement = lines.slice(startLine - 1, endLine).join("\n");
      if (!replacement || replacement === input.oldString) return;
      input.oldString = replacement;
      recordOptimization(touchStats(event.sessionID), "editRange");
      logger.debug("expanded edit line range", {
        sessionID: event.sessionID,
        file: filePath,
        range: `${startLine}-${endLine}`,
        chars: replacement.length,
      });
    };

    let beforeRegistration;
    try {
      beforeRegistration = await ctx.tool.hook("execute.before", async (event) => {
        try {
          if (!event) return;
          const cfg = configFor(event.sessionID);
          if (!cfg.enabled) return;
          if (await skippedForSession(event.sessionID)) return;
          const tool = event.tool;
          if (tool === "shell" || tool === "bash") {
            if (!(cfg.shellFilter.enabled && cfg.shellFilter.rewriteCommands)) return;
            const input = event.input;
            if (!input || typeof input !== "object" || typeof input.command !== "string") return;
            noteOptimizerCheck(touchStats(event.sessionID), "shellRewrite");
            const rewritten = rewriteCommand(input.command, process.platform);
            if (rewritten && rewritten.rule && typeof rewritten.command === "string" && rewritten.command !== input.command) {
              const before = input.command;
              input.command = rewritten.command;
              recordOptimization(touchStats(event.sessionID), "shellRewrite");
              logger.debug("rewrote shell command", {
                sessionID: event.sessionID,
                rule: rewritten.rule,
                before,
                after: rewritten.command,
              });
            }
            return;
          }
          if (tool === "edit" && cfg.slim.enabled && cfg.slim.editLineRanges) {
            expandEditLineRange(event);
          }
        } catch (error) {
          logger.warn("execute.before hook failed; call left unchanged", {
            tool: event?.tool,
            error: errorText(error),
          });
        }
      });
    } catch (error) {
      logger.warn("failed to register execute.before hook", { error: errorText(error) });
    }

    // ---------------------------------------------------------------------
    // 4) execute.after: compact read / edit / shell results

    const handleAfter = async (event) => {
      try {
        if (!event || event.status !== "completed") return;
        const tool = String(event.tool || "").split(".").pop().toLowerCase();
        const cfg = configFor(event.sessionID);
        if (!cfg.enabled) return;
        if (await skippedForSession(event.sessionID)) return;
        const result = event.result;
        const textInfo = readResultText(result);
        if (!textInfo) return;

        if (tool === "read") {
          if (cfg.markitdown?.enabled) {
            const inputPath = event.input?.filePath ?? event.input?.path ?? event.input?.filename;
            if (typeof inputPath === "string" && isMarkitdownDocument(inputPath)) {
              const markdown = await convertWithMarkitdown(resolveDocPath(inputPath));
              if (markdown && replaceResultText(event, result, textInfo, markdown)) {
                const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(markdown));
                recordOptimization(touchStats(event.sessionID), "genericCompact", savedTokens);
                pushEvent("markitdown", "MarkItDown converted read", inputPath, savedTokens);
                return;
              }
            }
          }
          if (!(cfg.slim.enabled && cfg.slim.compactReads)) return;
          noteOptimizerCheck(touchStats(event.sessionID), "readCompact");
          // Diff re-reads: a repeat read of the same path+range becomes an
          // unchanged placeholder or a compact +/- diff vs the previous read.
          if (cfg.slim.diffReads) {
            noteOptimizerCheck(touchStats(event.sessionID), "diffRead");
            const parsed = parseReadOutput(textInfo.text);
            if (parsed) {
              const cacheKey = `${event.sessionID ?? ""}|${parsed.path}|${parsed.start}-${parsed.end}`;
              const previous = readCache.get(cacheKey);
              readCache.set(cacheKey, textInfo.text);
              if (readCache.size > 500) readCache.clear();
              if (previous) {
                const diffed = buildDiffReadResult(previous, textInfo.text);
                if (diffed && diffed.changed) {
                  if (!replaceResultText(event, result, textInfo, diffed.text)) return;
                  const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(diffed.text));
                  recordOptimization(touchStats(event.sessionID), "diffRead", savedTokens);
                  pushEvent(
                    "diffRead",
                    diffed.kind === "unchanged" ? "Unchanged re-read" : "Changed re-read (diff)",
                    `${parsed.path}:${parsed.start}-${parsed.end}`,
                    savedTokens,
                  );
                  logger.debug("diffed repeated read", {
                    sessionID: event.sessionID,
                    kind: diffed.kind,
                    savedTokens,
                    addedLines: diffed.addedLines,
                    removedLines: diffed.removedLines,
                  });
                  return;
                }
              }
            }
          }
          const compacted = compactReadOutput(textInfo.text, directory);
          if (!compacted.changed) {
            // Unknown read format (no relativizable header): still give the
            // output generic compaction so long reads get capped/deduped.
            if (cfg.slim.genericCompact) {
              noteOptimizerCheck(touchStats(event.sessionID), "genericCompact");
              const generic = compactGenericOutput(textInfo.text, { maxLines: cfg.shellFilter.maxLines });
              if (generic.changed && replaceResultText(event, result, textInfo, generic.text)) {
                const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(generic.text));
                recordOptimization(touchStats(event.sessionID), "genericCompact", savedTokens);
                if (savedTokens >= 100) pushEvent("generic", "Generic output compacted", "read", savedTokens);
              }
            }
            return;
          }
          if (!replaceResultText(event, result, textInfo, compacted.text)) return;
          const savedTokens = estimateTokens(compacted.text) === 0 ? 0 : Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text));
          recordOptimization(touchStats(event.sessionID), "readCompact", savedTokens);
          logger.debug("compacted read output", {
            sessionID: event.sessionID,
            savedChars: compacted.savedChars,
            savedTokens,
          });
          return;
        }

        if (tool === "edit") {
          if (!(cfg.slim.enabled && cfg.slim.compactEdits)) return;
          noteOptimizerCheck(touchStats(event.sessionID), "editCompact");
          const compacted = compactEditOutput(textInfo.text);
          if (!compacted.changed) return;
          if (!replaceResultText(event, result, textInfo, compacted.text)) return;
          recordOptimization(touchStats(event.sessionID), "editCompact", Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text)));
          return;
        }

        if (tool !== "shell" && tool !== "bash") {
          // Generic compaction for every other tool's text output: minified
          // JSON, collapsed duplicate lines, capped long outputs. Protected
          // tools (question, todo, skill, our own) are never touched.
          if (cfg.slim.enabled && cfg.slim.genericCompact && !ALWAYS_PROTECTED_TOOLS.includes(event.tool)) {
            noteOptimizerCheck(touchStats(event.sessionID), "genericCompact");
            const compacted = compactGenericOutput(textInfo.text, { maxLines: cfg.shellFilter.maxLines });
            if (compacted.changed && replaceResultText(event, result, textInfo, compacted.text)) {
              const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text));
              recordOptimization(touchStats(event.sessionID), "genericCompact", savedTokens);
              if (savedTokens >= 100) pushEvent("generic", "Generic output compacted", String(event.tool).slice(0, 60), savedTokens);
            }
          }
          return;
        }

        // shell / bash
        if (!(cfg.shellFilter.enabled && cfg.shellFilter.compactOutput)) return;
        noteOptimizerCheck(touchStats(event.sessionID), "shellCompact");
        const input = event.input;
        const command = input && typeof input === "object" && typeof input.command === "string" ? input.command : "";
        const compacted = compactShellOutput(command, textInfo.text, {
          maxLines: cfg.shellFilter.maxLines,
          maxChars: cfg.shellFilter.maxChars,
          failureOnly: cfg.shellFilter.failureOnly === true,
        });
        if (!compacted.changed) return;
        if (!replaceResultText(event, result, textInfo, compacted.text)) return;
        const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text));
        recordOptimization(touchStats(event.sessionID), "shellCompact", savedTokens);
        if (compacted.family === "failure-only") {
          pushEvent("shell", "Failure-only shell filter", command.slice(0, 60), savedTokens);
        }
        logger.debug("compacted shell output", {
          sessionID: event.sessionID,
          family: compacted.family,
          truncated: compacted.truncated,
          savedChars: compacted.savedChars,
          savedTokens,
        });
      } catch (error) {
        logger.warn("execute.after hook failed; result left unchanged", {
          tool: event?.tool,
          error: errorText(error),
        });
      }
    };

    let afterRegistration;
    try {
      afterRegistration = await ctx.tool.hook("execute.after", handleAfter);
    } catch (error) {
      logger.warn("failed to register execute.after hook", { error: errorText(error) });
    }

    // ---------------------------------------------------------------------
    // 5) RPC for the band UI (and any other client)

    const rpcDefinition = {
      id: RPC_ID,
      methods: {
        status: {
          input: {
            type: "object",
            properties: { sessionID: { type: "string" } },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              enabled: { type: "boolean" },
              preset: { type: "string" },
              presets: { type: "array", items: { type: "string" } },
              version: { type: "string" },
            },
            required: ["enabled", "preset", "presets"],
            additionalProperties: true,
          },
        },
        setPreset: {
          input: {
            type: "object",
            properties: { preset: { type: "string", enum: [...PRESET_NAMES] } },
            required: ["preset"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              preset: { type: "string" },
              enabled: { type: "boolean" },
              message: { type: "string" },
            },
            required: ["ok", "preset", "enabled"],
            additionalProperties: true,
          },
        },
        setExcludedPaths: {
          input: {
            type: "object",
            properties: { paths: { type: "array", items: { type: "string" } } },
            required: ["paths"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              excludedPaths: { type: "array", items: { type: "string" } },
            },
            required: ["ok", "excludedPaths"],
            additionalProperties: true,
          },
        },
        setSessionPreset: {
          input: {
            type: "object",
            properties: {
              sessionID: { type: "string" },
              preset: { type: ["string", "null"], enum: [...PRESET_NAMES, null] },
            },
            required: ["sessionID"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              sessionID: { type: "string" },
              preset: { type: ["string", "null"] },
              effectivePreset: { type: "string" },
            },
            required: ["ok", "sessionID", "effectivePreset"],
            additionalProperties: true,
          },
        },
        setGuardrail: {
          input: {
            type: "object",
            properties: { usd: { type: "number", minimum: 0 } },
            required: ["usd"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              guardrailMonthlyUsd: { type: "number" },
            },
            required: ["ok", "guardrailMonthlyUsd"],
            additionalProperties: true,
          },
        },
        setAutoPreset: {
          input: {
            type: "object",
            properties: { enabled: { type: "boolean" } },
            required: ["enabled"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              enabled: { type: "boolean" },
              preset: { type: "string" },
            },
            required: ["ok", "enabled", "preset"],
            additionalProperties: true,
          },
        },
        brainAddDoc: {
          input: {
            type: "object",
            properties: {
              directory: { type: "string" },
              path: { type: "string" },
            },
            required: ["path"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              added: { type: "integer" },
              updated: { type: "integer" },
              files: { type: "integer" },
            },
            required: ["ok", "added", "updated", "files"],
            additionalProperties: true,
          },
        },
        brainPickLaunch: {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              started: { type: "boolean" },
              error: { type: "string" },
            },
            required: ["ok"],
            additionalProperties: true,
          },
        },
        brainPickResult: {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              done: { type: "boolean" },
              path: { type: "string" },
              cancelled: { type: "boolean" },
            },
            required: ["ok", "done"],
            additionalProperties: true,
          },
        },
        brainGraphExport: {
          input: {
            type: "object",
            properties: { directory: { type: "string" } },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              url: { type: "string" },
              path: { type: "string" },
            },
            required: ["ok", "path"],
            additionalProperties: true,
          },
        },
        brainAddExternal: {
          input: {
            type: "object",
            properties: {
              directory: { type: "string" },
              path: { type: "string" },
            },
            required: ["path"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              added: { type: "integer" },
              updated: { type: "integer" },
              files: { type: "integer" },
            },
            required: ["ok", "added", "updated", "files"],
            additionalProperties: true,
          },
        },
        brainForget: {
          input: {
            type: "object",
            properties: {
              directory: { type: "string" },
              id: { type: "string" },
            },
            required: ["id"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              removed: { type: "boolean" },
            },
            required: ["ok", "removed"],
            additionalProperties: true,
          },
        },
        brainForgetDoc: {
          input: {
            type: "object",
            properties: {
              directory: { type: "string" },
              path: { type: "string" },
            },
            required: ["path"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              removed: { type: "integer" },
            },
            required: ["ok", "removed"],
            additionalProperties: true,
          },
        },
        setBrainEnabled: {
          input: {
            type: "object",
            properties: { enabled: { type: "boolean" } },
            required: ["enabled"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              enabled: { type: "boolean" },
            },
            required: ["ok", "enabled"],
            additionalProperties: true,
          },
        },
        setMarkitdownEnabled: {
          input: {
            type: "object",
            properties: { enabled: { type: "boolean" } },
            required: ["enabled"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              enabled: { type: "boolean" },
              available: { type: "boolean" },
              error: { type: "string" },
            },
            required: ["ok", "enabled"],
            additionalProperties: true,
          },
        },
        markitdownHealth: {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              health: { type: "object" },
            },
            required: ["ok"],
            additionalProperties: true,
          },
        },
        brainSync: {
          input: {
            type: "object",
            properties: { directory: { type: "string" } },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              added: { type: "integer" },
              updated: { type: "integer" },
              files: { type: "integer" },
            },
            required: ["ok", "added", "updated", "files"],
            additionalProperties: true,
          },
        },
        graphExport: {
          input: {
            type: "object",
            properties: {
              query: { type: "string" },
              depth: { type: "integer", minimum: 1, maximum: 3 },
              directory: { type: "string" },
            },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              ok: { type: "boolean" },
              url: { type: "string" },
              path: { type: "string" },
            },
            required: ["ok", "path"],
            additionalProperties: true,
          },
        },
        graphOpenExternal: {
          input: {
            type: "object",
            properties: { target: { type: "string" } },
            required: ["target"],
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: true,
          },
        },
        graph: {
          input: {
            type: "object",
            properties: {
              action: { type: "string", enum: ["graph", "path", "explain"] },
              query: { type: "string" },
              target: { type: "string" },
              depth: { type: "integer", minimum: 1, maximum: 3 },
              directory: { type: "string" },
            },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: {
              action: { type: "string" },
              found: { type: "boolean" },
            },
            required: ["action", "found"],
            additionalProperties: true,
          },
        },
        stats: {
          input: {
            type: "object",
            properties: { sessionID: { type: "string" } },
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: { text: { type: "string" }, preset: { type: "string" } },
            required: ["text", "preset"],
            additionalProperties: true,
          },
        },
        checkUpdate: {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: true,
          },
        },
        refreshUsage: {
          input: {
            type: "object",
            properties: {},
            additionalProperties: false,
          },
          output: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: true,
          },
        },
      },
      events: {},
    };

    let rpcRegistration;
    try {
      rpcRegistration = await ctx.rpc.register(rpcDefinition, {
        status: async (input) => buildStatus(input?.sessionID),
        checkUpdate: async () => {
          if (rawOptions.autoUpdate === false) return { ok: false, reason: "auto-update is disabled in config" };
          if (!existsSync(join(pluginDir, ".git"))) {
            return { ok: false, reason: "not a git clone — reinstall via git clone to enable updates" };
          }
          await checkForUpdate(true);
          const summary = buildStatus(null).update;
          return { ok: true, ...summary };
        },
        refreshUsage: async () => {
          windowsCache.at = 0;
          const windows = usageWindows();
          const goQuota = refreshGoQuotaCache(true);
          return {
            ok: true,
            fetchedAt: Date.now(),
            windows: windows
              ? { h5: windows.h5?.tokens ?? 0, w7: windows.w7?.tokens ?? 0, m30: windows.m30?.tokens ?? 0 }
              : null,
            goQuota,
          };
        },
        setPreset: async (input) => applyPreset(input?.preset),
        setExcludedPaths: async (input) => {
          const paths = (Array.isArray(input?.paths) ? input.paths : [])
            .filter((p) => typeof p === "string" && p.trim().length > 0)
            .map((p) => p.trim())
            .slice(0, 50);
          config.excludedPaths = paths;
          savedState.excludedPaths = paths;
          saveState({ excludedPaths: paths });
          logger.info("exclude rules updated", { count: paths.length });
          return { ok: true, excludedPaths: [...paths] };
        },
        setAutoPreset: async (input) => {
          const enabled = input?.enabled === true;
          config.autoPreset.enabled = enabled;
          savedState.autoPresetEnabled = enabled;
          saveState({ autoPresetEnabled: enabled });
          logger.info("auto-preset toggled", { enabled, preset: config.preset });
          return { ok: true, enabled, preset: config.preset };
        },
        setSessionPreset: async (input) => {
          const sessionID = typeof input?.sessionID === "string" ? input.sessionID : "";
          const preset = typeof input?.preset === "string" && PRESET_NAMES.includes(input.preset) ? input.preset : null;
          const stats = touchStats(sessionID || "__unknown__");
          stats.overridePreset = preset;
          sessionConfigs.delete(sessionID);
          logger.info("per-session preset override changed", { sessionID, preset });
          return { ok: true, sessionID, preset, effectivePreset: configFor(sessionID).preset };
        },
        setGuardrail: async (input) => {
          const usd = Number.isFinite(input?.usd) ? Math.max(0, input.usd) : 0;
          config.guardrailMonthlyUsd = usd;
          savedState.guardrailMonthlyUsd = usd;
          saveState({ guardrailMonthlyUsd: usd });
          sessionConfigs.clear();
          logger.info("spend guardrail updated", { usd });
          return { ok: true, guardrailMonthlyUsd: usd };
        },
        brainAddDoc: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const result = syncLocalDoc(pluginDataDir, root, typeof input?.path === "string" ? input.path : "");
          if (result.ok) noteBrainSync(brainHealthLive, { added: result.added, updated: result.updated, at: Date.now(), auto: false });
          if (result.ok) {
            pushEvent(
              "memory",
              "Brain doc ingested",
              `${result.path}: ${result.added} added · ${result.updated} updated`,
              0,
            );
            logger.info("local brain doc ingested", { path: result.path, added: result.added, updated: result.updated });
          }
          return { ok: Boolean(result.ok), ...result, brain: brainStats(loadBrainRecords(pluginDataDir, root)) };
        },
        brainPickLaunch: async () => {
          if (platform() !== "win32") return { ok: false, started: false, error: "file picker is only supported on Windows" };
          try {
            mkdirSync(pluginDataDir, { recursive: true });
            const resultFile = join(pluginDataDir, "brain-pick-result.txt");
            const scriptFile = join(pluginDataDir, "brain-pick.ps1");
            const script = [
              "Add-Type -AssemblyName System.Windows.Forms",
              "$f = New-Object System.Windows.Forms.OpenFileDialog",
              "$f.Filter = 'Markdown files (*.md)|*.md|Text files (*.txt)|*.txt|All files (*.*)|*.*'",
              "$f.Multiselect = $false",
              "$f.Title = 'Select a document for the local brain'",
              "$out = ''",
              "if ($f.ShowDialog() -eq 'OK') { $out = $f.FileName }",
              `Set-Content -LiteralPath '${resultFile.replace(/'/g, "''")}' -Value $out -Encoding UTF8`,
            ].join("\r\n");
            writeFileSync(scriptFile, script, "utf8");
            try {
              unlinkSync(resultFile);
            } catch {}
            const child = execFile(
              "powershell.exe",
              ["-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", scriptFile],
              { windowsHide: false, detached: true, stdio: "ignore" },
              () => {},
            );
            child.unref();
            return { ok: true, started: true };
          } catch (error) {
            noteBrainPick(brainHealthLive, "launch-failed", Date.now());
            logger.warn("brain picker launch failed", { error: errorText(error) });
            return { ok: false, started: false, error: errorText(error) };
          }
        },
        brainPickResult: async () => {
          const resultFile = join(pluginDataDir, "brain-pick-result.txt");
          if (!existsSync(resultFile)) return { ok: true, done: false, path: "", cancelled: false };
          let picked = "";
          try {
            picked = readFileSync(resultFile, "utf8").trim();
          } catch {}
          try {
            unlinkSync(resultFile);
          } catch {}
          noteBrainPick(brainHealthLive, picked ? "picked" : "cancelled", Date.now());
          return { ok: true, done: true, path: picked, cancelled: !picked };
        },
        brainGraphExport: async (input) => {
          let root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          let records = loadBrainRecords(pluginDataDir, root);
          // The GUI's routed directory can differ from the session root the
          // status uses; fall back to the session root when it has the records.
          if (!records.length && root !== directory) {
            const fallback = loadBrainRecords(pluginDataDir, directory);
            if (fallback.length > 0) {
              records = fallback;
              root = directory;
            }
          }
          if (!records.length) {
            return {
              ok: false,
              path: "",
              error: "Local brain is empty for this workspace — sync docs first (Brain popup → Sync all local docs), then retry.",
            };
          }
          graphHtmlCurrent = graphHtmlFromData(brainGraphData(records));
          const url = await ensureGraphServer();
          if (url) {
            pushEvent("memory", "Memory graph 3D served", url, 0);
            logger.info("memory graph 3D served in memory", { url });
            return { ok: true, url, path: url };
          }
          const outPath = join(dirname(navFile()), "softart-graph-3d.html");
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, graphHtmlCurrent, "utf8");
          return { ok: true, path: outPath };
        },
        brainAddExternal: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const result = ingestExternalDoc(pluginDataDir, root, typeof input?.path === "string" ? input.path : "");
          if (result.ok) noteBrainSync(brainHealthLive, { added: result.added, updated: result.updated, at: Date.now(), auto: false });
          if (result.ok) {
            pushEvent("memory", "Brain file uploaded", `${result.path}: ${result.added} added · ${result.updated} updated`, 0);
            logger.info("local brain external doc ingested", { path: result.path, added: result.added });
          }
          return { ok: Boolean(result.ok), ...result, brain: brainStats(loadBrainRecords(pluginDataDir, root)) };
        },
        brainForget: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const removedRecord = forgetBrainRecord(pluginDataDir, root, typeof input?.id === "string" ? input.id : "");
          if (removedRecord) {
            pushEvent("memory", "Brain record removed", removedRecord.title, 0);
            logger.info("brain record removed", { id: removedRecord.id });
          }
          return { ok: true, removed: Boolean(removedRecord), brain: brainStats(loadBrainRecords(pluginDataDir, root)) };
        },
        brainForgetDoc: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const result = forgetBrainDoc(pluginDataDir, root, typeof input?.path === "string" ? input.path : "");
          if (result.removed > 0) {
            pushEvent("memory", "Brain doc removed", `${result.path}: ${result.removed} record(s)`, 0);
            logger.info("brain doc records removed", { path: result.path, removed: result.removed });
          }
          return { ok: true, ...result, brain: brainStats(loadBrainRecords(pluginDataDir, root)) };
        },
        setBrainEnabled: async (input) => {
          const enabled = input?.enabled === true;
          config.memory.brain = enabled;
          savedState.brainEnabled = enabled;
          saveState({ brainEnabled: enabled });
          sessionConfigs.clear();
          brainAutoSyncedRoots.clear();
          pushEvent("memory", enabled ? "Local brain enabled" : "Local brain disabled", "", 0);
          logger.info("local brain toggled", { enabled });
          return { ok: true, enabled };
        },
        setMarkitdownEnabled: async (input) => {
          const enabled = input?.enabled === true;
          if (enabled) {
            const health = await checkMarkitdownHealth(true);
            // CLI/Python/PDF block enabling; Office extras are advisory only.
            const blocking = health.items.filter((item) => item.status !== "ok" && item.key !== "office");
            if (blocking.length > 0) {
              return {
                ok: false,
                enabled: false,
                available: blocking.every((item) => item.key !== "cli"),
                error: `Missing: ${blocking.map((item) => item.label).join(", ")}. Run: ${blocking[0].fix}`,
                health,
              };
            }
          }
          config.markitdown.enabled = enabled;
          savedState.markitdownEnabled = enabled;
          saveState({ markitdownEnabled: enabled });
          sessionConfigs.clear();
          pushEvent("markitdown", enabled ? "MarkItDown enabled" : "MarkItDown disabled", "", 0);
          logger.info("markitdown toggled", { enabled });
          return { ok: true, enabled, available: true, health: await checkMarkitdownHealth(false) };
        },
        markitdownHealth: async () => {
          const health = await checkMarkitdownHealth(true);
          return { ok: true, health };
        },
        brainSync: async (input) => {
          let root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          if (root !== directory && listWorkspaceDocs(root).length === 0 && listWorkspaceDocs(directory).length > 0) {
            root = directory;
          }
          const result = syncLocalDocs(pluginDataDir, root);
          noteBrainSync(brainHealthLive, { added: result.added, updated: result.updated, at: Date.now(), auto: false });
          pushEvent(
            "memory",
            "Local brain synced",
            `${result.added} added · ${result.updated} updated · ${result.files} doc(s)`,
            0,
          );
          logger.info("local brain synced", { ...result });
          return { ok: true, ...result, brain: brainStats(loadBrainRecords(pluginDataDir, root)) };
        },
        graphExport: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const loaded = loadIndex(root, { cacheFile: navFile() });
          const probe = graphQuery(loaded.index, { action: "graph", query: input?.query ?? "", depth: input?.depth ?? 2 });
          if (!probe.nodes || probe.nodes.length === 0) {
            return {
              ok: false,
              path: "",
              error: "No indexed symbols under this workspace root — open the Graph panel and let the index build, then retry.",
            };
          }
          graphHtmlCurrent = graphHtml(loaded.index, { query: input?.query ?? "", depth: input?.depth ?? 2 });
          const url = await ensureGraphServer();
          if (url) {
            pushEvent("graph", "3D graph served in memory", url, 0);
            logger.info("interactive 3D graph served in memory (no file written)", { url });
            return { ok: true, url, path: url, opened: true };
          }
          // Fallback if the loopback bind failed: write the file as before.
          const outPath = join(dirname(navFile()), "softart-graph-3d.html");
          mkdirSync(dirname(outPath), { recursive: true });
          writeFileSync(outPath, graphHtmlCurrent, "utf8");
          pushEvent("graph", "3D graph exported to file", outPath, 0);
          logger.info("interactive 3D graph exported to file", { path: outPath });
          return { ok: true, path: outPath, opened: true };
        },
        graphOpenExternal: async (input) => {
          const target = typeof input?.target === "string" ? input.target : "";
          if (target.startsWith("http://127.0.0.1:") || target.startsWith("https://127.0.0.1:")) openInBrowser(target);
          return { ok: Boolean(target) };
        },
        graph: async (input) => {
          const root = typeof input?.directory === "string" && input.directory ? input.directory : directory;
          const loaded = loadIndex(root, { cacheFile: navFile() });
          return graphQuery(loaded.index, {
            action: typeof input?.action === "string" ? input.action : "graph",
            query: input?.query ?? "",
            target: input?.target ?? "",
            depth: input?.depth ?? 2,
          });
        },
        stats: async (input) => {
          const sessionID = input?.sessionID;
          return { text: formatStats(sessionID ? sessions.get(sessionID) : undefined, configFor(sessionID)), preset: configFor(sessionID).preset };
        },
      });
    } catch (error) {
      logger.warn("failed to register RPC; band controls may be unavailable", { error: errorText(error) });
    }

    logger.info("plugin loaded", {
      name: PLUGIN_NAME,
      version: PLUGIN_VERSION,
      app: ctx.app?.version,
      directory,
      dataDir: opencodeDataDir(),
      sqlite: Boolean(globalThis.__softartSqlite),
      preset: config.preset,
      enabled: config.enabled,
      debug: config.debug,
      applyToSubAgents: config.applyToSubAgents,
      minSavingsTokens: config.minSavingsTokens,
      dedupe: config.strategies.dedupe.enabled,
      supersededReads: config.strategies.supersededReads.enabled,
      purgeErrors: config.strategies.purgeErrors.enabled ? `after ${config.strategies.purgeErrors.afterTurns} turn(s)` : false,
      budget: config.strategies.budget.enabled
        ? `${config.strategies.budget.maxTokens} tokens / keep ${config.strategies.budget.keepTurns} turn(s)`
        : false,
      slim: config.slim.enabled ? Object.entries(config.slim).filter(([, v]) => v === true).map(([k]) => k).join("+") : false,
      shellFilter: config.shellFilter.enabled
        ? `${config.shellFilter.rewriteCommands ? "rewrite" : "no-rewrite"}+${config.shellFilter.compactOutput ? "compact" : "no-compact"} ${config.shellFilter.maxLines}L/${config.shellFilter.maxChars}C`
        : false,
      nav: config.nav.enabled,
      memory: config.memory.enabled ? (config.memory.injectDigest ? `digest<=${config.memory.maxDigestItems}` : "tool-only") : false,
      protectedTools: config.protectedTools.length ? config.protectedTools.join(",") : "none-extra",
    });

    return async () => {
      for (const timer of updateTimers) {
        try {
          clearTimeout(timer);
          clearInterval(timer);
        } catch {
          // Best effort.
        }
      }
      for (const registration of [contextRegistration, toolTransformRegistration, beforeRegistration, afterRegistration, rpcRegistration]) {
        try {
          await registration?.dispose?.();
        } catch {
          // Cleanup is best effort.
        }
      }
      logger.info("plugin unloaded", { name: PLUGIN_NAME, version: PLUGIN_VERSION });
    };
  },
});
