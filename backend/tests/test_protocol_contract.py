"""Protocol contract tests ensuring Python emitted events align with TypeScript definitions."""

from __future__ import annotations

import ast
import pathlib
import re

REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]


def _extract_python_emitted_event_types() -> set[str]:
    emitted: set[str] = set()
    targets = [
        REPO_ROOT / "backend" / "baymax" / "agent" / "baymax_agent.py",
        REPO_ROOT / "backend" / "baymax" / "agent" / "tools_vision_location.py",
        REPO_ROOT / "backend" / "baymax" / "agent" / "tools_care.py",
        REPO_ROOT / "backend" / "baymax" / "agent" / "tools_schedule_web.py",
        REPO_ROOT / "backend" / "baymax" / "agent" / "worker.py",
        REPO_ROOT / "backend" / "baymax" / "agent" / "reminders_loop.py",
        REPO_ROOT / "backend" / "baymax" / "vision" / "guardian.py",
    ]
    for path in targets:
        tree = ast.parse(path.read_text(encoding="utf-8"))
        for node in ast.walk(tree):
            if (
                isinstance(node, ast.Call)
                and isinstance(node.func, ast.Attribute)
                and node.func.attr == "emit"
                and node.args
                and isinstance(node.args[0], ast.Constant)
                and isinstance(node.args[0].value, str)
            ):
                emitted.add(node.args[0].value)
    return emitted


def _extract_ts_handled_event_types() -> set[str]:
    events_ts = (REPO_ROOT / "web" / "lib" / "baymaxEvents.ts").read_text(encoding="utf-8")
    baymax_ts = (REPO_ROOT / "web" / "lib" / "useBaymax.ts").read_text(encoding="utf-8")
    found = set(re.findall(r'env\.type\s*===\s*"([a-z0-9_.]+)"', baymax_ts))
    found.update(re.findall(r'"([a-z0-9_.]+)":\s*\(', events_ts))
    return found


def _extract_judge_or_doc_event_types() -> set[str]:
    judge_src = (REPO_ROOT / "web" / "lib" / "judgeEvents.ts").read_text(encoding="utf-8")
    doc_src = (REPO_ROOT / "docs" / "03-PROTOCOL.md").read_text(encoding="utf-8")
    found = set(re.findall(r'"([a-z]+\.[a-z_]+)"', judge_src))
    found.update(re.findall(r"`([a-z]+\.[a-z_]+)`", doc_src))
    return found


def test_python_and_typescript_protocol_events_agree() -> None:
    py_events = _extract_python_emitted_event_types()
    ts_phone_events = _extract_ts_handled_event_types()
    doc_and_judge = _extract_judge_or_doc_event_types()
    ts_known = ts_phone_events | doc_and_judge

    # Every emitted event from Python must be documented & known to TS clients
    missing_from_contract = py_events - ts_known - {"error"}
    assert not missing_from_contract, (
        f"Events missing in TS/protocol contract: {missing_from_contract}"
    )

    # Verify TypeScript ProtocolEnvelope v=1 keys exist cleanly
    proto_ts = (REPO_ROOT / "web" / "lib" / "protocol.ts").read_text(encoding="utf-8")
    for field in ("v: 1;", "seq: number;", "ts: number;", "session: string;", "type: string;"):
        assert field in proto_ts


def test_tool_call_names_and_client_messages_sync() -> None:
    worker_py = (REPO_ROOT / "backend" / "baymax" / "agent" / "worker.py").read_text(
        encoding="utf-8"
    )
    baymax_ts = (REPO_ROOT / "web" / "lib" / "useBaymax.ts").read_text(encoding="utf-8")
    py_client_msgs = set(re.findall(r'"([a-z0-9_.]+)":\s*_handle_', worker_py))
    py_client_msgs.update(re.findall(r'mtype\s*==\s*"([a-z0-9_.]+)"', worker_py))
    ts_sent = set(re.findall(r'sendClient\("([a-z0-9_.]+)"', baymax_ts))
    # Every client message sent by useBaymax.ts (except client.hello capability) is handled by worker
    assert ts_sent - {"client.hello"} <= py_client_msgs
