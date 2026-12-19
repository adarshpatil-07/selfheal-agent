import json
import os
import time
import urllib.error
import urllib.request


BASE_URL = os.getenv("SERVICE_URL", "http://127.0.0.1:8000").rstrip("/")


def request(method: str, path: str, body: dict | None = None) -> dict:
    payload = json.dumps(body).encode("utf-8") if body is not None else None
    http_request = urllib.request.Request(
        f"{BASE_URL}{path}",
        data=payload,
        method=method,
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(http_request, timeout=5) as response:
            return json.loads(response.read().decode("utf-8"))
    except urllib.error.URLError as error:
        raise RuntimeError(f"Request failed: {method} {path}: {error}") from error


def wait_for(predicate, timeout: float, description: str) -> None:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.25)
    raise AssertionError(f"Timed out waiting for {description}")


def main() -> None:
    request("GET", "/health")
    request("POST", "/admin/chaos/reset")
    request("POST", "/admin/chaos/poison_message")

    poison_head = request("GET", "/admin/queue")["head"]
    assert poison_head is not None and poison_head["id"].startswith("poison_"), (
        f"Expected poison message at queue head, got {poison_head!r}"
    )

    checkout = request(
        "POST",
        "/checkout",
        {
            "event_id": "evt_summer_fest",
            "seat": f"smoke-{int(time.time())}",
            "email": "smoke-test@example.invalid",
        },
    )
    assert checkout["status"] == "confirmed", checkout
    order_id = checkout["order_id"]

    def is_stalled() -> bool:
        order = request("GET", f"/orders/{order_id}")
        queue = request("GET", "/admin/queue")
        return (
            order["status"] == "confirmed"
            and queue["head"] is not None
            and queue["head"]["id"].startswith("poison_")
            and queue["head"]["attempts"] > 0
        )

    wait_for(is_stalled, 10, "poison message to stall ticket processing")
    metrics = request("GET", "/admin/metrics")
    assert metrics["http_2xx"] > 0, f"HTTP counts should remain healthy: {metrics}"
    print(f"Confirmed stall for {order_id}; HTTP 2xx count={metrics['http_2xx']}")

    action = request("POST", "/admin/actions/dead_letter_head")
    assert action["ok"], action

    def is_issued() -> bool:
        return request("GET", f"/orders/{order_id}")["status"] == "ticket_issued"

    wait_for(is_issued, 10, f"ticket issuance for {order_id}")
    order = request("GET", f"/orders/{order_id}")
    assert order["ticket_id"], order
    print(f"Recovery confirmed: {order_id} issued ticket {order['ticket_id']}")


if __name__ == "__main__":
    main()
