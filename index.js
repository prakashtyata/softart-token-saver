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

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { Plugin } from "@opencode/plugin";
import {
  PLUGIN_ID,
  PLUGIN_NAME,
  PLUGIN_VERSION,
  PRESET_NAMES,
  RPC_ID,
  TOOL_NAME,
  createSessionStats,
  createOptimizerStats,
  estimateTokens,
  formatStats,
  pruneTranscript,
  recordDispatch,
  recordOptimization,
  resolveConfig,
  shouldSkipAgent,
  statsSummary,
} from "./lib.js";
import {
  compactEditOutput,
  compactReadOutput,
  compactShellOutput,
  rewriteCommand,
  slimDescriptionFor,
} from "./optimize.js";
import { loadIndex, navCacheFile, queryIndex } from "./nav.js";
import {
  addMemory,
  clearMemory,
  forgetMemory,
  loadMemory,
  memoryDigest,
  memoryGetText,
  memoryIndexText,
  memorySearchText,
  memoryStorePath,
  memorySummary,
} from "./memory.js";

const MAX_TRACKED_SESSIONS = 500;
const MAX_SUBAGENT_CACHE = 1000;
const LINE_RANGE_RE = /^(\d+)(?:\s*-\s*(\d+))?$/;

function opencodeDataDir() {
  const data = process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share");
  return join(data, "opencode");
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
  return { tokens: 0, input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, cost: 0, steps: 0 };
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
    if (DatabaseSync) {
      const db = new DatabaseSync(dbPath, { readOnly: true });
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
        for (const row of rows) {
          const t = Number(row.t) || 0;
          const add = (w) => {
            w.input += Number(row.inp) || 0;
            w.output += Number(row.out) || 0;
            w.reasoning += Number(row.rea) || 0;
            w.cacheRead += Number(row.cr) || 0;
            w.cacheWrite += Number(row.cw) || 0;
            w.cost += Number(row.cost) || 0;
            w.steps += 1;
            w.tokens = w.input + w.output + w.reasoning + w.cacheRead + w.cacheWrite;
          };
          if (t >= cuts.m30) add(value.m30);
          if (t >= cuts.w7) add(value.w7);
          if (t >= cuts.h5) add(value.h5);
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
  if (!result || typeof result !== "object") return null;
  if (typeof result.output === "string") return { prop: "output", text: result.output };
  if (typeof result.content === "string") return { prop: "content", text: result.content };
  return null;
}

function replaceResultText(event, result, prop, text) {
  try {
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
    // Optional: enable token-usage windows where the host runtime ships node:sqlite.
    if (!globalThis.__softartSqlite) {
      try {
        const sqlite = await import("node:sqlite");
        if (sqlite && typeof sqlite.DatabaseSync === "function") globalThis.__softartSqlite = sqlite.DatabaseSync;
      } catch {
        globalThis.__softartSqlite = null;
      }
    }
    const directory = ctx.location?.directory ?? process.cwd();
    const pluginDataDir = join(opencodeDataDir(), PLUGIN_ID);
    const stateFile = join(pluginDataDir, "state.json");
    const rawOptions = ctx.options && typeof ctx.options === "object" ? ctx.options : {};

    const readSavedPreset = () => {
      try {
        const saved = JSON.parse(readFileSync(stateFile, "utf8"));
        if (saved && typeof saved.preset === "string" && PRESET_NAMES.includes(saved.preset)) return saved.preset;
      } catch {
        // No saved state yet.
      }
      return null;
    };
    const savePreset = (preset) => {
      try {
        mkdirSync(dirname(stateFile), { recursive: true });
        writeFileSync(stateFile, JSON.stringify({ preset, updatedAt: new Date().toISOString() }, null, 2), "utf8");
      } catch {
        // Persisting the band choice is best effort.
      }
    };

    const initialWarnings = [];
    const savedPreset = rawOptions.preset === undefined ? readSavedPreset() : null;
    const initialRaw = savedPreset ? { ...rawOptions, preset: savedPreset } : rawOptions;
    let config = resolveConfig(initialRaw, (message) => initialWarnings.push(message));
    const logger = createLogger(config.debug);
    for (const message of initialWarnings) logger.warn("config warning", { detail: message });
    if (savedPreset) logger.info("restored mode preset from band state", { preset: savedPreset });

    // ---------------------------------------------------------------------
    // Per-session bookkeeping

    const sessions = new Map();
    const subAgentCache = new Map();
    const schemaSaving = { tools: new Map() };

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
          nav: Boolean(config.enabled && config.nav.enabled),
          memory: Boolean(config.enabled && config.memory.enabled),
        },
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
        windows: usageWindows(),
        limits: {
          budgetTokens: config.strategies.budget.enabled ? config.strategies.budget.maxTokens : null,
          shellMaxLines: config.shellFilter.maxLines,
          shellMaxChars: config.shellFilter.maxChars,
        },
      };
    };

    const applyPreset = (preset) => {
      if (typeof preset !== "string" || !PRESET_NAMES.includes(preset)) {
        return { ok: false, preset: config.preset, enabled: Boolean(config.enabled), message: `unknown preset "${String(preset)}"` };
      }
      config = resolveConfig({ ...rawOptions, preset }, (message) => logger.warn("config warning", { detail: message }));
      savePreset(preset);
      logger.info("mode preset changed", { preset, enabled: config.enabled });
      return { ok: true, preset: config.preset, enabled: Boolean(config.enabled), message: `SoftART Token Saver mode: ${config.preset}` };
    };

    // ---------------------------------------------------------------------
    // 1) Context hook: outbound pruning + optional memory digest

    const handleContext = async (event) => {
      try {
        if (!event || !Array.isArray(event.messages) || event.messages.length === 0) return;
        if (shouldSkipAgent(event.agent)) return;
        if (await skippedForSession(event.sessionID)) {
          logger.debug("skipped sub-agent session", { sessionID: event.sessionID, agent: event.agent });
          return;
        }

        let dispatchStats;
        if (config.enabled) {
          const result = pruneTranscript(event.messages, config);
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
            prunedCount: 0,
            byReason: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
            byReasonTokens: { dedupe: 0, supersededReads: 0, purgeErrors: 0, budget: 0 },
            currentTurn: event.messages.filter((message) => message && message.role === "user").length,
          };
        }

        const stats = touchStats(event.sessionID);
        recordDispatch(stats, dispatchStats, Date.now());

        // Persistent project memory digest (titles only, appended once).
        if (config.enabled && config.memory.enabled && config.memory.injectDigest && Array.isArray(event.system)) {
          try {
            const records = loadMemory(memoryFile(), directory);
            const digest = memoryDigest(records, config.memory.maxDigestItems);
            if (digest && !event.system.some((part) => typeof part?.text === "string" && part.text.includes("[SoftART project memory]"))) {
              event.system = [...event.system, { type: "text", text: digest }];
            }
          } catch (error) {
            logger.debug("memory digest skipped", { error: errorText(error) });
          }
        }

        // Context-pressure hint: once the outbound transcript is routinely
        // large, nudge the agent toward structural navigation and targeted
        // reads. Appended once per request (marker-checked), outbound-only.
        if (
          config.enabled &&
          config.preset !== "lite" &&
          Array.isArray(event.system) &&
          dispatchStats.rawTokens > 60000 &&
          !event.system.some((part) => typeof part?.text === "string" && part.text.includes("[SoftART context hint]"))
        ) {
          const saved = stats.tokensSaved ?? 0;
          event.system = [
            ...event.system,
            {
              type: "text",
              text: `[SoftART context hint] The outbound context is ~${dispatchStats.rawTokens} tokens this request; Token Saver has kept ~${saved} tokens out of requests this session. Prefer code_nav (outline / symbol / refs) and targeted grep/read ranges over whole-file reads, and avoid repeating reads of unchanged files.`,
            },
          ];
          logger.info("context hint injected", { sessionID: event.sessionID, rawTokens: dispatchStats.rawTokens, savedTokens: saved });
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
      "Structural code navigation over workspace source files (outline, symbol search, references) — cheaper than reading whole files. Actions: outline [query = path filter], symbol [query = name substring or /regex/], refs [query = identifier], file [query = exact path], stats. refresh=true rebuilds the index.";

    const MEMORY_DESCRIPTION =
      "Persistent project memory that survives across sessions. Progressive disclosure: action=index lists recent titles; action=search with query=... finds matches; action=get with id=... returns full text; action=add with title=... and text=... saves (optional kind, tags, files); action=forget with id=...; action=clear.";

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
      options: { codemode: false, permission: TOOL_NAME },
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
        return {
          content: formatStats(stats, config),
          metadata: { ...(statsSummary(stats) ?? {}), preset: config.preset, enabled: Boolean(config.enabled) },
        };
      },
    });

    const makeCodeNavTool = () => ({
      name: "code_nav",
      description: CODE_NAV_DESCRIPTION,
      input: {
        type: "object",
        properties: {
          action: { type: "string", enum: ["outline", "symbol", "refs", "file", "stats"] },
          query: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 120 },
          refresh: { type: "boolean" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      options: { codemode: false, permission: "code_nav" },
      execute: async (input, toolContext) => {
        if (!config.enabled || !config.nav.enabled) {
          return { content: `code_nav is disabled in mode "${config.preset}".`, metadata: { enabled: false, preset: config.preset } };
        }
        try {
          const loaded = loadIndex(directory, { cacheFile: navFile(), force: input?.refresh === true });
          const text = queryIndex(loaded.index, input ?? {});
          recordOptimization(touchStats(toolContext?.sessionID), "nav");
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
          action: { type: "string", enum: ["index", "search", "get", "add", "forget", "clear"] },
          query: { type: "string" },
          id: { type: "string" },
          title: { type: "string" },
          text: { type: "string" },
          kind: { type: "string", enum: ["decision", "pattern", "bug", "command", "fact", "note"] },
          tags: { type: "array", items: { type: "string" } },
          files: { type: "array", items: { type: "string" } },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["action"],
        additionalProperties: false,
      },
      options: { codemode: false, permission: "memory" },
      execute: async (input, toolContext) => {
        if (!config.enabled || !config.memory.enabled) {
          return { content: `memory is disabled in mode "${config.preset}".`, metadata: { enabled: false, preset: config.preset } };
        }
        const action = typeof input?.action === "string" ? input.action : "index";
        const file = memoryFile();
        try {
          const stats = touchStats(toolContext?.sessionID);
          if (action === "add") {
            const record = addMemory(file, directory, {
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
          const records = loadMemory(file, directory);
          recordOptimization(stats, "memory");
          if (action === "search") {
            return { content: memorySearchText(records, input.query ?? "", input.limit ?? 8), metadata: { records: records.length } };
          }
          if (action === "get") {
            return { content: memoryGetText(records, input.id), metadata: { records: records.length } };
          }
          if (action === "forget") {
            const removed = forgetMemory(file, directory, input.id);
            return {
              content: removed ? `Forgot ${removed.id} [${removed.kind}] ${removed.title}` : `No memory record with id "${String(input.id ?? "")}".`,
              metadata: { removed: Boolean(removed), id: removed?.id ?? null },
            };
          }
          if (action === "clear") {
            const count = clearMemory(file, directory);
            return { content: `Cleared ${count} memory record(s).`, metadata: { cleared: count } };
          }
          if (action !== "index") {
            return { content: `Unknown memory action "${action}". Use index, search, get, add, forget, or clear.`, metadata: { records: records.length } };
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
          if (!event || !config.enabled) return;
          if (await skippedForSession(event.sessionID)) return;
          const tool = event.tool;
          if (tool === "shell" || tool === "bash") {
            if (!(config.shellFilter.enabled && config.shellFilter.rewriteCommands)) return;
            const input = event.input;
            if (!input || typeof input !== "object" || typeof input.command !== "string") return;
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
          if (tool === "edit" && config.slim.enabled && config.slim.editLineRanges) {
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
        if (!config.enabled) return;
        if (event.tool !== "read" && event.tool !== "edit" && event.tool !== "shell" && event.tool !== "bash") return;
        if (await skippedForSession(event.sessionID)) return;
        const result = event.result;
        const textInfo = readResultText(result);
        if (!textInfo) return;

        if (event.tool === "read") {
          if (!(config.slim.enabled && config.slim.compactReads)) return;
          const compacted = compactReadOutput(textInfo.text, directory);
          if (!compacted.changed) return;
          if (!replaceResultText(event, result, textInfo.prop, compacted.text)) return;
          const savedTokens = estimateTokens(compacted.text) === 0 ? 0 : Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text));
          recordOptimization(touchStats(event.sessionID), "readCompact", savedTokens);
          logger.debug("compacted read output", {
            sessionID: event.sessionID,
            savedChars: compacted.savedChars,
            savedTokens,
          });
          return;
        }

        if (event.tool === "edit") {
          if (!(config.slim.enabled && config.slim.compactEdits)) return;
          const compacted = compactEditOutput(textInfo.text);
          if (!compacted.changed) return;
          if (!replaceResultText(event, result, textInfo.prop, compacted.text)) return;
          recordOptimization(touchStats(event.sessionID), "editCompact", Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text)));
          return;
        }

        // shell / bash
        if (!(config.shellFilter.enabled && config.shellFilter.compactOutput)) return;
        const input = event.input;
        const command = input && typeof input === "object" && typeof input.command === "string" ? input.command : "";
        const compacted = compactShellOutput(command, textInfo.text, {
          maxLines: config.shellFilter.maxLines,
          maxChars: config.shellFilter.maxChars,
        });
        if (!compacted.changed) return;
        if (!replaceResultText(event, result, textInfo.prop, compacted.text)) return;
        const savedTokens = Math.max(0, estimateTokens(textInfo.text) - estimateTokens(compacted.text));
        recordOptimization(touchStats(event.sessionID), "shellCompact", savedTokens);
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
      },
      events: {},
    };

    let rpcRegistration;
    try {
      rpcRegistration = await ctx.rpc.register(rpcDefinition, {
        status: async (input) => buildStatus(input?.sessionID),
        setPreset: async (input) => applyPreset(input?.preset),
        stats: async (input) => {
          const sessionID = input?.sessionID;
          return { text: formatStats(sessionID ? sessions.get(sessionID) : undefined, config), preset: config.preset };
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
