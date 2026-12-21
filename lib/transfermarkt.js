// Live Transfermarkt Data Engine (IPv4 curl.exe --ssl-no-revoke + In-Memory & Disk Cache)
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const CACHE_DIR = path.join(__dirname, '..', 'cache');
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

const memCache = new Map();
const seniorNatClubCache = new Map(); // clubId -> boolean

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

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
    // Fallback to native fetch on Linux/cloud hosts if curl isn't present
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

// Search clubs on Transfermarkt
async function searchClubs(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const cacheKey = 'search_club_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24);
  if (cached) return cached;

  const html = await curlFetch(
    `https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`
  );

  // Locate the box containing club rows (/startseite/verein/) - works in both TR and EN/US Transfermarkt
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

  writeDiskCache(cacheKey, results);
  return results;
}

// Search players on Transfermarkt (NO STATS SHOWN — zero spoiler!)
async function searchPlayers(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const cacheKey = 'search_player_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 12);
  if (cached) return cached;

  const html = await curlFetch(
    `https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`
  );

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
      isRetired: currentClubId === '123' || /kariyer sonu/i.test(currentClubName),
      nationality: flagM ? decodeHtml(flagM[2]) : '',
      flagUrl: flagM ? `https://img.a.transfermarkt.technology/flagge/verysmall/${flagM[1]}.png` : '',
      portrait: imgM
        ? imgM[1].replace('/small/', '/medium/').replace('/tiny/', '/medium/')
        : `https://img.a.transfermarkt.technology/portrait/medium/default.jpg`,
    });
    if (results.length >= 12) break;
  }

  writeDiskCache(cacheKey, results);
  return results;
}

// Check which national team clubIds are Senior National Teams (clubTypeId === 1 && isNationalTeam === true)
async function getSeniorNationalClubIds(natClubIds) {
  const unknown = natClubIds.filter(id => !seniorNatClubCache.has(id));
  if (unknown.length > 0) {
    try {
      const qs = unknown.map(id => `ids[]=${encodeURIComponent(id)}`).join('&');
      const raw = await curlFetch(`https://tmapi-alpha.transfermarkt.technology/clubs?${qs}`);
      const json = JSON.parse(raw);
      for (const c of (json.data || [])) {
        const bd = c.baseDetails || {};
        seniorNatClubCache.set(String(c.id), Boolean(bd.isNationalTeam && bd.clubTypeId === 1));
      }
    } catch {
      // fallback: mark unknown as false unless only 1
    }
  }
  const set = new Set();
  for (const id of natClubIds) {
    if (seniorNatClubCache.get(id)) set.add(id);
  }
  return set;
}

// Fetch domestic league titles from erfolge page (cached separately)
async function fetchLeagueTitlesCount(playerId, relativeUrl) {
  const cacheKey = `titles_${playerId}`;
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 14);
  if (cached !== null) return cached;

  const slug = (relativeUrl || '/x/profil/spieler/' + playerId).split('/')[1] || 'x';
  const html = await curlFetch(`https://www.transfermarkt.com.tr/${slug}/erfolge/spieler/${playerId}`);

  // Parse all <h2 class="content-box-headline">Nx Title</h2>
  const headings = [...html.matchAll(/<h2[^>]*class="content-box-headline"[^>]*>([\s\S]*?)<\/h2>/gi)]
    .map(m => decodeHtml(m[1].replace(/<[^>]+>/g, ' ')));

  // Exclude non-domestic-league titles (cups, European/world cups, individual awards, lower divisions, youth)
  const EXCLUDE_RE = /kupa|cup|pokal|coppa|copa|coupe|troph|super|süper kupa|shield|şampiyonlar|champions|avrupa ligi|europa|konferans|conference|uefa|dünya|world|avrupa şampiyon|euro|olimpiyat|olymp|altın|ballon|yılın|sezonun|gol kral|asist|futbolcu|oyuncu|u21|u20|u19|u18|u17|youth|genç|serie b|2\. lig|1\. lig|championship|ligue 2|segunda|2\. bundesliga|eerste|primera b|intertoto|kıtalararası|kulüpler|play-off|başbakanlık|tsyd/i;

  // Known top-tier league indicators in Turkish TM
  const LEAGUE_RE = /şampiyonu|süper lig|premier league|la liga|serie a|bundesliga|ligue 1|eredivisie|liga portugal|primeira liga|premiership|pro league|jupiler|super league|série a|primera división|mls|liga mx|ekstraklasa|allsvenskan|eliteserien|superliga|a-league|j1 league|k league|saudi pro|rusya|ukrayna|yunanistan|avusturya|isviçre|çekya|hırvatistan|sırbistan|romanya|bulgaristan|macaristan|iskoçya|belçika|hollanda|portekiz|ispanya|italya|ingiltere|almanya|fransa|türkiye|brezilya|arjantin/i;

  let total = 0;
  const matched = [];
  for (const h of headings) {
    const m = h.match(/^(\d+)x\s+(.+)$/i);
    if (!m) continue;
    const count = parseInt(m[1], 10);
    const title = m[2].trim();
    if (EXCLUDE_RE.test(title)) continue;
    if (LEAGUE_RE.test(title)) {
      total += count;
      matched.push(`${count}x ${title}`);
    }
  }

  const res = { total, matched };
  writeDiskCache(cacheKey, res);
  return res;
}

// Fetch complete player data (profile + transfer history + all match stats) & summarize cleanly!
async function getPlayerFullData(playerId) {
  const id = String(playerId);
  const cacheKey = `player_summary_${id}`;
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 3);
  if (cached) return cached;

  const [profileRaw, transferRaw, perfRaw] = await Promise.all([
    curlFetch(`https://tmapi-alpha.transfermarkt.technology/player/${id}`),
    curlFetch(`https://tmapi-alpha.transfermarkt.technology/transfer/history/player/${id}`),
    curlFetch(`https://www.transfermarkt.com.tr/ceapi/performance-game/${id}`, 22),
  ]);

  const profileJson = JSON.parse(profileRaw);
  const p = profileJson.data;
  if (!p) throw new Error('Oyuncu profili bulunamadı');

  const transferJson = JSON.parse(transferRaw);
  const perfJson = JSON.parse(perfRaw);
  const games = (perfJson.data && perfJson.data.performance) || [];

  // Collect all clubs played for (from BOTH transfer history & actual match records!)
  const allClubIds = new Set();
  const clubsBySeason = {}; // seasonId -> Set of clubIds
  const playedPositions = new Set();

  // Current assignment
  const currentAssign = (p.clubAssignments || []).find(a => a.type === 'current') || (p.clubAssignments || [])[0];
  const currentClubId = currentAssign ? String(currentAssign.clubId) : '';
  if (currentClubId && currentClubId !== '123' && currentClubId !== '515') {
    allClubIds.add(currentClubId);
    if (!clubsBySeason[2025]) clubsBySeason[2025] = new Set();
    if (!clubsBySeason[2026]) clubsBySeason[2026] = new Set();
    clubsBySeason[2025].add(currentClubId);
    clubsBySeason[2026].add(currentClubId);
  }
  if (p.lastClubId) allClubIds.add(String(p.lastClubId));

  // Transfer history clubs
  const terminated = (transferJson.data && transferJson.data.history && transferJson.data.history.terminated) || [];
  for (const t of terminated) {
    const src = t.transferSource && String(t.transferSource.clubId);
    const dst = t.transferDestination && String(t.transferDestination.clubId);
    const sid = t.details && t.details.seasonId;
    if (src && src !== '123' && src !== '515') {
      allClubIds.add(src);
      if (sid) {
        if (!clubsBySeason[sid]) clubsBySeason[sid] = new Set();
        clubsBySeason[sid].add(src);
      }
    }
    if (dst && dst !== '123' && dst !== '515') {
      allClubIds.add(dst);
      if (sid) {
        if (!clubsBySeason[sid]) clubsBySeason[sid] = new Set();
        clubsBySeason[sid].add(dst);
      }
    }
  }

  // Primary & side positions
  const attrs = p.attributes || {};
  if (attrs.positionId) playedPositions.add(Number(attrs.positionId));
  if (attrs.firstSidePositionId) playedPositions.add(Number(attrs.firstSidePositionId));
  if (attrs.secondSidePositionId) playedPositions.add(Number(attrs.secondSidePositionId));

  // Detect senior national team clubIds
  const natClubIdSet = new Set();
  for (const g of games) {
    if (g.gameInformation && g.gameInformation.isNationalGame) {
      const cid = g.clubsInformation && g.clubsInformation.club && String(g.clubsInformation.club.clubId);
      if (cid) natClubIdSet.add(cid);
    }
  }
  const seniorNatIds = await getSeniorNationalClubIds([...natClubIdSet]);

  // Aggregate all stats in ONE single pass over games!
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
    max_shirt_number: 0,
    league_2025_ga: 0,
    wc_starts: 0,
    ucl_all_starts: 0,
    ucl_all_ga: 0,
    career_yellow_cards: 0,
    career_penalties: 0,
    career_captain_apps: 0,
    peak_market_value: 0,
  };

  // Peak market value in M€ (rounded to 1 decimal, e.g. 180 or 12.5)
  const highestMV = p.marketValueDetails && p.marketValueDetails.highest && p.marketValueDetails.highest.value;
  if (highestMV) {
    stats.peak_market_value = Math.round((highestMV / 1_000_000) * 10) / 10;
  }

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

    // Record club membership even if in squad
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
        if (compId === 'FIWC' && isStart) {
          stats.wc_starts += 1;
        }
      }
    } else {
      // Club game
      const shirt = Number(gen.shirtNumber || 0);
      if (shirt > stats.max_shirt_number && shirt <= 99) {
        stats.max_shirt_number = shirt;
      }
      if (gen.isCaptain) {
        stats.career_captain_apps += 1;
      }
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
      // Lower tier domestic leagues (2nd, 3rd, 4th, 5th divisions)
      if (compType === 2 || compType === 3 || compType === 4 || compType === 5) {
        stats.lower_league_apps += 1;
      }
      // 2025 calendar year league G+A
      const dt = gi.date && gi.date.dateTimeUTC;
      if (dt && dt.startsWith('2025-') && (compType === 1 || compType === 2 || compType === 3)) {
        stats.league_2025_ga += gScored + gAssists;
      }
    }
  }

  // Convert sets to arrays for JSON caching
  const clubsBySeasonObj = {};
  for (const [s, set] of Object.entries(clubsBySeason)) {
    clubsBySeasonObj[s] = [...set];
  }

  const summary = {
    id,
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

async function computeScenarioStat(playerData, scenarioId) {
  if (scenarioId === 'nat_goals_retired' || scenarioId === 'nat_goals_all') {
    return { value: playerData.stats.nat_goals, note: `${playerData.stats.nat_caps} A milli maçta ${playerData.stats.nat_goals} gol` };
  }
  if (scenarioId === 'league_titles') {
    const t = await fetchLeagueTitlesCount(playerData.id, playerData.relativeUrl);
    return { value: t.total, note: t.matched.length ? t.matched.slice(0, 4).join(', ') : 'Yerel lig şampiyonluğu yok' };
  }
  const val = playerData.stats[scenarioId] ?? 0;
  return { value: val, note: '' };
}

async function diagTransfermarkt() {
  const out = {};
  for (const [k, u] of [
    ['search_tr', 'https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=Brighton'],
    ['tmapi', 'https://tmapi-alpha.transfermarkt.technology/player/5023'],
    ['ceapi', 'https://www.transfermarkt.com.tr/ceapi/performance-game/5023'],
  ]) {
    try {
      const txt = await curlFetch(u, 10);
      out[k] = { len: txt.length, head: txt.slice(0, 220), hasVerein: txt.includes('/startseite/verein/'), hasSpieler: txt.includes('/profil/spieler/') };
    } catch (e) {
      out[k] = { err: e.message };
    }
  }
  return out;
}

module.exports = {
  searchClubs,
  searchPlayers,
  getPlayerFullData,
  computeScenarioStat,
  diagTransfermarkt,
};
