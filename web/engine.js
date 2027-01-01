// Exact JS mirror of the Java Card 29 engine (event-driven for online/GUI play)
(function (global) {
  const FACES = ['J', '9', 'A', 'T', 'K', 'Q', '8', '7'];
  const POINTS = [3, 2, 1, 1, 0, 0, 0, 0];
  const SUITES = ['S', 'D', 'C', 'H'];

  function createCard(n) {
    return {
      id: n,
      face: FACES[n % 8],
      suite: SUITES[Math.floor(n / 8)],
      point: POINTS[n % 8],
      priority: 7 - (n % 8),
    };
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
    constructor(playerNames, onUpdate, onToast) {
      this.players = playerNames.map((name, i) => ({ index: i, name, hand: [] }));
      this.onUpdate = onUpdate || (() => {});
      this.onToast = onToast || (() => {});
      this.maxRounds = 24;
      this.numberOfShuffles = 3;
      this.startGame();
    }

    startGame() {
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

    deal4() {
      for (let i = 0; i < 4; i++) {
        const p = this.players[(i + this.currentRound) % 4];
        p.hand.push(...this.deck.splice(0, 4));
      }
    }

    emit(toastMsg) {
      if (toastMsg) this.onToast(toastMsg);
      this.onUpdate(this);
    }

    startRound() {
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
      this.deal4();

      this.used = [];
      this.lastTrick = [];
      this.tableCards = [null, null, null, null];
      this.trump = null;
      this.bid = 0;
      this.bidder = -1;
      this.multiplier = 1;
      this.handsWon = [0, 0];
      this.roundPoints = [0, 0];
      this.pairHolder = -1;
      this.pairTeam = -1;
      this.singlePlayer = -1;
      this.singleReverse = false;
      this.modal = null;

      if (this.players.some((p) => isInvalidHand(p.hand))) {
        this.cancelRound('Round cancelled: a player has no point cards, all 4 Jacks, or all same suit.');
        return;
      }

      // Initialize Bidder state machine (matches Bidder.java)
      const holder = this.currentRound % 4;
      this.bidState = {
        holder,
        challenger: -1,
        next: (holder + 1) % 4,
        out: [false, false, false, false],
        left: 4,
        bid: 0,
        stage: 'OPEN', // OPEN | CHALLENGER | HOLDER | LAST_PLAYER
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
      const name = this.players[seat].name;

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
          this.emit(`${name} passed.`);
        } else {
          b.bid = v;
          if (b.bid === 28) {
            this.finishBidding(28, b.holder);
            return;
          }
          this.advanceBiddingPrompt();
          this.emit(`${name} bid ${v}.`);
        }
        return;
      }

      if (b.stage === 'CHALLENGER') {
        if (v === 0) {
          b.out[b.challenger] = true;
          b.left--;
          b.challenger = -1;
          this.advanceBiddingPrompt();
          this.emit(`${name} passed.`);
        } else {
          b.bid = v;
          b.stage = 'HOLDER';
          this.activePlayer = b.holder;
          this.minBid = b.bid;
          this.emit(`${name} bid ${v}.`);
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
        this.emit(v === 0 ? `${name} passed.` : `${name} held at ${v}.`);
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

      this.deal4();

      if (isSeventh) {
        const seventh = this.players[this.bidder].hand[6];
        this.trump.seventhCardId = seventh.id;
        this.trump.seventhCardObj = seventh;
        this.trump.suite = seventh.suite;
      }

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

      // Single Hand phase
      this.singleAskOrder = [0, 1, 2, 3].map((i) => (this.currentRound + i) % 4);
      this.singleAskIdx = 0;
      this.phase = 'ASK_SINGLE';
      this.activePlayer = this.singleAskOrder[0];
      this.emit('All 8 cards dealt. Checking for Single Hand...');
    }

    submitSingleHand(seat, mode) {
      // mode: 0 = no, 1 = normal single, 2 = reverse single
      if (this.phase !== 'ASK_SINGLE' || seat !== this.activePlayer) return;
      if (mode === 1 || mode === 2) {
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
        this.phase = 'PLAY_SINGLE';
        this.startTrick(seat);
        this.emit(
          `${this.players[seat].name} declared ${this.singleReverse ? 'Reverse ' : ''}Single Hand (3 pts)!`
        );
        return;
      }
      this.singleAskIdx++;
      if (this.singleAskIdx < 4) {
        this.activePlayer = this.singleAskOrder[this.singleAskIdx];
        this.emit();
      } else {
        this.startDoublePhase();
      }
    }

    startDoublePhase() {
      this.multiplier = 1;
      const def = 1 - this.biddersTeam;
      this.doubleQueue = [
        { stake: 2, seats: [def, def + 2] },
        { stake: 4, seats: [this.biddersTeam, this.biddersTeam + 2] },
        { stake: 6, seats: [def, def + 2] },
      ];
      this.doubleStage = 0;
      this.doubleSeatPos = 0;
      this.phase = 'ASK_DOUBLE';
      this.activePlayer = this.doubleQueue[0].seats[0];
      this.nextStake = 2;
      this.emit('Checking for Double / Redouble / Full Set...');
    }

    submitDouble(seat, accepted) {
      if (this.phase !== 'ASK_DOUBLE' || seat !== this.activePlayer) return;
      const stage = this.doubleQueue[this.doubleStage];
      const labels = { 2: 'Double', 4: 'Redouble', 6: 'Full Set' };
      if (accepted) {
        this.multiplier = stage.stake;
        this.doubleStage++;
        this.doubleSeatPos = 0;
        if (this.doubleStage >= this.doubleQueue.length) {
          this.beginNormalPlay();
          this.emit(`${this.players[seat].name} called ${labels[stage.stake]} (${stage.stake} pts)!`);
          return;
        }
        this.nextStake = this.doubleQueue[this.doubleStage].stake;
        this.activePlayer = this.doubleQueue[this.doubleStage].seats[0];
        this.emit(`${this.players[seat].name} called ${labels[stage.stake]} (${stage.stake} pts)!`);
      } else {
        this.doubleSeatPos++;
        if (this.doubleSeatPos < stage.seats.length) {
          this.activePlayer = stage.seats[this.doubleSeatPos];
          this.emit();
        } else {
          this.beginNormalPlay();
        }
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
      }
    }

    getLockedCardId() {
      return this.trump && this.trump.seventhCard && this.trump.hidden ? this.trump.seventhCardId : null;
    }

    getLegalInfo(seat) {
      const hand = this.players[seat].hand;
      if (seat !== this.activePlayer || (this.phase !== 'PLAY' && this.phase !== 'PLAY_SINGLE')) {
        return { legalMoves: hand.map(() => false), canOpenTrump: false };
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

      const legalMoves = hand.map(
        (c) =>
          c.id !== lockedId &&
          (firstPlay === 'N' || noMatch || c.suite === firstPlay) &&
          (!restrictTrump || !isForbiddenTrump(c, activeTrump, winningCard))
      );

      const canOpenTrump =
        this.phase === 'PLAY' && !this.justOpenedTrump && this.trump.hidden && firstPlay !== 'N' && noMatch;

      return { legalMoves, canOpenTrump };
    }

    openTrump(seat) {
      const { canOpenTrump } = this.getLegalInfo(seat);
      if (!canOpenTrump) return;
      this.trump.effectiveReverse = false;
      this.trump.hidden = false;
      this.justOpenedTrump = true;
      const label = this.trump.suite === 'J' ? 'No Trump (J)' : this.trump.suite;
      this.emit(
        `${this.players[seat].name} opened Trump: ${label}${this.trump.reverse ? ' (Reversed from next trick)' : ''}!`
      );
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

      // Automatic Pair check in normal play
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
          this.onToast(`${this.players[seat].name} revealed the Pair (K+Q) of trump (${this.trump.suite})!`);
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

      // Trick finished
      const trickCards = [];
      for (let i = 0; i < 4; i++) {
        const c = this.tableCards[(this.trickLeader + i) % 4];
        if (c) trickCards.push(c);
      }
      this.used.push(...trickCards);
      this.lastTrick = trickCards;

      const winner = this.trickWinner;
      if (this.phase === 'PLAY_SINGLE') {
        this.trickNumber = (this.trickNumber || 0) + 1;
        if (winner !== this.singlePlayer) {
          this.finishSingleHand(false);
          return;
        }
        if (this.trickNumber >= 8) {
          this.finishSingleHand(true);
          return;
        }
        this.startTrick(winner);
        this.emit(`Trick won by ${this.players[winner].name}.`);
        return;
      }

      // Normal trick scoring
      this.handsWon[winner % 2]++;
      for (const c of trickCards) this.roundPoints[winner % 2] += c.point;
      this.trickNumber++;

      if (this.trickNumber < 8) {
        this.startTrick(winner);
        this.emit(`Trick won by ${this.players[winner].name}.`);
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

    // Sanitized per-seat snapshot (hides other players' cards & private 7th card)
    getStateForSeat(seat) {
      const { legalMoves, canOpenTrump } = this.getLegalInfo(seat);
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
        score: [...this.score],
        bid: this.bid,
        bidder: this.bidder,
        minBid: this.minBid || 16,
        multiplier: this.multiplier,
        nextStake: this.nextStake || 2,
        handsWon: [...this.handsWon],
        activePlayer: this.activePlayer,
        singlePlayer: this.singlePlayer,
        singleReverse: this.singleReverse,
        players: this.players.map((p, idx) => ({
          index: idx,
          name: p.name,
          cardCount: p.hand.length,
          hand: idx === seat ? p.hand : null,
        })),
        tableCards: this.tableCards,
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
        canOpenTrump,
        canViewLastHand: this.phase === 'PLAY' && this.lastTrick.length === 4,
        lastTrick: this.phase === 'PLAY' ? this.lastTrick : [],
        modal: this.modal,
      };
    }
  }

  global.Card29Engine = Card29Engine;
})(window);
