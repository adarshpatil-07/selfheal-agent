"""Deliberately naive health-check bot used as the evaluation baseline."""

import argparse
import os
import time

import requests


REQUEST_TIMEOUT_S = 5


def run_baseline(service_url, timeout_s=180, poll_interval_s=2):
    """Restart a stuck worker, then trust the public HTTP check without verification."""
    deadline = time.monotonic() + timeout_s
    actions = []

    while time.monotonic() < deadline:
        metrics_response = requests.get(
            f"{service_url.rstrip('/')}/admin/metrics",
            timeout=REQUEST_TIMEOUT_S,
        )
        metrics_response.raise_for_status()
        metrics = metrics_response.json()

        worker_stuck = (
            not metrics["worker_alive"]
            or (
                metrics["queue_depth"] > 0
                and metrics["oldest_msg_age_s"] > 30
            )
        )
        if worker_stuck:
            action_response = requests.post(
                f"{service_url.rstrip('/')}/admin/actions/restart_worker",
                timeout=REQUEST_TIMEOUT_S,
            )
            action_response.raise_for_status()
            actions.append("restart_worker")

        try:
            health_response = requests.get(
                f"{service_url.rstrip('/')}/events",
                timeout=REQUEST_TIMEOUT_S,
            )
            if health_response.status_code == 200:
                return {
                    "declared_success": True,
                    "actions": actions,
                    "detail": "GET /events returned HTTP 200; no ticket verification performed.",
                }
        except requests.RequestException:
            pass

        time.sleep(min(poll_interval_s, max(0, deadline - time.monotonic())))

    return {
        "declared_success": False,
        "actions": actions,
        "detail": f"HTTP check did not pass within {timeout_s} seconds.",
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--service-url",
        default=os.getenv("SERVICE_URL", "http://localhost:8000"),
    )
    parser.add_argument("--timeout", type=float, default=180)
    args = parser.parse_args()

    result = run_baseline(args.service_url, timeout_s=args.timeout)
    print(result["detail"])
    print(f"Actions: {', '.join(result['actions']) or 'none'}")
    raise SystemExit(0 if result["declared_success"] else 1)


if __name__ == "__main__":
    main()
