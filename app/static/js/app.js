// Cheatsheet: Steam Anti-Cheat Compatibility App

let currentScanData = null;
let activeStatusFilter = 'ALL';
let activeSearchQuery = '';
let activeAntiCheatFilter = '';
let activeProtonDBFilter = '';
let activeDeckFilter = '';
let activeWishlistConfidenceFilter = '';
let activeFeatureFilter = '';
let activeSortOrder = 'status_priority';
let activeViewMode = 'table'; // 'table' or 'cards'
let activeScanMode = 'library'; // 'library' or 'wishlist'
let searchDebounceTimeout = null;
let lastScannedQuery = '';
let selectedHeroicFile = null;

// Status priority weighting for sorting
const STATUS_PRIORITY = {
    'Broken': 1,
    'Denied': 2,
    'Planned': 3,
    'Running': 4,
    'Supported': 5,
    'Unlisted': 6
};

const STATUS_SUPPORTED_PRIORITY = {
    'Supported': 1,
    'Running': 2,
    'Planned': 3,
    'Broken': 4,
    'Denied': 5,
    'Unlisted': 6
};

// Steam Deck category weighting for sorting (Verified > Playable > Unsupported > Untested)
const DECK_PRIORITY = {
    'Verified': 1,
    'Playable': 2,
    'Unsupported': 3,
    'Untested': 4
};

// ProtonDB tier priority weighting for sorting
const PDB_TIER_PRIORITY = {
    'platinum': 1,
    'gold': 2,
    'silver': 3,
    'bronze': 4,
    'borked': 5,
    'pending': 6
};

const PDB_BORKED_PRIORITY = {
    'borked': 1,
    'bronze': 2,
    'silver': 3,
    'gold': 4,
    'platinum': 5,
    'pending': 6
};

// Column sort state for interactive table headers
let currentSortColumn = 'status';
let currentSortDirection = 'asc'; // 'asc' or 'desc'

const ALL_MODAL_IDS = [
    'game-detail-modal',
    'recent-updates-modal',
    'privacy-help-modal',
    'squad-modal',
    'import-modal',
    'social-card-modal'
];

// Body scroll lock helpers for active modals
function disableBodyScroll() {
    document.body.classList.add('overflow-hidden');
    document.documentElement.classList.add('overflow-hidden');
}

function enableBodyScroll() {
    const anyOpen = ALL_MODAL_IDS.some(id => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden');
    });
    if (!anyOpen) {
        document.body.classList.remove('overflow-hidden');
        document.documentElement.classList.remove('overflow-hidden');
    }
}

function handleModalBackdropClick(event, modalId) {
    if (event.target.id === modalId) {
        if (modalId === 'game-detail-modal') closeGameDetailModal();
        else if (modalId === 'recent-updates-modal') closeRecentUpdatesModal();
        else if (modalId === 'privacy-help-modal') closePrivacyHelpModal();
        else if (modalId === 'squad-modal') closeSquadModal();
        else if (modalId === 'import-modal') closeImportModal();
        else if (modalId === 'social-card-modal') closeSocialCardModal();
    }
}

// Initialize on DOM load
document.addEventListener('DOMContentLoaded', () => {
    const urlParams = new URLSearchParams(window.location.search);
    const queryParam = urlParams.get('query');
    const modeParam = urlParams.get('mode');
    if (modeParam === 'wishlist' || modeParam === 'library') {
        setScanMode(modeParam);
    }

    if (queryParam) {
        document.getElementById('steam-input').value = queryParam;
        window.history.replaceState({}, document.title, window.location.pathname);
        setTimeout(() => handleScan(), 50);
    } else {
        const savedQuery = localStorage.getItem('cheatsheet_last_query');
        if (savedQuery) {
            document.getElementById('steam-input').value = savedQuery;
        }
    }

    const savedView = localStorage.getItem('cheatsheet_view_mode');
    if (savedView === 'cards' || savedView === 'table') {
        setViewMode(savedView);
    }

    // Modal dismiss shortcuts
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            closeGameDetailModal();
            closeRecentUpdatesModal();
            closePrivacyHelpModal();
            closeSquadModal();
            closeImportModal();
            closeSocialCardModal();
        }
    });

    // Ensure all modal backdrops are click-offable
    ALL_MODAL_IDS.forEach(id => {
        const el = document.getElementById(id);
        if (el) {
            el.addEventListener('click', (e) => {
                if (e.target === el) {
                    el.classList.add('hidden');
                    enableBodyScroll();
                }
            });
        }
    });

    updateSortIndicators();
});

// View mode switcher: 'table' vs 'cards'
function setViewMode(mode) {
    activeViewMode = mode;
    localStorage.setItem('cheatsheet_view_mode', mode);

    const btnTable = document.getElementById('view-mode-table');
    const btnCards = document.getElementById('view-mode-cards');
    const tableContainer = document.getElementById('table-view-container');
    const cardsContainer = document.getElementById('cards-view-container');

    if (mode === 'cards') {
        btnCards.className = 'px-2.5 py-1 rounded font-medium text-[#c9d1d9] bg-[#21262d] transition flex items-center gap-1';
        btnTable.className = 'px-2.5 py-1 rounded font-medium text-[#8b949e] hover:text-[#c9d1d9] transition flex items-center gap-1';
        cardsContainer.classList.remove('hidden');
        tableContainer.classList.add('hidden');
    } else {
        btnTable.className = 'px-2.5 py-1 rounded font-medium text-[#c9d1d9] bg-[#21262d] transition flex items-center gap-1';
        btnCards.className = 'px-2.5 py-1 rounded font-medium text-[#8b949e] hover:text-[#c9d1d9] transition flex items-center gap-1';
        tableContainer.classList.remove('hidden');
        cardsContainer.classList.add('hidden');
    }

    filterAndRenderGames();
}

// Scan mode switcher: 'library' vs 'wishlist'
function setScanMode(mode) {
    activeScanMode = mode;
    const inputMode = document.getElementById('scan-mode-input');
    if (inputMode) inputMode.value = mode;

    const btnLib = document.getElementById('mode-btn-library');
    const btnWish = document.getElementById('mode-btn-wishlist');
    const btnText = document.getElementById('button-text');
    const input = document.getElementById('steam-input');

    if (mode === 'wishlist') {
        if (btnWish) btnWish.className = 'px-3 py-1.5 rounded-md bg-[#21262d] text-[#f0f6fc] transition flex items-center gap-1.5';
        if (btnLib) btnLib.className = 'px-3 py-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] transition flex items-center gap-1.5';
        if (btnText && (!document.getElementById('scan-button')?.disabled)) btnText.textContent = 'Check Wishlist';
        if (input && !input.value) input.placeholder = 'Paste Steam profile or ID to check wishlist compatibility...';
    } else {
        if (btnLib) btnLib.className = 'px-3 py-1.5 rounded-md bg-[#21262d] text-[#f0f6fc] transition flex items-center gap-1.5';
        if (btnWish) btnWish.className = 'px-3 py-1.5 rounded-md text-[#8b949e] hover:text-[#f0f6fc] transition flex items-center gap-1.5';
        if (btnText && (!document.getElementById('scan-button')?.disabled)) btnText.textContent = 'Check Library';
        if (input && !input.value) input.placeholder = 'Paste Steam profile URL, custom ID, or 17-digit SteamID64...';
    }

    const wishlistBanner = document.getElementById('wishlist-readiness-banner');
    if (wishlistBanner) {
        if (mode === 'wishlist' && currentScanData) {
            wishlistBanner.classList.remove('hidden');
        } else {
            wishlistBanner.classList.add('hidden');
        }
    }
}

// Primary scan handler
async function handleScan(event) {
    if (event) event.preventDefault();

    const input = document.getElementById('steam-input');
    const query = input.value.trim();
    if (!query) return;

    lastScannedQuery = query;
    localStorage.setItem('cheatsheet_last_query', query);

    setLoading(true);
    dismissAlert();
    document.getElementById('privacy-callout').classList.add('hidden');

    try {
        const honeypot = document.getElementById('bot-honeypot')?.value || '';
        const token = document.getElementById('anti-bot-token')?.value || '';
        let scanUrl = `/api/scan?query=${encodeURIComponent(query)}&mode=${encodeURIComponent(activeScanMode)}`;
        if (token) scanUrl += `&abt=${encodeURIComponent(token)}`;
        if (honeypot) scanUrl += `&b_check=${encodeURIComponent(honeypot)}`;

        const resp = await fetch(scanUrl);
        const data = await resp.json();

        if (!resp.ok) {
            handleScanError(resp.status, data);
            return;
        }

        renderScanResults(data);
    } catch (err) {
        showAlert('Connection Error', 'Failed to reach server. Please check your network connection.', 'error');
    } finally {
        setLoading(false);
    }
}

// Error handling
function handleScanError(status, data) {
    const detail = data.detail || {};
    const message = detail.message || (typeof detail === 'string' ? detail : 'An unexpected error occurred.');

    if (status === 503) {
        showAlert(
            'Service Notice',
            message,
            'warning',
            [
                { text: 'Try Competitive Sample', action: "loadDemo('competitive')" },
                { text: 'Try Steam Deck Sample', action: "loadDemo('steamdeck')" },
                { text: 'Try Wishlist Sample', action: "loadDemo('wishlist')" }
            ]
        );
        return;
    }

    if (status === 404) {
        showAlert('Profile Not Found', message, 'warning');
        return;
    }

    if (status === 429) {
        showAlert('Rate Limit Exceeded', message, 'warning');
        return;
    }

    showAlert(`Error (${status})`, message, 'error');
}

// Load sample library
async function loadDemo(profileKey) {
    if (profileKey === 'wishlist') {
        setScanMode('wishlist');
    } else {
        setScanMode('library');
    }

    setLoading(true);
    dismissAlert();
    document.getElementById('privacy-callout').classList.add('hidden');

    try {
        const resp = await fetch(`/api/demo?profile=${encodeURIComponent(profileKey)}&mode=${encodeURIComponent(activeScanMode)}`);
        const data = await resp.json();
        renderScanResults(data);
        document.getElementById('steam-input').value = `demo:${profileKey}`;
    } catch (err) {
        showAlert('Error', 'Could not load demo profile.', 'error');
    } finally {
        setLoading(false);
    }
}

function retryLastScan() {
    if (lastScannedQuery) {
        document.getElementById('steam-input').value = lastScannedQuery;
        handleScan();
    }
}

// Render complete scan result dashboard
function renderScanResults(data) {
    currentScanData = data;

    if (data.scan_mode) {
        setScanMode(data.scan_mode);
    }

    // Check for private profile
    if (data.is_private) {
        document.getElementById('privacy-callout').classList.remove('hidden');
        document.getElementById('results-section').classList.add('hidden');
        return;
    }

    document.getElementById('privacy-callout').classList.add('hidden');
    document.getElementById('results-section').classList.remove('hidden');

    // Header info
    document.getElementById('user-avatar').src = data.avatar || 'https://avatars.steamstatic.com/fef49e7fa7e1997310d705b2a6158ff8dc1cdfeb_full.jpg';
    document.getElementById('user-name').textContent = data.personaname || 'Steam User';
    document.getElementById('user-steamid').textContent = `ID: ${data.steamid}`;
    document.getElementById('user-profile-link').href = data.profileurl || `https://steamcommunity.com/profiles/${data.steamid}`;

    // Demo indicator
    const demoBadge = document.getElementById('demo-indicator');
    if (data.is_demo) {
        demoBadge.classList.remove('hidden');
    } else {
        demoBadge.classList.add('hidden');
    }

    // Playability percentage and progress bars
    const total = data.total_games || 0;
    const counts = data.status_counts || {};

    document.getElementById('playability-rate').textContent = `${data.playable_percentage}%`;

    const calcPct = (count) => (total > 0 ? (count / total) * 100 : 0);
    document.getElementById('bar-supported').style.width = `${calcPct(counts['Supported'] || 0)}%`;
    document.getElementById('bar-running').style.width = `${calcPct(counts['Running'] || 0)}%`;
    document.getElementById('bar-planned').style.width = `${calcPct(counts['Planned'] || 0)}%`;
    document.getElementById('bar-broken').style.width = `${calcPct(counts['Broken'] || 0)}%`;
    document.getElementById('bar-denied').style.width = `${calcPct(counts['Denied'] || 0)}%`;
    document.getElementById('bar-unlisted').style.width = `${calcPct(counts['Unlisted'] || 0)}%`;

    // Stat cards
    document.getElementById('stat-total').textContent = total;
    document.getElementById('stat-supported').textContent = counts['Supported'] || 0;
    document.getElementById('stat-running').textContent = counts['Running'] || 0;
    document.getElementById('stat-broken').textContent = counts['Broken'] || 0;
    document.getElementById('stat-denied').textContent = counts['Denied'] || 0;
    document.getElementById('stat-unlisted').textContent = counts['Unlisted'] || 0;

    // Filter pill counters
    document.getElementById('pill-all-count').textContent = total;
    document.getElementById('pill-supported-count').textContent = counts['Supported'] || 0;
    document.getElementById('pill-running-count').textContent = counts['Running'] || 0;
    document.getElementById('pill-broken-count').textContent = counts['Broken'] || 0;
    document.getElementById('pill-denied-count').textContent = counts['Denied'] || 0;
    document.getElementById('pill-unlisted-count').textContent = counts['Unlisted'] || 0;

    // Steam Deck Category Counts
    const deckCounts = data.deck_counts || {};
    const elDeckVer = document.getElementById('stat-deck-verified');
    const elDeckPlay = document.getElementById('stat-deck-playable');
    const elDeckUnsupp = document.getElementById('stat-deck-unsupported');
    const elDeckUntest = document.getElementById('stat-deck-untested');
    const elPillDeck = document.getElementById('pill-deck-count');
    if (elDeckVer) elDeckVer.textContent = deckCounts['Verified'] || 0;
    if (elDeckPlay) elDeckPlay.textContent = deckCounts['Playable'] || 0;
    if (elDeckUnsupp) elDeckUnsupp.textContent = deckCounts['Unsupported'] || 0;
    if (elDeckUntest) elDeckUntest.textContent = deckCounts['Untested'] || 0;
    if (elPillDeck) elPillDeck.textContent = deckCounts['Verified'] || 0;

    // Wishlist Readiness Counts & Banner
    const wishCounts = data.wishlist_counts || {};
    const elWishConf = document.getElementById('stat-wishlist-confident');
    const elWishSingle = document.getElementById('stat-wishlist-singleplayer');
    const elWishNoBuy = document.getElementById('stat-wishlist-donotbuy');
    if (elWishConf) elWishConf.textContent = wishCounts['Buy with Confidence'] || 0;
    if (elWishSingle) elWishSingle.textContent = wishCounts['Single-Player Only'] || 0;
    if (elWishNoBuy) elWishNoBuy.textContent = wishCounts['Do Not Buy for Linux'] || 0;

    const wishlistBanner = document.getElementById('wishlist-readiness-banner');
    if (wishlistBanner) {
        if (data.scan_mode === 'wishlist') {
            wishlistBanner.classList.remove('hidden');
        } else {
            wishlistBanner.classList.add('hidden');
        }
    }

    // ProtonDB tier counts
    const pdbCounts = data.protondb_counts || {};
    const getPdbCount = (tier) => pdbCounts[tier] || 0;
    const statPdbPlat = document.getElementById('stat-pdb-platinum');
    const statPdbGold = document.getElementById('stat-pdb-gold');
    const statPdbSilv = document.getElementById('stat-pdb-silver');
    const statPdbBron = document.getElementById('stat-pdb-bronze');
    const statPdbBork = document.getElementById('stat-pdb-borked');
    const statPdbPend = document.getElementById('stat-pdb-pending');
    if (statPdbPlat) statPdbPlat.textContent = getPdbCount('platinum');
    if (statPdbGold) statPdbGold.textContent = getPdbCount('gold');
    if (statPdbSilv) statPdbSilv.textContent = getPdbCount('silver');
    if (statPdbBron) statPdbBron.textContent = getPdbCount('bronze');
    if (statPdbBork) statPdbBork.textContent = getPdbCount('borked');
    if (statPdbPend) statPdbPend.textContent = getPdbCount('pending');

    // Populate Anti-Cheat Tech Dropdown
    populateAntiCheatDropdown(data.games);

    // Render game cards and table
    filterAndRenderGames();
}

// Populate anti-cheat selector
function populateAntiCheatDropdown(games) {
    const select = document.getElementById('anticheat-filter');
    const existingVal = select.value;
    select.innerHTML = '<option value="">All Anti-Cheat Systems</option>';

    const engines = new Set();
    games.forEach(g => {
        if (g.anticheats && Array.isArray(g.anticheats)) {
            g.anticheats.forEach(ac => engines.add(ac));
        }
    });

    Array.from(engines).sort().forEach(engine => {
        const opt = document.createElement('option');
        opt.value = engine;
        opt.textContent = engine;
        select.appendChild(opt);
    });

    if (engines.has(existingVal)) {
        select.value = existingVal;
    } else {
        activeAntiCheatFilter = '';
    }
}

// Steam Deck category badge helper
function getDeckBadge(deck_cat, deck_cat_name) {
    const cat = deck_cat !== undefined && deck_cat !== null ? Number(deck_cat) : 0;
    const name = deck_cat_name || (cat === 3 ? 'Verified' : cat === 2 ? 'Playable' : cat === 1 ? 'Unsupported' : 'Untested');
    const clsMap = {
        3: 'deck-badge-verified',
        2: 'deck-badge-playable',
        1: 'deck-badge-unsupported',
        0: 'deck-badge-untested'
    };
    const cls = clsMap[cat] || 'deck-badge-untested';
    return `<span class="px-2 py-0.5 rounded text-[11px] font-semibold font-mono inline-block capitalize ${cls}" title="Steam Deck: ${name}">${name}</span>`;
}

// Buying confidence badge CSS helper
function getConfidenceBadgeClass(confidence) {
    if (confidence === 'Buy with Confidence') return 'confidence-badge-confident';
    if (confidence === 'Single-Player Only') return 'confidence-badge-singleplayer';
    if (confidence === 'Do Not Buy for Linux') return 'confidence-badge-donotbuy';
    return 'bg-[#21262d] text-[#8b949e] border border-[#30363d]';
}

// Filter and render game items
function filterAndRenderGames() {
    if (!currentScanData || !currentScanData.games) return;

    let list = [...currentScanData.games];

    // Status filter
    if (activeStatusFilter !== 'ALL') {
        list = list.filter(g => g.status === activeStatusFilter);
    }

    // Anti-cheat filter
    if (activeAntiCheatFilter) {
        list = list.filter(g => g.anticheats && g.anticheats.includes(activeAntiCheatFilter));
    }

    // ProtonDB tier filter
    if (activeProtonDBFilter) {
        list = list.filter(g => (g.protondb_tier || 'pending').toLowerCase() === activeProtonDBFilter.toLowerCase());
    }

    // Steam Deck filter
    if (activeDeckFilter) {
        list = list.filter(g => (g.deck_category_name || '').toLowerCase() === activeDeckFilter.toLowerCase());
    }

    // Wishlist buying confidence filter
    if (activeWishlistConfidenceFilter) {
        list = list.filter(g => (g.buying_confidence || '').toLowerCase() === activeWishlistConfidenceFilter.toLowerCase());
    }

    // Special features filter
    if (activeFeatureFilter === 'has_notes') {
        list = list.filter(g => g.notes && g.notes.length > 0);
    } else if (activeFeatureFilter === 'has_updates') {
        list = list.filter(g => g.updates && g.updates.length > 0);
    } else if (activeFeatureFilter === 'native_only') {
        list = list.filter(g => g.native === true);
    }

    // Text search
    if (activeSearchQuery) {
        const queryLower = activeSearchQuery.toLowerCase();
        list = list.filter(g => {
            const nameMatch = g.name.toLowerCase().includes(queryLower);
            const acMatch = g.anticheats && g.anticheats.some(ac => ac.toLowerCase().includes(queryLower));
            const idMatch = String(g.appid).includes(queryLower);
            return nameMatch || acMatch || idMatch;
        });
    }

    // Sorting by selected column and direction
    list.sort((a, b) => {
        if (currentSortColumn === 'status') {
            const pA = STATUS_PRIORITY[a.status] || 99;
            const pB = STATUS_PRIORITY[b.status] || 99;
            if (pA !== pB) {
                return currentSortDirection === 'asc' ? pA - pB : pB - pA;
            }
            return b.playtime_forever - a.playtime_forever;
        }
        if (currentSortColumn === 'protondb') {
            const pA = PDB_TIER_PRIORITY[(a.protondb_tier || 'pending').toLowerCase()] || 99;
            const pB = PDB_TIER_PRIORITY[(b.protondb_tier || 'pending').toLowerCase()] || 99;
            if (pA !== pB) {
                return currentSortDirection === 'asc' ? pA - pB : pB - pA;
            }
            return b.playtime_forever - a.playtime_forever;
        }
        if (currentSortColumn === 'deck') {
            const catA = a.deck_category !== undefined && a.deck_category !== null ? Number(a.deck_category) : 0;
            const catB = b.deck_category !== undefined && b.deck_category !== null ? Number(b.deck_category) : 0;
            if (catA !== catB) {
                return currentSortDirection === 'asc' ? catB - catA : catA - catB;
            }
            return b.playtime_forever - a.playtime_forever;
        }
        if (currentSortColumn === 'name') {
            return currentSortDirection === 'asc'
                ? a.name.localeCompare(b.name)
                : b.name.localeCompare(a.name);
        }
        if (currentSortColumn === 'anticheats') {
            const acA = (a.anticheats && a.anticheats.length > 0) ? a.anticheats[0].toLowerCase() : 'zzz';
            const acB = (b.anticheats && b.anticheats.length > 0) ? b.anticheats[0].toLowerCase() : 'zzz';
            const comp = acA.localeCompare(acB);
            return currentSortDirection === 'asc' ? comp : -comp;
        }
        if (currentSortColumn === 'native') {
            const natA = a.native ? 1 : 0;
            const natB = b.native ? 1 : 0;
            if (natA !== natB) {
                return currentSortDirection === 'asc' ? natB - natA : natA - natB;
            }
            return b.playtime_forever - a.playtime_forever;
        }
        if (currentSortColumn === 'notes') {
            const countA = (a.notes ? a.notes.length : 0) + (a.updates ? a.updates.length : 0);
            const countB = (b.notes ? b.notes.length : 0) + (b.updates ? b.updates.length : 0);
            if (countA !== countB) {
                return currentSortDirection === 'desc' ? countB - countA : countA - countB;
            }
            return b.playtime_forever - a.playtime_forever;
        }
        if (currentSortColumn === 'playtime') {
            return currentSortDirection === 'desc'
                ? b.playtime_forever - a.playtime_forever
                : a.playtime_forever - b.playtime_forever;
        }
        return 0;
    });

    // Count text
    document.getElementById('filtered-count-text').textContent = `Showing ${list.length} of ${currentScanData.total_games} games`;

    const tableBody = document.getElementById('games-table-body');
    const cardsGrid = document.getElementById('cards-view-container');
    const emptyState = document.getElementById('empty-state');

    if (list.length === 0) {
        tableBody.innerHTML = '';
        cardsGrid.innerHTML = '';
        emptyState.classList.remove('hidden');
        return;
    }

    emptyState.classList.add('hidden');

    if (activeViewMode === 'table') {
        tableBody.innerHTML = list.map(createTableRowHTML).join('');
    } else {
        cardsGrid.innerHTML = list.map(createGameCardHTML).join('');
    }
}

// Generate compact table row HTML (SteamDB / ProtonDB style)
function createTableRowHTML(game) {
    const statusClasses = `status-badge-${game.status}`;
    const playtimeText = game.playtime_hours > 0 ? `${game.playtime_hours} hrs` : '—';

    const pdbTier = (game.protondb_tier || 'pending').toLowerCase();
    const pdbBadgeClass = `protondb-badge-${pdbTier}`;
    const pdbConfidence = game.protondb_confidence ? ` (${game.protondb_confidence} confidence)` : '';

    const deckBadge = getDeckBadge(game.deck_category, game.deck_category_name);

    const anticheatsText = (game.anticheats && game.anticheats.length > 0)
        ? game.anticheats.map(ac => `<span class="px-1.5 py-0.5 rounded bg-[#21262d] text-[#c9d1d9] text-[11px] border border-[#30363d]">${escapeHTML(ac)}</span>`).join(' ')
        : `<span class="text-[#6e7681] text-[11px]">Clean / Unlisted</span>`;

    const nativeCell = game.native
        ? `<span class="text-[#2ea043] font-mono text-[11px] font-semibold">Yes</span>`
        : `<span class="text-[#6e7681] font-mono text-[11px]">Proton</span>`;

    const notesCount = game.notes ? game.notes.length : 0;
    const updatesCount = game.updates ? game.updates.length : 0;

    let notesBadges = [];
    if (notesCount > 0) {
        notesBadges.push(`<button onclick="openGameDetailModal(${game.appid})" class="px-1.5 py-0.5 rounded bg-[#1f6feb]/15 text-[#58a6ff] hover:bg-[#1f6feb]/30 border border-[#1f6feb]/30 text-[10px] font-mono transition" title="${notesCount} community workaround note(s)">${notesCount} note${notesCount > 1 ? 's' : ''}</button>`);
    }
    if (updatesCount > 0) {
        notesBadges.push(`<button onclick="openGameDetailModal(${game.appid})" class="px-1.5 py-0.5 rounded bg-[#a371f7]/15 text-[#bc8cff] hover:bg-[#a371f7]/30 border border-[#a371f7]/30 text-[10px] font-mono transition" title="${updatesCount} anti-cheat timeline update(s)">${updatesCount} update${updatesCount > 1 ? 's' : ''}</button>`);
    }
    const notesUpdatesHTML = notesBadges.length > 0
        ? `<div class="flex items-center gap-1.5">${notesBadges.join('')}</div>`
        : `<span class="text-[#6e7681] text-[11px]">—</span>`;

    let confidenceTag = '';
    if (activeScanMode === 'wishlist' && game.buying_confidence) {
        confidenceTag = `<span class="inline-block mt-0.5 px-1.5 py-0.2 rounded text-[10px] font-mono font-semibold ${getConfidenceBadgeClass(game.buying_confidence)}">${escapeHTML(game.buying_confidence)}</span>`;
    }

    return `
    <tr class="game-row hover:bg-[#21262d]/70 transition">
        <td class="py-2.5 px-3 whitespace-nowrap">
            <span class="px-2 py-0.5 rounded text-[11px] font-semibold font-mono ${statusClasses}">
                ${game.status}
            </span>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
            <a href="https://www.protondb.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="px-2 py-0.5 rounded text-[11px] font-semibold font-mono inline-block capitalize ${pdbBadgeClass}" title="ProtonDB Tier: ${pdbTier.toUpperCase()}${pdbConfidence}">
                ${pdbTier}
            </a>
        </td>
        <td class="py-2.5 px-3 whitespace-nowrap">
            ${deckBadge}
        </td>
        <td class="py-2.5 px-3">
            <div class="flex items-center gap-2.5">
                <img src="${game.header_url}" alt="" onclick="openGameDetailModal(${game.appid})" class="w-12 h-6 object-cover rounded bg-[#0d1117] flex-shrink-0 cursor-pointer hover:opacity-80 transition" onerror="this.style.display='none'">
                <div>
                    <a href="javascript:void(0)" onclick="openGameDetailModal(${game.appid})" class="font-medium text-[#f0f6fc] hover:text-[#58a6ff] transition cursor-pointer">
                        ${escapeHTML(game.name)}
                    </a>
                    <div class="flex items-center gap-2">
                        <span class="text-[10px] text-[#6e7681] font-mono">AppID: ${game.appid}</span>
                        ${confidenceTag}
                    </div>
                </div>
            </div>
        </td>
        <td class="py-2.5 px-3">
            <div class="flex flex-wrap gap-1">
                ${anticheatsText}
            </div>
        </td>
        <td class="py-2.5 px-3 font-mono">
            ${nativeCell}
        </td>
        <td class="py-2.5 px-3">
            ${notesUpdatesHTML}
        </td>
        <td class="py-2.5 px-3 font-mono text-[#8b949e] whitespace-nowrap">
            ${playtimeText}
        </td>
        <td class="py-2.5 px-3 text-right whitespace-nowrap">
            <div class="inline-flex items-center gap-2 text-[11px]">
                <button onclick="openGameDetailModal(${game.appid})" class="px-2 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] text-[#c9d1d9] border border-[#30363d] transition font-medium">
                    Details
                </button>
                <a href="https://store.steampowered.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="text-[#8b949e] hover:text-[#f0f6fc] transition">
                    Store
                </a>
            </div>
        </td>
    </tr>
    `;
}

// Generate clean card HTML
function createGameCardHTML(game) {
    const statusClasses = `status-badge-${game.status}`;
    const playtimeText = game.playtime_hours > 0 ? `${game.playtime_hours} hrs` : 'Unplayed';

    const pdbTier = (game.protondb_tier || 'pending').toLowerCase();
    const pdbBadgeClass = `protondb-badge-${pdbTier}`;
    const pdbConfidence = game.protondb_confidence ? ` (${game.protondb_confidence})` : '';
    const pdbBadge = `<a href="https://www.protondb.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="px-1.5 py-0.5 rounded text-[11px] font-mono capitalize ${pdbBadgeClass}" title="ProtonDB Tier: ${pdbTier.toUpperCase()}${pdbConfidence}">Proton: ${pdbTier}</a>`;

    const deckBadge = getDeckBadge(game.deck_category, game.deck_category_name);

    const anticheatBadges = (game.anticheats && game.anticheats.length > 0)
        ? game.anticheats.map(ac => `<span class="px-1.5 py-0.5 rounded text-[11px] bg-[#21262d] text-[#c9d1d9] border border-[#30363d]">${escapeHTML(ac)}</span>`).join('')
        : `<span class="px-1.5 py-0.5 rounded text-[11px] bg-[#0d1117] text-[#6e7681] border border-[#21262d]">None tracked</span>`;

    const nativeBadge = game.native
        ? `<span class="px-1.5 py-0.5 rounded text-[11px] bg-[#2ea043]/15 text-[#3fb950] border border-[#2ea043]/30 font-mono">Native Linux</span>`
        : `<span class="px-1.5 py-0.5 rounded text-[11px] bg-[#21262d] text-[#8b949e] border border-[#30363d] font-mono">Proton/Wine</span>`;

    const notesCount = game.notes ? game.notes.length : 0;
    const updatesCount = game.updates ? game.updates.length : 0;
    const notesBadge = notesCount > 0
        ? `<button onclick="openGameDetailModal(${game.appid})" class="px-1.5 py-0.5 rounded text-[11px] bg-[#1f6feb]/15 text-[#58a6ff] border border-[#1f6feb]/30 font-mono hover:bg-[#1f6feb]/30 transition">${notesCount} note${notesCount > 1 ? 's' : ''}</button>`
        : '';
    const updatesBadge = updatesCount > 0
        ? `<button onclick="openGameDetailModal(${game.appid})" class="px-1.5 py-0.5 rounded text-[11px] bg-[#a371f7]/15 text-[#bc8cff] border border-[#a371f7]/30 font-mono hover:bg-[#a371f7]/30 transition">${updatesCount} update${updatesCount > 1 ? 's' : ''}</button>`
        : '';

    let confidenceBadge = '';
    if (activeScanMode === 'wishlist' && game.buying_confidence) {
        confidenceBadge = `<span class="px-1.5 py-0.5 rounded text-[11px] font-mono font-semibold ${getConfidenceBadgeClass(game.buying_confidence)}">${escapeHTML(game.buying_confidence)}</span>`;
    }

    // Notes preview (first note)
    let notesHTML = '';
    if (game.notes && game.notes.length > 0) {
        const noteItems = game.notes.slice(0, 1).map(n => {
            const text = Array.isArray(n) ? n[0] : String(n);
            const link = Array.isArray(n) && n[1] ? n[1] : null;
            if (link && isSafeUrl(link)) {
                return `<li class="truncate"><a href="${escapeHTML(link)}" target="_blank" rel="noopener noreferrer" class="hover:underline text-[#58a6ff]">${escapeHTML(text)}</a></li>`;
            }
            return `<li class="truncate">• ${escapeHTML(text)}</li>`;
        }).join('');
        notesHTML = `<ul class="text-[11px] text-[#8b949e] space-y-0.5 mt-2 bg-[#0d1117] p-2 rounded border border-[#21262d]">${noteItems}</ul>`;
    }

    return `
    <div class="game-card bg-[#161b22] rounded-lg border border-[#30363d] overflow-hidden flex flex-col justify-between shadow-sm">
        <div class="relative h-24 w-full bg-[#0d1117] overflow-hidden border-b border-[#21262d] cursor-pointer" onclick="openGameDetailModal(${game.appid})">
            <img
                src="${game.header_url}"
                alt="${escapeHTML(game.name)}"
                class="w-full h-full object-cover hover:scale-105 transition duration-300"
                loading="lazy"
                onerror="this.style.display='none'"
            >
            <div class="absolute top-2 right-2 flex items-center gap-1">
                <span class="px-2 py-0.5 rounded text-xs font-semibold font-mono shadow ${statusClasses}">
                    ${game.status}
                </span>
            </div>
            <div class="absolute bottom-1.5 left-2 text-[10px] px-1.5 py-0.5 rounded bg-[#0d1117]/90 text-[#8b949e] font-mono border border-[#30363d]">
                AppID: ${game.appid}
            </div>
        </div>

        <div class="p-3 flex-grow flex flex-col justify-between space-y-2.5">
            <div>
                <h4 class="text-xs font-bold text-[#f0f6fc] line-clamp-1 hover:text-[#58a6ff] transition cursor-pointer" onclick="openGameDetailModal(${game.appid})">
                    ${escapeHTML(game.name)}
                </h4>
                <div class="flex flex-wrap items-center gap-1 mt-1.5">
                    ${pdbBadge}
                    ${deckBadge}
                    ${anticheatBadges}
                    ${nativeBadge}
                    ${confidenceBadge}
                    ${notesBadge}
                    ${updatesBadge}
                </div>
                ${notesHTML}
            </div>

            <div class="pt-2 border-t border-[#21262d] flex items-center justify-between text-[11px] text-[#8b949e]">
                <span class="font-mono text-[#8b949e]">${playtimeText}</span>
                <div class="flex items-center gap-2">
                    <button onclick="openGameDetailModal(${game.appid})" class="px-2 py-0.5 rounded bg-[#21262d] hover:bg-[#30363d] text-[#c9d1d9] border border-[#30363d] transition font-medium">
                        Details
                    </button>
                    <span>&bull;</span>
                    <a href="https://store.steampowered.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="hover:text-[#f0f6fc] transition">
                        Store
                    </a>
                </div>
            </div>
        </div>
    </div>
    `;
}

// Debounced input search
function onSearchInput(event) {
    clearTimeout(searchDebounceTimeout);
    searchDebounceTimeout = setTimeout(() => {
        activeSearchQuery = event.target.value.trim();
        filterAndRenderGames();
    }, 150);
}

// Status filter pill click
function selectStatusFilter(status) {
    activeStatusFilter = status;

    document.querySelectorAll('.status-pill').forEach(pill => {
        if (pill.id !== 'pill-deck-verified') {
            pill.classList.remove('active-pill');
        }
    });

    const targetPillId = status === 'ALL' ? 'pill-all' : `pill-${status.toLowerCase()}`;
    const targetPill = document.getElementById(targetPillId);
    if (targetPill) {
        targetPill.classList.add('active-pill');
    }

    filterAndRenderGames();
}

function onAntiCheatFilterChange(event) {
    activeAntiCheatFilter = event.target.value;
    filterAndRenderGames();
}

function selectProtonDBFilter(tier) {
    activeProtonDBFilter = activeProtonDBFilter === tier ? '' : tier;
    const select = document.getElementById('protondb-filter');
    if (select) {
        select.value = activeProtonDBFilter;
    }
    filterAndRenderGames();
}

function onProtonDBFilterChange(event) {
    activeProtonDBFilter = event.target.value;
    filterAndRenderGames();
}

function selectDeckFilter(category) {
    activeDeckFilter = activeDeckFilter === category ? '' : category;
    const select = document.getElementById('deck-filter');
    if (select) select.value = activeDeckFilter;

    const pill = document.getElementById('pill-deck-verified');
    if (pill) {
        if (activeDeckFilter === 'Verified') {
            pill.classList.add('active-pill');
        } else {
            pill.classList.remove('active-pill');
        }
    }
    filterAndRenderGames();
}

function onDeckFilterChange(event) {
    activeDeckFilter = event.target.value;
    const pill = document.getElementById('pill-deck-verified');
    if (pill) {
        if (activeDeckFilter === 'Verified') {
            pill.classList.add('active-pill');
        } else {
            pill.classList.remove('active-pill');
        }
    }
    filterAndRenderGames();
}

function selectWishlistConfidenceFilter(conf) {
    activeWishlistConfidenceFilter = activeWishlistConfidenceFilter === conf ? '' : conf;
    filterAndRenderGames();
}

function onFeatureFilterChange(event) {
    activeFeatureFilter = event.target.value;
    filterAndRenderGames();
}

function handleColumnSort(column) {
    if (currentSortColumn === column) {
        currentSortDirection = currentSortDirection === 'asc' ? 'desc' : 'asc';
    } else {
        currentSortColumn = column;
        currentSortDirection = (column === 'playtime' || column === 'notes') ? 'desc' : 'asc';
    }
    updateSortIndicators();
    syncSortDropdown();
    filterAndRenderGames();
}

function updateSortIndicators() {
    const columns = ['status', 'protondb', 'deck', 'name', 'anticheats', 'native', 'notes', 'playtime'];
    columns.forEach(col => {
        const el = document.getElementById(`col-sort-${col}`);
        if (!el) return;
        if (col === currentSortColumn) {
            el.textContent = currentSortDirection === 'asc' ? '▲' : '▼';
            el.className = 'text-[10px] text-[#e95420] font-bold';
        } else {
            el.textContent = '↕';
            el.className = 'text-[10px] text-[#6e7681]';
        }
    });
}

function syncSortDropdown() {
    const sel = document.getElementById('sort-select');
    if (!sel) return;
    if (currentSortColumn === 'status') {
        sel.value = currentSortDirection === 'asc' ? 'status_priority' : 'status_supported';
    } else if (currentSortColumn === 'protondb') {
        sel.value = currentSortDirection === 'asc' ? 'protondb_tier' : 'protondb_borked';
    } else if (currentSortColumn === 'deck') {
        sel.value = 'deck_verified';
    } else if (currentSortColumn === 'playtime' && currentSortDirection === 'desc') {
        sel.value = 'playtime_desc';
    } else if (currentSortColumn === 'name' && currentSortDirection === 'asc') {
        sel.value = 'name_asc';
    }
}

function onSortChange(event) {
    activeSortOrder = event.target.value;
    if (activeSortOrder === 'status_priority') {
        currentSortColumn = 'status';
        currentSortDirection = 'asc';
    } else if (activeSortOrder === 'status_supported') {
        currentSortColumn = 'status';
        currentSortDirection = 'desc';
    } else if (activeSortOrder === 'protondb_tier') {
        currentSortColumn = 'protondb';
        currentSortDirection = 'asc';
    } else if (activeSortOrder === 'deck_verified') {
        currentSortColumn = 'deck';
        currentSortDirection = 'asc';
    } else if (activeSortOrder === 'protondb_borked') {
        currentSortColumn = 'protondb';
        currentSortDirection = 'desc';
    } else if (activeSortOrder === 'playtime_desc') {
        currentSortColumn = 'playtime';
        currentSortDirection = 'desc';
    } else if (activeSortOrder === 'name_asc') {
        currentSortColumn = 'name';
        currentSortDirection = 'asc';
    }
    updateSortIndicators();
    filterAndRenderGames();
}

function resetFilters() {
    activeStatusFilter = 'ALL';
    activeSearchQuery = '';
    activeAntiCheatFilter = '';
    activeProtonDBFilter = '';
    activeDeckFilter = '';
    activeWishlistConfidenceFilter = '';
    activeFeatureFilter = '';
    activeSortOrder = 'status_priority';
    currentSortColumn = 'status';
    currentSortDirection = 'asc';

    document.getElementById('client-search').value = '';
    document.getElementById('anticheat-filter').value = '';
    const pdbFilter = document.getElementById('protondb-filter');
    if (pdbFilter) pdbFilter.value = '';
    const dFilter = document.getElementById('deck-filter');
    if (dFilter) dFilter.value = '';
    const featFilter = document.getElementById('feature-filter');
    if (featFilter) featFilter.value = '';
    document.getElementById('sort-select').value = 'status_priority';

    const pillDeck = document.getElementById('pill-deck-verified');
    if (pillDeck) pillDeck.classList.remove('active-pill');

    updateSortIndicators();
    selectStatusFilter('ALL');
}

// Export scanned report
function exportData(format) {
    if (!currentScanData || !currentScanData.games) return;

    const steamid = currentScanData.steamid;

    if (format === 'json') {
        const jsonStr = JSON.stringify(currentScanData, null, 2);
        downloadFile(jsonStr, `steam_anticheat_${steamid}.json`, 'application/json');
    } else if (format === 'csv') {
        const headers = ['AppID', 'Name', 'AntiCheatStatus', 'ProtonDBTier', 'SteamDeck', 'AntiCheats', 'Native', 'PlaytimeHours'];
        const rows = currentScanData.games.map(g => [
            g.appid,
            `"${g.name.replace(/"/g, '""')}"`,
            g.status,
            g.protondb_tier || 'pending',
            g.deck_category_name || 'Untested',
            `"${(g.anticheats || []).join('; ')}"`,
            g.native ? 'Yes' : 'No',
            g.playtime_hours
        ]);
        const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
        downloadFile(csvContent, `steam_anticheat_${steamid}.csv`, 'text/csv');
    }
}

function downloadFile(content, filename, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
}

// Loading state
function setLoading(isLoading) {
    const btn = document.getElementById('scan-button');
    const spinner = document.getElementById('button-spinner');
    const text = document.getElementById('button-text');

    if (isLoading) {
        if (btn) btn.disabled = true;
        if (spinner) spinner.classList.remove('hidden');
        if (text) text.textContent = 'Checking...';
    } else {
        if (btn) btn.disabled = false;
        if (spinner) spinner.classList.add('hidden');
        if (text) text.textContent = activeScanMode === 'wishlist' ? 'Check Wishlist' : 'Check Library';
    }
}

// Alert banner
function showAlert(title, message, type = 'warning', actions = []) {
    const banner = document.getElementById('alert-banner');
    const titleEl = document.getElementById('alert-title');
    const msgEl = document.getElementById('alert-message');
    const actionsEl = document.getElementById('alert-actions');

    titleEl.textContent = title;
    msgEl.textContent = message;

    if (type === 'error') {
        banner.className = 'rounded-lg border border-[#f85149]/40 bg-[#f85149]/10 text-[#f85149] p-3 text-xs';
    } else {
        banner.className = 'rounded-lg border border-[#d29922]/40 bg-[#d29922]/10 text-[#d29922] p-3 text-xs';
    }

    actionsEl.innerHTML = '';
    actions.forEach(act => {
        const btn = document.createElement('button');
        btn.className = 'px-2.5 py-1 rounded bg-[#21262d] border border-[#30363d] text-xs text-[#c9d1d9] hover:bg-[#30363d] transition';
        btn.textContent = act.text;
        btn.setAttribute('onclick', act.action);
        actionsEl.appendChild(btn);
    });

    banner.classList.remove('hidden');
}

function dismissAlert() {
    document.getElementById('alert-banner').classList.add('hidden');
}

function showPrivacyHelpModal() {
    disableBodyScroll();
    document.getElementById('privacy-help-modal').classList.remove('hidden');
}
function closePrivacyHelpModal() {
    document.getElementById('privacy-help-modal').classList.add('hidden');
    enableBodyScroll();
}

// HTML escape
function escapeHTML(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

// Safe URL protocol validator
function isSafeUrl(urlStr) {
    if (!urlStr) return false;
    try {
        const parsed = new URL(urlStr, window.location.origin);
        return parsed.protocol === 'https:' || parsed.protocol === 'http:';
    } catch {
        return false;
    }
}

// Toast notifications
function showToast(message, type = 'info') {
    const container = document.getElementById('toast-container');
    if (!container) return;

    const toast = document.createElement('div');
    const colorClasses = type === 'success'
        ? 'bg-[#238636] text-white border-[#2ea043]'
        : type === 'error'
        ? 'bg-[#da3633] text-white border-[#f85149]'
        : 'bg-[#161b22] text-[#c9d1d9] border-[#30363d]';

    toast.className = `pointer-events-auto px-3.5 py-2 rounded-lg border shadow-lg text-xs font-medium flex items-center gap-2 transition-all duration-300 transform translate-y-2 opacity-0 ${colorClasses}`;
    toast.innerHTML = `<span>${escapeHTML(message)}</span>`;

    container.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.remove('translate-y-2', 'opacity-0');
    });

    setTimeout(() => {
        toast.classList.add('opacity-0', 'translate-y-2');
        setTimeout(() => {
            if (toast.parentNode) {
                toast.parentNode.removeChild(toast);
            }
        }, 300);
    }, 3500);
}

// Open and render game detail modal with notes and timeline
async function openGameDetailModal(appid) {
    disableBodyScroll();
    const numericAppid = Number(appid);
    const localGame = currentScanData?.games?.find(g => g.appid === numericAppid);

    if (localGame) {
        renderGameDetailModal(localGame);
        return;
    }

    if (numericAppid <= 0) {
        enableBodyScroll();
        return;
    }

    try {
        const res = await fetch(`/api/game/${numericAppid}`);
        if (!res.ok) {
            showToast(`Could not load details for game ${numericAppid}`, 'error');
            enableBodyScroll();
            return;
        }
        const game = await res.json();
        renderGameDetailModal(game);
    } catch (err) {
        showToast('Error loading game details', 'error');
        enableBodyScroll();
    }
}

function renderGameDetailModal(game) {
    const modal = document.getElementById('game-detail-modal');
    if (!modal) return;

    // Header banner
    const headerImg = document.getElementById('modal-game-header');
    if (headerImg) {
        const fallbackArtwork = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='460' height='215' viewBox='0 0 460 215'><rect width='460' height='215' fill='%23161b22'/><rect x='1' y='1' width='458' height='213' fill='none' stroke='%2330363d'/><text x='50%25' y='50%25' dominant-baseline='middle' text-anchor='middle' fill='%238b949e' font-family='sans-serif' font-size='15' font-weight='600'>Non-Steam Title</text></svg>";
        headerImg.src = game.header_url || (game.appid > 0 ? `https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/${game.appid}/header.jpg` : fallbackArtwork);
        headerImg.alt = escapeHTML(game.name || 'Game Banner');
    }

    // Status badge
    const statusBadge = document.getElementById('modal-status-badge');
    const status = game.status || 'Unlisted';
    if (statusBadge) {
        statusBadge.className = `px-2 py-0.5 rounded text-xs font-semibold font-mono shadow status-badge-${status}`;
        statusBadge.textContent = status;
    }

    // ProtonDB badge
    const pdbBadge = document.getElementById('modal-protondb-badge');
    const pdbTier = (game.protondb_tier || (game.protondb && game.protondb.tier) || 'pending').toLowerCase();
    if (pdbBadge) {
        pdbBadge.className = `px-2 py-0.5 rounded text-xs font-semibold font-mono shadow capitalize protondb-badge-${pdbTier}`;
        pdbBadge.textContent = `ProtonDB: ${pdbTier}`;
    }

    // Steam Deck badge
    const deckCat = game.deck_category !== undefined && game.deck_category !== null ? Number(game.deck_category) : 0;
    const deckName = game.deck_category_name || (deckCat === 3 ? 'Verified' : deckCat === 2 ? 'Playable' : deckCat === 1 ? 'Unsupported' : 'Untested');
    const modalDeckBadge = document.getElementById('modal-deck-badge');
    if (modalDeckBadge) {
        const clsMap = { 3: 'deck-badge-verified', 2: 'deck-badge-playable', 1: 'deck-badge-unsupported', 0: 'deck-badge-untested' };
        modalDeckBadge.className = `px-2 py-0.5 rounded text-xs font-semibold font-mono shadow ${clsMap[deckCat] || 'deck-badge-untested'}`;
        modalDeckBadge.textContent = `Deck: ${deckName}`;
    }

    // Title & AppID
    const titleEl = document.getElementById('modal-game-title');
    if (titleEl) titleEl.textContent = game.name || (game.appid > 0 ? `AppID ${game.appid}` : 'Imported Game');

    const appidEl = document.getElementById('modal-appid-text');
    if (appidEl) {
        let text = game.appid > 0 ? `Steam AppID: ${game.appid}` : 'Imported Non-Steam Title';
        if (game.playtime_hours !== undefined && game.playtime_hours > 0) {
            text += ` • ${game.playtime_hours} hrs played`;
        }
        appidEl.textContent = text;
    }

    // Anti-Cheats
    const acEl = document.getElementById('modal-anticheats');
    if (acEl) {
        const acs = game.anticheats || [];
        acEl.textContent = acs.length > 0 ? acs.join(', ') : 'None tracked / Clean';
    }

    // Native execution
    const nativeEl = document.getElementById('modal-native-status');
    if (nativeEl) {
        if (game.native) {
            nativeEl.textContent = 'Native Linux Client';
            nativeEl.className = 'font-semibold text-[#2ea043] text-xs';
        } else {
            nativeEl.textContent = 'Runs via Proton / Wine';
            nativeEl.className = 'font-semibold text-[#8b949e] text-xs';
        }
    }

    // ProtonDB Score
    const pdbScoreEl = document.getElementById('modal-protondb-score');
    if (pdbScoreEl) {
        const score = game.protondb_score || (game.protondb && game.protondb.score);
        const confidence = game.protondb_confidence || (game.protondb && game.protondb.confidence);
        if (score !== undefined && score !== null && score > 0) {
            pdbScoreEl.textContent = `${score}/100 (${confidence || 'tier rating'})`;
        } else {
            pdbScoreEl.textContent = pdbTier.toUpperCase();
        }
    }

    // Steam Deck Status
    const deckStatusEl = document.getElementById('modal-deck-status');
    if (deckStatusEl) {
        deckStatusEl.textContent = deckName;
        deckStatusEl.className = `font-semibold text-xs ${deckCat === 3 ? 'text-[#2ea043]' : deckCat === 2 ? 'text-[#d29922]' : deckCat === 1 ? 'text-[#f85149]' : 'text-[#8b949e]'}`;
    }

    // AWACY Updated Date
    const dateEl = document.getElementById('modal-date-changed');
    if (dateEl) {
        const dateChanged = game.date_changed || game.dateChanged || '—';
        dateEl.textContent = dateChanged;
    }

    // Steam Deck Verification Tests (Category A)
    const deckStatusText = document.getElementById('modal-deck-status-text');
    if (deckStatusText) deckStatusText.textContent = `Category ${deckCat} • ${deckName}`;
    const testsContainer = document.getElementById('modal-deck-tests-container');
    if (testsContainer) {
        const tests = game.deck_test_results || [];
        if (tests.length > 0) {
            testsContainer.innerHTML = tests.map(t => {
                const isPass = t.display === 1;
                const isWarning = t.display === 2;
                const isFail = t.display === 3;
                const icon = isPass ? '✓' : isWarning ? '⚠' : isFail ? '✕' : 'ℹ';
                const color = isPass ? 'text-[#2ea043]' : isWarning ? 'text-[#d29922]' : isFail ? 'text-[#f85149]' : 'text-[#8b949e]';
                const token = t.loc_token ? t.loc_token.replace(/^#SteamDeckVerified_TestResult_/, '').replace(/_/g, ' ') : 'Compatibility test';
                return `
                <div class="flex items-center gap-2 p-2 bg-[#0d1117] rounded border border-[#21262d] text-xs">
                    <span class="${color} font-mono font-bold w-4 text-center">${icon}</span>
                    <span class="text-[#c9d1d9] capitalize">${escapeHTML(token)}</span>
                </div>
                `;
            }).join('');
        } else {
            testsContainer.innerHTML = `<div class="p-2.5 bg-[#0d1117] rounded border border-[#21262d] text-[#8b949e] italic text-xs">No granular Valve test checklist results available for this title.</div>`;
        }
    }

    // Initialize Launch Options & Tweak Generator (Category B)
    const acs = game.anticheats || [];
    const hasEAC = acs.some(ac => ac.toLowerCase().includes('easy') || ac.toLowerCase().includes('eac')) || [976730, 1245620].includes(Number(game.appid));
    const btnNoeac = document.getElementById('btn-tweak-noeac');
    if (btnNoeac) {
        if (hasEAC) {
            btnNoeac.classList.remove('opacity-40');
            btnNoeac.title = 'Recommended for this game: EAC bypass flag (-noeac)';
        } else {
            btnNoeac.classList.add('opacity-70');
            btnNoeac.title = 'EAC bypass flag';
        }
    }

    // Reset tweak checkboxes
    ['tweak-gamemode', 'tweak-mangohud', 'tweak-gamescope', 'tweak-protonlog', 'tweak-nvapi', 'tweak-dxr', 'tweak-noeac']
        .forEach(id => {
            const el = document.getElementById(id);
            if (el) el.checked = false;
        });
    updateGeneratedLaunchOptions();

    // Notes & Workarounds
    const notesCountEl = document.getElementById('modal-notes-count');
    const notesContainer = document.getElementById('modal-notes-container');
    const notes = game.notes || [];
    if (notesCountEl) notesCountEl.textContent = `${notes.length} note${notes.length !== 1 ? 's' : ''}`;
    if (notesContainer) {
        if (notes.length > 0) {
            notesContainer.innerHTML = notes.map(n => {
                let text = '';
                let link = null;
                if (Array.isArray(n)) {
                    text = n[0] || '';
                    link = n[1] || null;
                } else if (typeof n === 'object' && n !== null) {
                    text = n.text || n.note || JSON.stringify(n);
                    link = n.url || n.link || null;
                } else {
                    text = String(n);
                }
                const safeLink = (link && isSafeUrl(link)) ? link : null;
                return `
                <div class="p-3 bg-[#0d1117] rounded-lg border border-[#21262d] space-y-1">
                    <p class="text-[#c9d1d9] leading-relaxed text-xs">${escapeHTML(text)}</p>
                    ${safeLink ? `<div class="pt-0.5"><a href="${escapeHTML(safeLink)}" target="_blank" rel="noopener noreferrer" class="inline-flex items-center gap-1 text-[#58a6ff] hover:underline text-[11px] font-mono break-all">Reference & Guide ↗</a></div>` : ''}
                </div>
                `;
            }).join('');
        } else {
            notesContainer.innerHTML = `<div class="p-3 bg-[#0d1117] rounded-lg border border-[#21262d] text-[#8b949e] italic text-xs">No specific workaround or community notes recorded for this title.</div>`;
        }
    }

    // Status Timeline & Updates
    const updatesCountEl = document.getElementById('modal-updates-count');
    const updatesContainer = document.getElementById('modal-updates-container');
    const updates = game.updates || [];
    if (updatesCountEl) updatesCountEl.textContent = `${updates.length} event${updates.length !== 1 ? 's' : ''}`;
    if (updatesContainer) {
        if (updates.length > 0) {
            updatesContainer.innerHTML = updates.map(upd => {
                let name = '';
                let date = '';
                let ref = '';
                if (typeof upd === 'object' && upd !== null) {
                    name = upd.name || 'Status Update';
                    date = upd.date || '';
                    ref = upd.reference || '';
                } else {
                    name = String(upd);
                }
                const safeRef = (ref && isSafeUrl(ref)) ? ref : null;
                return `
                <div class="relative pl-5 pb-3.5 border-l-2 border-[#30363d] last:border-l-0 last:pb-0">
                    <div class="absolute -left-[5px] top-1.5 w-2 h-2 rounded-full bg-[#bc8cff]"></div>
                    <div class="flex items-baseline justify-between gap-2">
                        <span class="font-semibold text-[#f0f6fc] text-xs">${escapeHTML(name)}</span>
                        ${date ? `<span class="text-[10px] text-[#8b949e] font-mono whitespace-nowrap">${escapeHTML(date)}</span>` : ''}
                    </div>
                    ${safeRef ? `<div class="mt-1"><a href="${escapeHTML(safeRef)}" target="_blank" rel="noopener noreferrer" class="text-[#58a6ff] hover:underline text-[11px] font-mono inline-flex items-center gap-1">Announcement & Source ↗</a></div>` : ''}
                </div>
                `;
            }).join('');
        } else {
            updatesContainer.innerHTML = `<div class="p-3 bg-[#0d1117] rounded-lg border border-[#21262d] text-[#8b949e] italic text-xs">No historical status timeline events recorded for this title.</div>`;
        }
    }

    // Reference & External Links
    const linksContainer = document.getElementById('modal-links-container');
    if (linksContainer) {
        const links = [];
        const slug = game.slug;
        if (slug) {
            links.push(`<a href="https://areweanticheatyet.com/game/${encodeURIComponent(slug)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#c9d1d9] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>AWACY Profile</span> ↗</a>`);
        }
        if (game.appid > 0) {
            links.push(`<a href="https://www.protondb.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#ffd700] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>ProtonDB</span> ↗</a>`);
            links.push(`<a href="https://store.steampowered.com/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#c9d1d9] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>Steam Store</span> ↗</a>`);
            links.push(`<a href="https://steamdb.info/app/${game.appid}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#8b949e] hover:text-[#c9d1d9] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>SteamDB</span> ↗</a>`);
        }

        const refUrl = game.reference;
        if (refUrl && isSafeUrl(refUrl)) {
            links.push(`<a href="${escapeHTML(refUrl)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#58a6ff] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>Official Reference</span> ↗</a>`);
        }
        const siteUrl = game.url;
        if (siteUrl && isSafeUrl(siteUrl)) {
            links.push(`<a href="${escapeHTML(siteUrl)}" target="_blank" rel="noopener noreferrer" class="px-2.5 py-1 bg-[#21262d] hover:bg-[#30363d] text-[#58a6ff] rounded border border-[#30363d] transition font-medium flex items-center gap-1"><span>Game Website</span> ↗</a>`);
        }

        linksContainer.innerHTML = links.join('');
    }

    modal.classList.remove('hidden');
}

function closeGameDetailModal() {
    const modal = document.getElementById('game-detail-modal');
    if (modal) modal.classList.add('hidden');
    enableBodyScroll();
}

// Linux Launch Options & Tweak Generator (Category B)
function updateGeneratedLaunchOptions() {
    const parts = [];

    // Environment variables
    if (document.getElementById('tweak-protonlog')?.checked) {
        parts.push('PROTON_LOG=1');
    }
    if (document.getElementById('tweak-nvapi')?.checked) {
        parts.push('PROTON_ENABLE_NVAPI=1 DXVK_ENABLE_NVAPI=1');
    }
    if (document.getElementById('tweak-dxr')?.checked) {
        parts.push('VKD3D_CONFIG=dxr11,dxr');
    }

    // Gamescope compositing wrapper
    if (document.getElementById('tweak-gamescope')?.checked) {
        parts.push('gamescope -W 1280 -H 800 -r 40 -F fsr -U --');
    }

    // Performance and overlay wrappers
    if (document.getElementById('tweak-mangohud')?.checked) {
        parts.push('mangohud');
    }
    if (document.getElementById('tweak-gamemode')?.checked) {
        parts.push('gamemoderun');
    }

    // Core command placeholder
    parts.push('%command%');

    // Executable command-line arguments
    if (document.getElementById('tweak-noeac')?.checked) {
        parts.push('-noeac');
    }

    const result = parts.join(' ');
    const input = document.getElementById('generated-launch-options');
    if (input) input.value = result;
}

function applyTweakPreset(presetKey) {
    const setCheck = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.checked = val;
    };

    ['tweak-gamemode', 'tweak-mangohud', 'tweak-gamescope', 'tweak-protonlog', 'tweak-nvapi', 'tweak-dxr', 'tweak-noeac']
        .forEach(id => setCheck(id, false));

    if (presetKey === 'deck') {
        setCheck('tweak-gamescope', true);
        setCheck('tweak-mangohud', true);
        setCheck('tweak-gamemode', true);
    } else if (presetKey === 'desktop') {
        setCheck('tweak-gamemode', true);
        setCheck('tweak-mangohud', true);
    } else if (presetKey === 'nvidia') {
        setCheck('tweak-gamemode', true);
        setCheck('tweak-nvapi', true);
        setCheck('tweak-dxr', true);
    } else if (presetKey === 'crash') {
        setCheck('tweak-protonlog', true);
    } else if (presetKey === 'noeac') {
        setCheck('tweak-noeac', true);
    }

    updateGeneratedLaunchOptions();
    showToast(`Applied "${presetKey}" launch options preset`, 'info');
}

async function copyLaunchOptions() {
    const input = document.getElementById('generated-launch-options');
    if (!input) return;
    try {
        await navigator.clipboard.writeText(input.value);
        showToast('Launch options copied to clipboard!', 'success');
    } catch {
        input.select();
        document.execCommand('copy');
        showToast('Launch options copied!', 'success');
    }
}

// Multiplayer Squad Check (Category D)
function openSquadModal() {
    disableBodyScroll();
    const modal = document.getElementById('squad-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    if (currentScanData && currentScanData.steamid && !document.getElementById('squad-input-1').value) {
        document.getElementById('squad-input-1').value = currentScanData.steamid;
    }
}

function closeSquadModal() {
    const modal = document.getElementById('squad-modal');
    if (modal) modal.classList.add('hidden');
    enableBodyScroll();
}

function loadSampleSquad() {
    document.getElementById('squad-input-1').value = 'demo:competitive';
    document.getElementById('squad-input-2').value = 'demo:steamdeck';
    document.getElementById('squad-input-3').value = 'demo:wishlist';
    document.getElementById('squad-input-4').value = '';
    runSquadScan();
}

async function runSquadScan() {
    const inputs = [
        document.getElementById('squad-input-1')?.value.trim(),
        document.getElementById('squad-input-2')?.value.trim(),
        document.getElementById('squad-input-3')?.value.trim(),
        document.getElementById('squad-input-4')?.value.trim()
    ].filter(Boolean);

    if (inputs.length < 2) {
        showToast('Please provide at least 2 squad members to compare.', 'warning');
        return;
    }

    const btn = document.getElementById('squad-scan-btn');
    const btnText = document.getElementById('squad-btn-text');
    if (btn) btn.disabled = true;
    if (btnText) btnText.textContent = 'Comparing Libraries...';

    try {
        const res = await fetch(`/api/squad/scan?queries=${encodeURIComponent(inputs.join(','))}`);
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            showToast(err.detail?.message || err.detail || 'Squad scan failed.', 'error');
            return;
        }

        const data = await res.json();
        renderSquadResults(data);
    } catch {
        showToast('Failed to connect to squad scan server.', 'error');
    } finally {
        if (btn) btn.disabled = false;
        if (btnText) btnText.textContent = 'Run Squad Check';
    }
}

function renderSquadResults(data) {
    const resultsContainer = document.getElementById('squad-results');
    if (!resultsContainer) return;

    // Players strip
    const strip = document.getElementById('squad-players-strip');
    if (strip) {
        strip.innerHTML = data.players.map(p => `
            <div class="flex items-center gap-2 px-2.5 py-1.5 bg-[#0d1117] rounded-lg border border-[#21262d]">
                <img src="${escapeHTML(p.avatar)}" class="w-6 h-6 rounded object-cover" onerror="this.style.display='none'">
                <div>
                    <span class="font-bold text-[#f0f6fc] text-xs block">${escapeHTML(p.personaname)}</span>
                    <span class="text-[10px] text-[#8b949e] font-mono">${p.total_games} games</span>
                </div>
            </div>
        `).join('');
    }

    // Ready list
    const readyCount = document.getElementById('squad-ready-count');
    const readyList = document.getElementById('squad-ready-list');
    if (readyCount) readyCount.textContent = data.squad_ready.length;
    if (readyList) {
        if (data.squad_ready.length > 0) {
            readyList.innerHTML = data.squad_ready.map(g => `
                <div class="flex items-center justify-between p-2 bg-[#0d1117] rounded border border-[#2ea043]/30">
                    <div class="flex items-center gap-2">
                        <img src="${g.header_url}" class="w-10 h-5 object-cover rounded" onerror="this.style.display='none'">
                        <span class="font-medium text-[#f0f6fc] text-xs">${escapeHTML(g.name)}</span>
                    </div>
                    <span class="px-2 py-0.5 rounded text-[10px] font-mono font-semibold status-badge-${g.status}">${g.status}</span>
                </div>
            `).join('');
        } else {
            readyList.innerHTML = `<div class="p-2.5 bg-[#0d1117] rounded border border-[#21262d] text-[#8b949e] italic">No mutual playable games found across all squad members.</div>`;
        }
    }

    // Blocked list
    const blockedCount = document.getElementById('squad-blocked-count');
    const blockedList = document.getElementById('squad-blocked-list');
    if (blockedCount) blockedCount.textContent = data.squad_blocked.length;
    if (blockedList) {
        if (data.squad_blocked.length > 0) {
            blockedList.innerHTML = data.squad_blocked.map(g => `
                <div class="flex items-center justify-between p-2 bg-[#0d1117] rounded border border-[#f85149]/30">
                    <div class="flex items-center gap-2">
                        <img src="${g.header_url}" class="w-10 h-5 object-cover rounded" onerror="this.style.display='none'">
                        <span class="font-medium text-[#f0f6fc] text-xs">${escapeHTML(g.name)}</span>
                    </div>
                    <span class="px-2 py-0.5 rounded text-[10px] font-mono font-semibold status-badge-${g.status}">${g.status} (${(g.anticheats || []).join(', ') || 'Anti-Cheat'})</span>
                </div>
            `).join('');
        } else {
            blockedList.innerHTML = `<div class="p-2.5 bg-[#0d1117] rounded border border-[#21262d] text-[#8b949e] italic">No mutual games are blocked by kernel anti-cheat.</div>`;
        }
    }

    // Partial list
    const partialList = document.getElementById('squad-partial-list');
    if (partialList) {
        if (data.partial_matches.length > 0) {
            partialList.innerHTML = data.partial_matches.map(m => `
                <div class="p-2 bg-[#0d1117] rounded border border-[#21262d] space-y-1">
                    <div class="flex items-center justify-between">
                        <span class="font-semibold text-[#f0f6fc] text-xs">${escapeHTML(m.game.name)}</span>
                        <span class="px-2 py-0.5 rounded text-[10px] font-mono status-badge-${m.game.status}">${m.game.status}</span>
                    </div>
                    <div class="flex items-center gap-1.5 flex-wrap text-[11px] text-[#8b949e]">
                        <span>Owned by:</span>
                        ${m.owners.map(o => `<span class="px-1.5 py-0.2 rounded bg-[#21262d] text-[#2ea043] font-mono text-[10px]">${escapeHTML(o)}</span>`).join('')}
                        <span class="ml-2">Needs to buy:</span>
                        ${m.missing_for.map(mf => `<span class="px-1.5 py-0.2 rounded bg-[#21262d] text-[#f85149] font-mono text-[10px]">${escapeHTML(mf)}</span>`).join('')}
                    </div>
                </div>
            `).join('');
        } else {
            partialList.innerHTML = `<div class="p-2.5 bg-[#0d1117] rounded border border-[#21262d] text-[#8b949e] italic">No partial co-op matches to suggest.</div>`;
        }
    }

    resultsContainer.classList.remove('hidden');
}

// Multi-Store / Plaintext & Heroic Import (Category E)
function openImportModal() {
    disableBodyScroll();
    const modal = document.getElementById('import-modal');
    if (modal) modal.classList.remove('hidden');
}

function closeImportModal() {
    const modal = document.getElementById('import-modal');
    if (modal) modal.classList.add('hidden');
    enableBodyScroll();
}

function switchImportTab(tab) {
    const btnText = document.getElementById('tab-btn-text');
    const btnHeroic = document.getElementById('tab-btn-heroic');
    const contentText = document.getElementById('tab-content-text');
    const contentHeroic = document.getElementById('tab-content-heroic');

    if (tab === 'text') {
        if (btnText) btnText.className = 'pb-2 font-bold text-[#58a6ff] border-b-2 border-[#58a6ff] transition';
        if (btnHeroic) btnHeroic.className = 'pb-2 text-[#8b949e] hover:text-[#f0f6fc] transition';
        if (contentText) contentText.classList.remove('hidden');
        if (contentHeroic) contentHeroic.classList.add('hidden');
    } else {
        if (btnHeroic) btnHeroic.className = 'pb-2 font-bold text-[#bc8cff] border-b-2 border-[#bc8cff] transition';
        if (btnText) btnText.className = 'pb-2 text-[#8b949e] hover:text-[#f0f6fc] transition';
        if (contentHeroic) contentHeroic.classList.remove('hidden');
        if (contentText) contentText.classList.add('hidden');
    }
}

function loadSampleImportText() {
    const ta = document.getElementById('import-text-input');
    if (ta) {
        ta.value = "Counter-Strike 2\nApex Legends\nDestiny 2\nElden Ring\nHalo: The Master Chief Collection\nCyberpunk 2077\nValorant\nFortnite\nRainbow Six Siege";
    }
}

async function submitTextImport() {
    const raw = document.getElementById('import-text-input')?.value || '';
    const titles = raw.split(/[\n,]+/).map(t => t.trim()).filter(Boolean);
    if (titles.length === 0) {
        showToast('Please enter at least one title to import.', 'warning');
        return;
    }

    try {
        const res = await fetch('/api/import/text', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ titles })
        });
        if (!res.ok) {
            showToast('Failed to import text library.', 'error');
            return;
        }
        const data = await res.json();
        closeImportModal();
        renderScanResults(data);
        showToast(`Imported ${data.total_games} games`, 'success');
    } catch {
        showToast('Connection error during import.', 'error');
    }
}

function handleHeroicFileSelect(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    selectedHeroicFile = file;

    const nameEl = document.getElementById('heroic-file-name');
    const submitBtn = document.getElementById('heroic-submit-btn');
    if (nameEl) {
        nameEl.textContent = `Selected: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
        nameEl.classList.remove('hidden');
    }
    if (submitBtn) submitBtn.disabled = false;
}

async function submitHeroicImport() {
    if (!selectedHeroicFile) return;

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            const parsed = JSON.parse(e.target.result);
            const res = await fetch('/api/import/heroic', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ installed: parsed })
            });
            if (!res.ok) {
                showToast('Failed to import Heroic library JSON.', 'error');
                return;
            }
            const data = await res.json();
            closeImportModal();
            renderScanResults(data);
            showToast(`Imported ${data.total_games} Heroic games`, 'success');
        } catch {
            showToast('Invalid JSON file format.', 'error');
        }
    };
    reader.readAsText(selectedHeroicFile);
}

// Social Report Card & SVG Badge (Category G)
let activeCardAvatarImg = null;

function openSocialCardModal() {
    disableBodyScroll();
    const modal = document.getElementById('social-card-modal');
    if (!modal) return;
    modal.classList.remove('hidden');

    activeCardAvatarImg = null;
    const steamid = currentScanData?.steamid || 'demo';
    const badgeUrl = `${window.location.origin}/api/badge/${steamid}.svg`;
    const previewImg = document.getElementById('badge-preview-img');
    const mdInput = document.getElementById('badge-markdown-input');
    if (previewImg) previewImg.src = `/api/badge/${steamid}.svg`;
    if (mdInput) mdInput.value = `[![Linux Anti-Cheat Compatibility](${badgeUrl})](${window.location.origin}/?query=${steamid})`;

    drawSocialReportCard();
}

function closeSocialCardModal() {
    const modal = document.getElementById('social-card-modal');
    if (modal) modal.classList.add('hidden');
    enableBodyScroll();
}

function drawSocialReportCard() {
    const canvas = document.getElementById('social-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const W = 1200;
    const H = 630;
    canvas.width = W;
    canvas.height = H;

    // Background gradient
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, '#0d1117');
    bgGrad.addColorStop(1, '#161b22');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Accent header border
    ctx.fillStyle = '#e95420';
    ctx.fillRect(0, 0, W, 6);

    // Branding header
    ctx.fillStyle = '#e95420';
    ctx.beginPath();
    ctx.arc(60, 60, 8, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = '#f0f6fc';
    ctx.font = 'bold 28px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('CHEATSHEET', 80, 68);

    ctx.fillStyle = '#8b949e';
    ctx.font = '16px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Steam Anti-Cheat & Linux Compatibility Report', 290, 66);

    const data = currentScanData || {
        personaname: 'Sample Gamer',
        steamid: '76561198000000000',
        total_games: 50,
        playable_percentage: 84,
        avatar: null,
        status_counts: { Supported: 25, Running: 15, Broken: 5, Denied: 3, Unlisted: 2 },
        deck_counts: { Verified: 20, Playable: 15, Unsupported: 10, Untested: 5 },
        games: []
    };

    // Card frame
    ctx.fillStyle = '#161b22';
    ctx.strokeStyle = '#30363d';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(50, 100, W - 100, H - 150, 16);
    ctx.fill();
    ctx.stroke();

    // User section with circular avatar
    const avX = 80;
    const avY = 130;
    const avR = 28;

    // Base fallback circle with user initial
    ctx.save();
    ctx.beginPath();
    ctx.arc(avX + avR, avY + avR, avR, 0, Math.PI * 2);
    ctx.closePath();
    ctx.clip();
    const avGrad = ctx.createLinearGradient(avX, avY, avX + avR * 2, avY + avR * 2);
    avGrad.addColorStop(0, '#1f6feb');
    avGrad.addColorStop(1, '#a371f7');
    ctx.fillStyle = avGrad;
    ctx.fillRect(avX, avY, avR * 2, avR * 2);

    const initial = (data.personaname || 'G').trim().charAt(0).toUpperCase();
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(initial, avX + avR, avY + avR);
    ctx.restore();

    // If avatar image is cached or available, draw over fallback
    if (activeCardAvatarImg && activeCardAvatarImg.complete && activeCardAvatarImg.naturalWidth > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(avX + avR, avY + avR, avR, 0, Math.PI * 2);
        ctx.closePath();
        ctx.clip();
        ctx.drawImage(activeCardAvatarImg, avX, avY, avR * 2, avR * 2);
        ctx.restore();
    } else if (data.avatar && !activeCardAvatarImg) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
            activeCardAvatarImg = img;
            drawSocialReportCard();
        };
        img.src = data.avatar;
    }

    // Outer border ring for avatar
    ctx.strokeStyle = '#58a6ff';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(avX + avR, avY + avR, avR, 0, Math.PI * 2);
    ctx.stroke();

    // Username and ID details next to avatar
    const userTextX = avX + avR * 2 + 16;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#f0f6fc';
    ctx.font = 'bold 30px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(data.personaname || 'Steam User', userTextX, 155);

    ctx.fillStyle = '#8b949e';
    ctx.font = '15px monospace';
    ctx.fillText(`ID: ${data.steamid} • ${data.total_games} Total Games`, userTextX, 180);

    // Playability Rate: "X% Linux Ready"
    const rate = data.playable_percentage || 0;
    ctx.fillStyle = '#2ea043';
    ctx.font = 'bold 64px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText(`${rate}%`, 80, 270);

    ctx.fillStyle = '#f0f6fc';
    ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Linux Ready', 225, 242);

    ctx.fillStyle = '#8b949e';
    ctx.font = '15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    ctx.fillText('Anti-cheat engines cleanly working with Proton or native Linux', 225, 267);

    // Segmented Progress Bar
    const barX = 80;
    const barY = 300;
    const barW = W - 160;
    const barH = 20;
    ctx.fillStyle = '#21262d';
    ctx.beginPath();
    ctx.roundRect(barX, barY, barW, barH, 10);
    ctx.fill();

    const total = data.total_games || 1;
    const counts = data.status_counts || {};
    let currentX = barX;

    const segments = [
        { count: counts['Supported'] || 0, color: '#2ea043' },
        { count: counts['Running'] || 0, color: '#1f6feb' },
        { count: counts['Planned'] || 0, color: '#a371f7' },
        { count: counts['Broken'] || 0, color: '#d29922' },
        { count: counts['Denied'] || 0, color: '#f85149' },
        { count: counts['Unlisted'] || 0, color: '#484f58' }
    ];

    segments.forEach(seg => {
        const segW = (seg.count / total) * barW;
        if (segW > 0) {
            ctx.fillStyle = seg.color;
            ctx.fillRect(currentX, barY, segW, barH);
            currentX += segW;
        }
    });

    // Stats Grid
    const statBoxes = [
        { label: 'Supported', count: counts['Supported'] || 0, color: '#2ea043' },
        { label: 'Running', count: counts['Running'] || 0, color: '#58a6ff' },
        { label: 'Broken', count: counts['Broken'] || 0, color: '#d29922' },
        { label: 'Denied', count: counts['Denied'] || 0, color: '#f85149' },
        { label: 'Deck Verified', count: (data.deck_counts && data.deck_counts['Verified']) || 0, color: '#3fb950' }
    ];

    const boxW = (barW - 40) / 5;
    statBoxes.forEach((box, i) => {
        const bx = barX + i * (boxW + 10);
        const by = 345;
        ctx.fillStyle = '#0d1117';
        ctx.strokeStyle = '#21262d';
        ctx.beginPath();
        ctx.roundRect(bx, by, boxW, 70, 8);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#8b949e';
        ctx.font = '12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillText(box.label, bx + 12, by + 25);

        ctx.fillStyle = box.color;
        ctx.font = 'bold 24px monospace';
        ctx.fillText(String(box.count), bx + 12, by + 55);
    });

    // Top Blocked Games list preview
    const blockedGames = (data.games || []).filter(g => g.status === 'Denied' || g.status === 'Broken').slice(0, 3);
    ctx.fillStyle = '#8b949e';
    ctx.font = 'bold 13px monospace';
    ctx.fillText('NOTABLE INCOMPATIBLE TITLES (KERNEL ANTI-CHEAT):', barX, 450);

    if (blockedGames.length > 0) {
        blockedGames.forEach((g, idx) => {
            const gx = barX + idx * (barW / 3);
            ctx.fillStyle = '#f85149';
            ctx.font = '12px monospace';
            ctx.fillText('✕', gx, 475);

            ctx.fillStyle = '#f0f6fc';
            ctx.font = 'bold 14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
            const title = g.name.length > 25 ? g.name.substring(0, 22) + '...' : g.name;
            ctx.fillText(title, gx + 18, 475);

            ctx.fillStyle = '#8b949e';
            ctx.font = '12px monospace';
            ctx.fillText((g.anticheats || []).join(', ') || 'Blocked Engine', gx + 18, 495);
        });
    } else {
        ctx.fillStyle = '#2ea043';
        ctx.font = '14px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
        ctx.fillText('Great news! No known titles blocked by kernel anti-cheat in this sample.', barX, 480);
    }

    // Watermark Footer
    ctx.fillStyle = '#484f58';
    ctx.font = '12px monospace';
    ctx.fillText(`Generated by Cheatsheet Linux Migration Tool • ${new Date().toISOString().split('T')[0]}`, barX, 550);
}

function downloadSocialCardImage() {
    const canvas = document.getElementById('social-canvas');
    if (!canvas) return;
    const a = document.createElement('a');
    a.download = `cheatsheet-report-${currentScanData?.steamid || 'steam'}.png`;
    a.href = canvas.toDataURL('image/png');
    a.click();
    showToast('Report card downloaded!', 'success');
}

async function copySocialCardImage() {
    const canvas = document.getElementById('social-canvas');
    if (!canvas) return;
    try {
        canvas.toBlob(async (blob) => {
            if (!blob) return;
            await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
            showToast('Report card copied to clipboard!', 'success');
        });
    } catch {
        showToast('Clipboard image copying not supported by your browser.', 'warning');
    }
}

async function copyBadgeMarkdown() {
    const input = document.getElementById('badge-markdown-input');
    if (!input) return;
    try {
        await navigator.clipboard.writeText(input.value);
        showToast('Badge Markdown copied!', 'success');
    } catch {
        input.select();
        document.execCommand('copy');
        showToast('Badge Markdown copied!', 'success');
    }
}

// Anti-Cheat News Feed / Recent Updates Modal
async function openRecentUpdatesModal() {
    disableBodyScroll();
    const modal = document.getElementById('recent-updates-modal');
    const listEl = document.getElementById('recent-updates-list');
    if (!modal || !listEl) return;

    modal.classList.remove('hidden');
    listEl.innerHTML = `
        <div class="flex items-center justify-center py-10 text-[#8b949e] gap-2">
            <svg class="w-4 h-4 animate-spin text-[#e95420]" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
            </svg>
            <span>Loading latest community updates from AWACY...</span>
        </div>
    `;

    try {
        const res = await fetch('/api/db/updates?limit=50');
        if (!res.ok) {
            listEl.innerHTML = `<div class="text-center py-8 text-[#f85149]">Failed to load recent updates.</div>`;
            return;
        }
        const data = await res.json();
        const updates = data.updates || [];
        if (updates.length === 0) {
            listEl.innerHTML = `<div class="text-center py-8 text-[#8b949e]">No recent status updates recorded.</div>`;
            return;
        }

        listEl.innerHTML = updates.map(ev => {
            const statusClasses = `status-badge-${ev.status || 'Unlisted'}`;
            const safeRef = isSafeUrl(ev.reference) ? ev.reference : null;
            const acStr = (ev.anticheats && ev.anticheats.length > 0) ? ev.anticheats.join(', ') : 'None tracked';
            return `
            <div class="p-3 bg-[#0d1117] rounded-lg border border-[#21262d] hover:border-[#30363d] transition space-y-1.5">
                <div class="flex items-start justify-between gap-2">
                    <div class="flex items-center gap-2 flex-wrap">
                        <span class="font-bold text-[#f0f6fc] text-xs sm:text-sm">${escapeHTML(ev.game_name)}</span>
                        <span class="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${statusClasses}">${escapeHTML(ev.status)}</span>
                        ${ev.native ? '<span class="px-1.5 py-0.5 rounded text-[10px] font-mono bg-[#2ea043]/15 text-[#3fb950] border border-[#2ea043]/30">Native</span>' : ''}
                    </div>
                    ${ev.date ? `<span class="text-[10px] text-[#8b949e] font-mono whitespace-nowrap">${escapeHTML(ev.date)}</span>` : ''}
                </div>
                <p class="text-xs text-[#c9d1d9] leading-relaxed">${escapeHTML(ev.update_name)}</p>
                <div class="flex items-center justify-between gap-2 pt-1 border-t border-[#21262d]/60 text-[11px] text-[#8b949e]">
                    <span class="font-mono text-[#6e7681]">Anti-Cheat: <span class="text-[#8b949e]">${escapeHTML(acStr)}</span></span>
                    <div class="flex items-center gap-2">
                        ${ev.steam_appid ? `<button onclick="closeRecentUpdatesModal(); openGameDetailModal(${ev.steam_appid})" class="text-[#58a6ff] hover:underline font-mono">View Game Details</button>` : ''}
                        ${safeRef ? `<a href="${escapeHTML(safeRef)}" target="_blank" rel="noopener noreferrer" class="text-[#58a6ff] hover:underline font-mono">Source ↗</a>` : ''}
                    </div>
                </div>
            </div>
            `;
        }).join('');
    } catch (err) {
        listEl.innerHTML = `<div class="text-center py-8 text-[#f85149]">Error fetching timeline updates.</div>`;
    }
}

function closeRecentUpdatesModal() {
    const modal = document.getElementById('recent-updates-modal');
    if (modal) modal.classList.add('hidden');
    enableBodyScroll();
}

// Global window bindings
window.openGameDetailModal = openGameDetailModal;
window.closeGameDetailModal = closeGameDetailModal;
window.openRecentUpdatesModal = openRecentUpdatesModal;
window.closeRecentUpdatesModal = closeRecentUpdatesModal;
window.handleModalBackdropClick = handleModalBackdropClick;
window.handleColumnSort = handleColumnSort;
window.showToast = showToast;
window.showPrivacyHelpModal = showPrivacyHelpModal;
window.closePrivacyHelpModal = closePrivacyHelpModal;
window.selectStatusFilter = selectStatusFilter;
window.selectProtonDBFilter = selectProtonDBFilter;
window.selectDeckFilter = selectDeckFilter;
window.onDeckFilterChange = onDeckFilterChange;
window.selectWishlistConfidenceFilter = selectWishlistConfidenceFilter;
window.onAntiCheatFilterChange = onAntiCheatFilterChange;
window.onProtonDBFilterChange = onProtonDBFilterChange;
window.onFeatureFilterChange = onFeatureFilterChange;
window.onSortChange = onSortChange;
window.resetFilters = resetFilters;
window.setViewMode = setViewMode;
window.handleScan = handleScan;
window.exportData = exportData;
window.dismissAlert = dismissAlert;
window.loadDemo = loadDemo;
window.retryLastScan = retryLastScan;
window.setScanMode = setScanMode;
window.applyTweakPreset = applyTweakPreset;
window.updateGeneratedLaunchOptions = updateGeneratedLaunchOptions;
window.copyLaunchOptions = copyLaunchOptions;
window.openSquadModal = openSquadModal;
window.closeSquadModal = closeSquadModal;
window.loadSampleSquad = loadSampleSquad;
window.runSquadScan = runSquadScan;
window.openImportModal = openImportModal;
window.closeImportModal = closeImportModal;
window.switchImportTab = switchImportTab;
window.loadSampleImportText = loadSampleImportText;
window.submitTextImport = submitTextImport;
window.handleHeroicFileSelect = handleHeroicFileSelect;
window.submitHeroicImport = submitHeroicImport;
window.openSocialCardModal = openSocialCardModal;
window.closeSocialCardModal = closeSocialCardModal;
window.downloadSocialCardImage = downloadSocialCardImage;
window.copySocialCardImage = copySocialCardImage;
window.copyBadgeMarkdown = copyBadgeMarkdown;

