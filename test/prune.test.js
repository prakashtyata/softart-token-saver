import test from "node:test";
import assert from "node:assert/strict";
import {
  createSessionStats,
  estimateTokens,
  formatStats,
  pruneTranscript,
  recordDispatch,
  recordOptimization,
  resolveConfig,
  scanTranscript,
  shouldSkipAgent,
  statsSummary,
} from "../lib.js";

const configWith = (overrides = {}) => resolveConfig(overrides);
const userMessage = (text = "next") => ({ role: "user", content: [{ type: "text", text }] });
const callMessage = (id, name, input = {}, namespace) => ({
  role: "assistant",
  content: [{ type: "tool-call", id, name, ...(namespace ? { namespace } : {}), input }],
});
const resultMessage = (id, name, result, extra = {}) => ({
  role: "tool",
  content: [{ type: "tool-result", id, name, result, ...extra }],
});
const textResult = (value) => ({ type: "text", value });
const bloated = (label, size = 900) => `${label}: ` + "abcdefghij".repeat(Math.ceil(size / 10));

function pair(id, name, input, result, extra = {}) {
  return [callMessage(id, name, input), resultMessage(id, name, result, extra)];
}

test("dedupes repeated identical read outputs and keeps the newest result", () => {
  const messages = [
    userMessage("read a"),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "src/a.js" }, textResult(bloated("A"))),
  ];
  const snapshot = JSON.stringify(messages);
  const result = pruneTranscript(messages, configWith());

  assert.equal(result.stats.prunedCount, 1);
  assert.equal(result.stats.byReason.dedupe, 1);
  assert.ok(result.stats.savedTokens > 0);
  assert.ok(result.stats.finalTokens < result.stats.rawTokens);
  assert.equal(result.messages[2].content[0].result.type, "text");
  assert.match(result.messages[2].content[0].result.value, /^\[token-saver\] Omitted duplicate read\(src\/a\.js\)/);
  assert.equal(result.messages[4].content[0].result.value, bloated("A"));
  // Stored input objects are not mutated.
  assert.equal(JSON.stringify(messages), snapshot);
  // Call parts stay intact so tool-call/tool-result pairing is preserved.
  assert.equal(result.messages[1].content[0].type, "tool-call");
});

test("dedupes identical non-read tool outputs too", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "shell", { command: "npm test" }, textResult(bloated("T"))),
    ...pair("c2", "shell", { command: "npm test" }, textResult(bloated("T"))),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.byReason.dedupe, 1);
  assert.match(result.messages[2].content[0].result.value, /duplicate shell\(npm test\)/);
  assert.equal(result.messages[4].content[0].result.value, bloated("T"));
});

test("different inputs are not deduped", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("same"))),
    ...pair("c2", "read", { filePath: "src/b.js" }, textResult(bloated("same"))),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 0);
  assert.equal(result.messages, messages);
});

test("superseded reads: older result is replaced when a newer call has the same input even if output changed", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "src/a.js" }, textResult(bloated("old content"))),
    ...pair("c2", "read", { filePath: "src/a.js" }, textResult(bloated("new content") + " changed")),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.byReason.supersededReads, 1);
  assert.match(result.messages[2].content[0].result.value, /superseded|newer call/);
  assert.equal(result.messages[4].content[0].result.value, bloated("new content") + " changed");
});

test("non-read tools are superseded only when the output is identical", () => {
  const changed = [
    userMessage(),
    ...pair("c1", "shell", { command: "npm test" }, textResult(bloated("run one"))),
    ...pair("c2", "shell", { command: "npm test" }, textResult(bloated("run two"))),
  ];
  const result = pruneTranscript(changed, configWith());
  assert.equal(result.stats.prunedCount, 0);
});

test("a newer read with different range does not supersede an earlier range", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "src/a.js", offset: 1, limit: 100 }, textResult(bloated("first"))),
    ...pair("c2", "read", { filePath: "src/a.js", offset: 101, limit: 100 }, textResult(bloated("second"))),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 0);
});

test("description/timeout differences in input do not defeat dedupe", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "src/a.js", description: "first read", timeout: 1 }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "src/a.js", description: "second read", timeout: 999 }, textResult(bloated("A"))),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 1);
});

test("purgeErrors only removes errors old enough and preserves the error result type", () => {
  const errorResult = { type: "error", value: bloated("ENOENT: no such file") };
  const messages = [
    userMessage("turn 1"),
    ...pair("e1", "read", { filePath: "missing-1.txt" }, errorResult),
    userMessage("turn 2"),
    ...pair("e2", "read", { filePath: "missing-2.txt" }, errorResult),
    userMessage("turn 3"),
    ...pair("e3", "read", { filePath: "missing-3.txt" }, errorResult),
    userMessage("turn 4"),
    ...pair("e4", "read", { filePath: "missing-4.txt" }, errorResult),
  ];
  const result = pruneTranscript(messages, configWith({ strategies: { purgeErrors: { afterTurns: 2 } } }));
  // Results are at indexes 2 (e1), 5 (e2), 8 (e3), 11 (e4).
  // e1 (3 turns old) and e2 (2 turns old) are purged; e3 is only 1 turn old; e4 is current.
  assert.equal(result.stats.byReason.purgeErrors, 2);
  assert.equal(result.messages[2].content[0].result.type, "error");
  assert.match(result.messages[2].content[0].result.value, /Omitted old error output from read\(missing-1\.txt\)/);
  assert.equal(result.messages[5].content[0].result.type, "error");
  assert.match(result.messages[5].content[0].result.value, /^\[token-saver\]/);
  assert.equal(result.messages[8].content[0].result.value, errorResult.value);
  assert.equal(result.messages[11].content[0].result.value, errorResult.value);
});

test("default error purge waits three turns", () => {
  const errorResult = { type: "error", value: bloated("boom") };
  // Error in turn 1, then three more user turns: currentTurn = 4, age = 3.
  const messages = [userMessage("1"), ...pair("err", "shell", { command: "bad" }, errorResult)];
  messages.push(userMessage("2"), userMessage("3"), userMessage("4"));
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.byReason.purgeErrors, 1);

  // Only two turns later, age = 2: not purged yet.
  const twoTurns = [userMessage("1"), ...pair("err", "shell", { command: "bad" }, errorResult), userMessage("2"), userMessage("3")];
  assert.equal(pruneTranscript(twoTurns, configWith()).stats.byReason.purgeErrors, 0);
});

test("budget prunes oldest outputs from previous turns until under the cap, never current turn", () => {
  const messages = [
    userMessage("turn 1"),
    ...pair("c1", "shell", { command: "one" }, textResult(bloated("one", 2400))),
    ...pair("c2", "shell", { command: "two" }, textResult(bloated("two", 2400))),
    ...pair("c3", "shell", { command: "three" }, textResult(bloated("three", 2400))),
    userMessage("turn 2"),
    ...pair("c4", "shell", { command: "four" }, textResult(bloated("four", 2400))),
  ];
  const config = configWith({
    minSavingsTokens: 0,
    strategies: {
      dedupe: false,
      supersededReads: false,
      purgeErrors: false,
      budget: { enabled: true, maxTokens: 1400, keepTurns: 1 },
    },
  });
  const result = pruneTranscript(messages, config);
  // Previous turn has three ~600-token outputs; current turn has one ~600-token output.
  // Result messages are at 2 (c1), 4 (c2), 6 (c3) and 9 (c4).
  // Prune oldest until total <= 1400: c1 + c2 pruned leaves c3 + c4 ≈ 1200.
  assert.equal(result.stats.byReason.budget, 2);
  assert.match(result.messages[2].content[0].result.value, /Omitted old shell\(one\)/);
  assert.match(result.messages[4].content[0].result.value, /Omitted old shell\(two\)/);
  assert.equal(result.messages[6].content[0].result.value, bloated("three", 2400));
  assert.equal(result.messages[9].content[0].result.value, bloated("four", 2400));
  assert.ok(result.stats.finalTokens <= 1400);
  assert.equal(result.stats.finalTokens, result.stats.rawTokens - result.stats.savedTokens);
  // Re-pruning the already-pruned output is idempotent.
  const again = pruneTranscript(result.messages, config);
  assert.equal(again.stats.prunedCount, 0);
});

test("budget keepTurns protects recent previous turns too", () => {
  const messages = [
    userMessage("turn 1"),
    ...pair("c1", "shell", { command: "one" }, textResult(bloated("one", 2400))),
    userMessage("turn 2"),
    ...pair("c2", "shell", { command: "two" }, textResult(bloated("two", 2400))),
    userMessage("turn 3"),
    ...pair("c3", "shell", { command: "three" }, textResult(bloated("three", 2400))),
  ];
  const config = configWith({
    minSavingsTokens: 0,
    strategies: {
      dedupe: false,
      supersededReads: false,
      purgeErrors: false,
      budget: { enabled: true, maxTokens: 100, keepTurns: 2 },
    },
  });
  const result = pruneTranscript(messages, config);
  // Result messages are at 2 (c1), 5 (c2) and 8 (c3).
  assert.equal(result.stats.byReason.budget, 1);
  assert.match(result.messages[2].content[0].result.value, /Omitted old shell\(one\)/);
  assert.equal(result.messages[5].content[0].result.value, bloated("two", 2400));
  assert.equal(result.messages[8].content[0].result.value, bloated("three", 2400));
});

test("protected tools and file patterns are never touched", () => {
  const messages = [
    userMessage(),
    ...pair("q1", "question", { question: "Which env?" }, textResult(bloated("prod"))),
    ...pair("q2", "question", { question: "Which env?" }, textResult(bloated("prod"))),
    ...pair("m1", "mcp_clickup_search", { query: "x" }, textResult(bloated("mcp"))),
    ...pair("m2", "mcp_clickup_search", { query: "x" }, textResult(bloated("mcp"))),
    ...pair("s1", "read", { filePath: "C:\\proj\\secrets\\key.txt" }, textResult(bloated("secret"))),
    ...pair("s2", "read", { filePath: "C:\\proj\\secrets\\key.txt" }, textResult(bloated("secret"))),
    ...pair("e1", "read", { filePath: "/home/me/.env" }, textResult(bloated("ENV=1"))),
    ...pair("e2", "read", { filePath: "/home/me/.env" }, textResult(bloated("ENV=1"))),
    ...pair("n1", "read", { filePath: "src/normal.js" }, textResult(bloated("normal"))),
    ...pair("n2", "read", { filePath: "src/normal.js" }, textResult(bloated("normal"))),
  ];
  const result = pruneTranscript(
    messages,
    configWith({ protectedTools: ["mcp*"], protectedFilePatterns: ["secrets/**", ".env*"] }),
  );
  assert.equal(result.stats.prunedCount, 1);
  assert.equal(result.stats.byReason.dedupe, 1);
  // Results are at 2 (question), 6 (mcp), 10 (secret path), 14 (.env), 18 (normal read).
  assert.equal(result.messages[2].content[0].result.value, bloated("prod"));
  assert.equal(result.messages[6].content[0].result.value, bloated("mcp"));
  assert.equal(result.messages[10].content[0].result.value, bloated("secret"));
  assert.equal(result.messages[14].content[0].result.value, bloated("ENV=1"));
  assert.equal(result.messages[16].content[0].result.value, bloated("ENV=1"));
  assert.match(result.messages[18].content[0].result.value, /^\[token-saver\]/);
  assert.equal(result.messages[20].content[0].result.value, bloated("normal"));
});

test("provider-executed, running and multimodal results are left alone", () => {
  const mediaResult = { type: "content", value: [{ type: "file", mime: "image/png", uri: "file:///a.png", name: "a.png" }] };
  const messages = [
    userMessage(),
    ...pair("p1", "read", { filePath: "a.js" }, textResult(bloated("provider")), { providerExecuted: true }),
    ...pair("p2", "read", { filePath: "a.js" }, textResult(bloated("provider")), { providerExecuted: true }),
    ...pair("r1", "read", { filePath: "b.js" }, textResult(bloated("running")), { running: true }),
    ...pair("r2", "read", { filePath: "b.js" }, textResult(bloated("running")), { running: true }),
    ...pair("m1", "image_tool", { prompt: "x" }, mediaResult),
    ...pair("m2", "image_tool", { prompt: "x" }, mediaResult),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 0);
});

test("tiny outputs are not replaced when the placeholder would not save enough", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "shell", { command: "true" }, textResult("ok")),
    ...pair("c2", "shell", { command: "true" }, textResult("ok")),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 0);
});

test("minSavingsTokens can be set to 0, and disabled strategies do nothing", () => {
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "a.js" }, textResult(bloated("A", 200))),
    ...pair("c2", "read", { filePath: "a.js" }, textResult(bloated("A", 200))),
  ];
  assert.equal(pruneTranscript(messages, configWith({ minSavingsTokens: 0 })).stats.prunedCount, 1);
  const disabled = configWith({
    minSavingsTokens: 0,
    strategies: { dedupe: false, supersededReads: false, purgeErrors: false, budget: false },
  });
  assert.equal(pruneTranscript(messages, disabled).stats.prunedCount, 0);
});

test("unlinked tool results are not deduped but old unlinked errors can be purged", () => {
  const messages = [
    userMessage("1"),
    resultMessage("orphan-1", "read", { type: "error", value: bloated("orphan error") }),
    resultMessage("orphan-2", "read", { type: "error", value: bloated("orphan error") }),
    userMessage("2"),
    userMessage("3"),
    userMessage("4"),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 2);
  assert.equal(result.stats.byReason.purgeErrors, 2);
  assert.equal(result.messages[1].content[0].result.type, "error");
});

test("resolveConfig merges defaults, accepts boolean shorthands, and warns on junk", () => {
  const warnings = [];
  const config = resolveConfig(
    {
      unknownTop: true,
      debug: "yes",
      minSavingsTokens: -5,
      protectedTools: ["mcp*", "", 42],
      strategies: {
        dedupe: false,
        supersededReads: { enabled: true },
        purgeErrors: true,
        budget: { maxTokens: 1234, keepTurns: 0, bogus: 1 },
        nonsense: { enabled: true },
      },
    },
    (message) => warnings.push(message),
  );
  assert.equal(config.enabled, true);
  assert.equal(config.debug, false);
  assert.equal(config.minSavingsTokens, 12);
  assert.deepEqual(config.protectedTools, ["mcp*"]);
  assert.equal(config.strategies.dedupe.enabled, false);
  assert.equal(config.strategies.supersededReads.enabled, true);
  assert.deepEqual(config.strategies.purgeErrors, { enabled: true, afterTurns: 3 });
  assert.deepEqual(config.strategies.budget, { enabled: true, maxTokens: 1234, keepTurns: 1 });
  assert.ok(warnings.some((w) => w.includes("unknownTop")));
  assert.ok(warnings.some((w) => w.includes("debug")));
  assert.ok(warnings.some((w) => w.includes("minSavingsTokens")));
  assert.ok(warnings.some((w) => w.includes("strategies.budget.bogus")));
  assert.ok(warnings.some((w) => w.includes("nonsense")));
});

test("stats accumulate and format readably", () => {
  const stats = createSessionStats(1000);
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "a.js" }, textResult(bloated("A"))),
    ...pair("c2", "read", { filePath: "a.js" }, textResult(bloated("A"))),
  ];
  const result = pruneTranscript(messages, configWith());
  recordDispatch(stats, result.stats, 2000);
  assert.equal(stats.dispatches, 1);
  assert.equal(stats.modifiedDispatches, 1);
  assert.equal(stats.prunedOutputs, 1);
  assert.equal(stats.tokensSaved, result.stats.savedTokens);
  const text = formatStats(stats, configWith());
  assert.match(text, /Last request: 1 tool output\(s\) pruned/);
  assert.match(text, /duplicate: 1/);
  assert.match(text, /Since server start: 1 request\(s\) observed, 1 modified/);
  assert.match(formatStats(undefined, configWith()), /no model request has been observed/);
  const summary = statsSummary(stats);
  assert.equal(summary.prunedOutputs, 1);
  assert.equal(summary.last.prunedCount, 1);
});

test("scanTranscript tolerates malformed content and skips agents that should not be pruned", () => {
  const messages = [
    null,
    { role: "user", content: null },
    { role: "assistant", content: [{ type: "text", text: "hi" }, null] },
    { role: "tool", content: [null, { type: "tool-result", id: "c1", result: null }] },
    { role: "assistant", content: [{ type: "tool-call", id: "c2", name: "read", input: { filePath: "a" } }] },
    { role: "tool", content: [{ type: "tool-result", id: "c2", name: "read", result: { type: "text", value: "x" } }] },
  ];
  const scan = scanTranscript(messages);
  assert.equal(scan.currentTurn, 1);
  assert.equal(scan.entries.length, 1);
  assert.equal(scan.entries[0].linked, true);
  assert.equal(scan.entries[0].qualifiedName, "read");
  assert.equal(shouldSkipAgent("title"), true);
  assert.equal(shouldSkipAgent("compaction"), true);
  assert.equal(shouldSkipAgent("build"), false);
});

test("estimateTokens is ceil(chars/4)", () => {
  assert.equal(estimateTokens(""), 0);
  assert.equal(estimateTokens("abcd"), 1);
  assert.equal(estimateTokens("abcde"), 2);
});

test("presets switch layers on and off, and explicit options layer on top", () => {
  const off = resolveConfig({ preset: "off" });
  assert.equal(off.enabled, false);
  assert.equal(off.strategies.dedupe.enabled, false);
  assert.equal(off.strategies.budget.enabled, false);
  assert.equal(off.slim.enabled, false);
  assert.equal(off.shellFilter.enabled, false);
  assert.equal(off.shellFilter.rewriteCommands, false);
  assert.equal(off.nav.enabled, false);
  assert.equal(off.memory.enabled, false);

  const lite = resolveConfig({ preset: "lite" });
  assert.equal(lite.enabled, true);
  assert.equal(lite.strategies.dedupe.enabled, true);
  assert.equal(lite.strategies.budget.enabled, false);
  assert.equal(lite.slim.editLineRanges, false);
  assert.equal(lite.shellFilter.rewriteCommands, true);
  assert.equal(lite.shellFilter.compactOutput, false);
  assert.equal(lite.memory.injectDigest, false);

  const ultra = resolveConfig({ preset: "ultra" });
  assert.equal(ultra.strategies.budget.maxTokens, 24000);
  assert.equal(ultra.strategies.purgeErrors.afterTurns, 1);
  assert.equal(ultra.shellFilter.maxLines, 120);
  assert.equal(ultra.memory.maxDigestItems, 12);

  const custom = resolveConfig({ preset: "lite", minSavingsTokens: 5, slim: { editLineRanges: true }, shellFilter: false });
  assert.equal(custom.minSavingsTokens, 5);
  assert.equal(custom.slim.editLineRanges, true);
  assert.equal(custom.slim.compactReads, true);
  assert.equal(custom.shellFilter.rewriteCommands, false);
  assert.equal(custom.shellFilter.compactOutput, false);
});

test("invalid preset and new option sections warn instead of throwing", () => {
  const warnings = [];
  const config = resolveConfig(
    {
      preset: "turbo",
      slim: { bogus: 1, compactReads: "yes" },
      shellFilter: { maxLines: 5, maxChars: "big", nope: true },
      nav: { enabled: "sure" },
      memory: { maxDigestItems: -1, junk: 1 },
    },
    (message) => warnings.push(message),
  );
  assert.equal(config.preset, "full");
  assert.equal(config.slim.compactReads, true);
  assert.equal(config.shellFilter.maxLines, 240);
  assert.equal(config.shellFilter.maxChars, 18000);
  assert.equal(config.nav.enabled, true);
  assert.equal(config.memory.maxDigestItems, 8);
  assert.ok(warnings.some((w) => w.includes("preset must be one of")));
  assert.ok(warnings.some((w) => w.includes("slim.bogus")));
  assert.ok(warnings.some((w) => w.includes("slim.compactReads")));
  assert.ok(warnings.some((w) => w.includes("shellFilter.maxLines")));
  assert.ok(warnings.some((w) => w.includes("shellFilter.maxChars")));
  assert.ok(warnings.some((w) => w.includes("shellFilter.nope")));
  assert.ok(warnings.some((w) => w.includes("nav.enabled")));
  assert.ok(warnings.some((w) => w.includes("memory.maxDigestItems")));
  assert.ok(warnings.some((w) => w.includes("memory.junk")));
});

test("legacy context-prune placeholders are never pruned twice", () => {
  const legacy = "[context-prune] Omitted duplicate read(a.js) output (~225 tokens); an identical newer result is kept below.";
  const messages = [
    userMessage(),
    ...pair("c1", "read", { filePath: "a.js" }, textResult(legacy)),
    ...pair("c2", "read", { filePath: "a.js" }, textResult(legacy)),
  ];
  const result = pruneTranscript(messages, configWith());
  assert.equal(result.stats.prunedCount, 0);
});

test("optimizer stats accumulate and appear in formatted stats", () => {
  const stats = createSessionStats(1000);
  recordOptimization(stats, "readCompact", 20);
  recordOptimization(stats, "shellRewrite", 0);
  recordOptimization(stats, "readCompact", 10);
  assert.equal(stats.optimizer.readCompact, 2);
  assert.equal(stats.optimizer.shellRewrite, 1);
  assert.equal(stats.optimizer.savedTokens, 30);
  assert.equal(stats.optimizer.calls, 3);
  const messages = [userMessage(), ...pair("c1", "read", { filePath: "a.js" }, textResult(bloated("A")))];
  recordDispatch(stats, pruneTranscript(messages, configWith()).stats, 2000);
  const text = formatStats(stats, configWith({ preset: "full" }));
  assert.match(text, /SoftART Token Saver stats/);
  assert.match(text, /Mode preset: full/);
  assert.match(text, /compact reads: 2/);
  const summary = statsSummary(stats);
  assert.equal(summary.optimizer.readCompact, 2);
  assert.equal(summary.optimizer.savedTokens, 30);
});
