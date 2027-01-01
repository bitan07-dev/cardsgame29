// Free serverless 4-player online networking via PeerJS (WebRTC P2P)
// Works on GitHub Pages, Vercel, or Netlify with zero backend server!
(function (global) {
  const ROOM_PREFIX = 'card29-room-';
  const PEER_CONFIG = {
    debug: 1,
    config: {
      iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
      ],
    },
  };

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  class RoomNetwork {
    constructor(callbacks) {
      this.cb = callbacks;
      this.peer = null;
      this.isHost = false;
      this.roomCode = null;
      this.mySeat = -1;
      this.connections = new Map(); // seat -> DataConnection (host only)
      this.hostConn = null; // guest only
      this.seats = [null, null, null, null]; // { name, peerId }
      this.joinTimer = null;
      this.joined = false;
    }

    clearJoinTimer() {
      if (this.joinTimer) {
        clearTimeout(this.joinTimer);
        this.joinTimer = null;
      }
    }

    createRoom(hostName) {
      if (typeof Peer === 'undefined') {
        this.cb.onError('PeerJS library failed to load. Check your internet connection.');
        return;
      }
      this.destroy();
      this.isHost = true;
      this.roomCode = generateRoomCode();
      this.mySeat = 0;
      this.seats = [{ name: hostName, peerId: 'HOST' }, null, null, null];

      this.peer = new Peer(ROOM_PREFIX + this.roomCode, PEER_CONFIG);

      this.peer.on('open', () => {
        this.cb.onRoomReady(this.roomCode, this.mySeat, this.getSeatList(), true);
      });

      this.peer.on('connection', (conn) => {
        const registerGuest = (guestName) => {
          if (this.findSeatByConn(conn) !== -1) return;
          const openSeat = this.seats.findIndex((s) => s === null);
          if (openSeat === -1) {
            if (conn.open) conn.send({ type: 'ERROR', message: 'Room is full (4/4 players).' });
            setTimeout(() => conn.close(), 250);
            return;
          }
          this.seats[openSeat] = { name: guestName || `Player ${openSeat + 1}`, peerId: conn.peer };
          this.connections.set(openSeat, conn);
          conn.send({ type: 'JOIN_OK', seat: openSeat, seats: this.getSeatList() });
          this.broadcastLobby();
          this.cb.onLobbyUpdate(this.getSeatList());
        };

        conn.on('open', () => {
          if (conn.metadata && conn.metadata.name) {
            registerGuest(conn.metadata.name);
          }
        });

        conn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'JOIN') {
            if (conn.open) {
              registerGuest(msg.name);
            } else {
              conn.once('open', () => registerGuest(msg.name));
            }
          } else if (msg.type === 'ACTION') {
            const seat = this.findSeatByConn(conn);
            if (seat !== -1) {
              this.cb.onHostAction(seat, msg.action);
            }
          }
        });

        conn.on('close', () => this.handleGuestDisconnect(conn));
        conn.on('error', () => this.handleGuestDisconnect(conn));
      });

      this.peer.on('error', (err) => {
        if (err.type === 'unavailable-id') {
          this.createRoom(hostName);
          return;
        }
        this.cb.onError('Network error: ' + (err.message || err.type));
      });
    }

    joinRoom(roomCode, playerName) {
      if (typeof Peer === 'undefined') {
        this.cb.onError('PeerJS library failed to load. Check your internet connection.');
        return;
      }
      this.destroy();
      this.isHost = false;
      this.joined = false;
      this.roomCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
      if (this.roomCode.length < 4) {
        this.cb.onError('Please enter a valid 6-character room code.');
        return;
      }

      this.peer = new Peer(PEER_CONFIG);

      this.joinTimer = setTimeout(() => {
        if (!this.joined) {
          this.destroy();
          this.cb.onError('Timed out connecting to room. Check the code and make sure the host is still open.');
        }
      }, 12000);

      this.peer.on('open', () => {
        const conn = this.peer.connect(ROOM_PREFIX + this.roomCode, {
          reliable: true,
          serialization: 'json',
          metadata: { name: playerName },
        });
        this.hostConn = conn;

        conn.on('open', () => {
          conn.send({ type: 'JOIN', name: playerName });
        });

        conn.on('data', (msg) => {
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'JOIN_OK') {
            this.joined = true;
            this.clearJoinTimer();
            this.mySeat = msg.seat;
            this.cb.onRoomReady(this.roomCode, this.mySeat, msg.seats, false);
          } else if (msg.type === 'LOBBY_UPDATE') {
            this.cb.onLobbyUpdate(msg.seats);
          } else if (msg.type === 'STATE') {
            this.cb.onState(msg.state);
          } else if (msg.type === 'TOAST') {
            this.cb.onToast(msg.message);
          } else if (msg.type === 'ERROR') {
            this.clearJoinTimer();
            this.cb.onError(msg.message);
          }
        });

        conn.on('error', (err) => {
          this.clearJoinTimer();
          this.cb.onError('Connection failed: ' + (err.message || err.type));
        });

        conn.on('close', () => {
          this.clearJoinTimer();
          if (this.joined) {
            this.cb.onError('Disconnected from room host.');
          }
        });
      });

      this.peer.on('error', (err) => {
        this.clearJoinTimer();
        if (err.type === 'peer-unavailable') {
          this.cb.onError(`Room "${this.roomCode}" not found. Double-check the code.`);
        } else {
          this.cb.onError('Could not join room: ' + (err.message || err.type));
        }
      });
    }

    handleGuestDisconnect(conn) {
      const seat = this.findSeatByConn(conn);
      if (seat !== -1) {
        this.connections.delete(seat);
        this.seats[seat] = null;
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getSeatList());
        this.cb.onToast(`Player in Seat ${seat + 1} disconnected.`);
      }
    }

    findSeatByConn(conn) {
      for (const [seat, c] of this.connections.entries()) {
        if (c === conn) return seat;
      }
      return -1;
    }

    getSeatList() {
      return this.seats.map((s) => (s ? s.name : null));
    }

    broadcastLobby() {
      const seats = this.getSeatList();
      for (const conn of this.connections.values()) {
        if (conn.open) conn.send({ type: 'LOBBY_UPDATE', seats });
      }
    }

    broadcastStates(engine) {
      this.cb.onState(engine.getStateForSeat(0));
      for (const [seat, conn] of this.connections.entries()) {
        if (conn.open) conn.send({ type: 'STATE', state: engine.getStateForSeat(seat) });
      }
    }

    broadcastToast(message) {
      this.cb.onToast(message);
      for (const conn of this.connections.values()) {
        if (conn.open) conn.send({ type: 'TOAST', message });
      }
    }

    sendAction(action) {
      if (this.isHost) {
        this.cb.onHostAction(0, action);
      } else if (this.hostConn && this.hostConn.open) {
        this.hostConn.send({ type: 'ACTION', action });
      }
    }

    destroy() {
      this.clearJoinTimer();
      this.joined = false;
      for (const conn of this.connections.values()) conn.close();
      this.connections.clear();
      if (this.hostConn) this.hostConn.close();
      this.hostConn = null;
      if (this.peer) this.peer.destroy();
      this.peer = null;
    }
  }

  global.RoomNetwork = RoomNetwork;
})(window);
