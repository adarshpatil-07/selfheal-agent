import json
import logging
import os
import signal
import sys
import threading
import time
import uuid
from datetime import datetime, timezone
from typing import Any, Optional

import redis

from common import (
    BLOCKED_MESSAGE_KEY,
    CURRENT_MESSAGE_KEY,
    DEAD_LETTER_KEY,
    DESIRED_WORKERS_KEY,
    HEARTBEAT_KEY,
    LOG_PREFIX,
    QUEUE_KEY,
    REDIS_URL,
    RESTART_ACK_KEY,
    RESTART_BURST_CLAIMED_KEY,
    RESTART_BURST_KEY,
    RESTART_BURST_PROCESSED_KEY,
    RESTART_KEY,
    connect_db,
    initialize_db,
)


logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
logger = logging.getLogger("selfheal.worker")
redis_client = redis.Redis.from_url(REDIS_URL, decode_responses=True)
shutdown_event = threading.Event()
restart_requested = threading.Event()
restart_mutex = threading.Lock()


def write_log(message: str) -> None:
    line = f"{datetime.now(timezone.utc).isoformat()} {message}"
    try:
        redis_client.lpush(f"{LOG_PREFIX}worker", line)
        redis_client.ltrim(f"{LOG_PREFIX}worker", 0, 999)
    except redis.RedisError:
        logger.exception("Could not write worker log to Redis")
    logger.info("%s", message)


def parse_message(raw: str) -> Optional[dict[str, Any]]:
    try:
        value = json.loads(raw)
    except (TypeError, json.JSONDecodeError):
        return None
    return value if isinstance(value, dict) else None


def check_for_restart() -> bool:
    if not redis_client.exists(RESTART_KEY):
        return False
    with restart_mutex:
        if restart_requested.is_set():
            return True
        if not redis_client.set(RESTART_ACK_KEY, "1", nx=True, ex=60):
            shutdown_event.set()
            return True
        redis_client.delete(RESTART_KEY)
        restart_requested.set()
        shutdown_event.set()
        write_log("restart_worker flag received; exiting for Compose restart")
    return True


def blocked_message() -> Optional[dict[str, Any]]:
    raw = redis_client.get(BLOCKED_MESSAGE_KEY)
    if not raw:
        return None
    return parse_message(raw)


def wait_on_poison(
    message: dict[str, Any],
    worker_id: int,
    stop_event: threading.Event,
) -> None:
    attempts = int(message.get("attempts", 0))
    while not shutdown_event.is_set() and not stop_event.is_set():
        if check_for_restart():
            return
        if redis_client.get(BLOCKED_MESSAGE_KEY) is None:
            return
        attempts += 1
        message["attempts"] = attempts
        message["last_error"] = "Poison message blocks ticket processing"
        redis_client.set(BLOCKED_MESSAGE_KEY, json.dumps(message))
        write_log(
            f"worker-{worker_id} blocked on id={message.get('id')} "
            f"attempt={attempts} error={message['last_error']}"
        )
        stop_event.wait(2)


def move_to_blocked(
    raw: str,
    message: Optional[dict[str, Any]],
    worker_id: int,
    error: str,
    stop_event: threading.Event,
) -> None:
    if message is None:
        message = {
            "id": f"malformed_{uuid.uuid4().hex}",
            "raw": raw,
            "attempts": 0,
            "last_error": error,
            "enqueued_at": time.time(),
        }
    message["attempts"] = int(message.get("attempts", 0)) + 1
    message["last_error"] = error
    redis_client.set(BLOCKED_MESSAGE_KEY, json.dumps(message))
    write_log(
        f"worker-{worker_id} blocked on id={message.get('id')} "
        f"attempt={message['attempts']} error={error}"
    )
    wait_on_poison(message, worker_id, stop_event)


def burst_is_active() -> bool:
    if not redis_client.exists(BLOCKED_MESSAGE_KEY):
        return False
    if not redis_client.exists(RESTART_BURST_KEY):
        return False
    processed = int(redis_client.get(RESTART_BURST_PROCESSED_KEY) or 0)
    return processed < int(redis_client.get(RESTART_BURST_KEY) or 0)


def claim_burst_slot() -> bool:
    result = redis_client.eval(
        """
        local processed = tonumber(redis.call('GET', KEYS[1]) or '0')
        local claimed = tonumber(redis.call('GET', KEYS[2]) or '0')
        local limit = tonumber(redis.call('GET', KEYS[3]) or '0')
        if processed + claimed >= limit then
            return 0
        end
        redis.call('INCR', KEYS[2])
        return 1
        """,
        3,
        RESTART_BURST_PROCESSED_KEY,
        RESTART_BURST_CLAIMED_KEY,
        RESTART_BURST_KEY,
    )
    return bool(result)


def release_burst_slot() -> None:
    redis_client.decr(RESTART_BURST_CLAIMED_KEY)


def process_ticket(
    message: dict[str, Any],
    worker_id: int,
    burst_mode: bool,
    stop_event: threading.Event,
) -> bool:
    order_id = message.get("order_id")
    if not order_id:
        move_to_blocked(
            json.dumps(message),
            message,
            worker_id,
            "Ticket job is missing order_id",
            stop_event,
        )
        return False

    attempts = int(message.get("attempts", 0))
    redis_client.set(CURRENT_MESSAGE_KEY, json.dumps(message))
    while not shutdown_event.is_set() and not stop_event.is_set():
        if check_for_restart():
            break
        if redis_client.exists("selfheal:chaos:slow_db"):
            attempts += 1
            message["attempts"] = attempts
            message["last_error"] = "Database insert timed out"
            redis_client.set(CURRENT_MESSAGE_KEY, json.dumps(message))
            write_log(
                f"worker-{worker_id} order_id={order_id} attempt={attempts} "
                "error=Database insert timed out"
            )
            stop_event.wait(2)
            continue
        try:
            ticket_id = f"tkt_{uuid.uuid4().hex}"
            with connect_db() as connection:
                cursor = connection.execute(
                    """
                    UPDATE orders
                    SET status = 'ticket_issued', ticket_id = ?
                    WHERE order_id = ? AND status = 'confirmed'
                    """,
                    (ticket_id, order_id),
                )
                if cursor.rowcount == 0:
                    row = connection.execute(
                        "SELECT status, ticket_id FROM orders WHERE order_id = ?",
                        (order_id,),
                    ).fetchone()
                    if row is None:
                        raise ValueError(f"Order {order_id} does not exist")
            redis_client.delete(CURRENT_MESSAGE_KEY)
            write_log(
                f"worker-{worker_id} issued ticket order_id={order_id} "
                f"ticket_id={ticket_id} attempts={attempts + 1}"
            )
            if burst_mode:
                processed = redis_client.incr(RESTART_BURST_PROCESSED_KEY)
                redis_client.decr(RESTART_BURST_CLAIMED_KEY)
                write_log(
                    f"Restart recovery burst issued {processed}/"
                    f"{redis_client.get(RESTART_BURST_KEY)} delayed tickets"
                )
            return True
        except (OSError, ValueError) as error:
            attempts += 1
            message["attempts"] = attempts
            message["last_error"] = str(error)
            redis_client.set(CURRENT_MESSAGE_KEY, json.dumps(message))
            write_log(
                f"worker-{worker_id} order_id={order_id} attempt={attempts} error={error}"
            )
            stop_event.wait(2)
        except Exception:
            redis_client.lpush(QUEUE_KEY, json.dumps(message, separators=(",", ":")))
            redis_client.delete(CURRENT_MESSAGE_KEY)
            logger.exception("Ticket processing failed for %s; job requeued", order_id)
            return False
    redis_client.lpush(QUEUE_KEY, json.dumps(message, separators=(",", ":")))
    redis_client.delete(CURRENT_MESSAGE_KEY)
    write_log(
        f"worker-{worker_id} requeued order_id={order_id} after worker shutdown or scale-down"
    )
    return False


def worker_loop(worker_id: int, stop_event: threading.Event) -> None:
    write_log(f"worker-{worker_id} started")
    while not shutdown_event.is_set() and not stop_event.is_set():
        try:
            if check_for_restart():
                break

            existing_block = blocked_message()
            burst_mode = existing_block is not None and burst_is_active()
            if existing_block is not None and not burst_mode:
                attempts = int(existing_block.get("attempts", 0))
                existing_block["attempts"] = attempts + 1
                existing_block["last_error"] = "Poison message blocks ticket processing"
                redis_client.set(BLOCKED_MESSAGE_KEY, json.dumps(existing_block))
                write_log(
                    f"worker-{worker_id} blocked on id={existing_block.get('id')} "
                    f"attempt={attempts + 1} error={existing_block['last_error']}"
                )
                stop_event.wait(2)
                continue

            item = redis_client.blpop(QUEUE_KEY, timeout=1)
            if item is None:
                continue
            raw = item[1]
            message = parse_message(raw)
            if message is None:
                if burst_mode:
                    redis_client.lpush(QUEUE_KEY, raw)
                    stop_event.wait(1)
                    continue
                move_to_blocked(raw, None, worker_id, "Malformed queue message", stop_event)
                continue
            if message.get("kind") == "poison":
                if burst_mode:
                    redis_client.lpush(QUEUE_KEY, raw)
                    stop_event.wait(1)
                    continue
                move_to_blocked(
                    raw,
                    message,
                    worker_id,
                    "Poison message blocks ticket processing",
                    stop_event,
                )
                continue
            if message.get("kind") != "ticket":
                if burst_mode:
                    redis_client.lpush(QUEUE_KEY, raw)
                    stop_event.wait(1)
                    continue
                move_to_blocked(raw, message, worker_id, "Unknown queue message kind", stop_event)
                continue
            if burst_mode and not claim_burst_slot():
                redis_client.lpush(QUEUE_KEY, raw)
                stop_event.wait(1)
                continue
            succeeded = process_ticket(message, worker_id, burst_mode, stop_event)
            if burst_mode and not succeeded:
                release_burst_slot()
        except redis.RedisError:
            logger.exception("worker-%s Redis operation failed; retrying", worker_id)
            stop_event.wait(2)
        except Exception:
            logger.exception("worker-%s encountered an unexpected error", worker_id)
            stop_event.wait(2)
    write_log(f"worker-{worker_id} stopped")


def main() -> None:
    initialize_db()
    while True:
        try:
            redis_client.ping()
            break
        except redis.RedisError:
            logger.warning("Waiting for Redis")
            time.sleep(1)

    redis_client.delete(RESTART_ACK_KEY)
    logger.info("Worker process started")
    threads: dict[int, tuple[threading.Thread, threading.Event]] = {}
    next_worker_id = 1

    def adjust_workers(desired: int) -> None:
        nonlocal next_worker_id
        while len(threads) < desired:
            stop_event = threading.Event()
            thread = threading.Thread(
                target=worker_loop,
                args=(next_worker_id, stop_event),
                name=f"ticket-worker-{next_worker_id}",
                daemon=True,
            )
            threads[next_worker_id] = (thread, stop_event)
            thread.start()
            next_worker_id += 1
        while len(threads) > desired:
            worker_id = max(threads)
            thread, stop_event = threads.pop(worker_id)
            stop_event.set()
            thread.join(timeout=3)

    adjust_workers(max(1, int(redis_client.get(DESIRED_WORKERS_KEY) or 1)))
    restart_during_shutdown = False
    try:
        while not shutdown_event.is_set():
            if check_for_restart():
                restart_during_shutdown = True
                break
            desired = max(1, min(32, int(redis_client.get(DESIRED_WORKERS_KEY) or 1)))
            adjust_workers(desired)
            redis_client.set(HEARTBEAT_KEY, str(time.time()), ex=30)
            time.sleep(1)
    finally:
        shutdown_event.set()
        for _, stop_event in threads.values():
            stop_event.set()
        for thread, _ in threads.values():
            thread.join(timeout=3)
        redis_client.delete(HEARTBEAT_KEY)

    if restart_during_shutdown or restart_requested.is_set():
        sys.exit(1)
    write_log("Worker process stopped")


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, lambda _signum, _frame: shutdown_event.set())
    signal.signal(signal.SIGINT, lambda _signum, _frame: shutdown_event.set())
    main()
