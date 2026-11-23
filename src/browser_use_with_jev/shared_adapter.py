"""Browser Use data adapter. Native actions stay in the caller's Candidate registry."""

import uuid

OPERATION_NAMES = {
    "text_input": "input",
    "dropdown_options": "read_options",
    "select_dropdown": "select",
    "go_back": "back",
    "switch": "switch_tab",
}


def operation(candidate):
    if candidate.action is None:
        return "input"
    name = next(iter(candidate.action))
    if name == "scroll":
        return "scroll_down" if candidate.action[name].get("down", True) else "scroll_up"
    return OPERATION_NAMES.get(
        name, name if name in {"click", "input", "wait", "reload"} else f"custom:{name}"
    )


def frame_for_candidates(
    pool,
    *,
    page=None,
    goal="Select the next observed action",
    run_id="routing",
    revision="1",
    limit=128,
    max_size=40000,
    profile="python-v1",
    context=None,
    active_tab_id=None,
):
    observation_id = f"observation:{uuid.uuid4().hex}"
    nodes, evidence, tabs, documents = [], [], [], []
    tab_id = "active"
    if page is not None:
        tabs = [{"id": t.target_id, "url": t.url, "title": t.title} for t in page.tabs]
        matches = [t["id"] for t in tabs if t["url"] == page.url]
        if active_tab_id is not None:
            tab_id = active_tab_id
        elif len(matches) == 1:
            tab_id = matches[0]
        elif len(matches) > 1:
            raise ValueError("Active tab identity is ambiguous")
    if not any(t["id"] == tab_id for t in tabs):
        tabs.append(
            {"id": tab_id, "url": page.url if page else "", "title": page.title if page else ""}
        )
    documents.append(
        {
            "id": "document",
            "tabId": tab_id,
            "parentId": None,
            "url": page.url if page else "",
            "title": page.title if page else "",
        }
    )
    known = {}
    if page is not None:
        known = page.dom_state.selector_map
        identities = {id(node): index for index, node in known.items()}
        frames = {getattr(node, "frame_id", None) for node in known.values()}
        frame_ids = {frame: f"frame:{i}" for i, frame in enumerate(sorted(frames, key=str))}
        for document_id in frame_ids.values():
            documents.append(
                {
                    "id": document_id,
                    "tabId": tab_id,
                    # Frame hierarchy and URL are not in every upstream summary.
                    # Keep unavailable facts unknown instead of copying the tab URL.
                    "parentId": None,
                    "url": "",
                    "title": "",
                }
            )
        for index, node in known.items():
            attrs = node.attributes
            document_id = frame_ids[getattr(node, "frame_id", None)]
            parent = getattr(node, "parent_node", None)
            parent_index = identities.get(id(parent))
            if parent_index is not None and getattr(parent, "frame_id", None) != getattr(
                node, "frame_id", None
            ):
                parent_index = None
            eid = f"node:{index}"
            name = str(
                getattr(node.ax_node, "name", None)
                or attrs.get("aria-label")
                or attrs.get("placeholder")
                or ""
            )
            state = {"disabled": "disabled" in attrs or attrs.get("aria-disabled") == "true"}
            if "value" in attrs:
                state["value"] = attrs["value"]
            if "href" in attrs:
                state["href"] = attrs["href"]
            nodes.append(
                {
                    "id": f"n:{index}",
                    "documentId": document_id,
                    "parentId": f"n:{parent_index}" if parent_index is not None else None,
                    "role": str(getattr(node.ax_node, "role", None) or node.node_name).lower(),
                    "name": name,
                    "state": state,
                    "evidenceIds": [eid],
                }
            )
            evidence.append(
                {
                    "id": eid,
                    "documentId": document_id,
                    "nodeIds": [f"n:{index}"],
                    "kind": "control",
                    "text": f"[{index}] {name}",
                    "order": len(evidence),
                }
            )
        # The complete upstream DOM remains available, including unindexed article text.
        evidence.append(
            {
                "id": "browser-dom",
                "documentId": "document",
                "nodeIds": [],
                "kind": "body",
                "text": page.dom_state.llm_representation(),
                "order": len(evidence),
            }
        )
    candidates = []
    for cid, candidate in pool.items():
        index = candidate.dom_index
        if index is None and candidate.action:
            index = next(iter(candidate.action.values())).get("index")
        node_id = f"n:{index}" if index in known else None
        target = {"kind": "node", "id": node_id} if node_id else {"kind": "session", "id": run_id}
        item = {
            "id": cid,
            "kind": "handoff" if candidate.action is None else "action",
            "label": candidate.label,
            "operation": operation(candidate),
            "terms": [candidate.label],
            "evidenceIds": [f"node:{index}"] if node_id else [],
            "target": target,
        }
        if candidate.action is None:
            item["reason"] = candidate.reason or "text_input"
        else:
            item.update(
                bindingRef=f"binding:{cid}",
                guard={"mode": "strict_observation", "dependencyNodeIds": []},
            )
        candidates.append(item)
    return {
        "task": {
            "runId": run_id,
            "revision": revision,
            "goal": goal,
            "constraints": [],
            "memoryBlocks": [] if context is None else [{"source": "upstream", "text": context}],
            "acceptanceRef": "host:browser-use-judge",
        },
        "observation": {
            "id": observation_id,
            "backend": "browser-use",
            "sessionId": run_id,
            "tabId": tab_id,
            "sourceRef": f"raw:{observation_id}",
            "tabs": tabs,
            "documents": documents,
            "nodes": nodes,
            "evidence": evidence,
            "coverage": {"scopeId": "upstream-observation", "completeness": "unknown"},
        },
        "candidateSet": {
            "id": f"pool:{observation_id}",
            "observationId": observation_id,
            "candidates": candidates,
        },
        "policy": {"profile": profile, "minConfidence": 0.65},
        "budget": {
            "remainingMs": 20000,
            "remainingActions": 1,
            "remainingRequests": 100,
            "request": {
                "maxSize": max_size,
                "unit": "unicode_code_points",
                "maxChoicesPerQuestion": max(2, min(255, limit)),
                "maxQuestions": 255,
            },
        },
    }


def references(pool, dom_indices):
    return {cid: c.dom_index for cid, c in pool.items() if c.dom_index in dom_indices}


def full_view(frame):
    def utf16_length(text):
        return len(text.encode("utf-16-le")) // 2

    return {
        "candidateIds": [c["id"] for c in frame["candidateSet"]["candidates"]],
        "evidence": [
            {"evidenceId": e["id"], "startUtf16": 0, "endUtf16": utf16_length(e["text"])}
            for e in frame["observation"]["evidence"]
        ],
        "omittedCandidateIds": [],
        "omittedEvidenceIds": [],
        "cursor": {
            "level": "off",
            "operation": None,
            "actionPage": 0,
            "evidencePage": 0,
            "groupId": None,
        },
    }
