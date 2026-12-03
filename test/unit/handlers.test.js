'use strict';

// Handlers run with a plain context ({ userId, getGame, send }) and no Socket.io,
// so the same code can run behind Socket.io today and a Durable Object later.

const Code = require('@hapi/code');
const Lab = require('@hapi/lab');

const { expect } = Code;
const { describe, it } = exports.lab = Lab.script();

const Table = require('../../src/table');
const Player = require('../../src/player');
const Repo = require('../../src/repo');
const Orchestrator = require('../../src/orchestrator');
const Handlers = require('../../src/realtime/handlers');

const gameConfig = { startingChips: 100, smallBlindAmount: 5 };

// A table with three seated players, and a way to act as any of them.
function setup() {
    const game = Repo.createGame(Table(), gameConfig, 'handlers', []);
    ['Alice', 'Bob', 'Cara'].forEach(name => {
        Orchestrator.addPlayerToGame(game, Player(Repo.newPlayerId(), name, 'Tester'));
    });
    const sent = [];
    const as = (player) => ({
        userId: player.id,
        getGame: () => game,
        send: (playerId, event, data) => sent.push({ playerId, event, data })
    });
    const lastStateFor = (player) => sent.filter(m => m.playerId === player.id && m.event === 'private').pop().data;
    const active = () => game.players[game.table.activeIndex];
    const waiting = () => game.players.find(p => p !== active());
    return { game, sent, as, lastStateFor, active, waiting };
}

describe('Handlers without Socket.io', () => {

    it('send every player their own view after an action', () => {
        const { game, sent, as, lastStateFor } = setup();
        Handlers.startGame(as(game.players[0]));
        expect(sent.length).to.equal(3);
        game.players.forEach(player => {
            const state = lastStateFor(player);
            expect(state.playerId).to.equal(player.id);
            const own = state.playersInfo.find(p => p.playerId === player.id);
            const others = state.playersInfo.filter(p => p.playerId !== player.id);
            expect(own.hand.length).to.equal(2);
            others.forEach(p => expect(p.hand).to.equal([]));
        });
        expect(game.lastAction).to.equal('Alice Tester clicked Start. Begin!');
    });

    it('announce who dealt the next hand', () => {
        const { game, as, active } = setup();
        Handlers.startGame(as(game.players[0]));
        Handlers.fold(as(active()));
        Handlers.fold(as(active()));
        Handlers.muckChoice(as(active()), { muck: true });
        Handlers.nextHand(as(game.players[2]));
        expect(game.lastAction).to.equal('Cara Tester requested a new deal.');
    });

    it('only send action options to the player whose turn it is', () => {
        const { game, as, lastStateFor, active, waiting } = setup();
        Handlers.startGame(as(game.players[0]));
        expect(lastStateFor(active()).actionOpts.call).to.equal(10);
        expect(lastStateFor(waiting()).actionOpts).to.equal([]);
    });

    it('apply an action from the player whose turn it is', () => {
        const { game, as, active } = setup();
        Handlers.startGame(as(game.players[0]));
        const caller = active();
        Handlers.call(as(caller));
        expect(game.lastAction).to.equal(caller.prettyName() + ' calls.');
        expect(active()).to.not.shallow.equal(caller);
    });

    it('refuse an action out of turn, then let the right player act', () => {
        const { game, as, lastStateFor, active, waiting } = setup();
        Handlers.startGame(as(game.players[0]));
        const due = active();
        const intruder = waiting();
        Handlers.fold(as(intruder));
        expect(intruder.handState).to.equal('IN');
        expect(lastStateFor(intruder).game.errors[0]).to.contain('turn');
        Handlers.call(as(due));
        expect(game.errors).to.equal([]);
        expect(game.lastAction).to.equal(due.prettyName() + ' calls.');
    });

    it('report an invalid bet as an error instead of throwing', () => {
        const { game, as, lastStateFor, active } = setup();
        Handlers.startGame(as(game.players[0]));
        const bettor = active();
        expect(() => Handlers.bet(as(bettor), { amount: '11' })).to.not.throw();
        expect(lastStateFor(bettor).game.errors[0]).to.contain('Not a big enough raise');
        expect(active()).to.shallow.equal(bettor);
    });

    it('ignore a bet with no usable amount', () => {
        const { game, sent, as, active } = setup();
        Handlers.startGame(as(game.players[0]));
        const before = sent.length;
        Handlers.bet(as(active()), { amount: 'lots' });
        Handlers.bet(as(active()), undefined);
        expect(sent.length).to.equal(before);
    });

    it('let a busted player buy back in whoever\'s turn it is', () => {
        const { game, as, active, waiting } = setup();
        Handlers.startGame(as(game.players[0]));
        const busted = waiting();
        busted.chips = 0;
        busted.gameState = 'OUT';
        Handlers.buyBackIn(as(busted));
        expect(busted.gameState).to.equal('ACTIVE');
        expect(busted.chips).to.equal(100);
        expect(game.errors).to.equal([]);
        expect(active()).to.exist();
    });

    it('add a simulated player without a user list', () => {
        const { game, as } = setup();
        Handlers.simulateAnotherPlayerJoining(as(game.players[0]));
        expect(game.players.length).to.equal(4);
        expect(game.players[3].prettyName()).to.equal('User 4');
        expect(game.players[3].id).to.match(/^[0-9a-f-]{36}$/);
    });

    it('change the starting chips for everyone', () => {
        const { game, sent, as } = setup();
        Handlers.increaseStartingChips(as(game.players[1]));
        expect(game.table.startingChips).to.equal(110);
        expect(sent.filter(m => m.data.table.startingChips === 110).length).to.equal(3);
    });
});
