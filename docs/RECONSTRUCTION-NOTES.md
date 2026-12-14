# Reconstruction notes

`hrv-breathing-coach.plan.md` and `docs-digest.md` were reconstructed verbatim from the `search_replace` file-creation diffs in the Grok Build worker transcript (worker bc-ef1fe928-f7b6-5c8d-bfb8-44acad7b128f, Project "Rokid" bc-cb11fb7a-b834-4647-9077-6b12deb77c0e). The worker created each file once and never edited it afterwards.

- Plan: 489 lines recovered. The worker's own `wc -l` check reported 489. Complete.
- Digest: 135 lines recovered. The worker's own `wc -l` check reported 135. Complete.
- The digest keeps a small YAML frontmatter block (`cursor: subagentId`) that the tool added.
- Absolute `/cursor/stores/self/...` paths inside the plan point at the cloud VM, not this repo.
- The vendored copy of the `rokid-aiui-agent` skill (34 files in `/cursor/stores/self/tools/rokid-aiui-agent/`) is NOT included. Its full contents were not recoverable from the transcript, and it is public at https://github.com/BreezeLife/rokid-aiui-agent-skill (install: `npx skills add BreezeLife/rokid-aiui-agent-skill --skill rokid-aiui-agent --agent cursor --global`).
