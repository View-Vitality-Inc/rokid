# ADR 003 — Studio Global v1.4.0 constraints (Nate probe)

**Status:** Accepted  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

Nate inspected AIUI Studio Global (`aiui-global.rokid.com`, Studio v1.4.0) during Phase 1 build.

## Decision

1. **Runtime:** Primary target **AIUI v0.20.1** (only version listed). Keep nearby 0.20.x compatible; do not hard-pin forever in `app.json` until loaner runtime is confirmed stable.
2. **Import root:** Self-contained subdirectory **`agent/`** with `app.json` for GitHub subdirectory import.
3. **AIX Device Debug metadata:** Name **Breath Coach**, version **1.0.0**, category **Life**, intent ≤500 chars in `agent/aiui-package.json`.
4. **Bluetooth permission:** Studio Permission Dependencies list rendered empty → treat BLE permission string as **UNVERIFIED**; document in TESTING.md / AGENTS.md.
5. **Simulator:** No Bluetooth → mock H10 path is a hard requirement for Simulator demos.
6. **Store media:** 3–5 previews (≥1 image + ≥1 video) noted for later; not a Phase 1 blocker. Hackathon submission is separate from store.

## Consequences

- Phase 1 PR ships mock-first agent under `agent/`.
- Live H10 remains Phase 4 / glasses-dependent.
