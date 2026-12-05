"""
Direct Smoke Test for Google ADK 2.16.0 Multi-Agent Workflow with Gemini 3.8 Flash on Vertex AI (global).
Executes Scenario B (Operational Plant Diagnosis) end-to-end.
"""

import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

import asyncio
import json
from backend.agents.workflow import stream_agent_workflow

async def run_scenario_b_smoke():
    print("=== Starting ADK 2.x Scenario B Smoke Test ===", flush=True)
    params = {
        "scenario": "scenario_b",
        "target_date": "2025-08-16",
        "anomaly_threshold": 0.15
    }

    event_count = 0
    event_types = set()

    async for sse_line in stream_agent_workflow("scenario_b", params):
        if not sse_line.startswith("data: "):
            continue
        raw_json = sse_line[6:].strip()
        if not raw_json:
            continue
        try:
            payload = json.loads(raw_json)
            event_type = payload.get("event")
            author = payload.get("author")
            event_types.add(event_type)
            event_count += 1
            print(f"[{event_count}] Event: {event_type:12s} | Author: {author:20s}", flush=True)

            if event_type == "tool_call":
                print(f"     -> Tool Call: {payload['data'].get('tool_name')}", flush=True)
            elif event_type == "tool_result":
                print(f"     <- Tool Result for: {payload['data'].get('tool_name')}", flush=True)
            elif event_type == "state_update":
                print(f"     * Shared State Keys: {list(payload['data'].get('state', {}).keys())}", flush=True)
            elif event_type == "validation":
                val = payload['data']
                print(f"     [V] Deterministic Validation: {val.get('status')} ({val.get('passed_checks')}/{val.get('total_checks')} checks)", flush=True)
            elif event_type == "final_report":
                print("     [R] Final Report Synthesized!", flush=True)
            elif event_type == "done":
                print("     [D] Workflow Complete!", flush=True)
        except Exception as e:
            print("Parse error:", e, raw_json)

    print(f"\n=== Completed! Total Events: {event_count}, Event Types: {event_types} ===", flush=True)
    assert "status" in event_types
    assert "tool_call" in event_types
    assert "tool_result" in event_types
    assert "validation" in event_types
    assert "done" in event_types

if __name__ == "__main__":
    asyncio.run(run_scenario_b_smoke())
