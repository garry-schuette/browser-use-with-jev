"""Validate draft shared-core examples, without browser imports or model calls."""

import json
import math
from pathlib import Path

from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[1]
CONTRACT = ROOT / "contracts/shared-core/v1"
SCHEMA = json.loads((CONTRACT / "schema.json").read_text())
Draft202012Validator.check_schema(SCHEMA)
VALIDATOR = Draft202012Validator(SCHEMA)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def indexed(items, name):
    result = {item["id"]: item for item in items}
    require(len(result) == len(items), f"duplicate {name} identity")
    return result


def finite_json(value):
    if isinstance(value, float):
        require(math.isfinite(value), "non-finite JSON number")
    elif isinstance(value, int) and not isinstance(value, bool):
        require(abs(value) <= 2**53 - 1, "JSON integer exceeds cross-language precision")
    elif isinstance(value, str):
        # Reject unpaired surrogates, which are not Unicode scalar values.
        value.encode("utf-8")
    elif isinstance(value, list):
        for item in value:
            finite_json(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            finite_json(key)
            finite_json(item)


def check_tree(items, name):
    for item in items.values():
        seen = {item["id"]}
        parent = item["parentId"]
        while parent is not None:
            require(parent in items, f"missing {name} parent")
            require(parent not in seen, f"cyclic {name} tree")
            seen.add(parent)
            parent = items[parent]["parentId"]


def utf16_boundaries(text):
    boundaries, offset = {0}, 0
    for char in text:
        offset += len(char.encode("utf-16-le")) // 2
        boundaries.add(offset)
    return boundaries, offset


def validate_bundle(bundle):
    """Validate structure and static links, not actual adapter authorization."""
    finite_json(bundle)
    VALIDATOR.validate(bundle)
    frame = bundle["frame"]
    task, observation = frame["task"], frame["observation"]
    pool = frame["candidateSet"]
    basis = {
        "runId": task["runId"],
        "taskRevision": task["revision"],
        "observationId": observation["id"],
        "candidateSetId": pool["id"],
    }
    require(pool["observationId"] == observation["id"], "candidate pool uses old observation")
    tabs = indexed(observation["tabs"], "tab")
    documents = indexed(observation["documents"], "document")
    nodes = indexed(observation["nodes"], "node")
    evidence = indexed(observation["evidence"], "evidence")
    candidates = indexed(pool["candidates"], "candidate")
    require(observation["tabId"] in tabs, "active tab was not observed")
    check_tree(documents, "document")
    check_tree(nodes, "node")
    require(
        any(
            d["tabId"] == observation["tabId"] and d["parentId"] is None for d in documents.values()
        ),
        "active tab has no observed root document",
    )
    for document in documents.values():
        require(document["tabId"] in tabs, "document references missing tab")
        if document["parentId"]:
            parent = documents[document["parentId"]]
            require(parent["tabId"] == document["tabId"], "frame crosses tabs")
    for node in nodes.values():
        require(node["documentId"] in documents, "node references missing document")
        if node["parentId"]:
            parent = nodes[node["parentId"]]
            require(parent["documentId"] == node["documentId"], "node parent crosses documents")
        require(set(node["evidenceIds"]) <= evidence.keys(), "node references missing evidence")
        for eid in node["evidenceIds"]:
            require(node["id"] in evidence[eid]["nodeIds"], "non-reciprocal evidence link")
    for item in evidence.values():
        require(item["documentId"] in documents, "evidence references missing document")
        require(set(item["nodeIds"]) <= nodes.keys(), "evidence references missing node")
        for nid in item["nodeIds"]:
            require(nodes[nid]["documentId"] == item["documentId"], "evidence crosses documents")
            require(item["id"] in nodes[nid]["evidenceIds"], "non-reciprocal node link")
    targets = {
        "node": nodes,
        "document": documents,
        "tab": tabs,
        "session": {observation["sessionId"]: observation},
    }
    bindings = set()
    for candidate in candidates.values():
        require(set(candidate["evidenceIds"]) <= evidence.keys(), "candidate evidence is missing")
        require(
            (candidate["kind"] == "report") == (candidate["operation"] == "report"),
            "report operation has wrong candidate kind",
        )
        if target := candidate.get("target"):
            require(target["id"] in targets[target["kind"]], "candidate target was not observed")
        if candidate["kind"] == "action":
            require(
                candidate["bindingRef"] not in bindings, "binding reused by different candidates"
            )
            bindings.add(candidate["bindingRef"])
            dependencies = candidate["guard"]["dependencyNodeIds"]
            require(set(dependencies) <= nodes.keys(), "guard dependency was not observed")
            if target["kind"] == "node":
                require(
                    nodes[target["id"]]["state"].get("disabled") is not True,
                    "action references disabled node",
                )
                if candidate["guard"]["mode"] == "target_dependencies":
                    require(target["id"] in dependencies, "target absent from guard dependencies")

    plan = bundle.get("plan")
    require(
        plan is not None or not set(bundle) - {"schemaVersion", "frame", "verification"},
        "decision results require a plan",
    )
    selected = None
    if plan is not None:
        require(plan["basis"] == basis, "plan has stale task or observation basis")
        view = plan["view"]
        shown, omitted = set(view["candidateIds"]), set(view["omittedCandidateIds"])
        active_pool = set(view.get("poolCandidateIds", candidates))
        require(active_pool <= candidates.keys(), "unknown candidate in route pool")
        require(
            not shown & omitted and shown | omitted == active_pool,
            "candidate omission accounting is incomplete",
        )
        require(set(view["omittedEvidenceIds"]) <= evidence.keys(), "unknown omitted evidence")
        intervals = {eid: [] for eid in evidence}
        for span in view["evidence"]:
            require(span["evidenceId"] in evidence, "unknown evidence slice")
            boundaries, _ = utf16_boundaries(evidence[span["evidenceId"]]["text"])
            start, end = span["startUtf16"], span["endUtf16"]
            require(
                start in boundaries and end in boundaries and start <= end,
                "invalid UTF-16 slice boundary",
            )
            intervals[span["evidenceId"]].append((start, end))
        missing = set()
        for eid, spans in intervals.items():
            _, length = utf16_boundaries(evidence[eid]["text"])
            covered = 0
            for start, end in sorted(spans):
                if start > covered:
                    break
                covered = max(covered, end)
            if covered < length or not spans:
                missing.add(eid)
        require(
            missing == set(view["omittedEvidenceIds"]), "evidence omission accounting is incomplete"
        )
        groups = indexed(plan["groups"], "group")
        for group in groups.values():
            require(set(group["candidateIds"]) <= candidates.keys(), "unknown group candidate")
        questions = indexed(plan["questions"], "question")
        limits = frame["budget"]["request"]
        require(len(questions) <= limits["maxQuestions"], "transport question limit exceeded")
        require(sum("when" not in q for q in questions.values()) == 1, "need one root question")
        previous, option_maps, covered_groups, moves = set(), {}, set(), []
        leaf_candidates = set()
        for question in questions.values():
            options = indexed(question["options"], "option")
            option_maps[question["id"]] = options
            require(len(options) <= limits["maxChoicesPerQuestion"], "choice limit exceeded")
            if condition := question.get("when"):
                require(condition["questionId"] in previous, "question dependency is not earlier")
                require(
                    condition["optionId"] in option_maps[condition["questionId"]],
                    "question depends on missing option",
                )
                parent_target = option_maps[condition["questionId"]][condition["optionId"]][
                    "target"
                ]
                require(parent_target["kind"] == "group", "question continues a terminal choice")
                allowed = set(groups[parent_target["groupId"]]["candidateIds"])
            else:
                allowed = active_pool
            for option in options.values():
                target = option["target"]
                if target["kind"] == "candidate":
                    require(
                        target["candidateId"] in shown & allowed, "leaf outside displayed branch"
                    )
                    candidate = candidates[target["candidateId"]]
                    require(option["label"] == candidate["label"], "leaf label was changed")
                    leaf_candidates.add(candidate["id"])
                elif target["kind"] == "group":
                    require(target["groupId"] in groups, "option references unknown group")
                    members = set(groups[target["groupId"]]["candidateIds"])
                    require(members <= allowed, "group crosses operation branch")
                    if condition:
                        require(members < allowed, "recursive group must shrink")
                    covered_groups.update(members)
                elif target["kind"] == "view":
                    require(
                        target["cursor"] != view["cursor"], "view continuation does not progress"
                    )
                    moves.append(target["scope"])
            previous.add(question["id"])
        require(leaf_candidates == shown, "displayed candidates have no leaf choice")
        require(
            not omitted - covered_groups or any(m in {"actions", "both"} for m in moves),
            "omitted candidates have no recovery entry",
        )
        require(
            not missing or any(m in {"evidence", "both"} for m in moves),
            "omitted evidence has no recovery entry",
        )

        if response := bundle.get("response"):
            require(response["decisionId"] == plan["id"], "response has wrong decision")
            answers = {a["questionId"]: a for a in response["answers"]}
            require(
                len(answers) == len(response["answers"]) and answers.keys() == questions.keys(),
                "response question coverage mismatch",
            )
            for qid, answer in answers.items():
                options, probabilities = option_maps[qid], answer["probabilities"]
                require(
                    answer["optionId"] in options and probabilities.keys() == options.keys(),
                    "answer option coverage mismatch",
                )
                require(abs(sum(probabilities.values()) - 1) < 0.02, "invalid probability sum")
                require(
                    probabilities[answer["optionId"]] >= max(probabilities.values()) - 1e-6,
                    "selected option is not a probability maximum",
                )
            active, consumed = {}, []
            for qid, question in questions.items():
                condition = question.get("when")
                active[qid] = condition is None or (
                    active[condition["questionId"]]
                    and answers[condition["questionId"]]["optionId"] == condition["optionId"]
                )
                if active[qid]:
                    answer = answers[qid]
                    target = option_maps[qid][answer["optionId"]]["target"]
                    # Explicit HOST/VERIFY preserve their handoff even at low confidence.
                    if target["kind"] not in {"host", "verify"}:
                        require(
                            answer["confidence"] >= frame["policy"]["minConfidence"]
                            or not {"guard", "execution", "verificationRequest"} & bundle.keys(),
                            "consumed low confidence cannot authorize follow-up",
                        )
                    consumed.append(target)
            terminals = [t for t in consumed if t["kind"] != "group"]
            require(len(terminals) <= 1, "multiple active terminal choices")
            selected = terminals[0] if terminals else None

    for name in ("guard", "execution"):
        if result := bundle.get(name):
            require(
                result["basis"] == basis and result["decisionId"] == plan["id"],
                f"{name} has stale basis",
            )
            require(
                selected is not None
                and selected["kind"] == "candidate"
                and result["candidateId"] == selected["candidateId"],
                "result is not selected action",
            )
            require(candidates[result["candidateId"]]["kind"] == "action", "non-action dispatched")
    if guard := bundle.get("guard"):
        require(guard["freshObservationId"] != observation["id"], "guard needs a fresh observation")
    if result := bundle.get("execution"):
        guard = bundle.get("guard")
        if result["dispatch"] != "not_sent":
            require(
                guard is not None
                and guard["verdict"] == "pass"
                and guard["dispatchId"] == result["dispatchId"],
                "dispatch lacks matching pass guard",
            )
        else:
            require(
                result["toolOutcome"] != "ok" and result["effect"] == "unknown",
                "unsent action claims execution or effect",
            )
        if result["effect"] != "unknown":
            require(
                result.get("afterObservationId") not in {None, observation["id"]},
                "effect claim lacks fresh observation",
            )

    request = bundle.get("verificationRequest")
    if request:
        require(
            request["acceptanceRef"] == task["acceptanceRef"],
            "verification request uses wrong acceptance contract",
        )
        require(
            request["basis"] == basis and request["decisionId"] == plan["id"],
            "verification request has stale basis",
        )
        require(
            request["freshObservationId"] != observation["id"], "verification needs fresh evidence"
        )
        if "reportCandidateId" in request:
            cid = request["reportCandidateId"]
            require(
                selected == {"kind": "candidate", "candidateId": cid}
                and candidates[cid]["kind"] == "report",
                "verification report was not selected",
            )
        else:
            require(selected == {"kind": "verify"}, "verification was not requested")
    if result := bundle.get("verification"):
        require(
            result["acceptanceRef"] == task["acceptanceRef"],
            "verification uses wrong acceptance contract",
        )
        require(
            all(ref["observationId"] == result["observationId"] for ref in result["evidenceRefs"]),
            "verification evidence uses old observation",
        )
        if result["verdict"] in {"accepted", "holds"}:
            require(bool(result["evidenceRefs"]), "positive verification lacks evidence references")
        require(
            result["runId"] == task["runId"] and result["taskRevision"] == task["revision"],
            "verification uses old task revision",
        )
        if result["kind"] == "final":
            require(
                request is not None
                and result["requestId"] == request["id"]
                and result["observationId"] == request["freshObservationId"],
                "final verification lacks matching fresh request",
            )
        else:
            require(result["observationId"] == observation["id"], "precheck uses wrong observation")
            require(
                all(ref["evidenceId"] in evidence for ref in result["evidenceRefs"]),
                "precheck evidence does not exist",
            )


def main():
    examples = sorted((CONTRACT / "examples").glob("*.json"))
    require(bool(examples), "no contract examples")
    for path in examples:
        validate_bundle(json.loads(path.read_text()))
    print(f"Validated {len(examples)} shared-core draft examples; no browser or API calls")


if __name__ == "__main__":
    main()
