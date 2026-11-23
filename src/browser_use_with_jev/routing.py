"""Bounded operation/target questions with exhaustive, recursive target groups."""

from dataclasses import dataclass

from .actions import Candidate
from .shared import core
from .shared_adapter import frame_for_candidates, full_view, references

HANDOFFS = {
    "HOST": "Need planning, generation, extraction, unsupported actions, or no suitable target",
    "VERIFY": "Task appears complete; ask the host to independently verify and report",
}


@dataclass
class TargetQuestion:
    question: dict
    # A group selects only a smaller pool, never an executable browser action.
    groups: dict[str, dict[str, Candidate]]


def target_question(
    pool: dict[str, Candidate], limit: int, description: str, dom_indices=frozenset(), *, frame=None
) -> TargetQuestion:
    if limit - len(HANDOFFS) < 2:
        raise ValueError("Hierarchical routing needs at least four choices per question")
    frame = frame or frame_for_candidates(pool, limit=limit)
    result = core.call(
        "route",
        frame=frame,
        view=full_view(frame),
        options={"poolIds": list(pool), "limit": limit, "description": description},
        references=references(pool, dom_indices),
    )
    plan = result["plan"]
    members = {g["id"]: {cid: pool[cid] for cid in g["candidateIds"]} for g in plan["groups"]}
    groups = {
        o["id"]: members[o["target"]["groupId"]]
        for o in plan["questions"][0]["options"]
        if o["target"]["kind"] == "group"
    }
    return TargetQuestion(result["questions"]["next"], groups)


def operation_questions(
    options: list[Candidate], limit: int, dom_indices=frozenset(), *, frame=None
):
    pool = {f"a{i}": c for i, c in enumerate(options)}
    frame = frame or frame_for_candidates(pool, limit=limit)
    try:
        result = core.call(
            "route",
            frame=frame,
            view=full_view(frame),
            options={"poolIds": list(pool), "limit": limit, "forceOperations": True},
            references=references(pool, dom_indices),
        )
    except RuntimeError as error:
        if str(error) == "candidate_limit":
            return None
        raise
    plan = result["plan"]
    groups = {g["id"]: g["candidateIds"] for g in plan["groups"]}
    operations, targets = {}, {}
    for option in plan["questions"][0]["options"]:
        if option["target"]["kind"] != "group":
            continue
        key = option["id"]
        members = {cid: pool[cid] for cid in groups[option["target"]["groupId"]]}
        operations[key] = (option["label"], members)
        question = next(q for q in plan["questions"] if q["id"] == key)
        targets[key] = TargetQuestion(
            result["questions"][key],
            {
                o["id"]: {cid: pool[cid] for cid in groups[o["target"]["groupId"]]}
                for o in question["options"]
                if o["target"]["kind"] == "group"
            },
        )
    return result["questions"], operations, targets
