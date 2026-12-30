# UI Binding Guide — Repo Monitoring & Project Understanding

This guide maps every new `/api/v1` endpoint to the existing Stitch portal screens without altering their visual design, and recommends graph visualisation libraries for rendering interactive knowledge graphs when the team is ready to replace the minimal unstyled placeholders.

## Recommended Graph Visualisation Libraries (No Visual Redesign Applied Here)

| Library | Best Fit | Notes |
| --- | --- | --- |
| **Cytoscape.js** | **Primary recommendation** for architecture & dependency graphs | Built-in compound nodes (layers/clusters), Dagre/COSE/FCose layouts, smooth viewport culling for 1,000+ nodes, PNG/SVG export, keyboard focus support. |
| **Sigma.js (v3) + Graphology** | Very large graphs (5,000–50,000 nodes) | WebGL rendering directly on top of the `graphology` data model already used by `src/core/understanding/analytics.ts`. |
| **React Flow (`@xyflow/react`)** | Guided architecture tour & domain entity flow views | Ideal for interactive step-by-step walkthrough panels, custom plain-text node cards, and mini-map navigation (keep text bindings escaped — never `dangerouslySetInnerHTML`). |

## Security Reminder for UI Rendering

- Render **every** node name, summary, tour explanation, check-in summary, and fairness explanation as plain React text (`{value}`), never `dangerouslySetInnerHTML` or `innerHTML`.
- Treat exported DOT/GraphML/Mermaid payloads as downloadable text attachments (`Content-Disposition: attachment`).
- Never display `mentorPrivateNote` to students, team members, or heads without mentor/owner authorization (the server already strips it before sending).
- Never persist session tokens in `localStorage` or `sessionStorage`; keep using the in-memory Bearer token in `src/services/apiClient.ts`.

## Endpoint → Stitch Screen Mapping

### Repo Monitoring

| Stitch Screen / Panel | Endpoints | Notes |
| --- | --- | --- |
| **Project Detail → Activity Tab** | `GET /api/v1/projects/:id/activity?cursor=&limit=&type=` | Shows unified insert-only stream (portal + GitHub metadata). |
| **Project Detail → Git Repo Card** | `GET /api/v1/projects/:id/git`, `POST /api/v1/projects/:id/git`, `DELETE /api/v1/projects/:id/git`, `POST /api/v1/projects/:id/git/sync`, `GET /api/v1/projects/:id/git/aggregates?period=week` | Surfaces `ipHoldPublicRepoAlert` banner if `ipHold && isPublic`. Never displays commit messages/diffs/file names. |
| **Profile / Settings → GitHub Identity** | `GET /api/v1/git/identities`, `POST /api/v1/git/identities`, `POST /api/v1/git/identities/:id/verify`, `POST /api/v1/git/identities/withdraw-consent` | Supports DPDP withdrawal (`anonymised: true` in subsequent summaries). |
| **Project Detail → Contributions Tab** | `GET /api/v1/projects/:id/contributions?period=month` | Renders fairness flags with mandatory disclaimer: *"not evidence of wrongdoing"*. |
| **Project Detail → Check-Ins Tab** | `GET /api/v1/projects/:id/check-ins`, `POST /api/v1/projects/:id/check-ins`, `POST /api/v1/check-ins/:cid/complete`, `POST /api/v1/check-ins/:cid/acknowledge`, `POST /api/v1/check-ins/:cid/amend` | Single student ack+reply; mentors see `mentorPrivateNote` and amendment history. |
| **Mentor Dashboard → Workload** | `GET /api/v1/mentors/:mid/workload` | Shows upcoming, due, overdue, and missed check-in counts. |
| **Project Detail → Health Header** | `GET /api/v1/projects/:id/health`, `GET /api/v1/projects/:id/health/history` | Display status badge (`NOT_STARTED` / `HEALTHY` / `SLOWING` / `STALLED` / `AT_RISK`) and `reasons[]` — **no numeric score**. |
| **Module C → Needs Attention Queue** | `GET /api/v1/needs-attention?programmeId=&category=&vertical=&status=` | Show `hiddenOutOfScopeCount` as a plain aggregate total only. |
| **Module C → Health / Check-In / Git Dashboards** | `GET /api/v1/dashboards/health`, `GET /api/v1/dashboards/check-ins`, `GET /api/v1/dashboards/git-activity` | Bind directly to scoped KPIs and breakdown charts. |
| **Admin → Monitoring Configuration** | `GET/POST /api/v1/config/activity-profiles`, `GET/POST /api/v1/config/health-rules`, `GET/POST /api/v1/config/checkin-schedules`, `GET/PUT /api/v1/config/git` | `PUT /api/v1/config/git` restricted to `SUPER_ADMIN`. Never send raw tokens to browser. |

### Project Understanding (`SOFTWARE` projects only)

| Stitch Screen / Panel | Endpoints | Notes |
| --- | --- | --- |
| **Project Detail → Architecture Tab (Summary Card)** | `GET /api/v1/projects/:id/understanding/overview` | Monitoring-safe summary (metrics, layer/cluster counts, advisory findings) available to heads/convener without detail grant. |
| **Architecture → Import / Run Modal** | `POST /api/v1/projects/:id/understanding/runs`, `GET /api/v1/projects/:id/understanding/runs`, `POST /api/v1/understanding/runs/:rid/cancel` | Supports `IMPORT` (JSON upload or `.ua/knowledge-graph.json`) and `NATIVE` static analysis. |
| **Architecture → Live Run Progress** | `GET /api/v1/understanding/runs/:rid/events` (SSE) | Note: standard `EventSource` cannot set `Authorization: Bearer`; use `fetch` streaming reader with Bearer header. |
| **Architecture → Interactive Graph Canvas** | `GET /api/v1/projects/:id/understanding/graph?level=&focus=&depth=&layers=&clusters=&kinds=&q=` | Bind to Cytoscape.js / Sigma.js. Starts at `layer` or `cluster` aggregation for graphs > 200 nodes. |
| **Architecture → Node Inspector Drawer** | `GET /api/v1/projects/:id/understanding/nodes/:nid`, `GET /api/v1/projects/:id/understanding/impact?nodeId=&depth=`, `GET /api/v1/projects/:id/understanding/path?from=&to=` | Shows fan-in/fan-out, PageRank, cycle status, incoming/outgoing edges. |
| **Architecture → Guided Tour & Domain Views** | `GET /api/v1/projects/:id/understanding/tour`, `GET /api/v1/projects/:id/understanding/domain`, `GET /api/v1/projects/:id/understanding/search?q=` | Step-by-step plain-text walkthrough and domain flow viewer. |
| **Architecture → Diff, Trend & Export** | `GET /api/v1/projects/:id/understanding/diff?from=&to=`, `GET /api/v1/projects/:id/understanding/trend`, `GET /api/v1/projects/:id/understanding/export?format=mermaid` | Formats: `json`, `graphml`, `dot`, `csv`, `mermaid`. |
| **IPR Coordinator / Super Admin Controls** | `POST /api/v1/projects/:id/understanding/policy-override`, `POST /api/v1/understanding/runs/:rid/break-glass`, `POST /api/v1/projects/:id/understanding/copy-to-ipr` | Reasoned, expiring, audit-logged grants and owner-confirmed copy to IPR idea. |
| **Module C → Understanding Dashboard & Admin Queue** | `GET /api/v1/dashboards/understanding`, `GET /api/v1/admin/understanding/queue`, `GET/PUT /api/v1/config/understanding` | Aggregate counts only; no code snippets or node details exposed. |
