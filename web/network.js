// Reliable serverless 4-player online networking via MQTT over WebSockets (WSS)
// Works across mobile 4G/5G, Wi-Fi, and desktop with zero NAT/WebRTC issues!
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
      this.seats = [null, null, null, null]; // { name, clientId }
      this.joinTimer = null;
      this.retryTimer = null;
      this.joined = false;
      this.brokerIndex = 0;

      window.addEventListener('beforeunload', () => {
        if (this.client && this.client.connected && !this.isHost && this.roomCode) {
          this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
        }
      });
    }

    topicHost() {
      return `${TOPIC_BASE}${this.roomCode}/host`;
    }

    topicAll() {
      return `${TOPIC_BASE}${this.roomCode}/all`;
    }

    topicClient(cid) {
      return `${TOPIC_BASE}${this.roomCode}/client/${cid}`;
    }

    clearTimers() {
      if (this.joinTimer) {
        clearTimeout(this.joinTimer);
        this.joinTimer = null;
      }
      if (this.retryTimer) {
        clearTimeout(this.retryTimer);
        this.retryTimer = null;
      }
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
          if (attempt + 1 < BROKERS.length) {
            this.connectBroker(onConnected, attempt + 1);
          } else {
            this.cb.onError('Could not connect to relay server. Please try again.');
          }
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

    createRoom(hostName) {
      this.destroy();
      this.isHost = true;
      this.roomCode = generateId(6);
      this.mySeat = 0;
      this.seats = [{ name: hostName, clientId: this.clientId }, null, null, null];

      this.connectBroker((client) => {
        client.subscribe(this.topicHost(), (err) => {
          if (err) {
            this.cb.onError('Failed to open room channel.');
            return;
          }
          this.cb.onRoomReady(this.roomCode, this.mySeat, this.getSeatList(), true);
        });

        client.on('message', (_topic, buf) => {
          let msg;
          try {
            msg = JSON.parse(buf.toString());
          } catch {
            return;
          }
          this.handleHostReceive(msg);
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
        const topics = [this.topicClient(this.clientId), this.topicAll()];
        client.subscribe(topics, (err) => {
          if (err) {
            this.clearTimers();
            this.cb.onError('Failed to subscribe to room channel.');
            return;
          }
          const sendJoin = () => {
            if (!this.joined) {
              this.publish(this.topicHost(), {
                type: 'JOIN',
                clientId: this.clientId,
                name: playerName,
              });
            }
          };
          sendJoin();
          this.retryTimer = setTimeout(sendJoin, 2200);
        });

        client.on('message', (_topic, buf) => {
          let msg;
          try {
            msg = JSON.parse(buf.toString());
          } catch {
            return;
          }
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
          this.publish(this.topicClient(msg.clientId), {
            type: 'JOIN_OK',
            seat: existing,
            seats: this.getSeatList(),
          });
          return;
        }
        const openSeat = this.seats.findIndex((s) => s === null);
        if (openSeat === -1) {
          this.publish(this.topicClient(msg.clientId), {
            type: 'ERROR',
            message: 'Room is full (4/4 players).',
          });
          return;
        }
        this.seats[openSeat] = { name: msg.name || `Player ${openSeat + 1}`, clientId: msg.clientId };
        this.publish(this.topicClient(msg.clientId), {
          type: 'JOIN_OK',
          seat: openSeat,
          seats: this.getSeatList(),
        });
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getSeatList());
        return;
      }

      if (msg.type === 'LEAVE') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat > 0) {
          const leftName = this.seats[seat]?.name || `Seat ${seat + 1}`;
          this.seats[seat] = null;
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getSeatList());
          this.cb.onToast(`${leftName} left the room.`);
        }
        return;
      }

      if (msg.type === 'ACTION') {
        const seat = this.findSeatByClientId(msg.clientId);
        if (seat !== -1) {
          this.cb.onHostAction(seat, msg.action);
        }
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
        if (s) {
          this.publish(this.topicClient(s.clientId), {
            type: 'STATE',
            state: engine.getStateForSeat(seat),
          });
        }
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
      if (this.client && this.client.connected && !this.isHost && this.roomCode) {
        this.publish(this.topicHost(), { type: 'LEAVE', clientId: this.clientId });
      }
      this.joined = false;
      if (this.client) {
        try { this.client.end(true); } catch {}
        this.client = null;
      }
    }
  }

  global.RoomNetwork = RoomNetwork;
})(window);
