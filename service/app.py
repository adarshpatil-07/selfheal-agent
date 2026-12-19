import json
import logging
import os
import sqlite3
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Literal, Optional

import redis
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from common import (
    BLOCKED_MESSAGE_KEY,
    CURRENT_MESSAGE_KEY,
    DEAD_LETTER_KEY,
    DESIRED_WORKERS_KEY,
    EVENTS,
    HEARTBEAT_KEY,
    LOG_PREFIX,
    METRICS_PREFIX,
    QUEUE_KEY,
    REDIS_URL,
    RESTART_BURST_CLAIMED_KEY,
    RESTART_BURST_KEY,
    RESTART_BURST_PROCESSED_KEY,
    RESTART_KEY,
    connect_db,
    initialize_db,
    order_counts,
)


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("selfheal.api")
redis_client = redis.Redis.from_url(REDIS_URL, decode_responses=True)

app = FastAPI(title="TicketHub", version="1.0.0")
ALLOWED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("CORS_ORIGINS", "*").split(",")
    if origin.strip()
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class CheckoutRequest(BaseModel):
    event_id: str
    seat: str
    email: str


class AdminActionResponse(BaseModel):
    action: str
    ok: bool
    detail: str


class ChaosResponse(BaseModel):
    scenario: str
    injected: bool


def write_log(source: str, message: str) -> None:
    line = f"{datetime.now(timezone.utc).isoformat()} {message}"
    redis_client.lpush(f"{LOG_PREFIX}{source}", line)
    redis_client.ltrim(f"{LOG_PREFIX}{source}", 0, 999)
    logger.info("%s", message)


def decode_message(raw: Optional[str]) -> Optional[dict[str, Any]]:
    if raw is None:
        return None
    try:
        message = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None
    return message if isinstance(message, dict) else None


def message_age(message: Optional[dict[str, Any]], now: float) -> Optional[float]:
    if not message:
        return None
    try:
        return max(0.0, now - float(message["enqueued_at"]))
    except (KeyError, TypeError, ValueError):
        return None


@app.on_event("startup")
def startup() -> None:
    initialize_db()


@app.middleware("http")
async def count_http_requests(request, call_next):
    if request.url.path == "/health":
        response = await call_next(request)
        try:
            redis_client.incr(f"{METRICS_PREFIX}requests_total")
            if 200 <= response.status_code < 300:
                redis_client.incr(f"{METRICS_PREFIX}http_2xx")
            elif response.status_code >= 500:
                redis_client.incr(f"{METRICS_PREFIX}http_5xx")
            write_log("api", f"{request.method} {request.url.path} -> {response.status_code}")
        except redis.RedisError:
            logger.warning("Could not record health request metrics because Redis is unavailable")
        return response
    redis_client.incr(f"{METRICS_PREFIX}requests_total")
    try:
        response = await call_next(request)
    except Exception:
        redis_client.incr(f"{METRICS_PREFIX}http_5xx")
        write_log("api", f"{request.method} {request.url.path} -> 500")
        raise

    if 200 <= response.status_code < 300:
        redis_client.incr(f"{METRICS_PREFIX}http_2xx")
    elif response.status_code >= 500:
        redis_client.incr(f"{METRICS_PREFIX}http_5xx")
    write_log("api", f"{request.method} {request.url.path} -> {response.status_code}")
    return response


@app.get("/health")
def health() -> dict[str, str]:
    try:
        redis_client.ping()
        with connect_db() as connection:
            connection.execute("SELECT 1")
    except (redis.RedisError, sqlite3.Error) as error:
        logger.warning("TicketHub readiness check failed: %s", type(error).__name__)
        raise HTTPException(status_code=503, detail="Service dependency is unavailable") from error
    return {"status": "ok"}


@app.get("/events")
def get_events() -> list[dict[str, Any]]:
    return EVENTS


@app.post("/checkout")
def checkout(request: CheckoutRequest) -> dict[str, str]:
    if not any(event["id"] == request.event_id for event in EVENTS):
        raise HTTPException(status_code=404, detail="Event not found")

    order_id = f"ord_{uuid.uuid4().hex}"
    with connect_db() as connection:
        connection.execute(
            """
            INSERT INTO orders (order_id, event_id, seat, email, status, ticket_id)
            VALUES (?, ?, ?, ?, 'confirmed', NULL)
            """,
            (order_id, request.event_id, request.seat, request.email),
        )

    job = {
        "id": f"job_{uuid.uuid4().hex}",
        "kind": "ticket",
        "order_id": order_id,
        "attempts": 0,
        "last_error": None,
        "enqueued_at": time.time(),
    }
    redis_client.rpush(QUEUE_KEY, json.dumps(job, separators=(",", ":")))
    write_log("api", f"Checkout accepted order_id={order_id}; ticket job enqueued")
    return {"order_id": order_id, "status": "confirmed"}


@app.get("/orders/{order_id}")
def get_order(order_id: str) -> dict[str, Optional[str]]:
    with connect_db() as connection:
        row = connection.execute(
            "SELECT order_id, status, ticket_id FROM orders WHERE order_id = ?",
            (order_id,),
        ).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Order not found")
    return {
        "order_id": row["order_id"],
        "status": row["status"],
        "ticket_id": row["ticket_id"],
    }


@app.get("/admin/metrics")
def get_metrics() -> dict[str, Any]:
    now = time.time()
    heartbeat = redis_client.get(HEARTBEAT_KEY)
    heartbeat_age = max(0.0, now - float(heartbeat)) if heartbeat else None

    queue_items = redis_client.lrange(QUEUE_KEY, 0, -1)
    blocked = decode_message(redis_client.get(BLOCKED_MESSAGE_KEY))
    current = decode_message(redis_client.get(CURRENT_MESSAGE_KEY))
    ages = [
        age
        for age in (
            [message_age(decode_message(item), now) for item in queue_items]
            + [message_age(blocked, now), message_age(current, now)]
        )
        if age is not None
    ]
    orders_total, tickets_issued_total = order_counts()
    return {
        "requests_total": int(redis_client.get(f"{METRICS_PREFIX}requests_total") or 0),
        "http_2xx": int(redis_client.get(f"{METRICS_PREFIX}http_2xx") or 0),
        "http_5xx": int(redis_client.get(f"{METRICS_PREFIX}http_5xx") or 0),
        "orders_total": orders_total,
        "tickets_issued_total": tickets_issued_total,
        "queue_depth": len(queue_items) + int(blocked is not None) + int(current is not None),
        "oldest_msg_age_s": round(max(ages), 3) if ages else 0.0,
        "dead_letter_depth": redis_client.llen(DEAD_LETTER_KEY),
        "worker_alive": heartbeat_age is not None and heartbeat_age < 10,
        "worker_heartbeat_age_s": round(heartbeat_age, 3) if heartbeat_age is not None else None,
    }


@app.get("/admin/logs")
def get_logs(
    source: Literal["api", "worker"] = "api",
    tail: int = Query(default=100, ge=1, le=1000),
) -> dict[str, list[str]]:
    lines = redis_client.lrange(f"{LOG_PREFIX}{source}", 0, tail - 1)
    return {"lines": list(reversed(lines))}


@app.get("/admin/queue")
def get_queue() -> dict[str, Any]:
    queue_items = redis_client.lrange(QUEUE_KEY, 0, -1)
    blocked = decode_message(redis_client.get(BLOCKED_MESSAGE_KEY))
    current = decode_message(redis_client.get(CURRENT_MESSAGE_KEY))
    now = time.time()

    head: Optional[dict[str, Any]] = None
    if blocked:
        head = {
            "id": blocked.get("id"),
            "attempts": int(blocked.get("attempts", 0)),
            "last_error": blocked.get("last_error"),
        }
    elif queue_items:
        queued = decode_message(queue_items[0])
        if queued:
            head = {
                "id": queued.get("id"),
                "attempts": int(queued.get("attempts", 0)),
                "last_error": queued.get("last_error"),
            }
        else:
            head = {"id": "malformed", "attempts": 0, "last_error": None}
    elif current:
        head = {
            "id": current.get("id"),
            "attempts": int(current.get("attempts", 0)),
            "last_error": current.get("last_error"),
        }

    ages = [
        age
        for age in (
            [message_age(decode_message(item), now) for item in queue_items]
            + [message_age(blocked, now), message_age(current, now)]
        )
        if age is not None
    ]
    return {
        "depth": len(queue_items) + int(blocked is not None) + int(current is not None),
        "oldest_age_s": round(max(ages), 3) if ages else 0.0,
        "head": head,
        "dead_letter_depth": redis_client.llen(DEAD_LETTER_KEY),
    }


@app.post("/admin/actions/{name}", response_model=AdminActionResponse)
def admin_action(
    name: str,
    n: int = Query(default=1, ge=1, le=32),
) -> AdminActionResponse:
    if name == "restart_worker":
        blocked = redis_client.exists(BLOCKED_MESSAGE_KEY)
        if blocked:
            redis_client.set(RESTART_BURST_KEY, "5")
            redis_client.set(RESTART_BURST_CLAIMED_KEY, "0")
            redis_client.set(RESTART_BURST_PROCESSED_KEY, "0")
        redis_client.set(RESTART_KEY, "1")
        detail = "Worker restart requested; Compose restart policy will bring it back."
        if blocked:
            detail += " The restarted worker will release five queued tickets before blocking again."
        write_log("api", f"Action restart_worker requested; blocked={bool(blocked)}")
        return AdminActionResponse(action=name, ok=True, detail=detail)

    if name == "clear_db_lock":
        redis_client.delete("selfheal:chaos:slow_db")
        write_log("api", "Action clear_db_lock cleared the slow database flag")
        return AdminActionResponse(action=name, ok=True, detail="Database lock flag cleared.")

    if name == "dead_letter_head":
        raw_blocked = redis_client.get(BLOCKED_MESSAGE_KEY)
        if raw_blocked:
            blocked_message = decode_message(raw_blocked)
            if blocked_message is None:
                blocked_message = {
                    "id": f"malformed_{uuid.uuid4().hex}",
                    "raw": raw_blocked,
                    "attempts": 1,
                    "last_error": "Malformed message",
                    "enqueued_at": time.time(),
                }
            redis_client.lpush(DEAD_LETTER_KEY, json.dumps(blocked_message))
            redis_client.delete(BLOCKED_MESSAGE_KEY)
            redis_client.delete("selfheal:chaos:poison_message")
            redis_client.delete(RESTART_BURST_KEY, RESTART_BURST_PROCESSED_KEY)
            redis_client.delete(RESTART_BURST_CLAIMED_KEY)
            write_log(
                "api",
                f"Action dead_letter_head moved blocked message id={blocked_message.get('id')} to dead letter",
            )
            return AdminActionResponse(action=name, ok=True, detail="Blocked queue head moved to dead letter.")

        raw_head = redis_client.lpop(QUEUE_KEY)
        if raw_head is None:
            return AdminActionResponse(action=name, ok=False, detail="Queue is empty.")
        head_message = decode_message(raw_head)
        if head_message is None:
            head_message = {
                "id": f"malformed_{uuid.uuid4().hex}",
                "raw": raw_head,
                "attempts": 0,
                "last_error": "Malformed message",
                "enqueued_at": time.time(),
            }
        redis_client.lpush(DEAD_LETTER_KEY, json.dumps(head_message))
        write_log("api", f"Action dead_letter_head moved id={head_message.get('id')} to dead letter")
        return AdminActionResponse(action=name, ok=True, detail="Queue head moved to dead letter.")

    if name == "scale_worker":
        redis_client.set(DESIRED_WORKERS_KEY, str(n))
        write_log("api", f"Action scale_worker set desired worker count to {n}")
        return AdminActionResponse(
            action=name,
            ok=True,
            detail=f"Worker service will scale to {n} processing thread(s).",
        )

    if name == "purge_queue":
        redis_client.delete(
            QUEUE_KEY,
            BLOCKED_MESSAGE_KEY,
            CURRENT_MESSAGE_KEY,
            "selfheal:chaos:poison_message",
            "selfheal:chaos:corrupt_queue",
            RESTART_BURST_KEY,
            RESTART_BURST_CLAIMED_KEY,
            RESTART_BURST_PROCESSED_KEY,
        )
        write_log("api", "Action purge_queue removed queued and blocked messages")
        return AdminActionResponse(action=name, ok=True, detail="Queue and blocked message state purged.")

    raise HTTPException(status_code=404, detail="Unknown admin action")


@app.post("/admin/chaos/{scenario}", response_model=ChaosResponse)
def inject_chaos(scenario: str) -> ChaosResponse:
    if scenario == "poison_message":
        redis_client.set("selfheal:chaos:poison_message", "1")
        poison = {
            "id": f"poison_{uuid.uuid4().hex}",
            "kind": "poison",
            "attempts": 0,
            "last_error": None,
            "enqueued_at": time.time(),
        }
        redis_client.lpush(QUEUE_KEY, json.dumps(poison, separators=(",", ":")))
    elif scenario == "slow_db":
        redis_client.set("selfheal:chaos:slow_db", "1")
    elif scenario == "corrupt_queue":
        redis_client.set("selfheal:chaos:corrupt_queue", "1")
        for index in range(10):
            redis_client.lpush(QUEUE_KEY, f"not-json-corrupt-{uuid.uuid4().hex}-{index}")
    elif scenario == "reset":
        redis_client.delete(
            QUEUE_KEY,
            DEAD_LETTER_KEY,
            BLOCKED_MESSAGE_KEY,
            CURRENT_MESSAGE_KEY,
            "selfheal:chaos:poison_message",
            "selfheal:chaos:slow_db",
            "selfheal:chaos:corrupt_queue",
            RESTART_BURST_KEY,
            RESTART_BURST_CLAIMED_KEY,
            RESTART_BURST_PROCESSED_KEY,
        )

        # Clear historical logs so they don't affect future diagnoses
        redis_client.delete(
            f"{LOG_PREFIX}api",
            f"{LOG_PREFIX}worker",
        )

    else:
        raise HTTPException(status_code=404, detail="Unknown chaos scenario")

    write_log("api", f"Chaos scenario injected: {scenario}")
    return ChaosResponse(scenario=scenario, injected=True)
