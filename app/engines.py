from typing import Any, Dict, List
from app.cache import awacy_cache
from app.models import AntiCheatEngineInfo, AntiCheatStatus

ENGINE_METADATA: List[Dict[str, Any]] = [
    {
        "name": "Easy Anti-Cheat",
        "search_aliases": ["easy anti-cheat", "easyanticheat", "eac"],
        "vendor": "Epic Games / Kamu",
        "architecture": "Hybrid (Kernel Driver on Windows / Wine Module on Linux)",
        "linux_compatibility": "Supported via Proton (Developer Opt-in)",
        "description": "The most widely deployed multiplayer anti-cheat in modern PC gaming.",
        "technical_details": (
            "On Windows, EAC installs a Ring 0 kernel driver (EasyAntiCheat.sys). For Linux and Steam Deck, "
            "Epic Games provides an official hybrid module (easyanticheat_x64.so) that communicates directly "
            "with Wine/Proton in user space. Game developers must explicitly enable the Proton Linux runtime target "
            "in their Epic Online Services developer dashboard."
        ),
        "bypass_notes": "Single-player campaigns or custom servers can often be launched without EAC using the '-noeac' launch option (e.g., Halo MCC, Elden Ring)."
    },
    {
        "name": "BattlEye",
        "search_aliases": ["battleye"],
        "vendor": "BattlEye Innovations",
        "architecture": "Hybrid (Kernel Driver on Windows / Proton Loader on Linux)",
        "linux_compatibility": "Supported via Proton (Developer Opt-in)",
        "description": "Standard anti-cheat for military simulators, survival games, and tactical shooters.",
        "technical_details": (
            "Under Windows, BattlEye runs as a kernel driver (BEDaisy.sys). Valve collaborated with BattlEye "
            "to build an official dynamic library wrapper (battleye_loader.so) for Proton. Enabling Proton "
            "support requires only a one-line email confirmation from the developer to BattlEye."
        ),
        "bypass_notes": "Custom/private servers or offline campaigns can sometimes run by executing the game binary directly without the BEService launcher."
    },
    {
        "name": "Riot Vanguard",
        "search_aliases": ["vanguard"],
        "vendor": "Riot Games",
        "architecture": "Ring 0 Boot-time Kernel Driver & Hypervisor",
        "linux_compatibility": "Completely Blocked (Incompatible with Wine/Proton)",
        "description": "Aggressive, proprietary anti-cheat for Valorant and League of Legends.",
        "technical_details": (
            "Vanguard (vgk.sys) initializes at boot time as a Type 1 hypervisor/kernel driver before user processes launch. "
            "It validates Windows kernel integrity, enforces TPM 2.0 hardware encryption, and blocks hypervisors. "
            "Because Proton and Wine translate Windows system calls in user space without running a real Windows NT kernel, "
            "Vanguard cannot function on Linux."
        ),
        "bypass_notes": "None. Riot has confirmed they will not support Linux or SteamOS for Vanguard-protected titles."
    },
    {
        "name": "Ricochet",
        "search_aliases": ["ricochet"],
        "vendor": "Activision Blizzard",
        "architecture": "Ring 0 Kernel Driver",
        "linux_compatibility": "Completely Blocked",
        "description": "Kernel-level anti-cheat for Call of Duty: Warzone and modern Modern Warfare releases.",
        "technical_details": (
            "Ricochet deploys a kernel-mode driver (randgrid.sys) to monitor game memory, peripheral access, and code injections. "
            "Activision does not compile or distribute a Linux/Wine compatibility layer for modern Call of Duty titles."
        ),
        "bypass_notes": "None for modern multiplayer Call of Duty titles."
    },
    {
        "name": "EA AntiCheat",
        "search_aliases": ["ea anticheat", "eaac"],
        "vendor": "Electronic Arts",
        "architecture": "Ring 0 Kernel Driver",
        "linux_compatibility": "Completely Blocked",
        "description": "EA proprietary kernel-mode anti-cheat for Battlefield 2042, FIFA/EA FC, and modern Frostbite games.",
        "technical_details": (
            "EA AntiCheat (EAAntiCheat.GameService.sys) operates as a Ring 0 driver protecting game execution. "
            "EA discontinued support for Linux/Proton in titles migrating to EAAC, citing kernel exploit mitigations."
        ),
        "bypass_notes": "None. Older EA titles using legacy PunkBuster or user-space anti-cheat may still run."
    },
    {
        "name": "nProtect GameGuard",
        "search_aliases": ["nprotect", "gameguard"],
        "vendor": "INCA Internet",
        "architecture": "Ring 0 Rootkit-style Kernel Driver",
        "linux_compatibility": "Problematic / Experimental",
        "description": "Legacy Korean anti-cheat historically notorious for interfering with system tools.",
        "technical_details": (
            "Hooks system SSDT tables and scans memory regions. While Valve implemented specialized Wine patches "
            "allowing Helldivers 2 to run with GameGuard, many older MMOs using GameGuard remain broken or trigger instant crashes."
        ),
        "bypass_notes": "Helldivers 2 functions with modern Proton Experimental / GE-Proton. Other titles generally fail."
    },
    {
        "name": "Valve Anti-Cheat (VAC)",
        "search_aliases": ["valve anti-cheat", "vac"],
        "vendor": "Valve Corporation",
        "architecture": "User-mode Ring 3 Memory Inspection",
        "linux_compatibility": "100% Native & Proton Compatible",
        "description": "Valve's native anti-cheat solution for Counter-Strike 2, Team Fortress 2, and Dota 2.",
        "technical_details": (
            "Operates entirely within user space without invasive kernel drivers. Uses process signature scanning, "
            "heuristic analysis, and server-side AI (VACnet). Fully cross-platform on Linux, macOS, and Windows."
        ),
        "bypass_notes": "Not needed; VAC works out-of-the-box on Linux and Steam Deck."
    },
    {
        "name": "Xigncode3",
        "search_aliases": ["xigncode", "xigncode3"],
        "vendor": "Wellbia",
        "architecture": "Ring 0 Kernel Driver",
        "linux_compatibility": "Mostly Broken / Denied",
        "description": "Commonly used in Asian MMORPGs and rhythm games (Black Desert, DJMAX Respect V).",
        "technical_details": (
            "Runs xhunter1.sys in kernel space. Some developers have collaborated with Valve to enable Wine shims, "
            "but unpatched implementations fail under Linux."
        ),
        "bypass_notes": "DJMAX Respect V enabled Proton support through developer collaboration."
    },
    {
        "name": "Denuvo Anti-Cheat",
        "search_aliases": ["denuvo anti-cheat"],
        "vendor": "Irdeto",
        "architecture": "Ring 0 Kernel Driver",
        "linux_compatibility": "Blocked on Linux (Distinct from Denuvo Anti-Tamper DRM)",
        "description": "Kernel monitoring software distinct from Denuvo's popular Anti-Tamper DRM.",
        "technical_details": (
            "While Denuvo Anti-Tamper DRM generally runs without issue under Proton, Denuvo Anti-Cheat employs a kernel driver "
            "that rejects Linux and Wine environments."
        ),
        "bypass_notes": "Games that strip Denuvo Anti-Cheat (such as Doom Eternal after community feedback) run seamlessly on Proton."
    },
    {
        "name": "PunkBuster",
        "search_aliases": ["punkbuster"],
        "vendor": "Even Balance",
        "architecture": "User-mode & Service Daemon (Legacy)",
        "linux_compatibility": "Broken / Frequent Kicks",
        "description": "Legacy anti-cheat software popularized during the Battlefield 1942 / BF3 era.",
        "technical_details": (
            "Relies on background Windows services (PnkBstrA/B). Under Proton, the service heartbeats frequently fail or desync, "
            "causing players to be kicked from multiplayer matches after 2-5 minutes."
        ),
        "bypass_notes": "Installing PunkBuster manually into the Proton wineprefix using protontricks can occasionally stabilize sessions."
    }
]


def get_all_engines_stats() -> List[AntiCheatEngineInfo]:
    """
    Compile live statistics from the AWACY database for all major anti-cheat engines.
    """
    all_games = awacy_cache._all_games

    results: List[AntiCheatEngineInfo] = []

    for meta in ENGINE_METADATA:
        aliases = meta["search_aliases"]
        total = 0
        supported = 0
        running = 0
        broken = 0
        denied = 0

        for game in all_games:
            # Check if any game anticheat matches one of the aliases
            matched = False
            for ac in game.anticheats:
                ac_lower = ac.lower()
                if any(alias in ac_lower for alias in aliases):
                    matched = True
                    break

            if matched:
                total += 1
                st = game.status
                if st == AntiCheatStatus.SUPPORTED.value:
                    supported += 1
                elif st == AntiCheatStatus.RUNNING.value:
                    running += 1
                elif st == AntiCheatStatus.BROKEN.value:
                    broken += 1
                elif st == AntiCheatStatus.DENIED.value:
                    denied += 1

        playable = supported + running
        compat_pct = round((playable / total * 100), 1) if total > 0 else 0.0

        results.append(
            AntiCheatEngineInfo(
                name=meta["name"],
                vendor=meta["vendor"],
                architecture=meta["architecture"],
                linux_compatibility=meta["linux_compatibility"],
                description=meta["description"],
                technical_details=meta["technical_details"],
                bypass_notes=meta.get("bypass_notes"),
                total_games=total,
                supported_count=supported,
                running_count=running,
                broken_count=broken,
                denied_count=denied,
                compatibility_pct=compat_pct,
            )
        )

    # Sort descending by total games tracked
    results.sort(key=lambda e: e.total_games, reverse=True)
    return results
