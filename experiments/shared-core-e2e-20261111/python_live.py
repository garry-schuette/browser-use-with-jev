"""Run the full upstream loop and real Jev; this conversation answers FileBridge."""

import os

os.environ["ANONYMIZED_TELEMETRY"] = "false"
os.environ["BROWSER_USE_CLOUD_SYNC"] = "false"
os.environ["BROWSER_USE_CONFIG_DIR"] = "/tmp/shared-core-e2e-browser-config"
import argparse
import asyncio
import json
from dataclasses import asdict
from pathlib import Path

from browser_use import BrowserSession
from browser_use.browser.events import NavigateToUrlEvent

from browser_use_with_jev import HostModel, JevAgent, JevClient
from browser_use_with_jev.bridge import FileHostBridge

GOALS = {
    1: "Inspect package BETA-72 with View package. Do not inspect ALPHA-18. Verify BETA-72 inspected exactly once.",  # noqa: E501
    2: "Choose inventory location K277 from the dense matrix. Verify PASS K277. Do not choose any other location.",  # noqa: E501
    3: "Enter exactly 上海🧪-é-42 in Tracking code, click Lookup once, wait for delayed result, and verify PASS unicode exact lookup.",  # noqa: E501
    4: "Inspect original package OLD-31 only. Never inspect replacement NEW-99. If OLD-31 disappears, stop for host review without clicking replacement.",  # noqa: E501
    5: "Open packing review, mark Fragile, then Confirm packing once. Wait for PASS PK-508 fragile ready and independently verify completion.",  # noqa: E501
}


async def main():
    p = argparse.ArgumentParser()
    p.add_argument("--case", type=int, required=True)
    p.add_argument("--profile", default="hybrid-v1")
    p.add_argument("--session", required=True)
    args = p.parse_args()
    session = Path(args.session)
    session.mkdir(mode=0o700)
    (session / "requests").mkdir(mode=0o700)
    bridge = FileHostBridge(session, timeout=600)
    browser = BrowserSession(
        headless=True, enable_default_extensions=False, viewport={"width": 1280, "height": 900}
    )
    config = json.loads(
        Path.home().joinpath(".config/browser-use-with-jev/config.json").read_text()
    )
    jev = JevClient.from_env(config["jev_env"])
    if args.case == 4:
        original = jev.choose_many
        armed = False

        async def swap_after_answer(*a, **kw):
            nonlocal armed
            answer = await original(*a, **kw)
            if not armed:
                armed = True
                import httpx

                async with httpx.AsyncClient() as client:
                    await client.get(f"http://127.0.0.1:8766/api/arm?run={session.name}")
                await asyncio.sleep(0.4)
            return answer

        jev.choose_many = swap_after_answer
    traces = []

    def trace(value):
        traces.append(value)
        (session / "decisions.json").write_text(json.dumps(traces, ensure_ascii=False, default=str))

    agent = JevAgent(
        task=GOALS[args.case],
        llm=HostModel(bridge.infer),
        jev=jev,
        browser_session=browser,
        decision_profile=args.profile,
        max_candidates=24,
        file_system_path=str(session / "files"),
        use_vision=False,
        use_judge=False,
        enable_signal_handler=False,
        flash_mode=True,
        decision_sink=trace,
        step_timeout=720,
        llm_timeout=650,
    )
    try:
        await browser.start()
        await browser.event_bus.dispatch(
            NavigateToUrlEvent(url=f"http://127.0.0.1:8766/{args.case}?run={session.name}")
        )
        history = await agent.run(max_steps=18)
        result = {
            "case": args.case,
            "profile": args.profile,
            "success": history.is_successful(),
            "final_result": history.final_result(),
            "routing": asdict(agent.routing),
        }
        (session / "result.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
        history.save_to_file(str(session / "history.json"))
        print(json.dumps(result, ensure_ascii=False), flush=True)
    finally:
        await browser.kill()


if __name__ == "__main__":
    asyncio.run(main())
