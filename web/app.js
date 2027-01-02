(function () {
  const SUIT_SYMBOL = { S: '♠', H: '♥', D: '♦', C: '♣', J: 'J' };
  const SUIT_NAME = { S: 'SPADES', H: 'HEARTS', D: 'DIAMONDS', C: 'CLUBS', J: 'NO TRUMP' };
  const RED_SUITS = new Set(['H', 'D']);

  let mode = null; // 'ONLINE' | 'LOCAL'
  let engine = null;
  let network = null;
  let mySeat = 0;
  let latestState = null;
  let lastRevealEventId = null;
  let lastSeventhAnnounceId = null;
  let lastDoubleAnnounceId = null;
  let lastSingleAnnounceId = null;
  let lastPairAnnounceId = null;
  let splashTimer = null;
  let lastConfettiModal = null;
  let useGridHand = false;
  let hostLeftTimer = null;
  let hostLeftRemaining = 0;
  let doubleCountdownTimer = null;
  let doubleLocalDeadline = 0;

  const $ = (id) => document.getElementById(id);
  const LAST_ROOM_KEY = 'card29_last_room';

  function saveLastRoom(roomCode, playerName) {
    try {
      localStorage.setItem(LAST_ROOM_KEY, JSON.stringify({ roomCode, playerName }));
    } catch {}
  }

  function loadLastRoom() {
    try {
      const raw = localStorage.getItem(LAST_ROOM_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  function clearLastRoom() {
    try { localStorage.removeItem(LAST_ROOM_KEY); } catch {}
    refreshRejoinButton();
  }

  function refreshRejoinButton() {
    const btn = $('btn-rejoin-room');
    if (!btn) return;
    const saved = loadLastRoom();
    if (saved && saved.roomCode) {
      btn.textContent = `↩ Rejoin Room (${saved.roomCode})`;
      btn.classList.remove('hidden');
    } else {
      btn.classList.add('hidden');
    }
  }

  async function copyRoomCodeText(code) {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const tmp = document.createElement('textarea');
      tmp.value = code;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand('copy');
      tmp.remove();
    }
    showToast('Room code copied!');
  }

  function exitToLobby(noticeText, clearSaved = false) {
    clearHostLeftCountdown(false);
    if (clearSaved) clearLastRoom();
    if (engine) engine.clearTimers();
    if (mode === 'ONLINE' && network) network.destroy();
    engine = null;
    latestState = null;
    mode = null;
    $('settings-overlay').classList.add('hidden');
    $('modal-overlay').classList.add('hidden');
    $('game-screen').classList.add('hidden');
    $('local-seat-switcher').classList.add('hidden');
    $('connection-banner').classList.add('hidden');
    $('lobby-host-banner').classList.add('hidden');
    $('lobby-waiting').classList.add('hidden');
    $('lobby-setup').classList.remove('hidden');
    $('lobby-screen').classList.remove('hidden');
    refreshRejoinButton();
    if (noticeText) {
      showLobbyError(noticeText);
      showToast(noticeText);
    }
  }

  function renderConnectionBanner(state) {
    const banner = $('connection-banner');
    if (!banner) return;
    if (hostLeftRemaining > 0) {
      banner.className = 'conn-banner urgent';
      banner.textContent = `⚠ Host left — game will end automatically in ${hostLeftRemaining}s...`;
      return;
    }
    if (state && Array.isArray(state.players)) {
      const openSeats = state.players.filter((p) => p.disconnected);
      if (openSeats.length > 0) {
        const names = openSeats.map((p) => `Seat ${p.index + 1} (${p.name})`).join(', ');
        const code = state.roomCode || (network && network.roomCode) || '';
        banner.className = 'conn-banner';
        banner.innerHTML = '';
        const text = document.createElement('span');
        text.textContent = code
          ? `⏳ Waiting for replacement in ${names} — Share code ${code}`
          : `⏳ Waiting for replacement in ${names}...`;
        banner.appendChild(text);
        if (code) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'copy-inline-btn';
          btn.textContent = '📋 Copy Code';
          btn.onclick = () => copyRoomCodeText(code);
          banner.appendChild(btn);
        }
        return;
      }
    }
    banner.className = 'conn-banner hidden';
  }

  function clearHostLeftCountdown(showReconnectedToast = false) {
    const wasCounting = hostLeftTimer !== null || hostLeftRemaining > 0;
    if (hostLeftTimer) {
      clearInterval(hostLeftTimer);
      hostLeftTimer = null;
    }
    hostLeftRemaining = 0;
    const lobbyBanner = $('lobby-host-banner');
    if (lobbyBanner) lobbyBanner.classList.add('hidden');
    renderConnectionBanner(latestState);
    if (wasCounting && showReconnectedToast) {
      showToast('Host reconnected!');
    }
  }

  function startHostLeftCountdown() {
    if (hostLeftTimer) return;
    hostLeftRemaining = 60;
    const updateBanners = () => {
      const msg = `⚠ Host left — game will end automatically in ${hostLeftRemaining}s...`;
      const lobbyBanner = $('lobby-host-banner');
      if (lobbyBanner) {
        lobbyBanner.textContent = msg;
        lobbyBanner.classList.remove('hidden');
      }
      renderConnectionBanner(latestState);
    };
    updateBanners();
    showToast('Host left! Game ends in 60s unless host returns.');
    hostLeftTimer = setInterval(() => {
      hostLeftRemaining--;
      if (hostLeftRemaining <= 0) {
        exitToLobby('Host left — match ended after 1 minute.', true);
      } else {
        updateBanners();
      }
    }, 1000);
  }

  function showToast(message) {
    const container = $('toast-container');
    const div = document.createElement('div');
    div.className = 'toast';
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3500);
  }

  function showSplash(text, isWin, durationMs = 2200) {
    const el = $('center-splash');
    el.textContent = text;
    el.className = `center-splash ${isWin ? 'win-splash' : ''}`;
    if (splashTimer) clearTimeout(splashTimer);
    splashTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, durationMs);
  }

  function launchConfetti() {
    const layer = $('confetti-layer');
    layer.innerHTML = '';
    const colors = ['#f5b942', '#4ade80', '#38bdf8', '#f97316', '#f43f5e', '#fde047'];
    for (let i = 0; i < 42; i++) {
      const piece = document.createElement('div');
      piece.className = 'confetti-piece';
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.45}s`;
      piece.style.animationDuration = `${1.3 + Math.random() * 0.9}s`;
      layer.appendChild(piece);
    }
    setTimeout(() => {
      layer.innerHTML = '';
    }, 2400);
  }

  function showLobbyError(msg) {
    const el = $('lobby-error');
    el.textContent = msg;
    el.classList.remove('hidden');
  }

  function clearLobbyError() {
    $('lobby-error').classList.add('hidden');
  }

  function renderWaitingSeats(lobby, isHost) {
    const seats = lobby && Array.isArray(lobby.seats) ? lobby.seats : [null, null, null, null];
    const settings = (lobby && lobby.settings) || { lastTrickPoint: false, maxRounds: 24, numberOfShuffles: 3 };
    const mySeatObj = seats.find((s) => s && network && s.clientId === network.clientId) || null;
    const myPrefCid = mySeatObj ? mySeatObj.prefPartnerClientId : null;

    const list = $('seat-list');
    list.innerHTML = '';
    let count = 0;
    seats.forEach((s, i) => {
      if (s) count++;
      const li = document.createElement('li');
      const team = i % 2;
      const teamLabel = team === 0 ? 'T0 ♦♠' : 'T1 ♥♣';

      const infoCol = document.createElement('div');
      infoCol.className = 'seat-info-col';

      const nameLine = document.createElement('div');
      nameLine.className = 'seat-name-line';
      const isMe = s && network && s.clientId === network.clientId;
      const tags = [];
      if (s && s.isHost) tags.push('Host');
      if (isMe) tags.push('You');
      const suffix = tags.length ? ` (${tags.join(', ')})` : '';
      nameLine.innerHTML = `<span>S${i + 1}:</span> <strong>${s ? s.name : 'Waiting...'}</strong><span class="muted">${suffix}</span>`;
      infoCol.appendChild(nameLine);

      if (s && s.prefPartnerName) {
        const prefNote = document.createElement('span');
        prefNote.className = 'seat-pref-note';
        prefNote.textContent = `🤝 Wants teammate: ${s.prefPartnerName}`;
        infoCol.appendChild(prefNote);
      }

      const actionsCol = document.createElement('div');
      actionsCol.className = 'seat-actions-col';

      const partnerSeat = ((typeof lobby?.hostSeat === 'number' ? lobby.hostSeat : 0) + 2) % 4;
      if (s && !isMe) {
        if (isHost) {
          if (i === partnerSeat) {
            const pill = document.createElement('span');
            pill.className = 'partner-pill';
            pill.textContent = '★ Partner';
            actionsCol.appendChild(pill);
          } else {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'seat-mini-btn host-pick';
            btn.textContent = 'Set Partner';
            btn.onclick = () => network.hostSetPartner(i);
            actionsCol.appendChild(btn);
          }
        } else {
          const isWanted = myPrefCid === s.clientId;
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `seat-mini-btn ${isWanted ? 'active' : ''}`;
          btn.textContent = isWanted ? '✓ Wanted' : '🤝 Want';
          btn.onclick = () => network.requestPartner(s.clientId);
          actionsCol.appendChild(btn);
        }
      }

      const teamTag = document.createElement('span');
      teamTag.className = `team-tag t${team}`;
      teamTag.textContent = teamLabel;
      actionsCol.appendChild(teamTag);

      li.appendChild(infoCol);
      li.appendChild(actionsCol);
      list.appendChild(li);
    });

    // Sync pre-game match settings panel
    const lMax = $('lobby-max-rounds');
    const lShuf = $('lobby-shuffles');
    const lLast = $('lobby-last-trick');
    if (lMax && document.activeElement !== lMax) lMax.value = settings.maxRounds;
    if (lShuf && document.activeElement !== lShuf) lShuf.value = settings.numberOfShuffles;
    if (lLast) lLast.checked = !!settings.lastTrickPoint;
    if (lMax) lMax.disabled = !isHost;
    if (lShuf) lShuf.disabled = !isHost;
    if (lLast) lLast.disabled = !isHost;
    const hint = $('lobby-settings-hint');
    if (hint) hint.textContent = isHost ? 'Host can edit' : 'Set by Host';

    const startBtn = $('btn-start-online');
    const status = $('waiting-status');
    if (isHost) {
      startBtn.classList.remove('hidden');
      startBtn.disabled = count < 4;
      startBtn.textContent = `Start Match (${count}/4)`;
      status.textContent =
        count < 4
          ? 'Waiting for all 4 players... Tap Set Partner to choose your teammate.'
          : 'All 4 players ready! Finalize teams & settings, then Start.';
    } else {
      startBtn.classList.add('hidden');
      status.textContent = `Connected (${count}/4). Pick a preferred teammate — host makes the final call.`;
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
    if (opts.winner) el.classList.add('trick-winner');
    if (opts.loser) el.classList.add('trick-loser');
    if (opts.reason) el.title = opts.reason;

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

  function renderSixCard(cardEl, numEl, chipEl, actualTeam, scoreVal) {
    const posSuit = actualTeam === 0 ? '♦' : '♥';
    const negSuit = actualTeam === 0 ? '♠' : '♣';
    const posName = actualTeam === 0 ? 'Diamonds' : 'Hearts';
    const negName = actualTeam === 0 ? 'Spades' : 'Clubs';

    numEl.textContent = scoreVal > 0 ? `+${scoreVal}` : `${scoreVal}`;
    numEl.style.color = scoreVal > 0 ? '#f87171' : scoreVal < 0 ? '#cbd5e1' : 'var(--muted)';
    cardEl.innerHTML = '';

    if (scoreVal === 0) {
      cardEl.className = 'six-card zero';
      chipEl.title = `Team ${actualTeam}: 0 (${posName} + / ${negName} -)`;
      return;
    }

    const isPos = scoreVal > 0;
    const count = Math.min(6, Math.abs(scoreVal));
    const suit = isPos ? posSuit : negSuit;
    cardEl.className = `six-card ${isPos ? 'pos' : 'neg'}`;
    chipEl.title = `Team ${actualTeam}: ${isPos ? '+' : ''}${scoreVal} (${count} ${isPos ? posName : negName})`;

    for (let i = 0; i < 6; i++) {
      const pip = document.createElement('span');
      if (i < count) {
        pip.className = `pip ${isPos ? 'red' : 'black'}`;
        pip.textContent = suit;
      } else {
        pip.className = 'pip hidden-pip';
      }
      cardEl.appendChild(pip);
    }
  }

  function renderTrumpAndSplashes(state) {
    const widget = $('trump-widget');
    if (!state.trump) {
      widget.classList.add('hidden');
      widget.onclick = null;
    } else {
      widget.classList.remove('hidden');
      const isHidden = state.trump.hidden;
      widget.classList.toggle('revealed', !isHidden);
      widget.classList.toggle('can-reveal', isHidden && state.canOpenTrump);

      $('trump-back-label').textContent = state.trump.seventhCard ? '7TH CARD' : 'TRUMP';
      $('trump-cta').classList.toggle('hidden', !(isHidden && state.canOpenTrump));

      if (!isHidden) {
        const front = $('trump-front');
        const s = state.trump.suite;
        front.className = `trump-face trump-front ${RED_SUITS.has(s) ? 'red' : ''} ${s === 'J' ? 'no-trump' : ''}`;
        $('trump-front-suit').textContent = SUIT_SYMBOL[s] || s;
        $('trump-front-label').textContent = SUIT_NAME[s] || s;
        $('trump-rev-badge').classList.toggle('hidden', !state.trump.reverse);
        widget.onclick = null;
        widget.title = `${SUIT_NAME[s]}${state.trump.reverse ? ' (Reversed)' : ''}`;
      } else if (state.canOpenTrump) {
        widget.onclick = () => dispatchAction({ type: 'OPEN_TRUMP' });
        widget.title = 'Click to reveal Trump';
      } else {
        widget.onclick = null;
        widget.title = 'Trump is hidden';
      }
    }

    if (state.seventhAnnounceEvent && state.seventhAnnounceEvent.id !== lastSeventhAnnounceId) {
      lastSeventhAnnounceId = state.seventhAnnounceEvent.id;
      showSplash(`🔒 ${state.seventhAnnounceEvent.bidderName} chose 7TH-CARD TRUMP!`, false, 2600);
    }

    if (state.doubleAnnounceEvent && state.doubleAnnounceEvent.id !== lastDoubleAnnounceId) {
      lastDoubleAnnounceId = state.doubleAnnounceEvent.id;
      const ev = state.doubleAnnounceEvent;
      showSplash(`🔥 ${ev.playerName} called ${ev.label.toUpperCase()} (${ev.stake} PTS)!`, false, 2400);
    }

    if (state.singleAnnounceEvent && state.singleAnnounceEvent.id !== lastSingleAnnounceId) {
      lastSingleAnnounceId = state.singleAnnounceEvent.id;
      const ev = state.singleAnnounceEvent;
      const label = ev.reverse ? 'REVERSE SINGLE HAND' : 'SINGLE HAND';
      showSplash(`🃏 ${ev.playerName} declared ${label} (3 PTS)!`, false, 2600);
    }

    if (state.pairAnnounceEvent && state.pairAnnounceEvent.id !== lastPairAnnounceId) {
      lastPairAnnounceId = state.pairAnnounceEvent.id;
      const ev = state.pairAnnounceEvent;
      const sym = SUIT_SYMBOL[ev.suite] || ev.suite;
      const suffix = ev.activeNow ? ` Target: ${ev.target}!` : ' (needs 1 trick)';
      showSplash(`👑 ${ev.playerName} revealed PAIR (K+Q ${sym})!${suffix}`, false, 2700);
    }

    if (state.trumpRevealEvent && state.trumpRevealEvent.id !== lastRevealEventId) {
      lastRevealEventId = state.trumpRevealEvent.id;
      const ev = state.trumpRevealEvent;
      const sym = ev.suite === 'J' ? '🃏' : SUIT_SYMBOL[ev.suite];
      const name = SUIT_NAME[ev.suite];
      showSplash(`${sym} ${ev.playerName} revealed: ${name}${ev.reverse ? ' (REVERSED)' : ''}!`, false, 2200);
    }
  }

  function renderState(state) {
    latestState = state;
    $('lobby-screen').classList.add('hidden');
    $('game-screen').classList.remove('hidden');

    const myTeam = state.seat % 2;
    const oppTeam = 1 - myTeam;

    // Top meta chips
    $('hud-round').textContent = Math.min(state.currentRound + 1, state.maxRounds);
    $('hud-max-rounds').textContent = state.maxRounds;
    const stakeChip = $('hud-stake-chip');
    const stakeVal = state.singlePlayer !== -1 ? 3 : state.multiplier;
    const stakeLabels = {
      1: '±1 pt',
      2: '±2 pts · 2×',
      3: '±3 pts · Single',
      4: '±4 pts · 4×',
      6: '±6 pts · FULL'
    };
    $('hud-stake').textContent = stakeLabels[stakeVal] || `±${stakeVal} pts`;
    stakeChip.className = `meta-chip stake-chip stake-${stakeVal}`;

    const pairPill = $('hud-pair-pill');
    if (state.pairTeam !== -1) {
      pairPill.classList.remove('hidden');
      const active = state.handsWon[state.pairTeam] > 0;
      const teamLabel = state.pairTeam === myTeam ? 'You' : 'Opp';
      $('hud-pair').textContent = `${teamLabel}${active ? '' : ' (0 trk)'}`;
    } else {
      pairPill.classList.add('hidden');
    }

    // Unified 3-column scoreboard strip
    $('hud-pts-yours').textContent = state.roundPoints[myTeam];
    $('hud-pts-opp').textContent = state.roundPoints[oppTeam];
    if (state.bid > 0 && state.bidder >= 0) {
      $('hud-bidder').textContent = `Bid: ${state.players[state.bidder].name}`;
      $('hud-bid').textContent =
        state.target !== state.bid ? `${state.target} (${state.bid})` : `${state.bid}`;
    } else {
      $('hud-bidder').textContent = state.phase === 'BIDDING' ? 'Bidding...' : 'Round';
      $('hud-bid').textContent = '—';
    }

    // Corner 6-card match score stacks (Your Team on left, Opponent on right; T0=♦/♠, T1=♥/♣)
    renderSixCard($('score-card-yours'), $('hud-score-yours'), $('score-chip-yours'), myTeam, state.score[myTeam]);
    renderSixCard($('score-card-opp'), $('hud-score-opp'), $('score-chip-opp'), oppTeam, state.score[oppTeam]);

    // Sync settings controls
    if (state.settings) {
      $('opt-last-trick').checked = !!state.settings.lastTrickPoint;
    }
    if (document.activeElement !== $('opt-max-rounds')) {
      $('opt-max-rounds').value = state.maxRounds;
    }
    if (typeof state.numberOfShuffles === 'number' && document.activeElement !== $('opt-shuffles')) {
      $('opt-shuffles').value = state.numberOfShuffles;
    }

    $('hud-tricks').textContent = `${state.handsWon[myTeam]}-${state.handsWon[oppTeam]}`;
    $('btn-last-hand').classList.toggle('hidden', !state.canViewLastHand);

    renderConnectionBanner(state);
    renderTrumpAndSplashes(state);

    // Map relative seats
    const relMap = [
      { key: 'south', seat: state.seat },
      { key: 'west', seat: (state.seat + 1) % 4 },
      { key: 'north', seat: (state.seat + 2) % 4 },
      { key: 'east', seat: (state.seat + 3) % 4 },
    ];

    const resolve = state.trickResolveInfo;
    const trickBoard = $('trick-board');
    trickBoard.className = 'trick-board';

    relMap.forEach(({ key, seat }) => {
      const p = state.players[seat];
      $(`name-${key}`).textContent = p.disconnected ? `${p.name} (Left)` : p.name;
      const isPartnerOut = state.singlePlayer !== -1 && seat === (state.singlePlayer + 2) % 4;

      if (key === 'south') {
        $(`meta-${key}`).textContent = isPartnerOut ? 'Sitting Out' : `Team ${seat % 2}`;
      } else {
        $(`avatar-${key}`).textContent = p.disconnected ? '?' : (p.name || '?').trim().charAt(0).toUpperCase();
        $(`meta-${key}`).textContent = p.disconnected ? 'Open' : isPartnerOut ? 'Out' : `${p.cardCount}`;
      }

      const badge = $(`badge-${key}`);
      const isTrickWinner = resolve && resolve.winner === seat;
      const isSeatActive =
        state.phase === 'ASK_DOUBLE'
          ? (state.doubleEligibleSeats || []).includes(seat)
          : state.phase === 'ASK_SINGLE'
            ? (state.singleEligibleSeats || []).includes(seat)
            : state.activePlayer === seat;
      badge.classList.toggle('disconnected', !!p.disconnected);
      badge.classList.toggle('active-turn', !resolve && !p.disconnected && isSeatActive);
      badge.classList.toggle('trick-winner-badge', !!isTrickWinner);

      // Per-seat bid bubble during BIDDING
      const seatSection = badge.parentElement;
      let bubble = seatSection.querySelector('.bid-bubble');
      const seatBid = state.phase === 'BIDDING' && state.playerBids ? state.playerBids[seat] : null;
      if (seatBid !== null && seatBid !== undefined) {
        if (!bubble) {
          bubble = document.createElement('span');
          bubble.className = 'bid-bubble';
          badge.insertAdjacentElement('afterend', bubble);
        }
        if (seatBid === 'PASS') {
          bubble.textContent = 'Passed';
          bubble.className = 'bid-bubble bid-pass';
        } else {
          bubble.textContent = `Bid ${seatBid}`;
          bubble.className = `bid-bubble ${seat === state.bidHolder ? 'bid-active' : 'bid-prev'}`;
        }
      } else if (bubble) {
        bubble.remove();
      }

      if (resolve && resolve.sweeping && isTrickWinner) {
        trickBoard.classList.add(`sweep-${key}`);
      }

      const slot = $(`slot-${key}`);
      slot.innerHTML = '';
      const played = state.tableCards[seat];
      if (played) {
        slot.appendChild(
          buildCardEl(played, {
            winner: isTrickWinner,
            loser: resolve && !isTrickWinner,
          })
        );
      }
    });

    if (resolve && !resolve.sweeping) {
      const ptsText = resolve.points > 0 ? ` (+${resolve.points} pts)` : '';
      showSplash(`★ ${resolve.winnerName} wins the trick!${ptsText}`, true, 1200);
    }

    const notice = $('private-notice');
    if (state.seventhNotice) {
      const c = state.seventhNotice;
      const face = c.face === 'T' ? '10' : c.face;
      notice.textContent = `🔒 Private 7th-Card Trump: ${face}${SUIT_SYMBOL[c.suite]} (locked)`;
      notice.classList.remove('hidden');
    } else {
      notice.classList.add('hidden');
    }

    if (doubleCountdownTimer) {
      clearInterval(doubleCountdownTimer);
      doubleCountdownTimer = null;
    }
    const activeName = state.activePlayer >= 0 ? state.players[state.activePlayer].name : '';
    const doubleEligible = state.doubleEligibleSeats || [];
    const singleEligible = state.singleEligibleSeats || [];
    const canActDouble = state.phase === 'ASK_DOUBLE' && doubleEligible.includes(state.seat);
    const canActSingle = state.phase === 'ASK_SINGLE' && singleEligible.includes(state.seat);
    const isMyTurn =
      state.phase === 'ASK_DOUBLE'
        ? canActDouble
        : state.phase === 'ASK_SINGLE'
          ? canActSingle
          : state.activePlayer === state.seat;
    const doubleLabels = { 2: 'Double', 4: 'Redouble', 6: 'Full Set' };
    const doubleNames = doubleEligible.map((s) => state.players[s].name).join(' & ');
    const singleNames = singleEligible.map((s) => state.players[s].name).join(', ');

    const getTimedSecs = () => Math.max(0, Math.ceil((doubleLocalDeadline - Date.now()) / 1000));
    if (state.phase === 'ASK_DOUBLE' && state.doubleRemainingMs > 0) {
      doubleLocalDeadline = Date.now() + state.doubleRemainingMs;
    } else if (state.phase === 'ASK_SINGLE' && state.singleRemainingMs > 0) {
      doubleLocalDeadline = Date.now() + state.singleRemainingMs;
    } else {
      doubleLocalDeadline = 0;
    }

    const updateTimedText = () => {
      const secs = getTimedSecs();
      if (state.phase === 'ASK_DOUBLE') {
        const lbl = doubleLabels[state.nextStake] || `${state.nextStake}x`;
        $('status-banner').textContent = canActDouble
          ? `${lbl} (${state.nextStake} pts)? Decide in ${secs}s`
          : `Waiting on ${doubleNames || activeName} for ${lbl} (${secs}s)...`;
        const barTimer = $('double-timer-badge');
        if (barTimer) barTimer.textContent = `${secs}s`;
      } else if (state.phase === 'ASK_SINGLE') {
        $('status-banner').textContent = canActSingle
          ? `Single Hand open to all — first to click plays! (${secs}s)`
          : `Waiting on ${singleNames || activeName} for Single Hand (${secs}s)...`;
        const barTimer = $('single-timer-badge');
        if (barTimer) barTimer.textContent = `${secs}s`;
      }
    };

    const phaseText = {
      BIDDING: isMyTurn ? `Your turn to bid (min ${state.minBid})` : `${activeName} is bidding...`,
      SET_TRUMP: isMyTurn ? 'Choose your Trump suit' : `${activeName} is setting Trump...`,
      ASK_SINGLE: '',
      ASK_DOUBLE: '',
      PLAY: isMyTurn
        ? state.canOpenTrump
          ? 'Play a card or tap the glowing Trump card to reveal!'
          : 'Your turn — play a card'
        : `Waiting for ${activeName}...`,
      PLAY_SINGLE: isMyTurn ? 'Single Hand — play a card' : `Single Hand: ${activeName}'s turn...`,
      TRICK_RESOLVE: resolve ? `${resolve.winnerName} won the trick!` : 'Resolving trick...',
      ROUND_END: 'Round Finished',
      MATCH_OVER: 'Match Over',
    };
    if (state.phase === 'ASK_DOUBLE' || state.phase === 'ASK_SINGLE') {
      const timedPhase = state.phase;
      updateTimedText();
      doubleCountdownTimer = setInterval(() => {
        if (!latestState || latestState.phase !== timedPhase) {
          clearInterval(doubleCountdownTimer);
          doubleCountdownTimer = null;
          return;
        }
        updateTimedText();
      }, 250);
    } else {
      $('status-banner').textContent = phaseText[state.phase] || '';
    }

    // South hand (2x4 grid vs 1-row fan)
    const myHand = state.players[state.seat].hand || [];
    const handEl = $('hand-south');
    handEl.className = `player-hand ${useGridHand ? 'grid-hand' : 'fan-hand'}`;
    handEl.innerHTML = '';
    const inPlay = (state.phase === 'PLAY' || state.phase === 'PLAY_SINGLE') && isMyTurn;

    myHand.forEach((card, idx) => {
      const isLocked = state.lockedCardId === card.id;
      const isPlayable = inPlay && state.legalMoves[idx];
      const isDisabled = (inPlay && !isPlayable) || isLocked;
      const reason = inPlay && !isPlayable ? state.reasons[idx] : isLocked ? 'Locked 7th card' : '';
      handEl.appendChild(
        buildCardEl(card, {
          playable: isPlayable,
          disabled: isDisabled,
          locked: isLocked,
          reason,
          onClick: isPlayable ? () => dispatchAction({ type: 'PLAY_CARD', cardIndex: idx }) : null,
        })
      );
    });

    renderActionBar(state, isMyTurn);

    if (mode === 'LOCAL') {
      renderLocalSwitcher(state);
    }

    if (state.modal) {
      renderStateModal(state);
    } else {
      $('modal-overlay').classList.add('hidden');
      lastConfettiModal = null;
    }
  }

  function renderActionBar(state, isMyTurn) {
    const bar = $('action-bar');
    bar.innerHTML = '';
    if (!isMyTurn || state.phase === 'TRICK_RESOLVE') {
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

      for (let step = 0; step < 3; step++) {
        const val = state.minBid + step;
        if (val > 28) break;
        const quickBtn = document.createElement('button');
        quickBtn.className = `btn small ${step === 0 ? 'primary' : 'secondary'}`;
        quickBtn.textContent = `${val}`;
        quickBtn.onclick = () => dispatchAction({ type: 'BID', value: val });
        row.appendChild(quickBtn);
      }

      if (state.minBid + 3 <= 28) {
        const select = document.createElement('select');
        for (let v = state.minBid; v <= 28; v++) {
          const opt = document.createElement('option');
          opt.value = v;
          opt.textContent = v;
          select.appendChild(opt);
        }
        const btnBid = document.createElement('button');
        btnBid.className = 'btn secondary small';
        btnBid.textContent = 'Bid';
        btnBid.onclick = () => dispatchAction({ type: 'BID', value: Number(select.value) });
        row.append(select, btnBid);
      }

      const btnPass = document.createElement('button');
      btnPass.className = 'btn ghost small';
      btnPass.textContent = 'Pass';
      btnPass.onclick = () => dispatchAction({ type: 'BID', value: 0 });
      row.appendChild(btnPass);

      bar.append(label, row);
      return;
    }

    if (state.phase === 'SET_TRUMP') {
      bar.classList.remove('hidden');
      const options = [
        { code: 'S', text: '♠ Spades', cls: 'secondary' },
        { code: 'H', text: '♥ Hearts', cls: 'secondary suit-red' },
        { code: 'D', text: '♦ Diamonds', cls: 'secondary suit-red' },
        { code: 'C', text: '♣ Clubs', cls: 'secondary' },
        { code: 'J', text: '🃏 No Trump (J)', cls: 'secondary' },
        { code: '7', text: '🔒 7th Card', cls: 'primary' },
      ];

      const renderSuitStep = () => {
        bar.innerHTML = '<span class="action-label">Choose Trump:</span>';
        options.forEach((o) => {
          const b = document.createElement('button');
          b.className = `btn ${o.cls} small`;
          b.textContent = o.text;
          b.onclick = () => {
            if (o.code === '7') {
              dispatchAction({ type: 'SET_TRUMP', suite: '7', reverse: false });
            } else {
              renderOrderStep(o);
            }
          };
          bar.appendChild(b);
        });
      };

      const renderOrderStep = (chosen) => {
        bar.innerHTML = `<span class="action-label">${chosen.text} — Order:</span>`;
        const btnNormal = document.createElement('button');
        btnNormal.className = 'btn primary small';
        btnNormal.textContent = '✓ Normal (J High)';
        btnNormal.onclick = () => dispatchAction({ type: 'SET_TRUMP', suite: chosen.code, reverse: false });

        const btnRev = document.createElement('button');
        btnRev.className = 'btn danger small';
        btnRev.textContent = '🔄 Reverse (7 High)';
        btnRev.onclick = () => dispatchAction({ type: 'SET_TRUMP', suite: chosen.code, reverse: true });

        const btnBack = document.createElement('button');
        btnBack.className = 'btn ghost small';
        btnBack.textContent = '← Back';
        btnBack.onclick = renderSuitStep;

        bar.append(btnNormal, btnRev, btnBack);
      };

      renderSuitStep();
      return;
    }

    if (state.phase === 'ASK_SINGLE') {
      bar.classList.remove('hidden');
      const secs = Math.max(0, Math.ceil((doubleLocalDeadline - Date.now()) / 1000));
      bar.innerHTML = `<span class="action-label">Single Hand (3 pts — first to click plays) <strong id="single-timer-badge">${secs}s</strong>:</span>`;
      [
        { mode: 0, text: 'Pass', cls: 'secondary' },
        { mode: 1, text: 'Single Hand', cls: 'primary' },
        { mode: 2, text: 'Reverse Single', cls: 'danger' },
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
      const secs = Math.max(0, Math.ceil((doubleLocalDeadline - Date.now()) / 1000));
      bar.innerHTML = `<span class="action-label">Bid ${state.bid} — ${labels[state.nextStake]} (${state.nextStake} pts)? <strong id="double-timer-badge">${secs}s</strong></span>`;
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
      b.textContent = '✨ Reveal Trump';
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
      if (m.celebrate && lastConfettiModal !== m) {
        lastConfettiModal = m;
        launchConfetti();
      }
    } else if (m.type === 'MATCH_OVER') {
      title.textContent = '🏆 Match Over';
      const winText =
        m.winningTeam === -1
          ? `Draw after ${m.roundsPlayed} rounds!`
          : `Team ${m.winningTeam} (${state.players[m.winningTeam].name} & ${state.players[m.winningTeam + 2].name}) won after ${m.roundsPlayed} rounds!`;
      body.textContent = `${winText} Final Score: T0 ${m.scores[0]} : ${m.scores[1]} T1`;
      if (m.winningTeam !== -1 && lastConfettiModal !== m) {
        lastConfettiModal = m;
        launchConfetti();
      }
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

  window.addEventListener('DOMContentLoaded', () => {
    network = new RoomNetwork({
      onRoomReady(code, seat, lobby, isHost) {
        clearLobbyError();
        $('btn-create-room').disabled = false;
        $('btn-create-room').textContent = 'Create Online Room';
        $('btn-join-room').disabled = false;
        $('btn-join-room').textContent = 'Join';
        $('btn-rejoin-room').disabled = false;
        mySeat = seat;
        const savedName = $('player-name').value.trim() || (lobby && lobby.seats[seat] && lobby.seats[seat].name) || 'Player';
        saveLastRoom(code, savedName);
        $('lobby-setup').classList.add('hidden');
        $('lobby-waiting').classList.remove('hidden');
        $('display-room-code').textContent = code;
        renderWaitingSeats(lobby, isHost);
      },
      onLobbyUpdate(lobby, updatedSeat) {
        if (typeof updatedSeat === 'number' && updatedSeat >= 0) mySeat = updatedSeat;
        renderWaitingSeats(lobby, network.isHost);
      },
      onState(state) {
        if (mode === 'ONLINE' && typeof state.seat === 'number') mySeat = state.seat;
        renderState(state);
      },
      onToast(msg) { showToast(msg); },
      onError(msg) {
        $('btn-create-room').disabled = false;
        $('btn-create-room').textContent = 'Create Online Room';
        $('btn-join-room').disabled = false;
        $('btn-join-room').textContent = 'Join';
        $('btn-rejoin-room').disabled = false;
        refreshRejoinButton();
        showLobbyError(msg);
        showToast(msg);
      },
      getEngineSnapshot() { return engine ? engine.serialize() : null; },
      onHostAction(seat, action) { handleEngineAction(seat, action); },
      onHostSync(seat) {
        if (engine) network.sendStateToSeat(seat, engine);
        else network.sendLobbyToSeat(seat);
      },
      onHostResyncAll() {
        if (engine) network.broadcastStates(engine);
        else network.broadcastLobby();
      },
      onBecomeHost(msg) {
        clearHostLeftCountdown(false);
        mySeat = msg.newHostSeat;
        const newHostName = (network.seats[msg.newHostSeat] && network.seats[msg.newHostSeat].name) || 'New Host';
        const oldHostName = msg.oldHostName || 'Previous host';
        if (msg.snapshot) {
          engine = Card29Engine.fromSnapshot(
            msg.snapshot,
            (eng) => network.broadcastStates(eng),
            (m) => network.broadcastToast(m)
          );
          if (typeof msg.oldHostSeat === 'number' && msg.oldHostSeat >= 0 && engine.players[msg.oldHostSeat]) {
            engine.players[msg.oldHostSeat].disconnected = true;
          }
          engine.emit(`${oldHostName} left! ${newHostName} is now the Host.`);
        } else {
          renderWaitingSeats(network.getLobbyPayload(), true);
          network.broadcastToast(`${oldHostName} left! ${newHostName} is now the Host.`);
        }
      },
      onSeatVacated(seat, leftName) {
        if (engine) {
          engine.setPlayerDisconnected(seat, true);
        } else {
          network.broadcastToast(`${leftName} left the room.`);
        }
      },
      onSeatFilled(seat, newName, isReturning) {
        if (engine) {
          engine.replacePlayer(seat, newName, isReturning);
        }
      },
    });

    refreshRejoinButton();
    // Preload MQTT SDK in background after initial paint so Create/Join is instant
    setTimeout(() => network.preloadMqtt(), 150);

    $('btn-create-room').onclick = () => {
      clearLobbyError();
      clearHostLeftCountdown(false);
      const name = $('player-name').value.trim() || 'Player 1';
      $('btn-create-room').disabled = true;
      $('btn-create-room').textContent = 'Creating...';
      mode = 'ONLINE';
      network.createRoom(name);
    };

    $('btn-join-room').onclick = () => {
      clearLobbyError();
      clearHostLeftCountdown(false);
      const name = $('player-name').value.trim() || 'Player';
      const code = $('room-code-input').value.trim();
      if (!code) return showLobbyError('Enter a room code to join.');
      $('btn-join-room').disabled = true;
      $('btn-join-room').textContent = 'Joining...';
      mode = 'ONLINE';
      network.joinRoom(code, name);
    };

    $('btn-rejoin-room').onclick = () => {
      const saved = loadLastRoom();
      if (!saved || !saved.roomCode) return;
      clearLobbyError();
      clearHostLeftCountdown(false);
      const name = $('player-name').value.trim() || saved.playerName || 'Player';
      if (!$('player-name').value.trim() && saved.playerName) $('player-name').value = saved.playerName;
      $('room-code-input').value = saved.roomCode;
      $('btn-rejoin-room').disabled = true;
      $('btn-rejoin-room').textContent = 'Rejoining...';
      mode = 'ONLINE';
      network.joinRoom(saved.roomCode, name);
    };

    $('btn-copy-code').onclick = async () => {
      const code = $('display-room-code').textContent.trim();
      const btn = $('btn-copy-code');
      await copyRoomCodeText(code);
      btn.textContent = '✓ Copied';
      btn.classList.add('copied');
      setTimeout(() => {
        btn.textContent = '📋 Copy';
        btn.classList.remove('copied');
      }, 1800);
    };

    $('btn-leave-room').onclick = () => {
      clearHostLeftCountdown(false);
      network.destroy();
      $('lobby-waiting').classList.add('hidden');
      $('lobby-setup').classList.remove('hidden');
      refreshRejoinButton();
    };

    $('lobby-max-rounds').onchange = (e) => {
      const parsed = parseInt(e.target.value, 10);
      const val = Number.isNaN(parsed) ? 24 : Math.min(100, Math.max(1, parsed));
      e.target.value = val;
      network.hostUpdateSettings({ maxRounds: val });
    };

    $('lobby-shuffles').onchange = (e) => {
      const parsed = parseInt(e.target.value, 10);
      const val = Number.isNaN(parsed) ? 3 : Math.min(20, Math.max(0, parsed));
      e.target.value = val;
      network.hostUpdateSettings({ numberOfShuffles: val });
    };

    $('lobby-last-trick').onchange = (e) => {
      network.hostUpdateSettings({ lastTrickPoint: e.target.checked });
    };

    $('btn-start-online').onclick = () => {
      const names = network.getSeatList();
      if (names.some((n) => !n)) return;
      network.startOnlineMatch(() => {
        engine = new Card29Engine(
          names,
          (eng) => network.broadcastStates(eng),
          (msg) => network.broadcastToast(msg),
          { ...network.lobbySettings, roomCode: network.roomCode }
        );
      });
    };

    $('btn-local-demo').onclick = () => {
      mode = 'LOCAL';
      const p1 = $('player-name').value.trim() || 'Player 1';
      mySeat = 0;
      engine = new Card29Engine(
        [p1, 'Player 2', 'Player 3', 'Player 4'],
        (eng) => {
          if (
            eng.activePlayer >= 0 &&
            eng.phase !== 'ROUND_END' &&
            eng.phase !== 'MATCH_OVER' &&
            eng.phase !== 'TRICK_RESOLVE'
          ) {
            mySeat = eng.activePlayer;
          }
          renderState(eng.getStateForSeat(mySeat));
        },
        (msg) => showToast(msg)
      );
    };

    // Settings Modal
    $('btn-open-settings').onclick = () => {
      const isHostOrLocal = mode === 'LOCAL' || (network && network.isHost);
      $('opt-last-trick').disabled = !isHostOrLocal;
      $('opt-max-rounds').disabled = !isHostOrLocal;
      $('opt-shuffles').disabled = !isHostOrLocal;
      $('settings-overlay').classList.remove('hidden');
    };

    $('btn-close-settings').onclick = () => {
      $('settings-overlay').classList.add('hidden');
    };

    $('opt-grid-hand').onchange = (e) => {
      useGridHand = e.target.checked;
      if (latestState) renderState(latestState);
    };

    $('opt-last-trick').onchange = (e) => {
      if (engine) {
        engine.settings.lastTrickPoint = e.target.checked;
        engine.emit(`Last-Trick +1 Point ${e.target.checked ? 'enabled' : 'disabled'}.`);
      }
    };

    $('opt-max-rounds').onchange = (e) => {
      if (engine) {
        const parsed = parseInt(e.target.value, 10);
        const val = Number.isNaN(parsed) ? 24 : Math.min(100, Math.max(1, parsed));
        e.target.value = val;
        engine.maxRounds = val;
        engine.emit(`Max rounds set to ${val}.`);
      }
    };

    $('opt-shuffles').onchange = (e) => {
      if (engine) {
        const parsed = parseInt(e.target.value, 10);
        const val = Number.isNaN(parsed) ? 3 : Math.min(20, Math.max(0, parsed));
        e.target.value = val;
        engine.numberOfShuffles = val;
        engine.emit(`Shuffles per round set to ${val}.`);
      }
    };

    $('btn-exit-game').onclick = () => exitToLobby();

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

    if ('serviceWorker' in navigator && location.protocol !== 'file:') {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }

    let deferredInstallPrompt = null;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      $('btn-install-app').classList.remove('hidden');
    });

    $('btn-install-app').onclick = async () => {
      if (!deferredInstallPrompt) return;
      deferredInstallPrompt.prompt();
      await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      $('btn-install-app').classList.add('hidden');
    };
  });
})();
