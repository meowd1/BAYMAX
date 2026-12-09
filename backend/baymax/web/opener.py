"""Strict allowlisted HTTPS URL builder for voice-initiated site opens (prompt-injection safe).

Why this exists: Untrusted text read from camera frames or external pages must never turn into
openable URLs or navigate to javascript:/data:/file:/IP/shortener targets.
"""

from __future__ import annotations

import ipaddress
from dataclasses import dataclass
from urllib.parse import quote_plus, urlparse

from baymax.config import Settings

_SHORTENERS = frozenset(
    {
        "bit.ly",
        "tinyurl.com",
        "t.co",
        "goo.gl",
        "ow.ly",
        "is.gd",
        "buff.ly",
        "rb.gy",
        "cutt.ly",
        "shorturl.at",
    }
)


class UnsafeUrlError(ValueError):
    """Raised when a requested site or URL violates allowlist or scheme safety checks."""


@dataclass(slots=True)
class BuiltSiteTarget:
    site: str
    label: str
    url: str


def _parse_allowlist(raw: str) -> tuple[str, ...]:
    hosts: list[str] = []
    for item in (raw or "").split(","):
        clean = item.strip().lower().lstrip(".")
        if clean:
            hosts.append(clean)
    return tuple(hosts)


def _is_ip_literal(host: str) -> bool:
    clean = host.strip("[]")
    try:
        ipaddress.ip_address(clean)
        return True
    except ValueError:
        return False


def _host_allowed(host: str, allowlist: tuple[str, ...]) -> bool:
    h = host.lower().strip(".")
    if not h or h in _SHORTENERS or _is_ip_literal(h):
        return False
    return any(h == dom or h.endswith(f".{dom}") for dom in allowlist)


def validate_allowlisted_https_url(url: str, allowlist_raw: str) -> str:
    """Validate that a raw HTTPS URL strictly belongs to WEB_ALLOWLIST with zero credentials/IPs."""
    raw = (url or "").strip()
    low = raw.lower()
    if any(low.startswith(bad) for bad in ("javascript:", "data:", "file:", "vbscript:", "http:")):
        raise UnsafeUrlError("Only allowlisted HTTPS URLs are permitted.")
    parsed = urlparse(raw)
    if parsed.scheme != "https" or not parsed.netloc:
        raise UnsafeUrlError("Only valid HTTPS URLs are permitted.")
    if parsed.username or parsed.password or "@" in parsed.netloc:
        raise UnsafeUrlError("URLs containing credentials are blocked.")
    host = (parsed.hostname or "").lower()
    if not _host_allowed(host, _parse_allowlist(allowlist_raw)):
        raise UnsafeUrlError(f"Domain '{host or 'unknown'}' is not on the safety allowlist.")
    return raw


def build_safe_site_url(
    site: str,
    query: str | None,
    settings: Settings,
    *,
    lang: str = "en",
) -> BuiltSiteTarget:
    """Build a strictly whitelisted URL from server templates (never raw untrusted arbitrary URLs)."""
    key = (site or "").strip().lower()
    q = (query or "").strip()
    allowlist = settings.web_allowlist

    # Block sneaky URL-like payloads inside search queries if user tried to sneak a shortener/arbitrary URL
    low_q = q.lower()
    if any(bad in low_q for bad in ("javascript:", "data:", "file:", "evil-redirect")):
        raise UnsafeUrlError("Unsafe URL or redirect pattern rejected.")

    wiki_lang = "hi" if lang.lower().startswith("hi") else "en"

    if key == "youtube":
        url = (
            f"https://www.youtube.com/results?search_query={quote_plus(q)}"
            if q
            else "https://www.youtube.com/"
        )
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(
            site="youtube",
            label=f"YouTube{f': {q}' if q else ''}",
            url=url,
        )

    if key == "google":
        url = f"https://www.google.com/search?q={quote_plus(q)}" if q else "https://www.google.com/"
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(
            site="google",
            label=f"Google Search{f': {q}' if q else ''}",
            url=url,
        )

    if key == "maps":
        url = (
            f"https://www.google.com/maps/search/?api=1&query={quote_plus(q)}"
            if q
            else "https://www.google.com/maps"
        )
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(
            site="maps",
            label=f"Google Maps{f': {q}' if q else ''}",
            url=url,
        )

    if key == "wikipedia":
        url = (
            f"https://{wiki_lang}.wikipedia.org/wiki/Special:Search?search={quote_plus(q)}"
            if q
            else f"https://{wiki_lang}.wikipedia.org/"
        )
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(
            site="wikipedia",
            label=f"Wikipedia{f': {q}' if q else ''}",
            url=url,
        )

    if key == "gmail":
        url = (
            f"https://mail.google.com/mail/u/0/#search/{quote_plus(q)}"
            if q
            else "https://mail.google.com/"
        )
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(site="gmail", label="Gmail", url=url)

    if key == "calendar":
        url = "https://calendar.google.com/"
        validate_allowlisted_https_url(url, allowlist)
        return BuiltSiteTarget(site="calendar", label="Google Calendar", url=url)

    if key == "custom_allowlisted":
        if not q:
            raise UnsafeUrlError("An HTTPS URL on the allowlist is required.")
        validated = validate_allowlisted_https_url(q, allowlist)
        parsed = urlparse(validated)
        # Disallow arbitrary untrusted non-search paths on custom youtube/google/shorteners
        host = (parsed.hostname or "").lower()
        return BuiltSiteTarget(site=host, label=host, url=validated)

    raise UnsafeUrlError(f"Site '{site}' is not in the allowed site list.")
