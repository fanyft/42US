# Flowbuild — visual AI app builder (prototype)

Describe an application as a flowchart with plain-language instructions; an AI assistant helps shape the flowchart, and **Build App** turns it into an interactive application preview.

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check + production build
```

## What's in the prototype

| Area | What it does |
| --- | --- |
| **Block library** (left) | Six block types (Document, Process, UI / Page, Output, Connector, Decision) plus workflow labels. Drag onto the canvas or click to add. Lists the detected workflows; click one to focus it. |
| **Canvas** (center) | React Flow: move, connect (directional arrows), delete, duplicate (Ctrl+D), zoom/pan, minimap, multiple independent workflows, undo/redo (Ctrl+Z / Ctrl+Shift+Z), autosave to local storage. |
| **Properties** (right) | Natural-language fields per block, edited live. **Improve with AI** shows a before/after diff to apply or discard. Edge labels (e.g. Yes/No) are editable when a connection is selected. |
| **AI Assistant** (right) | Scope switch: selected block / selected workflow / entire app. Proposals list each change, can be **previewed on the canvas** (new/changed/removed highlighted) and then applied or cancelled. |
| **App instructions** (top) | One large text area for purpose, users, design, business rules, security and AI behaviour. |
| **Build App** | Progress overlay (understanding → workflows → pages → connections → preview), then an interactive preview of the generated app: navigation per workflow, upload (incl. connector browsing), simulated processing with decision routing, review pages with approve/dismiss/edit, dashboards, and outputs that download real PDF / CSV / Word / HTML files. **Rebuild App** reflects flowchart changes. |

## AI providers

`src/ai/types.ts` defines the `AIProvider` interface (`chat`, `improveBlock`) and the action vocabulary the canvas understands (`addBlock`, `updateBlock`, `deleteBlock`, `connect`, `disconnect`, `addHeading`, `rearrange`, `updateAppInstructions`, `renameApp`, …).

- **Demo AI** (`src/ai/mock.ts`, default) — deterministic, rule-based; works offline.
- **Claude** (`src/ai/live.ts`) — enable via *Canvas → AI connection* with an API key. It sends the serialized flowchart and returns the same action schema via structured outputs. For the prototype the call is made from the browser; in production move it behind your own backend.

The build step (`src/build/spec.ts`) compiles the flowchart into an `AppSpec`; that is the seam where a real app-generating model would plug in.

## Project layout

```
src/
  App.tsx                 orchestration (state, selection, AI proposals, build)
  state/useProject.ts     project store with undo/redo + local storage
  lib/                    block definitions, graph/workflow detection, layout, action applier
  ai/                     provider interface, demo engine, Claude provider
  components/             top bar, library, canvas + nodes, properties, assistant, dialogs, build overlay
  build/                  flowchart → app spec, sample data, file generators
  preview/                generated application (shell, pages, state)
```
