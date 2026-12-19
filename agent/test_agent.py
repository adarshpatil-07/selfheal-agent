import asyncio
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch


sys.path.insert(0, str(Path(__file__).resolve().parent))

import main
import olostep_client


class OlostepClientTests(unittest.TestCase):
    def test_query_uses_classified_symptom_not_raw_logs(self):
        query = olostep_client.build_query(
            {
                "worker_logs": [
                    "Database insert timed out for customer@example.com token=sk_abcdefghijklmnopqrstuvwxyz"
                ],
                "queue": {"head_attempts": 2, "head_last_error": "Database insert timed out"},
            }
        )

        self.assertIn("SQLite", query)
        self.assertNotIn("customer@example.com", query)
        self.assertNotIn("sk_abcdefghijklmnopqrstuvwxyz", query)

    def test_normalize_sources_rejects_non_https_and_limits_results(self):
        links = [
            {"url": "http://insecure.example/docs", "title": "Insecure"},
            {"url": "https://docs.example/one", "title": "One", "description": "First"},
            {"url": "https://127.0.0.1/private", "title": "Local"},
            {"url": "https://docs.example/two", "title": "Two"},
            {"url": "https://docs.example/three", "title": "Three"},
            {"url": "https://docs.example/four", "title": "Four"},
        ]

        sources = olostep_client.normalize_sources({"result": {"links": links}})

        self.assertEqual([source["title"] for source in sources], ["One", "Two", "Three"])

    def test_disabled_search_does_not_make_a_network_call(self):
        with patch.dict(os.environ, {"OLOSTEP_ENABLED": "0"}):
            result = asyncio.run(
                olostep_client.search(
                    "Redis worker troubleshooting",
                    call_number=1,
                )
            )

        self.assertEqual(result["status"], "disabled")
        self.assertEqual(result["sources"], [])

    def test_per_incident_limit_is_enforced(self):
        result = asyncio.run(
            olostep_client.search(
                "Redis worker troubleshooting",
                call_number=4,
            )
        )

        self.assertEqual(result["status"], "call_limit")


class ActionSelectionTests(unittest.TestCase):
    def test_corrupt_queue_evidence_selects_purge(self):
        state = {
            "evidence": {
                "metrics": {"worker_alive": True, "queue_depth": 10},
                "queue": {"head": {"id": "malformed"}, "head_attempts": 0},
                "worker_logs": ["Malformed queue message"],
            },
            "action_history": [],
        }

        self.assertEqual(main.rule_based_action(state)[0], "purge_queue")
        self.assertTrue(main.action_supported_by_evidence("purge_queue", state["evidence"]))
        self.assertFalse(main.action_supported_by_evidence("restart_worker", state["evidence"]))

    def test_slow_database_evidence_selects_lock_clear(self):
        state = {
            "evidence": {
                "metrics": {"worker_alive": True},
                "queue": {"head_attempts": 2},
                "worker_logs": ["Database insert timed out"],
            },
            "action_history": [],
        }

        self.assertEqual(main.rule_based_action(state)[0], "clear_db_lock")

    def test_scenario_hint_alone_cannot_authorize_an_action(self):
        state = {
            "scenario_hint": "poison_message",
            "evidence": {"metrics": {"worker_alive": True}, "queue": {}, "worker_logs": []},
            "action_history": [],
        }

        self.assertIsNone(main.rule_based_action(state)[0])

    def test_invalid_llm_candidate_falls_back_to_supported_action(self):
        incident_id = "unit-test-incident"
        incident = main.Incident(incident_id, None)
        main.incidents[incident_id] = incident
        state = {
            "incident_id": incident_id,
            "evidence": {
                "metrics": {"worker_alive": True},
                "queue": {
                    "head": {"id": "job-1", "attempts": 5},
                    "head_attempts": 5,
                    "head_last_error": "Poison message blocks ticket processing",
                },
                "worker_logs": ["Poison message blocks ticket processing"],
            },
            "action_history": [],
        }
        llm_result = json.dumps(
            {
                "summary": "A message is blocking the worker.",
                "reason": "The queue head has repeated failures.",
                "action": "purge_queue",
            }
        )

        try:
            with patch.object(
                main,
                "llm_or_fallback",
                new=AsyncMock(return_value=(llm_result, True)),
            ):
                result = asyncio.run(main.hypothesise(state))
            self.assertEqual(result["action"], "dead_letter_head")
            self.assertEqual(incident.events[-1]["data"]["candidate_action"], "purge_queue")
            self.assertEqual(
                incident.events[-1]["data"]["selection_source"],
                "rule_based_fallback",
            )
        finally:
            main.incidents.pop(incident_id, None)


if __name__ == "__main__":
    unittest.main()
