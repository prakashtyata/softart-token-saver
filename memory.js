// Persistent project memory with progressive disclosure (index -> search ->
// get), inspired by Token Savior's SQLite + observation memory, reduced to a
// dependency-free JSONL store per project. No OpenCode imports here.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const MEMORY_KINDS = Object.freeze(["decision", "pattern", "bug", "command", "fact", "note"]);
const MAX_RECORDS = 500;
const MAX_TEXT = 4000;
const MAX_TITLE = 160;

function normalizeSpace(space) {
  const value = String(space ?? "workspace").trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32);
  return value || "workspace";
}

function normalizeLinks(links) {
  const list = Array.isArray(links) ? links : typeof links === "string" ? links.split(/[,\s]+/) : [];
  const out = [];
  for (const link of list) {
    const next = String(link).trim().slice(0, 64);
    if (next && !out.includes(next)) out.push(next);
    if (out.length >= 16) break;
  }
  return out;
}

function normalizeScope(scope) {
  return scope === "global" ? "global" : "project";
}

function normalizeSource(source) {
  const value = String(source ?? "memory").trim().toLowerCase().slice(0, 32);
  return value || "memory";
}

/** Shared global brain file (all projects), under <dataDir>/memory. */
export function brainStorePath(dataDir) {
  return join(dataDir, "memory", "global.jsonl");
}

/** One JSONL file per project directory, under <dataDir>/memory. */
export function memoryStorePath(dataDir, root) {
  const abs = resolve(root);
  const hash = createHash("sha256").update(abs.toLowerCase()).digest("hex").slice(0, 12);
  const leaf = abs.split(/[\\/]/).filter(Boolean).pop() || "project";
  const slug = leaf.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 28).toLowerCase() || "project";
  return join(dataDir, "memory", `${slug}-${hash}.jsonl`);
}

function normalizeKind(kind) {
  const value = String(kind ?? "note").toLowerCase().trim();
  return MEMORY_KINDS.includes(value) ? value : "note";
}

function normalizeTags(tags) {
  const list = Array.isArray(tags)
    ? tags
    : typeof tags === "string"
      ? tags.split(/[,\s]+/)
      : [];
  const out = [];
  for (const tag of list) {
    const next = String(tag).trim().toLowerCase().replace(/^#/, "").slice(0, 32);
    if (next && !out.includes(next)) out.push(next);
    if (out.length >= 8) break;
  }
  return out;
}

function normalizeFiles(files) {
  const list = Array.isArray(files) ? files : typeof files === "string" ? [files] : [];
  return list
    .map((file) => String(file).trim().replace(/\\/g, "/").slice(0, 200))
    .filter(Boolean)
    .slice(0, 8);
}

function textOf(value) {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/** Read all valid memory records for a project (never throws). */
export function loadMemory(file, root) {
  if (!existsSync(file)) return [];
  let raw;
  try {
    raw = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (
        record &&
        typeof record.id === "string" &&
        typeof record.title === "string" &&
        typeof record.text === "string" &&
        typeof record.ts === "number"
      ) {
        records.push({
          id: record.id,
          ts: record.ts,
          kind: normalizeKind(record.kind),
          title: record.title,
          text: record.text,
          tags: Array.isArray(record.tags) ? record.tags : [],
          files: Array.isArray(record.files) ? record.files : [],
          space: normalizeSpace(record.space),
          links: normalizeLinks(record.links),
          scope: normalizeScope(record.scope),
          source: normalizeSource(record.source),
          ...(typeof record.root === "string" ? { root: record.root } : {}),
        });
      }
    } catch {
      // Skip corrupt lines.
    }
  }
  return records;
}

function saveMemory(file, records) {
  const dir = dirname(file);
  mkdirSync(dir, { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  const body = records.map((record) => JSON.stringify(record)).join("\n");
  writeFileSync(tmp, body ? `${body}\n` : "", "utf8");
  renameSync(tmp, file);
}

function newId(now, existing) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = `m${now.toString(36)}${randomBytes(2).toString("hex")}`;
    if (!existing.has(id)) return id;
  }
  return `m${now.toString(36)}${existing.size}`;
}

/**
 * Add one observation. Identical title+text updates the existing record in
 * place instead of duplicating it. Returns the stored record.
 */
export function addMemory(file, root, input = {}, now = Date.now()) {
  const title = textOf(input.title).replace(/\s+/g, " ").trim().slice(0, MAX_TITLE);
  const text = textOf(input.text).trim().slice(0, MAX_TEXT);
  if (!title) throw new Error("memory add requires a non-empty title");
  if (!text) throw new Error("memory add requires non-empty text");
  const records = loadMemory(file, root);
  const kind = normalizeKind(input.kind);
  const tags = normalizeTags(input.tags);
  const files = normalizeFiles(input.files);
  const duplicate = records.find((record) => record.title === title && record.text === text);
  if (duplicate) {
    duplicate.ts = now;
    duplicate.kind = kind;
    duplicate.tags = tags;
    duplicate.files = files;
    duplicate.space = normalizeSpace(input.space ?? duplicate.space);
    duplicate.links = normalizeLinks(input.links ?? duplicate.links);
    duplicate.scope = normalizeScope(input.scope ?? duplicate.scope);
    duplicate.source = normalizeSource(input.source ?? duplicate.source);
    saveMemory(file, records);
    return duplicate;
  }
  const existing = new Set(records.map((record) => record.id));
  const record = {
    id: newId(now, existing),
    ts: now,
    kind,
    title,
    text,
    tags,
    files,
    space: normalizeSpace(input.space),
    links: normalizeLinks(input.links),
    scope: normalizeScope(input.scope),
    source: normalizeSource(input.source),
    root: resolve(root),
  };
  records.push(record);
  while (records.length > MAX_RECORDS) records.shift();
  saveMemory(file, records);
  return record;
}

/** Delete one record by id (or unique id prefix). Returns the removed record or null. */
export function forgetMemory(file, root, id) {
  const wanted = String(id ?? "").trim();
  if (!wanted) return null;
  const records = loadMemory(file, root);
  let index = records.findIndex((record) => record.id === wanted);
  if (index === -1) {
    const matches = records.filter((record) => record.id.startsWith(wanted));
    if (matches.length === 1) index = records.indexOf(matches[0]);
  }
  if (index === -1) return null;
  const [removed] = records.splice(index, 1);
  saveMemory(file, records);
  return removed;
}

/** Remove every record for this project. Returns how many were removed. */
export function clearMemory(file, root) {
  const records = loadMemory(file, root);
  saveMemory(file, []);
  return records.length;
}

const QUERY_STOPWORDS = new Set([
  "the", "a", "an", "why", "does", "do", "is", "are", "was", "were", "what", "how", "when", "where",
  "which", "this", "that", "with", "from", "for", "and", "or", "to", "of", "in", "on", "it", "its",
  "be", "been", "can", "could", "should", "would", "you", "we", "my", "me", "us", "please", "keep",
]);

function tokenizeQuery(query) {
  return String(query ?? "")
    .toLowerCase()
    .split(/[^a-z0-9_$./-]+/)
    .filter((token) => token.length >= 2 && !QUERY_STOPWORDS.has(token))
    .slice(0, 12);
}

/** Score-and-rank records for a keyword query. */
export function searchMemory(records, query, limit = 8) {
  const words = tokenizeQuery(query);
  if (!words.length) return [];
  const scored = [];
  for (const record of records) {
    const title = record.title.toLowerCase();
    const text = record.text.toLowerCase();
    const tags = record.tags.join(" ").toLowerCase();
    const files = record.files.join(" ").toLowerCase();
    let score = 0;
    let matched = 0;
    for (const word of words) {
      let hit = 0;
      if (title.includes(word)) hit += 4;
      if (tags.includes(word)) hit += 3;
      if (files.includes(word)) hit += 2;
      if (text.includes(word)) hit += 1;
      if (hit > 0) {
        matched++;
        score += hit;
      }
    }
    if (matched === 0) continue;
    // Reward covering more of the query.
    score += matched * 2;
    scored.push({ record, score });
  }
  scored.sort((a, b) => b.score - a.score || b.record.ts - a.record.ts);
  return scored.slice(0, Math.max(1, Math.min(50, limit))).map((entry) => entry.record);
}

function oneLine(value, max) {
  const flat = String(value).replace(/\s+/g, " ").trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1)}…`;
}

function ageLabel(ts, now = Date.now()) {
  const delta = Math.max(0, now - ts);
  const minutes = Math.floor(delta / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

/** Progressive disclosure step 1: titles only. */
export function memoryIndexText(records, limit = 20, now = Date.now()) {
  if (!records.length) return "Project memory is empty. Use action=add to store a decision, pattern, bug, command, or fact.";
  const recent = [...records].sort((a, b) => b.ts - a.ts).slice(0, Math.max(1, Math.min(100, limit)));
  const lines = [`Project memory: ${records.length} record(s); showing ${recent.length} newest (use action=search or action=get id=<id>):`];
  for (const record of recent) {
    const tags = record.tags.length ? ` #${record.tags.join(" #")}` : "";
    lines.push(`${record.id} [${record.kind}] ${oneLine(record.title, 110)}${tags} (${ageLabel(record.ts, now)})`);
  }
  return lines.join("\n");
}

/** Progressive disclosure step 2: matching titles with a short snippet. */
export function memorySearchText(records, query, limit = 8, now = Date.now()) {
  const hits = searchMemory(records, query, limit);
  if (!hits.length) return `No memory record matches "${oneLine(query, 60)}". Try action=index to list recent records.`;
  const lines = [`Memory search "${oneLine(query, 60)}": ${hits.length} match(es)`];
  for (const record of hits) {
    lines.push(`${record.id} [${record.kind}] ${oneLine(record.title, 110)} — ${oneLine(record.text, 140)} (${ageLabel(record.ts, now)})`);
  }
  lines.push("Use action=get id=<id> for full text.");
  return lines.join("\n");
}

/** Progressive disclosure step 3: full record text. */
export function memoryGetText(records, id) {
  const wanted = String(id ?? "").trim();
  let record = records.find((item) => item.id === wanted);
  if (!record && wanted) {
    const matches = records.filter((item) => item.id.startsWith(wanted));
    if (matches.length === 1) record = matches[0];
    else if (matches.length > 1) return `id prefix "${wanted}" is ambiguous (${matches.length} matches); pass a longer id.`;
  }
  if (!record) return `No memory record with id "${oneLine(wanted, 40)}". Use action=index or action=search.`;
  const lines = [
    `${record.id} [${record.kind}] ${record.title}`,
    `saved ${new Date(record.ts).toISOString()}`,
  ];
  if (record.tags.length) lines.push(`tags: ${record.tags.join(", ")}`);
  if (record.files.length) lines.push(`files: ${record.files.join(", ")}`);
  lines.push(`space: ${record.space || "workspace"} · scope: ${record.scope || "project"} · source: ${record.source || "memory"}`);
  if (record.links && record.links.length) lines.push(`links: ${record.links.join(", ")}`);
  lines.push(record.text);
  return lines.join("\n");
}

/** Compact digest appended to the system prompt when memory.injectDigest is on. */
export function memoryDigest(records, maxItems = 8, maxChars = 900) {
  if (!records.length || maxItems <= 0) return "";
  const recent = [...records].sort((a, b) => b.ts - a.ts).slice(0, maxItems);
  const lines = ["[SoftART project memory] Durable notes saved for this project (use the memory tool to search/get/add):"];
  for (const record of recent) {
    const line = `- [${record.kind}] ${oneLine(record.title, 120)} (${record.id})`;
    if (lines.join("\n").length + line.length + 1 > maxChars) break;
    lines.push(line);
  }
  if (lines.length === 1) return "";
  return lines.join("\n");
}

/**
 * Relevance-gated digest: only records matching the current query text are
 * injected. With no query keywords, fall back to a short recent digest; with
 * keywords but no matches, inject nothing (the token saving).
 */
export function memoryDigestRelevant(records, query, maxItems = 8, maxChars = 900) {
  if (!records.length || maxItems <= 0) return "";
  const words = tokenizeQuery(query);
  if (!words.length) return memoryDigest(records, Math.min(3, maxItems), maxChars);
  const hits = searchMemory(records, query, maxItems);
  if (!hits.length) return "";
  const lines = ["[SoftART project memory] Notes relevant to the current task (use the memory tool to search/get/add):"];
  for (const record of hits) {
    const line = `- [${record.kind}] ${oneLine(record.title, 120)} (${record.id})`;
    if (lines.join("\n").length + line.length + 1 > maxChars) break;
    lines.push(line);
  }
  if (lines.length === 1) return "";
  return lines.join("\n");
}

/** One-record summary line for tool metadata / logs. */
export function memorySummary(record) {
  return {
    id: record.id,
    kind: record.kind,
    title: record.title,
    tags: record.tags,
    files: record.files,
    space: record.space || "workspace",
    scope: record.scope || "project",
    links: record.links || [],
    source: record.source || "memory",
    ts: record.ts,
  };
}

// ---------------------------------------------------------------------------
// Local brain: project store + shared global store, linked recall, and
// ingestion of local markdown docs. Everything stays on disk — no network.
// ---------------------------------------------------------------------------

/** Project + global brain records, deduped by id (project wins). */
export function loadBrainRecords(dataDir, root) {
  const byId = new Map();
  for (const record of loadMemory(brainStorePath(dataDir), root)) byId.set(record.id, record);
  for (const record of loadMemory(memoryStorePath(dataDir, root), root)) byId.set(record.id, record);
  return [...byId.values()];
}

/** Add to the global brain (scope "global") or the project store (default). */
export function addBrainRecord(dataDir, root, input = {}, now = Date.now()) {
  const file = normalizeScope(input.scope) === "global" ? brainStorePath(dataDir) : memoryStorePath(dataDir, root);
  return addMemory(file, root, input, now);
}

function locateBrainRecord(dataDir, root, wantedId) {
  const wanted = String(wantedId ?? "").trim();
  if (!wanted) return null;
  const files = [memoryStorePath(dataDir, root), brainStorePath(dataDir)];
  const loaded = files.map((file) => ({ file, records: loadMemory(file, root) }));
  let matches = [];
  for (const entry of loaded) {
    for (const record of entry.records) if (record.id === wanted) matches.push({ ...entry, record });
  }
  if (!matches.length) {
    for (const entry of loaded) {
      for (const record of entry.records) if (record.id.startsWith(wanted)) matches.push({ ...entry, record });
    }
  }
  return matches.length === 1 ? matches[0] : null;
}

/** Remove every doc-sourced record ingested from one workspace file. */
export function forgetBrainDoc(dataDir, root, relPath) {
  const file = memoryStorePath(dataDir, root);
  const records = loadMemory(file, root);
  const rel = String(relPath ?? "").trim().replace(/\\/g, "/");
  const kept = records.filter((record) => !(record.source === "doc" && record.files?.[0] === rel));
  const removed = records.length - kept.length;
  if (removed > 0) saveMemory(file, kept);
  return { removed, total: kept.length, path: rel };
}

/** Forget a record wherever it lives in the brain (project or global). */
export function forgetBrainRecord(dataDir, root, id) {
  const located = locateBrainRecord(dataDir, root, id);
  if (!located) return null;
  const records = located.records.filter((record) => record.id !== located.record.id);
  saveMemory(located.file, records);
  return located.record;
}

/** Link two brain records bidirectionally. Returns { a, b } records or null. */
export function linkBrainRecords(dataDir, root, idA, idB) {
  const a = locateBrainRecord(dataDir, root, idA);
  const b = locateBrainRecord(dataDir, root, idB);
  if (!a || !b || a.record.id === b.record.id) return null;
  const touched = new Set();
  for (const [located, otherId] of [[a, b.record.id], [b, a.record.id]]) {
    located.record.links = normalizeLinks([...(located.record.links || []), otherId]);
    touched.add(located.file);
  }
  for (const file of touched) {
    // Re-load per file so both writes persist even when records share a file.
    const current = loadMemory(file, root).map((record) => {
      if (record.id === a.record.id) return a.record;
      if (record.id === b.record.id) return b.record;
      return record;
    });
    saveMemory(file, current);
  }
  return { a: a.record, b: b.record };
}

/** Counts for GUI visualization: totals, spaces, and undirected links. */
export function brainStats(records) {
  const spaces = {};
  let global = 0;
  const pairs = new Set();
  for (const record of records) {
    const space = record.space || "workspace";
    spaces[space] = (spaces[space] || 0) + 1;
    if (record.scope === "global") global++;
    for (const link of record.links || []) pairs.add([record.id, link].sort().join("|"));
  }
  return { total: records.length, global, project: records.length - global, spaces, links: pairs.size };
}

/**
 * Brain recall: keyword-ranked direct hits (same-project records boosted),
 * then one hop of linked records. Returns [{ record, viaLink }].
 */
export function brainRecall(records, query, options = {}) {
  const maxItems = Math.max(1, Math.min(50, options.maxItems ?? 8));
  let direct = searchMemory(records, query, 50);
  if (options.projectRoot) {
    const rootAbs = resolve(options.projectRoot);
    const same = direct.filter((r) => r.root === rootAbs);
    const rest = direct.filter((r) => r.root !== rootAbs);
    direct = [...same, ...rest];
  }
  const out = [];
  const seen = new Set();
  for (const record of direct) {
    if (out.length >= maxItems) break;
    seen.add(record.id);
    out.push({ record, viaLink: false });
  }
  if (options.expandLinks !== false && out.length < maxItems) {
    const byId = new Map(records.map((r) => [r.id, r]));
    for (const hit of [...out]) {
      for (const linkId of hit.record.links || []) {
        if (out.length >= maxItems) break;
        const linked = byId.get(linkId);
        if (linked && !seen.has(linked.id)) {
          seen.add(linked.id);
          out.push({ record: linked, viaLink: true });
        }
      }
      if (out.length >= maxItems) break;
    }
  }
  return out;
}

/** Token-budgeted brain digest for the system prompt (relevance-gated). */
export function brainDigest(records, query, projectRoot, maxItems = 8, maxChars = 1100) {
  if (!records.length || maxItems <= 0) return "";
  const words = tokenizeQuery(query);
  if (!words.length) {
    return memoryDigest(records, Math.min(3, maxItems), maxChars).replace("[SoftART project memory]", "[SoftART local brain]");
  }
  const hits = brainRecall(records, query, { maxItems, projectRoot });
  if (!hits.length) return "";
  const lines = ["[SoftART local brain] Relevant durable memory across sessions (use the memory tool to search/get/add/sync):"];
  for (const hit of hits) {
    const record = hit.record;
    const scopeTag = record.scope === "global" ? ` [global:${record.space || "workspace"}]` : "";
    const linkTag = hit.viaLink ? " (linked)" : "";
    const line = `- [${record.kind}] ${oneLine(record.title, 120)} (${record.id})${scopeTag}${linkTag}`;
    if (lines.join("\n").length + line.length + 1 > maxChars) break;
    lines.push(line);
  }
  if (lines.length === 1) return "";
  return lines.join("\n");
}

/** Per-space rollups for the Brain popup's Rooms-style list. */
export function brainSpaces(records) {
  const bySpace = new Map();
  for (const record of records) {
    const space = record.space || "workspace";
    const entry = bySpace.get(space) ?? { space, total: 0, global: 0, latest: 0 };
    entry.total++;
    if (record.scope === "global") entry.global++;
    entry.latest = Math.max(entry.latest, record.ts || 0);
    bySpace.set(space, entry);
  }
  return [...bySpace.values()].sort((a, b) => b.latest - a.latest);
}

/**
 * Memory-graph data for the 3D visualizer: records as nodes, spaces as hub
 * nodes, links as EXTRACTED edges, shared tags/files as AMBIGUOUS edges.
 */
export function brainGraphData(records, options = {}) {
  const maxNodes = Math.max(20, Math.min(400, Math.floor(options.maxNodes ?? 220)));
  const linkBoost = (r) => (r.links?.length || 0) * 10 + (r.ts || 0) / 1e12;
  const selected = [...records].sort((a, b) => linkBoost(b) - linkBoost(a)).slice(0, maxNodes);
  const nodes = [];
  const indexOf = new Map();
  const addNode = (node) => {
    indexOf.set(node.id, nodes.length);
    nodes.push(node);
  };
  const spaceCounts = new Map();
  for (const record of selected) spaceCounts.set(record.space || "workspace", (spaceCounts.get(record.space || "workspace") || 0) + 1);
  const PALETTE = [0x60a5fa, 0x34d399, 0xf472b6, 0xfbbf24, 0xa78bfa, 0xfb7185, 0x38bdf8, 0x4ade80, 0xfca5a5, 0x93c5fd, 0xfda4af, 0x6ee7b7];
  const spaceColor = (space) => {
    let h = 0;
    for (const ch of String(space)) h = (h * 31 + ch.charCodeAt(0)) | 0;
    return PALETTE[Math.abs(h) % PALETTE.length];
  };
  const topSpaces = [...spaceCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([s]) => s);
  for (const space of topSpaces) {
    addNode({ id: `space:${space}`, label: space, path: "space", line: 0, kind: "space", space, scope: "project", source: "brain", color: 0xfde047, degree: 0 });
  }
  for (const record of selected) {
    addNode({
      id: record.id,
      label: record.title,
      path: record.files?.[0] || record.space || "workspace",
      line: 0,
      kind: record.kind === "note" ? "memory" : record.kind,
      space: record.space || "workspace",
      scope: record.scope || "project",
      source: record.source || "memory",
      color: spaceColor(record.space || "workspace"),
      degree: 0,
    });
  }
  const edges = [];
  const seenEdge = new Set();
  const pushEdge = (fromId, toId, confidence, kind) => {
    const s = indexOf.get(fromId);
    const t = indexOf.get(toId);
    if (s === undefined || t === undefined || s === t || edges.length >= 900) return;
    const key = `${Math.min(s, t)}|${Math.max(s, t)}|${kind}`;
    if (seenEdge.has(key)) return;
    seenEdge.add(key);
    edges.push({ s, t, c: confidence, k: kind });
    nodes[s].degree++;
    nodes[t].degree++;
  };
  for (const record of selected) {
    const hubId = `space:${record.space || "workspace"}`;
    if (indexOf.has(hubId)) pushEdge(hubId, record.id, "EXTRACTED", "space");
    for (const linkId of record.links || []) pushEdge(record.id, linkId, "EXTRACTED", "link");
  }
  // Co-tag / co-file relatedness (ambiguous by nature), capped per node so
  // the web stays readable instead of a dense mesh.
  const relatedDegree = new Map();
  for (let i = 0; i < selected.length; i++) {
    for (let j = i + 1; j < selected.length && edges.length < 900; j++) {
      const a = selected[i];
      const b = selected[j];
      if ((relatedDegree.get(a.id) || 0) >= 3 || (relatedDegree.get(b.id) || 0) >= 3) continue;
      const sharedTag = (a.tags || []).some((t) => (b.tags || []).includes(t));
      const sharedFile = (a.files || []).some((f) => (b.files || []).includes(f));
      if (!sharedTag && !sharedFile) continue;
      const before = edges.length;
      pushEdge(a.id, b.id, "AMBIGUOUS", "related");
      if (edges.length > before) {
        relatedDegree.set(a.id, (relatedDegree.get(a.id) || 0) + 1);
        relatedDegree.set(b.id, (relatedDegree.get(b.id) || 0) + 1);
      }
    }
  }
  const center = [...nodes].sort((a, b) => b.degree - a.degree)[0] || null;
  return {
    centerId: center ? center.id : null,
    nodes,
    edges,
    meta: {
      spaces: topSpaces.map((s) => ({ name: s, color: spaceColor(s), count: spaceCounts.get(s) || 0 })),
    },
  };
}

const DOC_SKIP_DIRS = new Set(["node_modules", ".git", "dist", "build", "vendor", "target", ".next", "coverage"]);
const SECRET_FILE_RE = /(^\.env($|\.)|secret|credential|id_rsa|private[-_]?key|\.pem$|\.key$)/i;

function collectDocFiles(rootDir) {
  const out = [];
  const seen = new Set();
  const push = (abs) => {
    const rel = abs.slice(rootDir.length).replace(/^[\\/]/, "").replace(/\\/g, "/");
    if (!rel || seen.has(rel)) return;
    seen.add(rel);
    out.push(rel);
  };
  for (const name of ["README.md", "AGENTS.md"]) {
    const abs = join(rootDir, name);
    if (existsSync(abs)) push(abs);
  }
  const walk = (dir, depth) => {
    if (depth > 3 || out.length >= 60) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!DOC_SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(abs, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !SECRET_FILE_RE.test(entry.name)) {
        push(abs);
        if (out.length >= 60) return;
      }
    }
  };
  walk(join(rootDir, "docs"), 0);
  return out;
}

function docSections(text, rel) {
  const lines = text.split(/\r?\n/);
  const sections = [];
  let title = null;
  let buf = [];
  const flush = () => {
    const body = buf.join("\n").trim();
    if (title && body.length >= 60) sections.push({ title: title.slice(0, MAX_TITLE), text: body.slice(0, 1800) });
    buf = [];
  };
  for (const line of lines) {
    const heading = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(line);
    if (heading) {
      flush();
      title = heading[1];
    } else {
      buf.push(line);
    }
  }
  flush();
  if (!sections.length && text.trim().length >= 60) {
    sections.push({ title: rel.split("/").pop().slice(0, MAX_TITLE), text: text.trim().slice(0, 1800) });
  }
  return sections;
}

function upsertDocSections(records, existingIds, absRoot, rel, sections, space, now) {
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const section of sections) {
    const found = records.find((r) => r.source === "doc" && r.files?.[0] === rel && r.title === section.title);
    if (found) {
      if (found.text !== section.text) {
        found.text = section.text;
        found.ts = now;
        found.space = space;
        updated++;
      } else {
        skipped++;
      }
    } else {
      const record = {
        id: newId(now, existingIds),
        ts: now,
        kind: "note",
        title: section.title,
        text: section.text,
        tags: [],
        files: [rel],
        space,
        links: [],
        scope: "project",
        source: "doc",
        root: absRoot,
      };
      existingIds.add(record.id);
      records.push(record);
      added++;
    }
  }
  return { added, updated, skipped };
}

function syncOneDocFile(records, existingIds, absRoot, rel, now) {
  let text;
  try {
    const stat = statSync(join(absRoot, rel));
    if (!stat.isFile() || stat.size > 120_000) return { added: 0, updated: 0, skipped: 1 };
    text = readFileSync(join(absRoot, rel), "utf8");
  } catch {
    return { added: 0, updated: 0, skipped: 1 };
  }
  if (!text || text.includes("\u0000")) return { added: 0, updated: 0, skipped: 1 };
  const space = rel.includes("/") ? rel.split("/")[0] : "workspace";
  return upsertDocSections(records, existingIds, absRoot, rel, docSections(text, rel), space, now);
}

function collectMdUnder(absRoot, absDir) {
  const out = [];
  const walk = (dir, depth) => {
    if (depth > 3 || out.length >= 60) return;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const abs = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!DOC_SKIP_DIRS.has(entry.name) && !entry.name.startsWith(".")) walk(abs, depth + 1);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith(".md") && !SECRET_FILE_RE.test(entry.name)) {
        out.push(abs.slice(absRoot.length).replace(/^[\\/]/, "").replace(/\\/g, "/"));
        if (out.length >= 60) return;
      }
    }
  };
  walk(absDir, 0);
  return out;
}

/**
 * Ingest local markdown (README/AGENTS/docs) into the project brain as
 * source="doc" records, deduped by file+heading. Returns change counts.
 */
export function syncLocalDocs(dataDir, root, now = Date.now()) {
  const absRoot = resolve(root);
  const file = memoryStorePath(dataDir, absRoot);
  const records = loadMemory(file, absRoot);
  const existingIds = new Set(records.map((r) => r.id));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  // Ingest the same breadth the picker lists (subproject READMEs included),
  // not just root README/AGENTS + docs/ — multi-project roots stay covered.
  const docFiles = listWorkspaceDocs(absRoot).map((d) => d.path);
  for (const rel of docFiles) {
    const res = syncOneDocFile(records, existingIds, absRoot, rel, now);
    added += res.added;
    updated += res.updated;
    skipped += res.skipped;
  }
  while (records.length > MAX_RECORDS) records.shift();
  saveMemory(file, records);
  return { added, updated, skipped, files: docFiles.length, total: records.length };
}

/** Workspace markdown files for the brain popup's picker (path, size). */
export function listWorkspaceDocs(root) {
  const absRoot = resolve(root);
  const rels = collectMdUnder(absRoot, absRoot);
  const priority = (rel) => (rel === "README.md" ? 0 : rel === "AGENTS.md" ? 1 : rel.startsWith("docs/") ? 2 : 3);
  return rels
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
    .slice(0, 40)
    .map((rel) => {
      let size = 0;
      try {
        size = statSync(join(absRoot, rel)).size;
      } catch {
        size = 0;
      }
      return { path: rel, size };
    });
}

/**
 * Ingest one user-picked file from anywhere on disk (the popup's Upload…
 * action). The user explicitly chose it in the OS picker, so paths outside
 * the workspace are allowed; secret-looking basenames are still refused.
 */
export function ingestExternalDoc(dataDir, root, absPath, now = Date.now()) {
  const absRoot = resolve(root);
  const abs = String(absPath ?? "").trim();
  const base = abs.replace(/\\/g, "/").split("/").pop() || "";
  if (!abs || SECRET_FILE_RE.test(base)) return { ok: false, error: "refused: secret-looking file name", added: 0, updated: 0, skipped: 0, files: 0, total: 0 };
  let text;
  try {
    const stat = statSync(abs);
    if (!stat.isFile() || stat.size > 120_000) return { ok: false, error: "file missing or too large (max 120 KB)", added: 0, updated: 0, skipped: 0, files: 0, total: 0 };
    text = readFileSync(abs, "utf8");
  } catch {
    return { ok: false, error: "could not read file", added: 0, updated: 0, skipped: 0, files: 0, total: 0 };
  }
  if (!text || text.includes("\u0000")) return { ok: false, error: "empty or binary file", added: 0, updated: 0, skipped: 0, files: 0, total: 0 };
  const file = memoryStorePath(dataDir, absRoot);
  const records = loadMemory(file, absRoot);
  const existingIds = new Set(records.map((r) => r.id));
  const space = abs.replace(/\\/g, "/").split("/").slice(-2, -1)[0] || "imported";
  const res = upsertDocSections(records, existingIds, absRoot, base, docSections(text, base), normalizeSpace(space), now);
  while (records.length > MAX_RECORDS) records.shift();
  saveMemory(file, records);
  return { ok: true, added: res.added, updated: res.updated, skipped: res.skipped, files: 1, total: records.length, path: base };
}

/**
 * Ingest one workspace doc (or every .md under a workspace directory) into
 * the project brain — the popup's per-doc quick-add / drop-zone action.
 * Paths must stay inside the workspace; secret-looking files are refused.
 */
export function syncLocalDoc(dataDir, root, relPath, now = Date.now()) {
  const absRoot = resolve(root);
  const fail = (error) => ({ ok: false, error, added: 0, updated: 0, skipped: 0, files: 0, total: 0 });
  let rel = String(relPath ?? "").trim().replace(/\\/g, "/");
  const absPrefix = absRoot.replace(/\\/g, "/");
  if (rel.startsWith(absPrefix)) rel = rel.slice(absPrefix.length).replace(/^\//, "");
  rel = rel.replace(/^\.\//, "").replace(/^\/+/, "");
  if (!rel || rel.split("/").includes("..")) return fail("path must be inside the workspace");
  const abs = join(absRoot, rel);
  let stat;
  try {
    stat = statSync(abs);
  } catch {
    return fail("not found: " + rel);
  }
  let targets;
  if (stat.isDirectory()) {
    targets = collectMdUnder(absRoot, abs);
    if (!targets.length) return fail("no markdown docs under " + rel);
  } else if (stat.isFile() && rel.toLowerCase().endsWith(".md") && !SECRET_FILE_RE.test(rel.split("/").pop())) {
    targets = [rel];
  } else {
    return fail("only .md files (or folders of them) can be ingested");
  }
  const file = memoryStorePath(dataDir, absRoot);
  const records = loadMemory(file, absRoot);
  const existingIds = new Set(records.map((r) => r.id));
  let added = 0;
  let updated = 0;
  let skipped = 0;
  for (const target of targets) {
    const res = syncOneDocFile(records, existingIds, absRoot, target, now);
    added += res.added;
    updated += res.updated;
    skipped += res.skipped;
  }
  while (records.length > MAX_RECORDS) records.shift();
  saveMemory(file, records);
  return { ok: true, added, updated, skipped, files: targets.length, total: records.length, path: rel };
}
