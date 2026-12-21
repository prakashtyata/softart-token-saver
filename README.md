# SoftART Token Saver

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![OpenCode](https://img.shields.io/badge/OpenCode-2.6.6%2B-blue)](https://opencode.ai)
[![Node](https://img.shields.io/badge/Node-%3E%3D22-green)](https://nodejs.org)

By [SoftArt](https://softart.com.np) · Source: <https://github.com/prakashtyata/softart-token-saver>

One OpenCode V2 plugin (`softart-token-saver`) that cuts the tokens an agent
sends on every model request — without ever touching stored history.

It combines five layers, switched together with four mode presets from the
band above the composer (`off | lite | full | ultra`):

| Layer | What it does |
| --- | --- |
| **Context pruning** | Replaces redundant outbound tool outputs (duplicates, superseded reads, old errors, over-budget overflow) with short placeholders. Tool-call/tool-result pairing is preserved. |
| **Slim (openslimedit ideas)** | Shorter tool descriptions, compact `read`/`edit` results, and `oldString: "55-64"` line-range expansion for edits. |
| **Shell filter** | Safe command rewrites (`git status` → porcelain, `tsc` quiet, …) plus importance-preserving compaction of noisy shell output (git/pytest/jest/tsc/cargo/docker…). Piped/redirected/chained/verbose commands are left untouched. |
| **Code navigation** | `code_nav` tool: cached symbol outline/search/references over workspace sources — far cheaper than reading whole files. |
| **Project memory** | `memory` tool: persistent per-project JSONL memory (`decision/pattern/bug/command/fact/note`) with progressive disclosure, plus an optional digest injected into the system prompt. |

## Band UI

Above the composer (SoftArt design language — near-black surfaces, violet
`#7F54B3`, green `#00D084`, gradient hairlines, rounded cards):

- **Mode tabs** `off | lite | full | ultra`, wired to the server RPC
  (`setPreset`) and persisted across restarts.
- **Copy** — copies a plain-text savings report.
- **Review** — dialog: tokens saved, savings by strategy, optimizer layers,
  session pulse.
- **Audit** — dialog: every layer, its state and limits, plus suggestions.
- **Board** — side panel: all-time saved, by-layer and by-strategy bars,
  recent sessions.
- **Compact** — runs native `session.compact`.
- Live metrics: **cost**, **tokens**, **saved**, **agent time** (from the
  desktop session, updated as turns run).

## Presets

| | pruning | slim schemas | compact reads/edits | edit ranges | shell rewrite | shell compact | code_nav | memory |
| --- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| off | – | – | – | – | – | – | – | – |
| lite | dedupe+superseded | ✓ | – | – | ✓ | – | – | – |
| full | all (50k budget) | ✓ | ✓ | ✓ | ✓ | 240 lines / 18k chars | ✓ | ✓ (digest ≤8) |
| ultra | all (24k budget) | ✓ | ✓ | ✓ | ✓ | 120 lines / 8k chars | ✓ | ✓ (digest ≤12) |

Explicit config options always layer on top of the selected preset.

## Tools

- `token_saver` — `stats`/`status` report or `set_preset`.
- `code_nav` — `outline | symbol | refs | file | stats` (+ `refresh`).
- `memory` — `index | search | get | add | forget | clear`.

## Safety rules

- Only the **outbound transcript** is modified; stored history is intact.
- Tool-call/tool-result pairing is never broken.
- Provider-executed, running, media and protected-tool results are skipped.
- Legacy `[context-prune]` placeholders are recognised, never pruned twice.
- Disabled/broken layers fail open: the request goes through unchanged.

## Install

Requirements: OpenCode **2.6.6+** (desktop GUI contract 1.22) and Node ≥ 22.
No `npm install` needed — the OpenCode host provides `@opencode/plugin` at
runtime.

### 1. Get the plugin

Clone it into OpenCode's global plugin folder:

```sh
# macOS / Linux
git clone https://github.com/prakashtyata/softart-token-saver ~/.config/opencode/local-plugins/softart-token-saver

# Windows (PowerShell)
git clone https://github.com/prakashtyata/softart-token-saver $env:USERPROFILE\.config\opencode\local-plugins\softart-token-saver
```

### 2. Register it in your global config

Add one entry to the `plugins` array in `~/.config/opencode/opencode.jsonc`
(Windows: `%USERPROFILE%\.config\opencode\opencode.jsonc`):

```jsonc
"plugins": [
  { "package": "./local-plugins/softart-token-saver", "options": { "preset": "full" } }
]
```

Optional alternatives (same folder): any path relative to the config dir, or
an absolute path. To update later: `git pull` inside the cloned folder.

### 3. Reload

Settings → Extensions → Plugins → **Reload** (or restart OpenCode). Approve
the plugin's files if prompted. The band appears above the composer; the
mode you pick there is saved and restored on restart (the config `preset`
only applies until you change it in the band).

Updating: `git pull` in the clone folder, then Reload again.

## Layout

- `index.js` — server plugin: hooks (context, tool transform, execute
  before/after), tools, RPC (`status`, `setPreset`, `stats`).
- `lib.js` — presets/config validation, transcript pruning, stats.
- `optimize.js` — slim descriptions, read/edit compaction, shell
  rewrite/compaction (pure, unit-tested).
- `nav.js` — structural code index (pure).
- `memory.js` — persistent JSONL memory store (pure).
- `gui/init.ts` + `gui/plugin.toml` — band UI, Review/Audit dialogs, Savings
  board panel, commands (contract 1.22).

## Tests

```sh
node --test test/prune.test.js test/optimize.test.js test/nav.test.js test/memory.test.js
```
