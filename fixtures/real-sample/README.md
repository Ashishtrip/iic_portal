# Real Sample Fixture Drop Folder

This folder is reserved for a **real** `knowledge-graph.json` exported from
`KnowifyLab/Understand-Anything` on a real student software project.

## How to verify the importer against a real output

1. Run Understand-Anything in your supported agent host on a non-sensitive sample student repository.
2. Copy the generated graph file from `.understand-anything/knowledge-graph.json` (or `.ua/knowledge-graph.json`) into this directory as `knowledge-graph.json`.
3. Confirm and record the exact upstream commit SHA and tool version inside `/NOTICE` and `/docs/ASSUMPTIONS.md`.
4. Run `npx vitest run src/core/__tests__/understanding.test.ts` — the importer validates and normalises unknown fields and aliases tolerantly.

> **Important:** Do NOT commit unpublished patent-sensitive student source code or real API keys into this directory. Only non-sensitive metadata-checked graph exports belong here.
