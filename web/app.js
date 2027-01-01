(function () {
  const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣', J: 'No Trump (J)' };
  const RED_SUITS = new Set(['H', 'D']);

  let mode = null; // 'ONLINE' | 'LOCAL'
  let engine = null;
  let network = null;
  let mySeat = 0;
  let latestState = null;

  const $ = (id) => document.getElementById(id);

  function showToast(message) {
    const container = $('toast-container');
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3500);
  }

  function showLobbyError(msg) {
    const el = $('lobby-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function clearLobbyError() {
    $('lobby-error').classList.add('hidden');
  }

  function renderWaitingSeats(seatNames, isHost) {
    const list = $('seat-list');
    list.innerHTML = '';
    let count = 0;
    seatNames.forEach((name, i) => {
      if (name) count++;
      const li = document.createElement('li');
      const team = i % 2;
      li.innerHTML = `
        <span>Seat ${i + 1}: <strong>${name || 'Waiting...'}</strong></span>
        <span class="team-tag t${team}">Team ${team}</span>
      `;
      list.appendChild(li);
    });

    const startBtn = $('btn-start-online');
    const status = $('waiting-status');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = count < 4;
      startBtn.textContent = `Start Match (${count}/4)`;
      status.textContent = count < 4 ? 'Waiting for all 4 players...' : 'All 4 players connected!';
    } else {
      startBtn.classList.add('hidden');
      status.textContent = `Connected (${count}/4). Waiting for host to start...`;
    }
  }

  function dispatchAction(action) {
    if (mode === 'LOCAL') {
      handleEngineAction(mySeat, action);
    } else if (mode === 'ONLINE') {
      network.sendAction(action);
    }
  }

  function handleEngineAction(seat, action) {
    if (!engine) return;
    switch (action.type) {
      case 'BID':
        engine.submitBid(seat, action.value);
        break;
      case 'SET_TRUMP':
        engine.submitTrump(seat, action.suite, action.reverse);
        break;
      case 'SINGLE_HAND':
        engine.submitSingleHand(seat, action.mode);
        break;
      case 'DOUBLE':
        engine.submitDouble(seat, action.accepted);
        break;
      case 'OPEN_TRUMP':
        engine.openTrump(seat);
        break;
      case 'PLAY_CARD':
        engine.playCard(seat, action.cardIndex);
        break;
      case 'CONTINUE':
        engine.continueAfterRound();
        break;
    }
  }

  function buildCardEl(card, opts = {}) {
    const el = document.createElement('div');
    const isRed = RED_SUITS.has(card.suite);
    el.className = `playing-card ${isRed ? 'red' : 'black'}`;
    if (opts.playable) el.classList.add('playable');
    if (opts.disabled) el.classList.add('disabled');
    if (opts.locked) el.classList.add('locked');

    const faceLabel = card.face === 'T' ? '10' : card.face;
    const suitSym = SUIT_SYMBOL[card.suite] || card.suite;
    el.innerHTML = `
      <div class="corner"><span>${faceLabel}</span><span>${suitSym}</span></div>
      ${card.point > 0 ? `<span class="pts-tag">+${card.point}</span>` : ''}
      <div class="center-suit">${suitSym}</div>
    `;
    if (opts.onClick) el.addEventListener('click', opts.onClick);
    return el;
  }

  function renderOpponentBacks(container, count) {
    container.innerHTML = '';
    for (let i = 0; i < count; i++) {
      const b = document.createElement('div');
      b.className = 'card-back';
      container.appendChild(b);
    }
  }

  function renderState(state) {
    latestState = state;
    $('lobby-screen').classList.add('hidden');
    $('game-screen').classList.remove('hidden');

    // HUD
    $('hud-round').textContent = Math.min(state.currentRound + 1, state.maxRounds);
    $('hud-score-0').textContent = state.score[0];
    $('hud-score-1').textContent = state.score[1];
    $('hud-bid').textContent = state.bid > 0 ? `${state.bid} (${state.players[state.bidder].name})` : '—';
    $('hud-stake').textContent = state.singlePlayer !== -1 ? '3x (Single)' : `${state.multiplier}x`;
    $('hud-tricks').textContent = `${state.handsWon[0]} - ${state.handsWon[1]}`;

    if (!state.trump) {
      $('hud-trump').textContent = 'Not Set';
    } else if (state.trump.hidden) {
      $('hud-trump').textContent = state.trump.seventhCard ? 'Hidden (7th)' : 'Hidden';
    } else {
      const label = state.trump.suite === 'J' ? 'No Trump' : SUIT_SYMBOL[state.trump.suite];
      $('hud-trump').textContent = `${label}${state.trump.reverse ? ' · Rev' : ''}`;
    }

    $('btn-last-hand').classList.toggle('hidden', !state.canViewLastHand);

    // Map relative seats: 0 = South (me), +1 = West, +2 = North (partner), +3 = East
    const relMap = [
      { key: 'south', seat: state.seat },
      { key: 'west', seat: (state.seat + 1) % 4 },
      { key: 'north', seat: (state.seat + 2) % 4 },
      { key: 'east', seat: (state.seat + 3) % 4 },
    ];

    relMap.forEach(({ key, seat }) => {
      const p = state.players[seat];
      $(`name-${key}`).textContent = p.name;
      const isPartnerOut = state.singlePlayer !== -1 && seat === (state.singlePlayer + 2) % 4;
      $(`meta-${key}`).textContent = isPartnerOut ? 'Sitting Out' : `Team ${seat % 2} · ${p.cardCount} cards`;
      $(`badge-${key}`).classList.toggle('active-turn', state.activePlayer === seat);

      if (key !== 'south') {
        renderOpponentBacks($(`hand-${key}`), p.cardCount);
      }

      const slot = $(`slot-${key}`);
      slot.innerHTML = '';
      const played = state.tableCards[seat];
      if (played) slot.appendChild(buildCardEl(played));
    });

    // Private 7th-card notice (only visible to bidder)
    const notice = $('private-notice');
    if (state.seventhNotice) {
      const c = state.seventhNotice;
      const face = c.face === 'T' ? '10' : c.face;
      notice.textContent = `🔒 Private 7th-Card Trump: ${face}${SUIT_SYMBOL[c.suite]} (locked until trump is opened)`;
      notice.classList.remove('hidden');
    } else {
      notice.classList.add('hidden');
    }

    // Status banner
    const activeName = state.activePlayer >= 0 ? state.players[state.activePlayer].name : '';
    const isMyTurn = state.activePlayer === state.seat;
    const phaseText = {
      BIDDING: isMyTurn ? `Your turn to bid (min ${state.minBid})` : `${activeName} is bidding...`,
      SET_TRUMP: isMyTurn ? 'Choose your Trump suit' : `${activeName} is setting Trump...`,
      ASK_SINGLE: isMyTurn ? 'Declare Single Hand?' : `Checking Single Hand with ${activeName}...`,
      ASK_DOUBLE: isMyTurn ? `Raise stake to ${state.nextStake} points?` : `${activeName} deciding on ${state.nextStake}x...`,
      PLAY: isMyTurn ? 'Your turn — play a card' : `Waiting for ${activeName}...`,
      PLAY_SINGLE: isMyTurn ? 'Single Hand — play a card' : `Single Hand: ${activeName}'s turn...`,
      ROUND_END: 'Round Finished',
      MATCH_OVER: 'Match Over',
    };
    $('status-banner').textContent = phaseText[state.phase] || '';

    // South hand
    const myHand = state.players[state.seat].hand || [];
    const handEl = $('hand-south');
    handEl.innerHTML = '';
    const inPlay = (state.phase === 'PLAY' || state.phase === 'PLAY_SINGLE') && isMyTurn;

    myHand.forEach((card, idx) => {
      const isLocked = state.lockedCardId === card.id;
      const isPlayable = inPlay && state.legalMoves[idx];
      const isDisabled = (inPlay && !isPlayable) || isLocked;
      handEl.appendChild(
        buildCardEl(card, {
          playable: isPlayable,
          disabled: isDisabled,
          locked: isLocked,
          onClick: isPlayable ? () => dispatchAction({ type: 'PLAY_CARD', cardIndex: idx }) : null,
        })
      );
    });

    // Action Bar
    renderActionBar(state, isMyTurn);

    // Local demo seat switcher
    if (mode === 'LOCAL') {
      renderLocalSwitcher(state);
    }

    // Modal (Round End / Match Over)
    if (state.modal) {
      renderStateModal(state);
    } else {
      $('modal-overlay').classList.add('hidden');
    }
  }

  function renderActionBar(state, isMyTurn) {
    const bar = $('action-bar');
    bar.innerHTML = '';
    if (!isMyTurn) {
      bar.classList.add('hidden');
      return;
    }

    if (state.phase === 'BIDDING') {
      bar.classList.remove('hidden');
      const label = document.createElement('span');
      label.className = 'action-label';
      label.textContent = `Bid (${state.minBid}–28):`;

      const row = document.createElement('div');
      row.className = 'bid-input-row';
      const select = document.createElement('select');
      for (let v = state.minBid; v <= 28; v++) {
        const opt = document.createElement('option');
        opt.value = v;
        opt.textContent = v;
        select.appendChild(opt);
      }
      const btnBid = document.createElement('button');
      btnBid.className = 'btn primary small';
      btnBid.textContent = 'Place Bid';
      btnBid.onclick = () => dispatchAction({ type: 'BID', value: Number(select.value) });

      const btnPass = document.createElement('button');
      btnPass.className = 'btn secondary small';
      btnPass.textContent = 'Pass';
      btnPass.onclick = () => dispatchAction({ type: 'BID', value: 0 });

      row.append(select, btnBid, btnPass);
      bar.append(label, row);
      return;
    }

    if (state.phase === 'SET_TRUMP') {
      bar.classList.remove('hidden');
      const label = document.createElement('span');
      label.className = 'action-label';
      label.textContent = 'Set Trump:';
      bar.appendChild(label);

      const revToggle = document.createElement('label');
      revToggle.style.cssText = 'display:flex;align-items:center;gap:5px;font-size:13px;margin-right:6px;';
      revToggle.innerHTML = '<input type="checkbox" id="chk-reverse" /> Reverse';
      bar.appendChild(revToggle);

      const options = [
        { code: 'S', text: '♠ Spades' },
        { code: 'H', text: '♥ Hearts' },
        { code: 'D', text: '♦ Diamonds' },
        { code: 'C', text: '♣ Clubs' },
        { code: 'J', text: 'No Trump (J)' },
        { code: '7', text: '7th Card' },
      ];
      options.forEach((o) => {
        const b = document.createElement('button');
        b.className = 'btn secondary small';
        b.textContent = o.text;
        b.onclick = () => {
          const rev = o.code === '7' ? false : $('chk-reverse').checked;
          dispatchAction({ type: 'SET_TRUMP', suite: o.code, reverse: rev });
        };
        bar.appendChild(b);
      });
      return;
    }

    if (state.phase === 'ASK_SINGLE') {
      bar.classList.remove('hidden');
      bar.innerHTML = `<span class="action-label">Single Hand (3 pts, win all 8 tricks):</span>`;
      [
        { mode: 0, text: 'No', cls: 'secondary' },
        { mode: 1, text: 'Single Hand', cls: 'primary' },
        { mode: 2, text: 'Reverse Single Hand', cls: 'danger' },
      ].forEach((o) => {
        const b = document.createElement('button');
        b.className = `btn ${o.cls} small`;
        b.textContent = o.text;
        b.onclick = () => dispatchAction({ type: 'SINGLE_HAND', mode: o.mode });
        bar.appendChild(b);
      });
      return;
    }

    if (state.phase === 'ASK_DOUBLE') {
      bar.classList.remove('hidden');
      const labels = { 2: 'Double', 4: 'Redouble', 6: 'Full Set' };
      bar.innerHTML = `<span class="action-label">Bid is ${state.bid}. Call ${labels[state.nextStake]} (${state.nextStake} pts)?</span>`;
      const yes = document.createElement('button');
      yes.className = 'btn primary small';
      yes.textContent = `Yes, ${labels[state.nextStake]}`;
      yes.onclick = () => dispatchAction({ type: 'DOUBLE', accepted: true });

      const no = document.createElement('button');
      no.className = 'btn secondary small';
      no.textContent = 'No';
      no.onclick = () => dispatchAction({ type: 'DOUBLE', accepted: false });

      bar.append(yes, no);
      return;
    }

    if (state.phase === 'PLAY' && state.canOpenTrump) {
      bar.classList.remove('hidden');
      const b = document.createElement('button');
      b.className = 'btn primary small';
      b.textContent = 'Open Trump (T)';
      b.onclick = () => dispatchAction({ type: 'OPEN_TRUMP' });
      bar.appendChild(b);
      return;
    }

    bar.classList.add('hidden');
  }

  function renderLocalSwitcher(state) {
    const sw = $('local-seat-switcher');
    sw.classList.remove('hidden');
    sw.innerHTML = '';
    state.players.forEach((p, idx) => {
      const b = document.createElement('button');
      b.className = `btn small secondary ${idx === mySeat ? 'active' : ''}`;
      b.textContent = `P${idx + 1}`;
      b.title = `Switch view to ${p.name}`;
      b.onclick = () => {
        mySeat = idx;
        renderState(engine.getStateForSeat(mySeat));
      };
      sw.appendChild(b);
    });
  }

  function renderStateModal(state) {
    const m = state.modal;
    const overlay = $('modal-overlay');
    const title = $('modal-title');
    const body = $('modal-body');
    const actions = $('modal-actions');
    actions.innerHTML = '';

    if (m.type === 'ROUND_CANCELLED') {
      title.textContent = 'Round Cancelled';
      body.textContent = m.reason;
    } else if (m.type === 'ROUND_END') {
      title.textContent = m.title;
      body.textContent = m.details;
    } else if (m.type === 'MATCH_OVER') {
      title.textContent = 'Match Over';
      const winText =
        m.winningTeam === -1
          ? `Draw after ${m.roundsPlayed} rounds!`
          : `Team ${m.winningTeam} (${state.players[m.winningTeam].name} & ${state.players[m.winningTeam + 2].name}) won after ${m.roundsPlayed} rounds!`;
      body.textContent = `${winText} Final Score: T0 ${m.scores[0]} : ${m.scores[1]} T1`;
    }

    const canContinue = mode === 'LOCAL' || (network && network.isHost);
    if (canContinue) {
      const btn = document.createElement('button');
      btn.className = 'btn primary';
      btn.textContent = m.type === 'MATCH_OVER' ? 'Play New Match' : 'Next Round';
      btn.onclick = () => dispatchAction({ type: 'CONTINUE' });
      actions.appendChild(btn);
    } else {
      const span = document.createElement('span');
      span.className = 'muted';
      span.textContent = 'Waiting for host to continue...';
      actions.appendChild(span);
    }

    overlay.classList.remove('hidden');
  }

  // Wire UI Events
  window.addEventListener('DOMContentLoaded', () => {
    network = new RoomNetwork({
      onRoomReady(code, seat, seats, isHost) {
        clearLobbyError();
        mySeat = seat;
        $('lobby-setup').classList.add('hidden');
        $('lobby-waiting').classList.remove('hidden');
        $('display-room-code').textContent = code;
        renderWaitingSeats(seats, isHost);
      },
      onLobbyUpdate(seats) {
        renderWaitingSeats(seats, network.isHost);
      },
      onState(state) {
        renderState(state);
      },
      onToast(msg) {
        showToast(msg);
      },
      onError(msg) {
        showLobbyError(msg);
        showToast(msg);
      },
      onHostAction(seat, action) {
        handleEngineAction(seat, action);
      },
    });

    $('btn-create-room').onclick = () => {
      clearLobbyError();
      const name = $('player-name').value.trim() || 'Player 1';
      mode = 'ONLINE';
      network.createRoom(name);
    };

    $('btn-join-room').onclick = () => {
      clearLobbyError();
      const name = $('player-name').value.trim() || 'Player';
      const code = $('room-code-input').value.trim();
      if (!code) return showLobbyError('Enter a room code to join.');
      mode = 'ONLINE';
      network.joinRoom(code, name);
    };

    $('btn-copy-code').onclick = () => {
      navigator.clipboard?.writeText($('display-room-code').textContent);
      showToast('Room code copied!');
    };

    $('btn-leave-room').onclick = () => {
      network.destroy();
      $('lobby-waiting').classList.add('hidden');
      $('lobby-setup').classList.remove('hidden');
    };

    $('btn-start-online').onclick = () => {
      const names = network.getSeatList();
      if (names.some((n) => !n)) return;
      engine = new Card29Engine(
        names,
        () => network.broadcastStates(engine),
        (msg) => network.broadcastToast(msg)
      );
      network.broadcastStates(engine);
    };

    $('btn-local-demo').onclick = () => {
      mode = 'LOCAL';
      const p1 = $('player-name').value.trim() || 'Player 1';
      mySeat = 0;
      engine = new Card29Engine(
        [p1, 'Player 2', 'Player 3', 'Player 4'],
        () => {
          // Auto-follow active player in local demo so you can test smoothly
          if (engine.activePlayer >= 0 && engine.phase !== 'ROUND_END' && engine.phase !== 'MATCH_OVER') {
            mySeat = engine.activePlayer;
          }
          renderState(engine.getStateForSeat(mySeat));
        },
        (msg) => showToast(msg)
      );
      mySeat = engine.activePlayer;
      renderState(engine.getStateForSeat(mySeat));
    };

    $('btn-last-hand').onclick = () => {
      if (!latestState || !latestState.canViewLastHand) return;
      const overlay = $('modal-overlay');
      $('modal-title').textContent = 'Last Hand';
      const body = $('modal-body');
      body.innerHTML = '';
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:8px;justify-content:center;flex-wrap:wrap;';
      latestState.lastTrick.forEach((c) => row.appendChild(buildCardEl(c)));
      body.appendChild(row);
      const actions = $('modal-actions');
      actions.innerHTML = '';
      const close = document.createElement('button');
      close.className = 'btn primary';
      close.textContent = 'Close';
      close.onclick = () => overlay.classList.add('hidden');
      actions.appendChild(close);
      overlay.classList.remove('hidden');
    };
  });
})();
