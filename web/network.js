// Supports BOTH:
// 1) Authoritative Dedicated WebSocket Server (set DEDICATED_WS_URL after deploying server/ on Render or Koyeb)
// 2) Zero-backend MQTT-over-WSS fallback (active automatically when DEDICATED_WS_URL is empty)
(function (global) {
  // Set your deployed Render/Koyeb WebSocket URL here (leave empty to use MQTT fallback on Vercel)
  const DEDICATED_WS_URL = '';

  const BROKERS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
  ];
  const TOPIC_BASE = 'card29/v1/';

  function generateId(len) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function resolveWsUrl() {
    if (DEDICATED_WS_URL) return DEDICATED_WS_URL;
    // Automatically use dedicated WS when served locally from server/server.js
    if (location.hostname === 'localhost' || location.hostname === '127.0.0.1') {
      const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${location.host}`;
    }
    return '';
  }

  class RoomNetwork {
    constructor(callbacks) {
      this.cb = callbacks;
      this.wsUrl = resolveWsUrl();
      this.useDedicatedServer = !!this.wsUrl;

      // Dedicated WS state
      this.ws = null;
      this.reconnectToken = null;
      this.reconnecting = false;

      // Shared / MQTT fallback state
      this.client = null;
      this.clientId = 'p-' + generateId(10);
      this.isHost = false;
      this.roomCode = null;
      this.mySeat = -1;
      this.seats = [null, null, null, null];
      this.joinTimer = null;
      this.retryTimer = null;
      this.joined = false;

      window.addEventListener('beforeunload', () => {
        if (!this.useDedicatedServer && this.client && this.client.connected && !this.isHost && this.roomCode) {
          this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
        }
      });
    }

    // ==================== DEDICATED WEBSOCKET SERVER MODE ====================
    openDedicatedWs(onOpen) {
      this.destroy();
      this.ws = new WebSocket(this.wsUrl);
      let opened = false;

      this.joinTimer = setTimeout(() => {
        if (!opened) {
          this.destroy();
          this.cb.onError('Server is waking up or unreachable. Please try again in a few seconds.');
        }
      }, 15000);

      this.ws.onopen = () => {
        opened = true;
        this.clearTimers();
        onOpen(this.ws);
      };

      this.ws.onmessage = (ev) => {
        let msg;
        try {
          msg = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (msg.type === 'ROOM_READY') {
          this.roomCode = msg.code;
          this.mySeat = msg.seat;
          this.isHost = msg.isHost;
          this.reconnectToken = msg.token;
          this.seats = msg.seats.map((n) => (n ? { name: n } : null));
          this.joined = true;
          this.cb.onRoomReady(msg.code, msg.seat, msg.seats, msg.isHost);
        } else if (msg.type === 'LOBBY_UPDATE') {
          this.seats = msg.seats.map((n) => (n ? { name: n } : null));
          this.cb.onLobbyUpdate(msg.seats);
        } else if (msg.type === 'STATE') {
          this.cb.onState(msg.state);
        } else if (msg.type === 'TOAST') {
          this.cb.onToast(msg.message);
        } else if (msg.type === 'ERROR') {
          this.cb.onError(msg.message);
        }
      };

      this.ws.onerror = () => {
        this.clearTimers();
        if (!opened) {
          this.cb.onError('Could not connect to game server.');
        }
      };

      this.ws.onclose = () => {
        this.clearTimers();
        if (this.joined && this.roomCode && this.reconnectToken && !this.reconnecting) {
          // Auto-reconnect on mobile sleep / brief network drop
          this.reconnecting = true;
          this.cb.onToast('Connection lost — reconnecting...');
          setTimeout(() => {
            const code = this.roomCode;
            const token = this.reconnectToken;
            this.reconnecting = false;
            this.openDedicatedWs((ws) => {
              ws.send(JSON.stringify({ type: 'JOIN', code, token }));
            });
          }, 2000);
        }
      };
    }

    // ==================== PUBLIC API ====================
    createRoom(hostName) {
      if (this.useDedicatedServer) {
        this.openDedicatedWs((ws) => {
          ws.send(JSON.stringify({ type: 'CREATE', name: hostName }));
        });
        return;
      }
      this.createRoomMqtt(hostName);
    }

    joinRoom(roomCode, playerName) {
      const cleanCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (cleanCode.length < 4) {
        this.cb.onError('Please enter a valid 6-character room code.');
        return;
      }
      if (this.useDedicatedServer) {
        this.openDedicatedWs((ws) => {
          ws.send(JSON.stringify({ type: 'JOIN', code: cleanCode, name: playerName }));
        });
        return;
      }
      this.joinRoomMqtt(cleanCode, playerName);
    }

    startOnlineMatch(onStartLocalEngine) {
      if (this.useDedicatedServer) {
        if (this.ws && this.ws.readyState === 1) {
          this.ws.send(JSON.stringify({ type: 'START' }));
        }
        return;
      }
      onStartLocalEngine();
    }

    sendAction(action) {
      if (this.useDedicatedServer) {
        if (this.ws && this.ws.readyState === 1) {
          this.ws.send(JSON.stringify({ type: 'ACTION', action }));
        }
        return;
      }
      if (this.isHost) {
        this.cb.onHostAction(0, action);
      } else {
        this.publish(this.topicHost(), { type: 'ACTION', clientId: this.clientId, action });
      }
    }

    // ==================== MQTT FALLBACK MODE ====================
    topicHost() { return `${TOPIC_BASE}${this.roomCode}/host`; }
    topicAll() { return `${TOPIC_BASE}${this.roomCode}/all`; }
    topicClient(cid) { return `${TOPIC_BASE}${this.roomCode}/client/${cid}`; }

    clearTimers() {
      if (this.joinTimer) { clearTimeout(this.joinTimer); this.joinTimer = null; }
      if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    }

    publish(topic, payload) {
      if (!this.client || !this.client.connected) return;
      this.client.publish(topic, JSON.stringify(payload), { qos: 0 });
    }

    connectBroker(onConnected, attempt = 0) {
      if (typeof mqtt === 'undefined') {
        this.cb.onError('Network library failed to load. Refresh and check your internet.');
        return;
      }
      const url = BROKERS[attempt % BROKERS.length];
      let settled = false;
      const client = mqtt.connect(url, {
        clientId: `card29_${this.clientId}_${Date.now().toString(36)}`,
        clean: true,
        connectTimeout: 6000,
        reconnectPeriod: 2000,
      });
      this.client = client;

      const failTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { client.end(true); } catch {}
          if (attempt + 1 < BROKERS.length) this.connectBroker(onConnected, attempt + 1);
          else this.cb.onError('Could not connect to relay server. Please try again.');
        }
      }, 6500);

      client.on('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(failTimer);
          onConnected(client);
        }
      });

      client.on('error', () => {
        if (!settled && attempt + 1 < BROKERS.length) {
          settled = true;
          clearTimeout(failTimer);
          try { client.end(true); } catch {}
          this.connectBroker(onConnected, attempt + 1);
        }
      });
    }

    createRoomMqtt(hostName) {
      this.destroy();
      this.isHost = true;
      this.roomCode = generateId(6);
      this.mySeat = 0;
      this.seats = [{ name: hostName, clientId: this.clientId }, null, null, null];

      this.connectBroker((client) => {
        client.subscribe(this.topicHost(), (err) => {
          if (err) return this.cb.onError('Failed to open room channel.');
          this.cb.onRoomReady(this.roomCode, this.mySeat, this.getSeatList(), true);
        });
        client.on('message', (_topic, buf) => {
          try { this.handleHostReceive(JSON.parse(buf.toString())); } catch {}
        });
      });
    }

    joinRoomMqtt(cleanCode, playerName) {
      this.destroy();
      this.isHost = false;
      this.joined = false;
      this.roomCode = cleanCode;

      this.joinTimer = setTimeout(() => {
        if (!this.joined) {
          this.destroy();
          this.cb.onError(`Room "${this.roomCode}" did not respond. Check the code and make sure the host is open.`);
        }
      }, 10000);

      this.connectBroker((client) => {
        client.subscribe([this.topicClient(this.clientId), this.topicAll()], (err) => {
          if (err) {
            this.clearTimers();
            return this.cb.onError('Failed to subscribe to room channel.');
          }
          const sendJoin = () => {
            if (!this.joined) {
              this.publish(this.topicHost(), { type: 'JOIN', clientId: this.clientId, name: playerName });
            }
          };
          sendJoin();
          this.retryTimer = setTimeout(sendJoin, 2200);
        });

        client.on('message', (_topic, buf) => {
          let msg;
          try { msg = JSON.parse(buf.toString()); } catch { return; }
          if (msg.type === 'JOIN_OK') {
            this.joined = true;
            this.clearTimers();
            this.mySeat = msg.seat;
            this.cb.onRoomReady(this.roomCode, this.mySeat, msg.seats, false);
          } else if (msg.type === 'LOBBY_UPDATE') {
            if (this.joined) this.cb.onLobbyUpdate(msg.seats);
          } else if (msg.type === 'STATE') {
            this.cb.onState(msg.state);
          } else if (msg.type === 'TOAST') {
            this.cb.onToast(msg.message);
          } else if (msg.type === 'ERROR') {
            this.clearTimers();
            this.cb.onError(msg.message);
          }
        });
      });
    }

    handleHostReceive(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'JOIN') {
        const existing = this.findSeatByClientId(msg.clientId);
        if (existing !== -1) {
          this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: existing, seats: this.getSeatList() });
          return;
        }
        const openSeat = this.seats.findIndex((s) => s === null);
        if (openSeat === -1) {
          this.publish(this.topicClient(msg.clientId), { type: 'ERROR', message: 'Room is full (4/4 players).' });
          return;
        }
        this.seats[openSeat] = { name: msg.name || `Player ${openSeat + 1}`, clientId: msg.clientId };
        this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: openSeat, seats: this.getSeatList() });
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getSeatList());
      } else if (msg.type === 'LEAVE') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat > 0) {
          const leftName = this.seats[seat]?.name || `Seat ${seat + 1}`;
          this.seats[seat] = null;
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getSeatList());
          this.cb.onToast(`${leftName} left the room.`);
        }
      } else if (msg.type === 'ACTION') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1) this.cb.onHostAction(seat, msg.action);
      }
    }

    findSeatByClientId(cid) {
      return this.seats.findIndex((s) => s && s.clientId === cid);
    }

    getSeatList() {
      return this.seats.map((s) => (s ? s.name : null));
    }

    broadcastLobby() {
      this.publish(this.topicAll(), { type: 'LOBBY_UPDATE', seats: this.getSeatList() });
    }

    broadcastStates(engine) {
      this.cb.onState(engine.getStateForSeat(0));
      for (let seat = 1; seat < 4; seat++) {
        const s = this.seats[seat];
        if (s) this.publish(this.topicClient(s.clientId), { type: 'STATE', state: engine.getStateForSeat(seat) });
      }
    }

    broadcastToast(message) {
      this.cb.onToast(message);
      this.publish(this.topicAll(), { type: 'TOAST', message });
    }

    destroy() {
      this.clearTimers();
      this.joined = false;
      this.reconnectToken = null;
      if (this.ws) {
        try { this.ws.onclose = null; this.ws.close(); } catch {}
        this.ws = null;
      }
      if (this.client && this.client.connected && !this.isHost && this.roomCode) {
        this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
      }
      if (this.client) {
        try { this.client.end(true); } catch {}
        this.client = null;
      }
    }
  }

  global.RoomNetwork = RoomNetwork;
})(window);
