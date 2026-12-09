import asyncio
import json
import logging
import threading
from pathlib import Path
from typing import Any, Dict, List, Optional

import httpx

from app.config import settings

logger = logging.getLogger("cheatsheet.steam_deck")

DECK_CATEGORIES: Dict[int, str] = {
    3: "Verified",
    2: "Playable",
    1: "Unsupported",
    0: "Untested",
}


class SteamDeckCache:
    """
    Thread-safe in-memory and disk cache for Valve Official Steam Deck
    Compatibility Reports (ajaxgetdeckappcompatibilityreport).
    Provides bounded concurrent fetching and persistent caching.
    """

    def __init__(self, data_dir: Path = settings.DATA_DIR):
        self.data_dir = data_dir
        self.cache_file = data_dir / "deck_cache.json"
        self.seed_file = data_dir / "seed_deck.json"
        self._cache: Dict[int, Dict[str, Any]] = {}
        self._lock = threading.RLock()

    def load_cache(self) -> None:
        """Load persistent Deck cache and seed file from disk."""
        merged: Dict[int, Dict[str, Any]] = {}
        if self.seed_file.exists() and self.seed_file.stat().st_size > 0:
            try:
                with open(self.seed_file, "r", encoding="utf-8") as f:
                    seed_data = json.load(f)
                merged.update({int(k): v for k, v in seed_data.items() if isinstance(v, dict)})
            except Exception as e:
                logger.warning("Failed to load Steam Deck seed: %s", e)

        if self.cache_file.exists() and self.cache_file.stat().st_size > 0:
            try:
                with open(self.cache_file, "r", encoding="utf-8") as f:
                    cache_data = json.load(f)
                for k, v in cache_data.items():
                    if isinstance(v, dict):
                        aid = int(k)
                        # If cached entry has empty test_results but seed has them, keep seed's test_results
                        if aid in merged and not v.get("test_results") and merged[aid].get("test_results"):
                            v["test_results"] = merged[aid]["test_results"]
                        merged[aid] = v
            except Exception as e:
                logger.warning("Failed to load Steam Deck cache: %s", e)

        with self._lock:
            self._cache = merged
        logger.info("Loaded %d Steam Deck reports.", len(self._cache))

    def save_cache(self) -> None:
        """Save in-memory Deck cache to disk."""
        try:
            self.data_dir.mkdir(parents=True, exist_ok=True)
            with self._lock:
                data_copy = {str(k): v for k, v in self._cache.items()}
            temp_file = self.cache_file.with_suffix(".tmp")
            with open(temp_file, "w", encoding="utf-8") as f:
                json.dump(data_copy, f)
            temp_file.replace(self.cache_file)
        except Exception as e:
            logger.debug("Failed to write Steam Deck disk cache: %s", e)

    def get(self, appid: int) -> Optional[Dict[str, Any]]:
        """Retrieve cached Deck report in O(1) time."""
        with self._lock:
            return self._cache.get(appid)

    def set(self, appid: int, report: Dict[str, Any]) -> None:
        """Store Deck report in cache."""
        with self._lock:
            self._cache[appid] = report

    async def fetch_report(
        self, client: httpx.AsyncClient, appid: int, semaphore: asyncio.Semaphore
    ) -> Optional[Dict[str, Any]]:
        """
        Fetch a single game's official Steam Deck compatibility report from Valve.
        """
        cached = self.get(appid)
        if cached is not None:
            return cached

        url = f"https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID={appid}"
        async with semaphore:
            try:
                resp = await client.get(url, timeout=4.0)
                if resp.status_code == 200:
                    data = resp.json()
                    success = data.get("success")
                    results = data.get("results") or {}
                    if success == 1 and results:
                        category = int(results.get("resolved_category", 0))
                        raw_tests = (
                            results.get("resolved_items")
                            or results.get("tests")
                            or results.get("test_results")
                            or []
                        )
                        tests = []
                        for t in raw_tests:
                            if isinstance(t, dict):
                                disp = t.get("display") or t.get("display_type", 0)
                                token = t.get("loc_token") or t.get("test_loc_token", "")
                                tests.append({
                                    "display": disp,
                                    "display_type": disp,
                                    "loc_token": token,
                                    "test_loc_token": token,
                                })
                            else:
                                tests.append(t)
                        report = {
                            "category": category,
                            "category_name": DECK_CATEGORIES.get(category, "Untested"),
                            "test_results": tests,
                        }
                        self.set(appid, report)
                        return report
                    else:
                        report = {
                            "category": 0,
                            "category_name": "Untested",
                            "test_results": [],
                        }
                        self.set(appid, report)
                        return report
                elif resp.status_code == 404:
                    report = {
                        "category": 0,
                        "category_name": "Untested",
                        "test_results": [],
                    }
                    self.set(appid, report)
                    return report
            except Exception:
                pass
        return None

    async def resolve_many(
        self, client: httpx.AsyncClient, appids: List[int], max_concurrency: int = 10
    ) -> Dict[int, Dict[str, Any]]:
        """
        Concurrently resolve Steam Deck compatibility reports for multiple AppIDs
        using a bounded semaphore (default max 10 concurrent requests).
        """
        results: Dict[int, Dict[str, Any]] = {}
        missing_appids: List[int] = []

        for aid in appids:
            cached = self.get(aid)
            if cached is not None:
                results[aid] = cached
            else:
                missing_appids.append(aid)

        if missing_appids:
            sem = asyncio.Semaphore(max_concurrency)
            tasks = [self.fetch_report(client, aid, sem) for aid in missing_appids]
            resolved = await asyncio.gather(*tasks, return_exceptions=True)

            for aid, res in zip(missing_appids, resolved):
                if isinstance(res, dict):
                    results[aid] = res
                else:
                    results[aid] = {
                        "category": 0,
                        "category_name": "Untested",
                        "test_results": [],
                    }

            self.save_cache()

        return results


# Global singleton
steam_deck_cache = SteamDeckCache()
