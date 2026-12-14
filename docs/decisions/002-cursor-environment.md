# ADR 002 — Cursor cloud environment config in-repo

**Status:** Accepted  
**Date:** 2026-12-14 (America/Los_Angeles)

## Context

Cloud agents need a reproducible toolchain (Node ≥20, AIX CLI via project-local/`npx`, optional ADB). Global `npm i -g @yodaos-pkg/aix-cli` fails with EACCES on this VM. Project dashboard may still need Nate to link the environment.

## Decision

- Commit `.cursor/environment.json` with install steps from plan §1.2.
- Prefer `npm i` + `npx aix` (devDependency), never require global root install.
- Document dashboard link steps in `TESTING.md` for Nate if the Project is not yet bound to this env file.

## Consequences

- Headless `npm test` / `npm run replay:all` / `npm run aix:check` work after `npm install`.
- Glasses ADB path remains optional and may stay BLOCKED on cloud VMs without `adb`.
