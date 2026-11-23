"""Thin adapter: selection changes, upstream execution and tools remain intact."""

import asyncio
import hashlib
import json
import re
import time
import uuid
from collections.abc import Callable
from dataclasses import asdict, dataclass, field

from .runtime import check_browser_runtime

check_browser_runtime()

from browser_use import Agent  # noqa: E402
from browser_use.llm.messages import UserMessage  # noqa: E402

from .actions import Candidate, candidates, fingerprint  # noqa: E402
from .context import decision_context  # noqa: E402
from .jev import JevClient, JevError  # noqa: E402
from .routing import HANDOFFS  # noqa: E402
from .shared import SharedCoreError, core  # noqa: E402
from .shared_adapter import frame_for_candidates, references  # noqa: E402


class StaleDecision(RuntimeError):
    """Browser changed during a decision. Let the next upstream step observe again."""


class Handoff(Exception):
    """A routing stage needs the original host; carries a local reason only."""


@dataclass
class RoutingStats:
    jev_calls: int = 0
    jev_actions: int = 0  # Selected actions, not a claim of successful execution.
    host_calls: int = 0
    jev_errors: int = 0
    stale_decisions: int = 0
    jev_ms: float = 0
    handoffs: dict[str, int] = field(default_factory=dict)


class JevAgent(Agent):
    """Browser Use Agent with Jev-first routing and an explicit host-model fallback.

    ``llm`` remains the full upstream model, including extraction and verification.
    It can also be a HostModel callback supplied by an embedding agent.
    ``allow_candidate`` restricts Jev delegation only; it is not an authorization
    boundary for upstream tools or the host model.
    """

    def __init__(
        self,
        *args,
        jev: JevClient,
        min_confidence: float = 0.65,
        max_candidates: int = 128,
        max_context_chars: int = 40000,
        host_every: int | None = None,
        jev_on_error: str = "handoff",
        allow_candidate: Callable[[Candidate], bool] | None = None,
        candidate_provider: Callable | None = None,
        decision_sink: Callable[[dict], None] | None = None,
        decision_profile: str = "python-v1",
        **kwargs,
    ):
        if not 0 <= min_confidence <= 1 or max_candidates < 1 or max_context_chars < 1:
            raise ValueError("Invalid Jev routing limits")
        if (host_every is not None and host_every < 1) or jev_on_error not in {
            "handoff",
            "raise",
        }:
            raise ValueError("Invalid host handoff settings")
        if kwargs.get("llm") is None and len(args) < 2:
            raise ValueError("Supply llm explicitly (a Browser Use model or HostModel callback)")
        if decision_profile not in {"python-v1", "hybrid-v1"}:
            raise ValueError("Invalid shared decision profile")
        self.decision_profile = decision_profile
        self._shared_run_id = uuid.uuid4().hex
        self.jev = jev
        self.min_confidence = min_confidence
        self.max_candidates = max_candidates
        self.max_context_chars = max_context_chars
        self.host_every = host_every
        self.jev_on_error = jev_on_error
        self.allow_candidate = allow_candidate
        self.candidate_provider = candidate_provider
        self.decision_sink = decision_sink
        self._round = 0
        self._decision_record = {}
        self.routing = RoutingStats()
        self._jev_page = None
        self._jev_tab_id = None
        self._jev_streak = 0
        self._last_jev_action = None
        super().__init__(*args, **kwargs)
        # Overrides may contain application constraints; never strip them.
        self._jev_system_text = (
            self._message_manager.system_prompt.text
            if self.settings.override_system_message is None
            else None
        )
        self._jev_system_extension = self.settings.extend_system_message

    async def _get_next_action(self, browser_state_summary):
        # Only protected hook used. Pinned and covered by upstream contract tests.
        self._jev_page = browser_state_summary
        self._jev_tab_id = self.browser_session.agent_focus_target_id
        try:
            return await super()._get_next_action(browser_state_summary)
        finally:
            self._jev_page = None
            self._jev_tab_id = None

    def _trace(self, **values):
        self._decision_record.update(values)
        if self.decision_sink:
            try:
                self.decision_sink(dict(self._decision_record))
            except Exception:
                # A failed trace sink must not interrupt routing or expose its
                # exception (which may contain credentials or page content).
                self.logger.warning("Jev decision trace sink failed")

    async def _host(self, messages, reason):
        self._trace(outcome="host", handoff_reason=reason)
        self.routing.host_calls += 1
        self.routing.handoffs[reason] = self.routing.handoffs.get(reason, 0) + 1
        self._jev_streak = 0
        self._last_jev_action = None
        self.logger.info("Jev → host: %s", reason)
        hint = UserMessage(
            content=(
                f"Jev routing handoff: {reason}. Use the current browser evidence and the original "
                "task. Verify outcomes independently. Jev has not asserted task completion."
            )
        )
        return await super().get_model_output([*messages, hint])

    async def _fresh(self, before):
        fresh = await self.browser_session.get_browser_state_summary(
            cached=False, include_screenshot=False
        )
        if fresh.state_error or fingerprint(fresh) != before:
            self._trace(outcome="stale")
            self.routing.stale_decisions += 1
            raise StaleDecision("Browser changed during Jev selection; no action returned")

    def _action_identity(self, page, action):
        # Wait/scroll are incremental by design. Other immediate repeats need
        # host review even if the previous action changed the page. Bind indexed
        # actions to native identity so DOM renumbering cannot hide a replay.
        if next(iter(action)) in {"wait", "scroll"}:
            return None
        normalized = {}
        for name, params in action.items():
            params = dict(params)
            node = page.dom_state.selector_map.get(params.get("index"))
            if node is not None:
                index = params.pop("index")
                params["target_identity"] = (
                    node.target_id,
                    node.frame_id,
                    node.backend_node_id if node.backend_node_id is not None else index,
                    node.node_name,
                    getattr(node.ax_node, "name", None),
                    node.attributes.get("href"),
                )
            normalized[name] = params
        return json.dumps([page.url, self._jev_tab_id, normalized], sort_keys=True)

    def _accepted(self, decision):
        self._trace(decision=asdict(decision))
        if decision.choice in HANDOFFS:
            raise Handoff(decision.choice.lower())
        if decision.confidence < self.min_confidence:
            raise Handoff("low_confidence")
        return decision.choice

    async def _ask(self, context, questions, phase, *, flat=False):
        if flat:
            questions = self.jev.build_request(context, questions["next"]["criteria"])["questions"]
        request = self.jev.build_questions_request(context, questions)
        request_chars = len(json.dumps(request, ensure_ascii=False))
        entry = {
            "phase": phase,
            "request": request,
            "request_chars": request_chars,
            "choice_counts": {key: len(q["criteria"]) for key, q in questions.items()},
            "submitted": False,
        }
        prior = self._decision_record.get("requests", [])
        self._trace(
            requests=[*prior, entry],
            request=request,
            request_chars=request_chars,
            request_submitted=False,
        )
        if request_chars > self.max_context_chars:
            raise Handoff("context_limit")
        entry = {**entry, "submitted": True}
        self._trace(
            requests=[*prior, entry],
            jev_requested=True,
            request_submitted=True,
            outcome="requesting",
        )
        self.routing.jev_calls += 1
        try:
            if flat:
                decision = await self.jev.choose(context, questions["next"]["criteria"])
                answers, elapsed_ms = {"next": decision}, decision.elapsed_ms
            else:
                result = await self.jev.choose_many(context, questions)
                answers, elapsed_ms = result.answers, result.elapsed_ms
        except JevError:
            self._trace(requests=[*prior, {**entry, "outcome": "jev_error"}], outcome="jev_error")
            self.routing.jev_errors += 1
            if self.jev_on_error == "raise":
                raise
            raise Handoff("jev_error") from None
        self.routing.jev_ms += elapsed_ms
        self._trace(
            requests=[*prior, {**entry, "answers": {k: asdict(v) for k, v in answers.items()}}],
            outcome="selected",
        )
        return answers

    async def _select(self, options, context, before, dom_indices):
        limit = min(self.max_candidates, 255)
        registry = {f"a{i}": c for i, c in enumerate(options)}
        frame = frame_for_candidates(
            registry,
            page=self._jev_page,
            active_tab_id=self._jev_tab_id,
            goal=self.task,
            run_id=self._shared_run_id,
            revision=hashlib.sha256(
                json.dumps([self.task, self._jev_system_extension], ensure_ascii=False).encode()
            ).hexdigest(),
            context=json.dumps(context, ensure_ascii=False),
            limit=limit,
            max_size=self.max_context_chars,
            profile=self.decision_profile,
        )
        frame["policy"]["minConfidence"] = self.min_confidence
        cursor = {
            "level": "off" if self.decision_profile == "python-v1" else "focused",
            "operation": None,
            "actionPage": 0,
            "evidencePage": 0,
            "groupId": None,
        }
        refs = references(registry, dom_indices)

        async def invoke(method, **args):
            try:
                return await asyncio.to_thread(core.call, method, **args)
            except SharedCoreError as error:
                if str(error) in {"candidate_limit", "context_limit"}:
                    raise Handoff(str(error)) from None
                raise

        # Cursor transitions are bounded even when Jev repeatedly requests views.
        for _ in range(64):
            prepared = await invoke("prepare", frame=frame, cursor=cursor, references=refs)
            projection = prepared["projection"]
            plan, questions = prepared["plan"], prepared["questions"]
            root = plan["questions"][0]
            self._trace(
                shared_core={
                    "basis": plan["basis"],
                    "profile": self.decision_profile,
                    "projection": projection["details"],
                },
                shared_plan=plan,
            )
            if root["id"] == "next":
                self._trace(routing_mode="flat")
            else:
                self._trace(
                    routing_mode="hierarchical",
                    operation_counts={
                        o["id"]: len(
                            next(
                                g for g in plan["groups"] if g["id"] == o["target"].get("groupId")
                            )["candidateIds"]
                        )
                        for o in root["options"]
                        if o["target"]["kind"] == "group"
                    },
                )
            if (
                len(questions) > 1
                and len(
                    json.dumps(
                        self.jev.build_questions_request(context, questions), ensure_ascii=False
                    )
                )
                > self.max_context_chars
            ):
                questions = {root["id"]: questions[root["id"]]}
                self._trace(routing_mode="hierarchical_serial")
            answers = await self._ask(
                context,
                questions,
                "flat" if root["id"] == "next" else "operation",
                flat=root["id"] == "next",
            )
            question, answer = root, answers[root["id"]]
            while True:
                try:
                    key = self._accepted(answer)
                except Handoff as error:
                    if str(error) in {"host", "low_confidence"} and cursor["level"] in {
                        "focused",
                        "balanced",
                    }:
                        cursor = {
                            **cursor,
                            "level": "balanced" if cursor["level"] == "focused" else "full",
                            "actionPage": 0,
                            "evidencePage": 0,
                        }
                        await self._fresh(before)
                        break
                    raise
                option = next(o for o in question["options"] if o["id"] == key)
                target = option["target"]
                self._trace(selection_path=[*self._decision_record.get("selection_path", []), key])
                if target["kind"] == "candidate":
                    return registry[target["candidateId"]]
                if target["kind"] == "view":
                    cursor = target["cursor"]
                    await self._fresh(before)
                    break
                if target["kind"] != "group":
                    raise Handoff(target["kind"])
                if question["id"] == "operation":
                    self._trace(selected_operation=key)
                child = next(
                    (
                        q
                        for q in plan["questions"]
                        if q.get("when") == {"questionId": question["id"], "optionId": key}
                    ),
                    None,
                )
                if child is not None and child["id"] in answers:
                    question, answer = child, answers[child["id"]]
                    continue
                group = next(g for g in plan["groups"] if g["id"] == target["groupId"])
                pool_ids = group["candidateIds"]
                description = (
                    option["label"] if question["id"] == "operation" else "selected operation"
                )
                next_route = await invoke(
                    "route",
                    frame=frame,
                    view=projection["view"],
                    references=refs,
                    options={"poolIds": pool_ids, "limit": limit, "description": description},
                )
                plan, next_questions = next_route["plan"], next_route["questions"]
                self._trace(shared_plan=plan)
                # Long complete leaf descriptions split again rather than truncate.
                if (
                    len(pool_ids) > 1
                    and not plan["groups"]
                    and len(
                        json.dumps(
                            self.jev.build_questions_request(context, next_questions),
                            ensure_ascii=False,
                        )
                    )
                    > self.max_context_chars
                ):
                    next_route = await invoke(
                        "route",
                        frame=frame,
                        view=projection["view"],
                        references=refs,
                        options={
                            "poolIds": pool_ids,
                            "limit": max(4, len(pool_ids) // 2 + 2),
                            "description": description,
                        },
                    )
                    plan, next_questions = next_route["plan"], next_route["questions"]
                    self._trace(shared_plan=plan)
                await self._fresh(before)
                question = plan["questions"][0]
                answer = (await self._ask(context, next_questions, "target"))["next"]
        raise Handoff("routing_limit")

    async def get_model_output(self, input_messages):
        self._round += 1
        self._decision_record = {
            "round": self._round,
            "created_at": time.time(),
            "jev_requested": False,
            "min_confidence": self.min_confidence,
            "max_candidates": self.max_candidates,
        }
        self._trace(outcome="routing")
        handoff_reason = None
        try:
            page = self._jev_page
            if page is None or self.AgentOutput is self.DoneAgentOutput:
                raise Handoff("upstream_required")
            if self.state.last_result and any(r.error for r in self.state.last_result):
                raise Handoff("action_recovery")
            if self.host_every is not None and self._jev_streak >= self.host_every:
                raise Handoff("periodic_review")
            if page.state_error:
                raise Handoff("observation_error")
            if not page.url or page.url == "about:blank":
                raise Handoff("navigation_required")
            if self._last_jev_action is not None:
                last_fingerprint, _ = self._last_jev_action
                if fingerprint(page) == last_fingerprint:
                    raise Handoff("no_progress")
            options = candidates(page, self.ActionModel)
            if self.candidate_provider:
                extra = list(self.candidate_provider(page, self.ActionModel))
                for candidate in extra:
                    if not isinstance(candidate, Candidate) or candidate.action is None:
                        raise ValueError("Custom candidates must be concrete Candidate actions")
                    if len(candidate.action) != 1 or "done" in candidate.action:
                        raise ValueError(
                            "Candidates require one action; completion belongs to the host"
                        )
                    self.ActionModel.model_validate(candidate.action)
                options.extend(extra)
            if self.allow_candidate:
                options = [c for c in options if self.allow_candidate(c)]
            self._trace(
                candidate_count=len(options),
                candidates={f"a{i}": asdict(c) for i, c in enumerate(options)},
            )
            if not options:
                raise Handoff("candidate_limit")
            before = fingerprint(page)
            previous = self.state.last_model_output
            context = decision_context(
                messages=input_messages,
                system_text=self._jev_system_text,
                system_extension=self._jev_system_extension,
                state_message=self._message_manager.state.history.state_message,
                task=self.task,
                page=page,
                previous=previous,
                plan=self.state.plan,
                results=self.state.last_result,
            )
            self._trace(
                context_source=context["source"],
                input_text_chars=sum(len(m.text) for m in input_messages),
                context_chars=len(json.dumps(context, ensure_ascii=False)),
                max_context_chars=self.max_context_chars,
            )
            # Reference only nodes present in both the typed current DOM and the
            # actual Jev context. Unknown/custom-only labels stay in group questions.
            pattern = r"(?m)^[ \t]*\*?\[(\d+)\]<"
            observed = {int(i) for i in re.findall(pattern, page.dom_state.llm_representation())}
            context_text = "\n".join(m["text"] for m in context["messages"])
            if context["source"] == "typed_state":
                context_text += "\n" + context["dom"]
            present = {int(i) for i in re.findall(pattern, context_text)}
            option = await self._select(options, context, before, observed & present)
            if option.action is None:
                raise Handoff(option.reason)
            await self._fresh(before)
            identity = self._action_identity(page, option.action)
            if (
                identity is not None
                and self._last_jev_action is not None
                and identity == self._last_jev_action[1]
            ):
                self._trace(repeated_action=option.action)
                raise Handoff("repeated_action")
            output = self.AgentOutput.model_validate(
                {
                    "evaluation_previous_goal": "Not evaluated by Jev; inspect action results.",
                    "memory": previous.memory if previous else "",
                    "next_goal": "Inspect the result of the selected action and continue the task.",
                    "action": [option.action],
                }
            )
            self._trace(outcome="action_returned", action=option.action)
            self._last_jev_action = (before, identity)
            self.routing.jev_actions += 1
            self._jev_streak += 1
            return output
        except Handoff as handoff:
            handoff_reason = str(handoff)
        except StaleDecision:
            raise
        except JevError:
            if self.jev_on_error == "raise":
                raise
            self.routing.jev_errors += 1
            self._trace(outcome="jev_error")
            handoff_reason = "jev_error"
        except Exception:
            # Provider adapters, candidate hooks and serialization can all fail.
            # Never include the exception or its traceback in the handoff trace.
            self.routing.jev_errors += 1
            self._trace(outcome="jev_error")
            handoff_reason = "jev_error"
        # Run the host outside the exception handler: if it fails, an earlier Jev
        # exception cannot be chained to the host error and leak sensitive text.
        return await self._host(input_messages, handoff_reason)
