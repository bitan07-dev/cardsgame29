const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const Card29Engine = require('../web/engine.js');

const PORT = process.env.PORT || 3000;
const WEB_DIR = path.join(__dirname, '..', 'web');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

function genCode(len) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

// HTTP server: serves /health for Render/Koyeb and ../web for local testing
const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }
  const cleanUrl = (req.url || '/').split('?')[0];
  const filePath = path.join(WEB_DIR, cleanUrl === '/' ? 'index.html' : cleanUrl);
  if (!filePath.startsWith(WEB_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }
  const ext = path.extname(filePath);
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

const wss = new WebSocketServer({ server });

// rooms: roomCode -> { code, seats: [ { name, token, ws } | null ], engine, lastActivity }
const rooms = new Map();

function send(ws, payload) {
  if (ws && ws.readyState === 1) {
    ws.send(JSON.stringify(payload));
  }
}

function getSeatNames(room) {
  return room.seats.map((s) => (s ? s.name : null));
}

function broadcastLobby(room) {
  const seats = getSeatNames(room);
  for (const s of room.seats) {
    if (s && s.ws) send(s.ws, { type: 'LOBBY_UPDATE', seats });
  }
}

function broadcastStates(room) {
  if (!room.engine) return;
  room.seats.forEach((s, idx) => {
    if (s && s.ws) {
      send(s.ws, { type: 'STATE', state: room.engine.getStateForSeat(idx) });
    }
  });
}

function broadcastToast(room, message) {
  for (const s of room.seats) {
    if (s && s.ws) send(s.ws, { type: 'TOAST', message });
  }
}

function applyAction(room, seat, action) {
  const eng = room.engine;
  if (!eng || !action) return;
  switch (action.type) {
    case 'BID':
      eng.submitBid(seat, action.value);
      break;
    case 'SET_TRUMP':
      eng.submitTrump(seat, action.suite, action.reverse);
      break;
    case 'SINGLE_HAND':
      eng.submitSingleHand(seat, action.mode);
      break;
    case 'DOUBLE':
      eng.submitDouble(seat, action.accepted);
      break;
    case 'OPEN_TRUMP':
      eng.openTrump(seat);
      break;
    case 'PLAY_CARD':
      eng.playCard(seat, action.cardIndex);
      break;
    case 'CONTINUE':
      if (seat === 0) eng.continueAfterRound();
      break;
  }
}

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.roomCode = null;
  ws.seat = -1;

  ws.on('pong', () => {
    ws.isAlive = true;
  });

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(raw.toString());
    } catch {
      return;
    }

    if (msg.type === 'CREATE') {
      let code = genCode(6);
      while (rooms.has(code)) code = genCode(6);
      const token = genCode(12);
      const room = {
        code,
        seats: [{ name: (msg.name || 'Player 1').slice(0, 16), token, ws }, null, null, null],
        engine: null,
        lastActivity: Date.now(),
      };
      rooms.set(code, room);
      ws.roomCode = code;
      ws.seat = 0;
      send(ws, { type: 'ROOM_READY', code, seat: 0, token, seats: getSeatNames(room), isHost: true });
      return;
    }

    if (msg.type === 'JOIN') {
      const code = String(msg.code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      const room = rooms.get(code);
      if (!room) {
        send(ws, { type: 'ERROR', message: `Room "${code}" not found.` });
        return;
      }
      room.lastActivity = Date.now();

      // Reconnect existing seat by token if player dropped momentarily
      if (msg.token) {
        const reSeat = room.seats.findIndex((s) => s && s.token === msg.token);
        if (reSeat !== -1) {
          room.seats[reSeat].ws = ws;
          ws.roomCode = code;
          ws.seat = reSeat;
          send(ws, {
            type: 'ROOM_READY',
            code,
            seat: reSeat,
            token: msg.token,
            seats: getSeatNames(room),
            isHost: reSeat === 0,
          });
          if (room.engine) {
            send(ws, { type: 'STATE', state: room.engine.getStateForSeat(reSeat) });
          }
          broadcastToast(room, `${room.seats[reSeat].name} reconnected.`);
          return;
        }
      }

      if (room.engine) {
        send(ws, { type: 'ERROR', message: 'Match already in progress.' });
        return;
      }

      const openSeat = room.seats.findIndex((s) => s === null);
      if (openSeat === -1) {
        send(ws, { type: 'ERROR', message: 'Room is full (4/4 players).' });
        return;
      }

      const token = genCode(12);
      room.seats[openSeat] = { name: (msg.name || `Player ${openSeat + 1}`).slice(0, 16), token, ws };
      ws.roomCode = code;
      ws.seat = openSeat;
      send(ws, { type: 'ROOM_READY', code, seat: openSeat, token, seats: getSeatNames(room), isHost: false });
      broadcastLobby(room);
      return;
    }

    if (msg.type === 'START') {
      const room = rooms.get(ws.roomCode);
      if (!room || ws.seat !== 0) return;
      const names = getSeatNames(room);
      if (names.some((n) => !n)) return;
      room.lastActivity = Date.now();
      room.engine = new Card29Engine(
        names,
        () => broadcastStates(room),
        (text) => broadcastToast(room, text)
      );
      return;
    }

    if (msg.type === 'ACTION') {
      const room = rooms.get(ws.roomCode);
      if (!room || ws.seat < 0) return;
      room.lastActivity = Date.now();
      applyAction(room, ws.seat, msg.action);
    }
  });

  ws.on('close', () => {
    const room = rooms.get(ws.roomCode);
    if (!room || ws.seat < 0) return;
    const seatObj = room.seats[ws.seat];
    if (!seatObj || seatObj.ws !== ws) return;

    if (!room.engine) {
      // In lobby: free the seat (or close room if host left)
      const leftName = seatObj.name;
      if (ws.seat === 0) {
        for (const s of room.seats) {
          if (s && s.ws && s.ws !== ws) {
            send(s.ws, { type: 'ERROR', message: 'Host closed the room.' });
          }
        }
        rooms.delete(room.code);
      } else {
        room.seats[ws.seat] = null;
        broadcastLobby(room);
        broadcastToast(room, `${leftName} left the room.`);
      }
    } else {
      // Mid-match: keep seat reserved so player can reconnect!
      seatObj.ws = null;
      broadcastToast(room, `${seatObj.name} disconnected (waiting for reconnect)...`);
    }
  });
});

// Keep mobile WebSockets alive + prune idle rooms after 2 hours
setInterval(() => {
  wss.clients.forEach((ws) => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.lastActivity > 2 * 60 * 60 * 1000) {
      if (room.engine) room.engine.clearTimers();
      rooms.delete(code);
    }
  }
}, 25000);

server.listen(PORT, () => {
  console.log(`Card 29 authoritative server running on port ${PORT}`);
});
