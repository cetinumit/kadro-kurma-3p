// Zero-dependency Node.js HTTP + SSE Server for Kadro Kurma 3P
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { URL } = require('url');

const { FORMATIONS, getActiveScenarios, COMP_DATA, CLUB_CONSTRAINTS, ERA_RULES } = require('./lib/scenarios');
const { searchClubs, searchPlayers, diagTransfermarkt, getTmDbMeta } = require('./lib/transfermarkt');
const engine = require('./lib/gameEngine');

const PORT = Number(process.env.PORT || 3456);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function getLanIps() {
  const ifaces = os.networkInterfaces();
  const ips = [];
  for (const list of Object.values(ifaces)) {
    for (const item of list || []) {
      if (item.family === 'IPv4' && !item.internal) ips.push(item.address);
    }
  }
  return ips;
}

function sendJson(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', chunk => {
      raw += chunk;
      if (raw.length > 1_000_000) {
        reject(new Error('İstek boyutu çok büyük'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Geçersiz JSON gövdesi'));
      }
    });
    req.on('error', reject);
  });
}

function resolveActorIdx(room, body, tokenHeader) {
  if (room.mode === 'hotseat') {
    if (body && typeof body.playerIdx === 'number') return body.playerIdx;
    return null;
  }
  const tok = tokenHeader || (body && body.token) || '';
  const p = room.players.find(pl => pl.token === tok);
  if (!p) throw new Error('Yetkisiz oyuncu oturumu! Lütfen odaya tekrar katılın.');
  return p.idx;
}

const server = http.createServer(async (req, res) => {
  try {
    const parsedUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    const pathname = parsedUrl.pathname;

    // API routes
    if (pathname === '/api/meta' && req.method === 'GET') {
      const activeScenarios = getActiveScenarios();
      return sendJson(res, 200, {
        formations: FORMATIONS.map(f => ({ id: f.id, name: f.name, desc: f.desc })),
        scenarios: activeScenarios.map(s => ({ id: s.id, pack: s.pack, title: s.title, episodeRef: s.episodeRef, era: s.era })),
        constraints: Object.values(CLUB_CONSTRAINTS).map(c => ({ id: c.id, title: c.title, badge: c.badge })),
        eras: Object.values(ERA_RULES).map(e => ({ id: e.id, label: e.label, short: e.short })),
        competitions: {
          ucl_2025: COMP_DATA.CL_2025,
          uel_2025: COMP_DATA.EL_2025,
          tr1_2025: COMP_DATA.TR1_2025,
        },
        lanUrls: getLanIps().map(ip => `http://${ip}:${PORT}`),
        port: PORT,
        tmDb: getTmDbMeta(),
      });
    }

    if (pathname === '/api/diag' && req.method === 'GET') {
      return sendJson(res, 200, await diagTransfermarkt());
    }

    if (pathname === '/api/search/clubs' && req.method === 'GET') {
      const q = parsedUrl.searchParams.get('q') || '';
      const results = await searchClubs(q);
      return sendJson(res, 200, { results });
    }

    if (pathname === '/api/search/players' && req.method === 'GET') {
      const q = parsedUrl.searchParams.get('q') || '';
      const results = await searchPlayers(q);
      return sendJson(res, 200, { results });
    }

    if (pathname === '/api/rooms' && req.method === 'POST') {
      const body = await readBody(req);
      const room = engine.createRoom(body);
      const viewerIdx = room.mode === 'multiplayer' ? 0 : null;
      return sendJson(res, 200, {
        code: room.code,
        playerIdx: viewerIdx,
        token: room.mode === 'multiplayer' ? room.players[0].token : null,
        state: engine.serializeForViewer(room, viewerIdx),
      });
    }

    // Room-scoped endpoints: /api/rooms/:code[/action]
    const roomMatch = pathname.match(/^\/api\/rooms\/([A-Za-z0-9]+)(?:\/([a-z-]+))?$/);
    if (roomMatch) {
      const code = roomMatch[1].toUpperCase();
      const action = roomMatch[2] || '';
      const room = engine.getRoom(code);
      if (!room) return sendJson(res, 404, { error: `"${code}" kodlu oda bulunamadı.` });

      const tokenHeader = req.headers['x-player-token'] || parsedUrl.searchParams.get('token') || '';
      const viewerPlayer = room.mode === 'multiplayer'
        ? room.players.find(p => p.token === tokenHeader)
        : null;
      const viewerIdx = viewerPlayer ? viewerPlayer.idx : null;

      if (!action && req.method === 'GET') {
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'events' && req.method === 'GET') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        const sub = { res, viewerIdx };
        room.subscribers.add(sub);
        res.write(`data: ${JSON.stringify(engine.serializeForViewer(room, viewerIdx))}\n\n`);
        const hb = setInterval(() => {
          try { res.write(': ping\n\n'); } catch { clearInterval(hb); }
        }, 20000);
        req.on('close', () => {
          clearInterval(hb);
          room.subscribers.delete(sub);
        });
        return;
      }

      if (req.method !== 'POST') return sendJson(res, 405, { error: 'Yöntem desteklenmiyor.' });
      const body = await readBody(req);

      if (action === 'join') {
        const joined = engine.joinRoom(room, body);
        return sendJson(res, 200, {
          playerIdx: joined.idx,
          token: joined.token,
          state: engine.serializeForViewer(room, joined.idx),
        });
      }

      if (action === 'start') {
        if (room.mode === 'multiplayer') {
          if (body.playerNames) {
            body.playerNames.forEach((n, i) => {
              if (n && n.trim()) room.players[i].name = n.trim();
            });
          }
        }
        engine.startMatch(room, body.options || null);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'pick-club') {
        const actorIdx = resolveActorIdx(room, body, tokenHeader);
        const idx = actorIdx !== null ? actorIdx : room.clubDraftQueue[room.clubDraftIndex];
        engine.pickClub(room, idx, body.club);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'proceed-setup') {
        engine.proceedFromRevealSetup(room);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'erase-club') {
        const actorIdx = resolveActorIdx(room, body, tokenHeader);
        const idx = actorIdx !== null ? actorIdx : room.eraseQueue[room.eraseIndex];
        engine.eraseOpponentClub(room, idx, Number(body.targetIdx), body.clubId);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'pick-player') {
        const actorIdx = resolveActorIdx(room, body, tokenHeader);
        const idx = actorIdx !== null ? actorIdx : room.squadDraftQueue[room.squadDraftIndex];
        const result = await engine.attemptPlayerPick(room, idx, body);
        return sendJson(res, 200, {
          ...result,
          state: engine.serializeForViewer(room, viewerIdx),
        });
      }

      if (action === 'vote-consensus') {
        const actorIdx = resolveActorIdx(room, body, tokenHeader);
        const idx = actorIdx !== null ? actorIdx : Number(body.voterIdx);
        const result = engine.voteConsensus(room, idx, body.decision);
        return sendJson(res, 200, {
          ...result,
          state: engine.serializeForViewer(room, viewerIdx),
        });
      }

      if (action === 'undo') {
        engine.undoLastMove(room);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'pick-captain') {
        const actorIdx = resolveActorIdx(room, body, tokenHeader);
        const idx = actorIdx !== null ? actorIdx : Number(body.playerIdx);
        engine.pickCaptain(room, idx, body.slotId);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'reveal') {
        engine.advanceReveal(room, Boolean(body.revealAll));
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'override-stat') {
        engine.overrideStat(room, Number(body.playerIdx), body.slotId, body.newValue);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      if (action === 'rematch') {
        engine.startMatch(room, body.options || null);
        return sendJson(res, 200, { state: engine.serializeForViewer(room, viewerIdx) });
      }

      return sendJson(res, 404, { error: 'Bilinmeyen işlem.' });
    }

    // Static files
    const safePath = pathname === '/' ? '/index.html' : pathname;
    const fullPath = path.join(PUBLIC_DIR, path.normalize(safePath));
    if (!fullPath.startsWith(PUBLIC_DIR) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      const idxHtml = path.join(PUBLIC_DIR, 'index.html');
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(idxHtml).pipe(res);
    }

    const ext = path.extname(fullPath);
    res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
    fs.createReadStream(fullPath).pipe(res);
  } catch (err) {
    sendJson(res, 400, { error: err.message || 'Beklenmeyen bir hata oluştu.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n⚽ KADRO KURMA 3P (Adminsiz) çalışıyor!`);
  console.log(`   Yerel:  http://localhost:${PORT}`);
  const lans = getLanIps();
  for (const ip of lans) {
    console.log(`   Ağ/Wi-Fi: http://${ip}:${PORT}`);
  }
  console.log('');
});
