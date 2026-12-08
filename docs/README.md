# Bocardo documentation

Enterprise SDLC documentation for the whole codebase. A new engineer should be able to onboard,
run the system, change it safely, test it, ship it, and operate it using only this folder plus the
per-component `README.md` files.

> **Start here on day 1:** read this page, then [01 — Product overview](01-product-overview.md),
> then [02 — Onboarding & local development](02-onboarding-local-development.md), then follow your
> role path below.

## What Bocardo is

Bocardo is a food-delivery platform: three React Native mobile apps (customer, restaurant partner,
rider), a Next.js operations console, and one NestJS backend that owns the database and the API
contract. Each component is independently built and deployed; clients consume the backend through a
typed client generated from `api/openapi.json`. See [01 — Product overview](01-product-overview.md)
and [03 — System architecture](03-system-architecture.md).

## Document map

| # | Document | What it answers | Primary audience |
|---|---|---|---|
| 01 | [Product overview & requirements](01-product-overview.md) | What is built, for whom, scope, actors, journeys, business rules, NFRs | Everyone |
| 02 | [Onboarding & local development](02-onboarding-local-development.md) | Accounts, prerequisites, env, run order, demo data, first-day checklist | New engineers |
| 03 | [System architecture](03-system-architecture.md) | C4 context/containers, principles, patterns, integrations, scale-out path | Engineers, reviewers |
| 04 | [API contract](04-api-contract.md) | 126 paths / 140 operations, conventions, auth, errors, versioning, codegen | Backend + client engineers |
| 05 | [Data model](05-data-model.md) | 34 tables, enums, relationships, migrations, RLS/Realtime, retention | Backend, DB reviewers |
| 06 | [Backend development](06-backend-development.md) | `api/src` layout, all 20 modules, layering, outbox/jobs, how to add a feature | Backend engineers |
| 07 | [Mobile apps](07-mobile-apps.md) | Shared Expo structure, per-app feature/route maps, core services, EAS | Mobile engineers |
| 08 | [Admin console](08-admin-console.md) | Next.js routes, features, RBAC gating, Google sign-in, data explorer | Web engineers, ops |
| 09 | [Security & compliance](09-security-compliance.md) | Auth, OTP anti-abuse, RBAC/RLS, secrets, money invariants, DPDP/consent | Everyone handling prod |
| 10 | [Testing & QA](10-testing-qa.md) | Strategy, 31 unit specs, e2e, CI gates, manual QA journeys, definition of done | Engineers, QA |
| 11 | [DevOps, CI/CD & environments](11-devops-cicd-environments.md) | 5 workflows, VPS blue-green, Render staging, secrets matrix | Engineers, ops |
| 12 | [Release management](12-release-management.md) | Versioning, API/admin/mobile releases, OTA, rollback, release checklists | Release owners |
| 13 | [Observability & operations](13-observability-operations.md) | Health, Sentry/PostHog, audit, dashboards, alert response | Ops, on-call |
| 14 | [Coding standards & contribution](14-coding-standards-contribution.md) | Repo rules, generated code, PR/commit process, review checklist | Contributors |
| 15 | [Troubleshooting & FAQ](15-troubleshooting-faq.md) | First-run failures, OTP, maps, battery/OEM, deploys | Everyone |
| — | [Glossary](glossary.md) | Domain and platform terms | Everyone |
| — | [Architecture Decision Records](adr/README.md) | Why the system is shaped the way it is | Engineers, reviewers |

### Pre-existing deep dives (canonical, kept)

These documents predate this suite and remain the source of truth for their topics. The new docs
link to them instead of duplicating them.

| Document | Topic |
|---|---|
| [architecture.md](architecture.md) | Runtime architecture, dispatch, tracking, WebRTC calling, scale patterns |
| [order-state-machine.md](order-state-machine.md) | Order + dispatch lifecycles (mirrors `api/src/modules/orders/domain/order-state-machine.ts`) |
| [edge-cases.md](edge-cases.md) | Edge-case handling table with exact code locations |
| [deployment-vps.md](deployment-vps.md) | VPS push-to-deploy, blue-green, hardening checklist, troubleshooting |
| [runbook.md](runbook.md) | Environments/secrets, SMS/DLT setup, App Check, common operations |
| [telemetry.md](telemetry.md) | Sentry/PostHog setup, consent model, event catalogue, data console |
| [apk-size-audit.md](apk-size-audit.md) | Android APK size measurements and the applied mitigations |

## Reading paths

### New engineer — day 1

1. [01 — Product overview](01-product-overview.md) (actors, journeys, scope)
2. [02 — Onboarding](02-onboarding-local-development.md) — get the stack running and complete the verification checklist
3. [Glossary](glossary.md)
4. Your component doc: [06 Backend](06-backend-development.md) · [07 Mobile](07-mobile-apps.md) · [08 Admin](08-admin-console.md)

### New engineer — week 1

1. [03 — System architecture](03-system-architecture.md) + [architecture.md](architecture.md)
2. [04 — API contract](04-api-contract.md) + [05 — Data model](05-data-model.md)
3. [order-state-machine.md](order-state-machine.md) + [edge-cases.md](edge-cases.md)
4. [10 — Testing](10-testing-qa.md), then make a small change end-to-end (API → regenerate clients → app)

### Backend engineer

[03](03-system-architecture.md) → [06](06-backend-development.md) → [04](04-api-contract.md) →
[05](05-data-model.md) → [09 Security](09-security-compliance.md) → [10 Testing](10-testing-qa.md) →
[11 DevOps](11-devops-cicd-environments.md)

### Mobile engineer

[02](02-onboarding-local-development.md) → [07](07-mobile-apps.md) → [04](04-api-contract.md) →
[09](09-security-compliance.md) (§ mobile auth/App Check) → [12 Releases](12-release-management.md)

### Ops / on-call

[13 Observability & operations](13-observability-operations.md) → [runbook.md](runbook.md) →
[deployment-vps.md](deployment-vps.md) → [15 Troubleshooting](15-troubleshooting-faq.md)

### Reviewer / auditor

[01](01-product-overview.md) → [03](03-system-architecture.md) → [09](09-security-compliance.md) →
[10](10-testing-qa.md) → [11](11-devops-cicd-environments.md) → [ADR index](adr/README.md)

## Repository at a glance

| Folder | Deployable | Stack (pinned in its `package.json`) |
|---|---|---|
| [`api/`](../api/README.md) | Backend API + DB owner + contract (`openapi.json`) | NestJS 11 on Fastify 5, Kysely, Supabase Postgres + PostGIS, Upstash Redis/QStash, FCM, Google Maps routing, Razorpay |
| [`customer-app/`](../customer-app/README.md) | Customer mobile app | Expo SDK 58, RN 0.88, Expo Router, TanStack Query, Zustand |
| [`restaurant-app/`](../restaurant-app/README.md) | Partner (restaurant) app | Expo SDK 58 (same base) |
| [`rider-app/`](../rider-app/README.md) | Rider app | Expo SDK 58 + background location |
| [`admin-panel/`](../admin-panel/README.md) | Ops console (`bocardo-admin`) | Next.js 16, Tailwind 4, Google Maps JS |
| [`deploy/`](../deploy/README.md) | VPS Docker/Caddy/TURN assets | Docker Compose, Caddy, coturn |
| [`docs/`](../docs/) | This documentation | — |
| [`scripts/`](../scripts/) | Release helpers | Node + Python icon generation |

Root files: [`README.md`](../README.md) (quick start), [`render.yaml`](../render.yaml) (staging
blueprint only — see [11 DevOps](11-devops-cicd-environments.md)), `.github/workflows/` (5
workflows), `.github/dependabot.yml`.

## How documentation is maintained

- **Code is truth.** Every structural claim in this suite was derived from the code at the time of
  writing (paths, counts, scripts). If a doc and the code disagree, trust the code and fix the doc
  in the same PR.
- **Change the doc with the change.** API contract changes → regenerate `openapi.json` and update
  [04](04-api-contract.md) if conventions changed. Schema changes → update [05](05-data-model.md).
  New workflow → update [11](11-devops-cicd-environments.md).
- **Generated files are never hand-edited:** `*/src/core/api/generated/**`, `api/openapi.json`
  (regenerate via `pnpm openapi`), `api/src/infra/database/db.generated.ts` if generated.
- Reviewers: run the link/count verification in [14 — Coding standards](14-coding-standards-contribution.md#documentation-checks-for-doc-prs)
  before approving doc-heavy PRs.
