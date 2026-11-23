"""Executable design checks; usable without loading the browser pytest fixtures."""

import copy
import json
import runpy
import unittest
from pathlib import Path

from jsonschema import ValidationError

ROOT = Path(__file__).resolve().parents[1]
CHECKER = runpy.run_path(str(ROOT / "scripts/check_shared_core_contracts.py"))
validate_bundle = CHECKER["validate_bundle"]
EXAMPLES = ROOT / "contracts/shared-core/v1/examples"


def example(name="cua-ax"):
    return json.loads((EXAMPLES / f"{name}.json").read_text())


class SharedCoreContractTests(unittest.TestCase):
    def rejected(self, bundle):
        with self.assertRaises((ValueError, ValidationError)):
            validate_bundle(bundle)

    def test_all_backend_and_lifecycle_examples(self):
        for path in sorted(EXAMPLES.glob("*.json")):
            with self.subTest(example=path.stem):
                validate_bundle(json.loads(path.read_text()))

    def test_same_name_nodes_have_different_target_bindings(self):
        bundle = example()
        nodes = bundle["frame"]["observation"]["nodes"]
        buttons = [n for n in nodes if n["name"] == "Search"]
        self.assertEqual(len(buttons), 2)
        self.assertNotEqual(buttons[0]["id"], buttons[1]["id"])
        actions = bundle["frame"]["candidateSet"]["candidates"][1:]
        self.assertNotEqual(actions[0]["bindingRef"], actions[1]["bindingRef"])

    def test_input_handoff_has_no_executable_binding(self):
        candidate = example("browser-use")["frame"]["candidateSet"]["candidates"][0]
        self.assertEqual(candidate["kind"], "handoff")
        self.assertNotIn("bindingRef", candidate)

    def test_task_revision_invalidates_existing_plan(self):
        bundle = example()
        bundle["frame"]["task"]["revision"] = "task-v2"
        self.rejected(bundle)

    def test_old_observation_candidate_pool_is_invalid(self):
        bundle = example()
        bundle["frame"]["candidateSet"]["observationId"] = "obs-old"
        self.rejected(bundle)

    def test_unknown_backend_cannot_silently_use_native_indices(self):
        bundle = example()
        bundle["frame"]["observation"]["backend"] = "unknown"
        self.rejected(bundle)

    def test_raw_native_parameters_are_not_public_candidates(self):
        bundle = example()
        bundle["frame"]["candidateSet"]["candidates"][1]["nativeAction"] = {"index": 12}
        self.rejected(bundle)

    def test_duplicate_node_ids_are_invalid(self):
        bundle = example()
        nodes = bundle["frame"]["observation"]["nodes"]
        nodes[-1]["id"] = nodes[-2]["id"]
        self.rejected(bundle)

    def test_cyclic_node_ancestry_is_invalid(self):
        bundle = example()
        nodes = bundle["frame"]["observation"]["nodes"]
        nodes[0]["parentId"] = nodes[1]["id"]
        self.rejected(bundle)

    def test_frame_documents_are_distinct_from_node_parents(self):
        bundle = example()
        observation = bundle["frame"]["observation"]
        iframe = copy.deepcopy(observation["documents"][0])
        iframe.update(id="doc-frame", parentId="doc-main")
        observation["documents"].append(iframe)
        observation["nodes"].append(
            {
                "id": "n-frame-button",
                "documentId": "doc-frame",
                "parentId": None,
                "role": "button",
                "name": "Search",
                "state": {},
                "evidenceIds": [],
            }
        )
        validate_bundle(bundle)
        observation["nodes"][-1]["parentId"] = "n-form"
        self.rejected(bundle)

    def test_non_node_actions_reference_observed_targets(self):
        for kind, target, operation in [
            ("document", "doc-main", "scroll_down"),
            ("tab", "tab-main", "switch_tab"),
            ("session", "session-1", "wait"),
        ]:
            with self.subTest(kind=kind):
                bundle = example()
                candidate = bundle["frame"]["candidateSet"]["candidates"][1]
                candidate.update(target={"kind": kind, "id": target}, operation=operation)
                validate_bundle(bundle)
                candidate["target"]["id"] = "unobserved"
                self.rejected(bundle)

    def test_disabled_node_is_not_an_action(self):
        bundle = example()
        bundle["frame"]["observation"]["nodes"][2]["state"]["disabled"] = True
        self.rejected(bundle)

    def test_target_guard_includes_target_and_observed_dependencies(self):
        for dependencies in [["n-query"], ["n-submit", "n-missing"]]:
            with self.subTest(dependencies=dependencies):
                bundle = example()
                bundle["frame"]["candidateSet"]["candidates"][1]["guard"]["dependencyNodeIds"] = (
                    dependencies
                )
                self.rejected(bundle)

    def test_omission_cannot_silently_drop_a_candidate(self):
        bundle = example()
        bundle["plan"]["view"]["candidateIds"].pop()
        self.rejected(bundle)

    def test_slice_cannot_split_a_surrogate_pair(self):
        bundle = example()
        bundle["plan"]["view"]["evidence"][1]["endUtf16"] = 7
        self.rejected(bundle)

    def test_partial_evidence_requires_an_explicit_omission_and_recovery(self):
        bundle = example()
        bundle.pop("response")
        bundle.pop("guard")
        bundle.pop("execution")
        bundle["plan"]["view"]["evidence"][1]["endUtf16"] = 6
        self.rejected(bundle)
        bundle["plan"]["view"]["omittedEvidenceIds"] = ["e-query"]
        self.rejected(bundle)
        cursor = copy.deepcopy(bundle["plan"]["view"]["cursor"])
        cursor["evidencePage"] = 1
        bundle["plan"]["questions"][0]["options"].append(
            {
                "id": "more-evidence",
                "label": "Read remaining evidence",
                "target": {"kind": "view", "scope": "evidence", "cursor": cursor},
            }
        )
        validate_bundle(bundle)

    def test_old_single_question_transport_rejects_speculative_plan(self):
        bundle = example("speculative-routing")
        bundle["frame"]["budget"]["request"]["maxQuestions"] = 1
        self.rejected(bundle)

    def test_question_dependencies_must_be_acyclic_and_forward_ordered(self):
        bundle = example("speculative-routing")
        bundle["plan"]["questions"][1]["when"]["questionId"] = "input-target"
        self.rejected(bundle)

    def test_wrong_operation_branch_cannot_offer_another_operations_candidate(self):
        bundle = example("speculative-routing")
        option = bundle["plan"]["questions"][1]["options"][0]
        option["target"]["candidateId"] = "c-input"
        self.rejected(bundle)

    def test_only_consumed_answers_apply_the_confidence_threshold(self):
        bundle = example("speculative-routing")
        validate_bundle(bundle)  # Unused input head has confidence 0.1.
        bundle["response"]["answers"][1]["confidence"] = 0.1
        self.rejected(bundle)

    def test_answers_require_complete_valid_probability_distributions(self):
        for mutation in ("missing", "sum", "maximum", "nan"):
            with self.subTest(mutation=mutation):
                bundle = example()
                answer = bundle["response"]["answers"][0]
                probabilities = answer["probabilities"]
                if mutation == "missing":
                    probabilities.pop("HOST")
                elif mutation == "sum":
                    probabilities["HOST"] = 0.4
                elif mutation == "maximum":
                    answer["optionId"] = "HOST"
                else:
                    answer["confidence"] = float("nan")
                self.rejected(bundle)

    def test_unselected_action_cannot_be_dispatched(self):
        bundle = example()
        bundle["execution"]["candidateId"] = "c-footer"
        self.rejected(bundle)

    def test_dispatched_action_requires_matching_pass_guard(self):
        for mutation in ("missing", "stale", "wrong_dispatch", "old_observation"):
            with self.subTest(mutation=mutation):
                bundle = example()
                if mutation == "missing":
                    bundle.pop("guard")
                elif mutation == "stale":
                    bundle["guard"]["verdict"] = "stale"
                elif mutation == "wrong_dispatch":
                    bundle["guard"]["dispatchId"] = "dispatch-other"
                else:
                    bundle["guard"]["freshObservationId"] = "obs-1"
                self.rejected(bundle)

    def test_tool_error_does_not_mean_action_was_unsent(self):
        bundle = example("cua-dom-dispatched-error")
        validate_bundle(bundle)
        self.assertEqual(bundle["execution"]["dispatch"], "sent")
        self.assertEqual(bundle["execution"]["toolOutcome"], "error")

    def test_unknown_dispatch_is_preserved_as_uncertainty(self):
        bundle = example()
        bundle["execution"].update(dispatch="unknown", toolOutcome="unknown", effect="unknown")
        bundle["execution"].pop("afterObservationId")
        validate_bundle(bundle)

    def test_unsent_action_cannot_claim_execution_or_effect(self):
        bundle = example()
        bundle["execution"]["dispatch"] = "not_sent"
        self.rejected(bundle)

    def test_observed_effect_needs_fresh_evidence(self):
        bundle = example()
        bundle["execution"]["afterObservationId"] = "obs-1"
        self.rejected(bundle)

    def test_positive_precheck_is_not_final_acceptance(self):
        bundle = example("positive-precheck")
        validate_bundle(bundle)
        bundle["verification"]["verdict"] = "accepted"
        self.rejected(bundle)

    def test_final_verification_needs_matching_request_and_task(self):
        for mutation in ("request", "task", "observation", "unselected_report"):
            with self.subTest(mutation=mutation):
                bundle = example("report-verification")
                if mutation == "request":
                    bundle["verification"]["requestId"] = "verify-old"
                elif mutation == "task":
                    bundle["verification"]["taskRevision"] = "task-old"
                elif mutation == "observation":
                    bundle["verification"]["observationId"] = "obs-1"
                else:
                    bundle["verificationRequest"]["reportCandidateId"] = "c-submit"
                self.rejected(bundle)

    def test_model_cannot_dispatch_a_report(self):
        bundle = example("report-verification")
        bundle["guard"] = copy.deepcopy(example()["guard"])
        bundle["guard"]["candidateId"] = "c-report"
        self.rejected(bundle)

    def test_acceptance_contract_cannot_change_under_same_task(self):
        for field in ("verificationRequest", "verification"):
            with self.subTest(field=field):
                bundle = example("report-verification")
                bundle[field]["acceptanceRef"] = "acceptance:weaker-predicate"
                self.rejected(bundle)

    def test_positive_verdict_requires_fresh_evidence_references(self):
        for mutation in ("empty", "old_observation"):
            with self.subTest(mutation=mutation):
                bundle = example("report-verification")
                if mutation == "empty":
                    bundle["verification"]["evidenceRefs"] = []
                else:
                    bundle["verification"]["evidenceRefs"][0]["observationId"] = "obs-1"
                self.rejected(bundle)

    def test_leaf_labels_cannot_silently_truncate_candidates(self):
        bundle = example()
        bundle["plan"]["questions"][0]["options"][1]["label"] = "Search"
        self.rejected(bundle)

    def test_oversized_integer_is_not_a_cross_language_identity(self):
        bundle = example()
        bundle["frame"]["budget"]["remainingMs"] = 2**53
        self.rejected(bundle)


if __name__ == "__main__":
    unittest.main()
