// Host-device-authoritative 4-player online networking over WSS relay (MQTT.js)
// Supports automatic random Host Migration when the host leaves (room ends only when all 4 players leave).
(function (global) {
  const BROKERS = [
    { key: 'E', url: 'wss://broker.emqx.io:8084/mqtt' },
    { key: 'H', url: 'wss://broker.hivemq.com:8884/mqtt' },
    { key: 'M', url: 'wss://test.mosquitto.org:8081' },
  ];
  const TOPIC_BASE = 'card29/v1/';
  const HOST_PING_MS = 5000;
  const HOST_SILENCE_MS = 16000;
  const GUEST_PING_MS = 7000;
  const GUEST_SILENCE_MS = 24000;

  function generateId(len) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < len; i++) out += chars[Math.floor(Math.random() * chars.length)];
    return out;
  }

  function shuffleCopy(arr) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  class RoomNetwork {
    constructor(callbacks) {
      this.cb = callbacks;
      this.client = null;
      this.clientId = 'p-' + generateId(10);
      this.isHost = false;
      this.hostSeat = 0;
      this.roomCode = null;
      this.mySeat = -1;
      this.seats = [null, null, null, null]; // { name, clientId, prefPartnerClientId, lastSeen }
      this.vacatedSeatByClientId = {};
      this.fallbackHostOrder = []; // randomly shuffled non-host clientIds for failover
      this.lastEngineSnapshot = null;
      this.lobbySettings = { lastTrickPoint: false, maxRounds: 24, numberOfShuffles: 3 };
      this.joinTimer = null;
      this.retryTimer = null;
      this.heartbeatTimer = null;
      this.watchdogTimer = null;
      this.lastHostSeen = 0;
      this.migrating = false;
      this.joined = false;
      this.wakeLock = null;

      const sendExitSignal = () => {
        if (this.client && this.client.connected && this.roomCode) {
          if (this.isHost) {
            this.migrateHostOnLeave();
          } else {
            this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
          }
        }
      };
      window.addEventListener('beforeunload', sendExitSignal);
      window.addEventListener('pagehide', sendExitSignal);

      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
          if (this.isHost && this.roomCode) {
            this.requestWakeLock();
            this.publish(this.topicAll(), { type: 'HOST_PING' });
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
      if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
      if (this.watchdogTimer) { clearInterval(this.watchdogTimer); this.watchdogTimer = null; }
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
        if (existing.dataset.failed === '1') {
          existing.remove();
        } else {
          existing.addEventListener('load', onReady, { once: true });
          existing.addEventListener('error', () => {
            this.cb.onError('Could not load online network SDK. Check your internet.');
          }, { once: true });
          return;
        }
      }
      const s = document.createElement('script');
      s.id = 'mqtt-sdk-script';
      s.src = 'https://cdn.jsdelivr.net/npm/mqtt@5.18.1/dist/mqtt.min.js';
      s.onload = onReady;
      s.onerror = () => {
        s.dataset.failed = '1';
        this.cb.onError('Could not load online network SDK. Check your internet.');
      };
      document.head.appendChild(s);
    }

    preloadMqtt() {
      if (typeof mqtt !== 'undefined' || document.getElementById('mqtt-sdk-script')) return;
      const s = document.createElement('script');
      s.id = 'mqtt-sdk-script';
      s.async = true;
      s.src = 'https://cdn.jsdelivr.net/npm/mqtt@5.18.1/dist/mqtt.min.js';
      s.onerror = () => { s.dataset.failed = '1'; };
      document.head.appendChild(s);
    }

    refreshFallbackOrder() {
      const others = this.seats
        .filter((s, idx) => s && idx !== this.hostSeat)
        .map((s) => s.clientId);
      // Keep existing random order for current guests, insert any new guests randomly
      const kept = this.fallbackHostOrder.filter((cid) => others.includes(cid));
      const added = shuffleCopy(others.filter((cid) => !kept.includes(cid)));
      this.fallbackHostOrder = [...kept, ...added];
    }

    startHostHeartbeats() {
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      if (this.watchdogTimer) clearInterval(this.watchdogTimer);
      this.heartbeatTimer = setInterval(() => {
        if (this.isHost && this.roomCode && this.client && this.client.connected) {
          this.publish(this.topicAll(), { type: 'HOST_PING' });
        }
      }, HOST_PING_MS);
      this.watchdogTimer = setInterval(() => {
        if (!this.isHost || !this.roomCode) return;
        const now = Date.now();
        for (let seat = 0; seat < 4; seat++) {
          if (seat === this.hostSeat) continue;
          const s = this.seats[seat];
          if (s && s.lastSeen && now - s.lastSeen > GUEST_SILENCE_MS) {
            this.vacateSeat(seat);
          }
        }
      }, 4000);
    }

    startGuestHeartbeats() {
      if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
      if (this.watchdogTimer) clearInterval(this.watchdogTimer);
      this.lastHostSeen = Date.now();
      this.migrating = false;
      this.heartbeatTimer = setInterval(() => {
        if (!this.isHost && this.joined && this.roomCode && this.client && this.client.connected) {
          this.publish(this.topicHost(), { type: 'GUEST_PING', clientId: this.clientId });
        }
      }, GUEST_PING_MS);
      this.watchdogTimer = setInterval(() => {
        if (this.isHost || !this.joined || !this.roomCode || this.migrating) return;
        if (Date.now() - this.lastHostSeen > HOST_SILENCE_MS) {
          this.attemptSilentHostTakeover();
        }
      }, 3000);
    }

    markHostAlive() {
      this.lastHostSeen = Date.now();
      this.migrating = false;
    }

    // Called on host when leaving gracefully: picks a random connected guest to become the new host
    migrateHostOnLeave(onFlushed) {
      if (!this.isHost || !this.client || !this.client.connected || !this.roomCode) {
        if (onFlushed) onFlushed();
        return;
      }
      const candidates = [];
      for (let i = 0; i < 4; i++) {
        if (i !== this.hostSeat && this.seats[i]) candidates.push(i);
      }
      if (candidates.length === 0) {
        // Last player in the room is leaving — room ends naturally
        if (onFlushed) onFlushed();
        return;
      }
      const newHostSeat = candidates[Math.floor(Math.random() * candidates.length)];
      const newHostClientId = this.seats[newHostSeat].clientId;
      const oldHostSeat = this.hostSeat;
      const oldHostObj = this.seats[oldHostSeat];
      const oldHostName = oldHostObj ? oldHostObj.name : `Seat ${oldHostSeat + 1}`;
      const oldHostCid = oldHostObj ? oldHostObj.clientId : this.clientId;

      const nextSeats = this.seats.map((s) => (s ? { ...s } : null));
      nextSeats[oldHostSeat] = null;
      for (const s of nextSeats) {
        if (s && s.prefPartnerClientId === oldHostCid) s.prefPartnerClientId = null;
      }
      const nextVacated = { ...this.vacatedSeatByClientId, [oldHostCid]: oldHostSeat };
      const liveSnap = this.cb.getEngineSnapshot ? this.cb.getEngineSnapshot() : this.lastEngineSnapshot;

      const payload = JSON.stringify({
        type: 'HOST_MIGRATE',
        newHostSeat,
        newHostClientId,
        oldHostSeat,
        oldHostName,
        seats: nextSeats,
        vacatedSeatByClientId: nextVacated,
        lobbySettings: { ...this.lobbySettings },
        snapshot: liveSnap || this.lastEngineSnapshot,
      });
      let done = false;
      const finish = () => {
        if (!done) {
          done = true;
          if (onFlushed) onFlushed();
        }
      };
      this.client.publish(this.topicAll(), payload, { qos: 1 }, finish);
      if (onFlushed) setTimeout(finish, 600);
    }

    // Called on guests when the host disappears silently without sending HOST_MIGRATE
    attemptSilentHostTakeover() {
      if (this.isHost || !this.joined || !this.client || !this.client.connected) return;
      const ordered = this.fallbackHostOrder.filter((cid) =>
        this.seats.some((s, idx) => s && idx !== this.hostSeat && s.clientId === cid)
      );
      const nextCid = ordered[0] || this.seats.find((s, idx) => s && idx !== this.hostSeat)?.clientId;
      if (!nextCid) return;

      if (nextCid === this.clientId) {
        this.migrating = true;
        const oldHostSeat = this.hostSeat;
        const oldHostObj = this.seats[oldHostSeat];
        const oldHostName = oldHostObj ? oldHostObj.name : `Seat ${oldHostSeat + 1}`;
        const oldHostCid = oldHostObj ? oldHostObj.clientId : null;
        const newHostSeat = this.findSeatByClientId(this.clientId);
        if (newHostSeat === -1) return;

        const nextSeats = this.seats.map((s) => (s ? { ...s, lastSeen: Date.now() } : null));
        if (oldHostSeat >= 0) nextSeats[oldHostSeat] = null;
        if (oldHostCid) {
          for (const s of nextSeats) {
            if (s && s.prefPartnerClientId === oldHostCid) s.prefPartnerClientId = null;
          }
        }
        const nextVacated = { ...this.vacatedSeatByClientId };
        if (oldHostCid && oldHostSeat >= 0) nextVacated[oldHostCid] = oldHostSeat;

        const migrationMsg = {
          type: 'HOST_MIGRATE',
          newHostSeat,
          newHostClientId: this.clientId,
          oldHostSeat,
          oldHostName,
          seats: nextSeats,
          vacatedSeatByClientId: nextVacated,
          lobbySettings: { ...this.lobbySettings },
          snapshot: this.lastEngineSnapshot,
        };
        this.publish(this.topicAll(), migrationMsg);
        this.promoteToHost(migrationMsg);
      } else {
        // Wait one extra cycle in case the top candidate also disconnected; drop them from fallback list
        this.fallbackHostOrder = this.fallbackHostOrder.filter((cid) => cid !== nextCid);
        this.lastHostSeen = Date.now() - HOST_SILENCE_MS + 5000;
      }
    }

    promoteToHost(msg) {
      if (this.isHost) return;
      this.isHost = true;
      this.migrating = false;
      this.hostSeat = msg.newHostSeat;
      this.mySeat = msg.newHostSeat;
      this.seats = (msg.seats || this.seats).map((s) => (s ? { ...s, lastSeen: Date.now() } : null));
      this.vacatedSeatByClientId = { ...(msg.vacatedSeatByClientId || {}) };
      this.lobbySettings = { ...(msg.lobbySettings || this.lobbySettings) };
      this.lastEngineSnapshot = msg.snapshot || this.lastEngineSnapshot;
      this.refreshFallbackOrder();
      this.requestWakeLock();

      if (this.client && this.client.connected) {
        this.client.subscribe(this.topicHost(), () => {
          this.startHostHeartbeats();
          this.broadcastLobby();
          if (this.cb.onBecomeHost) this.cb.onBecomeHost(msg);
          this.publish(this.topicAll(), {
            type: 'HOST_READY',
            hostSeat: this.hostSeat,
            hostClientId: this.clientId,
          });
          setTimeout(() => {
            if (this.isHost && this.cb.onHostResyncAll) this.cb.onHostResyncAll();
          }, 700);
        });
      }
    }

    // Races all 3 brokers in parallel and picks whichever connects first
    raceBrokersForHost(onWinner) {
      if (typeof mqtt === 'undefined') {
        this.ensureMqttLoaded(() => this.raceBrokersForHost(onWinner));
        return;
      }
      let settled = false;
      let failedCount = 0;
      const clients = [];

      const failTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          clients.forEach((c) => { try { c.end(true); } catch {} });
          this.cb.onError('Could not connect to relay server. Please check your internet and try again.');
        }
      }, 9500);

      BROKERS.forEach((broker, idx) => {
        let client;
        try {
          client = mqtt.connect(broker.url, {
            clientId: `card29_${this.clientId}_${idx}_${Date.now().toString(36)}`,
            clean: true,
            keepalive: 30,
            connectTimeout: 8500,
            reconnectPeriod: 2500,
          });
        } catch {
          failedCount++;
          return;
        }
        clients.push(client);

        client.on('connect', () => {
          if (!settled) {
            settled = true;
            clearTimeout(failTimer);
            clients.forEach((c) => {
              if (c !== client) { try { c.end(true); } catch {} }
            });
            this.client = client;
            onWinner(client, broker);
          } else if (this.client === client && this.isHost && this.roomCode) {
            client.subscribe(this.topicHost(), () => {
              this.publish(this.topicAll(), { type: 'HOST_PING' });
            });
          }
        });

        client.on('error', () => {
          if (!settled) {
            try { client.end(true); } catch {}
            failedCount++;
            if (failedCount >= BROKERS.length) {
              settled = true;
              clearTimeout(failTimer);
              this.cb.onError('Could not connect to relay server. Please check your internet and try again.');
            }
          }
        });
      });
    }

    connectSpecificBroker(broker, onConnected) {
      if (typeof mqtt === 'undefined') {
        this.ensureMqttLoaded(() => this.connectSpecificBroker(broker, onConnected));
        return;
      }
      let settled = false;
      const client = mqtt.connect(broker.url, {
        clientId: `card29_${this.clientId}_${Date.now().toString(36)}`,
        clean: true,
        keepalive: 30,
        connectTimeout: 9000,
        reconnectPeriod: 2500,
      });
      this.client = client;

      const failTimer = setTimeout(() => {
        if (!settled) {
          settled = true;
          try { client.end(true); } catch {}
          this.cb.onError('Could not connect to relay server. Please check your internet and try again.');
        }
      }, 9500);

      client.on('connect', () => {
        if (!settled) {
          settled = true;
          clearTimeout(failTimer);
          onConnected(client);
        } else if (this.isHost && this.roomCode) {
          client.subscribe(this.topicHost(), () => {
            this.publish(this.topicAll(), { type: 'HOST_PING' });
          });
        } else if (this.joined && !this.isHost && this.roomCode) {
          client.subscribe([this.topicClient(this.clientId), this.topicAll()], () => {
            this.publish(this.topicHost(), { type: 'SYNC', clientId: this.clientId });
          });
        }
      });

      client.on('error', () => {
        if (!settled) {
          settled = true;
          clearTimeout(failTimer);
          try { client.end(true); } catch {}
          this.cb.onError('Could not connect to relay server. Please check your internet and try again.');
        }
      });
    }

    attachMessageListener(client) {
      client.on('message', (topic, buf) => {
        let msg;
        try { msg = JSON.parse(buf.toString()); } catch { return; }
        if (!msg || typeof msg !== 'object') return;

        if (this.isHost && topic === this.topicHost()) {
          this.handleHostReceive(msg);
          return;
        }
        this.handleGuestReceive(msg);
      });
    }

    createRoom(hostName) {
      this.destroy();
      this.isHost = true;
      this.hostSeat = 0;
      this.mySeat = 0;
      this.lastEngineSnapshot = null;
      const now = Date.now();
      this.seats = [{ name: hostName, clientId: this.clientId, prefPartnerClientId: null, lastSeen: now }, null, null, null];
      this.vacatedSeatByClientId = {};
      this.fallbackHostOrder = [];
      this.lobbySettings = { lastTrickPoint: false, maxRounds: 24, numberOfShuffles: 3 };
      this.requestWakeLock();

      this.raceBrokersForHost((client, broker) => {
        this.roomCode = broker.key + generateId(5);
        this.attachMessageListener(client);
        client.subscribe(this.topicHost(), (err) => {
          if (err) return this.cb.onError('Failed to open room channel.');
          this.startHostHeartbeats();
          this.cb.onRoomReady(this.roomCode, this.mySeat, this.getLobbyPayload(), true);
        });
      });
    }

    joinRoom(roomCode, playerName) {
      this.destroy();
      this.isHost = false;
      this.joined = false;
      this.lastEngineSnapshot = null;
      this.roomCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (this.roomCode.length < 4) {
        this.cb.onError('Please enter a valid 6-character room code.');
        return;
      }

      const broker = BROKERS.find((b) => b.key === this.roomCode[0]) || BROKERS[0];

      this.joinTimer = setTimeout(() => {
        if (!this.joined) {
          this.destroy();
          this.cb.onError(`Room "${this.roomCode}" did not respond. Check the code and make sure the room is open.`);
        }
      }, 12000);

      this.connectSpecificBroker(broker, (client) => {
        this.attachMessageListener(client);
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
      });
    }

    handleGuestReceive(msg) {
      if (this.isHost) return;
      if (msg.type === 'JOIN_OK') {
        this.joined = true;
        this.clearTimers();
        this.mySeat = msg.seat;
        if (msg.lobby) this.applyLobbySync(msg.lobby);
        this.startGuestHeartbeats();
        this.cb.onRoomReady(this.roomCode, this.mySeat, msg.lobby, false);
      } else if (msg.type === 'LOBBY_UPDATE') {
        this.markHostAlive();
        if (this.joined && msg.lobby) {
          this.applyLobbySync(msg.lobby);
          this.cb.onLobbyUpdate(msg.lobby, this.mySeat);
        }
      } else if (msg.type === 'ENGINE_SNAPSHOT') {
        this.markHostAlive();
        if (msg.snapshot) this.lastEngineSnapshot = msg.snapshot;
      } else if (msg.type === 'HOST_MIGRATE') {
        if (!this.joined) return;
        this.hostSeat = msg.newHostSeat;
        if (Array.isArray(msg.seats)) this.seats = msg.seats;
        if (msg.vacatedSeatByClientId) this.vacatedSeatByClientId = msg.vacatedSeatByClientId;
        if (msg.lobbySettings) this.lobbySettings = msg.lobbySettings;
        if (msg.snapshot) this.lastEngineSnapshot = msg.snapshot;
        if (msg.newHostClientId === this.clientId) {
          this.promoteToHost(msg);
        } else {
          this.markHostAlive();
          this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        }
      } else if (msg.type === 'HOST_READY') {
        if (typeof msg.hostSeat === 'number') this.hostSeat = msg.hostSeat;
        this.markHostAlive();
        if (this.joined && this.roomCode) {
          this.publish(this.topicHost(), { type: 'SYNC', clientId: this.clientId });
        }
      } else if (msg.type === 'HOST_PING') {
        this.markHostAlive();
      } else if (msg.type === 'STATE') {
        this.markHostAlive();
        this.cb.onState(msg.state);
      } else if (msg.type === 'TOAST') {
        this.markHostAlive();
        this.cb.onToast(msg.message);
      } else if (msg.type === 'ERROR') {
        this.clearTimers();
        this.cb.onError(msg.message);
      }
    }

    applyLobbySync(lobby) {
      if (typeof lobby.hostSeat === 'number') this.hostSeat = lobby.hostSeat;
      if (Array.isArray(lobby.seats)) {
        this.seats = lobby.seats.map((s) =>
          s ? { name: s.name, clientId: s.clientId, prefPartnerClientId: s.prefPartnerClientId || null, lastSeen: Date.now() } : null
        );
        const updatedSeat = this.seats.findIndex((s) => s && s.clientId === this.clientId);
        if (updatedSeat !== -1) this.mySeat = updatedSeat;
      }
      if (Array.isArray(lobby.fallbackHostOrder)) {
        this.fallbackHostOrder = [...lobby.fallbackHostOrder];
      }
      if (lobby.settings) this.lobbySettings = { ...lobby.settings };
    }

    startOnlineMatch(onStartLocalEngine) {
      onStartLocalEngine();
    }

    vacateSeat(seat) {
      if (seat < 0 || seat >= 4 || seat === this.hostSeat || !this.seats[seat]) return;
      const leftCid = this.seats[seat].clientId;
      const leftName = this.seats[seat].name || `Seat ${seat + 1}`;
      this.vacatedSeatByClientId[leftCid] = seat;
      this.seats[seat] = null;
      for (const s of this.seats) {
        if (s && s.prefPartnerClientId === leftCid) s.prefPartnerClientId = null;
      }
      this.refreshFallbackOrder();
      this.broadcastLobby();
      this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
      if (this.cb.onSeatVacated) {
        this.cb.onSeatVacated(seat, leftName);
      } else {
        this.cb.onToast(`${leftName} left the room.`);
      }
    }

    handleHostReceive(msg) {
      if (!msg || typeof msg !== 'object') return;
      const now = Date.now();
      if (msg.clientId) {
        const sIdx = this.findSeatByClientId(msg.clientId);
        if (sIdx !== -1 && sIdx !== this.hostSeat && this.seats[sIdx]) this.seats[sIdx].lastSeen = now;
      }

      if (msg.type === 'GUEST_PING') {
        return;
      } else if (msg.type === 'JOIN') {
        const existing = this.findSeatByClientId(msg.clientId);
        if (existing !== -1) {
          this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: existing, lobby: this.getLobbyPayload() });
          if (this.cb.onHostSync) this.cb.onHostSync(existing);
          return;
        }
        const prevSeat = Object.prototype.hasOwnProperty.call(this.vacatedSeatByClientId, msg.clientId)
          ? this.vacatedSeatByClientId[msg.clientId]
          : -1;
        let openSeat = prevSeat >= 0 && this.seats[prevSeat] === null ? prevSeat : this.seats.findIndex((s) => s === null);
        if (openSeat === -1) {
          const errMsg = prevSeat !== -1
            ? 'Lobby is locked (4/4). Another player took your seat — wait until someone leaves.'
            : 'Lobby is locked (4/4 players). Wait until someone leaves.';
          this.publish(this.topicClient(msg.clientId), { type: 'ERROR', message: errMsg });
          return;
        }
        const isReturning = prevSeat === openSeat;
        for (const cid of Object.keys(this.vacatedSeatByClientId)) {
          if (this.vacatedSeatByClientId[cid] === openSeat) delete this.vacatedSeatByClientId[cid];
        }
        const newName = msg.name || `Player ${openSeat + 1}`;
        this.seats[openSeat] = { name: newName, clientId: msg.clientId, prefPartnerClientId: null, lastSeen: now };
        this.refreshFallbackOrder();
        this.publish(this.topicClient(msg.clientId), { type: 'JOIN_OK', seat: openSeat, lobby: this.getLobbyPayload() });
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        if (this.cb.onSeatFilled) this.cb.onSeatFilled(openSeat, newName, isReturning);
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
        if (seat !== -1 && seat !== this.hostSeat) this.vacateSeat(seat);
      } else if (msg.type === 'ACTION') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1) this.cb.onHostAction(seat, msg.action);
      }
    }

    requestPartner(targetClientId) {
      if (this.isHost) {
        const hostObj = this.seats[this.hostSeat];
        if (hostObj) {
          const next = hostObj.prefPartnerClientId === targetClientId ? null : targetClientId;
          hostObj.prefPartnerClientId = next;
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
        }
      } else {
        this.publish(this.topicHost(), { type: 'PREF_PARTNER', clientId: this.clientId, targetClientId });
      }
    }

    hostSetPartner(seatIdx) {
      const partnerSeat = (this.hostSeat + 2) % 4;
      if (!this.isHost || seatIdx === this.hostSeat || seatIdx === partnerSeat || seatIdx < 0 || seatIdx > 3) return;
      const tmp = this.seats[partnerSeat];
      this.seats[partnerSeat] = this.seats[seatIdx];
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
        hostSeat: this.hostSeat,
        fallbackHostOrder: [...this.fallbackHostOrder],
        seats: this.seats.map((s, idx) => {
          if (!s) return null;
          const prefSeat = s.prefPartnerClientId ? this.findSeatByClientId(s.prefPartnerClientId) : -1;
          return {
            name: s.name,
            clientId: s.clientId,
            isHost: idx === this.hostSeat,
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

    sendLobbyToSeat(seat) {
      if (seat === this.hostSeat) {
        this.cb.onLobbyUpdate(this.getLobbyPayload(), this.mySeat);
      } else if (this.seats[seat]) {
        this.publish(this.topicClient(this.seats[seat].clientId), {
          type: 'LOBBY_UPDATE',
          lobby: this.getLobbyPayload(),
        });
      }
    }

    sendStateToSeat(seat, engine) {
      if (seat === this.hostSeat) {
        this.cb.onState(engine.getStateForSeat(seat));
      } else if (this.seats[seat]) {
        this.publish(this.topicClient(this.seats[seat].clientId), {
          type: 'STATE',
          state: engine.getStateForSeat(seat),
        });
        if (engine.serialize) {
          this.publish(this.topicClient(this.seats[seat].clientId), {
            type: 'ENGINE_SNAPSHOT',
            snapshot: engine.serialize(),
          });
        }
      }
    }

    broadcastStates(engine) {
      if (engine.serialize) {
        this.lastEngineSnapshot = engine.serialize();
        this.publish(this.topicAll(), { type: 'ENGINE_SNAPSHOT', snapshot: this.lastEngineSnapshot });
      }
      for (let seat = 0; seat < 4; seat++) {
        if (seat === this.hostSeat) {
          this.cb.onState(engine.getStateForSeat(seat));
        } else {
          const s = this.seats[seat];
          if (s) this.publish(this.topicClient(s.clientId), { type: 'STATE', state: engine.getStateForSeat(seat) });
        }
      }
    }

    broadcastToast(message) {
      this.cb.onToast(message);
      this.publish(this.topicAll(), { type: 'TOAST', message });
    }

    sendAction(action) {
      if (this.isHost) {
        this.cb.onHostAction(this.hostSeat, action);
      } else {
        this.publish(this.topicHost(), { type: 'ACTION', clientId: this.clientId, action });
      }
    }

    destroy() {
      this.clearTimers();
      this.releaseWakeLock();
      const closingClient = this.client;
      const wasConnected = !!(closingClient && closingClient.connected && this.roomCode);
      const wasHost = this.isHost;
      const hostTopic = this.roomCode ? this.topicHost() : null;
      const leavePayload = JSON.stringify({ type: 'LEAVE', clientId: this.clientId });

      const closeSocket = () => {
        if (closingClient) {
          try { closingClient.end(false); } catch {}
        }
      };

      if (wasConnected && wasHost) {
        this.migrateHostOnLeave(closeSocket);
      } else if (wasConnected && hostTopic) {
        let done = false;
        const finish = () => {
          if (!done) { done = true; closeSocket(); }
        };
        closingClient.publish(hostTopic, leavePayload, { qos: 1 }, finish);
        setTimeout(finish, 500);
      } else {
        closeSocket();
      }

      this.client = null;
      this.joined = false;
      this.isHost = false;
      this.migrating = false;
      this.lastEngineSnapshot = null;
    }
  }

  global.RoomNetwork = RoomNetwork;
})(window);
