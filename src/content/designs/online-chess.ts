import type { Design } from '../types';

export const onlineChess: Design = {
  slug: 'online-chess',
  title: 'Online chess',
  summary:
    'Pair a million games’ worth of players by rating in seconds and run each game on one owner server: pairing removes both seeks in one atomic step, every move is one conditional write on the game’s item that checks the owner’s epoch and the next ply, clocks are decided by the owner from its own receive times with a capped lag allowance, a dead owner’s games move to another server that fences it by raising the epoch, and ratings change once per game from the table’s stream under a marker keyed by the game id.',
  minutes: 16,
  difficulty: 'Hard',
  requirements: {
    functional: [
      'A player asks for a game in one of 8 standard pools (1+0, 2+1, 3+0, 3+2, 5+0, 5+3, 10+0 and 15+10, minutes plus seconds added per move) and is paired with the closest rating in a window that widens the longer they wait. A player has one open seek at a time.',
      'Players play over one WebSocket each. The server checks every move, acknowledges it to the mover and shows it to the opponent with both clocks.',
      'Clocks run on the server: time is charged from the server’s own receive times, minus a lag allowance of at most 300 ms per move, plus the increment. A player whose time runs out loses, or draws if the opponent cannot mate.',
      'A game ends by checkmate, by a draw under the rules (stalemate, insufficient material, repetition, the fifty-move rule) or by agreement, by resignation, by timeout, or by abandonment: 60 seconds disconnected while it is your turn. A game is canceled and unrated if White does not move within 30 seconds of the owner taking the game, or Black within 30 seconds of White’s first move.',
      'A player who drops and comes back, on any connection, resumes the exact position with both clocks, and a move that was in flight is applied once in effect.',
      'Ratings (Glicko-2, one per speed: bullet, blitz and rapid) change once per rated game, after it ends.',
      'Anyone can watch a game live, with both clocks, and replay a finished game.',
    ],
    nonFunctional: [
      'Peak: 1 million games at once, 2 million players in games, 500,000 spectators (the hottest game has 100,000), 100,000 moves a second and 1,667 games starting a second. About 86 million games a day.',
      'Moves: 99.9% acknowledged to the mover within 250 ms of reaching the gateway, over 28 days; about 25 ms at p95. The opponent and the spectators are sent the move in the same instant as the acknowledgment.',
      'An acknowledged move is durable: the owner acknowledges it only after DynamoDB has stored it, and DynamoDB stores a table’s data in several Availability Zones before it answers. An acknowledged move survives the loss of its owner server or of a zone.',
      'One owner per game, fenced by an epoch on the game’s item that every write checks. Moves apply in ply order, each once in effect, made harmless by the ply number and a move id chosen by the client.',
      'When an owner server dies, its games accept moves again 12 to about 21 seconds later; after the loss of a zone, within about 30 seconds.',
      'Pairing: 99% of seeks in the standard pools get a game within 30 seconds, over 28 days.',
      'Ratings: 99% of rated games have both new ratings stored within 60 seconds of the end, over 28 days.',
      'Front door: 99.9% of socket upgrades and API requests answered without a 5xx, over 28 days.',
      'Losing one of three Availability Zones keeps play, pairing and ratings inside their objectives.',
    ],
    outOfScope: [
      'Detecting cheating. The design only keeps the hook points: every finished game with its move times in the archive, and a fair-play flag that refuses a seek.',
      'Tournaments, chat, puzzles, correspondence games, variants, challenges to a friend and computer analysis.',
      'Accounts, login and issuing tokens. The gateway checks a short-lived token and takes the player id from it.',
      'Correcting ratings after a game, such as refunds for a cheater’s opponents.',
      'Push notifications to phones, and more than one Region.',
    ],
  },
  entities: [
    {
      name: 'Rating',
      description:
        'One row per player and speed: rating, deviation, volatility, games played, version (plus 1 on every update) and the fair-play flag.',
    },
    {
      name: 'Seek',
      description:
        'A player waiting for a game, in the pools cache: a member of the pool’s sorted set, scored by rating and named by player id, the time the seek started and the rating deviation, a string that is the seek id; and a hash per player with the pool, the gateway that holds the socket, the status (waiting, paired, ready or expired), and the game id and colour once paired; ready is set only by the script that also removes the pair from the pending list, and only while it is there. The matchmaker deletes a ready or expired hash when the gateway confirms, in its next status call, that it told the app. Every hash also expires 10 minutes after its seek was made, a backstop for a gateway that dies before confirming.',
    },
    {
      name: 'Game',
      description:
        'One DynamoDB item per game, with short attribute names: gameId (a hash of the two seek ids), slot (the hash of gameId modulo 1,024), players and their ratings at the start, pool, rated, status (active, finished or canceled), epoch and owner, slotEpoch (the slot epoch of the server that last took the game), seq (plies applied so far), the moves as a list of UCI strings each with the time charged, both remaining clocks, clockStart (the receive time of the last move, or the time of the last takeover, from which the side to move is charged after a change of owner), the last move id of each side, and at the end the result, how it ended and endedAt. While the game is active it also carries activeSlot, the key of a sparse index of active games per slot, and after archiving an expiry time.',
    },
    {
      name: 'Move frame',
      description:
        'What a client sends: gameId, ply (the number the move will have, 1 for White’s first), moveId (random, chosen by the client and kept when the move is resent) and the move in UCI, such as g1f3. The gateway adds the player’s recent round trip.',
    },
    {
      name: 'Slot and server rows',
      description:
        'The directory table. 1,024 slot rows, each with its owner server, a slot epoch that every claim raises, and the previous owner’s lease as the claimer read it, with a consistent read, just before claiming; one row per game server with its private address and a lease time, renewed every 5 seconds and valid for 15.',
    },
    {
      name: 'Rated marker',
      description:
        'An item keyed by game id in the ratings table, written in the same transaction as both new ratings, so a game is rated once in effect. Expires after 30 days.',
    },
    {
      name: 'Archived game',
      description:
        'An object in S3 named by game id: players, result, the moves in PGN and the time charged for each move.',
    },
  ],
  api: [
    {
      method: 'WS',
      path: '/play',
      description:
        'One socket per player, upgraded through the front door with a short-lived token. The gateway answers 101, or 401 for a bad token. Spectators use the same socket.',
    },
    {
      method: 'WS frame',
      path: 'client to server',
      description:
        'seek {pool}, which replaces the player’s open seek; cancel; hello {gameId, lastSeq}, first after every (re)connect to a game; move {gameId, ply, moveId, uci}, one in flight at a time and resent unchanged after a reconnect; resign and draw {offer or accept}, which change nothing once the game has ended; watch and unwatch {gameId}. Pongs answer the gateway’s pings every 20 seconds.',
    },
    {
      method: 'WS frame',
      path: 'server to client',
      description:
        'ready {gameId, colour}; state {moves, clocks, status, seq} in answer to hello or watch; ack {ply, moveId, clocks}; move {ply, uci, clocks}; rejected {reason, seq} for an illegal, stale or out-of-turn move; ended {result, how}; moved, which asks the client to say hello again.',
    },
    {
      method: 'GET',
      path: '/api/games/{id}',
      description:
        'The moves, move times and result of a game for replay, from the games table while it is there and from the archive after it expires. Safe to repeat.',
    },
    {
      method: 'GET',
      path: '/api/players/{id}/ratings',
      description: 'The player’s ratings per speed. The app reads it after a game ends.',
    },
  ],
  dataFlow: [
    'A player sends a seek. The gateway passes it to the matchmaker, which reads the player’s rating and adds the seek to the pool for that time control, a sorted set by rating.',
    'Twice a second the matchmaker pairs each pool’s seeks within a window that widens with waiting time, removes both seeks of a pair in one atomic script, creates the game item, and marks both seeks ready. Gateways tell the players.',
    'Each game belongs to one of 1,024 slots, and each slot to one game server. The gateway routes a player’s frames to the slot’s owner, which takes the game by raising its epoch with a conditional write.',
    'The owner checks each move, charges the clock, and writes the move to the game’s item conditional on its epoch and the previous ply. Only then does it acknowledge the move and send it to the opponent and the spectators’ gateways.',
    'If an owner dies, another server claims its slots after its lease runs out, raises each game’s epoch, and players continue from the stored item.',
    'The write that ends a game is the last one. The table’s stream carries it to a rater, which updates both ratings once under a marker for the game, and to an archiver, which stores the game in S3.',
  ],
  highLevel: {
    label: 'Pair two players and run their game on one owner',
    intro:
      'Follow two players from their seeks to a rated game. The design grows a piece at a time: a pool per time control, a window that widens, pairing in one atomic step, one owner per slot, moves written before they are shown, clocks on the server, a player who drops and returns, an owner that dies, a game that ends once and is rated once, a game with 100,000 spectators, and a lost zone. The numbers above the diagram are peak figures: open sockets, moves a second, the p95 time from a move reaching the gateway to its acknowledgment, and the share of moves acknowledged later than 250 ms. Numbers are illustrative. Press play, or step through the stages.',
    nodes: [
      { id: 'pool', title: 'Pools', detail: 'Sorted by rating', column: 0, row: 'top' },
      { id: 'matcher', title: 'Matchmaker', detail: 'Pairs twice a second', column: 1, row: 'top' },
      {
        id: 'games',
        title: 'Tables',
        detail: 'Games, directory',
        column: 2,
        row: 'top',
        appearsAt: 2,
      },
      {
        id: 'rater',
        title: 'Rater',
        detail: 'Once per game',
        column: 4,
        row: 'top',
        appearsAt: 8,
      },
      { id: 'players', title: 'Players', detail: 'One socket each', column: 0, row: 'middle' },
      { id: 'gateway', title: 'Gateways', detail: 'Hold the sockets', column: 1, row: 'middle' },
      {
        id: 'server',
        title: 'Game servers',
        detail: 'Owner per slot',
        column: 2,
        row: 'middle',
        appearsAt: 3,
      },
      {
        id: 'archive',
        title: 'Archive',
        detail: 'Finished games',
        column: 3,
        row: 'middle',
        appearsAt: 8,
      },
      {
        id: 'watchers',
        title: 'Spectators',
        detail: 'Watch live',
        column: 0,
        row: 'bottom',
        appearsAt: 9,
      },
      {
        id: 'ratings',
        title: 'Ratings',
        detail: 'One row per speed',
        column: 2,
        row: 'bottom',
      },
    ],
    edges: [
      ['players', 'gateway', 'WS'],
      ['watchers', 'gateway'],
      ['gateway', 'matcher', 'seek'],
      ['matcher', 'pool', 'EVAL'],
      ['matcher', 'games', 'put'],
      ['gateway', 'server', 'move'],
      ['gateway', 'games'],
      ['server', 'games', 'write'],
      ['matcher', 'ratings', 'get'],
      ['games', 'rater', 'end'],
      ['rater', 'ratings'],
      ['games', 'archive'],
    ],
    edgeStages: [{ edge: ['gateway', 'games'], stages: [3, 4, 5, 6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Seek a game',
        narration:
          'A player opens one socket to a gateway and sends a seek for 3+2. The gateway passes it to the matchmaker, which reads the player’s blitz rating from the ratings table and runs one script on the pools cache: it removes any open seek of that player, from whatever pool, and adds the new one to the 3+2 sorted set, scored by rating and named by player id, start time and rating deviation. A hash per player records the pool, the gateway and the status, waiting.',
        tradeoff:
          'One global pool would pair a bullet player with a rapid one. A pool per time control keeps games sensible; the cost is that each pool has fewer players, so the eight standard pools are the ones the objectives cover. Keeping every pool on one cache node is what lets one script move a seek from one pool to another, at the price of a single node for all matchmaking.',
        nodes: ['players', 'gateway', 'matcher', 'pool', 'ratings'],
        travel: [
          ['players', 'gateway', 'WS'],
          ['gateway', 'matcher', 'seek'],
          ['matcher', 'ratings', 'get'],
          ['matcher', 'pool', 'EVAL'],
        ],
        short: 'Seek',
        metrics: {
          users: '2.5M',
          custom: [
            { label: 'Seeks', value: '3,333/s' },
            { label: 'Waiting', value: '~10,000' },
          ],
        },
        load: { gateway: 61, matcher: 10, pool: 30 },
      },
      {
        title: 'Widen the window while waiting',
        narration:
          'Twice a second the matchmaker reads each pool in one call and pairs it in memory, oldest seek first. A seek’s window starts at 50 points either side, 150 for a provisional rating whose deviation is above 110, and grows by 50 every 2 seconds up to 500 at 18 seconds; from 20 seconds any rating in the pool will do. A pass drops a seek older than 5 minutes with one script that removes it and marks its hash expired, only if the seek is still in the pool, and the gateway reports it to the app. Two seeks can pair when their ratings are within the wider of their two windows, and each seek takes the closest rating it can.',
        tradeoff:
          'A fixed narrow window gives the fairest games and leaves the strongest and weakest players waiting for ever. Widening trades some fairness for a game within seconds, and the speed of widening is the knob between the two. Letting the longer wait decide means a fresh seek can be paired with someone further away than its own window, which is how a lone 2,600 player finds a game at all.',
        nodes: ['matcher', 'pool'],
        travel: [['matcher', 'pool', 'EVAL']],
        short: 'Widen',
        metrics: {
          users: '2.5M',
          custom: [
            { label: 'Average wait', value: '3 s' },
            { label: 'Window at 18 s', value: '±500' },
          ],
        },
        load: { matcher: 10, pool: 30 },
      },
      {
        title: 'Pair in one step, then create the game',
        narration:
          'For each pair the matchmaker runs one script: if both seeks are still in the pool it removes both, marks both hashes paired with the new game id, and puts the pair, with both player ids and ratings, on the pool’s pending list; otherwise it does nothing and the seek waits for the next pass. The game id is a hash of the two seek ids, and the game item is put only if it does not exist yet. A second script, which does anything only if the pair is still on the pending list, marks both seeks ready and takes the pair off it. Every pass also finishes any pending pair older than 2 seconds, so a matchmaker that died between the steps leaves no one stuck. Every 500 ms each gateway asks the matchmaker, in one call, for the status of its waiting players, and sends ready to both.',
        tradeoff:
          'Reading two seeks and removing them in separate steps can put one player in two games when two passes overlap. One script on one node removes both or neither, so overlap only wastes a pass. The cache and the table cannot share a transaction, so the pending list is the repair for the step between them, and the derived game id makes the repeat harmless; the cost is a game created twice by intent and once in effect.',
        nodes: ['gateway', 'matcher', 'pool', 'games'],
        travel: [
          ['gateway', 'matcher', 'seek'],
          ['matcher', 'pool', 'EVAL'],
          ['matcher', 'games', 'put'],
        ],
        short: 'Pair',
        metrics: {
          users: '2.5M',
          custom: [
            { label: 'Games created', value: '1,667/s' },
            { label: 'Pending finished after', value: '2 s' },
          ],
        },
        load: { matcher: 10, pool: 30, games: 87 },
      },
      {
        title: 'One owner per slot',
        narration:
          'Each game belongs to one of 1,024 slots, the hash of its id modulo 1,024, and each slot row in the directory names one game server. Servers renew a lease on their own row every 5 seconds, valid for 15, and a server claims a free slot only while it holds fewer than ceil(1,024 ÷ live servers) + 1. Gateways and servers read the directory every 2 seconds. When the players’ hellos arrive, the gateway routes them to the slot’s owner, which reads the game with a consistent read and takes it by raising its epoch from 0 to 1 with a conditional write.',
        tradeoff:
          'A directory row per game would cost a lookup and a write for every game. Slots keep the map at 1,024 rows that every gateway holds in memory, at the price of moving a slot’s 977 games together when an owner changes. Taking each game by raising its epoch is the same step whether the game is new or its owner just died, so there is one path to get right.',
        nodes: ['players', 'gateway', 'server', 'games'],
        travel: [
          ['players', 'gateway', 'WS'],
          ['gateway', 'games'],
          ['gateway', 'server', 'move'],
          ['server', 'games', 'write'],
        ],
        short: 'Owner',
        metrics: {
          users: '2.5M',
          healthy: '69 / 69',
          custom: [
            { label: 'Games per server', value: '~14,500' },
            { label: 'Slots per server', value: '14 or 15' },
          ],
        },
        load: { gateway: 61, server: 58, games: 87 },
      },
      {
        title: 'Check, write, then deliver',
        narration:
          'White sends move {ply 23, moveId, g1f3}. The owner checks that the game is active, that ply 23 is the next one, that the sender is White and that the move is legal on its board. It writes the move with one UpdateItem on the game’s item: append the move, set seq to 23, the clocks and White’s last move id, only if the epoch is still its own, seq is still 22 and the game is active. When DynamoDB confirms, it acknowledges the move to White and sends it to Black and to the gateways of the spectators. A move whose ply is already stored with the same move id is a resend: it is acknowledged again and nothing is written.',
        tradeoff:
          'Acknowledging from memory would save about 5 ms, and a crash would then forget moves both players had seen. Writing first costs one write of about 1.2 units per move, 120,000 units a second at peak, the largest cost in the design. The condition makes the item the only place where order is decided: a second writer, a reordered frame or a repeated write cannot apply a move twice or out of turn.',
        nodes: ['players', 'gateway', 'server', 'games'],
        travel: [
          ['players', 'gateway', 'WS'],
          ['gateway', 'server', 'move'],
          ['server', 'games', 'write'],
        ],
        short: 'Write move',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Write units', value: '120K/s' }],
        },
        load: { gateway: 61, server: 58, games: 87 },
      },
      {
        title: 'Charge the clock on the server',
        narration:
          'The owner charges White the time from sending Black’s last move to receiving White’s reply, minus a lag allowance, the smaller of White’s recent round trip as the gateway measured it and 300 ms, and adds the 2-second increment. It then sets one timer for the game: Black’s remaining time plus Black’s allowance after the move was sent. If the timer fires before a move from Black arrives, the owner writes the timeout with the same kind of condition, so it is decided once.',
        tradeoff:
          'Client clocks are exact for the player and trivial to stop. Server time is the same for both sides and charges a player on a slow network for their round trip, which the allowance gives back; the cap is the most a client that fakes a slow network can gain, 300 ms a move. A move and the timer of one game are handled one after the other by its owner, so a move that arrived in time is never beaten by the timer.',
        nodes: ['server'],
        travel: [],
        short: 'Clocks',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Lag allowance cap', value: '300 ms' }],
        },
        load: { server: 58 },
      },
      {
        title: 'Disconnect and come back',
        narration:
          'Black’s socket drops while it is Black’s turn, with a move just sent and lost. Black’s clock keeps running, and the owner starts a 60-second abandonment timer. Black’s app reconnects to another gateway and says hello with the game id and the last ply it saw; the gateway finds the owner from its copy of the directory, and the owner answers with the moves after that ply and both clocks. The app resends its pending move with the same ply and move id. Had the move been stored before the drop, the owner would find that move id at that ply and acknowledge it again.',
        tradeoff:
          'Pausing the clock on a disconnect is kind to bad networks and easy to abuse by pulling the cable in a lost position. A running clock with a 60-second limit is strict, and a client that reconnects in a few seconds loses only those seconds. The owner serves the resume from memory, so a reconnect costs no read at all.',
        nodes: ['players', 'gateway', 'server'],
        travel: [
          ['players', 'gateway', 'WS'],
          ['gateway', 'server', 'move'],
        ],
        short: 'Reconnect',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Abandon after', value: '60 s' }],
        },
        load: { gateway: 61, server: 58 },
        traffic: [{ edge: ['players', 'gateway'], kind: 'failed' }],
      },
      {
        title: 'The owner dies',
        narration:
          'A game server stops, holding 14 or 15 slots and about 14,500 games. Its lease runs out 10 to 15 seconds later, and 2 seconds after that its slots can be claimed: other servers each claim one with a conditional write that names the dead owner, raise the slot epoch, list the slot’s active games from a sparse index and take each game by raising its epoch with a consistent read and a conditional write. The side to move is charged up to the dead owner’s last lease renewal and its clock restarts. Gateways see the new owners at their next directory read and send the hellos again. Had the old server only been paused, its next write would fail on the epoch, and it would drop the game.',
        tradeoff:
          'A standby per game would fail over in a second and double the memory and the traffic for a rare event. Rebuilding from the item costs a read and a write per game and the 12 to about 21 seconds of the lease. The lease only says who should own a slot; the epoch on each game’s item is what stops two owners, because DynamoDB checks it at the moment of every write, which no clock can do.',
        nodes: ['gateway', 'server', 'games'],
        travel: [
          ['gateway', 'games'],
          ['server', 'games', 'write'],
          ['gateway', 'server', 'move'],
        ],
        short: 'Owner dies',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.2%',
          healthy: '68 / 69',
          alerts: ['healthy', 'errorRate'],
          custom: [
            { label: 'Games to move', value: '~14,500' },
            { label: 'Moves again in', value: '12 to 21 s' },
          ],
        },
        load: { gateway: 61, server: 59, games: 87 },
        traffic: [{ edge: ['gateway', 'server'], kind: 'failed' }],
      },
      {
        title: 'End once, rate once',
        narration:
          'Black’s time runs out. The owner writes the result, timeout, with a condition that the epoch is its own, seq has not moved and the game is still active, and removes it from the index of active games. The table’s stream carries that change to two functions. The rater reads both ratings, computes the new ones and writes them in one transaction with a marker for the game, each rating conditional on the version it read. The archiver stores the game in S3 and then sets an expiry on the item, 30 days on.',
        tradeoff:
          'Updating ratings inside the owner would put a second table on the move path and a crash between the two writes would rate a game twice or never. The stream makes the end write the only step: it is delivered at least once, made harmless by the marker keyed by game id. The cost is a second or two before the new rating shows.',
        nodes: ['server', 'games', 'rater', 'ratings', 'archive'],
        travel: [
          ['server', 'games', 'write'],
          ['games', 'rater', 'end'],
          ['rater', 'ratings'],
          ['games', 'archive'],
        ],
        short: 'Rate',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Games ended', value: '1,667/s' },
            { label: 'Rated', value: '1,333/s' },
          ],
        },
        load: { server: 58, games: 87, ratings: 80, archive: 48 },
      },
      {
        title: 'A game with 100,000 spectators',
        narration:
          'A top game has 100,000 spectators, spread over all 165 gateways, about 606 on each. A spectator sends watch on the same kind of socket. The gateway asks the owner, which adds that gateway to the game’s watch list and answers with the current state; later spectators on the same gateway are served from the gateway’s copy. For every stored move the owner sends one frame to each gateway on the list, and each gateway writes it to its own sockets. A socket that falls more than 64 KB behind is skipped and gets the latest state when it drains.',
        tradeoff:
          'A pub/sub tier between owners and gateways would scale to any number of servers per game, and would be one more system to run, size and fail over. Sending from the owner costs it one frame per gateway, at most 165 a move, which is nothing next to its other work. A slow spectator sees a jump instead of every move, and never a move that was not stored.',
        nodes: ['watchers', 'gateway', 'server'],
        travel: [
          ['watchers', 'gateway'],
          ['gateway', 'server', 'move'],
        ],
        short: 'Spectators',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '25 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Spectators', value: '500K' },
            { label: 'Copies per move', value: '≤165' },
          ],
        },
        load: { gateway: 61, server: 58 },
        traffic: [{ edge: ['watchers', 'gateway'], kind: 'heavy' }],
      },
      {
        title: 'A zone goes down',
        narration:
          'An Availability Zone is lost, with 23 of 69 game servers, 55 of 165 gateways, one matchmaker and perhaps the cache primary. About 333,000 games change owner: the 46 servers left claim the orphan slots, up to 24 each, and take over about 7,200 games each at about 1,000 a second, so every game accepts moves again within about 30 seconds. About 1.39 million sockets reconnect to the 110 gateways left after a random wait of up to 5 seconds: the 833,000 that passed through the lost zone’s load balancer node, and the 556,000 that the other two nodes had sent to lost gateways, since cross-zone load balancing is on. The other matchmaker takes the lost one’s pools within about 3.5 seconds. DynamoDB is regional and loses nothing it acknowledged.',
        tradeoff:
          '69 servers where 40 would carry the peak, and 165 gateways where 100 would, is the price of losing a zone inside the objectives; the same margin covers deploys. Each surviving server rises to about 87% of its planned games and each gateway to 91% of its sockets until ECS starts replacements in the two zones left, and slots then move back a little at a time.',
        nodes: ['players', 'gateway', 'server', 'games', 'matcher', 'pool'],
        travel: [
          ['players', 'gateway', 'WS'],
          ['server', 'games', 'write'],
          ['gateway', 'server', 'move'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '2.5M',
          requestsPerSecond: '100K',
          p95Latency: '30 ms',
          errorRate: '5%',
          healthy: '46 / 69',
          alerts: ['healthy', 'errorRate'],
          custom: [
            { label: 'Games to move', value: '~333,000' },
            { label: 'Server load', value: '87%' },
          ],
        },
        load: { gateway: 91, server: 87, games: 93, matcher: 10, pool: 30 },
        traffic: [{ edge: ['players', 'gateway'], kind: 'heavy' }],
      },
    ],
  },
  flows: [
    {
      id: 'pair',
      title: 'Two players seek a 3+2 game and are paired within the window',
      kind: 'async',
      summary:
        'Ana (blitz 1,612) seeks 3+2 at 20:00:00.2. Ben (1,655) has waited 1.5 seconds. The next pass pairs them, removes both seeks in one script, creates game g7 and marks both seeks ready.',
      runsOn:
        'Gateway on ECS Fargate → matchmaker on ECS Fargate → Amazon DynamoDB ratings → Amazon ElastiCache for Valkey → Amazon DynamoDB games',
      participants: [
        { id: 'app', label: 'Ana’s app', service: 'Browser or phone' },
        { id: 'gw', label: 'Gateway', service: 'ECS Fargate' },
        { id: 'ratings', label: 'Ratings', service: 'DynamoDB' },
        { id: 'pool', label: 'Pools', service: 'ElastiCache for Valkey' },
        { id: 'mm', label: 'Matchmaker', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'gw',
          label: 'seek {pool: 3+2}',
          note: 'On the socket Ana already has open. The player id comes from her token, never from the frame.',
        },
        {
          from: 'gw',
          to: 'mm',
          label: 'seek {ana, 3+2, gateway g-40}',
          note: 'Either matchmaker task accepts seeks; the gateway keeps one stream to each.',
        },
        {
          from: 'mm',
          to: 'ratings',
          label: 'GetItem ana#blitz',
          note: '1,612 with a deviation of 60, so not provisional, and no fair-play flag; a flagged account would be refused here. Two games just ended may not be counted yet, which shifts the rating by a few points at most.',
        },
        {
          from: 'mm',
          to: 'pool',
          label: 'EVAL seek: ZADD pool:3+2 1612 "ana|20:00:00.2|60"; HSET seek:ana waiting',
          note: 'The same script removes any other open seek of Ana’s, in any pool, which is possible because every pool lives on one node. A player who is already paired is refused. Later, a pass that finds the seek older than 5 minutes runs one script that removes it and marks the hash expired, only if it is still in the pool, so a seek paired meanwhile is left alone.',
        },
        {
          from: 'mm',
          to: 'pool',
          label: 'ZRANGE pool:3+2 0 -1 WITHSCORES at 20:00:00.5',
          note: 'This task holds the 3+2 pool’s owner key, renewed every second with a 3-second expiry; one call returns the whole pool, about 1,250 seeks at peak.',
        },
        {
          from: 'mm',
          to: 'mm',
          label: 'Ben 1,655 waited 1.5 s: ±50; Ana 0.3 s: ±50; 43 apart, pair',
          note: 'Oldest seek first, each taking the closest rating inside the wider of the two windows. Colours are drawn at random; g7 is a hash of the two seek ids and lands in slot 413.',
        },
        {
          from: 'mm',
          to: 'pool',
          label:
            'EVAL pair: both present? ZREM both; HSET both paired g7; pending:3+2 += g7 {ana 1612, ben 1655}',
          note: 'All or nothing. If either seek has gone, because Ana cancelled or another pass took Ben, the script changes nothing and returns 0.',
        },
        {
          from: 'mm',
          to: 'games',
          label:
            'PutItem g7 {slot 413, activeSlot 413, white ana, black ben, active, seq 0, epoch 0} IF attribute_not_exists(gameId)',
          note: 'If the matchmaker dies here, the pair stays on the pending list, and any pass that finds it there older than 2 seconds puts the same item again; the condition makes the repeat do nothing.',
        },
        {
          from: 'mm',
          to: 'pool',
          label:
            'EVAL ready: if ZSCORE pending:3+2 g7 exists, HSET seek:ana and seek:ben ready and ZREM it; else nothing',
          note: 'Only now can the players learn of the game, so a client never connects to a game that has no item. If another pass already finished the pair, the pending entry is gone and the script changes nothing, so a hash already confirmed and deleted is never written again.',
        },
        {
          from: 'gw',
          to: 'app',
          label: 'ready {g7, white}',
          note: 'Every 500 ms the gateway asks a matchmaker task, in one call, for its waiting players’ status, and the task reads their hashes. A hash that has vanished, which a cache failover can do, means the seek was lost: the gateway says so and the app seeks again. In its next status call the gateway confirms that Ana was told, and the matchmaker deletes her hash.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'adopt',
      title: 'The slot’s owner takes the new game when the first player connects',
      kind: 'sync',
      summary:
        'Ana’s hello for g7 reaches the gateway, which finds slot 413’s owner, gs-12, in its copy of the directory. gs-12 reads the item and raises its epoch from 0 to 1, and from then on it is the only writer of g7.',
      runsOn:
        'Gateway on ECS Fargate → Amazon DynamoDB directory → game server on ECS Fargate → Amazon DynamoDB games',
      participants: [
        { id: 'app', label: 'Ana’s app', service: 'Browser or phone' },
        { id: 'gw', label: 'Gateway', service: 'ECS Fargate' },
        { id: 'dir', label: 'Directory', service: 'DynamoDB' },
        { id: 'gs', label: 'gs-12', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'gs',
          to: 'dir',
          label: 'UpdateItem server#gs-12 SET leaseUntil = now + 15 s, every 5 s',
          note: 'Its own row, so the renewal never races anyone. gs-12 holds 15 slots, which it may: its share with 69 live servers is ceil(1,024 ÷ 69) + 1 = 16.',
          style: 'async',
        },
        {
          from: 'gw',
          to: 'dir',
          label: 'Scan, every 2 s: 1,024 slot rows and 69 server rows',
          note: 'About 90 KB, eventually consistent. A stale copy is harmless: an owner that gets a frame for a slot it does not hold answers moved, and the gateway reads the directory again. A claim never rests on the scan alone: the claimer first reads the old owner’s row with a consistent read.',
        },
        {
          from: 'app',
          to: 'gw',
          label: 'hello {g7, lastSeq 0} at 20:00:01.0',
          note: 'hash(g7) mod 1,024 = 413, owned by gs-12 at its private address.',
        },
        {
          from: 'gw',
          to: 'gs',
          label: 'hello on the stream the gateway keeps to gs-12',
          note: 'Each gateway keeps one stream to each game server it talks to, and carries all of its sockets’ frames for that server on it.',
        },
        {
          from: 'gs',
          to: 'games',
          label: 'GetItem g7 ConsistentRead',
          note: 'Epoch 0, seq 0, no owner: a game nobody has taken yet. The read is consistent so that it sees the matchmaker’s put.',
        },
        {
          from: 'gs',
          to: 'games',
          label:
            'UpdateItem g7 SET epoch = 1, owner = gs-12, slotEpoch = 7 IF epoch = 0 AND (no slotEpoch OR slotEpoch ≤ 7)',
          note: 'The same compare-and-set as every takeover, with gs-12’s slot epoch for slot 413, 7, so a server whose claim on the slot is older can never take the game back. Had another server raised it first, the write would fail and gs-12 would answer moved.',
        },
        {
          from: 'gs',
          to: 'gw',
          label: 'state {seq 0, clocks 3:00 and 3:00, White to move by 20:00:31.0}',
          note: 'The first move must come within 30 seconds of the owner taking the game, or the game is canceled unrated. Ben’s hello, 40 ms later, finds g7 already loaded.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'move',
      title: 'White’s move is checked, stored, charged and delivered',
      kind: 'sync',
      summary:
        'Ana plays ply 23. gs-12 checks it, charges her 4.13 seconds, stores it with one conditional write and only then acknowledges it to Ana and sends it to Ben, with both clocks.',
      runsOn:
        'Gateway A on ECS Fargate → game server on ECS Fargate → Amazon DynamoDB → gateway B on ECS Fargate',
      participants: [
        { id: 'ana', label: 'Ana’s app', service: 'Browser' },
        { id: 'gwa', label: 'Gateway A', service: 'ECS Fargate' },
        { id: 'gs', label: 'gs-12', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB' },
        { id: 'gwb', label: 'Gateway B', service: 'ECS Fargate' },
        { id: 'ben', label: 'Ben’s app', service: 'Phone' },
      ],
      steps: [
        {
          from: 'ana',
          to: 'gwa',
          label: 'move {g7, ply 23, m-a41, g1f3}',
          note: 'One move in flight at a time. The app shows it at once and marks it pending until the ack.',
        },
        {
          from: 'gwa',
          to: 'gs',
          label: 'move + Ana’s round trip 80 ms',
          note: 'The gateway measures the round trip from its pings and passes the median of the last five. It also starts its 250 ms timer for this move, which counts it late if no ack comes back.',
        },
        {
          from: 'gs',
          to: 'gs',
          label: 'seq 22, White to move, legal; elapsed 4,210 − 80 = 4,130 ms',
          note: 'Elapsed runs from 20:04:08.090, when gs-12 sent Ben’s ply 22, to 20:04:12.300, when it received this move. Ana had 95,400 ms: 95,400 − 4,130 + 2,000 increment = 93,270.',
        },
        {
          from: 'gs',
          to: 'games',
          label:
            'UpdateItem g7 append g1f3, seq = 23, lastWhite = m-a41, white 93,270, clockStart 20:04:12.300 IF epoch = 1 AND seq = 22 AND active',
          note: 'About 650 bytes (400 + 11 × 23), 1 write unit. If the call times out, gs-12 sends the same write again, up to 3 times; a failure that returns the item with seq 23 and m-a41 means the first try landed. If the outcome is still unknown, the game accepts nothing until a consistent read settles it.',
        },
        {
          from: 'gs',
          to: 'gwa',
          label: 'ack {ply 23, m-a41, clocks} after 6 ms',
          note: 'Sent only after DynamoDB confirmed, which it does once the item is stored across zones.',
          style: 'reply',
        },
        {
          from: 'gs',
          to: 'gwb',
          label: 'move {ply 23, g1f3, white 93,270, black 101,800}',
          note: 'At the same instant, and one copy to each gateway that has spectators of g7. Ben’s clock starts now: gs-12 sets the game’s timer to flag him at 101.8 s plus his allowance of up to 300 ms.',
          style: 'async',
        },
        {
          from: 'gwb',
          to: 'ben',
          label: 'move',
          note: 'The app counts Ben’s clock down from the server’s value, which every move corrects. A lost frame shows up as a gap in ply numbers, and the app says hello again.',
          style: 'async',
        },
      ],
    },
    {
      id: 'reconnect',
      title: 'Black drops on his turn and comes back inside the grace period',
      kind: 'sync',
      summary:
        'Ben’s socket closes right after his app sent ply 24, and the frame is lost. His clock keeps running. Nine seconds later his app reconnects through another gateway, gets the position, and resends the same move, which is applied once.',
      runsOn:
        'Gateway B and gateway C on ECS Fargate → game server on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'ben', label: 'Ben’s app', service: 'Phone' },
        { id: 'gwb', label: 'Gateway B', service: 'ECS Fargate' },
        { id: 'gwc', label: 'Gateway C', service: 'ECS Fargate' },
        { id: 'gs', label: 'gs-12', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'gwb',
          to: 'gs',
          label: 'left {g7, ben} at 20:04:20.0',
          note: 'Ben’s move frame for ply 24 died with the socket. It is his turn, so gs-12 adds an abandonment deadline, 20:05:20.0, to the game’s timer beside his flag time, 20:05:54. Whichever comes first ends the game.',
        },
        {
          from: 'ben',
          to: 'gwc',
          label: 'new socket, hello {g7, lastSeq 23} at 20:04:29.0',
          note: 'The app retries after a random wait of up to 5 seconds and lands on another gateway; any gateway can serve any game.',
        },
        {
          from: 'gwc',
          to: 'gs',
          label: 'hello, routed by slot 413',
          note: 'Gateway C finds gs-12 in its own copy of the directory. Nothing is read from the table: gs-12 holds the game in memory.',
        },
        {
          from: 'gs',
          to: 'gwc',
          label: 'state {seq 23, Ben to move, black 85,106 and running}',
          note: '101,800 minus the 16.7 seconds since ply 23 was sent. The abandonment deadline is cleared.',
          style: 'reply',
        },
        {
          from: 'gwc',
          to: 'gs',
          label: 'move {g7, ply 24, m-b77, e7e5}, the pending move unchanged',
          note: 'Charged 16.79 s − 0.12 s allowance = 16.67 s: the time offline counts, as the rules say. Ben keeps 101,800 − 16,674 + 2,000 = 87,126 ms.',
        },
        {
          from: 'gs',
          to: 'games',
          label:
            'UpdateItem g7 append e7e5, seq = 24, lastBlack = m-b77 IF epoch = 1 AND seq = 23 AND active',
          note: 'Had the first frame reached gs-12 before the drop, seq would already be 24 with lastBlack m-b77: gs-12 would acknowledge again and write nothing. A different move id at a stored ply is answered rejected with the current seq.',
        },
        {
          from: 'gs',
          to: 'gwc',
          label: 'ack {ply 24, m-b77}; move to Ana’s gateway',
          note: 'The move reaches Ana’s gateway in the same instant. Ana’s clock starts.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'failover',
      title: 'The owner stops and another server takes its games without losing a move',
      kind: 'async',
      summary:
        'gs-12 stalls at 20:04:40 with Ana to move at ply 25. Its lease runs out, gs-31 claims slot 413, raises g7’s epoch to 2 and restarts Ana’s clock. When gs-12 wakes up, its next write fails on the epoch.',
      runsOn:
        'Game servers on ECS Fargate → Amazon DynamoDB directory → Amazon DynamoDB games and its activeBySlot index → gateways on ECS Fargate',
      participants: [
        { id: 'old', label: 'gs-12', service: 'ECS Fargate' },
        { id: 'dir', label: 'Directory', service: 'DynamoDB' },
        { id: 'new', label: 'gs-31', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB + index' },
        { id: 'gw', label: 'Gateways', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'old',
          to: 'dir',
          label: 'last renewal at 20:04:37.5: leaseUntil 20:04:52.5',
          note: 'gs-12 stops responding at 20:04:40. Gateways see their streams to it stall, keep their sockets and tell the apps that the game is reconnecting.',
        },
        {
          from: 'new',
          to: 'dir',
          label:
            'UpdateItem slot#413 SET owner = gs-31, slotEpoch = 8, priorLease = 20:04:52.5 IF owner = gs-12 AND slotEpoch = 7',
          note: 'At its scan at 20:04:55.2, 2.7 seconds after the lease ran out; claims wait 2 seconds past a lease, far more than the clocks of two tasks disagree. The scan is eventually consistent and could show a lease older than gs-12’s latest renewal, so gs-31 claims only after a consistent GetItem of server#gs-12 shows leaseUntil 20:04:52.5, more than 2 seconds past; that read also gives priorLease. gs-31 holds 14 slots, under its share of 17 with 68 live servers. Of several servers trying, one write wins.',
        },
        {
          from: 'new',
          to: 'games',
          label: 'Query activeBySlot = 413',
          note: '977 game ids, keys only, under 1 MB in one page. The index is eventually consistent, so a game created a moment ago can be missing; its players’ hellos, or the sweep every owner makes of its slots each minute, bring it in.',
        },
        {
          from: 'new',
          to: 'games',
          label:
            'GetItem g7 ConsistentRead; UpdateItem SET epoch = 2, owner = gs-31, slotEpoch = 8, white = 84,870, clockStart = 20:04:55.4 IF epoch = 1 AND seq = 24 AND slotEpoch ≤ 8',
          note: 'Ten games at a time, about 1,000 a second, and any game with a waiting hello first. Seq is 24: every acknowledged move is there, because gs-12 acknowledged only after these writes.',
        },
        {
          from: 'new',
          to: 'new',
          label:
            'Ana: 93,270 − (20:04:37.5 − clockStart 20:04:29.1) = 84,870 ms, the value that write stored',
          note: 'g7 carries slotEpoch 7, the epoch gs-31’s claim displaced, so clockStart was written by gs-12, the owner whose lease gs-31 read, and the charge is valid. The side to move is charged up to the dead owner’s last renewal, the priorLease gs-31 recorded with its claim minus 15 seconds, and not for the outage after it; a renewal by gs-12 after it wakes cannot change that. Had her time run out before that renewal, gs-31 would end the game on time at once. Her clock restarts at 20:04:55.4, the clockStart the takeover wrote, so a second change of owner before she plays charges her only from there and never for this outage again.',
        },
        {
          from: 'gw',
          to: 'new',
          label: 'hello {g7, lastSeq 24} for Ana and Ben, at 20:04:56.1',
          note: 'At their next directory read. Ana’s app resends a pending move if it had one, under the same ply and move id. Play resumes 16 seconds after gs-12 stopped.',
        },
        {
          from: 'old',
          to: 'games',
          label: '20:04:58: UpdateItem g7 ply 25 IF epoch = 1 AND seq = 24',
          note: 'gs-12 was only paused and wakes holding a move it received before the stall. ConditionalCheckFailed returns the item with epoch 2: gs-12 drops g7 without acknowledging, and drops slot 413 at its next directory read. Should a gateway with a stale copy of the directory send it a hello for g7 meanwhile, its attempt to take g7 again fails too, because the item carries slot epoch 8 and gs-12 holds 7.',
        },
      ],
    },
    {
      id: 'end',
      title: 'Black runs out of time, the game ends once and both ratings change once',
      kind: 'async',
      summary:
        'At ply 52 Ben has 3.1 seconds and does not move. gs-31’s timer fires, the timeout is written with a condition that nothing else moved, and the stream carries the end to the rater and the archiver.',
      runsOn:
        'Game server on ECS Fargate → Amazon DynamoDB games → DynamoDB Streams → AWS Lambda rater → Amazon DynamoDB ratings; AWS Lambda archiver → Amazon S3',
      participants: [
        { id: 'gs', label: 'gs-31', service: 'ECS Fargate' },
        { id: 'games', label: 'Games', service: 'DynamoDB + stream' },
        { id: 'rater', label: 'Rater', service: 'AWS Lambda' },
        { id: 'ratings', label: 'Ratings', service: 'DynamoDB' },
        { id: 'arch', label: 'Archiver', service: 'AWS Lambda' },
        { id: 's3', label: 'Archive', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'gs',
          to: 'gs',
          label: 'timer at 20:09:43.220: no move from Ben, Ana can mate',
          note: 'Ply 51 was sent at 20:09:40.000, and Ben had 3,100 ms plus his 120 ms allowance. Had Ana only a bare king, the result would be a draw. Checkmate, resignation and abandonment end a game through the same write.',
        },
        {
          from: 'gs',
          to: 'games',
          label:
            'UpdateItem g7 SET status = finished, result 1-0, how timeout, endedAt REMOVE activeSlot IF epoch = 2 AND seq = 51 AND active',
          note: 'Ben’s move arriving at 20:09:43.400 is answered rejected: the game is over. A checkmate is written in the move’s own write, so the mating move and the result commit together. gs-31 counts one rated game ended.',
        },
        {
          from: 'games',
          to: 'rater',
          label: 'stream record, passed by the filter: old status active, new finished, rated',
          note: 'The function is invoked only for records that pass the filter, about 1,333 a second out of about 108,000 at peak, TTL deletions included; moves never reach it. Delivery is at least once.',
          style: 'async',
        },
        {
          from: 'rater',
          to: 'ratings',
          label: 'GetItem ana#blitz (v 311) and ben#blitz (v 207), ConsistentRead',
          note: 'Glicko-2 from both ratings and deviations: about plus 7 for Ana and minus 7 for Ben.',
        },
        {
          from: 'rater',
          to: 'ratings',
          label:
            'TransactWriteItems: Put rated#g7 IF not exists; ana 1,619 v 312 IF v = 311; ben 1,648 v 208 IF v = 207',
          note: 'A repeat finds the marker and changes nothing. A version that moved, because the same player finished another game, makes the rater read again and recompute, up to 5 rounds before the record is retried. The rater counts it on time if this commits within 60 seconds of endedAt.',
        },
        {
          from: 'games',
          to: 'arch',
          label: 'the same record, on the archiver’s own mapping',
          note: 'Its filter also passes canceled games. Two readers per shard, the most the stream should have.',
          style: 'async',
        },
        {
          from: 'arch',
          to: 's3',
          label: 'PutObject games/g7.json: PGN, move times, result',
          note: 'Same key on a repeat, so a retry rewrites the same object. This is the hook where offline fair-play analysis reads finished games.',
        },
        {
          from: 'arch',
          to: 'games',
          label:
            'UpdateItem g7 SET expiresAt = endedAt + 30 days IF status IN (finished, canceled)',
          note: 'Only after the object exists, so an item is never set to expire before it is archived. A canceled game ends with the same kind of write, which also sets endedAt, so it is archived and expires the same way. The filter ignores this change, because the old status is no longer active.',
        },
      ],
    },
    {
      id: 'watch',
      title: 'A spectator joins a game that 100,000 people watch',
      kind: 'direct',
      summary:
        'A spectator asks gateway W for g9, owned by gs-5. W is already on g9’s watch list, so it answers from its own copy; every move then reaches W as one frame from gs-5, and W writes it to its 606 spectators of g9.',
      runsOn: 'Gateway on ECS Fargate → game server on ECS Fargate → gateways on ECS Fargate',
      participants: [
        { id: 'fan', label: 'Spectator', service: 'Browser' },
        { id: 'gw', label: 'Gateway W', service: 'ECS Fargate' },
        { id: 'gs', label: 'gs-5', service: 'ECS Fargate' },
        { id: 'others', label: 'Other gateways', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'fan',
          to: 'gw',
          label: 'watch {g9}',
          note: 'Spectators send nothing else: the owner accepts moves only from the two players named in the token and the item.',
        },
        {
          from: 'gw',
          to: 'gs',
          label: 'watch {g9} from W, the first on this gateway',
          note: 'gs-5 adds W to g9’s watch list and answers with the state; later spectators of g9 on W are answered from W’s copy, which every move keeps current.',
        },
        {
          from: 'gs',
          to: 'gw',
          label: 'state {seq 37, clocks}',
          note: 'The watch list is in gs-5’s memory. After a failover W sends watch again to the new owner, with the hellos of its players.',
          style: 'reply',
        },
        {
          from: 'gs',
          to: 'others',
          label: 'move {ply 38}, one frame per gateway on the list',
          note: 'Spectators spread evenly, so all 165 gateways are on the list: 165 frames per move, sent after the write, like the players’ copies.',
          style: 'async',
        },
        {
          from: 'gw',
          to: 'fan',
          label: 'move {ply 38} to each of W’s 606 spectators of g9',
          note: 'A socket more than 64 KB behind gets no more frames; when it drains it gets the latest state instead, so a slow spectator skips moves but never sees one that was not stored.',
          style: 'async',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we pair players quickly and fairly?',
      options: [
        {
          name: 'First come, first served per time control',
          pros: 'Instant games and almost nothing to build.',
          cons: 'A beginner meets a master, and both leave unhappy.',
        },
        {
          name: 'Fixed rating bands, one queue per band and time control',
          pros: 'Simple queues, with every game inside a known band.',
          cons: 'Two close players on either side of a boundary never meet, and the edge bands stay empty.',
        },
        {
          name: 'A sorted pool per time control with a widening window',
          pros: 'The closest available opponent, with waits bounded by how fast the window grows.',
          cons: 'Pairing must be atomic, and the widening needs tuning.',
        },
      ],
      choice:
        'A sorted set per time control, scored by rating, which is a band that moves with each player instead of a fixed one. A window of ±50, or ±150 while the rating deviation is above 110, grows by 50 every 2 seconds to ±500 at 18 seconds, and from 20 seconds any rating will do. A pass every 500 ms pairs oldest first, each seek with the closest rating inside the wider of the two windows. About 10,000 seeks wait at peak, 3 seconds on average; a pass drops any seek older than 5 minutes and marks its hash expired, and the gateway tells the app.',
    },
    {
      question: 'How do we keep one seek out of two games, and a pair from getting lost?',
      options: [
        {
          name: 'Read both seeks, then remove them one by one',
          pros: 'Plain commands, nothing to script.',
          cons: 'Two overlapping passes can both read Ben and pair him twice; a crash between removals leaves one seek half taken.',
        },
        {
          name: 'Seeks in DynamoDB, paired in a transaction with the game item',
          pros: 'One transaction removes both seeks and creates the game, durably.',
          cons: 'Range reads by rating on a table that changes 3,333 times a second, from a global index that lags, and transactions that conflict on every popular seek.',
        },
        {
          name: 'One script on the pool node, a pending list and a game id derived from the seeks',
          pros: 'Both seeks go or neither, overlapping passes are harmless, and the step to the table is repaired by any pass.',
          cons: 'The pools live on one cache node whose replication is asynchronous, so a failover can lose seeks.',
        },
      ],
      choice:
        'The script. It checks that both members are still in the pool, removes them, marks both hashes paired and puts the pair on the pool’s pending list, all at once, since a script runs with nothing else in between. The game item is put with a condition that it does not exist, under a game id hashed from the two seek ids, then a second script marks both seeks ready, only if the pair is still on the pending list. Any pass finishes a pending pair older than 2 seconds by putting the same item again. Each pool has an owner key so that one task usually runs it, with a 3-second expiry; when both tasks overlap, the script is what keeps them correct. A failover can lose a seek, which the app sees through its gateway and makes again, or lose a pairing whose item was already put: no one says hello to that game, and the 60-second sweep adopts it and cancels it unrated 30 seconds later.',
    },
    {
      question: 'How do a million games spread over servers?',
      options: [
        {
          name: 'A directory row per game naming its server',
          pros: 'Any game can move on its own, and placement can follow load exactly.',
          cons: 'A lookup on every connect, a write per game per move of owner, and 14,500 rows to rewrite when a server dies.',
        },
        {
          name: 'A consistent-hash ring of servers',
          pros: 'No map at all: every gateway computes the owner from the list of live servers.',
          cons: 'Each gateway can see a different list for a moment, so two servers can each believe they own a game, and a change of membership moves games no one asked to move.',
        },
        {
          name: 'Fixed slots with one owner each, claimed with conditional writes',
          pros: '1,024 rows that every gateway holds in memory, and a change of owner that is one write per slot.',
          cons: 'A slot’s 977 games move together, and the share rule must leave room for a lost zone.',
        },
      ],
      choice:
        'Slots. slot = hash(gameId) mod 1,024, stored on the game. A server claims a slot only while it holds fewer than ceil(1,024 ÷ live servers) + 1, counting the live servers from the lease rows: 16 with 69 servers, 24 with the 46 a zone’s loss leaves, so the zone’s slots always fit. A server above that number releases one slot a minute, which is how slots return after replacements start. The +1 matters during deploys: 75 servers are live at once, and without it the servers already at their share could not take the slots that stopping servers release. Each server is planned for 25,000 games, and the most a server can hold is 24 × 977 ≈ 23,450.',
    },
    {
      question: 'How is one owner per game enforced when a server can pause and wake up?',
      options: [
        {
          name: 'A lease per slot and nothing more',
          pros: 'Cheap: one renewal every 5 seconds per server.',
          cons: 'A server paused past its lease wakes up believing it still owns the slot and writes moves on top of the new owner’s.',
        },
        {
          name: 'A lock service with sessions',
          pros: 'Familiar, and it says who owns what at any moment.',
          cons: 'Another system on the critical path, and a lock that expires under a paused holder fences nothing unless the store checks a token anyway.',
        },
        {
          name: 'An epoch on each game’s item, checked by every write',
          pros: 'DynamoDB itself refuses a write from an old owner, at the moment of the write.',
          cons: 'A read and a write per game when its owner changes.',
        },
      ],
      choice:
        'Both levels, each for its own job. The lease on a server’s row, renewed every 5 seconds and valid for 15, decides who should own a slot, and a claim is a compare-and-set on the slot’s owner and slot epoch as read, made only after a consistent read of the old owner’s row shows its lease ran out more than 2 seconds ago, since the directory scan is eventually consistent. The epoch on the game’s item is the fencing token: taking a game is SET epoch = e + 1, slotEpoch = s, the side to move’s charged clock and clockStart = now IF epoch = e AND seq = n AND (attribute_not_exists(slotEpoch) OR slotEpoch ≤ s), with e and n read just before, so the taker’s board is built from exactly the item it fenced, and s the slot epoch of the taker’s own claim, so a server that lost the slot, even one with a stale copy of the directory, cannot take a game back, and every move, timeout, resignation and end is written IF epoch = mine. A displaced owner learns at its first write, from the item that the failed condition returns, and drops the game. The lease alone could let two servers serve for a moment; the epoch is why only one of them can change anything.',
    },
    {
      question: 'Where do moves live, and how is each one applied once and in order?',
      options: [
        {
          name: 'Only in the owner’s memory, written at the end',
          pros: 'The fastest moves and no storage on the move path.',
          cons: 'A crashed owner forgets every game it held, including moves both players saw.',
        },
        {
          name: 'One item per move in a log table',
          pros: 'Writes of constant size, and the log can grow without limit.',
          cons: 'Checking the owner’s epoch needs a transaction with the game item, two items at twice the cost, four write units a move instead of one; or a fence built into the log’s positions.',
        },
        {
          name: 'The moves inside the game’s one item',
          pros: 'One conditional write checks the epoch, the previous ply and the status together, and a takeover or a replay reads one item.',
          cons: 'The item is rewritten on every move, so long games cost 2 units a move, and an item has a size limit.',
        },
      ],
      choice:
        'One item per game. Each move is one UpdateItem that appends the move and sets seq, the clocks, the receive time and the side’s last move id, IF epoch = mine AND seq = ply − 1 AND status = active. With short attribute names a game item is about 400 bytes plus 11 per ply, so it passes 1 KB after 56 plies, and the average is about 1.2 units a move. The ply orders moves, and the move id tells a resend from a different move: the item keeps each side’s last move id, and the client resends only its one pending move. The item limit of 400 KB is tens of thousands of plies; the rules end any game long before that.',
    },
    {
      question: 'Who decides how much time each player has left?',
      options: [
        {
          name: 'Each client runs its own clock',
          pros: 'Exactly what the player sees, with no network effects.',
          cons: 'A modified client can stop its clock, so it cannot be trusted.',
        },
        {
          name: 'The owner’s clock from its own receive times',
          pros: 'One authority, and timeouts fire from the owner’s timer.',
          cons: 'A player on a slow network loses their round trip on every move.',
        },
        {
          name: 'The owner’s clock with a capped lag allowance',
          pros: 'Fair across networks while the owner stays the authority.',
          cons: 'Lag must be measured, and the cap must be small enough not to be gamed.',
        },
      ],
      choice:
        'The owner’s clock with an allowance: elapsed is the time from sending the opponent’s move to receiving the reply, both on the owner’s own clock, and the allowance is the smaller of the player’s recent round trip, measured by the gateway from its pings, and 300 ms. The charge is never below zero, so a premove costs nothing. Clients only show a countdown that each move corrects. A player who fakes a slow network gains at most 300 ms a move. Time while a write waits on DynamoDB is not charged to anyone: the mover is charged up to the receive time, and the opponent’s clock starts when the move is sent.',
    },
    {
      question: 'What happens to the clocks when the owner dies?',
      options: [
        {
          name: 'Charge the side to move for the whole outage',
          pros: 'Nothing special to build.',
          cons: 'A player in a fast game can lose on time to 20 seconds of a server failure that was not theirs.',
        },
        {
          name: 'Give back everything since the last stored move',
          pros: 'No player loses time to a failure.',
          cons: 'A player who had been thinking for a minute when the owner died gets that minute back.',
        },
        {
          name: 'Charge up to the dead owner’s last lease renewal, then restart',
          pros: 'Thinking time before the failure is charged, and the failure itself is not.',
          cons: 'The seconds between the last renewal and the takeover, up to about 20, or about 30 after a zone loss, are free for the side to move, and somewhat more if a second failover strikes before the first takeover reached the game.',
        },
      ],
      choice:
        'Charge up to the last renewal, from clockStart. The item has the remaining clocks and clockStart, the receive time of the last move or the time of the last takeover; the claimer reads the dead owner’s lease with a consistent read and records it on the slot row with its claim, which is the last renewal plus 15 seconds, so a server that wakes and renews later cannot move it. The new owner charges the side to move max(0, last renewal − clockStart) only when the item’s slotEpoch is the slot epoch its claim displaced, so clockStart and the lease come from the same owner; otherwise, after a second failover that struck before the first takeover reached the game, it charges nothing and restarts the clock. Its takeover write stores that remaining time with clockStart set to the takeover time, so a second change of owner before the side to move plays charges only from the first takeover. Both times in a charge come from one owner’s clock: clockStart and the last renewal were written by the owner that died. After a move, the charge includes the few milliseconds of that move’s write. If it empties the clock, the game ends on time at once. A planned handoff charges up to the moment the old owner let the slot go, so a deploy costs players only the 2 or 3 seconds of the handoff.',
    },
    {
      question: 'How does a player who drops resume exactly where they were?',
      options: [
        {
          name: 'Reload the game from the table on every reconnect',
          pros: 'Always the stored truth.',
          cons: 'A read per reconnect, and a pending move is lost unless the client resends it under a key the server recognises.',
        },
        {
          name: 'Pause the clock until the player is back',
          pros: 'Kind to bad networks.',
          cons: 'A player in a lost position pulls the cable and the game never ends.',
        },
        {
          name: 'Resume from the owner with the last ply seen, and resend the pending move unchanged',
          pros: 'No read, the exact position, and a move in flight applied once in effect.',
          cons: 'The clock keeps running while the player is away.',
        },
      ],
      choice:
        'Resume from the owner. hello {gameId, lastSeq} on any gateway returns the moves after lastSeq and both clocks; the client then resends its one pending move with the same ply and move id. If that ply is stored with that move id, the owner acknowledges it again; if another move id holds it, the owner answers rejected with the current seq; otherwise it is applied as usual. The clock runs while the player is away, and 60 seconds disconnected while it is their turn loses the game.',
    },
    {
      question: 'How are abandoned games and timeouts decided, and decided once?',
      options: [
        {
          name: 'A sweeper that scans active games for expired clocks',
          pros: 'Works even if no server holds the game.',
          cons: 'A scan of a million items, a second writer racing the owner’s moves, and timeouts seconds late.',
        },
        {
          name: 'A timer per game on its owner, written with a condition',
          pros: 'Exact to the millisecond, handled in order with the game’s moves, and fenced like a move.',
          cons: 'The timers live in memory, so a new owner must rebuild them.',
        },
      ],
      choice:
        'One timer per game on its owner: the earliest of the side to move’s flag time (remaining time plus allowance), its abandonment deadline if it is disconnected (60 seconds, counted from the later of the disconnect and the start of its turn), and the first-move deadline (30 seconds after the owner took the game for White, 30 seconds after White’s first move for Black). A move and the timer are handled one after the other, so a move that arrived in time is processed first. The result is written IF epoch = mine AND seq = n AND status = active, so one way of ending wins and a displaced owner cannot end the game. When both players are away only the side to move’s timers run, so that side loses. A game with fewer than two plies is canceled unrated. A new owner rebuilds the timer from the item when it takes the game, and players it has not heard from count as disconnected from that moment.',
    },
    {
      question: 'How are ratings updated once per game?',
      options: [
        {
          name: 'The owner updates both ratings after the end write',
          pros: 'The new rating is known at once.',
          cons: 'A second table on the game path, and a crash between the end write and the rating write rates a game never; a retry after a timeout rates it twice.',
        },
        {
          name: 'The owner sends a message to a rating queue',
          pros: 'Ratings are decoupled from play.',
          cons: 'A write and a send that can come apart, which needs an outbox or a sweeper to repair.',
        },
        {
          name: 'The table’s stream into a rater, with a marker per game in the rating transaction',
          pros: 'The end write is the only step, and any number of deliveries rate a game once in effect.',
          cons: 'A second or two before the rating shows, and a rater stopped for a day loses its records.',
        },
      ],
      choice:
        'The stream. A filter passes only records whose old status is active and new status is finished on a rated game. The rater reads both ratings with consistent reads and writes one transaction: put the marker for the game if it does not exist, and each rating with version + 1 if the version is the one it read. A transaction refused by the marker means the game is already rated; refused by a version, the rater reads again, up to 5 rounds. A record that throws twice is written to a parked-games queue, but only when it is the only failing record of its batch; two or more failures, throttling and timeouts fail the batch, so a bug stalls the shard and pages instead of quietly parking. Markers expire after 30 days, longer than any replay: stream records live 24 hours and parked ones 14 days.',
    },
    {
      question: 'How do 100,000 spectators of one game get its moves?',
      options: [
        {
          name: 'Spectators poll the replay API',
          pros: 'Nothing new to build, and caches help.',
          cons: 'A second of delay per poll, and 100,000 polls a second for one game.',
        },
        {
          name: 'A pub/sub tier: the owner publishes each move, gateways subscribe per game',
          pros: 'Any fan-out, and owners never learn who watches.',
          cons: 'Another system to size and fail over, on the path of every spectated move.',
        },
        {
          name: 'The owner sends one copy to each gateway that has spectators',
          pros: 'No new component; the owner already sends to two gateways per move.',
          cons: 'The owner keeps a watch list per game, and gateways send watch again after a failover.',
        },
      ],
      choice:
        'From the owner. A gateway is on a game’s watch list while it has at least one spectator of it; the owner sends each stored move to every gateway on the list, at most 165 frames a move, and the gateway writes to its own sockets, about 606 for the hottest game. A socket more than 64 KB behind is skipped until it drains and then gets the latest state. A pub/sub tier becomes worth it when one game’s spectators need more gateways than an owner should feed.',
    },
    {
      question: 'Which front door holds 2.5 million sockets?',
      options: [
        {
          name: 'API Gateway WebSocket APIs',
          pros: 'Managed connections and no socket fleet.',
          cons: 'A call per connection for every push, connections ended after 2 hours, idle ones after 10 minutes, and 500 new connections a second by default, against about 278,000 a second when a zone’s 1.39 million sockets reconnect.',
        },
        {
          name: 'A Network Load Balancer in front of our own gateways',
          pros: 'Plain TCP and very high connection rates.',
          cons: 'AWS WAF cannot attach to it, so rate rules and filtering move into the gateways.',
        },
        {
          name: 'An Application Load Balancer with AWS WAF in front of our own gateways',
          pros: 'Native WebSockets, WAF rate rules at the door, and the same load balancer for the small HTTP API.',
          cons: 'An idle timeout to keep alive with pings, and a fleet of gateways to run.',
        },
      ],
      choice:
        'The Application Load Balancer, one for sockets and API, with two target groups. Gateways ping every 20 seconds, inside the 60-second idle timeout. The gateways are stateless: they hold sockets, measure round trips, route by slot and keep one stream to each game server, so losing one costs its players a reconnect.',
    },
    {
      question: 'Where do anti-cheat checks plug in?',
      options: [
        {
          name: 'An engine check on every move, inline',
          pros: 'Catches some cheating during the game.',
          cons: 'Engine time on the move path of 100,000 moves a second, and a slow or failing checker delays or blocks play.',
        },
        {
          name: 'Detection on the client',
          pros: 'Sees the device itself.',
          cons: 'The client is what a cheater controls.',
        },
        {
          name: 'Offline analysis of finished games, and a flag that refuses seeks',
          pros: 'Nothing on the move path, and the evidence includes every move’s time.',
          cons: 'A cheater is stopped only after games, and correcting ratings is a separate process.',
        },
      ],
      choice:
        'Hook points only, since detection is out of scope. Every finished game lands in the archive with the time charged for each move, which is what an offline detector reads, and the fair-play flag on a player’s rating row, read by the matchmaker at every seek, refuses a flagged account. Neither touches the owner or the move write.',
    },
  ],
  wrapUp:
    'Pool seeks by time control in sorted sets, pair the closest ratings in a window that widens with waiting, and remove both seeks in one script with a pending list that repairs the step to the table. Put each game in one of 1,024 slots, each owned by one server under a lease, and make every change to a game one conditional write on its item that checks the owner’s epoch, the previous ply and the status, acknowledging a move only after that write. Charge clocks on the owner with a capped lag allowance, decide every ending once with the same condition, move a dead owner’s games by raising their epochs, and rate each game once from the table’s stream under a marker keyed by the game id.',
  guarantees: {
    provides: [
      {
        property: 'Pairing',
        promise:
          'A seek is removed from its pool at most once, together with its partner, by one script, so while the pools node does not fail over a player cannot be paired twice from one seek; a player has one open seek at a time. A pairing whose game item was not put is finished by any later pass after 2 seconds, and the game id derived from the two seeks makes that repeat put nothing new.',
      },
      {
        property: 'Ownership',
        promise:
          'At any moment at most one server can change a game: the one whose epoch is on the item, because every write is conditional on it and taking a game raises it with a compare-and-set on the epoch and seq read, so the new owner starts from the exact item it fenced. Two servers can briefly both believe they own a slot after a pause; the old one’s first write fails on any game the new owner has already taken, and it drops that game; a write that lands first is a normal move, and the taker’s condition on seq fails, so it reads again and retries.',
      },
      {
        property: 'Moves',
        promise:
          'A move is acknowledged, and shown to anyone, only after DynamoDB has stored it, which it does across zones before answering, so an acknowledged move survives the loss of its owner or of a zone. Moves apply in ply order, each once in effect: a resend at the same ply with the same move id is acknowledged without a write, and any other move at a stored ply is rejected.',
      },
      {
        property: 'Clocks',
        promise:
          'Time is charged by the owner from its own receive and send times, minus at most 300 ms of lag allowance per move. A timeout is written once, by the owner, with a condition that no move was stored after the one it timed. Time while a write waits on DynamoDB is charged to neither player, except after a failover, whose charge starts at clockStart, the last move’s receive time or the previous takeover.',
      },
      {
        property: 'Endings',
        promise:
          'A game ends one way: the end is a write conditional on the status being active, the owner’s epoch and the last ply, and a checkmate commits in the same write as the mating move.',
      },
      {
        property: 'Ratings',
        promise:
          'Each rated game’s end reaches the rater at least once, made harmless by the marker keyed by game id that its rating transaction puts; both players’ ratings change in that same transaction, each conditional on the version read.',
      },
      {
        property: 'Resume',
        promise:
          'A player who says hello with the last ply they saw gets every stored move after it and both clocks, from any gateway; a lost or delayed frame is detected by its ply number and repaired the same way.',
      },
      {
        property: 'Failover',
        promise:
          'The games of a dead owner accept moves again 12 to about 21 seconds after it stops, and about 30 seconds after a zone is lost, with every acknowledged move in place.',
      },
      {
        property: 'Spectators',
        promise:
          'Spectators see only stored moves, in order; a slow one may skip to the latest state.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, returns the item on a failed condition when asked, and answers a write only after it is stored across zones.',
      'DynamoDB Streams holds each change once, in order per item, for 24 hours.',
      'A script on the pools node runs with no other command in between.',
      'Task clocks agree within a few milliseconds through Amazon Time Sync; claims wait 2 seconds past a lease, so leases tolerate far more drift than that. Each clock charge compares two times from one owner’s clock: a move’s with its own send and receive times, a takeover’s with the clockStart and the last renewal that the dead owner wrote, charged only when the item’s slotEpoch shows that owner wrote clockStart.',
      'Clients keep one move in flight and resend it unchanged after a reconnect.',
      'The chess rules code on the owner is correct; client and server share it for showing legal moves.',
    ],
    doesNotGuarantee: [
      'Seeks and fresh pairings across a failover of the pools cache, whose replication is asynchronous. A lost seek is made again by the app; a game item left without players is adopted by the sweep within about a minute and canceled unrated 30 seconds later, and its two players have seeked again by then. A failover can also bring back a seek whose player was already told of their game: a later pass can pair it again, and the opponent in that second game waits for a first move for 30 seconds before it is canceled unrated.',
      'A short wait or a close rating in a rare pool or at the ends of the rating range. From 20 seconds any rating in the pool will do, and a pool with one seek pairs no one.',
      'A seek of a player whose gateway died and who did not come back: it stays in the pool until a pass drops it at 5 minutes, and an opponent paired with it waits for a first move for 30 seconds before the game is canceled.',
      'A rating fresh to the last game: a seek made a second or two after a game ends can use the rating from before it.',
      'Credit for network delay above 300 ms a move, or for a reconnect: a player whose socket or gateway drops on their turn loses the seconds the reconnect takes.',
      'Charging the seconds of a failover: the side to move gets back the time between the dead owner’s last renewal and the takeover: up to about 20 seconds (claimable 17 seconds after the renewal, claimed within 2 more, taken within about 1), or about 30 after a zone loss, when taking a server’s 7,200 games adds about 7 seconds. If a second failover strikes a slot before the first takeover reached a game, the new owner charges nothing for the time since that game’s clockStart, so the free time can be somewhat larger.',
      'Draw offers across a change of owner. They live in the owner’s memory, and the player offers again.',
      'The order of rating updates for a player who finishes two games at nearly the same moment. Each update is applied once, in whichever order the rater gets them.',
      'Ratings of games whose stream records expire, after the rater has been stopped for 24 hours. Rater behind pages within minutes.',
      'Failover while the directory table refuses writes: owners keep serving the games whose epochs they hold, but a dead owner’s slots cannot be claimed until it answers again.',
      'Automatic failover of a game server that keeps renewing its lease but cannot serve its streams. Gateways report it through Owner unreachable, and stopping the task turns it into a normal failover.',
      'Play during the loss of a second zone: 23 servers cannot hold a million games.',
    ],
  },
  failures: [
    {
      scenario: 'A game server dies, holding about 14,500 games (14 or 15 slots).',
      impact:
        'Its games accept no moves for 12 to about 21 seconds. Players keep their sockets and see the game reconnecting. Every acknowledged move is in the items.',
      detection:
        'Moves late rises a little; Slots unowned stays quiet unless the slots are not claimed within 10 seconds of the lease running out. ECS RunningTaskCount drops.',
      recovery:
        'Other servers claim its slots and raise each game’s epoch; the side to move is charged up to the last renewal and its clock restarts. ECS starts a replacement, which takes slots as servers above their share release one a minute.',
    },
    {
      scenario:
        'A game server pauses for 20 seconds and wakes up holding moves it received before.',
      impact:
        'Its slots were claimed meanwhile. Moves it received before the pause were never acknowledged; their clients resend them to the new owner. A write it makes before the new owner reaches that game is a normal move, and the taker’s condition on seq fails, so the taker reads again and retries.',
      detection:
        'ConditionalCheckFailedRequests on the games table; the server counts the games it dropped.',
      recovery:
        'Its first write fails on any game the new owner has already taken and returns the item, so it drops that game; its next directory read drops the slots. Its own lease is still renewable, so it stays live and takes slots again under the share rule.',
    },
    {
      scenario: 'A move write times out and the owner cannot tell whether it landed.',
      impact: 'That game waits a few milliseconds to seconds; others are unaffected.',
      detection: 'The SDK’s retries and the owner’s count of unknown outcomes.',
      recovery:
        'The owner sends the same write again, up to 3 times; a failed condition that returns seq at that ply and the same move id means it landed, so it acknowledges. If still unknown, the game accepts nothing until a consistent read settles it, and each resend from the client triggers that read.',
    },
    {
      scenario: 'A gateway dies with about 15,000 sockets.',
      impact:
        'Those players and spectators reconnect to other gateways after a random wait of up to 5 seconds. A player on move loses those seconds from their clock.',
      detection: 'HealthyHostCount on the gateway target group and ECS RunningTaskCount.',
      recovery:
        'Owners see the stream break, mark that gateway’s players disconnected and drop it from every watch list. Reconnected clients say hello and resend pending moves. ECS starts a replacement.',
    },
    {
      scenario: 'A player closes the app in a lost position.',
      impact:
        'The opponent waits at most 60 seconds, or less if the leaver’s clock runs out first.',
      detection: 'None needed; it is a normal ending.',
      recovery:
        'The owner’s timer ends the game by abandonment or on time, and the rater rates it.',
    },
    {
      scenario: 'The matchmaker dies after removing a pair and before putting the game.',
      impact: 'Those two players wait up to about 3.5 seconds longer.',
      detection: 'Nothing pages; the pending list is the repair.',
      recovery:
        'The other task takes the pool when its owner key expires, within 3 seconds, and at its next pass, 500 ms later at most, finds the pair on the pending list, puts the same game item and marks both seeks ready.',
    },
    {
      scenario: 'The pools cache fails over to its replica.',
      impact:
        'Pairing stops until the replica is promoted; writes not yet replicated are lost, so some seeks and fresh pairings vanish.',
      detection:
        'The ElastiCache failover event through SNS; Pairing late if the pause is long; GamesStarted drops.',
      recovery:
        'The matchmaker finds the lost seeks’ hashes gone when gateways ask for their status, and the apps seek again. Games put for pairings whose status was lost are adopted by the sweep and canceled unrated after 30 seconds. A seek that comes back after its player was told can be paired again; that second game gets no first move and is canceled unrated the same way.',
    },
    {
      scenario: 'The rater throws on one game’s record every time.',
      impact: 'That game is not rated; the batch goes on.',
      detection: 'Work parked: a message on the parked-games queue.',
      recovery:
        'Fix the bug and replay the queue: each message names a game and the job, rate or archive, and a replay runs that job from the item, with the marker and the fixed object key making repeats harmless. A bug that throws on every record fails every batch instead, and Rater behind pages.',
    },
    {
      scenario: 'The rater stops after a bad deploy.',
      impact: 'New ratings wait; play and pairing go on with old ratings.',
      detection: 'Rater behind from IteratorAge within minutes; Ratings late soon after.',
      recovery:
        'Roll back. The rater drains the stream in order and repeats nothing, because of the markers. Records older than 24 hours would be gone.',
    },
    {
      scenario: 'The games table throttles, for example a takeover burst above the warmed level.',
      impact:
        'Move writes are retried by the SDK and acknowledgments are late; owners never acknowledge a move they could not write.',
      detection: 'Games DB throttled; Moves late.',
      recovery:
        'On-demand capacity grows toward the raised quota; raise the warm throughput for the next peak. Takeovers run 10 at a time per server to keep bursts near the warmed level.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '23 of 69 servers, 55 of 165 gateways and 5 of 15 API tasks go. About 333,000 games pause for up to about 30 seconds and about 1.39 million sockets reconnect: those through the lost zone’s load balancer node and those to the lost gateways. Pairing pauses if the cache primary was there.',
      detection:
        'HealthyHostCount on both target groups, ECS RunningTaskCount, Game fleet saturated by design, and the ElastiCache failover event.',
      recovery:
        'The 46 servers left claim the orphan slots, up to 24 each, and take their games at about 1,000 a second each. ECS launches replacements in the two zones left, and slots return to them a slot a minute per crowded server.',
    },
  ],
  capacity: {
    assumptions: [
      'Peak: 1 million games at once, 2 million players in games and 500,000 spectators, 2.5 million sockets in all. The hottest game has 100,000 spectators. The average day runs at 60% of the peak, and the quietest hour at 20%.',
      'A game lasts 10 minutes and 60 plies on average; 80% of games are rated.',
      'A seek waits 3 seconds on average.',
      'With short attribute names a game item is about 400 bytes plus 11 per ply. A write costs one unit per KB of the larger of the item before and after, a consistent read one unit per 4 KB, and an eventually consistent read half of that.',
      'Planning figures, to confirm with a load test: a game server of 4 vCPU handles 25,000 games and 2,500 moves a second at about 1 ms of CPU a move; a gateway of 2 vCPU holds 25,000 sockets; an API task of 1 vCPU answers 500 requests a second; a move write takes about 5 ms; a takeover is a read and a write of about 10 ms, 10 at a time per server; the pools node runs at about 30% of its CPU at peak.',
      'Clients answer a ping every 20 seconds. A socket lives 40 minutes on average.',
      'The API serves 4,000 requests a second at peak: the two players’ ratings after each game and about 700 replays.',
    ],
    estimates: [
      {
        label: 'Moves',
        value: '100,000 a second at peak, 5.2 billion a day',
        math: '1M games × 60 plies ÷ 600 s = 100,000/s. Average 60% → 60,000/s × 86,400 ≈ 5.2 billion.',
      },
      {
        label: 'Games and seeks',
        value: '1,667 games and 3,333 seeks a second at peak; 86 million games a day',
        math: '1M ÷ 600 s ≈ 1,667/s, two seeks each. Average 1,000/s × 86,400 = 86.4 million.',
      },
      {
        label: 'Waiting seeks',
        value: 'about 10,000, 1,250 per pool',
        math: '3,333/s × 3 s ≈ 10,000, over 8 pools.',
      },
      {
        label: 'Write units per move',
        value: 'about 1.2',
        math: '400 + 11 × 56 = 1,016 bytes: a game’s first 56 plies cost 1 unit and later ones 2. A 60-ply game: (56 + 4 × 2) ÷ 60 ≈ 1.07; longer games lift the average to about 1.2.',
      },
      {
        label: 'Games table writes',
        value: 'about 130,000 units a second, 87% of the warmed 150,000',
        math: 'Moves 100,000 × 1.2 = 120,000; creates 1,667 × 1; adoptions 1,667 × 1; ends 1,667 × 2 (items over 1 KB); expiry writes 1,667 × 2. 120,000 + 1,667 + 1,667 + 3,333 + 3,333 ≈ 130,000. The activeBySlot index is written at creation and at the end only: 3,333 a second.',
      },
      {
        label: 'A zone’s takeover burst',
        value: 'about 140,000 write and 48,000 read units a second for about 7 seconds',
        math: '333,000 games ÷ (46 servers × 1,000/s) ≈ 7.2 s. Writes: the surviving two thirds of moves 80,000 + other writes about 10,000 + takeovers 46,000 × 1.1 ≈ 140,000, 93% of 150,000. Reads: 46,000 consistent reads of items under 4 KB plus about 2,000 steady.',
      },
      {
        label: 'Gateways',
        value: '165 tasks, 15,150 sockets each (61%); 110 after a zone, 22,700 (91%)',
        math: '2.5M ÷ 25,000 = 100 needed. 2.5M ÷ 165 ≈ 15,150; 2.5M ÷ 110 ≈ 22,700.',
      },
      {
        label: 'Front door capacity units',
        value: 'about 11,100 for a zone’s reconnect storm; 12,000 reserved at the evening peak',
        math: 'One unit is 25 new connections a second or 3,000 active connections. A lost zone breaks the sockets through its load balancer node, 2.5M ÷ 3 ≈ 833,000, and, with cross-zone load balancing on, those the other two nodes sent to its gateways, 1.67M ÷ 3 ≈ 556,000: about 1.39M reconnecting over 5 s ≈ 278,000/s ÷ 25 ≈ 11,100, under the default 15,000 reserved units per load balancer. Steady: 2.5M ÷ 3,000 ≈ 833 for active connections, and about 1,040 new sockets a second (2.5M ÷ 2,400 s) ≈ 42.',
      },
      {
        label: 'Socket frames',
        value: 'about 600,000 a second, 3,700 per gateway',
        math: 'In: moves 100,000 + pongs 2.5M ÷ 20 s = 125,000 + seeks 3,333 and first hellos 3,333 ≈ 6,700. Out: acks and opponents’ copies 200,000 + spectators 500,000 × 0.1 moves/s = 50,000 + pings 125,000 + ready and state frames ≈ 6,700. ≈ 613,000, about 600,000; ÷ 165 ≈ 3,700.',
      },
      {
        label: 'Game servers',
        value: '69 tasks, about 14,500 games (58%); 46 after a zone, about 21,700 (87%)',
        math: '1M ÷ 25,000 = 40 needed. 1M ÷ 69 ≈ 14,500 games and 1,450 moves/s. Share 16 slots × 977 ≈ 15,630 at most (63%). After a zone: 1M ÷ 46 ≈ 21,700 and 2,170 moves/s; share ceil(1,024 ÷ 46) + 1 = 24 slots × 977 ≈ 23,450 at most (94%).',
      },
      {
        label: 'Slots',
        value: '977 games each; 14 or 15 per server',
        math: '1M ÷ 1,024 ≈ 977. 1,024 ÷ 69 ≈ 14.8.',
      },
      {
        label: 'Failover of one server',
        value: 'about 14,500 games, moving again 12 to about 21 seconds after it stops',
        math: 'Lease runs out 15 s after the last renewal, so 10 to 15 s after the server stops; claims wait 2 s, scans every 2 s: claimed at 12 to 19 s. Taking 977 games at 1,000/s ≈ 1 s, and gateways read the directory within 2 s of the claim: 12 to about 21 s. 12 s is the earliest case: a renewal due just as the server stopped, a scan and a directory read right at the claim, and a game taken first.',
      },
      {
        label: 'Hottest game',
        value: '606 spectators per gateway, 165 frames per move from its owner',
        math: '100,000 ÷ 165 ≈ 606; 909 after a zone.',
      },
      {
        label: 'Ratings table',
        value: 'about 8,000 write and 6,000 read units a second, 80% of the warmed 10,000 writes',
        math: '1,333 rated games/s × 3 items × 2 (transaction) = 8,000. Reads: 2 × 1,333 consistent + 3,333 seeks × 0.5 + 3,333 API reads × 0.5 ≈ 6,000.',
      },
      {
        label: 'Directory reads',
        value: 'about 1,400 read units a second',
        math: '1,024 slot rows and 69 server rows ≈ 90 KB, about 12 units per eventually consistent scan; 234 readers every 2 s = 117 scans/s × 12 ≈ 1,400, 12% of the 12,000 reads a new table starts with.',
      },
      {
        label: 'Pools node',
        value: 'about 27,000 key operations a second',
        math: 'Status checks for 10,000 waiting × 2/s = 20,000 hash reads, batched by the matchmaker per gateway in one script that also deletes the ready and expired hashes the gateway confirmed; seeks 3,333; pair and ready scripts 2 × 1,667; pool reads 8 × 2/s of about 1,250 members each.',
      },
      {
        label: 'Stream',
        value: 'about 108,000 records a second; 1,333 reach the rater and 1,667 the archiver',
        math: 'One record per item change, whatever its write units: moves 100,000 + creates, adoptions, ends and expiry writes 4 × 1,667 ≈ 106,700, plus TTL deletions of games 30 days old, 86.4M a day ÷ 86,400 ≈ 1,000, which the filters drop: about 108,000. The filters pass only the end of a game: 1,333 rated ones to the rater, 1,667 finished or canceled ones to the archiver.',
      },
      {
        label: 'Storage',
        value: 'about 3 TB in DynamoDB, 63 TB a year in S3',
        math: '86.4M games/day × 30 days × 1.1 KB ≈ 2.9 TB, plus the few days TTL takes. Archive 86.4M × 2 KB ≈ 173 GB/day ≈ 63 TB a year. 1,667 PUTs a second at peak is 48% of one prefix’s 3,500.',
      },
      {
        label: 'API',
        value: '15 tasks, 267 requests a second each (53%); 10 after a zone, 400 (80%)',
        math: '4,000 ÷ 500 = 8 needed; 4,000 ÷ 15 ≈ 267; 4,000 ÷ 10 = 400.',
      },
      {
        label: 'Error budget for moves',
        value: 'about 145 million late moves in 28 days',
        math: '60,000/s × 2,419,200 s ≈ 145 billion moves; 0.1% ≈ 145 million. One server failover makes at most about 14,500 late, one per paused game; a zone about 333,000.',
      },
    ],
    implications: [
      'The move write is the load: 120,000 of the 130,000 write units a second. Everything that keeps it to one item and one conditional write, the moves inside the game item and the epoch on it, is worth more than any saving on servers.',
      'Games are independent and each writes 0.1 times a second, so one game never comes near a partition’s 1,000 units; what needs care is the table total and the takeover burst, which is why takeovers run 10 at a time.',
      'Game servers are 69 where 40 would do and gateways 165 where 100 would, so a zone can go. Deploys never lower capacity: both services start new tasks first, at most 110% of their count, which is 6 game servers and 16 gateways at a time. A new game server is ready once it runs, because it loads a game only when it takes a slot.',
      'A deploy of game servers hands slots over instead of failing them: on SIGTERM a server stops taking frames for one slot at a time, waits for its writes, records the handoff time and releases the slot, about 3 seconds each and 45 for 15 slots, inside the 120-second stop timeout. Each game pauses 2 or 3 seconds once, and the side to move is charged up to the handoff time. 12 rounds take about 20 minutes.',
      'A gateway deploy or crash costs each of its players a reconnect of up to about 5 seconds, which the clock charges to the player on move; that is the price of keeping gateways stateless.',
      'Matchmaking is small, 27,000 key operations a second on one node, and it is on one node on purpose: one script can then move a seek between pools.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. Accounts and token issuing are outside it. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Front door',
        service:
          'One Application Load Balancer with AWS WAF, idle timeout 60 s, with two target groups: /play to the gateways (deregistration delay 30 s) and /api to the API; 12,000 load balancer capacity units reserved for the evening peak, lowered with traffic outside it',
        why: 'Upgrades sockets natively and keeps them open to a gateway. WAF holds the rate rules per address, set above what a zone’s reconnect needs; it knows nothing of accounts, so a limit per account is checked by the gateways and the API, which read the token. One load balancer serves both because one objective covers both.',
        watch:
          'RequestCount, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count, ActiveConnectionCount, NewConnectionCount and HealthyHostCount per target group; WAF BlockedRequests.',
      },
      {
        part: 'Gateways',
        service:
          'Amazon ECS on AWS Fargate, 165 tasks of 2 vCPU, 55 per zone, minimum healthy 100%, maximum 110%',
        why: 'Check the token, hold sockets, ping every 20 seconds and measure round trips, read the directory every 2 seconds, pass seeks to the matchmaker and ask it every 500 ms for their waiting players’ status, and keep one stream to each game server they talk to. They hold no game state.',
        watch:
          'ECS CPUUtilization and MemoryUtilization, RunningTaskCount (Container Insights). Custom, with no dimensions: Upgrades, MovesReceived, MovesLate, SeeksEnded, SeeksLate, ExpiredSlots, OwnersUnreachable and MaxSocketsPerTask.',
      },
      {
        part: 'Game servers',
        service:
          'Amazon ECS on AWS Fargate, 69 tasks of 4 vCPU and 8 GB, 23 per zone, reached by the gateways at their private addresses with no load balancer; minimum healthy 100%, maximum 110%, stop timeout 120 s',
        why: 'The only stateful part: each holds the board, clocks, timers and watch lists of its slots’ games, and is the only writer of them while its epoch stands. Everything it holds can be rebuilt from the items.',
        watch:
          'ECS CPUUtilization, MemoryUtilization and RunningTaskCount. Custom: MaxGamesPerTask (no dimensions, read with Maximum), GamesStarted, RatedGamesEnded, takeovers and writes by outcome, games dropped, unknown outcomes.',
      },
      {
        part: 'Games table',
        service:
          'Amazon DynamoDB, on-demand, keyed by gameId, with a stream of new and old images, a sparse global secondary index activeBySlot (keys only), TTL on expiresAt, point-in-time recovery and deletion protection; table quota raised to 200,000 write and 80,000 read units, warm throughput 150,000 writes and 60,000 reads a second, the index warmed to 10,000 writes',
        why: 'One conditional UpdateItem per move is the whole ordering, fencing and durability story; the stream carries each game’s end to the rater and the archiver, so there is no outbox; the sparse index lists a slot’s active games for a new owner.',
        watch:
          'ThrottledRequests per operation, WriteThrottleEvents for activeBySlot, ConditionalCheckFailedRequests, ConsumedWriteCapacityUnits, ConsumedReadCapacityUnits, SystemErrors and SuccessfulRequestLatency.',
      },
      {
        part: 'Directory',
        service: 'Amazon DynamoDB, on-demand: 1,024 slot rows and one row per game server',
        why: 'Server leases and slot owners, every change a conditional write. Small enough to scan every 2 seconds from every gateway and server.',
        watch: 'ThrottledRequests, ConditionalCheckFailedRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Ratings',
        service:
          'Amazon DynamoDB, on-demand: rating rows by player and speed, and rated markers by game with a 30-day TTL; warmed to 10,000 writes a second',
        why: 'One transaction puts the marker and both ratings, each rating conditional on its version.',
        watch: 'ThrottledRequests, TransactionConflict, ConsumedWriteCapacityUnits.',
      },
      {
        part: 'Pools',
        service:
          'Amazon ElastiCache for Valkey, one shard (cluster mode disabled), cache.r7g.large primary and a replica in another zone, Multi-AZ with automatic failover',
        why: 'Sorted sets per pool, a hash per seek, the pending lists and the pool owner keys, all on one node so each script runs atomically over all of them. Nothing on it must survive: a lost seek is made again.',
        watch:
          'CPUUtilization (a 2-vCPU node), DatabaseMemoryUsagePercentage, CurrConnections and ReplicationLag; failover events through SNS.',
      },
      {
        part: 'Matchmaker',
        service: 'Amazon ECS on AWS Fargate, 2 tasks of 1 vCPU in different zones',
        why: 'Both accept seeks and status calls from the gateways and run the seek script. Each runs the pools whose owner keys it holds and finishes pending pairs. Two at once on a pool are harmless, which is why a 3-second owner key is enough.',
        watch:
          'ECS RunningTaskCount and CPUUtilization. Custom: pairs made and pending pairs finished.',
      },
      {
        part: 'Rater',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the games table: a filter on the end of a rated game, batch size 100 with a 1-second batching window, retries until records expire, and an Amazon SQS parked-games queue kept 14 days',
        why: 'Invoked only for records that pass the filter. Parks a record that throws twice only when it is the only failing record of its batch; anything else fails the batch, so the shard waits instead of skipping healthy work.',
        watch:
          'IteratorAge, Errors, Throttles and Duration; ApproximateNumberOfMessagesVisible on the parked queue. Custom: RatedOnTime.',
      },
      {
        part: 'Archive',
        service:
          'AWS Lambda with its own Streams mapping and filter, and an Amazon S3 bucket of games named by id, with request metrics on',
        why: 'Writes the object, then the expiry on the item, so nothing expires unarchived; parks a record that throws twice on the same queue as the rater, marked as an archive job. The objects are what replays read after 30 days and what offline fair-play analysis reads.',
        watch: 'IteratorAge and Errors; S3 5xxErrors and PutRequests.',
      },
      {
        part: 'API',
        service: 'Amazon ECS on AWS Fargate, 15 tasks of 1 vCPU, 5 per zone, behind the front door',
        why: 'Replays from the games table or the archive, and ratings reads. Stateless and idempotent.',
        watch:
          'TargetResponseTime and HTTPCode_Target_5XX_Count for its target group; ECS CPUUtilization.',
      },
      {
        part: 'Security',
        service: 'AWS WAF, security groups, IAM roles per part, AWS KMS, AWS CloudTrail',
        why: 'The player id always comes from the token, and an owner accepts moves only from the two players on the item. Game servers accept streams only from the gateways’ security group. Only game servers change a game’s play state; IAM limits the matchmaker to PutItem on games and reads of ratings, and the archiver to UpdateItem of expiresAt (dynamodb:Attributes) besides its bucket writes, and the conditions in their writes do the rest; only the rater writes ratings. Tables and the bucket are encrypted with KMS keys.',
        watch: 'WAF BlockedRequests per rule, and CloudTrail events for role and key changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Moves and seeks are measured at the gateways, endings at the owners against ratings at the rater, and errors at the load balancer: each objective is counted by a part other than the one that can fail it, and alarms on a part’s own metrics count silence as breaching.',
        watch: 'The objectives and alarms below.',
      },
    ],
    limits: [
      'An Application Load Balancer supports WebSockets natively; its idle timeout defaults to 60 seconds, configurable from 1 to 4,000, so clients ping every 20 seconds. AWS WAF attaches to an Application Load Balancer, CloudFront or API Gateway REST APIs, not to a Network Load Balancer.',
      'An Application Load Balancer capacity unit covers 25 new connections a second, 3,000 active connections, 1 GB of traffic an hour or 1,000 rule evaluations a second. A capacity unit reservation keeps a minimum: at least 100 units, by default at most 15,000 per load balancer, and the per-Region quota for reserved units starts at 0 and is raised.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates; HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero; RequestCount counts only requests for which a target was chosen. The metrics documentation does not say whether a WebSocket upgrade is in RequestCount, which is why the front door ratio counts upgrades from the gateways.',
      'API Gateway WebSocket APIs end connections after 2 hours, close idle ones after 10 minutes, allow 500 new connections a second per account and Region by default, and push with one call per connection. That is why they are not used here.',
      'A DynamoDB UpdateItem consumes write units by the larger of the item before and after, one per KB; a failed conditional write still consumes them, and with ReturnValuesOnConditionCheckFailure it returns the item at no read cost. Item size counts attribute names, and a list costs 3 bytes plus 1 per element.',
      'A DynamoDB item is at most 400 KB. A partition takes 1,000 write and 3,000 read units a second.',
      'A new on-demand table sustains 4,000 writes and 12,000 reads a second; warm throughput raises that ahead of time. The default quota is 40,000 read and 40,000 write units a second per table, adjustable, and the games table’s is raised.',
      'A global secondary index is eventually consistent and cannot be read with ConsistentRead; an item without the index key attribute is not in it; an update that touches neither its keys nor its projection does not write it; an index short of capacity throttles writes to its table.',
      'A transaction takes up to 100 items, costs two write units per KB per item even when it fails, and reports a cancellation reason per item.',
      'DynamoDB Streams keeps records 24 hours, each once and in order per item, and no more than two processes should read a shard at once: here the rater and the archiver.',
      'A Lambda event filter on a DynamoDB stream can match old and new image fields; records that match no filter are discarded and the function is not invoked for them. A mapping takes 5 filters by default.',
      'A Streams event source mapping retries a failed batch until its records expire by default; batches of up to 10,000 records, a batching window up to 300 seconds. An SQS on-failure destination receives metadata about the batch, not the records, which is why the rater parks game ids itself.',
      'DynamoDB TTL deletes an item typically within a few days of its expiry, and the deletion appears in the stream as a service deletion, which the filters ignore.',
      'A DynamoDB Query returns at most 1 MB per page; a slot’s 977 keys fit in one.',
      'A Valkey script runs atomically: no other command or script runs while it does. Replication to the replica is asynchronous, so a failover can lose recent writes, and failover events arrive through SNS. For nodes of 2 vCPU or fewer, CPUUtilization is the CPU metric to watch.',
      'Amazon S3 supports at least 3,500 writes and 11,000 reads a second per partitioned prefix and gives strong read-after-write consistency.',
      'An SQS queue keeps messages at most 14 days. SQS metrics arrive once a minute and an idle queue can take up to 15 minutes to report again.',
      'ECS maximumPercent counts running, pending and stopping tasks and rounds down; minimumHealthyPercent rounds up. A container’s stop timeout, between SIGTERM and SIGKILL, defaults to 30 seconds and is at most 120 on Fargate.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so delays caused by missing data are written here as a few minutes. Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
    ],
  },
  slos: [
    {
      objective: 'Front door',
      target: '99.9% of socket upgrades and API requests answered without a 5xx, over 28 days',
      measure:
        'Errors over attempts, where errors are HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count on the load balancer and attempts are Upgrades counted by the gateways + RequestCount of the API target group + HTTPCode_ELB_5XX_Count, each read as zero when absent. With every target down the load balancer answers 503 itself and the ratio is 100%; a minute with no data at all counts as failed.',
    },
    {
      objective: 'Move acknowledged',
      target: '99.9% of moves acknowledged within 250 ms of reaching the gateway, over 28 days',
      measure:
        'Published by the gateways every minute as two counts with no dimensions: MovesReceived, every move frame from a socket, and MovesLate, counted when 250 ms pass with no ack or rejection. A move paused by a failover is late; its resend is a new move. Moves held by a gateway that dies are not counted, and the front door objective sees those sockets.',
    },
    {
      objective: 'Pairing',
      target: '99% of seeks in the standard pools get a game within 30 seconds, over 28 days',
      measure:
        'Published by the gateways when a seek ends: SeeksEnded and SeeksLate. Late is ready after more than 30 seconds, cancelled by the player after more than 30 seconds, expired by a pass at 5 minutes, or lost in a cache failover; a seek cancelled within 30 seconds is in neither count.',
    },
    {
      objective: 'Ratings',
      target:
        '99% of rated games have both new ratings stored within 60 seconds of the end, over 28 days',
      measure:
        'RatedGamesEnded, counted by the owner when its end write on a rated game succeeds, so each game once, against RatedOnTime, counted by the rater when its transaction commits within 60 seconds of endedAt; a repeat stops at the marker and is not counted. A game rated late or never counts as late. Counted per window, a game that ends at the edge of a window balances out in steady traffic.',
    },
  ],
  alarms: [
    {
      name: 'Front door errors',
      metric:
        'Over 5-minute windows, the front door ratio above 0.5% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or HealthyHostCount Minimum below 110 on the gateway target group or below 10 on the API target group for 3 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Upgrades or API calls fail: gateways or API tasks down, or a bad deploy. Without a page every 6-hour period stays at or under 0.04%, under the 0.1% allowed; the quietest 5 minutes still carry about 300,000 attempts, so one 5xx cannot page. Fewer healthy targets than a zone’s loss leaves means more than a zone is gone. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Moves late',
      metric:
        'MovesLate / MovesReceived above 1% in 2 of the last 3 5-minute windows, or above 0.04% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Moves wait: owners dead and not taken over, the games table slow or throttled, or gateways overloaded. One server failover is about 14,500 late moves, under 0.3% of the roughly 6 million moves in the quietest 5 minutes, and does not page; the slow clause keeps every 6-hour period under half the budget. Moves arrive every second at all hours, so silence means the gateways stopped publishing. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Slots unowned',
      metric:
        'ExpiredSlots from the gateways, one metric with no dimensions read with Maximum, above 0 for 2 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Some slot’s owner lease ran out more than 10 seconds ago and nobody claimed it: every live server at its share, the directory refusing writes, or no game servers. A normal claim comes within 4 seconds of the lease running out. The gateways publish it, so it works with every game server dead. It returns to OK a few minutes after the count is back to 0.',
    },
    {
      name: 'Game fleet saturated',
      metric:
        'MaxGamesPerTask Maximum above 20,000 for 5 consecutive 1-minute periods, missing data counted as breaching; or ECS CPUUtilization for the game servers above 80% for 5 periods; or RunningTaskCount below 46 for 3 periods, missing data counted as breaching',
      meaning:
        'Servers are near their planned 25,000 games. After a lost zone each holds about 21,700, so this fires by design and asks for the replacements to arrive. ECS publishes the task count, so a fleet that dies entirely pages too. It returns to OK a few minutes after every clause is under its threshold.',
    },
    {
      name: 'Pairing late',
      metric:
        'SeeksLate / SeeksEnded above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or GamesStarted from the owners, summed per minute, below 50 for 5 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Players wait: the matchmaker stalled, the pools node failing over or overloaded. Dead matchmakers make seeks wait rather than end, so the second clause, counted by the owners as they take new games, pages about 5 minutes after games stop starting, while the ratio clause needs 2 of 3 five-minute windows, about 10 minutes; the quietest hour still starts hundreds a second. The slow clause keeps every 6-hour period at or under half the 1% allowed. It returns to OK once every clause is under its threshold.',
    },
    {
      name: 'Ratings late',
      metric:
        '(RatedGamesEnded − FILL(RatedOnTime, 0)) / RatedGamesEnded above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; a missing ratio counts as breaching',
      meaning:
        'Ratings wait: the rater is failing, throttled or behind. A dead rater publishes nothing, which the fill reads as no rating on time, so the ratio is 100% and pages. Rated games end every second at all hours, so a missing ratio means the owners stopped publishing. It returns to OK once the windows are under both thresholds.',
    },
    {
      name: 'Rater behind',
      metric:
        'Lambda IteratorAge Maximum for the rater above 30 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Ends wait in the stream: batches failing again and again, or the rater not invoked. It pages within minutes, about a day before records could leave the stream, and returns to OK a few minutes after the age is under 30 s.',
    },
    {
      name: 'Archiver behind',
      metric:
        'Lambda IteratorAge Maximum for the archiver above 1 hour for 15 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'A ticket: games are not archived. Nothing is lost while it lasts, because items get their expiry only after archiving; it must be fixed within the 24 hours the stream keeps records. It returns to OK a few minutes after the age is under an hour.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the parked-games queue, Maximum over 5 minutes; missing data counts as not breaching',
      meaning:
        'A ticket: a game could not be rated or archived and needs a fix and a replay within the queue’s 14 days. The queue is idle, so the alarm can lag by up to 15 minutes. It returns to OK once the replay empties the queue.',
    },
    {
      name: 'Owner unreachable',
      metric:
        'OwnersUnreachable from the gateways, the number of game servers named in the directory that a gateway has not reached for more than 30 seconds, one metric with no dimensions read with Maximum, above 0 for 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'A server keeps its lease but does not answer, so its slots are never claimed and its games stop. A dead server stops renewing and is taken over within about 21 seconds, so it clears before this fires. The page asks the on-call to stop that task, after which its games move like any failover. It returns to OK a few minutes after the count is back to 0.',
    },
    {
      name: 'Games DB throttled',
      metric:
        'DynamoDB ThrottledRequests on the games, directory and ratings tables and WriteThrottleEvents on activeBySlot, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'Writes are throttled: traffic above the warmed level, a takeover burst, or a reconnect storm. A throttled move is a late acknowledgment. It returns to OK when a few minutes pass without throttles.',
    },
  ],
  evolution: {
    mvp: 'The pools with the pairing script and the pending list, one item per game written with the epoch and ply condition, slots with server leases, clocks on the owner, and the stream into a rater with markers. Present from day one because they are hard to add once clients and data exist: ply and move id in the protocol, the epoch and slot on every game, and the game id derived from the seeks. Left out at first: the archive (items kept), spectators, the lag allowance (plain receive times), and slot rebalancing (a fixed fleet).',
    atScale: [
      'At 10x games the move writes reach about 1.2 million units a second, more than the rest of the design together. Active games can move to Amazon MemoryDB, which logs every write across zones before it acknowledges, with the same epoch and ply checks in a script, and DynamoDB keeps only finished games.',
      'At 10x seeks, about 33,000 a second, the single pools node runs out of CPU: pools spread over shards, one pool per shard, and moving a seek between pools becomes a removal and an add that can briefly leave a player in two pools, handled by the pairing script checking the player’s hash.',
      'At 10x servers, about 700, 1,024 slots make each slot too large a share to move at once: slots grow to 8,192, which the hash allows because the slot is stored on each game.',
      'At 10x spectators on one game, a relay tier takes the owner’s one stream per game and feeds groups of gateways.',
      'At 100x, Regions near the players, with each game run in one Region chosen at pairing.',
    ],
    firstBottleneck:
      'The pools node, at about 30% of its CPU today: a few times the seeks saturate it, long before DynamoDB, which grows with raised quotas. The largest cost, already, is the move write.',
    avoided: [
      'A standby per game. Double memory and traffic to save the 12 to about 21 seconds of a rare failover.',
      'A consensus group per game or a lock service. The epoch on the item, checked by DynamoDB at each write, already gives one owner.',
      'A log table with one item per move. Fencing it needs a transaction or a fence in the log itself, for a cost the single item avoids.',
      'An outbox for game ends. The table’s stream makes the end write the only step.',
      'A pub/sub tier for spectators. One frame per gateway from the owner is enough at 165 gateways.',
      'API Gateway WebSocket APIs. A call per push and a 2-hour connection limit.',
      'Pausing clocks on disconnect. Easy to abuse; the 60-second rule is strict and simple.',
      'Engine checks on the move path. Out of scope, and a failing checker would stop play.',
    ],
  },
};
