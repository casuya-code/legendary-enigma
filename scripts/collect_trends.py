#!/usr/bin/env python3
"""Collect public trend signals and publish data/trends_cache.json.

No API keys required. Optional: YOUTUBE_API_KEY enables YouTube trending fetch.
"""

from __future__ import annotations

import json
import os
import re
import sys
from dataclasses import dataclass
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any

import feedparser
import requests

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
CACHE_PATH = DATA_DIR / "trends_cache.json"
PREV_PATH = DATA_DIR / "trends_previous.json"

USER_AGENT = "AnimationhelperTrendCollector/1.0 (+https://github.com/)"
TIMEOUT = 15
RETRIES = 2

SOURCES = [
    # Google Trends (public RSS)
    {"id": "google_trends_tz", "name": "Google Trends TZ", "url": "https://trends.google.com/trending/rss?geo=TZ", "region": "TZ", "weight": 1.0},
    {"id": "google_trends_ke", "name": "Google Trends KE", "url": "https://trends.google.com/trending/rss?geo=KE", "region": "KE", "weight": 0.95},
    {"id": "google_trends_ng", "name": "Google Trends NG", "url": "https://trends.google.com/trending/rss?geo=NG", "region": "NG", "weight": 0.9},
    {"id": "google_trends_za", "name": "Google Trends ZA", "url": "https://trends.google.com/trending/rss?geo=ZA", "region": "ZA", "weight": 0.9},
    {"id": "google_trends_us", "name": "Google Trends US", "url": "https://trends.google.com/trending/rss?geo=US", "region": "US", "weight": 0.85},
    {"id": "google_trends_gb", "name": "Google Trends GB", "url": "https://trends.google.com/trending/rss?geo=GB", "region": "GB", "weight": 0.82},
    {"id": "google_trends_in", "name": "Google Trends IN", "url": "https://trends.google.com/trending/rss?geo=IN", "region": "IN", "weight": 0.82},
    {"id": "google_trends_ca", "name": "Google Trends CA", "url": "https://trends.google.com/trending/rss?geo=CA", "region": "CA", "weight": 0.78},
    {"id": "google_trends_au", "name": "Google Trends AU", "url": "https://trends.google.com/trending/rss?geo=AU", "region": "AU", "weight": 0.78},
    # News / broad interest (public RSS)
    {"id": "bbc_swahili", "name": "BBC Swahili", "url": "https://feeds.bbci.co.uk/swahili/rss.xml", "region": "TZ", "weight": 0.75},
    {"id": "bbc_world", "name": "BBC World", "url": "https://feeds.bbci.co.uk/news/world/rss.xml", "region": "GLOBAL", "weight": 0.75},
    {"id": "bbc_technology", "name": "BBC Technology", "url": "https://feeds.bbci.co.uk/news/technology/rss.xml", "region": "GLOBAL", "weight": 0.72},
    {"id": "aljazeera", "name": "Al Jazeera", "url": "https://www.aljazeera.com/xml/rss/all.xml", "region": "GLOBAL", "weight": 0.72},
    {"id": "hn_frontpage", "name": "Hacker News", "url": "https://hnrss.org/frontpage", "region": "GLOBAL", "weight": 0.68},
    {"id": "techcrunch", "name": "TechCrunch", "url": "https://techcrunch.com/feed/", "region": "GLOBAL", "weight": 0.65},
    {"id": "espn_top", "name": "ESPN Top", "url": "https://www.espn.com/espn/rss/news", "region": "GLOBAL", "weight": 0.7},
]

EN_STOP = {
    "the", "a", "an", "and", "or", "to", "of", "in", "on", "for", "with", "is", "are", "was", "were",
    "at", "by", "from", "as", "it", "its", "be", "this", "that", "how", "why", "what", "new", "vs",
}
SW_STOP = {
    "ya", "wa", "na", "kwa", "katika", "za", "la", "ni", "hii", "hilo", "haya", "leo", "juu", "dhidi",
    "cha", "zaidi", "kuwa", "kama", "wake", "wao", "yake",
}


@dataclass
class Item:
    title: str
    snippet: str
    source: str
    region: str
    weight: float
    published_at: datetime | None
    link: str = ""


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def iso_z(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def log(msg: str) -> None:
    print(msg, flush=True)


def fetch_text(url: str) -> str | None:
    headers = {"User-Agent": USER_AGENT, "Accept": "application/rss+xml, application/xml, text/xml, */*"}
    last_err: Exception | None = None
    for attempt in range(1, RETRIES + 2):
        try:
            res = requests.get(url, headers=headers, timeout=TIMEOUT)
            res.raise_for_status()
            return res.text
        except Exception as err:  # noqa: BLE001
            last_err = err
            log(f"[warn] fetch failed ({attempt}/{RETRIES + 1}) {url}: {err}")
    if last_err:
        return None
    return None


def parse_dt(entry: Any) -> datetime | None:
    for key in ("published", "updated", "pubDate"):
        val = entry.get(key)
        if not val:
            continue
        try:
            dt = parsedate_to_datetime(str(val))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc)
        except Exception:  # noqa: BLE001
            pass
    for key in ("published_parsed", "updated_parsed"):
        val = entry.get(key)
        if val:
            try:
                return datetime(*val[:6], tzinfo=timezone.utc)
            except Exception:  # noqa: BLE001
                pass
    return None


def clean_text(s: str) -> str:
    if not s:
        return ""
    reps = {
        "â€™": "'", "â€˜": "'", "â€œ": '"', "â€": '"', "â€�": '"',
        "â€“": "-", "â€”": "-", "â€¦": "...", "Â ": " ", "Â": "",
    }
    for k, v in reps.items():
        s = s.replace(k, v)
    # common broken apostrophe pattern
    s = s.replace("�?T", "'").replace("�?t", "'")
    return re.sub(r"\s+", " ", s).strip()


def normalize_title(title: str) -> str:
    t = clean_text(title).lower().strip()
    t = re.sub(r"https?://\S+", " ", t)
    t = re.sub(r"[^\w\s]", " ", t, flags=re.UNICODE)
    t = re.sub(r"\s+", " ", t).strip()
    return t


def tokens(title: str) -> set[str]:
    norm = normalize_title(title)
    out = set()
    for tok in norm.split():
        if len(tok) < 2:
            continue
        if tok in EN_STOP or tok in SW_STOP:
            continue
        if tok.isdigit():
            continue
        out.add(tok)
    return out


def jaccard(a: set[str], b: set[str]) -> float:
    if not a or not b:
        return 0.0
    inter = len(a & b)
    union = len(a | b)
    return inter / union if union else 0.0


def collect_rss_source(source: dict[str, str]) -> list[Item]:
    text = fetch_text(source["url"])
    if not text:
        return []
    feed = feedparser.parse(text)
    items: list[Item] = []
    for entry in getattr(feed, "entries", [])[:30]:
        title = clean_text(str(entry.get("title", "")))
        if not title:
            continue
        snippet = str(entry.get("summary", "") or entry.get("description", "")).strip()
        # Google Trends RSS sometimes includes news-item fields
        if not snippet:
            for k in ("ht_news_item_title", "ht_news_item_snippet", "news_item_title", "news_item_snippet"):
                v = entry.get(k)
                if isinstance(v, list) and v:
                    v = v[0]
                if isinstance(v, dict):
                    v = v.get("value", "") or v.get("title", "") or v.get("snippet", "")
                if v:
                    snippet = str(v).strip()
                    if snippet:
                        break
        snippet = re.sub(r"<[^>]+>", " ", snippet)
        snippet = clean_text(snippet)[:180]
        if not snippet:
            snippet = clean_text(f"Trending on {source['name']}")
        items.append(
            Item(
                title=title,
                snippet=snippet,
                source=source["id"],
                region=source["region"],
                weight=float(source["weight"]),
                published_at=parse_dt(entry),
                link=str(entry.get("link", "")).strip(),
            )
        )
    return items


def collect_youtube_optional() -> list[Item]:
    key = os.environ.get("YOUTUBE_API_KEY", "").strip()
    if not key:
        log("[info] YOUTUBE_API_KEY not set; skipping YouTube.")
        return []
    url = "https://www.googleapis.com/youtube/v3/videos"
    params = {
        "part": "snippet,statistics",
        "chart": "mostPopular",
        "regionCode": "TZ",
        "maxResults": 15,
        "key": key,
    }
    try:
        res = requests.get(url, params=params, timeout=TIMEOUT, headers={"User-Agent": USER_AGENT})
        res.raise_for_status()
        data = res.json()
    except Exception as err:  # noqa: BLE001
        log(f"[warn] YouTube fetch failed: {err}")
        return []
    out: list[Item] = []
    for v in data.get("items", []):
        sn = v.get("snippet", {})
        title = str(sn.get("title", "")).strip()
        if not title:
            continue
        published = None
        raw = sn.get("publishedAt")
        if raw:
            try:
                published = datetime.fromisoformat(str(raw).replace("Z", "+00:00")).astimezone(timezone.utc)
            except Exception:  # noqa: BLE001
                published = None
        out.append(
            Item(
                title=title,
                snippet=str(sn.get("channelTitle", "")).strip()[:180],
                source="youtube_tz",
                region="TZ",
                weight=0.9,
                published_at=published,
                link=f"https://www.youtube.com/watch?v={v.get('id', '')}",
            )
        )
    return out


def recency_boost(published_at: datetime | None, ref: datetime) -> float:
    if not published_at:
        return 0.4
    age_hours = max(0.0, (ref - published_at).total_seconds() / 3600.0)
    if age_hours <= 3:
        return 1.0
    if age_hours <= 12:
        return 0.8
    if age_hours <= 24:
        return 0.6
    if age_hours <= 72:
        return 0.35
    return 0.15


def load_previous() -> dict[str, float]:
    if not PREV_PATH.exists():
        return {}
    try:
        data = json.loads(PREV_PATH.read_text(encoding="utf-8"))
        out: dict[str, float] = {}
        for t in data.get("trends", []):
            tid = str(t.get("id", "")).strip()
            score = t.get("score")
            if tid and isinstance(score, (int, float)):
                out[tid] = float(score)
        return out
    except Exception as err:  # noqa: BLE001
        log(f"[warn] could not read previous cache: {err}")
        return {}


def dedupe_and_score(items: list[Item], prev_scores: dict[str, float]) -> list[dict[str, Any]]:
    ref = now_utc()
    clusters: list[dict[str, Any]] = []

    for item in items:
        nt = normalize_title(item.title)
        toks = tokens(item.title)
        if not nt:
            continue
        matched = None
        for c in clusters:
            if nt == c["norm"]:
                matched = c
                break
            if jaccard(toks, c["tokens"]) >= 0.72:
                matched = c
                break
        if matched is None:
            matched = {
                "norm": nt,
                "tokens": toks,
                "title": item.title.strip(),
                "snippet": item.snippet,
                "sources": set(),
                "regions": set(),
                "source": item.source,
                "region": item.region,
                "weight": item.weight,
                "recency": recency_boost(item.published_at, ref),
                "frequency": 0,
                "url": item.link or "",
                "published_at": item.published_at,
            }
            clusters.append(matched)
        matched["sources"].add(item.source)
        matched["regions"].add(item.region)
        matched["frequency"] += 1
        matched["weight"] = max(matched["weight"], item.weight)
        matched["recency"] = max(matched["recency"], recency_boost(item.published_at, ref))
        # prefer a longer/non-empty snippet and a concise title
        if len(item.snippet) > len(matched.get("snippet", "")):
            matched["snippet"] = item.snippet
        if item.link and not matched.get("url"):
            matched["url"] = item.link
        if item.published_at and (matched.get("published_at") is None or item.published_at > matched["published_at"]):
            matched["published_at"] = item.published_at
        if item.weight > matched["weight"] or (item.link and not matched.get("url")):
            if item.link:
                matched["url"] = item.link
        if len(item.title.strip()) <= len(matched["title"]) + 20 and item.weight >= matched["weight"]:
            # keep representative title from higher-weight source when similar length
            pass

    ranked: list[dict[str, Any]] = []
    for c in clusters:
        base = 35.0
        score = base + (c["weight"] * 35.0) + (c["recency"] * 20.0) + (min(c["frequency"], 5) * 6.0) + (min(len(c["sources"]), 4) * 5.0)
        score = max(0.0, min(100.0, round(score, 2)))
        trend_id = slugify(c["title"])
        prev = prev_scores.get(trend_id)
        velocity = round(score - prev, 2) if prev is not None else 0.0
        region = pick_region(c["regions"])
        url = (c.get("url") or "").strip()
        src = str(c.get("source", ""))
        m = re.match(r"google_trends_([a-z]{2})", src, flags=re.I)
        geo = (m.group(1).upper() if m else (region if len(region) == 2 else "US"))
        is_generic_google = ("trends.google.com/trending/rss" in url) or ("trends.google.com/trends/trendingsearches" in url)
        if (not url) or (src.startswith("google_trends_") and is_generic_google):
            if src.startswith("google_trends_"):
                from urllib.parse import quote_plus
                url = f"https://trends.google.com/trends/explore?geo={geo}&q={quote_plus(c['title'])}"
        collected_at = iso_z(c["published_at"]) if c.get("published_at") else iso_z(ref)
        ranked.append(
            {
                "id": trend_id,
                "title": c["title"],
                "source": c["source"],
                "region": region,
                "score": score,
                "velocity": velocity,
                "snippet": c["snippet"] or "",
                "url": url,
                "collectedAt": collected_at,
                "_sources": sorted(c["sources"]),
            }
        )

    ranked.sort(key=lambda x: (x["score"], x["velocity"]), reverse=True)

    # Light diversity: prefer top items but avoid one source dominating the whole list.
    top: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    per_source: dict[str, int] = {}
    max_per_source = 6

    def take(item: dict[str, Any]) -> None:
        top.append(item)
        seen_ids.add(item["id"])
        src = str(item.get("source", "unknown"))
        per_source[src] = per_source.get(src, 0) + 1

    # Pass 1: respect per-source cap
    for item in ranked:
        src = str(item.get("source", "unknown"))
        if per_source.get(src, 0) >= max_per_source:
            continue
        take(item)
        if len(top) >= 40:
            break

    # Pass 2: fill remaining slots if caps were too strict
    if len(top) < 40:
        for item in ranked:
            if item["id"] in seen_ids:
                continue
            take(item)
            if len(top) >= 40:
                break

    for i, t in enumerate(top, start=1):
        t["rank"] = i
    return top


def slugify(text: str) -> str:
    norm = normalize_title(text)
    norm = re.sub(r"[^a-z0-9]+", "-", norm).strip("-")
    return norm[:60] or "trend"


def pick_region(regions: set[str]) -> str:
    if not regions:
        return "GLOBAL"
    if "TZ" in regions and len(regions) == 1:
        return "TZ"
    if "TZ" in regions:
        return "TZ"
    return sorted(regions)[0]


def load_last_good() -> dict[str, Any] | None:
    if not CACHE_PATH.exists():
        return None
    try:
        return json.loads(CACHE_PATH.read_text(encoding="utf-8"))
    except Exception:
        return None


def is_valid_cache(data: dict[str, Any]) -> bool:
    return isinstance(data, dict) and isinstance(data.get("trends"), list) and len(data["trends"]) > 0 and isinstance(data.get("updated_at"), str)


def is_current_date_item(item: Item, ref: datetime) -> bool:
    # Google Trends / YouTube trending feeds represent what's trending now.
    if item.source.startswith("google_trends_") or item.source.startswith("youtube_"):
        if item.published_at is None:
            return True
        age_hours = (ref - item.published_at).total_seconds() / 3600.0
        return age_hours <= 48
    # News/RSS: keep items from current UTC date, or within last 24h as timezone buffer.
    if item.published_at is None:
        # No timestamp on a news item: keep it (feed is current) but recency boost will be low.
        return True
    age_hours = (ref - item.published_at).total_seconds() / 3600.0
    same_utc_date = item.published_at.date() == ref.date()
    return same_utc_date or age_hours <= 24


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ref = now_utc()

    all_items: list[Item] = []
    sources_used: list[str] = []
    for src in SOURCES:
        items = collect_rss_source(src)
        if items:
            all_items.extend(items)
            sources_used.append(src["id"])
            log(f"[ok] {src['id']}: {len(items)} items")
        else:
            log(f"[warn] {src['id']}: no items")

    yt_items = collect_youtube_optional()
    if yt_items:
        all_items.extend(yt_items)
        sources_used.append("youtube_tz")
        log(f"[ok] youtube_tz: {len(yt_items)} items")

    # Prefer current-date / fresh items. Google Trends feeds are inherently current.
    current_items = [it for it in all_items if is_current_date_item(it, ref)]
    dropped = len(all_items) - len(current_items)
    if dropped:
        log(f"[info] filtered out {dropped} old/non-current items (kept {len(current_items)}/{len(all_items)})")
    items_for_scoring = current_items if current_items else all_items
    if not current_items and all_items:
        log("[warn] current-date filter removed all items; falling back to unfiltered items.")

    prev_scores = load_previous()
    trends = dedupe_and_score(items_for_scoring, prev_scores)

    if not trends:
        last_good = load_last_good()
        if is_valid_cache(last_good or {}):
            log("[warn] No new trends collected; keeping last good cache.")
            return 0
        log("[error] No trends collected and no valid last-good cache exists.")
        return 1

    cache = {
        "updated_at": iso_z(ref),
        "trend_date": ref.date().isoformat(),
        "window_hours": 24,
        "sources_used": sources_used,
        "trends": [{k: v for k, v in t.items() if not k.startswith("_")} for t in trends],
    }

    # Avoid useless churn: only write if changed (ignoring updated_at).
    old = load_last_good()
    old_cmp = dict(old) if isinstance(old, dict) else None
    new_cmp = dict(cache)
    if old_cmp:
        old_cmp.pop("updated_at", None)
    new_cmp.pop("updated_at", None)
    if old_cmp == new_cmp:
        log("[info] No content change; keeping existing cache file.")
        return 0

    CACHE_PATH.write_text(json.dumps(cache, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    PREV_PATH.write_text(json.dumps({"updated_at": cache["updated_at"], "trends": cache["trends"]}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    log(f"[ok] Wrote {CACHE_PATH} with {len(cache['trends'])} trends.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
