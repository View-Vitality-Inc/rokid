# ADR 004 — Midpoint WIP packaging (Phase 2)

**Status:** Accepted  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

Hackathon midpoint is Thu Dec 17, 2026, 7:00 PM PT. Phase 1 (mock HR + Simulator agent) is already on `main`. The midpoint needs a clear WIP GitHub URL, Simulator demo path, and Nate-only form submission notes — without waiting for glasses or H10.

## Decision

1. Ship Phase 2 as docs + Simulator demo-path polish only (no protocol number changes).
2. Canonical WIP URL: `https://github.com/View-Vitality-Inc/rokid`; Studio import directory remains `agent/`.
3. Document midpoint checklist in `docs/midpoint-wip.md` and TESTING.md § Midpoint.
4. Midpoint Google Form URL stays **UNVERIFIED** in-repo until Nate pastes the Discord/kit link; agents never submit forms.
5. Preserve approved §9 numbers (60s unpaced baseline, 240s paced, 4s/6s, adapt 4.5–7.0 by 0.5, 15s tick).

## Consequences

- Midpoint can be satisfied with Simulator + GitHub even if loaner glasses are late.
- Phase 3+ continue on stacked branches from this tip without re-landing Phase 1.
