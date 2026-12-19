import asyncio
import json
import os
import sys
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient


sys.path.insert(0, str(Path(__file__).resolve().parent))

import main
import olostep_client


class AgentApiTests(unittest.TestCase):
    def test_health_and_unknown_incident_contract(self):
        with TestClient(main.app) as client:
            health = client.get("/health")
            missing = client.get("/incidents/unknown-incident")

        self.assertEqual(health.status_code, 200)
        self.assertEqual(health.json(), {"status": "ok"})
        self.assertEqual(missing.status_code, 404)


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

    def test_search_failure_continues_with_local_evidence(self):
        class OfflineClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

            async def post(self, *_args, **_kwargs):
                raise olostep_client.httpx.ConnectError("offline")

        with (
            patch.dict(
                os.environ,
                {"OLOSTEP_ENABLED": "1", "OLOSTEP_API_KEY": "test-key"},
            ),
            patch.object(
                olostep_client.httpx,
                "AsyncClient",
                return_value=OfflineClient(),
            ),
        ):
            result = asyncio.run(
                olostep_client.search(
                    "SQLite database lock troubleshooting",
                    call_number=1,
                )
            )

        self.assertEqual(result["status"], "unavailable")
        self.assertEqual(result["sources"], [])

    def test_search_normalizes_successful_api_response(self):
        class SearchResponse:
            def raise_for_status(self):
                return None

            def json(self):
                return {
                    "result": {
                        "links": [
                            {
                                "url": "https://docs.example/redis",
                                "title": "Redis worker guide",
                                "description": "Queue processing guidance.",
                            }
                        ]
                    }
                }

        class SearchClient:
            async def __aenter__(self):
                return self

            async def __aexit__(self, *_args):
                return False

            async def post(self, *_args, **_kwargs):
                return SearchResponse()

        with (
            patch.dict(
                os.environ,
                {"OLOSTEP_ENABLED": "1", "OLOSTEP_API_KEY": "test-key"},
            ),
            patch.object(
                olostep_client.httpx,
                "AsyncClient",
                return_value=SearchClient(),
            ),
        ):
            result = asyncio.run(
                olostep_client.search(
                    "Redis worker troubleshooting",
                    call_number=1,
                )
            )

        self.assertEqual(result["status"], "retrieved")
        self.assertEqual(result["sources"][0]["title"], "Redis worker guide")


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

    def test_previously_attempted_action_is_not_supported_again(self):
        evidence = {
            "metrics": {"worker_alive": True},
            "queue": {
                "head": {"attempts": 5},
                "head_attempts": 5,
                "head_last_error": "Poison message blocks ticket processing",
            },
            "worker_logs": ["Poison message blocks ticket processing"],
            "previous_actions": [{"action": "dead_letter_head"}],
        }

        self.assertFalse(main.action_supported_by_evidence("dead_letter_head", evidence))

    def test_malformed_llm_response_uses_rule_based_action(self):
        async def run():
            incident_id = "unit-test-malformed-llm"
            incident = main.Incident(incident_id, None)
            main.incidents[incident_id] = incident
            evidence = {
                "metrics": {"worker_alive": True},
                "queue": {"head_attempts": 2},
                "worker_logs": ["Database insert timed out"],
            }
            state = {
                "incident_id": incident_id,
                "evidence": evidence,
                "action_history": [],
            }
            try:
                with patch.object(
                    main,
                    "llm_or_fallback",
                    new=AsyncMock(return_value=("this is not JSON", True)),
                ):
                    result = await main.hypothesise(state)
                self.assertEqual(result["action"], "clear_db_lock")
                self.assertFalse(incident.events[-1]["data"]["llm_used"])
            finally:
                main.incidents.pop(incident_id, None)

        asyncio.run(run())

    def test_llm_failure_uses_rule_based_fallback(self):
        async def run():
            with patch.object(
                main,
                "call_llm",
                new=AsyncMock(side_effect=RuntimeError("provider unavailable")),
            ):
                return await main.llm_or_fallback(
                    "diagnose",
                    "deterministic fallback",
                    "hypothesis",
                )

        result, used_llm = asyncio.run(run())
        self.assertEqual(result, "deterministic fallback")
        self.assertFalse(used_llm)


class IncidentWorkflowTests(unittest.TestCase):
    def test_denied_approval_does_not_authorize_action(self):
        async def run():
            incident_id = "unit-test-denied-approval"
            main.incidents[incident_id] = main.Incident(incident_id, None)
            state = {
                "incident_id": incident_id,
                "action": "dead_letter_head",
                "hypothesis": "The queue head is repeatedly failing.",
                "evidence": {},
            }
            task = asyncio.create_task(main.authorize(state))
            try:
                while not any(
                    approval.incident_id == incident_id
                    for approval in main.approvals.values()
                ):
                    await asyncio.sleep(0)
                approval = next(
                    approval
                    for approval in main.approvals.values()
                    if approval.incident_id == incident_id
                )
                await main.decide_approval(
                    approval.approval_id,
                    main.ApprovalDecision(decision="deny"),
                )
                result = await task
                self.assertFalse(result["authorized"])
                self.assertFalse(
                    any(
                        event["type"] == "action"
                        for event in main.incidents[incident_id].events
                    )
                )
            finally:
                main.incidents.pop(incident_id, None)
                main.approvals.pop(approval.approval_id, None)

        asyncio.run(run())

    def test_verification_requires_three_probes_and_escalates_on_returning_stall(self):
        async def run():
            incident_id = "unit-test-returning-stall"
            main.incidents[incident_id] = main.Incident(incident_id, None)
            metrics = {"orders_total": 10, "tickets_issued_total": 10}
            queues = [
                {"depth": 0, "oldest_age_s": 0},
                {"depth": 1, "oldest_age_s": 6},
                {"depth": 0, "oldest_age_s": 0},
            ]
            with (
                patch.object(main, "get_metrics", new=AsyncMock(return_value=metrics)),
                patch.object(main, "get_queue", new=AsyncMock(side_effect=queues)),
                patch.object(
                    main,
                    "run_checkout_probe",
                    new=AsyncMock(return_value={"ok": True, "order_id": "order-1", "ticket_id": "ticket-1"}),
                ) as probe,
                patch.object(main.asyncio, "sleep", new=AsyncMock()) as sleep,
            ):
                result = await main.verify(
                    {
                        "incident_id": incident_id,
                        "attempt": 1,
                        "action_result": {"ok": True},
                        "verification_results": [],
                    }
                )

            try:
                self.assertEqual(probe.await_count, 3)
                self.assertEqual(sleep.await_count, 2)
                self.assertFalse(result["recovered"])
                self.assertTrue(result["verification_results"][1]["stall_returned"])
                self.assertEqual(
                    sum(event["type"] == "verification" for event in main.incidents[incident_id].events),
                    3,
                )
            finally:
                main.incidents.pop(incident_id, None)

        asyncio.run(run())

    def test_report_contains_approval_and_external_research(self):
        async def run():
            incident_id = "unit-test-report-context"
            incident = main.Incident(incident_id, "slow_db")
            incident.status = "escalated"
            main.incidents[incident_id] = incident
            await main.emit(
                incident_id,
                "approval_requested",
                "Approval requested",
                "Operator review required.",
                risk="medium",
                data={"action": "clear_db_lock", "reason": "Database lock observed."},
            )
            await main.emit(
                incident_id,
                "approval_resolved",
                "Approval denied",
                "The operator denied the action.",
                risk="medium",
                data={"action": "clear_db_lock", "decision": "deny"},
            )
            state = {
                "incident_id": incident_id,
                "hypothesis": "The worker is blocked by a database lock.",
                "plan": "Request approval before clearing the lock.",
                "evidence": {
                    "metrics": {"orders_total": 3, "tickets_issued_total": 1},
                    "queue": {"depth": 2, "oldest_age_s": 7},
                    "api_logs": [],
                    "worker_logs": ["database locked"],
                },
                "external_evidence": {
                    "status": "retrieved",
                    "query": "SQLite lock troubleshooting",
                    "summary": "Found one technical reference.",
                    "sources": [
                        {
                            "title": "SQLite locking",
                            "url": "https://example.com/sqlite",
                            "snippet": "SQLite locking reference.",
                        }
                    ],
                },
                "action_history": [],
                "verification_results": [],
                "escalation_reason": "Operator denied clear_db_lock.",
            }
            try:
                with patch.object(
                    main,
                    "llm_or_fallback",
                    new=AsyncMock(return_value=("The service is fully recovered.", True)),
                ):
                    result = await main.report(state)
                self.assertIn("SQLite locking", result["report"])
                self.assertIn("Operator denied", result["report"])
                self.assertIn("Orders: 3; tickets issued: 1.", result["report"])
                self.assertIn("Remaining risks", result["report"])
                self.assertNotIn("The service is fully recovered.", result["report"])
                self.assertIn("Automated recovery was unsafe or incomplete", result["report"])
            finally:
                main.incidents.pop(incident_id, None)

        asyncio.run(run())


if __name__ == "__main__":
    unittest.main()
