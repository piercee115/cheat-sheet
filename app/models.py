from enum import Enum
from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class AntiCheatStatus(str, Enum):
    SUPPORTED = "Supported"
    RUNNING = "Running"
    BROKEN = "Broken"
    DENIED = "Denied"
    PLANNED = "Planned"
    UNLISTED = "Unlisted"


class AWACYGame(BaseModel):
    """Raw game representation from AreWeAntiCheatYet games.json."""
    name: str
    status: str = "Unlisted"
    anticheats: List[str] = Field(default_factory=list)
    notes: List[Any] = Field(default_factory=list)
    updates: List[Dict[str, Any]] = Field(default_factory=list)
    native: bool = False
    reference: str = ""
    storeIds: Dict[str, Any] = Field(default_factory=dict)
    slug: Optional[str] = None
    url: Optional[str] = None
    dateChanged: Optional[str] = None

    @property
    def steam_appid(self) -> Optional[str]:
        """Extract steam store id if available."""
        if isinstance(self.storeIds, dict) and "steam" in self.storeIds:
            val = self.storeIds["steam"]
            if val is not None:
                return str(val).strip()
        return None


class SteamGame(BaseModel):
    """Game representation returned by Steam GetOwnedGames or Wishlist API."""
    appid: int
    name: str = ""
    playtime_forever: int = 0
    img_icon_url: Optional[str] = None
    playtime_2weeks: Optional[int] = None
    priority: Optional[int] = None
    date_added: Optional[int] = None


class EnrichedGame(BaseModel):
    """Unified game model combining Steam game, AWACY anti-cheat status, ProtonDB, and Steam Deck verification."""
    appid: int
    name: str
    playtime_forever: int
    playtime_hours: float
    icon_url: Optional[str] = None
    header_url: str
    status: AntiCheatStatus
    anticheats: List[str] = Field(default_factory=list)
    native: bool = False
    notes: List[Any] = Field(default_factory=list)
    reference: Optional[str] = None
    updates: List[Dict[str, Any]] = Field(default_factory=list)
    slug: Optional[str] = None
    url: Optional[str] = None
    date_changed: Optional[str] = None
    store_ids: Dict[str, Any] = Field(default_factory=dict)
    notes_count: int = 0
    updates_count: int = 0
    is_tracked: bool = False
    protondb_tier: Optional[str] = "pending"
    protondb_confidence: Optional[str] = None
    protondb_score: Optional[float] = None
    deck_category: int = 0
    deck_category_name: str = "Untested"
    deck_test_results: List[Any] = Field(default_factory=list)
    buying_confidence: Optional[str] = None


class ScanResponse(BaseModel):
    """Full scan response returned to the frontend."""
    steamid: str
    personaname: str = "Steam User"
    avatar: Optional[str] = None
    profileurl: Optional[str] = None
    total_games: int = 0
    tracked_games: int = 0
    status_counts: Dict[str, int] = Field(default_factory=dict)
    protondb_counts: Dict[str, int] = Field(default_factory=dict)
    deck_counts: Dict[str, int] = Field(default_factory=dict)
    playable_percentage: float = 0.0
    games: List[EnrichedGame] = Field(default_factory=list)
    is_private: bool = False
    is_demo: bool = False
    message: Optional[str] = None
    scan_mode: str = "library"
    wishlist_counts: Optional[Dict[str, int]] = None


class SquadPlayer(BaseModel):
    """Player details within a squad check scan."""
    steamid: str
    personaname: str
    avatar: Optional[str] = None
    profileurl: Optional[str] = None
    total_games: int = 0


class SquadPartialMatch(BaseModel):
    """A game owned by some but not all squad members."""
    game: EnrichedGame
    owned_by: List[str]
    missing_from: List[str]


class SquadScanResponse(BaseModel):
    """Multiplayer squad compatibility comparison."""
    players: List[SquadPlayer]
    squad_ready: List[EnrichedGame] = Field(default_factory=list)
    squad_blocked: List[EnrichedGame] = Field(default_factory=list)
    partial_matches: List[SquadPartialMatch] = Field(default_factory=list)
    total_mutual_games: int = 0


class ImportTextRequest(BaseModel):
    """Plaintext game titles or newline-separated list to match against AWACY."""
    text: Optional[str] = None
    titles: Optional[List[str]] = None


class ImportHeroicRequest(BaseModel):
    """Heroic Games Launcher JSON file or string content."""
    content: Optional[str] = None
    installed: Optional[List[Dict[str, Any]]] = None


class AntiCheatEngineInfo(BaseModel):
    """Technical details and library statistics for an anti-cheat engine."""
    name: str
    vendor: str
    architecture: str  # e.g., "Ring 0 Kernel Driver", "Hybrid Proton Module", "User-mode Ring 3"
    linux_compatibility: str  # e.g., "Supported via Proton", "Completely Blocked", "Native"
    description: str
    technical_details: str
    bypass_notes: Optional[str] = None
    total_games: int = 0
    supported_count: int = 0
    running_count: int = 0
    broken_count: int = 0
    denied_count: int = 0
    compatibility_pct: float = 0.0


class DeckyCheckResponse(BaseModel):
    """Headless compact response for Steam Deck Decky Loader plugin."""
    appid: int
    name: Optional[str] = None
    status: str
    anticheats: List[str] = Field(default_factory=list)
    protondb: Dict[str, Any] = Field(default_factory=dict)
    steam_deck: Dict[str, Any] = Field(default_factory=dict)
    native: bool = False
    summary: str
