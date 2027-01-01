// Free serverless 4-player online networking via PeerJS (WebRTC P2P)
// Works on GitHub Pages, Vercel, or Netlify with zero backend server!
(function (global) {
  const ROOM_PREFIX = 'card29-room-';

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
    }

    createRoom(hostName) {
      this.destroy();
      this.isHost = true;
      this.roomCode = generateRoomCode();
      this.mySeat = 0;
      this.seats = [{ name: hostName, peerId: 'HOST' }, null, null, null];

      this.peer = new Peer(ROOM_PREFIX + this.roomCode);

      this.peer.on('open', () => {
        this.cb.onRoomReady(this.roomCode, this.mySeat, this.getSeatList(), true);
      });

      this.peer.on('connection', (conn) => {
        conn.on('data', (msg) => this.handleHostReceive(conn, msg));
        conn.on('close', () => this.handleGuestDisconnect(conn));
      });

      this.peer.on('error', (err) => {
        this.cb.onError('Network error: ' + (err.message || err.type));
      });
    }

    joinRoom(roomCode, playerName) {
      this.destroy();
      this.isHost = false;
      this.roomCode = roomCode.trim().toUpperCase();
      this.peer = new Peer();

      this.peer.on('open', () => {
        const conn = this.peer.connect(ROOM_PREFIX + this.roomCode, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          conn.send({ type: 'JOIN', name: playerName });
        });

        conn.on('data', (msg) => {
          if (msg.type === 'JOIN_OK') {
            this.mySeat = msg.seat;
            this.cb.onRoomReady(this.roomCode, this.mySeat, msg.seats, false);
          } else if (msg.type === 'LOBBY_UPDATE') {
            this.cb.onLobbyUpdate(msg.seats);
          } else if (msg.type === 'STATE') {
            this.cb.onState(msg.state);
          } else if (msg.type === 'TOAST') {
            this.cb.onToast(msg.message);
          } else if (msg.type === 'ERROR') {
            this.cb.onError(msg.message);
          }
        });

        conn.on('close', () => {
          this.cb.onError('Disconnected from room host.');
        });
      });

      this.peer.on('error', (err) => {
        this.cb.onError('Could not join room: ' + (err.message || err.type));
      });
    }

    handleHostReceive(conn, msg) {
      if (msg.type === 'JOIN') {
        const openSeat = this.seats.findIndex((s) => s === null);
        if (openSeat === -1) {
          conn.send({ type: 'ERROR', message: 'Room is full (4/4 players).' });
          setTimeout(() => conn.close(), 200);
          return;
        }
        this.seats[openSeat] = { name: msg.name || `Player ${openSeat + 1}`, peerId: conn.peer };
        this.connections.set(openSeat, conn);
        conn.send({ type: 'JOIN_OK', seat: openSeat, seats: this.getSeatList() });
        this.broadcastLobby();
        this.cb.onLobbyUpdate(this.getSeatList());
        return;
      }

      if (msg.type === 'ACTION') {
        const seat = this.findSeatByConn(conn);
        if (seat !== -1) {
          this.cb.onHostAction(seat, msg.action);
        }
      }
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
        conn.send({ type: 'LOBBY_UPDATE', seats });
      }
    }

    broadcastStates(engine) {
      this.cb.onState(engine.getStateForSeat(0));
      for (const [seat, conn] of this.connections.entries()) {
        conn.send({ type: 'STATE', state: engine.getStateForSeat(seat) });
      }
    }

    broadcastToast(message) {
      this.cb.onToast(message);
      for (const conn of this.connections.values()) {
        conn.send({ type: 'TOAST', message });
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
