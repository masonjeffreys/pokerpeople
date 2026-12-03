'use strict';

// A game must survive being saved as JSON and restored at any moment
// (a Cloudflare Durable Object can be evicted from memory between any two actions).

const Code = require('@hapi/code');
const Lab = require('@hapi/lab');

const { expect } = Code;
const { describe, it } = exports.lab = Lab.script();

const Table = require('../../src/table');
const Player = require('../../src/player');
const Repo = require('../../src/repo');
const Orchestrator = require('../../src/orchestrator');
const Utils = require('../../src/utils');

const gameConfig = { startingChips: 100, smallBlindAmount: 5 };

function seededRandom(seed) {
    return function () {
        seed |= 0;
        seed = seed + 0x6D2B79F5 | 0;
        let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
        t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
        return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
}

// Fixed player ids, so two runs of the same game can be compared exactly.
function newGame(playerCount) {
    const game = Repo.createGame(Table(), gameConfig, 'saved', []);
    for (let i = 0; i < playerCount; i++) {
        Orchestrator.addPlayerToGame(game, Player('p' + i, 'Player', String(i)));
    }
    return game;
}

function roundTrip(game) {
    return Repo.restoreGame(JSON.parse(JSON.stringify(Repo.serializeGame(game))));
}

// Play random legal actions. If `restoreEveryStep` is set, the game is saved and
// restored before every action, like a Durable Object waking up for each message.
function playRandomly(seed, hands, restoreEveryStep) {
    const realRandom = Math.random;
    Math.random = seededRandom(seed);
    const rng = seededRandom(seed * 13);
    let game = newGame(5);
    const step = () => { if (restoreEveryStep) game = roundTrip(game); };
    try {
        step();
        Orchestrator.startGame(game);
        for (let hand = 0; hand < hands; hand++) {
            let guard = 0;
            while (game.status !== 'hand-complete' && game.status !== 'complete') {
                if (guard++ > 500) throw new Error('Hand never finished');
                step();
                const active = game.players[game.table.activeIndex];
                if (game.status === 'muck-check') {
                    Orchestrator.actionMuck(game, active, rng() < 0.5);
                    continue;
                }
                if (game.status === 'auto-advance' || game.table.activeIndex === null || game.table.activeIndex === undefined) {
                    Orchestrator.advanceGame(game);
                    continue;
                }
                const opts = Utils.getOptions(game.status, game.players, active, game.table);
                const r = rng();
                if (opts.check && r < 0.6) Orchestrator.actionCheck(game, active);
                else if (opts.call && r < 0.6) Orchestrator.actionCall(game, active);
                else if (opts.bet && r < 0.85 && opts.bet[0] !== opts.allIn) Orchestrator.actionBet(game, active, opts.bet[0]);
                else if (opts.allIn && r < 0.9) Orchestrator.actionAllIn(game, active);
                else if (opts.check) Orchestrator.actionCheck(game, active);
                else Orchestrator.actionFold(game, active);
            }
            step();
            game.players.forEach(p => {
                if (p.gameState === 'OUT') Orchestrator.buyBackIn(game, p);
            });
            Orchestrator.nextHand(game);
        }
    } finally {
        Math.random = realRandom;
    }
    return Repo.serializeGame(game);
}

describe('Saving and restoring a game', () => {

    it('saves to plain JSON and restores every field', () => {
        const game = newGame(4);
        Orchestrator.startGame(game);
        Orchestrator.actionBet(game, game.players[3], 30);
        const saved = Repo.serializeGame(game);
        expect(JSON.parse(JSON.stringify(saved))).to.equal(saved);
        expect(Repo.serializeGame(roundTrip(game))).to.equal(saved);
    });

    it('restores working players, table and deck', () => {
        const game = roundTrip(newGame(3));
        expect(game.players[0].prettyName()).to.equal('Player 0');
        game.players[0].wins(5);
        expect(game.players[0].chips).to.equal(105);
        game.table.addBet('p0', 10);
        expect(Utils.potTotal(game.table.pots[0])).to.equal(10);
        expect(game.deck.cardCount()).to.equal(52);
        expect(game.deck.take().card).to.equal('2c');
    });

    it('keeps saved copies independent of the live game', () => {
        const game = newGame(3);
        Orchestrator.startGame(game);
        const saved = Repo.serializeGame(game);
        Orchestrator.actionFold(game, game.players[game.table.activeIndex]);
        expect(saved.players.every(p => p.handState === 'IN')).to.be.true();
    });

    it('can be restored in the middle of a hand and play on', () => {
        let game = newGame(3);
        Orchestrator.startGame(game);
        Orchestrator.actionCall(game, game.players[game.table.activeIndex]);
        game = roundTrip(game);
        Orchestrator.actionCall(game, game.players[game.table.activeIndex]);
        game = roundTrip(game);
        Orchestrator.actionCheck(game, game.players[game.table.activeIndex]);
        expect(game.table.street).to.equal('flop');
        expect(game.table.commonCards.length).to.equal(3);
    });

    [1, 2, 3].forEach(seed => {
        it('plays 100 random hands identically when saved and restored before every action (seed ' + seed + ')', () => {
            const neverSaved = playRandomly(seed, 100, false);
            const alwaysSaved = playRandomly(seed, 100, true);
            expect(alwaysSaved).to.equal(neverSaved);
        });
    });
});

describe('Player ids', () => {

    it('are random strings, unique per user', () => {
        const users = [];
        const ids = new Set();
        for (let i = 0; i < 50; i++) {
            const user = Repo.getOrCreateUser({ firstName: 'Ann', lastName: 'Lee' }, users);
            expect(user.id).to.be.a.string();
            expect(user.id).to.match(/^[0-9a-f-]{36}$/);
            ids.add(user.id);
        }
        expect(ids.size).to.equal(50);
    });

    it('find a returning user by id', () => {
        const users = [];
        const user = Repo.getOrCreateUser({ firstName: 'Ann', lastName: 'Lee' }, users);
        expect(Repo.getOrCreateUser({ id: user.id }, users)).to.shallow.equal(user);
        expect(users.length).to.equal(1);
    });
});
