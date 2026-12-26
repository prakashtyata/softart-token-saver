import test from "node:test";
import assert from "node:assert/strict";
import {
  createBrainHealth,
  createSessionStats,
  isMarkitdownDocument,
  localPathFromFilePart,
  noteBrainPick,
  noteBrainRecall,
  noteBrainSync,
  noteOptimizerCheck,
  pruneTranscript,
  recordDispatch,
  recordOptimization,
  resolveConfig,
} from "../lib.js";
import { buildDiffReadResult, compactGenericOutput, compactShellOutput, parseReadOutput } from "../optimize.js";
import { memoryDigestRelevant } from "../memory.js";

const userMessage = (text = "next") => ({ role: "user", content: [{ type: "text", text }] });
const callMessage = (id, name, input = {}) => ({
  role: "assistant",
  content: [{ type: "tool-call", id, name, input }],
});
const resultMessage = (id, name, result) => ({
  role: "tool",
  content: [{ type: "tool-result", id, name, result }],
});
const textResult = (value) => ({ type: "text", value });
const bloated = (label, size = 900) => `${label}: ` + "abcdefghij".repeat(Math.ceil(size / 10));
const pair = (id, name, input, result) => [callMessage(id, name, input), resultMessage(id, name, result)];

test("resolveConfig exposes the new feature flags per preset", () => {
  const full = resolveConfig({ preset: "full" });
  assert.equal(full.slim.diffReads, true);
  assert.equal(full.shellFilter.failureOnly, false);
  assert.equal(full.memory.relevanceGate, true);
  assert.equal(full.memory.brain, true);
  assert.equal(full.memory.autoSync, true);
  assert.equal(full.markitdown.enabled, false);
  assert.equal(resolveConfig({ preset: "full", markitdown: true }).markitdown.enabled, true);
  assert.equal(resolveConfig({ preset: "full", markitdown: { enabled: true } }).markitdown.enabled, true);
  assert.equal(full.cacheStablePrefix, true);
  assert.deepEqual(full.excludedPaths, []);
  assert.equal(full.autoPreset.enabled, false);

  const ultra = resolveConfig({ preset: "ultra" });
  assert.equal(ultra.shellFilter.failureOnly, true);
  assert.equal(ultra.slim.diffReads, true);

  const lite = resolveConfig({ preset: "lite" });
  assert.equal(lite.memory.brain, false);
  assert.equal(lite.memory.autoSync, false);
  assert.equal(lite.slim.diffReads, false);
  assert.equal(lite.memory.relevanceGate, false);
  assert.equal(lite.cacheStablePrefix, false);

  const custom = resolveConfig({ preset: "full", excludedPaths: ["*.log"], autoPreset: true });
  assert.deepEqual(custom.excludedPaths, ["*.log"]);
  assert.equal(custom.autoPreset.enabled, true);
});

test("excluded paths are pruned hardest, even on the current turn", () => {
  const messages = [
    userMessage("read the log"),
    ...pair("c1", "read", { filePath: "logs/app.log" }, textResult(bloated("LOG"))),
  ];
  const result = pruneTranscript(messages, resolveConfig({ preset: "full", excludedPaths: ["logs/app.log"] }));
  assert.equal(result.stats.prunedCount, 1);
  assert.equal(result.stats.excludedCount, 1);
  assert.equal(result.stats.byReason.budget, 1);
  assert.match(result.messages[2].content[0].result.value, /^\[token-saver\]/);

  const kept = pruneTranscript(messages, resolveConfig({ preset: "full" }));
  assert.equal(kept.stats.prunedCount, 0);
});

test("missedTokens estimates what a stricter preset would prune and accumulates", () => {
  const messages = [
    userMessage("read a"),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    userMessage("later"),
    userMessage("even later"),
  ];
  const result = pruneTranscript(messages, resolveConfig({ preset: "full" }));
  assert.equal(result.stats.prunedCount, 0);
  assert.ok(result.stats.missedTokens > 100, `missedTokens=${result.stats.missedTokens}`);

  const stats = createSessionStats();
  recordDispatch(stats, result.stats);
  assert.equal(stats.missedTokens, result.stats.missedTokens);
});

test("session savings count each pruned output once, however many dispatches it survives", () => {
  const messages = [
    userMessage("read twice"),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    userMessage("later"),
    userMessage("even later"),
  ];
  const cfg = resolveConfig({ preset: "full" });
  const first = pruneTranscript(messages, cfg).stats;
  const stats = createSessionStats();
  recordDispatch(stats, first);
  const afterFirst = { pruned: stats.prunedOutputs, saved: stats.tokensSaved, missed: stats.missedTokens };
  assert.equal(afterFirst.pruned, 1);
  assert.equal(afterFirst.saved, first.savedTokens);

  // Same transcript dispatched again (as happens every turn): no double count.
  recordDispatch(stats, pruneTranscript(messages, cfg).stats);
  recordDispatch(stats, pruneTranscript(messages, cfg).stats);
  assert.equal(stats.dispatches, 3);
  assert.equal(stats.prunedOutputs, afterFirst.pruned);
  assert.equal(stats.tokensSaved, afterFirst.saved);
  assert.equal(stats.missedTokens, afterFirst.missed);
});

test("superseded reads never replace the full copy behind a diff placeholder", () => {
  const placeholder = "[token-saver] Unchanged since last read of src/a.js:1-40; identical content is already in context above.";
  const messages = [
    userMessage("read twice"),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "src/a.js" }, textResult(placeholder)),
  ];
  const result = pruneTranscript(messages, resolveConfig({ preset: "full" }));
  assert.equal(result.stats.prunedCount, 0);
  assert.equal(result.messages, messages);
});

test("buildDiffReadResult: unchanged placeholder and changed diff", () => {
  const body = Array.from({ length: 60 }, (_, i) => `line ${i} contents here`).join("\n");
  const readText = (value) => `Read file src/a.js, lines 1-60\n${value}\n(End of file - total 60 lines)`;

  const parsed = parseReadOutput(readText(body));
  assert.equal(parsed.path, "src/a.js");
  assert.equal(parsed.start, 1);
  assert.ok(parsed.body.includes("line 59"));

  const same = buildDiffReadResult(readText(body), readText(body));
  assert.equal(same.kind, "unchanged");
  assert.equal(same.changed, true);
  assert.match(same.text, /^\[token-saver\] Unchanged/);

  const changedBody = body.replace("line 30 contents here", "line 30 CHANGED");
  const diff = buildDiffReadResult(readText(body), readText(changedBody));
  assert.equal(diff.kind, "changed");
  assert.equal(diff.changed, true);
  assert.equal(diff.addedLines, 1);
  assert.equal(diff.removedLines, 1);
  assert.match(diff.text, /\+ line 30 CHANGED/);
  assert.match(diff.text, /- line 30 contents here/);
  assert.ok(diff.text.length < readText(changedBody).length);

  assert.equal(buildDiffReadResult("no header here", readText(body)), null);
});

test("failure-only shell filter keeps failures and drops passing noise", () => {
  const lines = ["running suite..."];
  for (let i = 0; i < 60; i++) lines.push(`ok passing test ${i}`);
  lines.push("FAIL src/x.test.js");
  lines.push("  AssertionError: expected 1 to equal 2");
  lines.push("Tests: 2 failed, 58 passed, 60 total");
  const input = lines.join("\n");
  const result = compactShellOutput("./run.sh", input, { maxLines: 240, maxChars: 18000, failureOnly: true });
  assert.equal(result.changed, true);
  assert.match(result.text, /failure-only filter/);
  assert.match(result.text, /FAIL src\/x\.test\.js/);
  assert.match(result.text, /2 failed, 58 passed/);
  assert.doesNotMatch(result.text, /ok passing test 30/);

  const plain = compactShellOutput("./run.sh", input, { maxLines: 240, maxChars: 18000 });
  assert.equal(plain.changed, false);
});

test("compactGenericOutput minifies JSON and collapses repeated lines", () => {
  const pretty = JSON.stringify({ a: [1, 2, 3], b: { c: "x".repeat(50) } }, null, 2);
  const json = compactGenericOutput(pretty);
  assert.equal(json.changed, true);
  assert.equal(json.text, JSON.stringify(JSON.parse(pretty)));
  assert.ok(json.savedChars > 0);

  const repeated = ["same line", "same line", "same line", "same line", "other"].join("\n");
  const lines = compactGenericOutput(repeated);
  assert.equal(lines.changed, true);
  assert.match(lines.text, /same line \(×4\)/);

  const small = compactGenericOutput("short output");
  assert.equal(small.changed, false);

  const many = Array.from({ length: 600 }, (_, i) => `line ${i}`).join("\n");
  const capped = compactGenericOutput(many);
  assert.equal(capped.changed, true);
  assert.match(capped.text, /middle lines omitted/);
  assert.ok(capped.text.split("\n").length <= 402);
});

test("prune stats carry a last-request preview and new config defaults apply", () => {
  const cfg = resolveConfig({ preset: "full" });
  assert.equal(cfg.slim.genericCompact, true);
  assert.equal(cfg.guardrailMonthlyUsd, 0);
  assert.equal(resolveConfig({ preset: "lite" }).slim.genericCompact, false);
  assert.equal(resolveConfig({ preset: "full", guardrailMonthlyUsd: 25 }).guardrailMonthlyUsd, 25);

  const messages = [
    userMessage("read twice"),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
  ];
  const result = pruneTranscript(messages, cfg);
  assert.equal(result.stats.preview.length, 1);
  assert.equal(result.stats.preview[0].reason, "dedupe");
  assert.ok(result.stats.preview[0].beforeTokens > result.stats.preview[0].afterTokens);
  assert.match(result.stats.preview[0].label, /read\(src\/a\.js\)/);

  const stats = createSessionStats();
  recordDispatch(stats, result.stats);
  assert.equal(stats.lastPreview.length, 1);
  assert.equal(stats.overridePreset, null);
});

test("optimizer checks distinguish evaluated-but-idle from never-ran, and brain health counters accumulate", () => {
  const stats = createSessionStats();
  assert.equal(stats.optimizer.checked.readCompact, 0);
  noteOptimizerCheck(stats, "readCompact");
  noteOptimizerCheck(stats, "readCompact");
  assert.equal(stats.optimizer.checked.readCompact, 2);
  assert.equal(stats.optimizer.readCompact, 0);
  recordOptimization(stats, "readCompact", 42);
  assert.equal(stats.optimizer.readCompact, 1);
  assert.equal(stats.optimizer.checked.readCompact, 2);

  const health = createBrainHealth();
  noteBrainSync(health, { added: 3, updated: 1, at: 1000, auto: true });
  noteBrainSync(health, { added: 2, updated: 0, at: 2000, auto: false });
  assert.equal(health.autoSyncs, 1);
  assert.equal(health.lastAutoSyncAt, 1000);
  assert.equal(health.lastSyncAdded, 2);
  noteBrainRecall(health, { injected: 2, total: 9, at: 3000 });
  noteBrainRecall(health, { injected: 0, total: 9, at: 4000 });
  assert.equal(health.recallRequests, 2);
  assert.equal(health.injectedRequests, 1);
  assert.equal(health.lastRecallInjected, 0);
  noteBrainPick(health, "picked", 5000);
  assert.equal(health.pickerLast.result, "picked");
});

test("generic compaction honors a lower line cap", () => {
  const many = Array.from({ length: 300 }, (_, i) => `line ${i} with some content`).join("\n");
  const capped = compactGenericOutput(many, { maxLines: 120 });
  assert.equal(capped.changed, true);
  assert.ok(capped.text.split("\n").length <= 122, String(capped.text.split("\n").length));
  assert.match(capped.text, /middle lines omitted/);
});

test("markitdown document detection covers names, mimes, and file parts", () => {
  assert.equal(isMarkitdownDocument("report.pdf"), true);
  assert.equal(isMarkitdownDocument("deck.PPTX"), true);
  assert.equal(isMarkitdownDocument("notes.md"), false);
  assert.equal(isMarkitdownDocument({ type: "file", mime: "application/pdf", name: "x" }), true);
  assert.equal(isMarkitdownDocument({ mime: "image/png", filename: "shot.png" }), false);
  assert.equal(localPathFromFilePart({ uri: "file:///D:/docs/my%20spec.pdf" }), "D:/docs/my spec.pdf");
  assert.equal(localPathFromFilePart({ path: "docs/spec.pdf" }), "docs/spec.pdf");
  assert.equal(localPathFromFilePart({ name: "plain" }), null);
});

test("memoryDigestRelevant gates by the current query", () => {
  const records = [
    { id: "m1", kind: "bug", title: "Auth token refresh loop", text: "Refresh spams the auth endpoint.", tags: ["auth"], files: ["src/auth.ts"], ts: 3000 },
    { id: "m2", kind: "note", title: "Button hover styling", text: "Use the accent color.", tags: ["ui"], files: ["src/ui.css"], ts: 2000 },
    { id: "m3", kind: "fact", title: "Deploy via make ship", text: "Runs tests.", tags: ["ci"], files: [], ts: 1000 },
  ];
  const hit = memoryDigestRelevant(records, "why does the auth token keep refreshing?", 8);
  assert.match(hit, /Auth token refresh loop/);
  assert.doesNotMatch(hit, /Button hover styling/);

  assert.equal(memoryDigestRelevant(records, "zzzqq unmatched words", 8), "");
  assert.match(memoryDigestRelevant(records, "", 8), /Auth token refresh loop/);
});
