// Exact JS mirror of the Java Card 29 engine (event-driven with trick-resolve pacing & animations)
(function (global) {
  const FACES = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7'];
  const POINTS = [3, 2, 1, 1, 0, 0, 0, 0];
  const SUITES = ['S', 'D', 'C', 'H'];
  const SUIT_ORDER = { S: 0, H: 1, C: 2, D: 3 };

  function createCard(n) {
    return {
      id: n,
      face: FACES[n % 8],
      suite: SUITES[Math.floor(n / 8)],
      point: POINTS[n % 8],
      priority: 7 - (n % 8),
    };
  }

  function sortHand(hand) {
    hand.sort((a, b) => {
      if (a.suite !== b.suite) return SUIT_ORDER[a.suite] - SUIT_ORDER[b.suite];
      return b.priority - a.priority;
    });
  }

  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
  }

  function cutAdd(cards) {
    const n = cards.length;
    let a = Math.floor(Math.random() * n);
    let b = Math.floor(Math.random() * n);
    if (a > b) [a, b] = [b, a];
    const middle = cards.splice(a, b - a + 1);
    cards.push(...middle);
  }

  function isInvalidHand(hand) {
    if (!hand.length) return false;
    let points = 0;
    let jacks = 0;
    const firstSuite = hand[0].suite;
    let sameSuite = true;
    for (const c of hand) {
      points += c.point;
      if (c.priority === 7) jacks++;
      if (c.suite !== firstSuite) sameSuite = false;
    }
    return points === 0 || jacks === 4 || sameSuite;
  }

  function hasPair(hand, trumpSuite) {
    let hasK = false;
    let hasQ = false;
    for (const c of hand) {
      if (c.suite === trumpSuite) {
        if (c.priority === 3) hasK = true;
        if (c.priority === 2) hasQ = true;
      }
    }
    return hasK && hasQ;
  }

  function compareCards(c1, c2, trump) {
    if (c1.suite === c2.suite) {
      if (trump.hidden || !trump.reverse) {
        return c1.priority > c2.priority;
      }
      return c1.priority < c2.priority;
    }
    if (trump.hidden || c1.suite === trump.suite) {
      return true;
    }
    return c2.suite !== trump.suite;
  }

  function isForbiddenTrump(c, trump, winningCard) {
    if (c.suite !== trump.suite) return false;
    if (!trump.reverse) return c.priority < winningCard.priority;
    return c.priority > winningCard.priority;
  }

  class Card29Engine {
    constructor(playerNames, onUpdate, onToast, options = {}) {
      this.players = playerNames.map((name, i) => ({ index: i, name, hand: [], disconnected: false }));
      this.onUpdate = onUpdate || (() => {});
      this.onToast = onToast || (() => {});
      const parsedRounds = parseInt(options.maxRounds, 10);
      this.maxRounds = Number.isNaN(parsedRounds) ? 24 : Math.min(100, Math.max(1, parsedRounds));
      const parsedShuffles = parseInt(options.numberOfShuffles, 10);
      this.numberOfShuffles = Number.isNaN(parsedShuffles) ? 3 : Math.min(20, Math.max(0, parsedShuffles));
      this.settings = { lastTrickPoint: !!options.lastTrickPoint };
      this.roomCode = options.roomCode || null;
      this.resolveTimer = null;
      this.doubleTimer = null;
      this.doubleDeadline = null;
      this.singleTimer = null;
      this.singleDeadline = null;
      this.doublePendingSeats = [];
      this.singlePendingSeats = [];
      this.startGame();
    }

    setPlayerDisconnected(seat, disconnected) {
      if (seat < 0 || seat >= 4 || !this.players[seat]) return;
      this.players[seat].disconnected = !!disconnected;
      const msg = disconnected
        ? `${this.players[seat].name} left! Waiting for a replacement player...`
        : `${this.players[seat].name} reconnected!`;
      this.emit(msg);
    }

    replacePlayer(seat, newName, isReturning = false) {
      if (seat < 0 || seat >= 4 || !this.players[seat]) return;
      this.players[seat].name = newName || `Player ${seat + 1}`;
      this.players[seat].disconnected = false;
      const verb = isReturning ? 'rejoined' : 'joined and took over';
      this.emit(`${this.players[seat].name} ${verb} Seat ${seat + 1}!`);
    }

    clearDoubleTimer() {
      if (this.doubleTimer) {
        clearTimeout(this.doubleTimer);
        this.doubleTimer = null;
      }
      this.doubleDeadline = null;
    }

    clearSingleTimer() {
      if (this.singleTimer) {
        clearTimeout(this.singleTimer);
        this.singleTimer = null;
      }
      this.singleDeadline = null;
    }

    clearTimers() {
      if (this.resolveTimer) {
        clearTimeout(this.resolveTimer);
        this.resolveTimer = null;
      }
      this.clearDoubleTimer();
      this.clearSingleTimer();
    }

    serialize() {
      const skip = new Set(['onUpdate', 'onToast', 'resolveTimer', 'doubleTimer', 'singleTimer']);
      const data = {};
      for (const key of Object.keys(this)) {
        if (!skip.has(key)) data[key] = this[key];
      }
      data.doubleRemainingMs =
        this.phase === 'ASK_DOUBLE' && this.doubleDeadline
          ? Math.max(0, this.doubleDeadline - Date.now())
          : 0;
      data.singleRemainingMs =
        this.phase === 'ASK_SINGLE' && this.singleDeadline
          ? Math.max(0, this.singleDeadline - Date.now())
          : 0;
      return JSON.parse(JSON.stringify(data));
    }

    static fromSnapshot(snap, onUpdate, onToast) {
      const eng = Object.create(Card29Engine.prototype);
      Object.assign(eng, JSON.parse(JSON.stringify(snap)));
      eng.onUpdate = onUpdate || (() => {});
      eng.onToast = onToast || (() => {});
      eng.resolveTimer = null;
      eng.doubleTimer = null;
      eng.singleTimer = null;

      if (eng.phase === 'ASK_DOUBLE') {
        const remaining = Math.max(1000, eng.doubleRemainingMs || 10000);
        const stageIdx = eng.doubleStage;
        eng.doubleDeadline = Date.now() + remaining;
        eng.doubleTimer = setTimeout(() => {
          if (eng.phase === 'ASK_DOUBLE' && eng.doubleStage === stageIdx) {
            eng.clearDoubleTimer();
            eng.doublePendingSeats = [];
            eng.dealRemainingAndCheckSingle();
          }
        }, remaining);
      } else if (eng.phase === 'ASK_SINGLE') {
        const remaining = Math.max(1000, eng.singleRemainingMs || 10000);
        eng.singleDeadline = Date.now() + remaining;
        eng.singleTimer = setTimeout(() => {
          if (eng.phase === 'ASK_SINGLE') {
            eng.clearSingleTimer();
            eng.singlePendingSeats = [];
            eng.beginNormalPlay();
          }
        }, remaining);
      } else if (eng.phase === 'TRICK_RESOLVE') {
        // Recover cleanly if host migrated mid-trick sweep
        eng.resolveTimer = setTimeout(() => {
          eng.resolveTimer = null;
          if (eng.trickNumber >= 8) {
            eng.finishRound();
          } else {
            eng.phase = eng.singlePlayer !== -1 ? 'PLAY_SINGLE' : 'PLAY';
            eng.startTrick(eng.trickWinner);
            eng.emit();
          }
        }, 400);
      }
      return eng;
    }

    startGame() {
      this.clearTimers();
      this.deck = [];
      for (let i = 0; i < 32; i++) this.deck.push(createCard(i));
      shuffle(this.deck);
      this.score = [0, 0];
      this.currentRound = 0;
      this.phase = 'IDLE';
      this.modal = null;
      this.startRound();
    }

    resetHands() {
      for (let i = 0; i < 4; i++) {
        const p = this.players[(i + this.currentRound) % 4];
        this.deck.push(...p.hand);
        p.hand = [];
      }
    }

    deal4(shouldSort) {
      for (let i = 0; i < 4; i++) {
        const p = this.players[(i + this.currentRound) % 4];
        p.hand.push(...this.deck.splice(0, 4));
        if (shouldSort) sortHand(p.hand);
      }
    }

    emit(toastMsg) {
      if (toastMsg) this.onToast(toastMsg);
      this.onUpdate(this);
    }

    startRound() {
      this.clearTimers();
      if (
        this.currentRound >= this.maxRounds ||
        Math.max(this.score[0], this.score[1]) >= 6 ||
        Math.min(this.score[0], this.score[1]) <= -6
      ) {
        const winningTeam = this.score[0] > this.score[1] ? 0 : this.score[1] > this.score[0] ? 1 : -1;
        this.phase = 'MATCH_OVER';
        this.modal = {
          type: 'MATCH_OVER',
          winningTeam,
          roundsPlayed: this.currentRound,
          scores: [...this.score],
        };
        this.emit();
        return;
      }

      for (let i = 0; i < this.numberOfShuffles; i++) cutAdd(this.deck);
      this.deal4(true);

      this.used = [];
      this.lastTrick = [];
      this.tableCards = [null, null, null, null];
      this.trump = null;
      this.bid = 0;
      this.bidder = -1;
      this.playerBids = [null, null, null, null];
      this.multiplier = 1;
      this.handsWon = [0, 0];
      this.roundPoints = [0, 0];
      this.pairHolder = -1;
      this.pairTeam = -1;
      this.singlePlayer = -1;
      this.singleReverse = false;
      this.trickResolveInfo = null;
      this.trumpRevealEvent = null;
      this.seventhAnnounceEvent = null;
      this.doubleAnnounceEvent = null;
      this.singleAnnounceEvent = null;
      this.pairAnnounceEvent = null;
      this.modal = null;

      if (this.players.some((p) => isInvalidHand(p.hand))) {
        this.cancelRound('Round cancelled: a player has no point cards, all 4 Jacks, or all same suit.');
        return;
      }

      const holder = this.currentRound % 4;
      this.bidState = {
        holder,
        challenger: -1,
        next: (holder + 1) % 4,
        out: [false, false, false, false],
        left: 4,
        bid: 0,
        stage: 'OPEN',
      };
      this.phase = 'BIDDING';
      this.advanceBiddingPrompt();
      this.emit(`Round ${this.currentRound + 1} started — Bidding begins.`);
    }

    cancelRound(reason) {
      this.resetHands();
      this.deck.push(...this.used);
      this.used = [];
      this.currentRound++;
      this.phase = 'ROUND_END';
      this.modal = { type: 'ROUND_CANCELLED', reason };
      this.emit(reason);
    }

    advanceBiddingPrompt() {
      const b = this.bidState;
      if (b.left <= 1) {
        if (b.bid === 0) {
          b.stage = 'LAST_PLAYER';
          this.activePlayer = b.holder;
          this.minBid = 16;
          return;
        }
        this.finishBidding(b.bid, b.holder);
        return;
      }
      if (b.challenger === -1) {
        while (b.out[b.next] || b.next === b.holder) b.next = (b.next + 1) % 4;
        b.challenger = b.next;
        b.next = (b.next + 1) % 4;
      }
      if (b.bid === 0) {
        b.stage = 'OPEN';
        this.activePlayer = b.holder;
        this.minBid = 16;
      } else {
        b.stage = 'CHALLENGER';
        this.activePlayer = b.challenger;
        this.minBid = b.bid + 1;
      }
    }

    submitBid(seat, value) {
      if (this.phase !== 'BIDDING' || seat !== this.activePlayer) return;
      const v = Number(value);
      if (v !== 0 && (v < this.minBid || v > 28)) return;
      const b = this.bidState;
      this.playerBids[seat] = v === 0 ? 'PASS' : v;

      if (b.stage === 'LAST_PLAYER') {
        if (v === 0) {
          this.cancelRound('All players passed! Round restarted.');
        } else {
          this.finishBidding(v, b.holder);
        }
        return;
      }

      if (b.stage === 'OPEN') {
        if (v === 0) {
          b.out[b.holder] = true;
          b.left--;
          b.holder = b.challenger;
          b.challenger = -1;
          this.advanceBiddingPrompt();
          this.emit();
        } else {
          b.bid = v;
          if (b.bid === 28) {
            this.finishBidding(28, b.holder);
            return;
          }
          this.advanceBiddingPrompt();
          this.emit();
        }
        return;
      }

      if (b.stage === 'CHALLENGER') {
        if (v === 0) {
          b.out[b.challenger] = true;
          b.left--;
          b.challenger = -1;
          this.advanceBiddingPrompt();
          this.emit();
        } else {
          b.bid = v;
          b.stage = 'HOLDER';
          this.activePlayer = b.holder;
          this.minBid = b.bid;
          this.emit();
        }
        return;
      }

      if (b.stage === 'HOLDER') {
        if (v === 0) {
          b.out[b.holder] = true;
          b.left--;
          b.holder = b.challenger;
          b.challenger = -1;
        } else {
          b.bid = v;
        }
        if (b.bid === 28) {
          this.finishBidding(28, b.holder);
          return;
        }
        this.advanceBiddingPrompt();
        this.emit();
      }
    }

    finishBidding(bid, bidder) {
      this.bid = bid;
      this.bidder = bidder;
      this.biddersTeam = bidder % 2;
      this.phase = 'SET_TRUMP';
      this.activePlayer = bidder;
      this.emit(`${this.players[bidder].name} won the bid at ${bid}.`);
    }

    submitTrump(seat, suite, reverse) {
      if (this.phase !== 'SET_TRUMP' || seat !== this.bidder) return;
      const isSeventh = suite === '7';
      this.trump = {
        suite,
        reverse: !isSeventh && !!reverse,
        effectiveReverse: !isSeventh && !!reverse,
        hidden: true,
        seventhCard: isSeventh,
        seventhCardId: null,
        seventhCardObj: null,
        bidderIndex: seat,
      };
      if (isSeventh) {
        this.seventhAnnounceEvent = {
          id: Date.now(),
          bidderName: this.players[seat].name,
        };
      }
      this.startDoublePhase();
    }

    startDoublePhase() {
      this.multiplier = 1;
      const def = 1 - this.biddersTeam;
      this.doubleQueue = [
        { stake: 2, seats: [def, def + 2] },
        { stake: 4, seats: [this.biddersTeam, this.biddersTeam + 2] },
        { stake: 6, seats: [def, def + 2] },
      ];
      const msg = this.trump.seventhCard
        ? `🔒 ${this.players[this.bidder].name} chose 7th-Card Trump! 10s to call Double...`
        : 'Trump set! 10s to call Double / Redouble / Full Set...';
      this.beginDoubleStage(0, msg);
    }

    beginDoubleStage(stageIdx, toastMsg) {
      this.clearDoubleTimer();
      this.doubleStage = stageIdx;
      const stage = this.doubleQueue[stageIdx];
      this.phase = 'ASK_DOUBLE';
      this.nextStake = stage.stake;
      this.doublePendingSeats = [...stage.seats];
      this.activePlayer = this.doublePendingSeats[0];
      const DURATION_MS = 10000;
      this.doubleDeadline = Date.now() + DURATION_MS;
      this.doubleTimer = setTimeout(() => {
        if (this.phase === 'ASK_DOUBLE' && this.doubleStage === stageIdx) {
          this.clearDoubleTimer();
          this.doublePendingSeats = [];
          this.dealRemainingAndCheckSingle();
        }
      }, DURATION_MS);
      this.emit(toastMsg);
    }

    submitDouble(seat, accepted) {
      if (this.phase !== 'ASK_DOUBLE' || !this.doublePendingSeats.includes(seat)) return;
      const stage = this.doubleQueue[this.doubleStage];
      const labels = { 2: 'Double', 4: 'Redouble', 6: 'Full Set' };
      if (accepted) {
        this.clearDoubleTimer();
        this.multiplier = stage.stake;
        this.doubleAnnounceEvent = {
          id: Date.now() + stage.stake,
          playerName: this.players[seat].name,
          label: labels[stage.stake],
          stake: stage.stake,
        };
        const nextStage = this.doubleStage + 1;
        if (nextStage >= this.doubleQueue.length) {
          this.doublePendingSeats = [];
          this.dealRemainingAndCheckSingle();
          return;
        }
        this.beginDoubleStage(nextStage);
      } else {
        this.doublePendingSeats = this.doublePendingSeats.filter((s) => s !== seat);
        if (this.doublePendingSeats.length === 0) {
          this.clearDoubleTimer();
          this.dealRemainingAndCheckSingle();
        } else {
          this.activePlayer = this.doublePendingSeats[0];
          this.emit();
        }
      }
    }

    dealRemainingAndCheckSingle() {
      this.clearDoubleTimer();
      this.doublePendingSeats = [];
      const isSeventh = this.trump.seventhCard;
      // Deal 2nd 4 cards unsorted first so index 6 is the exact 7th card dealt
      this.deal4(false);

      if (isSeventh) {
        const seventh = this.players[this.bidder].hand[6];
        this.trump.seventhCardId = seventh.id;
        this.trump.seventhCardObj = seventh;
        this.trump.suite = seventh.suite;
      }

      // Now sort all 4 players' 8-card hands for easy reading
      for (const p of this.players) sortHand(p.hand);

      if (this.players.some((p) => isInvalidHand(p.hand))) {
        this.cancelRound('Round cancelled: a player has no point cards, all 4 Jacks, or all same suit.');
        return;
      }

      if (this.trump.suite !== 'J') {
        const count = this.players[this.bidder].hand.filter((c) => c.suite === this.trump.suite).length;
        if ((!isSeventh && count === 0) || (isSeventh && count <= 1)) {
          this.cancelRound(
            isSeventh
              ? `Round cancelled: ${this.players[this.bidder].name}'s 7th card is their only trump card.`
              : `Round cancelled: ${this.players[this.bidder].name} has no cards of the trump suit.`
          );
          return;
        }
      }

      this.clearSingleTimer();
      this.singlePendingSeats = [0, 1, 2, 3].map((i) => (this.currentRound + i) % 4);
      this.phase = 'ASK_SINGLE';
      this.activePlayer = this.singlePendingSeats[0];
      const DURATION_MS = 10000;
      this.singleDeadline = Date.now() + DURATION_MS;
      this.singleTimer = setTimeout(() => {
        if (this.phase === 'ASK_SINGLE') {
          this.clearSingleTimer();
          this.singlePendingSeats = [];
          this.beginNormalPlay();
        }
      }, DURATION_MS);
      this.emit('Last 4 cards dealt! 10s to claim Single Hand (open to all)...');
    }

    submitSingleHand(seat, mode) {
      if (this.phase !== 'ASK_SINGLE' || !this.singlePendingSeats.includes(seat)) return;
      if (mode === 1 || mode === 2) {
        this.clearSingleTimer();
        this.singlePendingSeats = [];
        this.singlePlayer = seat;
        this.singleReverse = mode === 2;
        this.trump = {
          suite: 'J',
          reverse: this.singleReverse,
          effectiveReverse: this.singleReverse,
          hidden: false,
          seventhCard: false,
          seventhCardId: null,
          seventhCardObj: null,
          bidderIndex: seat,
        };
        this.singleAnnounceEvent = {
          id: Date.now(),
          playerName: this.players[seat].name,
          reverse: this.singleReverse,
        };
        this.phase = 'PLAY_SINGLE';
        this.trickNumber = 0;
        this.startTrick(seat);
        this.emit();
        return;
      }
      this.singlePendingSeats = this.singlePendingSeats.filter((s) => s !== seat);
      if (this.singlePendingSeats.length === 0) {
        this.clearSingleTimer();
        this.beginNormalPlay();
      } else {
        this.activePlayer = this.singlePendingSeats[0];
        this.emit();
      }
    }

    beginNormalPlay() {
      this.pairHolder = -1;
      if (this.trump.suite !== 'J') {
        for (let i = 0; i < 4; i++) {
          if (hasPair(this.players[i].hand, this.trump.suite)) {
            this.pairHolder = i;
            break;
          }
        }
      }
      this.phase = 'PLAY';
      this.trickNumber = 0;
      this.startTrick(this.currentRound % 4);
      this.emit('Play begins!');
    }

    startTrick(leader) {
      this.trickLeader = leader;
      this.trickWinner = leader;
      this.currentSuite = 'N';
      this.tableCards = [null, null, null, null];
      this.playedInTrick = 0;
      this.justOpenedTrump = false;
      this.trickResolveInfo = null;
      this.trump.effectiveReverse = this.trump.reverse;
      this.activePlayer = leader;
      this.checkSeventhAutoUnlock();
    }

    checkSeventhAutoUnlock() {
      if (
        this.phase === 'PLAY' &&
        this.trump.seventhCard &&
        this.trump.hidden &&
        this.activePlayer === this.trump.bidderIndex &&
        this.players[this.activePlayer].hand.length === 1
      ) {
        this.trump.effectiveReverse = false;
        this.trump.hidden = false;
        this.trumpRevealEvent = {
          id: Date.now(),
          playerName: this.players[this.activePlayer].name,
          suite: this.trump.suite,
          reverse: false,
        };
      }
    }

    getLockedCardId() {
      return this.trump && this.trump.seventhCard && this.trump.hidden ? this.trump.seventhCardId : null;
    }

    getLegalInfo(seat) {
      const hand = this.players[seat].hand;
      if (seat !== this.activePlayer || (this.phase !== 'PLAY' && this.phase !== 'PLAY_SINGLE')) {
        return { legalMoves: hand.map(() => false), reasons: hand.map(() => ''), canOpenTrump: false };
      }

      const lockedId = this.getLockedCardId();
      const firstPlay = this.justOpenedTrump ? this.trump.suite : this.currentSuite;
      const winningCard = this.playedInTrick > 0 ? this.tableCards[this.trickWinner] : null;
      const activeTrump = { ...this.trump, reverse: this.trump.effectiveReverse };

      const hasMatch = firstPlay !== 'N' && hand.some((c) => c.id !== lockedId && c.suite === firstPlay);
      const noMatch = firstPlay !== 'N' && !hasMatch;

      let restrictTrump =
        !activeTrump.hidden &&
        activeTrump.suite !== 'J' &&
        winningCard !== null &&
        winningCard.suite === activeTrump.suite &&
        firstPlay !== activeTrump.suite &&
        noMatch;

      if (restrictTrump) {
        const hasOther = hand.some((c) => c.id !== lockedId && !isForbiddenTrump(c, activeTrump, winningCard));
        if (!hasOther) restrictTrump = false;
      }

      const legalMoves = [];
      const reasons = [];
      for (const c of hand) {
        if (c.id === lockedId) {
          legalMoves.push(false);
          reasons.push('7th card is locked until trump is revealed');
        } else if (firstPlay !== 'N' && !noMatch && c.suite !== firstPlay) {
          legalMoves.push(false);
          reasons.push(`Must follow suit (${firstPlay})`);
        } else if (restrictTrump && isForbiddenTrump(c, activeTrump, winningCard)) {
          legalMoves.push(false);
          reasons.push(activeTrump.reverse ? 'Cannot over-trump in reverse mode' : 'Cannot under-trump');
        } else {
          legalMoves.push(true);
          reasons.push('');
        }
      }

      const canOpenTrump =
        this.phase === 'PLAY' && !this.justOpenedTrump && this.trump.hidden && firstPlay !== 'N' && noMatch;

      return { legalMoves, reasons, canOpenTrump };
    }

    openTrump(seat) {
      const { canOpenTrump } = this.getLegalInfo(seat);
      if (!canOpenTrump) return;
      this.trump.effectiveReverse = false;
      this.trump.hidden = false;
      this.justOpenedTrump = true;
      this.trumpRevealEvent = {
        id: Date.now(),
        playerName: this.players[seat].name,
        suite: this.trump.suite,
        reverse: this.trump.reverse,
      };
      this.emit();
    }

    playCard(seat, cardIndex) {
      const { legalMoves } = this.getLegalInfo(seat);
      if (!legalMoves[cardIndex]) return;

      const card = this.players[seat].hand.splice(cardIndex, 1)[0];
      this.tableCards[seat] = card;
      this.justOpenedTrump = false;

      if (this.playedInTrick === 0) {
        this.currentSuite = card.suite;
        this.trickWinner = seat;
      } else {
        const activeTrump = { ...this.trump, reverse: this.trump.effectiveReverse };
        if (!compareCards(this.tableCards[this.trickWinner], card, activeTrump)) {
          this.trickWinner = seat;
        }
      }
      this.playedInTrick++;

      if (
        this.phase === 'PLAY' &&
        seat === this.pairHolder &&
        this.pairTeam === -1 &&
        card.suite === this.trump.suite &&
        (card.priority === 3 || card.priority === 2)
      ) {
        if (this.trump.hidden) {
          this.pairHolder = -1;
        } else {
          this.pairTeam = seat % 2;
          this.pairAnnounceEvent = {
            id: Date.now(),
            playerName: this.players[seat].name,
            suite: this.trump.suite,
            target: this.getEffectiveTarget(),
            activeNow: this.handsWon[this.pairTeam] > 0,
          };
        }
      }

      const expectedCards = this.phase === 'PLAY_SINGLE' ? 3 : 4;
      if (this.playedInTrick < expectedCards) {
        let next = (seat + 1) % 4;
        if (this.phase === 'PLAY_SINGLE' && next === (this.singlePlayer + 2) % 4) {
          next = (next + 1) % 4;
        }
        this.activePlayer = next;
        this.checkSeventhAutoUnlock();
        this.emit();
        return;
      }

      // Pause briefly in TRICK_RESOLVE so players see the 4th card and winning animation
      const trickCards = [];
      let pts = 0;
      for (let i = 0; i < 4; i++) {
        const c = this.tableCards[(this.trickLeader + i) % 4];
        if (c) {
          trickCards.push(c);
          pts += c.point;
        }
      }

      this.pendingTrickCards = trickCards;
      this.pendingPrevPhase = this.phase;
      this.phase = 'TRICK_RESOLVE';
      this.trickResolveInfo = {
        winner: this.trickWinner,
        winnerName: this.players[this.trickWinner].name,
        points: pts,
        sweeping: false,
      };
      this.emit();

      // Trigger sweep animation at 1.05s, then advance at 1.5s
      this.resolveTimer = setTimeout(() => {
        if (this.trickResolveInfo) {
          this.trickResolveInfo = { ...this.trickResolveInfo, sweeping: true };
          this.emit();
        }
        this.resolveTimer = setTimeout(() => this.completeTrickResolve(), 450);
      }, 1050);
    }

    completeTrickResolve() {
      this.resolveTimer = null;
      const trickCards = this.pendingTrickCards || [];
      const prevPhase = this.pendingPrevPhase;
      const winner = this.trickWinner;

      this.used.push(...trickCards);
      this.lastTrick = trickCards;
      this.trickResolveInfo = null;

      if (prevPhase === 'PLAY_SINGLE') {
        this.trickNumber++;
        if (winner !== this.singlePlayer) {
          this.finishSingleHand(false);
          return;
        }
        if (this.trickNumber >= 8) {
          this.finishSingleHand(true);
          return;
        }
        this.phase = 'PLAY_SINGLE';
        this.startTrick(winner);
        this.emit();
        return;
      }

      this.handsWon[winner % 2]++;
      for (const c of trickCards) this.roundPoints[winner % 2] += c.point;
      this.trickNumber++;
      if (this.trickNumber === 8 && this.settings && this.settings.lastTrickPoint) {
        this.roundPoints[winner % 2] += 1;
      }

      if (this.trickNumber < 8) {
        this.phase = 'PLAY';
        this.startTrick(winner);
        this.emit();
      } else {
        this.finishNormalRound();
      }
    }

    finishSingleHand(won) {
      this.resetHands();
      this.deck.push(...this.used);
      this.used = [];
      const team = this.singlePlayer % 2;
      this.score[team] += won ? 3 : -3;
      this.currentRound++;
      this.phase = 'ROUND_END';
      const label = this.singleReverse ? 'Reverse Single Hand' : 'Single Hand';
      this.modal = {
        type: 'ROUND_END',
        celebrate: won,
        title: `${this.players[this.singlePlayer].name} ${won ? 'won' : 'lost'} ${label}!`,
        details: `Stake: ${won ? '+3' : '-3'} points · Score: T0 ${this.score[0]} : ${this.score[1]} T1`,
      };
      this.emit();
    }

    finishNormalRound() {
      this.deck.push(...this.used);
      this.used = [];
      if (this.trump.hidden) {
        this.currentRound++;
        this.phase = 'ROUND_END';
        this.modal = {
          type: 'ROUND_CANCELLED',
          reason: 'Round cancelled: trump was never opened during the round.',
        };
        this.emit();
        return;
      }

      let target = this.bid;
      if (this.pairTeam !== -1 && this.handsWon[this.pairTeam] > 0) {
        target = this.pairTeam === this.biddersTeam ? Math.max(16, target - 4) : Math.min(28, target + 4);
      }

      const won = this.roundPoints[this.biddersTeam] >= target;
      if (won) {
        this.score[this.biddersTeam] += this.multiplier;
        if (this.handsWon[this.biddersTeam] === 8) this.score[this.biddersTeam]++;
      } else {
        this.score[this.biddersTeam] -= this.multiplier;
        if (this.handsWon[this.biddersTeam] === 0) this.score[this.biddersTeam]--;
      }

      this.currentRound++;
      this.phase = 'ROUND_END';
      this.modal = {
        type: 'ROUND_END',
        celebrate: won,
        title: `Team ${this.biddersTeam} ${won ? 'won' : 'lost'} the round!`,
        details: `Target: ${target} · Points: ${this.roundPoints[this.biddersTeam]} : ${this.roundPoints[1 - this.biddersTeam]} · Stake: ${this.multiplier}x · Score: T0 ${this.score[0]} : ${this.score[1]} T1`,
      };
      this.emit();
    }

    continueAfterRound() {
      if (this.phase === 'ROUND_END') {
        this.startRound();
      } else if (this.phase === 'MATCH_OVER') {
        this.startGame();
      }
    }

    getEffectiveTarget() {
      let target = this.bid;
      if (this.pairTeam !== -1 && this.handsWon[this.pairTeam] > 0) {
        target = this.pairTeam === this.biddersTeam ? Math.max(16, target - 4) : Math.min(28, target + 4);
      }
      return target;
    }

    getStateForSeat(seat) {
      const { legalMoves, reasons, canOpenTrump } = this.getLegalInfo(seat);
      const lockedId = this.getLockedCardId();
      const showSeventhNotice =
        this.trump &&
        this.trump.seventhCard &&
        this.trump.hidden &&
        seat === this.trump.bidderIndex &&
        this.trump.seventhCardObj;

      return {
        seat,
        phase: this.phase,
        currentRound: this.currentRound,
        maxRounds: this.maxRounds,
        numberOfShuffles: this.numberOfShuffles,
        score: [...this.score],
        bid: this.phase === 'BIDDING' && this.bidState ? this.bidState.bid : this.bid,
        target: this.phase === 'BIDDING' && this.bidState ? this.bidState.bid : this.getEffectiveTarget(),
        bidder: this.phase === 'BIDDING' && this.bidState ? this.bidState.holder : this.bidder,
        bidHolder: this.bidState ? this.bidState.holder : -1,
        playerBids: [...(this.playerBids || [null, null, null, null])],
        minBid: this.minBid || 16,
        multiplier: this.multiplier,
        nextStake: this.nextStake || 2,
        doubleEligibleSeats: this.phase === 'ASK_DOUBLE' ? [...(this.doublePendingSeats || [])] : [],
        doubleRemainingMs: this.phase === 'ASK_DOUBLE' && this.doubleDeadline ? Math.max(0, this.doubleDeadline - Date.now()) : 0,
        singleEligibleSeats: this.phase === 'ASK_SINGLE' ? [...(this.singlePendingSeats || [])] : [],
        singleRemainingMs: this.phase === 'ASK_SINGLE' && this.singleDeadline ? Math.max(0, this.singleDeadline - Date.now()) : 0,
        handsWon: [...this.handsWon],
        roundPoints: [...this.roundPoints],
        pairTeam: this.pairTeam,
        activePlayer: this.activePlayer,
        singlePlayer: this.singlePlayer,
        singleReverse: this.singleReverse,
        roomCode: this.roomCode,
        players: this.players.map((p, idx) => ({
          index: idx,
          name: p.name,
          cardCount: p.hand.length,
          disconnected: !!p.disconnected,
          hand: idx === seat ? p.hand : null,
        })),
        tableCards: this.tableCards,
        trickResolveInfo: this.trickResolveInfo,
        trumpRevealEvent: this.trumpRevealEvent,
        seventhAnnounceEvent: this.seventhAnnounceEvent,
        doubleAnnounceEvent: this.doubleAnnounceEvent,
        singleAnnounceEvent: this.singleAnnounceEvent,
        pairAnnounceEvent: this.pairAnnounceEvent,
        settings: { ...this.settings },
        trump: this.trump
          ? {
              hidden: this.trump.hidden,
              suite: this.trump.hidden ? null : this.trump.suite,
              reverse: this.trump.hidden ? false : this.trump.reverse,
              seventhCard: this.trump.seventhCard,
            }
          : null,
        lockedCardId: seat === this.bidder ? lockedId : null,
        seventhNotice: showSeventhNotice ? this.trump.seventhCardObj : null,
        legalMoves,
        reasons,
        canOpenTrump,
        canViewLastHand: this.phase === 'PLAY' && this.lastTrick.length === 4,
        lastTrick: this.phase === 'PLAY' ? this.lastTrick : [],
        modal: this.modal,
      };
    }
  }

  global.Card29Engine = Card29Engine;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = Card29Engine;
  }
})(typeof window !== 'undefined' ? window : globalThis);
