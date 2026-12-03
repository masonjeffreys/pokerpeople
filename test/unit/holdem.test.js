'use strict';

// Rules coverage for standard No-Limit Texas Hold'em.
// Blinds are 5/10 and every player starts with 100 chips unless a test says otherwise.
// Note: an action's amount is the chips a player adds now, not their total bet for the street.

const Code = require('@hapi/code');
const Lab = require('@hapi/lab');

const { expect } = Code;
const { describe, it } = exports.lab = Lab.script();

const Table = require('../../src/table');
const Repo = require('../../src/repo');
const Orchestrator = require('../../src/orchestrator');
const Utils = require('../../src/utils');

const gameConfig = {
    startingChips: 100,
    smallBlindAmount: 5
};

const games = [];
const users = [];
let gameCounter = 0;

// ---------- helpers ----------

function newGame(playerCount = 4) {
    gameCounter += 1;
    const game = Repo.createGame(Table(), gameConfig, 'holdem-' + gameCounter, games);
    for (let i = 0; i < playerCount; i++) {
        const user = Repo.getOrCreateUser({ firstName: 'Player', lastName: String(i) }, users);
        Orchestrator.addPlayerToGame(game, user);
    }
    return game;
}

function startedGame(playerCount = 4) {
    const game = newGame(playerCount);
    Orchestrator.startGame(game);
    return game;
}

function active(game) {
    return game.players[game.table.activeIndex];
}

function act(game, action, amount) {
    const player = active(game);
    switch (action) {
        case 'check': return Orchestrator.actionCheck(game, player);
        case 'call': return Orchestrator.actionCall(game, player);
        case 'fold': return Orchestrator.actionFold(game, player);
        case 'bet': return Orchestrator.actionBet(game, player, amount);
        case 'allIn': return Orchestrator.actionAllIn(game, player);
        default: throw new Error('Unknown action ' + action);
    }
}

function options(game, player = active(game)) {
    return Utils.getOptions(game.status, game.players, player, game.table);
}

// Put a known board on top of the deck. Call before the flop is dealt.
function stackBoard(game, board) {
    const [f1, f2, f3, turn, river] = board;
    game.deck.cards.unshift('burn1', f1, f2, f3, 'burn2', turn, 'burn3', river);
    // Swap out any hole card that now clashes with the board.
    const used = new Set(board.concat(game.players.flatMap(p => p.hand)));
    const spares = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A']
        .flatMap(rank => ['c', 'd', 'h', 's'].map(suit => rank + suit))
        .filter(card => !used.has(card));
    game.players.forEach(p => {
        p.hand = p.hand.map(card => board.includes(card) ? spares.pop() : card);
    });
}

function setHands(game, hands) {
    Object.keys(hands).forEach(index => {
        game.players[index].hand = hands[index];
    });
}

// Everyone still able to act checks until the hand reaches showdown.
function checkDown(game) {
    let guard = 0;
    while (game.table.street !== 'showdown') {
        if (guard++ > 50) {
            throw new Error('Hand did not reach showdown');
        }
        if (game.status === 'auto-advance' || game.table.activeIndex === null || game.table.activeIndex === undefined) {
            Orchestrator.advanceGame(game);
        } else {
            act(game, 'check');
        }
    }
}

function totalPot(game) {
    return game.table.pots.reduce((sum, pot) => sum + Utils.potTotal(pot), 0);
}

function chipsOf(game) {
    return game.players.map(p => p.chips);
}

// Deterministic random numbers so a failing run can be reproduced.
function seededRandom(seed) {
    return function () {
        seed |= 0;
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// Seats for a 4-player first hand: 0 = dealer, 1 = small blind, 2 = big blind, 3 = under the gun.

// ---------- dealing and blinds ----------

describe('Dealing and blinds', () => {

    it('deals two unique cards to every player from one deck', () => {
        const game = startedGame(4);
        const dealt = game.players.flatMap(p => p.hand);
        expect(dealt.length).to.equal(8);
        expect(new Set(dealt).size).to.equal(8);
        expect(game.deck.cardCount()).to.equal(44);
        dealt.forEach(card => expect(game.deck.cards).to.not.include(card));
    });

    it('posts the small and big blinds left of the button', () => {
        const game = startedGame(4);
        expect(game.players[0].button).to.be.true();
        expect(game.players[1].smallBlind).to.be.true();
        expect(game.players[2].bigBlind).to.be.true();
        expect(chipsOf(game)).to.equal([100, 95, 90, 100]);
        expect(totalPot(game)).to.equal(15);
    });

    it('starts preflop action with the player under the gun', () => {
        const game = startedGame(4);
        expect(game.table.street).to.equal('preflop');
        expect(game.table.activeIndex).to.equal(3);
        expect(game.table.minRaise).to.equal(10);
    });

    it('moves the button and blinds one seat each hand', () => {
        const game = startedGame(4);
        act(game, 'fold');
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), true);
        Orchestrator.nextHand(game);
        expect(game.table.dealerPosition).to.equal(1);
        expect(game.players[2].smallBlind).to.be.true();
        expect(game.players[3].bigBlind).to.be.true();
        expect(game.table.activeIndex).to.equal(0);
    });

    it('skips busted players for the button, blinds and cards', () => {
        const game = startedGame(4);
        act(game, 'fold');
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), true);
        game.players[1].chips = 0;
        game.players[1].gameState = 'OUT';
        Orchestrator.nextHand(game);
        expect(game.table.dealerPosition).to.equal(2);
        expect(game.players[3].smallBlind).to.be.true();
        expect(game.players[0].bigBlind).to.be.true();
        expect(game.players[1].hand).to.equal([]);
        expect(game.table.activeIndex).to.equal(2);
    });
});

describe('Heads-up play', () => {

    it('puts the button on the small blind, who acts first before the flop and last after it', () => {
        const game = startedGame(2);
        expect(game.players[0].button).to.be.true();
        expect(game.players[0].smallBlind).to.be.true();
        expect(game.players[1].bigBlind).to.be.true();
        expect(chipsOf(game)).to.equal([95, 90]);
        expect(game.table.activeIndex).to.equal(0);
        act(game, 'call');
        expect(game.table.street).to.equal('preflop'); // big blind still has the option
        act(game, 'check');
        expect(game.table.street).to.equal('flop');
        expect(game.table.activeIndex).to.equal(1);
    });
});

// ---------- betting ----------

describe('Betting rounds', () => {

    it('gives the big blind the option when everyone limps', () => {
        const game = startedGame(4);
        act(game, 'call'); // UTG
        act(game, 'call'); // dealer
        act(game, 'call'); // small blind completes
        expect(game.table.street).to.equal('preflop');
        expect(game.table.activeIndex).to.equal(2);
        const opts = options(game);
        expect(opts.check).to.be.true();
        expect(opts.bet).to.exist();
        act(game, 'check');
        expect(game.table.street).to.equal('flop');
    });

    it('lets the big blind raise a limped pot and reopens the action', () => {
        const game = startedGame(4);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'bet', 20);
        expect(game.table.street).to.equal('preflop');
        expect(game.table.activeIndex).to.equal(3);
        expect(options(game).call).to.equal(20);
    });

    it('deals flop, turn and river with a burn card before each', () => {
        const game = startedGame(4);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        expect(game.table.commonCards.length).to.equal(3);
        expect(game.table.burnedCards.length).to.equal(1);
        expect(game.table.activeIndex).to.equal(1); // first player left of the button
        for (let i = 0; i < 4; i++) act(game, 'check');
        expect(game.table.street).to.equal('turn');
        expect(game.table.commonCards.length).to.equal(4);
        for (let i = 0; i < 4; i++) act(game, 'check');
        expect(game.table.street).to.equal('river');
        expect(game.table.commonCards.length).to.equal(5);
        expect(game.table.burnedCards.length).to.equal(3);
        const allCards = game.table.commonCards.concat(game.players.flatMap(p => p.hand));
        expect(new Set(allCards).size).to.equal(13);
    });

    it('skips folded players after the flop', () => {
        const game = startedGame(4);
        act(game, 'fold'); // UTG
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        expect(game.table.activeIndex).to.equal(1);
        act(game, 'check');
        expect(game.table.activeIndex).to.equal(2);
        act(game, 'check');
        expect(game.table.activeIndex).to.equal(0);
    });

    it('tracks the minimum raise through raises and re-raises', () => {
        const game = startedGame(4);
        act(game, 'bet', 30); // UTG raises to 30 (a 20 raise)
        expect(game.table.minRaise).to.equal(20);
        act(game, 'bet', 70); // dealer re-raises to 70 (a 40 raise)
        expect(game.table.minRaise).to.equal(40);
        // Small blind has 5 in and needs 65 to call; 100 total would only be a 35 raise.
        expect(() => act(game, 'bet', 100)).to.throw(/Not a big enough raise/);
    });

    it('resets the minimum raise to the big blind on each new street', () => {
        const game = startedGame(4);
        act(game, 'bet', 30);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        expect(game.table.street).to.equal('flop');
        expect(game.table.minRaise).to.equal(10);
    });

    it('rejects a bet of zero or of exactly the call amount', () => {
        const game = startedGame(4);
        expect(() => act(game, 'bet', 0)).to.throw(/check/);
        expect(() => act(game, 'bet', 10)).to.throw(/call/);
    });

    it('does not accept a bet larger than the player\'s stack', () => {
        const game = startedGame(4);
        act(game, 'bet', 500);
        expect(game.players[3].chips).to.equal(100);
        expect(game.table.activeIndex).to.equal(3);
        expect(game.players[3].error).to.exist();
    });

    it('lets a short stack go all in for less than a full raise', () => {
        const game = startedGame(4);
        act(game, 'bet', 70); // UTG raises to 70
        act(game, 'allIn'); // dealer all in for 100: only a 30 raise
        expect(game.players[0].handState).to.equal('ALLIN');
        expect(game.players[0].chips).to.equal(0);
        expect(game.table.minRaise).to.equal(60);
    });
});

describe('Action options', () => {

    it('offers check, bet and all-in, but not call, when nobody has bet', () => {
        const game = startedGame(4);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        const opts = options(game);
        expect(opts.check).to.be.true();
        expect(opts.call).to.not.exist();
        expect(opts.bet).to.equal([10, 90]);
        expect(opts.allIn).to.equal(90);
    });

    it('offers call and a raise range when facing a bet', () => {
        const game = startedGame(4);
        const opts = options(game);
        expect(opts.fold).to.be.true();
        expect(opts.check).to.not.exist();
        expect(opts.call).to.equal(10);
        expect(opts.bet).to.equal([20, 100]);
        expect(opts.allIn).to.equal(100);
    });

    it('offers only fold or all-in when a player cannot cover the call', () => {
        const game = startedGame(4);
        game.players[3].chips = 8;
        const opts = options(game);
        expect(opts.fold).to.be.true();
        expect(opts.call).to.not.exist();
        expect(opts.check).to.not.exist();
        expect(opts.allIn).to.equal(8);
    });

    it('only asks for a muck decision when everyone else folds', () => {
        const game = startedGame(4);
        act(game, 'fold');
        act(game, 'fold');
        act(game, 'fold');
        expect(game.status).to.equal('muck-check');
        expect(options(game)).to.equal({ muck: true });
    });
});

// ---------- winning ----------

describe('Winning a hand', () => {

    it('awards the blinds to the big blind when everyone folds', () => {
        const game = startedGame(4);
        act(game, 'fold');
        act(game, 'fold');
        act(game, 'fold');
        expect(game.table.activeIndex).to.equal(2);
        Orchestrator.actionMuck(game, active(game), true);
        expect(game.status).to.equal('hand-complete');
        expect(game.results[0][0].winning_hand).to.equal('hidden');
        expect(game.results[0][0].amount).to.equal(15);
        expect(chipsOf(game)).to.equal([100, 95, 105, 100]);
    });

    it('shows the winning hand when the winner chooses not to muck', () => {
        const game = startedGame(4);
        setHands(game, { 2: ['Ac', 'As'] });
        act(game, 'fold');
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), false);
        expect(game.results[0][0].winning_hand).to.not.equal('hidden');
    });

    it('gives the pot to the best hand at showdown', () => {
        const game = startedGame(4);
        setHands(game, {
            0: ['Kd', 'Kh'],
            1: ['7s', '7d'],
            2: ['Qc', 'Jc'], // makes a flush
            3: ['Ah', '2s']
        });
        stackBoard(game, ['Ac', '9c', '4c', 'Ks', '8d']);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        checkDown(game);
        expect(game.status).to.equal('hand-complete');
        expect(game.results[0].length).to.equal(1);
        expect(game.results[0][0].winner_id).to.equal(game.players[2].id);
        expect(game.results[0][0].winning_hand).to.match(/Flush/);
        expect(chipsOf(game)).to.equal([90, 90, 130, 90]);
    });

    it('uses the kicker to break a tie between equal pairs', () => {
        const game = startedGame(4);
        setHands(game, {
            1: ['As', 'Kc'],
            2: ['Ah', 'Qd']
        });
        stackBoard(game, ['Ad', '7c', '4s', '9h', '2d']);
        act(game, 'fold'); // UTG
        act(game, 'fold'); // dealer
        act(game, 'call'); // small blind completes
        act(game, 'check');
        checkDown(game);
        expect(game.results[0].length).to.equal(1);
        expect(game.results[0][0].winner_id).to.equal(game.players[1].id);
        expect(chipsOf(game)).to.equal([100, 110, 90, 100]);
    });

    it('splits the pot evenly when the board plays', () => {
        const game = startedGame(4);
        stackBoard(game, ['Ah', 'Kh', 'Qh', 'Jh', 'Th']);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        checkDown(game);
        expect(game.results[0].length).to.equal(4);
        expect(chipsOf(game)).to.equal([100, 100, 100, 100]);
    });

    it('gives an odd chip in a split pot to the first winner left of the button', () => {
        const game = startedGame(4);
        stackBoard(game, ['Ah', 'Kh', 'Qh', 'Jh', 'Th']);
        act(game, 'call'); // UTG
        act(game, 'fold'); // dealer
        act(game, 'fold'); // small blind leaves 5 dead in the pot
        act(game, 'check'); // big blind
        checkDown(game);
        // Pot is 25, split two ways. Big blind is first left of the button.
        expect(chipsOf(game)).to.equal([100, 95, 103, 102]);
        chipsOf(game).forEach(chips => expect(Number.isInteger(chips)).to.be.true());
    });

    it('builds a side pot when a short stack is all in and others keep betting', () => {
        const game = startedGame(4);
        game.players[1].chips = 25; // small blind has 30 in total, 5 already posted
        setHands(game, {
            0: ['Qc', 'Qs'],
            1: ['Ac', 'As'],
            2: ['Kc', 'Ks']
        });
        stackBoard(game, ['2d', '7h', '9c', '3s', '5d']);
        act(game, 'fold'); // UTG
        act(game, 'bet', 30); // dealer raises to 30
        act(game, 'allIn'); // small blind all in for 30 total
        act(game, 'call'); // big blind calls 30
        expect(game.table.street).to.equal('flop');
        expect(game.table.activeIndex).to.equal(2); // all-in small blind is skipped
        act(game, 'bet', 20); // big blind bets 20
        act(game, 'call'); // dealer calls
        expect(game.table.street).to.equal('turn');
        checkDown(game);
        // Main pot 90 to the aces, side pot 40 to the kings.
        expect(game.results.length).to.equal(2);
        expect(game.results[0][0].winner_id).to.equal(game.players[1].id);
        expect(game.results[0][0].amount).to.equal(90);
        expect(game.results[1][0].winner_id).to.equal(game.players[2].id);
        expect(game.results[1][0].amount).to.equal(40);
        expect(chipsOf(game)).to.equal([50, 90, 90, 100]);
    });

    it('returns an uncalled bet to the player who made it', () => {
        const game = startedGame(4);
        game.players[3].chips = 20; // UTG can only put in 20
        act(game, 'allIn'); // UTG all in for 20
        act(game, 'bet', 60); // dealer raises to 60
        act(game, 'fold'); // small blind
        act(game, 'fold'); // big blind
        // Only 20 of the dealer's 60 can be called; the extra 40 goes straight back.
        expect(game.players[0].chips).to.equal(80);
        expect(totalPot(game)).to.equal(55);
    });

    it('marks a busted player out and ends the game when one player is left', () => {
        const game = startedGame(2);
        setHands(game, { 0: ['Ac', 'As'], 1: ['Kc', 'Ks'] });
        stackBoard(game, ['2d', '7h', '9c', '3s', '5d']);
        act(game, 'allIn');
        act(game, 'allIn');
        checkDown(game);
        expect(chipsOf(game)).to.equal([200, 0]);
        expect(game.players[1].gameState).to.equal('OUT');
        expect(game.status).to.equal('complete');
    });
});

// ---------- flow between hands ----------

describe('Moving between hands', () => {

    it('resets the table for a new hand', () => {
        const game = startedGame(4);
        act(game, 'call');
        act(game, 'call');
        act(game, 'call');
        act(game, 'check');
        checkDown(game);
        Orchestrator.nextHand(game);
        expect(game.status).to.equal('in-progress');
        expect(game.table.street).to.equal('preflop');
        expect(game.table.commonCards).to.equal([]);
        expect(game.results).to.equal([]);
        expect(totalPot(game)).to.equal(15);
        game.players.forEach(p => {
            expect(p.hand.length).to.equal(2);
            expect(p.handState).to.equal('IN');
        });
    });

    it('seats a player who joins mid-hand at the next hand', () => {
        const game = startedGame(3);
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), true);
        Orchestrator.nextHand(game);
        const latecomer = Repo.getOrCreateUser({ firstName: 'Late', lastName: 'Comer' }, users);
        Orchestrator.addPlayerToGame(game, latecomer);
        expect(latecomer.handState).to.equal('FOLD');
        expect(latecomer.hand).to.equal([]);
        // Nobody asks the latecomer to act during this hand.
        for (let i = 0; i < 3; i++) {
            expect(active(game).id).to.not.equal(latecomer.id);
            act(game, i < 2 ? 'call' : 'check');
        }
        Orchestrator.nextHand(game);
        expect(latecomer.hand.length).to.equal(2);
        expect(latecomer.handState).to.equal('IN');
    });

    // Plays thousands of hands with random legal actions (5 players, busted players buy back in)
    // and checks that every hand finishes and no chips are created, lost or go negative.
    [1, 2, 3, 42].forEach(seed => {
        it('never creates or loses chips over 500 random hands (seed ' + seed + ')', () => {
            const realRandom = Math.random;
            Math.random = seededRandom(seed); // controls the shuffle
            try {
                const rng = seededRandom(seed * 13); // controls the players' choices
                const game = startedGame(5);
                let expectedTotal = 5 * gameConfig.startingChips;

                for (let hand = 0; hand < 500; hand++) {
                    let steps = 0;
                    while (game.status !== 'hand-complete' && game.status !== 'complete') {
                        if (steps++ > 500) {
                            throw new Error('Hand ' + hand + ' never finished');
                        }
                        if (game.status === 'muck-check') {
                            Orchestrator.actionMuck(game, active(game), rng() < 0.5);
                            continue;
                        }
                        if (game.status === 'auto-advance' || game.table.activeIndex === null || game.table.activeIndex === undefined) {
                            Orchestrator.advanceGame(game);
                            continue;
                        }
                        const opts = options(game);
                        const r = rng();
                        if (opts.check && r < 0.6) act(game, 'check');
                        else if (opts.call && r < 0.6) act(game, 'call');
                        else if (opts.bet && r < 0.85 && opts.bet[0] !== opts.allIn) act(game, 'bet', opts.bet[0]);
                        else if (opts.allIn && r < 0.9) act(game, 'allIn');
                        else if (opts.check) act(game, 'check');
                        else act(game, 'fold');
                    }

                    const chips = chipsOf(game);
                    chips.forEach(c => {
                        expect(Number.isInteger(c), 'hand ' + hand + ' chips ' + chips).to.be.true();
                        expect(c, 'hand ' + hand + ' chips ' + chips).to.be.at.least(0);
                    });
                    expect(chips.reduce((a, b) => a + b, 0), 'hand ' + hand).to.equal(expectedTotal);

                    game.players.forEach(p => {
                        if (p.gameState === 'OUT') {
                            Orchestrator.buyBackIn(game, p);
                            expectedTotal += gameConfig.startingChips;
                        }
                    });
                    Orchestrator.nextHand(game);
                }
            }
            finally {
                Math.random = realRandom;
            }
        });
    });
});

// ---------- buying back in ----------

describe('Buying back in', () => {

    function bustPlayer(game, index) {
        game.players[index].chips = 0;
        game.players[index].gameState = 'OUT';
    }

    it('puts a busted player back in the game with a fresh stack', () => {
        const game = startedGame(3);
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), true);
        bustPlayer(game, 0);
        Orchestrator.buyBackIn(game, game.players[0]);
        expect(game.players[0].gameState).to.equal('ACTIVE');
        expect(game.players[0].chips).to.equal(100);
        Orchestrator.nextHand(game);
        expect(game.players[0].hand.length).to.equal(2);
        expect(game.players[0].handState).to.equal('IN');
    });

    it('sits a player who buys back mid-hand out until the next deal', () => {
        const game = startedGame(3);
        act(game, 'fold');
        act(game, 'fold');
        Orchestrator.actionMuck(game, active(game), true);
        bustPlayer(game, 0);
        Orchestrator.nextHand(game); // dealt without player 0
        expect(game.players[0].hand).to.equal([]);
        Orchestrator.buyBackIn(game, game.players[0]);
        expect(game.players[0].handState).to.equal('FOLD');
        while (game.status === 'in-progress') {
            expect(game.table.activeIndex).to.not.equal(0);
            act(game, game.table.street === 'preflop' && options(game).call ? 'call' : 'check');
            if (game.table.street === 'showdown') break;
        }
        Orchestrator.nextHand(game);
        expect(game.players[0].hand.length).to.equal(2);
    });

    it('keeps an all-in player in the current pot when they buy back', () => {
        const game = startedGame(3);
        act(game, 'allIn'); // dealer all in, now 0 chips
        Orchestrator.buyBackIn(game, game.players[0]);
        expect(game.players[0].handState).to.equal('ALLIN');
        expect(game.players[0].chips).to.equal(100);
    });

    it('restarts a finished game when the loser buys back in', () => {
        const game = startedGame(2);
        setHands(game, { 0: ['Ac', 'As'], 1: ['Kc', 'Ks'] });
        stackBoard(game, ['2d', '7h', '9c', '3s', '5d']);
        act(game, 'allIn');
        act(game, 'allIn');
        checkDown(game);
        expect(game.status).to.equal('complete');
        Orchestrator.buyBackIn(game, game.players[1]);
        expect(game.status).to.equal('hand-complete');
        Orchestrator.nextHand(game);
        expect(game.players[1].hand.length).to.equal(2);
    });
});
