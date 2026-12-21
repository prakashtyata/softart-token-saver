import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, existsSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  searchMemory,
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
