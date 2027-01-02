// Host-device-authoritative 4-player online networking over WSS relay (MQTT.js)
// The device that creates the room hosts the game engine; the other 3 devices communicate with it.
// Works 100% free on Vercel / GitHub Pages with zero backend server!
(function (global) {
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

  class RoomNetwork {
    constructor(callbacks) {
      this.cb = callbacks;
      this.client = null;
      this.clientId = 'p-' + generateId(10);
      this.isHost = false;
      this.roomCode = null;
      this.mySeat = -1;
      this.seats = [null, null, null, null]; // { name, clientId, prefPartnerClientId }
      this.lobbySettings = { lastTrickPoint: false, maxRounds: 24, numberOfShuffles: 3 };
      this.joinTimer = null;
      this.retryTimer = null;
      this.joined = false;
      this.wakeLock = null;

      window.addEventListener('beforeunload', () => {
        if (this.client && this.client.connected && this.roomCode) {
          if (this.isHost) {
            this.publish(this.topicAll(), { type: 'HOST_LEFT' });
          } else {
            this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
          }
        }
      });

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (this.isHost && this.roomCode) {
            this.requestWakeLock();
          } else if (this.joined && this.roomCode && this.client && this.client.connected) {
            this.publish(this.topicHost(), { type: 'SYNC', clientId: this.clientId });
          }
        }
      });
    }

    async requestWakeLock() {
      try {
        if ('wakeLock' in navigator && !this.wakeLock) {
          this.wakeLock = await navigator.wakeLock.request('screen');
          this.wakeLock.addEventListener('release', () => {
            this.wakeLock = null;
          });
        }
      } catch {}
    }

    releaseWakeLock() {
      if (this.wakeLock) {
        try { this.wakeLock.release(); } catch {}
        this.wakeLock = null;
      }
    }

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

    ensureMqttLoaded(onReady) {
      if (typeof mqtt !== 'undefined') {
        onReady();
        return;
      }
      const existing = document.getElementById('mqtt-sdk-script');
      if (existing) {
        existing.addEventListener('load', onReady, { once: true });
        return;
      }
      const s = document.createElement('script');
      s.id = 'mqtt-sdk-script';
      s.src = 'https://cdn.jsdelivr.net/npm/mqtt@5.18.1/dist/mqtt.min.js';
      s.onload = onReady;
      s.onerror = () => this.cb.onError('Could not load online network SDK. Check your internet.');
      document.head.appendChild(s);
    }

    preloadMqtt() {
      if (typeof mqtt !== 'undefined' || document.getElementById('mqtt-sdk-script')) return;
      const s = document.createElement('script');
      s.id = 'mqtt-sdk-script';
      s.async = true;
      s.src = 'https://cdn.jsdelivr.net/npm/mqtt@5.18.1/dist/mqtt.min.js';
      document.head.appendChild(s);
    }

    connectBroker(onConnected, attempt = 0) {
      if (typeof mqtt === 'undefined') {
        this.ensureMqttLoaded(() => this.connectBroker(onConnected, attempt));
        return;
      }
      const url = BROKERS[attempt % BROKERS.length];
      let settled = false;

      const will = this.roomCode
        ? this.isHost
          ? { topic: this.topicAll(), payload: JSON.stringify({ type: 'HOST_LEFT' }), qos: 0, retain: false }
          : { topic: this.topicHost(), payload: JSON.stringify({ type: 'LEAVE', clientId: this.clientId }), qos: 0, retain: false }
        : undefined;

      const client = mqtt.connect(url, {
        clientId: `card29_${this.clientId}_${Date.now().toString(36)}`,
        clean: true,
        keepalive: 15,
        connectTimeout: 4000,
        reconnectPeriod: 2000,
        will,
      });
      this.client = client;

      const failTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { client.end(true); } catch {}
          if (attempt + 1 < BROKERS.length) this.connectBroker(onConnected, attempt + 1);
          else this.cb.onError('Could not connect to relay server. Please try again.');
        }
      }, 4200);

      client.on('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(failTimer);
          onConnected(client);
        } else if (this.joined && !this.isHost && this.roomCode) {
          // Resubscribe & ask host device for latest state after brief network drop
          client.subscribe([this.topicClient(this.clientId), this.topicAll()], () => {
            this.publish(this.topicHost(), { type: 'SYNC', clientId: this.clientId });
          });
        } else if (this.isHost && this.roomCode) {
          client.subscribe(this.topicHost(), () => {
            this.publish(this.topicAll(), { type: 'HOST_BACK' });
          });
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

    createRoom(hostName) {
      this.destroy();
      this.isHost = true;
      this.roomCode = generateId(6);
      this.mySeat = 0;
      this.seats = [{ name: hostName, clientId: this.clientId, prefPartnerClientId: null }, null, null, null];
      this.lobbySettings = { lastTrickPoint: false, maxRounds: 24, numberOfShuffles: 3 };
      this.requestWakeLock();

      this.connectBroker((client) => {
        client.subscribe(this.topicHost(), (err) => {
          if (err) return this.cb.onError('Failed to open room channel.');
          this.cb.onRoomReady(this.roomCode, this.mySeat, this.getLobbyPayload(), true);
        });
        client.on('message', (_topic, buf) => {
          try { this.handleHostReceive(JSON.parse(buf.toString())); } catch {}
        });
      });
    }

    joinRoom(roomCode, playerName) {
      this.destroy();
      this.isHost = false;
      this.joined = false;
      this.roomCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (this.roomCode.length < 4) {
        this.cb.onError('Please enter a valid 6-character room code.');
        return;
      }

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
            if (msg.lobby) this.lobbySettings = msg.lobby.settings || this.lobbySettings;
            this.cb.onRoomReady(this.roomCode, this.mySeat, msg.lobby, false);
          } else if (msg.type === 'LOBBY_UPDATE') {
            if (this.joined && msg.lobby) {
              const updatedSeat = msg.lobby.seats.findIndex((s) => s && s.clientId === this.clientId);
              if (updatedSeat !== -1) this.mySeat = updatedSeat;
              this.lobbySettings = msg.lobby.settings || this.lobbySettings;
              this.cb.onLobbyUpdate(msg.lobby, this.mySeat);
            }
          } else if (msg.type === 'HOST_LEFT') {
            if (this.joined && this.cb.onHostLeft) this.cb.onHostLeft();
          } else if (msg.type === 'HOST_BACK') {
            if (this.joined && this.cb.onHostBack) this.cb.onHostBack();
          } else if (msg.type === 'STATE') {
            if (this.cb.onHostBack) this.cb.onHostBack();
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

    startOnlineMatch(onStartLocalEngine) {
      onStartLocalEngine();
    }

    handleHostReceive(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'JOIN') {
        const existing = this.findSeatByClientId(msg.clientId);
        if (existing !== -1) {
          this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: existing, lobby: this.getLobbyPayload() });
          if (this.cb.onHostSync) this.cb.onHostSync(existing);
          return;
        }
        const openSeat = this.seats.findIndex((s) => s === null);
        if (openSeat === -1) {
          this.publish(this.topicClient(msg.clientId), { type: 'ERROR', message: 'Room is full (4/4 players).' });
          return;
        }
        const newName = msg.name || `Player ${openSeat + 1}`;
        this.seats[openSeat] = { name: newName, clientId: msg.clientId, prefPartnerClientId: null };
        this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: openSeat, lobby: this.getLobbyPayload() });
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        if (this.cb.onSeatFilled) this.cb.onSeatFilled(openSeat, newName);
      } else if (msg.type === 'SYNC') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1 && this.cb.onHostSync) {
          this.cb.onHostSync(seat);
        }
      } else if (msg.type === 'PREF_PARTNER') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1 && this.seats[seat]) {
          const targetCid = msg.targetClientId || null;
          const validTarget = targetCid && targetCid !== msg.clientId && this.findSeatByClientId(targetCid) !== -1;
          const nextCid = validTarget && this.seats[seat].prefPartnerClientId !== targetCid ? targetCid : null;
          this.seats[seat].prefPartnerClientId = nextCid;
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        }
      } else if (msg.type === 'LEAVE') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat > 0) {
          const leftCid = this.seats[seat]?.clientId;
          const leftName = this.seats[seat]?.name || `Seat ${seat + 1}`;
          this.seats[seat] = null;
          for (const s of this.seats) {
            if (s && s.prefPartnerClientId === leftCid) s.prefPartnerClientId = null;
          }
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
          if (this.cb.onSeatVacated) {
            this.cb.onSeatVacated(seat, leftName);
          } else {
            this.cb.onToast(`${leftName} left the room.`);
          }
        }
      } else if (msg.type === 'ACTION') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1) this.cb.onHostAction(seat, msg.action);
      }
    }

    requestPartner(targetClientId) {
      if (this.isHost) {
        if (this.seats[0]) {
          const next = this.seats[0].prefPartnerClientId === targetClientId ? null : targetClientId;
          this.seats[0].prefPartnerClientId = next;
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        }
      } else {
        this.publish(this.topicHost(), { type: 'PREF_PARTNER', clientId: this.clientId, targetClientId });
      }
    }

    hostSetPartner(seatIdx) {
      if (!this.isHost || seatIdx === 0 || seatIdx === 2 || seatIdx < 1 || seatIdx > 3) return;
      const tmp = this.seats[2];
      this.seats[2] = this.seats[seatIdx];
      this.seats[seatIdx] = tmp;
      this.broadcastLobby();
      this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
    }

    hostUpdateSettings(partial) {
      if (!this.isHost) return;
      this.lobbySettings = { ...this.lobbySettings, ...partial };
      this.broadcastLobby();
      this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
    }

    findSeatByClientId(cid) {
      return this.seats.findIndex((s) => s && s.clientId === cid);
    }

    getSeatList() {
      return this.seats.map((s) => (s ? s.name : null));
    }

    getLobbyPayload() {
      return {
        seats: this.seats.map((s, idx) => {
          if (!s) return null;
          const prefSeat = s.prefPartnerClientId ? this.findSeatByClientId(s.prefPartnerClientId) : -1;
          return {
            name: s.name,
            clientId: s.clientId,
            isHost: idx === 0,
            prefPartnerClientId: prefSeat !== -1 ? s.prefPartnerClientId : null,
            prefPartnerName: prefSeat !== -1 ? this.seats[prefSeat].name : null,
          };
        }),
        settings: { ...this.lobbySettings },
      };
    }

    broadcastLobby() {
      this.publish(this.topicAll(), { type: 'LOBBY_UPDATE', lobby: this.getLobbyPayload() });
    }

    sendStateToSeat(seat, engine) {
      if (seat === 0) {
        this.cb.onState(engine.getStateForSeat(0));
      } else if (this.seats[seat]) {
        this.publish(this.topicClient(this.seats[seat].clientId), {
          type: 'STATE',
          state: engine.getStateForSeat(seat),
        });
      }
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

    sendAction(action) {
      if (this.isHost) {
        this.cb.onHostAction(0, action);
      } else {
        this.publish(this.topicHost(), { type: 'ACTION', clientId: this.clientId, action });
      }
    }

    destroy() {
      this.clearTimers();
      this.releaseWakeLock();
      if (this.client && this.client.connected && this.roomCode) {
        if (this.isHost) {
          this.publish(this.topicAll(), { type: 'HOST_LEFT' });
        } else {
          this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
        }
      }
      this.joined = false;
      if (this.client) {
        try { this.client.end(false); } catch {}
        this.client = null;
      }
    }
  }

  global.RoomNetwork = RoomNetwork;
})(window);
