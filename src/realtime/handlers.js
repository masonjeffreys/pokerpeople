const Orchestrator = require('../orchestrator');
const Decorator = require('../decorator');
const Repo = require('../repo');

// Every handler receives a context for the socket that sent the event:
// { server, io, socket, userId, gameCode }. Keeping this per socket (instead of in
// module-level variables) is what lets several tables and players play at the same time.

function getGame(ctx){
    return Repo.getGame(ctx.gameCode, ctx.server.app.games);
}

function getPlayer(ctx, game, checkForCorrectPlayer = true){
    let player = game.players.find(p => p.id == parseInt(ctx.userId));

    if (game.table.activeIndex != null) {
        // If table requires a certain player to act, ensure that we have this player
        let desiredPlayerId = game.players[game.table.activeIndex].id;
        if (game.testMode){
            // In test mode one browser plays for everyone.
            player = game.players.find(p => p.id == desiredPlayerId);
        } else if (checkForCorrectPlayer && player.id != desiredPlayerId) {
            let errString = "Player " + player.id + " tried to act. But it was player " + desiredPlayerId + " turn."
            console.log(errString);
            game.errors.push(errString);
        }
    }
    return player;
}

function emitPrivateStateToEachPlayer(ctx, game){
    game.players.forEach(function(player){
        let state = Decorator.privateState(game, player);
        ctx.io.to(player.socketId).emit('private', state);
    })
}

// Run a player action. Errors from the last action are cleared first, so one
// mistake (like acting out of turn) doesn't block the rest of the game.
function playerAction(ctx, describe, act, checkForCorrectPlayer = true){
    let game = getGame(ctx);
    game.errors = [];
    let player = getPlayer(ctx, game, checkForCorrectPlayer);
    if (game.errors.length == 0){
        try {
            game.lastAction = describe(player);
            act(game, player);
        } catch (err) {
            console.log("Action refused: ", err.message);
            game.errors.push(err.message);
        }
    }
    emitPrivateStateToEachPlayer(ctx, game);
}

exports.newMessage = function (ctx, newMessage) {
    console.log('Got message', newMessage);
};

exports.startGame = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " clicked Start. Begin!",
        game => Orchestrator.startGame(game));
}

exports.newGame = (ctx) => {
    // Only called after a previous game is complete
    playerAction(ctx,
        player => player.prettyName() + " started New Game. Begin!",
        game => Orchestrator.startGame(game));
}

exports.buyBackIn = (ctx) => {
    // A player buys back in for themselves, whoever's turn it is.
    playerAction(ctx,
        player => player.prettyName() + " bought in again.",
        (game, player) => Orchestrator.buyBackIn(game, player),
        false);
}

exports.toggleTestMode = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " toggled test mode.",
        game => { game.testMode = !game.testMode; },
        false);
}

exports.getState = (ctx) => {
    let game = getGame(ctx);
    emitPrivateStateToEachPlayer(ctx, game);
};

exports.simulateAnotherPlayerJoining = (ctx) => {
    let game = getGame(ctx);
    let users = ctx.server.app.users;
    let player = Repo.getOrCreateUser({firstName: "User", lastName: users.length + 1}, users)
    game.lastAction = player.prettyName() + " added a player.";
    Orchestrator.addPlayerToGame(game, player);
    emitPrivateStateToEachPlayer(ctx, game);
};

exports.nextHand = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " requested a new deal.",
        game => Orchestrator.nextHand(game));
}

exports.increaseStartingChips = (ctx) => {
    let game = getGame(ctx);
    game.table.startingChips = game.table.startingChips + 10;
    emitPrivateStateToEachPlayer(ctx, game);
}

exports.decreaseStartingChips = (ctx) => {
    let game = getGame(ctx);
    game.table.startingChips = game.table.startingChips - 10;
    emitPrivateStateToEachPlayer(ctx, game);
}

exports.bet = (ctx, msg) => {
    // Validate 'data-level' stuff in handlers
    // (like making sure we have an integer, the correct player, a game that exists, etc)
    // Validate 'business-logic' in the orchestrator. I.e. bet is too high, too low, etc.
    let amount = msg ? parseInt(msg.amount, 10) : NaN;
    if (Number.isInteger(amount) && amount > 0){
        playerAction(ctx,
            player => player.prettyName() + " bet " + amount + ".",
            (game, player) => Orchestrator.actionBet(game, player, amount));
    }
    else {
        console.log("Invalid bet. Msg provided was: ", msg);
    }
};

exports.muckChoice = (ctx, msg) => {
    if (msg && typeof(msg.muck) == "boolean"){
        // only one player is allowed to muck, by definition.
        playerAction(ctx,
            player => msg.muck
                ? player.prettyName() + " chose not to show their cards"
                : player.prettyName() + " revealed their cards",
            (game, player) => Orchestrator.actionMuck(game, player, msg.muck));
    } else {
        console.log("Invalid selection for mucking. Msg provided was: ", msg);
    }
}

exports.allIn = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " all in. Adding " + player.chips,
        (game, player) => Orchestrator.actionAllIn(game, player));
};

exports.call = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " calls.",
        (game, player) => Orchestrator.actionCall(game, player));
};

exports.check = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " checks.",
        (game, player) => Orchestrator.actionCheck(game, player));
};

exports.fold = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " folds.",
        (game, player) => Orchestrator.actionFold(game, player));
};

exports.advance = (ctx) => {
    playerAction(ctx,
        player => player.prettyName() + " advanced game.",
        game => Orchestrator.advanceGame(game),
        false);
}

exports.goodbye = function (ctx) {
    ctx.socket.emit('Take it easy, pal');
};
