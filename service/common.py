import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator


DATABASE_PATH = Path(os.getenv("DATABASE_PATH", "/data/orders.db"))
REDIS_URL = os.getenv("REDIS_URL", "redis://redis:6379/0")

QUEUE_KEY = "selfheal:queue"
DEAD_LETTER_KEY = "selfheal:dead_letter"
BLOCKED_MESSAGE_KEY = "selfheal:worker:blocked_message"
CURRENT_MESSAGE_KEY = "selfheal:worker:current_message"
HEARTBEAT_KEY = "selfheal:worker:heartbeat"
RESTART_KEY = "selfheal:worker:restart"
RESTART_ACK_KEY = "selfheal:worker:restart_ack"
RESTART_BURST_KEY = "selfheal:worker:restart_burst"
RESTART_BURST_CLAIMED_KEY = "selfheal:worker:restart_burst_claimed"
RESTART_BURST_PROCESSED_KEY = "selfheal:worker:restart_burst_processed"
DESIRED_WORKERS_KEY = "selfheal:worker:desired_count"
METRICS_PREFIX = "selfheal:metrics:"
LOG_PREFIX = "selfheal:logs:"

EVENTS = [
    {"id": "evt_summer_fest", "name": "Summer Festival", "seats_left": 120},
    {"id": "evt_city_marathon", "name": "City Marathon", "seats_left": 80},
    {"id": "evt_jazz_night", "name": "Jazz Night", "seats_left": 60},
]


@contextmanager
def connect_db() -> Iterator[sqlite3.Connection]:
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH, timeout=5)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA busy_timeout = 5000")
    try:
        with connection:
            yield connection
    finally:
        connection.close()


def initialize_db() -> None:
    with connect_db() as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS orders (
                order_id TEXT PRIMARY KEY,
                event_id TEXT NOT NULL,
                seat TEXT NOT NULL,
                email TEXT NOT NULL,
                status TEXT NOT NULL CHECK (status IN ('confirmed', 'ticket_issued')),
                ticket_id TEXT
            )
            """
        )


def order_counts() -> tuple[int, int]:
    with connect_db() as connection:
        row = connection.execute(
            """
            SELECT COUNT(*) AS orders_total,
                   SUM(CASE WHEN status = 'ticket_issued' THEN 1 ELSE 0 END)
                       AS tickets_issued_total
            FROM orders
            """
        ).fetchone()
    return int(row["orders_total"]), int(row["tickets_issued_total"] or 0)
