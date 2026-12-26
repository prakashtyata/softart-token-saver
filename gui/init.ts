// SoftART Token Saver — OpenCode desktop band UI (contract 1.22).
//
// Window half of the `softart-token-saver` plugin. It adds:
//   • a branded band above the composer (composer.before slot) with the
//     off / lite / full / ultra mode switcher, Copy / Review / Audit / Board /
//     Compact actions and live cost / tokens / saved / agent-time metrics,
//   • two dialogs (Review, Audit) and a side panel (Savings board),
//   • palette commands and a `/token-saver` slash command.
//
// The visual language follows https://softart.com.np: near-black surfaces,
// violet primary (#7F54B3), green accent (#00D084), rose secondary (#96588A),
// rounded cards, gradient hairlines and the blue→violet brand mark.
//
// Server state comes from the plugin's own RPC (`softart-token-saver`):
//   status    { sessionID? } -> preset, features, config, session + aggregate stats
//   setPreset { preset }     -> switch mode
//   stats     { sessionID? } -> plain-text report for Copy

import plugin from "@opencode/plugin";
import ui from "@opencode/ui";

const RPC_ID = "softart-token-saver";
const PLUGIN_VERSION = "2.4.1";

const MODES = [
  {
    id: "off",
    label: "off",
    hint: "off — every request passes through untouched. Nothing is pruned, rewritten or compacted.",
  },
  {
    id: "lite",
    label: "lite",
    hint: "lite — dedupe repeated tool outputs, mark superseded reads, slim tool schemas and rewrite safe shell flags. No compaction or digest.",
  },
  {
    id: "full",
    label: "full",
    hint: "full (recommended) — every layer: outbound pruning (~50k token budget), compact reads/edits, shell output compaction, code nav and project memory.",
  },
  {
    id: "ultra",
    label: "ultra",
    hint: "ultra — aggressive: ~24k budget, old errors purged after 1 turn, shell caps at 120 lines / 8k chars and a 12-item memory digest.",
  },
];
const MODE_IDS = MODES.map((m) => m.id);

const REASON_META = [
  { id: "dedupe", label: "Duplicate tool outputs", colors: ["#7F54B3", "#A78BFA"] },
  { id: "supersededReads", label: "Superseded file reads", colors: ["#00B36F", "#00D084"] },
  { id: "purgeErrors", label: "Old error purge", colors: ["#96588A", "#C084B4"] },
  { id: "budget", label: "Over-budget trim", colors: ["#E0A100", "#FFD700"] },
];

const LAYER_META = [
  { id: "readCompact", label: "Compact read headers" },
  { id: "diffRead", label: "Diff re-reads" },
  { id: "editCompact", label: "Compact edit results" },
  { id: "editRange", label: "Edit line ranges" },
  { id: "shellRewrite", label: "Shell rewrites" },
  { id: "shellCompact", label: "Shell compaction" },
  { id: "genericCompact", label: "Generic compaction" },
  { id: "nav", label: "Code navigation" },
  { id: "memory", label: "Project memory" },
];

const TTL_BUSY_MS = 4000;
const TTL_IDLE_MS = 15000;

// ---------------------------------------------------------------------------
// Brand palettes (SoftArt dark + a light variant that keeps the same accents)

const DARK = {
  mode: "dark",
  cardGradient: ["#1B1628", "#111019", "#0C0C12"],
  cardAngle: 168,
  cardBorder: "#2D2D3A",
  surface: "#15141E",
  surfaceRaised: "#1C1B27",
  track: "#0A0A0F",
  border: "#2D2D3A",
  hairline: "#272634",
  text: "#FFFFFF",
  textSoft: "#E9E4F4",
  muted: "#9CA3AF",
  dim: "#85879A",
  faint: "#62647A",
  primary: "#7F54B3",
  primaryHi: "#A78BFA",
  primaryDark: "#5F3D8F",
  primaryTint: "#7F54B326",
  primaryLine: "#7F54B359",
  accent: "#00D084",
  accentHi: "#34E3A6",
  accentTint: "#00D0841A",
  accentLine: "#00D0844D",
  danger: "#F87171",
  logo: ["#2D60F7", "#7F54B3", "#490DAB"],
  pillGradient: ["#9A6FD6", "#7F54B3", "#674399"],
  ctaGradient: ["#8B5FC4", "#7F54B3", "#674399"],
  heroGradient: ["#7F54B32E", "#00D08414", "#96588A1A"],
  topLine: ["#7F54B3", "#00D084", "#96588A"],
  softLine: ["#7F54B300", "#7F54B3B3", "#00D08480", "#96588AB3", "#96588A00"],
  barTrack: "#262535",
  barGradient: ["#7F54B3", "#00D084"],
  tabHover: "#1E1D2B",
  tabPress: "#28273A",
  actionText: "#D8D2E8",
  actionHover: "#1E1D2B",
  actionPress: "#2A2940",
  chipText: "#CBB4EC",
  chipBg: "#7F54B31F",
  chipBorder: "#7F54B340",
  codeBg: "#0A0A0F",
  shadow: "raised",
};

const LIGHT = {
  mode: "light",
  cardGradient: ["#FFFFFF", "#FAF7FF", "#F3EEFC"],
  cardAngle: 168,
  cardBorder: "#E0D7F2",
  surface: "#F6F2FD",
  surfaceRaised: "#FFFFFF",
  track: "#EFEAF8",
  border: "#DDD4EF",
  hairline: "#E8E1F5",
  text: "#1B1230",
  textSoft: "#2F2447",
  muted: "#6E6685",
  dim: "#7E7694",
  faint: "#9C94B0",
  primary: "#6D28D9",
  primaryHi: "#7C3AED",
  primaryDark: "#5522A8",
  primaryTint: "#7C3AED14",
  primaryLine: "#7C3AED40",
  accent: "#008F5D",
  accentHi: "#00A86B",
  accentTint: "#00A86B14",
  accentLine: "#00A86B45",
  danger: "#C0392B",
  logo: ["#2D60F7", "#7F54B3", "#490DAB"],
  pillGradient: ["#8B5CF6", "#7C3AED", "#6D28D9"],
  ctaGradient: ["#8B5CF6", "#7C3AED", "#6D28D9"],
  heroGradient: ["#7C3AED18", "#00A86B0F", "#96588A12"],
  topLine: ["#7F54B3", "#00C27A", "#96588A"],
  softLine: ["#7F54B300", "#7F54B380", "#00A86B66", "#96588A80", "#96588A00"],
  barTrack: "#E7E0F4",
  barGradient: ["#7C3AED", "#00A86B"],
  tabHover: "#FFFFFF",
  tabPress: "#EDE6FA",
  actionText: "#463A63",
  actionHover: "#FFFFFF",
  actionPress: "#EDE6FA",
  chipText: "#5B21B6",
  chipBg: "#7C3AED14",
  chipBorder: "#7C3AED33",
  codeBg: "#F1ECFA",
  shadow: "raised",
};

// ---------------------------------------------------------------------------
// Pure formatting helpers

function trimZero(text) {
  return text.replace(/\.0$/, "");
}

function fmtInt(value) {
  const n = Math.round(Number(value) || 0);
  const sign = n < 0 ? "-" : "";
  const digits = String(Math.abs(n));
  let out = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += ",";
    out += digits[i];
  }
  return sign + out;
}

function fmtTokens(value) {
  const v = Number(value) || 0;
  if (v <= 0) return "0";
  if (v >= 1e9) return trimZero((v / 1e9).toFixed(1)) + "B";
  if (v >= 1e6) return trimZero((v / 1e6).toFixed(1)) + "M";
  if (v >= 1e5) return Math.round(v / 1e3) + "k";
  if (v >= 1e4) return trimZero((v / 1e3).toFixed(1)) + "k";
  if (v >= 1e3) return trimZero((v / 1e3).toFixed(2)) + "k";
  return String(Math.round(v));
}

function fmtCost(value) {
  const n = Number(value) || 0;
  if (!(n > 0)) return "$0.00";
  if (n < 0.001) return "<$0.001";
  if (n < 1) return "$" + n.toFixed(3);
  return "$" + n.toFixed(2);
}

function fmtDuration(ms) {
  const n = Number(ms) || 0;
  if (n <= 0) return "0s";
  const total = Math.floor(n / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return h + "h " + (m < 10 ? "0" + m : m) + "m";
  if (m > 0) return m + "m " + (s < 10 ? "0" + s : s) + "s";
  return s + "s";
}

function fmtAgo(ts) {
  if (!ts) return "";
  const sec = Math.max(0, Math.floor((Date.now() - Number(ts)) / 1000));
  if (sec < 45) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return min + "m ago";
  const hr = Math.floor(min / 60);
  if (hr < 24) return hr + "h ago";
  return Math.floor(hr / 24) + "d ago";
}

function shortId(id) {
  const text = String(id || "");
  if (text.length <= 18) return text;
  return text.slice(0, 8) + "…" + text.slice(-6);
}

function sessionTokens(session) {
  const u = session && session.usage;
  if (!u) return 0;
  return (u.input || 0) + (u.output || 0) + (u.reasoning || 0) + (u.cacheRead || 0) + (u.cacheWrite || 0);
}

function sessionSavings(data) {
  const s = (data && data.session) || null;
  const schema = (data && data.schema && data.schema.savedTokens) || 0;
  const pruneSaved = s ? s.tokensSaved || 0 : 0;
  const optSaved = s && s.optimizer ? s.optimizer.savedTokens || 0 : 0;
  return {
    total: pruneSaved + optSaved + schema,
    pruneSaved,
    optSaved,
    schema,
    pruned: s ? s.prunedOutputs || 0 : 0,
    optCalls: s && s.optimizer ? s.optimizer.calls || 0 : 0,
    dispatches: s ? s.dispatches || 0 : 0,
    has: Boolean(s),
  };
}

function allTimeSavings(data) {
  const a = (data && data.aggregate) || {};
  const schema = (data && data.schema && data.schema.savedTokens) || 0;
  const pruneSaved = a.tokensSaved || 0;
  const optSaved = a.optimizerSaved || 0;
  return {
    total: pruneSaved + optSaved + schema,
    pruneSaved,
    optSaved,
    schema,
    pruned: a.prunedOutputs || 0,
    optCalls: a.optimizerCalls || 0,
    sessions: a.sessions || 0,
    dispatches: a.dispatches || 0,
  };
}

// ---------------------------------------------------------------------------
// The window half

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server");
  const Sessions = ctx.GetService("Sessions");
  const Store = ctx.GetService("Store");
  const Toast = ctx.GetService("Toast");
  const System = ctx.GetService("System");
  const Commands = ctx.GetService("Commands");
  const Layout = ctx.GetService("Layout");
  const Dialog = ctx.GetService("Dialog");

  // Per-session agent time (ms the session spent busy), persisted by the host.
  const AgentTime = Store.SessionValue("agentTime", 0);

  const changed = ctx.CreateSignal();

  // -------------------------------------------------------------------------
  // State (cached; render callbacks only read this)

  let disposed = false;
  const routed = { sessionId: "", directory: "", server: "", draft: true, key: "draft:" };
  const status = {
    key: "",
    data: null,
    error: "",
    fetchedAt: 0,
    inflight: false,
    inflightKey: "",
    version: 0,
  };
  let statusSeq = 0;
  let lastPreset = "full";
  let presetBusy = "";
  let updateBusy = false;
  let lastUpdateNotice = "";
  let usageBusy = false;
  // Real OpenCode Go allowance meters from /api/experimental/usage/limits
  // ({ rolling, weekly, monthly } each { percent, limited, resetsAt }).
  const goQuota = { data: null, fetchedAt: 0, inflight: false };
  // null = auto (expanded on wide screens, collapsed on narrow ones);
  // the toggle arrow sets an explicit choice for this window's lifetime.
  let bandCollapsedOverride = null;
  let guardrailAlertedFor = 0;
  let brainSpaceFilter = "";
  let brainSelectedId = "";
  let brainExportUrl = "";
  let mdHealth = null;
  let lastSession = null;
  let refreshDelay = null;

  // Session ids currently busy, mapped to the moment this window saw them start.
  const running = new Map();
  const sessionSigs = new Map();
  let ticking = false;

  function paletteFor(view) {
    return view && view.dark === false ? LIGHT : DARK;
  }

  function isNarrow() {
    try {
      return Boolean(Layout.Narrow && Layout.Narrow());
    } catch (err) {
      return false;
    }
  }

  function activePreset() {
    if (presetBusy) return presetBusy;
    if (status.data && typeof status.data.preset === "string") return status.data.preset;
    return lastPreset;
  }

  function currentSession() {
    if (!routed.sessionId) return null;
    if (lastSession && lastSession.id === routed.sessionId) return lastSession;
    const found = Sessions.Get(routed.sessionId, routed.server || undefined);
    if (found) lastSession = found;
    return found;
  }

  // The host RPC endpoint wraps results in { output: ... }; RpcAsync hands us
  // that body as res.json. Unwrap it (and tolerate a bare payload).
  function rpcPayload(res) {
    if (!res || !res.json || typeof res.json !== "object") return null;
    const body = res.json;
    if (body.output && typeof body.output === "object") return body.output;
    if (body.result && typeof body.result === "object") return body.result;
    if (body.data && typeof body.data === "object" && (body.data.preset || body.data.text || body.data.ok !== undefined)) return body.data;
    return body;
  }

  // Route the call to the plugin instance of the routed workspace: each
  // directory loads its own server half with its own session stats.
  function rpcOptions() {
    const opts = {};
    if (routed.server) opts.server = routed.server;
    if (routed.directory) opts.directory = routed.directory;
    return opts;
  }

  function rpcErrorText(res) {
    if (!res) return "The server did not answer the RPC.";
    const body = res.json;
    if (body && typeof body === "object") {
      const msg = body.message || body.error || (body.data && (body.data.message || body.data.error));
      if (typeof msg === "string" && msg) return msg;
    }
    if (typeof res.error === "string" && res.error) return res.error;
    return "Server RPC failed (HTTP " + res.status + ").";
  }
  function observeSession(session) {
    if (!session || !session.id) return;
    const id = session.id;
    if (session.busy) {
      if (!running.has(id)) {
        running.set(id, Date.now());
        ensureTicker();
      }
    } else if (running.has(id)) {
      const started = running.get(id) || Date.now();
      running.delete(id);
      const prev = Number(AgentTime.Get(id)) || 0;
      AgentTime.Set(id, prev + Math.max(0, Date.now() - started));
    }
  }

  function ensureTicker() {
    if (ticking || disposed) return;
    ticking = true;
    task.spawn(async () => {
      try {
        while (!disposed && running.size > 0) {
          await task.wait(1);
          if (disposed) break;
          changed.Fire();
        }
      } finally {
        ticking = false;
      }
    });
  }

  function agentMsFor(sessionId) {
    if (!sessionId) return 0;
    const stored = Number(AgentTime.Get(sessionId)) || 0;
    const started = running.get(sessionId);
    if (started) return stored + Math.max(0, Date.now() - started);
    return stored;
  }

  // -------------------------------------------------------------------------
  // RPC: status

  function refreshStatusNow(sessionId) {
    if (disposed) return;
    const seq = ++statusSeq;
    status.inflight = true;
    status.inflightKey = status.key;
    const input = sessionId ? { sessionID: sessionId } : {};
    task.spawn(async () => {
      let res = null;
      try {
        res = await Server.RpcAsync(RPC_ID, "status", input, rpcOptions());
      } catch (err) {
        res = null;
      }
      if (seq !== statusSeq) return;
      status.inflight = false;
      const payload = rpcPayload(res);
      if (res && res.ok && payload && typeof payload.preset === "string") {
        status.data = payload;
        status.error = "";
        lastPreset = payload.preset;
        const upd = payload.update;
        if (upd && typeof upd === "object") {
          const sig = (upd.pendingReload ? "pending" : upd.available ? "avail" : "none") + ":" + (upd.appliedSha || upd.remoteSha || "");
          if ((upd.pendingReload || upd.available) && sig !== lastUpdateNotice) {
            lastUpdateNotice = sig;
            try {
              if (upd.pendingReload) {
                Toast.Success("SoftART Token Saver updated", "New version downloaded — tap the gold download icon to reload.");
              } else {
                Toast.Info("SoftART Token Saver update available", "Tap the gold download icon by the mode pills to update.");
              }
            } catch (err) {
              // Toasts are best effort.
            }
          } else if (!upd.pendingReload && !upd.available) {
            lastUpdateNotice = sig;
          }
        }
        const limit = Number(payload.guardrailMonthlyUsd) || 0;
        const spent30d = payload.windows && payload.windows.m30 ? Number(payload.windows.m30.cost) || 0 : 0;
        if (limit > 0 && spent30d >= limit) {
          const marker = Math.floor(spent30d / limit);
          if (marker !== guardrailAlertedFor) {
            guardrailAlertedFor = marker;
            try {
              Toast.Error(
                "Token Saver spend guardrail",
                "$" + spent30d.toFixed(2) + " spent in 30 days (limit $" + limit + "). Switch to ultra or compact to slow spend.",
              );
            } catch (err) {
              // Toasts are best effort.
            }
          }
        }
      } else {
        status.error = rpcErrorText(res);
      }
      status.fetchedAt = Date.now();
      status.version += 1;
      changed.Fire();
    });
  }

  function scheduleRefresh(delayMs) {
    if (refreshDelay) {
      try {
        task.cancel(refreshDelay);
      } catch (err) {
        // Already fired.
      }
      refreshDelay = null;
    }
    const target = routed.sessionId;
    refreshDelay = task.delay(Math.max(0.05, delayMs / 1000), () => {
      refreshDelay = null;
      if (disposed) return;
      if (target && target === routed.sessionId && !status.inflight) refreshStatusNow(target);
    });
  }

  function refreshGoQuota(force) {
    const now = Date.now();
    if (goQuota.inflight) return;
    if (!force && goQuota.fetchedAt && now - goQuota.fetchedAt < 60000) return;
    goQuota.inflight = true;
    (async () => {
      try {
        const res = await Server.RequestAsync("GET", "/api/experimental/usage/limits", undefined, rpcOptions());
        const body = res && res.json && typeof res.json === "object" ? res.json : null;
        const payload = body && body.data && typeof body.data === "object" ? body.data : body;
        const go = payload && payload.go && typeof payload.go === "object" ? payload.go : null;
        if (res && res.ok && go && (go.rolling || go.weekly || go.monthly)) {
          goQuota.data = go;
          status.version += 1;
        }
      } catch (err) {
        // Fall back to DB-derived bars below.
      } finally {
        goQuota.fetchedAt = Date.now();
        goQuota.inflight = false;
      }
    })();
  }

  function prepare(sessionId, directory, server, draft) {
    const key = sessionId ? sessionId : "draft:" + (directory || "");
    routed.sessionId = sessionId || "";
    routed.directory = directory || "";
    routed.server = server || "";
    routed.draft = typeof draft === "boolean" ? draft : !sessionId;
    routed.key = key;

    if (status.key !== key) {
      status.key = key;
      status.data = null;
      status.error = "";
      status.fetchedAt = 0;
      status.version += 1;
      lastSession = null;
    }

    const session = sessionId ? Sessions.Get(sessionId, server || undefined) : null;
    if (session) {
      lastSession = session;
      observeSession(session);
    }

    const firstLoad = status.fetchedAt === 0 && !(status.inflight && status.inflightKey === key);
    if (firstLoad) {
      refreshStatusNow(sessionId || "");
    } else if (!status.inflight) {
      const age = Date.now() - status.fetchedAt;
      const ttl = session && session.busy ? TTL_BUSY_MS : TTL_IDLE_MS;
      if (age > ttl) refreshStatusNow(sessionId || "");
    }
    refreshGoQuota(false);
    return session;
  }

  // -------------------------------------------------------------------------
  // Session stream: live metrics + agent time + throttled status refresh

  function sessionSignature(session) {
    if (!session) return "";
    const u = session.usage || {};
    return [
      session.id,
      session.busy ? 1 : 0,
      session.cost || 0,
      u.input || 0,
      u.output || 0,
      u.reasoning || 0,
      u.cacheRead || 0,
      u.cacheWrite || 0,
      session.messages || 0,
    ].join("|");
  }

  Sessions.Changed.Connect((session) => {
    if (disposed || !session || !session.id) return;
    const id = session.id;
    const wasRunning = running.has(id);
    observeSession(session);
    const sig = sessionSignature(session);
    if (sessionSigs.get(id) !== sig) {
      if (sessionSigs.size > 800) sessionSigs.clear();
      sessionSigs.set(id, sig);
      changed.Fire();
    }
    if (id === routed.sessionId) {
      lastSession = session;
      if (wasRunning && !session.busy) {
        // A turn just finished: pick up the newest savings numbers.
        scheduleRefresh(400);
      } else if (session.busy && !status.inflight && Date.now() - status.fetchedAt > TTL_BUSY_MS) {
        scheduleRefresh(900);
      }
    }
  });

  // Seed busy sessions that were already running when this window loaded.
  try {
    const existing = Sessions.List();
    if (Array.isArray(existing)) {
      for (const session of existing) {
        if (session && session.busy) observeSession(session);
      }
    }
  } catch (err) {
    // Optional: Sessions.List can be unavailable on very old servers.
  }

  // -------------------------------------------------------------------------
  // Actions

  async function choosePreset(preset) {
    if (!preset || MODE_IDS.indexOf(preset) < 0) return;
    if (presetBusy) return;
    if (!presetBusy && status.data && preset === status.data.preset) return;
    presetBusy = preset;
    changed.Fire();
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setPreset", { preset }, rpcOptions());
    } catch (err) {
      res = null;
    }
    presetBusy = "";
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      lastPreset = payload.preset || preset;
      if (status.data) {
        status.data = Object.assign({}, status.data, {
          preset: lastPreset,
          enabled: Boolean(payload.enabled),
        });
      }
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      changed.Fire();
      Toast.Error("Could not switch Token Saver mode", rpcErrorText(res));
    }
  }

  async function setExcludedPathsRpc(paths) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setExcludedPaths", { paths }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      if (status.data) {
        status.data = Object.assign({}, status.data, { excludedPaths: payload.excludedPaths || paths });
      }
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      changed.Fire();
      Toast.Error("Could not update exclude rules", rpcErrorText(res));
    }
  }

  async function setAutoPresetRpc(enabled) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setAutoPreset", { enabled }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      if (status.data) {
        status.data = Object.assign({}, status.data, {
          autoPreset: Object.assign({}, status.data.autoPreset, { enabled: Boolean(payload.enabled), state: payload.preset }),
        });
      }
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      changed.Fire();
      Toast.Error("Could not toggle auto-preset", rpcErrorText(res));
    }
  }

  async function setSessionPresetRpc(preset) {
    if (!routed.sessionId) return;
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setSessionPreset", { sessionID: routed.sessionId, preset: preset || null }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      changed.Fire();
      Toast.Error("Could not set this session's mode", rpcErrorText(res));
    }
  }

  async function brainForgetRpc(id) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "brainForget", { directory: routed.directory || "", id }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.removed) {
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not remove that record", rpcErrorText(res));
    }
  }

  async function brainForgetDocRpc(path) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "brainForgetDoc", { directory: routed.directory || "", path }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      Toast.Success("Removed from brain", path + ": " + (payload.removed || 0) + " record(s) removed.");
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not remove that doc", rpcErrorText(res));
    }
  }

  async function brainAddDocRpc(path) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "brainAddDoc", { directory: routed.directory || "", path }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      Toast.Success(
        "Doc ingested into brain",
        path + ": " + (payload.added || 0) + " added · " + (payload.updated || 0) + " updated.",
      );
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not ingest " + path, (payload && payload.error) || rpcErrorText(res));
    }
  }

  async function markitdownToggleRpc(enabled) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setMarkitdownEnabled", { enabled }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      Toast.Success(
        enabled ? "MarkItDown on" : "MarkItDown off",
        enabled ? "Documents will convert to Markdown locally before sending." : "Document conversion paused.",
      );
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not enable MarkItDown", (payload && payload.error) || rpcErrorText(res));
    }
  }

  async function markitdownHealthRpc() {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "markitdownHealth", {}, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.health) {
      mdHealth = payload.health;
      changed.Fire();
      const missing = (payload.health.items || []).filter((item) => item.status !== "ok");
      if (missing.length > 0) {
        Toast.Error("Missing requirements", missing[0].label + " — run: " + missing[0].fix);
      } else {
        Toast.Success("MarkItDown ready", "CLI, Python, PDF and Office support all OK.");
      }
    } else {
      Toast.Error("Could not check MarkItDown setup", rpcErrorText(res));
    }
  }

  async function brainToggleRpc(enabled) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setBrainEnabled", { enabled }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      Toast.Success(
        enabled ? "Local brain enabled" : "Local brain disabled",
        enabled ? "Automatic recall + doc auto-sync are active." : "Brain recall/auto-sync paused; plain project memory still works.",
      );
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not toggle the local brain", rpcErrorText(res));
    }
  }

  // Launch-and-poll file picker: the OS dialog runs detached (its result
  // lands in a temp file), so no single RPC has to block while it's open.
  // Best-effort in-app browser open: probe host services/commands that may
  // expose tab opening. Returns true when something accepted the URL.
  function tryOpenInAppBrowser(url) {
    const attempts = [];
    for (const name of ["Browser", "Tabs", "BrowserTabs", "Preview", "Webview"]) {
      let svc = null;
      try {
        svc = ctx.GetService(name);
      } catch (err) {
        svc = null;
      }
      if (!svc) continue;
      for (const method of ["Open", "OpenTab", "Navigate", "Show", "OpenUrl", "OpenURL", "OpenPreview"]) {
        if (typeof svc[method] === "function") attempts.push(() => svc[method](url));
      }
    }
    if (Layout) {
      for (const method of ["OpenBrowser", "OpenTab", "OpenUrl", "OpenURL"]) {
        if (typeof Layout[method] === "function") attempts.push(() => Layout[method](url));
      }
    }
    for (const attempt of attempts) {
      try {
        const result = attempt();
        if (result && typeof result.catch === "function") result.catch(() => {});
        return true;
      } catch (err) {
        // Try the next candidate.
      }
    }
    for (const cmd of ["browser.open", "browser.openTab", "preview.open", "tab.open", "webview.open"]) {
      try {
        if (Commands.Run(cmd, url)) return true;
      } catch (err) {
        // Unknown command — fall through to the OS browser.
      }
    }
    return false;
  }

  async function brainGraphExportRpc() {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "brainGraphExport", { directory: "" }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      brainExportUrl = payload.url || payload.path || "";
      if (brainExportUrl && !tryOpenInAppBrowser(brainExportUrl)) {
        try {
          await Server.RpcAsync(RPC_ID, "graphOpenExternal", { target: brainExportUrl }, rpcOptions());
        } catch (err) {
          // URL is shown in the popup for manual opening.
        }
      }
      changed.Fire();
    } else {
      Toast.Error("Could not export the memory graph", (payload && payload.error) || rpcErrorText(res));
    }
  }

  async function pickBrainFileRpc() {
    let launch = null;
    try {
      launch = await Server.RpcAsync(RPC_ID, "brainPickLaunch", {}, rpcOptions());
    } catch (err) {
      launch = null;
    }
    const started = rpcPayload(launch);
    if (!launch || !launch.ok || !started || !started.ok) {
      Toast.Error("Could not open the file picker", (started && started.error) || rpcErrorText(launch));
      return;
    }
    let pickedPath = "";
    let sawDone = false;
    for (let attempt = 0; attempt < 180; attempt++) {
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 1000));
      let poll = null;
      try {
        poll = await Server.RpcAsync(RPC_ID, "brainPickResult", {}, rpcOptions());
      } catch (err) {
        poll = null;
      }
      const state = rpcPayload(poll);
      if (poll && poll.ok && state && state.done) {
        sawDone = true;
        pickedPath = state.path || "";
        break;
      }
    }
    if (!sawDone) {
      Toast.Error("File picker timed out", "No file was selected within 3 minutes — the picker may have failed to open. Try the workspace list below instead.");
      return;
    }
    if (!pickedPath) return; // user cancelled — nothing ingested.
    let res2 = null;
    try {
      res2 = await Server.RpcAsync(RPC_ID, "brainAddExternal", { directory: routed.directory || "", path: pickedPath }, rpcOptions());
    } catch (err) {
      res2 = null;
    }
    const payload = rpcPayload(res2);
    if (res2 && res2.ok && payload && payload.ok) {
      Toast.Success("File ingested into brain", (payload.added || 0) + " added · " + (payload.updated || 0) + " updated.");
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not ingest that file", (payload && payload.error) || rpcErrorText(res2));
    }
  }

  async function syncBrainRpc() {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "brainSync", { directory: routed.directory || "" }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      Toast.Success(
        "Local brain synced",
        (payload.added || 0) + " added · " + (payload.updated || 0) + " updated · " + (payload.files || 0) + " doc(s) scanned.",
      );
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      Toast.Error("Could not sync the local brain", rpcErrorText(res));
    }
  }

  async function setGuardrailRpc(usd) {
    let res = null;
    try {
      res = await Server.RpcAsync(RPC_ID, "setGuardrail", { usd }, rpcOptions());
    } catch (err) {
      res = null;
    }
    const payload = rpcPayload(res);
    if (res && res.ok && payload && payload.ok) {
      guardrailAlertedFor = 0;
      if (status.data) {
        status.data = Object.assign({}, status.data, { guardrailMonthlyUsd: Number(payload.guardrailMonthlyUsd) || 0 });
      }
      status.version += 1;
      changed.Fire();
      refreshStatusNow(routed.sessionId);
    } else {
      changed.Fire();
      Toast.Error("Could not update spend guardrail", rpcErrorText(res));
    }
  }

  function localReport() {
    const data = status.data;
    const preset = activePreset();
    const lines = [];
    lines.push("SoftART Token Saver — mode: " + preset + " (v" + ((data && data.version) || PLUGIN_VERSION) + ")");
    if (!data) {
      lines.push(status.error ? "Server plugin offline: " + status.error : "No data yet — the server plugin has not answered.");
      return lines.join("\n");
    }
    const sessionId = routed.sessionId;
    const s = sessionId ? sessionSavings(data) : allTimeSavings(data);
    const sess = currentSession();
    if (sess) {
      const usage = sess.usage || {};
      lines.push(
        "Cost " +
          fmtCost(sess.cost) +
          " · Tokens " +
          fmtInt(sessionTokens(sess)) +
          " · Agent time " +
          fmtDuration(agentMsFor(sessionId)),
      );
      lines.push(
        "Usage: input " +
          (usage.input || 0) +
          ", output " +
          (usage.output || 0) +
          ", reasoning " +
          (usage.reasoning || 0) +
          ", cache read " +
          (usage.cacheRead || 0) +
          ", cache write " +
          (usage.cacheWrite || 0),
      );
      lines.push("Session: " + sessionId);
    }
    lines.push(
      (sessionId ? "This session" : "All sessions since server start") +
        ": ~" +
        s.total +
        " tokens saved (" +
        s.pruned +
        " outputs pruned, ~" +
        s.pruneSaved +
        " from context pruning; " +
        s.optCalls +
        " optimizer calls, ~" +
        s.optSaved +
        " in-call; ~" +
        s.schema +
        " from slimmed tool schemas)",
    );
    const session = data.session;
    const agg = data.aggregate || {};
    const reasons = sessionId && session ? session.byReason : agg.byReason;
    const reasonTokens = sessionId && session ? session.byReasonTokens : agg.byReasonTokens;
    if (reasons) {
      for (const r of REASON_META) {
        if (reasons[r.id]) {
          lines.push("  " + r.label + ": " + reasons[r.id] + " (~" + ((reasonTokens && reasonTokens[r.id]) || 0) + " tokens)");
        }
      }
    }
    if (data.windows) {
      const w = data.windows;
      const part = (win, label) => (win ? label + " " + fmtTokens(win.tokens) + " tokens (" + win.steps + " steps" + (win.cost > 0 ? ", " + fmtCost(win.cost) : "") + ")" : null);
      const parts = [part(w.h5, "Last 5h:"), part(w.w7, "7 days:"), part(w.m30, "30 days:")].filter(Boolean);
      if (parts.length) lines.push("Usage windows — " + parts.join(" · "));
    }
    if (data.memoryRecords) lines.push("Project memory: " + data.memoryRecords + " record(s)");
    lines.push("Only outbound requests are modified; stored history and tool pairing stay intact.");
    return lines.join("\n");
  }

  async function copyReport() {
    const sessionId = routed.sessionId;
    let text = "";
    try {
      const res = await Server.RpcAsync(RPC_ID, "stats", sessionId ? { sessionID: sessionId } : {}, rpcOptions());
      const payload = rpcPayload(res);
      if (res && res.ok && payload && typeof payload.text === "string" && payload.text) text = payload.text;
    } catch (err) {
      text = "";
    }
    if (!text) text = localReport();
    try {
      System.CopyText(text);
      Toast.Success("Token Saver report copied", sessionId ? "Session stats are on your clipboard." : "All-session stats are on your clipboard.");
    } catch (err) {
      Toast.Error("Could not copy the report", String((err && err.message) || err));
    }
  }

  async function reloadPlugin() {
    // Preferred: the host's plugin update API (package plugins).
    try {
      const svc = typeof Plugins !== "undefined" ? Plugins : ctx.GetService("Plugins");
      const targets = [];
      try {
        const list = await svc.ListAsync(routed.directory || undefined);
        for (const info of list || []) {
          if (info && (info.id === RPC_ID || info.package === RPC_ID) && info.target) targets.push(info.target);
        }
      } catch (err) {
        // Fall through to the default target below.
      }
      if (targets.length === 0) targets.push(RPC_ID);
      const ok = await svc.UpdateAsync(targets);
      if (ok) {
        Toast.Success("SoftART Token Saver", "Plugin reloading with the latest version…");
        return;
      }
    } catch (err) {
      // Host update API unavailable for local installs — fall through.
    }
    // Local-folder installs: ask the server to rebuild its locations, which
    // reloads this plugin from the updated files on disk.
    try {
      const res = await Server.RequestAsync("POST", "/api/location/reload", {}, rpcOptions());
      if (res && res.status >= 200 && res.status < 300) {
        Toast.Success("SoftART Token Saver", "Reloading with the latest version…");
        return;
      }
    } catch (err) {
      // Fall through to manual guidance.
    }
    Toast.Info("Update downloaded", "Reload the plugin in Settings → Extensions → Plugins to activate it.");
  }

  async function checkForUpdateNow() {
    if (updateBusy) return;
    const upd = status.data && status.data.update;
    if (upd && upd.pendingReload) {
      await reloadPlugin();
      return;
    }
    updateBusy = true;
    status.version += 1;
    try {
      const res = await Server.RpcAsync(RPC_ID, "checkUpdate", {}, rpcOptions());
      const payload = rpcPayload(res);
      await refreshStatusNow(routed.sessionId || "");
      const after = status.data && status.data.update;
      if (res && res.ok && payload && payload.ok === false) {
        Toast.Info("SoftART Token Saver", payload.reason || "Auto-update unavailable.");
      } else if (after && after.pendingReload) {
        Toast.Success("SoftART Token Saver", "Update downloaded from GitHub — tap the gold icon again to reload.");
      } else if (after && after.available) {
        Toast.Info("SoftART Token Saver", "A newer version exists on GitHub but could not be applied (local changes?). Commit or stash them, then check again.");
      } else {
        Toast.Success("SoftART Token Saver", "You're on the latest version.");
      }
    } catch (err) {
      Toast.Error("Update check failed", String((err && err.message) || err));
    } finally {
      updateBusy = false;
      status.version += 1;
    }
  }

  async function refreshUsageNow() {
    if (usageBusy) return;
    usageBusy = true;
    status.version += 1;
    try {
      await Server.RpcAsync(RPC_ID, "refreshUsage", {}, rpcOptions());
      refreshGoQuota(true);
      await refreshStatusNow(routed.sessionId || "");
      // Second polite poll once the server-side Go fetch has landed.
      try {
        task.spawn(async () => {
          await task.delay(1.5);
          if (!disposed) await refreshStatusNow(routed.sessionId || "");
        });
      } catch (err) {
        // Non-fatal: the next TTL poll picks the fresh meters up anyway.
      }
    } catch (err) {
      Toast.Error("Refresh failed", String((err && err.message) || err));
    } finally {
      usageBusy = false;
      status.version += 1;
    }
  }

  async function runCompact() {
    if (!routed.sessionId) {
      Toast.Info("Nothing to compact", "Open a session with messages first.");
      return;
    }
    if (!Server.CanWrite()) {
      Toast.Error("Can't compact", "This server is read-only.");
      return;
    }
    let confirmed = false;
    try {
      confirmed = await Dialog.ConfirmAsync({
        title: "Compact this session?",
        body: "OpenCode will summarize older messages into a checkpoint to free up context. Stored history stays intact, but the full detail of older turns leaves the model's context.",
        confirmLabel: "Compact",
        cancelLabel: "Cancel",
      });
    } catch (err) {
      confirmed = false;
    }
    if (!confirmed) return;
    let ran = false;
    try {
      ran = Commands.Run("session.compact");
    } catch (err) {
      ran = false;
    }
    if (ran) {
      Toast.Info("Compacting session", "OpenCode is summarizing older messages into a checkpoint.");
    } else {
      Toast.Error("Compaction unavailable", "OpenCode declined the compact command — the session may be busy or already minimal.");
    }
  }

  function openBoard() {
    if (!routed.sessionId) {
      Toast.Info("Savings board", "The board lives in the session side panel. Showing the all-session audit here meanwhile.");
      Dialog.Open("audit");
      return;
    }
    try {
      Layout.OpenPanel("board", { sessionId: routed.sessionId });
    } catch (err) {
      Toast.Error("Could not open the board", String((err && err.message) || err));
    }
  }

  // -------------------------------------------------------------------------
  // Shared UI atoms

  // The real SoftART wordmark from softart.com.np ships in icons/softart.svg;
  // the host draws a plugin's own icon synchronously (currentColor).

  function brandMark(p) {
    // The cropped SoftART mark is near-square (726x621): at size 30 the glyph
    // is ~26pt tall. The clipped wrapper keeps the header row tight.
    return ui.row({ key: "sa-logo-wrap", h: 30, align: "center", justify: "center", clip: true, shrink: true }, [
      ui.icon("softart", { key: "sa-logo", size: 30, color: p.primaryHi, shrink: true, label: "SoftART logo" }),
    ]);
  }

  function brandLockup(p, compact) {
    if (compact) return brandMark(p);
    return ui.row({ key: "sa-brand", align: "center", gap: 4, shrink: true }, [
      brandMark(p),
      ui.text("Token Saver", { size: 11.5, weight: "medium", color: p.primaryHi, tracking: 0.2, noWrap: true }),
    ]);
  }

  function modeTabs(p, active, busy, onPick) {
    const pills = MODES.map((m) => {
      const on = m.id === active;
      const props = {
        key: "sa-mode-" + m.id,
        px: 6,
        py: 4,
        radius: 999,
        align: "center",
        justify: "center",
        role: "button",
        label: on ? m.label + " mode (active)" : "Switch to " + m.label + " mode",
        help: m.hint,
        focusable: true,
        cursor: "pointer",
        opacity: busy && busy !== m.id ? 0.5 : 1,
        hover: on ? undefined : p.tabHover,
        press: p.tabPress,
        onPress: () => {
          if (!busy && !on) onPick(m.id);
        },
      };
      if (on) {
        props.gradient = p.pillGradient;
        props.angle = 135;
      } else {
        props.fill = "#00000000";
      }
      return ui.row(props, [
        ui.text(m.label, {
          size: 11.5,
          weight: on ? "semibold" : "medium",
          color: on ? "#FFFFFF" : p.muted,
          tracking: 0.1,
        }),
      ]);
    });
    return ui.row(
      {
        key: "sa-modes",
        align: "center",
        gap: 1,
        pad: 2,
        radius: 999,
        fill: p.track,
        border: p.hairline,
        borderWidth: 1,
        role: "group",
        label: "Token Saver mode",
        shrink: true,
      },
      pills,
    );
  }

  function actionButton(p, o) {
    const disabled = Boolean(o.disabled);
    const primary = Boolean(o.primary) && !disabled;
    const ink = primary ? "#FFFFFF" : p.actionText;
    const hoverInk = primary ? "#FFFFFF" : p.text;
    const props = {
      key: "sa-act-" + o.key,
      px: o.label ? 5 : 6,
      py: 4,
      radius: 9,
      align: "center",
      justify: "center",
      gap: 3,
      role: "button",
      label: o.label || o.helpLabel || o.key,
      help: o.help,
      helpSide: "top",
      focusable: true,
      cursor: disabled ? "not-allowed" : "pointer",
      disabled,
      opacity: disabled ? 0.42 : 1,
      hoverGroup: true,
      onPress: disabled ? undefined : o.onPress,
    };
    if (primary) {
      props.gradient = p.ctaGradient;
      props.angle = 135;
      props.hover = p.primaryDark;
      props.press = p.primaryDark;
    } else {
      props.fill = "#00000000";
      props.hover = p.actionHover;
      props.press = p.actionPress;
    }
    const kids = [];
    if (o.icon) kids.push(ui.icon(o.icon, { size: 11, color: ink, hoverGroupColor: hoverInk }));
    if (o.label) {
      kids.push(
        ui.text(o.label, {
          size: 11.5,
          weight: primary ? "semibold" : "medium",
          color: ink,
          hoverGroupColor: hoverInk,
          noWrap: true,
        }),
      );
    }
    return ui.row(props, kids);
  }

  function metricColumn(p, o) {
    const labelRow = [ui.text(o.label, { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 })];
    if (o.dot) labelRow.unshift(ui.box({ w: 6, h: 6, radius: 3, fill: o.dot }));
    return ui.col({ key: "sa-metric-" + o.key, grow: 1, shrink: true, gap: 2, px: 14, py: 2 }, [
      ui.row({ align: "center", gap: 5 }, labelRow),
      ui.text(o.value, {
        size: 20,
        weight: "bold",
        color: o.accent || p.text,
        tabular: true,
        tracking: -0.3,
        noWrap: true,
      }),
      ui.text(o.sub || "", { size: 11, color: p.dim, noWrap: true, truncate: true }),
    ]);
  }

  function heroBar(p, widthPct, colors) {
    const w = Math.max(3, Math.min(100, widthPct));
    return ui.box({ h: 6, w: "full", radius: 3, fill: p.barTrack, clip: 3 }, [
      ui.box({ h: 6, w: w + "%", radius: 3, gradient: colors || p.barGradient, angle: 90 }),
    ]);
  }

  function barRow(p, key, label, detail, widthPct, colors) {
    return ui.col({ key: key, gap: 4, w: "full" }, [
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.text(label, { size: 12, weight: "medium", color: p.textSoft, shrink: true, truncate: true, noWrap: true }),
        ui.spacer(),
        ui.text(detail, { size: 11.5, color: p.muted, tabular: true, shrink: true, truncate: true, noWrap: true }),
      ]),
      heroBar(p, widthPct, colors),
    ]);
  }

  function hintCard(p, text) {
    return ui.col({ key: "sa-hint", w: "full", gap: 3, pad: 11, radius: 11, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
      ui.text(text, { size: 11.5, color: p.muted, wrap: true, w: "full" }),
    ]);
  }

  function sectionTitle(p, text, right) {
    return ui.row({ w: "full", align: "center", gap: 7, mt: 2 }, [
      ui.box({ w: 3, h: 12, radius: 2, gradient: p.barGradient, angle: 180 }),
      ui.text(text, { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
      ui.spacer(),
      right || null,
    ]);
  }

  function boardTile(p, key, label, value, sub, accent) {
    return ui.col(
      {
        key: "sa-tile-" + key,
        grow: 1,
        minW: 118,
        gap: 2,
        pad: 10,
        radius: 12,
        fill: p.surface,
        border: p.hairline,
        borderWidth: 1,
      },
      [
        ui.text(label, { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.8 }),
        ui.text(value, { size: 17, weight: "bold", color: accent || p.text, tabular: true, noWrap: true }),
        sub ? ui.text(sub, { size: 10.5, color: p.dim, noWrap: true, truncate: true }) : null,
      ],
    );
  }

  function layerRow(p, on, label, detail) {
    return ui.row({ w: "full", align: "center", gap: 8, py: 5, px: 9 }, [
      ui.box({ w: 7, h: 7, radius: 4, fill: on ? p.accent : p.faint, opacity: on ? 1 : 0.55 }),
      ui.text(label, { size: 12.5, weight: "medium", color: on ? p.text : p.muted }),
      ui.spacer(),
      ui.text(detail, { size: 11.5, color: on ? p.textSoft : p.faint, tabular: true }),
    ]);
  }

  function chip(p, key, label, valueText, used) {
    return ui.row(
      {
        key: key,
        align: "center",
        gap: 6,
        px: 9,
        py: 5,
        radius: 9,
        fill: used ? p.chipBg : p.surface,
        border: used ? p.chipBorder : p.hairline,
        borderWidth: 1,
      },
      [
        ui.box({ w: 6, h: 6, radius: 3, fill: used ? p.accent : p.faint }),
        ui.text(label, { size: 11.5, weight: "medium", color: used ? p.text : p.muted }),
        ui.text(valueText, { size: 11.5, weight: "semibold", color: used ? p.accent : p.faint, tabular: true }),
      ],
    );
  }

  // -------------------------------------------------------------------------
  // 1) Band above the composer

  function windowsVersion(data) {
    const w = data && data.windows;
    if (!w) return "w0";
    return [w.h5 && w.h5.tokens, w.w7 && w.w7.tokens, w.m30 && w.m30.tokens].join(",");
  }

  function windowLine(p, data, key, label) {
    const w = data && data.windows && data.windows[key];
    const value = w && w.tokens > 0 ? fmtTokens(w.tokens) : "—";
    const sub = w && w.steps > 0
      ? w.steps + (w.steps === 1 ? " step" : " steps") + (w.cost > 0 ? " · " + fmtCost(w.cost) : "")
      : "no data yet";
    return ui.row({ key: "sa-win-" + key, align: "center", gap: 6, shrink: true }, [
      ui.text(label, { size: 10, weight: "semibold", color: p.muted, tracking: 0.7, noWrap: true }),
      ui.text(value, { size: 12.5, weight: "bold", color: p.text, tabular: true, noWrap: true }),
      ui.text(sub, { size: 10.5, color: p.dim, noWrap: true, truncate: true }),
    ]);
  }

  function fmtReset(ms) {
    if (!(ms > 0)) return "resets soon";
    const mins = Math.floor(ms / 60000);
    const d = Math.floor(mins / 1440);
    const h = Math.floor((mins % 1440) / 60);
    const m = mins % 60;
    if (d >= 1) return d + "d " + h + "h";
    if (h >= 1) return h + "h " + m + "m";
    return Math.max(1, m) + "m";
  }

  // Quota-style usage bar (label · value · fill · rolling reset countdown).
  // % is of the configured usageLimits cap when set, else of the peak
  // rolling-window usage observed in the last 30 days.
  function windowBar(p, data, key, label, windowMs) {
    const w = (data.windows && data.windows[key]) || {};
    const limits = data.usageLimits || {};
    const limit = Number(limits[key]) || 0;
    const denom = limit > 0 ? limit : Number(w.peak) || 0;
    let pct = denom > 0 ? Math.min(100, (Number(w.tokens) || 0) / denom * 100) : 0;
    const hasLimit = limit > 0;
    let value = w.tokens > 0 ? Math.round(pct) + "%" : "—";
    const resetsAt = w.oldestAt ? Number(w.oldestAt) + windowMs : 0;
    const msLeft = resetsAt > 0 ? resetsAt - (data.windows.asOf || Date.now()) : 0;
    let sub = w.steps > 0
      ? "Resets in " + fmtReset(msLeft) + " · " + fmtTokens(w.tokens) + (hasLimit ? "" : " · of peak")
      : "no data yet";
    let hot = hasLimit && pct >= 90;
    // Real OpenCode Go meters win over estimates. Both auth methods: API-key
    // sign-in (server-fetched data.goQuota) and Console account sign-in
    // (GUI-fetched /api/experimental/usage/limits).
    const meterKey = key === "h5" ? "rolling" : key === "w7" ? "weekly" : "monthly";
    const meterSrc =
      data.goQuota && data.goQuota[meterKey] && Number.isFinite(Number(data.goQuota[meterKey].percent))
        ? data.goQuota[meterKey]
        : goQuota.data && goQuota.data[meterKey] && Number.isFinite(Number(goQuota.data[meterKey].percent))
          ? goQuota.data[meterKey]
          : null;
    if (meterSrc) {
      pct = Math.max(0, Math.min(100, Number(meterSrc.percent)));
      value = Math.round(pct) + "%";
      sub = "Resets in " + fmtReset(Number(meterSrc.resetsAt) - Date.now());
      hot = pct >= 90 || meterSrc.limited === true;
    }
    return ui.col(
      {
        key: "sa-winbar-" + key,
        grow: 1,
        minW: 104,
        gap: 3,
        shrink: true,
        help: "Live OpenCode Go allowance (API-key or Console sign-in) when available; otherwise % is of your configured usageLimits cap, or of peak observed usage. Token counts include cache reads.",
      },
      [
        ui.row({ w: "full", align: "center", gap: 6 }, [
          ui.text(label, { size: 10, weight: "semibold", color: p.muted, tracking: 0.7, noWrap: true, shrink: true }),
          ui.spacer(),
          ui.text(value, { size: 12, weight: "bold", color: hot ? p.danger : p.text, tabular: true, noWrap: true, shrink: true }),
        ]),
        ui.row({ key: "sa-winbar-track-" + key, w: "full", h: 5, radius: 999, fill: "#FFFFFF14" }, [
          ui.box({
            key: "sa-winbar-fill-" + key,
            h: 5,
            w: Math.max(0, Math.min(100, pct)).toFixed(1) + "%",
            radius: 999,
            gradient: hot ? ["#FF6B6B", "#FF9E6B"] : p.barGradient,
            angle: 90,
          }),
        ]),
        ui.text(sub, { size: 10, color: p.faint, noWrap: true, truncate: true }),
      ],
    );
  }

  function bandIsCollapsed() {
    return bandCollapsedOverride === null ? isNarrow() : bandCollapsedOverride;
  }

  function toggleBand() {
    bandCollapsedOverride = !bandIsCollapsed();
    changed.Fire();
  }

  function bandToggleButton(p, collapsed) {
    // Ghost button matching the action buttons: no box of its own, chevron
    // flips with state (ships in icons/chevron-down.svg / chevron-up.svg).
    return ui.row(
      {
        key: "sa-band-toggle",
        px: 5,
        py: 4,
        ml: 3,
        radius: 9,
        align: "center",
        justify: "center",
        shrink: true,
        fill: "#00000000",
        hover: p.actionHover,
        press: p.actionPress,
        hoverGroup: true,
        role: "button",
        label: collapsed ? "Expand Token Saver details" : "Collapse Token Saver details",
        help: collapsed
          ? "Expand the band to show cost, token, saved and agent-time metrics."
          : "Collapse the band to a one-line summary to save vertical space.",
        focusable: true,
        cursor: "pointer",
        onPress: () => toggleBand(),
      },
      [
        ui.icon(collapsed ? "chevron-up" : "chevron-down", {
          size: 14,
          color: p.actionText,
          hoverGroupColor: p.text,
        }),
      ],
    );
  }

  function goMeterVersion(go) {
    if (!go) return "nogo";
    return [go.rolling, go.weekly, go.monthly].map((m) => (m ? Math.round(Number(m.percent) || 0) + "@" + (m.resetsAt || 0) : "-")).join(",");
  }

  function bandVersion(view) {
    const s = currentSession();
    const u = s && s.usage ? s.usage : null;
    const data = status.data;
    const savedTotal = data ? (routed.sessionId ? sessionSavings(data).total : allTimeSavings(data).total) : -1;
    return [
      view && view.dark === false ? "l" : "d",
      "band-4",
      status.version,
      status.key,
      status.error || "",
      presetBusy || "",
      bandIsCollapsed() ? "c" : "x",
      routed.key,
      isNarrow() ? "n" : "w",
      s ? s.cost || 0 : "x",
      s ? (s.busy ? 1 : 0) : "x",
      s ? s.messages || 0 : "x",
      s && s.updated ? s.updated : "x",
      u ? [u.input || 0, u.output || 0, u.reasoning || 0, u.cacheRead || 0, u.cacheWrite || 0].join(",") : "x",
      savedTotal,
      routed.sessionId ? Math.floor(agentMsFor(routed.sessionId) / 1000) : 0,
      "logo1",
      windowsVersion(data),
      goMeterVersion(data && data.goQuota),
      goMeterVersion(goQuota.data),
      data && data.autoPreset ? (data.autoPreset.enabled ? "auto:" + data.autoPreset.state + ":" + (data.autoPreset.switches || 0) : "automanual") : "x",
      data && data.markitdown ? (data.markitdown.enabled ? "mdon" : "mdoff") : "x",
      data && data.aggregate ? data.aggregate.missedTokens || 0 : 0,
    ].join("|");
  }

  function buildBand(view, p) {
    const narrow = isNarrow();
    const session = currentSession();
    const data = status.data;
    const error = status.error;
    const preset = activePreset();
    const sessionId = routed.sessionId;
    const usage = session && session.usage ? session.usage : null;
    const cost = session ? Number(session.cost) || 0 : 0;
    const tokens = sessionTokens(session);
    const turns = data && data.session && data.session.turns ? data.session.turns : 0;
    const saved = sessionId ? sessionSavings(data) : allTimeSavings(data);
    const agentMs = sessionId ? agentMsFor(sessionId) : 0;
    const busy = Boolean(session && session.busy);
    const canCompact = Boolean(sessionId) && Server.CanWrite();
    const collapsed = bandIsCollapsed();

    // Sub lines
    let costSub;
    if (!session) costSub = "no active session";
    else if (cost <= 0) {
      const mid = String(session.usageModelId || session.modelId || "").toLowerCase();
      costSub = tokens > 0 || mid.includes("free") ? "free model" : "no spend yet";
    }
    else if (usage && usage.cacheRead) costSub = fmtTokens(usage.cacheRead) + " cache reads";
    else costSub = "this session";

    const tokensValue = !session ? "—" : tokens > 0 ? fmtTokens(tokens) : "—";
    let tokenSub;
    if (session && !(tokens > 0)) tokenSub = "no step data yet";
    else if (turns > 0) tokenSub = turns + (turns === 1 ? " turn" : " turns");
    else if (session && session.messages) tokenSub = session.messages + " messages";
    else tokenSub = "0 turns";

    let savedSub;
    if (!data && error) savedSub = "plugin offline";
    else if (!sessionId) savedSub = "all time" + (saved.sessions ? " · " + saved.sessions + (saved.sessions === 1 ? " session" : " sessions") : "");
    else if (preset === "off") savedSub = "paused · mode off";
    else if (!saved.total) savedSub = "no savings yet";
    else savedSub = saved.pruned + " pruned · " + saved.optCalls + " trims";

    let timeSub;
    if (!session) timeSub = "no active session";
    else if (turns > 0 && agentMs > 0) timeSub = "avg " + fmtDuration(agentMs / turns) + " / turn";
    else if (busy) timeSub = "working…";
    else timeSub = "idle";

    const savedValue = data ? fmtTokens(saved.total) : error ? "n/a" : "…";
    const savedAccent = saved.total > 0 ? p.accent : p.muted;

    const header = ui.row(
      {
        key: "sa-band-head",
        w: "full",
        align: "center",
        wrap: true,
        gap: narrow ? 5 : 5,
        px: narrow ? 10 : 10,
        pt: 7,
        pb: 6,
      },
      [
        brandLockup(p, narrow),
        modeTabs(p, preset, presetBusy, choosePreset),
        (() => {
          const upd = data && data.update ? data.update : null;
          const hot = Boolean(upd && (upd.pendingReload || upd.available));
          return ui.row(
            {
              key: "sa-update-btn",
              align: "center",
              justify: "center",
              w: 26,
              h: 26,
              radius: 999,
              fill: hot ? "#FFD7001F" : "#00000000",
              border: hot ? "#FFD70066" : p.hairline,
              borderWidth: 1,
              role: "button",
              label: upd && upd.pendingReload
                ? "Update downloaded. Reload plugin to activate."
                : upd && upd.available
                  ? "A newer version is available. Tap to update."
                  : "Check GitHub for SoftART Token Saver updates.",
              help: upd && upd.pendingReload
                ? "Update downloaded from GitHub — reload to activate."
                : upd && upd.available
                  ? "Newer version on GitHub — tap to pull it."
                  : "Check GitHub for updates (prakashtyata/softart-token-saver).",
              focusable: true,
              cursor: "pointer",
              opacity: updateBusy ? 0.45 : 1,
              shrink: true,
              hoverGroup: true,
              onPress: () => void checkForUpdateNow(),
            },
            [ui.icon("download", { size: 13, spin: updateBusy || hot, color: hot ? "#FFD700" : p.muted, hoverGroupColor: hot ? "#FFD700" : p.text })],
          );
        })(),
        ui.spacer(),
        ui.row({ key: "sa-actions", align: "center", gap: 1, shrink: true }, [
          (() => {
            const mdOn = Boolean(data && data.markitdown && data.markitdown.enabled);
            return ui.row(
              {
                key: "sa-band-markitdown",
                align: "center",
                justify: "center",
                gap: 5,
                px: 8,
                h: 26,
                radius: 999,
                shrink: true,
                fill: mdOn ? p.primaryHi : "#00000000",
                border: mdOn ? p.primaryHi : p.hairline,
                borderWidth: 1,
                role: "button",
                label: mdOn ? "MarkItDown conversion on" : "MarkItDown conversion off",
                help: mdOn
                  ? "MarkItDown is ON: attached/read documents (PDF, Office, HTML…) convert to Markdown locally before sending. Tap to disable."
                  : "MarkItDown is OFF: tap to enable local document-to-Markdown conversion (requires the markitdown CLI).",
                focusable: true,
                cursor: "pointer",
                hoverGroup: true,
                onPress: () => markitdownToggleRpc(!mdOn),
              },
              [
                ui.text("MD", { size: 11, weight: "bold", color: mdOn ? "#111827" : p.muted, hoverGroupColor: mdOn ? "#111827" : p.text, noWrap: true }),
                ui.box({ w: 6, h: 6, radius: 3, shrink: true, fill: mdOn ? "#22c55e" : p.faint }),
              ],
            );
          })(),
          actionButton(p, {
            key: "copy",
            icon: "copy",
            label: narrow ? "" : "Copy",
            helpLabel: "Copy report",
            help: "Copy a plain-text Token Saver report for this session to the clipboard.",
            onPress: () => copyReport(),
          }),
          actionButton(p, {
            key: "review",
            icon: "review",
            label: narrow ? "" : "Review",
            helpLabel: "Review savings",
            help: "Review where this session's tokens went and what Token Saver kept out.",
            onPress: () => Dialog.Open("review"),
          }),
          actionButton(p, {
            key: "board",
            icon: "window-analytics",
            label: narrow ? "" : "Board",
            helpLabel: "Open savings board",
            help: "Open the Savings board side panel with all sessions and layers.",
            onPress: () => openBoard(),
          }),
          actionButton(p, {
            key: "compact",
            icon: "collapse",
            label: narrow ? "" : "Compact",
            helpLabel: "Compact session",
            help: canCompact
              ? "Run OpenCode's native session compaction."
              : !sessionId
                ? "Compaction needs an open session."
                : "This server is read-only.",
            disabled: !canCompact,
            onPress: () => runCompact(),
          }),
          actionButton(p, {
            key: "brain",
            icon: "brain",
            label: narrow ? "" : "Brain",
            helpLabel: "Local brain",
            help: "Local brain popup: sync/drop workspace docs into cross-session memory (100% on disk, no cloud).",
            onPress: () => Dialog.Open("brain"),
          }),
          bandToggleButton(p, collapsed),
        ]),
      ],
    );

    const metrics = ui.row({ key: "sa-band-metrics", w: "full", align: "center", px: 10, py: 9 }, [
      metricColumn(p, {
        key: "cost",
        label: "COST",
        value: session ? fmtCost(cost) : "—",
        sub: costSub,
      }),
      ui.divider({ key: "sa-v1", vertical: true, h: 42, color: p.hairline }),
      metricColumn(p, {
        key: "tokens",
        label: "TOKENS",
        value: tokensValue,
        sub: tokenSub,
      }),
      ui.divider({ key: "sa-v2", vertical: true, h: 42, color: p.hairline }),
      metricColumn(p, {
        key: "saved",
        label: "SAVED",
        value: savedValue,
        sub: savedSub,
        accent: savedAccent,
        dot: data && preset !== "off" ? p.accent : p.faint,
      }),
      ui.divider({ key: "sa-v3", vertical: true, h: 42, color: p.hairline }),
      metricColumn(p, {
        key: "time",
        label: "AGENT TIME",
        value: session ? fmtDuration(agentMs) : "—",
        sub: timeSub,
      }),
    ]);

    // Collapsed state: one-line brief summary instead of the metric columns.
    const briefItem = (key, label, value, color, dot) => {
      const row = [ui.text(label, { size: 10, weight: "semibold", color: p.muted, tracking: 0.7, noWrap: true })];
      if (dot) row.unshift(ui.box({ w: 6, h: 6, radius: 3, fill: dot }));
      row.push(ui.text(value, { size: 12.5, weight: "bold", color: color || p.text, tabular: true, noWrap: true }));
      return ui.row({ key: key, align: "center", gap: 6, shrink: true }, row);
    };
    const briefRow = ui.row(
      { key: "sa-band-brief", w: "full", align: "center", wrap: true, gap: narrow ? 10 : 16, px: narrow ? 10 : 14, pt: 6, pb: 8 },
      [
        briefItem("sa-brief-saved", "SAVED", savedValue, savedAccent, data && preset !== "off" ? p.accent : p.faint),
        briefItem("sa-brief-tokens", "TOKENS", tokensValue),
        briefItem("sa-brief-cost", "COST", session ? fmtCost(cost) : "—"),
        briefItem("sa-brief-time", "AGENT TIME", session ? fmtDuration(agentMs) : "—"),
        data && data.autoPreset && data.autoPreset.enabled
          ? briefItem("sa-brief-auto", "AUTO", data.autoPreset.state || preset, p.primaryHi)
          : null,
        data && data.session && data.session.overridePreset
          ? briefItem("sa-brief-session", "SESSION", data.session.overridePreset, p.primaryHi)
          : null,
      ],
    );

    const windowsRow = data && data.windows
      ? ui.row({ key: "sa-band-windows", w: "full", align: "start", gap: narrow ? 8 : 14, px: narrow ? 10 : 14, pt: 4, pb: 10 }, [
          windowBar(p, data, "h5", "LAST 5 HOURS", 5 * 3600000),
          ui.box({ key: "sa-win-d1", w: 1, h: 44, fill: p.hairline }),
          windowBar(p, data, "w7", "WEEKLY", 7 * 86400000),
          ui.box({ key: "sa-win-d2", w: 1, h: 44, fill: p.hairline }),
          windowBar(p, data, "m30", "MONTHLY", 30 * 86400000),
          ui.row(
            {
              key: "sa-usage-refresh",
              align: "center",
              justify: "center",
              w: 24,
              h: 24,
              radius: 999,
              fill: "#00000000",
              border: p.hairline,
              borderWidth: 1,
              role: "button",
              label: "Fetch latest usage and Go quota data.",
              help: "Fetch fresh usage windows and OpenCode Go quota now.",
              focusable: true,
              cursor: "pointer",
              opacity: usageBusy ? 0.45 : 1,
              shrink: true,
              hoverGroup: true,
              onPress: () => void refreshUsageNow(),
            },
            [ui.icon("refresh", { size: 11, spin: usageBusy, color: p.muted, hoverGroupColor: p.text })],
          ),
        ])
      : null;

    return ui.col(
      {
        key: "sa-band",
        w: "full",
        radius: 18,
        gradient: p.cardGradient,
        angle: p.cardAngle,
        border: p.cardBorder,
        borderWidth: 1,
        clip: 18,
        shadow: p.shadow,
        mb: 8,
        role: "region",
        label: "SoftART Token Saver",
      },
      [
        ui.box({ key: "sa-band-topline", h: 2, w: "full", gradient: p.topLine, angle: 90, opacity: 0.9 }),
        header,
        ui.box({ key: "sa-band-hairline", h: 1, w: "full", gradient: p.softLine, angle: 90 }),
        collapsed ? briefRow : metrics,
        collapsed ? null : windowsRow,
      ],
    );
  }

  // -------------------------------------------------------------------------
  // 2) Review dialog

  function dialogFooter(p) {
    return ui.row({ key: "sa-dialog-foot", w: "full", align: "center", gap: 8, mt: 2 }, [
      ui.text("SoftART Token Saver v" + PLUGIN_VERSION, { size: 10.5, color: p.faint }),
      ui.spacer(),
      ui.button({
        key: "sa-dialog-copy",
        text: "Copy report",
        icon: "copy",
        variant: "neutral",
        size: "small",
        help: "Copy a plain-text report to the clipboard",
        onPress: () => copyReport(),
      }),
      ui.button({
        key: "sa-dialog-close",
        text: "Close",
        variant: "ghost",
        size: "small",
        onPress: () => Dialog.Close(),
      }),
    ]);
  }

  function offlineCard(p) {
    return ui.col({ key: "sa-offline", gap: 5, pad: 14, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
      ui.text(
        status.error ? "The SoftART Token Saver server half is not answering." : "Loading the latest numbers…",
        { size: 13, weight: "semibold", color: status.error ? p.danger : p.text },
      ),
      status.error ? ui.text(status.error, { size: 11.5, color: p.muted, wrap: true }) : null,
    ]);
  }

  function miniStat(p, key, label, value) {
    return ui.col(
      {
        key: "sa-mini-" + key,
        grow: 1,
        minW: 92,
        gap: 1,
        pad: 9,
        radius: 10,
        fill: p.surface,
        border: p.hairline,
        borderWidth: 1,
      },
      [
        ui.text(label, { size: 10, weight: "semibold", color: p.muted, tracking: 0.7 }),
        ui.text(value, { size: 14, weight: "bold", color: p.text, tabular: true, noWrap: true }),
      ],
    );
  }

  function buildReview(view, p) {
    const data = status.data;
    const sessionId = routed.sessionId;
    const header = ui.dialogHeader({
      title: "Token Saver review",
      description: "Where the tokens went and what SoftART kept out of the outbound request.",
    });
    if (!data) {
      return ui.frame({ w: "full", h: "full", gap: 12, focusReturn: "sa-band-review" }, [header, offlineCard(p), dialogFooter(p)]);
    }

    const s = data.session;
    const all = allTimeSavings(data);
    const cur = sessionId ? sessionSavings(data) : all;
    const scope = sessionId ? "this session" : "all sessions since server start";
    const byReason = (sessionId && s ? s.byReason : data.aggregate && data.aggregate.byReason) || {};
    const byReasonTokens = (sessionId && s ? s.byReasonTokens : data.aggregate && data.aggregate.byReasonTokens) || {};
    const optimizer = (sessionId && s ? s.optimizer : data.aggregate && data.aggregate.optimizer) || {};
    const optCalls = sessionId ? cur.optCalls : all.optCalls;
    const schema = data.schema || { tools: 0, savedTokens: 0 };

    const winForRate =
      data.windows && ((data.windows.m30 && data.windows.m30.cost > 0 && data.windows.m30.tokens > 0 && data.windows.m30) ||
        (data.windows.w7 && data.windows.w7.cost > 0 && data.windows.w7.tokens > 0 && data.windows.w7) ||
        (data.windows.h5 && data.windows.h5.cost > 0 && data.windows.h5.tokens > 0 && data.windows.h5) ||
        null);
    const usdSaved = winForRate ? (winForRate.cost / winForRate.tokens) * cur.total : 0;

    const hero = ui.col(
      {
        key: "sa-review-hero",
        w: "full",
        gap: 4,
        pad: 14,
        radius: 14,
        gradient: p.heroGradient,
        angle: 135,
        border: p.primaryLine,
        borderWidth: 1,
      },
      [
        ui.row({ align: "center", gap: 8, wrap: true }, [
          ui.text(fmtTokens(cur.total), {
            size: 26,
            weight: "bold",
            color: cur.total > 0 ? p.accent : p.text,
            tabular: true,
            tracking: -0.4,
          }),
          ui.text("tokens saved " + (sessionId ? "this session" : "all time"), {
            size: 12.5,
            weight: "medium",
            color: p.textSoft,
          }),
        ]),
        ui.text(
          "~" + fmtInt(cur.pruneSaved) + " from outbound pruning · ~" + fmtInt(cur.optSaved) + " from in-call compactors · ~" + fmtInt(cur.schema) + " from slimmed tool schemas" +
            (usdSaved > 0 ? " · ~" + fmtCost(usdSaved) + " kept out at your current usage rate" : ""),
          { size: 11.5, color: p.muted, wrap: true },
        ),
      ],
    );

    // Where the pruning savings came from
    let pruneTotal = 0;
    for (const r of REASON_META) pruneTotal += Number(byReasonTokens[r.id]) || 0;
    const reasonRows = [];
    for (const r of REASON_META) {
      const count = Number(byReason[r.id]) || 0;
      const tok = Number(byReasonTokens[r.id]) || 0;
      if (count <= 0) continue;
      const pct = pruneTotal > 0 ? (tok / pruneTotal) * 100 : 25;
      reasonRows.push(
        barRow(p, "sa-reason-" + r.id, r.label, count + "× · ~" + fmtTokens(tok) + " tok", pct, r.colors),
      );
    }
    const reasonsSection =
      reasonRows.length > 0
        ? ui.col({ key: "sa-reasons", w: "full", gap: 9 }, reasonRows)
        : hintCard(
            p,
            "Nothing has been pruned in this scope yet. Pruning starts once there are repeated, superseded, failed or over-budget tool outputs to trim.",
          );

    // Optimizer layers
    const chips = [
      chip(p, "sa-layer-schema", "Slim tool schemas", schema.tools ? schema.tools + " tools" : "unused", schema.tools > 0),
    ];
    for (const layer of LAYER_META) {
      const count = Number(optimizer[layer.id]) || 0;
      const checked = optimizer.checked ? Number(optimizer.checked[layer.id]) || 0 : 0;
      const chipText = count > 0 ? count + "×" : checked > 0 ? "checked " + checked + "× · 0 saved" : "unused";
      chips.push(chip(p, "sa-layer-" + layer.id, layer.label, chipText, count > 0));
    }
    const layerSection = ui.row({ key: "sa-layer-chips", w: "full", gap: 7, wrap: true }, chips);

    // Session pulse
    const pulseTiles = [];
    if (sessionId) {
      const sess = currentSession();
      const turns = s && s.turns ? s.turns : 0;
      pulseTiles.push(miniStat(p, "cost", "COST", sess ? fmtCost(sess.cost) : "—"));
      pulseTiles.push(miniStat(p, "tokens", "TOKENS", sess ? fmtTokens(sessionTokens(sess)) : "—"));
      pulseTiles.push(miniStat(p, "turns", "TURNS", turns > 0 ? String(turns) : sess && sess.messages ? sess.messages + " msgs" : "—"));
      pulseTiles.push(miniStat(p, "time", "AGENT TIME", fmtDuration(agentMsFor(sessionId))));
      const usageNow = sess && sess.usage ? sess.usage : null;
      if (usageNow && (usageNow.input || 0) + (usageNow.cacheRead || 0) > 0) {
        pulseTiles.push(
          miniStat(p, "cache", "CACHE HIT", Math.round(((usageNow.cacheRead || 0) / ((usageNow.input || 0) + (usageNow.cacheRead || 0))) * 100) + "%"),
        );
      }
    }
    const pulseSection = sessionId
      ? [sectionTitle(p, "SESSION PULSE", null), ui.row({ key: "sa-pulse", w: "full", gap: 8, wrap: true }, pulseTiles)]
      : [];

    // Last dispatch (what the previous model request actually sent)
    const last = sessionId && s ? s.last : null;
    const lastCard = last && last.rawTokens > 0
      ? ui.col({ key: "sa-review-last", w: "full", gap: 4, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
          ui.text("LAST REQUEST", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
          ui.text(
            "~" + fmtTokens(last.rawTokens) + " → ~" + fmtTokens(last.finalTokens) + " tokens · " + (last.prunedCount || 0) + " pruned" +
              (last.savedTokens > 0 ? " · ~" + fmtTokens(last.savedTokens) + " kept out" : ""),
            { size: 12.5, weight: "medium", color: p.text, tabular: true, wrap: true, w: "full" },
          ),
          ui.text("Stored history is untouched — only the outbound copy was trimmed.", { size: 11, color: p.muted, wrap: true, w: "full" }),
        ])
      : null;

    // Usage windows (same numbers as the band / board / settings)
    const winSection = data.windows
      ? [
          sectionTitle(p, "TOKEN USAGE", null),
          ui.row({ key: "sa-review-windows", w: "full", gap: 8, wrap: true }, [
            miniStat(p, "w5h", "LAST 5H", (data.windows.h5 || {}).tokens > 0 ? fmtTokens(data.windows.h5.tokens) : "—"),
            miniStat(p, "w7d", "7 DAYS", (data.windows.w7 || {}).tokens > 0 ? fmtTokens(data.windows.w7.tokens) : "—"),
            miniStat(p, "w30d", "30 DAYS", (data.windows.m30 || {}).tokens > 0 ? fmtTokens(data.windows.m30.tokens) : "—"),
          ]),
        ]
      : [];

    // What-if forecast: tokens a stricter preset would likely have pruned.
    const missed = sessionId && s && Number.isFinite(s.missedTokens) ? s.missedTokens : (data.aggregate && data.aggregate.missedTokens) || 0;
    const presetNow = activePreset();
    const forecastCard =
      missed > 5000
        ? ui.col({ key: "sa-review-forecast", w: "full", gap: 6, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
            ui.text("WHAT-IF FORECAST", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
            ui.text(
              presetNow === "ultra"
                ? "~" + fmtTokens(missed) + " tokens are still being sent that even ultra keeps (recent-turn protection). Compacting frees them."
                : "~" + fmtTokens(missed) + " tokens are still being sent that ultra would likely prune (1-turn budget + error purge).",
              { size: 12.5, weight: "medium", color: p.text, tabular: true, wrap: true, w: "full" },
            ),
            presetNow !== "ultra"
              ? ui.row({ gap: 8, align: "center" }, [
                  ui.button({
                    key: "sa-forecast-ultra",
                    text: "Switch to ultra",
                    variant: "neutral",
                    size: "small",
                    help: "Switch Token Saver to the ultra preset",
                    onPress: () => choosePreset("ultra"),
                  }),
                ])
              : null,
          ])
        : null;

    // Auto-preset activity (context-aware mode switching)
    const auto = data.autoPreset || {};
    const autoLast = auto.last || (s && s.autoLast) || null;
    const autoCard = auto.enabled
      ? ui.col({ key: "sa-review-auto", w: "full", gap: 4, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
          ui.text("AUTO-PRESET", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
          ui.text(
            "On · currently " + (auto.state || presetNow) + " · " + (auto.switches || 0) + " switch" + (auto.switches === 1 ? "" : "es") +
              (autoLast ? " · last: " + autoLast.from + " → " + autoLast.to + " (" + fmtAgo(autoLast.at) + ")" : ""),
            { size: 12.5, weight: "medium", color: p.text, tabular: true, wrap: true, w: "full" },
          ),
          ui.text("Steps up with context pressure, down when the transcript shrinks. Manual mode picks always win until auto is re-enabled in Settings.", { size: 11, color: p.muted, wrap: true, w: "full" }),
        ])
      : null;

    // Memory digest relevance gate (last injection)
    const gate = s && s.memoryGate ? s.memoryGate : null;
    const memoryGateLine =
      gate && data.features && data.features.memory
        ? ui.text(
            "Memory digest last request: injected " + (gate.injected || 0) + " of " + (gate.total || 0) + " record(s)" +
              (gate.gated ? " (relevance-gated)" : "") + (gate.at ? " · " + fmtAgo(gate.at) : ""),
            { size: 11, color: p.muted, wrap: true, w: "full" },
          )
        : null;

    // Last-request preview: what the previous dispatch actually trimmed
    const previewRows = (sessionId && s && Array.isArray(s.lastPreview) ? s.lastPreview : []).map((entry, index) =>
      ui.row({ key: "sa-preview-" + index, w: "full", align: "center", gap: 8 }, [
        ui.text(entry.label || "output", { size: 11, color: p.textSoft, mono: true, noWrap: true, truncate: true, shrink: true, grow: 1 }),
        ui.text(entry.reason || "", { size: 10, weight: "semibold", color: p.primaryHi, noWrap: true }),
        ui.text("~" + fmtTokens(entry.beforeTokens || 0) + " → ~" + fmtTokens(entry.afterTokens || 0), { size: 11, color: p.muted, tabular: true, noWrap: true }),
      ]),
    );
    const previewSection =
      previewRows.length > 0
        ? [
            sectionTitle(p, "LAST REQUEST PREVIEW", null),
            ui.col({ key: "sa-review-preview", w: "full", gap: 7, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, previewRows),
          ]
        : [];

    // Per-session mode override (global preset still applies everywhere else)
    const sessionOverride = sessionId && s ? s.overridePreset : null;
    const sessionSection = sessionId
      ? [
          sectionTitle(p, "THIS SESSION'S MODE", null),
          ui.col({ key: "sa-review-session-mode", w: "full", gap: 6, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
            ui.row({ align: "center", gap: 8, wrap: true }, [
              modeTabs(p, sessionOverride || presetNow, "", (id) => setSessionPresetRpc(id)),
              sessionOverride
                ? ui.button({
                    key: "sa-session-clear",
                    text: "Use global (" + presetNow + ")",
                    variant: "ghost",
                    size: "small",
                    help: "Remove this session's mode override",
                    onPress: () => setSessionPresetRpc(null),
                  })
                : null,
            ]),
            ui.text(
              sessionOverride
                ? "This session runs " + sessionOverride + " regardless of the global mode and auto-preset. Stored history stays untouched."
                : "No override — this session follows the global mode" + (auto.enabled ? " and auto-preset" : "") + ". Pick one to override it for this session only.",
              { size: 11, color: p.muted, wrap: true, w: "full" },
            ),
          ]),
        ]
      : [];

    const summaryText =
      cur.total > 0
        ? cur.pruned + " output" + (cur.pruned === 1 ? "" : "s") + " pruned and " + optCalls + " optimizer call" + (optCalls === 1 ? "" : "s") + " recorded " + scope + "."
        : "No outbound tokens have been saved " + scope + " yet. The first savings appear after a session has tool output to trim.";

    const body = ui.col({ key: "sa-review-body", w: "full", gap: 12, px: 14, pb: 14 }, [
      hero,
      ui.text(summaryText, { size: 12, color: p.textSoft, wrap: true, w: "full" }),
      sectionTitle(p, "WHERE THE SAVINGS CAME FROM", null),
      reasonsSection,
      sectionTitle(p, "OPTIMIZER LAYERS", ui.text("mode: " + activePreset(), { size: 10.5, color: p.primaryHi, weight: "semibold", noWrap: true, shrink: true })),
      layerSection,
      memoryGateLine,
      lastCard,
      ...previewSection,
      ...sessionSection,
      forecastCard,
      autoCard,
      ...winSection,
      ...pulseSection,
      ui.box({ key: "sa-review-end", h: 4, w: "full" }),
    ]);
    return ui.frame({ key: "sa-review", w: "full", h: "full", gap: 11, focusReturn: "sa-band-review" }, [header, body, dialogFooter(p)]);
  }

  // -------------------------------------------------------------------------
  // 3) Audit dialog

  function buildTips(data) {
    const cfg = data.config || {};
    const f = data.features || {};
    const preset = data.preset || "full";
    const tips = [];
    if (preset === "off") tips.push("You are in off mode — nothing is saved. Switch to full for the recommended balance.");
    if (preset === "lite") tips.push("Lite slims schemas and rewrites safe shell flags but never compacts output. Switch to full to also compact reads and shell output.");
    if (preset === "ultra") tips.push("Ultra trims aggressively: old outputs are eligible after a single turn and the budget is ~24k. If the agent starts re-reading files, step back to full.");
    if (preset === "full") tips.push("Working on a long session? Try ultra: ~24k budget, tighter shell caps and a 12-item memory digest.");
    if (f.memory && !(data.memoryRecords > 0)) tips.push("Project memory is empty. Ask the agent to save decisions, build commands or gotchas with the memory tool.");
    if (f.nav) tips.push("Ask the agent to call code_nav (outline / symbol / refs) before reading whole files — it uses a cached index.");
    if (cfg.shellFilter && cfg.shellFilter.enabled) tips.push("Shell rewrites are conservative: piped, redirected, chained or verbose commands are left untouched.");
    if (data.schema && data.schema.savedTokens > 0) tips.push("Slimmed tool schemas save ~" + fmtTokens(data.schema.savedTokens) + " tokens on every request.");
    if (data.aggregate && data.aggregate.missedTokens > 10000 && preset !== "ultra") tips.push("~" + fmtTokens(data.aggregate.missedTokens) + " tokens are still being sent that ultra would likely prune — see the what-if forecast in Review.");
    if (f.diffReads) tips.push("Repeat reads of the same file become one-line placeholders or compact diffs — the full copy stays in context above.");
    if (data.autoPreset && data.autoPreset.enabled) tips.push("Auto-preset is on: Token Saver steps the mode up as context grows and back down when it shrinks.");
    return tips.slice(0, 4);
  }

  function buildAudit(view, p) {
    const data = status.data;
    const header = ui.dialogHeader({
      title: "Token Saver audit",
      description: "Which layers are active right now, with the limits they use.",
    });
    if (!data) {
      return ui.frame({ w: "full", h: "full", gap: 12, focusReturn: "sa-band-audit" }, [header, offlineCard(p), dialogFooter(p)]);
    }
    const cfg = data.config || {};
    const f = data.features || {};
    const st = cfg.strategies || {};
    const dedupe = st.dedupe || {};
    const superseded = st.supersededReads || {};
    const purge = st.purgeErrors || {};
    const budget = st.budget || {};
    const slim = cfg.slim || {};
    const shell = cfg.shellFilter || {};
    const mem = cfg.memory || {};
    const schema = data.schema || { tools: 0, savedTokens: 0 };
    const preset = activePreset();
    const active = Boolean(data.enabled);

    const modeCard = ui.col(
      {
        key: "sa-audit-mode",
        w: "full",
        gap: 8,
        pad: 12,
        radius: 12,
        fill: p.surface,
        border: p.hairline,
        borderWidth: 1,
      },
      [
        ui.row({ w: "full", align: "center", gap: 8, wrap: true }, [
          ui.text("MODE", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
          modeTabs(p, preset, presetBusy, choosePreset),
          ui.spacer(),
          ui.row({ align: "center", gap: 5 }, [
            ui.box({ w: 7, h: 7, radius: 4, fill: active ? p.accent : p.faint }),
            ui.text(active ? "Optimizer active" : "Paused", { size: 11.5, weight: "medium", color: active ? p.accent : p.muted }),
          ]),
        ]),
        ui.text(
          active
            ? "Requests are optimized on the way out. Stored history, tool pairing and native compaction stay intact."
            : "Nothing is changed on the way out. Switch to lite, full or ultra to start saving tokens.",
          { size: 11.5, color: p.muted, wrap: true },
        ),
      ],
    );

    const rows = [
      layerRow(p, Boolean(f.pruning), "Outbound context pruning", f.pruning ? "on" : "off"),
      layerRow(p, Boolean(dedupe.enabled), "Duplicate tool outputs", dedupe.enabled ? "on" : "off"),
      layerRow(p, Boolean(superseded.enabled), "Superseded file reads", superseded.enabled ? "on" : "off"),
      layerRow(p, Boolean(purge.enabled), "Old error purge", purge.enabled ? "after " + (purge.afterTurns || 0) + " turn(s)" : "off"),
      layerRow(
        p,
        Boolean(budget.enabled),
        "Token budget for old tool output",
        budget.enabled ? "~" + fmtTokens(budget.maxTokens) + " · keep " + (budget.keepTurns || 0) + " turn(s)" : "off",
      ),
      layerRow(p, Boolean(f.slimDescriptions), "Slim tool schemas", f.slimDescriptions ? schema.tools + " tool(s) · ~" + fmtTokens(schema.savedTokens) + " tok" : "off"),
      layerRow(p, Boolean(f.compactReads), "Compact read headers", f.compactReads ? "on" : "off"),
      layerRow(p, Boolean(f.diffReads), "Diff re-reads", f.diffReads ? "repeat reads · placeholder or +/- diff" : "off"),
      layerRow(p, Boolean(f.compactEdits), "Compact edit results", f.compactEdits ? "on" : "off"),
      layerRow(p, Boolean(f.editLineRanges), "Edit line-range expansion", f.editLineRanges ? "on" : "off"),
      layerRow(p, Boolean(f.shellRewrite), "Shell command rewrites", f.shellRewrite ? "safe rules only" : "off"),
      layerRow(
        p,
        Boolean(f.shellCompact),
        "Shell output compaction",
        f.shellCompact ? (shell.maxLines || 0) + " lines / " + fmtTokens(shell.maxChars) + " chars" : "off",
      ),
      layerRow(p, Boolean(f.failureOnly), "Shell failure-only filter", f.failureOnly ? "failures + summary lines only" : "off"),
      layerRow(p, Boolean(f.nav), "Code navigation tool (code_nav)", f.nav ? "on" : "off"),
      layerRow(p, Boolean(f.memory), "Project memory tool (memory)", f.memory ? (data.memoryRecords || 0) + " record(s)" : "off"),
      layerRow(
        p,
        Boolean(f.memory && mem.injectDigest),
        "Memory digest in system prompt",
        f.memory && mem.injectDigest ? (f.relevanceGate ? "relevant-only · up to " : "up to ") + (mem.maxDigestItems || 0) + " item(s)" : "off",
      ),
      layerRow(p, Boolean(f.cacheStablePrefix), "Cache-stable system prefix", f.cacheStablePrefix ? "on · deduped, volatile parts last" : "off"),
      layerRow(
        p,
        Boolean(data.autoPreset && data.autoPreset.enabled),
        "Context-aware auto-preset",
        data.autoPreset && data.autoPreset.enabled
          ? "on · currently " + preset + " · " + (data.autoPreset.switches || 0) + " switch(es)"
          : "off",
      ),
      layerRow(
        p,
        (data.excludedPaths || []).length > 0,
        "Exclude rules (prune hardest)",
        (data.excludedPaths || []).length > 0 ? (data.excludedPaths || []).length + " rule(s): " + (data.excludedPaths || []).join(", ") : "none",
      ),
    ];
    const layerCard = ui.col(
      {
        key: "sa-audit-layers",
        w: "full",
        gap: 0,
        pad: 4,
        radius: 12,
        fill: p.surface,
        border: p.hairline,
        borderWidth: 1,
      },
      rows,
    );

    const signals = ui.row({ key: "sa-audit-signals", w: "full", gap: 8, wrap: true }, [
      boardTile(p, "schema", "SCHEMAS SLIMMED", schema.tools ? String(schema.tools) : "0", schema.savedTokens ? "~" + fmtTokens(schema.savedTokens) + " tok / request" : "no change yet"),
      boardTile(p, "memory", "MEMORY RECORDS", String(data.memoryRecords || 0), "project-scoped JSONL store"),
      boardTile(p, "sessions", "SESSIONS TRACKED", String(data.aggregate ? data.aggregate.sessions || 0 : 0), "since server start"),
      boardTile(p, "preset", "PRESET", preset, (slim.enabled ? "slim + " : "") + (shell.enabled ? "shell filter" : "no shell filter")),
    ]);

    const tips = buildTips(data);
    const tipRows = tips.map((tip, index) =>
      ui.row({ key: "sa-tip-" + index, w: "full", align: "start", gap: 7 }, [
        ui.text("›", { size: 13, weight: "bold", color: p.accent }),
        ui.text(tip, { size: 11.5, color: p.textSoft, wrap: true, grow: 1 }),
      ]),
    );

    const body = ui.col({ key: "sa-audit-body", w: "full", gap: 12, px: 14, pb: 14 }, [
      modeCard,
      sectionTitle(p, "LAYERS IN THIS MODE", null),
      layerCard,
      sectionTitle(p, "PROJECT SIGNALS", null),
      signals,
      tips.length ? sectionTitle(p, "SUGGESTIONS", null) : null,
      tips.length ? ui.col({ key: "sa-tips", w: "full", gap: 6 }, tipRows) : null,
      ui.box({ key: "sa-audit-end", h: 4, w: "full" }),
    ]);
    return ui.frame({ key: "sa-audit", w: "full", h: "full", gap: 11, focusReturn: "sa-band-audit" }, [header, body, dialogFooter(p)]);
  }

  // -------------------------------------------------------------------------
  // 4) Savings board side panel

  function sessionRow(p, entry, current) {
    const total = (entry.tokensSaved || 0) + (entry.optimizerSaved || 0);
    const metaParts = [(entry.prunedOutputs || 0) + " pruned", (entry.optimizerCalls || 0) + " trims"];
    if (entry.lastAt) metaParts.push(fmtAgo(entry.lastAt));
    return ui.row(
      {
        key: "sa-recent-" + entry.sessionID,
        w: "full",
        align: "center",
        gap: 8,
        pad: 9,
        radius: 10,
        fill: current ? p.primaryTint : p.surface,
        border: current ? p.primaryLine : p.hairline,
        borderWidth: 1,
      },
      [
        ui.col({ gap: 2, grow: 1, shrink: true }, [
          ui.row({ align: "center", gap: 6 }, [
            ui.text(shortId(entry.sessionID), { size: 11.5, weight: "semibold", color: p.textSoft, mono: true, noWrap: true }),
            current
              ? ui.row({ px: 5, py: 1, radius: 999, fill: p.chipBg }, [
                  ui.text("current", { size: 9.5, weight: "semibold", color: p.chipText, tracking: 0.4 }),
                ])
              : null,
          ]),
          ui.text(metaParts.join(" · "), { size: 10.5, color: p.muted, noWrap: true }),
        ]),
        ui.col({ gap: 0, align: "end", shrink: true }, [
          ui.text(fmtTokens(total), { size: 13, weight: "bold", color: total > 0 ? p.accent : p.dim, tabular: true }),
          ui.text("tokens saved", { size: 9.5, color: p.faint }),
        ]),
      ],
    );
  }

  function boardVersion(view) {
    return [
      view && view.dark === false ? "l" : "d",
      "board-4",
      status.version,
      status.key,
      status.error || "",
      presetBusy || "",
      routed.sessionId,
      windowsVersion(status.data),
      status.fetchedAt ? 1 : 0,
      isNarrow() ? "n" : "w",
      status.data && status.data.autoPreset ? (status.data.autoPreset.enabled ? "auto:" + status.data.autoPreset.state + ":" + (status.data.autoPreset.switches || 0) : "automanual") : "x",
      status.data && status.data.aggregate ? status.data.aggregate.missedTokens || 0 : 0,
      status.data && Array.isArray(status.data.activity)
        ? status.data.activity.length + ":" + ((status.data.activity[0] || {}).at || 0)
        : "x",
    ].join("|");
  }

  function buildBrain(view, p) {
    const header = ui.dialogHeader({
      title: "Local Brain",
      description: "HeyBrain-style shared memory, 100% local — cross-session recall with spaces and links, no cloud or API key.",
    });
    const data = status.data;
    if (!data) {
      if (!status.error && !status.inflight) refreshStatusNow(routed.sessionId);
      const loadingCard = ui.col({ key: "sa-brain-loading", pad: 16, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
        ui.text(status.error ? "Brain status unavailable." : "Loading brain status…", { size: 12.5, color: p.muted }),
        ui.text(status.error || "Waiting for the Token Saver server half to answer — this only shows right after a window/session switch.", {
          size: 11,
          color: p.faint,
          wrap: true,
        }),
      ]);
      return ui.frame({ w: "full", h: "full", gap: 12, focusReturn: "sa-act-brain" }, [header, loadingCard, dialogFooter(p)]);
    }
    const brain = data.brain || null;
    const brainOn = Boolean(data.features && data.features.brain);
    const gate = data.session && data.session.memoryGate ? data.session.memoryGate : null;
    const spacesText =
      brain && brain.spaces
        ? Object.keys(brain.spaces)
            .slice(0, 8)
            .map((s) => s + " " + brain.spaces[s])
            .join(" · ")
        : "";
    const recent = Array.isArray(data.brainRecent) ? data.brainRecent : [];
    const recentShown = brainSpaceFilter ? recent.filter((r) => r.space === brainSpaceFilter) : recent;
    const spaces = Array.isArray(data.brainSpaces) ? data.brainSpaces : [];
    const docs = Array.isArray(data.brainDocs) ? data.brainDocs : [];
    const health = data.brainHealth || null;
    const coveredDocs = docs.filter((d) => d.ingested > 0).length;
    const newestTs = recent.length > 0 ? recent[0].ts : 0;
    const autoSyncOn = Boolean(data.config && data.config.memory && data.config.memory.autoSync);
    const toneColor = { ok: "#22c55e", warn: "#f59e0b", bad: p.danger, idle: p.faint };
    const healthRows = [
      { name: "Brain enabled", expected: "On (preset or toggle)", actual: brainOn ? "On" : "Off", tone: brainOn ? "ok" : "bad" },
      {
        name: "Auto-sync docs",
        expected: "Runs once per project",
        actual: !autoSyncOn ? "Off in config" : health && health.lastAutoSyncAt ? "ran " + fmtAgo(health.lastAutoSyncAt) + " · " + health.autoSyncs + " run(s)" : "pending first request",
        tone: !autoSyncOn ? "warn" : health && health.lastAutoSyncAt ? "ok" : "warn",
      },
      { name: "Doc coverage", expected: "≥1 workspace doc ingested", actual: coveredDocs + "/" + docs.length + " docs", tone: coveredDocs > 0 ? "ok" : "warn" },
      {
        name: "Recall injection",
        expected: "Injects when relevant",
        actual: health ? health.injectedRequests + "/" + health.recallRequests + " requests · last " + health.lastRecallInjected : "no data",
        tone: health && health.injectedRequests > 0 ? "ok" : health && health.recallRequests > 0 ? "warn" : "idle",
      },
      {
        name: "File picker",
        expected: "Opens and ingests",
        actual: health && health.pickerLast ? health.pickerLast.result + " · " + fmtAgo(health.pickerLast.at) : "not tried yet",
        tone: health && health.pickerLast && health.pickerLast.result === "picked" ? "ok" : health && health.pickerLast ? "warn" : "idle",
      },
      {
        name: "Sync freshness",
        expected: "Last sync recent",
        actual: health && health.lastSyncAt ? fmtAgo(health.lastSyncAt) + " · +" + health.lastSyncAdded + " ~" + health.lastSyncUpdated : "never synced",
        tone: health && health.lastSyncAt ? "ok" : "warn",
      },
      {
        name: "Memory freshness",
        expected: "Newest record < 7 days",
        actual: newestTs ? fmtAgo(newestTs) : "no records",
        tone: newestTs && Date.now() - newestTs < 7 * 86400000 ? "ok" : newestTs ? "warn" : "idle",
      },
      {
        name: "Links",
        expected: ">0 once records grow",
        actual: brain ? String(brain.links) : "0",
        tone: !brain || brain.total < 10 ? "idle" : brain.links > 0 ? "ok" : "warn",
      },
    ];
    const quickAdd = (key, label, path) =>
      ui.button({
        key: key,
        text: label,
        variant: "neutral",
        size: "small",
        help: "Ingest " + path + " into the project brain",
        onPress: () => brainAddDocRpc(path),
      });
    const statTiles = brain
      ? ui.row({ key: "sa-brain-tiles", w: "full", gap: 8, wrap: true }, [
          miniStat(p, "btotal", "TOTAL", String(brain.total)),
          miniStat(p, "bproject", "PROJECT", String(brain.project)),
          miniStat(p, "bglobal", "GLOBAL", String(brain.global)),
          miniStat(p, "blinks", "LINKS", String(brain.links)),
        ])
      : null;
    // Memory graph: records grouped by space, each space its own color
    // (same palette/hash as the 3D memory export). Click a node for details.
    const BRAIN_PALETTE = ["#60a5fa", "#34d399", "#f472b6", "#fbbf24", "#a78bfa", "#fb7185", "#38bdf8", "#4ade80", "#fca5a5", "#93c5fd", "#fda4af", "#6ee7b7"];
    const spaceColor = (space) => {
      let h = 0;
      const s = String(space || "workspace");
      for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
      return BRAIN_PALETTE[Math.abs(h) % BRAIN_PALETTE.length];
    };
    const allGraphRecords = Array.isArray(data.brainRecords) ? data.brainRecords : [];
    const graphSpaces = (Array.isArray(data.brainSpaces) ? data.brainSpaces : []).filter((sp) => sp.total > 0);
    const visibleGraphRecords = brainSpaceFilter ? allGraphRecords.filter((r) => r.space === brainSpaceFilter) : allGraphRecords;
    const selectedRecord = brainSelectedId ? allGraphRecords.find((r) => r.id === brainSelectedId) : null;
    const graphColumns = graphSpaces
      .filter((sp) => !brainSpaceFilter || sp.space === brainSpaceFilter)
      .map((sp) => {
        const recs = visibleGraphRecords.filter((r) => r.space === sp.space).slice(0, 10);
        return ui.col({ key: "sa-brain-graph-col-" + sp.space, w: 172, shrink: true, gap: 6 }, [
          ui.row({ key: "sa-brain-graph-colhead-" + sp.space, w: "full", align: "center", gap: 6 }, [
            ui.box({ w: 9, h: 9, radius: 4, shrink: true, fill: spaceColor(sp.space) }),
            ui.text(sp.space, { size: 12, weight: "bold", color: p.text, noWrap: true, truncate: true, shrink: true, grow: 1 }),
            ui.text(String(sp.total), { size: 10, color: p.faint, tabular: true, noWrap: true }),
          ]),
          ...recs.map((rec) =>
            ui.col({ key: "sa-brain-graph-node-" + rec.id, gap: 1, w: "full", shrink: true }, [
              ui.row({ key: "sa-brain-graph-noderow-" + rec.id, align: "start", gap: 6, w: "full" }, [
                ui.box({ w: 7, h: 7, radius: 3, mt: 6, shrink: true, fill: spaceColor(sp.space) }),
                ui.button({
                  key: "sa-brain-graph-nodebtn-" + rec.id,
                  text: rec.title.length > 26 ? rec.title.slice(0, 25) + "…" : rec.title,
                  variant: brainSelectedId === rec.id ? "neutral" : "ghost",
                  size: "small",
                  help: rec.title + " — click for details",
                  onPress: () => {
                    brainSelectedId = rec.id;
                    changed.Fire();
                  },
                }),
              ]),
              ui.text(
                rec.source + " · " + (rec.scope === "global" ? "global" : "project") + " · " + fmtAgo(rec.ts) +
                  (rec.links && rec.links.length ? " · " + rec.links.length + " link(s)" : ""),
                { size: 9.5, color: p.faint, noWrap: true, truncate: true, shrink: true, w: "full" },
              ),
            ]),
          ),
          sp.total > recs.length
            ? ui.text("+" + (sp.total - recs.length) + " more in this space", { key: "sa-brain-graph-more-" + sp.space, size: 10, color: p.faint })
            : null,
        ]);
      });
    const graphDetail = selectedRecord
      ? ui.col({ key: "sa-brain-graph-detail", w: "full", gap: 6, pad: 12, radius: 12, fill: p.surface, border: p.primaryLine, borderWidth: 1 }, [
          ui.row({ key: "sa-brain-graph-detail-head", w: "full", align: "center", gap: 8 }, [
            ui.box({ w: 10, h: 10, radius: 5, shrink: true, fill: spaceColor(selectedRecord.space) }),
            ui.text(selectedRecord.title, { size: 13, weight: "bold", color: p.text, wrap: true, grow: 1, shrink: true }),
          ]),
          ui.text(
            selectedRecord.space + " · " + selectedRecord.scope + " · " + selectedRecord.source + " · " + selectedRecord.kind + " · " + fmtAgo(selectedRecord.ts),
            { size: 10.5, color: p.muted, wrap: true },
          ),
          selectedRecord.text ? ui.text(selectedRecord.text, { size: 12, color: p.textSoft, wrap: true, w: "full" }) : null,
          selectedRecord.files && selectedRecord.files.length
            ? ui.text("files: " + selectedRecord.files.join(", "), { size: 10.5, color: p.faint, mono: true, wrap: true })
            : null,
          selectedRecord.links && selectedRecord.links.length
            ? ui.row({ key: "sa-brain-graph-links", align: "center", gap: 6, wrap: true }, [
                ui.text("Linked:", { size: 10.5, color: p.faint }),
                ...selectedRecord.links
                  .map((lid) => allGraphRecords.find((r) => r.id === lid))
                  .filter(Boolean)
                  .slice(0, 6)
                  .map((linked) =>
                    ui.button({
                      key: "sa-brain-graph-link-" + linked.id,
                      text: linked.title,
                      variant: "ghost",
                      size: "small",
                      help: "Center this linked record",
                      onPress: () => {
                        brainSelectedId = linked.id;
                        changed.Fire();
                      },
                    }),
                  ),
              ])
            : null,
          ui.row({ key: "sa-brain-graph-actions", align: "center", gap: 6, wrap: true }, [
            ui.button({
              key: "sa-brain-graph-copy",
              text: "Copy excerpt",
              variant: "ghost",
              size: "small",
              help: "Copy this record's text excerpt to the clipboard",
              onPress: () => {
                try {
                  System.CopyText(selectedRecord.text || selectedRecord.title);
                } catch (err) {}
              },
            }),
            ui.button({
              key: "sa-brain-graph-remove",
              text: "Remove record",
              variant: "ghost",
              size: "small",
              help: "Remove this record from the brain",
              onPress: () => brainForgetRpc(selectedRecord.id),
            }),
          ]),
        ])
      : null;
    const graphSection = ui.col({ key: "sa-brain-graph", w: "full", gap: 10, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
      ui.row({ key: "sa-brain-graph-head", w: "full", align: "center", gap: 8, wrap: true }, [
        ui.col({ gap: 0, grow: 1, shrink: true }, [
          ui.text("MEMORY GRAPH", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
          ui.text("Records grouped by space — color = space, click a node for details.", { size: 10.5, color: p.faint, wrap: true }),
        ]),
        ui.button({
          key: "sa-brain-graph-all",
          text: "All spaces",
          variant: brainSpaceFilter === "" ? "neutral" : "ghost",
          size: "small",
          help: "Show every space",
          onPress: () => {
            brainSpaceFilter = "";
            changed.Fire();
          },
        }),
      ]),
      graphSpaces.length > 0
        ? ui.row({ key: "sa-brain-graph-legend", w: "full", align: "center", gap: 6, wrap: true }, [
            ...graphSpaces.map((sp) =>
              ui.button({
                key: "sa-brain-graph-legend-" + sp.space,
                text: sp.space + " (" + sp.total + ")",
                variant: brainSpaceFilter === sp.space ? "neutral" : "ghost",
                size: "small",
                help: "Filter the graph to the " + sp.space + " space",
                onPress: () => {
                  brainSpaceFilter = brainSpaceFilter === sp.space ? "" : sp.space;
                  changed.Fire();
                },
              }),
            ),
          ])
        : null,
      allGraphRecords.length > 0
        ? ui.row({ key: "sa-brain-graph-cols", w: "full", align: "start", gap: 12, wrap: true }, graphColumns)
        : ui.text("No records yet — sync docs above and the memory graph will appear here, colored per space.", { size: 11.5, color: p.faint, wrap: true }),
      graphDetail,
    ]);

    const body = ui.col({ key: "sa-brain-body", w: "full", gap: 12, px: 14, pb: 14 }, [
      ui.col(
        {
          key: "sa-brain-drop",
          w: "full",
          gap: 8,
          pad: 18,
          radius: 14,
          align: "center",
          fill: p.surface,
          border: p.primaryLine,
          borderWidth: 1,
        },
        [
          ui.box(
            { key: "sa-brain-drop-icon", w: 46, h: 46, radius: 999, align: "center", justify: "center", fill: p.bandFill, border: p.primaryLine, borderWidth: 1 },
            [ui.icon("brain", { size: 24, color: p.primaryHi })],
          ),
          ui.text("Teach the brain from your docs", { size: 15, weight: "bold", color: p.text, align: "center" }),
          ui.text(
            "Upload any .md file from disk, pick one from this workspace below, or sync everything at once. Ingested headings become searchable memory — everything stays on this machine.",
            { size: 11.5, color: p.muted, wrap: true, align: "center", w: "full" },
          ),
          ui.row({ key: "sa-brain-actions", align: "center", gap: 8, wrap: true, justify: "center" }, [
            ui.button({
              key: "sa-brain-toggle",
              text: brainOn ? "Local brain: On" : "Local brain: Off",
              icon: "brain",
              variant: brainOn ? "neutral" : "ghost",
              size: "small",
              help: brainOn
                ? "Disable the local brain (recall + auto-sync pause; saved records are kept)"
                : "Enable the local brain (automatic recall and doc auto-sync on full/ultra)",
              onPress: () => brainToggleRpc(!brainOn),
            }),
            ui.button({
              key: "sa-brain-md-check",
              text: "Check MarkItDown setup",
              icon: "refresh",
              variant: "ghost",
              size: "small",
              help: "Verify the markitdown CLI, Python ≥3.11, PDF and Office support on this device; shows the exact install command for anything missing",
              onPress: () => markitdownHealthRpc(),
            }),
            ui.button({
              key: "sa-brain-upload",
              text: "Select a file…",
              icon: "upload",
              variant: "neutral",
              size: "small",
              help: "Open a file picker and ingest the chosen .md/.txt document into the brain",
              onPress: () => pickBrainFileRpc(),
            }),
            ui.button({
              key: "sa-brain-sync-all",
              text: "Sync all local docs",
              icon: "refresh",
              variant: "ghost",
              size: "small",
              help: "Ingest README.md, AGENTS.md and docs/**/*.md from this workspace (deduped)",
              onPress: () => syncBrainRpc(),
            }),
            ui.button({
              key: "sa-brain-memory-graph",
              text: "Memory graph 3D",
              icon: "graph",
              variant: "ghost",
              size: "small",
              help: "Open the brain memory graph (records, spaces, links) as an interactive 3D page",
              onPress: () => brainGraphExportRpc(),
            }),
          ]),
          brainExportUrl
            ? ui.text("3D graph: " + brainExportUrl, { size: 10, color: p.faint, mono: true, wrap: true, align: "center", w: "full" })
            : null,
          ...(mdHealth && mdHealth.items
            ? mdHealth.items.map((item, idx) =>
                ui.row({ key: "sa-brain-md-health-" + idx, w: "full", align: "start", gap: 8 }, [
                  ui.box({ w: 8, h: 8, radius: 4, mt: 4, shrink: true, fill: item.status === "ok" ? "#22c55e" : "#ef4444" }),
                  ui.col({ gap: 0, grow: 1, shrink: true }, [
                    ui.text(item.label + (item.status === "ok" ? " — OK" : " — MISSING"), { size: 11.5, weight: "semibold", color: p.text }),
                    ui.text(item.detail + (item.status === "ok" ? "" : "  ·  fix: " + item.fix), { size: 10, color: p.faint, mono: true, wrap: true }),
                  ]),
                ]),
              )
            : []),
          ui.row({ key: "sa-brain-quickadd", align: "center", gap: 6, wrap: true, justify: "center" }, [
            ui.text("Quick add:", { size: 11, color: p.faint }),
            docs.some((d) => d.path === "README.md") ? quickAdd("sa-brain-add-readme", "README.md", "README.md") : null,
            docs.some((d) => d.path === "AGENTS.md") ? quickAdd("sa-brain-add-agents", "AGENTS.md", "AGENTS.md") : null,
            docs.some((d) => d.path.startsWith("docs/")) ? quickAdd("sa-brain-add-docs", "docs/", "docs") : null,
          ]),
        ],
      ),
      ui.col({ key: "sa-brain-stats", w: "full", gap: 8, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
        ui.text("BRAIN STATUS", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        brain && brain.total > 0
          ? statTiles
          : ui.text(
              brain
                ? "No memories yet — upload a doc above or sync the workspace to get started."
                : "Brain is off in this preset — switch to full or ultra.",
              { size: 12, color: p.muted, wrap: true },
            ),
        spacesText ? ui.text("Spaces: " + spacesText, { size: 11, color: p.muted, wrap: true }) : null,
        ui.text(
          "Auto-recall " +
            (data.config && data.config.memory && data.config.memory.relevanceGate ? "on" : "off") +
            " · Auto-sync docs " +
            (data.config && data.config.memory && data.config.memory.autoSync ? "on" : "off") +
            (brainOn ? " · Brain on" : " · Brain OFF — toggle above to enable"),
          { size: 11, color: brainOn ? p.muted : p.danger, wrap: true },
        ),
        gate && gate.total > 0
          ? ui.text(
              "Last recall: injected " + (gate.injected || 0) + " of " + (gate.total || 0) + " record(s)" +
                (gate.gated ? " (relevance-gated)" : "") + (gate.at ? " · " + fmtAgo(gate.at) : ""),
              { size: 11, color: p.muted, wrap: true },
            )
          : null,
      ]),
      graphSection,
      ui.col({ key: "sa-brain-health", w: "full", gap: 7, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
        ui.text("HEALTH MATRIX — PLAN VS ACTUAL", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        ...healthRows.map((row, index) =>
          ui.row({ key: "sa-brain-health-" + index, w: "full", align: "center", gap: 8 }, [
            ui.box({ w: 8, h: 8, radius: 4, shrink: true, fill: toneColor[row.tone] || p.faint }),
            ui.col({ gap: 0, grow: 1, shrink: true }, [
              ui.text(row.name, { size: 11.5, weight: "semibold", color: p.text }),
              ui.text("plan: " + row.expected, { size: 10, color: p.faint, wrap: true }),
            ]),
            ui.text(row.actual, { size: 11, color: p.textSoft, tabular: true, wrap: true, align: "end" }),
          ]),
        ),
      ]),
      ui.col({ key: "sa-brain-docs", w: "full", gap: 6 }, [
        ui.text("WORKSPACE DOCS", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        ...(docs.length > 0
          ? [
              ...docs.slice(0, 16).map((doc) =>
                ui.row({ key: "sa-brain-doc-" + doc.path, w: "full", align: "center", gap: 8 }, [
                  ui.text(doc.path, { size: 11.5, color: p.textSoft, mono: true, noWrap: true, truncate: true, shrink: true, grow: 1 }),
                  ui.text(doc.size > 1024 ? Math.round(doc.size / 102.4) / 10 + " KB" : doc.size + " B", {
                    size: 10,
                    color: p.faint,
                    tabular: true,
                    noWrap: true,
                    shrink: true,
                  }),
                  doc.ingested > 0
                    ? ui.button({
                        key: "sa-brain-doc-remove-" + doc.path,
                        text: "Remove",
                        variant: "ghost",
                        size: "small",
                        help: "Remove " + doc.ingested + " ingested record(s) from " + doc.path,
                        onPress: () => brainForgetDocRpc(doc.path),
                      })
                    : ui.button({
                        key: "sa-brain-doc-add-" + doc.path,
                        text: "Add",
                        variant: "neutral",
                        size: "small",
                        help: "Ingest " + doc.path + " into the brain",
                        onPress: () => brainAddDocRpc(doc.path),
                      }),
                ]),
              ),
              ...(docs.length > 16
                ? [ui.text("+" + (docs.length - 16) + " more — use Sync all local docs", { size: 10.5, color: p.faint })]
                : []),
            ]
          : [ui.text("No markdown files found in this workspace (searches depth 3). Use Select a file… for anywhere on disk.", { size: 11.5, color: p.faint, wrap: true })]),
      ]),
      ui.col({ key: "sa-brain-spaces", w: "full", gap: 6 }, [
        ui.text("ROOMS (SPACES)", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        ...(spaces.length > 0
          ? spaces.map((sp) =>
              ui.row({ key: "sa-brain-space-" + sp.space, w: "full", align: "center", gap: 8 }, [
                ui.button({
                  key: "sa-brain-space-btn-" + sp.space,
                  text: sp.space,
                  variant: brainSpaceFilter === sp.space ? "neutral" : "ghost",
                  size: "small",
                  help: brainSpaceFilter === sp.space ? "Clear the space filter" : "Filter recent records to the " + sp.space + " space",
                  onPress: () => {
                    brainSpaceFilter = brainSpaceFilter === sp.space ? "" : sp.space;
                    changed.Fire();
                  },
                }),
                ui.text(sp.total + " record(s)" + (sp.global > 0 ? " · " + sp.global + " global" : "") + " · " + fmtAgo(sp.latest), {
                  size: 10.5,
                  color: p.faint,
                  tabular: true,
                  noWrap: true,
                  shrink: true,
                }),
              ]),
            )
          : [ui.text("No spaces yet — sync docs or save a record with the memory tool.", { size: 11.5, color: p.faint, wrap: true })]),
        brainSpaceFilter
          ? ui.text("Showing recent records from room \"" + brainSpaceFilter + "\" — click it again to clear.", { size: 10.5, color: p.primaryHi })
          : null,
      ]),
      ui.col({ key: "sa-brain-recent", w: "full", gap: 6 }, [
        ui.text("RECENT RECORDS", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        ...(recentShown.length > 0
          ? recentShown.slice(0, 8).map((record) =>
              ui.row({ key: "sa-brain-recent-" + record.id, w: "full", align: "center", gap: 8 }, [
                ui.text(record.title, { size: 11.5, color: p.textSoft, noWrap: true, truncate: true, shrink: true, grow: 1 }),
                ui.text(
                  record.source + " · " + record.space + (record.scope === "global" ? " · global" : "") + " · " + fmtAgo(record.ts),
                  { size: 10, color: p.faint, noWrap: true, shrink: true },
                ),
                ui.button({
                  key: "sa-brain-recent-remove-" + record.id,
                  text: "✕",
                  variant: "ghost",
                  size: "small",
                  help: "Remove this record from the brain",
                  onPress: () => brainForgetRpc(record.id),
                }),
              ]),
            )
          : [ui.text("No records yet — add a doc above or save with the memory tool (scope global shares across projects).", { size: 11.5, color: p.faint, wrap: true })]),
      ]),
    ]);
    return ui.frame({ key: "sa-brain", w: "full", h: "full", gap: 11, focusReturn: "sa-act-brain" }, [header, body, dialogFooter(p)]);
  }

  function buildBoard(view, p) {
    const data = status.data;
    const sessionId = routed.sessionId;

    const top = ui.row({ key: "sa-board-head", w: "full", align: "center", gap: 8 }, [
      brandMark(p),
      ui.col({ gap: 0, shrink: true }, [
        ui.text("Savings board", { size: 14.5, weight: "bold", color: p.text }),
        ui.text("SoftART Token Saver" + (data && data.version ? " · v" + data.version : ""), { size: 10.5, color: p.muted, tracking: 0.4 }),
      ]),
      ui.spacer(),
      ui.row(
        {
          key: "sa-board-refresh",
          w: 28,
          h: 28,
          radius: 8,
          align: "center",
          justify: "center",
          fill: p.surface,
          border: p.hairline,
          borderWidth: 1,
          hover: p.actionHover,
          press: p.actionPress,
          hoverGroup: true,
          role: "button",
          label: "Refresh savings board",
          help: "Refresh savings numbers from the server",
          focusable: true,
          cursor: "pointer",
          onPress: () => refreshStatusNow(sessionId),
        },
        [ui.icon("refresh", { size: 14, color: p.muted, hoverGroupColor: p.text })],
      ),
    ]);

    if (!data) {
      return ui.col({ key: "sa-board", w: "full", h: "full", gap: 12, pad: 14, scrollY: true }, [
        top,
        offlineCard(p),
        routerHint(p),
      ]);
    }

    const all = allTimeSavings(data);
    const agg = data.aggregate || {};
    const schema = data.schema || { tools: 0, savedTokens: 0 };
    const preset = activePreset();

    const hero = ui.col(
      {
        key: "sa-board-hero",
        w: "full",
        gap: 4,
        pad: 14,
        radius: 14,
        gradient: p.heroGradient,
        angle: 135,
        border: p.primaryLine,
        borderWidth: 1,
      },
      [
        ui.text("SAVED ALL TIME", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        ui.row({ align: "center", gap: 8, wrap: true }, [
          ui.text(fmtTokens(all.total), {
            size: 28,
            weight: "bold",
            color: all.total > 0 ? p.accent : p.text,
            tabular: true,
            tracking: -0.5,
          }),
          ui.text("tokens kept out of outbound requests", { size: 11.5, color: p.textSoft, wrap: true }),
        ]),
        ui.text(
          all.sessions > 0
            ? all.sessions + (all.sessions === 1 ? " session" : " sessions") + " · " + all.dispatches + " request" + (all.dispatches === 1 ? "" : "s") + " observed since server start"
            : schema.savedTokens
              ? "Schema slimming saves ~" + fmtTokens(schema.savedTokens) + " tokens on every request — pruning stats appear once sessions run here."
              : "No sessions observed since server start yet — send a message and the numbers land here.",
          { size: 11, color: p.muted, wrap: true, w: "full" },
        ),
      ],
    );

    const modeCard = ui.row(
      {
        key: "sa-board-mode",
        w: "full",
        align: "center",
        gap: 8,
        pad: 9,
        radius: 12,
        fill: p.surface,
        border: p.hairline,
        borderWidth: 1,
        wrap: true,
      },
      [
        ui.text("MODE", { size: 10.5, weight: "semibold", color: p.muted, tracking: 0.9 }),
        modeTabs(p, preset, presetBusy, choosePreset),
        ui.spacer(),
        ui.text(
          preset === "off" ? "paused" : "saving" + (data.autoPreset && data.autoPreset.enabled ? " · auto: " + (data.autoPreset.state || preset) : ""),
          { size: 11, weight: "medium", color: preset === "off" ? p.muted : p.accent, noWrap: true, truncate: true, shrink: true },
        ),
      ],
    );

    const tiles = ui.row({ key: "sa-board-tiles", w: "full", gap: 8, wrap: true }, [
      boardTile(p, "pruned", "PRUNED OUTPUTS", String(all.pruned), "~" + fmtTokens(all.pruneSaved) + " tokens from pruning"),
      boardTile(p, "optcalls", "OPTIMIZER CALLS", String(all.optCalls), "~" + fmtTokens(all.optSaved) + " tokens in-call"),
      boardTile(p, "schema", "SCHEMAS SLIMMED", String(schema.tools || 0), schema.savedTokens ? "~" + fmtTokens(schema.savedTokens) + " tokens / request" : "every request"),
      boardTile(p, "memory", "MEMORY RECORDS", String(data.memoryRecords || 0), "saved for this project"),
      boardTile(
        p,
        "diff",
        "DIFF RE-READS",
        String((agg.optimizer && agg.optimizer.diffRead) || 0),
        (data.autoPreset && data.autoPreset.enabled ? "auto: " + (data.autoPreset.state || preset) + " · " : "") + (agg.missedTokens > 5000 ? "~" + fmtTokens(agg.missedTokens) + " more prunable" : "repeat reads as diffs"),
      ),
      boardTile(
        p,
        "cache",
        "CACHE HIT",
        (() => {
          const u = sessionId && currentSession() && currentSession().usage ? currentSession().usage : null;
          const denom = u ? (u.input || 0) + (u.cacheRead || 0) : 0;
          return u && denom > 0 ? Math.round(((u.cacheRead || 0) / denom) * 100) + "%" : "—";
        })(),
        (() => {
          const u = sessionId && currentSession() && currentSession().usage ? currentSession().usage : null;
          return u && (u.cacheRead || 0) > 0 ? "~" + fmtTokens(u.cacheRead) + " tok served from cache" : "prompt-cache share, this session";
        })(),
      ),
    ]);

    const winTiles = data.windows
      ? ui.row({ key: "sa-board-windows", w: "full", gap: 8, wrap: true }, [
          boardTile(p, "win5h", "LAST 5H", fmtTokens((data.windows.h5 || {}).tokens || 0), winSub(data.windows.h5)),
          boardTile(p, "win7d", "7 DAYS", fmtTokens((data.windows.w7 || {}).tokens || 0), winSub(data.windows.w7)),
          boardTile(p, "win30d", "30 DAYS", fmtTokens((data.windows.m30 || {}).tokens || 0), winSub(data.windows.m30)),
        ])
      : null;

    // Local brain (cross-session, on-disk only)
    const brainOn = Boolean(data.features && data.features.brain);
    const brainData = data.brain || null;
    const brainSpaces =
      brainData && brainData.spaces
        ? Object.keys(brainData.spaces)
            .slice(0, 6)
            .map((s) => s + " " + brainData.spaces[s])
            .join(" · ")
        : "";
    const brainSection = brainOn
      ? ui.col({ key: "sa-board-brain", w: "full", gap: 6, pad: 12, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 }, [
          ui.text(
            brainData
              ? brainData.total + " record(s) · " + brainData.project + " project · " + brainData.global + " global · " + brainData.links + " link(s)"
              : "Empty — sync local docs from Settings to ingest README/AGENTS/docs.",
            { size: 12.5, weight: "semibold", color: p.text, tabular: true, wrap: true },
          ),
          brainSpaces ? ui.text("Spaces: " + brainSpaces, { size: 11, color: p.muted, wrap: true }) : null,
          ui.text("Cross-session local recall with linked expansion — 100% on disk, no cloud or API key.", { size: 11, color: p.faint, wrap: true }),
        ])
      : null;

    // By layer
    const optimizer = agg.optimizer || {};
    const layerBars = [];
    let maxLayer = 0;
    for (const layer of LAYER_META) maxLayer = Math.max(maxLayer, Number(optimizer[layer.id]) || 0);
    for (const layer of LAYER_META) {
      const count = Number(optimizer[layer.id]) || 0;
      if (count <= 0) continue;
      layerBars.push(barRow(p, "sa-board-layer-" + layer.id, layer.label, count + "×", maxLayer > 0 ? (count / maxLayer) * 100 : 0, p.barGradient));
    }
    const layerSection =
      layerBars.length > 0
        ? ui.col({ key: "sa-board-layers", w: "full", gap: 9 }, layerBars)
        : hintCard(p, "No optimizer calls yet. Read, edit, shell, code_nav and memory calls fill this in as the agent works.");

    // By strategy
    const byReason = agg.byReason || {};
    const byReasonTokens = agg.byReasonTokens || {};
    let maxReason = 0;
    for (const r of REASON_META) maxReason = Math.max(maxReason, Number(byReasonTokens[r.id]) || 0);
    const reasonBars = [];
    for (const r of REASON_META) {
      const count = Number(byReason[r.id]) || 0;
      const tok = Number(byReasonTokens[r.id]) || 0;
      if (count <= 0) continue;
      reasonBars.push(
        barRow(p, "sa-board-reason-" + r.id, r.label, count + "× · ~" + fmtTokens(tok) + " tok", maxReason > 0 ? (tok / maxReason) * 100 : 25, r.colors),
      );
    }
    const reasonSection =
      reasonBars.length > 0
        ? ui.col({ key: "sa-board-reasons", w: "full", gap: 9 }, reasonBars)
        : hintCard(p, "No outbound outputs have been pruned yet. Dedupe, superseded reads, error purge and the budget trim land here.");

    // Live activity feed: what each feature just did, newest first
    const activity = Array.isArray(data.activity) ? data.activity : [];
    const activityRows = activity.map((entry, index) =>
      ui.row({ key: "sa-activity-" + index + "-" + (entry.at || 0), w: "full", align: "start", gap: 8 }, [
        ui.box({ w: 6, h: 6, radius: 3, mt: 5, fill: p.accent, shrink: true }),
        ui.col({ gap: 0, grow: 1, shrink: true }, [
          ui.row({ align: "center", gap: 6, wrap: true }, [
            ui.text(entry.title || entry.kind || "activity", { size: 11.5, weight: "semibold", color: p.text }),
            entry.detail
              ? ui.text(entry.detail, { size: 11, color: p.muted, mono: entry.kind === "diffRead" || entry.kind === "shell", wrap: true })
              : null,
          ]),
          ui.text(fmtAgo(entry.at), { size: 10, color: p.faint }),
        ]),
        entry.savedTokens > 0
          ? ui.text("~" + fmtTokens(entry.savedTokens) + " tok", { size: 11, weight: "bold", color: p.accent, tabular: true, noWrap: true })
          : null,
      ]),
    );
    const activitySection =
      activityRows.length > 0
        ? ui.col(
            { key: "sa-board-activity", w: "full", gap: 9, pad: 11, radius: 12, fill: p.surface, border: p.hairline, borderWidth: 1 },
            activityRows,
          )
        : hintCard(
            p,
            "Nothing recorded yet. After your next message, watch diff re-reads, prunes, memory-gate decisions, auto-preset switches, exclude-rule hits and cache dedupes appear here live.",
          );

    // Recent sessions
    const recent = Array.isArray(data.recent) ? data.recent : [];
    const recentSection =
      recent.length > 0
        ? ui.col({ key: "sa-board-recent", w: "full", gap: 7 }, recent.map((entry) => sessionRow(p, entry, sessionId && entry.sessionID === sessionId)))
        : hintCard(p, "No sessions tracked yet. Send a message and the board starts filling in.");

    return ui.col({ key: "sa-board", w: "full", h: "full", gap: 12, pad: 14, scrollY: true }, [
      top,
      hero,
      modeCard,
      tiles,
      winTiles ? sectionTitle(p, "TOKEN USAGE", null) : null,
      winTiles,
      sectionTitle(p, "BY LAYER", null),
      layerSection,
      brainOn ? sectionTitle(p, "LOCAL BRAIN", ui.text("cross-session · on-disk only", { size: 10.5, color: p.faint })) : null,
      brainSection,
      sectionTitle(p, "BY STRATEGY", null),
      reasonSection,
      sectionTitle(p, "LIVE ACTIVITY", ui.text("what Token Saver is doing right now", { size: 10.5, color: p.faint })),
      activitySection,
      sectionTitle(p, "RECENT SESSIONS", ui.text(fmtAgo(status.fetchedAt), { size: 10.5, color: p.faint })),
      recentSection,
      ui.text("Only outbound requests are rewritten. Stored history, tool-result pairing and native compaction stay intact.", {
        size: 10.5,
        color: p.faint,
        wrap: true,
        }),
      ui.box({ key: "sa-board-end", h: 6, w: "full" }),
    ]);
  }

  function winSub(w) {
    if (!w || !(w.steps > 0)) return "no data yet";
    return w.steps + (w.steps === 1 ? " step" : " steps") + (w.cost > 0 ? " · " + fmtCost(w.cost) : "");
  }

  function routerHint(p) {
    return hintCard(p, "The savings board talks to the SoftART Token Saver server plugin through RPC. Once it answers, totals, layers and recent sessions appear here.");
  }

  // -------------------------------------------------------------------------
  // Registrations

  ctx.AddSlot({
    id: "band",
    at: "composer.before",
    order: 50,
    render: (view, props) => {
      const p = paletteFor(view);
      prepare(props.sessionId || "", props.directory || "", props.server, Boolean(props.draft));
      const version = bandVersion(view);
      return view.Memo("softart-token-saver-band", version, () => buildBand(view, p));
    },
  });

  ctx.AddDialog({
    id: "review",
    title: "Token Saver review",
    size: "medium",
    render: (view) => {
      const p = paletteFor(view);
      const version = [
        view && view.dark === false ? "l" : "d",
        "review-6",
        status.version,
        status.error || "",
        routed.key,
        presetBusy || "",
        windowsVersion(status.data),
        routed.sessionId ? Math.floor(agentMsFor(routed.sessionId) / 1000) : 0,
      ].join("|");
      return view.Memo("softart-token-saver-review", version, () => buildReview(view, p));
    },
  });

  ctx.AddDialog({
    id: "audit",
    title: "Token Saver audit",
    size: "medium",
    render: (view) => {
      const p = paletteFor(view);
      const version = [
        view && view.dark === false ? "l" : "d",
        "audit-6",
        status.version,
        status.error || "",
        routed.key,
        presetBusy || "",
      ].join("|");
      return view.Memo("softart-token-saver-audit", version, () => buildAudit(view, p));
    },
  });


  ctx.AddDialog({
    id: "brain",
    title: "Local Brain",
    size: "medium",
    render: (view) => {
      const p = paletteFor(view);
      const brainNow = status.data && status.data.brain ? status.data.brain : null;
      const version = [
        view && view.dark === false ? "l" : "d",
        "brain-11",
        mdHealth ? mdHealth.checkedAt || 0 : 0,
        brainSelectedId,
        brainExportUrl,
        brainSpaceFilter,
        status.version,
        brainNow ? brainNow.total + ":" + brainNow.links : 0,
        routed.key,
      ].join("|");
      return view.Memo("softart-token-saver-brain", version, () => buildBrain(view, p));
    },
  });

  ctx.AddPanel({
    id: "board",
    title: "Token Saver",
    description: "Savings board — tokens saved by layers, strategies and session",
    icon: "softart",
    order: 40,
    render: (view, props) => {
      const p = paletteFor(view);
      prepare(props.sessionId || "", props.directory || "", routed.server || undefined, false);
      const version = boardVersion(view);
      return view.Memo("softart-token-saver-board", version, () => buildBoard(view, p));
    },
    onFocus: (props) => {
      if (props && props.sessionId) refreshStatusNow(props.sessionId);
    },
  });


  function buildSettings(view, p) {
    const data = status.data;
    const preset = activePreset();
    const rows = [];
    rows.push(
      ui.col({ key: "sa-set-mode", w: "full", gap: 8 }, [
        ui.text("Mode", { size: 12, weight: "semibold", color: p.text }),
        ui.text("off passes every request through untouched · lite dedupes and slims · full turns on every layer · ultra trims hardest. The choice is saved and applies to every workspace.", {
          size: 11.5,
          color: p.muted,
          wrap: true,
          }),
        modeTabs(p, preset, presetBusy, choosePreset),
      ]),
    );
    if (data && data.windows) {
      rows.push(
        ui.col({ key: "sa-set-windows", w: "full", gap: 6, mt: 6 }, [
          ui.text("Token usage", { size: 12, weight: "semibold", color: p.text }),
          windowLine(p, data, "h5", "LAST 5H"),
          windowLine(p, data, "w7", "7 DAYS"),
          windowLine(p, data, "m30", "30 DAYS"),
        ]),
      );
    }
    if (data) {
      const agg = data.aggregate || {};
      rows.push(
        ui.col({ key: "sa-set-stats", w: "full", gap: 6, mt: 6 }, [
          ui.text("Since server start", { size: 12, weight: "semibold", color: p.text }),
          ui.text(
            "~" + fmtTokens(allTimeSavings(data).total) + " tokens kept out of outbound requests · " + (agg.prunedOutputs || 0) + " outputs pruned · " + (agg.optimizerCalls || 0) + " in-call trims",
            { size: 11.5, color: p.muted, wrap: true },
          ),
          data.memoryRecords ? ui.text("Project memory: " + data.memoryRecords + " record(s) in this workspace.", { size: 11.5, color: p.muted }) : null,
        ]),
      );

      rows.push(
        ui.col({ key: "sa-set-brain", w: "full", gap: 6, mt: 6 }, [
          ui.text("Local brain", { size: 12, weight: "semibold", color: p.text }),
          ui.text(
            "HeyBrain-style shared memory, fully local: project + global stores with spaces and links, recalled across sessions by relevance only." +
              (data.brain
                ? " Currently: " + data.brain.total + " record(s) (" + data.brain.global + " global) · " + data.brain.links + " link(s)."
                : ""),
            { size: 11.5, color: p.muted, wrap: true },
          ),
          ui.button({
            key: "sa-set-brain-sync",
            text: "Sync local docs into brain",
            icon: "refresh",
            variant: "ghost",
            size: "small",
            help: "Ingest README.md, AGENTS.md and docs/**/*.md from this workspace into the project brain (deduped by file + heading)",
            onPress: () => syncBrainRpc(),
          }),
        ]),
      );

      const autoOn = Boolean(data.autoPreset && data.autoPreset.enabled);
      rows.push(
        ui.col({ key: "sa-set-auto", w: "full", gap: 6, mt: 6 }, [
          ui.text("Auto-preset", { size: 12, weight: "semibold", color: p.text }),
          ui.text(
            "Steps the mode up with context pressure (lite · full · ultra) and back down when the transcript shrinks. Manual picks in the band switch it off until re-enabled here." +
              (autoOn ? " Currently: " + ((data.autoPreset && data.autoPreset.state) || preset) + " · " + ((data.autoPreset && data.autoPreset.switches) || 0) + " switch(es) this server." : ""),
            { size: 11.5, color: p.muted, wrap: true },
          ),
          ui.button({
            key: "sa-set-auto-toggle",
            text: autoOn ? "Auto-preset: on" : "Auto-preset: off",
            variant: autoOn ? "neutral" : "ghost",
            size: "small",
            help: autoOn ? "Disable context-aware auto-preset" : "Enable context-aware auto-preset",
            onPress: () => setAutoPresetRpc(!autoOn),
          }),
        ]),
      );

      const guardrail = Number(data.guardrailMonthlyUsd) || 0;
      const guardrailOptions = [0, 10, 25, 50, 100, 250];
      const spent30 = data.windows && data.windows.m30 ? Number(data.windows.m30.cost) || 0 : 0;
      rows.push(
        ui.col({ key: "sa-set-guardrail", w: "full", gap: 6, mt: 6 }, [
          ui.text("Spend guardrail (30 days)", { size: 12, weight: "semibold", color: p.text }),
          ui.text(
            "Toast once when 30-day spend crosses the limit. Currently $" + spent30.toFixed(2) + " spent" +
              (guardrail > 0 ? " · limit $" + guardrail : " · no limit set") +
              ".",
            { size: 11.5, color: p.muted, wrap: true },
          ),
          ui.button({
            key: "sa-set-guardrail-cycle",
            text: guardrail > 0 ? "Guardrail: $" + guardrail + " — tap to change" : "Guardrail: off — tap to set $10",
            variant: guardrail > 0 ? "neutral" : "ghost",
            size: "small",
            help: "Cycle the 30-day spend guardrail: off, $10, $25, $50, $100, $250",
            onPress: () => {
              const idx = guardrailOptions.indexOf(guardrail);
              setGuardrailRpc(guardrailOptions[(idx + 1) % guardrailOptions.length]);
            },
          }),
        ]),
      );

      const excluded = Array.isArray(data.excludedPaths) ? data.excludedPaths : [];
      const commonExcludes = ["*.log", "node_modules/**", "**/*.lock", "dist/**"].filter((pattern) => excluded.indexOf(pattern) < 0);
      const excludeRows = excluded.map((pattern, index) =>
        ui.row({ key: "sa-exclude-" + index, w: "full", align: "center", gap: 8 }, [
          ui.text(pattern, { size: 11.5, color: p.textSoft, mono: true, noWrap: true, truncate: true, shrink: true, grow: 1 }),
          ui.button({
            key: "sa-exclude-remove-" + index,
            text: "Remove",
            variant: "ghost",
            size: "small",
            help: "Stop pruning hardest for " + pattern,
            onPress: () => setExcludedPathsRpc(excluded.filter((item) => item !== pattern)),
          }),
        ]),
      );
      rows.push(
        ui.col({ key: "sa-set-exclude", w: "full", gap: 6, mt: 6 }, [
          ui.text("Exclude rules — prune hardest", { size: 12, weight: "semibold", color: p.text }),
          ui.text("Tool outputs under these paths/globs are pruned first, at any age. Saved for every workspace.", {
            size: 11.5,
            color: p.muted,
            wrap: true,
          }),
          ...(excludeRows.length ? excludeRows : [ui.text("No exclude rules yet.", { size: 11.5, color: p.faint })]),
          ui.row(
            { key: "sa-exclude-add", w: "full", align: "center", gap: 6, wrap: true },
            commonExcludes.map((pattern) =>
              ui.button({
                key: "sa-exclude-add-" + pattern,
                text: "+ " + pattern,
                variant: "ghost",
                size: "small",
                help: "Add exclude rule " + pattern,
                onPress: () => setExcludedPathsRpc(excluded.concat([pattern])),
              }),
            ),
          ),
        ]),
      );
    } else if (status.error) {
      rows.push(offlineCard(p));
    }
    rows.push(
      ui.row({ key: "sa-set-actions", w: "full", align: "center", gap: 8, mt: 10 }, [
        ui.button({
          key: "sa-set-copy",
          text: "Copy report",
          icon: "copy",
          variant: "neutral",
          size: "small",
          help: "Copy a plain-text Token Saver report to the clipboard",
          onPress: () => copyReport(),
        }),
        ui.button({
          key: "sa-set-board",
          text: "Open savings board",
          icon: "window-analytics",
          variant: "ghost",
          size: "small",
          help: "Open the Savings board side panel in the current session",
          onPress: () => openBoard(),
        }),
        ui.button({
          key: "sa-set-audit",
          text: "Audit layers",
          icon: "shield",
          variant: "ghost",
          size: "small",
          help: "Audit which layers are active in the current mode, with their limits",
          onPress: () => Dialog.Open("audit"),
        }),
      ]),
    );
    rows.push(
      ui.text("SoftART Token Saver v" + PLUGIN_VERSION + " — only outbound requests are modified; stored history and tool pairing stay intact. Full layer list: use Audit layers on this page.", {
        size: 10.5,
        color: p.faint,
        wrap: true,
        mt: 8,
      }),
    );
    return ui.col({ key: "sa-settings", w: "full", gap: 12, pad: 16 }, rows);
  }

  ctx.AddSettingsPage({
    id: "token-saver",
    title: "SoftART Token Saver",
    description: "Token-saving mode, usage windows and savings for every workspace.",
    icon: "softart",
    render: (view) => {
      const p = paletteFor(view);
      if (!status.inflight && Date.now() - status.fetchedAt > 30000) refreshStatusNow(routed.sessionId || "");
      const version = [
        view && view.dark === false ? "l" : "d",
        "settings-1",
        status.version,
        status.error || "",
        presetBusy || "",
        windowsVersion(status.data),
        status.data && status.data.autoPreset ? (status.data.autoPreset.enabled ? "auto:" + status.data.autoPreset.state + ":" + (status.data.autoPreset.switches || 0) : "automanual") : "x",
        status.data && Array.isArray(status.data.excludedPaths) ? status.data.excludedPaths.join(",") : "x",
        status.data ? status.data.guardrailMonthlyUsd || 0 : 0,
        status.data && status.data.windows && status.data.windows.m30 ? status.data.windows.m30.cost || 0 : 0,
      ].join("|");
      return view.Memo("softart-token-saver-settings", version, () => buildSettings(view, p));
    },
  });

  ctx.AddSetting({
    id: "token-saver-open",
    title: "SoftART Token Saver",
    description: "Mode, usage windows (5h / 7d / 30d) and savings.",
    keywords: "token saver pruning context compact tokens usage softart",
    render: (view) =>
      ui.button({
        key: "sa-setting-open",
        text: "Open",
        variant: "neutral",
        size: "small",
        help: "Open the SoftART Token Saver settings page",
        onPress: () => Layout.OpenSettings("token-saver"),
      }),
  });

  ctx.AddCommand({
    id: "cycle-mode",
    title: "SoftART Token Saver: Cycle mode",
    description: "Cycle the token-saving mode off → lite → full → ultra",
    keywords: "token saver pruning compact context mode preset softart",
    group: "SoftART",
    slash: { name: "token-saver" },
    run: async () => {
      if (presetBusy) return;
      const order = ["off", "lite", "full", "ultra"];
      const cur = activePreset();
      const index = Math.max(0, order.indexOf(cur));
      const next = order[(index + 1) % order.length];
      await choosePreset(next);
      if (activePreset() === next || (status.data && status.data.preset === next)) {
        Toast.Info("SoftART Token Saver", "Mode: " + next);
      }
    },
  });

  ctx.AddCommand({
    id: "open-board",
    title: "SoftART Token Saver: Open savings board",
    description: "Open the Token Saver savings board beside the session",
    keywords: "token saver board savings stats panel softart",
    group: "SoftART",
    run: () => {
      openBoard();
    },
  });

  ctx.Disposing.Connect(() => {
    disposed = true;
    if (refreshDelay) {
      try {
        task.cancel(refreshDelay);
      } catch (err) {
        // Already fired.
      }
      refreshDelay = null;
    }
  });
});
