# MEAL Insights OS — Integrated Programme Management, PDF Generation & KoboToolbox Upgrade

This plan upgrades MEAL Insights OS into a unified Monitoring, Evaluation, Accountability, and Learning (MEAL) programme management platform on the existing React 19, TypeScript, Vite, and Supabase PostgreSQL architecture—without replacing existing workflows or introducing duplicate record stores. It delivers a two-tier Central MEAL Workspace, an interactive gap-aware Programme Flow Map, live-data multi-page PDF document generation, a real server-side KoboToolbox/KoboCollect integration, a MEAL Activity Tracker, Document Version History, and end-to-end relational traceability.

---

## User Review & Critical Decisions

> [!IMPORTANT]
> Because this environment connects to a live external Supabase project, database schema migrations and Edge Function deployments require execution in your Supabase Dashboard (SQL Editor / Edge Functions CLI) alongside the frontend and integration layer built in this workspace. All SQL migrations and Edge Function source packages will be generated ready for immediate deployment, with clear operational steps after each stage.

- **Secure KoboToolbox Integration Layer (Recommended Default)**: All KoboToolbox API tokens and server credentials will reside exclusively in a locked-down server-side database table (inaccessible to browser clients via Row Level Security) and handled solely inside Supabase Edge Functions (`kobo-admin`, `kobo-forms`, `kobo-sync`, `kobo-webhook`). Browser clients will invoke authenticated Edge Function endpoints using their Supabase JWT—never receiving or storing raw Kobo API tokens.
- **Professional PDF Engine (Recommended Default)**: Use client-side vector PDF generation with structured multi-page layout tables, embedded vector Programme Flow diagrams, live SVG-to-canvas charts, organisation logo/branding, confidentiality watermarks/headers, and an interactive in-app print-accurate preview modal before download.
- **Execution Governance**: Work will proceed sequentially across **7 Stages**, with compilation, TypeScript checking, unit/integration verification, and a stage-end deliverable report before advancing to the next stage.

---

## 1. Overview & Core Concept

- **What It Does**:
  - **Central MEAL Workspace**: Adds a primary `"MEAL Workspace"` navigation hub offering an **Organisation Workspace** (portfolio-wide metrics, overdue activities, pending approvals, project navigation) and a **16-section Project Workspace** that surfaces live, editable Supabase records in one unified view.
  - **Programme Flow Map**: Renders an interactive visual chain (`Project → Objectives → Impact → Outcomes → Outputs → Activities → Indicators → Data Collection → Results → Evaluations → Reports`) directly from live Supabase links, opening actual records on click and highlighting real planning or linkage gaps (unmeasured outcomes, indicators missing forms/methods, unlinked forms, activities without assignees).
  - **Professional PDF Generator**: Produces previewable, multi-page, branded PDF reports and full Project Dossiers from live Supabase data across 10 document types (never dashboard screenshots or placeholder text).
  - **Real KoboToolbox & KoboCollect Suite**: Connects securely to Global (`kf.kobotoolbox.org`), EU (`eu.kobotoolbox.org`), or self-hosted KPI v2 KoboToolbox servers for project sync, XLSForm import/export, question-to-indicator mapping, versioned deployment with overwrite protection, enumerator KoboCollect guidance, and deduplicated paginated/webhook submission sync feeding directly into the existing Verification & DQA workflow.
  - **MEAL Activity Tracker & Document Version History**: Tracks scheduled MEAL tasks across list/calendar views and preserves immutable restore points across frameworks, indicators, forms, evaluations, and reports.
- **Target Audience / Persona**: MEAL Officers, Project Managers, Field Enumerators, Data Quality Reviewers, Organisation Administrators, and Platform Administrators working in multi-tenant development and humanitarian programmes.
- **Key Value**: Eliminates fragmented tools and spreadsheet workarounds by tying planning frameworks, Kobo field collection, DQA verification, activity timelines, versioned edits, and donor-ready PDF dossiers into a single auditable chain.

---

## 2. User Experience & Visual Design

- **Workspace Canvas & Navigation**:
  - Top institutional header bar preserves Organisation/Project context and user role while promoting a clear `"MEAL Workspace"` primary entry point alongside existing Ribbon tabs.
  - Inside **MEAL Workspace**, a clean `240px–260px` left contextual rail switches seamlessly between **Organisation Overview** and the **16 Project Workspace Sections**, paired with a breadcrumb top bar (`Organisation / Project / Section`) and at most 1–2 primary action buttons on the right.
- **Visual Identity & Aesthetic Direction**:
  - Crisp, utilitarian enterprise SaaS posture aligned with the existing deep cobalt primary (`#0D47A1`), amber warning (`#D97706`), emerald active (`#16A34A`), crimson alert (`#DC2626`), and cool slate/white surfaces (`#FFFFFF`, `#F8FAFC`).
  - **Typography & Density**: Structured sans hierarchy (`Plus Jakarta Sans` / `Public Sans`) paired with strict tabular figures (`tabular-nums` / monospace) on all numeric KPIs, submission counts, dates, version numbers, and RAG threshold calculations.
  - **Single-Elevation Discipline**: Flat surfaces separated by `1px` neutral borders without nested card clutter or decorative pill badges; semantic status indicators are reserved strictly for live data states (On Track, At Risk, Off Track, Synced, Conflict, Overdue).
- **State Completeness Across Every View**:
  - Dedicated loading skeletons matching grid/row geometry, actionable zero-states scoped by user role (read-only viewers do not see forbidden creation buttons), explicit inline database/API error banners with retry actions, and live search/status filters.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: Reuse & Extend Existing Tables Rather Than Duplicate Records**
  - *Chosen Approach*: Keep all 18 existing Supabase tables as the single source of truth; introduce minimal relational columns and join tables (`project_objectives`, `meal_activities`, `document_versions`, `kobo_connections`, `kobo_project_links`, `kobo_form_links`, `form_question_indicator_links`, `kobo_sync_logs`, `data_quality_records`) without duplicating forms, submissions, indicators, or reports.
  - *Why*: Guarantees edits in the Central Workspace immediately reflect in Ribbon views, ITT, Reports, Flow Map, and PDFs.
  - *Alternatives Considered*: Maintaining workspace-specific summary tables or cached copies (rejected due to drift and sync bugs).

- **Decision 2: Server-Side Edge Functions for All KoboToolbox Credentials & Sync**
  - *Chosen Approach*: Store Kobo API tokens in a dedicated `kobo_connections` table locked down via RLS (`false` for client `SELECT` on credentials; accessed via Supabase `service_role` inside Edge Functions) plus optional AES-GCM encryption using a server secret. Expose authenticated Edge Function endpoints covering connection tests, project import/create, XLSForm upload/export, deployment, and paginated/webhook submission pulls.
  - *Why*: Prevents token leakage in frontend bundles, browser storage, network logs, or PostgreSQL client queries, and avoids browser CORS blocks against KoboToolbox servers.
  - *Alternatives Considered*: Client-side direct fetch with stored tokens (rejected—violates security requirements).

- **Decision 3: Mandatory DQA & Review Gate for Kobo Submissions**
  - *Chosen Approach*: Synchronised Kobo submissions enter `form_submissions` with `status = 'submitted'`, preserve `_uuid` / `_id` / `_submission_time` / raw JSON payload, trigger duplicate/missing/range checks, and require human verification in the Verification Queue before committing verified `data_points` to indicators.
  - *Why*: Protects indicator integrity and enforces separation of duties while preserving raw source traceability.

- **Decision 4: Live Vector PDF Document Composition + Interactive Preview**
  - *Chosen Approach*: Build a dedicated PDF Document Composer generating native multi-page vector PDFs (header/footer, page X of Y, org logo, confidentiality banner, wrapped auto-splitting tables, rendered programme flow diagram, and summary charts) with an interactive preview modal prior to device download.
  - *Why*: Eliminates clipped text, broken page splits, and low-resolution dashboard screenshots while supporting both Portrait (narratives, PIRS, evaluations) and Landscape (LogFrame matrices, ITT tables, Programme Flow diagrams).

---

## 4. Technical Architecture & Data Strategy

### System Architecture Diagram

```
┌────────────────────────────────────────────────────────────────────────────┐
│                        MEAL INSIGHTS OS (REACT 19 + VITE)                  │
├──────────────────────┬───────────────────────┬─────────────────────────────┤
│  MEAL Workspace      │  Programme Flow Map   │  PDF Document Studio        │
│  ├─ Org Overview     │  ├─ Live Graph Nodes  │  ├─ 10 Report/Dossier Types │
│  └─ 16 Project Areas │  └─ Integrity Gap Scan│  └─ Preview & Export (Blob) │
├──────────────────────┼───────────────────────┼─────────────────────────────┤
│  KoboToolbox Suite   │  MEAL Activity Tracker│  Document Version History   │
│  ├─ Org Settings     │  ├─ List & Calendar   │  ├─ Snapshots & Diffs       │
│  ├─ Kobo Projects    │  ├─ Overdue Alerts    │  └─ Non-destructive Restore │
│  └─ XLSForm & Sync   │  └─ Project/Ind Links │                             │
└──────────┬───────────┴───────────┬───────────┴──────────────┬──────────────┘
           │ Supabase Auth JWT     │ Supabase PostgREST (RLS) │
           ▼                       ▼                          ▼
┌────────────────────────────┐   ┌───────────────────────────────────────────┐
│  SUPABASE EDGE FUNCTIONS   │   │       SUPABASE POSTGRESQL + STORAGE       │
│  ├─ kobo-admin (settings)  │──▶│  Existing 18 Tables (Strict ::text RLS)   │
│  ├─ kobo-projects (KPI v2) │   │  + New Relational / Kobo / Version Tables │
│  ├─ kobo-forms (XLS/deploy)│   │  + Org Logos & PDF Assets Bucket          │
│  ├─ kobo-sync (pull/retry) │   └───────────────────────────────────────────┘
│  └─ kobo-webhook (inbound) │
└──────────────┬─────────────┘
               │ HTTPS + Authorization: Token <Server-Only Key>
               ▼
┌────────────────────────────────────────────────────────────────────────────┐
│     KOBOTOOLBOX KPI v2 / KOBOCAT SERVERS (Global / EU / Self-Hosted)       │
│  /api/v2/assets/ · /api/v2/imports/ · /deployment/ · /data/ · /hooks/      │
└────────────────────────────────────────────────────────────────────────────┘
```

### Audit of Existing Reusable Tables & Components

| Area | Existing Reusable Assets | Current Gaps Identified |
| :--- | :--- | :--- |
| **Core Entities** | `organisations`, `user_profiles`, `projects`, `indicators`, `data_points`, `audit_logs` | `organisations` lacks `logo_url` column in SQL; `data_points` schema lacks persisted `submission_id` column; `indicators` lacks relational FK to outcomes/objectives. |
| **Frameworks** | `theories_of_change`, `logical_frameworks`, `results_chains`, plus visualizer/editor views | Stored purely as single-row newline text blobs per project; no structured `project_objectives` or normalized `framework_nodes` for clickable flow-map traceability or version history. |
| **Forms & Data** | `collection_forms`, `form_submissions`, Form Builder, Submissions Queue, Offline IndexedDB Sync, DQA Cleaning Tools | Form Builder lacks section/group nesting, relevant conditional logic, multi-language labels, XLSForm `.xlsx` import/export, and normalised `form_question_indicator_links`. DQA flags are computed dynamically in memory without persisted `data_quality_assessments` audit records. |
| **Evaluations, Risks & Learning** | `evaluations`, `risk_items`, `success_stories`, `lessons_learned`, `safeguarding_complaints`, `geo_sites`, `meal_reports` | `meal_reports` prints via `window.print()` rather than formatted multi-page PDF documents; no document version history table; no `meal_activities` tracker table; several Ribbon items route to placeholder screens. |
| **Permissions & RLS** | Least-privilege RLS helpers (`current_user_org_id`, `current_user_role`, `project_belongs_to_user_org`) and frontend `accessControl` guards | New tables require identical strict multi-tenant RLS (`::text` safe casts); Kobo tokens need total exclusion from client-readable views/policies; project-level `active_project_ids` assignment needs consistent enforcement in Workspace views. |

### Missing Relationships & Required Database Migrations

1. **Relational Chain (`Project → Objective → Outcome/Framework Node → Indicator → Form → Question → Submission → Verified Result → Report`)**:
   - Add `project_objectives` table (`id`, `project_id`, `parent_objective_id`, `level` [`goal | impact | outcome | output | activity`], `code`, `title`, `description`, `responsible_user`, `order_index`) to anchor structured objectives and connect frameworks to real records without breaking existing text editors.
   - Add nullable relational links on `indicators` (`objective_id`, `framework_level`, `collection_method`, `pirs_metadata JSONB`, `updated_at`) so indicators can bind directly to objectives/outcomes, store full PIRS details, and show missing collection-method gaps when unlinked.
   - Add `form_question_indicator_links` table (`id`, `form_id`, `question_id`, `question_name`, `indicator_id`, `project_id`, `aggregation_rule`) linking individual form questions (including Kobo XLSForm questions) to indicators cleanly without duplicating JSONB definitions.
   - Add `submission_id` (`TEXT REFERENCES form_submissions(id)`), `kobo_submission_id` (`TEXT`), and `source_type` (`'manual' | 'form' | 'kobo' | 'import'`) on `data_points`, plus `updated_at` and unique deduplication constraint `(form_id, external_submission_id)` on `form_submissions`.
   - Add `report_indicator_links` / `report_evaluation_links` (or structured FK arrays/join rows) and `pdf_confidentiality_label` on `meal_reports` to trace reports back to verified data points and evaluations.
   - Add `logo_url TEXT` on `organisations` (plus Supabase Storage bucket/policies for organisation logos & evaluation attachments).

2. **New Domain Tables Required**:
   - `meal_activities`: Tracks scheduled MEAL activities (`id`, `organisation_id`, `project_id`, `indicator_id`, `evaluation_id`, `objective_id`, `title`, `description`, `activity_type`, `assigned_to_id`, `assigned_to_name`, `start_date`, `due_date`, `priority`, `status` [`Not started | In progress | Completed | Delayed | Cancelled`], timestamps).
   - `document_versions`: Immutable snapshot ledger (`id`, `organisation_id`, `project_id`, `entity_type` [`theory_of_change | logical_framework | results_chain | indicator | collection_form | evaluation | meal_report`], `entity_id`, `version_number`, `author_id`, `author_name`, `change_summary`, `snapshot_data JSONB`, `restored_from_version_id`, `created_at`).
   - `data_quality_assessments`: Persisted DQA review records (`id`, `project_id`, `data_point_id`, `submission_id`, `check_type`, `severity`, `status`, `findings`, `resolution_notes`, `reviewed_by`, `reviewed_at`) so Section 10 of the Project Workspace reflects live persisted DQA history alongside automated anomaly detection.

3. **KoboToolbox Integration Tables**:
   - `kobo_connections`: Stores org-level Kobo server configuration (`id`, `organisation_id`, `server_url`, `server_type` [`global | eu | custom`], `account_username`, `capabilities JSONB`, `status`, `last_tested_at`, `created_by`). Token material is stored in a segregated `kobo_connection_secrets` table with **zero** client RLS read/write policies—accessible exclusively by server-side Edge Functions via `service_role`.
   - `kobo_project_links`: Maps Kobo asset UIDs / projects to MEAL Insights OS `projects` (`id`, `organisation_id`, `connection_id`, `project_id`, `kobo_asset_uid`, `kobo_project_name`, `deployment_status`, `deployed_version_id`, `kobo_owner`, `last_synced_at`, `metadata JSONB`).
   - `kobo_form_links`: Links `collection_forms` ↔ Kobo asset UIDs, tracking `kobo_asset_uid`, `kobo_version_id`, `deployed_version_number`, `enketo_url`, `kobocollect_server_url`, `sync_enabled`, `auto_sync_interval_minutes`, `webhook_uid`, `webhook_secret_hash`, `last_submission_sync_at`.
   - `kobo_sync_logs`: Audits every manual, scheduled, and webhook sync run (`records_fetched`, `records_inserted`, `records_skipped_duplicate`, `conflicts_detected`, `errors`, `http_status`, `started_at`, `completed_at`).
   - External ID / conflict tracking on `form_submissions`: `external_source` (`'kobo' | 'native'`), `external_submission_id` (`_uuid` / `_id`), `external_version_id`, `raw_payload JSONB`, `sync_conflict_status`, `external_modified_at`.

### Required Supabase Edge Functions (Server-Side Integration Layer)

1. **`kobo-admin`**: Validates Supabase JWT and verifies `org_admin` or `platform_admin` role in `user_profiles`; validates Kobo server URL against SSRF blocklists (HTTPS required for public/custom endpoints, private IP ranges blocked); tests Kobo `/api/v2/assets/?limit=1` & server capability endpoints; encrypts/stores token in `kobo_connection_secrets`; returns masked status metadata only; supports clean disconnect/token revocation and audit logging.
2. **`kobo-projects`**: Lists remote Kobo survey assets, creates new Kobo survey assets (`POST /api/v2/assets/` where supported), imports an existing Kobo asset into a MEAL project, associates/refreshes Kobo project links, and exposes server capability flags accurately.
3. **`kobo-forms`**: Translates between internal `CollectionForm` schemas (groups, required flags, `select_one`/`select_multiple`, numeric/text/date/GPS, relevant skip logic, constraint validations, multi-language labels) and Kobo KPI JSON / `.xlsx` XLSForm workbooks; parses uploaded XLSForm `.xlsx` files into structured form definitions; handles safe deployment (`POST` / `PATCH /api/v2/assets/{uid}/deployment/` with explicit `version_id` check and overwrite confirmation guard) and registers Kobo REST Service webhooks (`/api/v2/assets/{uid}/hooks/`).
4. **`kobo-sync`**: Executes paginated pulls (`GET /api/v2/assets/{uid}/data/?limit=100&start=...`) with exponential backoff on HTTP `429` / `5xx`, deduplicates via `(form_id, external_submission_id)`, detects upstream Kobo edits/deletions for explicit conflict resolution instead of silent overwrites, inserts new records into `form_submissions` as `'submitted'`, and writes `kobo_sync_logs`.
5. **`kobo-webhook`**: Validates shared secret header / Basic Auth on incoming Kobo REST Service `POST` payloads, verifies asset/org link, deduplicates on `_uuid`/`_id`, stores submission in `form_submissions` with `raw_payload`, and triggers audit logging. Supports scheduled cron polling invocation via `kobo-sync` as backup for edited records (since Kobo REST Services trigger only on new creations).

### Frontend Architecture & Module Plan

- **Central MEAL Workspace Module**:
  - New top-level `"MEAL Workspace"` navigation entry + Ribbon link.
  - **Organisation Workspace View**: Real-time Supabase aggregation cards (active projects, indicators, forms, submissions, evaluations, reports, pending submission/report approvals, overdue MEAL activities) + project table with health bars and direct drill-down into each Project Workspace, strictly bounded by org and role permissions.
  - **Project Workspace View**: Sidebar-indexed 16-section hub reusing and embedding existing editors/lists (Overview, Objectives, ToC, LogFrame, Results Chain, Indicators & PIRS, Baselines & Targets, Data Collection Forms, Submissions, DQA, Evaluations, Risk Register, Success Stories, Lessons Learned, MEAL Reports, MEAL Activity Tracker) with consistent loading, empty, error, and permission-guarded create/edit actions.
- **Programme Flow Map Module**:
  - Interactive SVG/HTML canvas diagram mapping `Project → Objectives → Impact → Outcomes → Outputs → Activities → Indicators → Data Collection → Results → Evaluations → Reports`.
  - Filterable by project, clickable nodes opening real record detail/edit drawers, explicit "Integrity & Gap Diagnostics" panel highlighting unlinked items strictly from live foreign keys, and clean print CSS layout.
- **Professional PDF Document Generation Studio**:
  - Supports all 10 export modes (`Complete Project Dossier`, `Selected Project Documents`, `Theory of Change`, `Logical Framework`, `Results Chain`, `Indicator Reference Sheets`, `Evaluation Reports`, `Data Quality Reports`, `Performance Reports`, `Organisation MEAL Overview`).
  - Live data fetching, org logo embedding, portrait/landscape orientation logic, multi-page table pagination, vector charts & Programme Flow diagram embedding, confidentiality banner (`INTERNAL USE ONLY` / `DONOR CONFIDENTIAL` / `PUBLIC SUMMARY`), live interactive preview modal, and `.pdf` download.
- **KoboToolbox Management & Enhanced Form Builder**:
  - Org-Admin **KoboToolbox Integration Settings** panel (server selector, token entry never echoed back, test connection button, capability badges, disconnect).
  - **Kobo Projects & KoboCollect Support** panel (import/create/link Kobo assets, view deployment & sync status, copy KoboCollect server URL `kc.*` / QR / enumerator setup instructions & assigned forms without claiming Android device control).
  - Upgraded **Form Builder**: XLSForm `.xlsx` import & export, question groups/sections, `relevant` conditional logic, validation bounds/regex, multi-language labels, question-to-indicator linking persisted in `form_question_indicator_links`, version diff & deployment confirmation modal, plus **Submission Sync & Conflict Resolver** UI.
- **MEAL Activity Tracker & Document Version History**:
  - Activity Tracker view with list + monthly calendar views, status/priority badges, overdue/upcoming filters, user assignment, and project/indicator/evaluation links.
  - Reusable **Version History Drawer** accessible from frameworks, indicators, forms, evaluations, and reports showing version number, author, timestamp, change summary, side-by-side field diff, and permission-checked safe restore (creating a new version rather than erasing history).

### Security Considerations

1. **Zero Client-Side Secret Exposure**: Kobo API tokens are write-only from the Admin UI into `kobo-admin`, stored in `kobo_connection_secrets` with RLS denying all `anon` and `authenticated` `SELECT`/`UPDATE`/`DELETE` access; Edge Functions mask tokens (`••••abcd`) on status responses.
2. **SSRF & Input Validation**: Custom Kobo URLs validate protocol (`https://`), reject localhost/RFC1918/metadata IPs, and validate XLSForm uploads and JSON payloads cleanly.
3. **Strict Multi-Tenant RLS & Role Isolation**: All new tables enable RLS using `public.project_belongs_to_user_org(project_id)` and `public.current_user_org_id()` with explicit `::text` casts. Platform admin cross-org access requires explicit authorised `platform_admin` checks.
4. **DQA & Approval Separation of Duties**: Neither Kobo sync nor webhook ingestion can auto-approve `form_submissions` or bypass `canApproveSubmission()`; raw Kobo JSON payloads remain immutable alongside audit trail entries.

### Testing Requirements & Verification Criteria

- **Unit & Domain Logic Tests (Vitest)**:
  - XLSForm parser/serializer round-trip validation (groups, `select_one`/`select_multiple`, relevant logic, multi-language labels, question-to-indicator mapping).
  - Programme Flow Map graph builder & gap-detection rules (verifying zero fabricated links).
  - Kobo submission deduplication & upstream edit conflict detection logic.
  - Activity Tracker overdue/upcoming filtering and RAG/PIRS status integrity.
  - Document Version History snapshot diff and non-destructive restore numbering.
  - PDF document builder payload assembly & pagination/orientation configuration.
- **Security & Permission Tests**:
  - Verify frontend client services never query or persist Kobo tokens; verify role guards on Workspace create/edit, Kobo admin actions, submission approval, and version restore.
- **Build & Type Verification**:
  - `npm test`, `compile_applet` (`vite build`), and `lint_applet` (`tsc --noEmit`) executed cleanly at the end of every stage.

---

## 5. Sequential 7-Stage Implementation Roadmap

1. **STAGE 1 — Database Schema Inspection & Relational Migrations**: Write complete additive SQL migrations and least-privilege RLS policies for objectives, relational links, `meal_activities`, `document_versions`, `data_quality_assessments`, `organisations.logo_url`, `data_points.submission_id`, `kobo_connections`/`secrets`/`project_links`/`form_links`/`sync_logs`, and storage bucket policies; update TypeScript domain models and Supabase API transport layer.
2. **STAGE 2 — Central MEAL Workspace, MEAL Activity Tracker & Document Version History**: Implement `"MEAL Workspace"` navigation, Organisation Workspace overview, all 16 Project Workspace sections backed by live Supabase queries, full MEAL Activity Tracker (list + calendar + overdue/upcoming), and Document Version History drawer with safe restore.
3. **STAGE 3 — Programme Flow Map & Indicator-Form Relational Integrity**: Implement interactive + printable Programme Flow Map backed exclusively by live foreign keys, clickable record drawers, gap/orphan diagnostics, and normalised `form_question_indicator_links` wiring across Form Builder, Submissions Verification, and Reports.
4. **STAGE 4 — Professional PDF Document Generation Studio**: Install PDF & XLSX dependencies, build live-data PDF Composer supporting all 10 export types, portrait/landscape orientation, org logo/metadata, multi-page tables, charts, Programme Flow vector rendering, confidentiality labels, interactive preview modal, and download.
5. **STAGE 5 — KoboToolbox Backend Edge Functions & Admin Integration Settings**: Build Edge Functions (`kobo-admin`, `kobo-projects`, `kobo-forms`, `kobo-sync`, `kobo-webhook`), local development Edge proxy hookup, SSRF/token protection, and Organisation Admin Kobo Integration Settings UI with live connection testing and disconnect.
6. **STAGE 6 — Kobo Project Management, XLSForm Builder, Deployment & KoboCollect Support**: Add Kobo project import/create/link UI, upgrade Form Builder with groups/sections, conditional `relevant` logic, multi-language labels, XLSForm `.xlsx` import/export, validation, version-checked deployment with overwrite confirmation, and KoboCollect access/status view.
7. **STAGE 7 — Submission Sync, Conflict Resolution, Audit Trail & End-to-End Verification**: Wire manual/scheduled/webhook Kobo submission synchronisation into `form_submissions` verification & DQA queues, add upstream conflict resolution UI, verify audit trail logging, and run full test suite, build, and live UI smoke checks.
