// Persistent project memory with progressive disclosure (index -> search ->
// get), inspired by Token Savior's SQLite + observation memory, reduced to a
// dependency-free JSONL store per project. No OpenCode imports here.

import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

export const MEMORY_KINDS = Object.freeze(["decision", "pattern", "bug", "command", "fact", "note"]);
const MAX_RECORDS = 500;
const MAX_TEXT = 4000;
const MAX_TITLE = 160;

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
    ts: record.ts,
  };
}
