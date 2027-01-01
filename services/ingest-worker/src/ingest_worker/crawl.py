"""Fetches a URL source's pages (one page, or a same-site BFS crawl)."""

import asyncio
from dataclasses import dataclass

import httpx

from ingest_worker.config import Settings, format_megabytes
from ingest_worker.errors import PermanentSyncError
from ingest_worker.extract_file import guess_text
from ingest_worker.extract_html import HtmlPage, extract_html, normalize_url, same_site
from ingest_worker.logging_setup import log
from ingest_worker.models import OutcomeKind, Page, PageOutcome
from ingest_worker.safe_fetch import FetchResult, ResponseTooLargeError, UnsafeUrlError, safe_get

USER_AGENT = "CrolyoBot/1.0 (+https://crolyo.com/bot; knowledge base sync)"
HTML_TYPES = {"text/html", "application/xhtml+xml"}
TRANSIENT_STATUS = {408, 425, 429}
GONE_STATUS = {404, 410}


@dataclass(frozen=True)
class CrawlLimits:
    max_pages: int
    concurrency: int
    request_timeout: float
    max_bytes: int

    @classmethod
    def from_settings(cls, settings: Settings) -> "CrawlLimits":
        return cls(
            max_pages=settings.max_crawl_pages,
            concurrency=settings.crawl_concurrency,
            request_timeout=settings.fetch_timeout_seconds,
            max_bytes=settings.max_page_bytes,
        )


def _decode(result: FetchResult) -> str:
    if result.charset:
        try:
            return result.body.decode(result.charset, errors="replace")
        except LookupError:
            pass
    text = guess_text(result.body)
    return text if text is not None else result.body.decode("utf-8", errors="replace")


def _status_kind(status: int) -> OutcomeKind:
    """What a non-304 response status means for the page."""
    if status in TRANSIENT_STATUS or status >= 500:
        return "transient"
    return "ok" if status == 200 else "gone"


def _is_refusal(status: int) -> bool:
    """The site won't serve us this page (403 and the like), though it may exist."""
    return 400 <= status < 500 and status not in TRANSIENT_STATUS | GONE_STATUS


def _request_headers(previous: Page | None) -> dict[str, str]:
    """Asks for a 304 when the page hasn't changed since the stored copy."""
    headers = {"User-Agent": USER_AGENT, "Accept": "text/html,application/xhtml+xml,text/plain;q=0.8"}
    if previous is not None and previous.etag:
        headers["If-None-Match"] = previous.etag
    if previous is not None and previous.last_modified:
        headers["If-Modified-Since"] = previous.last_modified
    return headers


def _unusable_page(url: str, reason: str, *, is_start: bool, http_status: int | None = None) -> PageOutcome:
    """Fails the sync if this is the page the owner entered; otherwise just drops the page."""
    if is_start:
        raise PermanentSyncError(reason)
    return PageOutcome(url, "gone", http_status=http_status)


async def _parse_content(result: FetchResult) -> HtmlPage | None:
    """The page's title, text and links. None if it isn't HTML or plain text."""
    content_type = result.content_type
    if content_type in HTML_TYPES or (not content_type and result.body.lstrip()[:1] == b"<"):
        return await asyncio.to_thread(extract_html, _decode(result), result.final_url)
    if content_type == "text/plain":
        return HtmlPage(title="", markdown=_decode(result).strip(), links=[])
    return None


async def fetch_page(
    client: httpx.AsyncClient,
    url: str,
    previous: Page | None,
    *,
    is_start: bool,
    limits: CrawlLimits,
) -> PageOutcome:
    """Fetches one page. Problems the owner can fix on the start page raise
    PermanentSyncError; everything else is reported in the outcome."""
    try:
        result = await safe_get(
            client,
            url,
            headers=_request_headers(previous),
            max_bytes=limits.max_bytes,
            request_timeout=limits.request_timeout,
        )
    except UnsafeUrlError as error:
        return _unusable_page(url, str(error), is_start=is_start)
    except ResponseTooLargeError:
        reason = f"That page is too large to import (over {format_megabytes(limits.max_bytes)})."
        return _unusable_page(url, reason, is_start=is_start)
    except (httpx.TimeoutException, httpx.TransportError):
        return PageOutcome(url, "transient")

    status = result.status
    etag, last_modified = result.headers.get("etag"), result.headers.get("last-modified")
    if status == 304:
        kind: OutcomeKind = "not_modified" if previous else "transient"
        return PageOutcome(url, kind, http_status=304, etag=etag, last_modified=last_modified)

    if is_start and previous is None and _is_refusal(status):
        # Only on the first sync: later on, a refusal drops the page like a 404.
        raise PermanentSyncError(
            f"The site refused our request (HTTP {status}). Make sure the page is public."
        )
    kind = _status_kind(status)
    if kind != "ok":
        return PageOutcome(url, kind, http_status=status)

    page = await _parse_content(result)
    if page is None:
        reason = "That link isn't a web page. Upload documents as files instead."
        return _unusable_page(url, reason, is_start=is_start, http_status=status)
    return PageOutcome(
        url,
        "ok",
        http_status=200,
        title=page.title or url,
        markdown=page.markdown,
        etag=etag,
        last_modified=last_modified,
        links=page.links,
    )


async def crawl(
    client: httpx.AsyncClient,
    start_url: str,
    previous: dict[str, Page],
    *,
    follow_links: bool,
    limits: CrawlLimits,
) -> list[PageOutcome]:
    start = normalize_url(start_url)
    limit = limits.max_pages if follow_links else 1
    queue: list[str] = [start]
    seen: set[str] = {start}
    outcomes: list[PageOutcome] = []
    semaphore = asyncio.Semaphore(limits.concurrency)

    async def fetch(url: str) -> PageOutcome:
        async with semaphore:
            return await fetch_page(client, url, previous.get(url), is_start=url == start, limits=limits)

    while queue and len(outcomes) < limit:
        room = limit - len(outcomes)
        batch, queue = queue[:room], queue[room:]
        for outcome in await asyncio.gather(*(fetch(url) for url in batch)):
            outcomes.append(outcome)
            if not follow_links:
                continue
            # Follow links even through unchanged/unreachable pages (from the last copy).
            prev = previous.get(outcome.url)
            links = outcome.links if outcome.kind == "ok" else (prev.links if prev else [])
            for link in links:
                if link not in seen and same_site(link, start):
                    seen.add(link)
                    queue.append(link)

    log.info(
        "crawl.completed",
        pages=len(outcomes),
        ok=sum(o.kind == "ok" for o in outcomes),
        not_modified=sum(o.kind == "not_modified" for o in outcomes),
        gone=sum(o.kind == "gone" for o in outcomes),
        transient=sum(o.kind == "transient" for o in outcomes),
    )
    return outcomes
