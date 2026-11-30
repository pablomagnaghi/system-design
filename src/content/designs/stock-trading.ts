import type { Design } from '../types';

export const stockTrading: Design = {
  slug: 'stock-trading',
  title: 'Stock trading app',
  summary:
    'A retail brokerage app: stream a conflated market feed to 2 million phones with a bounded slot per symbol on every connection, and send orders to outside venues so that a 202 means a durable order with its buying power held, every send can repeat harmlessly under our client order id, every fill lands once in effect under the venue’s execution id, a timeout becomes a bounded unknown that a status query or the drop copy settles, and a cancel racing a fill ends in one state.',
  difficulty: 'Hard',
  minutes: 18,
  requirements: {
    functional: [
      'Users see live prices for the symbols on their screen, up to 100 at a time. A price the app cannot vouch for is greyed out.',
      'Users place market orders during the regular session, 09:30 to 16:00, and day limit orders at any time; a limit order placed while the venues are closed waits until they open. Users cancel an open order, or change its limit price and lower its quantity.',
      'Users see each order’s status and their positions and buying power change as the order fills, pushed on the same connection that carries prices.',
      'Placing an order holds what it can spend: cash for a buy, shares for a sell. Two quick orders can never spend the same cash.',
      'Every change to an order, a balance or a position is kept in an append-only history.',
    ],
    nonFunctional: [
      '20 million accounts, 5 million active on a trading day, 2 million connected at the peak right after the open. 10,000 symbols. The market feed sends about 200,000 updates a second during the day and up to 1 million a second in the first minutes after the open.',
      'Prices: the newest price matters more than every tick. A phone gets at most 4 updates a second, a price on screen is about 400 ms old at p95, and 99.9% of the seconds that a probe client watches show a feed heartbeat less than 2 seconds old, over 28 days.',
      'Orders: 6 million a day, 3,000 a second at the peak after the open. 99.9% of Order API requests answered within 300 ms and without a 5xx; 99.9% of orders accepted while their venue session is open get a first answer from the venue within 2 seconds; 99.9% of executions applied to positions within 5 seconds of arriving; all over 28 days.',
      'An accepted order is durable before the 202, which comes after a write DynamoDB stores across zones. It reaches the venue at least once, made harmless by our client order id, or is rejected at its send deadline or canceled while still unsent; each execution changes positions and cash once in effect, made harmless by the venue’s execution id; and no order stays unknown past the next morning’s reconciliation.',
      'A cancel that races a fill ends in one state that matches the venue, and a storm of price updates never slows placing or canceling an order.',
      'Losing one of three Availability Zones keeps prices, orders and fills inside their objectives. Some prices can be grey for up to about 30 seconds while the pub/sub cluster promotes replicas, which the prices budget absorbs.',
    ],
    outOfScope: [
      'The matching engine: orders are executed by outside venues.',
      'Options, margin, short selling, extended-hours trading, good-till-canceled orders and fractional shares.',
      'Opening and funding accounts, identity checks, settlement and clearing, which a clearing firm does, and taxes.',
      'Charts and price history.',
      'Choosing the best venue per order: each symbol has a fixed list of venues.',
      'Notifications outside the app, such as a phone alert when an order fills.',
      'Fees and commissions: none are charged, so an order costs or pays exactly its fills.',
      'Trade busts and corrections by a venue: an execution, once reported, is treated as final here.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Quote',
      description:
        'symbolId, bid, ask, last price and sizes, the feed’s sequence number for the symbol, the time the ingester received it, and a stale flag set while the feed has a gap for that symbol.',
    },
    {
      name: 'Price batch',
      description:
        'What the ingester publishes: ingester (a or b), partition (0 to 15, by symbol), a batch sequence number per partition, and the quotes of that partition that changed in the last 100 ms. An empty batch still goes out every 100 ms and is the heartbeat.',
    },
    {
      name: 'Order',
      description:
        'accountId and orderId (time ordered), clientOrderId, symbol, side, type, quantity, limit price, holdPx (the price per share held) and heldQty (the shares still held), sessionId and rev: the venue sees orderId-r{rev} as our client order id for the order and each change, and orderId-c{n} for a cancel request. State is accepted, sent, unknown, open, partially filled, filled, canceled, rejected or expired, with cumQty, average price and pendingCancel or pendingReplace. checkAt and sessionKey (sessionId#shard, or sessionId#U#shard while unknown) are present only while the order is not final. The item also keeps counts of status requests, resendNo (raised by each resend and echoed in every status request’s OrdStatusReqID), firstAnswerAt and ver. Every transition and every resend of a new order raises ver by 1 and writes its event. The one exception is the sweeper’s bookkeeping claims (a status request, or the resend of a pending cancel or change), which only move checkAt and its counters, so the history stays gapless. An order is due when it is accepted or, if it was queued while the sessions were closed, at 07:00 of the next trading day; its send deadline counts from then. The item stays under 1 KB, so writing it costs 1 write unit, 2 in a transaction.',
    },
    {
      name: 'Idempotency record',
      description:
        'accountId and clientOrderId, the orderId it created and a hash of the request body. Expires after 7 days.',
    },
    {
      name: 'Execution',
      description:
        'One fill: accountId, orderId, venue, trade date, the venue’s execution id, quantity, price, whether it came from the order session, the drop copy or the reconciler, and the order’s ver, state and filled quantity as its transaction left them.',
    },
    {
      name: 'Balance and positions',
      description:
        'Per account: cash and buyingPower (cash minus the holds, heldQty × holdPx, of every buy order of the account). Per symbol: quantity and available (quantity minus shares held by open sells).',
    },
    {
      name: 'Event',
      description:
        'Append-only, keyed by accountId and orderId#ver: the transition, the changes to cash, buying power and positions, and the venue message or request that caused it. Never updated or deleted.',
    },
    {
      name: 'Venue session',
      description:
        'sessionId, venue, kind (order entry or drop copy), owner task and its epoch, leaseUntil, loggedOn, outSeqReservedTo (the end of the block of outbound sequence numbers handed out) and inSeqCheckpoint (the last inbound message appended to the log, with no gap before it).',
    },
  ],
  api: [
    {
      method: 'WS',
      path: '/stream',
      description:
        'Opened with a short-lived token. Subscribe and unsubscribe to symbols, up to 100. Pushes at most 4 price frames a second with the newest quote of each watched symbol that changed and, every second, a heartbeat per watched partition (the age of that partition’s newest batch, computed by the gateway from server clocks; the app adds the time since the frame arrived on its own monotonic clock). The user’s order updates are never conflated: each goes out as a message of its own when it happens, outside those 4 frames.',
    },
    {
      method: 'POST',
      path: '/orders',
      description:
        'Body: clientOrderId (a UUID the app makes when the user taps), symbol, side, type, quantity, limitPrice. Answers 202 with the order accepted. A limit order placed while the sessions are closed (after 16:00 of a trading day and before 07:00 of the next, including weekends and holidays) is accepted and queued until the sessions open at 07:00 of the next trading day. A queued order skips the up and queue checks and gets a session by account among the venue’s sessions; at the 07:00 release the sweeper moves one whose session is not up to an up session of the venue. A retry with the same clientOrderId and body answers 200 with the same order; the same id with another body is a 409. 422 for insufficient buying power or a market order outside the regular session. 429 above 5 orders a second per account, counted by a token bucket in each API task’s memory and so approximate. 503 with Retry-After when the venue’s sessions are down or backed up, or, for a market order, when the API’s copy of the price stream is stale; a 503 stores nothing.',
    },
    {
      method: 'DELETE',
      path: '/orders/{id}',
      description:
        'Cancels. 200 if the order was never sent and is now canceled. Otherwise, for an order that is sent, unknown, open or partially filled, 202 with pendingCancel, and the venue decides. A cancel records the resend number current when it is sent. If the venue answers that it does not know a sent or unknown order and that number is still current, the order never arrived and is canceled with its hold released; an answer to an older cancel is ignored. The sweeper never resends a new order that has a pending cancel. Repeating the DELETE changes nothing. An order that is already final is answered with its final state: 200 if it is canceled, 409 otherwise. 409 while a change is pending.',
    },
    {
      method: 'PATCH',
      path: '/orders/{id}',
      description:
        'Body: limitPrice and a quantity no higher than the current one. 202 with pendingReplace; the venue replaces the order or refuses because it filled first. 409 while a cancel or another change is pending, while the order is sent or unknown and the venue has not yet acknowledged it, or when the order is already final.',
    },
    {
      method: 'GET',
      path: '/orders?status=open, /orders/{id}, /positions',
      description:
        'Today’s open orders, one order with its fills, and the balance with positions, all read from the account’s items with strongly consistent queries. An order’s fills are the account’s execution items under the order’s venue and trade date, X#venue#tradeDate, filtered by orderId. GETs have an admission limit of their own, 700 a second in each API task, and get 429 with Retry-After above it, so a wave of reloads is refused before any POST or DELETE.',
    },
    {
      method: 'internal',
      path: 'venue gateway: send {orderId, ver}',
      description:
        'The Order API hands a new order, cancel or change to the task that owns the order’s venue session. The answer carries that session’s queue in seconds. Best effort: a lost hand-off is picked up by the owner’s sweeper 3 seconds later.',
    },
  ],
  dataFlow: [
    'Two ingesters read the market feed, check its sequence numbers, conflate each symbol to at most one update every 100 ms and publish batches on 16 partition channels.',
    'Every socket gateway receives the whole conflated stream and keeps the newest quote of every symbol; each connection has one slot per watched symbol, flushed every 250 ms.',
    'An order is accepted in one transaction with its idempotency record, the hold on buying power and its first event, then handed to the owner of its venue session.',
    'The owner marks the order sent with a conditional write and sends it under our client order id. Its sweeper resends what was never sent and asks the venue about what got no answer.',
    'Venue reports and the drop copy are appended to an execution log; the order updater applies each one with a conditional transaction, an execution only once by its id, and pushes the new state to the user’s socket.',
    'Every morning a reconciler compares the day’s executions and positions with the clearing firm’s files and settles anything still uncertain.',
  ],
  highLevel: {
    label: 'Stream a conflated price, then trade on it',
    intro:
      'Start with the market feed reaching 2 million phones and watch the opening bell flood the sockets until each connection gets one slot per symbol. Then follow an order from the tap to an outside venue and back as fills: the hold on buying power, our own order id, a log of venue reports with the drop copy beside it, a cancel that races a fill, a venue that goes quiet, the morning reconciliation and the open itself with a lost zone. The numbers above the diagram are illustrative peak figures for the stage, and the bars on the boxes match the capacity section. Press play, or step through the stages.',
    nodes: [
      { id: 'feed', title: 'Market feed', detail: 'Vendor, A and B', column: 0, row: 'top' },
      { id: 'ingester', title: 'Ingesters', detail: 'Gaps, 100 ms', column: 1, row: 'top' },
      { id: 'pubsub', title: 'Pub/sub', detail: '16 partitions', column: 2, row: 'top' },
      {
        id: 'gateways',
        title: 'Socket gateways',
        detail: 'Slot per symbol',
        column: 3,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'app',
        title: 'Trader app',
        detail: 'Phone or web',
        column: 4,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'venue',
        title: 'Venues',
        detail: 'External, execute',
        column: 5,
        row: 'top',
        appearsAt: 5,
      },
      {
        id: 'updater',
        title: 'Order updater',
        detail: 'State machine',
        column: 2,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'db',
        title: 'Orders DB',
        detail: 'Orders, holds, events',
        column: 3,
        row: 'middle',
        appearsAt: 4,
      },
      {
        id: 'api',
        title: 'Order API',
        detail: 'Validates, holds',
        column: 4,
        row: 'middle',
        appearsAt: 4,
      },
      {
        id: 'broker',
        title: 'Venue gateway',
        detail: 'Sessions, sweeper',
        column: 5,
        row: 'middle',
        appearsAt: 5,
      },
      {
        id: 'recon',
        title: 'Reconciler',
        detail: 'Clearing files',
        column: 1,
        row: 'bottom',
        appearsAt: 9,
      },
      {
        id: 'log',
        title: 'Execution log',
        detail: 'Reports, drop copy',
        column: 2,
        row: 'bottom',
        appearsAt: 6,
      },
    ],
    edges: [
      ['feed', 'ingester'],
      ['ingester', 'pubsub', 'pub'],
      ['pubsub', 'gateways', 'sub'],
      ['gateways', 'app', 'push'],
      ['app', 'api', 'order'],
      ['api', 'db', 'hold'],
      ['api', 'broker', 'send'],
      ['broker', 'venue', 'FIX'],
      ['broker', 'log', 'reports'],
      ['log', 'updater'],
      ['updater', 'db', 'fill'],
      ['updater', 'pubsub', 'status'],
      ['recon', 'log', 'fix'],
    ],
    stages: [
      {
        title: 'Ingest the market feed',
        narration:
          'Two ingesters, A and B in different zones, each read the vendor’s feed on its own session. Every feed message carries a sequence number per channel; a gap marks the channel’s symbols stale and asks the vendor for a snapshot of that channel. Each ingester keeps the newest quote per symbol and, every 100 ms, publishes one batch per partition with the quotes that changed, so a symbol moves at most 10 times a second however fast it trades. At the open the feed reaches 1 million updates a second and the ingester publishes about 60,000.',
        tradeoff:
          'Publishing every tick would pass the feed’s peak straight to every gateway. Conflating at the source gives up intermediate ticks that no screen can show and caps the stream at 100,000 quotes a second, about 60,000 at the open. Two ingesters double the feed cost and give a standby that is already warm.',
        nodes: ['feed', 'ingester', 'pubsub'],
        travel: [
          ['feed', 'ingester'],
          ['ingester', 'pubsub', 'pub'],
        ],
        short: 'Ingest',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Feed at the open', value: '1M/s' },
            { label: 'Published', value: '60K/s' },
          ],
        },
        load: { ingester: 50 },
      },
      {
        title: 'Every gateway takes the whole conflated stream',
        narration:
          'Socket gateways, 135 tasks behind a load balancer, hold the phones’ connections. Each gateway subscribes to all 16 partition channels of ingester A on the pub/sub cluster, then reads each partition’s snapshot key, which the ingester rewrites every second, so it holds the newest quote of every symbol in memory. A phone that subscribes to a symbol is answered from that memory at once. A gap in a partition’s batch numbers makes the gateway read that snapshot again; a partition of A that is silent for a second is followed from B instead.',
        tradeoff:
          'Subscribing each gateway only to the symbols its users watch would save bandwidth that, after conflation, is about 24 Mbps per gateway at the open. Taking everything removes the subscription churn and the cold start for a new symbol; the cost is that every gateway holds all 10,000 quotes, a few hundred kilobytes.',
        nodes: ['pubsub', 'gateways', 'app'],
        travel: [
          ['pubsub', 'gateways', 'sub'],
          ['gateways', 'app', 'push'],
        ],
        short: 'Fan out',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Stream per gateway', value: '24 Mbps' },
            { label: 'Gateways', value: '135' },
          ],
        },
        load: { ingester: 50, gateways: 59 },
      },
      {
        title: 'The opening bell floods the sockets',
        narration:
          'In this first version a gateway writes every update of a watched symbol to the connection as soon as it arrives. A phone watching 20 busy symbols receives up to 200 messages a second, 400 million a second across 2 million phones, about 3 million per gateway task against the 100,000 frames a second a task can push. Phones on weak networks cannot drain them, send buffers grow until the prices on screen are seconds old, and gateways drop connections.',
        tradeoff:
          'More gateways would spread the connections, not the problem: a slow phone still has more queued than it can receive. A person needs the newest price, so the fix is to send less, not faster.',
        nodes: ['pubsub', 'gateways', 'app'],
        travel: [
          ['pubsub', 'gateways', 'sub'],
          ['gateways', 'app', 'push'],
        ],
        short: 'Opening bell',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Messages to phones', value: '400M/s', alert: true },
            { label: 'Price age p95', value: '45 s', alert: true },
            { label: 'Dropped sockets', value: '3%', alert: true },
          ],
        },
        load: { ingester: 50, gateways: 100 },
        traffic: [
          { edge: ['pubsub', 'gateways'], kind: 'heavy' },
          { edge: ['gateways', 'app'], kind: 'failed' },
        ],
      },
      {
        title: 'One slot per symbol, flushed every 250 ms',
        narration:
          'Now each connection keeps one slot per watched symbol, holding only the newest quote, and the gateway flushes the changed slots as one frame every 250 ms, at most 4 frames a second. If the socket still has more than 64 KB unsent, the flush is skipped and the slots keep overwriting, so a slow phone receives fewer, current prices. A connection that drains nothing for 30 seconds is closed, and the app reconnects and starts from the gateway’s memory. Once a second the frame also carries, for each partition the connection watches a symbol of, the age of that partition’s newest batch, which the gateway computes from its own clock and the time the batch left the ingester, both kept by the Amazon Time Sync Service. The app adds the time since that frame arrived, measured on its own monotonic clock, and greys out a symbol whose partition age passes 3 seconds or is missing, so a phone with a wrong clock still greys correctly and a stalled socket greys by itself.',
        tradeoff:
          'The slots cap memory per connection at 100 quotes and bound a frame’s age, at the cost of the ticks in between. 8 million frames a second at the open is 59,000 per task, 59% of a task. Closing a connection that cannot drain costs that user a reconnect and keeps one bad network from holding a gateway’s memory.',
        nodes: ['gateways', 'app'],
        travel: [['gateways', 'app', 'push']],
        short: 'Conflate',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Frames pushed', value: '8M/s' },
            { label: 'Price age p95', value: '400 ms' },
            { label: 'Per phone', value: '≤ 4/s' },
          ],
        },
        load: { ingester: 50, gateways: 59 },
      },
      {
        title: 'Accept the order and hold buying power',
        narration:
          'The app sends POST /orders with a clientOrderId it made at the tap. The Order API checks the session window, the symbol and the user’s limits, then writes one transaction: the idempotency record if it does not exist, the order as accepted with checkAt 3 seconds ahead, buyingPower minus the hold only if buyingPower is at least the hold, and the order’s first event. A buy limit holds quantity × limit price; a market buy is sent as a limit 5% above the last price, which the API takes from its own copy of the price stream, and holds that. A sell holds shares the same way, and a market sell goes out as a limit 5% below the last price. The 202 comes after the commit.',
        tradeoff:
          'Checking the balance and then writing lets two quick orders spend the same cash. A condition evaluated inside the write costs nothing extra and needs no lock or version on the balance, because the change is arithmetic. A retry finds the idempotency record and gets the same order. The cost of the market collar is that a fast market can leave part of a market order unfilled.',
        nodes: ['app', 'api', 'db'],
        travel: [
          ['app', 'api', 'order'],
          ['api', 'db', 'hold'],
        ],
        short: 'Order + hold',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Orders at peak', value: '3,000/s' },
            { label: 'POST p95', value: '60 ms' },
          ],
        },
        load: { gateways: 59, api: 46, db: 36 },
      },
      {
        title: 'Send under our own order id',
        narration:
          'The API hands the order to the venue gateway task that owns its session, one of 12 FIX order sessions across 3 venues. The task first writes accepted → sent, conditional on state accepted and the ver it was handed, and then writes a NewOrderSingle tagged with our client order id, orderId-r0, and our account. The venue rejects an id it has already seen that day and echoes it on every report. A sweeper in the same task reads, every second, the session’s orders whose checkAt has passed: one still accepted is sent, one sent with no answer gets an OrderStatusRequest.',
        tradeoff:
          'Calling the venue from inside the request ties the user’s wait to an outside system. Marking sent before sending lets the API cancel an unsent order directly and keeps the sweeper from sending twice; the cost is a crash between the mark and the send, which the status request finds 3 seconds later and a resend with the same id repairs. Sessions carry 3,750 messages a second at the peak, 31% of their agreed 12,000.',
        nodes: ['api', 'broker', 'venue'],
        travel: [
          ['api', 'broker', 'send'],
          ['broker', 'venue', 'FIX'],
        ],
        short: 'Send',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Session use', value: '31%' },
            { label: 'Sessions', value: '12 + 3 copy' },
          ],
        },
        load: { gateways: 59, api: 46, db: 36, broker: 31 },
      },
      {
        title: 'Reports drive the state machine',
        narration:
          'Acks, fills and cancels come back on the session, and a drop copy session per venue repeats every report of our firm. The venue gateway appends each message to the execution log, keyed by order and one record of an order at a time, before it counts the message as received, so a crash makes the venue resend it. The order updater applies each record in order per order: a fill only by a transaction that also puts its execution record if none exists, moves the order with a write conditional on its ver, changes cash, buying power and the position, and writes an event. A copy of a report already applied changes nothing. After the commit the updater publishes the new state on the user’s channel, which the user’s gateway forwards; a record that turns out to be a repeat still publishes the state its order has, so a batch retried after a crash between the commit and the publish repairs the lost push.',
        tradeoff:
          'Updating orders straight from the session would lose a report whenever the database is slow and the session must keep reading. The log costs a hop and gives replay; the drop copy doubles the records and turns a report the session lost into one that still arrives. A push travels at most once on the pub/sub: a retried record or the drop copy publishes the state again, and the app reloads its open orders after it reconnects.',
        nodes: ['broker', 'log', 'updater', 'db', 'pubsub', 'gateways', 'app'],
        travel: [
          ['broker', 'log', 'reports'],
          ['log', 'updater'],
          ['updater', 'db', 'fill'],
          ['updater', 'pubsub', 'status'],
          ['pubsub', 'gateways', 'sub'],
          ['gateways', 'app', 'push'],
        ],
        short: 'Fills',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Log records', value: '14,700/s' },
            { label: 'Fill to position', value: '~300 ms' },
          ],
        },
        load: { gateways: 59, api: 46, db: 36, broker: 31, log: 23, updater: 17 },
      },
      {
        title: 'A cancel races a fill',
        narration:
          'Ana cancels a limit buy of 100 that is open at the venue. The API sets pendingCancel and checkAt 3 seconds ahead, conditional on the ver it read, and the owner sends an OrderCancelRequest. The venue had already filled 60: it reports the fill of 60, then cancels the other 40. The updater applies the fill, then moves the order to canceled with 60 filled and releases the hold on 40. Had the venue filled all 100 first, it would refuse the cancel as too late, and the order would end filled. A change of price is the same race through OrderCancelReplaceRequest.',
        tradeoff:
          'Showing canceled at the tap would be wrong whenever the venue filled a moment earlier, and the user would own shares the app says they do not. Waiting for the venue costs a second of "canceling" on screen. A fill is always applied whatever the order state, because the venue’s execution is a fact.',
        nodes: ['app', 'api', 'db', 'broker', 'venue', 'log', 'updater'],
        travel: [
          ['app', 'api', 'order'],
          ['api', 'db', 'hold'],
          ['api', 'broker', 'send'],
          ['broker', 'venue', 'FIX'],
          ['broker', 'log', 'reports'],
          ['log', 'updater'],
          ['updater', 'db', 'fill'],
        ],
        short: 'Cancel race',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Cancels, changes', value: '750/s' },
            { label: 'Cancel to answer', value: '~50 ms' },
          ],
        },
        load: { gateways: 59, api: 46, db: 36, broker: 31, log: 23, updater: 17 },
      },
      {
        title: 'The venue goes quiet',
        narration:
          'An order is sent and no answer comes. The sweeper asks the venue 3 seconds later and then every 10 seconds, 6 requests in all; still nothing after about a minute, and it writes sent → unknown and keeps asking every 5 minutes. When the session owner dies, its lease runs out after 10 seconds and a standby task takes the session, logs on with a fresh block of sequence numbers, asks the venue to resend what came after the last report it appended, and sends status requests for the session’s unknown orders. The drop copy settles an order too, as soon as the venue reports it. A venue answer that it does not know the order brings a resend with the same id, up to 3 times, but only before the order’s send deadline; after it, the order is closed as rejected and its hold released, which is safe because the status request travels on the same session after any earlier send and carries the order’s current resend number, so no copy sent before it can still arrive.',
        tradeoff:
          'Resending blindly could buy twice without our own id, and marking failed could leave a live order nobody knows about. Unknown is honest and costs a state the app must show as "pending at the venue". A standby costs a task per spare slot and a failover gap of 10 to 15 seconds for one of 12 sessions. Once the lease has run out, new orders go to the venue’s other sessions; those handed to the dead owner in the up to 10 seconds before that stay accepted until the standby’s sweeper sends them.',
        nodes: ['broker', 'venue', 'log', 'updater', 'db'],
        travel: [
          ['broker', 'venue', 'FIX'],
          ['broker', 'log', 'reports'],
          ['log', 'updater'],
          ['updater', 'db', 'fill'],
        ],
        short: 'Venue quiet',
        metrics: {
          users: '2M',
          healthy: '11 / 12',
          alerts: ['healthy'],
          custom: [{ label: 'Failover gap', value: '10–15 s' }],
        },
        load: { gateways: 59, api: 46, db: 36, broker: 31, log: 23, updater: 17 },
      },
      {
        title: 'Reconcile with the clearing firm',
        narration:
          'At 16:00 the venues expire the day’s open orders and report it. At 16:15 the sweeper asks about every order of the day that is still not final, and an order the venue says it does not know, after the close, is closed as rejected with its hold released. At 06:00 the reconciler reads the clearing firm’s files: an execution missing from our records is appended to the log as a record of its own, with the venue’s execution id, and the updater applies it the normal way; a position that still differs opens a ticket for operations, before the sessions log on at 07:00.',
        tradeoff:
          'Trusting the reports alone is simpler and leaves a position wrong forever if a message never arrives. The reconciler costs a daily job and a repair path, and it never writes positions itself: its findings go through the same updater and the same dedup by execution id, so a repair can run twice harmlessly.',
        nodes: ['recon', 'log', 'updater', 'db'],
        travel: [
          ['recon', 'log', 'fix'],
          ['log', 'updater'],
          ['updater', 'db', 'fill'],
        ],
        short: 'Reconcile',
        metrics: {
          users: '2M',
          custom: [
            { label: 'Clearing check', value: '06:00' },
            { label: 'Unknown after it', value: '0' },
          ],
        },
        load: { db: 36, log: 23, updater: 17 },
      },
      {
        title: 'The open, and a lost zone',
        narration:
          'At 07:00 the sessions release 100,000 queued limit orders at half their rate, which the venues hold for their opening auctions, and at 08:45 the Order API scales from 9 to 30 tasks on a schedule. At 09:30 the opening auctions fill about 40,000 of them within seconds while live orders arrive at 3,000 a second; the updater applies the burst as it arrives, about 3 seconds in which the accounts table runs at about 71% of its warmed writes and 86% of its warmed reads. The API sends a new order only to a session whose queue is under 1 second: another session of the venue, then the symbol’s next venue, and a 503 with nothing stored when none qualifies. Then a zone is lost: 45 of 135 gateways go, and about 1.1 million phones reconnect to the other 90: the 667,000 that were on the lost tasks, and 444,000 on surviving tasks whose connections entered through the lost zone’s load balancer node, since cross-zone balancing is on. The 90 then run at 89%. 10 of 30 API tasks and 2 of 6 venue gateway tasks go too; standbys take their sessions. The phones that reconnected reload their orders at random moments over the next 15 minutes, not at once, which takes the 20 API tasks from 69% to about 84%. Partitions that lose both sides, about a third of the symbols when the zone also held an ingester and at most that many, usually far fewer, otherwise, are grey for up to about 30 seconds, until the pub/sub cluster has promoted its replicas.',
        tradeoff:
          'Autoscaling on load would add API tasks minutes after the spike; the open is at the same time every day, so capacity is scheduled. 135 gateways where 80 would carry the peak, and 30 API tasks where 14 would, are the price of losing a zone at the open. Spreading the reloads keeps 1.1 million reconnects from becoming about 89,000 GETs a second on 20 API tasks; the cost is that a push lost in the gap can stay unrepaired for up to 15 minutes.',
        nodes: ['app', 'api', 'db', 'broker', 'venue', 'pubsub', 'gateways'],
        travel: [
          ['app', 'api', 'order'],
          ['api', 'db', 'hold'],
          ['api', 'broker', 'send'],
          ['broker', 'venue', 'FIX'],
          ['pubsub', 'gateways', 'sub'],
          ['gateways', 'app', 'push'],
        ],
        short: 'Open, lost zone',
        metrics: {
          users: '2M',
          healthy: '90 / 135',
          alerts: ['healthy'],
          custom: [
            { label: 'Gateway load', value: '89%' },
            { label: 'API tasks', value: '20 of 30' },
          ],
        },
        load: { gateways: 89, api: 84, db: 86, broker: 46 },
      },
    ],
  },
  flows: [
    {
      id: 'open-screen',
      title: 'A user opens the app and subscribes to live prices',
      kind: 'sync',
      summary:
        'Ana opens her watchlist of 12 symbols at 09:31. The socket opens through the load balancer, the gateway answers the subscription from its own memory, and the app loads her open orders and positions from the Order API.',
      runsOn:
        'Network Load Balancer (TLS) → socket gateway on ECS Fargate → ElastiCache for Valkey; Application Load Balancer with AWS WAF → Order API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'nlb', label: 'Socket LB', service: 'NLB, TLS listener' },
        { id: 'gw', label: 'Gateway', service: 'ECS Fargate' },
        { id: 'cache', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'nlb',
          label: 'wss connect with a short-lived token',
          note: 'TLS ends at the load balancer, which has cross-zone balancing turned on so connections spread over all 135 tasks. The NLB cannot carry AWS WAF, so the gateway enforces the limits itself.',
        },
        {
          from: 'nlb',
          to: 'gw',
          label: 'new connection',
          note: 'The gateway checks the token’s signature locally, allows at most 3 connections per account, counted best effort in a key per account in the pub/sub cluster that each connection refreshes every minute and that expires 2 minutes after the last refresh, and admits at most 500 new connections a second per task; above that it answers "retry" and the app waits a random few seconds.',
        },
        {
          from: 'gw',
          to: 'cache',
          label: 'SSUBSCRIBE u:{a42}',
          note: 'The channel for Ana’s order updates, on the shard that owns that slot. The gateway already holds the 16 price partition channels for all its connections.',
        },
        {
          from: 'app',
          to: 'gw',
          label: 'subscribe [ACME, …12 symbols]',
          note: 'Up to 100 symbols per connection. Each gets a slot on the connection.',
        },
        {
          from: 'gw',
          to: 'app',
          label: 'frame: newest quotes of the 12 from memory',
          note: 'No round trip to anything: the gateway holds the newest quote of all 10,000 symbols. From now on it flushes changed slots every 250 ms, with a heartbeat each second.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'GET /orders?status=open, GET /positions',
          note: 'Through the ALB with AWS WAF rate rules. The app does this at once when the user opens it, because a push sent while it was away is not replayed. After a reconnect of a dropped socket, or when the gateway asks for a reload, it waits a random time of up to 15 minutes, and reloads at once only if it shows an order in flight or the user opens the orders or positions screen, so a mass reconnect cannot become a storm of reads. Each API task also admits at most 700 GETs a second and answers 429 with Retry-After above that.',
        },
        {
          from: 'api',
          to: 'db',
          label: 'Query a42: SK from O#<id at the last trading day’s 16:00> and BAL, POS#',
          note: 'Strongly consistent queries on Ana’s own partition. Orders are day orders with time-ordered ids, so the orders since the last trading day’s 16:00 are one key range. The reload also reads the previous trading day’s O# range for any order still not final, which can only be an unknown order waiting for the 06:00 reconciliation; anything older is always final.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {2 open orders, cash, buyingPower, 6 positions}',
          note: 'Two strongly consistent queries, at least 1 read unit each. At the open these requests peak near 10,000 a second, about 5,000 such pairs.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'tick-fanout',
      title: 'A market data tick reaches millions of connections, conflated',
      kind: 'async',
      summary:
        'ACME trades 40 times in 100 ms. The ingester publishes its newest quote once in partition 7’s batch, every gateway receives it, and each of the 300,000 connections watching ACME sends it in its next flush, or skips it if the phone is behind.',
      runsOn:
        'Vendor feed → ingester on ECS Fargate → ElastiCache for Valkey sharded pub/sub → socket gateways on ECS Fargate → Network Load Balancer → phones',
      participants: [
        { id: 'feed', label: 'Market feed', service: 'Vendor, line A' },
        { id: 'ing', label: 'Ingester A', service: 'ECS Fargate' },
        { id: 'cache', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'gw', label: 'Gateways', service: 'ECS Fargate, 135 tasks' },
        { id: 'app', label: 'Phones', service: 'Via NLB' },
      ],
      steps: [
        {
          from: 'feed',
          to: 'ing',
          label: 'trades and quotes for ACME, seq 88,410 … 88,449',
          note: 'Sequence numbers per feed channel. Had 88,430 been missing, the ingester would mark the channel’s symbols stale and ask the vendor for that channel’s snapshot.',
        },
        {
          from: 'ing',
          to: 'ing',
          label: 'slot ACME = newest quote, stamped with receive time',
          note: 'The 40 updates overwrite one slot. Every 100 ms each partition’s changed slots go out together.',
        },
        {
          from: 'ing',
          to: 'cache',
          label: 'SPUBLISH q:{a7} batch 51,220 [375 quotes]',
          note: 'About 19 KB. The hash tag keeps partition 7 of A on one shard. A tag only fixes a slot, and each shard owns one contiguous range of slots, so the tags are picked (a7 stands for one of them) to hash into the range of the shard meant for them: each shard gets 2 partitions of A and 2 of B, never the same partition of both. B’s partition 7 therefore lives on a different shard, and one shard failing over silences each partition on only one side. The ingester also rewrites snap:{a7} once a second.',
          style: 'async',
        },
        {
          from: 'cache',
          to: 'gw',
          label: 'deliver to the 135 subscribers',
          note: 'Pub/sub is at most once: a subscriber that falls behind is disconnected by the server’s output buffer limit for pub/sub clients, and a lost batch shows up as a gap in the batch number. A gateway whose subscriber connection was dropped this way subscribes again, rereads the snapshots and asks its connections whose order channels were on that connection to reload their orders, as after a shard failover.',
          style: 'async',
        },
        {
          from: 'gw',
          to: 'gw',
          label: 'batch 51,220 follows 51,219: apply; fill ACME’s slot on 300,000 connections',
          note: 'On a gap the gateway reads snap:{a7} and keeps, per symbol, whichever quote has the higher feed sequence. A partition of A silent for a second is read from B instead.',
        },
        {
          from: 'gw',
          to: 'app',
          label: 'flush at the next 250 ms tick: one frame with changed slots',
          note: 'A socket with more than 64 KB unsent skips this flush and its slots keep only the newest values. One that drains nothing for 30 seconds is closed; the app reconnects and starts from the gateway’s memory.',
          style: 'async',
        },
      ],
    },
    {
      id: 'place-order',
      title: 'Placing a limit buy with a client order id and a buying power check',
      kind: 'sync',
      summary:
        'Ana buys 100 ACME at a limit of 50.00 at 10:02:00. One transaction stores the order, holds 5,000.00 of buying power and writes its first event; the API answers 202 and hands the order to the owner of session V1-3, which marks it sent and sends it.',
      runsOn:
        'ALB with AWS WAF → Order API on ECS Fargate → Amazon DynamoDB → venue gateway on ECS Fargate → venue FIX session',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB' },
        { id: 'vg', label: 'Venue gateway', service: 'ECS Fargate' },
        { id: 'venue', label: 'Venue V1', service: 'FIX session V1-3' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /orders {clientOrderId c-9f2, ACME, buy, limit 50.00, 100}',
          note: 'The app made c-9f2 when Ana tapped and reuses it on every retry of this request.',
        },
        {
          from: 'api',
          to: 'api',
          label:
            'checks: session open, ACME tradable, 5 orders a second per account; route to V1-3',
          note: 'The rate limit is a token bucket per account in this task’s memory, so it is approximate: requests that reach several tasks can pass a few times 5 a second. It stops a runaway client and protects no money. ACME’s first venue is V1. Among V1’s logged-on sessions whose last reported queue is under 1 second, the API picks one by account, and with none it tries the symbol’s next venue, then answers 503 (a queued order placed outside session hours skips this check and is moved at the 07:00 release if its session is not up); the order keeps that session for its life, so a cancel goes the same way.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'TransactWriteItems: Put C#c-9f2 IF not exists; Put O#o81 accepted, ver 1, checkAt 10:02:03; Update BAL buyingPower − 5,000 IF buyingPower ≥ 5,000; Put event o81#1',
          note: 'Four items, 8 write units. If buyingPower is short, the transaction is canceled and the answer is 422. The commit is stored across zones before DynamoDB answers.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {o81, accepted}',
          note: 'A retry after a lost answer fails the condition on C#c-9f2, reads it, finds the same body hash and answers 200 with o81. The same id with a different body is a 409.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'vg',
          label: 'send {o81, ver 1}',
          note: 'Best effort, to the task the session item names as owner. If this is lost, the owner’s sweeper finds o81 at its checkAt, 3 seconds later. The answer says V1-3’s queue is 0.1 s.',
          style: 'async',
        },
        {
          from: 'vg',
          to: 'db',
          label:
            'TransactWriteItems: Update O#o81 state sent, ver 2, checkAt 10:02:03 IF state = accepted AND ver = 1; Put event o81#2',
          note: 'Written when the order leaves the session’s queue, before the wire. If Ana canceled first, the API moved it to canceled and this condition fails, so nothing is sent.',
        },
        {
          from: 'vg',
          to: 'venue',
          label: 'NewOrderSingle ClOrdID o81-r0, Account a42, 100 ACME @ 50.00',
          note: 'Inside V1-3’s agreed 1,000 messages a second. The venue rejects a ClOrdID it has seen today and echoes ClOrdID and Account on every report.',
        },
      ],
    },
    {
      id: 'ack-fill',
      title: 'The venue acknowledges the order and fills it, partly and then fully',
      kind: 'queue',
      summary:
        'V1 acknowledges o81, fills 60 at 49.98 and then 40 at 50.00. Each report goes to the execution log; the updater moves the order and the account once per execution id, and the drop copy’s repeats change nothing.',
      runsOn:
        'Venue FIX session → venue gateway on ECS Fargate → Amazon Kinesis Data Streams → AWS Lambda order updater → Amazon DynamoDB → ElastiCache for Valkey',
      participants: [
        { id: 'venue', label: 'Venue V1', service: 'Session and drop copy' },
        { id: 'vg', label: 'Venue gateway', service: 'ECS Fargate' },
        { id: 'log', label: 'Execution log', service: 'Kinesis Data Streams' },
        { id: 'upd', label: 'Order updater', service: 'AWS Lambda' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB' },
        { id: 'cache', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
      ],
      steps: [
        {
          from: 'venue',
          to: 'vg',
          label: 'ExecutionReport New o81-r0, MsgSeqNum 4,102',
          note: 'The ack, 3 ms after the send.',
          style: 'reply',
        },
        {
          from: 'vg',
          to: 'log',
          label: 'PutRecords partition key o81, one record of o81 in flight',
          note: 'PutRecords does not keep order across a partial failure and its retry, so the task never sends a record of an order while an earlier record of that order is unacknowledged. The drop copy is a second producer, so the two sources can still interleave, which the updater does not depend on. Only after the append does the task count inbound 4,102 as received, and it writes inSeqCheckpoint once a second. A throttled or failed append is retried for up to 5 seconds; after that the task logs out, so the venue resends from the checkpoint at the next logon.',
          style: 'async',
        },
        {
          from: 'log',
          to: 'upd',
          label: 'record for o81, pushed through the enhanced fan-out consumer',
          note: 'Records of one order arrive in order. A batch’s records for different orders are applied 10 at a time.',
          style: 'async',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'Update O#o81 open, ver 3, checkAt 16:15, firstAnswerAt IF ver = 2; Put event o81#3',
          note: 'firstAnswerAt is set only if absent, and that write is what counts the order once in OnTimeAcks when it is within 2 seconds of acceptance. checkAt moves to 16:15, when the sweeper asks about any order the close left behind.',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'fill 60 @ 49.98, ExecID E-771: Put X#V1#2026-11-18#E-771 IF not exists; O#o81 cumQty 60, partially filled, ver 4 IF ver = 3; BAL cash − 2,998.80, buyingPower + 1.20; POS#ACME + 60; Put event o81#4',
          note: 'One transaction of five items. The hold was 60 × 50.00 = 3,000.00 and the cost 2,998.80, so 1.20 returns to buying power. If another writer moved the order first, the condition fails and the updater reads again and applies the record to the new state.',
        },
        {
          from: 'upd',
          to: 'cache',
          label: 'SPUBLISH u:{a42} {o81, partially filled, 60 of 100, ver 4}',
          note: 'After the commit, best effort. The app ignores an update whose ver is not newer than the one it shows. If the function dies between the commit and this publish, the retried record is a repeat, and a repeat publishes too, as in the next step.',
          style: 'async',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'drop copy of E-771: GetItem X#V1#2026-11-18#E-771 exists, write nothing, publish ver 4 again',
          note: 'The drop copy repeats every report, usually a moment later. One strongly consistent read finds the execution and nothing is written. The execution record keeps the order’s ver, state and filled quantity as its transaction left them, and a repeat publishes them again; a repeat of a report that is not a fill publishes the order it has just read. So a push lost between a commit and its publish is repaired by the retried record or by the drop copy, and the app drops what is not newer.',
        },
        {
          from: 'upd',
          to: 'db',
          label: 'fill 40 @ 50.00, ExecID E-790: same transaction, filled, ver 5, REMOVE checkAt',
          note: 'cumQty 100 equals the quantity: the order is final and leaves the due index. The hold on those 40 was exactly their cost.',
        },
      ],
    },
    {
      id: 'cancel-race',
      title: 'A cancel races a fill',
      kind: 'sync',
      summary:
        'Ana cancels o95, a limit buy of 100 that is open. The venue filled 60 a millisecond before the cancel arrived: the order ends canceled with 60 filled and the hold on 40 released, the same state the venue holds.',
      runsOn:
        'ALB → Order API on ECS Fargate → Amazon DynamoDB → venue gateway on ECS Fargate → venue → Amazon Kinesis Data Streams → AWS Lambda order updater',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB' },
        { id: 'vg', label: 'Venue gateway', service: 'ECS Fargate' },
        { id: 'venue', label: 'Venue V1', service: 'FIX session V1-3' },
        { id: 'upd', label: 'Order updater', service: 'Lambda via Kinesis' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'DELETE /orders/o95',
          note: 'o95 is open at the venue, ver 3, nothing filled yet as far as we know.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'Update O#o95 pendingCancel, ver 4, checkAt now + 3 s IF ver = 3 AND state is sent, unknown, open or partially filled AND no pending request; Put event o95#4',
          note: 'Had o95 still been accepted and unsent, the API would instead move it to canceled with IF state = accepted, release the hold and answer 200; if the gateway claimed it first, that condition fails and the API takes this path.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {o95, open, pendingCancel}',
          note: 'The app shows "canceling". Repeating the DELETE finds pendingCancel and changes nothing.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'vg',
          label: 'send cancel {o95}',
          note: 'The owner sends OrderCancelRequest ClOrdID o95-c1, OrigClOrdID o95-r0. If the hand-off is lost, the sweeper resends the cancel at checkAt, under the same id. The cancel records o95’s current resend number, and an unknown-order answer to it closes the order only while that number is still current, so a cancel cannot release the hold of an order a later resend made live.',
          style: 'async',
        },
        {
          from: 'venue',
          to: 'vg',
          label: 'ExecutionReport fill 60 @ 21.40, then ExecutionReport Canceled, cumQty 60',
          note: 'The fill happened before the cancel arrived, and the session delivers the two reports in that order.',
          style: 'reply',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'apply fill 60 (Put X#V1#2026-11-18#E-812 IF not exists …), partially filled, ver 5',
          note: 'A fill is applied whatever the order’s state or pending requests: the venue executed it.',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'O#o95 canceled, cumQty 60, ver 6, REMOVE pendingCancel, checkAt IF ver = 5; BAL buyingPower + 40 × holdPx; Put event o95#6',
          note: 'The release happens in the transaction that makes the order final, which can succeed only once because the next one finds a final state. It releases only (quantity − the report’s CumQty) × holdPx, here 40 shares; had the fill of 60 not been applied yet, those 60 would stay held in heldQty until their fill arrives, in whatever order the reports come. Had the venue filled all 100 first, it would answer OrderCancelReject "too late" and the updater would only clear pendingCancel on a filled order.',
        },
      ],
    },
    {
      id: 'venue-timeout',
      title: 'The venue does not answer, and the order’s state is found out',
      kind: 'scheduled',
      summary:
        'o120 is sent on V2-1 at 11:20:00.100 and nothing comes back. The sweeper asks, the order turns unknown after a minute, and the drop copy settles it when the venue’s report of a fill finally arrives.',
      runsOn:
        'Venue gateway sweeper on ECS Fargate → Amazon DynamoDB due index → venue FIX session and drop copy → Amazon Kinesis Data Streams → AWS Lambda order updater',
      participants: [
        { id: 'sweep', label: 'Sweeper', service: 'Venue gateway, ECS' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB + due index' },
        { id: 'venue', label: 'Venue V2', service: 'Session V2-1' },
        { id: 'copy', label: 'Drop copy', service: 'Session V2-DC' },
        { id: 'log', label: 'Execution log', service: 'Kinesis Data Streams' },
        { id: 'upd', label: 'Order updater', service: 'AWS Lambda' },
      ],
      steps: [
        {
          from: 'sweep',
          to: 'db',
          label: 'Query due index V2-1#0 … #7: checkAt ≤ 11:20:03',
          note: 'Every second, 16 small queries for the session: its 8 due keys and its 8 unknown keys (V2-1#U#0 to #7). The index is eventually consistent, so the sweeper rereads each item it returns with a strongly consistent GetItem before acting.',
        },
        {
          from: 'sweep',
          to: 'db',
          label:
            'Update O#o120 checkAt 11:20:13, statusRequests 1 IF checkAt = 11:20:03 AND ver = 2',
          note: 'Moving checkAt ahead before acting is the claim: a sweeper that restarts, or two owners overlapping for a moment, act on o120 at most once per checkAt. A status claim is bookkeeping, not a transition, so it leaves ver alone and writes no event; with the resend of a pending cancel or change, claimed the same way, it is the one exception. The resend of a new order, by contrast, is a claim that raises ver and writes its event.',
        },
        {
          from: 'sweep',
          to: 'venue',
          label: 'OrderStatusRequest ClOrdID o120-r0',
          note: 'No answer. The sweeper asks again every 10 seconds, 6 requests in all, the last at 11:20:53. Each request carries o120’s current resend number, 0, in OrdStatusReqID, so an answer can be matched to the resends that came before it.',
        },
        {
          from: 'sweep',
          to: 'db',
          label:
            'Update O#o120 sent → unknown, ver 3, sessionKey V2-1#U#5, checkAt + 5 min IF ver = 2 AND state = sent',
          note: 'At 11:21:03, about a minute after the send, when a seventh request would be due. Unknown orders sit under their own index keys, so they can be counted cheaply; the sweeper queries those keys too. The app shows "pending at the venue". The sweeper keeps asking every 5 minutes, and after each logon it asks about every order of the session due within the next 5 minutes.',
        },
        {
          from: 'copy',
          to: 'log',
          label: 'drop copy: New and fill 200 @ 8.10 for o120-r0, appended by the gateway',
          note: 'The venue’s order session stalled, but its drop copy reports what it executed. The record carries the same execution id the order session would have sent.',
          style: 'async',
        },
        {
          from: 'log',
          to: 'upd',
          label: 'records for o120',
          note: 'A report for an order in unknown is applied like any other: the ack moves it to open, the fill to filled.',
          style: 'async',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'Put X#V2#2026-11-18#E-55 IF not exists; O#o120 filled, ver 5, REMOVE checkAt; BAL, POS, events',
          note: 'When the order session recovers and repeats the same reports, they find the execution and the final state and change nothing. Had the venue answered that it does not know o120, the sweeper would resend NewOrderSingle with the same ClOrdID, up to 3 times, if o120’s send deadline had not passed, and otherwise the updater would close it as rejected and release its hold. Both decide the deadline by the gateway’s receive time stamped on the venue’s answer, so the two never act on the same answer. A resend is a claim conditional on the order’s ver that raises ver and the order’s resend number and writes its event. The updater closes an order as rejected only on an unknown-order answer whose OrdStatusReqID carries the current resend number, so an answer to a request sent before the latest resend is ignored.',
        },
      ],
    },
    {
      id: 'session-failover',
      title: 'A venue gateway task dies and a standby takes its session',
      kind: 'async',
      summary:
        'The task that owns V1-3 dies at 10:40:00. Its lease runs out, a standby wins it with a higher epoch, logs on with a fresh block of outbound sequence numbers, gets the reports it missed resent, and sweeps the session’s waiting orders.',
      runsOn:
        'Venue gateway tasks on ECS Fargate → Amazon DynamoDB sessions table → venue FIX session → Amazon Kinesis Data Streams',
      participants: [
        { id: 'old', label: 'Owner task', service: 'ECS Fargate, zone a' },
        { id: 'sess', label: 'Sessions', service: 'DynamoDB' },
        { id: 'standby', label: 'Standby task', service: 'ECS Fargate, zone b' },
        { id: 'venue', label: 'Venue V1', service: 'Session V1-3' },
        { id: 'log', label: 'Execution log', service: 'Kinesis Data Streams' },
      ],
      steps: [
        {
          from: 'old',
          to: 'sess',
          label: 'renew every 2 s: leaseUntil now + 10 s IF owner = old AND epoch = 7',
          note: 'Its last renewal was at 10:39:58. A task that cannot renew for 6 seconds logs out of its sessions, and before each send it checks that its lease has more than 4 seconds left, so a paused task that wakes up sends nothing.',
        },
        {
          from: 'standby',
          to: 'sess',
          label:
            'UpdateItem V1-3 owner = standby, epoch = 8, leaseUntil now + 10 s IF leaseUntil < now AND epoch = 7',
          note: 'At 10:40:08 the lease has run out. Only one task can win epoch 8. Any task with fewer than 5 sessions is a standby.',
        },
        {
          from: 'standby',
          to: 'sess',
          label: 'reserve outbound 30,001 … 40,000 IF epoch = 8',
          note: 'The old owner had reserved up to 30,000. Starting above any block handed out since the day’s first logon, where the numbers restart at 1, means the new owner never reuses a sequence number, whatever the old one sent before it died.',
        },
        {
          from: 'standby',
          to: 'venue',
          label: 'Logon MsgSeqNum 30,001, expecting inbound 4,388',
          note: 'inSeqCheckpoint was 4,387. The venue refuses a second logon for a session, which is the last fence against two owners.',
        },
        {
          from: 'venue',
          to: 'standby',
          label: 'ResendRequest for our 22,410 … 30,000; inbound from 4,401',
          note: 'The standby answers with SequenceReset-GapFill: orders are never replayed at the session layer, because the sweeper settles them by status request under their own ids. It sends a ResendRequest from 4,388.',
          style: 'reply',
        },
        {
          from: 'venue',
          to: 'standby',
          label: 'resent reports 4,388 … 4,400',
          note: 'Some were appended by the old owner after its last checkpoint.',
          style: 'reply',
        },
        {
          from: 'standby',
          to: 'log',
          label: 'PutRecords the resent reports',
          note: 'Repeats of reports already appended are made harmless by the execution id and the forward-only state. Then the sweeper takes V1-3’s due orders, including those due within 5 minutes, and resends or asks about each. The gap was about 12 seconds. New orders went to V1’s other sessions once the lease had run out at 10:40:08; the few handed to the dead owner before that waited as accepted for this sweep.',
          style: 'async',
        },
      ],
    },
    {
      id: 'market-open',
      title: 'The market-open spike',
      kind: 'scheduled',
      summary:
        'Capacity is scheduled, not chased: the API scales up at 08:45, queued orders went out at 07:00 at half the session rate, and at 09:30 the auction burst and 3,000 live orders a second are absorbed by pre-warmed tables, a sized log and admission at the API.',
      runsOn:
        'Application Auto Scaling scheduled actions → Order API on ECS Fargate → venue gateways → venues → Amazon Kinesis Data Streams → AWS Lambda → Amazon DynamoDB',
      participants: [
        { id: 'sched', label: 'Scaling', service: 'Scheduled actions' },
        { id: 'api', label: 'Order API', service: 'ECS Fargate' },
        { id: 'vg', label: 'Venue gateways', service: 'ECS Fargate, 6 tasks' },
        { id: 'venue', label: 'Venues', service: '12 sessions' },
        { id: 'upd', label: 'Order updater', service: 'Lambda via Kinesis' },
        { id: 'db', label: 'Orders DB', service: 'DynamoDB, pre-warmed' },
      ],
      steps: [
        {
          from: 'vg',
          to: 'venue',
          label: '07:00 logon; release 100,000 queued orders at 500 a second per session',
          note: 'Limit orders placed while the sessions were closed have checkAt 07:00 of the next trading day, which is also when their send deadline starts, so the sweeper releases them; half of each session’s rate keeps the release at 6,000 a second, about 17 seconds in all and about 25 seconds for the busiest venue, about 33 with one of its sessions down, inside the 2-minute deadline, and leaves room for live traffic.',
        },
        {
          from: 'sched',
          to: 'api',
          label: '08:45: minimum capacity 9 → 30',
          note: 'A scheduled action raises the service’s minimum and the service scales out to it. Tasks are ready well before 09:30 and pass their health check only once connected to DynamoDB. At 10:30 a second action returns the minimum to 9, and target tracking at 50% CPU decides from there.',
        },
        {
          from: 'venue',
          to: 'vg',
          label: '09:30:00 opening auctions: about 40,000 fills within seconds',
          note: 'With their drop copies, about 80,000 records in about 3 seconds on top of live traffic, about 41,000 a second against the log’s 64,000.',
          style: 'reply',
        },
        {
          from: 'upd',
          to: 'db',
          label:
            'apply the burst as it arrives: about 3 seconds at about 170,000 write units a second',
          note: 'Each fill is 8 write units on the accounts table. The table was pre-warmed once to 240,000 writes a second, which it keeps, with its quota raised to 300,000. The burst with live traffic runs it at about 71%, so the Order API’s writes are not throttled in those seconds, and fills stay inside the 5-second objective.',
        },
        {
          from: 'api',
          to: 'api',
          label: '09:30–09:35: 3,000 orders a second, 10,000 reads',
          note: 'Per account 5 orders a second, counted by each task; WAF rate rules per address on the ALB.',
        },
        {
          from: 'api',
          to: 'vg',
          label: 'hand-off answers: V3-2 queue 1.4 s',
          note: 'A session queue above 1 second of its agreed rate makes the API route new V3 orders to V3’s other sessions, then to the symbol’s next venue, and answer 503 with Retry-After 2 without storing anything when none qualifies. A session queue holds at most 10 seconds; an order refused there stays accepted for the sweeper.',
          style: 'reply',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we stream prices to millions of clients?',
      options: [
        {
          name: 'Clients poll a quotes endpoint',
          pros: 'Stateless servers and a simple cache per symbol.',
          cons: 'Millions of requests a second for mostly unchanged data, and prices that are always one poll late.',
        },
        {
          name: 'Gateways subscribe per symbol to what their users watch',
          pros: 'Each gateway receives only the symbols its users look at.',
          cons: 'Subscribe and unsubscribe churn on every screen change, a cold start for a symbol nobody on that gateway watched, and state to rebuild after a restart.',
        },
        {
          name: 'Conflate at the source and send the whole stream to every gateway',
          pros: 'About 60,000 quotes a second at the open, 24 Mbps per gateway. Every gateway can answer any subscription from memory.',
          cons: 'Every gateway pays for the whole stream and holds all 10,000 quotes.',
        },
      ],
      choice:
        'Two ingesters conflate each symbol to one update per 100 ms and publish 16 partition batches every 100 ms on ElastiCache for Valkey sharded pub/sub; every gateway subscribes to all 16 of ingester A’s channels, reads the snapshot keys once, and fans out locally to its connections. Partition p of A and of B live on different shards. After conflation the whole stream is cheap, and taking it all removes the most fragile part of per-symbol subscriptions.',
    },
    {
      question: 'What does a gateway do with a phone that cannot keep up?',
      options: [
        {
          name: 'Queue every message per connection',
          pros: 'Nothing is lost.',
          cons: 'Memory grows without bound on bad networks, and the phone shows prices from a minute ago.',
        },
        {
          name: 'A bounded queue that drops the oldest messages',
          pros: 'Memory is bounded.',
          cons: 'It drops by age, not by symbol: a quiet symbol’s only update can be dropped while a busy one’s stale ones stay.',
        },
        {
          name: 'One slot per watched symbol, a flush every 250 ms, skip when behind, close when stuck',
          pros: 'At most 100 quotes per connection, every frame carries current values, and a slow phone simply gets fewer frames.',
          cons: 'Intermediate ticks are gone, and a phone stuck for 30 seconds is disconnected.',
        },
      ],
      choice:
        'Slots per symbol. A flush is skipped while more than 64 KB is unsent; a connection that drains nothing for 30 seconds is closed. Order updates are never conflated: they wait in their own small queue on the connection and go out as messages of their own, outside the 4 price frames a second, and a closed connection is repaired by the app reloading its orders after it reconnects. A heartbeat per watched partition, the age of that partition’s newest batch as the gateway computes it from server clocks, rides in the frames once a second; the app adds the time since the frame arrived on its own monotonic clock and greys out a symbol whose partition age passes 3 seconds or is missing, so the phone’s wall clock never matters and a stuck path or a silent partition shows as stale, not as wrong.',
    },
    {
      question: 'How are gaps in the market feed found and repaired?',
      options: [
        {
          name: 'Ignore gaps: the next tick overwrites the price',
          pros: 'Nothing to build.',
          cons: 'A symbol that trades rarely can show a wrong price for minutes after one lost message, and nobody knows.',
        },
        {
          name: 'Ask the vendor to retransmit the missing range',
          pros: 'Recovers every tick, which a chart or an audit would need.',
          cons: 'Slow for large gaps, and we only need the newest value.',
        },
        {
          name: 'Mark the channel stale and ask for its snapshot',
          pros: 'One request repairs every symbol of the channel, and the app is told meanwhile.',
          cons: 'Ticks inside the gap are not recovered.',
        },
      ],
      choice:
        'Snapshot and stale flags. The ingester checks the feed’s sequence number per channel; on a gap it marks the channel’s symbols stale in the quotes it publishes and requests the vendor’s snapshot of that channel, again after 5 seconds if none arrives, and clears the flag per symbol when a newer quote lands. The same idea runs one hop down: every batch has a number per partition, and a gateway that sees a gap rereads that partition’s snapshot key, which is at most a second old, keeping per symbol whichever quote has the higher feed sequence. Two ingesters on the vendor’s two lines make an ingester’s death a one-second switch at the gateways rather than a gap.',
    },
    {
      question: 'Who owns each change of an order’s state?',
      options: [
        {
          name: 'Every component writes the order when it learns something',
          pros: 'Simple to start.',
          cons: 'An API write and a venue report race, and the last write wins, often wrongly.',
        },
        {
          name: 'Only the log: every change, even the user’s, goes through one consumer',
          pros: 'One writer and a total order per order.',
          cons: 'The API cannot answer a cancel of an unsent order or a buying power check synchronously.',
        },
        {
          name: 'One owner per transition, each a write conditional on the order’s ver',
          pros: 'Every transition has a single writer, and any two that race are serialized by the version.',
          cons: 'Every writer must reread and retry when its condition fails, and the owners must be documented.',
        },
      ],
      choice:
        'One owner per transition. The Order API creates the order, cancels or changes it while still accepted, and sets pendingCancel or pendingReplace. The venue gateway owns accepted → sent and, through its sweeper, sent → unknown, accepted → rejected at the send deadline, the move of a queued order to an up session at the 07:00 release, resends as claims that raise ver and the resend number, and the claims on checkAt. The order updater owns every change that comes from the venue: open, partially filled, filled, canceled, rejected (including an order the venue does not know after its send deadline, on an answer with the current resend number), expired, a replace taking effect, clearing a pending request, and restoring checkAt to 16:15 when a cancel or change is refused. The reconciler owns nothing directly: it appends records that the updater applies. Every write is conditional on ver and raises it, and every transition and every resend of a new order writes its event in the same transaction. The one exception is the sweeper’s bookkeeping claims, for a status request or for the resend of a pending cancel or change, which only move checkAt and counters. A report that is not a fill only moves the state forward (accepted, then sent or unknown, then open, partially filled, final); a fill is always applied.',
    },
    {
      question: 'How does a retry stay one order, from the tap to the venue?',
      options: [
        {
          name: 'Deduplicate by the body and a time window',
          pros: 'No change to the client.',
          cons: 'Two real orders of the same size in a minute look like one.',
        },
        {
          name: 'An Idempotency-Key header in a table of its own',
          pros: 'Works for any request.',
          cons: 'A second write that must commit with the order or the retry can create a second one.',
        },
        {
          name: 'A clientOrderId written in the order’s transaction, and an id the venue deduplicates',
          pros: 'The retry finds the record its first try made, and every resend to the venue carries the same id.',
          cons: 'The app must keep the id across retries, and the venue only remembers ids for the trading day.',
        },
      ],
      choice:
        'Two keys, one per hop. App to us: clientOrderId, a UUID made at the tap, written as an idempotency record under the condition that it does not exist, in the same transaction as the order and the hold, and kept 7 days. App to us again for a cancel: the order’s own pendingCancel flag, so a repeated DELETE changes nothing. Us to the venue: ClOrdID orderId-r{rev}, a new rev for each change, and orderId-c{n} for a cancel request; the venue rejects a ClOrdID it has seen that day and that rejection is read as "the first copy arrived", never as a failure. Only day orders exist, so every resend happens inside the venue’s window. Venue to us: the execution id, below.',
    },
    {
      question: 'How is buying power checked without spending the same cash twice?',
      options: [
        {
          name: 'Read the balance, check, then write the order',
          pros: 'Easy to read.',
          cons: 'Two orders read the same balance and both pass.',
        },
        {
          name: 'A lock per account',
          pros: 'Serializes everything on the account.',
          cons: 'A lock to take on every order and fill, and a lock that expires while its holder still runs lets two in anyway.',
        },
        {
          name: 'A conditional arithmetic update in the order’s transaction',
          pros: 'The check and the decrement are one atomic step, and changes to the balance commute.',
          cons: 'Market buys must hold an estimate, and the field must be kept equal to cash minus the holds, heldQty × holdPx, of every buy order.',
        },
      ],
      choice:
        'SET buyingPower = buyingPower − :hold IF buyingPower ≥ :hold, inside the order’s transaction; no version on the balance is needed because every change to it is arithmetic. A buy holds quantity × holdPx, where holdPx is the limit, or for a market buy the last price plus 5%, the last price coming from the price stream that every API task follows like a gateway, and a market order is refused with 503 if its partition’s heartbeat is more than 2 seconds old or its quote is flagged stale. A market buy is sent to the venue as a marketable limit so that no fill can cost more than its hold. A sell holds shares by the same condition on available, and a market sell goes out as a limit 5% below the last price. No fees or commissions are charged, so a buy costs exactly its fills. A buy fill subtracts its cost from cash and returns holdPx minus the fill price for each share to buying power; a final cancel, expiry or reject returns, once, in the transaction that makes the order final, the hold on the shares the venue’s final report says did not fill; shares it says filled stay held until their fills arrive, so a fill that comes after the final report still finds its hold. Each night the reconciler checks that buyingPower equals cash minus the holds, heldQty × holdPx, of every buy order of the account, final or not.',
    },
    {
      question: 'How does each fill reach positions and cash only once in effect?',
      options: [
        {
          name: 'Trust the venue stream to deliver each report once',
          pros: 'No bookkeeping.',
          cons: 'Session resends after a failover and the drop copy repeat reports by design, so shares would be counted twice.',
        },
        {
          name: 'Remember recent execution ids in the updater’s memory',
          pros: 'Cheap.',
          cons: 'A restart or a second processor forgets them.',
        },
        {
          name: 'An execution record put under a condition, in the same transaction as its effects',
          pros: 'The dedup and the effects commit together or not at all.',
          cons: 'One more item per fill, and a read to skip repeats cheaply.',
        },
      ],
      choice:
        'The key is venue, trade date and the venue’s execution id, put as X#venue#tradeDate#execId under the account with attribute_not_exists, in one transaction with the order, the balance, the position and the event. A repeat fails that condition and the whole transaction is canceled, so nothing else moves. The updater first does a strongly consistent GetItem on the execution record and skips a repeat without writing, which keeps the drop copy cheap. Records are delivered at least once by the log and by Lambda, made harmless by that record. Two transactions that touch one balance item at the same moment, two fills of an account from different shards or a fill and a new order, can end with one of them canceled for a transaction conflict; its writer retries it, and the same conditions keep the retry safe. A fill is applied whatever the order’s state, because the venue has executed it, and it consumes the shares still held for it. Only an execution that no venue report counted, such as one that first appears in the clearing files, finds no hold left; it subtracts its cost from buying power directly, which can make it negative and opens a ticket.',
    },
    {
      question: 'The venue did not answer. Is the order live?',
      options: [
        {
          name: 'Resend until it answers',
          pros: 'Eventually gets a reply.',
          cons: 'Without a unique id it can place the same order twice, which is real money.',
        },
        {
          name: 'Mark it failed and tell the user',
          pros: 'Simple and fast to show.',
          cons: 'The venue may have accepted it, leaving a live order the system believes is dead.',
        },
        {
          name: 'Mark it unknown and ask by client order id',
          pros: 'A resend with the same id is safe within the day, and a status query or the drop copy settles the truth.',
          cons: 'Needs an explicit unknown state, a sweeper and venues that answer status requests.',
        },
      ],
      choice:
        'Persist, then mark sent, then send; treat silence as a question. Each non-final order carries checkAt in a sparse due index keyed by session and shard. The sweeper asks with OrderStatusRequest 3 seconds after acceptance and then every 10 seconds, 6 requests in all, then moves the order to unknown, about a minute after the send, and asks every 5 minutes and after every logon. An answer that the venue does not know the order brings a resend with the same ClOrdID, up to 3 times, while the send deadline has not passed: 20 seconds for a market order and 2 minutes for a limit order, counted from when the order was due, which is its acceptance or, for a queued order, 07:00 of the next trading day. After the deadline, the updater closes the order as rejected and releases its hold instead. That is safe because the status request travels on the same session after any earlier send, so the venue’s answer means no copy sent before that request can still arrive. Both the sweeper and the updater decide the deadline by the gateway’s receive time stamped on the venue’s answer, so the two never act on the same answer. A resend is a claim conditional on the order’s ver that raises ver and the order’s resend number and writes its event. Every status request carries that number in its OrdStatusReqID, and the updater closes an order as rejected only on an unknown-order answer that carries the current resend number, so an answer to a request sent before the latest resend is ignored. The drop copy settles an unknown order as soon as the venue reports it. After the close, an order the venue does not know is closed as rejected, because a day order can no longer execute; and if the venue cannot be reached at all, the 06:00 reconciliation against the clearing files settles it before the next session. So an unknown lasts at most until the next morning.',
    },
    {
      question: 'How do a cancel racing a fill and a change of price end in one state?',
      options: [
        {
          name: 'Mark it canceled at the tap',
          pros: 'Instant on screen.',
          cons: 'Wrong whenever the venue filled first: the user owns shares the app says they do not.',
        },
        {
          name: 'Change a price by canceling and placing a new order',
          pros: 'Only two kinds of message.',
          cons: 'The old order can fill while the new one is placed, buying twice, and a lower quantity loses the place in the queue that a replace would keep.',
        },
        {
          name: 'Pending requests that the venue’s answer resolves, including cancel/replace',
          pros: 'The venue applies a cancel or a replace to what is left, so the result can never exceed the order.',
          cons: 'A pending state on screen, and holds that must cover both versions until the venue answers.',
        },
      ],
      choice:
        'Pending requests, one at a time per order. A cancel sets pendingCancel; the venue answers canceled for what is left or refuses because it filled first, and fills in between are applied as they come. A change sets pendingReplace {rev, limit, quantity}; the quantity can only go down, and if the new limit is higher the API holds the difference on the unfilled shares in the same write and raises holdPx, so the hold covers both versions while the venue decides. Replaced makes the new version current and releases what the new one no longer needs; a refusal restores the old limit and releases the extra hold. The sweeper resends a pending request under the same ClOrdID after 3 seconds, up to 3 times, then asks for the order’s status. Like a status claim, each of those resends first moves checkAt and a counter under a condition and leaves ver alone, because the request’s event was written when it was set.',
    },
    {
      question: 'How does a venue session fail over without repeating or losing messages?',
      options: [
        {
          name: 'One task per session, restarted by the container service',
          pros: 'No coordination.',
          cons: 'Minutes without the session, and the restarted task does not know its sequence numbers.',
        },
        {
          name: 'Two tasks connected to the same session at once',
          pros: 'No failover gap.',
          cons: 'A FIX session has one connection; venues refuse the second logon.',
        },
        {
          name: 'A lease per session, a standby in another zone, sequence numbers handed out in blocks',
          pros: 'Takeover in about 10 to 15 seconds, with numbers the new owner can trust.',
          cons: 'A lease table, heartbeats and a gap of seconds per failover.',
        },
      ],
      choice:
        'A lease item per session: renewed every 2 seconds for 10, taken over only after it has run out by a conditional write that raises the epoch. The lease alone is not trusted: an owner that cannot renew for 6 seconds logs out, it checks its lease before each send, the venue refuses a second logon, and every order write is conditional on the order’s ver. Outbound sequence numbers are reserved in blocks of 10,000 under the epoch, so a new owner starts above any number used that day; both sides restart at 1 at the day’s first logon, at 07:00, where the owner resets the reservation and the inbound checkpoint under its epoch; when the venue asks for the gap, it answers with a gap fill and leaves orders to the sweeper. Inbound, the owner checkpoints every second the last report appended to the log with no gap before it, and the new owner asks the venue to resend from there. 6 tasks hold at most 5 sessions each, so after losing a zone 4 tasks still have 20 slots for the 15 sessions.',
    },
    {
      question: 'What does a venue outage do to new orders?',
      options: [
        {
          name: 'Accept and queue them until the venue returns',
          pros: 'The user is never refused.',
          cons: 'A market order sent an hour late at a different price, and holds locked meanwhile.',
        },
        {
          name: 'Stop all trading',
          pros: 'Nothing uncertain.',
          cons: 'One venue’s trouble stops symbols that trade elsewhere.',
        },
        {
          name: 'Route to the venue’s other sessions or the next venue, refuse otherwise',
          pros: 'Only the symbols that have nowhere to go are refused, and nothing is accepted that cannot be sent in seconds.',
          cons: 'Users of those symbols see an error and must try again.',
        },
      ],
      choice:
        'The API treats a session as up only if its lease is current and it is logged on, and picks among up sessions whose last reported queue is under 1 second, so an order can still be answered inside the 2-second objective. If none of the symbol’s first venue qualifies, it uses the next venue in the symbol’s list; if none at all, it answers 503 and stores nothing. A limit order queued outside session hours skips these checks and gets a session by account; at the 07:00 release the sweeper moves it to an up session of its venue if its own is not up. Orders already accepted on a session that went down wait for its standby, or for the venue, and can be canceled at once while still unsent. One still unsent at its send deadline, 20 seconds after it was due for a market order and 2 minutes for a limit order, is rejected by the session owner’s sweeper with a write conditional on state accepted, and its hold is released. The same deadline applies to resends: a sent order the venue says it never received is closed as rejected once past its deadline, judged by the gateway’s receive time on the answer, so nothing goes out an hour late. Orders that were sent are unknown until the venue answers, the drop copy reports, or the morning reconciliation.',
    },
    {
      question: 'How do we survive the spike at market open?',
      options: [
        {
          name: 'Autoscale on load',
          pros: 'No planning; capacity follows demand.',
          cons: 'New tasks and table partitions arrive minutes after the spike, which is when orders were slow or refused.',
        },
        {
          name: 'Scale ahead of a known schedule',
          pros: 'The open happens at the same time every day, so capacity is ready before it.',
          cons: 'Pays for idle capacity and still misses a news spike on one symbol.',
        },
        {
          name: 'Separate planes, scheduled capacity and admission',
          pros: 'Prices and orders share no service on the order path, capacity is there before the bell, and overload is refused before anything is stored.',
          cons: 'Users may get a 503 in the worst seconds, and the planning must be redone as volume grows.',
        },
      ],
      choice:
        'Scheduled capacity with admission. The API goes from 9 to 30 tasks at 08:45; the gateways stay at 135 all day; the tables are pre-warmed once and keep it; the log has 64 shards. Queued orders are released at 07:00 at half the sessions’ rate, not at 09:30. Each account is limited to 5 orders a second by a token bucket in each API task’s memory, approximate because a client whose requests reach several tasks can pass a few times that, and there to stop a runaway client, not to protect money; and a session whose queue passes 1 second is routed around, to the venue’s other sessions and then the symbol’s next venue, or the order is refused with a 503. The price plane can only lag: its load is capped by conflation, and the only thing placing takes from it is the last price a market order reads from the API’s own memory.',
    },
    {
      question: 'What is the audit trail?',
      options: [
        {
          name: 'Application logs',
          pros: 'Free.',
          cons: 'Not transactional with the change, so a change can exist without its log line and the reverse.',
        },
        {
          name: 'A history list on the order item',
          pros: 'One read shows everything.',
          cons: 'An item that grows with every report and can be rewritten by the same code that has the bug.',
        },
        {
          name: 'An append-only events table, written in each change’s transaction',
          pros: 'No change without its event, and events cannot be edited.',
          cons: 'One more item per transition, about 9 write units per order.',
        },
      ],
      choice:
        'Every transaction that changes an order, a balance or a position puts an event keyed by account and orderId#ver, so each order’s history has no gaps and the events of an account replay its cash and positions. On the events table every role may put but none may UpdateItem or DeleteItem. IAM cannot require a condition on a put, so the code puts every event with attribute_not_exists. The table has point-in-time recovery and is exported every night to S3 with Object Lock. The raw venue messages are in the execution log for 7 days.',
    },
  ],
  wrapUp:
    'Conflate the feed at the source and give every gateway the whole stream, then give each connection one slot per symbol, flushed every 250 ms, skipped when the phone is behind. Accept an order in one transaction with its idempotency record, its hold and its event; mark it sent, then send it under our own id, and let a sweeper resend what was never sent and ask about what got no answer. Append every venue report and the drop copy to a log, and apply them with writes conditional on the order’s version, a fill only once by its execution id. Treat cancels, changes and timeouts as questions for the venue, and reconcile with the clearing firm every morning.',
  guarantees: {
    provides: [
      {
        property: 'Acceptance',
        promise:
          'A 202 means the order, its idempotency record, its hold and its first event are committed in one DynamoDB transaction, which DynamoDB stores across zones before it answers. A retry with the same clientOrderId within 7 days returns the same order.',
      },
      {
        property: 'Buying power',
        promise:
          'No two orders spend the same cash or shares: the hold is a conditional arithmetic update in the order’s transaction. A hold is released once, in the transaction that makes the order final, and only for the shares the venue’s final report says did not fill. A buy can cost at most its hold, because market buys go to the venue as limits at their collar and no fees or commissions are charged.',
      },
      {
        property: 'Sending',
        promise:
          'Every accepted order reaches its venue at least once, made harmless by our ClOrdID, or is rejected at its send deadline (20 seconds after it was due for a market order, 2 minutes for a limit order) with its hold released, either still unsent or, if the venue says it never received the order, instead of a late resend. The venue deduplicates ClOrdIDs for the trading day. The hand-off is best effort, and the sweeper sends any order still accepted 3 seconds after it was due. An order canceled while unsent is never sent, because sending requires the conditional move from accepted to sent.',
      },
      {
        property: 'State ownership',
        promise:
          'Each transition has one owner and is a write conditional on the order’s ver, which it raises. Reports other than fills only move an order forward, so reordered or repeated reports cannot move it back.',
      },
      {
        property: 'Executions',
        promise:
          'Every execution the venue reports on the order session or the drop copy, or the clearing files show, changes the order, cash, buying power and the position once in effect, made harmless by an execution record keyed by venue, trade date and execution id in the same transaction.',
      },
      {
        property: 'Reports',
        promise:
          'A venue report counts as received only after it is in the execution log; after a crash or a failover, the venue resends from the last checkpoint. The log keeps records 7 days. Each producer appends an order’s records one at a time, so they reach the updater in the order that producer received them; the order session and the drop copy can interleave, which the forward-only rule and the holds kept for filled shares make harmless.',
      },
      {
        property: 'Unknown orders',
        promise:
          'An order that got no answer is asked about after 3 seconds, becomes unknown after about a minute, and is settled by a status answer, the drop copy, the 16:15 check after the close, or at the latest the 06:00 reconciliation, before the next session opens.',
      },
      {
        property: 'Cancels and changes',
        promise:
          'One pending request per order. The order ends in the state the venue reports: canceled with whatever filled before, filled if the cancel came too late, or replaced. The hold covers both versions while a change is pending.',
      },
      {
        property: 'Audit',
        promise:
          'Every change to an order, a balance or a position has its event, written in the same transaction, numbered by the order’s ver, never updated or deleted.',
      },
      {
        property: 'Prices',
        promise:
          'A phone receives at most 4 price frames a second, each with the newest quote of each changed symbol it watches; a price the app shows has a heartbeat of its partition less than 3 seconds old behind it or is greyed out. Over 28 days, 99.9% of probe-seconds see a heartbeat under 2 seconds old, measured by probes through the public path.',
      },
      {
        property: 'Isolation',
        promise:
          'Placing and canceling never wait on the price plane: the order path is the ALB, the Order API, DynamoDB, the venue gateways and the log. The one exception is the last price for a market order’s collar, which each API task reads from its own in-memory copy of the price stream; if the price plane is down, market orders are refused with 503 and limit orders and cancels are unaffected. The only parts shared with prices are the socket and the pub/sub cluster that carry the status push, and the price load on both is capped by conflation.',
      },
    ],
    assumes: [
      'Each venue rejects a ClOrdID it has seen on that trading day, echoes ClOrdID and Account on every report, answers status requests by ClOrdID with knowledge of every earlier message on that session, and refuses a second logon for a session that is connected. It accepts regular-session day orders from the 07:00 logon and holds them for its opening auction at 09:30 without executing them earlier, so the 07:00 release is not extended-hours trading.',
      'The venue’s execution id is unique per venue and trading day and is the same on the order session, the drop copy and the clearing files. The drop copy carries every report of our firm at that venue.',
      'The clearing firm’s files for a day arrive before 06:00 and list each execution with venue, execution id and our ClOrdID.',
      'The vendor’s two feed lines carry the same sequence numbers and offer a snapshot per channel.',
      'DynamoDB applies a conditional write or a transaction atomically and stores it across zones before it answers. Kinesis Data Streams keeps records in order per shard for the retention period, in the order they were accepted; PutRecords alone does not keep order across a partial failure, which is why a producer has one record of an order in flight at a time.',
      'Task clocks agree within milliseconds through the Amazon Time Sync Service; leases have 4 seconds of margin between an owner giving up and a standby taking over.',
      'The pub/sub cluster delivers at most once; nothing that must not be lost travels on it.',
      'When a shard loses its primary, ElastiCache promotes the replica. Its documentation gives the promotion as typically a few seconds and no figure for noticing the failure, so this design plans for up to 30 seconds from the loss until the gateways are subscribed again on the new primary, a figure to confirm with a failover test.',
      'Each venue session runs an agreed heartbeat interval of 5 seconds, and the venue drops a connection that is silent for about two intervals, so a hard-killed owner’s connection is gone within about 10 seconds, when its lease runs out. A longer agreed interval lengthens the failover gap by the same amount.',
    ],
    doesNotGuarantee: [
      'Every tick. Intermediate updates are conflated away at the ingester and at the connection.',
      'Fresh prices while a partition switches from ingester A to B, about a second, or while a feed gap waits for its snapshot. The affected symbols are flagged stale. When a lost zone takes shard primaries, a partition left with no side to follow is greyed for up to about 30 seconds, until the replicas are promoted, and market orders on it get 503 meanwhile: about a third of the symbols when the zone also held an ingester, and at most as many, usually far fewer, when both ingesters live but both copies of a partition sat on shards that lost their primary.',
      'Every order update push: the pub/sub delivers at most once. A push lost to a pub/sub failover or a dropped socket is repaired when the app reloads, after it reconnects or after the gateway asks its clients to reload following a shard failover. That reload comes at a random moment in the next 15 minutes, at once only if the app shows an order in flight or the user opens the orders or positions screen, so a push lost in the gap, such as a fill of a resting order, can show up to 15 minutes late unless a newer push for the order arrives first. One lost because the updater died between its commit and its publish is repaired when the retried record, or the drop copy, publishes the state again. The venue gateway pushes its own transitions (sent, unknown, rejected at the send deadline) after their commits with no retried record behind them, so the app also reloads an order that has shown accepted and not queued, sent, or a pending cancel or change for more than 5 seconds, and every 30 seconds while it still does.',
      'A full fill for a market order: it goes out as a limit 5% above the last price, and in a fast market part of it can rest and then expire at the close.',
      'Buying power that never goes negative. Only an execution that no venue report counted, such as one that first appears in the clearing files, finds no hold left; it subtracts its cost directly and opens a ticket.',
      'Orders for symbols whose venues are all down or backed up: they are refused with a 503, not queued.',
      'Sending during a session failover, 10 to 15 seconds for the orders already on that session; an order still unsent at its send deadline, 20 seconds for a market order and 2 minutes for a limit order, is rejected instead of sent late.',
      'That code allowed to put events cannot overwrite one. IAM cannot require the not-exists condition on a put, so a bug that drops it could replace an event; point-in-time recovery keeps 35 days of earlier versions, and the nightly exports to S3 with Object Lock keep each night’s copy.',
      'That an unknown order is settled before the venue answers or the drop copy reports it; while a venue is unreachable it can stay unknown until the 06:00 reconciliation.',
      'Fills from a record parked as poison. They are missing from positions until the record is fixed and replayed, which pages; the morning reconciliation finds any left.',
      'Fills applied within 5 seconds when a lag starts at the open: a minute of lag at the peak is more late fills than the month’s budget allows, so the objective is a reason to page fast, not a bound the alarm can hold.',
      'Trading during the loss of a second zone: 45 gateways can hold 1.1 million connections, not 2 million.',
    ],
  },
  failures: [
    {
      scenario:
        'An Order API task crashes after the order’s transaction commits and before the 202.',
      impact:
        'The app sees a timeout and does not know whether the order exists; the hand-off to the venue gateway may not have happened.',
      detection:
        'HTTPCode_ELB_5XX_Count or a client timeout; nothing else, since the order is safe.',
      recovery:
        'The app retries with the same clientOrderId and gets 200 with the same order. The sweeper sends it when its checkAt, 3 seconds after acceptance, passes.',
    },
    {
      scenario:
        'The venue gateway marks an order sent and dies before the NewOrderSingle reaches the wire.',
      impact:
        'The order is sent in our records but not at the venue, for about 3 seconds plus the failover.',
      detection: 'Session down if the task died; the sweeper’s status request finds it either way.',
      recovery:
        'The new owner’s sweeper asks the venue, which does not know the order, and resends NewOrderSingle with the same ClOrdID if its send deadline has not passed; after the deadline it is closed as rejected and its hold released, but only on an answer carrying the order’s current resend number, so a venue that stays down never receives the order an hour late. Had the order in fact gone out, the venue would have answered with its status and a resend would have been rejected as a duplicate, which is read as live.',
    },
    {
      scenario:
        'A venue gateway task dies after receiving a fill and before appending it to the log.',
      impact:
        'The fill is not in the log yet; positions miss it until the session is back, about 10 to 15 seconds.',
      detection: 'Session down on the minute view; the standby’s logon shows the gap.',
      recovery:
        'The report was never counted as received, so the standby’s ResendRequest from the checkpoint brings it again. The drop copy usually delivered it already, and the repeat is skipped by its execution id.',
    },
    {
      scenario: 'The order updater crashes in the middle of a batch.',
      impact:
        'Records already applied are applied again when the batch is retried; some fills wait a few seconds.',
      detection: 'Lambda Errors; Updater behind if it lasts.',
      recovery:
        'Lambda retries the batch from its start. Repeated executions fail their record’s condition, repeated reports find a later state, and nothing changes twice. A repeat still publishes its order’s state, so a push the crash cut off after its commit goes out on the retry.',
    },
    {
      scenario: 'One log record makes the updater throw on every try.',
      impact:
        'That record, often one fill, is missing from the order and the position. Other records go on.',
      detection: 'Records parked pages at the first one.',
      recovery:
        'After two tries in the function, the updater writes the whole record to the parked-records queue and continues, but only if it is the only failing record of its batch; two or more failures fail the batch and the shard waits, so a bad deploy shows as lag, not as quiet skips. After a fix, the record is put back on the log, where the execution id makes a replay harmless.',
    },
    {
      scenario: 'A venue’s order session stops answering while its connection stays up.',
      impact:
        'Orders on that session get no ack; users see "pending at the venue". New orders still go to the venue’s other sessions unless the hand-off answers show a queue.',
      detection: 'Orders late to venue; Unknown orders after a minute.',
      recovery:
        'The sweeper asks every 10 seconds, then marks orders unknown and asks every 5 minutes. The drop copy settles each order as soon as the venue reports it. If the venue logs us out, the session’s owner logs on again and asks about every waiting order.',
    },
    {
      scenario: 'A whole venue is down for an hour.',
      impact:
        'New orders for symbols that list another venue go there; orders for symbols that trade only there get 503. Orders already accepted wait; sent ones are unknown, and any the venue turns out never to have received are rejected rather than resent once past their send deadline.',
      detection: 'Session down for each of its sessions; Orders late to venue.',
      recovery:
        'Users can cancel unsent orders at once, and the sweeper rejects those still unsent at their send deadline, 20 seconds for a market order and 2 minutes for a limit order, releasing their holds. When the venue returns, the owners log on, ask for what they missed and sweep their sessions; a sent order the venue never received and whose send deadline has passed is closed as rejected, not resent. If it does not return before the close, the 06:00 reconciliation settles every order of that day.',
    },
    {
      scenario: 'Ingester A dies during the trading day.',
      impact:
        'Its partitions go silent; each gateway follows those partitions from B after a second, so prices on screen pause for about a second.',
      detection:
        'Feed gaps and the ingester’s own metrics go missing; Prices stale only if B also fails, or if a shard fails over while A is away.',
      recovery:
        'The container service starts A again; gateways stay on B for those partitions until B has trouble. Each ingester is a service of one task, deployed with at most 100% and at least 0%, so two copies never hold one vendor session.',
    },
    {
      scenario: 'The feed has a gap on one channel.',
      impact: 'That channel’s symbols are flagged stale on screen until the snapshot arrives.',
      detection: 'Feed gaps, from the ingesters’ count of stale symbols.',
      recovery:
        'The ingester requests the channel’s snapshot, again after 5 seconds, and clears the flag symbol by symbol as newer quotes arrive.',
    },
    {
      scenario: 'A shard of the pub/sub cluster fails over.',
      impact:
        'Its price partitions are silent for a second before gateways read them from the other ingester, whose copies live on other shards. Order updates published to that shard during the failover are lost.',
      detection: 'ElastiCache failover events through SNS; gateway resubscription counts.',
      recovery:
        'Gateways reconnect to the promoted primary and subscribe again; a gateway whose subscriber was disconnected by the output buffer limit does the same. Each gateway tells the connections whose user channels live on that shard to reload their orders, which each app does at a random moment in the next 15 minutes, or at once if it shows an order in flight.',
    },
    {
      scenario: 'A phone on a poor network cannot drain its socket.',
      impact:
        'It receives fewer frames, each still current; after 30 seconds with no progress it is disconnected.',
      detection:
        'Gateway counts of skipped flushes and closed slow connections; nothing pages for one user.',
      recovery: 'The app reconnects, resubscribes and reloads its orders.',
    },
    {
      scenario: 'DynamoDB throttles the accounts table at the open.',
      impact:
        'Order API writes fail with 5xx after the SDK’s retries, and the updater falls behind, so fills reach positions late.',
      detection: 'Orders DB throttled; API errors; Updater behind.',
      recovery:
        'Raise the warm throughput and the quota and find the hot key: each API task limits an account to 5 orders a second, so a hot partition points at a bug or at a client spreading a flood over the tasks. Nothing is lost: an unwritten order was never accepted, and unapplied records wait in the log.',
    },
    {
      scenario: 'The clearing file shows an execution we never recorded.',
      impact: 'A position and cash were wrong since the day before.',
      detection: 'The reconciler at 06:00, as a counted break.',
      recovery:
        'The reconciler appends the execution to the log with its venue execution id, and the updater applies it; a difference that no missing execution explains opens a ticket for operations, who correct it through the same path with an adjustment record.',
    },
    {
      scenario: 'An Availability Zone is lost at the open.',
      impact:
        '45 of 135 gateways, 10 of 30 API tasks and 2 of 6 venue gateway tasks go. About 1.1 million phones reconnect within about 25 seconds: the 667,000 on the lost tasks, and 444,000 on surviving tasks whose connections entered through the lost zone’s load balancer node, which cross-zone balancing lets reach any task. The sessions those 2 tasks held fail over in 10 to 15 seconds. The pub/sub replicas in other zones are promoted, which this design plans at up to 30 seconds. If the lost zone also held an ingester, as it does in 2 cases of 3, the partitions of the surviving ingester on those shards, about a third of the symbols, have no other side to follow: they are greyed until the promotion ends, and market orders on them get 503 meanwhile, which count against the Order API objective. Even with both ingesters alive, a partition whose two copies sit on shards that both lost their primary in this zone is silent on both sides for the same time: the pairing of shards does not look at zones, so that case greys at most as many symbols, usually far fewer, for the same time. Order pushes published to those shards in that time are lost.',
      detection:
        'NLB HealthyHostCount and ZonalHealthStatus, ECS RunningTaskCount, Session down, ElastiCache failover events, and Prices stale if symbols stay grey.',
      recovery:
        'The load balancer takes the lost zone’s address out of DNS, whose records live 60 seconds, and the app tries another address when one does not answer. The 90 gateways run at 89% and the 20 API tasks at 69%, about 84% while phones reload: the 1.11 million that reconnected and the 296,000 others whose order channel was on a promoted shard each reload at a random moment in the next 15 minutes, about 3,100 GETs a second, and each API task refuses GETs above 700 a second before it would refuse an order. ECS starts replacements in the other zones, the probe lost with the zone among them. DynamoDB, Kinesis and Lambda are regional and keep going.',
    },
  ],
  capacity: {
    assumptions: [
      '20 million accounts, 5 million active a trading day, 2 million connected at the open, each watching 20 symbols on average and at most 100. 10,000 symbols.',
      'Feed: 200,000 updates a second in the day, 1 million in the first minutes after the open. After conflation at 100 ms, about 6,000 symbols change in each 100 ms at the open. A quote is about 50 bytes.',
      '6 million orders a day, 3,000 a second at the peak. Cancels are 20% and changes 5% of orders; executions average 1.2 per order.',
      'About 100,000 limit orders are queued overnight, and about 40,000 of them fill in the opening auctions within seconds of 09:30.',
      'Reads at the open: about 10,000 requests a second (5,000 pairs of open orders and positions) from apps loading their screens, at least 1 read unit each.',
      '3 venues with 4 order sessions each at an agreed 1,000 messages a second, plus one drop copy session each. The busiest venue carries half the orders.',
      'Planning figures, to confirm with a load test: a 4 vCPU gateway task holds 25,000 connections and pushes 100,000 frames a second; an ingester parses an update in about 4 µs; an API task of 2 vCPU serves 1,000 requests a second; a venue gateway task of 4 vCPU handles 10,000 messages a second; a log record is about 1 KB and takes the updater about 15 ms of DynamoDB calls.',
    ],
    estimates: [
      {
        label: 'Conflated stream',
        value: 'about 60,000 quotes a second, 24 Mbps per gateway',
        math: '6,000 symbols × 10 a second = 60,000/s, at most 10,000 × 10 = 100,000/s. 60,000 × 50 B = 3 MB/s ≈ 24 Mbps. 16 partitions × 10 batches a second = 160 batches/s per ingester, about 19 KB each.',
      },
      {
        label: 'Ingester CPU',
        value: 'about 4 vCPU at the open, 50% of an 8 vCPU task',
        math: '1,000,000 updates/s × 4 µs = 4 vCPU; during the day 200,000 × 4 µs = 0.8 vCPU.',
      },
      {
        label: 'Pub/sub egress',
        value: 'about 0.4 Gbps per shard primary, 0.5 with the API tasks',
        math: '8 shards, each with 2 of A’s 16 partitions: 3 MB/s × 2 ÷ 16 = 0.375 MB/s per shard, × 135 gateways ≈ 51 MB/s ≈ 0.4 Gbps, about 0.5 Gbps with the 30 API tasks at the open that also follow the stream. Order pushes add 4.7 transitions per order × 3,000 ≈ 14,100 small messages a second, plus one for each of the drop copy’s 7,350 repeats, about 21,450 across the shards, negligible next to prices.',
      },
      {
        label: 'Without conflation per connection',
        value: '400 million messages a second',
        math: '2M phones × 20 symbols × 10 updates/s = 400M/s, 3 million per gateway task against 100,000.',
      },
      {
        label: 'Frames to phones',
        value: 'at most 8 million a second, about 64 Gbps',
        math: '2M × 4 frames/s = 8M/s. At the open a frame carries about 20 changed quotes × 50 B ≈ 1 KB → about 8 GB/s ≈ 64 Gbps through the NLB, about 470 Mbps per task, about 710 Mbps per task on 90 after a zone; a planning figure to confirm with a load test.',
      },
      {
        label: 'Gateway fleet',
        value: '135 tasks at 59%; 90 after a zone at 89%',
        math: '2M ÷ 135 = 14,815 connections (59% of 25,000) and 8M ÷ 135 = 59,259 frames/s (59% of 100,000). A zone leaves 90: 22,222 connections, 89%. The peak needs 80.',
      },
      {
        label: 'Reconnect after a lost zone',
        value: 'about 1.1 million phones in about 25 seconds',
        math: 'On the lost tasks: 2M ÷ 3 ≈ 667,000 phones. With cross-zone balancing on, each zone’s load balancer node carries a third of the connections of every task, so a third of the 1.33M phones on surviving tasks drop with the lost node: 444,000. 1.11M ÷ (90 tasks × 500 new connections/s = 45,000/s) ≈ 25 s, with the app spreading its retries.',
      },
      {
        label: 'Reloads after a lost zone',
        value: 'about 3,100 GETs a second for 15 minutes; 20 API tasks at about 84%',
        math: 'Phones that owe a reload: the 1.11M that reconnected, plus a third of the other 0.89M, whose order channel was on a shard that lost its primary: 296,000, so 1.41M. × 2 GETs ÷ 900 s ≈ 3,130/s. 13,750 + 3,130 = 16,880/s ÷ 20 tasks = 844/s, 84%, and GETs are 13,130 ÷ 20 ≈ 657/s per task, under the limit of 700. Reads on the accounts table go from about 29,000 to about 32,200 units a second, 40% of 80,000. Reloading at once, the 1.11M alone would send 2.22M GETs in those 25 seconds, about 89,000 a second, more than four times what 20 tasks serve.',
      },
      {
        label: 'Order API',
        value:
          '13,750 requests a second at the open; 30 tasks at 46%, 20 after a zone at 69%, about 84% while phones reload',
        math: '3,000 orders + 750 cancels and changes + 10,000 read requests = 13,750/s. ÷ 30 = 458/s per task; ÷ 20 = 688/s, and 844/s with the reloads that follow a lost zone, below. 14 tasks would run at 98%. Outside 08:45–10:30, 9 tasks.',
      },
      {
        label: 'Session messages',
        value: '3,750 a second out, 31% of the agreed rate; the busiest venue 47%',
        math: '3,000 + 750 = 3,750 against 12 × 1,000 = 12,000. Half of it to one venue: 1,875 against 4 × 1,000 = 4,000.',
      },
      {
        label: 'Venue gateway tasks',
        value: '6 tasks at 31%; 4 after a zone at 46%',
        math: 'Out 3,750 + in 2.45 reports per order × 3,000 = 7,350 + the drop copy’s 7,350 = 18,450 messages/s. ÷ 6 ≈ 3,075 (31% of 10,000); ÷ 4 ≈ 4,613 (46%). Sessions: 15, slots 6 × 5 = 30, 4 × 5 = 20 after a zone.',
      },
      {
        label: 'Queued release at 07:00',
        value: 'about 17 seconds; the busiest venue about 25',
        math: '100,000 ÷ (12 sessions × 500/s) = 16.7 s at half the agreed rate. The busiest venue takes half: 50,000 ÷ (4 × 500) = 25 s, or 33 s with one of its sessions down, inside the 2-minute deadline for limit orders.',
      },
      {
        label: 'Execution log',
        value:
          '14,700 records a second, 23% of 64 shards; about 41,000 during the auction burst, 65%',
        math: '2.45 reports per order × 3,000 × 2 (drop copy) = 14,700/s and 14.7 MB/s, against 64 × 1,000 records and 64 × 1 MB a second. Auction: 40,000 fills × 2 = 80,000 records over about 3 s ≈ 26,700/s more → about 41,400/s.',
      },
      {
        label: 'Order updater',
        value: 'about 85,000 records a second of capacity, 17% at the peak',
        math: '64 shards × parallelization 2 = 128 concurrent batches. A batch of 100 at 10 records at a time × 15 ms ≈ 150 ms → about 670 records/s each, × 128 ≈ 85,000/s. 14,700 ÷ 85,000 ≈ 17%; the auction’s 41,400 ≈ 49%.',
      },
      {
        label: 'Accounts table writes',
        value: 'about 63,600 write units a second, 27% of 240,000',
        math: 'Per order: create 3 items × 2 = 6; sent 2; ack 2; 1.2 fills × 4 items × 2 = 9.6; 20% cancels × (2 + 4) = 1.2; 5% changes × (4 + 4) = 0.4. 21.2 × 3,000 = 63,600/s, plus about 14,000 writes a second on the due index.',
      },
      {
        label: 'Auction burst',
        value: 'about 170,000 write units a second for about 3 seconds, 71% of 240,000',
        math: '40,000 fills × 8 = 320,000 write units over the 3 s in which their reports arrive ≈ 106,700/s, plus 63,600/s of live traffic ≈ 170,300/s, 71% of 240,000. The burst is applied as it arrives, inside the 5-second fill objective, and the Order API’s writes keep their room. A table warmed to 160,000 would be asked for 106% in those seconds and would throttle order writes together with fills, which is why it is warmed to 240,000.',
      },
      {
        label: 'Events table writes',
        value: 'about 28,200 write units a second, 35% of 80,000',
        math: '4.7 events per order (create, sent, ack, 1.2 fills, 0.4 for cancels, 0.1 for changes) × 2 × 3,000 = 28,200/s.',
      },
      {
        label: 'Accounts table reads',
        value:
          'about 29,000 read units a second, 36% of 80,000, the busiest of the tables’ figures at the steady peak',
        math: 'API: 10,000 read requests × at least 1 unit = 10,000, and 750 cancels and changes that each read the order first. Updater: the first copy of a fill reads the execution record and the order, 3,600 × 2 = 7,200, and every other record one read, 11,100; 29,050 ÷ 80,000 ≈ 36%. The auction adds 40,000 first copies × 2 + 40,000 drop copies × 1 = 120,000 reads over about 3 seconds, about 40,000 a second, so about 69,000, 86% of 80,000.',
      },
      {
        label: 'Storage',
        value: 'about 2 TB a year in each of accounts and events',
        math: 'Events: 6M × 4.7 × 300 B ≈ 8.5 GB a day × 250 trading days ≈ 2.1 TB. Accounts: orders 6M × just under 1 KB ≈ 6 GB + executions 2.2 GB ≈ 8.2 GB a day ≈ 2.05 TB; idempotency records, 0.6 GB a day, expire after 7 days and stay near 4 GB.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%; first answers 0.1% late; fills 0.1% late; prices 0.1% of probe-seconds',
        math: '28 × 86,400 × 3 probes = 7.26M probe-seconds; 0.1% ≈ 40 minutes of total staleness. The alarms’ slow clauses page when a 6-hour period passes 0.04%, less than half of the 0.1% allowed.',
      },
    ],
    implications: [
      'Conflation decides the price plane twice: at the source it caps the stream at 100,000 quotes a second, so every gateway can take all of it; at the connection it caps a phone at 4 frames a second, so 2 million phones are 8 million frames, not 400 million messages.',
      'The order path is small next to prices, 3,000 orders a second against 8 million frames, but each order is about 30 write units across two tables and a fill is a five-item transaction. DynamoDB, pre-warmed and with raised quotas, is the part to size for the open; the venues’ agreed rates are the limit we cannot buy.',
      'The open is a schedule, not a surprise: queued orders leave at 07:00, the API scales at 08:45, tables stay warm, and the accounts table, the log and the updater have room for the auction burst. Autoscaling covers the rest of the day.',
      'Zone loss is sized everywhere: 135 gateways where 80 carry the peak, 30 API tasks where 14 do, 6 venue gateway tasks with 5 slots each for 15 sessions, and two ingesters in different zones. The reloads that follow a mass reconnect are spread over 15 minutes because, sent at once, they would be more than four times what the surviving API tasks serve.',
      'Deploys never lower capacity at the open. API: minimum healthy 100%, maximum 150%, a task counted ready only when its health check reaches DynamoDB. Gateways: deployed outside 08:00 to 17:00, at most 120%, 27 new tasks at a time, each old task closing its connections over 60 seconds so phones move gradually. Venue gateways: one task at a time, after its sessions have moved to a standby. Ingesters: one at a time, each at most 100% and at least 0%.',
      'Every session can fail over in seconds, so what bounds an order’s uncertainty is the venue, not us: a venue that does not answer leaves orders unknown until it does, the drop copy reports, or the morning.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The market data vendor, the venues and the clearing firm are outside it. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Socket gateways',
        service:
          'A Network Load Balancer with a TLS listener and cross-zone load balancing on, in front of Amazon ECS on AWS Fargate: 135 tasks of 4 vCPU and 8 GB, 45 per zone',
        why: 'Millions of long-lived connections at a fixed low cost per connection, with TLS ended at the load balancer. API Gateway WebSocket APIs would turn each of 8 million frames a second into an API call. The NLB cannot carry AWS WAF, so the gateways enforce token checks, 3 connections per account through a counter key per account in the pub/sub cluster, and 500 new connections a second per task. The TLS listener’s idle timeout is 350 seconds and fixed; the app pings every 30 seconds.',
        watch:
          'NLB ActiveFlowCount_TLS, NewFlowCount_TLS, ClientTLSNegotiationErrorCount, TCP_Target_Reset_Count, HealthyHostCount and ZonalHealthStatus; ECS CPUUtilization. Custom: MaxConnectionsPerTask, SkippedFlushes, SlowClosed.',
      },
      {
        part: 'Ingesters',
        service:
          'Two Amazon ECS services on AWS Fargate, one task of 8 vCPU each, in different zones, each deployed with at most 100% and at least 0%',
        why: 'Each holds one of the vendor’s two feed sessions, so two copies of one ingester must never run. Gateways follow the other ingester while one restarts.',
        watch:
          'ECS CPUUtilization and RunningTaskCount. Custom: FeedGaps, StaleSymbols, BatchesPublished.',
      },
      {
        part: 'Pub/sub',
        service:
          'Amazon ElastiCache for Valkey, cluster mode enabled, 8 shards of a primary and one replica in another zone, Multi-AZ with automatic failover',
        why: 'Sharded pub/sub (SPUBLISH, SSUBSCRIBE) keeps each partition’s messages inside its shard instead of crossing the whole cluster. The same cluster holds the snapshot keys and the users’ order-update channels. Nothing on it must survive: prices are rebuilt from the next batch or a snapshot, pushes from a repeated record or a reload.',
        watch:
          'EngineCPUUtilization, NetworkBytesOut, NetworkBaselineUsageOutPercentage, NetworkBandwidthOutAllowanceExceeded, CurrConnections and PubSubShardChannels per node; failover events through SNS.',
      },
      {
        part: 'Order API',
        service:
          'An Application Load Balancer with AWS WAF, in front of Amazon ECS on AWS Fargate: tasks of 2 vCPU, 9 outside the open and 30 from 08:45 to 10:30 by Application Auto Scaling scheduled actions, then target tracking at 50% CPU; minimum healthy 100%, maximum 150%',
        why: 'Tasks that validate, write the order transaction and hand off to the session owner; each also follows the 16 price partitions in memory, like a gateway, only to price the collar of market orders. Each task admits at most 700 GETs a second, so reloads after a mass reconnect cannot crowd out orders. The load balancer serves only this API, so its error ratio is this service’s.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; WAF BlockedRequests; ECS CPUUtilization. Custom: LiveAccepted, OnTimeAcks for unsent cancels of live orders within 2 seconds, Refused503, SessionsDown, UnknownOrders.',
      },
      {
        part: 'Orders DB',
        service:
          'Amazon DynamoDB, on-demand, with point-in-time recovery and deletion protection: accounts (balance, positions, orders, executions and idempotency records under the account; a sparse global secondary index due on sessionKey and checkAt, keys only, pre-warmed to 40,000 writes a second, its default quota, for about 14,000 a second at the peak and 27,000 in the auction burst), pre-warmed to 240,000 writes and 80,000 reads a second with quotas raised to 300,000 and 100,000; events, pre-warmed to 80,000 writes with its quota raised to 100,000; sessions',
        why: 'Conditional writes and transactions are the holds, the transitions, the execution dedup and the leases; every item of one account shares its partition key, and an account’s orders, limited to 5 a second by each API task, stay far under a partition’s limit in normal use. Pre-warming the tables once means the open needs no scaling.',
        watch:
          'ThrottledRequests by operation, WriteThrottleEvents for the due index, WriteKeyRangeThroughputThrottleEvents, ConsumedWriteCapacityUnits, ConsumedReadCapacityUnits, TransactionConflict, ConditionalCheckFailedRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Venue gateways',
        service:
          'Amazon ECS on AWS Fargate, 6 tasks of 4 vCPU, 2 per zone, each holding at most 5 of the 15 FIX sessions; private connectivity to each venue through AWS Direct Connect or AWS Site-to-Site VPN, as the venue requires',
        why: 'Each task owns sessions through leases in the sessions table and runs the sweeper for them. Venue credentials come from AWS Secrets Manager.',
        watch:
          'ECS CPUUtilization and RunningTaskCount. Custom: session state, queue seconds per session, StatusRequests, AppendRetries.',
      },
      {
        part: 'Execution log',
        service:
          'Amazon Kinesis Data Streams, provisioned, 64 shards, 7 days of retention, partition key orderId (sessionId for heartbeats), with an enhanced fan-out consumer for the updater',
        why: 'Ordered per order, replayable for a week, and decoupled from the sessions, which must keep reading. The gateways append one heartbeat record per session every 10 seconds at all hours, logged on or not, so the updater always has records and its lag is never silence. Enhanced fan-out pushes records instead of polling once a second.',
        watch:
          'IncomingRecords, IncomingBytes, WriteProvisionedThroughputExceeded, PutRecords.ThrottledRecords, PutRecords.FailedRecords and SubscribeToShardEvent.MillisBehindLatest.',
      },
      {
        part: 'Order updater',
        service:
          'AWS Lambda with a Kinesis event source mapping on the enhanced fan-out consumer: batch size 100, parallelization factor 2, retries until the records expire, reserved concurrency 150; an Amazon SQS standard queue for parked records, 14 days of retention',
        why: 'Applies records in order per order with conditional transactions and publishes pushes. It parks a record that throws twice only when it is the only failing record of its batch, writing the whole record to the queue itself, because an on-failure destination in SQS or SNS receives only the batch’s metadata (only an S3 destination also gets the invocation record).',
        watch:
          'IteratorAge, Errors, Throttles, Duration and ConcurrentExecutions; SQS ApproximateNumberOfMessagesVisible on the parked queue. Custom: OnTimeAcks, FillsApplied, FillsLate, RecordsParked.',
      },
      {
        part: 'Reconciler',
        service:
          'An Amazon ECS task on AWS Fargate started at 06:00 every calendar day by Amazon EventBridge Scheduler, reading the clearing files from Amazon S3',
        why: 'Compares the day’s executions and positions with the clearing files, appends missing executions and closing records to the log, and counts breaks. It writes nothing else.',
        watch: 'Custom: ReconcileCompleted, Breaks.',
      },
      {
        part: 'Price probes',
        service: 'Amazon ECS on AWS Fargate, a service of 3 small tasks spread over the zones',
        why: 'Each holds a real connection through the NLB, watches 5 symbols and counts, every second, whether the oldest of the partition heartbeats for its 5 symbols left the ingester less than 2 seconds ago. They are the independent measure of what users see. A probe lost with its zone is started again by ECS in another zone, so it costs minutes of its own probe-seconds and not a third of the budget for as long as the zone is away.',
        watch: 'Custom: FreshSeconds, with no dimensions.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on the ALB, IAM roles per part, AWS KMS, AWS Secrets Manager, Amazon S3 Object Lock for the nightly event exports, AWS CloudTrail',
        why: 'Only the API writes orders on users’ behalf, only the venue gateways hold venue credentials, only the updater and the API change balances, and no role may update or delete events, though a put is allowed and its not-exists condition is set in code. Tokens are short-lived and checked by the API and the gateways.',
        watch: 'WAF BlockedRequests per rule; CloudTrail events for secret reads and role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is measured by a component other than the one that fails: venue answers by the API and the updater, fills by the updater and the log’s age, prices by probes.',
        watch: 'The objectives and alarms below.',
      },
    ],
    limits: [
      'A Network Load Balancer cannot carry AWS WAF; WAF attaches to an Application Load Balancer, CloudFront or API Gateway. NLB cross-zone load balancing is off by default. An NLB has one node and one address per enabled zone and its DNS records live 60 seconds, so a connection lives and dies with the node it entered through, whichever zone its target is in. An NLB scales with traffic by itself, and a minimum capacity can be reserved in load balancer capacity units for a known spike such as the open or a mass reconnect. A TLS listener’s idle timeout is 350 seconds and cannot be changed. ActiveFlowCount_TLS and NewFlowCount_TLS are reported only when nonzero.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates; HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero; RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator.',
      'A Kinesis shard takes 1 MB or 1,000 records a second of writes; a PutRecords call takes up to 500 records. Retention is 24 hours by default and up to 365 days. A stream can have up to 20 enhanced fan-out consumers.',
      'A Lambda Kinesis event source mapping has a parallelization factor of 1 to 10 and keeps order per partition key. By default it retries a failed batch until the records expire; an on-failure destination in SQS or SNS receives only metadata about the batch, while an S3 destination also receives the invocation record. The default concurrency quota is 1,000 per Region.',
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second. A transactional write costs double, and TransactWriteItems takes up to 100 items. A new on-demand table starts at 4,000 writes and 12,000 reads a second; warm throughput can be raised ahead and never decreases.',
      'The default on-demand quota is 40,000 read and 40,000 write request units a second for a table and for each of its global secondary indexes, adjustable; there is no account-level throughput quota for on-demand tables. Pre-warming is allowed only up to the quota, so the quotas are raised first.',
      'A global secondary index is eventually consistent. Adding its key attribute costs one index write, changing it two, removing it one, and changing only attributes outside a keys-only index costs none. An index short of capacity throttles writes to its table.',
      'ElastiCache metrics are per node. Sharded pub/sub needs cluster mode enabled, where each shard owns one contiguous range of slots. Replication is asynchronous, and failover events arrive through SNS. With Multi-AZ, a lost primary’s replica is promoted, typically in a few seconds by the documentation, which gives no figure for detecting the failure.',
      'SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again, which is why a parked record is also counted by the updater.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up. A Fargate task has at most 16 vCPU.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range; with missing data treated as breaching, an alarm that needs all its periods breaching fires only once the last real good point has left that range. Delays caused by missing data are written here as a few minutes.',
      'Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
    ],
  },
  slos: [
    {
      objective: 'Order API',
      target: '99.9% of requests answered within 300 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each read as zero when absent, and TargetResponseTime for latency. With every task down the ratio is 100%, not missing; a minute with no data at all counts as failed. Admission 503s count as failures.',
    },
    {
      objective: 'Orders reach the venue',
      target:
        '99.9% of orders accepted while their session is open get a first venue answer within 2 seconds, over 28 days',
      measure:
        'LiveAccepted, counted by the API after each commit of an order that is not queued, and OnTimeAcks, counted by the updater only in the transaction that sets firstAnswerAt where none exists, when it is within 2 seconds of acceptance; late is LiveAccepted minus OnTimeAcks, both counts with no dimensions. An order never answered or answered late counts as late, because the denominator is what was accepted; an order the API cancels while still unsent is counted in OnTimeAcks by that cancel’s transaction only if it was counted in LiveAccepted (not queued) and the cancel lands within 2 seconds of acceptance, since no venue answer will come; a later unsent cancel counts as late; a 503 stores nothing and counts only against the Order API objective. Counted per window, an answer that lands in the next window balances out.',
    },
    {
      objective: 'Fills applied',
      target:
        '99.9% of executions applied to positions within 5 seconds of being appended, over 28 days',
      measure:
        'Published by the updater as FillsApplied and FillsLate, counted only by the transaction whose execution record is new, so a repeat is never counted; late means more than 5 seconds after the record’s arrival time in the log. A parked fill is counted late when it is parked. Fills not yet applied are counted when they are; until then the log’s age, which heartbeat records keep reporting, shows the delay.',
    },
    {
      objective: 'Prices current',
      target: '99.9% of probe-seconds with a heartbeat less than 2 seconds old, over 28 days',
      measure:
        'Each of the 3 probes, spread over the zones and connected through the NLB like a phone, publishes every minute FreshSeconds, the seconds in which the oldest of the partition heartbeats for its 5 symbols left the ingester less than 2 seconds earlier; a broken connection counts as not fresh. The denominator is a fixed 180 probe-seconds per minute (3 probes × 60), consistent with the 28-day budget, so a dead probe’s seconds count as stale until ECS has started it again, in another zone if its own is lost, and a minute with no data counts as all stale.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.5% in 2 of the last 3 windows or above 0.04% over a 6-hour period, a clause counting only when its window or period holds at least 20 failed requests, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 250 ms in 2 of the last 3 windows or over a 6-hour period; or HealthyHostCount Minimum below 3 for 2 consecutive 1-minute periods',
      meaning:
        'Requests fail or are slow: tasks down, DynamoDB throttling or admission refusing. Without a page, errors stay at or under 0.04%, or under 20 requests, in every 6-hour period and slow answers under 0.05% in every 6-hour period, together under the 0.1% allowed, and 250 ms is tighter than 300. The floor of 20 failed requests keeps a single 5xx in a quiet hour from paging, whatever the traffic then; with every task down in such an hour, the HealthyHostCount clause pages. With every task down RequestCount can be absent, but HTTPCode_ELB_5XX_Count is present, so the ratio reads 100% instead of going missing; a ratio missing entirely is counted as breaching. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Orders late to venue',
      metric:
        'Custom: (LiveAccepted − FILL(OnTimeAcks, 0)) / LiveAccepted above 2% in 2 of the last 3 5-minute windows, or above 0.04% over a 6-hour period; missing data (no orders) counts as not breaching',
      meaning:
        'Orders are not answered in time: a session down, a venue quiet, the updater behind or the log throttled. The fill treats a silent updater as zero answers, so the ratio reads 100% and pages. The API credits an unsent cancel only for a live order canceled within 2 seconds of acceptance, so queued orders and slow cancels cannot hide late orders. The slow clause keeps every 6-hour period under half the budget. It returns to OK once the windows are under both thresholds.',
    },
    {
      name: 'Session down',
      metric:
        'Custom, from every Order API task: SessionsDown, the sessions that should be logged on now (07:00 to 17:00 on trading days) whose lease has run out or which are not logged on, read with Maximum, at or above 1 for 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'A session has been down longer than a failover takes. The API computes it from the sessions table, so it works when the venue gateways are dead. A takeover of 10 to 15 seconds does not page. It returns to OK a few minutes after every session is up.',
    },
    {
      name: 'Unknown orders',
      metric:
        'Custom, from every Order API task: UnknownOrders, counted once a minute with COUNT queries on the due index’s unknown keys (sessionId#U#0 to #7 for each session) and read with Maximum, as for SessionsDown; above 0 for 15 consecutive 1-minute periods (ticket) or above 100 for 3 (page); missing data counts as not breaching',
      meaning:
        'Orders have been in unknown for a quarter of an hour, or many at once: a venue that does not answer. The API counts from the index, so the count does not depend on which task owns which session. It returns to OK a few minutes after the count falls to the threshold.',
    },
    {
      name: 'Updater behind',
      metric:
        'Lambda IteratorAge Maximum for the updater above 3 s for 2 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Reports wait in the log: the updater fails a batch again and again, is throttled, or DynamoDB is slow. Heartbeat records for every session arrive every 10 seconds at all hours, so silence means the updater, or every venue gateway, is not running. The auction burst lifts it for seconds and does not page. It returns to OK a few minutes after the age is under 3 s.',
    },
    {
      name: 'Fills late',
      metric:
        'Custom: FillsLate / FillsApplied above 1% in 2 of the last 3 5-minute windows, or above 0.04% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Executions reach positions more than 5 seconds after arriving. Updater behind covers a dead updater, whose counts would be missing. It returns to OK once the windows are under both thresholds.',
    },
    {
      name: 'Records parked',
      metric:
        'Custom: RecordsParked from the updater above 0 in a 1-minute period, missing data counts as not breaching; and SQS ApproximateNumberOfMessagesVisible above 0 on the parked queue, Maximum over 5 minutes',
      meaning:
        'A venue report, often a fill, was skipped as poison and a position is wrong. The first clause pages within minutes; the second keeps the alarm on until someone fixes and replays the record, because the idle queue can take up to 15 minutes to report. It returns to OK once the queue is empty and a period passes with no new parked record.',
    },
    {
      name: 'Prices stale',
      metric:
        'Custom, from the probes: (180 − FILL(FreshSeconds, 0)) / 180 per minute, summed over the minutes for longer periods, above 5% in 2 of the last 3 1-minute periods, or above 0.04% over a 6-hour period; missing data counts as breaching',
      meaning:
        'What users see is old: both ingesters, the pub/sub, the gateways or the load balancer. The probes depend on none of those to publish, so silence means the probes are gone and is treated as stale. It returns to OK once the periods it reads are under both thresholds.',
    },
    {
      name: 'Feed gaps',
      metric:
        'Custom, from the ingesters: StaleSymbols, Maximum, above 100 for 3 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'A feed channel has a gap that its snapshot has not repaired; the app shows those symbols greyed. A ticket, and a page if Prices stale fires too. Dead ingesters are caught by Prices stale. It returns to OK a few minutes after the count falls.',
    },
    {
      name: 'Gateways saturated',
      metric:
        'ECS CPUUtilization for the gateway service above 80% for 5 consecutive 1-minute periods, or custom MaxConnectionsPerTask above 22,500 for 5',
      meaning:
        'The fleet is close to its 25,000 connections or 100,000 frames a second per task: after a lost zone it runs at 89% by design, so this asks for replacement tasks to arrive. ECS publishes CPU, so it works when gateways die. It returns to OK a few minutes after both are under their thresholds.',
    },
    {
      name: 'Orders DB throttled',
      metric:
        'DynamoDB ThrottledRequests on the accounts and events tables and WriteThrottleEvents on the due index, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'Writes are throttled: a hot key, or traffic above the warmed level. At the open this is orders refused and fills late. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Reconciliation',
      metric:
        'Custom, from the reconciler: FILL(ReconcileCompleted, 0) through metric math, summed over a sliding 24-hour window, below 1, so it fires once a day has passed since the last completed run, about when a missed 06:00 run would have finished. The reconciler runs every calendar day and on a day without clearing files records a completed run with nothing to compare. And Breaks above 0',
      meaning:
        'The morning check did not run before the sessions opened, or found differences nobody has explained. Tickets for operations. It returns to OK after the next completed run with no breaks.',
    },
  ],
  evolution: {
    mvp: 'One venue with two sessions, one ingester pair, the gateways with slots per symbol, the order transaction with its idempotency record, hold and event, the conditional move to sent, the sweeper with status requests and the unknown state, the log with the updater and execution records, and the morning reconciliation. Present from day one because they are hard to add once money moves: clientOrderId, our ClOrdID per revision, the execution record, ver on the order and the append-only events. Left out at first: the drop copy (the reconciliation catches what it would), changes of price (users cancel and place again), session leases with standbys (one task per session, restarted, with sequence numbers in the sessions table), and the probes.',
    atScale: [
      'At 10x orders, 30,000 a second at the open, the accounts table needs about 640,000 write units a second and the venues ten times the sessions; DynamoDB handles it with raised quotas, the venues set the pace. The events table moves older years to its S3 exports.',
      'At 10x connections, gateways grow linearly to about 1,350 tasks; the pub/sub egress grows with the number of gateways, so a second tier appears: a few relay tasks take the stream from the cluster and feed groups of gateways.',
      'At 10x symbols, with options in scope, conflation at the source no longer makes the whole stream small enough for every gateway, and gateways subscribe per partition of what their users watch.',
      'At 100x, a second Region for prices close to users, while orders stay in the Region next to the venues.',
    ],
    firstBottleneck:
      'The venues’ agreed session rates at the open: at 47% on the busiest venue today, the next doubling of orders needs more sessions, which is a contract, not a setting. Inside the design, the first to hurt is the accounts table’s writes at the open, about 21 write units per order, 30 with the events table.',
    avoided: [
      'API Gateway WebSocket APIs for prices. Each frame would be an API call; worth it only for a small user base.',
      'Per-symbol subscriptions at the gateways. After conflation the whole stream is 24 Mbps; worth it once the symbol count makes it large.',
      'An outbox table and a relay. The order’s commit is the only step that must not be lost, and the sweeper reads the due index to send what the hand-off missed.',
      'A lock per account. The conditional arithmetic on buying power needs none.',
      'A shared rate limiter for the venues. Each session’s owner paces its own session.',
      'Event sourcing for the whole order state. The order item is the state, the events are the audit, and the log holds the venue’s messages.',
      'Retransmission of missed market data ticks. Prices need the newest value, and charts are out of scope.',
    ],
  },
};
