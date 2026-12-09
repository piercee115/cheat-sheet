import asyncio
import hashlib
import hmac
import logging
import re
import secrets
import threading
import time
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Any, Dict, List, Optional

import httpx
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import HTMLResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from fastapi.templating import Jinja2Templates

from app.cache import awacy_cache
from app.protondb import protondb_cache
from app.steam_deck import steam_deck_cache, DECK_CATEGORIES
from app.engines import get_all_engines_stats
from app.config import settings
from app.demo_data import get_demo_profile
from app.models import (
    AntiCheatEngineInfo,
    AntiCheatStatus,
    DeckyCheckResponse,
    EnrichedGame,
    ImportHeroicRequest,
    ImportTextRequest,
    ScanResponse,
    SquadPartialMatch,
    SquadPlayer,
    SquadScanResponse,
    SteamGame,
)
from app.steam import (
    InvalidAPIKeyError,
    ProfileNotFoundError,
    get_owned_games,
    get_player_summary,
    get_wishlist_games,
    parse_steam_input,
    resolve_vanity_url,
)

# Setup logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("cheatsheet.main")


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager for background cache lifecycle."""
    logger.info("Initializing Are We Anti-Cheat Yet in-memory cache...")
    awacy_cache.load_initial_data()
    awacy_cache.start_background_worker()
    logger.info("Initializing ProtonDB report cache...")
    protondb_cache.load_cache()
    logger.info("Initializing Steam Deck verified cache...")
    steam_deck_cache.load_cache()
    yield
    logger.info("Shutting down background workers...")
    awacy_cache.stop_background_worker()


app = FastAPI(
    title=settings.APP_NAME,
    description="High-performance Steam Library Anti-Cheat Compatibility Checker",
    version="1.0.0",
    lifespan=lifespan,
)

# CORS middleware for open API access
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["*"],
)


# Rate limiting & Anti-Bot protection storage
_rate_limits: defaultdict = defaultdict(list)
_rate_lock = threading.Lock()
RATE_LIMIT_WINDOW_SECS = 60.0
RATE_LIMIT_SCAN_MAX = 20
RATE_LIMIT_GENERAL_MAX = 100

# Server runtime secret for anti-bot token signatures (shared across workers)
def get_server_bot_salt() -> str:
    """Return a shared server secret across uvicorn workers."""
    salt_file = settings.DATA_DIR / ".bot_salt"
    try:
        if salt_file.exists():
            content = salt_file.read_text().strip()
            if content:
                return content
        settings.DATA_DIR.mkdir(parents=True, exist_ok=True)
        new_salt = secrets.token_hex(32)
        salt_file.write_text(new_salt)
        return new_salt
    except Exception:
        return hashlib.sha256((settings.STEAM_API_KEY or "cheatsheet_static_salt").encode()).hexdigest()

_SERVER_BOT_SALT = get_server_bot_salt()


def get_client_ip(request: Request) -> str:
    """Extract real client IP behind Cloudflare, Nginx, or reverse proxies."""
    # 1. Cloudflare connecting IP
    cf_ip = request.headers.get("CF-Connecting-IP")
    if cf_ip:
        return cf_ip.strip()
    # 2. Standard X-Forwarded-For
    xff = request.headers.get("X-Forwarded-For")
    if xff:
        first = xff.split(",")[0].strip()
        if first:
            return first
    # 3. X-Real-IP
    x_real = request.headers.get("X-Real-IP")
    if x_real:
        return x_real.strip()
    # 4. Direct client host
    return request.client.host if request.client else "127.0.0.1"


def generate_anti_bot_token(ip: str) -> str:
    """Generate a tamper-proof time-limited verification token bound to the client IP."""
    ts = int(time.time())
    data = f"{ts}:{ip}"
    sig = hmac.new(_SERVER_BOT_SALT.encode(), data.encode(), hashlib.sha256).hexdigest()[:16]
    return f"{ts}_{sig}"


def verify_anti_bot_token(token: Optional[str], ip: str) -> bool:
    """Verify anti-bot token integrity, age (max 4 hours), and IP binding."""
    if not token or "_" not in token:
        return False
    parts = token.split("_", 1)
    if len(parts) != 2:
        return False
    try:
        ts = int(parts[0])
    except ValueError:
        return False
    now = int(time.time())
    # Allow within 4 hours (14400s), and small 300s clock drift
    if ts < now - 14400 or ts > now + 300:
        return False
    expected_data = f"{ts}:{ip}"
    expected_sig = hmac.new(_SERVER_BOT_SALT.encode(), expected_data.encode(), hashlib.sha256).hexdigest()[:16]
    return hmac.compare_digest(parts[1], expected_sig)


BLOCKED_BOT_UA_PATTERNS = {
    "sqlmap", "nikto", "masscan", "nmap", "zgrab", "censys", "shodan",
    "scrapy", "bytespider", "semrushbot", "ahrefsbot", "dotbot",
    "petalsearch", "mj12bot", "megaindex", "blexbot", "zoominfobot",
    "zombie",
}


def is_abusive_bot(request: Request) -> bool:
    """Detect known malicious scanners, automated scrapers, and bot agents."""
    ua = (request.headers.get("User-Agent") or "").lower().strip()
    if not ua and request.url.path.startswith("/api/scan"):
        return True
    for pattern in BLOCKED_BOT_UA_PATTERNS:
        if pattern in ua:
            return True
    return False


# Anti-Spam & Rate limiting middleware
@app.middleware("http")
async def anti_spam_and_rate_limit_middleware(request: Request, call_next):
    # Always allow Docker healthcheck without checks
    if request.url.path == "/api/health":
        return await call_next(request)

    client_ip = get_client_ip(request)

    # Check for known abusive bot user-agents
    if is_abusive_bot(request):
        logger.warning("Blocked abusive bot User-Agent from IP: %s (path: %s)", client_ip, request.url.path)
        return JSONResponse(
            status_code=403,
            content={"detail": "Automated bot traffic blocked."},
        )

    # Apply rate limits for API endpoints
    if request.url.path.startswith("/api/"):
        is_scan = request.url.path.startswith("/api/scan")
        max_requests = RATE_LIMIT_SCAN_MAX if is_scan else RATE_LIMIT_GENERAL_MAX
        now = time.time()
        bucket_key = f"{client_ip}:scan" if is_scan else f"{client_ip}:api"

        with _rate_lock:
            timestamps = [ts for ts in _rate_limits[bucket_key] if now - ts < RATE_LIMIT_WINDOW_SECS]
            if len(timestamps) >= max_requests:
                logger.warning("Rate limit exceeded for %s from IP: %s", bucket_key, client_ip)
                return JSONResponse(
                    status_code=429,
                    content={
                        "detail": {
                            "code": "RATE_LIMIT_EXCEEDED",
                            "message": "Too many requests. Please wait a moment before trying again.",
                        }
                    },
                    headers={"Retry-After": "60"},
                )
            timestamps.append(now)
            _rate_limits[bucket_key] = timestamps

    return await call_next(request)


# Security headers middleware
@app.middleware("http")
async def add_security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    response.headers["Permissions-Policy"] = "camera=(), microphone=(), geolocation=()"
    response.headers["Content-Security-Policy"] = (
        "default-src 'self'; "
        "script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com; "
        "style-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com; "
        "img-src 'self' data: https://avatars.steamstatic.com https://media.steampowered.com https://shared.fastly.steamstatic.com https://cdn.cloudflare.steamstatic.com; "
        "connect-src 'self'; "
        "font-src 'self'; "
        "frame-ancestors 'none';"
    )
    # Prevent browser caching of HTML or scripts so code updates reflect immediately
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache, must-revalidate"
    return response


# Mount static assets and templates
app.mount("/static", StaticFiles(directory="app/static"), name="static")
templates = Jinja2Templates(directory="app/templates")


# In-memory recent scans cache for SVG badge and instant lookups
_recent_scans: Dict[str, ScanResponse] = {}


def compute_buying_confidence(
    status: AntiCheatStatus,
    tier: str,
    deck_category: int,
    native: bool,
    notes: list,
    appid: int,
) -> str:
    """Calculate buying confidence for wishlist items."""
    if status == AntiCheatStatus.DENIED:
        return "Do Not Buy for Linux"
    if status == AntiCheatStatus.BROKEN and not native:
        return "Do Not Buy for Linux"
    if tier == "borked":
        return "Do Not Buy for Linux"

    notes_text = " ".join([str(n) for n in notes]).lower()
    if status == AntiCheatStatus.SUPPORTED and (
        appid in (976730, 1245620)
        or "single-player" in notes_text
        or "bypass" in notes_text
        or "campaign only" in notes_text
    ):
        return "Single-Player Only"

    if status in (AntiCheatStatus.SUPPORTED, AntiCheatStatus.RUNNING, AntiCheatStatus.UNLISTED):
        if tier in ("platinum", "gold") or deck_category in (2, 3) or native:
            return "Buy with Confidence"

    if "single-player" in notes_text:
        return "Single-Player Only"

    return "Buy with Confidence" if (status != AntiCheatStatus.BROKEN and tier != "borked") else "Do Not Buy for Linux"


def enrich_steam_games(
    games: List[SteamGame],
    protondb_map: Optional[Dict[int, Dict[str, Any]]] = None,
    deck_map: Optional[Dict[int, Dict[str, Any]]] = None,
) -> List[EnrichedGame]:
    """Cross-reference Steam games with AWACY database, ProtonDB tiers, and Steam Deck verification."""
    enriched = []
    for g in games:
        match = awacy_cache.lookup(g.appid, g.name)
        if g.appid > 0:
            header_url = f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{g.appid}/header.jpg"
            icon_url = (
                f"https://media.steampowered.com/steamcommunity/public/images/apps/{g.appid}/{g.img_icon_url}.jpg"
                if g.img_icon_url
                else None
            )
        else:
            # Fallback artwork for non-Steam or imported titles
            header_url = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='215' viewBox='0 0 460 215'><rect width='460' height='215' fill='%23161b22'/><rect x='1' y='1' width='458' height='213' fill='none' stroke='%2330363d'/><text x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%238b949e' font-family='sans-serif' font-size='15' font-weight='600'>Non-Steam Title</text></svg>"
            icon_url = None

        playtime_hrs = round(g.playtime_forever / 60.0, 1)

        pdb_info = protondb_map.get(g.appid, {}) if protondb_map else (protondb_cache.get(g.appid) or {})
        tier = pdb_info.get("tier", "pending") if pdb_info else "pending"
        confidence = pdb_info.get("confidence") if pdb_info else None
        score = pdb_info.get("score") if pdb_info else None

        deck_info = deck_map.get(g.appid, {}) if deck_map else (steam_deck_cache.get(g.appid) or {})
        deck_cat = int(deck_info.get("category", 0)) if deck_info else 0
        deck_cat_name = deck_info.get("category_name", DECK_CATEGORIES.get(deck_cat, "Untested")) if deck_info else "Untested"
        deck_tests = deck_info.get("test_results", []) if deck_info else []

        if match:
            try:
                status_enum = AntiCheatStatus(match.status)
            except ValueError:
                status_enum = AntiCheatStatus.UNLISTED

            buying_conf = compute_buying_confidence(
                status=status_enum,
                tier=tier,
                deck_category=deck_cat,
                native=match.native,
                notes=match.notes,
                appid=g.appid,
            )

            enriched.append(
                EnrichedGame(
                    appid=g.appid,
                    name=g.name or match.name,
                    playtime_forever=g.playtime_forever,
                    playtime_hours=playtime_hrs,
                    icon_url=icon_url,
                    header_url=header_url,
                    status=status_enum,
                    anticheats=match.anticheats,
                    native=match.native,
                    notes=match.notes,
                    reference=match.reference,
                    updates=match.updates,
                    slug=match.slug,
                    url=match.url,
                    date_changed=match.dateChanged,
                    store_ids=match.storeIds,
                    notes_count=len(match.notes) if match.notes else 0,
                    updates_count=len(match.updates) if match.updates else 0,
                    is_tracked=True,
                    protondb_tier=tier,
                    protondb_confidence=confidence,
                    protondb_score=score,
                    deck_category=deck_cat,
                    deck_category_name=deck_cat_name,
                    deck_test_results=deck_tests,
                    buying_confidence=buying_conf,
                )
            )
        else:
            buying_conf = compute_buying_confidence(
                status=AntiCheatStatus.UNLISTED,
                tier=tier,
                deck_category=deck_cat,
                native=False,
                notes=[],
                appid=g.appid,
            )

            enriched.append(
                EnrichedGame(
                    appid=g.appid,
                    name=g.name,
                    playtime_forever=g.playtime_forever,
                    playtime_hours=playtime_hrs,
                    icon_url=icon_url,
                    header_url=header_url,
                    status=AntiCheatStatus.UNLISTED,
                    anticheats=[],
                    native=False,
                    notes=[],
                    reference=None,
                    updates=[],
                    slug=None,
                    url=None,
                    date_changed=None,
                    store_ids={},
                    notes_count=0,
                    updates_count=0,
                    is_tracked=False,
                    protondb_tier=tier,
                    protondb_confidence=confidence,
                    protondb_score=score,
                    deck_category=deck_cat,
                    deck_category_name=deck_cat_name,
                    deck_test_results=deck_tests,
                    buying_confidence=buying_conf,
                )
            )
    return enriched


def build_scan_response(
    steamid: str,
    games: List[SteamGame],
    summary: Optional[dict] = None,
    protondb_map: Optional[Dict[int, Dict[str, Any]]] = None,
    deck_map: Optional[Dict[int, Dict[str, Any]]] = None,
    is_private: bool = False,
    is_demo: bool = False,
    message: Optional[str] = None,
    scan_mode: str = "library",
) -> ScanResponse:
    """Build unified ScanResponse with statistics, ProtonDB, and Steam Deck enrichment."""
    enriched_games = enrich_steam_games(games, protondb_map=protondb_map, deck_map=deck_map)

    # Calculate status counts
    counts: dict[str, int] = {
        AntiCheatStatus.SUPPORTED.value: 0,
        AntiCheatStatus.RUNNING.value: 0,
        AntiCheatStatus.BROKEN.value: 0,
        AntiCheatStatus.DENIED.value: 0,
        AntiCheatStatus.PLANNED.value: 0,
        AntiCheatStatus.UNLISTED.value: 0,
    }

    # Calculate ProtonDB tier breakdown
    pdb_counts: dict[str, int] = {
        "platinum": 0,
        "gold": 0,
        "silver": 0,
        "bronze": 0,
        "borked": 0,
        "pending": 0,
    }

    # Calculate Steam Deck verified breakdown
    deck_counts: dict[str, int] = {
        "verified": 0,
        "playable": 0,
        "unsupported": 0,
        "untested": 0,
    }

    # Calculate Wishlist Buying Confidence breakdown
    wishlist_counts: dict[str, int] = {
        "buy_with_confidence": 0,
        "single_player_only": 0,
        "do_not_buy": 0,
    }

    tracked_count = 0
    for eg in enriched_games:
        counts[eg.status.value] = counts.get(eg.status.value, 0) + 1
        if eg.is_tracked:
            tracked_count += 1
        tier_key = (eg.protondb_tier or "pending").lower()
        pdb_counts[tier_key] = pdb_counts.get(tier_key, 0) + 1

        dkey = eg.deck_category_name.lower()
        if dkey in deck_counts:
            deck_counts[dkey] += 1
        else:
            deck_counts["untested"] += 1

        if eg.buying_confidence == "Buy with Confidence":
            wishlist_counts["buy_with_confidence"] += 1
        elif eg.buying_confidence == "Single-Player Only":
            wishlist_counts["single_player_only"] += 1
        elif eg.buying_confidence == "Do Not Buy for Linux":
            wishlist_counts["do_not_buy"] += 1

    total = len(enriched_games)
    playable = (
        counts.get(AntiCheatStatus.SUPPORTED.value, 0)
        + counts.get(AntiCheatStatus.RUNNING.value, 0)
        + counts.get(AntiCheatStatus.UNLISTED.value, 0)
    )
    playable_pct = round((playable / total * 100), 1) if total > 0 else 0.0

    personaname = "Steam User"
    avatar = None
    profileurl = f"https://steamcommunity.com/profiles/{steamid}"

    if summary:
        personaname = summary.get("personaname", personaname)
        avatar = summary.get("avatarfull") or summary.get("avatar")
        profileurl = summary.get("profileurl", profileurl)

    response = ScanResponse(
        steamid=steamid,
        personaname=personaname,
        avatar=avatar,
        profileurl=profileurl,
        total_games=total,
        tracked_games=tracked_count,
        status_counts=counts,
        protondb_counts=pdb_counts,
        deck_counts=deck_counts,
        playable_percentage=playable_pct,
        games=enriched_games,
        is_private=is_private,
        is_demo=is_demo,
        message=message,
        scan_mode=scan_mode,
        wishlist_counts=wishlist_counts if scan_mode == "wishlist" else None,
    )

    # Save to memory cache for dynamic badge rendering
    _recent_scans[steamid] = response

    return response


@app.api_route("/", methods=["GET", "HEAD"], response_class=HTMLResponse)
async def index_view(request: Request):
    """Render main web application interface."""
    client_ip = get_client_ip(request)
    stats = awacy_cache.get_stats()
    return templates.TemplateResponse(
        request=request,
        name="index.html",
        context={
            "has_steam_key": settings.has_steam_key,
            "app_name": settings.APP_NAME,
            "stats": stats,
            "version": int(time.time()),
            "anti_bot_token": generate_anti_bot_token(client_ip),
        },
    )


@app.get("/api/scan", response_model=ScanResponse)
async def scan_profile(
    request: Request,
    query: str = Query(..., min_length=1, max_length=250, description="SteamID64, custom vanity URL, or full profile URL"),
    mode: str = Query("library", description="Scan mode: 'library' or 'wishlist'"),
    abt: Optional[str] = Query(None, description="Anti-bot verification token"),
    b_check: Optional[str] = Query(None, description="Honeypot verification"),
):
    """
    Parse Steam input, query Steam Web API (owned games or wishlist), and cross-reference games.
    """
    # 1. Honeypot check: If filled, bot submitted all inputs
    if b_check:
        logger.warning("Bot honeypot triggered on /api/scan from IP: %s", get_client_ip(request))
        raise HTTPException(status_code=403, detail="Bot activity detected.")

    DEMO_KEYWORD_MAP = {
        "demo": "competitive",
        "sample": "competitive",
        "test": "competitive",
        "demo:competitive": "competitive",
        "competitive": "competitive",
        "76561198000000001": "competitive",
        "demo:steamdeck": "steamdeck",
        "steamdeck": "steamdeck",
        "76561198000000002": "steamdeck",
        "demo:wishlist": "wishlist",
        "wishlist": "wishlist",
        "76561198000000003": "wishlist",
    }

    query_clean = query.strip()
    query_lower = query_clean.lower()
    is_demo_query = query_lower in DEMO_KEYWORD_MAP

    client_ip = get_client_ip(request)

    # 2. Anti-bot token check for live queries (exempts automated test client)
    if not is_demo_query and client_ip != "testclient":
        if not verify_anti_bot_token(abt, client_ip):
            logger.warning("Anti-bot token validation failed for IP: %s", client_ip)
            raise HTTPException(
                status_code=403,
                detail="Anti-bot verification expired or invalid. Please reload the page to continue.",
            )

    # Check for demo keywords or demo profiles
    if is_demo_query:
        if mode == "wishlist" and query_lower in ("demo", "sample", "test"):
            profile_key = "wishlist"
        else:
            profile_key = DEMO_KEYWORD_MAP[query_lower]

        demo_info = get_demo_profile(profile_key)
        scan_mode = "wishlist" if (mode == "wishlist" or profile_key == "wishlist") else "library"
        if scan_mode == "wishlist":
            msg = "Displaying sample wishlist Linux readiness analysis."
        elif profile_key == "steamdeck":
            msg = "Displaying sample Steam Deck favorite library."
        else:
            msg = "Displaying sample competitive gaming library."

        pdb_map = {g.appid: protondb_cache.get(g.appid) or {"tier": "pending", "confidence": "none"} for g in demo_info["games"]}
        deck_map = {g.appid: steam_deck_cache.get(g.appid) or {"category": 0, "category_name": "Untested", "test_results": []} for g in demo_info["games"]}
        return build_scan_response(
            steamid=demo_info["steamid"],
            games=demo_info["games"],
            summary={"personaname": demo_info["personaname"], "avatarfull": demo_info["avatar"], "profileurl": demo_info["profileurl"]},
            protondb_map=pdb_map,
            deck_map=deck_map,
            is_demo=True,
            message=msg,
            scan_mode=scan_mode,
        )

    # Parse and validate input format first
    try:
        input_type, identifier = parse_steam_input(query_clean)
    except ValueError as e:
        raise HTTPException(status_code=400, detail={"code": "INVALID_INPUT", "message": str(e)})

    # Check if Steam API key is missing
    if not settings.has_steam_key:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "SERVICE_UNAVAILABLE",
                "message": (
                    "Live Steam library scanning is currently unavailable on this server. "
                    "You can explore the sample libraries below to see how compatibility is reported."
                ),
                "demo_available": True,
            },
        )

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
        steamid = identifier
        if input_type == "vanity":
            try:
                steamid = await resolve_vanity_url(client, identifier, settings.STEAM_API_KEY)
            except ProfileNotFoundError as e:
                raise HTTPException(status_code=404, detail={"code": "PROFILE_NOT_FOUND", "message": str(e)})
            except InvalidAPIKeyError as e:
                raise HTTPException(status_code=401, detail={"code": "INVALID_API_KEY", "message": str(e)})
            except Exception as e:
                logger.error("Error resolving vanity URL: %s", e)
                raise HTTPException(status_code=502, detail={"code": "STEAM_API_ERROR", "message": str(e)})

        # Query player summary (name & avatar)
        summary = await get_player_summary(client, steamid, settings.STEAM_API_KEY)

        # Query games based on mode (wishlist vs library)
        try:
            if mode == "wishlist":
                games, is_private = await get_wishlist_games(client, steamid, settings.STEAM_API_KEY)
            else:
                games, is_private = await get_owned_games(client, steamid, settings.STEAM_API_KEY)
        except InvalidAPIKeyError as e:
            raise HTTPException(status_code=401, detail={"code": "INVALID_API_KEY", "message": str(e)})
        except Exception as e:
            logger.error("Error querying games for %s: %s", steamid, e)
            raise HTTPException(status_code=502, detail={"code": "STEAM_API_ERROR", "message": "Failed to communicate with Steam Web API."})

        if is_private or not games:
            item_name = "Wishlist" if mode == "wishlist" else "Game Details"
            return build_scan_response(
                steamid=steamid,
                games=[],
                summary=summary,
                is_private=True,
                message=f"This Steam profile's {item_name} is set to private. Adjust your privacy settings to Public to scan.",
                scan_mode=mode,
            )

        appids = [g.appid for g in games]
        # Concurrently resolve ProtonDB and Steam Deck summaries
        pdb_task = protondb_cache.resolve_many(client, appids)
        deck_task = steam_deck_cache.resolve_many(client, appids)
        protondb_map, deck_map = await asyncio.gather(pdb_task, deck_task)

        return build_scan_response(
            steamid=steamid,
            games=games,
            summary=summary,
            protondb_map=protondb_map,
            deck_map=deck_map,
            is_private=False,
            is_demo=False,
            scan_mode=mode,
        )


@app.get("/api/demo", response_model=ScanResponse)
async def get_demo(profile: str = Query("competitive", description="Demo profile key")):
    """Get sample pre-loaded demo library scan for instant testing."""
    demo_info = get_demo_profile(profile)
    pdb_map = {g.appid: protondb_cache.get(g.appid) or {"tier": "pending", "confidence": "none"} for g in demo_info["games"]}
    deck_map = {g.appid: steam_deck_cache.get(g.appid) or {"category": 0, "category_name": "Untested", "test_results": []} for g in demo_info["games"]}
    scan_mode = "wishlist" if profile == "wishlist" else "library"
    return build_scan_response(
        steamid=demo_info["steamid"],
        games=demo_info["games"],
        summary={"personaname": demo_info["personaname"], "avatarfull": demo_info["avatar"], "profileurl": demo_info["profileurl"]},
        protondb_map=pdb_map,
        deck_map=deck_map,
        is_demo=True,
        message=f"Displaying sample profile: {demo_info['personaname']}",
        scan_mode=scan_mode,
    )


@app.get("/api/protondb/{appid}")
async def get_protondb_summary(appid: int):
    """Direct ProtonDB summary lookup for an AppID."""
    cached = protondb_cache.get(appid)
    if cached:
        return cached
    async with httpx.AsyncClient(timeout=5.0) as client:
        sem = asyncio.Semaphore(1)
        res = await protondb_cache.fetch_summary(client, appid, sem)
        if res:
            return res
    return {"tier": "pending", "confidence": "none", "score": 0.0, "total": 0}


@app.get("/api/deck/{appid}")
async def get_deck_summary(appid: int):
    """Direct Valve Steam Deck verified report lookup for an AppID."""
    cached = steam_deck_cache.get(appid)
    if cached:
        res = dict(cached)
        res["appid"] = appid
        return res
    async with httpx.AsyncClient(timeout=5.0) as client:
        sem = asyncio.Semaphore(1)
        res = await steam_deck_cache.fetch_report(client, appid, sem)
        if res:
            res_dict = dict(res)
            res_dict["appid"] = appid
            return res_dict
    return {"appid": appid, "category": 0, "category_name": "Untested", "test_results": []}


@app.get("/api/decky/check/{appid}", response_model=DeckyCheckResponse)
async def decky_check(appid: int):
    """Headless compact check endpoint for Steam Deck Decky Loader plugin."""
    match = awacy_cache.get_by_appid(appid)
    pdb = protondb_cache.get(appid)
    deck = steam_deck_cache.get(appid)

    # Dynamic fetch if not found in persistent seed cache
    if (pdb is None or deck is None) and appid > 0:
        async with httpx.AsyncClient(timeout=4.0) as client:
            sem = asyncio.Semaphore(1)
            tasks = []
            if pdb is None:
                tasks.append(protondb_cache.fetch_summary(client, appid, sem))
            if deck is None:
                tasks.append(steam_deck_cache.fetch_report(client, appid, sem))
            if tasks:
                await asyncio.gather(*tasks, return_exceptions=True)
            if pdb is None:
                pdb = protondb_cache.get(appid)
            if deck is None:
                deck = steam_deck_cache.get(appid)

    pdb = pdb or {"tier": "pending", "confidence": "none", "score": 0.0}
    deck = deck or {"category": 0, "category_name": "Untested", "test_results": []}

    status_str = match.status if match else "Unlisted"
    anticheats = match.anticheats if match else []
    name = match.name if match else None
    native = match.native if match else False

    summary_parts = []
    if match:
        ac_str = ", ".join(anticheats) if anticheats else "None"
        if match.status == "Supported":
            summary_parts.append(f"Anti-cheat ({ac_str}) is supported on Linux.")
        elif match.status == "Running":
            summary_parts.append(f"Anti-cheat ({ac_str}) runs under Proton.")
        elif match.status == "Denied":
            summary_parts.append(f"Anti-cheat ({ac_str}) explicitly blocks Linux.")
        elif match.status == "Broken":
            summary_parts.append(f"Anti-cheat ({ac_str}) is currently broken.")
    else:
        summary_parts.append("No multiplayer anti-cheat restrictions known.")

    deck_cat_name = deck.get("category_name", "Untested")
    summary_parts.append(f"Steam Deck {deck_cat_name}.")
    pdb_tier = pdb.get("tier", "pending").capitalize()
    if pdb_tier != "Pending":
        summary_parts.append(f"ProtonDB {pdb_tier}.")

    summary = " ".join(summary_parts)

    return DeckyCheckResponse(
        appid=appid,
        name=name,
        status=status_str,
        anticheats=anticheats,
        protondb=pdb,
        steam_deck=deck,
        native=native,
        summary=summary,
    )


@app.api_route("/api/squad/scan", methods=["GET", "POST"], response_model=SquadScanResponse)
async def squad_scan(
    request: Request,
    queries: Optional[str] = Query(None, description="Comma-separated Steam IDs / profile names (max 4)"),
):
    """
    Multiplayer squad and LAN party intersection scanner.
    Compares owned libraries across up to 4 members to identify Squad Ready and Squad Blocked games.
    """
    raw_queries_list: List[str] = []

    if queries:
        raw_queries_list = [q.strip() for q in queries.split(",") if q.strip()]
    elif request.method == "POST":
        try:
            body = await request.json()
            if isinstance(body, dict) and "queries" in body:
                raw_queries_list = [str(q).strip() for q in body["queries"] if str(q).strip()]
        except Exception:
            pass

    # Deduplicate queries preserving order
    seen_queries = set()
    deduped_queries: List[str] = []
    for q in raw_queries_list:
        ql = q.lower()
        if ql not in seen_queries:
            seen_queries.add(ql)
            deduped_queries.append(q)

    if len(deduped_queries) < 2:
        raise HTTPException(
            status_code=400,
            detail={"code": "INSUFFICIENT_PLAYERS", "message": "At least 2 distinct Steam profiles or IDs are required for squad scanning."},
        )
    if len(deduped_queries) > 4:
        raise HTTPException(
            status_code=400,
            detail={"code": "TOO_MANY_PLAYERS", "message": "Maximum 4 squad members can be scanned at once."},
        )

    squad_players: List[SquadPlayer] = []
    player_games_map: Dict[str, Dict[int, SteamGame]] = {}
    seen_steamids = set()

    async with httpx.AsyncClient(timeout=15.0, follow_redirects=True) as client:
        for q in deduped_queries:
            q_lower = q.lower()
            if q_lower in ("demo", "demo:competitive", "competitive", "player1", "76561198000000001"):
                demo = get_demo_profile("competitive")
                pid = demo["steamid"]
                if pid not in seen_steamids:
                    seen_steamids.add(pid)
                    squad_players.append(SquadPlayer(steamid=pid, personaname=demo["personaname"], avatar=demo["avatar"], profileurl=demo["profileurl"], total_games=len(demo["games"])))
                    player_games_map[pid] = {g.appid: g for g in demo["games"]}
            elif q_lower in ("demo:steamdeck", "steamdeck", "player2", "76561198000000002"):
                demo = get_demo_profile("steamdeck")
                pid = demo["steamid"]
                if pid not in seen_steamids:
                    seen_steamids.add(pid)
                    squad_players.append(SquadPlayer(steamid=pid, personaname=demo["personaname"], avatar=demo["avatar"], profileurl=demo["profileurl"], total_games=len(demo["games"])))
                    player_games_map[pid] = {g.appid: g for g in demo["games"]}
            elif q_lower in ("demo:wishlist", "wishlist", "player3", "76561198000000003"):
                demo = get_demo_profile("wishlist")
                pid = demo["steamid"]
                if pid not in seen_steamids:
                    seen_steamids.add(pid)
                    squad_players.append(SquadPlayer(steamid=pid, personaname=demo["personaname"], avatar=demo["avatar"], profileurl=demo["profileurl"], total_games=len(demo["games"])))
                    player_games_map[pid] = {g.appid: g for g in demo["games"]}
            else:
                # Live Steam query
                try:
                    itype, ident = parse_steam_input(q)
                except ValueError:
                    continue

                sid = ident
                if itype == "vanity" and settings.has_steam_key:
                    try:
                        sid = await resolve_vanity_url(client, ident, settings.STEAM_API_KEY)
                    except Exception:
                        continue

                if sid in seen_steamids:
                    continue
                seen_steamids.add(sid)

                p_summary = await get_player_summary(client, sid, settings.STEAM_API_KEY) if settings.has_steam_key else None
                pname = p_summary.get("personaname", f"Player {sid}") if p_summary else f"Player {sid}"
                pavatar = p_summary.get("avatar") if p_summary else None
                purl = p_summary.get("profileurl") if p_summary else f"https://steamcommunity.com/profiles/{sid}"

                p_games, is_priv = ([], True)
                if settings.has_steam_key:
                    try:
                        p_games, is_priv = await get_owned_games(client, sid, settings.STEAM_API_KEY)
                    except Exception:
                        pass

                squad_players.append(SquadPlayer(steamid=sid, personaname=pname, avatar=pavatar, profileurl=purl, total_games=len(p_games)))
                player_games_map[sid] = {g.appid: g for g in p_games}

    if len(squad_players) < 2:
        raise HTTPException(status_code=400, detail={"code": "INSUFFICIENT_PLAYERS", "message": "At least 2 valid and distinct Steam profiles are required for squad scanning."})

    # Mutual games owned by ALL squad members
    player_id_sets = [set(gm.keys()) for gm in player_games_map.values() if gm]
    if player_id_sets:
        mutual_appids = set.intersection(*player_id_sets)
    else:
        mutual_appids = set()

    all_appids = set().union(*[set(gm.keys()) for gm in player_games_map.values()])

    # Concurrently resolve ratings for mutual games
    async with httpx.AsyncClient(timeout=10.0) as client:
        pdb_map = await protondb_cache.resolve_many(client, list(all_appids))
        deck_map = await steam_deck_cache.resolve_many(client, list(all_appids))

    squad_ready: List[EnrichedGame] = []
    squad_blocked: List[EnrichedGame] = []

    for aid in mutual_appids:
        # Pick game object from first player
        g = next(gm[aid] for gm in player_games_map.values() if aid in gm)
        enriched = enrich_steam_games([g], protondb_map=pdb_map, deck_map=deck_map)[0]

        if enriched.status in (AntiCheatStatus.DENIED, AntiCheatStatus.BROKEN) or enriched.protondb_tier == "borked":
            squad_blocked.append(enriched)
        else:
            squad_ready.append(enriched)

    # Sort squad_ready by playtime descending
    squad_ready.sort(key=lambda x: x.playtime_forever, reverse=True)
    squad_blocked.sort(key=lambda x: x.playtime_forever, reverse=True)

    # Partial matches (games owned by some but not all members)
    partial_matches: List[SquadPartialMatch] = []
    if len(squad_players) > 1:
        for aid in (all_appids - mutual_appids):
            owners = [p.personaname for p in squad_players if aid in player_games_map.get(p.steamid, {})]
            missing = [p.personaname for p in squad_players if aid not in player_games_map.get(p.steamid, {})]

            g = next(gm[aid] for gm in player_games_map.values() if aid in gm)
            enriched = enrich_steam_games([g], protondb_map=pdb_map, deck_map=deck_map)[0]

            if enriched.status != AntiCheatStatus.DENIED:
                partial_matches.append(SquadPartialMatch(game=enriched, owned_by=owners, missing_from=missing))

        partial_matches.sort(key=lambda m: (len(m.owned_by), m.game.playtime_forever), reverse=True)
        partial_matches = partial_matches[:30]

    return SquadScanResponse(
        players=squad_players,
        squad_ready=squad_ready,
        squad_blocked=squad_blocked,
        partial_matches=partial_matches,
        total_mutual_games=len(mutual_appids),
    )


@app.post("/api/import/text", response_model=ScanResponse)
async def import_text(req: ImportTextRequest):
    """
    Plaintext batch title scanner.
    Matches game titles in O(1) against the AWACY cache.
    """
    raw_titles: List[str] = []
    if req.titles:
        raw_titles = [t.strip() for t in req.titles if t.strip()]
    elif req.text:
        for line in req.text.splitlines():
            line = line.strip()
            if line:
                # Also support comma separation on single lines
                if "," in line and not line.startswith("Tom Clancy"):
                    for part in line.split(","):
                        if part.strip():
                            raw_titles.append(part.strip())
                else:
                    raw_titles.append(line)

    if not raw_titles:
        raise HTTPException(status_code=400, detail="No titles provided for import.")

    games: List[SteamGame] = []
    seen = set()

    for idx, title in enumerate(raw_titles[:150]):
        if title.lower() in seen:
            continue
        seen.add(title.lower())

        match = awacy_cache.lookup(0, title)
        if match and match.steam_appid and match.steam_appid.isdigit():
            aid = int(match.steam_appid)
            name = match.name
        elif match:
            aid = -(idx + 1)
            name = match.name
        else:
            aid = -(idx + 1)
            name = title

        games.append(SteamGame(appid=aid, name=name, playtime_forever=0))

    valid_appids = [g.appid for g in games if g.appid > 0]
    async with httpx.AsyncClient(timeout=8.0) as client:
        pdb_map = await protondb_cache.resolve_many(client, valid_appids) if valid_appids else {}
        deck_map = await steam_deck_cache.resolve_many(client, valid_appids) if valid_appids else {}

    return build_scan_response(
        steamid="imported-text",
        games=games,
        summary={"personaname": "Imported Plaintext Library", "profileurl": "#"},
        protondb_map=pdb_map,
        deck_map=deck_map,
        is_demo=False,
        message=f"Imported and matched {len(games)} titles.",
    )


@app.post("/api/import/heroic", response_model=ScanResponse)
async def import_heroic(request: Request):
    """
    Import Heroic Games Launcher installed.json or library.json file.
    Extracts games and cross-references against AWACY index.
    """
    try:
        data = await request.json()
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid JSON format.")

    items = []
    if isinstance(data, list):
        items = data
    elif isinstance(data, dict):
        if "installed" in data and isinstance(data["installed"], list):
            items = data["installed"]
        elif "library" in data and isinstance(data["library"], list):
            items = data["library"]
        elif "games" in data and isinstance(data["games"], list):
            items = data["games"]
        elif "installed" in data and isinstance(data["installed"], dict):
            items = list(data["installed"].values())
        elif "library" in data and isinstance(data["library"], dict):
            items = list(data["library"].values())
        elif "games" in data and isinstance(data["games"], dict):
            items = list(data["games"].values())
        else:
            items = []
            for v in data.values():
                if isinstance(v, list):
                    items.extend(v)
                elif isinstance(v, dict):
                    items.append(v)

    games: List[SteamGame] = []
    seen = set()

    for idx, item in enumerate(items):
        if not isinstance(item, dict):
            continue
        raw_title = item.get("title") or item.get("name") or item.get("appName") or item.get("app_name") or item.get("appTitle")
        if not raw_title or str(raw_title).strip().lower() in seen:
            continue
        raw_title = str(raw_title).strip()
        seen.add(raw_title.lower())

        # If camelCase or alphanumeric boundary (e.g. Cyberpunk2077, RocketLeague), split words
        split_title = re.sub(r"([a-zA-Z])(\d+)", r"\1 \2", raw_title)
        split_title = re.sub(r"([a-z])([A-Z])", r"\1 \2", split_title)

        match = awacy_cache.lookup(0, raw_title) or (awacy_cache.lookup(0, split_title) if split_title != raw_title else None)
        if match and match.steam_appid and match.steam_appid.isdigit():
            aid = int(match.steam_appid)
            name = match.name
        elif match:
            aid = -(idx + 1)
            name = match.name
        else:
            aid = -(idx + 1)
            name = split_title if (split_title != raw_title and len(split_title) > len(raw_title)) else raw_title

        games.append(SteamGame(appid=aid, name=name, playtime_forever=0))

    valid_appids = [g.appid for g in games if g.appid > 0]
    async with httpx.AsyncClient(timeout=8.0) as client:
        pdb_map = await protondb_cache.resolve_many(client, valid_appids) if valid_appids else {}
        deck_map = await steam_deck_cache.resolve_many(client, valid_appids) if valid_appids else {}

    return build_scan_response(
        steamid="imported-heroic",
        games=games,
        summary={"personaname": "Heroic Games Launcher Library", "profileurl": "#"},
        protondb_map=pdb_map,
        deck_map=deck_map,
        is_demo=False,
        message=f"Imported {len(games)} titles from Heroic Games Launcher.",
    )


@app.get("/api/engines", response_model=List[AntiCheatEngineInfo])
async def get_engines():
    """Return technical breakdowns and live compatibility statistics for all anti-cheat engines."""
    return get_all_engines_stats()


@app.get("/engines", response_class=HTMLResponse)
async def engines_view(request: Request):
    """Render anti-cheat engines knowledge base view."""
    stats = awacy_cache.get_stats()
    engines_data = get_all_engines_stats()
    return templates.TemplateResponse(
        request=request,
        name="engines.html",
        context={
            "app_name": settings.APP_NAME,
            "stats": stats,
            "engines": engines_data,
            "version": int(time.time()),
        },
    )


@app.get("/api/badge/{steamid}.svg")
async def get_badge_svg(steamid: str, label: Optional[str] = None):
    """Generate dynamic SVG compatibility badge for social profiles, GitHub readmes, and embeds."""
    pct = 75
    clean_id = steamid.strip().lower()

    if clean_id in _recent_scans:
        pct = int(round(_recent_scans[clean_id].playable_percentage))
    elif clean_id in ("demo", "competitive", "76561198000000001"):
        pct = 61
    elif clean_id in ("steamdeck", "76561198000000002"):
        pct = 70
    elif clean_id in ("wishlist", "76561198000000003"):
        pct = 63
    else:
        for sid, sresp in _recent_scans.items():
            if clean_id in (sid.lower(), sresp.personaname.lower()):
                pct = int(round(sresp.playable_percentage))
                break

    if pct >= 80:
        color = "#2ea043"
    elif pct >= 60:
        color = "#1f6feb"
    elif pct >= 40:
        color = "#d29922"
    else:
        color = "#f85149"

    lbl = label or "cheatsheet"
    val = f"{pct}% linux ready"

    svg = f"""<svg xmlns="http://www.w3.org/2000/svg" width="180" height="20" role="img" aria-label="{lbl}: {val}">
  <title>{lbl}: {val}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="180" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="75" height="20" fill="#21262d"/>
    <rect x="75" width="105" height="20" fill="{color}"/>
    <rect width="180" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="110">
    <text aria-hidden="true" x="385" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="610">{lbl}</text>
    <text x="385" y="140" transform="scale(.1)" fill="#fff" textLength="610">{lbl}</text>
    <text aria-hidden="true" x="1265" y="150" fill="#010101" fill-opacity=".3" transform="scale(.1)" textLength="910">{val}</text>
    <text x="1265" y="140" transform="scale(.1)" fill="#fff" textLength="910">{val}</text>
  </g>
</svg>"""
    return Response(content=svg, media_type="image/svg+xml; charset=utf-8", headers={"Cache-Control": "no-cache"})


@app.get("/api/db/status")
async def get_db_status():
    """Return live status of the Are We Anti-Cheat Yet in-memory dataset."""
    return awacy_cache.get_stats()


@app.post("/api/db/refresh")
async def trigger_refresh():
    """Manual sync disabled to prevent spam. Upstream sync runs automatically every 3 hours."""
    raise HTTPException(
        status_code=403,
        detail="Manual sync endpoint is disabled to prevent spam. The dataset auto-syncs every 3 hours.",
    )


@app.get("/api/db/updates")
async def get_db_updates(limit: int = Query(40, ge=1, le=100, description="Maximum number of timeline updates to return")):
    """Return the latest anti-cheat timeline events, status changes, and developer announcements."""
    updates = awacy_cache.get_recent_updates(limit)
    return {
        "total": len(updates),
        "updates": updates,
    }


@app.get("/api/game/{appid}")
async def get_game_detail(appid: int):
    """Return complete AWACY records, notes, updates timeline, ProtonDB tier, and Steam Deck verification."""
    match = awacy_cache.get_by_appid(appid)
    pdb = protondb_cache.get(appid)
    deck = steam_deck_cache.get(appid)
    if not match and not pdb and not deck:
        raise HTTPException(status_code=404, detail="Game not found in AWACY or ProtonDB records.")

    header_url = f"https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/{appid}/header.jpg" if appid > 0 else ""
    return {
        "appid": appid,
        "name": match.name if match else None,
        "header_url": header_url,
        "status": match.status if match else "Unlisted",
        "anticheats": match.anticheats if match else [],
        "native": match.native if match else False,
        "notes": match.notes if match else [],
        "updates": match.updates if match else [],
        "reference": match.reference if match else "",
        "slug": match.slug if match else None,
        "url": match.url if match else None,
        "dateChanged": match.dateChanged if match else None,
        "storeIds": match.storeIds if match else {},
        "protondb": pdb,
        "steam_deck": deck,
    }


@app.api_route("/api/health", methods=["GET", "HEAD"])
async def health_check():
    """Healthcheck endpoint for Docker container and systemd monitoring."""
    stats = awacy_cache.get_stats()
    is_ready = stats["steam_mapped_games"] > 0
    return {
        "status": "healthy" if is_ready else "initializing",
        "total_indexed": stats["total_games"],
        "steam_mapped": stats["steam_mapped_games"],
        "last_updated": stats["last_updated"],
    }

