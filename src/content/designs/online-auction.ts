import type { Design } from '../types';

export const onlineAuction: Design = {
  slug: 'online-auction',
  title: 'Online auction',
  summary:
    'Run 20 million timed auctions where the highest valid maximum wins: every bid is one conditional transaction on the auction row and its bid record, the row keeps the proxy ladder that sets the price, the bid itself enforces the end time and the soft close, a closer settles each auction through conditional writes, the winner’s card is held under a numbered attempt key, and watchers see each new price live over server-sent events.',
  difficulty: 'Hard',
  minutes: 18,
  requirements: {
    functional: [
      'Sellers list an item with a starting price, an optional hidden reserve, a start time and an end time 1 to 10 days later.',
      'Bidders place a maximum bid with a client bid id. The system bids for them up to that maximum by the increment, so the price is the second highest maximum plus one increment, capped at the highest. Ties go to the earlier bid, and nobody sees another bidder’s maximum.',
      'Watchers see the price, the bid count and the end time change live, with a countdown computed from server time.',
      'A bid accepted in the last 2 minutes that changes the price or the leader moves the end to 2 minutes after it, up to 60 minutes past the original end.',
      'At the end the highest maximum at or above the reserve wins at the current price. The winner’s saved card is held for that price; after three declines over 24 hours the next bidder is offered the item at their own maximum, and otherwise the auction ends unsold and the seller can relist it.',
      'Bidders are told when they are outbid, win or must update their card; sellers when the auction sells or does not.',
      'A bidder can retract their bids until 12 hours before the end, and the trust team can ban a bidder, which removes their bids from every open auction.',
    ],
    nonFunctional: [
      '20 million open auctions, 3 million new a day. 10 million daily users and 3 million live viewers at the evening peak.',
      '40 million bid attempts a day, about 1,400 a second at peak. The hottest auction takes 3,000 bid attempts in its last minute and has 100,000 watchers.',
      'A bid answer (201 or 409) only after the bid and its record are committed in DynamoDB, which stores them across zones before it answers. A retry with the same client bid id gets the same answer and never bids twice.',
      'Auction API: 99.9% of requests answered within 500 ms and without a 5xx, over 28 days.',
      'Live price: 99% of accepted bids published to the live servers within 2 seconds of the commit, over 28 days.',
      'Close: 99.9% of auctions closed within 30 seconds of their effective end, over 28 days; the hold on the winner’s card answered within 5 minutes of the close for 99% of auctions with a winner.',
      'Losing one of three Availability Zones keeps bidding, live updates and closing inside their objectives.',
    ],
    outOfScope: [
      'Search, recommendations and item pages: the catalog owns item details and photos.',
      'Capturing the payment, shipping, fees, returns and disputes. This design places the hold; the order flow captures it.',
      'Delivering notifications: the notification service applies preferences and channels.',
      'Detecting fraud and shill bidding beyond the rules here: no seller bids on their own auction, a ban removes a bidder’s bids, and the bid log is there for the trust team.',
      'Account verification and saved cards: the users service says whether an account may bid and holds its payment token.',
      'Ending an auction early, Buy It Now, and more than one Region.',
    ],
  },
  entities: [
    {
      name: 'Auction',
      description:
        'auctionId (a hash of seller and the listing’s clientRequestId), sellerId, itemId, startPrice, reserve (hidden), startsAt, endsAt, originalEndsAt, maxEndsAt (originalEndsAt plus 60 minutes), state (open, settling, offered, sold or unsold), version (plus 1 on every write), price, bidCount, reserveMet (stored with each price, so a read of the public attributes alone can show it), the ladder (the five highest maximums by distinct bidder, each with bidder, maximum, clientBidId and acceptedAt, hidden), ladderDropped (set once a sixth bidder has pushed an entry off the ladder), blocked (bidders who retracted or were banned, a handful per auction at most), dueShard and dueAt (the next time the closer must look, present only while something is due), and the settlement fields: closedAt, winnerId, finalPrice, offerNo, offerTo and offerPrice (the bidder the current offer is open to, and its price), attemptNo, attemptStartedAt, attemptToken (the payment token the attempt uses), attemptAnswer and holdId.',
    },
    {
      name: 'Bid record',
      description:
        'One per answered attempt, meaning one that got a 201 or a 409, keyed by auctionId and bidderId#clientBidId: maximum, receivedAt, outcome (leading, outbid, too low, ended or not started), the version and price after it, and the API task that decided it. Accepted ones are written in the same transaction as the auction; nobody may update or delete them. Kept 2 years.',
    },
    {
      name: 'Retraction record',
      description:
        'Keyed by auctionId and r#bidderId#version: who removed the bids (the bidder or the trust team), the reason, and the price before and after. Written in the same transaction as the auction.',
    },
    {
      name: 'Settle job',
      description:
        'A queue message: auctionId, offerNo and attemptNo. It carries no amount or card: the worker reads both from the auction and the users service, and acts only if the numbers are still current.',
    },
    {
      name: 'Increment table',
      description:
        'The step between prices: 1.00 below 100.00, 5.00 from 100.00 to 999.99, 25.00 from 1,000.00 up.',
    },
  ],
  api: [
    {
      method: 'POST',
      path: '/auctions',
      description:
        'Body: itemId, startPrice, reserve, startsAt, endsAt, clientRequestId. auctionId is derived from seller and clientRequestId and the row is put only if it does not exist, so a retry answers 200 with the same auction. The row goes into the due index at its end time.',
    },
    {
      method: 'GET',
      path: '/auctions/{id}',
      description:
        'The public state: price, bid count, whether the reserve is met, endsAt, state, version and serverTime. Never a maximum. Each API task answers it from a 1-second cache, and the live stream corrects it.',
    },
    {
      method: 'POST',
      path: '/auctions/{id}/bids',
      description:
        'Body: maxAmount, clientBidId. 201 {outcome: leading or outbid, price, endsAt, version} once the bid and its record are committed; 409 {reason: too low, ended or not started, price, minimum next bid} once the refusal is recorded. A retry with the same clientBidId returns the stored answer. 503 with Retry-After 1 after 6 rounds lost to concurrent bids, with nothing stored, so the app resends the same clientBidId. Also with nothing stored: 403 for the seller’s own auction, an account that may not bid or a blocked bidder; 429 above the account’s 5 bids a second on a task; 503 from a task whose clock check failed.',
    },
    {
      method: 'POST',
      path: '/auctions/{id}/bids/mine/retract',
      description:
        'Body: reason. Retracts all of the caller’s bids on an auction more than 12 hours before its end, and blocks further bids from them there. Repeating it answers 204 again.',
    },
    {
      method: 'GET',
      path: '/me/bids',
      description:
        'The caller’s own bids, newest first and paged, from the bid log’s byBidder index: auction, maximum, outcome and receivedAt. The index is eventually consistent, so a bid can take a moment to appear.',
    },
    {
      method: 'GET',
      path: '/auctions/{id}/stream',
      description:
        'Server-sent events from the live servers: price events with the version, ended events with the result, and a heartbeat with serverTime every 15 seconds. Last-Event-ID is the last version seen.',
    },
    {
      method: 'POST',
      path: '/auctions/{id}/offers/{offerNo}/accept',
      description:
        'The next bidder accepts a second-chance offer at their own maximum within its 24 hours. Conditional on the offer number, so a repeat answers 200 and starts nothing new.',
    },
    {
      method: 'POST',
      path: '/admin/bidders/{id}/ban',
      description:
        'Trust team only. Retracts the bidder’s bids on every open auction they bid on, found through the bid log’s bidder index. Each retraction is conditional, so the call can be repeated until it reports none left.',
    },
  ],
  dataFlow: [
    'A seller lists an item; the auction row is created with its end time as dueAt in the due index.',
    'A bid reads the row, computes the new ladder and price from the bidder’s maximum, and commits the row and the bid record in one transaction conditional on the version it read, on the auction being open and on the end time not having passed.',
    'The auctions table’s stream carries every committed change to two consumers: a publisher that sends the public fields to the auction’s pub/sub channel, and a notifier that hands outbid and result notices to the notification service.',
    'Live servers subscribed to the channel push the new price to their viewers over server-sent events, at most twice a second per connection.',
    'At the end, a closer sweeping the due index closes the auction with a conditional write and sends a settle job; the settle worker holds the winner’s card under a key of auction, offer and attempt.',
    'A decline waits for the next attempt; after three, the next bidder gets an offer, and otherwise the auction ends unsold.',
  ],
  highLevel: {
    label: 'Run a timed auction from listing to a held payment',
    intro:
      'Follow an auction from listing to a held payment. The design grows a piece at a time: a proxy bid on one row, two bids racing, a record of every attempt, polling that overloads a hot auction until the price is pushed, the soft close, a closer that settles once, a hold under a numbered key, the hottest auction’s last minute, and a lost zone. The numbers above the diagram are evening-peak figures: live viewers, requests a second to the Auction API, the p95 of a bid and the share of bids that fail. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Bids and live prices', bottom: 'Closing and payment' },
    nodes: [
      { id: 'seller', title: 'Seller', detail: 'Lists an item', column: 0, row: 'top' },
      { id: 'bidder', title: 'Bidders', detail: 'Bid, open the page', column: 0, row: 'middle' },
      {
        id: 'payments',
        title: 'Payment provider',
        detail: 'Holds by key',
        column: 0,
        row: 'bottom',
        appearsAt: 8,
      },
      { id: 'api', title: 'Auction API', detail: 'Decides each bid', column: 1, row: 'middle' },
      {
        id: 'settle',
        title: 'Settle worker',
        detail: 'Numbered attempts',
        column: 1,
        row: 'bottom',
        appearsAt: 8,
      },
      {
        id: 'bids',
        title: 'Bid log',
        detail: 'Every answered attempt',
        column: 2,
        row: 'top',
        appearsAt: 3,
      },
      {
        id: 'auction',
        title: 'Auctions table',
        detail: 'Row, ladder, version',
        column: 2,
        row: 'middle',
      },
      {
        id: 'closer',
        title: 'Closer',
        detail: 'Sweeps the due index',
        column: 2,
        row: 'bottom',
        appearsAt: 7,
      },
      {
        id: 'stream',
        title: 'Stream consumers',
        detail: 'Publisher, notifier',
        column: 3,
        row: 'middle',
        appearsAt: 5,
      },
      {
        id: 'pubsub',
        title: 'Pub/sub',
        detail: 'Channel per auction',
        column: 4,
        row: 'top',
        appearsAt: 5,
      },
      {
        id: 'live',
        title: 'Live servers',
        detail: 'SSE, 2 a second',
        column: 4,
        row: 'middle',
        appearsAt: 5,
      },
      {
        id: 'notify',
        title: 'Notifications',
        detail: 'Outbid, won, sold',
        column: 4,
        row: 'bottom',
        appearsAt: 5,
      },
      {
        id: 'watchers',
        title: 'Watchers',
        detail: 'See the price',
        column: 5,
        row: 'middle',
        appearsAt: 5,
      },
    ],
    edges: [
      ['seller', 'api', 'list'],
      ['bidder', 'api', 'bid'],
      ['api', 'auction', 'cond'],
      ['api', 'bids', 'log'],
      ['auction', 'stream'],
      ['stream', 'pubsub', 'pub'],
      ['pubsub', 'live', 'sub'],
      ['live', 'watchers', 'SSE'],
      ['stream', 'notify'],
      ['closer', 'auction', 'close'],
      ['closer', 'settle', 'job'],
      ['settle', 'payments', 'hold'],
      ['settle', 'auction', 'set'],
    ],
    stages: [
      {
        title: 'List an auction',
        narration:
          'A seller lists a vintage camera: starting price 50.00, a hidden reserve of 150.00, ending at 20:00:00 three days from now. The Auction API derives auctionId from the seller and the request’s clientRequestId and puts the row only if it does not exist, so a retry gets the same auction. The row is the single owner of everything that decides the auction: its state, its version, its price, the ladder of the highest maximums, its end time, and dueAt, which places it in a due index sharded 16 ways for the closer.',
        tradeoff:
          'Deriving the price from all bids on every request needs no extra fields, but gets slower as bids pile up and turns every bid into a read of many items. Keeping the deciding state on one row makes every bid a read and a write of one small item, at the cost of every bid on a hot auction competing for that item, which the later stages size.',
        nodes: ['seller', 'api', 'auction'],
        travel: [
          ['seller', 'api', 'list'],
          ['api', 'auction', 'cond'],
        ],
        short: 'List',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Open auctions', value: '20M' },
            { label: 'New a day', value: '3M' },
          ],
        },
        load: { api: 52, auction: 30 },
      },
      {
        title: 'Bid a maximum, pay the second price',
        narration:
          'The camera is at 180.00: Ben leads with a hidden maximum of 240.00 and Eve’s 175.00 is second. Ana bids a maximum of 300.00 with clientBidId c-7f3. The API reads the row with a strongly consistent read, checks that 300.00 is at least the minimum next bid, 180.00 plus the 5.00 increment, and computes the new ladder: Ana 300.00, Ben 240.00, Eve 175.00. The price is the second maximum plus one increment, capped at the first: min(300.00, 245.00) = 245.00. It writes the row only if the version is still the one read, the auction is open and its end time is after the task’s clock. A maximum equal to the leader’s would not take the lead: the earlier bid wins the tie, and the price rises to that maximum.',
        tradeoff:
          'Making each bidder press again for every step would turn the last minutes into a race of reflexes and multiply the writes. A maximum lets the system bid for them, and the winner pays one increment above the runner-up’s maximum rather than their own; the cost is a hidden value per bidder to keep secret, which no client sees except the bidder, in their own answer.',
        nodes: ['bidder', 'api', 'auction'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
        ],
        short: 'Proxy bid',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Bid attempts', value: '1,400/s' },
            { label: 'Accepted', value: '840/s' },
          ],
        },
        load: { api: 52, auction: 30 },
      },
      {
        title: 'Two bids race for one row',
        narration:
          'Cleo bids 260.00 and Dan 320.00 at the same moment; both read version 18. Dan’s write lands first: Dan 320.00 leads, Ana 300.00 is second, the price is 305.00, version 19. Cleo’s write finds version 19 and is refused. The API reads the row again and decides afresh: the minimum next bid is now 310.00, so Cleo’s 260.00 is too low, and she gets a 409 with the current price. A bid that is still valid after a lost round is written again, up to 6 rounds with 5 to 20 ms of jitter, about 240 ms at worst; after 6 the API answers 503 and the app resends the same clientBidId.',
        tradeoff:
          'Reading, comparing and writing without a condition lets the lower of two racing bids overwrite the higher. A lock held across the round trips would make every bid on a hot auction wait in line. The condition on the version lets DynamoDB order the writes, and only the bid that lost the race pays, with a read and a new decision; the price is a retry on the hottest auctions, sized in a later stage.',
        nodes: ['bidder', 'api', 'auction'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
        ],
        short: 'Race',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Rounds at most', value: '6' }],
        },
        load: { api: 52, auction: 30 },
        traffic: [{ edge: ['bidder', 'api'], kind: 'heavy' }],
      },
      {
        title: 'Record every answered attempt',
        narration:
          'Ana’s bid record, keyed by auction and Ana#c-7f3, is put in the same transaction as the row, only if it does not exist yet. When her phone retries after a timeout, the put fails on that condition, the API reads the record and returns the stored 201: the retry never bids twice. A refusal is recorded too before it is answered: too low with a plain put that never touches the hot row, because only a retraction can lower the minimum again; ended or not started together with a check that the version is still the one read.',
        tradeoff:
          'Recording only winning bids is smaller, and leaves nothing to settle a dispute or find a shill pattern with. A record per answered attempt costs about 2,240 write units a second at peak and 9 TB over two years, and in exchange the record and the decision can never disagree, because they commit together, and the client bid id doubles as the idempotency key with no separate table.',
        nodes: ['api', 'auction', 'bids'],
        travel: [
          ['api', 'auction', 'cond'],
          ['api', 'bids', 'log'],
        ],
        short: 'Bid log',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Bid log writes', value: '2,240 WCU/s' }],
        },
        load: { api: 52, auction: 30, bids: 22 },
      },
      {
        title: 'Viewers poll a hot auction',
        narration:
          'Up to now a page loads the price once. To show it moving, the first version has every open auction page ask the API again once a second. 3 million viewers make 3 million requests a second, and the hottest auction’s 100,000 viewers make 100,000 reads a second of one item, far beyond the 3,000 read units a second one partition serves. Its reads throttle, and the bids on it, which read the same row first, slow down and fail.',
        tradeoff:
          'Caching the price for a second in the API takes the reads off the row, but still costs a request per viewer per second and shows a price up to a second behind in the final moments. Almost every poll returns the same price, so it is cheaper to send the price only when it changes.',
        nodes: ['bidder', 'api', 'auction'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
        ],
        short: 'Polling',
        metrics: {
          users: '3M',
          requestsPerSecond: '3M',
          p95Latency: '1.8 s',
          errorRate: '4%',
          alerts: ['p95Latency', 'errorRate'],
          custom: [{ label: 'Hot row reads', value: '100K/s', alert: true }],
        },
        load: { api: 100, auction: 100, bids: 22 },
        traffic: [
          { edge: ['bidder', 'api'], kind: 'heavy' },
          { edge: ['api', 'auction'], kind: 'failed' },
        ],
      },
      {
        title: 'Push each new price live',
        narration:
          'The auctions table’s stream carries every committed change to two consumers. The publisher sends the public fields (price, bid count, reserve met, endsAt, state, version, acceptedAt) to the auction’s channel on a sharded pub/sub cluster, never a maximum. Live servers subscribe to the channels their viewers watch and push over server-sent events, conflated to the newest price at most every 500 ms per connection, with a heartbeat carrying serverTime every 15 seconds. The notifier hands an outbid notice to the notification service when the leader changes. A page load reads the auction once from the API’s 1-second cache, and the stream corrects it.',
        tradeoff:
          'Pushing over long-lived connections costs a fleet of 210 tasks holding them, and makes a missed push possible; versions make it harmless, because every message carries the whole public state: a server that sees a gap applies the newer version, a server that resubscribes or a browser that reconnects starts again from the current row, and a server rereads a watched auction whose result has not reached it, at a random moment 5 to 15 seconds after its end passes. The publisher skips a publish the pub/sub refuses instead of retrying it, so a pub/sub outage cannot hold back notifications, which have their own consumer of the stream.',
        nodes: ['auction', 'stream', 'pubsub', 'live', 'watchers', 'notify'],
        travel: [
          ['auction', 'stream'],
          ['stream', 'pubsub', 'pub'],
          ['pubsub', 'live', 'sub'],
          ['live', 'watchers', 'SSE'],
          ['stream', 'notify'],
        ],
        short: 'Live push',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Live tasks', value: '210' },
            { label: 'Commit to publish', value: '<1 s' },
          ],
        },
        load: { api: 52, auction: 30, bids: 22, live: 57 },
      },
      {
        title: 'A bid in the last seconds',
        narration:
          'At 19:59:10 Ben bids a maximum of 400.00. He takes the lead from Dan’s 320.00 and the price becomes 325.00. The bid lands in the last 2 minutes, so the same conditional write moves endsAt to 20:01:10 and dueAt with it, never past maxEndsAt, 21:00:00. Watchers see the new end time with the price. A raise of the leader’s own maximum changes the price, and so moves the end, only when the cap at the old maximum or the reserve was binding; a refused bid moves nothing. A bid the API decides at 20:01:10.4 fails the end-time condition and is recorded as ended.',
        tradeoff:
          'A hard close rewards scripts that bid in the last second and leaves no time to answer. A soft close turns the end into a contest of prices, at the cost of an end time that can move by up to an hour; the cap keeps the closer’s work and the seller’s wait bounded.',
        nodes: ['bidder', 'api', 'auction', 'stream', 'pubsub', 'live', 'watchers'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
          ['auction', 'stream'],
          ['stream', 'pubsub', 'pub'],
          ['pubsub', 'live', 'sub'],
          ['live', 'watchers', 'SSE'],
        ],
        short: 'Soft close',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Extension', value: '2 min' },
            { label: 'Hard stop', value: 'end + 60 min' },
          ],
        },
        load: { api: 52, auction: 30, bids: 22, live: 57 },
      },
      {
        title: 'Close at the end, once',
        narration:
          'Two closer tasks sweep the due index every 2 seconds, each across all 16 shards at once, one from the oldest entry of each shard and one from the newest, for entries due at least 1 second ago. At 20:01:12 one finds the camera, reads the row, and closes it with one write conditional on the version read and on state open: settling, winner Ben at 325.00, offer 1, attempt 1, dueAt in 2 minutes. If both tasks try, one write wins and the other finds the state moved. The closer then queues a settle job (next stage); if it dies first, dueAt brings the auction back to it in 2 minutes.',
        tradeoff:
          'A timer per auction would need moving on every extension, a second write to keep in step with the row. Letting the bid enforce the end means a late closer cannot let in a bid decided after the end; it only delays the result. Sweeping a sparse index costs about 16 queries a second and a close about 1 to 3 seconds after the end, in exchange for one mechanism that also drives every later deadline.',
        nodes: ['closer', 'auction', 'stream', 'notify'],
        travel: [
          ['closer', 'auction', 'close'],
          ['auction', 'stream'],
          ['stream', 'notify'],
        ],
        short: 'Close',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Closes at peak', value: '105/s' },
            { label: 'End to close', value: '1-3 s' },
          ],
        },
        load: { api: 52, auction: 30, live: 57 },
      },
      {
        title: 'Hold the winner’s card once',
        narration:
          'The settle worker reads the auction, finds offer 1 and attempt 1 still current, and asks the payment provider to hold 325.00 on Ben’s saved card under the key a42:o1:a1, with a 5-second limit. The hold is approved; one write moves the auction to sold, only if offer 1 and attempt 1 are still current with no answer recorded. A timeout or a crash brings the job back under the same key, and the provider answers with the first result instead of holding twice. A decline is recorded instead, and the next attempt waits for its own time.',
        tradeoff:
          'Charging at close would take money before the seller has shipped, and holding at every bid would put thousands of holds on cards that do not win. One hold at the close, captured later by the order flow, costs a 24-hour path for declines. The attempt number moves forward only after the current attempt’s answer is recorded, so there is never a second live attempt to race the first.',
        nodes: ['closer', 'settle', 'payments', 'auction'],
        travel: [
          ['closer', 'settle', 'job'],
          ['settle', 'payments', 'hold'],
          ['settle', 'auction', 'set'],
        ],
        short: 'Hold',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Holds in flight', value: '≤100' },
            { label: 'Close to answer', value: '~1 s' },
          ],
        },
        load: { api: 52, auction: 30 },
      },
      {
        title: 'The hottest auction’s last minute',
        narration:
          'A signed guitar takes 3,000 bid attempts in its last minute, 50 a second, and 100,000 people watch it. About 40% are still valid when decided, 20 writes a second to one row. A round takes about 20 ms from read to commit, so about one round in three loses to another bid (1 − e^−0.4 ≈ 33%), and about 1 valid bid in 800 loses 6 rounds and is resent by the app. A lost round still consumes its write units, so about 30 transactions a second take about 60 write units on the row and about 90 on its bid records, the too-low refusals’ plain puts included, far under one partition’s 1,000. Each of the 210 live servers holds about 476 of its viewers and sends them at most 2 frames a second.',
        tradeoff:
          'A queue per auction would serialize these bids without conflicts, and turn every bid into an asynchronous wait for a result. Optimistic writes on one row keep a direct answer and cost a retry for a third of the rounds here; the design point is stated, and above it a sequencer per hot auction is the next step.',
        nodes: ['bidder', 'api', 'auction', 'bids', 'live', 'watchers'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
          ['api', 'bids', 'log'],
          ['live', 'watchers', 'SSE'],
        ],
        short: 'Hot auction',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Hot bids', value: '50/s' },
            { label: 'Lost rounds', value: '~33%' },
            { label: 'Hot bid p95', value: '90 ms' },
          ],
        },
        load: { api: 52, auction: 30, bids: 22, live: 57 },
        traffic: [
          { edge: ['bidder', 'api'], kind: 'heavy' },
          { edge: ['live', 'watchers'], kind: 'heavy' },
        ],
      },
      {
        title: 'A zone goes down',
        narration:
          'An Availability Zone is lost at the evening peak. 8 of 24 API tasks go, and 16 carry the 12,500 requests a second at 78%. 70 of 210 live servers go; their million viewers reconnect over a minute with random delays to the 140 left, which run at 86%, and the new subscriptions, with the rereads for the pub/sub shard that fails over, lift the auctions table’s reads to about 34,500 units a second, 86% of its warmed 40,000. If a closer task was in the zone, the other still closes the worst burst inside 30 seconds. Pub/sub shards whose primary was in the zone fail over to their replica. DynamoDB, the stream consumers and the queues are regional and go on.',
        tradeoff:
          '24 API tasks where 13 would do and 210 live servers where 120 would do are the price of losing a zone at peak without missing an objective, and the same margin covers deploys. The cost of a zone is a million reconnects, which is why reconnects are spread over a minute and the table is warmed for them.',
        nodes: ['bidder', 'api', 'auction', 'closer', 'pubsub', 'live', 'watchers'],
        travel: [
          ['bidder', 'api', 'bid'],
          ['api', 'auction', 'cond'],
          ['pubsub', 'live', 'sub'],
          ['live', 'watchers', 'SSE'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '3M',
          requestsPerSecond: '12.5K',
          p95Latency: '70 ms',
          errorRate: '0.01%',
          healthy: '16 / 24',
          alerts: ['healthy'],
          custom: [{ label: 'Live servers', value: '140 / 210', alert: true }],
        },
        load: { api: 78, auction: 86, live: 86, closer: 10 },
      },
    ],
  },
  flows: [
    {
      id: 'list',
      title: 'A seller creates an auction with a start, an end and a reserve',
      kind: 'sync',
      summary:
        'Sam lists a vintage camera starting at 50.00 with a hidden reserve of 150.00, ending in three days at 20:00:00. A retry of the same request finds the auction it already made.',
      runsOn:
        'Application Load Balancer with AWS WAF → Auction API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'Seller app', service: 'Phone or browser' },
        { id: 'api', label: 'Auction API', service: 'ALB + ECS Fargate' },
        { id: 'users', label: 'Users service', service: 'Internal API' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB + due index' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label:
            'POST /auctions {item i9, startPrice 50.00, reserve 150.00, startsAt now, endsAt +3 d 20:00:00, clientRequestId r-51}',
          note: 'The end must be 1 to 10 days after the start. clientRequestId is made once per press of the button and sent again on a retry.',
        },
        {
          from: 'api',
          to: 'users',
          label: 'may s5 sell?',
          note: 'Account status, cached for 60 seconds in each API task.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'PutItem a42 = hash(s5, r-51): open, version 1, price 50.00, endsAt 20:00:00, maxEndsAt 21:00:00, dueShard 7, dueAt 20:00:00 IF attribute_not_exists',
          note: 'The due index is a sparse global secondary index on dueShard and dueAt, keys only. dueShard is a hash of the auctionId modulo 16, so no single index key holds more than a sixteenth of the due writes.',
        },
        {
          from: 'api',
          to: 'app',
          label: '201 {auctionId a42, endsAt, serverTime}',
          note: 'A retry fails the not-exists condition, reads a42, finds the same request and answers 200 with the same auction. The reserve is never in a public answer; viewers see only whether it is met.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'bid',
      title: 'A bidder places a maximum bid, and a retry never bids twice',
      kind: 'sync',
      summary:
        'Ana bids a maximum of 300.00 on a42 at 180.00 with clientBidId c-7f3. She leads at 245.00. Her phone times out and resends, and gets the stored answer.',
      runsOn: 'ALB with AWS WAF → Auction API on ECS Fargate → Amazon DynamoDB transaction',
      participants: [
        { id: 'app', label: 'Ana’s app', service: 'Phone' },
        { id: 'api', label: 'Auction API', service: 'ALB + ECS Fargate' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB' },
        { id: 'bids', label: 'Bid log', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /auctions/a42/bids {maxAmount 300.00, clientBidId c-7f3}',
          note: 'The app makes c-7f3 at the tap and keeps it for every resend of this bid. The users service, whose answer each API task caches for 60 seconds, says Ana may bid; she is not the seller and not in the auction’s blocked set.',
        },
        {
          from: 'api',
          to: 'auctions',
          label: 'GetItem a42 ConsistentRead',
          note: 'Version 17, open, endsAt 20:00:00, price 180.00, ladder Ben 240.00, Eve 175.00. The task’s clock reads 19:41:05 and its last clock check was synchronized within 50 ms.',
        },
        {
          from: 'api',
          to: 'api',
          label:
            'minimum 185.00; ladder Ana 300, Ben 240, Eve 175; price min(300, 240 + 5) = 245.00',
          note: 'A pure function of the ladder, the start price, the reserve and the increment table. The reserve, 150.00, is already met; had Ana been the only bidder with 300.00, the price would have been raised to the reserve.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'TransactWriteItems: Put bid (a42, Ana#c-7f3) leading, v18 IF not exists; Update a42 price 245.00, ladder, bidCount + 1, version 18 IF version = 17 AND state = open AND endsAt > 19:41:05.120',
          note: 'Both items or neither, at twice the write cost. More than 2 minutes remain, so endsAt does not move. The time in the condition is read just before this attempt is sent, and the SDK’s own retries are off for this call, so a resend is a new round with a new time. The transaction is durable across zones before DynamoDB answers.',
        },
        {
          from: 'api',
          to: 'app',
          label: '201 {leading, price 245.00, your max 300.00, version 18}',
          note: 'The API counts BidsAccepted once for this commit. The answer is lost on the way: the phone sees a timeout.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST again {maxAmount 300.00, clientBidId c-7f3}',
          note: 'The API decides it afresh: same read, same computation, now against version 18.',
        },
        {
          from: 'api',
          to: 'bids',
          label: 'the transaction is cancelled: Ana#c-7f3 exists; GetItem it',
          note: 'The condition on the bid record fails, so the auction update is cancelled with it and nothing moves. Even without the record, the same maximum from the same bidder could not change the ladder again.',
        },
        {
          from: 'api',
          to: 'app',
          label: '201 {leading, price 245.00, version 18}, the stored answer',
          note: 'Had a newer bid outbid her since, the stored answer would still be returned, with the current price beside it.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'race',
      title: 'Two bids race for the same auction and one conditional write decides',
      kind: 'sync',
      summary:
        'Cleo bids 260.00 and Dan 320.00 on version 18 at the same moment. Dan’s transaction commits; Cleo’s is cancelled, re-decided against version 19, and refused as too low.',
      runsOn: 'Auction API on ECS Fargate → Amazon DynamoDB transactions',
      participants: [
        { id: 'cleo', label: 'Cleo’s app', service: 'Phone' },
        { id: 'dan', label: 'Dan’s app', service: 'Browser' },
        { id: 'api', label: 'Auction API', service: 'ECS Fargate, two tasks' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB' },
        { id: 'bids', label: 'Bid log', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'dan',
          to: 'api',
          label: 'bid max 320.00, clientBidId d-11',
          note: 'Task 1 reads version 18: Ana 300.00 leads at 245.00.',
        },
        {
          from: 'cleo',
          to: 'api',
          label: 'bid max 260.00, clientBidId k-40',
          note: 'Task 2 reads the same version 18 and computes that 260.00 would be second behind Ana, price 265.00.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'task 1: Update a42 ladder Dan 320, Ana 300; price 305.00, version 19 IF version = 18',
          note: 'Committed with Dan’s bid record. min(320, 300 + 5) = 305.00.',
        },
        {
          from: 'api',
          to: 'auctions',
          label: 'task 2: Update a42 … IF version = 18 → cancelled',
          note: 'ConditionalCheckFailed, or TransactionConflict if it arrived while task 1’s transaction was in progress; the API treats both as a lost round. Nothing of Cleo’s was written.',
        },
        {
          from: 'api',
          to: 'auctions',
          label: 'task 2: GetItem a42 ConsistentRead → version 19',
          note: 'After 5 to 20 ms of jitter. The minimum next bid is now 305.00 + 5.00 = 310.00.',
        },
        {
          from: 'api',
          to: 'bids',
          label: 'PutItem (a42, Cleo#k-40) too low, saw v19 IF not exists',
          note: 'No condition on the auction, so a refusal never competes with bids for the row: the minimum only rises, except by a retraction. Had 260.00 still been valid, the API would have written again, up to 6 rounds, then answered 503 with nothing stored.',
        },
        {
          from: 'api',
          to: 'cleo',
          label: '409 {too low, price 305.00, minimum 310.00}',
          note: 'Cleo can bid again with a new clientBidId. The 409 is final for k-40: a resend returns it from the record.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'live',
      title: 'Watchers see the new price live',
      kind: 'async',
      summary:
        'Version 19 commits. The stream hands it to the publisher, which sends the public fields to a42’s channel; every live server with a42 viewers pushes the new price to them within its next 500 ms flush.',
      runsOn:
        'DynamoDB Streams → AWS Lambda publisher → ElastiCache for Valkey sharded pub/sub → live servers on ECS Fargate → ALB → browsers',
      participants: [
        { id: 'stream', label: 'Change stream', service: 'DynamoDB Streams' },
        { id: 'pub', label: 'Publisher', service: 'AWS Lambda' },
        { id: 'cache', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'live', label: 'Live server', service: 'ECS Fargate' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB' },
        { id: 'browser', label: 'Watcher', service: 'Browser, SSE' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'pub',
          label: 'MODIFY a42 v18 → v19, new and old images',
          note: 'In order per item and kept 24 hours. The commit is in the stream whatever happens to the API task next, so there is no publish step to lose.',
          style: 'async',
        },
        {
          from: 'pub',
          to: 'cache',
          label:
            'SPUBLISH a:{a42} {v19, price 305.00, bids 9, reserve met, endsAt 20:00:00, acceptedAt}',
          note: 'Only public fields: the ladder never leaves the backend. If the pub/sub refuses or times out, the publisher counts PublishSkipped and moves on; the live servers recover at the next version, at a resubscribe, or after the auction’s end passes, when they reread a watched auction whose result has not arrived.',
        },
        {
          from: 'cache',
          to: 'live',
          label: 'message on a:{a42}',
          note: 'Each live server subscribed with SSUBSCRIBE when its first viewer of a42 arrived, then read the row once, so it holds the newest state in memory. It keeps only versions above the one it holds, and a gap (held 17, got 19) needs no read: every message is the whole public state, so the newest one is enough.',
          style: 'async',
        },
        {
          from: 'live',
          to: 'auctions',
          label:
            'after a resubscribe, or 5 to 15 s after endsAt with no result yet: GetItem a42 ConsistentRead, public attributes only',
          note: 'Only on a resubscribe, a new auction on this server, or when a watched auction’s endsAt has passed and no version that closes it has arrived. The server then reads at a random moment 5 to 15 seconds after the end, by when the closer has normally written the result, so a skipped last publish, an unsold close included, is repaired then. If the row still says open and nothing has arrived since, it reads once more 30 to 40 seconds after the end; a read that finds a later endsAt adopts it and waits for that end instead. Normally the result arrives first and nothing is read, and the random moment spreads the reads of auctions that end together. A gap alone reads nothing, so a refused publish on the hottest auction cannot turn into 210 servers rereading one row. A message lost to a pub/sub failover is repaired by the resubscribe or by the next version.',
        },
        {
          from: 'live',
          to: 'browser',
          label: 'id: 19, event: price {305.00, endsAt, serverTime}',
          note: 'At the next 500 ms flush, newest state only, so a connection gets at most 2 frames a second for an auction however fast it bids. A heartbeat with serverTime goes every 15 seconds; the page computes its countdown from serverTime, not the device clock.',
          style: 'reply',
        },
        {
          from: 'browser',
          to: 'live',
          label: 'reconnect with Last-Event-ID: 19',
          note: 'After a network change or a server shutting down, with a random delay of up to a minute. Any live server answers from its memory or one read of the row; nothing is replayed, because only the newest price matters.',
        },
      ],
    },
    {
      id: 'snipe',
      title: 'A last-second bid moves the end, and a bid after it is refused',
      kind: 'sync',
      summary:
        'Ben bids a maximum of 400.00 at 19:59:10, in the last 2 minutes. He leads at 325.00 and the same write moves the end to 20:01:10. A bid decided at 20:01:10.4 is refused as ended.',
      runsOn: 'Auction API on ECS Fargate → Amazon DynamoDB → stream → live servers',
      participants: [
        { id: 'ben', label: 'Ben’s app', service: 'Phone' },
        { id: 'api', label: 'Auction API', service: 'ALB + ECS Fargate' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB + due index' },
        { id: 'bids', label: 'Bid log', service: 'DynamoDB' },
        { id: 'live', label: 'Live servers', service: 'ECS Fargate' },
        { id: 'eve', label: 'Eve’s app', service: 'Browser' },
      ],
      steps: [
        {
          from: 'ben',
          to: 'api',
          label: 'bid max 400.00, clientBidId b-81, at 19:59:10',
          note: 'The row is at version 19: Dan 320.00, Ana 300.00, price 305.00, endsAt 20:00:00.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'Update a42 ladder Ben 400, Dan 320; price 325.00; endsAt = dueAt = 20:01:10; version 20 IF version = 19 AND state = open AND endsAt > 19:59:10.200',
          note: 'With Ben’s bid record in the same transaction. The new end is the bid’s time plus 2 minutes, never later than maxEndsAt, 21:00:00, and never earlier than the current end. Moving dueAt changes the index key: two index writes.',
        },
        {
          from: 'api',
          to: 'ben',
          label: '201 {leading, price 325.00, endsAt 20:01:10}',
          note: 'Watchers get the new end with the price through the stream and the live servers.',
          style: 'reply',
        },
        {
          from: 'live',
          to: 'eve',
          label: 'event: price {325.00, endsAt 20:01:10, serverTime}',
          note: 'Eve’s countdown restarts from the server’s clock.',
          style: 'async',
        },
        {
          from: 'eve',
          to: 'api',
          label: 'bid max 340.00, clientBidId e-9, decided at 20:01:10.4',
          note: 'The row still says open: the closer sweeps only for entries due at least a second ago.',
        },
        {
          from: 'api',
          to: 'bids',
          label:
            'TransactWriteItems: Put (a42, Eve#e-9) ended IF not exists; ConditionCheck a42 version = 20',
          note: 'The check makes the refusal a decision about the row as read: had a bid extended the end in the meantime, the check would fail and the API would decide again. 409 {ended}.',
        },
      ],
    },
    {
      id: 'close',
      title: 'The auction closes at its end and the winner’s card is held once',
      kind: 'scheduled',
      summary:
        'At 20:01:12 a closer task finds a42 due, closes it for Ben at 325.00 and sends a settle job. The settle worker holds 325.00 on Ben’s card under the key a42:o1:a1 and marks the auction sold.',
      runsOn:
        'Closer on ECS Fargate → DynamoDB due index → Amazon DynamoDB → Amazon SQS → AWS Lambda settle worker → payment provider',
      participants: [
        { id: 'closer', label: 'Closer', service: 'ECS Fargate, 2 tasks' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB + due index' },
        { id: 'queue', label: 'Settle queue', service: 'Amazon SQS' },
        { id: 'worker', label: 'Settle worker', service: 'AWS Lambda' },
        { id: 'users', label: 'Users service', service: 'Internal API' },
        { id: 'psp', label: 'Payment provider', service: 'External API' },
      ],
      steps: [
        {
          from: 'closer',
          to: 'auctions',
          label: 'Query due index shard 7: dueAt ≤ 20:01:11, Limit 500',
          note: 'Every 2 seconds each task queries all 16 shards at once and closes from all of them in parallel, so each index key takes a sixteenth of a task’s writes; a task that gets a full page queries that shard again as soon as the page is done. Task A reads each shard oldest first and task B newest first, so in a burst they mostly pick different entries. The index is eventually consistent, so the closer always rereads the row.',
        },
        {
          from: 'closer',
          to: 'auctions',
          label:
            'GetItem a42 ConsistentRead; Update state = settling, winner Ben, finalPrice 325.00, closedAt, offerNo 1, attemptNo 1, dueAt = +2 min, version 21 IF version = 20 AND state = open',
          note: 'Ben’s 400.00 is above the reserve, so there is a winner; otherwise the write would set unsold and remove dueAt. If the other task closes it first, this one fails the condition and moves on. The closer counts Closes and ClosesWithWinner here, and ClosesLate if closedAt is more than 30 seconds after endsAt.',
        },
        {
          from: 'closer',
          to: 'queue',
          label: 'SendMessage {a42, offer 1, attempt 1}',
          note: 'If the closer dies before this, dueAt brings a42 back in 2 minutes and the job is sent then. In a burst the jobs go 10 to a call with SendMessageBatch.',
        },
        {
          from: 'queue',
          to: 'worker',
          label: 'job {a42, o1, a1}',
          note: 'The worker reads a42: settling, offer 1, attempt 1, no answer yet, so the job is current. It sets the job’s visibility to 30 seconds before calling anyone, doubling on each later receive, so a crash or a timeout returns it on that schedule.',
        },
        {
          from: 'worker',
          to: 'users',
          label: 'payment token for Ben',
          note: 'The provider’s token for Ben’s saved card; the design never sees a card number. The worker records it on the row as attemptToken, version 22, only if the attempt has none, and every retry of the attempt reuses it, so the same key always carries the same request. If the users service has no token for Ben, the worker records that as a declined answer for the attempt.',
        },
        {
          from: 'worker',
          to: 'psp',
          label: 'authorize 325.00, token, idempotencyKey a42:o1:a1, 5 s limit',
          note: 'At most 100 calls in flight across workers. A repeat with the same key returns the first result, so a retry after a timeout never holds twice.',
        },
        {
          from: 'psp',
          to: 'worker',
          label: 'approved, hold h-88',
          note: 'A hold, not a charge: the order flow captures it when the seller ships.',
          style: 'reply',
        },
        {
          from: 'worker',
          to: 'auctions',
          label:
            'Update a42 state = sold, holdId h-88, REMOVE dueAt, version 23 IF state = settling AND offerNo = 1 AND attemptNo = 1 AND attemptAnswer is absent',
          note: 'The worker counts FirstAnswersOnTime only when this write succeeds within 5 minutes of closedAt, so a repeat is not counted twice. A repeated job finds sold with holdId h-88 and its own key and stops. Then it deletes the job.',
        },
      ],
    },
    {
      id: 'decline',
      title: 'The winner’s card is declined and the item goes to the next bidder',
      kind: 'queue',
      summary:
        'Ben’s card is declined at the close, at 12 hours and at 24 hours. The closer offers the camera to Dan, the next maximum, at his 320.00; Dan accepts and his hold is approved.',
      runsOn:
        'AWS Lambda settle worker → payment provider → Amazon DynamoDB → closer on ECS Fargate → Auction API → Amazon SQS',
      participants: [
        { id: 'worker', label: 'Settle worker', service: 'AWS Lambda' },
        { id: 'psp', label: 'Payment provider', service: 'External API' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB' },
        { id: 'closer', label: 'Closer', service: 'ECS Fargate' },
        { id: 'api', label: 'Auction API', service: 'ECS Fargate' },
        { id: 'dan', label: 'Dan’s app', service: 'Phone' },
      ],
      steps: [
        {
          from: 'psp',
          to: 'worker',
          label: 'a42:o1:a1 declined',
          note: 'A decline is a definite answer. A timeout or a 5xx is not: the job returns and asks again under the same key.',
          style: 'reply',
        },
        {
          from: 'worker',
          to: 'auctions',
          label:
            'Update attemptAnswer = declined, dueAt = closedAt + 12 h IF offerNo = 1 AND attemptNo = 1 AND attemptAnswer is absent',
          note: 'The notifier sees the change in the stream and tells Ben to update his card. Attempt 2 is due 12 hours after the close and attempt 3 at 24 hours.',
        },
        {
          from: 'closer',
          to: 'auctions',
          label:
            'at dueAt: Update attemptNo = 2, attemptStartedAt, REMOVE attemptAnswer, attemptToken, dueAt = +2 min IF version = :read AND attemptAnswer = declined',
          note: 'The attempt number moves only past a recorded answer, so attempt 1 can no longer be in flight. Then the closer sends the job {a42, o1, a2}, with its own key. Attempts 2 and 3 are declined the same way; the decline of attempt 3 sets dueAt to the time of that answer, so the next sweep decides the offer.',
        },
        {
          from: 'closer',
          to: 'auctions',
          label:
            'after the third decline: Update state = offered, offerNo 2, offerTo Dan, offerPrice 320.00, REMOVE attemptAnswer, attemptToken, dueAt = +24 h IF version = :read',
          note: 'Dan is the second entry of the ladder and his 320.00 is above the reserve. Had there been no second bidder, or one below the reserve, or a blocked one, the auction would end unsold and the seller would be told and could relist it as a new auction.',
        },
        {
          from: 'dan',
          to: 'api',
          label: 'POST /auctions/a42/offers/2/accept',
          note: 'The offer is at Dan’s own maximum, which he agreed to pay; the notifier told him about it.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'Update state = settling, attemptNo 1, attemptStartedAt, REMOVE attemptAnswer, dueAt = +2 min IF state = offered AND offerNo = 2 AND offerTo = Dan AND dueAt > now',
          note: 'Then the API sends {a42, o2, a1}; if that send is lost, dueAt brings it back to the closer in 2 minutes. A repeated accept finds settling for offer 2 and answers 200.',
        },
        {
          from: 'worker',
          to: 'psp',
          label: 'authorize 320.00 for Dan, key a42:o2:a1',
          note: 'Approved, and the auction becomes sold to Dan with the same conditional write as for a winner. A next bidder gets one attempt: a decline, or an offer left 24 hours without an answer, ends the auction unsold.',
        },
      ],
    },
    {
      id: 'ban',
      title: 'A bidder retracts, or is banned and their bids are removed',
      kind: 'sync',
      summary:
        'The trust team bans Ben as a shill for the seller. On auction a77 his 240.00 is removed from the ladder in one conditional write, the price falls from 245.00 to 180.00, and a retraction record says why.',
      runsOn: 'Trust tool → Auction API on ECS Fargate → Amazon DynamoDB bid log index → auctions',
      participants: [
        { id: 'tool', label: 'Trust tool', service: 'Internal web app' },
        { id: 'api', label: 'Auction API', service: 'ECS Fargate' },
        { id: 'index', label: 'Bid log', service: 'DynamoDB, byBidder index' },
        { id: 'auctions', label: 'Auctions', service: 'DynamoDB' },
        { id: 'stream', label: 'Stream consumers', service: 'AWS Lambda' },
      ],
      steps: [
        {
          from: 'tool',
          to: 'api',
          label: 'POST /admin/bidders/ben/ban {reason: shill for s5}',
          note: 'The users service has already revoked Ben’s right to bid, so new bids from him are refused at the API once its 60-second cache of his status expires; the blocked set on each auction below refuses them there at once.',
        },
        {
          from: 'api',
          to: 'index',
          label: 'Query byBidder ben, receivedAt in the last 10 days and 60 minutes',
          note: 'An auction runs at most 10 days plus its extension, so this finds every open auction he bid on. Here: a77 and two others. An auction already closed is left alone: a win being settled or an offer open to him stays for the trust team to handle.',
        },
        {
          from: 'api',
          to: 'auctions',
          label: 'GetItem a77 ConsistentRead: v18, ladder Ana 300, Ben 240, Eve 175',
          note: 'The ladder holds the five highest maximums by distinct bidder, so removing a bidder needs no read of the bid log. Only if fewer than two entries remained and the row’s ladderDropped flag said an entry had once been pushed off would the API rebuild the ladder from the log.',
        },
        {
          from: 'api',
          to: 'auctions',
          label:
            'TransactWriteItems: Update a77 ladder Ana 300, Eve 175; price 180.00; ADD blocked ben; version 19 IF version = 18; Put retraction (a77, r#ben#19)',
          note: 'min(300, 175 + 5) = 180.00. The one case where the price falls, and it is recorded with the price before and after. A lost round is decided again like a bid, up to 6 rounds; the call then answers 503 and the tool repeats it. A ban in the last 2 minutes that changes the price or the leader also moves the end, as a bid would.',
        },
        {
          from: 'auctions',
          to: 'stream',
          label: 'MODIFY a77 v19',
          note: 'Watchers see 180.00; the notifier tells Ana nothing new, she still leads.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'tool',
          label: '200 {retracted on 3 auctions, 0 left}',
          note: 'Repeating the call finds Ben in each blocked set and changes nothing. A bidder’s own retraction runs the same write, refused within 12 hours of the end.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'notify',
      title: 'An outbid bidder is told, at least once under one key',
      kind: 'queue',
      summary:
        'Version 18 makes Ana the leader over Ben. The notifier reads the change from the stream and puts an outbid notice for Ben on the notification service’s intake queue under the key a42#18#outbid.',
      runsOn:
        'DynamoDB Streams → AWS Lambda notifier → notification service intake queue (Amazon SQS) → notification service',
      participants: [
        { id: 'stream', label: 'Change stream', service: 'DynamoDB Streams' },
        { id: 'notifier', label: 'Notifier', service: 'AWS Lambda' },
        { id: 'intake', label: 'Intake queue', service: 'Amazon SQS, theirs' },
        { id: 'parked', label: 'Parked records', service: 'Amazon SQS' },
        { id: 'ns', label: 'Notification service', service: 'Internal' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'notifier',
          label: 'MODIFY a42 v17 → v18, leader Ben → Ana',
          note: 'The notifier is the second reader of each stream shard, beside the publisher, with its own position, so a slow notification path never delays live prices.',
          style: 'async',
        },
        {
          from: 'notifier',
          to: 'intake',
          label: 'SendMessageBatch {Ben, outbid on a42 at 245.00, key a42#18#outbid}',
          note: 'Leader changes, closes, declines, offers, sales and unsold endings each make a notice. A failed send fails the record and the stream retries it from there.',
        },
        {
          from: 'notifier',
          to: 'parked',
          label: 'a record that throws twice: park and go on',
          note: 'Only for an error in handling the record itself, never for a refused or timed-out send, which is retried until it succeeds; and only when it is the only failing record of its batch: two or more failures fail the batch, so a bad deploy shows up as iterator age rather than quiet skips. A parked notice is handed over when the record is replayed.',
        },
        {
          from: 'intake',
          to: 'ns',
          label: 'received at least once',
          note: 'The notification service keeps keys 30 days, so a record the notifier sends again after a retry has no second effect. Preferences and channels are its decisions.',
          style: 'async',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do concurrent bids stay consistent?',
      options: [
        {
          name: 'Read, compare, then write',
          pros: 'Easy to write.',
          cons: 'Two bids can both pass the comparison, and the lower one can overwrite the higher.',
        },
        {
          name: 'Lock the auction row',
          pros: 'Correct and easy to reason about.',
          cons: 'The lock is held across round trips to the application, so bids on a hot auction wait in line, and a lock that expires under a slow holder lets two in anyway.',
        },
        {
          name: 'One transaction conditional on the version read',
          pros: 'DynamoDB orders the writes on the row; the losing bid is read again and decided afresh, and its record commits with it or not at all.',
          cons: 'On a hot auction a share of rounds lose and are retried, and a transaction costs twice the write units.',
        },
        {
          name: 'A queue of bids per auction',
          pros: 'One consumer per auction applies bids strictly in order, with no lost rounds.',
          cons: 'Bids become asynchronous, so the bidder waits for a result instead of a direct answer, and a queue per auction is a component to run.',
        },
      ],
      choice:
        'The auction row is the single owner of the price: every write to it, from a bid, a retraction, the closer or the settle worker, adds 1 to its version, and every write is conditional on what it read: the version and state for bids, retractions and the closer, the offer and attempt numbers for the settle worker. A bid is one TransactWriteItems of the bid record (if it does not exist) and the row (if the version is unchanged, the state is open and the end is after the task’s clock). A cancelled transaction, for a failed condition or a conflict with another transaction in progress, is a lost round: the API rereads and decides again, up to 6 rounds with 5 to 20 ms of jitter, then answers 503 with nothing stored. The queue per auction is the step for an auction above the stated design point.',
    },
    {
      question: 'How is the price set from proxy bids, and who sees what?',
      options: [
        {
          name: 'Every bid is the price (first price, no proxy)',
          pros: 'Nothing hidden and nothing computed.',
          cons: 'Bidders must come back for every step, the end becomes a race of clicks, and writes multiply.',
        },
        {
          name: 'A proxy agent per bidder that bids step by step',
          pros: 'Mirrors what a person would do.',
          cons: 'One accepted bid sets off a chain of automatic bids, each a write and an event, and the result depends on their order.',
        },
        {
          name: 'A ladder of maximums on the row, price derived in one step',
          pros: 'One write per bid however far the price jumps, and the result is the same in any order of arrival.',
          cons: 'The maximums must stay secret, and the price can jump by more than one increment at once.',
        },
      ],
      choice:
        'The ladder: the five highest maximums by distinct bidder, on the row. The price is a pure function: with one bidder the start price; with two or more, the second maximum plus its increment, capped at the first; then, if the first maximum reaches the reserve, at least the reserve. A new maximum must be at least the price plus its increment (the start price for the first bid). A bidder raising their own maximum changes the ladder, and the price only when the cap at their old maximum or the reserve was binding. Maximums are never published: the stream publisher sends only public fields, an answer shows a bidder only their own maximum, and viewers see whether the reserve is met, not its value. Five entries let a retraction or a ban recompute the price from the row alone.',
    },
    {
      question: 'How do increments and ties work?',
      options: [
        {
          name: 'A fixed increment for every price',
          pros: 'Simple to explain.',
          cons: 'One unit is meaningless on a 5,000.00 item and too large on a 2.00 one.',
        },
        {
          name: 'A percentage of the current price',
          pros: 'Scales with the item.',
          cons: 'Odd amounts on screen, and a minimum next bid that bidders cannot predict.',
        },
        {
          name: 'A small table of bands, ties to the earlier bid',
          pros: 'Round, predictable steps, and a rule for ties that needs no clock comparison across tasks.',
          cons: 'A table to keep, and a bid at a band edge steps by the band it starts in.',
        },
      ],
      choice:
        'Bands: 1.00 below 100.00, 5.00 from 100.00 to 999.99, 25.00 from 1,000.00 up, chosen by the amount the step starts from: the second maximum when setting the price, the current price when setting the minimum next bid. A maximum equal to the leader’s does not take the lead: the earlier maximum keeps it, and the price rises to that shared maximum. Earlier means earlier in the row’s version order, the order DynamoDB committed them in, not the time each client pressed; two bids decided in the same millisecond are ordered by which write commits first.',
    },
    {
      question: 'How do we end an auction fairly, and settle it once?',
      options: [
        {
          name: 'A periodic job that closes expired auctions, the only guard on the end',
          pros: 'Simple.',
          cons: 'Bids can slip in between the end time and the next run.',
        },
        {
          name: 'A one-time schedule per auction in EventBridge Scheduler',
          pros: 'Fires near the end with no polling.',
          cons: 'Every extension must move the schedule, a second write that can fail after the bid commits, and the precision is 60 seconds.',
        },
        {
          name: 'The end checked by every bid, plus a closer sweeping a due index',
          pros: 'No bid decided after the end is accepted whatever the closer does, and moving the end is part of the bid’s own write.',
          cons: 'A sparse index to keep, and closes land 1 to 3 seconds after the end.',
        },
      ],
      choice:
        'Every bid checks the end in its own condition, and the closer only decides when the result is announced. dueAt, in a sparse index sharded 16 ways, is the next time anything must happen to the auction: its end, a 2-minute check after a close or an accept, the next payment attempt, or an offer running out. Two closer tasks query all 16 shards every 2 seconds and close across them in parallel, one reading each shard oldest first and the other newest first, for entries due at least 1 second ago, reread each row and act with a write conditional on the version and the state read, so of two tasks only one acts; one task closes the worst burst of 20,000 auctions in about 20 seconds. The close also counts Closes and ClosesLate, once, in the task whose write succeeded.',
    },
    {
      question: 'What are the anti-sniping rules?',
      options: [
        {
          name: 'Hard close',
          pros: 'A known end time for everyone.',
          cons: 'Scripts that bid in the last second win against people, and nobody can answer them.',
        },
        {
          name: 'Extend on any bid near the end, without a limit',
          pros: 'Always time to answer.',
          cons: 'An auction can run for hours, and any bid, even a refused one or a leader raising their own maximum, keeps it open.',
        },
        {
          name: 'Extend only on a bid that moves the price or the lead, with a hard stop',
          pros: 'Time to answer a real bid, and an end that cannot drift past a known limit.',
          cons: 'The end is less predictable for sellers and viewers.',
        },
      ],
      choice:
        'A bid accepted in the last 2 minutes that changes the price or the leader sets endsAt to its acceptedAt plus 2 minutes, never past maxEndsAt (the original end plus 60 minutes) and never earlier than the current end. A refused bid, or a leader raise that leaves the price unchanged, moves nothing; a ban that changes the price or the leader in the last 2 minutes moves the end the same way (retractions are refused within 12 hours of the end). The new end and dueAt are in the same conditional write as the bid, and the stream carries the new end to viewers with the price.',
    },
    {
      question: 'Whose clock decides whether a bid came in time?',
      options: [
        {
          name: 'The bidder’s device',
          pros: 'Matches what the bidder saw.',
          cons: 'Any client can claim any time.',
        },
        {
          name: 'The database’s clock',
          pros: 'One clock for every writer.',
          cons: 'DynamoDB condition expressions have no current-time function, so the writer supplies the time anyway.',
        },
        {
          name: 'The API task’s synchronized clock, with a checked error bound',
          pros: 'One source the design controls, measured against UTC by the platform.',
          cons: 'Tasks differ by up to their error bound, so a bid within that bound of the end can go either way.',
        },
      ],
      choice:
        'The API task’s clock. Every 10 seconds each task reads ClockErrorBound and ClockSynchronizationStatus from the ECS task metadata endpoint, which Fargate measures with Amazon Time Sync Service; while the status is not synchronized or the bound is above 50 ms, the task refuses to decide bids with 503 and fails its health check, so the load balancer stops sending it work. The closer uses the same rule and adds a margin: it closes only entries due at least 1 second ago, so a fast closer clock cannot cut off a bid the end allowed. Viewers’ countdowns use the serverTime in every answer and heartbeat, never the device clock.',
    },
    {
      question: 'What is the bid log for, and how is it kept honest?',
      options: [
        {
          name: 'Only the winning bid on the auction',
          pros: 'Nothing extra to store.',
          cons: 'Disputes, refunds of a mistaken bid and shill patterns cannot be checked.',
        },
        {
          name: 'A log written after the decision, from the stream',
          pros: 'Keeps the bid path to one item.',
          cons: 'Accepted bids only: a refusal changes nothing in the row, so it never reaches the stream, and the client bid id would need a table of its own.',
        },
        {
          name: 'A record per answered attempt, in the decision’s transaction',
          pros: 'The record and the decision cannot disagree, and the record’s key is the idempotency key.',
          cons: 'About 2,240 write units a second at peak and 9 TB over two years.',
        },
      ],
      choice:
        'A record per answered attempt, keyed by auction and bidder#clientBidId: accepted bids in the auction’s transaction, too-low refusals with a plain conditional put before the answer, which keeps refusals off the hot row, ended and not-started refusals with a check of the version read. A 503 after 6 lost rounds stores nothing, because nothing was decided; the resend is recorded. A byBidder index serves a bidder’s own list and bans. No role may update or delete a record, and retractions are records of their own, so the log only grows; records are kept 2 years and then removed by TTL.',
    },
    {
      question: 'How is the winner charged, or held, once?',
      options: [
        {
          name: 'Charge the card at the close',
          pros: 'The seller is paid at once.',
          cons: 'Money moves before the item ships, and a refund path is needed for every failed sale.',
        },
        {
          name: 'Hold every bidder’s maximum as they bid',
          pros: 'The winner’s money is certain.',
          cons: 'Thousands of holds on cards that will not win, each to release, and a slow provider on the bid path.',
        },
        {
          name: 'One hold on the winner at the close, under a numbered key',
          pros: 'One provider call per sale off the bid path, and a key per attempt that the provider deduplicates.',
          cons: 'A declined card needs a deadline path, and an item can take a day or two to go to the next bidder.',
        },
      ],
      choice:
        'One authorization at the close, captured later by the order flow. Each attempt has the key auction:offer:attempt, such as a42:o1:a1, and the attempt number moves forward only after the provider’s answer for the current one is recorded, so two attempts are never in flight. A timeout or a 5xx is not an answer: the job comes back under the same key, 30 seconds doubling to 8 minutes, 6 receives over about 23 minutes, then a dead-letter queue, and the closer resends it every 15 minutes while dueAt says the attempt is unanswered. After 24 hours without an answer it counts the attempt as unknown, pages, and resends it every 6 hours until the provider answers. The winner gets 3 attempts, at the close, 12 hours and 24 hours after it; then the next bidder in the ladder at or above the reserve gets 24 hours to accept at their own maximum and one attempt; otherwise the auction ends unsold and the seller can relist it.',
    },
    {
      question: 'How does one auction take thousands of bids a minute?',
      options: [
        {
          name: 'Nothing special: one row, optimistic writes',
          pros: 'No new component; each bid gets a direct answer.',
          cons: 'Lost rounds rise with the rate of valid bids, and the row is one partition’s worth of throughput at most.',
        },
        {
          name: 'Shard the auction into several rows',
          pros: 'More write throughput.',
          cons: 'The highest bid is a property of the whole auction; shards would need a merge that is itself a single point.',
        },
        {
          name: 'A sequencer per hot auction',
          pros: 'Bids applied one at a time in memory, no lost rounds.',
          cons: 'Ownership, failover and fencing for each hot auction, and an asynchronous answer.',
        },
      ],
      choice:
        'One row, sized. The design point is the hottest auction’s last minute: 3,000 attempts, 50 a second, about 20 a second still valid when decided. With about 20 ms from read to commit, a round loses with probability 1 − e^−(20 × 0.02) ≈ 33%, so about 1 valid bid in 800 loses all 6 rounds and is resent by the app; lost rounds still consume write units, so the row takes about 60 write units a second and the auction’s bid records about 90, against a partition’s 1,000. Refusals are puts on other items and never touch the row. Reads are kept off the row: viewers get pushes, and page loads come from a 1-second cache in each of the 24 API tasks, at most 24 reads a second per auction. Above about 50 valid bids a second on one auction, lost rounds approach two in three, and the sequencer becomes worth its cost.',
    },
    {
      question: 'How do watchers see updates?',
      options: [
        {
          name: 'Polling every second',
          pros: 'Simple and cacheable.',
          cons: 'A request per viewer per second, nearly all returning the same price, and a second behind at the end.',
        },
        {
          name: 'API Gateway WebSocket APIs',
          pros: 'Managed connections, nothing to run.',
          cons: 'Each push is an API call per connection, so the hottest auction alone would be 200,000 calls a second after conflation; new connections are limited to 500 a second per account by default and connections end after 2 hours.',
        },
        {
          name: 'Server-sent events from a live fleet fed by sharded pub/sub',
          pros: 'One-way pushes over plain HTTP through a load balancer, with fan-out done in memory on each server.',
          cons: 'A fleet of 210 tasks and a pub/sub cluster to run, and a reconnect storm to size when a zone is lost.',
        },
      ],
      choice:
        'Server-sent events: bids go up as normal requests with a direct answer, and prices come down a one-way stream. Each live server subscribes with SSUBSCRIBE to a:{auctionId} for the auctions its viewers watch, reads the row once after subscribing, keeps the newest version, applies a newer one across a gap without a read, because each message is the whole public state, rereads a watched auction whose result has not arrived at a random moment 5 to 15 seconds after its end, and flushes each connection at most every 500 ms with the newest state only. A connection that cannot drain is closed and reconnects; nothing is replayed, because only the newest price matters.',
    },
    {
      question: 'How far does the design go against shill bidding and abuse?',
      options: [
        {
          name: 'Nothing beyond verified accounts',
          pros: 'No rules to maintain.',
          cons: 'A seller can bid up their own item, and a removed bidder’s maximum keeps shaping the price.',
        },
        {
          name: 'A scoring model on the bid path',
          pros: 'Catches patterns as they happen.',
          cons: 'A dependency and a latency on every bid, with false positives refusing real bidders; out of scope here.',
        },
        {
          name: 'Hard rules on the bid path, bans and retractions as recorded writes',
          pros: 'Cheap checks on the bid path, and every removal is in the log with its reason.',
          cons: 'Detection is the trust team’s work, on the bid log, after the fact.',
        },
      ],
      choice:
        'Rules: a seller cannot bid on their own auction, an account must be allowed to bid by the users service, and a bidder in the auction’s blocked set is refused, all checked by the API; the seller and the blocked set are also covered by the version the write is conditional on. A bidder may retract until 12 hours before the end; a ban retracts on every open auction through the byBidder index. A retraction is one write conditional on the version read: the bidder leaves the ladder and joins the blocked set, the price is recomputed and may fall, and a retraction record holds the price before and after. AWS WAF rate-based rules cap requests per address and per value of the Authorization header over a 1-minute window, the shortest it has, before the account is known; after authentication each API task keeps a token bucket per account, 5 bids a second, and answers 429 above it. The buckets are per task, so the cap is approximate: it stops a runaway client, and a ban deals with a determined one.',
    },
  ],
  wrapUp:
    'Make the auction row the single owner of the price: a ladder of the highest maximums, a version, and an end time that every bid checks in its own condition, with the soft close in the same write. Commit each bid and its record in one transaction keyed by the client bid id, and decide again on a lost round. Let the table’s stream feed live prices over sharded pub/sub and server-sent events, and notifications through a second consumer. Close and settle through one due index swept by two closers, and hold the winner’s card under a key of auction, offer and attempt that moves forward only after an answer.',
  guarantees: {
    provides: [
      {
        property: 'Bid durability',
        promise:
          'A 201 or a 409 is answered only after the bid record, and for an accepted bid the auction row with it, is committed in DynamoDB, which stores it across zones before answering. A retry with the same clientBidId returns the stored answer and changes nothing.',
      },
      {
        property: 'Single owner of the price',
        promise:
          'Every write to an auction adds 1 to its version, and every write is conditional on the version and state, or the offer and attempt numbers, it read, so writes to one auction apply in one order. A bid only adds a maximum to the ladder, so the price only moves forward; the one exception is a retraction or a ban, which is recorded with the price before and after.',
      },
      {
        property: 'Winner',
        promise:
          'At the close the highest maximum on the row wins, the earlier one on a tie, if it reaches the reserve, at the price the ladder gives. A race does not drop a valid bid: a lost round is decided again against the newer row, up to 6 rounds, then answered 503 with nothing stored, so the app resends it, except a 503 in the last second before the end, whose resend is refused as ended.',
      },
      {
        property: 'End time',
        promise:
          'No bid is accepted when the clock of the task deciding it is at or past the end, judged against the row as read; a bid that moves the price or the lead in the last 2 minutes moves the end to 2 minutes after it, never past the original end plus 60 minutes. A task refuses to decide bids while its last clock check, made every 10 seconds, shows it unsynchronized or more than 50 ms off. The time in the condition is read just before each write attempt, and the SDK’s own retries are off for the bid transaction, so a throttled or timed-out attempt is a lost round like any other, decided again with a new time.',
      },
      {
        property: 'Close and settlement',
        promise:
          'An auction is closed by one conditional write, whichever closer task makes it. Settle jobs are delivered at least once, made harmless by the offer and attempt numbers they carry and by the provider’s key per attempt. The attempt number moves forward only after the current attempt’s answer is recorded, so at most one hold is approved per auction.',
      },
      {
        property: 'Audit',
        promise:
          'Every attempt that got a 201 or a 409 has a bid record, and every retraction a retraction record, written before or with the decision. Records are never updated or deleted for 2 years.',
      },
      {
        property: 'Live prices',
        promise:
          'Every committed change reaches the publisher in order per auction, at least once; viewers see versions only moving forward, at most twice a second; a reconnect or a resubscribe starts again from the current row, and so does the end of a watched auction whose result has not arrived. 99% of accepted bids are published within 2 seconds, and someone is paged before that budget is spent.',
      },
      {
        property: 'Notifications',
        promise:
          'Every committed change that calls for a notice is handed to the notification service at least once, made harmless by the key auction, version and kind, which that service keeps 30 days, as long as its intake queue accepts sends again within the 24 hours the stream keeps a record. A refused or timed-out send is retried, never parked; a record parked because its own handling throws pages, and its notice is handed over when the record is replayed.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, and its stream holds every committed write to an item once, in order, for 24 hours.',
      'Fargate reports a truthful ClockErrorBound, and Amazon Time Sync Service keeps synchronized tasks well inside 50 ms.',
      'The payment provider answers a repeated idempotency key with the first result, or with an in-progress error that the worker treats as no answer, for at least 30 days; an uncaptured hold lapses on its own after 7 days. A provider that keeps keys for less needs one more step, not drawn here: before asking again, the worker looks the authorization up by the attempt key, sent as its reference.',
      'The notification service has no second effect for a repeated key within 30 days.',
      'The users service says correctly whether an account may bid or sell and holds its payment token.',
      'Closer tasks run in at least one zone; two may run at once, and the conditions make that harmless.',
    ],
    doesNotGuarantee: [
      'A too-low refusal decided in the same few milliseconds as a retraction that lowered the minimum. The refusal is recorded against the price the bidder saw, and the bidder can bid again.',
      'Fairness finer than the clock bound plus the time a write is in flight: a bid decided within about 50 ms of the true end may be accepted by one task and refused by another, and a write that stalls between the task reading its clock and DynamoDB applying it can still commit after the end while the row is open, normally 1 to 3 seconds and longer while both closers are down.',
      'A valid bid answered 503 in the last second before the end, the hard stop included: its resend can arrive after the end and is refused as ended.',
      'Click order. Two bids in the same instant are ordered by which commit lands first, not by when each bidder pressed.',
      'A direct answer for every bid on an auction above the design point. About 1 valid bid in 800 on the hottest auction loses 6 rounds and is resent; above about 50 valid bids a second on one auction, 503s grow until a sequencer is added.',
      'Delivery to each browser. The live objective is measured at the publisher; a viewer behind a slow network gets fewer, newer frames, or is closed and reconnects.',
      'A price that never falls: a retraction or a ban can lower it, and the change is recorded.',
      'A ban reaching bids placed in the 60 seconds while API tasks still cache the bidder’s old status: those bids stay until the ban call is repeated. Nor anything about a ban after the close: a win being settled or an offer open to the banned bidder is left to the trust team, outside this flow.',
      'A hold within 5 minutes while the provider is down. Attempts wait under the same key, the winner keeps the item, and after 24 hours an unanswered attempt pages and is retried every 6 hours.',
      'That a hold is captured. Capture, shipping and refunds belong to the order flow.',
      'A second-chance price equal to what the next bidder would have paid without the winner: the offer is their own maximum, which they may decline.',
      'Delivery of notifications to the user. The notification service may suppress, delay or fail them after we hand them over.',
      'A pushed result for a close that comes after the live servers’ second read, 30 to 40 seconds after the end, and whose publish is skipped: those viewers see the result when they reload or reconnect.',
      'Reads inside the warmed level when the worst burst and a lost zone fall in the same minute: the table would throttle, bids would answer 503 after their rounds, and Auctions DB throttled would page.',
      'Pushes while a pub/sub shard fails over. Its channels deliver nothing for that time, and viewers catch up from the row or the next version.',
    ],
  },
  failures: [
    {
      scenario: 'An API task commits a bid and dies before answering.',
      impact:
        'The bidder sees a timeout. The bid stands, and the stream publishes its price as usual.',
      detection: 'ECS task stops and ALB HTTPCode_ELB_5XX_Count; nothing else for one task.',
      recovery:
        'The app resends the same clientBidId; any task finds the bid record and returns the stored answer. ECS starts a replacement, which holds no state.',
    },
    {
      scenario:
        'The hottest auction draws more valid bids than its design point in its last minute.',
      impact:
        'More rounds lose; at 50 valid bids a second about two in three do, and more bids reach 6 lost rounds and a 503. No valid bid is lost and none is applied twice, except a 503 in the last second before the end, whose resend is refused as ended: each 503 stored nothing and the resend keeps its clientBidId.',
      detection:
        'Custom LostRounds and Busy503 per auction in the logs; API errors if the share of 503s grows.',
      recovery:
        'None needed for one burst. An auction that keeps exceeding the point is the signal for the per-auction sequencer in the evolution.',
    },
    {
      scenario: 'An API task’s clock loses synchronization.',
      impact:
        'The task refuses to decide bids and answers 503 within 10 seconds of its next metadata read; the load balancer takes it out after its health checks fail. Other tasks carry its share.',
      detection: 'Clock drift from MaxClockErrorBoundMs; HealthyHostCount on the API target group.',
      recovery:
        'ECS replaces the task if it stays unhealthy. No bid is decided while the task’s last clock check shows it unsynchronized or more than 50 ms off.',
    },
    {
      scenario: 'Both closer tasks stop, for example after a bad deploy.',
      impact:
        'Bids decided after each end are still refused, so only a write already in flight at the end could get in, but results, holds and offers wait. Auctions are due and not closed.',
      detection:
        'Closes late, through OldestDueSeconds, which both tasks publish every sweep and whose silence counts as breaching.',
      recovery:
        'Roll back. The first sweeps close everything due across all 16 shards, one task from the oldest entries and the other from the newest; 20,000 overdue auctions take about 10 seconds with two tasks. The late closes count against the close objective.',
    },
    {
      scenario: 'A closer dies between the close and sending the settle job.',
      impact: 'The auction is settling with no job; nobody is charged twice or left out.',
      detection: 'None needed: the close set dueAt 2 minutes ahead.',
      recovery:
        'At dueAt a closer finds attempt 1 unanswered, resends the job under the same numbers and moves dueAt 15 minutes ahead with a write conditional on the version read.',
    },
    {
      scenario: 'The payment provider is down for an hour.',
      impact:
        'Holds wait; auctions stay settling with their attempts unanswered and keep their winners. Bidding, live prices and closes are unaffected.',
      detection: 'Provider failing within minutes; Holds late as the 5-minute window passes.',
      recovery:
        'Jobs return under the same keys, 30 seconds doubling to 8 minutes for about 23 minutes, then wait in the dead-letter queue while the closer resends every 15 minutes; at most 100 calls are in flight, so the backlog cannot flood the provider when it returns. An hour at peak leaves about 190,000 attempts waiting (52/s × 3,600 s): the closer’s resends reach about 210 a second, a fifth of one task’s rate, a resent job that finds its attempt answered stops without calling the provider, and the backlog drains at about 200 jobs a second against 52 arriving, in about 20 minutes. Attempt times stay counted from the close, so an attempt answered more than 12 hours late is followed by the next one at once.',
    },
    {
      scenario: 'A settle worker gets an approval and dies before recording it.',
      impact: 'The card is held and the auction still says settling for a few minutes.',
      detection: 'Lambda Errors; nothing user-facing beyond the delay.',
      recovery:
        'The job returns after its visibility, calls again with the same key, gets the same approval and hold id from the provider, and records sold. No second hold exists.',
    },
    {
      scenario: 'The publisher is deployed with a bug and fails every batch.',
      impact:
        'Prices stop reaching viewers; bids, closes and notifications go on, because the notifier reads the stream on its own.',
      detection:
        'Stream consumers behind from the publisher’s IteratorAge within minutes; Live prices late as it drains.',
      recovery:
        'Roll back; the publisher drains the stream in order, and live servers keep only versions above the ones they hold, so the drain changes nothing on screen except to catch up.',
    },
    {
      scenario: 'A pub/sub shard fails over.',
      impact:
        'Its channels deliver nothing until the replica is promoted; messages in flight are lost. Live servers lose their subscriptions on that shard.',
      detection: 'ElastiCache failover event through SNS; PublishSkipped rises from the publisher.',
      recovery:
        'Live servers resubscribe and reread their auctions on that shard, about a third of 2.1 million subscriptions, spread over 2 minutes and the soonest ending first, about 6,000 strongly consistent reads a second. Nothing is stored in the pub/sub, so nothing needs repair.',
    },
    {
      scenario: 'A live server dies at the evening peak.',
      impact: 'About 14,300 viewers lose their stream until they reconnect.',
      detection: 'ALB HealthyHostCount on the live target group; ECS task stops.',
      recovery:
        'Browsers reconnect after a random delay of up to a minute to other servers, which answer from memory or one read per auction. ECS replaces the task.',
    },
    {
      scenario: 'The notification service’s intake queue refuses sends.',
      impact:
        'Notices wait in the stream; the notifier retries the failing record and the shard behind it. Live prices are not affected.',
      detection: 'Stream consumers behind from the notifier’s IteratorAge.',
      recovery:
        'When sends succeed again the notifier drains in order; repeats are harmless under the key auction, version and kind. Records stay in the stream 24 hours, and the alarm pages within minutes.',
    },
    {
      scenario:
        'The auctions table throttles, from traffic above the warmed level or a hot index key.',
      impact:
        'Bids answer 503 after their rounds, closes wait, and a throttled due index throttles writes to the table.',
      detection:
        'Auctions DB throttled from ThrottledRequests and WriteThrottleEvents, filled with 0.',
      recovery:
        'Raise the warm throughput of the table or index; nothing is lost, because a bid that was not committed was not answered with 201 or 409.',
    },
    {
      scenario: 'An Availability Zone is lost at the evening peak.',
      impact:
        '8 of 24 API tasks, 70 of 210 live servers and possibly one closer task go. 16 API tasks run at 78% and 140 live servers at 86%; a million viewers reconnect over a minute.',
      detection:
        'ECS RunningTaskCount, HealthyHostCount on both target groups, ElastiCache failover events.',
      recovery:
        'ECS launches replacements in the healthy zones. The reconnects add about 16,700 reads a second for a minute and the failed-over shard’s rereads about 5,800 for 2 minutes, about 34,500 in all against 40,000 warmed. DynamoDB, Lambda and SQS are regional.',
    },
  ],
  capacity: {
    assumptions: [
      '3 million auctions listed a day, running 1 to 10 days, 7 on average.',
      '10 million daily users; 3 million live viewers at the evening peak, each connection lasting about 10 minutes.',
      '40 million bid attempts a day, 60% valid when decided; 300 million page views a day; the peak hour carries 3 times the average.',
      'Half of auctions end with a winner at or above the reserve. The worst burst is 20,000 auctions ending in the same second, half of them with a winner.',
      'The hottest auction: 3,000 bid attempts in its last minute, 40% still valid when decided, and 100,000 watchers.',
      'Planning figures, to confirm with a load test: an auction row up to 1 KB (a row above 1 KB would double every write figure on the table) and a bid record about 300 bytes; 1,000 requests a second per API task of 2 vCPU; 25,000 connections and 50,000 frames a second per live server of 2 vCPU; about 20 ms from read to commit for a bid; about 1,000 closes a second per closer task of 2 vCPU, each a read and a write, with settle jobs sent 10 to a call; 300 ms per provider call.',
      'About 600 requests a second at peak for listings, a bidder’s own bids, offers and retractions.',
      'About 3% of valid bids land in the last 2 minutes and move the end.',
      'A live server watches about 10,000 distinct auctions, and a changed auction has viewers on about 10 live servers on average; the hottest is on all 210.',
      'Auction rows are kept 2 years after they end, like bid records, and then removed by TTL.',
    ],
    estimates: [
      {
        label: 'Open auctions',
        value: 'about 20 million',
        math: '3M a day × 7 days ≈ 21M.',
      },
      {
        label: 'Bid attempts',
        value: 'about 1,400 a second at peak, 840 valid',
        math: '40M ÷ 86,400 ≈ 463/s; × 3 ≈ 1,400/s; 60% ≈ 840/s valid, 560/s refused.',
      },
      {
        label: 'Auction API',
        value: '12,500 a second at peak; 24 tasks at 52%, 16 at 78% after a zone',
        math: 'Page views 300M ÷ 86,400 ≈ 3,470/s × 3 ≈ 10,400/s, rounded up to 10,500, plus 1,400 bids and 600 others = 12,500/s. ÷ 1,000 per task = 13 tasks; 12,500 ÷ 24,000 ≈ 52%; ÷ 16,000 ≈ 78%.',
      },
      {
        label: 'Auctions table writes',
        value: 'about 2,000 a second, 20% of 10,000 warmed',
        math: 'Valid bids 840 × 2 (transaction) = 1,680; listings 35/s × 3 = 105; closes 105; settlement writes about 100. The worst burst adds about 2,000 closes a second for 10 seconds and about 400 settlement writes a second (200 jobs × 2) for the minute after: about 4,400 at most, 44%.',
      },
      {
        label: 'Due index writes',
        value: 'about 400 a second at peak; about 3,600 in the worst burst, 230 per shard key',
        math: 'Setting or removing dueAt is 1 index write, moving it 2, and a write that leaves dueAt alone costs none, because the index holds keys only. Listings 105; closes 105 × 1.5 (half move it for the settle check, half remove it) ≈ 160; settlement about 52 answers a second × 1 (the sold write removes it; the token write does not touch it), with the few declines that move it, ≈ 55; extending bids 3% of 840 ≈ 25 × 2 = 50: about 370, rounded up to 400. The worst burst adds 2,000 closes/s × 1.5 = 3,000 for 10 seconds, and the holds that follow remove dueAt about 200 times a second; the closers work all 16 keys in parallel, so the burst spreads evenly: about 3,600 ÷ 16 shard keys ≈ 230 each, under one partition’s 1,000.',
      },
      {
        label: 'Bid log writes',
        value: 'about 2,240 write units a second, plus 1,400 on the bidder index',
        math: '840 × 2 (in the transaction) + 560 × 1 (refusals, nearly all too low; the few ended or not-started ones are transactions at 2) = 2,240. One byBidder index write per new record: 1,400.',
      },
      {
        label: 'Auctions table reads',
        value:
          'about 12,000 read units a second, 30% of 40,000 warmed; about 34,500 after a zone, 34,000 in the worst burst',
        math: 'Page views 10,500 eventually consistent × 0.5 ≈ 5,250 (the 1-second cache saves little in the long tail); bids 1,400 strongly consistent × about 1.05 rounds ≈ 1,500; live subscriptions 3M ÷ 600 s = 5,000 new connections/s, at most one read each; closer and worker about 150; live servers rereading after an end only the auctions whose result has not arrived, normally a few: about 12,000. A zone adds 1M reconnects ÷ 60 s ≈ 16,700, and the rereads of one failed-over shard by the 140 surviving servers, each now holding about 15,000 auctions (10,000 × 21,400 ÷ 14,300): 140 × 15,000 ÷ 3 ÷ 120 s ≈ 5,800. About 34,500, 86%. The worst burst adds the closers’ 2,000 reads a second and at most 20,000 auctions × about 10 servers spread over 10 seconds = 20,000 rereads a second, for about 10 seconds: about 34,000, 85%. With both closers down every ending auction is reread twice, 105 × 10 × 2 ≈ 2,100 a second. The worst burst and a lost zone in the same minute would pass the warmed 40,000 and throttle, which Auctions DB throttled sees.',
      },
      {
        label: 'Hottest auction',
        value: '20 valid bids a second, a third of rounds lost, 1 in 800 resent',
        math: '3,000 ÷ 60 = 50/s; 40% = 20/s. 20 × 0.02 s = 0.4; 1 − e^−0.4 ≈ 33%; 0.33^6 ≈ 0.13% ≈ 1 in 800. Rounds 20 ÷ (1 − 0.33) ≈ 30/s, and a cancelled transaction still consumes its units: row 30 × 2 = 60 write units; bid records 30 × 2 + 30 refusals × 1 = 90; reads about 75; all under one partition’s 1,000 writes and 3,000 reads.',
      },
      {
        label: 'Live servers',
        value: '210 tasks at 57%; 140 at 86% after a zone',
        math: '3M ÷ 25,000 = 120 needed. 3M ÷ 210 ≈ 14,300 connections = 57%; ÷ 140 ≈ 21,400 = 86%. Frames at most 2 a second per connection: 28,600 per task, 57% of 50,000.',
      },
      {
        label: 'Hottest auction fan-out',
        value: 'about 476 viewers and 952 frames a second per live server',
        math: '100,000 ÷ 210 ≈ 476; × 2 frames a second ≈ 952. Without conflation, 20 versions a second would be 2M frames a second across the fleet.',
      },
      {
        label: 'Pub/sub',
        value: 'about 16,000 deliveries a second, 2.1 million subscriptions',
        math: 'About 1,150 changes/s (840 bids, 105 listings, 105 closes, about 100 settlement writes) × about 10 subscribed servers ≈ 11,500, plus the hottest auction 20 × 210 = 4,200, about 16,000. × 300 B ≈ 4.8 MB/s. About 10,000 auctions per live server × 210 = 2.1M channel subscriptions. The worst burst adds 2,000 closes/s × about 10 servers ≈ 20,000 deliveries a second for 10 seconds: about 36,000 and 11 MB/s in all.',
      },
      {
        label: 'Closes',
        value: '105 a second at peak; the worst burst in about 10 seconds, 20 with one task',
        math: '3M ÷ 86,400 ≈ 35/s × 3 = 105/s, about 5% of one task’s 1,000/s each. 20,000 ÷ (2 × 1,000) = 10 s; ÷ 1,000 = 20 s; plus the 2-second sweep and the 1-second margin, inside 30 s.',
      },
      {
        label: 'Holds',
        value: 'about 52 a second at peak; a burst of 10,000 in about a minute',
        math: '1.5M ÷ 86,400 ≈ 17/s × 3 ≈ 52/s. A job takes about 0.5 s of a worker: the 300 ms provider call, a read, the users service and two writes. 100 workers ÷ 0.5 s ≈ 200 jobs/s; 10,000 ÷ 200 = 50 s, about a minute with the time the event source takes to reach 100 workers. That is inside 5 minutes, and inside the 2-minute check the close sets, so the closer resends none of them.',
      },
      {
        label: 'Retry span of a settle job',
        value: 'about 23 minutes in 6 receives, then the closer every 15 minutes',
        math: '30 + 60 + 120 + 240 + 480 + 480 = 1,410 s ≈ 23.5 min, one delay set before each of the 6 receives. The closer resends while unanswered: 4 an hour, then every 6 hours after 24 hours.',
      },
      {
        label: 'Notifications',
        value: 'about 600 a second at peak',
        math: 'Leader changes about half of 840 ≈ 420/s; close, sale and offer notices about 180/s. Batches of 10: about 60 sends a second. The worst burst adds about 2 notices per close, 4,000/s for 10 seconds: about 400 more sends a second.',
      },
      {
        label: 'Storage',
        value: 'about 9 TB of bid log and 2 TB of auctions over 2 years',
        math: 'Bid log 40M × 300 B = 12 GB a day × 730 ≈ 8.8 TB. Auctions 3M × 1 KB × 730 ≈ 2.2 TB.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API and closes 0.1%; live prices and holds 1%',
        math: '40,320 minutes in 28 days: 0.1% is about 40 minutes of full outage. Each slow-burn clause pages at half the budget over 6 hours, except the API’s, stricter, at 0.04% (40% of the budget).',
      },
    ],
    implications: [
      'The bid path is small, 1,400 a second, and the viewing path is large, 3 million connections; pushing instead of polling is what turns 3 million requests a second into 12,500.',
      'Per auction, not in total, is where the limit is: one row takes one auction’s writes, and the hottest one uses about 6% of its partition but a third of its rounds lose. The stated design point, not the table, decides when a sequencer is needed.',
      'Reads are kept off the hot row: watchers by pushes, page loads by a 1-second cache per API task, refusals by writing only the bid log.',
      'Zone loss is sized everywhere: 24 API tasks where 13 do, 210 live servers where 120 do, two closers where one closes the worst burst in 20 seconds, and the table warmed for a million reconnects. The worst burst of closes is sized on the same table, its rereads spread over 10 seconds, though not both in the same minute.',
      'Deploys never lower capacity: the API at minimum healthy 100% and maximum 125%, 6 new tasks at a time, ready only when its health check reaches DynamoDB with a synchronized clock; live servers at 100% and 110%, 21 new tasks at a time; ECS first deregisters an old task, the load balancer sends it no new streams and keeps its open ones for the 90-second deregistration delay, and only then does ECS send SIGTERM, so each batch’s 300,000 viewers reconnect after random delays of up to a minute, about 5,000 extra reads a second; closers at 50% and 100%, one task at a time.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The catalog, the users service, the notification service, the order flow and the payment provider are outside it. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Auction API',
        service:
          'An Application Load Balancer with AWS WAF that serves only this API, in front of Amazon ECS on AWS Fargate: 24 tasks of 2 vCPU, 8 per zone, minimum healthy 100%, maximum 125%',
        why: 'Stateless tasks that decide bids, write the transactions, run retractions and answer page reads from a 1-second cache. The health check reaches DynamoDB and fails while the task’s clock is not synchronized or its error bound is above 50 ms. WAF holds rate-based rules per address and per value of the Authorization header, counted over 1-minute windows and applied approximately; the limit on an account’s bids a second is a token bucket in each API task, because WAF has no window under a minute and does not know the account.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; WAF BlockedRequests; ECS CPUUtilization. Custom: BidsAccepted, LostRounds, Busy503 and MaxClockErrorBoundMs.',
      },
      {
        part: 'Auctions table',
        service:
          'Amazon DynamoDB, on-demand, with point-in-time recovery and deletion protection: auctions keyed by auctionId, a stream with new and old images, TTL on an attribute set at listing to 2 years after maxEndsAt, and a sparse global secondary index due on dueShard and dueAt, keys only; warmed to 10,000 writes and 40,000 reads a second',
        why: 'Conditional writes and transactions on one item per auction are the whole concurrency model; the stream carries every committed change to the publisher and the notifier, so there is no outbox to relay; the sparse index holds only auctions with something due.',
        watch:
          'ThrottledRequests by operation, WriteThrottleEvents for the due index, WriteKeyRangeThroughputThrottleEvents, ConditionalCheckFailedRequests, TransactionConflict, ConsumedReadCapacityUnits, ConsumedWriteCapacityUnits and SuccessfulRequestLatency.',
      },
      {
        part: 'Bid log',
        service:
          'Amazon DynamoDB, on-demand: bids keyed by auctionId and bidderId#clientBidId (retractions under r#bidderId#version), TTL of 2 years, a global secondary index byBidder on bidderId and receivedAt; warmed to 10,000 writes a second',
        why: 'Written in the bid’s transaction or before a refusal is answered, so its key is the idempotency key. Every role may put a record, none may update or delete one; only TTL removes them. IAM cannot stop a PutItem from replacing a record, so immutability also rests on every put carrying IF attribute_not_exists in code.',
        watch:
          'ThrottledRequests, WriteThrottleEvents for byBidder, ConsumedWriteCapacityUnits and SuccessfulRequestLatency.',
      },
      {
        part: 'Stream consumers',
        service:
          'Two AWS Lambda functions, each with its own DynamoDB Streams event source mapping on the auctions table: the publisher (batch size 100, no batching window) and the notifier (batch size 100, 1-second window), both reporting batch item failures, retrying until records expire, and parking a record whose own handling throws twice, never one whose publish or send was refused, to an Amazon SQS parked-records queue kept 14 days',
        why: 'Two readers per shard, the most the stream should have, each with its own position, so neither can hold the other back. The publisher skips a publish the pub/sub refuses and counts it; the notifier retries a refused or timed-out send until it succeeds and never parks a record for it. Both ignore REMOVE records, which only the TTL on rows 2 years old produces.',
        watch:
          'IteratorAge, Errors, Throttles, Duration and ConcurrentExecutions for each. Custom: PublishedLate, PublishSkipped and RecordsParked.',
      },
      {
        part: 'Pub/sub',
        service:
          'Amazon ElastiCache for Valkey, cluster mode enabled, 3 shards of cache.m7g.xlarge (4 vCPU), each a primary and a replica in another zone, Multi-AZ with automatic failover',
        why: 'Sharded pub/sub (SPUBLISH, SSUBSCRIBE) keeps each auction’s channel on one shard instead of broadcasting to the whole cluster. Nothing on it must survive: live servers rebuild from the row.',
        watch:
          'EngineCPUUtilization, NetworkBytesOut, CurrConnections, PubSubShardChannels and PubSubBasedCmds per node; failover events through SNS.',
      },
      {
        part: 'Live servers',
        service:
          'A second Application Load Balancer for the streams only (idle timeout 60 seconds, deregistration delay 90 seconds, LCU reservation ahead of the evening peak), in front of Amazon ECS on AWS Fargate: 210 tasks of 2 vCPU, 70 per zone, minimum healthy 100%, maximum 110%',
        why: 'Each holds up to 25,000 server-sent-event connections and fans out in memory; the 15-second heartbeat keeps connections inside the idle timeout. When ECS stops a task it is first deregistered: no new streams reach it, its open ones stay for the 90-second deregistration delay, then ECS sends SIGTERM and the task ends what remains within its stop timeout. Viewers whose stream ends reconnect after a random delay of up to a minute. Their role may read only the public attributes of the auctions table, never the ladder or the reserve: every read names them in a ProjectionExpression, and an IAM condition on dynamodb:Attributes and dynamodb:Select refuses any other read. It may read no other table.',
        watch:
          'ALB ActiveConnectionCount, NewConnectionCount, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization. Custom: MaxConnectionsPerTask, Resubscribes, SlowClosed.',
      },
      {
        part: 'Closer',
        service:
          'Amazon ECS on AWS Fargate, 2 tasks of 2 vCPU in different zones, minimum healthy 50%, maximum 100%',
        why: 'Sweeps the due index every 2 seconds and makes every close, resend and deadline transition as a conditional write, so two tasks, or an overlap during a deploy, are harmless. It never calls the payment provider, so a slow provider cannot delay a close.',
        watch:
          'ECS RunningTaskCount and CPUUtilization. Custom: Closes, ClosesLate, ClosesWithWinner, OldestDueSeconds, UnknownAttempts and MaxClockErrorBoundMs.',
      },
      {
        part: 'Settle queue and worker',
        service:
          'Amazon SQS standard queue (2-minute visibility, 4 days of retention, redrive after 6 receives to a dead-letter queue kept 14 days) and AWS Lambda with an SQS event source mapping: batch size 1, maximum concurrency 100, reserved concurrency 100, a 20-second timeout',
        why: 'Each job retries on its own: the worker sets its visibility with ChangeMessageVisibility before calling the provider, 30 seconds doubling to 8 minutes. The concurrency cap keeps at most 100 provider calls in flight whatever the backlog. A dead-lettered job is evidence, not a loss: the closer resends from dueAt.',
        watch:
          'ApproximateAgeOfOldestMessage and ApproximateNumberOfMessagesVisible on the queue, ApproximateNumberOfMessagesVisible on the dead-letter queue; Lambda Errors and Throttles. Custom: FirstAnswersOnTime, ProviderAnswers, ProviderErrors.',
      },
      {
        part: 'Payment provider',
        service: 'The provider’s authorization API, reached through a NAT gateway per zone',
        why: 'Holds an amount on a saved card by token and deduplicates by idempotency key; the design never handles card numbers.',
        watch:
          'Custom, from the worker: answers by kind (approved, declined, error) and call latency.',
      },
      {
        part: 'Notification service',
        service: 'The notification system’s intake queue, an Amazon SQS queue it owns',
        why: 'Takes a recipient, a template and a key; keeping keys 30 days makes our at-least-once hand-off harmless.',
        watch: 'The notifier’s IteratorAge and send errors.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on both load balancers, IAM roles per part, AWS KMS, AWS Secrets Manager for the provider’s API key, AWS CloudTrail',
        why: 'Only the API writes bids and retractions, only the closer and the worker move settlement, only the worker calls the provider, and no role may update or delete a bid record; a replacing PutItem is prevented by the not-exists condition every put carries in code. Maximums and reserves stay in the backend: the API and the two stream consumers see whole rows, the live servers’ role cannot read those attributes, and a client sees a maximum or a reserve only in the bidder’s or seller’s own answers.',
        watch: 'WAF BlockedRequests per rule; CloudTrail events for secret reads and role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective counts what should have happened from a component other than the one that does it: bids accepted by the API against publishes by the publisher, closes with a winner by the closer against answers by the worker, and overdue auctions from both closers with silence as breaching.',
        watch: 'The objectives and alarms below.',
      },
    ],
    limits: [
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second. A transactional write costs double, a cancelled transaction still consumes the units of the items it attempted, and TransactWriteItems takes up to 100 items and 4 MB.',
      'A write or transaction that meets another transaction in progress on the same item is rejected: TransactionConflictException for a single write, TransactionCanceledException for a transaction, which the AWS SDKs do not retry. That is why the API treats a conflict like a failed condition, as a lost round it decides again. The SDKs do retry throttles and timeouts by default, with the same request; the bid transaction turns that off, so no resend carries an old time.',
      'DynamoDB condition expressions compare stored attributes with values the caller sends; there is no current-time function, so the time a bid is judged by comes from the API task.',
      'A new on-demand table sustains 4,000 writes and 12,000 reads a second; warm throughput raises that ahead of time. The default on-demand quota is 40,000 read and 40,000 write units a second per table and per global secondary index, adjustable.',
      'A global secondary index is eventually consistent, changing its key attribute costs two index writes, and an index short of capacity throttles writes to its table. The closer always rereads the row.',
      'DynamoDB Streams keeps records 24 hours, each once and in order per item, and no more than two processes should read a shard at once: here the publisher and the notifier. Records of one transaction can appear at different times; the consumers read only the auctions table, one item per record.',
      'A Query returns at most 1 MB per page; the ladder on the row keeps retractions from reading the bid log.',
      'Fargate exposes ClockErrorBound and ClockSynchronizationStatus in the task metadata, measured with Amazon Time Sync Service.',
      'An Application Load Balancer’s idle timeout defaults to 60 seconds and ranges from 1 to 4,000. HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen; that is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator. AWS WAF attaches to an ALB, CloudFront or API Gateway, not to an NLB.',
      'An AWS WAF rate-based rule counts over a window of 1, 2, 5 or 10 minutes with a limit of at least 10 requests, aggregated by address or by custom keys such as a header or cookie value, and applies the limit approximately. That is why an account’s bids a second are limited in the API.',
      'API Gateway WebSocket APIs allow 500 new connections a second per account and Region by default, end connections after 2 hours and close idle ones after 10 minutes; each push is a call per connection. That is why they are not used here.',
      'ElastiCache metrics are per node; for nodes of 4 vCPU or more EngineCPUUtilization is the one to scale on. Sharded pub/sub needs cluster mode. Replication is asynchronous, and failover events arrive through SNS.',
      'An SQS message is at most 1 MiB, visibility lasts at most 12 hours, retention at most 14 days. A dead-letter message keeps its first enqueue time. ApproximateAgeOfOldestMessage leaves out a message received three or more times without deletion, so the dead-letter queue is watched by visible messages. SQS metrics arrive once a minute and an idle queue can take up to 15 minutes to report again.',
      'An SQS event source mapping’s maximum concurrency is between 2 and 1,000 and should not exceed the function’s reserved concurrency.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up. A container’s stopTimeout, the wait between SIGTERM and SIGKILL, is 30 seconds by default and at most 120 on Fargate. Behind a load balancer ECS deregisters a task and waits for draining before it stops it; the deregistration delay ranges from 0 to 3,600 seconds and defaults to 300.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so delays caused by missing data are written here as a few minutes. Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
    ],
  },
  slos: [
    {
      objective: 'Auction API',
      target: '99.9% of requests answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count) for errors, each read as zero when absent, and TargetResponseTime for latency. With every task down the ratio is 100%, not missing; a minute with no data at all counts as failed. A 503 after 6 lost rounds counts as a failure. A 502 or 504 the load balancer returns after choosing a target is in both RequestCount and HTTPCode_ELB_5XX_Count, so the ratio can slightly understate errors.',
    },
    {
      objective: 'Live price',
      target:
        '99% of accepted bids published to the live servers within 2 seconds of the commit, over 28 days',
      measure:
        'BidsAccepted, counted by the API once per committed bid, against PublishedLate (published more than 2 seconds after the bid’s acceptedAt) and PublishSkipped (refused by the pub/sub), counted by the publisher; late is their sum over BidsAccepted, both counts with no dimensions. PublishSkipped counts every change the pub/sub refused, closes and settlement writes included, against bids alone, and a record retried after a crash may be counted late twice; both err toward paging; a record still waiting in the stream is counted when it is published, and until then IteratorAge shows the delay.',
    },
    {
      objective: 'Close on time',
      target: '99.9% of auctions closed within 30 seconds of their effective end, over 28 days',
      measure:
        'Closes and ClosesLate, counted by the closer task whose close write succeeded, so each auction once; late means closedAt more than 30 seconds after endsAt. An auction still open past its end is counted when it closes, and until then OldestDueSeconds, published by both tasks every sweep, shows it.',
    },
    {
      objective: 'Winner’s hold answered',
      target:
        '99% of auctions with a winner get the provider’s answer for the first attempt within 5 minutes of the close, over 28 days',
      measure:
        'ClosesWithWinner, counted by the closer at the close write, against FirstAnswersOnTime, counted by the worker only when its write recording the answer to offer 1 attempt 1 succeeds within 5 minutes of closedAt; that write requires no answer yet, so a repeat is not counted twice. An attempt answered late, or not at all because the provider is down, counts as late. Counted per window, an answer in the next window balances out in steady traffic.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.5% in 2 of the last 3 windows or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 400 ms in 2 of the last 3 windows or over a 6-hour period; or HealthyHostCount Minimum below 16 for 3 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Requests fail or are slow: tasks down, clocks unsynchronized, DynamoDB throttling, or a hot auction beyond its design point. Without a page, errors stay at or under 0.04% and slow answers under 0.05% in every 6-hour period, together under the 0.1% allowed, and 400 ms is tighter than 500. The quietest 5 minutes still carry hundreds of thousands of requests, so one 5xx cannot page. Fewer than 16 healthy tasks is less than a zone’s loss leaves. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Live prices late',
      metric:
        'Custom: (FILL(PublishedLate, 0) + FILL(PublishSkipped, 0)) / BidsAccepted above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data (no bids) counts as not breaching',
      meaning:
        'Prices reach viewers late: the publisher is behind, throttled, or the pub/sub refuses. The slow clause keeps every 6-hour period at or under half the 1% allowed. A dead publisher publishes nothing late or skipped yet, which Stream consumers behind catches from Lambda’s own metric. It returns to OK once the windows are under both thresholds.',
    },
    {
      name: 'Stream consumers behind',
      metric:
        'Lambda IteratorAge Maximum for the publisher above 10 s for 3 consecutive 1-minute periods, or for the notifier above 120 s for 5; missing data counts as breaching',
      meaning:
        'Changes wait in the stream: a consumer fails batches, is throttled, or is not being invoked. Bids arrive every second at all hours, so silence means a consumer has stopped. It pages within minutes, about a day before records could leave the stream, and returns to OK a few minutes after the age is back under its threshold.',
    },
    {
      name: 'Closes late',
      metric:
        'Custom, from the closer: ClosesLate / Closes above 2% in 2 of the last 3 5-minute windows, or above 0.05% over a 6-hour period, missing data counted as not breaching; or OldestDueSeconds Maximum above 20 s for 3 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Auctions close late, or nothing closes: both closer tasks dead, throttled, or a burst beyond their rate. The slow clause keeps every 6-hour period at half the 0.1% allowed. Both tasks publish OldestDueSeconds every sweep, 0 when nothing is overdue, so its silence pages within a few minutes; the worst burst lifts it for about 10 seconds, or 20 with one task, and does not page. It returns to OK once every clause is under its threshold.',
    },
    {
      name: 'Holds late',
      metric:
        'Custom: (ClosesWithWinner − FILL(FirstAnswersOnTime, 0)) / ClosesWithWinner above 10% in 2 of the last 3 15-minute windows, or above 0.5% over a 6-hour period; missing data (no closes) counts as not breaching',
      meaning:
        'Winners wait for their hold: the provider is slow or down, the worker is throttled or dead. The fill treats a dead worker as no answers, so the ratio reads 100% and pages. 15-minute windows leave room for the 5 minutes an answer may take. It returns to OK once the windows are under both thresholds.',
    },
    {
      name: 'Provider failing',
      metric:
        'Custom, from the worker: ProviderErrors / (ProviderAnswers + ProviderErrors) above 10% for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'The payment provider times out or answers 5xx. This sees retrying jobs, which the queue’s age leaves out after their third receive. It returns to OK a few minutes after the error share falls under 10%.',
    },
    {
      name: 'Attempts unknown',
      metric:
        'Custom, from the closer: UnknownAttempts above 0 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'An attempt has had no answer for 24 hours. The closer keeps resending it every 6 hours; someone checks the key with the provider. It returns to OK after a 5-minute period with no new unknown attempt.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the settle dead-letter queue and on the parked-records queue, one alarm each, Maximum over 5 minutes; and RecordsParked from the stream consumers above 0 in a 1-minute period; missing data counts as not breaching',
      meaning:
        'A settle job gave up its quick retries (a ticket: the closer still resends it), or a stream record was skipped as poison (a page: a price or a notice was missed, fixed by replaying the record). The idle queues can take up to 15 minutes to report, which is why the consumers count parked records themselves. Each returns to OK once its queue is emptied and a period passes with no new parked record.',
    },
    {
      name: 'Auctions DB throttled',
      metric:
        'DynamoDB ThrottledRequests on the auctions and bids tables and WriteThrottleEvents on the due and byBidder indexes, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'Reads or writes are throttled: traffic above the warmed level, a reconnect storm, or a hot index key. At peak this is bids answered 503 and closes waiting. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Live fleet saturated',
      metric:
        'Custom MaxConnectionsPerTask above 20,000 (80% of 25,000) for 5 consecutive 1-minute periods, or ECS CPUUtilization for the live servers above 80% for 5, or HealthyHostCount Minimum on the live target group below 140 for 3 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'The fleet is close to 25,000 connections or 50,000 frames a second per task. After a lost zone each task holds about 21,400 connections, 86% of its connection load, so this fires by design and asks for replacements to arrive. ECS publishes CPU and the load balancer publishes HealthyHostCount, so a fleet that dies entirely pages too; 140 is what a zone’s loss leaves. It returns to OK a few minutes after every clause is back under its threshold.',
    },
    {
      name: 'Clock drift',
      metric:
        'Custom, from the API and closer tasks: MaxClockErrorBoundMs, one metric with no dimensions read with Maximum, above 20 ms for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'A task’s clock is drifting toward the 50 ms at which it refuses to decide bids. A ticket; a task past 50 ms takes itself out, and API errors covers the case where many do. It returns to OK a few minutes after every task is back under 20 ms.',
    },
  ],
  evolution: {
    mvp: 'The auction row with its version, ladder and end-time condition; the bid transaction with its record; a closer sweeping the due index; one hold per winner under a numbered key; and the stream into a publisher and server-sent events. Present from day one because they are hard to add once auctions run: the clientBidId as the record’s key, version on the row, the ladder instead of a single maximum, and the bid log that is never updated. Left out at first: the soft close (a hard end until sniping complaints arrive), second-chance offers (unsold after declines), the notifier’s parked queue, the clock checks beyond a health check, and the 1-second page cache.',
    atScale: [
      'At 10x bids, about 14,000 a second at peak, DynamoDB grows with raised quotas and warm throughput: about 20,000 write units on the auctions table and 22,000 on the bid log. Per auction nothing changes unless the hottest auctions also grow.',
      'At 10x on the hottest auction, 200 valid bids a second, lost rounds pass two in three and most bids would answer 503: such an auction moves to a sequencer, a single owner per hot auction with a lease and a fencing epoch checked by the row’s condition, which applies bids in memory and writes batches.',
      'At 10x viewers, 30 million connections, live servers grow to about 2,100 tasks, and pub/sub deliveries grow with the number of servers per channel, so a relay tier takes each hot channel once and feeds groups of servers.',
      'At 100x, a second Region serves viewers close to them, while every auction keeps one home Region where its row is written.',
    ],
    firstBottleneck:
      'The single row of the hottest auction: at its design point a third of rounds already lose, and the next doubling of valid bids on one auction makes most of them lose. Everything else grows by adding tasks or capacity.',
    avoided: [
      'A sequencer or queue per auction. One conditional row is enough below about 50 valid bids a second on one auction; worth it above.',
      'A timer per auction in EventBridge Scheduler. Each extension would move it with a second write; the due index rides in the bid’s own write.',
      'API Gateway WebSocket APIs for prices. A call per connection per push; worth it only for a small audience.',
      'An outbox table and a relay. The table’s stream makes the commit the only step.',
      'A lock per auction. The version condition needs none, and a lock that expires under a slow holder fences nothing.',
      'Holds at bid time. Thousands of holds on cards that will not win.',
      'A scoring model on the bid path for shill bidding. Out of scope; the bid log and bans are the hooks for one.',
    ],
  },
};
