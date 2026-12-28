// Kadro Kurma 3P — Frontend App (Hotseat + Real-Time Multiplayer SSE)
const $ = sel => document.querySelector(sel);

const state = {
  meta: null,
  roomCode: null,
  playerIdx: null, // null in hotseat, 0/1/2 in multiplayer
  token: null,
  game: null,
  es: null,
  pollInterval: null,

  // Landing UI state
  landingTab: 'hotseat', // 'hotseat' | 'create_room' | 'join_room'
  landingPlayerCount: 3, // 2..5
  landingNames: ['Ege', 'Kaan', 'Bahadır', 'Orhan', 'Fatih'],
  landingCoaches: ['', '', '', '', ''],
  editorOpen: false,
  editorCommonClub: null, // { id, name, logo, leagueId, countryId }
  editorClubQuery: '',
  editorClubResults: [],
  editorPack: 'all',
  editorFormation: 'random',
  editorScenario: 'random',
  editorConstraint: 'random',
  editorEra: 'default',
  editorSilgi: false,
  editorKeepOrder: false,

  // Club Draft local search
  clubQuery: '',
  clubResults: [],
  clubSearching: false,

  // Squad Draft local UI state
  viewingPlayerIdx: 0,
  selectedSlotId: null,
  selectedClubId: null,
  playerQuery: '',
  playerResults: [],
  playerSearching: false,
  submittingPick: false,

  // Brainstorm timer
  timerSec: 0,
  timerInterval: null,

  // Override modal state
  overrideTarget: null,
};

const PLAYER_COLORS = ['#38bdf8', '#fb7185', '#a78bfa', '#fbbf24', '#34d399'];

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  const stack = $('#toastStack');
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

async function api(url, opts = {}) {
  const headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
  if (state.token) headers['x-player-token'] = state.token;
  const res = await fetch(url, {
    ...opts,
    headers,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Sunucu hatası (${res.status})`);
  return data;
}

function saveSession() {
  if (!state.roomCode) {
    localStorage.removeItem('kk3p_session');
    return;
  }
  localStorage.setItem('kk3p_session', JSON.stringify({
    roomCode: state.roomCode,
    playerIdx: state.playerIdx,
    token: state.token,
  }));
}

function applyServerState(next, forceRender = false) {
  if (!next) return;
  const prev = state.game;
  if (!forceRender && prev && prev.code === next.code && prev.version && next.version && next.version <= prev.version) {
    return;
  }
  const prevPhase = prev && prev.phase;
  const prevTurn = prev && prev.currentTurnIdx;
  state.game = next;

  if (next.phase === 'SQUAD_DRAFT') {
    if (next.mode === 'hotseat' && prevTurn !== next.currentTurnIdx && next.currentTurnIdx !== null) {
      state.viewingPlayerIdx = next.currentTurnIdx;
      autoSelectDefaults();
    } else if (prevPhase !== 'SQUAD_DRAFT') {
      state.viewingPlayerIdx = next.mode === 'multiplayer' && state.playerIdx !== null ? state.playerIdx : (next.currentTurnIdx ?? 0);
      autoSelectDefaults();
    } else {
      autoSelectDefaults();
    }
  }
  if (next.phase === 'CAPTAIN_PICK' && prevPhase !== 'CAPTAIN_PICK') {
    state.viewingPlayerIdx = next.mode === 'multiplayer' && state.playerIdx !== null ? state.playerIdx : 0;
  }
  if (prevPhase !== next.phase && next.phase !== 'REVEAL_SETUP') {
    stopTimer();
  }
  render();
}

function stopSync() {
  if (state.es) {
    state.es.close();
    state.es = null;
  }
  if (state.pollInterval) {
    clearInterval(state.pollInterval);
    state.pollInterval = null;
  }
}

function connectSSE(code) {
  stopSync();
  const tok = state.token ? `?token=${encodeURIComponent(state.token)}` : '';
  const es = new EventSource(`/api/rooms/${code}/events${tok}`);
  es.onmessage = ev => {
    try {
      applyServerState(JSON.parse(ev.data));
    } catch {}
  };
  es.onerror = () => {};
  state.es = es;

  // Guaranteed real-time fallback polling (handles mobile networks & cloud proxies that buffer SSE!)
  state.pollInterval = setInterval(async () => {
    if (!state.roomCode || document.hidden) return;
    try {
      const res = await api(`/api/rooms/${state.roomCode}`);
      if (res && res.state) applyServerState(res.state);
    } catch {}
  }, 1500);
}

function autoSelectDefaults() {
  const g = state.game;
  if (!g || g.phase !== 'SQUAD_DRAFT') return;
  const actorIdx = g.mode === 'hotseat' ? g.currentTurnIdx : state.playerIdx;
  if (actorIdx === null || actorIdx === undefined) return;
  const p = g.players[actorIdx];
  if (!p) return;

  // Select first empty slot if current selection is filled or null
  if (!state.selectedSlotId || p.squad[state.selectedSlotId]) {
    const empty = g.config.formation.slots.find(s => !p.squad[s.id]);
    state.selectedSlotId = empty ? empty.id : null;
  }
  // Select first club with remaining quota
  const allClubs = [{ ...g.config.commonClub, isCommon: true, max: 1 }, ...p.clubs.map(c => ({ ...c, isCommon: false, max: 2 }))];
  const currentClubObj = allClubs.find(c => String(c.id) === String(state.selectedClubId));
  const currentUsed = currentClubObj ? Object.values(p.squad).filter(x => String(x.clubId) === String(currentClubObj.id)).length : 99;
  if (!currentClubObj || currentUsed >= currentClubObj.max) {
    const avail = allClubs.find(c => {
      const used = Object.values(p.squad).filter(x => String(x.clubId) === String(c.id)).length;
      return used < c.max;
    });
    state.selectedClubId = avail ? String(avail.id) : null;
  }
}

function stopTimer() {
  if (state.timerInterval) {
    clearInterval(state.timerInterval);
    state.timerInterval = null;
  }
  state.timerSec = 0;
}

function startTimer(seconds) {
  stopTimer();
  state.timerSec = seconds;
  render();
  state.timerInterval = setInterval(() => {
    state.timerSec -= 1;
    if (state.timerSec <= 0) {
      stopTimer();
      showToast('⏱️ Beyin fırtınası süresi doldu! Draft zamanı!', 'success');
    }
    const el = $('#timerDisplay');
    if (el) el.textContent = formatTime(state.timerSec);
    else render();
  }, 1000);
}

function formatTime(sec) {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isMyTurn() {
  const g = state.game;
  if (!g) return false;
  if (g.mode === 'hotseat') return true;
  return g.currentTurnIdx === state.playerIdx;
}

function getActingIdx() {
  const g = state.game;
  if (!g) return 0;
  if (g.mode === 'hotseat') return g.currentTurnIdx ?? state.viewingPlayerIdx ?? 0;
  return state.playerIdx;
}

// ---------- TOPBAR ----------
function renderTopbar() {
  const g = state.game;
  const statusEl = $('#topbarStatus');
  const pill = $('#roomCodePill');
  const undoBtn = $('#btnUndo');

  const tagEl = $('#brandTag');
  if (!g) {
    if (tagEl) tagEl.textContent = '2–5P';
    statusEl.innerHTML = '';
    pill.classList.add('hidden');
    undoBtn.classList.add('hidden');
    return;
  }

  if (tagEl) tagEl.textContent = `${g.playerCount || g.players.length}P`;
  pill.classList.remove('hidden');
  $('#roomCodeText').textContent = `ODA: ${g.code}`;
  undoBtn.classList.toggle('hidden', !g.canUndo);

  const seriesHtml = g.players.map((p, i) => `
    <span style="color:${PLAYER_COLORS[i]}">${escapeHtml(p.name)}: <strong>${p.seriesWins}</strong></span>
  `).join('<span class="muted">·</span>');

  statusEl.innerHTML = `
    <div class="series-chip">
      <span>🏆 Seri (Maç #${g.matchNumber})</span>
      ${seriesHtml}
    </div>
  `;
}

// ---------- MAIN RENDER ----------
function render() {
  renderTopbar();
  const root = $('#app');
  const g = state.game;

  if (!g) {
    root.innerHTML = renderLanding();
    bindLanding();
    return;
  }

  switch (g.phase) {
    case 'WAITING_PLAYERS':
      root.innerHTML = renderWaitingRoom(g);
      bindWaitingRoom();
      break;
    case 'CLUB_DRAFT':
      root.innerHTML = renderClubDraft(g);
      bindClubDraft();
      break;
    case 'REVEAL_SETUP':
      root.innerHTML = renderRevealSetup(g);
      bindRevealSetup();
      break;
    case 'ERASE_PHASE':
      root.innerHTML = renderErasePhase(g);
      bindErasePhase();
      break;
    case 'SQUAD_DRAFT':
      root.innerHTML = renderSquadDraft(g);
      bindSquadDraft();
      break;
    case 'CAPTAIN_PICK':
      root.innerHTML = renderCaptainPick(g);
      bindCaptainPick();
      break;
    case 'SCORE_REVEAL':
    case 'FINAL_RESULTS':
      root.innerHTML = renderScoreReveal(g);
      bindScoreReveal();
      break;
    default:
      root.innerHTML = `<div class="card">Bilinmeyen aşama: ${g.phase}</div>`;
  }
}

// ---------- 1. LANDING ----------
function renderLanding() {
  const formations = (state.meta && state.meta.formations) || [];
  const scenarios = (state.meta && state.meta.scenarios) || [];
  const constraints = (state.meta && state.meta.constraints) || [];
  const eras = (state.meta && state.meta.eras) || [];
  const params = new URLSearchParams(location.search);
  const urlRoom = params.get('room') || '';

  const n = state.landingPlayerCount;
  return `
    <section class="hero">
      <div class="hero-kicker">⚽ DE MARKE GÜNCEL FORMAT (#15–#26) · 2–5 KİŞİLİK ADMİNSİZ</div>
      <h1>2–5 Arkadaş, Sıfır Admin,<br/><span>Canlı Transfermarkt Hakemliği!</span></h1>
      <p>Ortak kulübü gör, 5'er kulübü snake draft ile kap, diziliş ve istatistik sorusu sonradan patlasın. Kaptanını seç (×2), puanlar stüdyo heyecanıyla tek tek açılsın!</p>
    </section>

    <div class="mode-tabs">
      <button class="mode-tab ${state.landingTab === 'hotseat' ? 'active' : ''}" data-tab="hotseat">
        <span class="mode-tab-icon">🖥️</span>
        <div class="mode-tab-title">Tek Ekran (2–5 Kişi)</div>
        <div class="mode-tab-sub">Yan yana veya Discord ekran paylaşımı</div>
      </button>
      <button class="mode-tab ${state.landingTab === 'create_room' ? 'active' : ''}" data-tab="create_room">
        <span class="mode-tab-icon">📱</span>
        <div class="mode-tab-title">Oda Kur (Çoklu Cihaz)</div>
        <div class="mode-tab-sub">Herkes kendi telefonundan / PC'sinden</div>
      </button>
      <button class="mode-tab ${state.landingTab === 'join_room' ? 'active' : ''}" data-tab="join_room">
        <span class="mode-tab-icon">🔑</span>
        <div class="mode-tab-title">Odaya Katıl</div>
        <div class="mode-tab-sub">4 harfli oda koduyla bağlan</div>
      </button>
    </div>

    <div class="card setup-box">
      ${state.landingTab === 'join_room' ? `
        <div class="card-title">🔑 Mevcut Odaya Katıl</div>
        <div class="options-grid">
          <div>
            <label class="field-label">Oda Kodu</label>
            <input id="joinCode" class="input" placeholder="Örn: K7MP" maxlength="4" value="${escapeHtml(urlRoom)}" style="text-transform:uppercase; font-weight:800; letter-spacing:0.15em;" />
          </div>
          <div>
            <label class="field-label">Senin Adın</label>
            <input id="joinName" class="input" placeholder="Örn: Ege" />
          </div>
        </div>
        <div style="margin-bottom:16px;">
          <label class="field-label">Teknik Direktörün (Opsiyonel goygoy 😄)</label>
          <input id="joinCoach" class="input" placeholder="Örn: Fatih Terim, Jose Mourinho, Farioli..." />
        </div>
        <button id="btnJoinRoom" class="btn btn-primary btn-lg btn-block">🚀 Odaya Bağlan</button>
      ` : `
        <div class="card-title">${state.landingTab === 'hotseat' ? `🖥️ ${n} Oyuncu & Maç Ayarları` : `📱 Çoklu Cihaz Odası Kur (${n} Kişi)`}</div>

        <label class="field-label">Oyuncu Sayısı (2 – 5 Kişi)</label>
        <div class="count-pills">
          ${[2, 3, 4, 5].map(cnt => `
            <button type="button" class="count-pill ${n === cnt ? 'active' : ''}" data-player-count="${cnt}">
              👥 ${cnt} Kişi
            </button>
          `).join('')}
        </div>

        <div class="players-grid-3">
          ${Array.from({ length: n }, (_, i) => `
            <div class="player-input-card p-border-${i}">
              <label class="field-label p-color-${i}">Oyuncu ${i + 1}${state.landingTab === 'create_room' && i === 0 ? ' (Sen)' : ''}</label>
              <input id="pName${i}" class="input" value="${escapeHtml(state.landingNames[i] || `Oyuncu ${i + 1}`)}" placeholder="İsim" />
              <input id="pCoach${i}" class="input" value="${escapeHtml(state.landingCoaches[i] || '')}" placeholder="TD (opsiyonel)" />
            </div>
          `).join('')}
        </div>

        <div class="options-grid">
          <div>
            <label class="field-label">Soru Havuzu (Gizli Sürpriz)</label>
            <select id="optPack" class="select">
              <option value="all" ${state.editorPack === 'all' ? 'selected' : ''}>🎲 Tam Sürpriz (Tüm ${scenarios.length} Senaryo)</option>
              <option value="all_time" ${state.editorPack === 'all_time' ? 'selected' : ''}>🏛️ All-Time Klasikler (Milli Maç/Gol, Lig, Kıtasal, Şampiyonluk)</option>
              ${scenarios.some(s => s.pack === 'europe_25') ? `<option value="europe_25" ${state.editorPack === 'europe_25' ? 'selected' : ''}>🌟 Güncel 2025/26 Avrupa (ŞL Asist/G+A, Avrupa Ligi)</option>` : ''}
              <option value="superlig" ${state.editorPack === 'superlig' ? 'selected' : ''}>🇹🇷 Süper Lig Özel (Maç &amp; Gol)</option>
              <option value="challenge" ${state.editorPack === 'challenge' ? 'selected' : ''}>🔥 Zor / Sürpriz (Alt Ligler, Emekli Milli Gol, Kulüp Sayısı)</option>
            </select>
          </div>
          <div>
            <label class="field-label">Özel Maç / Devam Editörü</label>
            <button type="button" id="btnToggleEditor" class="btn ${state.editorOpen ? 'btn-gold' : 'btn-ghost'} btn-block" style="height:44px;">
              🛠️ ${state.editorOpen ? 'Editörü Gizle' : 'Özel Ayarlar (Ortak Kulüp, Kural, Diziliş...)'}
            </button>
          </div>
        </div>

        ${state.editorOpen ? `
          <div class="editor-panel">
            <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:12px;">
              <div style="font-weight:800; color:#fde68a;">🛠️ Özel Maç Editörü (Yarım Maç Devamı / Özel Kurulum)</div>
              <button type="button" id="btnResetEditor" class="btn btn-ghost btn-sm">🎲 Hepsini Rastgele Yap</button>
            </div>

            <div style="margin-bottom:12px;">
              <label class="field-label">Ortak Kulüp (Varsayılan: Rastgele)</label>
              ${state.editorCommonClub ? `
                <div class="club-chip" style="justify-content:space-between; border-color:var(--gold); background:rgba(245,158,11,0.12);">
                  <div style="display:flex; align-items:center; gap:9px;">
                    <img src="${escapeHtml(state.editorCommonClub.logo)}" alt="" onerror="this.style.visibility='hidden'" />
                    <strong>${escapeHtml(state.editorCommonClub.name)}</strong>
                    <span class="badge badge-gold">SEÇİLİ ORTAK KULÜP</span>
                  </div>
                  <button type="button" id="btnClearCommonClub" class="btn btn-danger btn-sm">✕ Kaldır</button>
                </div>
              ` : `
                <input id="editorClubInput" class="input" value="${escapeHtml(state.editorClubQuery)}" placeholder="Ortak kulüp ara (boş bırakırsan rastgele seçilir: Arsenal, Porto, Galatasaray...)" />
                <div id="editorClubResultsArea">${renderEditorClubResultsMarkup()}</div>
              `}
            </div>

            <div class="options-grid">
              <div>
                <label class="field-label">Kulüp Seçim Kuralı</label>
                <select id="optConstraint" class="select">
                  <option value="random" ${state.editorConstraint === 'random' ? 'selected' : ''}>🎲 Soruya Uygun Rastgele</option>
                  ${constraints.map(c => `<option value="${c.id}" ${state.editorConstraint === c.id ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Diziliş Seçimi</label>
                <select id="optFormation" class="select">
                  <option value="random" ${state.editorFormation === 'random' ? 'selected' : ''}>🎲 Gizli Rastgele</option>
                  ${formations.map(f => `<option value="${f.id}" ${state.editorFormation === f.id ? 'selected' : ''}>${f.name} — ${escapeHtml(f.desc.split('(')[0].trim())}</option>`).join('')}
                </select>
              </div>
            </div>

            <div class="options-grid">
              <div>
                <label class="field-label">İstatistik Sorusu</label>
                <select id="optScenario" class="select">
                  <option value="random" ${state.editorScenario === 'random' ? 'selected' : ''}>🎲 Gizli Rastgele</option>
                  ${scenarios.map(s => `<option value="${s.id}" ${state.editorScenario === s.id ? 'selected' : ''}>[${s.episodeRef}] ${escapeHtml(s.title)}</option>`).join('')}
                </select>
              </div>
              <div>
                <label class="field-label">Dönem Şartı</label>
                <select id="optEra" class="select">
                  <option value="default" ${state.editorEra === 'default' ? 'selected' : ''}>🎲 Sorunun Varsayılanı</option>
                  ${eras.map(e => `<option value="${e.id}" ${state.editorEra === e.id ? 'selected' : ''}>${escapeHtml(e.label)}</option>`).join('')}
                </select>
              </div>
            </div>

            <label class="toggle-row" style="margin-bottom:0; background:rgba(56,189,248,0.08); border-color:rgba(56,189,248,0.3);">
              <div>
                <div style="font-weight:800; color:#7dd3fc;">📋 Yazıldığı Sırayla Başla (Kura Çekme)</div>
                <div class="small muted">Yarım kalan maçı birebir simüle etmek için 1 → 2 → 3... sırasını korur.</div>
              </div>
              <input type="checkbox" id="optKeepOrder" ${state.editorKeepOrder ? 'checked' : ''} />
            </label>
          </div>
        ` : ''}

        <label class="toggle-row">
          <div>
            <div style="font-weight:800; color:#fde68a;">🧽 Klasik Silgi Jokeri Modu (Opsiyonel)</div>
            <div class="small muted">Açılırsa herkes 6 kulüp seçer; soru açılınca herkes sıradaki rakibinden 1 kulüp siler! (Kapalı = Güncel #15–#26 formatı)</div>
          </div>
          <input type="checkbox" id="optSilgi" ${state.editorSilgi ? 'checked' : ''} />
        </label>

        <button id="btnStartGame" class="btn btn-primary btn-lg btn-block">
          ${state.landingTab === 'hotseat' ? '⚽ Maçı Başlat (Kura Çekilsin!)' : '📱 Odayı Oluştur ve Kod Al'}
        </button>
      `}
    </div>
  `;
}

function snapshotLandingInputs() {
  for (let i = 0; i < state.landingPlayerCount; i++) {
    const nEl = $(`#pName${i}`);
    const cEl = $(`#pCoach${i}`);
    if (nEl) state.landingNames[i] = nEl.value;
    if (cEl) state.landingCoaches[i] = cEl.value;
  }
  if ($('#optPack')) state.editorPack = $('#optPack').value;
  if ($('#optFormation')) state.editorFormation = $('#optFormation').value;
  if ($('#optScenario')) state.editorScenario = $('#optScenario').value;
  if ($('#optConstraint')) state.editorConstraint = $('#optConstraint').value;
  if ($('#optEra')) state.editorEra = $('#optEra').value;
  if ($('#optSilgi')) state.editorSilgi = $('#optSilgi').checked;
  if ($('#optKeepOrder')) state.editorKeepOrder = $('#optKeepOrder').checked;
}

function renderEditorClubResultsMarkup() {
  if (!state.editorClubResults.length) return '';
  return `
    <div class="search-results-grid" style="max-height:190px; margin-top:8px;">
      ${state.editorClubResults.map(c => `
        <button type="button" class="club-option" data-editor-club='${escapeHtml(JSON.stringify(c))}'>
          <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
          <div style="min-width:0;">
            <div class="club-option-name">${escapeHtml(c.name)}</div>
            <div class="club-option-sub">${escapeHtml([c.leagueName, c.countryName].filter(Boolean).join(' · '))}</div>
          </div>
        </button>
      `).join('')}
    </div>
  `;
}

function bindEditorClubButtons() {
  document.querySelectorAll('[data-editor-club]').forEach(btn => {
    btn.onclick = () => {
      snapshotLandingInputs();
      state.editorCommonClub = JSON.parse(btn.dataset.editorClub);
      state.editorClubQuery = '';
      state.editorClubResults = [];
      render();
    };
  });
}

function updateEditorClubResultsDOM() {
  const area = $('#editorClubResultsArea');
  if (!area) return;
  area.innerHTML = renderEditorClubResultsMarkup();
  bindEditorClubButtons();
}

let editorClubTimer = null;
function bindLanding() {
  document.querySelectorAll('.mode-tab').forEach(btn => {
    btn.onclick = () => {
      snapshotLandingInputs();
      state.landingTab = btn.dataset.tab;
      render();
    };
  });

  document.querySelectorAll('[data-player-count]').forEach(btn => {
    btn.onclick = () => {
      snapshotLandingInputs();
      state.landingPlayerCount = Number(btn.dataset.playerCount);
      render();
    };
  });

  const btnToggleEd = $('#btnToggleEditor');
  if (btnToggleEd) {
    btnToggleEd.onclick = () => {
      snapshotLandingInputs();
      state.editorOpen = !state.editorOpen;
      render();
    };
  }

  const btnResetEd = $('#btnResetEditor');
  if (btnResetEd) {
    btnResetEd.onclick = () => {
      snapshotLandingInputs();
      state.editorCommonClub = null;
      state.editorClubQuery = '';
      state.editorClubResults = [];
      state.editorConstraint = 'random';
      state.editorFormation = 'random';
      state.editorScenario = 'random';
      state.editorEra = 'default';
      state.editorKeepOrder = false;
      render();
    };
  }

  const btnClearCC = $('#btnClearCommonClub');
  if (btnClearCC) {
    btnClearCC.onclick = () => {
      snapshotLandingInputs();
      state.editorCommonClub = null;
      state.editorClubQuery = '';
      state.editorClubResults = [];
      render();
    };
  }

  const edClubInput = $('#editorClubInput');
  if (edClubInput) {
    edClubInput.oninput = e => {
      state.editorClubQuery = e.target.value;
      clearTimeout(editorClubTimer);
      if (state.editorClubQuery.trim().length < 2) {
        state.editorClubResults = [];
        updateEditorClubResultsDOM();
        return;
      }
      editorClubTimer = setTimeout(async () => {
        try {
          const res = await api(`/api/search/clubs?q=${encodeURIComponent(state.editorClubQuery.trim())}`);
          state.editorClubResults = res.results || [];
          updateEditorClubResultsDOM();
        } catch {}
      }, 180);
    };
  }

  bindEditorClubButtons();

  const btnStart = $('#btnStartGame');
  if (btnStart) {
    btnStart.onclick = async () => {
      btnStart.disabled = true;
      snapshotLandingInputs();
      try {
        const mode = state.landingTab === 'create_room' ? 'multiplayer' : 'hotseat';
        const count = state.landingPlayerCount;
        const playerNames = Array.from({ length: count }, (_, i) => (state.landingNames[i] || '').trim() || `Oyuncu ${i + 1}`);
        const coachNames = Array.from({ length: count }, (_, i) => (state.landingCoaches[i] || '').trim());
        const res = await api('/api/rooms', {
          method: 'POST',
          body: {
            mode,
            playerCount: count,
            playerNames,
            coachNames,
            pack: state.editorPack,
            formationId: state.editorFormation,
            scenarioId: state.editorScenario,
            constraintId: state.editorConstraint,
            commonClub: state.editorCommonClub,
            eraId: state.editorEra,
            silgiMode: state.editorSilgi,
            keepOrder: state.editorKeepOrder,
          },
        });
        state.roomCode = res.code;
        state.playerIdx = res.playerIdx;
        state.token = res.token;
        state.game = res.state;
        saveSession();
        connectSSE(res.code);
        render();
      } catch (e) {
        showToast(e.message, 'error');
        btnStart.disabled = false;
      }
    };
  }

  const btnJoin = $('#btnJoinRoom');
  if (btnJoin) {
    btnJoin.onclick = async () => {
      const code = ($('#joinCode').value || '').trim().toUpperCase();
      const name = ($('#joinName').value || '').trim();
      const coachName = ($('#joinCoach').value || '').trim();
      if (code.length < 4) return showToast('4 karakterli oda kodunu girin.', 'error');
      if (!name) return showToast('Lütfen adınızı yazın.', 'error');
      btnJoin.disabled = true;
      try {
        const res = await api(`/api/rooms/${code}/join`, {
          method: 'POST',
          body: { name, coachName },
        });
        state.roomCode = code;
        state.playerIdx = res.playerIdx;
        state.token = res.token;
        state.game = res.state;
        saveSession();
        connectSSE(code);
        showToast(`${code} odasına katıldın!`, 'success');
        render();
      } catch (e) {
        showToast(e.message, 'error');
        btnJoin.disabled = false;
      }
    };
  }
}

// ---------- 2. WAITING ROOM (Multiplayer) ----------
function getShareBaseUrl() {
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (!isLocal) return location.origin;
  const lanUrls = (state.meta && state.meta.lanUrls) || [];
  return lanUrls[0] || location.origin;
}

function renderWaitingRoom(g) {
  const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  const lanUrls = isLocal ? ((state.meta && state.meta.lanUrls) || []) : [];
  const shareUrl = `${getShareBaseUrl()}/?room=${g.code}`;
  const readyCount = g.players.filter(p => p.claimed).length;

  return `
    <div class="card waiting-card">
      <div class="badge badge-emerald" style="margin:0 auto 10px;">ÇOKLU CİHAZ ODASI HAZIR</div>
      <div class="muted">Arkadaşların aşağıdaki kodu girerek veya linke tıklayarak katılabilir:</div>
      <div class="big-code">${g.code}</div>

      <div class="lan-links">
        <div class="lan-link-box">
          <span style="overflow:hidden;text-overflow:ellipsis;">${escapeHtml(shareUrl)}</span>
          <button class="btn btn-sm btn-ghost" id="btnCopyShare">📋 Kopyala</button>
        </div>
        ${lanUrls.slice(1).map(u => `
          <div class="lan-link-box">
            <span>${escapeHtml(u)}/?room=${g.code}</span>
          </div>
        `).join('')}
      </div>

      <div class="seat-grid">
        ${g.players.map((p, i) => `
          <div class="seat-card ${p.claimed ? 'ready' : ''}">
            <div class="p-color-${i}" style="font-weight:800; font-size:1.02rem;">${escapeHtml(p.name)}</div>
            <div class="small muted" style="margin-top:4px;">${p.claimed ? '✅ Bağlandı' : '⏳ Bekleniyor...'}</div>
          </div>
        `).join('')}
      </div>

      <div style="margin-top:18px; display:flex; gap:10px; justify-content:center; flex-wrap:wrap;">
        <button class="btn btn-primary btn-lg" id="btnLaunchMulti">
          ⚽ Maçı Başlat (${readyCount}/${g.players.length} Bağlı)
        </button>
      </div>
      <div class="small muted" style="margin-top:8px;">Tüm oyuncular (${g.players.length} kişi) bağlanınca (veya hazırsanız şimdi) maçı başlatabilirsiniz.</div>
    </div>
  `;
}

function bindWaitingRoom() {
  const g = state.game;
  const copyBtn = $('#btnCopyShare');
  if (copyBtn) {
    copyBtn.onclick = () => {
      const shareUrl = `${getShareBaseUrl()}/?room=${g.code}`;
      navigator.clipboard.writeText(shareUrl).then(() => showToast('Oda linki kopyalandı!', 'success'));
    };
  }
  const startBtn = $('#btnLaunchMulti');
  if (startBtn) {
    startBtn.onclick = async () => {
      startBtn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/start`, { method: 'POST', body: {} });
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        startBtn.disabled = false;
      }
    };
  }
}

function renderClubResultsMarkup(g) {
  const cRule = g.config.constraint;
  const common = g.config.commonClub;
  const takenMap = new Map();
  takenMap.set(String(common.id), { owner: 'Ortak Kulüp', color: '#f59e0b' });
  g.players.forEach((p, idx) => {
    p.clubs.forEach(c => takenMap.set(String(c.id), { owner: p.name, color: PLAYER_COLORS[idx] }));
  });

  const isPresetComp = cRule.id === 'ucl_2025' || cRule.id === 'uel_2025';
  let displayClubs = [];
  if (isPresetComp) {
    const rawList = (state.meta && state.meta.competitions && state.meta.competitions[cRule.id]) || [];
    const q = state.clubQuery.trim().toLowerCase();
    displayClubs = q ? rawList.filter(c => c.name.toLowerCase().includes(q)) : rawList;
  } else {
    displayClubs = state.clubResults;
  }

  if (state.clubSearching) {
    return `<div class="muted" style="margin-top:12px;">⏳ Kulüpler aranıyor...</div>`;
  }
  const hint = (!isPresetComp && !state.clubQuery)
    ? `<div class="small muted" style="margin-top:8px;">💡 İpucu: İstediğin kulübün adını yaz (841 Transfermarkt kulübü anında çıkar!). Diziliş ve istatistik sorusu tüm kulüpler seçilince açılacak!</div>`
    : '';
  const listHtml = displayClubs.length ? `
    <div class="search-results-grid">
      ${displayClubs.map(c => {
        const taken = takenMap.get(String(c.id));
        return `
          <button class="club-option" data-club='${escapeHtml(JSON.stringify(c))}' ${taken ? 'disabled' : ''}>
            <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
            <div style="min-width:0;">
              <div class="club-option-name">${escapeHtml(c.name)}</div>
              <div class="club-option-sub">
                ${taken ? `<span style="color:${taken.color}">Alındı: ${escapeHtml(taken.owner)}</span>` : escapeHtml([c.leagueName, c.countryName].filter(Boolean).join(' · ') || 'Uygun')}
              </div>
            </div>
          </button>
        `;
      }).join('')}
    </div>
  ` : (state.clubQuery.length >= 2 ? `<div class="muted small" style="margin-top:10px;">Sonuç bulunamadı. Kulüp adını farklı yazıp tekrar deneyin.</div>` : '');

  return hint + listHtml;
}

// ---------- 3. CLUB DRAFT ----------
function renderClubDraft(g) {
  const turnIdx = g.currentTurnIdx;
  const turnPlayer = g.players[turnIdx];
  const mine = isMyTurn();
  const cRule = g.config.constraint;
  const common = g.config.commonClub;
  const targetPerPlayer = g.options.silgiMode ? 6 : 5;
  const isPresetComp = cRule.id === 'ucl_2025' || cRule.id === 'uel_2025';

  return `
    <div class="info-banner-grid">
      <div class="common-club-banner">
        <img src="${escapeHtml(common.logo)}" alt="" onerror="this.style.visibility='hidden'" />
        <div>
          <div class="badge badge-gold">ORTAK KULÜP · HERKESE 1 OYUNCU</div>
          <div style="font-size:1.45rem; font-weight:900; margin-top:4px;">${escapeHtml(common.name)}</div>
          <div class="small muted">Tüm oyuncular ilk 11'ine bu kulüpten 1 futbolcu yazacak.</div>
        </div>
      </div>

      <div class="constraint-banner">
        <div style="display:flex; align-items:center; gap:8px; margin-bottom:6px;">
          <span class="badge badge-blue">KULÜP KURALI: ${escapeHtml(cRule.badge)}</span>
          <span class="badge badge-emerald">🔒 DİZİLİŞ &amp; SORU GİZLİ</span>
        </div>
        <div style="font-weight:800; font-size:1.05rem;">${escapeHtml(cRule.title)}</div>
        <div class="small muted">${escapeHtml(cRule.desc)}</div>
      </div>
    </div>

    <div class="turn-strip p-border-${turnIdx}">
      <div class="turn-who">
        <span class="turn-dot" style="background:${PLAYER_COLORS[turnIdx]}"></span>
        <span>Sıra: <span class="p-color-${turnIdx}">${escapeHtml(turnPlayer.name)}</span></span>
        <span class="muted small">(${turnPlayer.clubs.length + 1}. kulübünü seçiyor)</span>
      </div>
      <div class="badge badge-emerald">Snake Draft · ${g.clubProgress.done} / ${g.clubProgress.total}</div>
    </div>

    <div class="card">
      ${mine ? `
        <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap;">
          <input id="clubSearchInput" class="input" style="flex:1; min-width:240px;"
            value="${escapeHtml(state.clubQuery)}"
            placeholder="${isPresetComp ? '36 takım içinde filtrele (ör: Galatasaray, Arsenal, Porto...)' : 'Dünyadan herhangi bir kulüp ara (Galatasaray, Brighton, Santos...)'}" />
          ${!isPresetComp ? `<button id="btnClubSearch" class="btn btn-primary">🔍 Ara</button>` : ''}
        </div>
        <div id="clubSearchResultsArea">${renderClubResultsMarkup(g)}</div>
      ` : `
        <div style="text-align:center; padding:18px;">
          <div style="font-size:1.1rem; font-weight:700;">⏳ <span class="p-color-${turnIdx}">${escapeHtml(turnPlayer.name)}</span> kulübünü seçiyor...</div>
          <div class="small muted" style="margin-top:4px;">Sıra sana geldiğinde arama ekranı otomatik açılacak.</div>
        </div>
      `}
    </div>

    <div class="rosters-3col">
      ${g.players.map((p, idx) => `
        <div class="roster-col ${idx === turnIdx ? `p-border-${idx}` : ''}">
          <div class="roster-col-head">
            <div>
              <div class="p-color-${idx}" style="font-weight:800; font-size:1.05rem;">${escapeHtml(p.name)}</div>
              ${p.coachName ? `<div class="small muted">TD: ${escapeHtml(p.coachName)}</div>` : ''}
            </div>
            <span class="badge ${idx === turnIdx ? 'badge-gold' : 'badge-emerald'}">${p.clubs.length}/${targetPerPlayer}</span>
          </div>
          <div class="club-chip-list">
            ${Array.from({ length: targetPerPlayer }).map((_, slotI) => {
              const c = p.clubs[slotI];
              if (!c) return `<div class="club-chip empty">${slotI + 1}. Kulüp Boş</div>`;
              return `
                <div class="club-chip">
                  <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
                  <span>${escapeHtml(c.name)}</span>
                </div>
              `;
            }).join('')}
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

let clubSearchTimer = null;
let clubSearchAbort = null;
function bindClubOptionButtons(g) {
  document.querySelectorAll('#clubSearchResultsArea .club-option').forEach(btn => {
    btn.onclick = async () => {
      const club = JSON.parse(btn.dataset.club);
      btn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/pick-club`, {
          method: 'POST',
          body: { playerIdx: g.currentTurnIdx, club },
        });
        state.clubQuery = '';
        state.clubResults = [];
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        btn.disabled = false;
      }
    };
  });
}

function updateClubResultsDOM(g) {
  const area = $('#clubSearchResultsArea');
  if (!area) return;
  area.innerHTML = renderClubResultsMarkup(g);
  bindClubOptionButtons(g);
}

function bindClubDraft() {
  const g = state.game;
  const isPresetComp = g.config.constraint.id === 'ucl_2025' || g.config.constraint.id === 'uel_2025';
  const input = $('#clubSearchInput');

  async function doClubSearch(q) {
    if (q.trim().length < 2) {
      state.clubResults = [];
      state.clubSearching = false;
      updateClubResultsDOM(g);
      return;
    }
    if (clubSearchAbort) clubSearchAbort.abort();
    clubSearchAbort = new AbortController();
    const myCtrl = clubSearchAbort;
    state.clubSearching = true;
    updateClubResultsDOM(g);
    try {
      const res = await fetch(`/api/search/clubs?q=${encodeURIComponent(q.trim())}`, { signal: myCtrl.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Arama hatası');
      if (myCtrl !== clubSearchAbort) return;
      state.clubResults = data.results || [];
    } catch (e) {
      if (e.name === 'AbortError') return;
      showToast(e.message, 'error');
    } finally {
      if (myCtrl !== clubSearchAbort) return;
      state.clubSearching = false;
      updateClubResultsDOM(g);
    }
  }

  if (input) {
    input.oninput = e => {
      state.clubQuery = e.target.value;
      if (isPresetComp) {
        updateClubResultsDOM(g);
      } else {
        clearTimeout(clubSearchTimer);
        clubSearchTimer = setTimeout(() => doClubSearch(state.clubQuery), 180);
      }
    };
    input.onkeydown = e => {
      if (e.key === 'Enter' && !isPresetComp) {
        clearTimeout(clubSearchTimer);
        doClubSearch(state.clubQuery);
      }
    };
  }

  const btnSearch = $('#btnClubSearch');
  if (btnSearch) btnSearch.onclick = () => doClubSearch(state.clubQuery);

  bindClubOptionButtons(g);
}

// ---------- 4. REVEAL SETUP (Formation + Question + Era!) ----------
function renderRevealSetup(g) {
  const { formation, scenario, era, commonClub } = g.config;

  return `
    <div class="reveal-stage">
      <div class="badge badge-gold" style="margin:0 auto 12px;">🎬 KULÜPLER KİLİTLENDİ · BÜYÜK SÜRPRİZ AÇILDI!</div>

      <div class="question-hero-card">
        <div class="badge badge-gold" style="margin:0 auto;">🎯 İSTATİSTİK SORUSU · ${escapeHtml(scenario.episodeRef)}</div>
        <h2>${escapeHtml(scenario.title)}</h2>
        <p style="font-size:1.05rem; color:#e2e8f0; max-width:660px; margin:0 auto;">${escapeHtml(scenario.question)}</p>
      </div>

      <div class="reveal-cards-row">
        <div class="reveal-box">
          <div class="badge badge-emerald" style="margin:0 auto;">🏟️ DİZİLİŞ</div>
          <div class="reveal-big-val">${escapeHtml(formation.name)}</div>
          <div class="small muted">${escapeHtml(formation.desc)}</div>
        </div>
        <div class="reveal-box">
          <div class="badge badge-blue" style="margin:0 auto;">📅 DÖNEM ŞARTI</div>
          <div class="reveal-big-val" style="color:#7dd3fc; font-size:2rem;">${escapeHtml(era.short)}</div>
          <div class="small muted">${escapeHtml(era.desc)}</div>
        </div>
      </div>

      <div class="card" style="margin-bottom:18px;">
        <div style="display:flex; align-items:center; justify-content:space-between; flex-wrap:wrap; gap:12px;">
          <div style="text-align:left;">
            <div style="font-weight:800;">🧠 Beyin Fırtınası Molası (Opsiyonel)</div>
            <div class="small muted">Videodaki gibi kadroları kafada kurmak için kısa bir sayaç açabilir veya direkt başlayabilirsiniz.</div>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            ${state.timerSec > 0 ? `<span id="timerDisplay" class="badge badge-gold" style="font-size:1.1rem; padding:8px 14px;">${formatTime(state.timerSec)}</span>` : ''}
            <button class="btn btn-ghost btn-sm" id="btnTimer60">⏱️ 1 Dk</button>
            <button class="btn btn-ghost btn-sm" id="btnTimer120">⏱️ 2 Dk</button>
          </div>
        </div>
      </div>

      <button class="btn btn-primary btn-lg" id="btnProceedSetup" style="min-width:290px;">
        ${g.options.silgiMode ? '🧽 Silgi Jokeri Aşamasına Geç!' : `⚽ Kadro Seçimine Başla! (${g.players.length * 11} Seçim)`}
      </button>

      <div class="rosters-3col" style="text-align:left;">
        ${g.players.map((p, idx) => `
          <div class="roster-col">
            <div class="roster-col-head">
              <strong class="p-color-${idx}">${escapeHtml(p.name)}</strong>
              <span class="small muted">Ortak: ${escapeHtml(commonClub.name)}</span>
            </div>
            <div class="club-chip-list">
              ${p.clubs.map(c => `
                <div class="club-chip">
                  <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
                  <span>${escapeHtml(c.name)}</span>
                </div>
              `).join('')}
            </div>
          </div>
        `).join('')}
      </div>
    </div>
  `;
}

function bindRevealSetup() {
  const g = state.game;
  $('#btnTimer60').onclick = () => startTimer(60);
  $('#btnTimer120').onclick = () => startTimer(120);
  $('#btnProceedSetup').onclick = async e => {
    e.target.disabled = true;
    stopTimer();
    try {
      const res = await api(`/api/rooms/${g.code}/proceed-setup`, { method: 'POST', body: {} });
      applyServerState(res.state, true);
    } catch (err) {
      showToast(err.message, 'error');
      e.target.disabled = false;
    }
  };
}

// ---------- 4B. OPTIONAL ERASE PHASE (Silgi Jokeri) ----------
function renderErasePhase(g) {
  const actingIdx = g.currentTurnIdx;
  const targetIdx = g.eraseTargetIdx;
  const acting = g.players[actingIdx];
  const target = g.players[targetIdx];
  const mine = isMyTurn();

  return `
    <div class="reveal-stage">
      <div class="badge badge-danger" style="margin:0 auto 10px;">🧽 SİLGİ JOKERİ AŞAMASI</div>
      <h2 style="margin-bottom:8px;">
        <span class="p-color-${actingIdx}">${escapeHtml(acting.name)}</span>,
        <span class="p-color-${targetIdx}">${escapeHtml(target.name)}</span> kadrosundan <strong>1 kulüp silecek!</strong>
      </h2>
      <p class="muted" style="margin-bottom:18px;">Soru: <strong>${escapeHtml(g.config.scenario.title)}</strong> · Diziliş: <strong>${escapeHtml(g.config.formation.name)}</strong></p>

      <div class="card">
        <div class="card-title p-color-${targetIdx}">${escapeHtml(target.name)} Kulüpleri — Silmek İstediğine Tıkla</div>
        <div class="search-results-grid">
          ${target.clubs.map(c => `
            <button class="club-option" data-erase-id="${c.id}" ${!mine ? 'disabled' : ''}>
              <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
              <div>
                <div class="club-option-name">${escapeHtml(c.name)}</div>
                <div class="club-option-sub" style="color:#fca5a5;">🧽 Bu kulübü sil</div>
              </div>
            </button>
          `).join('')}
        </div>
      </div>
    </div>
  `;
}

function bindErasePhase() {
  const g = state.game;
  document.querySelectorAll('[data-erase-id]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/erase-club`, {
          method: 'POST',
          body: { playerIdx: g.currentTurnIdx, targetIdx: g.eraseTargetIdx, clubId: btn.dataset.eraseId },
        });
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        btn.disabled = false;
      }
    };
  });
}

// ---------- PITCH RENDERER ----------
function renderPitch(g, playerObj, { interactive = false, captainSelect = false } = {}) {
  const slots = g.config.formation.slots;
  return `
    <div class="pitch">
      <svg class="pitch-lines" viewBox="0 0 100 122" preserveAspectRatio="none">
        <rect x="3" y="3" width="94" height="116" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="0.6" />
        <line x1="3" y1="61" x2="97" y2="61" stroke="rgba(255,255,255,0.28)" stroke-width="0.6" />
        <circle cx="50" cy="61" r="11" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="0.6" />
        <circle cx="50" cy="61" r="0.8" fill="rgba(255,255,255,0.4)" />
        <rect x="24" y="3" width="52" height="17" fill="none" stroke="rgba(255,255,255,0.26)" stroke-width="0.6" />
        <rect x="36" y="3" width="28" height="6.5" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="0.6" />
        <rect x="24" y="102" width="52" height="17" fill="none" stroke="rgba(255,255,255,0.26)" stroke-width="0.6" />
        <rect x="36" y="112.5" width="28" height="6.5" fill="none" stroke="rgba(255,255,255,0.24)" stroke-width="0.6" />
      </svg>

      ${slots.map(sl => {
        const pick = playerObj.squad[sl.id];
        const isSelected = interactive && !pick && state.selectedSlotId === sl.id;
        const isCap = pick && pick.isCaptain;
        const cls = [
          'pitch-slot',
          pick ? 'filled' : '',
          isSelected ? 'selected' : '',
          isCap ? 'captain' : '',
        ].filter(Boolean).join(' ');

        return `
          <div class="${cls}" style="left:${sl.x}%; top:${sl.y}%;" data-slot-id="${sl.id}" data-owner-idx="${playerObj.idx}" title="${escapeHtml(sl.label)}">
            <div class="slot-circle">
              ${pick ? `
                <img class="slot-portrait" src="${escapeHtml(pick.portrait)}" alt="" onerror="this.src='https://img.a.transfermarkt.technology/portrait/medium/default.jpg'" />
                <img class="slot-club-mini" src="${escapeHtml(pick.clubLogo)}" alt="" onerror="this.style.visibility='hidden'" />
                ${isCap ? `<span class="slot-cap-badge">C ×2</span>` : ''}
                ${pick.revealed ? `<span class="slot-score-pill">${pick.points}</span>` : ''}
              ` : `
                <span>${escapeHtml(sl.type)}</span>
              `}
            </div>
            <div class="slot-name-tag">
              ${pick ? escapeHtml(pick.shortName || pick.playerName) : escapeHtml(sl.label)}
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

function renderPlayerResultsMarkup(g) {
  const takenPlayers = new Map();
  g.players.forEach((p, idx) => {
    Object.values(p.squad).forEach(pk => takenPlayers.set(String(pk.playerId), { owner: p.name, color: PLAYER_COLORS[idx] }));
  });
  let html = '';
  if (state.submittingPick) {
    html += `<div style="margin-top:14px; color:#6ee7b7; font-weight:700;">⏳ Kulüp geçmişi, mevki ve istatistik doğrulanıyor...</div>`;
  }
  if (state.playerSearching) {
    html += `<div class="muted" style="margin-top:10px;">⏳ Oyuncular aranıyor...</div>`;
    return html;
  }
  if (state.playerResults.length) {
    html += `
      <div class="player-results">
        ${state.playerResults.map(pl => {
          const taken = takenPlayers.get(String(pl.id));
          return `
            <button class="player-row" data-tm-player-id="${pl.id}" ${(taken || state.submittingPick) ? 'disabled' : ''}>
              <div class="player-row-left">
                <img class="avatar" src="${escapeHtml(pl.portrait)}" alt="" onerror="this.src='https://img.a.transfermarkt.technology/portrait/medium/default.jpg'" />
                <div style="min-width:0;">
                  <div class="player-row-name">${escapeHtml(pl.name)}</div>
                  <div class="player-row-meta">
                    ${taken ? `<span style="color:${taken.color}">Alındı: ${escapeHtml(taken.owner)}</span>` : escapeHtml([pl.posShort, pl.currentClubName || (pl.isRetired ? 'Emekli' : ''), pl.nationality].filter(Boolean).join(' · '))}
                  </div>
                </div>
              </div>
              <span class="badge ${taken ? 'badge-danger' : 'badge-emerald'}">${taken ? 'DOLU' : 'SEÇ'}</span>
            </button>
          `;
        }).join('')}
      </div>
    `;
  } else if (state.playerQuery.trim().length >= 2) {
    html += `<div class="muted small" style="margin-top:10px;">Sonuç bulunamadı. İsim soyisim olarak deneyin (ör: Gianluigi Buffon).</div>`;
  }
  return html;
}

// ---------- 5. SQUAD DRAFT ----------
function renderSquadDraft(g) {
  const turnIdx = g.currentTurnIdx;
  const turnPlayer = g.players[turnIdx];
  const mine = isMyTurn();
  const viewIdx = state.viewingPlayerIdx;
  const viewPlayer = g.players[viewIdx];
  const activePlayer = g.players[getActingIdx()] || turnPlayer;

  // Active player's club quotas
  const allClubs = [
    { ...g.config.commonClub, isCommon: true, max: 1 },
    ...activePlayer.clubs.map(c => ({ ...c, isCommon: false, max: 2 })),
  ];
  const selectedSlot = g.config.formation.slots.find(s => s.id === state.selectedSlotId);
  const selectedClub = allClubs.find(c => String(c.id) === String(state.selectedClubId));

  // Consensus card if pending
  const cons = g.pendingConsensus;

  return `
    <div class="compact-context">
      <div><strong>🏟️ ${escapeHtml(g.config.formation.name)}</strong> · <span class="badge badge-blue">${escapeHtml(g.config.era.short)}</span></div>
      <div class="compact-context-q">🎯 ${escapeHtml(g.config.scenario.title)}</div>
      <div class="small muted">Ortak: <strong>${escapeHtml(g.config.commonClub.name)}</strong></div>
    </div>

    ${cons ? renderConsensusCard(g, cons) : ''}

    <div class="turn-strip p-border-${turnIdx}">
      <div class="turn-who">
        <span class="turn-dot" style="background:${PLAYER_COLORS[turnIdx]}"></span>
        <span>Sıra: <span class="p-color-${turnIdx}">${escapeHtml(turnPlayer.name)}</span></span>
        <span class="muted small">(${turnPlayer.squadCount}/11 oyuncu)</span>
      </div>
      <div class="badge badge-emerald">Kadro Draftı · ${g.squadProgress.done} / ${g.squadProgress.total}</div>
    </div>

    <div class="draft-layout">
      <div>
        <div class="player-tabs">
          ${g.players.map((p, idx) => `
            <button class="player-tab ${viewIdx === idx ? `active p-border-${idx}` : ''}" data-view-idx="${idx}">
              <span class="p-color-${idx}">${escapeHtml(p.name)}${idx === turnIdx ? ' ●' : ''}</span>
              <span class="small muted">${p.squadCount}/11</span>
            </button>
          `).join('')}
        </div>

        ${renderPitch(g, viewPlayer, { interactive: mine && viewIdx === turnIdx })}
      </div>

      <div style="display:flex; flex-direction:column; gap:14px;">
        <div class="card">
          ${mine && !cons ? `
            <div class="card-title">
              <span class="p-color-${turnIdx}">${escapeHtml(turnPlayer.name)}</span> — Futbolcu Seçimi
            </div>

            <div class="field-label">1. Sahadan Mevki Seç</div>
            <div style="display:flex; flex-wrap:wrap; gap:6px; margin-bottom:14px;">
              ${g.config.formation.slots.map(sl => {
                const filled = Boolean(turnPlayer.squad[sl.id]);
                const sel = state.selectedSlotId === sl.id;
                return `
                  <button class="btn btn-sm ${sel ? 'btn-gold' : 'btn-ghost'}" data-pick-slot="${sl.id}" ${filled ? 'disabled' : ''}>
                    ${escapeHtml(sl.label)}
                  </button>
                `;
              }).join('')}
            </div>

            <div class="field-label">2. Kulüp Kotası Seç (Ortak: 1 · Kişisel: 2)</div>
            <div class="quota-grid">
              ${allClubs.map(c => {
                const used = Object.values(turnPlayer.squad).filter(x => String(x.clubId) === String(c.id)).length;
                const full = used >= c.max;
                const sel = String(state.selectedClubId) === String(c.id);
                return `
                  <button class="quota-pill ${sel ? 'selected' : ''}" data-pick-club="${c.id}" ${full ? 'disabled' : ''}>
                    <div class="quota-left">
                      <img src="${escapeHtml(c.logo)}" alt="" onerror="this.style.visibility='hidden'" />
                      <span>${c.isCommon ? '⭐ ' : ''}${escapeHtml(c.name)}</span>
                    </div>
                    <span class="quota-count">${used}/${c.max}</span>
                  </button>
                `;
              }).join('')}
            </div>

            <div class="field-label">3. Futbolcu Ara (İstatistikler Gizli 🔒)</div>
            <div style="display:flex; gap:8px;">
              <input id="playerSearchInput" class="input"
                value="${escapeHtml(state.playerQuery)}"
                placeholder="Futbolcu adı yaz (ör: Buffon, Rüştü, Olise, Hagi...)" />
              <button id="btnPlayerSearch" class="btn btn-primary">🔍</button>
            </div>

            <div class="small muted" style="margin-top:6px;">
              Seçili: <strong>${selectedSlot ? escapeHtml(selectedSlot.label) : 'Mevki seç'}</strong> ·
              <strong>${selectedClub ? escapeHtml(selectedClub.name) : 'Kulüp seç'}</strong>
            </div>

            <div id="playerSearchResultsArea">${renderPlayerResultsMarkup(g)}</div>
          ` : `
            <div style="text-align:center; padding:18px;">
              <div style="font-weight:800; font-size:1.05rem;">
                ${cons ? '⚖️ Masa Kararı oylaması bekleniyor...' : `⏳ <span class="p-color-${turnIdx}">${escapeHtml(turnPlayer.name)}</span> futbolcusunu seçiyor...`}
              </div>
              <div class="small muted" style="margin-top:6px;">Rakiplerin sahalarını üstteki sekmelerden inceleyebilirsin.</div>
            </div>
          `}
        </div>

        <div class="card">
          <div class="card-title" style="margin-bottom:4px;">📋 Canlı Draft Akışı</div>
          <div class="feed-list">
            ${g.history.map(h => `<div class="feed-item ${h.type}">${escapeHtml(h.text)}</div>`).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

function renderConsensusCard(g, cons) {
  const picker = g.players[cons.byIdx];
  return `
    <div class="consensus-card">
      <div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap;">
        <img src="${escapeHtml(cons.portrait)}" style="width:48px; height:48px; border-radius:50%; object-fit:cover; border:2px solid var(--gold);" />
        <div style="flex:1; min-width:220px;">
          <div class="badge badge-gold">⚖️ MASA KARARI (${g.consensusNeeded || 2}/${g.players.length} ÇOĞUNLUK)</div>
          <div style="font-weight:800; margin-top:4px;">
            <span class="p-color-${cons.byIdx}">${escapeHtml(picker.name)}</span> → ${escapeHtml(cons.playerName)} (${escapeHtml(cons.slotLabel)} · ${escapeHtml(cons.clubName)})
          </div>
          <div class="small" style="color:#fde68a; margin-top:3px;">${escapeHtml(cons.reason)}</div>
        </div>
      </div>

      <div class="consensus-votes">
        ${g.players.map((p, idx) => {
          const v = cons.votes[idx];
          const canVote = g.mode === 'hotseat' ? !v : (state.playerIdx === idx && !v);
          return `
            <div class="vote-box">
              <div class="p-color-${idx}" style="font-weight:800; margin-bottom:6px;">${escapeHtml(p.name)}</div>
              ${v ? `
                <span class="badge ${v === 'approve' ? 'badge-emerald' : 'badge-danger'}">
                  ${v === 'approve' ? '✅ ONAYLADI' : '❌ REDDETTİ'}
                </span>
              ` : canVote ? `
                <div style="display:flex; gap:6px; justify-content:center;">
                  <button class="btn btn-sm btn-primary" data-vote-idx="${idx}" data-vote="approve">✅ Onay</button>
                  <button class="btn btn-sm btn-danger" data-vote-idx="${idx}" data-vote="reject">❌ Ret</button>
                </div>
              ` : `<span class="small muted">Oy bekleniyor...</span>`}
            </div>
          `;
        }).join('')}
      </div>
    </div>
  `;
}

let playerSearchTimer = null;
let playerSearchAbort = null;
function bindSquadDraft() {
  const g = state.game;

  document.querySelectorAll('[data-view-idx]').forEach(btn => {
    btn.onclick = () => {
      state.viewingPlayerIdx = Number(btn.dataset.viewIdx);
      render();
    };
  });

  document.querySelectorAll('.pitch-slot').forEach(el => {
    el.onclick = () => {
      const ownerIdx = Number(el.dataset.ownerIdx);
      if (ownerIdx !== g.currentTurnIdx || !isMyTurn()) return;
      const sid = el.dataset.slotId;
      if (g.players[ownerIdx].squad[sid]) return;
      state.selectedSlotId = sid;
      render();
    };
  });

  document.querySelectorAll('[data-pick-slot]').forEach(btn => {
    btn.onclick = () => {
      state.selectedSlotId = btn.dataset.pickSlot;
      render();
    };
  });

  document.querySelectorAll('[data-pick-club]').forEach(btn => {
    btn.onclick = () => {
      state.selectedClubId = btn.dataset.pickClub;
      render();
    };
  });

  document.querySelectorAll('[data-vote]').forEach(btn => {
    btn.onclick = async () => {
      btn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/vote-consensus`, {
          method: 'POST',
          body: { voterIdx: Number(btn.dataset.voteIdx), decision: btn.dataset.vote },
        });
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        btn.disabled = false;
      }
    };
  });

  function bindPlayerRowButtons() {
    document.querySelectorAll('[data-tm-player-id]').forEach(btn => {
      btn.onclick = async () => {
        if (!state.selectedSlotId) return showToast('Önce sahadan bir mevki seçin!', 'error');
        if (!state.selectedClubId) return showToast('Önce bir kulüp kotası seçin!', 'error');
        const turnPlayer = g.players[g.currentTurnIdx];
        const clubObj = String(state.selectedClubId) === String(g.config.commonClub.id)
          ? g.config.commonClub
          : turnPlayer.clubs.find(c => String(c.id) === String(state.selectedClubId));

        state.submittingPick = true;
        updatePlayerResultsDOM();
        try {
          const res = await api(`/api/rooms/${g.code}/pick-player`, {
            method: 'POST',
            body: {
              playerIdx: g.currentTurnIdx,
              slotId: state.selectedSlotId,
              clubId: state.selectedClubId,
              clubName: clubObj ? clubObj.name : '',
              playerId: btn.dataset.tmPlayerId,
            },
          });
          state.playerQuery = '';
          state.playerResults = [];
          state.submittingPick = false;
          if (res.status === 'needs_consensus') {
            showToast('⚖️ Sınırda seçim! Masa Kararı oylaması açıldı.', 'info');
          } else {
            showToast('✅ Futbolcu doğrulandı ve kadroya eklendi!', 'success');
          }
          applyServerState(res.state, true);
        } catch (e) {
          showToast(e.message, 'error');
          state.submittingPick = false;
          updatePlayerResultsDOM();
        }
      };
    });
  }

  function updatePlayerResultsDOM() {
    const area = $('#playerSearchResultsArea');
    if (!area) return;
    area.innerHTML = renderPlayerResultsMarkup(g);
    bindPlayerRowButtons();
  }

  async function doPlayerSearch(q) {
    if (q.trim().length < 2) {
      state.playerResults = [];
      state.playerSearching = false;
      updatePlayerResultsDOM();
      return;
    }
    if (playerSearchAbort) playerSearchAbort.abort();
    playerSearchAbort = new AbortController();
    const myCtrl = playerSearchAbort;
    state.playerSearching = true;
    updatePlayerResultsDOM();
    try {
      const res = await fetch(`/api/search/players?q=${encodeURIComponent(q.trim())}`, { signal: myCtrl.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Oyuncu arama hatası');
      if (myCtrl !== playerSearchAbort) return;
      state.playerResults = data.results || [];
    } catch (e) {
      if (e.name === 'AbortError') return;
      showToast(e.message, 'error');
    } finally {
      if (myCtrl !== playerSearchAbort) return;
      state.playerSearching = false;
      updatePlayerResultsDOM();
    }
  }

  const input = $('#playerSearchInput');
  if (input) {
    input.oninput = e => {
      state.playerQuery = e.target.value;
      clearTimeout(playerSearchTimer);
      playerSearchTimer = setTimeout(() => doPlayerSearch(state.playerQuery), 320);
    };
    input.onkeydown = e => {
      if (e.key === 'Enter') {
        clearTimeout(playerSearchTimer);
        doPlayerSearch(state.playerQuery);
      }
    };
  }
  const btnSearch = $('#btnPlayerSearch');
  if (btnSearch) btnSearch.onclick = () => doPlayerSearch(state.playerQuery);

  bindPlayerRowButtons();
}

// ---------- 6. CAPTAIN PICK (×2) ----------
function renderCaptainPick(g) {
  const viewIdx = g.mode === 'multiplayer' && state.playerIdx !== null ? state.playerIdx : state.viewingPlayerIdx;
  const viewPlayer = g.players[viewIdx];
  const canPickThis = g.mode === 'hotseat' ? !viewPlayer.captainLocked : (state.playerIdx === viewIdx && !viewPlayer.captainLocked);

  return `
    <div class="reveal-stage" style="max-width:960px;">
      <div class="badge badge-gold" style="margin:0 auto 10px;">👑 KAPTAN SEÇİMİ (PUAN ×2)</div>
      <h2 style="margin-bottom:6px;">Puanlar Açılmadan Kaptanını Seç!</h2>
      <p class="muted" style="margin-bottom:16px;">Soru: <strong>${escapeHtml(g.config.scenario.title)}</strong> · Seçtiğin kaptanın puanı <strong>2 ile çarpılacak</strong> ve büyük finalde en son açıklanacak!</p>

      <div class="player-tabs" style="max-width:720px; margin:0 auto 14px;">
        ${g.players.map((p, idx) => `
          <button class="player-tab ${viewIdx === idx ? `active p-border-${idx}` : ''}" data-cap-tab="${idx}">
            <span class="p-color-${idx}">${escapeHtml(p.name)}</span>
            <span class="badge ${p.captainLocked ? 'badge-emerald' : 'badge-gold'}">
              ${p.captainLocked ? '🔒 Kilitli' : 'Seçiyor'}
            </span>
          </button>
        `).join('')}
      </div>

      <div style="max-width:540px; margin:0 auto;">
        ${canPickThis ? `<div class="badge badge-gold" style="margin:0 auto 10px;">👇 ${escapeHtml(viewPlayer.name)}: Kaptan yapmak istediğin oyuncuya tıkla!</div>` : `<div class="badge badge-emerald" style="margin:0 auto 10px;">✅ ${escapeHtml(viewPlayer.name)} kaptanını kilitledi! Diğer oyuncular bekleniyor...</div>`}
        ${renderPitch(g, viewPlayer, { captainSelect: canPickThis })}
      </div>
    </div>
  `;
}

function bindCaptainPick() {
  const g = state.game;
  document.querySelectorAll('[data-cap-tab]').forEach(btn => {
    btn.onclick = () => {
      state.viewingPlayerIdx = Number(btn.dataset.capTab);
      render();
    };
  });

  document.querySelectorAll('.pitch-slot').forEach(el => {
    el.onclick = async () => {
      const ownerIdx = Number(el.dataset.ownerIdx);
      const p = g.players[ownerIdx];
      if (p.captainLocked) return;
      if (g.mode === 'multiplayer' && ownerIdx !== state.playerIdx) return;
      const slotId = el.dataset.slotId;
      const pk = p.squad[slotId];
      if (!pk) return;
      try {
        const res = await api(`/api/rooms/${g.code}/pick-captain`, {
          method: 'POST',
          body: { playerIdx: ownerIdx, slotId },
        });
        if (g.mode === 'hotseat') {
          const nextIdx = res.state.players.findIndex((pl, i) => i !== ownerIdx && !pl.captainLocked);
          if (nextIdx !== -1) state.viewingPlayerIdx = nextIdx;
        }
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
      }
    };
  });
}

// ---------- 7. SCORE REVEAL & FINAL RESULTS ----------
function renderScoreReveal(g) {
  const isFinal = g.phase === 'FINAL_RESULTS';
  const unit = g.config.scenario.unit;
  const maxScore = Math.max(...g.players.map(p => p.score));
  const sortedRanks = [...g.players].sort((a, b) => b.score - a.score);
  const rankOf = idx => sortedRanks.findIndex(p => p.score === g.players[idx].score) + 1;

  const rev = g.reveal || {};
  const step = rev.currentStep;
  const isCapStep = step && step.kind === 'captain';

  return `
    <div class="compact-context">
      <div><strong>🏟️ ${escapeHtml(g.config.formation.name)}</strong> · <span class="badge badge-blue">${escapeHtml(g.config.era.short)}</span></div>
      <div class="compact-context-q">🎯 ${escapeHtml(g.config.scenario.title)} (${escapeHtml(unit)})</div>
      <div class="badge ${isFinal ? 'badge-gold' : 'badge-emerald'}">${isFinal ? '🏆 MAÇ SONUCU' : `🎬 AÇIKLAMA ${Math.max(0, rev.cursor + 1)}/${rev.totalSteps}`}</div>
    </div>

    <!-- Live 3-Player Scoreboard -->
    <div class="scoreboard-3">
      ${g.players.map((p, idx) => {
        const rk = rankOf(idx);
        const isLead = p.score === maxScore && (isFinal || rev.cursor >= 0);
        return `
          <div class="score-card ${isLead ? 'leader' : ''}">
            <span class="score-rank">${rk === 1 ? '🥇 1.' : rk === 2 ? '🥈 2.' : rk === 3 ? '🥉 3.' : `${rk}.`}</span>
            <div class="p-color-${idx}" style="font-weight:800; font-size:1.15rem;">${escapeHtml(p.name)}</div>
            ${p.coachName ? `<div class="small muted">TD: ${escapeHtml(p.coachName)}</div>` : ''}
            <div class="score-big">${p.score}</div>
            <div class="small muted">${escapeHtml(unit)} · Seri: ${p.seriesWins} galibiyet</div>
          </div>
        `;
      }).join('')}
    </div>

    ${!isFinal ? `
      <div class="spotlight-stage ${isCapStep ? 'captain-mode' : ''}">
        ${step ? `
          <div class="badge ${isCapStep ? 'badge-gold' : 'badge-emerald'}" style="margin:0 auto;">${escapeHtml(step.lineTitle)}</div>
          <h2 style="margin-top:8px;">${escapeHtml(step.title)}</h2>
          <div class="spotlight-entries">
            ${step.entries.map(e => {
              const owner = g.players[e.playerIdx];
              const pk = owner.squad[e.slotId];
              return `
                <div class="spotlight-entry p-border-${e.playerIdx}">
                  <div class="p-color-${e.playerIdx}" style="font-weight:800;">${escapeHtml(owner.name)}</div>
                  <img class="portrait" src="${escapeHtml(pk.portrait)}" alt="" />
                  <div style="font-weight:800; font-size:1.02rem;">${escapeHtml(pk.playerName)}</div>
                  <div class="small muted">${escapeHtml(pk.clubName)}</div>
                  <div class="spotlight-pts">
                    ${e.isCaptain ? `${e.baseValue} × 2 = ${e.points}` : e.points}
                    <span style="font-size:0.85rem; font-weight:700;">${escapeHtml(unit)}</span>
                  </div>
                  ${pk.statNote ? `<div class="small muted">${escapeHtml(pk.statNote)}</div>` : ''}
                </div>
              `;
            }).join('')}
          </div>
        ` : `
          <div class="badge badge-gold" style="margin:0 auto;">🎬 STÜDYO HAZIR</div>
          <h2 style="margin:10px 0 6px;">Kaptanlar Kilitlendi! Puan Açıklaması Başlasın!</h2>
          <p class="muted">Puanlar kalecilerden başlayıp hücuma doğru tek tek açılacak; <strong>Kaptanlar (×2)</strong> büyük finalde en son açıklanacak!</p>
        `}

        <div style="display:flex; justify-content:center; gap:10px; flex-wrap:wrap; margin-top:14px;">
          <button class="btn ${rev.nextStepTitle && rev.nextStepTitle.includes('KAPTAN') ? 'btn-gold' : 'btn-primary'} btn-lg" id="btnNextReveal">
            ▶️ ${rev.nextStepTitle ? `Aç: ${escapeHtml(rev.nextStepTitle)}` : 'Sonuçları Bitir'}
          </button>
          <button class="btn btn-ghost" id="btnRevealAll">⏭️ Tümünü Aç</button>
        </div>
      </div>
    ` : `
      <div class="spotlight-stage captain-mode">
        <div class="badge badge-gold" style="margin:0 auto;">🏆 MAÇ BİTTİ · ŞAMPİYON</div>
        <h1 style="font-size:2.3rem; margin:8px 0;">
          ${g.players.filter(p => p.score === maxScore).map(p => escapeHtml(p.name)).join(' & ')} Kazandı!
        </h1>
        <p class="muted" style="margin-bottom:16px;">Toplam <strong>${maxScore} ${escapeHtml(unit)}</strong> ile zirvede!</p>
        <button class="btn btn-primary btn-lg" id="btnRematch">🔄 Rövanş / Yeni Maç Başlat (Seri Devam!)</button>
      </div>

      ${g.awards ? `
        <div class="awards-grid">
          ${g.awards.mvp ? `
            <div class="award-card" style="border-color:rgba(245,158,11,0.45);">
              <img src="${escapeHtml(g.awards.mvp.portrait)}" alt="" />
              <div>
                <div class="badge badge-gold">⭐ MAÇIN MVP'Sİ</div>
                <div style="font-weight:800; font-size:1.05rem; margin-top:3px;">${escapeHtml(g.awards.mvp.playerName)} (${g.awards.mvp.val} ${escapeHtml(unit)})</div>
                <div class="small muted">${escapeHtml(g.awards.mvp.ownerName)} · ${escapeHtml(g.awards.mvp.clubName)}</div>
              </div>
            </div>
          ` : ''}
          ${g.awards.uedaFlop ? `
            <div class="award-card" style="border-color:rgba(239,68,68,0.4);">
              <img src="${escapeHtml(g.awards.uedaFlop.portrait)}" alt="" />
              <div>
                <div class="badge badge-danger">😅 UEDA ÖDÜLÜ (EN DÜŞÜK HÜCUM)</div>
                <div style="font-weight:800; font-size:1.05rem; margin-top:3px;">${escapeHtml(g.awards.uedaFlop.playerName)} (${g.awards.uedaFlop.val} ${escapeHtml(unit)})</div>
                <div class="small muted">${escapeHtml(g.awards.uedaFlop.ownerName)} · ${escapeHtml(g.awards.uedaFlop.clubName)}</div>
              </div>
            </div>
          ` : ''}
        </div>
      ` : ''}
    `}

    <!-- 3-Column Full Squad Breakdown with TM Proof Links & Manual Override -->
    <div class="reveal-tables-3">
      ${g.players.map((p, idx) => `
        <div class="card">
          <div class="roster-col-head">
            <strong class="p-color-${idx}" style="font-size:1.05rem;">${escapeHtml(p.name)}</strong>
            <span class="badge badge-emerald">${p.score} ${escapeHtml(unit)}</span>
          </div>
          <table class="squad-table">
            <tbody>
              ${g.config.formation.slots.map(sl => {
                const pk = p.squad[sl.id];
                if (!pk) return '';
                return `
                  <tr class="${pk.isCaptain ? 'cap-row' : ''}">
                    <td style="width:44px; color:var(--muted); font-weight:700;">${escapeHtml(sl.type)}</td>
                    <td>
                      <div style="font-weight:700;">
                        ${pk.isCaptain ? '👑 ' : ''}${escapeHtml(pk.playerName)}
                      </div>
                      <div style="font-size:0.73rem; color:var(--muted);">${escapeHtml(pk.clubName)}</div>
                    </td>
                    <td style="text-align:right; white-space:nowrap;">
                      ${pk.revealed ? `
                        <strong style="color:${pk.isCaptain ? '#fbbf24' : '#34d399'}; font-size:0.95rem;">
                          ${pk.isCaptain ? `${pk.statValue}×2=${pk.points}` : pk.points}
                        </strong>
                        <a class="tm-link" href="${escapeHtml(pk.tmUrl)}" target="_blank" rel="noopener" title="Transfermarkt Profili">TM↗</a>
                        <button class="tm-link" style="background:transparent;cursor:pointer;" data-override-p="${idx}" data-override-s="${sl.id}" data-override-name="${escapeHtml(pk.playerName)}" data-override-val="${pk.statValue}" title="Masa düzeltmesi">✏️</button>
                      ` : `<span class="muted">🔒</span>`}
                    </td>
                  </tr>
                `;
              }).join('')}
            </tbody>
          </table>
        </div>
      `).join('')}
    </div>
  `;
}

function bindScoreReveal() {
  const g = state.game;
  const nextBtn = $('#btnNextReveal');
  if (nextBtn) {
    nextBtn.onclick = async () => {
      nextBtn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/reveal`, { method: 'POST', body: { revealAll: false } });
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        nextBtn.disabled = false;
      }
    };
  }
  const allBtn = $('#btnRevealAll');
  if (allBtn) {
    allBtn.onclick = async () => {
      allBtn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/reveal`, { method: 'POST', body: { revealAll: true } });
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        allBtn.disabled = false;
      }
    };
  }
  const rematchBtn = $('#btnRematch');
  if (rematchBtn) {
    rematchBtn.onclick = async () => {
      rematchBtn.disabled = true;
      try {
        const res = await api(`/api/rooms/${g.code}/rematch`, { method: 'POST', body: {} });
        state.selectedSlotId = null;
        state.selectedClubId = null;
        state.clubQuery = '';
        state.clubResults = [];
        state.playerQuery = '';
        state.playerResults = [];
        applyServerState(res.state, true);
      } catch (e) {
        showToast(e.message, 'error');
        rematchBtn.disabled = false;
      }
    };
  }

  document.querySelectorAll('[data-override-p]').forEach(btn => {
    btn.onclick = () => {
      state.overrideTarget = {
        playerIdx: Number(btn.dataset.overrideP),
        slotId: btn.dataset.overrideS,
        name: btn.dataset.overrideName,
      };
      $('#overrideInfo').textContent = `${btn.dataset.overrideName} için ham istatistik değerini düzenleyin:`;
      $('#overrideInput').value = btn.dataset.overrideVal;
      $('#overrideModal').classList.remove('hidden');
      $('#overrideInput').focus();
    };
  });
}

// ---------- GLOBAL EVENTS & INIT ----------
function bindGlobalControls() {
  $('#btnHome').onclick = () => {
    if (state.game && !confirm('Ana ekrana dönmek istiyor musun? (Oda koduyla tekrar bağlanabilirsin)')) return;
    stopSync();
    state.game = null;
    state.roomCode = null;
    state.playerIdx = null;
    state.token = null;
    saveSession();
    render();
  };

  $('#roomCodePill').onclick = () => {
    if (!state.game) return;
    const url = `${getShareBaseUrl()}/?room=${state.game.code}`;
    navigator.clipboard.writeText(url).then(() => showToast(`Oda linki kopyalandı: ${state.game.code}`, 'success'));
  };

  $('#btnUndo').onclick = async () => {
    if (!state.game) return;
    try {
      const res = await api(`/api/rooms/${state.game.code}/undo`, { method: 'POST', body: {} });
      applyServerState(res.state, true);
    } catch (e) {
      showToast(e.message, 'error');
    }
  };

  $('#btnRules').onclick = () => $('#rulesModal').classList.remove('hidden');
  $('#closeRulesModal').onclick = () => $('#rulesModal').classList.add('hidden');
  $('#rulesModal').onclick = e => { if (e.target.id === 'rulesModal') $('#rulesModal').classList.add('hidden'); };

  const closeOverride = () => $('#overrideModal').classList.add('hidden');
  $('#closeOverrideModal').onclick = closeOverride;
  $('#cancelOverrideBtn').onclick = closeOverride;
  $('#saveOverrideBtn').onclick = async () => {
    if (!state.overrideTarget || !state.game) return;
    const val = $('#overrideInput').value;
    try {
      const res = await api(`/api/rooms/${state.game.code}/override-stat`, {
        method: 'POST',
        body: {
          playerIdx: state.overrideTarget.playerIdx,
          slotId: state.overrideTarget.slotId,
          newValue: Number(val),
        },
      });
      closeOverride();
      applyServerState(res.state, true);
      showToast('İstatistik güncellendi!', 'success');
    } catch (e) {
      showToast(e.message, 'error');
    }
  };
}

async function init() {
  bindGlobalControls();
  try {
    state.meta = await api('/api/meta');
  } catch (e) {
    showToast('Sunucu meta verisi alınamadı.', 'error');
  }

  // Check ?room=XXXX (& optional direct seat ?token=...&idx=N or ?hotseat=1)
  const params = new URLSearchParams(location.search);
  const urlRoom = params.get('room');
  const urlToken = params.get('token');
  const urlIdx = params.get('idx');
  if (urlRoom && (urlToken || params.get('hotseat') === '1')) {
    try {
      state.token = urlToken || null;
      const res = await api(`/api/rooms/${urlRoom.toUpperCase()}`);
      state.roomCode = res.state.code;
      state.playerIdx = urlIdx !== null ? Number(urlIdx) : null;
      state.game = res.state;
      saveSession();
      connectSSE(state.roomCode);
      history.replaceState(null, '', '/');
    } catch (e) {
      showToast(e.message || 'Odaya bağlanılamadı.', 'error');
      state.landingTab = 'join_room';
    }
  } else if (urlRoom) {
    state.landingTab = 'join_room';
  } else {
    // Try restoring saved session
    try {
      const saved = JSON.parse(localStorage.getItem('kk3p_session') || 'null');
      if (saved && saved.roomCode) {
        state.token = saved.token;
        const res = await api(`/api/rooms/${saved.roomCode}`);
        state.roomCode = saved.roomCode;
        state.playerIdx = saved.playerIdx;
        state.game = res.state;
        connectSSE(saved.roomCode);
      }
    } catch {
      localStorage.removeItem('kk3p_session');
    }
  }

  render();
}

init();
