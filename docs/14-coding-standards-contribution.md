# 14 — Coding standards & contribution

## Repository rules (non-negotiable)

- **Five independent packages** (`api/`, `customer-app/`, `restaurant-app/`, `rider-app/`,
  `admin-panel/`): own `package.json`, lockfile, env, build. No root workspace, no shared packages.
  Cross-app reuse happens **by copying** (ADR-0004) or via the API contract — never by importing
  another app's source.
- **Generated code is read-only:** `*/src/core/api/generated/**` (regenerate with `pnpm gen:api`),
  `api/openapi.json` (regenerate with `pnpm openapi`). Hand edits are overwritten and fail review.
- **Secrets/PII never enter the repo:** `.env*`, service-account JSON, keystores, `*.pem` are
  git-ignored. Public client keys are fine in env examples; server secrets are names-only.
- **Branches:** `main` is deployable (push deploys API/admin/mobile). Feature branches seen in the
  repo follow `feat/…`, `launch/…`, `perf/…`, `seo`; test builds run from `launch/**`/`test-build/**`.
  `main` must not be force-pushed or deleted (ruleset in deployment hardening §9a) — mobile-release
  is the one sanctioned direct pusher (its `[skip ci]` bump commits).
- **Workflows never trigger on `pull_request`** (self-hosted runner). Do not add such triggers.

## Language & tooling per component

| Component | TS / lint / format | Notes |
|---|---|---|
| api | TS 5.9, ESLint 10 (flat, `src`+`test`), Prettier 3 (`pnpm format`) | `pnpm typecheck` = `tsc --noEmit`; Jest+ts-jest (`*.spec.ts` under `src/`); path alias `@/` → `src/` |
| mobile apps | TS ~6.0, `eslint-config-expo` (`pnpm lint` = `expo lint`), `tsc --noEmit` | Expo Router 58 file routes; `pnpm` patched dep only in customer-app (dynamic icon) |
| admin-panel | TS 5, ESLint 9 + `eslint-config-next`, Tailwind 4 | `pnpm typecheck` = `next typegen && tsc --noEmit` |
| Versions | Node 22, pnpm 10.33.0 (`packageManager` field where present) | CI: `pnpm install --frozen-lockfile` — update lockfiles only via `pnpm install` |

Scripts are declared per `package.json` and are the contract: `dev`, `build`, `start`, `test`
(api only), `test:e2e` (api), `typecheck`, `lint`, `gen:api` (clients), `openapi` (api),
`doctor` (mobile).

## Code conventions (observed style — match it)

- **API layering:** thin controllers (DTOs, decorators, tags) → services (logic, transactions) →
  pure rules in `domain/*.ts` with `*.spec.ts`. Cross-module effects = outbox events
  ([06](06-backend-development.md#cross-cutting-mechanics-you-must-reuse)).
- **Errors:** `AppError` with stable `code` strings; never throw raw strings/messages as API.
- **Naming:** files kebab-case (`order-workflow.service.ts`, `use-ringer.ts`), classes PascalCase,
  events `snake_case_past_tense` (outbox/PostHog), DB columns `snake_case` with `*_paise` money.
- **Mobile:** routes in `src/app/` stay thin (export feature screen); logic in `features/`;
  platform services in `core/`; primitives in `ui/`; helpers in `lib/`. Hooks: `use-*.ts`.
- **Admin:** route `page.tsx` thin → `features/<x>/<x>-view.tsx`; generated hooks only — no raw
  fetch to the API outside `core/api/http-client.ts`.
- **Comments:** explain *why* (invariants, money, race conditions, provider quirks), keep them
  short; the codebase's existing comments (e.g. in `env.ts`, `proxy.ts`, migrations) are the bar.

## Commit & PR process

Subject format (from history): `feat(scope): summary`, `fix(scope): summary`, `perf: …`,
`chore(mobile): release … [skip ci]`, `fix(ci): …`. Body: why + verification performed.

PR checklist (mirrors [10 — Definition of done](10-testing-qa.md#definition-of-done)):

- [ ] Gates green locally in every touched component (`typecheck`, `lint`, `test`/`build`)
- [ ] Contract/types regenerated if DTO/schema changed; clients updated in the same PR or a linked follow-up **before** merge to `main`
- [ ] Migration expand→contract safe; lifecycle docs updated if states/flows changed
- [ ] Manual smoke performed (journey named in PR description)
- [ ] No secrets/PII in diff, logs, or screenshots; permission/ownership checks on new endpoints
- [ ] Docs touched where behaviour/ops changed ([04](04-api-contract.md), [05](05-data-model.md), runbook…)

Review focus: money paths (paise, idempotency, refund caps), state-machine legality, webhook
verification, RLS/permissions, generated-code diffs, and deploy compatibility (old+new code overlap).

## Dependency policy

- App dependencies via pnpm per package; Dependabot only manages GitHub Actions SHA pins (weekly,
  grouped) — library upgrades are deliberate PRs with the full gate suite + smoke.
- Native mobile deps require a **new dev/release build** to take effect (OTA cannot ship them) —
  call this out in the PR when adding native modules; keep APK gates in mind (≤100 MB, arm64).

## Documentation checks (for doc PRs)

Run before requesting review of any docs change — relative links must resolve, counts must match code:

```bash
python3 - <<'PY'
import json, re, glob, os
# 1) OpenAPI paths/ops
d = json.load(open('api/openapi.json'))
assert len(d['paths']) == 126, len(d['paths'])
assert sum(len(v) for v in d['paths'].values()) == 140
# 2) Tables
tables = set()
for f in glob.glob('api/supabase/migrations/*.sql'):
    tables |= set(re.findall(r'create table(?: if not exists)?\s+public\.(\w+)', open(f).read(), re.I))
assert len(tables) == 34, sorted(tables)
# 3) Unit specs
assert len(glob.glob('api/src/**/*.spec.ts', recursive=True)) == 31
# 4) Markdown relative links
bad = []
for f in glob.glob('docs/**/*.md', recursive=True) + ['README.md']:
    for target in re.findall(r'\]\(([^)]+)\)', open(f).read()):
        if target.startswith(('http', '#', 'mailto:')): continue
        p = target.split('#')[0]
        if p and not os.path.exists(os.path.normpath(os.path.join(os.path.dirname(f), p))):
            bad.append((f, target))
assert not bad, bad[:10]
print('OK: 126 paths / 140 ops · 34 tables · 31 specs · all doc links resolve')
PY
```

If counts legitimately changed, update both the code-derived numbers **and** every doc that cites
them (`docs/README.md`, [04](04-api-contract.md), [05](05-data-model.md), [10](10-testing-qa.md),
[architecture.md](architecture.md)).
