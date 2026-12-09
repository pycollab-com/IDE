"""Country resolution for analytics. Never stores or returns an IP address.

Sources, best first:
1. `edge`: a country header set by a CDN in front of the app (Cloudflare, Vercel,
   Fastly). Railway sets none today; this starts working if a CDN is added.
2. `ip`: the DB-IP Lite country database (CC BY 4.0), looked up locally.
   `python -m server.geo` downloads it; the Dockerfile does this on every build.
3. `timezone`: the browser's IANA timezone mapped through tzdata's zone.tab.
   It needs no IP at all, but VPNs and travellers make it a weaker signal.
"""

import datetime as dt
import gzip
import logging
import os
import sys
import urllib.request
from functools import lru_cache
from importlib import resources
from ipaddress import ip_address
from typing import Mapping, Optional, Tuple

from .rate_limit import _header_value, _normalize_ip, _resolve_client_host

logger = logging.getLogger("pycollab.runtime")

GEOIP_DB_PATH = os.getenv(
    "PYCOLLAB_GEOIP_DB",
    os.path.join(os.path.dirname(os.path.abspath(__file__)), "geo", "dbip-country-lite.mmdb"),
)
GEOIP_DOWNLOAD_URL = "https://download.db-ip.com/free/dbip-country-lite-{month}.mmdb.gz"
EDGE_COUNTRY_HEADERS = ("cf-ipcountry", "x-vercel-ip-country", "fastly-geo-country-code", "x-country-code")


@lru_cache(maxsize=1)
def _geoip_reader():
    if not os.path.exists(GEOIP_DB_PATH):
        logger.warning("GeoIP database missing at %s; countries fall back to timezone", GEOIP_DB_PATH)
        return None
    import maxminddb

    try:
        return maxminddb.open_database(GEOIP_DB_PATH)
    except (OSError, maxminddb.InvalidDatabaseError):
        logger.exception("GeoIP database at %s could not be opened; countries fall back to timezone", GEOIP_DB_PATH)
        return None


def geoip_database_info() -> Optional[str]:
    """Build date of the loaded database, for the admin page."""
    reader = _geoip_reader()
    if reader is None:
        return None
    return dt.datetime.fromtimestamp(reader.metadata().build_epoch, dt.timezone.utc).date().isoformat()


@lru_cache(maxsize=1)
def _timezone_countries() -> dict:
    mapping = {}
    zone_tab = resources.files("tzdata").joinpath("zoneinfo", "zone.tab").read_text(encoding="utf-8")
    for line in zone_tab.splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split("\t")
        if len(parts) >= 3:
            mapping[parts[2]] = parts[0].upper()
    return mapping


_AREA_CONTINENTS = {
    "Africa": "Africa", "America": "Americas", "Antarctica": "Antarctica", "Asia": "Asia",
    "Australia": "Oceania", "Europe": "Europe", "Pacific": "Oceania",
}
# Countries whose first zone.tab entry is an ocean area.
_OCEAN_COUNTRY_CONTINENTS = {
    "BM": "Americas", "CV": "Africa", "FK": "Americas", "FO": "Europe", "GS": "Americas", "IS": "Europe",
    "SH": "Africa", "CC": "Asia", "CX": "Asia", "IO": "Asia", "KM": "Africa", "MG": "Africa",
    "MU": "Africa", "MV": "Asia", "RE": "Africa", "SC": "Africa", "TF": "Antarctica", "YT": "Africa",
}


@lru_cache(maxsize=1)
def _country_continents() -> dict:
    mapping = dict(_OCEAN_COUNTRY_CONTINENTS)
    for zone, country in _timezone_countries().items():
        continent = _AREA_CONTINENTS.get(zone.split("/", 1)[0])
        if continent and country not in mapping:
            mapping[country] = continent
    return mapping


def continent_for_country(country: Optional[str]) -> Optional[str]:
    return _country_continents().get((country or "").upper())


def _valid_country(value: Optional[str]) -> Optional[str]:
    code = (value or "").strip().upper()
    # XX/T1 are Cloudflare's "unknown" and "Tor" codes.
    if len(code) == 2 and code.isalpha() and code not in {"XX", "T1"}:
        return code
    return None


def country_for_ip(ip: Optional[str]) -> Optional[str]:
    normalized = _normalize_ip(ip)
    if normalized is None or not ip_address(normalized).is_global:
        return None
    reader = _geoip_reader()
    if reader is None:
        return None
    try:
        record = reader.get(normalized) or {}
    except ValueError:
        return None
    return _valid_country((record.get("country") or {}).get("iso_code"))


def country_for_timezone(timezone: Optional[str]) -> Optional[str]:
    if not timezone:
        return None
    return _timezone_countries().get(timezone.strip())


def _candidate_ips(headers: Mapping[str, str], peer: Optional[str]) -> list:
    # The trusted resolution first (TRUSTED_PROXY_CIDRS). If that yields a private
    # proxy address, fall back to the edge's forwarding headers: a spoofed country
    # only skews a chart, so analytics can use them where rate limiting cannot.
    candidates = [_resolve_client_host(headers, peer)]
    candidates.append(_header_value(headers, "x-real-ip"))
    forwarded = _header_value(headers, "x-forwarded-for") or ""
    candidates.extend(entry.strip() for entry in forwarded.split(","))
    return candidates


def resolve_country(
    headers: Mapping[str, str],
    peer: Optional[str],
    timezone: Optional[str] = None,
) -> Tuple[Optional[str], Optional[str]]:
    """Return (country, source); source is edge, ip, timezone, or None."""
    for name in EDGE_COUNTRY_HEADERS:
        country = _valid_country(_header_value(headers, name))
        if country:
            return country, "edge"
    for candidate in _candidate_ips(headers, peer):
        country = country_for_ip(candidate)
        if country:
            return country, "ip"
    country = country_for_timezone(timezone)
    if country:
        return country, "timezone"
    return None, None


def download_database(path: str = GEOIP_DB_PATH) -> str:
    """Fetch this month's DB-IP Lite country database (last month's early in a month)."""
    today = dt.date.today()
    last_month = (today.replace(day=1) - dt.timedelta(days=1))
    os.makedirs(os.path.dirname(path), exist_ok=True)
    for month in (today.strftime("%Y-%m"), last_month.strftime("%Y-%m")):
        url = GEOIP_DOWNLOAD_URL.format(month=month)
        try:
            request = urllib.request.Request(url, headers={"User-Agent": "pycollab-geoip/1"})
            with urllib.request.urlopen(request, timeout=60) as response:
                data = gzip.decompress(response.read())
        except Exception as exc:  # noqa: BLE001 - try the previous month
            print(f"GeoIP download failed for {url}: {exc}", file=sys.stderr)
            continue
        with open(path, "wb") as handle:
            handle.write(data)
        return url
    raise RuntimeError("Could not download the DB-IP country database")


if __name__ == "__main__":
    print(f"Downloaded {download_database()} to {GEOIP_DB_PATH}")
