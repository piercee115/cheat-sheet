"""Comprehensive integration tests for Cheatsheet's advanced features:
- Category A: Steam Deck Verified integration & Decky Loader API
- Category C: Wishlist readiness planner & buying confidence
- Category D: Multiplayer Squad Check
- Category E: Plaintext & Heroic library import
- Category F: Anti-Cheat Engine Knowledge Base
- Category G: Social Compatibility SVG Badge
"""

import pytest
from starlette.testclient import TestClient
from app.main import app
from app.cache import awacy_cache
from app.steam_deck import steam_deck_cache
from app.engines import get_all_engines_stats, ENGINE_METADATA


@pytest.fixture(scope="module", autouse=True)
def init_caches():
    """Ensure seed cache and steam deck cache are initialized."""
    awacy_cache.load_initial_data()
    steam_deck_cache.load_cache()


def test_steam_deck_cache_and_endpoint():
    """Test /api/deck/{appid} endpoint and seed lookup."""
    with TestClient(app) as client:
        # 1091500 = Cyberpunk 2077 (Verified, category 3 in seed)
        resp = client.get("/api/deck/1091500")
        assert resp.status_code == 200
        data = resp.json()
        assert data["appid"] == 1091500
        assert data["category"] == 3
        assert data["category_name"] == "Verified"
        assert len(data["test_results"]) > 0

        # Non-seeded appid returns Untested (category 0)
        resp2 = client.get("/api/deck/999999999")
        assert resp2.status_code == 200
        data2 = resp2.json()
        assert data2["appid"] == 999999999
        assert data2["category"] == 0
        assert data2["category_name"] == "Untested"


def test_decky_loader_endpoint():
    """Test Category H: Decky Loader lightweight API (/api/decky/check/{appid})."""
    with TestClient(app) as client:
        # Apex Legends (1172470)
        resp = client.get("/api/decky/check/1172470")
        assert resp.status_code == 200
        data = resp.json()
        assert data["appid"] == 1172470
        assert "status" in data
        assert "anticheats" in data
        assert "steam_deck" in data
        assert "protondb" in data
        assert "summary" in data
        assert isinstance(data["anticheats"], list)

        # Destiny 2 (1085660) - Denied (BattlEye)
        resp_destiny = client.get("/api/decky/check/1085660")
        assert resp_destiny.status_code == 200
        destiny_data = resp_destiny.json()
        assert destiny_data["status"] == "Denied"
        assert "blocks Linux" in destiny_data["summary"]


def test_wishlist_scan_and_buying_confidence():
    """Test Category C: Wishlist readiness planner and confidence ratings."""
    with TestClient(app) as client:
        resp = client.get("/api/scan?query=demo:wishlist&mode=wishlist")
        assert resp.status_code == 200
        data = resp.json()
        assert data["scan_mode"] == "wishlist"
        assert "wishlist_counts" in data
        assert "buy_with_confidence" in data["wishlist_counts"]
        assert "single_player_only" in data["wishlist_counts"]
        assert "do_not_buy" in data["wishlist_counts"]

        # Ensure games have buying_confidence assigned
        for game in data["games"]:
            assert "buying_confidence" in game
            assert game["buying_confidence"] in [
                "Buy with Confidence",
                "Single-Player Only",
                "Do Not Buy for Linux",
                "Playable with Caveats",
                "Untested"
            ]


def test_squad_scan_endpoint():
    """Test Category D: Multiplayer Squad Check (/api/squad/scan)."""
    with TestClient(app) as client:
        # Scan with two demo libraries
        resp = client.get("/api/squad/scan?queries=demo:competitive,demo:steamdeck")
        assert resp.status_code == 200
        data = resp.json()
        assert len(data["players"]) == 2
        assert "squad_ready" in data
        assert "squad_blocked" in data
        assert "partial_matches" in data
        assert isinstance(data["squad_ready"], list)
        assert isinstance(data["squad_blocked"], list)
        assert isinstance(data["partial_matches"], list)

        # Validate that ready games have playable status
        for g in data["squad_ready"]:
            assert g["status"] in ["Supported", "Running", "Unlisted"]

        # Validate that blocked games have broken or denied status
        for g in data["squad_blocked"]:
            assert g["status"] in ["Broken", "Denied"]


def test_squad_scan_validation():
    """Test squad scan parameter validation (requires at least 2 players)."""
    with TestClient(app) as client:
        # Only 1 query
        resp = client.get("/api/squad/scan?queries=demo:competitive")
        assert resp.status_code == 400
        assert "At least 2" in resp.json()["detail"]["message"]

        # Too many queries (> 4)
        resp_too_many = client.get("/api/squad/scan?queries=demo:a,demo:b,demo:c,demo:d,demo:e")
        assert resp_too_many.status_code == 400


def test_import_text_endpoint():
    """Test Category E: Plaintext library title import (/api/import/text)."""
    with TestClient(app) as client:
        payload = {
            "titles": [
                "Apex Legends",
                "Destiny 2",
                "Cyberpunk 2077",
                "Elden Ring"
            ]
        }
        resp = client.post("/api/import/text", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_games"] == 4
        assert "Imported" in data["personaname"]
        # Check matched games
        names = [g["name"] for g in data["games"]]
        assert "Apex Legends" in names
        assert "Destiny 2" in names


def test_import_heroic_endpoint():
    """Test Category E: Heroic Games Launcher JSON import (/api/import/heroic)."""
    with TestClient(app) as client:
        payload = {
            "installed": [
                {
                    "appName": "Cyberpunk2077",
                    "title": "Cyberpunk 2077",
                    "runner": "wine",
                    "is_installed": True
                },
                {
                    "appName": "Fortnite",
                    "title": "Fortnite",
                    "runner": "wine",
                    "is_installed": True
                }
            ]
        }
        resp = client.post("/api/import/heroic", json=payload)
        assert resp.status_code == 200
        data = resp.json()
        assert data["total_games"] == 2
        assert "Heroic" in data["personaname"]


def test_engines_endpoints_and_technical_db():
    """Test Category F: Anti-Cheat Engine Knowledge Base (/api/engines & /engines)."""
    # Unit check
    all_engines = get_all_engines_stats()
    assert len(all_engines) >= 10
    names = [e.name for e in all_engines]
    assert "Easy Anti-Cheat" in names
    assert "BattlEye" in names
    assert "Riot Vanguard" in names

    with TestClient(app) as client:
        # API endpoint
        resp = client.get("/api/engines")
        assert resp.status_code == 200
        data = resp.json()
        assert isinstance(data, list)
        assert len(data) >= 10

        # HTML page
        resp_html = client.get("/engines")
        assert resp_html.status_code == 200
        assert "Anti-Cheat Engine Knowledge Base" in resp_html.text
        assert "Easy Anti-Cheat" in resp_html.text
        assert "BattlEye" in resp_html.text
        assert "Vanguard" in resp_html.text


def test_social_badge_svg_endpoint():
    """Test Category G: Social Compatibility SVG Badge (/api/badge/{steamid}.svg)."""
    with TestClient(app) as client:
        resp = client.get("/api/badge/demo.svg")
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("image/svg+xml")
        svg_content = resp.text
        assert "<svg" in svg_content
        assert "cheatsheet" in svg_content
        assert "linux ready" in svg_content


def test_heroic_import_variations_and_empty():
    """Test Heroic Launcher schema variations: 'games' key, dict of games, and empty sets."""
    with TestClient(app) as client:
        # Format 1: 'games' key with camelCase/alphanumeric appName (Destiny2 -> Destiny 2 in AWACY)
        resp1 = client.post("/api/import/heroic", json={"games": [{"appName": "Destiny2"}, {"appName": "Cyberpunk2077"}]})
        assert resp1.status_code == 200
        data1 = resp1.json()
        assert data1["total_games"] == 2
        # Destiny 2 is tracked in AWACY and has steam appid 1085660
        assert data1["games"][0]["appid"] == 1085660
        assert "Destiny" in data1["games"][0]["name"]
        # Cyberpunk 2077 has split name but is unlisted in AWACY (negative appid fallback)
        assert "Cyberpunk 2077" in data1["games"][1]["name"]
        assert data1["games"][1]["appid"] == -2

        # Format 2: Dict of games keyed by ID
        resp2 = client.post("/api/import/heroic", json={
            "app1": {"title": "Elden Ring"},
            "app2": {"title": "Apex Legends"}
        })
        assert resp2.status_code == 200
        data2 = resp2.json()
        assert data2["total_games"] == 2

        # Format 3: Empty dictionary
        resp3 = client.post("/api/import/heroic", json={})
        assert resp3.status_code == 200
        assert resp3.json()["total_games"] == 0


def test_squad_scan_deduplication():
    """Test squad scan deduplication for identical or overlapping squad entries."""
    with TestClient(app) as client:
        # Same query repeated twice
        resp = client.get("/api/squad/scan?queries=demo:competitive,demo:competitive")
        assert resp.status_code == 400
        assert "At least 2 distinct" in resp.json()["detail"]["message"]

        # 3 queries where two are identical -> resolves to 2 distinct players
        resp3 = client.get("/api/squad/scan?queries=demo:competitive,demo:steamdeck,demo:competitive")
        assert resp3.status_code == 200
        data = resp3.json()
        assert len(data["players"]) == 2


def test_demo_steamid_direct_lookup():
    """Test direct scan using demo SteamID64 values."""
    with TestClient(app) as client:
        resp = client.get("/api/scan?query=76561198000000001")
        assert resp.status_code == 200
        assert resp.json()["steamid"] == "76561198000000001"
        assert resp.json()["is_demo"] is True

        resp_wish = client.get("/api/scan?query=76561198000000003&mode=wishlist")
        assert resp_wish.status_code == 200
        assert resp_wish.json()["scan_mode"] == "wishlist"
        assert resp_wish.json()["is_demo"] is True


@pytest.mark.asyncio
async def test_wishlist_empty_vs_private():
    """Verify empty public wishlist is not incorrectly classified as private."""
    import httpx
    from app.steam import get_wishlist_games

    # Public but empty items list
    empty_transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"response": {"items": []}}))
    async with httpx.AsyncClient(transport=empty_transport) as client:
        games, is_priv = await get_wishlist_games(client, "76561198000000001", "")
        assert games == []
        assert is_priv is False

    # Private wishlist (missing items key)
    priv_transport = httpx.MockTransport(lambda req: httpx.Response(200, json={"response": {}}))
    async with httpx.AsyncClient(transport=priv_transport) as client:
        games, is_priv = await get_wishlist_games(client, "76561198000000001", "")
        assert games == []
        assert is_priv is True



