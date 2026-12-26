import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, existsSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addBrainRecord,
  addMemory,
  brainDigest,
  brainGraphData,
  brainSpaces,
  brainStats,
  brainRecall,
  clearMemory,
  forgetBrainDoc,
  forgetBrainRecord,
  forgetMemory,
  ingestExternalDoc,
  listWorkspaceDocs,
  linkBrainRecords,
  loadBrainRecords,
  loadMemory,
  memoryDigest,
  memoryGetText,
  memoryIndexText,
  memorySearchText,
  memoryStorePath,
  searchMemory,
  syncLocalDoc,
  syncLocalDocs,
} from "../memory.js";

const tmp = () => mkdtempSync(join(tmpdir(), "softart-mem-"));

test("memoryStorePath is stable per project and separate across projects", () => {
  const data = join(tmpdir(), "softart-data");
  const a = memoryStorePath(data, "C:\\proj\\alpha");
  const b = memoryStorePath(data, "C:\\proj\\beta");
  assert.equal(a, memoryStorePath(data, "C:\\proj\\alpha"));
  assert.notEqual(a, b);
  assert.match(a, /alpha-[0-9a-f]{12}\.jsonl$/);
});

test("add, index, search and get follow progressive disclosure", () => {
  const dir = tmp();
  try {
    const file = join(dir, "memory", "proj.jsonl");
    const root = join(dir, "proj");
    assert.equal(memoryIndexText(loadMemory(file, root)), "Project memory is empty. Use action=add to store a decision, pattern, bug, command, or fact.");

    const first = addMemory(
      file,
      root,
      { kind: "decision", title: "Use SQLite WAL for cache", text: "Chose WAL mode for concurrent reads. Checkpoint every 1000 pages.", tags: "db, cache", files: "src/cache.js" },
      1000,
    );
    const second = addMemory(
      file,
      root,
      { kind: "bug", title: "Crash when cache is empty", text: "get() dereferenced null when cache had no rows; guard added.", tags: ["bug", "cache"] },
      2000,
    );
    const third = addMemory(file, root, { title: "Uncategorized note", text: "Just a note about formatting." }, 3000);
    assert.equal(first.kind, "decision");
    assert.deepEqual(first.tags, ["db", "cache"]);
    assert.equal(third.kind, "note");
    assert.equal(loadMemory(file, root).length, 3);
    const indexBefore = memoryIndexText(loadMemory(file, root), 20, 5000);
    assert.ok(indexBefore.indexOf(third.id) < indexBefore.indexOf(second.id), "newest first");

    // Duplicate title+text updates in place rather than duplicating.
    const again = addMemory(file, root, { kind: "decision", title: first.title, text: first.text, tags: ["db"] }, 1500);
    assert.equal(again.id, first.id);
    assert.equal(loadMemory(file, root).length, 3);
    assert.deepEqual(again.tags, ["db"]);
    assert.equal(again.ts, 1500);

    const records = loadMemory(file, root);
    const index = memoryIndexText(records, 20, 5000);
    assert.match(index, /Project memory: 3 record\(s\)/);
    assert.ok(index.indexOf(second.id) < index.indexOf(first.id), "newest first after update");
    assert.ok(!index.includes("Checkpoint every 1000 pages"), "index is titles only");

    const hits = searchMemory(records, "cache", 5);
    assert.equal(hits.length, 2);
    assert.equal(hits[0].id, second.id, "title/tag weight beats body-only matches");

    const search = memorySearchText(records, "cache", 5, 5000);
    assert.match(search, /Memory search "cache": 2 match\(es\)/);
    assert.match(search, /Use action=get id=<id> for full text/);
    assert.match(memorySearchText(records, "zzzz", 5), /No memory record matches/);

    const got = memoryGetText(records, first.id);
    assert.match(got, /Checkpoint every 1000 pages/);
    assert.match(got, /tags: db/);
    assert.match(memoryGetText(records, first.id.slice(0, 6)), /Checkpoint every 1000 pages/, "unique prefix works");
    assert.match(memoryGetText(records, "nope"), /No memory record with id/);

    const digest = memoryDigest(records, 8);
    assert.match(digest, /\[SoftART project memory\]/);
    assert.match(digest, /- \[note\] Uncategorized note/);
    assert.ok(!digest.includes("Checkpoint every 1000 pages"), "digest stays compact");
    assert.equal(memoryDigest([], 8), "");
    assert.ok(memoryDigest(records, 1).split("\n").length <= 3);

    const removed = forgetMemory(file, root, second.id);
    assert.equal(removed.id, second.id);
    assert.equal(loadMemory(file, root).length, 2);
    assert.equal(forgetMemory(file, root, "missing"), null);

    assert.equal(clearMemory(file, root), 2);
    assert.deepEqual(loadMemory(file, root), []);
    assert.equal(existsSync(file), true);
    assert.ok(statSync(file).size === 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("addMemory validates input and caps oversized text", () => {
  const dir = tmp();
  try {
    const file = join(dir, "m.jsonl");
    const root = join(dir, "proj");
    assert.throws(() => addMemory(file, root, { text: "no title" }), /title/);
    assert.throws(() => addMemory(file, root, { title: "no text" }), /text/);
    const big = addMemory(file, root, { title: "big ".repeat(100), text: "x".repeat(9000) });
    assert.equal(big.title.length, 160);
    assert.equal(big.text.length, 4000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("local brain shares global records across projects and expands links on recall", () => {
  const dir = tmp();
  try {
    const rootA = join(dir, "proj-a");
    const rootB = join(dir, "proj-b");
    const shared = addBrainRecord(dir, rootA, {
      kind: "fact",
      title: "Deploy uses make ship",
      text: "Shipping runs the test suite first.",
      scope: "global",
      space: "release",
      tags: ["release"],
    }, 1000);
    const local = addBrainRecord(dir, rootA, {
      kind: "bug",
      title: "Auth refresh loop",
      text: "The auth token refresh spams the endpoint.",
      links: [shared.id],
    }, 2000);
    addBrainRecord(dir, rootB, { kind: "note", title: "Unrelated styling", text: "Buttons use the accent color.", space: "ui" }, 3000);

    // Project B sees the global record but not project A's local one.
    const brainB = loadBrainRecords(dir, rootB);
    assert.ok(brainB.some((r) => r.id === shared.id));
    assert.ok(!brainB.some((r) => r.id === local.id));

    // Recall in A: direct hit on auth, linked expansion pulls the global deploy record.
    const hits = brainRecall(loadBrainRecords(dir, rootA), "auth refresh loop", { maxItems: 8, projectRoot: rootA });
    assert.ok(hits.length >= 2);
    assert.equal(hits[0].record.id, local.id);
    assert.ok(hits.some((h) => h.record.id === shared.id && h.viaLink));

    const digest = brainDigest(loadBrainRecords(dir, rootA), "auth refresh loop", rootA, 8);
    assert.match(digest, /\[SoftART local brain\]/);
    assert.match(digest, /\[global:release\]/);
    assert.match(digest, /\(linked\)/);

    const stats = brainStats(loadBrainRecords(dir, rootA));
    assert.equal(stats.global, 1);
    assert.equal(stats.project, 1);
    assert.equal(stats.links, 1);
    assert.equal(stats.spaces.release, 1);

    // Link + forget across stores stay consistent.
    const linked = linkBrainRecords(dir, rootA, local.id, shared.id);
    assert.ok(linked.a.links.includes(shared.id));
    assert.ok(linked.b.links.includes(local.id));
    // Memory-graph data: space hub, linked edge EXTRACTED, co-tag edge AMBIGUOUS.
    const tagged = addBrainRecord(dir, rootA, {
      kind: "note",
      title: "Deploy checklist",
      text: "Run the release checklist before shipping.",
      tags: ["release"],
      space: "release",
    }, 4000);
    const graphData = brainGraphData(loadBrainRecords(dir, rootA));
    assert.ok(graphData.nodes.some((n) => n.id === "space:release" && n.kind === "space"));
    assert.ok(graphData.nodes.some((n) => n.id === tagged.id));
    assert.ok(graphData.edges.some((e) => e.k === "link" && e.c === "EXTRACTED"));
    assert.ok(graphData.edges.some((e) => e.k === "related" && e.c === "AMBIGUOUS"));
    assert.ok(graphData.centerId);
    // Space-colored nodes + gold hubs + legend meta; related edges capped per node.
    const hubNode = graphData.nodes.find((n) => n.id === "space:release");
    assert.equal(hubNode.color, 0xfde047);
    const releaseMeta = graphData.meta.spaces.find((s) => s.name === "release");
    assert.ok(releaseMeta && typeof releaseMeta.color === "number" && releaseMeta.count >= 2);
    const sharedNode = graphData.nodes.find((n) => n.id === shared.id);
    assert.equal(sharedNode.color, releaseMeta.color);
    const relatedDegree = new Map();
    for (const e of graphData.edges.filter((edge) => edge.k === "related")) {
      relatedDegree.set(e.s, (relatedDegree.get(e.s) || 0) + 1);
      relatedDegree.set(e.t, (relatedDegree.get(e.t) || 0) + 1);
    }
    assert.ok([...relatedDegree.values()].every((d) => d <= 3));

    const rooms = brainSpaces(loadBrainRecords(dir, rootA));
    const release = rooms.find((s) => s.space === "release");
    assert.ok(release && release.total >= 2 && release.global >= 1 && release.latest >= 4000);

    const removed = forgetBrainRecord(dir, rootA, shared.id);
    assert.equal(removed.id, shared.id);
    assert.ok(!loadBrainRecords(dir, rootB).some((r) => r.id === shared.id));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("syncLocalDocs ingests README/docs headings once and updates on change", () => {
  const dir = tmp();
  try {
    const root = join(dir, "proj");
    mkdirSync(join(root, "docs"), { recursive: true });
    writeFileSync(
      join(root, "README.md"),
      ["# Demo Project", "", "Intro text describing the demo project purpose and main entry points for the brain sync test.", "", "## Install", "", "Run npm install, then configure the local environment variables before starting the dev server process.", ""].join("\n"),
      "utf8",
    );
    writeFileSync(
      join(root, "docs", "deploy.md"),
      ["# Deploy Guide", "", "Deploys happen through the make ship target after the test suite passes in CI with coverage gates.", ""].join("\n"),
      "utf8",
    );
    writeFileSync(join(root, "docs", ".env.example"), "# SHOULD BE SKIPPED\n\n" + "secret ".repeat(40), "utf8");

    const first = syncLocalDocs(dir, root, 1000);
    assert.ok(first.added >= 3, JSON.stringify(first));
    assert.equal(first.files, 2);
    const records = loadBrainRecords(dir, root);
    const install = records.find((r) => r.title === "Install");
    assert.ok(install && install.source === "doc" && install.files[0] === "README.md" && install.space === "workspace");
    assert.ok(records.some((r) => r.title === "Deploy Guide" && r.space === "docs"));
    assert.ok(!records.some((r) => String(r.title).includes("SHOULD BE SKIPPED")));

    const second = syncLocalDocs(dir, root, 2000);
    assert.equal(second.added, 0);
    assert.equal(second.updated, 0);

    // Per-doc ingestion (popup quick-add): single file, then a folder.
    const one = syncLocalDoc(dir, root, "docs/deploy.md", 3000);
    assert.equal(one.ok, true);
    assert.equal(one.added, 0); // already synced above — deduped
    const folder = syncLocalDoc(dir, root, "docs", 4000);
    assert.equal(folder.ok, true);
    assert.equal(folder.files, 1);
    const rejected = syncLocalDoc(dir, root, "../outside.md", 5000);
    assert.equal(rejected.ok, false);
    const missing = syncLocalDoc(dir, root, "nope.md", 6000);
    assert.equal(missing.ok, false);

    // Picker list + external upload ingestion (file outside the workspace).
    const listed = listWorkspaceDocs(root);
    assert.ok(listed.some((d) => d.path === "README.md" && d.size > 0));
    assert.ok(listed.some((d) => d.path === "docs/deploy.md"));
    const outsidePath = join(dir, "outside-note.md");
    writeFileSync(outsidePath, "# Outside Note\n\n" + "External upload content for the brain picker ingestion check. ".repeat(3), "utf8");
    const external = ingestExternalDoc(dir, root, outsidePath, 7000);
    assert.equal(external.ok, true);
    assert.ok(external.added >= 1);
    assert.ok(loadBrainRecords(dir, root).some((r) => r.title === "Outside Note"));

    // Removing a doc drops only its ingested records.
    const removedDoc = forgetBrainDoc(dir, root, "README.md");
    assert.ok(removedDoc.removed >= 2);
    assert.ok(!loadBrainRecords(dir, root).some((r) => r.files?.[0] === "README.md"));
    assert.ok(loadBrainRecords(dir, root).some((r) => r.title === "Deploy Guide"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
