var Utils = require('../utils');
var Handlers = require('./handlers');

exports.plugin = {
    name: 'hapi-realtime',
    version: '1.0.0',
    register: async function (server, options, next) {
        let cookieName = options.cookieName; // The name of the cookie to look at
        let userString = options.userString; // the user string ('user')
        let userIdString = options.userIdString; // the userId ('id')

        var io = require('socket.io')(server.listener);
        

        const events = {
            'add player': Handlers.simulateAnotherPlayerJoining,
            'start game': Handlers.startGame,
            'new game': Handlers.newGame,
            'test mode': Handlers.toggleTestMode,
            'next hand': Handlers.nextHand,
            'check': Handlers.check,
            'call': Handlers.call,
            'all in': Handlers.allIn,
            'fold': Handlers.fold,
            'bet': Handlers.bet,
            'advance': Handlers.advance,
            'muck': Handlers.muckChoice,
            'buy back in': Handlers.buyBackIn,
            'increase starting chips': Handlers.increaseStartingChips,
            'decrease starting chips': Handlers.decreaseStartingChips,
            'newMessage': Handlers.newMessage, // chat
            'goodbye': Handlers.goodbye
        };

        io.on('connection', function (socket) {
            // Everything a handler needs to know about who sent an event and for which table.
            // The user and table were checked by the middleware below when the socket connected.
            const ctx = {
                server: server,
                io: io,
                socket: socket,
                userId: socket.data.userId,
                gameCode: socket.handshake.query.gameCode
            };

            Object.keys(events).forEach(eventName => {
                socket.on(eventName, (...args) => {
                    console.log("*** ", eventName, " from user id ", ctx.userId, " at table ", ctx.gameCode);
                    try {
                        events[eventName](ctx, ...args);
                    } catch (err) {
                        // Never let one bad event crash the server (and end every table).
                        console.error("Error handling '" + eventName + "':", err);
                    }
                });
            });

            // As soon as someone joins, send the new game state to everyone at the table
            socket.join("game" + ctx.gameCode);
            Handlers.getState(ctx);

            // Do something if socket disconnects
            socket.on("disconnecting", () => {
                console.log("Disconnecting event ", socket.rooms); // the Set contains at least the socket ID
            });
            socket.on("disconnect", (reason) => {
                console.log("Socket disconnect reason: ", reason);
            });
        });

        ///////
        // Middleware for initial authentication
        //
        // this function will be executed only once per connection
        // (even if the connection consists in multiple HTTP requests).
        // Thus is cannot be used to do authorization on every request
        // 
        //////

        io.use(function (socket, next) {
            
            server.states.parse(socket.request.headers.cookie).then(function(state){

                //if no user data and game id is set, connection will be refused
                if (!state.states[cookieName][userString]) {
                    console.log("No user data found! We do not proceed with ws connection.");
                    return next(new Error("Cookie not found"));
                }

                // we have a userId, so let's get the user
                // Then maybe we can add to server.auth?
                let userId = state.states[cookieName][userString][userIdString];
                let user = Utils.getByAttributeValue(server.app.users, "id", parseInt(userId));

                //if the userid is not set, we are not authenticated
                if (!user) {
                    console.log("Socket: User not found");
                    return next(new Error("Session is not authenticated. User not found."));
                }

                let gameCode = socket.handshake.query.gameCode;
                let game = Utils.getByAttributeValue(server.app.games, "gameCode", gameCode);

                //if the game is not found, we are not authenticated
                if (!game) {
                    console.log("Socket: Game not found");
                    return next(new Error("Session is not authenticated. Game not found."));
                }

                let userInGame = game.players.find(
                    (player) => (player.id === parseInt(userId))
                );

                //if user exists but isn't in the game specified, we refuse
                if (!userInGame) {
                    console.log("Socket: User is not in game.");
                    return next(new Error("Session is not authenticated. User not authorized for game."));
                }

                console.log("Authorized websocket connection user ", userId, " to game ", gameCode);

                // Store socket ID with user for private events later
                // This does prevent a user from playing multiple games at once.
                user.socketId = socket.id;
                socket.data.userId = user.id;

                //everything is fine, session is authenticated and we accept the
                //connection

                // Can assign data to the socket like:
                console.log("***** Middleware: setting user data on socket to ", user.id);
                
                // Not sure how long this lives.
                // Would rather access server to modify data..
                
                next();
            })
        });
    }
}