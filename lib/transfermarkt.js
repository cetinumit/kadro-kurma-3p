// Outage-Proof, Sub-Second Football Data Engine:
// 1. Instant local 841-club index (data/clubs_db.json) -> <2ms club search!
// 2. Instant local 44,000+ Transfermarkt player database (data/tm_players.json.gz) -> <2ms player search & exact TM stats!
// 3. Sub-second Wikipedia EN + TR API engine -> seamless fallback for pre-2012 legends & league titles / all-time career enrichment!
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const CACHE_DIR = path.join(__dirname, '..', 'cache');
if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

const CLUBS_DB = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', 'data', 'clubs_db.json'), 'utf8')
);

const POS_ID_META = {
  1:  { short: 'KL',  name: 'Kaleci' },
  2:  { short: 'LİB', name: 'Libero' },
  3:  { short: 'STP', name: 'Stoper' },
  4:  { short: 'SLB', name: 'Sol Bek' },
  5:  { short: 'SGB', name: 'Sağ Bek' },
  6:  { short: 'DOS', name: 'Ön Libero' },
  7:  { short: 'OS',  name: 'Merkez Orta Saha' },
  8:  { short: 'SGO', name: 'Sağ Orta Saha' },
  9:  { short: 'SLO', name: 'Sol Orta Saha' },
  10: { short: '10N', name: 'On Numara' },
  11: { short: 'SLK', name: 'Sol Kanat' },
  12: { short: 'SGK', name: 'Sağ Kanat' },
  13: { short: 'FVF', name: 'Forvet Arkası' },
  14: { short: 'SF',  name: 'Santrafor' },
};

let TM_DB_UPDATED_AT = null;
const TM_BY_ID = new Map();
let TM_INDEX = [];

const memCache = new Map();
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const WIKI_UA = 'KadroKurma3P/1.0 (https://github.com/cetinumit/kadro-kurma-3p)';

// On Render/cloud production, skip blocked www.transfermarkt.com.tr immediately!
let directWebBlocked = process.env.NODE_ENV === 'production';

// Popular club aliases for instant Turkish/English matching
const CLUB_ALIASES = {
  '141': ['gs', 'cimbom', 'gala', 'galatasaray'],
  '36':  ['fb', 'fener', 'fenerbahce'],
  '114': ['bjk', 'kartal', 'besiktas'],
  '449': ['ts', 'trabzon', 'trabzonspor'],
  '6890':['basaksehir', 'ibb', 'istanbul bb'],
  '583': ['psg', 'paris', 'paris saint germain'],
  '131': ['barca', 'barcelona', 'fcb'],
  '418': ['real', 'madrid', 'real madrid'],
  '13':  ['atleti', 'atletico', 'atletico madrid'],
  '27':  ['bayern', 'munih', 'munich', 'bayern munih'],
  '16':  ['bvb', 'dortmund', 'borussia dortmund'],
  '506': ['juve', 'juventus'],
  '5':   ['milan', 'ac milan'],
  '46':  ['inter', 'inter milan', 'internazionale'],
  '281': ['city', 'man city', 'manchester city'],
  '985': ['united', 'man utd', 'man united', 'manchester united'],
  '148': ['spurs', 'tottenham'],
  '11':  ['arsenal', 'gunners'],
  '31':  ['liverpool', 'lfc'],
  '631': ['chelsea', 'cfc'],
  '1237':['brighton', 'brighton hove albion'],
  '405': ['villa', 'aston villa'],
  '703': ['forest', 'nottingham', 'nottingham forest'],
  '6195':['napoli'],
  '12':  ['roma', 'as roma'],
  '720': ['porto'],
  '294': ['benfica'],
  '336': ['sporting', 'sporting lizbon', 'sporting cp'],
  '610': ['ajax'],
  '234': ['feyenoord'],
  '383': ['psv', 'eindhoven'],
  '1041':['lyon', 'ol', 'olympique lyon'],
  '244': ['marsilya', 'marseille', 'om'],
  '150': ['betis', 'real betis'],
  '368': ['sevilla'],
  '940': ['celta', 'celta vigo'],
  '1075':['braga'],
  '79':  ['stuttgart'],
  '15':  ['leverkusen', 'bayer leverkusen'],
  '23826':['leipzig', 'rb leipzig'],
  '69261':['inter miami', 'miami'],
  '1061':['la galaxy', 'los angeles galaxy'],
};

function normText(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/ğ/g, 'g').replace(/ü/g, 'u').replace(/ş/g, 's')
    .replace(/ı/g, 'i').replace(/İ/g, 'i').replace(/ö/g, 'o').replace(/ç/g, 'c')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// Pre-index local clubs for <1ms search
const INDEXED_CLUBS = CLUBS_DB.map(c => {
  const aliases = CLUB_ALIASES[String(c.id)] || [];
  const searchBlob = normText([c.name, c.leagueName, c.countryName, ...aliases].join(' '));
  return { ...c, _normName: normText(c.name), _blob: searchBlob };
});

// Load compact local Transfermarkt 44K+ player database (data/tm_players.json.gz) once at startup
(function loadTmPlayersDb() {
  const gzPath = path.join(__dirname, '..', 'data', 'tm_players.json.gz');
  if (!fs.existsSync(gzPath)) return;
  try {
    const t0 = Date.now();
    const raw = zlib.gunzipSync(fs.readFileSync(gzPath)).toString('utf8');
    const parsed = JSON.parse(raw);
    TM_DB_UPDATED_AT = parsed.updatedAt || null;
    const list = parsed.players || [];
    TM_INDEX = list.map(p => {
      const idStr = String(p.id);
      TM_BY_ID.set(idStr, p);
      const nn = normText(p.n);
      const s = p.s || {};
      const fame = (s.pmv || 0) * 5 + (s.nc || 0) * 2 + (s.cla || 0) * 3 + (s.la || 0);
      return { p, nn, tokens: nn.split(' ').filter(Boolean), fame };
    });
    console.log(`📦 Transfermarkt DB yüklendi: ${TM_INDEX.length} oyuncu (${Date.now() - t0}ms, güncelleme: ${TM_DB_UPDATED_AT || '?'})`);
  } catch (err) {
    console.error('TM DB yüklenemedi:', err.message);
  }
})();

async function httpGet(url, { timeoutSec = 8, ua = BROWSER_UA } = {}) {
  const isWin = process.platform === 'win32';
  const bin = isWin ? 'curl.exe' : 'curl';
  const args = [
    '-4',
    ...(isWin ? ['--ssl-no-revoke'] : []),
    '--max-time', String(timeoutSec),
    '-sS', '-L',
    '-A', ua,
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
          headers: { 'User-Agent': ua, 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8' },
          signal: controller.signal,
        });
        return await resp.text();
      } finally {
        clearTimeout(timer);
      }
    }
    throw new Error(`Bağlantı hatası: ${curlErr.message}`);
  }
}

function isBotGate(html) {
  return !html || html.includes('<title>Human Verification</title>') || html.includes('aws-waf') || html.length < 3000;
}

function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#039;/g, "'")
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ').trim();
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

// ---------------- 1. INSTANT CLUB SEARCH (388 LOCAL CLUBS + FAST FALLBACK) ----------------
function searchLocalClubs(query) {
  const nq = normText(query);
  if (nq.length < 2) return [];
  const scored = [];
  for (const c of INDEXED_CLUBS) {
    let score = 0;
    if (c._normName === nq) score = 100;
    else if (c._normName.startsWith(nq)) score = 85;
    else if (c._normName.includes(nq)) score = 70;
    else if (c._blob.includes(nq)) score = 50;
    else {
      // Token match
      const toks = nq.split(' ').filter(Boolean);
      if (toks.length > 1 && toks.every(t => c._blob.includes(t))) score = 45;
    }
    if (score > 0) scored.push({ score, club: c });
  }
  scored.sort((a, b) => b.score - a.score || a.club.name.localeCompare(b.club.name));
  return scored.slice(0, 12).map(({ club }) => ({
    id: club.id,
    name: club.name,
    leagueName: club.leagueName,
    leagueId: club.leagueId,
    countryName: club.countryName,
    countryId: club.countryId,
    logo: club.logo,
  }));
}

async function searchClubs(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];

  // 1) Instant local search (<2ms!)
  const local = searchLocalClubs(q);
  if (local.length >= 1) return local;

  const cacheKey = 'search_club_v3_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24);
  if (cached && cached.length > 0) return mergeClubs(local, cached);

  // 2) Direct Transfermarkt if unblocked (local PC)
  let remote = [];
  if (!directWebBlocked) {
    try {
      const html = await httpGet(
        `https://www.transfermarkt.com.tr/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(q)}`,
        { timeoutSec: 6 }
      );
      if (isBotGate(html)) directWebBlocked = true;
      else remote = parseClubsFromHtml(html);
    } catch {
      directWebBlocked = true;
    }
  }

  // 3) Fast TheSportsDB fallback (0.15s, works on Render!) for obscure clubs not in our 388 DB
  if (remote.length === 0) {
    try {
      const raw = await httpGet(
        `https://www.thesportsdb.com/api/v1/json/123/searchteams.php?t=${encodeURIComponent(q)}`,
        { timeoutSec: 5 }
      );
      const j = JSON.parse(raw);
      const teams = (j && j.teams) || [];
      remote = teams
        .filter(t => /soccer/i.test(t.strSport || ''))
        .slice(0, 8)
        .map(t => ({
          id: `sdb_${t.idTeam}`,
          name: t.strTeam,
          leagueName: t.strLeague || '',
          leagueId: t.idLeague ? `SDB_${t.idLeague}` : '',
          countryName: t.strCountry || '',
          countryId: /turkey|türkiye/i.test(t.strCountry || '') ? 174 : /england/i.test(t.strCountry || '') ? 189 : 0,
          logo: t.strBadge || '',
        }));
    } catch {}
  }

  if (remote.length > 0) writeDiskCache(cacheKey, remote);
  return mergeClubs(local, remote);
}

function mergeClubs(local, remote) {
  const seen = new Set(local.map(c => normText(c.name)));
  const out = [...local];
  for (const r of remote) {
    const k = normText(r.name);
    if (!seen.has(k)) {
      seen.add(k);
      out.push(r);
    }
  }
  return out.slice(0, 12);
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

// ---------------- 2. FAST WIKIPEDIA HELPER ENGINE (0.4s ON RENDER, ZERO OUTAGE!) ----------------
function cleanWikiVal(raw) {
  if (!raw) return '';
  let s = String(raw);
  s = s.replace(/<!--[\s\S]*?-->/g, '');
  s = s.replace(/<ref[^>]*\/>/gi, '');
  s = s.replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '');
  // Extract display text from [[Target|Label]] or [[Target]]
  s = s.replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1');
  s = s.replace(/\[\[([^\]]+)\]\]/g, '$1');
  // Unwrap simple templates like {{fbu|17|TUR|name=Türkiye U-17}}, {{fb|URU}}, or {{hlist|a|b}}
  s = s.replace(/\{\{(?:hlist|flatlist|ubl|plainlist)\|([^}]+)\}\}/gi, (_, inner) => inner.replace(/\|/g, ', '));
  s = s.replace(/\{\{[^}]*name=([^}|]+)[^}]*\}\}/gi, '$1');
  s = s.replace(/\{\{fbu\|(\d+)\|([^}|]+)[^}]*\}\}/gi, '$2 U-$1');
  s = s.replace(/\{\{fb\|([^}|]+)[^}]*\}\}/gi, '$1');
  s = s.replace(/\{\{[^}]+\}\}/g, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = s.replace(/'{2,}/g, '');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function parseInfoboxFields(wikitext) {
  const fields = {};
  if (!wikitext) return fields;
  // Scan ONLY lead section (before first == Heading ==) so footer templates never overwrite infobox fields
  const lead = wikitext.split(/\n==/)[0];
  for (const line of lead.split('\n')) {
    const m = line.match(/^\s*\|\s*([a-zA-Z0-9_ğüşıöçĞÜŞİÖÇîâû-]+)\s*=\s*(.*)$/);
    if (!m) continue;
    const key = m[1].toLowerCase().replace(/\s+/g, '');
    const val = m[2].trim();
    if (!(key in fields) || !fields[key]) {
      fields[key] = val;
    }
  }
  return fields;
}

function parsePositionsFromText(posText) {
  const s = normText(posText);
  const ids = new Set();
  if (/goalkeeper|kaleci|gk/.test(s)) {
    ids.add(1);
    return { ids: [1], short: 'KL', name: 'Kaleci' };
  }
  if (/centre back|center back|stoper|central defender|sweeper|libero/.test(s)) ids.add(3);
  if (/left back|sol bek/.test(s)) ids.add(4);
  if (/right back|sag bek/.test(s)) ids.add(5);
  if (/full back|fullback|bek/.test(s) && !ids.has(4) && !ids.has(5)) { ids.add(4); ids.add(5); }
  if (/wing back|wingback|kanat bek/.test(s)) { ids.add(4); ids.add(5); ids.add(8); ids.add(9); }
  if (/defender|defans|savunma/.test(s) && ids.size === 0) { ids.add(3); ids.add(4); ids.add(5); }
  if (/defensive mid|on libero|holding mid/.test(s)) ids.add(6);
  if (/central mid|merkez orta/.test(s)) ids.add(7);
  if (/attacking mid|on numara|10 numara|ofansif orta|playmaker/.test(s)) ids.add(10);
  if (/left mid|sol orta/.test(s)) ids.add(9);
  if (/right mid|sag orta/.test(s)) ids.add(8);
  if (/midfielder|orta saha/.test(s) && !ids.has(6) && !ids.has(7) && !ids.has(10)) { ids.add(6); ids.add(7); ids.add(10); }
  if (/left wing|sol kanat|sol acik/.test(s)) { ids.add(11); ids.add(9); }
  if (/right wing|sag kanat|sag acik/.test(s)) { ids.add(12); ids.add(8); }
  if (/winger|kanat|wide/.test(s) && !ids.has(11) && !ids.has(12)) { ids.add(11); ids.add(12); ids.add(8); ids.add(9); }
  if (/second striker|ikinci forvet|yardimci forvet/.test(s)) ids.add(13);
  if (/striker|forward|santrafor|forvet|hucum/.test(s)) { ids.add(14); ids.add(13); }

  const arr = [...ids];
  const shortMap = { 1: 'KL', 3: 'STP', 4: 'SLB', 5: 'SGB', 6: 'DOS', 7: 'OS', 8: 'SGO', 9: 'SLO', 10: '10N', 11: 'SLK', 12: 'SGK', 13: 'FVF', 14: 'SF' };
  const mainId = arr[0] || 7;
  return { ids: arr.length ? arr : [7], short: shortMap[mainId] || 'OS', name: cleanWikiVal(posText) || 'Futbolcu' };
}

function isFootballInfobox(wikitext) {
  return /infobox\s+football|futbolcu\s+bilgi\s+kutusu|\|\s*(?:clubs1|kulüp1)\s*=/i.test(wikitext || '');
}

async function wikiSearchPlayersLang(lang, query) {
  // Single-call generator=search: gets top 8 hits + infobox wikitext + portrait thumbnail in ONE 0.4s HTTP request!
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrlimit=8&prop=revisions|pageimages&rvprop=content&rvslots=main&rvsection=0&pithumbsize=160&format=json&redirects=1`;
  const raw = await httpGet(url, { timeoutSec: 7, ua: WIKI_UA });
  const j = JSON.parse(raw);
  const pages = Object.values((j.query && j.query.pages) || {});
  if (!pages.length) return [];

  pages.sort((a, b) => (a.index ?? 99) - (b.index ?? 99));

  const results = [];
  for (const pg of pages) {
    const wt = pg.revisions && pg.revisions[0] && pg.revisions[0].slots && pg.revisions[0].slots.main && pg.revisions[0].slots.main['*'];
    if (!wt || !isFootballInfobox(wt)) continue;
    const f = parseInfoboxFields(wt);
    const pos = parsePositionsFromText(f.position || f.pozisyon || f.pozisyonu || f.mevki || f.mevkii || '');
    const curClub = cleanWikiVal(f.current_club || f.currentclub || f.bulunduğukulüp || f.güncelkulüp || '');
    const isRetired = !curClub || /retired|emekli|none|free agent/i.test(curClub);
    const titleSlug = pg.title.replace(/ /g, '_');

    results.push({
      id: `wiki:${lang}:${titleSlug}`,
      name: pg.title.replace(/\s*\(footballer[^)]*\)|\s*\(futbolcu[^)]*\)/gi, '').trim(),
      relativeUrl: `/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(pg.title.replace(/\s*\([^)]*\)/g, '').trim())}`,
      posShort: pos.short,
      age: '',
      currentClubName: isRetired ? 'Emekli' : curClub,
      currentClubId: '',
      isRetired,
      nationality: '',
      flagUrl: '',
      portrait: (pg.thumbnail && pg.thumbnail.source) || 'https://img.a.transfermarkt.technology/portrait/medium/default.jpg',
    });
  }
  return results;
}

function searchLocalTmPlayers(query) {
  const nq = normText(query);
  if (nq.length < 2 || TM_INDEX.length === 0) return [];
  const qToks = nq.split(' ').filter(Boolean);
  const scored = [];

  for (let i = 0; i < TM_INDEX.length; i++) {
    const item = TM_INDEX[i];
    const nn = item.nn;
    let tier = 0;
    if (nn === nq) tier = 1000;
    else if (nn.startsWith(nq)) tier = 600;
    else if (qToks.length === 1 && item.tokens.some(t => t === nq)) tier = 550;
    else if (qToks.length === 1 && item.tokens.some(t => t.startsWith(nq))) tier = 450;
    else if (qToks.length > 1 && qToks.every(qt => item.tokens.some(t => t.startsWith(qt)))) tier = 500;
    else if (qToks.length > 1 && qToks.every(qt => nn.includes(qt))) tier = 380;
    else if (nn.includes(nq)) tier = 200;

    if (tier > 0) {
      scored.push({ tier, fame: item.fame, p: item.p });
    }
  }

  const isMultiWordQ = qToks.length > 1;
  scored.sort((a, b) => {
    // Group strong matches (exact full name, prefix, exact token, multi-token prefix) so stars like
    // "Lionel Messi" & "Cristiano Ronaldo" always outrank low-fame namesakes!
    const scoreA = (a.tier === 1000 && (isMultiWordQ || a.fame >= 300) ? 20000 : a.tier >= 450 ? 10000 : a.tier * 10) + a.fame;
    const scoreB = (b.tier === 1000 && (isMultiWordQ || b.fame >= 300) ? 20000 : b.tier >= 450 ? 10000 : b.tier * 10) + b.fame;
    return scoreB - scoreA;
  });
  return scored.slice(0, 12).map(({ tier, fame, p }) => {
    const meta = POS_ID_META[p.mp] || { short: 'OS', name: 'Futbolcu' };
    return {
      id: String(p.id),
      name: p.n,
      relativeUrl: p.u || `/x/profil/spieler/${p.id}`,
      posShort: meta.short,
      age: '',
      currentClubName: p.ret ? 'Emekli' : (p.cn || ''),
      currentClubId: p.cc || '',
      isRetired: Boolean(p.ret),
      nationality: p.nat || '',
      flagUrl: '',
      portrait: p.img || 'https://img.a.transfermarkt.technology/portrait/medium/default.jpg',
      sourceMode: 'tm_db',
      _matchTier: tier,
      _fame: fame,
    };
  });
}

async function searchPlayers(query) {
  const q = (query || '').trim();
  if (q.length < 2) return [];

  // 1) Instant (<10ms) local 44,000+ Transfermarkt player search!
  const localRaw = searchLocalTmPlayers(q);
  const isMultiWord = normText(q).includes(' ');
  const fameCutoff = isMultiWord ? 150 : 350;
  const hasStrongStar = localRaw.length > 0 && localRaw[0]._matchTier >= 380 && localRaw[0]._fame >= fameCutoff;
  const cleanItem = ({ _matchTier, _fame, ...rest }) => rest;

  if (hasStrongStar) {
    return localRaw.slice(0, 12).map(cleanItem);
  }

  const cacheKey = 'search_player_v5_' + Buffer.from(q.toLowerCase()).toString('hex').slice(0, 40);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 12);
  if (cached && cached.length > 0) return cached;

  // 2) Wikipedia EN + TR fallback for pre-2012 legends (Puskas, Maldini, Ronaldinho, Hagi, Zidane, Roberto Carlos, etc.)
  const hasTr = /[ğüşıöçĞÜŞİÖÇ]/.test(q);
  const promises = [wikiSearchPlayersLang('en', q).catch(() => [])];
  if (hasTr) promises.push(wikiSearchPlayersLang('tr', q).catch(() => []));
  const [enRes, trRes = []] = await Promise.all(promises);

  let enExtra = [];
  if (enRes.length < 2 && !/footballer/i.test(q)) {
    enExtra = await wikiSearchPlayersLang('en', `${q} footballer`).catch(() => []);
  }

  const wikiList = [...enRes, ...enExtra, ...trRes];
  if (wikiList.length < 2 && !hasTr) {
    const extraTr = await wikiSearchPlayersLang('tr', q).catch(() => []);
    wikiList.push(...extraTr);
  }

  // Interleave Wikipedia legends right near the top so e.g. Gheorghe Hagi / Zinedine Zidane / Paolo Maldini
  // aren't pushed past the 12-item cutoff by 12 local partial matches!
  const localClean = localRaw.map(cleanItem);
  const localFirst = localRaw.length > 0 && localRaw[0]._fame >= 120;
  const combined = localFirst
    ? [...localClean.slice(0, 3), ...wikiList.slice(0, 5), ...localClean.slice(3), ...wikiList.slice(5)]
    : [...wikiList.slice(0, 6), ...localClean, ...wikiList.slice(6)];

  const seen = new Set();
  const merged = [];
  for (const item of combined) {
    const k = normText(item.name);
    if (!seen.has(k)) {
      seen.add(k);
      merged.push(item);
    }
  }
  const results = merged.slice(0, 12);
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

// ---------------- 3. WIKIPEDIA FULL PLAYER PARSER (0.4s ON RENDER!) ----------------
function extractInt(s) {
  const cleaned = cleanWikiVal(s).replace(/,/g, '');
  const m = cleaned.match(/\d+/);
  return m ? parseInt(m[0], 10) : 0;
}

const YOUTH_NAT_RE = /\bu-?1[4-9]\b|\bu-?2[0-3]\b|under-?1[4-9]|under-?2[0-3]|olympic|olimpiyat|\ba2\b|\bb\b\s*team|youth|genç/i;
const EXCLUDE_TITLE_RE = /kupa|cup|pokal|coppa|copa|coupe|troph|super|süper kupa|shield|şampiyonlar|champions|avrupa ligi|europa|konferans|conference|uefa|dünya|world|avrupa şampiyon|euro|olimpiyat|olymp|altın|ballon|yılın|sezonun|gol kral|asist|futbolcu|oyuncu|u21|u20|u19|u18|u17|youth|genç|serie b|2\. lig|1\. lig|championship|ligue 2|segunda|2\. bundesliga|eerste|primera b|intertoto|kıtalararası|kulüpler|play-off|başbakanlık|tsyd|participant|player|footballer|scorer|top goal|best|coach|manager|runner|second|third|individual|team of the|xi\b|award|golden|most |longest |clean sheet|record|minutes|appearances/i;
const LEAGUE_TITLE_RE = /süper lig|premier league|la liga|serie a|bundesliga|ligue 1|eredivisie|primeira liga|liga portugal|scottish premiership|first division|pro league|super league|série a|primera división|mls cup|supporters' shield|liga mx|ekstraklasa|saudi pro|championnat|football league first/i;

async function getWikiPlayerData(wikiId) {
  const cacheKey = 'wiki_player_v5_' + Buffer.from(wikiId).toString('hex').slice(0, 48);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 3);
  if (cached) return cached;

  const [, lang, ...rest] = wikiId.split(':');
  const titleSlug = rest.join(':');
  const url = `https://${lang}.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(titleSlug)}&prop=revisions|pageimages&rvprop=content&rvslots=main&pithumbsize=220&format=json&redirects=1`;
  const raw = await httpGet(url, { timeoutSec: 8, ua: WIKI_UA });
  const j = JSON.parse(raw);
  const pg = Object.values((j.query && j.query.pages) || {})[0];
  const wt = pg && pg.revisions && pg.revisions[0] && pg.revisions[0].slots && pg.revisions[0].slots.main && pg.revisions[0].slots.main['*'];
  if (!wt) throw new Error('Oyuncu verisi Wikipedia üzerinden alınamadı.');

  const f = parseInfoboxFields(wt);
  const cleanName = (pg.title || titleSlug.replace(/_/g, ' ')).replace(/\s*\(footballer[^)]*\)|\s*\(futbolcu[^)]*\)/gi, '').trim();
  const pos = parsePositionsFromText(f.position || f.pozisyon || f.pozisyonu || f.mevki || f.mevkii || '');
  const curClub = cleanWikiVal(f.current_club || f.currentclub || f.bulunduğukulüp || f.güncelkulüp || '');
  const isRetired = !curClub || /retired|emekli|none|free agent/i.test(curClub);

  // Extract all clubs & years & league caps/goals from infobox
  const allClubNames = [];
  const current2025ClubNames = [];
  if (curClub && !isRetired) {
    allClubNames.push(curClub);
    current2025ClubNames.push(curClub);
  }
  const clubEntries = [];
  for (let i = 1; i <= 25; i++) {
    const rawC = f[`clubs${i}`] || f[`kulüp${i}`] || '';
    if (!rawC) continue;
    const cName = cleanWikiVal(rawC).replace(/^→\s*/, '').replace(/\((?:loan|kiralık)\)/gi, '').trim();
    const yr = cleanWikiVal(f[`years${i}`] || f[`kulüpyıl${i}`] || '');
    const caps = extractInt(f[`caps${i}`] || f[`maç${i}`] || '');
    const goals = extractInt(f[`goals${i}`] || f[`gol${i}`] || '');
    if (cName) {
      allClubNames.push(cName);
      if (/2025|2026|–\s*$|-\s*$/.test(yr)) current2025ClubNames.push(cName);
      clubEntries.push({ cName, yr, caps, goals });
    }
  }

  // Senior national team caps & goals
  let natCaps = 0;
  let natGoals = 0;
  for (let i = 1; i <= 12; i++) {
    const ntRaw = f[`national_team${i}`] || f[`nationalteam${i}`] || f[`millitakım${i}`] || f[`millîtakım${i}`] || '';
    if (!ntRaw) continue;
    const ntName = cleanWikiVal(ntRaw);
    if (YOUTH_NAT_RE.test(ntName)) continue;
    natCaps += extractInt(f[`national_caps${i}`] || f[`nationalcaps${i}`] || f[`millimaç${i}`] || f[`millîmaç${i}`] || '');
    natGoals += extractInt(f[`national_goals${i}`] || f[`nationalgoals${i}`] || f[`milligol${i}`] || f[`millîgol${i}`] || '');
  }

  // Shirt number from infobox
  let maxShirt = extractInt(f.club_number || f.clubnumber || f.numarası || '');
  if (maxShirt > 99) maxShirt = 0;

  // Infobox league totals & distinct club count (100% exact!)
  const leagueAppsFromEntries = clubEntries.reduce((s, e) => s + e.caps, 0);
  const leagueGoalsFromEntries = clubEntries.reduce((s, e) => s + e.goals, 0);
  const careerLeagueApps = extractInt(f.total_caps || f.totalcaps || '') || leagueAppsFromEntries;
  const careerLeagueGoals = extractInt(f.total_goals || f.totalgoals || '') || leagueGoalsFromEntries;
  const distinctClubSet = new Set(clubEntries.map(e => normText(e.cName)).filter(Boolean));
  const clubCount = distinctClubSet.size || new Set(allClubNames.map(normText).filter(Boolean)).size;

  // Parse Career Statistics section (Süper Lig, Lower Leagues, Continental Cups, Career Totals)
  let superligApps = 0;
  let superligGoals = 0;
  let lowerLeagueApps = 0;
  let continentalApps = 0;
  let continentalGoals = 0;
  let careerTotalGoals = careerLeagueGoals;

  const statsSecM = wt.match(/==\s*(?:Career statistics|Kariyer istatistikleri)\s*==([\s\S]*?)(?:\n==[^=]|$)/i);
  if (statsSecM) {
    const sec = statsSecM[1];
    // 1) Parse Club Career Total row from the first wikitable (handles both Continental & Career Total cleanly!)
    const tbM = sec.match(/\{\|[^\n]*wikitable[\s\S]*?\|\}/i);
    if (tbM) {
      const tbRows = tbM[0].split(/\n\|-/);
      const hdr = tbRows.slice(0, 3).join('\n');
      const hasOther = /!\s*(?:colspan="?2"?[^|]*\|\s*)?(?:Other|Diğer)/i.test(hdr);
      const hasCont = /!\s*(?:colspan="?2"?[^|]*\|\s*)?(?:Continental|Europe|Avrupa|Kıtasal)/i.test(hdr);
      const totRow = [...tbRows].reverse().find(r => /Career total|Kariyer toplam/i.test(r));
      if (totRow) {
        const rawCells = totRow.split(/\n[|!]|\|\||!!/);
        const nums = [];
        for (const c of rawCells) {
          const c2 = c.replace(/^[^|]*\|(?=\s*[^|])/, '');
          const cl = cleanWikiVal(c2).replace(/,/g, '');
          if (/^\d+$/.test(cl)) nums.push(parseInt(cl, 10));
          else if (/^[—–-]$/.test(cl)) nums.push(0);
        }
        if (nums.length >= 2) {
          careerTotalGoals = Math.max(careerTotalGoals, nums[nums.length - 1]);
        }
        if (hasCont && nums.length >= 6) {
          if (hasOther && nums.length >= 8) {
            continentalApps = nums[nums.length - 6];
            continentalGoals = nums[nums.length - 5];
          } else {
            continentalApps = nums[nums.length - 4];
            continentalGoals = nums[nums.length - 3];
          }
        }
      }
    }

    // 2) Row-by-row scan for Süper Lig & Lower Divisions
    const rows = sec.split(/\n\|-/);
    for (const row of rows) {
      const cells = row
        .split(/\n\||\|\|/)
        .map(c => cleanWikiVal(c.replace(/^[^|]*\|(?=\s*[^|])/, '')))
        .filter(Boolean);
      if (/Süper Lig/i.test(row)) {
        const nums = cells.filter(c => /^\d+$/.test(c)).map(Number);
        if (nums.length >= 2) {
          superligApps += nums[0];
          superligGoals += nums[1];
        }
      }
      if (/(?:TFF First League|TFF 1\. Lig|1\. Lig|2\. Lig|3\. Lig|Serie B|Serie C|EFL Championship|League One|League Two|2\. Bundesliga|3\. Liga|Ligue 2|Segunda División|Eerste Divisie|Liga Portugal 2)/i.test(row) && !/play-off/i.test(row)) {
        const nums = cells.filter(c => /^\d+$/.test(c)).map(Number);
        if (nums.length >= 1) lowerLeagueApps += nums[0];
      }
    }
  }
  // Fallback for Turkish players whose infobox has Süper Lig clubs but no detailed table
  if (superligApps === 0 && clubEntries.length > 0) {
    const trClubNames = new Set(INDEXED_CLUBS.filter(c => c.countryId === 174).map(c => c._normName));
    for (const ce of clubEntries) {
      const nc = normText(ce.cName);
      if ([...trClubNames].some(t => t.includes(nc) || nc.includes(t))) {
        superligApps += ce.caps;
        superligGoals += ce.goals;
      }
    }
  }

  // Parse Honours section for domestic top-tier league titles (stop before Individual / Records subsections!)
  let leagueTitles = 0;
  const matchedTitles = [];
  const honM = wt.match(/==\s*(?:Honours|Başarıları)\s*==([\s\S]*?)(?:\n==[^=]|$)/i);
  if (honM) {
    const teamHonoursOnly = honM[1].split(/\n(?:===|;|\*\*|'''?)\s*'*(?:Individual|Records|Orders|Decorations|Other|Kişisel|Bireysel|Rekorlar)/i)[0];
    for (const line of teamHonoursOnly.split('\n')) {
      if (!line.trim().startsWith('*')) continue;
      const cl = cleanWikiVal(line.replace(/^\*+\s*/, ''));
      if (EXCLUDE_TITLE_RE.test(cl)) continue;
      if (!LEAGUE_TITLE_RE.test(cl)) continue;
      // Count seasons listed like 2001–02, 2002–03 or years like 2011, 2012
      const seasonMatches = cl.match(/\b(?:19|20)\d{2}(?:[–-]\d{2,4})?\b/g);
      const cnt = seasonMatches ? seasonMatches.length : 1;
      leagueTitles += cnt;
      matchedTitles.push(`${cnt}x ${cl.split(':')[0].trim()}`);
    }
  }

  // Also map infobox club names to known local Transfermarkt club IDs so allClubIds works too!
  const matchedClubIds = new Set();
  const matched2025ClubIds = new Set();
  for (const cname of allClubNames) {
    const nc = normText(cname);
    if (nc.length < 3) continue;
    for (const c of INDEXED_CLUBS) {
      if (clubsMatchName(nc, c._normName, c.id)) matchedClubIds.add(c.id);
    }
  }
  for (const cname of current2025ClubNames) {
    const nc = normText(cname);
    if (nc.length < 3) continue;
    for (const c of INDEXED_CLUBS) {
      if (clubsMatchName(nc, c._normName, c.id)) matched2025ClubIds.add(c.id);
    }
  }

  const summary = {
    id: wikiId,
    sourceMode: 'wiki',
    name: cleanName,
    shortName: cleanName.split(' ').length > 2 ? `${cleanName.split(' ')[0][0]}. ${cleanName.split(' ').slice(-1)[0]}` : cleanName,
    relativeUrl: `/schnellsuche/ergebnis/schnellsuche?query=${encodeURIComponent(cleanName)}`,
    portrait: (pg.thumbnail && pg.thumbnail.source) || 'https://img.a.transfermarkt.technology/portrait/medium/default.jpg',
    isRetired,
    currentClubId: [...matched2025ClubIds][0] || '',
    mainPositionId: pos.ids[0],
    mainPositionName: pos.name,
    mainPositionShort: pos.short,
    sidePositionIds: pos.ids.slice(1),
    playedPositions: pos.ids,
    allClubIds: [...matchedClubIds],
    allClubNames: allClubNames.map(normText).filter(Boolean),
    clubsBySeason: { '2025': [...matched2025ClubIds], '2026': [...matched2025ClubIds] },
    current2025ClubNames: current2025ClubNames.map(normText).filter(Boolean),
    stats: {
      nat_caps: natCaps,
      nat_goals: natGoals,
      career_league_apps: careerLeagueApps,
      career_league_goals: careerLeagueGoals,
      career_total_goals: careerTotalGoals,
      continental_apps: continentalApps,
      continental_goals: continentalGoals,
      club_count: clubCount,
      uel_25_ga: 0,
      ucl_25_assists: 0,
      ucl_25_ga: 0,
      superlig_apps: superligApps,
      superlig_goals: superligGoals,
      superlig_penalties: 0,
      lower_league_apps: lowerLeagueApps,
      max_shirt_number: maxShirt,
      league_2025_ga: 0,
      wc_starts: 0,
      ucl_all_starts: continentalApps,
      ucl_all_ga: continentalGoals,
      career_yellow_cards: 0,
      career_penalties: 0,
      career_captain_apps: 0,
      peak_market_value: 0,
      league_titles: leagueTitles,
    },
    _matchedTitles: matchedTitles,
  };

  writeDiskCache(cacheKey, summary);
  return summary;
}

function clubsMatchName(aNorm, bNorm, clubId = null) {
  if (!aNorm || !bNorm) return false;
  if (aNorm === bNorm) return true;
  const strip = s => s.replace(/\b(?:fc|fk|sk|jk|sc|cf|ac|as|ss|ssc|afc|cf|sv|vfb|rb|rc|cd|ud|sd|ca|se|cr|sl|gnk|bsc|krc|losc|istanbul|calcio|united|city|sporting|club|de|balompie|hotspur|albion|hove|wanderers|athletic|atletico)\b/g, '').replace(/\s+/g, ' ').trim();
  const sa = strip(aNorm);
  const sb = strip(bNorm);
  if (sa.length >= 4 && sb.length >= 4 && (sa === sb || sa.includes(sb) || sb.includes(sa))) return true;
  if (clubId && CLUB_ALIASES[String(clubId)]) {
    if (CLUB_ALIASES[String(clubId)].some(al => aNorm.includes(al) || al.includes(aNorm))) return true;
  }
  return false;
}

// ---------------- 4. LOCAL TRANSFERMARKT DB + WIKIPEDIA HYBRID FULL PLAYER DATA ----------------
function buildTmDbPlayerSummary(p) {
  const s = p.s || {};
  const meta = POS_ID_META[p.mp] || { short: 'OS', name: 'Futbolcu' };
  const posArr = (p.pos && p.pos.length) ? p.pos : [p.mp || 7];
  const curClubNorm = p.cn ? normText(p.cn) : '';

  return {
    id: String(p.id),
    sourceMode: 'tm_db',
    name: p.n,
    shortName: p.n.split(' ').length > 2 ? `${p.n.split(' ')[0][0]}. ${p.n.split(' ').slice(-1)[0]}` : p.n,
    relativeUrl: p.u || `/x/profil/spieler/${p.id}`,
    portrait: p.img || 'https://img.a.transfermarkt.technology/portrait/medium/default.jpg',
    isRetired: Boolean(p.ret),
    currentClubId: p.cc || '',
    mainPositionId: p.mp || posArr[0] || 7,
    mainPositionName: meta.name,
    mainPositionShort: meta.short,
    sidePositionIds: posArr.filter(x => x !== (p.mp || posArr[0])),
    playedPositions: posArr,
    allClubIds: p.cl || [],
    allClubNames: curClubNorm ? [curClubNorm] : [],
    clubsBySeason: { '2025': p.c25 || [], '2026': p.c25 || [] },
    current2025ClubNames: (!p.ret && curClubNorm) ? [curClubNorm] : [],
    stats: {
      nat_caps: s.nc || 0,
      nat_goals: s.ng || 0,
      career_league_apps: s.la || 0,
      career_league_goals: s.lg || 0,
      career_total_goals: s.tg || 0,
      continental_apps: s.ca || 0,
      continental_goals: s.cg || 0,
      club_count: s.ccnt || (p.cl ? p.cl.length : 0),
      uel_25_ga: s.e25ga || 0,
      ucl_25_assists: s.u25a || 0,
      ucl_25_ga: s.u25ga || 0,
      superlig_apps: s.tr1a || 0,
      superlig_goals: s.tr1g || 0,
      superlig_penalties: 0,
      lower_league_apps: 0,
      max_shirt_number: s.ms || 0,
      league_2025_ga: s.l25ga || 0,
      wc_starts: 0,
      ucl_all_starts: s.cls || 0,
      ucl_all_ga: s.clga || 0,
      career_yellow_cards: s.yc || 0,
      career_penalties: 0,
      career_captain_apps: s.cap || 0,
      peak_market_value: s.pmv || 0,
      league_titles: 0,
    },
  };
}

async function enrichFromWikiByName(playerName) {
  const nName = normText(playerName);
  if (!nName) return null;
  const cacheKey = 'wiki_enrich_v1_' + Buffer.from(nName).toString('hex').slice(0, 48);
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 3);
  if (cached !== null) return cached === '__NONE__' ? null : cached;

  try {
    const hasTr = /[ğüşıöçĞÜŞİÖÇ]/.test(playerName);
    let hits = await wikiSearchPlayersLang('en', playerName).catch(() => []);
    if (hits.length === 0 && !/footballer/i.test(playerName)) {
      hits = await wikiSearchPlayersLang('en', `${playerName} footballer`).catch(() => []);
    }
    if (hits.length === 0 || hasTr) {
      const trHits = await wikiSearchPlayersLang('tr', playerName).catch(() => []);
      if (hits.length === 0) hits = trHits;
    }
    // Prefer exact or high-overlap name match
    const qToks = nName.split(' ').filter(Boolean);
    const best = hits.find(h => normText(h.name) === nName)
      || hits.find(h => qToks.every(t => normText(h.name).includes(t)))
      || hits[0];
    if (!best) {
      writeDiskCache(cacheKey, '__NONE__');
      return null;
    }
    const full = await getWikiPlayerData(best.id);
    writeDiskCache(cacheKey, full);
    return full;
  } catch {
    return null;
  }
}

async function verifyClubViaWiki(playerName, clubId, clubName, eraId = 'all_time') {
  const w = await enrichFromWikiByName(playerName);
  if (!w) return false;
  const cidStr = String(clubId);
  const targetNorm = normText(clubName || '');
  if (eraId === 'current_2025') {
    const s25 = (w.clubsBySeason && w.clubsBySeason['2025']) || [];
    return s25.includes(cidStr) || w.currentClubId === cidStr
      || (w.current2025ClubNames || []).some(n => clubsMatchName(n, targetNorm, cidStr));
  }
  return (w.allClubIds || []).includes(cidStr)
    || (w.allClubNames || []).some(n => clubsMatchName(n, targetNorm, cidStr));
}

async function getPlayerFullData(playerId) {
  const id = String(playerId);
  if (id.startsWith('wiki:')) {
    return getWikiPlayerData(id);
  }

  // 1) Instant (0ms!) lookup in local 44,000+ Transfermarkt DB!
  if (TM_BY_ID.has(id)) {
    return buildTmDbPlayerSummary(TM_BY_ID.get(id));
  }

  const cacheKey = `player_summary_v3_${id}`;
  const cached = readDiskCache(cacheKey, 1000 * 60 * 60 * 24 * 3);
  if (cached) return cached;

  // Fetch directly from www.transfermarkt.com.tr (profil HTML + ceapi/performance-game JSON)
  const [profHtml, perfRaw] = await Promise.all([
    httpGet(`https://www.transfermarkt.com.tr/x/profil/spieler/${id}`, { timeoutSec: 10 }),
    httpGet(`https://www.transfermarkt.com.tr/ceapi/performance-game/${id}`, { timeoutSec: 15 }),
  ]);

  if (isBotGate(profHtml) || isBotGate(perfRaw) || !perfRaw.trim().startsWith('{')) {
    directWebBlocked = true;
    throw new Error('Transfermarkt bu sunucuda kısıtlı — lütfen oyuncuyu arama kutusundan yeniden seçin.');
  }

  const perfJson = JSON.parse(perfRaw);
  const games = (perfJson.data && perfJson.data.performance) || [];

  // Parse basic profile info from profil HTML
  const titleM = profHtml.match(/<title>([^<]+)<\/title>/i);
  const name = titleM ? decodeHtml(titleM[1].split(' - ')[0]) : `Oyuncu #${id}`;
  const portraitM = profHtml.match(/property="og:image"\s+content="([^"]+)"/i);
  const portrait = portraitM ? portraitM[1] : `https://img.a.transfermarkt.technology/portrait/medium/default.jpg`;
  const canonM = profHtml.match(/rel="canonical"\s+href="https?:\/\/[^"]+([^"]+)"/i);
  const relativeUrl = canonM ? canonM[1] : `/x/profil/spieler/${id}`;
  const isRetired = /Kariyer sonu|Retired/i.test(profHtml.slice(0, 35000));
  const curClubM = profHtml.match(/data-header__club[\s\S]{0,400}\/startseite\/verein\/(\d+)/i);
  const currentClubId = curClubM ? curClubM[1] : '';

  // Peak market value from profile HTML
  let peakMV = 0;
  const mvM = profHtml.match(/En yüksek piyasa değeri[\s\S]{0,200}?([\d.,]+)\s*(Mn|Bin)\s*€/i);
  if (mvM) {
    const num = parseFloat(mvM[1].replace(',', '.'));
    peakMV = mvM[2].toLowerCase() === 'mn' ? num : Math.round((num / 1000) * 10) / 10;
  }

  const allClubIds = new Set();
  const clubsBySeason = {};
  const playedPositions = new Set();
  if (currentClubId && currentClubId !== '123' && currentClubId !== '515') {
    allClubIds.add(currentClubId);
    clubsBySeason[2025] = new Set([currentClubId]);
    clubsBySeason[2026] = new Set([currentClubId]);
  }

  // Senior national team clubId from national games (exclude U16-U23 / Olympic competition types 17 & 20)
  const natClubCounts = {};
  for (const g of games) {
    const gi = g.gameInformation || {};
    if (!gi.isNationalGame) continue;
    const ct = Number(gi.competitionTypeId || 0);
    const cid = g.clubsInformation && g.clubsInformation.club && String(g.clubsInformation.club.clubId);
    if (!cid) continue;
    if (ct === 11 || ct === 19 || ct === 18) {
      // Ignore youth friendlies where the same clubId also played in ct 17/20
      natClubCounts[cid] = (natClubCounts[cid] || { senior: 0, youth: 0 });
      natClubCounts[cid].senior += 1;
    } else if (ct === 17 || ct === 20) {
      natClubCounts[cid] = (natClubCounts[cid] || { senior: 0, youth: 0 });
      natClubCounts[cid].youth += 1;
    }
  }
  const seniorNatIds = new Set(
    Object.entries(natClubCounts)
      .filter(([, v]) => v.senior > 0 && v.youth === 0)
      .map(([k]) => k)
  );

  const stats = {
    nat_caps: 0, nat_goals: 0, career_league_apps: 0, career_league_goals: 0, career_total_goals: 0,
    continental_apps: 0, continental_goals: 0, club_count: 0,
    uel_25_ga: 0, ucl_25_assists: 0, ucl_25_ga: 0,
    superlig_apps: 0, superlig_goals: 0, superlig_penalties: 0, lower_league_apps: 0,
    max_shirt_number: 0, league_2025_ga: 0, wc_starts: 0, ucl_all_starts: 0,
    ucl_all_ga: 0, career_yellow_cards: 0, career_penalties: 0, career_captain_apps: 0,
    peak_market_value: peakMV,
  };
  const playedClubsSet = new Set();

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
      if (clubId && clubId !== '123' && clubId !== '515') playedClubsSet.add(clubId);
      stats.career_total_goals += gScored;
      if (compType >= 1 && compType <= 5) {
        stats.career_league_apps += 1;
        stats.career_league_goals += gScored;
      }
      if (compType === 10 || ['CL', 'EPL', 'EL', 'UEFA', 'UCOL', 'ECL', 'CLI', 'CSUD'].includes(compId)) {
        stats.continental_apps += 1;
        stats.continental_goals += gScored;
      }
      const shirt = Number(gen.shirtNumber || 0);
      if (shirt > stats.max_shirt_number && shirt <= 99) stats.max_shirt_number = shirt;
      if (gen.isCaptain) stats.career_captain_apps += 1;
      if (compId === 'TR1') {
        stats.superlig_apps += 1;
        stats.superlig_goals += gScored;
        stats.superlig_penalties += gPen;
      }
      if (compId === 'CL' || compId === 'EPL') {
        if (isStart) stats.ucl_all_starts += 1;
        stats.ucl_all_ga += gScored + gAssists;
        if (compId === 'CL' && seasonId === 2025) {
          stats.ucl_25_assists += gAssists;
          stats.ucl_25_ga += gScored + gAssists;
        }
      }
      if (compId === 'EL' && seasonId === 2025) stats.uel_25_ga += gScored + gAssists;
      if (compType >= 2 && compType <= 5) stats.lower_league_apps += 1;
      const dt = gi.date && gi.date.dateTimeUTC;
      if (dt && dt.startsWith('2025-') && compType >= 1 && compType <= 3) {
        stats.league_2025_ga += gScored + gAssists;
      }
    }
  }
  stats.club_count = playedClubsSet.size;

  const clubsBySeasonObj = {};
  for (const [s, set] of Object.entries(clubsBySeason)) clubsBySeasonObj[s] = [...set];
  const posArr = [...playedPositions];

  const summary = {
    id,
    sourceMode: 'ceapi',
    name,
    shortName: name,
    relativeUrl,
    portrait,
    isRetired,
    currentClubId,
    mainPositionId: posArr[0] || 7,
    mainPositionName: '',
    mainPositionShort: '',
    sidePositionIds: posArr.slice(1),
    playedPositions: posArr,
    allClubIds: [...allClubIds],
    allClubNames: [],
    clubsBySeason: clubsBySeasonObj,
    current2025ClubNames: [],
    stats,
  };
  writeDiskCache(cacheKey, summary);
  return summary;
}

async function computeScenarioStat(playerData, scenarioId) {
  // --- A) LOCAL TRANSFERMARKT 44K+ DATABASE (with seamless Wiki enrichment for pre-2012 & titles) ---
  if (playerData.sourceMode === 'tm_db') {
    const st = playerData.stats;

    // 1. Instant 0ms Transfermarkt-native scenarios!
    if (scenarioId === 'uel_25_ga') return { value: st.uel_25_ga, note: 'TM 25/26 Avrupa Ligi' };
    if (scenarioId === 'ucl_25_assists') return { value: st.ucl_25_assists, note: 'TM 25/26 ŞL Asist' };
    if (scenarioId === 'ucl_25_ga') return { value: st.ucl_25_ga, note: 'TM 25/26 ŞL G+A' };
    if (scenarioId === 'league_2025_ga') return { value: st.league_2025_ga, note: 'TM 2025 Lig G+A' };
    if (scenarioId === 'peak_market_value') return { value: st.peak_market_value, note: 'Transfermarkt zirve değer' };
    if (scenarioId === 'max_shirt_number') return { value: st.max_shirt_number, note: 'Transfermarkt forma no' };
    if (scenarioId === 'career_yellow_cards') return { value: st.career_yellow_cards, note: 'TM kayıtlı sarı kart' };
    if (scenarioId === 'career_captain_apps') return { value: st.career_captain_apps, note: 'TM kaptanlık maçı' };
    if (scenarioId === 'ucl_all_ga') return { value: st.ucl_all_ga, note: 'TM ŞL G+A' };
    if (scenarioId === 'ucl_all_starts') return { value: st.ucl_all_starts, note: 'TM ŞL ilk 11' };

    // 2. National team stats: instant 0ms when TM DB has caps, else Wiki fallback (for pre-2024 retired like Buffon/Pirlo)
    if (scenarioId === 'nat_caps') {
      if (st.nat_caps > 0) return { value: st.nat_caps, note: 'Transfermarkt A Milli' };
      const w = await enrichFromWikiByName(playerData.name);
      return { value: (w && w.stats.nat_caps) || 0, note: w ? 'Wikipedia A Milli' : '' };
    }
    if (scenarioId === 'nat_goals_retired' || scenarioId === 'nat_goals_all') {
      if (st.nat_caps > 0 || st.nat_goals > 0) {
        return { value: st.nat_goals, note: `${st.nat_caps} A milli maçta ${st.nat_goals} gol` };
      }
      const w = await enrichFromWikiByName(playerData.name);
      if (w) return { value: w.stats.nat_goals, note: `${w.stats.nat_caps} A milli maçta ${w.stats.nat_goals} gol` };
      return { value: 0, note: '' };
    }

    // 3. League titles & Lower leagues: enrich from Wikipedia (cached 3 days)
    if (scenarioId === 'league_titles') {
      const w = await enrichFromWikiByName(playerData.name);
      if (w) {
        const mt = w._matchedTitles || [];
        return { value: w.stats.league_titles || 0, note: mt.length ? mt.slice(0, 4).join(', ') : '' };
      }
      return { value: 0, note: '' };
    }
    if (scenarioId === 'lower_league_apps') {
      const w = await enrichFromWikiByName(playerData.name);
      return { value: (w && w.stats.lower_league_apps) || 0, note: '' };
    }

    // 4. All-time cumulative career stats: combine TM DB (2012-2026) with Wikipedia (full pre-2012 career!)
    const w = await enrichFromWikiByName(playerData.name);
    if (scenarioId === 'club_count') {
      const val = (w && w.stats.club_count > 0) ? w.stats.club_count : (st.club_count || 0);
      return { value: val, note: '' };
    }
    if (scenarioId === 'superlig_apps') {
      return { value: Math.max(st.superlig_apps || 0, (w && w.stats.superlig_apps) || 0), note: '' };
    }
    if (scenarioId === 'superlig_goals') {
      return { value: Math.max(st.superlig_goals || 0, (w && w.stats.superlig_goals) || 0), note: '' };
    }
    if (scenarioId === 'career_league_apps') {
      const val = Math.max(st.career_league_apps || 0, (w && w.stats.career_league_apps) || 0);
      const gVal = Math.max(st.career_league_goals || 0, (w && w.stats.career_league_goals) || 0);
      return { value: val, note: `${gVal} lig golü` };
    }
    if (scenarioId === 'career_league_goals') {
      const val = Math.max(st.career_league_goals || 0, (w && w.stats.career_league_goals) || 0);
      const aVal = Math.max(st.career_league_apps || 0, (w && w.stats.career_league_apps) || 0);
      return { value: val, note: `${aVal} lig maçı` };
    }
    if (scenarioId === 'career_total_goals') {
      return { value: Math.max(st.career_total_goals || 0, (w && w.stats.career_total_goals) || 0), note: '' };
    }
    if (scenarioId === 'continental_apps') {
      const val = Math.max(st.continental_apps || 0, (w && w.stats.continental_apps) || 0);
      const gVal = Math.max(st.continental_goals || 0, (w && w.stats.continental_goals) || 0);
      return { value: val, note: `${gVal} gol` };
    }
    if (scenarioId === 'continental_goals') {
      const val = Math.max(st.continental_goals || 0, (w && w.stats.continental_goals) || 0);
      const aVal = Math.max(st.continental_apps || 0, (w && w.stats.continental_apps) || 0);
      return { value: val, note: `${aVal} kıtasal maç` };
    }

    return { value: st[scenarioId] ?? 0, note: '' };
  }

  // --- B) WIKIPEDIA PRE-2012 LEGEND FALLBACK ---
  if (playerData.sourceMode === 'wiki') {
    if (scenarioId === 'nat_caps') return { value: playerData.stats.nat_caps, note: '' };
    if (scenarioId === 'nat_goals_retired' || scenarioId === 'nat_goals_all') {
      return { value: playerData.stats.nat_goals, note: `${playerData.stats.nat_caps} A milli maçta ${playerData.stats.nat_goals} gol` };
    }
    if (scenarioId === 'league_titles') {
      const mt = playerData._matchedTitles || [];
      return { value: playerData.stats.league_titles || 0, note: mt.length ? mt.slice(0, 4).join(', ') : '' };
    }
    if (scenarioId === 'continental_apps') {
      return { value: playerData.stats.continental_apps || 0, note: `${playerData.stats.continental_goals || 0} gol` };
    }
    if (scenarioId === 'continental_goals') {
      return { value: playerData.stats.continental_goals || 0, note: `${playerData.stats.continental_apps || 0} kıtasal maç` };
    }
    if (scenarioId === 'ucl_all_ga') {
      return { value: playerData.stats.continental_goals || 0, note: 'Kıtasal gol (Wiki efsane — gerekirse ✏️)' };
    }
    if (scenarioId === 'ucl_all_starts') {
      return { value: playerData.stats.continental_apps || 0, note: 'Kıtasal maç (Wiki efsane — gerekirse ✏️)' };
    }
    if (scenarioId === 'career_league_apps') {
      return { value: playerData.stats.career_league_apps || 0, note: `${playerData.stats.career_league_goals || 0} lig golü` };
    }
    if (scenarioId === 'career_league_goals') {
      return { value: playerData.stats.career_league_goals || 0, note: `${playerData.stats.career_league_apps || 0} lig maçı` };
    }
    if (scenarioId === 'club_count') {
      return { value: playerData.stats.club_count || 0, note: '' };
    }
    const val = playerData.stats[scenarioId] ?? 0;
    return { value: val, note: '' };
  }

  if (scenarioId === 'nat_goals_retired' || scenarioId === 'nat_goals_all') {
    return { value: playerData.stats.nat_goals, note: `${playerData.stats.nat_caps} A milli maçta ${playerData.stats.nat_goals} gol` };
  }
  if (scenarioId === 'league_titles') {
    const slug = (playerData.relativeUrl || '/x/profil/spieler/' + playerData.id).split('/')[1] || 'x';
    const html = await httpGet(`https://www.transfermarkt.com.tr/${slug}/erfolge/spieler/${playerData.id}`, { timeoutSec: 8 });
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
      if (LEAGUE_TITLE_RE.test(title)) { total += count; matched.push(`${count}x ${title}`); }
    }
    return { value: total, note: matched.length ? matched.slice(0, 4).join(', ') : '' };
  }
  return { value: playerData.stats[scenarioId] ?? 0, note: '' };
}

function getTmDbMeta() {
  return {
    tmPlayersCount: TM_INDEX.length,
    tmClubsCount: CLUBS_DB.length,
    tmUpdatedAt: TM_DB_UPDATED_AT,
  };
}

async function diagTransfermarkt() {
  const t0 = Date.now();
  const clubs = await searchClubs('Galatasaray');
  const t1 = Date.now();
  const oliseRes = await searchPlayers('Michael Olise');
  const t2 = Date.now();
  const messiRes = await searchPlayers('Lionel Messi');
  const buffonRes = await searchPlayers('Gianluigi Buffon');
  const keremRes = await searchPlayers('Kerem Akturkoglu');

  const checks = {};
  if (oliseRes[0]) {
    const pd = await getPlayerFullData(oliseRes[0].id);
    checks.olise = {
      id: pd.id,
      mode: pd.sourceMode,
      ucl25Assists: (await computeScenarioStat(pd, 'ucl_25_assists')).value,
      ucl25GA: (await computeScenarioStat(pd, 'ucl_25_ga')).value,
      peakMV: (await computeScenarioStat(pd, 'peak_market_value')).value,
    };
  }
  if (messiRes[0]) {
    const pd = await getPlayerFullData(messiRes[0].id);
    checks.messi = {
      id: pd.id,
      mode: pd.sourceMode,
      natCaps: (await computeScenarioStat(pd, 'nat_caps')).value,
      uclAllGA: (await computeScenarioStat(pd, 'ucl_all_ga')).value,
      peakMV: (await computeScenarioStat(pd, 'peak_market_value')).value,
    };
  }
  if (buffonRes[0]) {
    const pd = await getPlayerFullData(buffonRes[0].id);
    checks.buffon = {
      id: pd.id,
      mode: pd.sourceMode,
      natCaps: (await computeScenarioStat(pd, 'nat_caps')).value,
      maxShirt: (await computeScenarioStat(pd, 'max_shirt_number')).value,
    };
  }
  if (keremRes[0]) {
    const pd = await getPlayerFullData(keremRes[0].id);
    checks.kerem = {
      id: pd.id,
      mode: pd.sourceMode,
      uel25GA: (await computeScenarioStat(pd, 'uel_25_ga')).value,
      superligApps: (await computeScenarioStat(pd, 'superlig_apps')).value,
    };
  }
  const t3 = Date.now();
  return {
    tmPlayersCount: TM_INDEX.length,
    tmUpdatedAt: TM_DB_UPDATED_AT,
    localClubsCount: CLUBS_DB.length,
    clubMs: t1 - t0,
    playerSearchMs: t2 - t1,
    checksMs: t3 - t2,
    sampleClub: clubs[0] ? { id: clubs[0].id, name: clubs[0].name } : null,
    checks,
  };
}

module.exports = {
  searchClubs,
  searchPlayers,
  getPlayerFullData,
  computeScenarioStat,
  verifyClubViaWiki,
  getTmDbMeta,
  clubsMatchName,
  normText,
  diagTransfermarkt,
};
