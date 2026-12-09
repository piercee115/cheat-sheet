# Cheatsheet

Steam library anti-cheat and Linux/Steam Deck compatibility checker.

Given a Steam profile URL, vanity name, or 17-digit SteamID64, Cheatsheet cross-references your library against [Are We Anti-Cheat Yet](https://areweanticheatyet.com/), ProtonDB ratings, and Steam Deck verification status, then groups games by kernel anti-cheat engine (Easy Anti-Cheat, BattlEye, Vanguard, Ricochet, etc.) and Linux support.

**Live instance:** [cheatsheet.bowieslab.xyz](https://cheatsheet.bowieslab.xyz)

## Screenshots

![Library Compatibility Overview](docs/screenshots/overview.png)
![Anti-Cheat Engine Breakdown](docs/screenshots/engines.png)

## Features

- **Steam Library Lookup:** Accepts full Steam profile URLs, `/id/<vanity>` names, or SteamID64s (public profile required).
- **Anti-Cheat Engine Breakdown (`/engines`):** Categorizes games by anti-cheat system alongside native Linux and Proton support status.
- **ProtonDB & Steam Deck Data:** Shows ProtonDB community tiers (Platinum, Gold, Silver, Bronze, Borked) and Steam Deck verification status.
- **Filtering & Export:** Client-side search, status filters, sortable columns, and JSON/CSV export.
- **Privacy-First:** Reads public Steam profile data only; no Steam login or tracking cookies required.

## Tech Stack

- Python 3.12, FastAPI, Uvicorn (`uvloop`), httpx, Jinja2
- Vanilla JS / CSS frontend
- Docker & Docker Compose

## Quick Start (Docker)

1. Clone the repository:
   ```bash
   git clone https://github.com/piercee115/cheat-sheet.git
   cd cheat-sheet
   ```

2. Configure environment variables:
   ```bash
   cp .env.example .env
   ```
   Set `STEAM_API_KEY` in `.env` (obtainable from [steamcommunity.com/dev/apikey](https://steamcommunity.com/dev/apikey)).

3. Start the service:
   ```bash
   docker compose up -d --build
   ```
   The app listens on `http://localhost:8000` (health check at `/api/health`).

## Environment Variables

| Variable | Description | Default |
| :--- | :--- | :--- |
| `STEAM_API_KEY` | Steam Web API key (required for live profile lookups) | — |
| `PORT` | HTTP listen port | `8000` |
| `HOST` | Bind address | `0.0.0.0` |
| `CACHE_TTL_HOURS` | AWACY dataset refresh interval in hours | `3` |
| `AWACY_DATABASE_URL` | Upstream AWACY `games.json` URL | AreWeAntiCheatYet master |

## Testing

```bash
pip install -r requirements-dev.txt
pytest
```

## License

MIT
