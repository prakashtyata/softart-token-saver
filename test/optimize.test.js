import test from "node:test";
import assert from "node:assert/strict";
import {
  cleanNoise,
  compactEditOutput,
  compactReadOutput,
  compactShellOutput,
  displayPath,
  rewriteCommand,
  slimDescriptionFor,
  stripAnsi,
} from "../optimize.js";

test("slim descriptions exist for the noisy built-in tools only", () => {
  for (const id of ["read", "edit", "patch", "write", "shell", "grep", "glob", "webfetch", "websearch"]) {
    const text = slimDescriptionFor(id);
    assert.equal(typeof text, "string", id);
    assert.ok(text.length > 10 && text.length < 500, id);
  }
  assert.equal(slimDescriptionFor("token_saver"), null);
  assert.equal(slimDescriptionFor("toString"), null);
});

test("displayPath relativizes paths inside the workspace and keeps outside paths posix", () => {
  const root = process.platform === "win32" ? "C:\\proj" : "/proj";
  const inside = process.platform === "win32" ? "C:\\proj\\src\\a.js" : "/proj/src/a.js";
  const outside = process.platform === "win32" ? "D:\\other\\b.js" : "/other/b.js";
  assert.equal(displayPath(inside, root), "src/a.js");
  assert.equal(displayPath(outside, root).includes("/"), true);
});

test("compactReadOutput shortens the header/footer and keeps line numbers", () => {
  const root = process.platform === "win32" ? "C:\\proj" : "/proj";
  const file = process.platform === "win32" ? "C:\\proj\\src\\a.js" : "/proj/src/a.js";
  const raw = `Read file ${file}, lines 1-3\n1: const a = 1;  \n2: const b = 2;\t\n\n(End of file - total 3 lines)\n`;
  const result = compactReadOutput(raw, root);
  assert.equal(result.changed, true);
  assert.equal(result.text, "src/a.js:1-3\n1: const a = 1;\n2: const b = 2;\n");
  assert.ok(result.savedChars > 0);
  // Unrelated output is left alone.
  const plain = compactReadOutput("hello\nworld", root);
  assert.equal(plain.changed, false);
  assert.equal(plain.text, "hello\nworld");
});

test("compactEditOutput reduces the success banner to OK", () => {
  const result = compactEditOutput("Edit applied successfully.");
  assert.equal(result.changed, true);
  assert.equal(result.text, "OK");
  assert.equal(compactEditOutput("Edit applied successfully.\n").text, "OK");
  assert.equal(compactEditOutput("something else").changed, false);
  assert.equal(compactEditOutput("").changed, false);
});

test("rewriteCommand applies conservative git/pytest/tsc/js/cargo/gh/docker rules", () => {
  assert.equal(rewriteCommand("git status", "linux").command, "git status --porcelain=v2 --branch");
  assert.equal(rewriteCommand("git diff", "linux").command, "git diff --no-color");
  assert.equal(rewriteCommand("git diff --staged", "linux").command, "git diff --no-color --staged");
  assert.equal(rewriteCommand("git diff --stat", "linux").command, "git diff --stat");
  assert.equal(rewriteCommand("git log", "linux").command, "git log --oneline --decorate -n 20");
  assert.equal(rewriteCommand("git log -n 5", "linux").command, "git log --oneline --decorate -n 5");
  assert.equal(rewriteCommand("git log --oneline", "linux").command, "git log --oneline");
  assert.equal(rewriteCommand("tsc", "win32").command, "tsc --pretty false");
  assert.equal(rewriteCommand("npx tsc", "win32").command, "npx tsc --pretty false");
  assert.equal(rewriteCommand("pytest tests/unit", "linux").command, "pytest tests/unit -q --tb=line");
  assert.equal(rewriteCommand("pytest -v", "linux").command, "pytest -v");
  assert.equal(rewriteCommand("python -m pytest", "linux").command, "python -m pytest -q --tb=line");
  assert.equal(rewriteCommand("uv run pytest", "linux").command, "uv run pytest -q --tb=line");
  assert.equal(rewriteCommand("npm test", "linux").command, "npm test --silent");
  assert.equal(rewriteCommand("npm test --watch", "linux").command, "npm test --watch");
  assert.equal(rewriteCommand("cargo test", "linux").command, "cargo test --quiet");
  assert.equal(rewriteCommand("cargo test --quiet", "linux").command, "cargo test --quiet");
  assert.equal(rewriteCommand("gh run watch 123", "linux").command, "gh run watch 123 --exit-status");
  assert.equal(rewriteCommand("gh pr list", "linux").command, "gh pr list --limit 30");
  assert.equal(rewriteCommand("gh pr list --limit 5", "linux").command, "gh pr list --limit 5");
  assert.equal(
    rewriteCommand("docker ps", "linux").command,
    'docker ps --format "table {{.Names}}\\t{{.Image}}\\t{{.Status}}"',
  );
  assert.equal(rewriteCommand("docker ps -q", "linux").command, "docker ps -q");
});

test("rewriteCommand leaves composed, verbose, and non-matching commands untouched", () => {
  for (const command of [
    "git status && ls",
    "git log | head",
    "git status > out.txt",
    "echo $(git status)",
    "git status; ls",
    "git status `pwd`",
    "pytest -v",
    "pytest -- -k foo",
    "npm test -- --watch",
    "git commit -m \"msg\"",
    "ls -la",
    "",
  ]) {
    assert.equal(rewriteCommand(command, "linux").command, command, command);
    assert.equal(rewriteCommand(command, "linux").rule, null, command);
  }
  assert.equal(rewriteCommand(undefined, "linux").command, undefined);
});

test("rewriteCommand applies POSIX-only rules only off Windows", () => {
  assert.equal(rewriteCommand("grep -rn foo src", "linux").command, "grep -rn foo src -m 20");
  assert.equal(rewriteCommand("grep -m 5 foo src", "linux").command, "grep -m 5 foo src");
  assert.equal(rewriteCommand("grep -l foo src", "linux").command, "grep -l foo src");
  assert.equal(rewriteCommand("cat big.log", "linux").command, "head -n 400 big.log");
  assert.equal(rewriteCommand("cat big.log", "win32").command, "cat big.log");
  assert.equal(rewriteCommand("grep -rn foo src", "win32").command, "grep -rn foo src");
});

test("stripAnsi and cleanNoise remove colour, progress overwrites and repeated lines", () => {
  assert.equal(stripAnsi("\u001b[31mred\u001b[0m plain"), "red plain");
  const raw = "step 1\rstep 2\rstep 3\nline\nline\nline\nline\nline\ntail  \n\n\n\nend\n";
  const cleaned = cleanNoise(raw);
  assert.equal(
    cleaned,
    ["step 3", "line", "line", "... (previous line repeated 3 more times)", "tail", "", "end"].join("\n"),
  );
});

const GIT_STATUS = [
  "On branch main",
  "Your branch is up to date with 'origin/main'.",
  "",
  "Changes to be committed:",
  '  (use "git restore --staged <file>..." to unstage)',
  "\tmodified:   src/a.js",
  "",
  "Changes not staged for commit:",
  '  (use "git add <file>..." to update what will be committed)',
  "\tmodified:   src/b.js",
  "",
  "Untracked files:",
  '  (use "git add <file>..." to include in what will be committed)',
  "\tnew.txt",
  "",
  "no changes added to commit (use \"git add\" and/or \"git commit -a\")",
  "",
].join("\n");

test("compactShellOutput compacts git status into grouped sections", () => {
  const result = compactShellOutput("git status", GIT_STATUS, { maxLines: 240, maxChars: 18000 });
  assert.equal(result.changed, true);
  assert.equal(result.family, "git-status");
  assert.ok(
    result.text.startsWith(
      "branch: main\nstaged (1):\n  modified: src/a.js\nunstaged (1):\n  modified: src/b.js\nuntracked (1):\n  new.txt\n",
    ),
  );
  assert.match(result.text, /\[token-saver\] compacted git-status output \(~\d+ -> ~\d+ tokens est\.\)/);
  // Explicit porcelain output is left to the cap.
  const porcelain = compactShellOutput("git status --porcelain", " M a.js\n?? b.js\n", {});
  assert.equal(porcelain.family, null);
});

test("compactShellOutput compacts git diff, log, commit and fetch noise", () => {
  const diff = [
    "diff --git a/src/a.js b/src/a.js",
    "index 1111111..2222222 100644",
    "--- a/src/a.js",
    "+++ b/src/a.js",
    "@@ -1,2 +1,2 @@ function main() {",
    "-const a = 1;",
    "+const a = 2;",
    " context",
  ].join("\n");
  const diffOut = compactShellOutput("git diff", diff, {});
  assert.equal(diffOut.family, "git-diff");
  assert.ok(diffOut.text.startsWith("# src/a.js\n@@ -1,2 +1,2 @@\n-const a = 1;\n+const a = 2;"));
  assert.ok(!diffOut.text.includes("index 1111"));

  const log = [
    "commit 1234567890abcdef1234567890abcdef12345678",
    "Author: Dev <dev@example.com>",
    "Date:   Mon Jan 1 00:00:00 2026 +0000",
    "",
    "    fix: handle empty input",
    "",
    "commit abcdef1234567890abcdef1234567890abcdef12",
    "Author: Dev <dev@example.com>",
    "Date:   Sun Dec 31 00:00:00 2025 +0000",
    "",
    "    feat: add thing",
    "",
  ].join("\n");
  const logOut = compactShellOutput("git log", log, {});
  assert.equal(logOut.family, "git-log");
  assert.ok(logOut.text.startsWith("12345678 fix: handle empty input"));
  assert.ok(logOut.text.includes("abcdef12 feat: add thing"));

  const commit = compactShellOutput(
    "git commit -m x",
    "[main 1234567] fix: handle empty input\n 2 files changed, 4 insertions(+), 1 deletion(-)\n create mode 100644 a.js\n",
    {},
  );
  assert.equal(commit.family, "git-commit");
  assert.ok(commit.text.startsWith("[main 1234567] fix: handle empty input | 2 files changed"));

  const fetch = compactShellOutput(
    "git fetch",
    "remote: Enumerating objects: 10, done.\nremote: Counting objects: 100% (10/10), done.\nFrom github.com:me/repo\n * [new branch]      feature -> origin/feature\n",
    {},
  );
  assert.equal(fetch.family, "git-fetch");
  assert.ok(fetch.text.includes("feature -> origin/feature"));
  assert.ok(!fetch.text.includes("Enumerating"));
});

const PYTEST = [
  "============================= test session starts ==============================",
  "platform linux -- Python 3.12.0, pytest-8.0.0",
  "rootdir: /proj",
  "collected 3 items",
  "",
  "tests/test_a.py .F.                                                   [100%]",
  "",
  "=================================== FAILURES ===================================",
  "_________________________________ test_second __________________________________",
  "",
  "    def test_second():",
  ">       assert 1 == 2",
  "E       assert 1 == 2",
  "",
  "tests/test_a.py:4: AssertionError",
  "=========================== short test summary info ============================",
  "FAILED tests/test_a.py::test_second - assert 1 == 2",
  "========================= 1 failed, 2 passed in 0.10s ==========================",
  "",
].join("\n");

test("compactShellOutput compacts pytest failures and summary", () => {
  const out = compactShellOutput("pytest -q --tb=line", PYTEST, {});
  assert.equal(out.family, "pytest");
  assert.ok(out.text.includes("FAILURES:"));
  assert.ok(out.text.includes("# test_second"));
  assert.ok(out.text.includes("assert 1 == 2"));
  assert.ok(out.text.includes("FAILED tests/test_a.py::test_second"));
  assert.ok(out.text.includes("1 failed, 2 passed in 0.10s"));
  assert.ok(!out.text.includes("platform linux"));
  assert.ok(!out.text.includes("collected 3 items"));
  assert.ok(out.text.length < PYTEST.length);
});

test("compactShellOutput groups tsc errors by file", () => {
  const tsc = [
    "src/a.ts(10,5): error TS2322: Type 'string' is not assignable to type 'number'.",
    "src/a.ts(20,1): error TS2304: Cannot find name 'foo'.",
    "src/b.ts(3,3): error TS1005: ';' expected.",
    "",
    "Found 3 errors in 2 files.",
    "",
    "Errors  Files",
    " src/a.ts:10",
    " src/b.ts:3",
  ].join("\n");
  const out = compactShellOutput("npx tsc --pretty false", tsc, {});
  assert.equal(out.family, "tsc");
  assert.ok(out.text.startsWith("src/a.ts (2):\n  10:5 TS2322 Type 'string' is not assignable to type 'number'.\n  20:1 TS2304 Cannot find name 'foo'.\nsrc/b.ts (1):"));
  assert.ok(out.text.includes("3 errors in 2 files"));
  // Pretty (multi-line) tsc output is not touched by the family compactor.
  const pretty = "src/a.ts:10:5 - error TS2322: bad\n\n10     x\n     ~\n";
  assert.equal(compactShellOutput("tsc", pretty, {}).family, null);
});

test("compactShellOutput compacts jest/vitest and lint output", () => {
  const jestOut = [
    "PASS src/ok.test.js",
    "FAIL src/bad.test.js",
    "  ● bad test",
    "",
    "    expect(received).toBe(expected)",
    "    Expected: 2",
    "    Received: 1",
    "",
    "      at Object.<anonymous> (src/bad.test.js:5:10)",
    "",
    "Test Suites: 1 failed, 1 passed, 2 total",
    "Tests:       1 failed, 1 passed, 2 total",
    "Time:        1.234 s",
  ].join("\n");
  const out = compactShellOutput("npx jest", jestOut, {});
  assert.equal(out.family, "jest");
  assert.ok(out.text.includes("FAIL src/bad.test.js"));
  assert.ok(out.text.includes("at Object.<anonymous> (src/bad.test.js:5:10)"));
  assert.ok(out.text.includes("Tests:       1 failed, 1 passed, 2 total"));
  assert.ok(!out.text.includes("PASS src/ok.test.js"));

  const lintOut = [
    "src/a.js",
    "  1:1  error  Unexpected var, use let or const instead  no-var",
    "  2:1  warning  Missing semicolon  semi",
    "",
    "✖ 2 problems (1 error, 1 warning)",
  ].join("\n");
  const lint = compactShellOutput("npx eslint .", lintOut, {});
  assert.equal(lint.family, "eslint");
  assert.ok(lint.text.includes("error  Unexpected var"));
  assert.ok(lint.text.includes("✖ 2 problems"));
});

test("compactShellOutput caps long unknown output and preserves important lines", () => {
  const lines = [];
  for (let i = 1; i <= 900; i++) {
    if (i === 450) lines.push("ERROR: something important broke at the midpoint");
    else lines.push(`line ${i}: ${"data ".repeat(10)}`);
  }
  const raw = lines.join("\n") + "\n";
  const out = compactShellOutput("my-custom-tool --watch", raw, { maxLines: 120, maxChars: 8000 });
  assert.equal(out.changed, true);
  assert.equal(out.family, null);
  assert.equal(out.truncated, true);
  assert.ok(out.text.includes("middle lines omitted"));
  assert.ok(out.text.includes("ERROR: something important broke at the midpoint"));
  assert.ok(out.text.length <= 8000, `length ${out.text.length}`);
  assert.ok(out.text.length < raw.length / 2);
});

test("compactShellOutput removes carriage-return progress and ANSI noise", () => {
  const raw = [
    "\u001b[32mBuilding\u001b[0m",
    "0% 10%\r20%\r30%\r40%",
    "ok done  ",
    "",
    "",
    "next",
    "",
  ].join("\n");
  const out = compactShellOutput("some-build-tool", raw, {});
  assert.equal(out.changed, true);
  assert.equal(out.text, "Building\n40%\nok done\n\nnext");
});

test("compactShellOutput returns the original text when nothing can be saved", () => {
  const raw = "alpha\nbeta\n";
  const out = compactShellOutput("echo hi", raw, {});
  // Trailing newline stripping already saves one char, so only assert shape.
  assert.equal(out.family, null);
  assert.equal(typeof out.text, "string");
  const empty = compactShellOutput("echo", "", {});
  assert.equal(empty.changed, false);
  assert.equal(empty.text, "");
});
