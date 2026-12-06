# SolarTwin JEJU - Agent Rules & Guidelines

## 1. Core Principles
- **No Mock Data**: Real PVDAQ 2107 data, real metrics (MAE/RMSE), real tool call logs.
- **Separation of Concerns**: Explicitly separate real data (PVDAQ), simulation (Jeju presets), and scenarios (curtailment).
- **Deterministic Math**: All physical generation, financial metrics (NPV/IRR/Payback), and stats must be calculated by deterministic Python functions. LLMs only interpret tool returns.
- **Fair Evaluation**: Train/Val/Test splits must be chronological. Compare all 4 models (pvlib, pvlib+factor, XGBoost, Hybrid) on the same unseen test period.
- **No Premature Assumptions**: Do not assume the Hybrid model is best until proven by metrics.
- **Precision**: Distinguish kW vs kWh, UTC vs KST, and measurement intervals. Do not double-count SMP/REC/PPA.
- **ADK Version**: Strictly use Google ADK 2.x syntax. No 1.x mixing.
- **Security**: Use ADC and Cloud Run service accounts. Never commit keys or `.env`.
- **Phase 5 Scope Extension**: Jeju continuous cadastral parcel search (`AL_D002_50_20261108`), BigQuery GIS (`jeju_parcels` with `GEOGRAPHY` and `SEARCH INDEX`), and Shapely irregular-polygon solar module auto-packing.
- **Out of Scope**: VWorld live cadastral APIs, real-time external weather/grid APIs, SCADA, transfer learning, login, CI/CD, separate MCP servers, Playwright.

## 2. Architecture
- **Frontend**: React, TypeScript, Leaflet (Canvas), Recharts, Motion (`motion/react`), Tailwind CSS
- **Backend**: FastAPI, Pydantic, SSE Streaming
- **Agent/LLM**: Google ADK 2.x Graph Workflow, Vertex AI (`location="global"`, 2-tier routing: `gemini-3.8-flash` for verification/diagnosis + `gemini-3.5-flash-lite` for fast tool summarization)
- **Data/ML**: BigQuery, BQML XGBoost, Managed BigQuery MCP (or Python BQ Function Tool)
- **Engines**: pvlib, pvanalytics, numpy-financial
- **Deployment**: Single Docker container (FastAPI serving React static build) on Google Cloud Run
- **Git**: Single `main` branch, sequential commits. No worktrees or multiple branches.
