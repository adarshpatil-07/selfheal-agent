"""Small, bounded Olostep Search API client for incident evidence."""

from __future__ import annotations

import ipaddress
import logging
import os
import re
from typing import Any
from urllib.parse import urlparse

import httpx


logger = logging.getLogger("selfheal.olostep")
SEARCH_URL = "https://api.olostep.com/v1/searches"
MAX_SOURCES = 3
MAX_QUERY_LENGTH = 240
MAX_TITLE_LENGTH = 200
MAX_SNIPPET_LENGTH = 500
REDACTIONS = (
    (re.compile(r"\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b", re.IGNORECASE), "[email]"),
    (re.compile(r"\b(?:sk|pk|api)[-_][A-Za-z0-9_-]{12,}\b", re.IGNORECASE), "[redacted-token]"),
    (re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}\b"), "[ip]"),
)


def enabled() -> bool:
    return os.getenv("OLOSTEP_ENABLED", "0").strip().lower() in {"1", "true", "yes", "on"}


def build_query(evidence: dict[str, Any]) -> str:
    """Create a symptom-only query; never include raw telemetry or identifiers."""
    queue = evidence.get("queue") or {}
    head = queue.get("head") or {}
    head_error = str(queue.get("head_last_error") or "").lower()
    logs = evidence.get("worker_logs") or []
    log_text = " ".join(str(line).lower() for line in logs)
    observed = f"{head_error} {log_text}"

    if "corrupt" in observed or "malformed" in observed or head.get("id") == "malformed":
        query = "Redis queue malformed messages worker processing recovery dead letter documentation"
    elif any(term in observed for term in ("database", "sqlite", "db lock", "timed out")):
        query = "SQLite database locked write timeout concurrent worker troubleshooting documentation"
    elif "poison" in observed or int(queue.get("head_attempts") or 0) > 0:
        query = "Redis worker poison message repeated processing dead letter queue documentation"
    else:
        query = "Redis background worker queue processing failures troubleshooting documentation"

    return sanitize_text(query, MAX_QUERY_LENGTH)


def sanitize_text(value: str, limit: int) -> str:
    text = " ".join(str(value).split())
    for pattern, replacement in REDACTIONS:
        text = pattern.sub(replacement, text)
    return text[:limit]


def _safe_source_url(value: Any) -> str | None:
    if not isinstance(value, str):
        return None
    parsed = urlparse(value)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        return None
    try:
        ipaddress.ip_address(parsed.hostname)
        return None
    except ValueError:
        pass
    if parsed.hostname.lower() == "localhost" or parsed.hostname.lower().endswith(".localhost"):
        return None
    return value


def normalize_sources(payload: Any) -> list[dict[str, str]]:
    if not isinstance(payload, dict):
        return []
    result = payload.get("result")
    links = result.get("links") if isinstance(result, dict) else None
    if not isinstance(links, list):
        return []

    sources = []
    for link in links:
        if not isinstance(link, dict):
            continue
        url = _safe_source_url(link.get("url"))
        if not url:
            continue
        sources.append(
            {
                "title": sanitize_text(link.get("title") or urlparse(url).hostname or "External reference", MAX_TITLE_LENGTH),
                "url": url,
                "snippet": sanitize_text(link.get("description") or "", MAX_SNIPPET_LENGTH),
            }
        )
        if len(sources) == MAX_SOURCES:
            break
    return sources


async def search(query: str, *, call_number: int) -> dict[str, Any]:
    """Make one bounded Search call; this feature never scrapes arbitrary URLs."""
    result: dict[str, Any] = {
        "query": sanitize_text(query, MAX_QUERY_LENGTH),
        "provider": "olostep",
        "cached": False,
        "sources": [],
        "status": "disabled",
    }
    if call_number > 3:
        result.update(
            status="call_limit",
            summary="The per-incident Olostep call limit has been reached; local evidence remains authoritative.",
        )
        return result
    if not enabled():
        result["summary"] = "Olostep is disabled; diagnosis continues from local service telemetry."
        return result
    api_key = os.getenv("OLOSTEP_API_KEY", "").strip()
    if not api_key:
        result.update(
            status="unavailable",
            summary="Olostep is enabled but OLOSTEP_API_KEY is not configured; local evidence remains authoritative.",
        )
        return result

    try:
        async with httpx.AsyncClient(timeout=8.0) as client:
            response = await client.post(
                SEARCH_URL,
                headers={"Authorization": f"Bearer {api_key}"},
                json={"query": result["query"], "limit": 5, "fast_mode": True},
            )
        response.raise_for_status()
        payload = response.json()
    except httpx.HTTPStatusError as exc:
        status_code = exc.response.status_code
        reason = (
            "authentication or credits error"
            if status_code in {401, 402}
            else "rate limit"
            if status_code == 429
            else f"HTTP {status_code}"
        )
        logger.warning("Olostep Search unavailable (%s)", reason)
        result.update(
            status="unavailable",
            summary=f"Olostep Search returned {reason}; local evidence remains authoritative.",
        )
        return result
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("Olostep Search unavailable (%s)", type(exc).__name__)
        result.update(
            status="unavailable",
            summary="Olostep Search could not be reached or returned invalid JSON; local evidence remains authoritative.",
        )
        return result

    sources = normalize_sources(payload)
    result.update(
        status="retrieved",
        sources=sources,
        summary=(
            f"Retrieved {len(sources)} public technical reference(s). They provide context only; "
            "local TicketHub telemetry determines incident state and recovery."
        ),
    )
    return result
