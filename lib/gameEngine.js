// 3-Player Admin-Less Kadro Kurma Game Engine
const crypto = require('crypto');
const {
  POS_ALLOWED,
  generateMatchConfig,
} = require('./scenarios');
const {
  getPlayerFullData,
  computeScenarioStat,
  verifyClubViaWiki,
  clubsMatchName,
  normText,
} = require('./transfermarkt');

const rooms = new Map();

function randomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return rooms.has(out) ? randomCode() : out;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Balanced N-player (2..5) snake order for N rounds
function buildSnakeOrder(baseOrder, rounds) {
  const n = baseOrder.length;
  const seq = [];
  for (let r = 0; r < rounds; r++) {
    if (n >= 3 && r === rounds - 1 && rounds % 2 === 1 && rounds >= 5) {
      // Rotate final odd round so sum of draft positions across all players is balanced
      const shift = Math.floor(n / 2);
      for (let i = 0; i < n; i++) seq.push(baseOrder[(i + shift) % n]);
    } else if (r % 2 === 0) {
      seq.push(...baseOrder);
    } else {
      seq.push(...[...baseOrder].reverse());
    }
  }
  return seq;
}

function createRoom({
  mode = 'hotseat',
  playerCount = 3,
  playerNames = [],
  coachNames = [],
  silgiMode = false,
  pack = 'all',
  scenarioId = 'random',
  formationId = 'random',
  constraintId = 'random',
  commonClub = null,
  eraId = 'default',
  keepOrder = false,
} = {}) {
  const count = Math.max(2, Math.min(5, Number(playerCount) || 3));
  const code = randomCode();
  const room = {
    code,
    mode, // 'hotseat' | 'multiplayer'
    playerCount: count,
    createdAt: Date.now(),
    version: 1,
    matchNumber: 0,
    options: {
      silgiMode: Boolean(silgiMode),
      pack,
      scenarioId,
      formationId,
      constraintId,
      commonClub,
      eraId,
      keepOrder: Boolean(keepOrder),
    },
    players: Array.from({ length: count }, (_, idx) => ({
      idx,
      name: (playerNames[idx] || `Oyuncu ${idx + 1}`).trim() || `Oyuncu ${idx + 1}`,
      coachName: (coachNames[idx] || '').trim(),
      token: crypto.randomBytes(8).toString('hex'),
      claimed: mode === 'hotseat' ? true : idx === 0,
      seriesWins: 0,
      seriesPoints: 0,
      clubs: [],       // personal clubs drafted
      erasedClub: null,
      squad: {},       // slotId -> pick object (with hidden serverStat)
      captainSlotId: null,
    })),
    phase: mode === 'hotseat' ? 'LOBBY' : 'WAITING_PLAYERS',
    config: null,      // { commonClub, constraint, formation, scenario, era }
    baseOrder: Array.from({ length: count }, (_, i) => i),
    clubDraftQueue: [],
    clubDraftIndex: 0,
    eraseQueue: [],
    eraseIndex: 0,
    squadDraftQueue: [],
    squadDraftIndex: 0,
    pendingConsensus: null, // { byIdx, slotId, clubId, clubName, playerSummary, reason, votes: {} }
    revealSteps: [],
    revealCursor: -1,
    history: [],       // feed of events
    undoStack: [],
    subscribers: new Set(),
  };

  rooms.set(code, room);
  if (mode === 'hotseat') {
    startMatch(room);
  }
  return room;
}

function getRoom(code) {
  return rooms.get((code || '').toUpperCase().trim()) || null;
}

function broadcast(room) {
  room.version = (room.version || 0) + 1;
  for (const sub of room.subscribers) {
    try {
      const payload = serializeForViewer(room, sub.viewerIdx);
      sub.res.write(`data: ${JSON.stringify(payload)}\n\n`);
    } catch {
      room.subscribers.delete(sub);
    }
  }
}

function logEvent(room, text, type = 'info') {
  room.history.unshift({
    id: crypto.randomBytes(4).toString('hex'),
    ts: Date.now(),
    type,
    text,
  });
  if (room.history.length > 60) room.history.pop();
}

function startMatch(room, overrideOpts = null) {
  if (overrideOpts) {
    room.options = { ...room.options, ...overrideOpts };
  }
  room.matchNumber += 1;
  // On rematch (matchNumber > 1), reset one-off custom common club unless explicitly re-passed
  const cfgOpts = room.matchNumber > 1 && !overrideOpts
    ? { ...room.options, commonClub: null, scenarioId: 'random', formationId: 'random', constraintId: 'random', eraId: 'default' }
    : room.options;
  room.config = generateMatchConfig(cfgOpts);
  const idxs = room.players.map(p => p.idx);
  room.baseOrder = cfgOpts.keepOrder ? idxs : shuffle(idxs);
  const clubsPerPlayer = room.options.silgiMode ? 6 : 5;
  room.clubDraftQueue = buildSnakeOrder(room.baseOrder, clubsPerPlayer);
  room.clubDraftIndex = 0;
  room.eraseQueue = [...room.baseOrder];
  room.eraseIndex = 0;
  room.squadDraftQueue = buildSnakeOrder(room.baseOrder, 11);
  room.squadDraftIndex = 0;
  room.pendingConsensus = null;
  room.revealSteps = [];
  room.revealCursor = -1;
  room.undoStack = [];
  room.history = [];

  for (const p of room.players) {
    p.clubs = [];
    p.erasedClub = null;
    p.squad = {};
    p.captainSlotId = null;
  }

  room.phase = 'CLUB_DRAFT';
  const orderNames = room.baseOrder.map(i => room.players[i].name).join(' → ');
  logEvent(room, `Maç #${room.matchNumber} başladı! Kura sırası: ${orderNames}`, 'system');
  logEvent(room, `Ortak Kulüp: ${room.config.commonClub.name} | Kural: ${room.config.constraint.title}`, 'highlight');
  broadcast(room);
}

function joinRoom(room, { name, coachName = '', preferredIdx = null }) {
  // Find unclaimed slot
  let slot = null;
  if (preferredIdx !== null && room.players[preferredIdx] && !room.players[preferredIdx].claimed) {
    slot = room.players[preferredIdx];
  } else {
    slot = room.players.find(p => !p.claimed);
  }
  if (!slot) throw new Error(`Bu oda dolu (${room.playerCount}/${room.playerCount} oyuncu zaten bağlı).`);
  slot.name = (name || slot.name).trim() || slot.name;
  slot.coachName = (coachName || '').trim();
  slot.claimed = true;
  logEvent(room, `${slot.name} odaya katıldı!`, 'info');
  broadcast(room);
  return { idx: slot.idx, token: slot.token };
}

function validateClubPick(room, playerIdx, club) {
  if (room.phase !== 'CLUB_DRAFT') throw new Error('Şu an kulüp seçimi aşamasında değiliz.');
  const expectedIdx = room.clubDraftQueue[room.clubDraftIndex];
  if (expectedIdx !== playerIdx) {
    throw new Error(`Sıra ${room.players[expectedIdx].name} oyuncusunda!`);
  }
  const cid = String(club.id);
  if (cid === String(room.config.commonClub.id)) {
    throw new Error(`${club.name} zaten Ortak Kulüp! Başka bir kulüp seçmelisiniz.`);
  }
  for (const p of room.players) {
    if (p.clubs.some(c => String(c.id) === cid)) {
      throw new Error(`${club.name} zaten ${p.name} tarafından seçildi!`);
    }
  }

  const cRule = room.config.constraint;
  if (cRule.id === 'ucl_2025' || cRule.id === 'uel_2025') {
    if (!cRule.allowedClubIds.includes(cid)) {
      throw new Error(`${club.name}, "${cRule.title}" listesinde yer almıyor!`);
    }
  } else if (cRule.id === 'turkey_only') {
    const isTr = Number(club.countryId) === 174
      || /türkiye|turkey/i.test(club.countryName || '')
      || /^TR/i.test(club.leagueId || '');
    if (!isTr) {
      throw new Error(`Kural gereği sadece Türkiye kulüplerini seçebilirsiniz! (${club.name} uygun değil)`);
    }
  } else if (cRule.id === 'no_england') {
    const isEng = Number(club.countryId) === 189
      || /ingiltere|england/i.test(club.countryName || '')
      || /^GB/i.test(club.leagueId || '');
    if (isEng) {
      throw new Error(`Kural gereği İngiltere kulüpleri yasak! (${club.name} seçilemez)`);
    }
  } else if (cRule.id === 'one_per_league') {
    const lid = (club.leagueId || '').trim();
    if (lid) {
      const existing = room.players[playerIdx].clubs.find(c => c.leagueId && c.leagueId === lid);
      if (existing) {
        throw new Error(`Her ligden en fazla 1 kulüp alabilirsiniz! (${existing.name} ile aynı lig: ${club.leagueName || lid})`);
      }
    }
  }
}

function pickClub(room, playerIdx, club) {
  validateClubPick(room, playerIdx, club);
  const cleanClub = {
    id: String(club.id),
    name: club.name,
    leagueName: club.leagueName || '',
    leagueId: club.leagueId || '',
    countryName: club.countryName || '',
    countryId: Number(club.countryId || 0),
    logo: club.logo || `https://img.a.transfermarkt.technology/wappen/medium/${club.id}.png`,
  };
  room.players[playerIdx].clubs.push(cleanClub);
  room.undoStack.push({ type: 'club', playerIdx, clubId: cleanClub.id, prevIndex: room.clubDraftIndex });
  logEvent(room, `${room.players[playerIdx].name}, ${cleanClub.name} kulübünü seçti.`, 'pick');

  room.clubDraftIndex += 1;
  if (room.clubDraftIndex >= room.clubDraftQueue.length) {
    room.phase = 'REVEAL_SETUP';
    logEvent(
      room,
      `Tüm kulüpler tamamlandı! Diziliş: ${room.config.formation.name} | Soru: ${room.config.scenario.title}`,
      'highlight'
    );
  }
  broadcast(room);
}

function proceedFromRevealSetup(room) {
  if (room.phase !== 'REVEAL_SETUP') throw new Error('Geçersiz aşama.');
  if (room.options.silgiMode) {
    room.phase = 'ERASE_PHASE';
    logEvent(room, 'Silgi Jokeri Aşaması! Her oyuncu sıradaki rakibinden 1 kulüp silecek.', 'highlight');
  } else {
    room.phase = 'SQUAD_DRAFT';
    logEvent(room, 'Kadro kurma draftı başladı! Her kulüpten 2, Ortak Kulüpten 1 futbolcu seçilecek.', 'system');
  }
  broadcast(room);
}

function eraseOpponentClub(room, actingIdx, targetIdx, clubId) {
  if (room.phase !== 'ERASE_PHASE') throw new Error('Şu an silgi aşamasında değiliz.');
  const expectedIdx = room.eraseQueue[room.eraseIndex];
  if (expectedIdx !== actingIdx) {
    throw new Error(`Sıra ${room.players[expectedIdx].name} oyuncusunda!`);
  }
  // Each player erases from the next player in baseOrder cycle
  const posInCycle = room.baseOrder.indexOf(actingIdx);
  const expectedTarget = room.baseOrder[(posInCycle + 1) % room.playerCount];
  if (targetIdx !== expectedTarget) {
    throw new Error(`${room.players[expectedTarget].name} oyuncusundan bir kulüp silmelisiniz!`);
  }
  const target = room.players[targetIdx];
  const idx = target.clubs.findIndex(c => String(c.id) === String(clubId));
  if (idx === -1) throw new Error('Kulüp bulunamadı.');
  const [removed] = target.clubs.splice(idx, 1);
  target.erasedClub = removed;
  logEvent(room, `🧽 ${room.players[actingIdx].name}, ${target.name} kadrosundan ${removed.name} kulübünü SİLDİ!`, 'highlight');

  room.eraseIndex += 1;
  if (room.eraseIndex >= room.eraseQueue.length) {
    room.phase = 'SQUAD_DRAFT';
    logEvent(room, 'Silgi aşaması bitti! Şimdi kalan 5 kulüp + Ortak Kulüp ile ilk 11 kurma zamanı!', 'system');
  }
  broadcast(room);
}

function getClubQuota(room, playerIdx, clubId) {
  const cid = String(clubId);
  const isCommon = cid === String(room.config.commonClub.id);
  const max = isCommon ? 1 : 2;
  const p = room.players[playerIdx];
  if (!isCommon && !p.clubs.some(c => String(c.id) === cid)) {
    return { valid: false, used: 0, max: 0, isCommon: false };
  }
  const used = Object.values(p.squad).filter(x => String(x.clubId) === cid).length;
  return { valid: true, used, max, isCommon };
}

function checkPositionCompatibility(slotType, playerData) {
  const rule = POS_ALLOWED[slotType];
  if (!rule) return { status: 'ok' };
  const played = new Set(playerData.playedPositions || []);
  if (playerData.mainPositionId) played.add(playerData.mainPositionId);

  const isGKPlayer = playerData.mainPositionId === 1 || (played.size === 1 && played.has(1));
  if (slotType === 'KL') {
    return played.has(1)
      ? { status: 'ok' }
      : { status: 'hard_reject', reason: `${playerData.name} kaleci değil! Kale mevkiine sadece kaleci yazılabilir.` };
  }
  if (isGKPlayer) {
    return { status: 'hard_reject', reason: `${playerData.name} bir kaleci; saha içine yerleştirilemez!` };
  }

  for (const pid of rule.allowed) {
    if (played.has(pid)) return { status: 'ok' };
  }
  return {
    status: 'needs_consensus',
    reason: `Transfermarkt verisinde ${playerData.name} (${playerData.mainPositionName || 'Mevki belirsiz'}) "${rule.label}" mevkisinde resmi maça çıkmamış görünüyor. Masa Onayı ile kabul etmek ister misiniz?`,
  };
}

async function attemptPlayerPick(room, playerIdx, { slotId, clubId, playerId, clubName }) {
  if (room.phase !== 'SQUAD_DRAFT') throw new Error('Şu an futbolcu seçimi aşamasında değiliz.');
  if (room.pendingConsensus) throw new Error('Önce bekleyen Masa Kararı oylamasını tamamlayın.');

  const expectedIdx = room.squadDraftQueue[room.squadDraftIndex];
  if (expectedIdx !== playerIdx) {
    throw new Error(`Sıra ${room.players[expectedIdx].name} oyuncusunda!`);
  }

  const slot = room.config.formation.slots.find(s => s.id === slotId);
  if (!slot) throw new Error('Geçersiz mevki!');
  if (room.players[playerIdx].squad[slotId]) {
    throw new Error(`${slot.label} mevkisi zaten dolu!`);
  }

  const quota = getClubQuota(room, playerIdx, clubId);
  if (!quota.valid) throw new Error('Bu kulüp sizin havuzunuzda yok!');
  if (quota.used >= quota.max) {
    throw new Error(`Bu kulüp için kotanız doldu (${quota.used}/${quota.max})!`);
  }

  const pidStr = String(playerId);
  // Check global uniqueness across all 3 players!
  for (const p of room.players) {
    const dup = Object.values(p.squad).find(x => String(x.playerId) === pidStr);
    if (dup) {
      throw new Error(`${dup.playerName} zaten ${p.name} tarafından seçildi! Aynı futbolcu iki kez seçilemez.`);
    }
  }

  // Fetch live Transfermarkt full data (profile + transfer history + match-by-match stats)
  const playerData = await getPlayerFullData(pidStr);
  const eraId = room.config.era.id;

  // 1. Era check (retired)
  if (eraId === 'retired' && !playerData.isRetired) {
    throw new Error(`${playerData.name} hâlâ aktif futbolcu görünüyor! Bu turda sadece EMEKLİ futbolcular seçilebilir.`);
  }

  // 2. Club check (supports Transfermarkt clubId + Wiki club name + pre-2012 Wiki backup for veterans!)
  const cidStr = String(clubId);
  const targetClubNorm = normText(clubName || '');
  let clubOk = false;
  if (eraId === 'current_2025') {
    const s25 = playerData.clubsBySeason['2025'] || [];
    clubOk = s25.includes(cidStr) || playerData.currentClubId === cidStr
      || (playerData.current2025ClubNames || []).some(n => clubsMatchName(n, targetClubNorm, cidStr));
  } else {
    clubOk = playerData.allClubIds.includes(cidStr)
      || (playerData.allClubNames || []).some(n => clubsMatchName(n, targetClubNorm, cidStr));
    // Veteran players in TM DB (e.g. Pirlo at AC Milan, Buffon at Parma) may lack pre-2012 transfers -> verify via Wiki!
    if (!clubOk && playerData.sourceMode === 'tm_db') {
      clubOk = await verifyClubViaWiki(playerData.name, cidStr, clubName || '', eraId);
    }
  }

  // 3. Position check
  const posCheck = checkPositionCompatibility(slot.type, playerData);
  if (posCheck.status === 'hard_reject') {
    throw new Error(posCheck.reason);
  }

  // Compute exact stat secretly on server!
  const statResult = await computeScenarioStat(playerData, room.config.scenario.id);

  // If club check failed or position needs consensus -> open 2/3 Masa Kararı!
  if (!clubOk || posCheck.status === 'needs_consensus') {
    const reasons = [];
    if (!clubOk) {
      reasons.push(
        eraId === 'current_2025'
          ? `${playerData.name} oyuncusunun 2025/26 sezonunda ${clubName || 'bu kulüpte'} oynadığı kaydı bulunamadı.`
          : `${playerData.name} oyuncusunun Transfermarkt geçmişinde ${clubName || 'bu kulüp'} görünmüyor (kulüp adı değişimi / eski dönem olabilir).`
      );
    }
    if (posCheck.status === 'needs_consensus') {
      reasons.push(posCheck.reason);
    }
    room.pendingConsensus = {
      id: crypto.randomBytes(4).toString('hex'),
      byIdx: playerIdx,
      slotId,
      slotLabel: slot.label,
      clubId: cidStr,
      clubName: clubName || '',
      playerData: {
        id: playerData.id,
        name: playerData.name,
        shortName: playerData.shortName,
        portrait: playerData.portrait,
        relativeUrl: playerData.relativeUrl,
        mainPositionName: playerData.mainPositionName,
      },
      statResult,
      reason: reasons.join(' '),
      votes: { [playerIdx]: 'approve' }, // picker approves own pick; needs 1 more player (2/3 majority) or both rivals to reject!
    };
    broadcast(room);
    return { status: 'needs_consensus', consensus: sanitizeConsensus(room.pendingConsensus) };
  }

  // Auto-approved! Commit pick
  commitSquadPick(room, playerIdx, slotId, cidStr, clubName, playerData, statResult, false);
  return { status: 'committed' };
}

function sanitizeConsensus(c) {
  if (!c) return null;
  return {
    id: c.id,
    byIdx: c.byIdx,
    slotId: c.slotId,
    slotLabel: c.slotLabel,
    clubId: c.clubId,
    clubName: c.clubName,
    playerName: c.playerData.name,
    portrait: c.playerData.portrait,
    mainPositionName: c.playerData.mainPositionName,
    reason: c.reason,
    votes: c.votes,
  };
}

function voteConsensus(room, voterIdx, decision) {
  const c = room.pendingConsensus;
  if (!c) throw new Error('Aktif bir masa kararı yok.');
  if (decision !== 'approve' && decision !== 'reject') throw new Error('Geçersiz oy.');
  c.votes[voterIdx] = decision;

  const approvals = Object.values(c.votes).filter(v => v === 'approve').length;
  const rejections = Object.values(c.votes).filter(v => v === 'reject').length;
  const neededApprove = Math.floor(room.playerCount / 2) + 1; // 2p->2, 3p->2, 4p->3, 5p->3
  const neededReject = room.playerCount - neededApprove + 1;  // 2p->1, 3p->2, 4p->2, 5p->3

  if (approvals >= neededApprove) {
    // Approved by majority!
    room.pendingConsensus = null;
    commitSquadPick(room, c.byIdx, c.slotId, c.clubId, c.clubName, c.playerData, c.statResult, true);
    return { resolved: 'approved' };
  }
  if (rejections >= neededReject) {
    room.pendingConsensus = null;
    logEvent(room, `❌ Masa Kararı: ${c.playerData.name} (${c.slotLabel}) reddedildi. ${room.players[c.byIdx].name} yeni seçim yapacak.`, 'warn');
    broadcast(room);
    return { resolved: 'rejected' };
  }
  broadcast(room);
  return { resolved: 'pending' };
}

function commitSquadPick(room, playerIdx, slotId, clubId, clubName, playerData, statResult, viaConsensus) {
  const p = room.players[playerIdx];
  const slot = room.config.formation.slots.find(s => s.id === slotId);
  const clubObj = String(clubId) === String(room.config.commonClub.id)
    ? room.config.commonClub
    : p.clubs.find(c => String(c.id) === String(clubId));

  p.squad[slotId] = {
    slotId,
    slotLabel: slot.label,
    slotType: slot.type,
    clubId: String(clubId),
    clubName: (clubObj && clubObj.name) || clubName || '',
    clubLogo: (clubObj && clubObj.logo) || `https://img.a.transfermarkt.technology/wappen/medium/${clubId}.png`,
    playerId: String(playerData.id),
    playerName: playerData.name,
    shortName: playerData.shortName || playerData.name,
    portrait: playerData.portrait,
    tmUrl: `https://www.transfermarkt.com.tr${playerData.relativeUrl || '/x/profil/spieler/' + playerData.id}`,
    viaConsensus,
    // Kept SECRET until revealed!
    _statValue: Number(statResult.value || 0),
    _statNote: statResult.note || '',
  };

  room.undoStack.push({ type: 'squad', playerIdx, slotId, prevIndex: room.squadDraftIndex });
  logEvent(
    room,
    `${p.name} → ${slot.label}: ${playerData.name} (${(clubObj && clubObj.name) || clubName})${viaConsensus ? ' [Masa Onayı]' : ''}`,
    'pick'
  );

  room.squadDraftIndex += 1;
  if (room.squadDraftIndex >= room.squadDraftQueue.length) {
    room.phase = 'CAPTAIN_PICK';
    logEvent(room, `${room.squadDraftQueue.length} futbolcu tamamlandı! Şimdi herkes puanlar açılmadan KAPTANINI (×2) seçiyor!`, 'highlight');
  }
  broadcast(room);
}

function undoLastMove(room) {
  if (room.pendingConsensus) {
    room.pendingConsensus = null;
    broadcast(room);
    return;
  }
  const last = room.undoStack.pop();
  if (!last) throw new Error('Geri alınacak hamle yok.');

  if (last.type === 'club' && (room.phase === 'CLUB_DRAFT' || room.phase === 'REVEAL_SETUP')) {
    const p = room.players[last.playerIdx];
    const idx = p.clubs.findIndex(c => String(c.id) === String(last.clubId));
    if (idx !== -1) p.clubs.splice(idx, 1);
    room.clubDraftIndex = last.prevIndex;
    room.phase = 'CLUB_DRAFT';
    logEvent(room, `↩️ ${p.name} oyuncusunun son kulüp seçimi geri alındı.`, 'warn');
  } else if (last.type === 'squad' && (room.phase === 'SQUAD_DRAFT' || room.phase === 'CAPTAIN_PICK')) {
    const p = room.players[last.playerIdx];
    delete p.squad[last.slotId];
    for (const pl of room.players) pl.captainSlotId = null;
    room.squadDraftIndex = last.prevIndex;
    room.phase = 'SQUAD_DRAFT';
    logEvent(room, `↩️ ${p.name} oyuncusunun son futbolcu seçimi geri alındı.`, 'warn');
  } else {
    throw new Error('Bu aşamada geri alma yapılamaz.');
  }
  broadcast(room);
}

function pickCaptain(room, playerIdx, slotId) {
  if (room.phase !== 'CAPTAIN_PICK') throw new Error('Şu an kaptan seçimi aşamasında değiliz.');
  const p = room.players[playerIdx];
  if (!p.squad[slotId]) throw new Error('Geçersiz mevki seçimi.');
  p.captainSlotId = slotId;

  if (room.mode === 'hotseat') {
    logEvent(room, `👑 ${p.name} kaptanını seçti: ${p.squad[slotId].playerName} (×2)`, 'highlight');
  } else {
    logEvent(room, `👑 ${p.name} kaptanını kilitledi!`, 'info');
  }

  // Check if all 3 players picked captains
  if (room.players.every(pl => pl.captainSlotId)) {
    buildRevealSteps(room);
    room.phase = 'SCORE_REVEAL';
    room.revealCursor = -1;
    logEvent(room, '🎬 Kaptanlar kilitlendi! Stüdyo puan açıklaması başlıyor...', 'highlight');
  }
  broadcast(room);
}

function buildRevealSteps(room) {
  // Organize reveals line-by-line (GK -> DEF -> MID -> ATT), skipping Captains, then Captains LAST!
  const lines = [
    { key: 'gk',  title: '🧤 KALECİLER' },
    { key: 'def', title: '🛡️ SAVUNMA HATTI' },
    { key: 'mid', title: '🎯 ORTA SAHA' },
    { key: 'att', title: '⚡ HÜCUM HATTI' },
  ];

  const steps = [];
  const slots = room.config.formation.slots;

  for (const ln of lines) {
    const lineSlots = slots.filter(s => POS_ALLOWED[s.type].line === ln.key);
    for (const sl of lineSlots) {
      const entries = [];
      for (const p of room.players) {
        if (p.captainSlotId === sl.id) continue; // save captain for finale!
        const pick = p.squad[sl.id];
        if (!pick) continue;
        entries.push({
          playerIdx: p.idx,
          slotId: sl.id,
          isCaptain: false,
          baseValue: pick._statValue,
          points: pick._statValue,
        });
      }
      if (entries.length > 0) {
        steps.push({
          kind: 'slot',
          lineTitle: ln.title,
          title: `${ln.title} — ${sl.label}`,
          slotId: sl.id,
          entries,
        });
      }
    }
  }

  // Pre-calculate pre-captain totals so we reveal captains from last place -> 1st place for max suspense!
  const preTotals = room.players.map(() => 0);
  for (const st of steps) {
    for (const e of st.entries) preTotals[e.playerIdx] += e.points;
  }
  const captainOrder = room.players.map(p => p.idx).sort((a, b) => preTotals[a] - preTotals[b]);

  for (const pIdx of captainOrder) {
    const p = room.players[pIdx];
    const capSlotId = p.captainSlotId;
    const pick = p.squad[capSlotId];
    steps.push({
      kind: 'captain',
      lineTitle: '👑 BÜYÜK FİNAL — KAPTAN (×2)',
      title: `👑 ${p.name} KAPTANI: ${pick.playerName} (×2)`,
      slotId: capSlotId,
      entries: [
        {
          playerIdx: pIdx,
          slotId: capSlotId,
          isCaptain: true,
          baseValue: pick._statValue,
          points: Math.round(pick._statValue * 2 * 10) / 10,
        },
      ],
    });
  }

  room.revealSteps = steps;
}

function advanceReveal(room, revealAll = false) {
  if (room.phase !== 'SCORE_REVEAL') throw new Error('Puan açıklaması aktif değil.');
  if (revealAll) {
    room.revealCursor = room.revealSteps.length - 1;
  } else {
    room.revealCursor = Math.min(room.revealCursor + 1, room.revealSteps.length - 1);
  }

  if (room.revealCursor >= room.revealSteps.length - 1) {
    finalizeMatch(room);
  }
  broadcast(room);
}

function computeTotals(room, upToCursor) {
  const totals = room.players.map(() => 0);
  const revealedKeys = new Set(); // `${playerIdx}:${slotId}`
  for (let i = 0; i <= upToCursor && i < room.revealSteps.length; i++) {
    for (const e of room.revealSteps[i].entries) {
      const p = room.players[e.playerIdx];
      const pick = p.squad[e.slotId];
      const base = pick ? pick._statValue : e.baseValue;
      const pts = e.isCaptain ? Math.round(base * 2 * 10) / 10 : base;
      totals[e.playerIdx] = Math.round((totals[e.playerIdx] + pts) * 10) / 10;
      revealedKeys.add(`${e.playerIdx}:${e.slotId}`);
    }
  }
  return { totals, revealedKeys };
}

function finalizeMatch(room) {
  if (room.phase === 'FINAL_RESULTS') return;
  room.phase = 'FINAL_RESULTS';
  const { totals } = computeTotals(room, room.revealSteps.length - 1);
  const maxScore = Math.max(...totals);
  const winners = room.players.filter((p, i) => totals[i] === maxScore);
  for (const w of winners) {
    w.seriesWins += 1;
  }
  for (let i = 0; i < room.playerCount; i++) {
    room.players[i].seriesPoints = Math.round((room.players[i].seriesPoints + totals[i]) * 10) / 10;
  }
  const winNames = winners.map(w => w.name).join(' & ');
  logEvent(room, `🏆 MAÇ SONU! Kazanan: ${winNames} (${maxScore} ${room.config.scenario.unit})!`, 'highlight');
}

// Allow transparent manual stat adjustment at the end if all 3 friends spot a Transfermarkt discrepancy
function overrideStat(room, playerIdx, slotId, newValue) {
  if (room.phase !== 'SCORE_REVEAL' && room.phase !== 'FINAL_RESULTS') {
    throw new Error('İstatistik düzeltme sadece puan açıklaması / sonuç ekranında yapılabilir.');
  }
  const pick = room.players[playerIdx] && room.players[playerIdx].squad[slotId];
  if (!pick) throw new Error('Oyuncu bulunamadı.');
  const num = Number(newValue);
  if (Number.isNaN(num) || num < 0) throw new Error('Geçerli bir sayı girin.');
  const oldVal = pick._statValue;
  pick._statValue = Math.round(num * 10) / 10;
  pick._statNote = `Manuel düzeltme (önceki: ${oldVal})`;
  // Update step entries too
  for (const st of room.revealSteps) {
    for (const e of st.entries) {
      if (e.playerIdx === playerIdx && e.slotId === slotId) {
        e.baseValue = pick._statValue;
        e.points = e.isCaptain ? Math.round(pick._statValue * 2 * 10) / 10 : pick._statValue;
      }
    }
  }
  logEvent(room, `⚖️ Masa Düzeltmesi: ${pick.playerName} puanı ${oldVal} → ${pick._statValue} olarak güncellendi.`, 'warn');
  broadcast(room);
}

// Build spoiler-free state for client(s)
function serializeForViewer(room, viewerIdx = null) {
  const hideSetup = room.phase === 'WAITING_PLAYERS' || room.phase === 'LOBBY' || room.phase === 'CLUB_DRAFT';
  const isRevealing = room.phase === 'SCORE_REVEAL' || room.phase === 'FINAL_RESULTS';
  const cursor = room.phase === 'FINAL_RESULTS' ? room.revealSteps.length - 1 : room.revealCursor;
  const { totals, revealedKeys } = isRevealing
    ? computeTotals(room, cursor)
    : { totals: room.players.map(() => 0), revealedKeys: new Set() };

  const currentTurnIdx =
    room.phase === 'CLUB_DRAFT' ? room.clubDraftQueue[room.clubDraftIndex]
    : room.phase === 'ERASE_PHASE' ? room.eraseQueue[room.eraseIndex]
    : room.phase === 'SQUAD_DRAFT' ? room.squadDraftQueue[room.squadDraftIndex]
    : null;

  const eraseTargetIdx = room.phase === 'ERASE_PHASE' && currentTurnIdx !== null
    ? room.baseOrder[(room.baseOrder.indexOf(currentTurnIdx) + 1) % room.playerCount]
    : null;

  const playersOut = room.players.map((p, idx) => {
    const squadOut = {};
    for (const [sid, pk] of Object.entries(p.squad)) {
      const key = `${idx}:${sid}`;
      const isRev = revealedKeys.has(key);
      const isCap = p.captainSlotId === sid && (room.phase !== 'CAPTAIN_PICK' || room.mode === 'hotseat' || viewerIdx === idx);
      squadOut[sid] = {
        slotId: pk.slotId,
        slotLabel: pk.slotLabel,
        slotType: pk.slotType,
        clubId: pk.clubId,
        clubName: pk.clubName,
        clubLogo: pk.clubLogo,
        playerId: pk.playerId,
        playerName: pk.playerName,
        shortName: pk.shortName,
        portrait: pk.portrait,
        tmUrl: pk.tmUrl,
        viaConsensus: pk.viaConsensus,
        isCaptain: isCap,
        revealed: isRev,
        statValue: isRev ? pk._statValue : null,
        points: isRev ? (p.captainSlotId === sid ? Math.round(pk._statValue * 2 * 10) / 10 : pk._statValue) : null,
        statNote: isRev ? pk._statNote : null,
      };
    }

    const captainVisible = room.phase !== 'CAPTAIN_PICK' || room.mode === 'hotseat' || viewerIdx === idx;
    return {
      idx: p.idx,
      name: p.name,
      coachName: p.coachName,
      claimed: p.claimed,
      seriesWins: p.seriesWins,
      seriesPoints: p.seriesPoints,
      clubs: p.clubs,
      erasedClub: p.erasedClub,
      squad: squadOut,
      squadCount: Object.keys(p.squad).length,
      captainLocked: Boolean(p.captainSlotId),
      captainSlotId: captainVisible ? p.captainSlotId : null,
      score: totals[idx],
    };
  });

  // Compute fun awards on FINAL_RESULTS
  let awards = null;
  if (room.phase === 'FINAL_RESULTS') {
    const allPicks = [];
    for (const p of room.players) {
      for (const pk of Object.values(p.squad)) {
        allPicks.push({
          ownerIdx: p.idx,
          ownerName: p.name,
          playerName: pk.playerName,
          portrait: pk.portrait,
          slotLabel: pk.slotLabel,
          slotType: pk.slotType,
          clubName: pk.clubName,
          val: pk._statValue,
          isCaptain: p.captainSlotId === pk.slotId,
        });
      }
    }
    const sortedDesc = [...allPicks].sort((a, b) => b.val - a.val);
    const attPicks = allPicks.filter(x => ['SF', 'SLK', 'SGK', '10N'].includes(x.slotType));
    const flopPool = attPicks.length ? attPicks : allPicks;
    const sortedAsc = [...flopPool].sort((a, b) => a.val - b.val);
    awards = {
      mvp: sortedDesc[0] || null,
      uedaFlop: sortedAsc[0] || null,
    };
  }

  return {
    code: room.code,
    version: room.version || 1,
    mode: room.mode,
    playerCount: room.playerCount,
    consensusNeeded: Math.floor(room.playerCount / 2) + 1,
    matchNumber: room.matchNumber,
    phase: room.phase,
    options: room.options,
    baseOrder: room.baseOrder,
    currentTurnIdx,
    eraseTargetIdx,
    clubProgress: { done: room.clubDraftIndex, total: room.clubDraftQueue.length },
    squadProgress: { done: room.squadDraftIndex, total: room.squadDraftQueue.length },
    config: room.config ? {
      commonClub: room.config.commonClub,
      constraint: room.config.constraint,
      formation: hideSetup ? null : room.config.formation,
      scenario: hideSetup ? null : room.config.scenario,
      era: hideSetup ? null : room.config.era,
    } : null,
    players: playersOut,
    pendingConsensus: sanitizeConsensus(room.pendingConsensus),
    reveal: isRevealing ? {
      cursor,
      totalSteps: room.revealSteps.length,
      currentStep: cursor >= 0 ? room.revealSteps[cursor] : null,
      nextStepTitle: room.revealSteps[cursor + 1] ? room.revealSteps[cursor + 1].title : null,
    } : null,
    awards,
    canUndo: room.undoStack.length > 0 && ['CLUB_DRAFT', 'REVEAL_SETUP', 'SQUAD_DRAFT', 'CAPTAIN_PICK'].includes(room.phase),
    history: room.history.slice(0, 25),
  };
}

module.exports = {
  createRoom,
  getRoom,
  joinRoom,
  startMatch,
  pickClub,
  proceedFromRevealSetup,
  eraseOpponentClub,
  attemptPlayerPick,
  voteConsensus,
  undoLastMove,
  pickCaptain,
  advanceReveal,
  overrideStat,
  serializeForViewer,
  broadcast,
};
