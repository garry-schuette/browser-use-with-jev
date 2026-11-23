import json
import runpy
import subprocess
import sys
from pathlib import Path

import httpx
import pytest

from browser_use_with_jev.actions import Candidate
from browser_use_with_jev.jev import JevClient
from browser_use_with_jev.shared import SharedCore, SharedCoreError
from browser_use_with_jev.shared_adapter import frame_for_candidates

ROOT = Path(__file__).resolve().parents[1]
CHECK = runpy.run_path(str(ROOT / "scripts/check_shared_core_contracts.py"))["validate_bundle"]


def fixture(name="cua-ax"):
    return json.loads((ROOT / f"contracts/shared-core/v1/examples/{name}.json").read_text())


def test_same_persistent_core_serves_all_backend_contracts():
    core = SharedCore()
    try:
        process_ids = set()
        for name in ["cua-ax", "cua-dom-dispatched-error", "browser-use"]:
            bundle = fixture(name)
            frame = bundle["frame"]
            projection = core.call("project", frame=frame)
            routed = core.call("route", frame=frame, view=projection["view"])
            CHECK({"schemaVersion": "1.0-draft", "frame": frame, "plan": routed["plan"]})
            process_ids.add(core._process.pid)
        assert len(process_ids) == 1
    finally:
        process = core._process
        core.close()
        assert process.poll() is not None


def test_actual_sidebar_adapter_and_projected_plans_match_schema():
    code = """
      import {filterDecision} from './skills/browser-use-with-jev/sidebar-filter.mjs';
      const state = 'Browser tab: 1, Title: "T", URL: "https://example.org".\\n0 AXWebArea T\\n' +
        Array.from({length:300}, (_,i) => `  ${i+1} button Item ${i}`).join('\\n');
      const actions = Array.from({length:300}, (_,i) => ({op:'click',index:i+1,
        name:`Item ${i}`,description:`Click Item ${i}`}));
      console.log(JSON.stringify(['focused','full'].map(level => {
        const {frame,plan}=filterDecision({state,actions,goal:'Open Item 299',
          level,maxChars:40000});
        return {schemaVersion:'1.0-draft',frame,plan};
      })));
    """
    result = subprocess.run(
        ["node", "--input-type=module", "-e", code],
        cwd=ROOT,
        capture_output=True,
        text=True,
        check=True,
        timeout=10,
    )
    for bundle in json.loads(result.stdout):
        CHECK(bundle)


def test_serialized_operation_plan_and_recursive_subpool_match_contract():
    core = SharedCore()
    try:
        frame = frame_for_candidates(
            {f"a{i}": Candidate(f"Control {i}", {"click": {"index": i}}) for i in range(100)},
            limit=6,
        )
        frame["budget"]["request"]["maxQuestions"] = 1
        projection = core.call(
            "project",
            frame=frame,
            cursor={
                "level": "off",
                "operation": None,
                "actionPage": 0,
                "evidencePage": 0,
                "groupId": None,
            },
        )
        route = core.call("route", frame=frame, view=projection["view"])
        CHECK({"schemaVersion": "1.0-draft", "frame": frame, "plan": route["plan"]})
        assert list(route["questions"]) == ["operation"]
        pool = ["a95", "a96", "a97", "a98", "a99"]
        route = core.call(
            "route",
            frame=frame,
            view=projection["view"],
            options={"poolIds": pool, "description": "click"},
        )
        CHECK({"schemaVersion": "1.0-draft", "frame": frame, "plan": route["plan"]})
        assert route["plan"]["view"]["poolCandidateIds"] == pool
    finally:
        core.close()


def test_adapter_retains_evidence_and_keeps_native_actions_out_of_frame(page):
    frame = frame_for_candidates(
        {
            "a0": Candidate("Click Next", {"click": {"index": 1}}, dom_index=1),
            "a1": Candidate("Ask host for Search text", None, "text_input:2", 2),
        },
        page=page,
    )
    CHECK({"schemaVersion": "1.0-draft", "frame": frame})
    assert frame["observation"]["evidence"][-1]["text"] == page.dom_state.llm_representation()
    assert frame["candidateSet"]["candidates"][1]["kind"] == "handoff"
    assert all("action" not in c for c in frame["candidateSet"]["candidates"])
    assert frame["candidateSet"]["candidates"][0]["target"]["id"] == "n:1"


def test_same_url_tabs_require_actual_active_identity(page):
    from browser_use.browser.views import TabInfo

    page.tabs.append(TabInfo(url=page.url, title=page.title, target_id="other-tab"))
    with pytest.raises(ValueError, match="ambiguous"):
        frame_for_candidates({}, page=page)
    frame = frame_for_candidates({}, page=page, active_tab_id="other-tab")
    assert frame["observation"]["tabId"] == "other-tab"


def test_worker_failure_is_safe_and_does_not_expose_input():
    core = SharedCore()
    try:
        with pytest.raises(SharedCoreError) as error:
            core.call("arbitrary-code", private="private-page-data")
        assert "private-page-data" not in str(error.value)
        assert core._process is None
        assert core.call("size", text="a😀汉", unit="utf8_bytes") == 8
    finally:
        core.close()


def test_worker_timeout_terminates_process(tmp_path):
    program = tmp_path / "slow-node"
    program.write_text("#!/bin/sh\nexec sleep 5\n")
    program.chmod(0o700)
    core = SharedCore(node=str(program), timeout=0.05)
    with pytest.raises(SharedCoreError, match="timed out"):
        core.call("size", text="x", unit="utf8_bytes")
    assert core._process is None


def test_missing_runtime_fails_safely():
    core = SharedCore(node=str(Path(sys.executable).parent / "missing-node"))
    with pytest.raises(SharedCoreError, match="transport failed"):
        core.call("size", text="x", unit="utf8_bytes")


async def test_hybrid_projection_navigates_to_last_candidate_without_dropping_it(agent):
    instance, host = agent
    instance.decision_profile = "hybrid-v1"
    instance.candidate_provider = lambda p, s: [
        Candidate(f"Observed control {i}", {"click": {"index": i + 1}}) for i in range(350)
    ]
    instance.allow_candidate = lambda c: c.label.startswith("Observed control")
    instance.jev.choose = JevClient.choose.__get__(instance.jev)
    requests = []

    def handler(request):
        body = json.loads(request.content)
        requests.append(body)
        answers = {}
        for qid, question in body["questions"].items():
            choices = question["criteria"]
            choice = next(
                (key for key, value in choices.items() if value == "Observed control 349"), None
            )
            for text in [
                "Choose a click target",
                "Show broader",
                "Show next permitted action page",
            ]:
                if choice is None:
                    choice = next(
                        (
                            key
                            for key, value in choices.items()
                            if isinstance(value, str) and value.startswith(text)
                        ),
                        None,
                    )
            choice = choice or "HOST"
            answers[qid] = {
                "type": "choice",
                "choice": choice,
                "confidence": 0.99,
                "probabilities": {key: float(key == choice) for key in choices},
            }
        return httpx.Response(200, json={"model": "jev-test", "answers": answers})

    instance.jev.transport = httpx.MockTransport(handler)
    result = await instance.get_model_output([])
    assert result.action[0].model_dump(exclude_none=True) == {"click": {"index": 350}}
    assert len(requests) > 3
    assert instance.routing.jev_actions == 1
    host.assert_not_called()


async def test_shared_worker_error_hands_back_without_executing(agent, monkeypatch):
    from browser_use_with_jev.shared import core

    instance, host = agent
    monkeypatch.setattr(
        core, "call", lambda *a, **k: (_ for _ in ()).throw(SharedCoreError("safe failure"))
    )
    await instance.get_model_output([])
    assert instance.routing.jev_actions == 0
    assert instance.routing.handoffs == {"jev_error": 1}
    host.assert_awaited_once()
