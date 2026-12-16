# LogicLift

**Legacy Code Archaeologist & Migration Studio** — a fully local, deterministic tool that reads a legacy PHP / jQuery / Python 2 codebase, explains what it does, maps its structure and risk, migrates it to a modern stack, and proves the migrated code behaves the same with a dual-semantics parity runner.

Runs 100% offline. No API keys, no database, no external services — everything is computed in the browser with deterministic TypeScript engines, so it deploys to Vercel with zero configuration.

## What it does

Four steps, one workflow:

1. **Explore Code** — every file parsed into structure, complexity and health scores; security and technical-debt findings with a one-sentence "Why this matters".
2. **Dependency Map** — files, functions, database tables and sinks as an interactive graph, plus risk tiering and cycles.
3. **Migrate & Verify** — side-by-side legacy/migrated diff for three target stacks (Next.js + Prisma, React + Vite, FastAPI + Pydantic), with an applied-fix ledger, download as a `.zip`, and a parity suite that interprets the legacy program and the migrated program under their own language rules and compares the results case by case.
4. **Readiness Report** — health KPI, risk charts, a strangler-fig migration plan, and a downloadable Markdown blueprint (print / save as PDF).

Ships with three realistic legacy fixtures to explore immediately:

- **POS Cashier** (PHP 5 + MySQL, hardcoded credentials, SQL injection)
- **Classic Order Portal** (jQuery + inline handlers, secret API key, `eval`)
- **Payroll** (Python 2, `os.system`, `eval` on HR input, integer division pitfalls)

Plus a **Custom Workspace** where you can paste or upload your own `.php` / `.js` / `.py` / `.ts` files (persisted in `localStorage`).

## Running locally

Requires Node.js 20+.

```bash
npm install
npm run dev
```

Open http://localhost:3000. If that port is taken, use `npm run dev -- -p 3001`.

Quality checks:

```bash
npm test          # 393 Vitest tests: language core, analyzer, migrator, parity runner, generated code sandbox
npm run lint      # ESLint, zero warnings
npm run build     # production build (also verifies TypeScript)
```

## Deploying to Vercel

Push the repository to GitHub and import it in Vercel. Nothing to configure:

- Framework preset: **Next.js** (auto-detected).
- No environment variables, no build overrides.
- No native binaries, no SQLite, no filesystem writes at runtime — the build output is fully static-safe; the engines run in the browser.

## How verification works

The **parity runner is an interpreter, not a compiler**: it executes the parsed legacy program and the migrated program under the semantics of their own languages (PHP 5 rounding/truthiness, JavaScript coercions, Python 2 integer division) and compares results. It never launches Node, Python, a database, the DOM, or the filesystem — so it is safe to run on untrusted pasted code. The migrated code is also executed for real in a sandboxed test suite where the database, shell and environment are inert recorders.

## Known model limits

Deliberate simplifications of the language models, kept on the safe side:

- The interpreter is for equivalence checking, not a production interpreter; exotic constructs are reported as "not executable" rather than guessed.
- Python 2 division on untyped parameters is surfaced as a parity mismatch (by design — it usually is a real bug).
- `md5` and other legacy runtime calls without a modern equivalent are emitted as loud failing stubs for a human to port.
- The Prisma schema and `.env.example` are inferred scaffolds: review them before connecting a real database.
- Inferred models favour precision over recall — some real findings may go unflagged rather than false positives being raised.
