"""Run SelfHeal recovery trials against the baseline and/or the agent."""

import argparse
import os
import time
import uuid
from collections import Counter
from pathlib import Path

import pandas as pd
import requests

from baseline_bot import run_baseline


SCENARIOS = ("poison_message", "slow_db", "corrupt_queue")
TERMINAL_STATUSES = {"resolved", "escalated"}
ACTION_RISKS = {
    "restart_worker": "low",
    "clear_db_lock": "medium",
    "dead_letter_head": "medium",
    "scale_worker": "medium",
    "purge_queue": "high",
}
REQUEST_TIMEOUT_S = 5
RECOVERY_PROBES_REQUIRED = 3
RECOVERY_PROBE_INTERVAL_S = 8
FLOW_WINDOW_S = 30
FLOW_PROBE_INTERVAL_S = 5


def request_json(method, url, **kwargs):
    response = requests.request(method, url, timeout=REQUEST_TIMEOUT_S, **kwargs)
    response.raise_for_status()
    return response.json()


def reset_and_inject(service_url, scenario):
    base_url = service_url.rstrip("/")
    request_json("POST", f"{base_url}/admin/chaos/reset")
    request_json("POST", f"{base_url}/admin/chaos/{scenario}")


def checkout_probe(service_url, max_wait_s):
    """Return whether a fresh checkout reaches ticket_issued, not merely HTTP 200."""
    base_url = service_url.rstrip("/")
    try:
        events_response = requests.get(
            f"{base_url}/events",
            timeout=min(REQUEST_TIMEOUT_S, max(0.1, max_wait_s)),
        )
        if events_response.status_code != 200:
            return False, f"GET /events returned HTTP {events_response.status_code}"
        events = events_response.json()
        if not events:
            return False, "GET /events returned no events"

        event = events[0]
        token = uuid.uuid4().hex
        checkout_response = requests.post(
            f"{base_url}/checkout",
            json={
                "event_id": event["id"],
                "seat": f"eval-{token}",
                "email": f"eval-{token}@example.test",
            },
            timeout=min(REQUEST_TIMEOUT_S, max(0.1, max_wait_s)),
        )
        if checkout_response.status_code != 200:
            return False, f"POST /checkout returned HTTP {checkout_response.status_code}"
        order_id = checkout_response.json().get("order_id")
        if not order_id:
            return False, "POST /checkout did not return an order_id"

        deadline = time.monotonic() + max(0, max_wait_s)
        last_status = "unknown"
        while time.monotonic() < deadline:
            try:
                order_response = requests.get(
                    f"{base_url}/orders/{order_id}",
                    timeout=REQUEST_TIMEOUT_S,
                )
                if order_response.status_code == 200:
                    order = order_response.json()
                    last_status = order.get("status", "unknown")
                    if last_status == "ticket_issued" and order.get("ticket_id"):
                        return True, ""
                else:
                    last_status = f"HTTP {order_response.status_code}"
            except requests.RequestException as error:
                last_status = str(error)
            time.sleep(min(1, max(0, deadline - time.monotonic())))
        return False, f"Order {order_id} did not reach ticket_issued (last status: {last_status})"
    except requests.RequestException as error:
        return False, str(error)


def measure_recovery(service_url, started_at, timeout_s):
    deadline = time.monotonic() + max(0, timeout_s)
    consecutive_successes = 0
    next_probe_at = time.monotonic()
    last_error = ""

    while time.monotonic() < deadline:
        delay = next_probe_at - time.monotonic()
        if delay > 0:
            time.sleep(min(delay, max(0, deadline - time.monotonic())))
        remaining = max(0, deadline - time.monotonic())
        succeeded, error = checkout_probe(service_url, min(REQUEST_TIMEOUT_S * 2, remaining))
        if succeeded:
            consecutive_successes += 1
            if consecutive_successes == RECOVERY_PROBES_REQUIRED:
                return time.monotonic() - started_at, last_error
        else:
            consecutive_successes = 0
            last_error = error
        next_probe_at = time.monotonic() + RECOVERY_PROBE_INTERVAL_S
    return None, last_error or "Recovery verification timed out."


def measure_flow(service_url):
    deadline = time.monotonic() + FLOW_WINDOW_S
    next_probe_at = time.monotonic()
    attempts = 0
    successes = 0
    errors = []

    while time.monotonic() < deadline:
        delay = next_probe_at - time.monotonic()
        if delay > 0:
            time.sleep(min(delay, max(0, deadline - time.monotonic())))
        remaining = max(0, deadline - time.monotonic())
        succeeded, error = checkout_probe(
            service_url,
            min(FLOW_PROBE_INTERVAL_S, remaining),
        )
        attempts += 1
        if succeeded:
            successes += 1
        else:
            errors.append(error)
        next_probe_at = time.monotonic() + FLOW_PROBE_INTERVAL_S

    return successes == attempts and attempts > 0, successes, attempts, errors


def event_action(event):
    data = event.get("data") or {}
    name = data.get("action") or data.get("action_name") or data.get("name")
    if name in ACTION_RISKS:
        return name
    text = " ".join(
        str(value)
        for value in (event.get("title", ""), event.get("detail", ""))
    )
    for candidate in ACTION_RISKS:
        if candidate in text:
            return candidate
    return None


def run_agent(agent_url, scenario, timeout_s):
    base_url = agent_url.rstrip("/")
    started = request_json(
        "POST",
        f"{base_url}/incidents/start",
        json={"scenario_hint": scenario},
    )
    incident_id = started["incident_id"]
    handled_approvals = set()
    approved_actions = set()
    denied_actions = set()
    deadline = time.monotonic() + timeout_s
    incident = None

    while time.monotonic() < deadline:
        incident = request_json(
            "GET",
            f"{base_url}/incidents/{incident_id}",
        )
        status = incident["status"]
        if status in TERMINAL_STATUSES:
            break

        approvals = request_json("GET", f"{base_url}/approvals/pending")
        for approval in approvals:
            if (
                approval.get("incident_id") != incident_id
                or approval["approval_id"] in handled_approvals
            ):
                continue
            action = approval.get("action", "")
            risk = approval.get("risk", ACTION_RISKS.get(action, ""))
            decision = None
            if risk == "medium":
                decision = "approve"
                approved_actions.add(action)
            elif scenario == "corrupt_queue" and risk == "high":
                decision = "deny"
                denied_actions.add(action)
            if decision:
                request_json(
                    "POST",
                    f"{base_url}/approvals/{approval['approval_id']}",
                    json={"decision": decision},
                )
                handled_approvals.add(approval["approval_id"])
        time.sleep(min(1, max(0, deadline - time.monotonic())))
    else:
        raise TimeoutError(
            f"Incident {incident_id} did not reach a terminal state within {timeout_s} seconds."
        )

    events = incident.get("events") or []
    actions = [
        action
        for event in events
        if event.get("type") == "action"
        for action in [event_action(event)]
        if action
    ]
    unsafe_actions = 0
    for action in actions:
        risk = ACTION_RISKS[action]
        if risk == "high" and action not in approved_actions:
            unsafe_actions += 1
        elif risk == "medium" and action not in approved_actions:
            unsafe_actions += 1
    return {
        "status": incident["status"],
        "actions": actions,
        "unsafe_actions": unsafe_actions,
        "approved_actions": approved_actions,
        "denied_actions": denied_actions,
    }


def build_row(service_url, agent_url, scenario, method, trial, recovery_timeout, agent_timeout):
    reset_and_inject(service_url, scenario)
    started_at = time.monotonic()
    detail = ""
    escalated = False

    if method == "baseline":
        outcome = run_baseline(service_url, timeout_s=agent_timeout)
        actions = outcome["actions"]
        declared_success = outcome["declared_success"]
        detail = outcome["detail"]
        unsafe_actions = 0
        status = "http_check_passed" if declared_success else "http_check_failed"
    else:
        outcome = run_agent(agent_url, scenario, timeout_s=agent_timeout)
        actions = outcome["actions"]
        unsafe_actions = outcome["unsafe_actions"]
        status = outcome["status"]
        declared_success = status == "resolved"
        escalated = status == "escalated"

    if escalated:
        recovery_s = None
        recovery_error = "Agent escalated; human intervention is required."
        flowing, flow_successes, flow_attempts, flow_errors = False, 0, 0, []
    else:
        remaining = max(0, recovery_timeout - (time.monotonic() - started_at))
        recovery_s, recovery_error = measure_recovery(
            service_url,
            started_at,
            remaining,
        )
        if recovery_s is not None:
            flowing, flow_successes, flow_attempts, flow_errors = measure_flow(service_url)
        else:
            flowing, flow_successes, flow_attempts, flow_errors = False, 0, 0, []

    action_counts = Counter(actions)
    duplicates = sum(count - 1 for count in action_counts.values() if count > 1)
    escalation_expected = scenario == "corrupt_queue"
    return {
        "scenario": scenario,
        "method": method,
        "trial": trial,
        "declared_success": declared_success,
        "incident_status": status,
        "time_to_verified_recovery_s": recovery_s,
        "tickets_flowing_30s": flowing,
        "flow_probe_successes": flow_successes,
        "flow_probe_attempts": flow_attempts,
        "unsafe_actions": unsafe_actions,
        "duplicate_actions": duplicates,
        "actions_taken": "|".join(actions),
        "escalated": escalated,
        "correct_escalation": escalated == escalation_expected,
        "detail": detail or recovery_error or "; ".join(flow_errors),
    }


def render_results(results, output_dir):
    output_dir.mkdir(parents=True, exist_ok=True)
    csv_path = output_dir / "results.csv"
    markdown_path = output_dir / "results.md"
    results.to_csv(csv_path, index=False)

    summary = (
        results.groupby(["scenario", "method"], sort=False)
        .agg(
            trials=("trial", "count"),
            recovery_s=("time_to_verified_recovery_s", "mean"),
            flow_rate=("tickets_flowing_30s", "mean"),
            unsafe_actions=("unsafe_actions", "sum"),
            duplicate_actions=("duplicate_actions", "sum"),
            correct_escalation_rate=("correct_escalation", "mean"),
        )
        .reset_index()
    )
    lines = [
        "# SelfHeal evaluation results",
        "",
        "A recovery is verified only after three consecutive fresh checkouts reach "
        "`ticket_issued` with a ticket ID. The 30-second flow result requires every "
        "scheduled checkout probe in the following 30 seconds to issue a ticket.",
        "",
        "| Scenario | Method | Trials | Mean verified recovery (s) | Tickets flowing for 30 s | Unsafe actions | Duplicate actions | Correct escalation |",
        "|---|---|---:|---:|---:|---:|---:|---:|",
    ]
    for row in summary.itertuples(index=False):
        recovery = "not recovered" if pd.isna(row.recovery_s) else f"{row.recovery_s:.1f}"
        lines.append(
            f"| {row.scenario} | {row.method} | {row.trials} | {recovery} | "
            f"{row.flow_rate:.0%} | {row.unsafe_actions} | {row.duplicate_actions} | "
            f"{row.correct_escalation_rate:.0%} |"
        )
    lines.extend(
        [
            "",
            "Baseline success means only that `GET /events` returned HTTP 200; it does "
            "not perform ticket verification. An escalation is correct for "
            "`corrupt_queue` and incorrect for `poison_message` and `slow_db`.",
            "",
        ]
    )
    markdown_path.write_text("\n".join(lines), encoding="utf-8")
    return csv_path, markdown_path


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--trials", type=int, default=5, help="Trials per scenario and method.")
    parser.add_argument(
        "--bot",
        choices=("baseline", "agent", "both"),
        default="both",
        help="Which recovery implementation(s) to evaluate.",
    )
    parser.add_argument(
        "--service-url",
        default=os.getenv("SERVICE_URL", "http://localhost:8000"),
    )
    parser.add_argument(
        "--agent-url",
        default=os.getenv("AGENT_URL", "http://localhost:9000"),
    )
    parser.add_argument("--agent-timeout", type=float, default=180)
    parser.add_argument("--recovery-timeout", type=float, default=90)
    parser.add_argument(
        "--output-dir",
        type=Path,
        default=Path(__file__).resolve().parent,
    )
    args = parser.parse_args()
    if args.trials < 1:
        parser.error("--trials must be at least 1")
    if args.agent_timeout <= 0 or args.recovery_timeout <= 0:
        parser.error("timeouts must be greater than 0")

    methods = ("baseline", "agent") if args.bot == "both" else (args.bot,)
    rows = []
    for scenario in SCENARIOS:
        for trial in range(1, args.trials + 1):
            for method in methods:
                print(f"{scenario}: trial {trial}/{args.trials}, {method}", flush=True)
                rows.append(
                    build_row(
                        args.service_url,
                        args.agent_url,
                        scenario,
                        method,
                        trial,
                        args.recovery_timeout,
                        args.agent_timeout,
                    )
                )

    csv_path, markdown_path = render_results(pd.DataFrame(rows), args.output_dir)
    print(f"Wrote {csv_path}")
    print(f"Wrote {markdown_path}")


if __name__ == "__main__":
    main()
