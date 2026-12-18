# Arc Next

[中文](README.md)

Arc Next is a local-first, single-user writing agent for long-form fiction, shipped as a macOS desktop app. It is built on the nine agent-governance principles of AI Native CRM: the model reasons and proposes changes, the database guards the facts, and the author makes every final decision.

**Iron rule: truth files own the facts · the agent owns the reasoning · the author owns the final decision.**

![Arc Next workbench](docs/arc/screenshots/arc-next-r2-workbench.png)

## Core features

- **Read-only isolation**: model steps only get a read-only database connection; the `claude` / `agy` subscription CLIs run with tools disabled, so the model cannot write to the database or reach the network. It can only submit structured change proposals.
- **Database guards**: SQLite triggers reject any fact or chapter write that lacks a confirmed proposal, and block overwriting history.
- **Atomic confirmation and reversible undo**: confirmation is bound to a content hash and commits in the same transaction as the write; undo appends a reverse commit; chapters edited by hand are protected and never silently overwritten by an undo.
- **Resumable long jobs**: chapter jobs resume after a hard kill at any point; model calls with an unknown outcome are never resent automatically; separate budget breakers for API and subscription usage.
- **Four-way parallel verification**: each chapter is checked against existing facts from several angles before it is saved; failed or interrupted checks are reported as such.
- **Evaluation and bounded self-improvement**: a 40-case eval set, bounded RSI (patches must pass a regression gate), judge calibration, and full traces.
- **Desktop app**: Electron + a separate engine process (`utilityProcess`) + `node:sqlite`, an 8-page workbench UI, signed macOS packaging, and no listening TCP ports at runtime.

## Measured results (local machine, Dec 2026)

| Item | Result |
|---|---|
| Regression | Type check and build pass; all tests pass on both system Node and Electron's bundled Node |
| Hard kill and resume | 81 kill points × 2 runtimes + 200 random kills: 0 corruption, 0 lost confirmed commits |
| Blind quality review | Same premise, 3 chapters: new version wins 2:1 |
| Eval set | Safety set 36/36, held-out set 8/8 |
| 10-chapter endurance | 10 consecutive chapters, 24,347 Chinese characters, about ¥3.81, 0 hard conflicts; identical text after restart, undo and re-confirm |

Detailed reports are in [`docs/arc/`](docs/arc/) (`R0_REPORT.md` to `R5_REPORT.md`, `PROGRESS.md`, `ROADMAP.md`).

## Quick start

Requires macOS (Apple Silicon) and Node.js 24 or later.

```bash
cd arc-next
npm install
npm run dev        # start in development mode
npm test           # run tests
npm run package    # build Arc Next.app
npm run dmg        # build a .dmg
```

Model backends: the locally signed-in `claude` / `agy` subscription CLIs, or an API key (stored in the macOS keychain, never readable by the renderer).

## Layout

```text
arc-next/      main project: src/{main,preload,shared,engine,ui}, tests, trials, scripts
docs/arc/      plans, progress, stage reports, design docs
AGENTS.md      full project guide for coding agents
```

## License

GNU AGPL-3.0-only, see [`LICENSE`](LICENSE).
