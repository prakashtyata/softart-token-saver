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
const PLUGIN_VERSION = "2.0.0";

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
  { id: "editCompact", label: "Compact edit results" },
  { id: "editRange", label: "Edit line ranges" },
  { id: "shellRewrite", label: "Shell rewrites" },
  { id: "shellCompact", label: "Shell compaction" },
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
    // The icon's square box (84pt) would inflate the header row; the glyph
    // itself is ~24pt tall, so constrain + clip to the glyph band.
    return ui.row({ key: "sa-logo-wrap", h: 26, align: "center", justify: "center", clip: true, shrink: true }, [
      ui.icon("softart", { key: "sa-logo", size: 84, color: p.primaryHi, shrink: true, label: "SoftART logo" }),
    ]);
  }

  function brandLockup(p, compact) {
    if (compact) return brandMark(p);
    return ui.row({ key: "sa-brand", align: "center", gap: 7, shrink: true }, [
      brandMark(p),
      ui.text("Token Saver", { size: 11.5, weight: "medium", color: p.primaryHi, tracking: 0.2, noWrap: true }),
    ]);
  }

  function modeTabs(p, active, busy, onPick) {
    const pills = MODES.map((m) => {
      const on = m.id === active;
      const props = {
        key: "sa-mode-" + m.id,
        px: 11,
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
          size: 12,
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
        gap: 2,
        pad: 3,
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
      px: o.label ? 10 : 7,
      py: 5,
      radius: 9,
      align: "center",
      justify: "center",
      gap: 5,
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
    if (o.icon) kids.push(ui.icon(o.icon, { size: 13, color: ink, hoverGroupColor: hoverInk }));
    if (o.label) {
      kids.push(
        ui.text(o.label, {
          size: 12,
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

  function bandVersion(view) {
    const s = currentSession();
    const u = s && s.usage ? s.usage : null;
    const data = status.data;
    const savedTotal = data ? (routed.sessionId ? sessionSavings(data).total : allTimeSavings(data).total) : -1;
    return [
      view && view.dark === false ? "l" : "d",
      "band-3",
      status.version,
      status.key,
      status.error || "",
      presetBusy || "",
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

    // Sub lines
    let costSub;
    if (!session) costSub = "no active session";
    else if (cost <= 0) costSub = "no spend yet";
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
        gap: narrow ? 6 : 10,
        px: narrow ? 10 : 14,
        pt: 9,
        pb: 8,
      },
      [
        brandLockup(p, narrow),
        modeTabs(p, preset, presetBusy, choosePreset),
        ui.spacer(),
        ui.row({ key: "sa-actions", align: "center", gap: 2, shrink: true }, [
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
            key: "audit",
            icon: "shield",
            label: narrow ? "" : "Audit",
            helpLabel: "Audit layers",
            help: "Audit which layers are active in the current mode, with their limits.",
            onPress: () => Dialog.Open("audit"),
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

    const windowsRow = data && data.windows
      ? ui.row({ key: "sa-band-windows", w: "full", align: "center", wrap: true, gap: narrow ? 10 : 18, px: narrow ? 10 : 14, pt: 2, pb: 9 }, [
          windowLine(p, data, "h5", "LAST 5H"),
          ui.box({ key: "sa-win-d1", w: 1, h: 14, fill: p.hairline }),
          windowLine(p, data, "w7", "7 DAYS"),
          ui.box({ key: "sa-win-d2", w: 1, h: 14, fill: p.hairline }),
          windowLine(p, data, "m30", "30 DAYS"),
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
        metrics,
        windowsRow,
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
      return ui.frame({ w: "full", gap: 12, focusReturn: "sa-band-review" }, [header, offlineCard(p), dialogFooter(p)]);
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
          "~" + fmtInt(cur.pruneSaved) + " from outbound pruning · ~" + fmtInt(cur.optSaved) + " from in-call compactors · ~" + fmtInt(cur.schema) + " from slimmed tool schemas",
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
      chips.push(chip(p, "sa-layer-" + layer.id, layer.label, count > 0 ? count + "×" : "unused", count > 0));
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

    const summaryText =
      cur.total > 0
        ? cur.pruned + " output" + (cur.pruned === 1 ? "" : "s") + " pruned and " + optCalls + " optimizer call" + (optCalls === 1 ? "" : "s") + " recorded " + scope + "."
        : "No outbound tokens have been saved " + scope + " yet. The first savings appear after a session has tool output to trim.";

    const body = ui.col({ key: "sa-review-body", w: "full", grow: 1, gap: 11, scrollY: true }, [
      hero,
      ui.text(summaryText, { size: 12, color: p.textSoft, wrap: true, w: "full" }),
      sectionTitle(p, "WHERE THE SAVINGS CAME FROM", null),
      reasonsSection,
      sectionTitle(p, "OPTIMIZER LAYERS", ui.text("mode: " + activePreset(), { size: 10.5, color: p.primaryHi, weight: "semibold", noWrap: true, shrink: true })),
      layerSection,
      lastCard,
      ...winSection,
      ...pulseSection,
      ui.box({ key: "sa-review-end", h: 4, w: "full" }),
    ]);
    return ui.frame({ key: "sa-review", w: "full", gap: 11, focusReturn: "sa-band-review" }, [header, body, dialogFooter(p)]);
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
    return tips.slice(0, 4);
  }

  function buildAudit(view, p) {
    const data = status.data;
    const header = ui.dialogHeader({
      title: "Token Saver audit",
      description: "Which layers are active right now, with the limits they use.",
    });
    if (!data) {
      return ui.frame({ w: "full", gap: 12, focusReturn: "sa-band-audit" }, [header, offlineCard(p), dialogFooter(p)]);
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
      layerRow(p, Boolean(f.compactEdits), "Compact edit results", f.compactEdits ? "on" : "off"),
      layerRow(p, Boolean(f.editLineRanges), "Edit line-range expansion", f.editLineRanges ? "on" : "off"),
      layerRow(p, Boolean(f.shellRewrite), "Shell command rewrites", f.shellRewrite ? "safe rules only" : "off"),
      layerRow(
        p,
        Boolean(f.shellCompact),
        "Shell output compaction",
        f.shellCompact ? (shell.maxLines || 0) + " lines / " + fmtTokens(shell.maxChars) + " chars" : "off",
      ),
      layerRow(p, Boolean(f.nav), "Code navigation tool (code_nav)", f.nav ? "on" : "off"),
      layerRow(p, Boolean(f.memory), "Project memory tool (memory)", f.memory ? (data.memoryRecords || 0) + " record(s)" : "off"),
      layerRow(p, Boolean(f.memory && mem.injectDigest), "Memory digest in system prompt", f.memory && mem.injectDigest ? "up to " + (mem.maxDigestItems || 0) + " item(s)" : "off"),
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

    const body = ui.col({ key: "sa-audit-body", w: "full", grow: 1, gap: 11, scrollY: true }, [
      modeCard,
      sectionTitle(p, "LAYERS IN THIS MODE", null),
      layerCard,
      sectionTitle(p, "PROJECT SIGNALS", null),
      signals,
      tips.length ? sectionTitle(p, "SUGGESTIONS", null) : null,
      tips.length ? ui.col({ key: "sa-tips", w: "full", gap: 6 }, tipRows) : null,
      ui.box({ key: "sa-audit-end", h: 4, w: "full" }),
    ]);
    return ui.frame({ key: "sa-audit", w: "full", gap: 11, focusReturn: "sa-band-audit" }, [header, body, dialogFooter(p)]);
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
    ].join("|");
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
        ui.text(preset === "off" ? "paused" : "saving", { size: 11, weight: "medium", color: preset === "off" ? p.muted : p.accent, noWrap: true, truncate: true, shrink: true }),
      ],
    );

    const tiles = ui.row({ key: "sa-board-tiles", w: "full", gap: 8, wrap: true }, [
      boardTile(p, "pruned", "PRUNED OUTPUTS", String(all.pruned), "~" + fmtTokens(all.pruneSaved) + " tokens from pruning"),
      boardTile(p, "optcalls", "OPTIMIZER CALLS", String(all.optCalls), "~" + fmtTokens(all.optSaved) + " tokens in-call"),
      boardTile(p, "schema", "SCHEMAS SLIMMED", String(schema.tools || 0), schema.savedTokens ? "~" + fmtTokens(schema.savedTokens) + " tokens / request" : "every request"),
      boardTile(p, "memory", "MEMORY RECORDS", String(data.memoryRecords || 0), "saved for this project"),
    ]);

    const winTiles = data.windows
      ? ui.row({ key: "sa-board-windows", w: "full", gap: 8, wrap: true }, [
          boardTile(p, "win5h", "LAST 5H", fmtTokens((data.windows.h5 || {}).tokens || 0), winSub(data.windows.h5)),
          boardTile(p, "win7d", "7 DAYS", fmtTokens((data.windows.w7 || {}).tokens || 0), winSub(data.windows.w7)),
          boardTile(p, "win30d", "30 DAYS", fmtTokens((data.windows.m30 || {}).tokens || 0), winSub(data.windows.m30)),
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
      sectionTitle(p, "BY STRATEGY", null),
      reasonSection,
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
        "review-3",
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
        "audit-3",
        status.version,
        status.error || "",
        routed.key,
        presetBusy || "",
      ].join("|");
      return view.Memo("softart-token-saver-audit", version, () => buildAudit(view, p));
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
      ]),
    );
    rows.push(
      ui.text("SoftART Token Saver v" + PLUGIN_VERSION + " — only outbound requests are modified; stored history and tool pairing stay intact. Full layer list: open Audit from the band above the composer.", {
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
