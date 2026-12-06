# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

"CreatorFlow AI" / "Google Search Studio" (repo `ytb_v1-source`; releases and CI both live there): a **Windows-first Electron desktop app** for automating AI video production. Docs, comments and UI strings are mostly **Vietnamese**. Features: AI Workflow / Campaign (product images → ad video via Google Flow/Veo), Veo Studio, Motion Control, YouTube Recap pipeline (R1–R4), Vietnamese TTS (VieNeu), watermark removal, publishing schedulers (Pippit/YouTube/Drive).

Four cooperating processes + one browser extension:

| Part | Dir | Stack | Port |
|---|---|---|---|
| Backend | `Backend/` | FastAPI + SQLAlchemy/SQLite, Python 3.11 | 8000 |
| Voice service | `services/voice-service/` | FastAPI + VieNeu-TTS (uv-managed, separate venv) | 8001 |
| Frontend | `Frontend/` | Electron + React 19 + Vite (electron-vite) + Tailwind 4 + `@xyflow/react` | – |
| Chrome extension | `Extensions/FlowsVeo-Clean/` | MV3, esbuild-built | talks to Backend **Veo bridge** on 60526 |
| Launcher | `Desktop/dev.js` | Node | orchestrates all of the above |

The root dir also contains lots of untracked scratch (`*.har`, `*.com` captures, `raw.txt`, `1.txt`, …) — ignore them; they are Flow/Muse network captures used for reverse-engineering.

## Docs

Developer docs index: `docs/README.md` (start with `docs/onboarding.md`). Verified, current references: `docs/flow-integration.md`, `docs/campaign-engine.md`, `docs/recap.md`, `docs/data-and-paths.md`, `docs/modules.md`. Historical plans live in `docs/archive/` — do not treat them as current behaviour. When a change affects one of the current docs, update it in the same change.

## Commands

**Run everything (dev)** — from repo root or `Desktop/`:
```powershell
npm start                    # node Desktop/dev.js: kills stale processes on 8000/8001, starts backend+voice+Electron; dev.js itself watches Backend/**/*.py and restarts ONLY the backend (not uvicorn --reload: on Windows that sends CTRL_C_EVENT to the whole console and shuts everything down)
npm run start:stable --prefix Desktop   # no backend auto-restart on .py edits (use during long jobs; a restart kills running jobs)
npm run stop --prefix Desktop           # clean up leftover dev processes
npm test --prefix Desktop               # tests for dev.js process-kill logic
```
`dev.js` flags: `--reuse`, `--keep-services`, `--no-reload`, `--force`, `--only=backend,voice,frontend`, `--restart-during-jobs` (by default a `.py` edit does NOT restart the backend while Flow jobs or Muse Studio turns are running — it waits, because a restart interrupts jobs Flow may already have charged for and every parallel Muse turn). Every `npm start` boots a *fresh* backend (orphaned uvicorn `--reload` workers on Windows otherwise keep serving old code).

**Backend** (`Backend/`, venv at `Backend/.venv`):
```powershell
pip install -r requirements.txt
python run_server.py                          # uvicorn app.main:app on :8000 (no reload by default; BACKEND_RELOAD=1 enables it, never in the frozen exe)
python -m pytest tests/veo/test_flow_queue.py # single file; add ::test_name for one test
python -m pytest tests/campaign               # a directory
python -m unittest tests.test_watermark_runtime   # CI runs this one with unittest before pyinstaller
pyinstaller --noconfirm backend.spec          # → dist/backend_server.exe
```
Files named `manual_test_*.py` are NOT automated tests (they hit real services). DB migrations: `alembic` (`Backend/alembic/versions`, only 0001–0006 exist; most tables are created at startup via `ensure_*_tables()` / `Base.metadata.create_all`, not alembic).

**Frontend** (`Frontend/`):
```powershell
npm run dev            # electron-vite dev (spawns/reuses backend itself too)
npm run typecheck      # scripts/typecheck.mjs: tsc on tsconfig.web + tsconfig.node, fails only on errors NOT in typecheck-baseline.json (no eslint); after fixing old errors: npm run typecheck -- --update
npm run build          # electron-vite build → out/
npm run test:all       # all frontend node:test files in one command (this is what CI runs); src/shared/__tests__/guardrails.test.ts holds the project's mechanical rules
npm run e2e:up         # isolated real-Electron test env (backend :8010, Vite :5199, data in %TEMP%\creatorflow-e2e); then node scripts/e2e/<name>.e2e.mjs (helpers: scripts/e2e/harness.mjs, example: npm run e2e:muse-cut); always npm run e2e:down
npm test               # node --experimental-strip-types --test src/features/workflow/__tests__/*.test.{ts,mjs}
npm run test:campaign | test:voices | test:veo | test:help | test:studio | test:audio | test:video | test:discover   # other feature test sets (same node:test runner); test:help guards the in-app help docs
node --experimental-strip-types --test path/to/file.test.ts   # single test file
npm run package        # build + electron-builder (needs Backend/dist/backend_server.exe, voice dist exe, ffmpeg-static)
```
Watermark runtime (one-time): `cd Frontend/watermark-runtime && npm install && npx playwright install chromium`.

**Voice service**: `cd services/voice-service && uv sync --locked && uv run python run_server.py`; tests in `services/voice-service/tests`. Profile chosen by `VOICE_PROFILE` env (`turbo-fp32` default, `turbo-int8`, `nano`, `turbo-gpu`).

**Extension** (`Extensions/FlowsVeo-Clean/`, Node ≥ 22):
```powershell
npm ci; npm run build; npm test; npm run test:minify
node --test tests/frames_ui.test.cjs   # single test
npm run verify                         # full: build, tests normal+minified, release build, headless Chromium smoke, zip
```
**Do not edit** the root-level `background.js`, `content.js`, `popup.js`, `popup.html`, `manifest.json` — they are generated from `src/` + `public/` by `npm run build` (this keeps "Load unpacked" on the repo folder working). Rebuild after changing `src/`, and don't reload the extension while a job is running.

**Release**: pushing a `v*` tag runs `.github/workflows/release.yml` (Windows). It requires the same version in `Frontend/package.json`, `Frontend/package-lock.json`, the extension's `package.json`/`package-lock.json`/`public/manifest.json` and the generated root `manifest.json` (run `npm run build` in the extension), and a `docs/releases/<version>.md` file. Jobs run in parallel (validate → backend-exe | voice-exe | extension | frontend-checks → package); only a tag publishes — a manual `workflow_dispatch` run builds and verifies without publishing.

## Architecture

### Backend (`Backend/app/`)
- `main.py` mounts one router per feature package (`ai/{gemini,chatgpt,muse,image_gen}`, `workflow`, `campaign`, `veo`, `recap`, `voices`, `media`, `watermark`, `discover`, `stories`, `publisher_monitor`, `externals/{gdrive,mailtm,pippit,youtube}`). Each package follows `router.py` / `schemas.py` / `service.py` (/ `models.py`). `lifespan` starts the Veo bridge and calls the `ensure_*_table(s)` functions; failures there are swallowed, so check logs.
- `app/db.py` just re-exports `app/core/database.py`. Settings in `app/core/config.py`; user config (Gemini cookies, 9router key, Chrome paths, Muse…) is a JSON file via `app/core/storage.py` (`read_config`), not the DB.
- **Data location** is decided in `core/config.py`: env `APP_DATA_DIR` → else, when PyInstaller-frozen, `%APPDATA%/GoogleSearchApp/Data` → else dev `Backend/Data/` (SQLite `app.db`, `config.json`, `media/`, Chrome profiles). Some modules (e.g. `veo/service.py`) compute `Backend/Data/...` themselves from `__file__`, so path changes must be checked across them.
- The packaged build is the same code frozen by PyInstaller (`backend.spec`); anything that reads bundled files (`prompts/`, `resources/`) must work in both modes.

**Veo / Google Flow integration (the hardest part to understand)** — there is no official API. Flow is driven by the Chrome extension:
`Frontend/Backend caller → veo/service.py (job queue, history, media registry) → veo/bridge.py (ThreadingHTTPServer on loopback :60526, own thread) ⇄ extension polls it`. The bridge holds the shared secret, harvested credentials pool (cookies/tokens from the labs.google tab), the reCAPTCHA solve queue, and extension heartbeat. The extension performs generation inside the logged-in Flow tab (UI automation + page-context fetch) and posts results back. Consequences: jobs cost real credits, so **never add blind retries of POSTs**; Flow sometimes aborts the HTTP request yet still creates the video (recover by polling/matching `mediaId`, don't resubmit). See `docs/PLAN_flow_http_submit.md`, `Extensions/FlowsVeo-Clean/docs/{architecture,bridge-protocol}.md`.

**Extension internals**: single mutable state object in `src/background/runtime/state.js` (don't destructure mutable values); listeners are registered only from `src/background/index.js`; functions in `src/providers/google-flow/page/` run in the page MAIN world via serialization and must be self-contained (no imports/closures). Storage keys are `_vf_*` and the wire protocol is frozen for compatibility.

**Campaign engine (`app/campaign/`, "AI Workflow v2", fashion-ad)** — a DAG of steps (`graph.py`, topologically sorted, validated at import; 8 user-visible blocks) producing **immutable artifacts** (`store.py`). `fingerprint.py`/`engine.py` compute state (`fresh|stale|missing|blocked|pinned` + approval gates) from input fingerprints rather than storing flags; changing inputs never deletes artifacts, it only marks downstream stale. `runner.py` executes with per-resource lane limits (`LANE_LIMITS`: llm/chatgpt-image/flow/local) and `draft`/`final` tiers; `executors/` implement individual steps; `engine` also produces dry-run plans with Flow credit cost (`FLOW_CREDIT` tables hold only verified prices). Design: `docs/PLAN_ai_workflow_campaign.md`, `docs/AI_WORKFLOW_FASHION_DESIGN.md`. Pipeline (STEPS order): garment_source → fact_sheet, cast, style, brief → **look** (gated) → angle → hook → **shot_plan** (sees the approved look image + chosen hook; proposes shot count, `board_type`, duration 3–15 s and ordered `panels`) → script → **anchor_frame** (gated, one image per campaign, locks face/outfit/location) → **storyboard** (gated, per shot: one ChatGPT image with 2–4 frames) → **clip** (paid, Flow Omni 1.2 Ingredients with refs anchor + storyboard + real garment photo; panels become `[0-3s]` timeline lines; never auto-retried) → voice (voice-service TTS) → **assemble** (ffmpeg: captions, voice, BGM, concat → final mp4). Map steps hash only `StepDef.item_fields` of a shot, so editing a voiceover never stales storyboards/clips; a step only goes stale once its upstream *artifact* is regenerated/approved. `StepDef.isolated` steps (voice, assemble) run only themselves on approved/existing results and never pull stale paid steps (clip) back into a run. `style.master_scene` is the single location. Assemble defaults to `edit_style=shots` (whole clips); `micro` is the optional beat-cut mode (`executors/edit_plan.py`). Prices: `graph.FLOW_CREDIT_R2V` holds only measured points, `clip_cost_estimate` is a labelled formula for the rest and also feeds the budget cap. See `docs/PLAN_campaign_v24_storyboard_ingredients.md`. The older `app/workflow/` (canvas + Motion Control) and frontend `features/workflow/` coexist with it.

**Recap (`app/recap/`)**: R1 YouTube transcript → Gemini script, R2 yt-dlp download + ffmpeg cut, R3 Vietnamese TTS via voice-service (atempo-fit per scene), R4 mux + concat into final. Relies on ffmpeg on PATH and the Gemini web cookie (Gemini is accessed via cookie-based web client in `ai/gemini`, not the public API). Historical plans/issue notes in `docs/archive/RECAP_*.md`.

### Frontend (`Frontend/`)
- `electron/main.ts` (main) + `preload.ts`; renderer in `src/`. Dev: spawns `python run_server.py` if backend isn't up; packaged: spawns `resources/bin/backend_server.exe` and `voice_server.exe`, plus ffmpeg from `ffmpeg-static`.
- `src/App.tsx` is the sidebar router; each sidebar page lives in `src/features/<name>/` (campaign, workflow, veo-studio, studio, video, watermark, voices, bgm, discover, stories, publisher, youtube-publisher, monitor, muse-studio, settings, dashboard, history, help). Features talk to the Backend over HTTP at `127.0.0.1:8000`; shared helpers in `src/shared/`.
- Tests are plain `node:test` on `.ts` files via `--experimental-strip-types`, so tested modules must be pure TS (no React/DOM imports, no path aliases).

### In-app help (`Frontend/src/features/help/`)
- **Data**: one typed `HelpDoc` per sidebar page in `data/<name>Doc.ts` (`pageId`, `summary`, `verifiedAt`, `requires`, `start`, `areas`, `concepts`, `problems`, `related`, `changes`). `registry.ts` exposes `HELP_DOCS: Record<PageId, HelpDoc>` (exhaustive, so a new page without a doc fails `tsc`) and `HELP_GROUPS` generated from `NAV_STRUCTURE`. `data/overviewGuide.ts` is the cross-page "Tổng quan quy trình" (journeys of page chips). `model.ts` holds the types and pure helpers (`searchDocs` accent-insensitive AND search, `sectionsOf`, `recentChanges`, `allText`); `registry.ts`/`model.ts` are pure so `node:test` can load them.
- **UI**: `components/HelpDrawer.tsx` (+ `.css`) renders the two-column drawer: page list + search on the left, doc / search results / overview on the right with a one-row table of contents. `App.tsx` opens it on F1 or the "?" button and on the `creatorflow:open-help` event.
- **Contextual hints**: `hints.ts` maps a key to `{pageId, anchor}`; put `<HelpHint hint="…" />` (`components/HelpHint.tsx`, a `<span role="button">` so it can sit inside buttons/labels) next to a hard block. `anchor` is an `HelpArea.id` or a section key (`start`, `problems`, …). Programmatic: `openHelp(pageId, anchor?)` from `openHelp.ts`.
- **Writing/maintaining a doc**: derive every claim from the code (button labels, error strings, constants) and only then set `verifiedAt` to today; `verifiedAt` means "checked against the code", not "run against live Flow/Drive/Pippit". Prefer dropping a detail you can't confirm. Keep area `id`s stable (hints and deep links use them). Add a dated line to `changes` for user-visible changes (feeds the "Có gì mới" list). Do not mention removed features outside `changes`; when you remove one, add its name to `BANNED_TERMS` in `help.test.ts`.
- **Tests**: `npm run test:help` checks nav↔registry parity, `verifiedAt` format, related/hint anchors, banned stale terms, and that every doc has start steps, areas, problems and related pages.

### Voice service
Standalone process so the heavy model isn't loaded in Backend; Backend reaches it through `app/voices/voice_client.py` (`voice_service_url` setting) and the browser only ever calls Backend's `/api/voices`. One inference session at a time.

## Conventions & gotchas
- Project skills (index, order and draft/stable status: `.claude/skills/README.md`): `verify-change` (which checks to run, isolated e2e, report format), `fix-root-cause` (turn a fixed bug into a test/typecheck/CI guardrail instead of a new note here); drafts for big ideas: `restate-intent` → `feature-map` → `show-me` → `assess-idea`. A workflow repeated twice becomes a script or harness helper, not more prose. **Auto-trigger rules — invoke the skill (via the Skill tool) BEFORE answering when the prompt matches:**

  | Trigger (từ / mẫu trong prompt) | Skill | Ghi chú |
  |---|---|---|
  | Brain dump dài (≥ 5 dòng ý tưởng lộn xộn), "tích hợp", "nhúng … vào …", "làm tính năng mới", mô tả tính năng có thể hiểu nhiều cách | `restate-intent` | Nhắc lại rồi dừng chờ xác nhận; chưa viết code |
  | "nằm ở đâu", "luồng chạy thế nào", "cấu trúc của …", ảnh chụp màn hình kèm câu hỏi về khu UI, "bản đồ", ý tưởng gắn vào trang có sẵn mà chưa có bản đồ trong cuộc trò chuyện | `feature-map` | Dựng bản đồ 6 lớp từ code trước khi trả lời |
  | "vẽ", "cho xem", "sơ đồ", "luồng", "so sánh A B", giải thích luồng ≥ 3 bước / ≥ 2 tiến trình, đề xuất thiết kế | `show-me` | Chọn hình phù hợp; trong chat dùng ASCII |
  | "ý tưởng này thế nào", "nên làm A hay B", "có rủi ro gì", "đánh giá", trước thay đổi lớn / tốn tiền / khó hoàn tác | `assess-idea` | Yêu cầu `restate-intent` + `feature-map` trước nếu chưa có |
  | Sửa xong code, "xong chưa", "kiểm tra đi", "test", trước khi báo "đã xong" hoặc commit | `verify-change` | Chạy đúng lệnh theo phần đã sửa |
  | Sửa bug, lỗi lặp lại, "lỗi này xảy ra lần nữa", định thêm dòng nhắc vào CLAUDE.md / memory | `fix-root-cause` | Tìm nguyên nhân gốc → guardrail bằng code |

  Nếu prompt khớp nhiều skill: theo thứ tự `restate-intent` → `feature-map` → `show-me` → `assess-idea`. Việc nhỏ đã rõ (sửa một lỗi có log, đổi một nhãn, câu hỏi chỉ đọc code có đáp án ngắn) thì KHÔNG gọi skill, trả lời thẳng.
- Windows paths and PowerShell are the norm. ffmpeg `drawtext` with `fontfile=`/`textfile=` breaks on drive-letter colons/spaces: use relative paths with `cwd` set to the temp dir. `drawtext` WITHOUT `fontfile=` crashes the Windows ffmpeg build (0xC0000005, Fontconfig) — always pass one (`app/media/fonts.py`: `find_font` / `stage_font`).
- yt-dlp must be kept current (YouTube blocks); working flags use nightly + node + `ejs:github`, not cookies.
- Recap video encoding: R2 cuts with `libx264 -preset veryfast` (frame-accurate; `-c copy` caused fast-forward/cut-off artefacts); the merge muxes with `-c:v copy` and concatenates with the concat demuxer (stream copy). There is no `_pick_video_encoder` any more. See `docs/recap.md`.
- Manual raw text/file input to the Gemini script step is sent as-is (no normalization); `raw.txt` is persisted for inspection.
- Each new phase of AI Workflow v2 is expected to ship with a clickable UI and a Playwright e2e, not just backend code.
- In-app help (F1 / "?" drawer) must stay in sync with the UI: when you rename/remove/add a sidebar page, block, button or flow, update its doc and bump `verifiedAt` (see "In-app help" below). `npm run test:help` enforces it.
- Sidebar pages are defined once in `Frontend/src/shared/navModel.ts` (`NAV_STRUCTURE`, `PageId`); `constants.ts` only attaches icons. The page label doubles as the `activePage` key, the help doc key and the `relatedPages`/`openHelp` id, so renaming a page = change it there and let `tsc` point at the rest. Current names: "Canvas AI" (node-graph + Motion Control, formerly "AI Workflow"), "Chiến dịch AI" (campaign engine), "Recap & Audio" (formerly "Workflow": tabs "Workflow YouTube" and "Workflow Audio").
- Modules that tests import under `node --experimental-strip-types` (including anything they pull in transitively, e.g. `shared/constants.ts` → `navModel.ts`) must import siblings WITH the `.ts` extension; a bare `./x` import breaks only the node test run, not `tsc`/Vite.
- README.md (Vietnamese) has per-sidebar setup instructions and still describes some older structure; prefer the code when they disagree.
