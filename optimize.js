// Pure optimization helpers for the "slim" and "shell filter" layers.
// No OpenCode imports so everything here is unit-testable with plain Node.
//
// Shell compactors are an independent JavaScript adaptation of ideas from
// Token Savior (Mibayy/token-savior, MIT) and opencode-snip (MIT).

import { relative, isAbsolute, resolve, normalize } from "node:path";

export const SLIM_DESCRIPTIONS = Object.freeze({
  read: "Read a file, directory, image, or PDF. Text lines are prefixed `N: `; use offset/limit for large files. Prefer one larger read over many slices, and grep to locate content.",
  edit: "Replace exact text in a file (`oldString` must be unique unless `replaceAll`). Omit read's `N: ` prefixes; `oldString` may also be a line range like `55-64`. Preserve indentation.",
  patch:
    "Edit files with a patch.\n*** Begin Patch\n*** Add File: path\n+lines\n*** Update File: path\n@@ context\n-old\n+new\n*** Delete File: path\n*** Move to: path\n*** End Patch",
  write: "Create or overwrite a file (parent directories are created). Use edit for partial changes.",
  shell:
    "Run a shell command (Windows PowerShell). Prefer dedicated tools when possible. Large output is truncated automatically; commands exceeding their timeout move to the background.",
  grep: "Search file contents with ripgrep regex or literal text. Returns paths, line numbers, and previews; narrow with `path` or `include`.",
  glob: "Find file paths by glob pattern, e.g. `**/*.ts` or `src/**/*.tsx`.",
  webfetch: "Fetch an HTTP(S) URL as markdown (default), text, or HTML. Read-only; large results may be previewed.",
  websearch: "Search the web for current information beyond the model's knowledge cutoff. The current year is 2026.",
});

export function slimDescriptionFor(toolId) {
  return Object.prototype.hasOwnProperty.call(SLIM_DESCRIPTIONS, toolId) ? SLIM_DESCRIPTIONS[toolId] : null;
}

// ---------------------------------------------------------------------------
// Read / edit output compaction

function toPosix(value) {
  return value.replace(/\\/g, "/");
}

export function displayPath(filePath, directory) {
  if (!filePath) return "";
  const abs = isAbsolute(filePath) ? normalize(filePath) : resolve(directory, filePath);
  const root = normalize(directory);
  let rel = relative(root, abs);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) {
    if (rel === "") rel = ".";
    else return toPosix(filePath);
  }
  return toPosix(rel);
}

/**
 * Compact OpenCode V2's `Read file <path>, lines A-B\n...` output.
 * Only the header and footer are shortened; file content and line numbers
 * stay intact so the model can still edit precisely.
 */
export function compactReadOutput(text, directory) {
  if (typeof text !== "string" || text.length === 0) {
    return { changed: false, text, originalChars: 0, savedChars: 0 };
  }
  const originalChars = text.length;
  const match = /^Read file (.+?), lines (\d+)-(\d+)\r?\n/.exec(text);
  if (!match) return { changed: false, text, originalChars, savedChars: 0 };

  const [, rawPath, start, end] = match;
  const shown = displayPath(rawPath, directory || process.cwd());
  if (!shown || shown.startsWith("..")) return { changed: false, text, originalChars, savedChars: 0 };
  const header = `${shown}:${start}-${end}\n`;
  let next = header + text.slice(match[0].length);
  next = next.replace(/\r?\n(?:\r?\n)?\(End of file - total \d+ lines\)\s*$/, "\n");
  next = next.replace(/[ \t]+$/gm, "");
  if (next.length >= originalChars) return { changed: false, text, originalChars, savedChars: 0 };
  return { changed: true, text: next, originalChars, savedChars: originalChars - next.length };
}

/** Parse a `Read file <path>, lines A-B` result into path/range/body (footer stripped). */
export function parseReadOutput(text) {
  if (typeof text !== "string") return null;
  const match = /^Read file (.+?), lines (\d+)-(\d+)\r?\n/.exec(text);
  if (!match) return null;
  let body = text.slice(match[0].length);
  body = body.replace(/\r?\n(?:\r?\n)?\(End of file - total \d+ lines\)\s*$/, "\n").replace(/\r\n/g, "\n");
  return { path: match[1], start: Number(match[2]), end: Number(match[3]), body };
}

/**
 * Diff a repeated read against the previous read of the same path+range.
 * Returns an unchanged placeholder or a compact +/- diff, or null when the
 * inputs are not comparable / the diff would not be shorter than the read.
 */
export function buildDiffReadResult(previousText, currentText) {
  const prev = parseReadOutput(previousText);
  const cur = parseReadOutput(currentText);
  if (!prev || !cur) return null;
  if (prev.path !== cur.path || prev.start !== cur.start || prev.end !== cur.end) return null;
  const label = `${cur.path}:${cur.start}-${cur.end}`;
  if (prev.body === cur.body) {
    const text = `[token-saver] Unchanged since last read of ${label}; identical content is already in context above. Re-run the read if you need it verbatim again.`;
    return { changed: text.length < currentText.length, kind: "unchanged", text, addedLines: 0, removedLines: 0, savedChars: Math.max(0, currentText.length - text.length) };
  }
  const prevLines = prev.body.split("\n");
  const curLines = cur.body.split("\n");
  let prefix = 0;
  while (prefix < prevLines.length && prefix < curLines.length && prevLines[prefix] === curLines[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < prevLines.length - prefix &&
    suffix < curLines.length - prefix &&
    prevLines[prevLines.length - 1 - suffix] === curLines[curLines.length - 1 - suffix]
  ) suffix++;
  const removed = prevLines.slice(prefix, prevLines.length - suffix);
  const added = curLines.slice(prefix, curLines.length - suffix);
  const MAX_DIFF_LINES = 80;
  const diffLines = [];
  for (const line of removed) diffLines.push(`- ${line}`);
  for (const line of added) diffLines.push(`+ ${line}`);
  const omitted = Math.max(0, diffLines.length - MAX_DIFF_LINES);
  const shown = diffLines.slice(0, MAX_DIFF_LINES);
  if (omitted > 0) shown.push(`[... token-saver: ${omitted} more changed line(s) omitted; re-run the read for full content ...]`);
  const text = [
    `[token-saver] ${label} changed since last read (-${removed.length} +${added.length} lines); showing only the diff:`,
    ...shown,
  ].join("\n");
  if (text.length >= currentText.length) {
    return { changed: false, kind: "changed", text: currentText, addedLines: added.length, removedLines: removed.length, savedChars: 0 };
  }
  return { changed: true, kind: "changed", text, addedLines: added.length, removedLines: removed.length, savedChars: currentText.length - text.length };
}

/**
 * Generic compaction for tool results not covered by read/edit/shell:
 * minify JSON when the whole output parses as JSON; otherwise collapse runs
 * of >=3 identical consecutive lines and cap very long outputs head+tail.
 */
export function compactGenericOutput(text, options = {}) {
  if (typeof text !== "string" || text.length === 0) {
    return { changed: false, text, originalChars: 0, savedChars: 0 };
  }
  const originalChars = text.length;
  const trimmed = text.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const minified = JSON.stringify(JSON.parse(trimmed));
      if (minified && minified.length < originalChars) {
        return { changed: true, text: minified, originalChars, savedChars: originalChars - minified.length };
      }
      return { changed: false, text, originalChars, savedChars: 0 };
    } catch {
      // Not actually JSON — fall through to line-based compaction.
    }
  }
  const lines = text.split("\n");
  const collapsed = [];
  let runLine = null;
  let runCount = 0;
  const flush = () => {
    if (runLine === null) return;
    collapsed.push(runCount >= 3 ? `${runLine} (×${runCount})` : runLine);
    if (runCount === 2) collapsed.push(runLine);
    runLine = null;
    runCount = 0;
  };
  for (const line of lines) {
    if (line === runLine) runCount++;
    else {
      flush();
      runLine = line;
      runCount = 1;
    }
  }
  flush();
  let out = collapsed.join("\n");
  const MAX_LINES = Math.max(60, Math.floor(options.maxLines ?? 400) || 400);
  const outLines = out.split("\n");
  if (outLines.length > MAX_LINES) {
    const headCount = Math.floor(MAX_LINES * 0.75);
    const head = outLines.slice(0, headCount);
    const tail = outLines.slice(-(MAX_LINES - headCount));
    out = [...head, `[... token-saver: ${outLines.length - head.length - tail.length} middle lines omitted; re-run narrower for full output ...]`, ...tail].join("\n");
  }
  if (out.length >= originalChars) return { changed: false, text, originalChars, savedChars: 0 };
  return { changed: true, text: out, originalChars, savedChars: originalChars - out.length };
}

export function compactEditOutput(text) {
  if (typeof text !== "string" || text.length === 0) {
    return { changed: false, text, originalChars: 0, savedChars: 0 };
  }
  const originalChars = text.length;
  const trimmed = text.trim();
  if (trimmed === "Edit applied successfully." || trimmed === "Edit applied successfully") {
    return { changed: true, text: "OK", originalChars, savedChars: originalChars - 2 };
  }
  return { changed: false, text, originalChars, savedChars: 0 };
}

// ---------------------------------------------------------------------------
// Shell command rewriting (conservative; mirrors Token Savior's PreToolUse rules)

const UNSAFE_FRAGMENTS = ["|", ">", "<", "&&", "||", ";", "$(", "`"];
const VERBOSE_TOKENS = new Set(["-v", "-vv", "-vvv", "--verbose"]);

/** Minimal POSIX-like tokenizer used only for safe token inspection. */
export function tokenizeCommand(command) {
  const tokens = [];
  let current = "";
  let quote = null;
  let hasToken = false;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === "\\" && quote === '"' && i + 1 < command.length) {
        current += command[++i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        tokens.push(current);
        current = "";
        hasToken = false;
      }
      continue;
    }
    hasToken = true;
    if (ch === "\\" && i + 1 < command.length) current += command[++i];
    else current += ch;
  }
  if (hasToken) tokens.push(current);
  return tokens;
}

function quoteToken(token) {
  if (token === "") return "''";
  if (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(token)) return token;
  return `"${token.replace(/"/g, '\\"')}"`;
}

function hasFlag(tokens, ...flags) {
  const set = new Set(flags);
  return tokens.some((token) => {
    if (set.has(token)) return true;
    const eq = token.indexOf("=");
    return eq > 0 && set.has(token.slice(0, eq));
  });
}

function shortFlagLetters(tokens) {
  const letters = new Set();
  for (const token of tokens) {
    if (!token.startsWith("-") || token.startsWith("--") || token.length <= 1) continue;
    for (const ch of token.slice(1)) {
      if (!/[A-Za-z]/.test(ch)) break;
      letters.add(ch);
    }
  }
  return letters;
}

const PYTEST_RUNNERS = new Set(["uv", "poetry", "hatch", "pdm", "rye", "pipenv"]);
const PYTHON_EXE_RE = /^(?:\S*[/\\])?python[0-9.]*(?:\.exe)?$/i;

function startsWith(tokens, ...prefix) {
  return tokens.length >= prefix.length && prefix.every((part, index) => tokens[index] === part);
}

/**
 * Rewrite a conservative set of commands before they run, so less noise is
 * produced in the first place. Commands containing shell composition are left
 * completely untouched. On Windows, POSIX-only rules (`grep -m`, `head`) are
 * skipped; git/pytest/tsc/cargo/npm/gh/docker rules work everywhere.
 */
export function rewriteCommand(command, platform = process.platform) {
  if (typeof command !== "string") return { command, reason: null, rule: null };
  const stripped = command.trim();
  if (!stripped) return { command, reason: null, rule: null };
  if (UNSAFE_FRAGMENTS.some((fragment) => stripped.includes(fragment))) {
    return { command, reason: null, rule: null };
  }
  const tokens = tokenizeCommand(stripped);
  if (tokens.length === 0 || tokens.includes("--")) return { command, reason: null, rule: null };
  if (tokens.some((token) => VERBOSE_TOKENS.has(token))) return { command, reason: null, rule: null };

  const unchanged = { command, reason: null, rule: null };
  const done = (next, rule, reason) =>
    next && next !== stripped ? { command: next, reason, rule } : unchanged;

  // git status
  if (tokens.length === 2 && tokens[0] === "git" && tokens[1] === "status") {
    return done("git status --porcelain=v2 --branch", "git-status", "denser git status");
  }

  // git diff (do not add --stat; keep the actual patch)
  if (startsWith(tokens, "git", "diff")) {
    const rest = tokens.slice(2);
    const safeFlags = new Set(["--staged", "--cached"]);
    const safe = rest.every((token) => !token.startsWith("-") || safeFlags.has(token));
    if (safe) {
      const tail = rest.map(quoteToken).join(" ");
      return done(`git diff --no-color${tail ? ` ${tail}` : ""}`, "git-diff", "strip ANSI colour from git diff");
    }
  }

  // git log
  if (startsWith(tokens, "git", "log")) {
    const rest = tokens.slice(2);
    let valid = rest.length === 0;
    let count = 20;
    if (rest.length === 2 && ["-n", "--max-count"].includes(rest[0]) && /^\d+$/.test(rest[1])) {
      valid = true;
      count = Number(rest[1]);
    } else if (rest.length === 1) {
      const m = /^(?:-n|--max-count=)(\d+)$/.exec(rest[0]);
      if (m) {
        valid = true;
        count = Number(m[1]);
      }
    }
    if (valid) {
      return done(`git log --oneline --decorate -n ${count}`, "git-log", "one line per commit");
    }
  }

  // tsc
  if (tokens.length === 1 && tokens[0] === "tsc") {
    return done("tsc --pretty false", "tsc", "plain tsc diagnostics");
  }
  if (tokens.length === 2 && tokens[0] === "npx" && tokens[1] === "tsc") {
    return done("npx tsc --pretty false", "tsc", "plain tsc diagnostics");
  }

  // pytest and wrappers
  {
    let rest = null;
    if (tokens[0] === "pytest") rest = tokens.slice(1);
    else if (tokens.length >= 3 && PYTEST_RUNNERS.has(tokens[0]) && tokens[1] === "run" && tokens[2] === "pytest") {
      rest = tokens.slice(3);
    } else if (tokens.length >= 3 && PYTHON_EXE_RE.test(tokens[0]) && tokens[1] === "-m" && tokens[2] === "pytest") {
      rest = tokens.slice(3);
    }
    if (rest && !hasFlag(rest, "-q", "--quiet", "-v", "-vv", "--verbose", "--tb")) {
      return done(`${stripped} -q --tb=line`, "pytest", "quiet pytest with one-line tracebacks");
    }
  }

  // npm / yarn / pnpm test
  if (
    (tokens.length === 2 && ["npm", "yarn", "pnpm"].includes(tokens[0]) && tokens[1] === "test")
  ) {
    return done(`${stripped} --silent`, "js-test", "silence package-manager setup noise");
  }

  // cargo test
  if (startsWith(tokens, "cargo", "test") && !hasFlag(tokens.slice(2), "-q", "--quiet", "-v", "--verbose")) {
    return done(`${stripped} --quiet`, "cargo-test", "quiet cargo test");
  }

  // gh run watch / pr list
  if (startsWith(tokens, "gh", "run", "watch") && !hasFlag(tokens, "--exit-status")) {
    return done(`${stripped} --exit-status`, "gh-run-watch", "propagate gh run exit status");
  }
  if (startsWith(tokens, "gh", "pr", "list") && !hasFlag(tokens, "-L", "--limit")) {
    return done(`${stripped} --limit 30`, "gh-pr-list", "cap gh pr list");
  }

  // docker ps
  if (startsWith(tokens, "docker", "ps") && !hasFlag(tokens, "--format", "-q", "--quiet")) {
    return done(
      `${stripped} --format "table {{.Names}}\\t{{.Image}}\\t{{.Status}}"`,
      "docker-ps",
      "compact docker ps columns",
    );
  }

  // POSIX-only rules
  if (platform !== "win32") {
    if (
      ["grep", "egrep", "fgrep", "rg"].includes(tokens[0]) &&
      !(shortFlagLetters(tokens.slice(1)).has("m") ||
        ["c", "l", "L", "q", "o"].some((letter) => shortFlagLetters(tokens.slice(1)).has(letter))) &&
      !hasFlag(tokens, "--max-count", "--count", "--files-with-matches", "--files-without-match", "--quiet", "--only-matching")
    ) {
      return done(`${stripped} -m 20`, "grep-cap", "cap grep matches per file");
    }
    if (tokens.length === 2 && tokens[0] === "cat" && !tokens[1].startsWith("-")) {
      return done(`head -n 400 ${quoteToken(tokens[1])}`, "cat-cap", "cap whole-file cat");
    }
  }

  return unchanged;
}

// ---------------------------------------------------------------------------
// Shell output compaction

const ANSI_RE = new RegExp(
  "[\\u001B\\u009B][[\\]()#;?]*(?:(?:[0-9]{1,4}(?:;[0-9]{0,4})*)?[0-9A-ORZcf-nqry=><]|[0-9A-Za-z]|(?:[\\u001B\\u009B][\\u005B\\u005D])[^\\u0007\\u001B]*[\\u0007\\u001B])",
  "g",
);
const IMPORTANT_LINE_RE = /(error|failed|failure|exception|traceback|panic|fatal|assert\b|warning|warn\b|✖|✗|×|\bFAIL\b|\bERROR\b|\bWARN\b)/i;

export function stripAnsi(text) {
  return text.replace(ANSI_RE, "");
}

function stripCarriageReturns(line) {
  if (!line.includes("\r")) return line;
  const parts = line.split("\r").filter((part) => part.length > 0);
  return parts.length ? parts[parts.length - 1] : "";
}

/** Drop ANSI colour, progress-bar overwrites, trailing spaces, blank runs and long repeats. */
export function cleanNoise(text) {
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  const lines = [];
  let blank = 0;
  let previous = null;
  let run = 0;
  const flushRun = () => {
    if (run > 2 && previous !== null) {
      // run-1 uniques already emitted; keep max 2 of an identical run.
      const extra = run - 2;
      if (extra > 0) lines.push(`... (previous line repeated ${extra} more time${extra === 1 ? "" : "s"})`);
    }
    run = 0;
  };
  for (const raw of rawLines) {
    let line = stripCarriageReturns(raw);
    line = stripAnsi(line).replace(/[ \t]+$/g, "");
    if (line === "") {
      flushRun();
      previous = null;
      blank++;
      if (blank <= 1) lines.push("");
      continue;
    }
    blank = 0;
    if (line === previous) {
      run++;
      if (run <= 2) lines.push(line);
      continue;
    }
    flushRun();
    previous = line;
    run = 1;
    lines.push(line);
  }
  flushRun();
  while (lines.length && lines[lines.length - 1] === "") lines.pop();
  return lines.join("\n");
}

function pickMeaningfulSegment(command) {
  if (typeof command !== "string" || !command.trim()) return "";
  // Split on common command separators while keeping quoted text roughly intact.
  let best = "";
  let current = "";
  let quote = null;
  for (let i = 0; i < command.length; i++) {
    const ch = command[i];
    if (quote) {
      current += ch;
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      current += ch;
      continue;
    }
    const two = command.slice(i, i + 2);
    if (two === "&&" || two === "||") {
      if (current.trim()) best = current.trim();
      current = "";
      i++;
      continue;
    }
    if (ch === ";" || ch === "\n") {
      if (current.trim()) best = current.trim();
      current = "";
      continue;
    }
    current += ch;
  }
  if (current.trim()) best = current.trim();
  return best;
}

function commandFamily(command) {
  const segment = pickMeaningfulSegment(command);
  if (!segment) return null;
  const tokens = tokenizeCommand(segment);
  if (!tokens.length) return null;
  // Skip env assignments and common prefixes.
  let i = 0;
  while (i < tokens.length && (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[i]) || tokens[i] === "sudo" || tokens[i] === "env")) i++;
  const t = tokens.slice(i);
  if (!t.length) return null;

  const lower = t.map((token) => token.toLowerCase());
  if (t[0] === "git") {
    if (t[1] === "status") return "git-status";
    if (t[1] === "diff" || t[1] === "show") return "git-diff";
    if (t[1] === "log") return "git-log";
    if (t[1] === "fetch") return "git-fetch";
    if (["push", "pull", "clone"].includes(t[1])) return "git-transfer";
    if (t[1] === "commit") return "git-commit";
    if (t[1] === "branch") return "git-branch";
    return null;
  }
  if (lower[0] === "pytest") return "pytest";
  if (["uv", "poetry", "hatch", "pdm", "rye", "pipenv"].includes(lower[0]) && lower[1] === "run" && lower[2] === "pytest") return "pytest";
  if (/^(?:\S*[/\\])?python[0-9.]*(?:\.exe)?$/.test(lower[0]) && lower[1] === "-m" && lower[2] === "pytest") return "pytest";
  if (lower[0] === "tsc") return "tsc";
  if (lower[0] === "npx" && lower[1] === "tsc") return "tsc";
  if ((lower[0] === "pnpm" || lower[0] === "yarn") && (lower[1] === "tsc" || lower[1] === "typecheck" || (lower[1] === "run" && (lower[2] === "tsc" || lower[2] === "typecheck")))) return "tsc";
  if (lower[0] === "jest" || ((lower[0] === "npx" || lower[0] === "yarn") && lower[1] === "jest") || (lower[0] === "pnpm" && (lower[1] === "jest" || ((lower[1] === "exec" || lower[1] === "dlx" || lower[1] === "run") && lower[2] === "jest")))) return "jest";
  if (lower[0] === "vitest" || ((lower[0] === "npx" || lower[0] === "yarn") && lower[1] === "vitest") || (lower[0] === "pnpm" && (lower[1] === "vitest" || ((lower[1] === "exec" || lower[1] === "dlx" || lower[1] === "run") && lower[2] === "vitest")))) return "vitest";
  if (lower[0] === "eslint" || ((lower[0] === "npx" || lower[0] === "yarn") && lower[1] === "eslint") || (lower[0] === "pnpm" && (lower[1] === "eslint" || ((lower[1] === "exec" || lower[1] === "run") && lower[2] === "eslint")))) return "eslint";
  if (lower[0] === "biome" || ((lower[0] === "npx" || lower[0] === "pnpm" || lower[0] === "yarn") && lower[1] === "biome")) return "biome";
  if (lower[0] === "cargo" && lower[1] === "test") return "cargo-test";
  return null;
}

function compactGitStatus(text, command) {
  if (/\s(--porcelain|--short|-s\b|-z\b)/.test(command)) return null;
  const staged = [];
  const unstaged = [];
  const untracked = [];
  let branch = "";
  let section = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (line.startsWith("On branch ")) { branch = line.slice("On branch ".length); continue; }
    if (line.startsWith("HEAD detached")) { branch = line; continue; }
    if (/^\s*\(use "git |^\(commit or discard|^no changes added to commit|^nothing to commit|^Your branch is /.test(line)) continue;
    if (trimmed === "Changes to be committed:") { section = "staged"; continue; }
    if (trimmed === "Changes not staged for commit:") { section = "unstaged"; continue; }
    if (trimmed === "Untracked files:") { section = "untracked"; continue; }
    if (!trimmed || section === null) continue;
    if (section === "staged") staged.push(trimmed.replace(/^(modified|new file|deleted|renamed|copied|typechange|both modified):\s+/, "$1: "));
    else if (section === "unstaged") unstaged.push(trimmed.replace(/^(modified|deleted|new file|renamed|typechange|both modified):\s+/, "$1: "));
    else untracked.push(trimmed.replace(/^new file:\s+/, ""));
  }
  const out = [];
  if (branch) out.push(`branch: ${branch}`);
  if (staged.length) out.push(`staged (${staged.length}):`, ...staged.map((e) => `  ${e}`));
  if (unstaged.length) out.push(`unstaged (${unstaged.length}):`, ...unstaged.map((e) => `  ${e}`));
  if (untracked.length) out.push(`untracked (${untracked.length}):`, ...untracked.map((e) => `  ${e}`));
  if (!out.length) out.push("clean");
  return out.join("\n");
}

function compactGitDiff(text, command) {
  if (/\s(--stat|--numstat|--shortstat|--name-only|--name-status|--dirstat|--summary|--raw|--compact-summary)\b/.test(command)) return null;
  const kept = [];
  for (const line of text.split("\n")) {
    if (line.startsWith("diff --git ")) {
      const m = /^diff --git a\/(\S+) b\/\S+/.exec(line);
      kept.push(m ? `# ${m[1]}` : line);
    } else if (line.startsWith("@@")) {
      const m = /^(@@ [^@]+ @@)/.exec(line);
      kept.push(m ? m[1] : line);
    } else if (line.startsWith("+++") || line.startsWith("---") || line.startsWith("index ")) {
      // Redundant with our `# path` header / not useful to the model.
    } else if (line.startsWith("+") || line.startsWith("-")) {
      kept.push(line);
    }
  }
  return kept.length ? kept.join("\n") : null;
}

function compactGitLog(text, command) {
  if (/\s(--oneline|--pretty|--format)\b/.test(command)) return null;
  const out = [];
  let sha = "";
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (raw.startsWith("commit ")) { sha = raw.split(/\s+/)[1]?.slice(0, 8) ?? ""; continue; }
    if (!line || /^(Author|Date|Merge|AuthorDate|Commit|CommitDate):/.test(line)) continue;
    if (sha) { out.push(`${sha} ${line}`); sha = ""; }
  }
  return out.length ? out.join("\n") : null;
}

function compactGitFetch(text) {
  const progress = /^\s*(remote: |Enumerating objects|Counting objects|Compressing objects|Receiving objects|Resolving deltas|Total \d+ \(delta|Unpacking objects|Checking connectivity)/;
  const kept = text.split("\n").map((l) => l.trim()).filter((l) => l && !progress.test(l));
  return kept.length ? kept.join("\n") : "ok";
}

function compactGitTransfer(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const ref = lines.find((l) => l.includes("->")) ?? lines.find((l) => /^(Everything up-to-date|Already up to date|Cloning into|fatal:|error:)/i.test(l));
  const to = lines.find((l) => l.startsWith("To ") || l.startsWith("From "));
  if (ref) return `${to ? `${to} ` : ""}ok ${ref}`;
  return lines.length ? `ok ${lines[lines.length - 1]}` : "ok";
}

function compactGitCommit(text) {
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  if (!lines.length) return "ok";
  const head = lines.find((l) => /^\[[^\]]+\]/.test(l)) ?? lines[0];
  const stats = lines.find((l) => l.includes("changed") && /insertion|deletion/.test(l));
  return stats ? `${head} | ${stats}` : head;
}

function compactGitBranch(text) {
  const kept = text.split("\n").map((l) => stripAnsi(l).replace(/\s+$/g, "")).filter((l) => l.trim());
  if (kept.length > 20) {
    const extra = kept.length - 15;
    return [...kept.slice(0, 15), `(${extra} more)`].join("\n");
  }
  return kept.length ? kept.join("\n") : null;
}

function compactPytest(text) {
  const out = [];
  let inFailures = false;
  let block = [];
  const flush = () => {
    if (!block.length) return;
    const headerMatch = /^_+\s+(.*?)\s+_+$/.exec(block[0]);
    out.push(headerMatch ? `# ${headerMatch[1]}` : block[0]);
    const tail = block.slice(1).filter((line) => line.trim() && !/^[_\-\s=]+$/.test(line.trim())).slice(-3);
    out.push(...tail);
    block = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (trimmed.startsWith("=") && trimmed.includes("FAILURES")) { inFailures = true; out.push("FAILURES:"); continue; }
    if (trimmed.startsWith("=") && trimmed.toLowerCase().includes("short test summary")) { inFailures = false; flush(); continue; }
    if (trimmed.startsWith("=") && /(passed|failed|\berror\b)/i.test(trimmed)) {
      inFailures = false; flush();
      const m = /^=+\s*(.*?)\s*=+$/.exec(trimmed);
      out.push(m ? m[1] : trimmed);
      continue;
    }
    if (inFailures) {
      if (/^_+\s+\S.*\s+_+$/.test(trimmed)) { flush(); block.push(trimmed); continue; }
      if (block.length) block.push(line);
      continue;
    }
    if (/^(FAILED|ERROR)\s/.test(trimmed)) { out.push(trimmed); continue; }
    if (/^.+\.py\s+[.FsExX]+\s*(\[\s*\d+%\])?\s*$/.test(trimmed)) continue;
    if (/^(platform |rootdir:|plugins:|collected |={2,}.*test session)/.test(trimmed)) continue;
    if (/^[_\-\s=]+$/.test(trimmed)) continue;
  }
  flush();
  return out.length ? out.join("\n") : null;
}

function compactTsc(text) {
  const byFile = new Map();
  let total = 0;
  const re = /^(.+?)\((\d+),(\d+)\):\s+error\s+(TS\d+):\s+(.+)$/;
  for (const raw of text.split("\n")) {
    const m = re.exec(raw.trim());
    if (!m) continue;
    total++;
    const list = byFile.get(m[1]) ?? [];
    list.push(`  ${m[2]}:${m[3]} ${m[4]} ${m[5]}`);
    byFile.set(m[1], list);
  }
  if (!total) return null;
  const out = [];
  for (const [file, errors] of byFile) {
    out.push(`${file} (${errors.length}):`, ...errors);
  }
  out.push(`${total} errors in ${byFile.size} files`);
  return out.join("\n");
}

function compactJestLike(text, isVitest = false) {
  const out = [];
  let inFailBlock = false;
  let failBlock = [];
  const failFiles = [];
  const summaryKeys = ["Tests:", "Test Suites:", "Snapshots:", "Time:", "Ran all test suites", "Duration", "Start at", "Test Files"];
  const isNoise = (s) => !s || /^[?=>_\-=\s]+$/.test(s);
  const flush = () => {
    if (!failBlock.length) return;
    const kept = [];
    for (const ln of failBlock) {
      const s = ln.trim();
      if (isNoise(s)) continue;
      if (/^>?\s*\d+\s*\|/.test(s)) continue;
      if (/^\|?\s*\^+\s*$/.test(s)) continue;
      if (/^(at\s+|❯\s+|✕\s+|×\s+)/.test(s)) { kept.push(s); continue; }
      kept.push(s);
    }
    out.push(...kept.slice(0, 6));
    failBlock = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (/^\s*(PASS|✓|√)\s+/.test(line)) {
      if (inFailBlock) { flush(); inFailBlock = false; }
      continue;
    }
    if (/^\s*(FAIL|×|✕)\s+/.test(line)) {
      if (inFailBlock) flush();
      const m = /^\s*(?:FAIL|×|✕)\s+(\S+)/.exec(line);
      if (m) failFiles.push(m[1]);
      out.push(trimmed);
      inFailBlock = true;
      continue;
    }
    if (summaryKeys.some((k) => trimmed.startsWith(k))) {
      if (inFailBlock) { flush(); inFailBlock = false; }
      out.push(trimmed);
      continue;
    }
    if (inFailBlock) failBlock.push(line);
  }
  if (inFailBlock) flush();
  if (!out.length) {
    const passLine = text.split("\n").find((l) => /\bpassed\b/i.test(l) && !/\bfailed\b/i.test(l));
    return passLine ? passLine.trim() : "ok";
  }
  if (failFiles.length > 1) return `failed files (${failFiles.length}): ${failFiles.join(", ")}\n${out.join("\n")}`;
  return out.join("\n");
}

function compactLint(text) {
  const kept = [];
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (/(error|warning|✖|✗|×|problem|passed|failed|checked|fixed)/i.test(trimmed) || /^\d+:\d+/.test(trimmed)) {
      kept.push(line);
    }
  }
  return kept.length ? kept.join("\n") : null;
}

function compactCargoTest(text) {
  const out = [];
  let skipped = 0;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/g, "");
    const trimmed = line.trim();
    if (/^test .+ \.\.\. ok$/.test(trimmed)) { skipped++; continue; }
    if (/^(Compiling|Finished|Running|Doc-tests|Blocking waiting|Downloaded|Downloading|Updating|Locking)/.test(trimmed)) continue;
    if (trimmed) out.push(line);
  }
  if (skipped > 0) {
    const insertAt = out.findIndex((l) => /^test result:/.test(l.trim()));
    const note = `... ${skipped} passing test${skipped === 1 ? "" : "s"} omitted`;
    if (insertAt >= 0) out.splice(insertAt, 0, note);
    else out.push(note);
  }
  return out.length ? out.join("\n") : null;
}

function appendMarker(text, family, originalChars) {
  const originalTokens = Math.ceil(originalChars / 4);
  const finalTokens = Math.ceil(text.length / 4);
  if (originalChars - text.length < 120) return text;
  return `${text}\n[token-saver] compacted ${family} output (~${originalTokens} -> ~${finalTokens} tokens est.)`;
}

function capOutput(text, maxLines, maxChars) {
  const lines = text.split("\n");
  if (lines.length <= maxLines && text.length <= maxChars) {
    return { text, truncated: false, omittedLines: 0 };
  }
  const total = lines.length;
  let headCount = Math.max(4, Math.floor(maxLines * 0.35));
  let tailCount = Math.max(4, maxLines - headCount);
  const importantAll = [];
  const inMiddle = (idx) => idx >= headCount && idx < total - tailCount && IMPORTANT_LINE_RE.test(lines[idx]) && lines[idx].length <= 600;
  for (let i = 0; i < total; i++) if (inMiddle(i)) importantAll.push(i);
  // Recompute important lines after head/tail shrink so indices remain valid.
  const build = (h, t) => {
    const head = lines.slice(0, h);
    const tail = lines.slice(Math.max(h, total - t));
    const omittedStart = h;
    const omittedEnd = Math.max(h, total - t);
    const middleImportant = [];
    for (let i = omittedStart; i < omittedEnd && middleImportant.length < 24; i++) {
      if (IMPORTANT_LINE_RE.test(lines[i]) && lines[i].length <= 600) middleImportant.push(lines[i]);
    }
    const omitted = Math.max(0, omittedEnd - omittedStart);
    const marker = `[... token-saver: ${omitted} middle line${omitted === 1 ? "" : "s"} omitted${middleImportant.length ? `; ${middleImportant.length} error/warning line(s) preserved` : ""}; re-run narrower for full output ...]`;
    const body = [...head];
    if (middleImportant.length) body.push(marker, ...middleImportant);
    else if (omitted > 0) body.push(marker);
    body.push(...tail);
    return body.join("\n");
  };
  let result = build(headCount, tailCount);
  let guard = 0;
  while (result.length > maxChars && headCount + tailCount > 8 && guard++ < 20) {
    if (headCount >= tailCount && headCount > 4) headCount = Math.max(4, Math.floor(headCount * 0.8));
    else if (tailCount > 4) tailCount = Math.max(4, Math.floor(tailCount * 0.8));
    else break;
    result = build(headCount, tailCount);
  }
  if (result.length > maxChars) {
    const keep = Math.max(4, maxChars - 180);
    result = `${result.slice(0, Math.floor(keep * 0.7))}\n[... token-saver: output hard-truncated to fit ${maxChars} chars ...]\n${result.slice(-Math.floor(keep * 0.25))}`;
  }
  return { text: result, truncated: true, omittedLines: Math.max(0, total - headCount - tailCount) };
}

const FAILURE_SUMMARY_RE = /(\d+\s+(passed|failed|skipped|errors?)|\bTest Files\b|\bTests\b.*\b(passed|failed)\b|AssertionError|Traceback \(most recent call last\))/i;

/** Keep failure/error/summary lines (plus a little context), collapse repeats. */
function failureOnlyFilter(text) {
  const lines = text.split("\n");
  const total = lines.length;
  const kept = [];
  for (let i = 0; i < total; i++) {
    const line = lines[i];
    const keep = i < 2 || i >= total - 4 || IMPORTANT_LINE_RE.test(line) || FAILURE_SUMMARY_RE.test(line);
    if (!keep) continue;
    const last = kept[kept.length - 1];
    if (last && last.line === line) last.count++;
    else kept.push({ line, count: 1 });
  }
  const body = kept.map((entry) => (entry.count > 1 ? `${entry.line} (×${entry.count})` : entry.line)).join("\n");
  const omitted = total - kept.reduce((sum, entry) => sum + entry.count, 0);
  if (omitted <= 0) return text;
  return `${body}\n[token-saver] failure-only filter: kept ${kept.length} of ${total} lines (${omitted} passed/noise lines omitted)`;
}

/**
 * Compact a shell tool result. Family-specific compactors run first, then a
 * noise-preserving line/char cap is applied. Returns the original text
 * unchanged when no safe reduction is possible.
 */
export function compactShellOutput(command, rawText, options = {}) {
  if (typeof rawText !== "string" || rawText.length === 0) {
    return { changed: false, text: rawText, family: null, originalChars: 0, finalChars: 0, savedChars: 0, truncated: false };
  }
  const originalChars = rawText.length;
  const maxLines = Number.isFinite(options.maxLines) ? Math.max(20, Math.floor(options.maxLines)) : 240;
  const maxChars = Number.isFinite(options.maxChars) ? Math.max(1000, Math.floor(options.maxChars)) : 18000;

  const cleaned = cleanNoise(rawText);
  // If cleaning alone did not shrink and no family matches, still run the cap on the cleaned text.
  const family = commandFamily(command);
  let text = cleaned;
  let usedFamily = null;
  if (family) {
    let candidate = null;
    try {
      if (family === "git-status") candidate = compactGitStatus(cleaned, command);
      else if (family === "git-diff") candidate = compactGitDiff(cleaned, command);
      else if (family === "git-log") candidate = compactGitLog(cleaned, command);
      else if (family === "git-fetch") candidate = compactGitFetch(cleaned);
      else if (family === "git-transfer") candidate = compactGitTransfer(cleaned);
      else if (family === "git-commit") candidate = compactGitCommit(cleaned);
      else if (family === "git-branch") candidate = compactGitBranch(cleaned);
      else if (family === "pytest") candidate = compactPytest(cleaned);
      else if (family === "tsc") candidate = compactTsc(cleaned);
      else if (family === "jest") candidate = compactJestLike(cleaned, false);
      else if (family === "vitest") candidate = compactJestLike(cleaned, true);
      else if (family === "eslint" || family === "biome") candidate = compactLint(cleaned);
      else if (family === "cargo-test") candidate = compactCargoTest(cleaned);
    } catch {
      candidate = null;
    }
    if (candidate && candidate.trim().length > 0 && candidate.length < cleaned.length) {
      text = candidate;
      usedFamily = family;
    }
  }

  if (usedFamily && text.length < cleaned.length) {
    text = appendMarker(text, usedFamily, originalChars);
  }
  const capped = capOutput(text, maxLines, maxChars);
  text = capped.text;

  if (options.failureOnly === true && text.split("\n").length > 40) {
    const filtered = failureOnlyFilter(text);
    if (filtered.length < text.length) {
      text = filtered;
      usedFamily = usedFamily || "failure-only";
    }
  }

  // Normalise the final output to LF; only accept a real reduction.
  if (text.length >= originalChars) {
    return { changed: false, text: rawText, family: usedFamily, originalChars, finalChars: originalChars, savedChars: 0, truncated: false };
  }
  return {
    changed: text !== rawText,
    text,
    family: usedFamily,
    originalChars,
    finalChars: text.length,
    savedChars: originalChars - text.length,
    truncated: capped.truncated,
  };
}
