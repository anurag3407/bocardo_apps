# ADR-0005 — API-only data access; Supabase for Auth/Realtime/Storage

**Status:** Accepted (implemented in migration `20261201000007_security_and_money_hardening.sql`)

## Context

Early design allowed direct client table access via PostgREST/RLS. Row-level policies cannot
express column-level secrecy (bank/KYC fields, delivery-OTP hashes, admin self-promotion), so
direct access leaked data the API never exposes.

## Decision

All business reads/writes go through the NestJS API (owner DB role, RLS bypassed). Client grants
on `public` tables/sequences are revoked (including default privileges for future tables).
Supabase is used directly only for Auth (JWT issuance + hooks), private Realtime broadcast
channels (RLS on `realtime.messages` per topic), and Storage (proofs/documents). Read models that
clients need (tracking, earnings, timelines) are API endpoints.

## Consequences

- One authorization/code path to audit: API guards + DTO serializers; PII (phones, OTP hashes,
  bank details) cannot leak column-wise.
- Realtime still gives instant updates without polling-only UX; polling remains the fallback.
- Direct-SQL debugging by clients is impossible by design; use the API/console data explorer.

## Alternatives considered

Fine-grained RLS + column grants per table (rejected: brittle, duplicated authorization logic
that drifts from API rules); views per client (rejected: multiple read contracts to maintain).
