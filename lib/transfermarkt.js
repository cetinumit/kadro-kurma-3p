// Dual-Engine Transfermarkt Data Layer:
// - Official unthrottled tmapi-alpha.transfermarkt.technology JSON API (works everywhere: Render, Railway, Windows, Linux)
// - Direct ceapi/performance-game when accessible (residential IP)
// - Automatic cloud fallback via queued transfermarkt-api.fly.dev JSON API (zero bot gate on Render/cloud!)
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.join(__dirname, '..', 'cache');
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

const memCache = new Map();
const seniorNatClubCache = new Map(); // clubId -> boolean

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const FLY_BASE = 'https://transfermarkt-api.fly.dev';
const TMAPI_BASE = 'https://tmapi-alpha.transfermarkt.technology';

// Remember if direct www.transfermarkt.com.tr is behind Human Verification on this host (e.g. cloud IP)
let directWebBlocked = process.env.NODE_ENV === 'production';

// Friendly sequential queue for transfermarkt-api.fly.dev (respects 2 req / 3s rate limit smoothly)
let flyQueue = Promise.resolve();
let lastFlyTs = 0;

function flyFetchJson(endpoint) {
  const task = flyQueue.then(async () => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const wait = Math.max(0, 1600 - (Date.now() - lastFlyTs));
      if (wait > 0) await new Promise(r => setTimeout(r, wait));
      lastFlyTs = Date.now();
      const raw = await curlFetch(`${FLY_BASE}${endpoint}`, 18);
      if (!raw) throw new Error('Boş yanıt');
      let json;
      try {
        json = JSON.parse(raw);
      } catch {
        throw new Error('Transfermarkt API geçersiz JSON döndürdü');
      }
      if (json && typeof json.error === 'string' && /rate limit/i.test(json.error)) {
        await new Promise(r => setTimeout(r, 2200));
        continue;
      }
      return json;
    }
    throw new Error('Transfermarkt API yoğun, lütfen 2 saniye sonra tekrar deneyin.');
  });
  flyQueue = task.catch(() => {});
  return task;
}

async function curlFetch(url, timeoutSec = 15) {
  const isWin = process.platform === 'win32';
  const bin = isWin ? 'curl.exe' : 'curl';
  const args = [
    '-4',
    ...(isWin ? ['--ssl-no-revoke'] : []),
    '--max-time', String(timeoutSec),
    '-sS', '-L',
    '-A', UA,
    '-H', 'Accept-Language: tr-TR,tr;q=0.9,en;q=0.8',
    url,
  ];
  try {
    return await new Promise((resolve, reject) => {
      execFile(
        bin,
        args,
        { maxBuffer: 25 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) return reject(new Error(stderr || err.message));
          resolve(stdout.toString('utf8'));
        }
      );
    });
  } catch (curlErr) {
    if (!isWin && typeof fetch === 'function') {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutSec * 1000);
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': UA, 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8' },
          signal: controller.signal,
        });
        return await resp.text();
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(`Transfermarkt bağlantı hatası: ${curlErr.message}`);
  }
}

function isBotGate(html) {
  return !html || html.includes('<title>Human Verification</title>') || html.includes('aws-waf') || html.length < 3500;
}

function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function readDiskCache(key, maxAgeMs = 1000 * 60 * 60 * 24 * 7) {
  if (memCache.has(key)) return memCache.get(key);
  const p = path.join(CACHE_DIR, `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  if (fs.existsSync(p)) {
    try {
      const stat = fs.statSync(p);
      if (Date.now() - stat.mtimeMs < maxAgeMs) {
        const val = JSON.parse(fs.readFileSync(p, 'utf8'));
        memCache.set(key, val);
        return val;
      }
    } catch {}
  }
  return null;
}

function writeDiskCache(key, val) {
  memCache.set(key, val);
  const p = path.join(CACHE_DIR, `${key.replace(/[^a-zA-Z0-9_-]/g, '_')}.json`);
  try {
    fs.writeFileSync(p, JSON.stringify(val), 'utf8');
  } catch {}
}

// Batch-enrich clubs via unthrottled tmapi-alpha
async function fetchTmapiClubsMap(ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const map = new Map();
  if (!uniq.length) return map;
  try {
    const qs = uniq.map(id => `ids[]=${encodeURIComponent(id)}`).join('&');
    const raw = await curlFetch(`${TMAPI_BASE}/clubs?${qs}`, 12);
    const json = JSON.parse(raw);
    for (const c of (json.data || [])) {
      map.set(String(c.id), c);
    }
  } catch {}
  return map;
}

// Batch-enrich players via unthrottled tmapi-alpha
async function fetchTmapiPlayersMap(ids) {
  const uniq = [...new Set(ids.filter(Boolean).map(String))];
  const map = new Map();
  if (!uniq.length) return map;
  try {
    const qs = uniq.map(id => `ids[]=${encodeURIComponent(id)}`).join('&');
    const raw = await curlFetch(`${TMAPI_BASE}/players?${qs}`, 12);
    const json = JSON.parse(raw);
    for (const p of (json.data || [])) {
      map.set(String(p.id), p);
    }
  } catch {}
  return map;
}

// ---------------- CLUB SEARCH ----------------
async function searchClubs(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const cacheKey = 'search_club_v2_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24);
  if (cached && cached.length > 0) return cached;

  let results = [];
  if (!directWebBlocked) {
    try {
      const html = await curlFetch(
        `https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`
      );
      if (isBotGate(html)) {
        directWebBlocked = true;
      } else {
        results = parseClubsFromHtml(html);
      }
    } catch {
      directWebBlocked = true;
    }
  }

  if (results.length === 0) {
    // Cloud JSON API (transfermarkt-api.fly.dev + tmapi-alpha enrichment)
    const data = await flyFetchJson(`/clubs/search/${encodeURIComponent(q)}`);
    const rawClubs = (data && data.results ? data.results : []).slice(0, 12);
    const tmMap = await fetchTmapiClubsMap(rawClubs.map(c => c.id));
    results = rawClubs.map(c => {
      const tm = tmMap.get(String(c.id));
      const bd = (tm && tm.baseDetails) || {};
      return {
        id: String(c.id),
        name: (tm && tm.name) || c.name,
        leagueName: bd.primaryCompetitionId || c.country || '',
        leagueId: bd.primaryCompetitionId || '',
        countryName: c.country || '',
        countryId: Number(bd.countryId || 0),
        logo: `https://img.a.transfermarkt.technology/wappen/medium/${c.id}.png`,
      };
    });
  }

  if (results.length > 0) writeDiskCache(cacheKey, results);
  return results;
}

function parseClubsFromHtml(html) {
  const boxes = html.split('<div class="box">');
  const clubBox = boxes.find(b => /<h2[^>]*>[\s\S]*?(?:Kulüpler|Clubs|Vereine)/i.test(b.slice(0, 800)) && b.includes('/startseite/verein/'))
    || boxes.find(b => b.includes('class="odd"') && b.includes('/startseite/verein/') && !b.includes('/profil/spieler/'));
  if (!clubBox) return [];

  const results = [];
  const seen = new Set();
  const rowChunks = clubBox.split(/<tr class="(?:odd|even)">/i).slice(1);
  for (const rawRow of rowChunks) {
    const endIdx = rawRow.indexOf('</tbody>');
    const row = endIdx !== -1 ? rawRow.slice(0, endIdx) : rawRow;
    const clubM = row.match(/<td class="hauptlink">\s*<a[^>]*title="([^"]+)"[^>]*href="\/[^"/]+\/startseite\/verein\/(\d+)"/i);
    if (!clubM) continue;
    const name = decodeHtml(clubM[1]);
    const id = clubM[2];
    if (seen.has(id)) continue;
    seen.add(id);

    const leagueM = row.match(/<a[^>]*title="([^"]+)"[^>]*href="\/[^"/]+\/startseite\/wettbewerb\/([^"]+)"/i);
    const flagM = row.match(/flagge\/verysmall\/(\d+)\.png[^"]*"[^>]*title="([^"]+)"/i)
      || row.match(/title="([^"]+)"[^>]*class="flaggenrahmen"/i);
    const countryIdM = row.match(/flagge\/verysmall\/(\d+)\.png/i);
    const logoM = row.match(/src="(https:\/\/img\.a\.transfermarkt\.technology\/wappen\/[^"]+)"/i);

    results.push({
      id,
      name,
      leagueName: leagueM ? decodeHtml(leagueM[1]) : 'Bilinmiyor',
      leagueId: leagueM ? leagueM[2] : '',
      countryName: flagM ? decodeHtml(flagM[2] || flagM[1]) : '',
      countryId: countryIdM ? Number(countryIdM[1]) : 0,
      logo: logoM
        ? logoM[1].replace('/small/', '/medium/').replace('/tiny/', '/medium/')
        : `https://img.a.transfermarkt.technology/wappen/medium/${id}.png`,
    });
    if (results.length >= 12) break;
  }
  return results;
}

// ---------------- PLAYER SEARCH (NO STATS — ZERO SPOILER!) ----------------
async function searchPlayers(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const cacheKey = 'search_player_v2_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 12);
  if (cached && cached.length > 0) return cached;

  let results = [];
  if (!directWebBlocked) {
    try {
      const html = await curlFetch(
        `https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`
      );
      if (isBotGate(html)) {
        directWebBlocked = true;
      } else {
        results = parsePlayersFromHtml(html);
      }
    } catch {
      directWebBlocked = true;
    }
  }

  if (results.length === 0) {
    // Cloud JSON API (transfermarkt-api.fly.dev + tmapi-alpha portrait enrichment)
    const data = await flyFetchJson(`/players/search/${encodeURIComponent(q)}`);
    const rawPlayers = (data && data.results ? data.results : []).slice(0, 12);
    const tmMap = await fetchTmapiPlayersMap(rawPlayers.map(p => p.id));
    results = rawPlayers.map(p => {
      const tm = tmMap.get(String(p.id));
      const clubId = p.club && p.club.id ? String(p.club.id) : '';
      const clubName = p.club && p.club.name ? p.club.name : '';
      return {
        id: String(p.id),
        name: (tm && tm.name) || p.name,
        relativeUrl: (tm && tm.relativeUrl) || `/x/profil/spieler/${p.id}`,
        posShort: p.position || (tm && tm.attributes && tm.attributes.position && tm.attributes.position.shortName) || '',
        age: p.age ? String(p.age) : '',
        currentClubName: clubId === '123' ? 'Emekli' : clubName,
        currentClubId: clubId,
        isRetired: clubId === '123' || /retired|kariyer sonu/i.test(clubName),
        nationality: Array.isArray(p.nationalities) ? p.nationalities[0] || '' : '',
        flagUrl: '',
        portrait: (tm && tm.portraitUrl) || 'https://img.a.transfermarkt.technology/portrait/medium/default.jpg',
      };
    });
  }

  if (results.length > 0) writeDiskCache(cacheKey, results);
  return results;
}

function parsePlayersFromHtml(html) {
  const boxes = html.split('<div class="box">');
  const playerBox = boxes.find(b => b.includes('/profil/spieler/') && !/<h2[^>]*>[\s\S]*?(?:Teknik Direktör|Antrenör|Hakem|Managers|Referees|Trainers|Staff)/i.test(b.slice(0, 800)));
  if (!playerBox) return [];

  const results = [];
  const seen = new Set();
  const rowChunks = playerBox.split(/<tr class="(?:odd|even)">/i).slice(1);

  for (const rawRow of rowChunks) {
    const endIdx = rawRow.indexOf('</tbody>');
    const row = endIdx !== -1 ? rawRow.slice(0, endIdx) : rawRow;
    const pM = row.match(/<td class="hauptlink">\s*<a[^>]*title="([^"]+)"[^>]*href="(\/[^"/]+\/profil\/spieler\/(\d+))"/i);
    if (!pM) continue;
    const name = decodeHtml(pM[1]);
    const relativeUrl = pM[2];
    const id = pM[3];
    if (seen.has(id)) continue;
    seen.add(id);

    const imgM = row.match(/src="(https:\/\/img\.a\.transfermarkt\.technology\/portrait\/[^"]+)"/i);
    const clubM = row.match(/<\/tr>\s*<tr>\s*<td>\s*(?:<a[^>]*title="([^"]+)"[^>]*href="\/[^"/]+\/startseite\/verein\/(\d+)"[^>]*>[^<]*<\/a>|([^<]+))/i);
    const zentrierts = [...row.matchAll(/<td class="zentriert">([\s\S]*?)<\/td>/gi)].map(m =>
      decodeHtml(m[1].replace(/<[^>]+>/g, ' '))
    );
    const flagM = row.match(/flagge\/verysmall\/(\d+)\.png[^"]*"[^>]*title="([^"]+)"/i);

    const posShort = zentrierts[0] || '';
    const age = zentrierts[2] || '';
    const currentClubName = clubM ? decodeHtml(clubM[1] || clubM[3] || '') : '';
    const currentClubId = clubM && clubM[2] ? clubM[2] : '';

    results.push({
      id,
      name,
      relativeUrl,
      posShort,
      age,
      currentClubName,
      currentClubId,
      isRetired: currentClubId === '123' || /kariyer sonu|retired/i.test(currentClubName),
      nationality: flagM ? decodeHtml(flagM[2]) : '',
      flagUrl: flagM ? `https://img.a.transfermarkt.technology/flagge/verysmall/${flagM[1]}.png` : '',
      portrait: imgM
        ? imgM[1].replace('/small/', '/medium/').replace('/tiny/', '/medium/')
        : `https://img.a.transfermarkt.technology/portrait/medium/default.jpg`,
    });
    if (results.length >= 12) break;
  }
  return results;
}

// ---------------- SENIOR NATIONAL TEAM HELPER ----------------
async function getSeniorNationalClubIds(natClubIds) {
  const unknown = natClubIds.filter(id => !seniorNatClubCache.has(id));
  if (unknown.length > 0) {
    const map = await fetchTmapiClubsMap(unknown);
    for (const [cid, c] of map.entries()) {
      const bd = c.baseDetails || {};
      seniorNatClubCache.set(cid, Boolean(bd.isNationalTeam && bd.clubTypeId === 1));
    }
  }
  const set = new Set();
  for (const id of natClubIds) {
    if (seniorNatClubCache.get(id)) set.add(id);
  }
  return set;
}

// ---------------- LEAGUE TITLES ----------------
const EXCLUDE_TITLE_RE = /kupa|cup|pokal|coppa|copa|coupe|troph|super|süper kupa|shield|şampiyonlar|champions|avrupa ligi|europa|konferans|conference|uefa|dünya|world|avrupa şampiyon|euro|olimpiyat|olymp|altın|ballon|yılın|sezonun|gol kral|asist|futbolcu|oyuncu|u21|u20|u19|u18|u17|youth|genç|serie b|2\. lig|1\. lig|championship|ligue 2|segunda|2\. bundesliga|eerste|primera b|intertoto|kıtalararası|kulüpler|play-off|başbakanlık|tsyd|participant|player|scorer|top goal|best|coach|manager|runner|second|third/i;
const LEAGUE_TITLE_RE = /champion|şampiyonu|süper lig|premier league|la liga|serie a|bundesliga|ligue 1|eredivisie|liga portugal|primeira liga|premiership|pro league|jupiler|super league|série a|primera división|mls|liga mx|ekstraklasa|allsvenskan|eliteserien|superliga|a-league|j1 league|k league|saudi pro|scottish|belgian|dutch|portuguese|spanish|italian|english|german|french|turkish|brazilian|argentin|rusya|ukrayna|yunanistan|avusturya|isviçre|çekya|hırvatistan|sırbistan|romanya|bulgaristan|macaristan|iskoçya|belçika|hollanda|portekiz|ispanya|italya|ingiltere|almanya|fransa|türkiye/i;

async function fetchLeagueTitlesCount(playerId, relativeUrl) {
  const cacheKey = `titles_v2_${playerId}`;
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 14);
  if (cached !== null) return cached;

  // Try fly.dev achievements JSON first if direct web is blocked
  if (directWebBlocked) {
    const ach = await flyFetchJson(`/players/${playerId}/achievements`);
    let total = 0;
    const matched = [];
    for (const item of (ach && ach.achievements) || []) {
      const title = String(item.title || '');
      const count = Number(item.count || 0);
      if (!count || EXCLUDE_TITLE_RE.test(title)) continue;
      if (LEAGUE_TITLE_RE.test(title)) {
        total += count;
        matched.push(`${count}x ${title}`);
      }
    }
    const res = { total, matched };
    writeDiskCache(cacheKey, res);
    return res;
  }

  const slug = (relativeUrl || '/x/profil/spieler/' + playerId).split('/')[1] || 'x';
  const html = await curlFetch(`https://www.transfermarkt.com.tr/${slug}/erfolge/spieler/${playerId}`);
  if (isBotGate(html)) {
    directWebBlocked = true;
    return fetchLeagueTitlesCount(playerId, relativeUrl);
  }

  const headings = [...html.matchAll(/<h2[^>]*class="content-box-headline"[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map(m => decodeHtml(m[1].replace(/<[^>]+>/g, ' ')));

  let total = 0;
  const matched = [];
  for (const h of headings) {
    const m = h.match(/^(\d+)x\s+(.+)$/i);
    if (!m) continue;
    const count = parseInt(m[1], 10);
    const title = m[2].trim();
    if (EXCLUDE_TITLE_RE.test(title)) continue;
    if (LEAGUE_TITLE_RE.test(title)) {
      total += count;
      matched.push(`${count}x ${title}`);
    }
  }
  const res = { total, matched };
  writeDiskCache(cacheKey, res);
  return res;
}

// Lower-tier league detection from competitionId / competitionName (for cloud stats mode)
const LOWER_LEAGUE_IDS = new Set([
  'TR2','TR3','TR3A','TR3B','TR4','TR4A','TR4B','TR4C','TR4D',
  'GB2','GB3','GB4','ES2','ES3','IT2','IT3A','IT3B','IT3C',
  'L2','L3','FR2','FR3','NL2','PO2','BE2','SC2','A2','C2','RU2','PL2','GR2','RO2','DK2','SE2','NO2','BR2','AR2',
]);
function isLowerLeagueComp(compId, compName) {
  if (LOWER_LEAGUE_IDS.has(compId)) return true;
  if (/^[A-Z]{2}[2345]/.test(compId)) return true;
  if (/serie b|serie c|championship|league one|league two|2\. bundesliga|3\. liga|ligue 2|segunda|1\. lig|2\. lig|3\. lig|eerste divisie|liga portugal 2|challenger pro|série b/i.test(compName || '')) {
    return !/play-off/i.test(compName || '');
  }
  return false;
}

// ---------------- FULL PLAYER DATA ----------------
async function getPlayerFullData(playerId) {
  const id = String(playerId);
  const cacheKey = `player_summary_v2_${id}`;
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 3);
  if (cached) return cached;

  // Always fetch unthrottled official tmapi profile + transfer history!
  const [profileRaw, transferRaw] = await Promise.all([
    curlFetch(`${TMAPI_BASE}/player/${id}`),
    curlFetch(`${TMAPI_BASE}/transfer/history/player/${id}`),
  ]);
  const p = JSON.parse(profileRaw).data;
  if (!p) throw new Error('Oyuncu profili bulunamadı');
  const transferJson = JSON.parse(transferRaw);

  const allClubIds = new Set();
  const clubsBySeason = {};
  const playedPositions = new Set();

  const currentAssign = (p.clubAssignments || []).find(a => a.type === 'current') || (p.clubAssignments || [])[0];
  const currentClubId = currentAssign ? String(currentAssign.clubId) : '';
  const currentShirt = currentAssign && currentAssign.shirtNumber ? Number(currentAssign.shirtNumber) : 0;
  if (currentClubId && currentClubId !== '123' && currentClubId !== '515') {
    allClubIds.add(currentClubId);
    if (!clubsBySeason[2025]) clubsBySeason[2025] = new Set();
    if (!clubsBySeason[2026]) clubsBySeason[2026] = new Set();
    clubsBySeason[2025].add(currentClubId);
    clubsBySeason[2026].add(currentClubId);
  }
  if (p.lastClubId) allClubIds.add(String(p.lastClubId));

  const terminated = (transferJson.data && transferJson.data.history && transferJson.data.history.terminated) || [];
  for (const t of terminated) {
    const src = t.transferSource && String(t.transferSource.clubId);
    const dst = t.transferDestination && String(t.transferDestination.clubId);
    const sid = t.details && t.details.seasonId;
    for (const cid of [src, dst]) {
      if (cid && cid !== '123' && cid !== '515') {
        allClubIds.add(cid);
        if (sid) {
          if (!clubsBySeason[sid]) clubsBySeason[sid] = new Set();
          clubsBySeason[sid].add(cid);
        }
      }
    }
  }

  const attrs = p.attributes || {};
  if (attrs.positionId) playedPositions.add(Number(attrs.positionId));
  if (attrs.firstSidePositionId) playedPositions.add(Number(attrs.firstSidePositionId));
  if (attrs.secondSidePositionId) playedPositions.add(Number(attrs.secondSidePositionId));

  const stats = {
    nat_caps: 0,
    nat_goals: 0,
    uel_25_ga: 0,
    ucl_25_assists: 0,
    ucl_25_ga: 0,
    superlig_apps: 0,
    superlig_goals: 0,
    superlig_penalties: 0,
    lower_league_apps: 0,
    max_shirt_number: currentShirt,
    league_2025_ga: 0,
    wc_starts: 0,
    ucl_all_starts: 0,
    ucl_all_ga: 0,
    career_yellow_cards: 0,
    career_penalties: 0,
    career_captain_apps: 0,
    peak_market_value: 0,
  };

  const highestMV = p.marketValueDetails && p.marketValueDetails.highest && p.marketValueDetails.highest.value;
  if (highestMV) {
    stats.peak_market_value = Math.round((highestMV / 1_000_000) * 10) / 10;
  }

  let sourceMode = 'cloud';

  // Try direct ceapi/performance-game if not blocked (local residential PC)
  if (!directWebBlocked) {
    try {
      const perfRaw = await curlFetch(`https://www.transfermarkt.com.tr/ceapi/performance-game/${id}`, 22);
      if (isBotGate(perfRaw) || !perfRaw.trim().startsWith('{')) {
        directWebBlocked = true;
      } else {
        const perfJson = JSON.parse(perfRaw);
        const games = (perfJson.data && perfJson.data.performance) || [];
        sourceMode = 'ceapi';

        const natClubIdSet = new Set();
        for (const g of games) {
          if (g.gameInformation && g.gameInformation.isNationalGame) {
            const cid = g.clubsInformation && g.clubsInformation.club && String(g.clubsInformation.club.clubId);
            if (cid) natClubIdSet.add(cid);
          }
        }
        const seniorNatIds = await getSeniorNationalClubIds([...natClubIdSet]);

        for (const g of games) {
          const gi = g.gameInformation || {};
          const ci = (g.clubsInformation && g.clubsInformation.club) || {};
          const st = g.statistics || {};
          const gen = st.generalStatistics || {};
          const goal = st.goalStatistics || {};
          const card = st.cardStatistics || {};
          const time = st.playingTimeStatistics || {};

          const isNat = Boolean(gi.isNationalGame);
          const clubId = ci.clubId ? String(ci.clubId) : '';
          const seasonId = Number(gi.seasonId || 0);
          const compId = String(gi.competitionId || '');
          const compType = Number(gi.competitionTypeId || 0);

          if (!isNat && clubId && clubId !== '123' && clubId !== '515') {
            allClubIds.add(clubId);
            if (seasonId) {
              if (!clubsBySeason[seasonId]) clubsBySeason[seasonId] = new Set();
              clubsBySeason[seasonId].add(clubId);
            }
          }
          if (gen.participationState !== 'played') continue;
          if (gen.positionId) playedPositions.add(Number(gen.positionId));

          const gScored = Number(goal.goalsScoredTotal || 0);
          const gAssists = Number(goal.assists || 0);
          const gPen = Number(goal.penaltyShooterGoalsScored || 0);
          const gYellow = Number(card.yellowCardGross || card.yellowCardNet || 0);
          const isStart = Boolean(time.isStarting);

          stats.career_yellow_cards += gYellow;
          stats.career_penalties += gPen;

          if (isNat) {
            if (seniorNatIds.has(clubId)) {
              stats.nat_caps += 1;
              stats.nat_goals += gScored;
              if (compId === 'FIWC' && isStart) stats.wc_starts += 1;
            }
          } else {
            const shirt = Number(gen.shirtNumber || 0);
            if (shirt > stats.max_shirt_number && shirt <= 99) stats.max_shirt_number = shirt;
            if (gen.isCaptain) stats.career_captain_apps += 1;
            if (compId === 'TR1') {
              stats.superlig_apps += 1;
              stats.superlig_goals += gScored;
              stats.superlig_penalties += gPen;
            }
            if (compId === 'CL') {
              if (isStart) stats.ucl_all_starts += 1;
              stats.ucl_all_ga += gScored + gAssists;
              if (seasonId === 2025) {
                stats.ucl_25_assists += gAssists;
                stats.ucl_25_ga += gScored + gAssists;
              }
            }
            if (compId === 'EL' && seasonId === 2025) {
              stats.uel_25_ga += gScored + gAssists;
            }
            if (compType === 2 || compType === 3 || compType === 4 || compType === 5) {
              stats.lower_league_apps += 1;
            }
            const dt = gi.date && gi.date.dateTimeUTC;
            if (dt && dt.startsWith('2025-') && (compType === 1 || compType === 2 || compType === 3)) {
              stats.league_2025_ga += gScored + gAssists;
            }
          }
        }
      }
    } catch {
      directWebBlocked = true;
    }
  }

  // Cloud mode: fetch compact /stats JSON from transfermarkt-api.fly.dev
  if (sourceMode === 'cloud') {
    const stJson = await flyFetchJson(`/players/${id}/stats`);
    const rows = (stJson && stJson.stats) || [];
    for (const r of rows) {
      const cid = r.clubId ? String(r.clubId) : '';
      const sid = String(r.seasonId || '');
      const compId = String(r.competitionId || '');
      const compName = String(r.competitionName || '');
      const apps = Number(r.appearances || 0);
      const goals = Number(r.goals || 0);
      const assists = Number(r.assists || 0);
      const yc = Number(r.yellowCards || 0);

      if (cid && cid !== '123' && cid !== '515') {
        allClubIds.add(cid);
        if (sid) {
          if (!clubsBySeason[sid]) clubsBySeason[sid] = new Set();
          clubsBySeason[sid].add(cid);
        }
      }
      stats.career_yellow_cards += yc;
      if (compId === 'TR1') {
        stats.superlig_apps += apps;
        stats.superlig_goals += goals;
      }
      if (compId === 'CL') {
        stats.ucl_all_starts += apps; // total UCL appearances in cloud summary
        stats.ucl_all_ga += goals + assists;
        if (sid === '2025') {
          stats.ucl_25_assists += assists;
          stats.ucl_25_ga += goals + assists;
        }
      }
      if (compId === 'EL' && sid === '2025') {
        stats.uel_25_ga += goals + assists;
      }
      if (compId === 'FIWC') {
        stats.wc_starts += apps;
      }
      if (isLowerLeagueComp(compId, compName)) {
        stats.lower_league_apps += apps;
      }
    }
  }

  const clubsBySeasonObj = {};
  for (const [s, set] of Object.entries(clubsBySeason)) {
    clubsBySeasonObj[s] = [...set];
  }

  const summary = {
    id,
    sourceMode,
    name: p.name,
    shortName: p.shortName || p.name,
    relativeUrl: p.relativeUrl || `/x/profil/spieler/${id}`,
    portrait: p.portraitUrl || `https://img.a.transfermarkt.technology/portrait/medium/default.jpg`,
    isRetired: currentClubId === '123',
    currentClubId,
    mainPositionId: Number(attrs.positionId || 0),
    mainPositionName: (attrs.position && attrs.position.name) || '',
    mainPositionShort: (attrs.position && attrs.position.shortName) || '',
    sidePositionIds: [attrs.firstSidePositionId, attrs.secondSidePositionId].filter(Boolean).map(Number),
    playedPositions: [...playedPositions],
    allClubIds: [...allClubIds],
    clubsBySeason: clubsBySeasonObj,
    stats,
  };

  writeDiskCache(cacheKey, summary);
  return summary;
}

// Lazy cloud enrichment for specific scenarios (national_career, 2025 calendar year, shirt numbers)
async function computeScenarioStat(playerData, scenarioId) {
  // 1) National team caps / goals
  if (scenarioId === 'nat_caps' || scenarioId === 'nat_goals_retired' || scenarioId === 'nat_goals_all') {
    if (playerData.sourceMode === 'cloud') {
      const ncKey = `nat_career_${playerData.id}`;
      let nc = readDiskCache(ncKey, 1000 * 60 * 60 * 24 * 3);
      if (!nc) {
        const raw = await flyFetchJson(`/players/${playerData.id}/national_career`);
        const teams = (raw && raw.nationalTeams) || [];
        const seniorIds = await getSeniorNationalClubIds(teams.map(t => String(t.id)));
        const senior = teams.filter(t => seniorIds.has(String(t.id)));
        const caps = senior.reduce((s, t) => s + Number(t.appearances || 0), 0);
        const goals = senior.reduce((s, t) => s + Number(t.goals || 0), 0);
        nc = { caps, goals };
        writeDiskCache(ncKey, nc);
      }
      if (scenarioId === 'nat_caps') return { value: nc.caps, note: '' };
      return { value: nc.goals, note: `${nc.caps} A milli maçta ${nc.goals} gol` };
    }
    if (scenarioId === 'nat_caps') return { value: playerData.stats.nat_caps, note: '' };
    return { value: playerData.stats.nat_goals, note: `${playerData.stats.nat_caps} A milli maçta ${playerData.stats.nat_goals} gol` };
  }

  // 2) League titles
  if (scenarioId === 'league_titles') {
    const t = await fetchLeagueTitlesCount(playerData.id, playerData.relativeUrl);
    return { value: t.total, note: t.matched.length ? t.matched.slice(0, 4).join(', ') : 'Yerel lig şampiyonluğu yok' };
  }

  // 3) 2025 calendar year league G+A in cloud mode (fetches 2024 + 2025 season matches cleanly)
  if (scenarioId === 'league_2025_ga' && playerData.sourceMode === 'cloud') {
    const k = `cal2025_${playerData.id}`;
    let val = readDiskCache(k, 1000 * 60 * 60 * 24 * 3);
    if (val === null) {
      let ga = 0;
      for (const sid of ['2024', '2025']) {
        try {
          const m = await flyFetchJson(`/players/${playerData.id}/matches?season_id=${sid}`);
          for (const g of (m && m.matches) || []) {
            if (g.participation !== 'played') continue;
            if (!g.date || !String(g.date).startsWith('2025-')) continue;
            const cid = (g.competition && g.competition.id) || '';
            // League matches (exclude international & domestic cups)
            if (/^(CL|EL|UCOL|ECL|FIWC|EURO|FS|WMQ|EMQ|UNL|CA|POC|DFB|FAC|CDR|CIT|TRK|CDF|SUP)/i.test(cid)) continue;
            ga += Number(g.goals || 0) + Number(g.assists || 0);
          }
        } catch {}
      }
      val = ga;
      writeDiskCache(k, val);
    }
    return { value: val, note: '2025 takvim yılı lig G+A' };
  }

  // 4) Shirt number / penalties / captaincy in cloud mode -> scan recent match pages (up to 3 pages)
  if (playerData.sourceMode === 'cloud' && ['max_shirt_number', 'career_penalties', 'superlig_penalties', 'career_captain_apps'].includes(scenarioId)) {
    const k = `cloud_match_extra_${playerData.id}`;
    let extra = readDiskCache(k, 1000 * 60 * 60 * 24 * 3);
    if (!extra) {
      extra = { maxShirt: playerData.stats.max_shirt_number || 0, pen: 0, trPen: 0, cap: 0, partial: false };
      try {
        const p1 = await flyFetchJson(`/players/${playerData.id}/matches?page_number=1`);
        const totalPages = Math.min(Number(p1.lastPageNumber || 1), 3);
        if (Number(p1.lastPageNumber || 1) > 3) extra.partial = true;
        const allM = [...(p1.matches || [])];
        for (let pg = 2; pg <= totalPages; pg++) {
          const pn = await flyFetchJson(`/players/${playerData.id}/matches?page_number=${pg}`);
          allM.push(...(pn.matches || []));
        }
        for (const g of allM) {
          if (g.participation !== 'played') continue;
          const sh = Number(g.shirtNumber || 0);
          if (sh > extra.maxShirt && sh <= 99) extra.maxShirt = sh;
          if (g.isCaptain) extra.cap += 1;
          const pg = Number(g.penaltyGoals || 0);
          extra.pen += pg;
          if (g.competition && g.competition.id === 'TR1') extra.trPen += pg;
        }
      } catch {}
      writeDiskCache(k, extra);
    }
    const note = extra.partial ? 'Son sezonlar tarandı — gerekirse TM↗ üzerinden ✏️ ile kontrol edin' : '';
    if (scenarioId === 'max_shirt_number') return { value: extra.maxShirt, note };
    if (scenarioId === 'career_penalties') return { value: extra.pen, note };
    if (scenarioId === 'superlig_penalties') return { value: extra.trPen, note };
    if (scenarioId === 'career_captain_apps') return { value: extra.cap, note };
  }

  const val = playerData.stats[scenarioId] ?? 0;
  return { value: val, note: '' };
}

async function diagTransfermarkt() {
  const out = { directWebBlocked };
  try {
    const clubs = await searchClubs('Brighton');
    out.clubs = clubs.slice(0, 2).map(c => ({ id: c.id, name: c.name, leagueId: c.leagueId, countryId: c.countryId }));
  } catch (e) { out.clubsErr = e.message; }
  try {
    const players = await searchPlayers('Gianluigi Buffon');
    out.players = players.slice(0, 2).map(p => ({ id: p.id, name: p.name, isRetired: p.isRetired }));
  } catch (e) { out.playersErr = e.message; }
  try {
    const p = await getPlayerFullData('5023');
    const st = await computeScenarioStat(p, 'nat_caps');
    out.buffonNatCaps = st.value;
    out.sourceMode = p.sourceMode;
  } catch (e) { out.buffonErr = e.message; }
  return out;
}

module.exports = {
  searchClubs,
  searchPlayers,
  getPlayerFullData,
  computeScenarioStat,
  diagTransfermarkt,
};
