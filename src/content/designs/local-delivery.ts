import type { Design } from '../types';

export const localDelivery: Design = {
  slug: 'local-delivery',
  title: 'Local delivery',
  summary:
    'Deliver from nearby stores within the hour: show only stores and items that can reach an address in time, take an order only against recorded stock and a store’s open slots in one transaction, hold the card at placement and capture it once on delivery, offer each order to one courier at a time with a 30-second answer window, and cancel with the hold released any order that has no courier 15 minutes after the store accepts it.',
  difficulty: 'Hard',
  minutes: 16,
  requirements: {
    functional: [
      'Customers see the stores that can deliver to their address within 60 minutes, each with a delivery estimate, and each store’s items with whether they are in stock.',
      'Customers order up to 50 lines from one store. The card is held for the total when the order is placed and charged only after delivery, for the lines the store supplied.',
      'The store accepts the order within 5 minutes or it is cancelled and the hold released. The store marks it ready and notes any line it could not supply.',
      'A courier near the store is offered the order and has 30 seconds to accept. A decline or no answer moves the offer to the next courier. A courier may carry two orders from the same store at once.',
      'Customers follow the courier on a map with an arrival estimate, from the moment a courier accepts until delivery.',
      'Customers cancel until the courier picks the order up; the hold is released.',
      'Stores keep stock current: units received, written off and counted on the shelf.',
    ],
    nonFunctional: [
      'Scale: 20,000 stores in 30 cities and 300 delivery zones, about 5,000 items each. 1 million orders a day, 40 a second at the dinner peak, and surges to 80 a second for up to an hour. About 100 catalog requests per order, 4,000 a second at peak.',
      'Couriers: 75,000 online at the dinner peak, each sending a position every 5 seconds, 15,000 a second.',
      'Charging: each order has at most one hold and is charged at most once, never above the held amount, and only after delivery. A cancelled order has its hold released.',
      'Confirmation: 99% of placed orders have their hold answered, approved or declined, within 30 seconds, over 28 days. A hold not answered within 10 minutes cancels the order with its stock returned.',
      'Assignment: an order has at most one courier at a time, and a courier has at most one open offer and at most two orders.',
      'Courier wait: an order the store accepted has a courier within 15 minutes of the start of its dispatch, or it is cancelled with its hold released. An order a courier gives back, or loses at the pickup deadline, starts a new dispatch. 99% have one within 10 minutes, over 28 days.',
      'Positions: searches use positions at most 20 seconds old, and 99% of tracking answers carry a position at most 15 seconds old, over 28 days.',
      'Stock: an order is never accepted beyond a line’s recorded stock. The shelf can differ from the record, and 98% of order lines are supplied in full, over 28 days.',
      'API: 99.9% of requests answered within 500 ms and without a 5xx, over 28 days; courier positions have their own load balancer and are covered by the live position objective instead. Losing one of three Availability Zones keeps every objective.',
    ],
    outOfScope: [
      'Baskets from several stores. An order comes from one store.',
      'Substitutions. A line the store cannot supply is dropped and not charged.',
      'Pricing, promotions, delivery fees and courier pay.',
      'The tools support agents use to resolve an order in exception.',
      'Scheduled orders for a later time.',
      'Sign-in. Customers, store staff and couriers arrive with a token from the identity service.',
      'The road graph and how travel times are computed.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Store',
      description:
        'storeId, location, zone, opening hours, status (open or paused), prepMinutes (set by the store), maxOpen (how many orders it can have waiting to be packed) and open, the current count of those orders.',
    },
    {
      name: 'Stock row',
      description:
        'Keyed by storeId and category#itemId: name, price, available (units that can still be sold), held (units in orders the store has not packed yet) and ver, plus 1 on every write. One row per item and store, about 100 bytes.',
    },
    {
      name: 'Order',
      description:
        'orderId (a hash of the customer and the idempotency key), customer, store, zone, drop-off point, placedAt, lines (item, quantity, price, supplied), total, status (authorizing, awaiting_store, preparing, ready, picked_up, delivered, cancelled or exception), payment (state, holdId, held and captured amounts), the offer fields offerTo, offerSeq and offerExpiresAt, tried (couriers already offered), courierId, readyBy (set by the store’s accept), dispatchStartedAt, storeOpen (the store id, present only while the order is open for the store, the key of the byStore index), and dueAt with dueKind, dueShard and claims for the sweeper. About 2 KB.',
    },
    {
      name: 'Courier',
      description:
        'courierId, zone (one per shift), status (offline, available or busy), offerOrderId and offerSeq of the one open offer, orders (at most two), toPickUp, and pickupStoreId. Under 1 KB.',
    },
    {
      name: 'Live position',
      description:
        'In memory only: the courier in the geospatial set of its zone and 10-second bucket while available, and a position key with its time that expires 60 seconds after the last update.',
    },
    {
      name: 'Job message',
      description:
        'A queue message with an order id and a kind: dispatch, a deadline, hold, capture or void. It carries no state; the handler reads the order.',
    },
  ],
  api: [
    {
      method: 'GET',
      path: '/stores?lat=&lng=',
      description:
        'Stores that can deliver to that point within 60 minutes, nearest first, each with an estimate in minutes and a flag when its zone is busy.',
    },
    {
      method: 'GET',
      path: '/stores/{id}/items?category=&cursor=',
      description:
        'The store’s items in one category with whether each is in stock, at most 10 seconds old, paged with a cursor.',
    },
    {
      method: 'POST',
      path: '/orders',
      description:
        'Body: storeId, drop-off, lines (item, quantity), idempotencyKey. orderId is a hash of the customer and the key, and the order is written only if it does not exist, so a retry gets 200 with the same order; the same key with a different body is a 422. Answers 202 with status authorizing, or 409 with the lines that ran out, a store that is full or paused, or a zone that is paused, the last with retryAfter. A transaction cancelled as a conflict, most often on a busy store row, is retried by the API up to 3 times with jittered backoff and then answered with a 503 and Retry-After.',
    },
    {
      method: 'GET',
      path: '/orders/{id}',
      description:
        'Status, lines and, once a courier has accepted, the courier’s position with its age and an arrival estimate. The app reads it every 2 seconds until the hold is answered, and then every 5 seconds while the order’s screen is open, until delivery or cancel.',
    },
    {
      method: 'POST',
      path: '/orders/{id}/cancel',
      description:
        'The customer cancels until pickup. In authorizing it answers 409 until the hold is answered, and the app retries a few seconds later. Repeating it answers 200 with the cancelled order; after pickup it is a 409.',
    },
    {
      method: 'POST',
      path: '/orders/{id}/accept · /reject · /ready',
      description:
        'Store staff. Accept carries readyInMinutes; ready carries the quantity supplied per line. Each is a conditional write on the status it leaves, so a repeat answers 200 from the row.',
    },
    {
      method: 'GET',
      path: '/stores/me/orders',
      description:
        'Store staff, every 10 seconds. The store’s open orders from the byStore index, from awaiting_store until pickup or cancel; the store comes from the token. An order that leaves the list without a pickup was cancelled: the tablet reads it once and shows it as cancelled.',
    },
    {
      method: 'POST',
      path: '/stores/me/stock/receive · /write-off · /count',
      description:
        'Store staff or the store’s system. Body: up to 25 items, each its own conditional write, answered per item. Receive and write-off carry a quantity and add to or subtract from available, the write-off only if available covers it. Count carries the units on the shelf and the ver read; it writes available as the count minus held only if ver is unchanged, otherwise that item answers 409 and the tablet reads it again.',
    },
    {
      method: 'POST',
      path: '/stores/me/pause · /resume',
      description:
        'Store staff. A conditional write on the store’s status. A paused store refuses new orders at once, because the order transaction requires status open, and leaves store lists within 60 seconds, when catalog tasks reload.',
    },
    {
      method: 'POST',
      path: '/couriers/me/shift/start · /end',
      description:
        'Courier. Start carries the zone and sets the courier row to available with that zone, only if it is offline. End sets it offline only if it has no orders and no open offer; otherwise 409, and the courier answers the offer or finishes the orders first. An offer requires the row to be available or, for a paired offer, to hold one order not yet picked up, and End is refused while the courier has orders, so a courier off shift is never offered an order.',
    },
    {
      method: 'POST',
      path: '/couriers/me/location',
      description:
        'Every 5 seconds: lat, lng, the zone of the shift and the status the app believes. Answers 204, or 200 with an open offer (orderId, offerSeq, expiresAt). Served by the location service on its own load balancer, outside the API objective; its failures show up in Positions stale.',
    },
    {
      method: 'POST',
      path: '/offers/{orderId}/accept · /decline',
      description:
        'Body: offerSeq. Accepted only if that offer is still the order’s open offer to this courier; otherwise 409.',
    },
    {
      method: 'POST',
      path: '/orders/{id}/pickup · /delivered · /release',
      description:
        'Courier. Release gives back an order before pickup with the same transaction as the pickup deadline: the courier removed and freed, and a new dispatch due at once. Each names the status it expects, so a repeat after a lost answer is answered from the row.',
    },
  ],
  dataFlow: [
    'The catalog finds stores within 8 km in memory, confirms them with cached travel times, and serves each store’s item pages from a 10-second cache in each task.',
    'An order reserves every line and one of the store’s open slots in one transaction with the order row, then waits for its hold.',
    'Every state that must be acted on later carries a due time. A sweeper claims what is due with a conditional write and hands it to the payment workers or the dispatcher.',
    'The payment workers hold the card, capture it after delivery or release it on cancel, each under a key per order and action.',
    'Couriers send positions every 5 seconds into in-memory sets per zone that expire. The dispatcher offers each order to one courier at a time with a transaction on the order and the courier.',
    'The customer reads the order every 5 seconds while it travels, with the courier’s position from memory.',
  ],
  highLevel: {
    label: 'Browse nearby stores, order, and hand the order to one courier at a time',
    intro:
      'Follow a customer from opening the app at an address, through an order that reserves stock and holds the card, to a store that accepts it, a courier who accepts the offer, the live map, and the capture after delivery. The design grows a piece at a time: reachable stores, a featured store that throttles its stock reads, a cache in each task, the order transaction, holds through a sweeper, the store’s 5 minutes, courier positions, offers, a dinner surge, delivery and a lost zone. Numbers are illustrative orders of magnitude at the dinner peak unless a stage says otherwise. Press play, or step through the stages.',
    lanes: { top: 'Courier dispatch', bottom: 'Holds and captures' },
    nodes: [
      {
        id: 'courier',
        title: 'Courier app',
        detail: 'Position every 5 s',
        column: 0,
        row: 'top',
        appearsAt: 6,
      },
      {
        id: 'customer',
        title: 'Customer app',
        detail: 'Browse, order, track',
        column: 0,
        row: 'middle',
      },
      {
        id: 'store',
        title: 'Store app',
        detail: 'Accept, pack, stock',
        column: 0,
        row: 'bottom',
        appearsAt: 5,
      },
      {
        id: 'locs',
        title: 'Location service',
        detail: 'Own load balancer',
        column: 1,
        row: 'top',
        appearsAt: 6,
      },
      { id: 'catalog', title: 'Catalog API', detail: 'Stores in memory', column: 1, row: 'middle' },
      {
        id: 'orders',
        title: 'Order API',
        detail: 'Every change conditional',
        column: 1,
        row: 'bottom',
        appearsAt: 3,
      },
      {
        id: 'live',
        title: 'Live store',
        detail: 'Positions, offers',
        column: 2,
        row: 'top',
        appearsAt: 6,
      },
      {
        id: 'db',
        title: 'Order tables',
        detail: 'Orders, stock, couriers',
        column: 2,
        row: 'middle',
        appearsAt: 1,
      },
      { id: 'travel', title: 'Route service', detail: 'Travel times', column: 2, row: 'bottom' },
      {
        id: 'dispatch',
        title: 'Dispatcher',
        detail: 'Offers, deadlines',
        column: 3,
        row: 'top',
        appearsAt: 7,
      },
      {
        id: 'pay',
        title: 'Payment workers',
        detail: 'Hold, capture, void',
        column: 3,
        row: 'bottom',
        appearsAt: 4,
      },
      {
        id: 'sweeper',
        title: 'Sweeper',
        detail: 'Claims due times',
        column: 4,
        row: 'middle',
        appearsAt: 4,
      },
      {
        id: 'provider',
        title: 'Payment provider',
        detail: 'Outside AWS',
        column: 5,
        row: 'bottom',
        appearsAt: 4,
      },
    ],
    edges: [
      ['customer', 'catalog'],
      ['catalog', 'travel'],
      ['catalog', 'db', 'read'],
      ['customer', 'orders'],
      ['orders', 'db', 'txn'],
      ['sweeper', 'db', 'due'],
      ['sweeper', 'pay', 'job'],
      ['pay', 'provider', 'key'],
      ['pay', 'db'],
      ['store', 'orders'],
      ['courier', 'locs'],
      ['locs', 'live', 'pos'],
      ['sweeper', 'dispatch', 'job'],
      ['dispatch', 'live', 'geo'],
      ['dispatch', 'db'],
      ['courier', 'orders'],
      ['orders', 'live'],
      ['catalog', 'live'],
    ],
    edgeStages: [
      { edge: ['courier', 'orders'], stages: [7, 8, 9, 10] },
      { edge: ['orders', 'live'], stages: [8, 9, 10] },
      { edge: ['catalog', 'live'], stages: [8, 10] },
    ],
    stages: [
      {
        title: 'Find the stores that can deliver in time',
        narration:
          'The app sends the delivery point. 20,000 stores rarely move, so every Catalog API task keeps all of them in memory, reloaded every 60 seconds, and keeps those within 8 km in a straight line: a short list of a few dozen. For that list it asks the route service for travel times in one matrix call and caches the answer per 500 m cell for 10 minutes in the task, because neighbours get the same answer. A store is shown if its prep minutes, a 10-minute courier allowance and the travel time fit in 60 minutes.',
        tradeoff:
          'Asking the route service about every store would be accurate and slow; a radius alone is free and wrong across a river or a motorway, so it only narrows the list. The cache costs freshness: traffic shows up 10 minutes late, and two addresses at the far ends of one cell share an answer. If the route service takes more than 300 ms the task uses the straight-line distance at 15 km/h, which shows fewer stores rather than none.',
        nodes: ['customer', 'catalog', 'travel'],
        travel: [
          ['customer', 'catalog'],
          ['catalog', 'travel'],
        ],
        short: 'Reach',
        metrics: {
          p95Latency: '120 ms',
          custom: [
            { label: 'Store lists', value: '1,000/s' },
            { label: 'Stores in memory', value: '20,000' },
          ],
        },
        load: { catalog: 27, travel: 23 },
      },
      {
        title: 'A featured store throttles its stock reads',
        narration:
          'The customer opens a store, and in this first version every item page queries the stock table: one store, one category, about 200 rows of 100 bytes, 2.5 read units with eventually consistent reads. At 6 pm the home screen features one store and its pages reach 1,500 a second, 3,750 read units a second on one partition key, above the 3,000 a single partition serves. Its reads throttle, pages time out and the app retries, which adds load. Orders for that store still go through, because a partition throttles reads and writes separately.',
        tradeoff:
          'Reading the table on every page is always current, and at 3,000 pages a second the table as a whole has room, about 7,500 read units. The limit is per partition, not per table: DynamoDB can split a hot key range on its own, but not before the dinner rush is hurt, and a featured store moves every day.',
        nodes: ['customer', 'catalog', 'db'],
        travel: [
          ['customer', 'catalog'],
          ['catalog', 'db', 'read'],
        ],
        short: 'Hot store',
        metrics: {
          requestsPerSecond: '4K',
          p95Latency: '1.8 s',
          errorRate: '8%',
          alerts: ['p95Latency', 'errorRate'],
          custom: [{ label: 'Featured store reads', value: '3,750 RU/s', alert: true }],
        },
        load: { catalog: 27, db: 100 },
        traffic: [{ edge: ['catalog', 'db'], kind: 'failed' }],
      },
      {
        title: 'Cache each store’s pages for 10 seconds in each task',
        narration:
          'Each Catalog API task now keeps the answer for a store and category in its own memory for 10 seconds. However many people open the featured store, a large one with 30 categories, each of them is read at most once per task every 10 seconds, because misses on one page that arrive together share one query: 30 × 15 tasks ÷ 10 s = 45 queries a second, about 113 read units. Across all stores about 40% of pages still miss, about 1,200 queries and 3,000 read units a second; nearly all of them are pages of the other stores, where few people share a page.',
        tradeoff:
          'A shared cache cluster would read each page once for all tasks, and adds a component to run and to fail. A cache in each task reads a hot page 15 times per 10 seconds instead of once, which is nothing next to 1,500 a second, and it has no invalidation to race with: a page is at most 10 seconds old plus the table’s replication lag, so a customer can see an item that just sold out and learn it at checkout.',
        nodes: ['catalog', 'db'],
        travel: [['catalog', 'db', 'read']],
        short: 'Page cache',
        metrics: {
          requestsPerSecond: '4K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Featured store reads', value: '113 RU/s' },
            { label: 'Stock reads', value: '3,000 RU/s' },
          ],
        },
        load: { catalog: 27, db: 19 },
      },
      {
        title: 'Reserve the stock and a store slot in one transaction',
        narration:
          'The customer places 8 lines. The Order API writes one transaction: put the order with status authorizing, only if no order with that id exists; for each line subtract the quantity from available and add it to held, only if available is at least the quantity; and add 1 to the store’s open count, only if the store is open and open is below its maxOpen. Any failed condition cancels all of it, and the customer sees which lines ran out or that the store is full. The order’s due time is now, for its hold. The API answers 202 and the app reads the order every 2 seconds until the hold is answered.',
        tradeoff:
          'A lock per item would add a lock service and stuck locks; the conditional subtraction is the lock, applied by the table to every line at once. The cost is a transaction of 10 items, about 22 write units, and a limit of 50 lines so it stays under the 100 items a transaction may hold. Counting open orders on the store row makes a full store refuse at the door instead of after the customer has waited.',
        nodes: ['customer', 'orders', 'db'],
        travel: [
          ['customer', 'orders'],
          ['orders', 'db', 'txn'],
        ],
        short: 'Reserve',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Orders', value: '40/s' },
            { label: 'Write units per order', value: '~106' },
          ],
        },
        load: { orders: 30, db: 19 },
      },
      {
        title: 'Hold the card through the sweeper',
        narration:
          'Every order that needs work later carries a due time in a sparse index spread over 16 shards. Two sweeper tasks each query all 16 every 2 seconds and claim each due order with a conditional write that moves its due time, only if it still has the value they read, so only one claim wins. For a hold the claim moves it to 10 minutes after placement, the hold deadline, and puts a job on the hold queue. A payment worker reads the order and asks the provider to hold the total under the key orderId:hold. Approved, it writes awaiting_store with a due time 5 minutes ahead for the store. Declined, one transaction cancels the order and gives the stock and the store slot back. No answer, it retries the same key with backoff.',
        tradeoff:
          'Calling the provider inside POST /orders would answer the customer a second or two sooner and would still need a repair path for the answers that never come. Making the sweeper the only path costs up to about 3 seconds and buys one rule for every deferred action: the commit is the only write, and nothing has to be published next to it. The same key on every try means at most one hold, whatever retries or duplicate jobs happen.',
        nodes: ['sweeper', 'db', 'pay', 'provider'],
        travel: [
          ['sweeper', 'db', 'due'],
          ['sweeper', 'pay', 'job'],
          ['pay', 'provider', 'key'],
          ['pay', 'db'],
        ],
        short: 'Hold',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Hold answered p95', value: '4 s' },
            { label: 'Payment jobs', value: '80/s' },
          ],
        },
        load: { orders: 30, db: 19, sweeper: 10, pay: 8 },
      },
      {
        title: 'The store accepts within 5 minutes',
        narration:
          'Store tablets read their open orders every 10 seconds from an index keyed by store, 2,000 queries a second. Staff accept with a ready time, which moves the order to preparing with its due time set to now, to start the courier search; or reject, which cancels it with the stock and the slot returned. If 5 minutes pass, the sweeper claims the store deadline and a deadline job cancels the order the same way, with the release of the hold due at once. When the bag is packed, staff mark it ready with what they supplied: held goes down by every line, open goes down by 1, and an item found short has its available set to 0 until someone counts the shelf.',
        tradeoff:
          'A push to the tablet would show a new order sooner than 10 seconds and adds a connection per tablet to keep alive; polling costs up to 10 of the 300 seconds the store has. Setting a short item to 0 hides it from every customer until a recount, which loses some sales and stops the next customer from ordering what is not there.',
        nodes: ['store', 'orders', 'db'],
        travel: [
          ['store', 'orders'],
          ['orders', 'db', 'txn'],
        ],
        short: 'Store',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Store polls', value: '2,000/s' },
            { label: 'Lines filled', value: '99%' },
          ],
        },
        load: { orders: 30, db: 19 },
      },
      {
        title: 'Couriers report where they are',
        narration:
          'Each online courier sends a position every 5 seconds to the location service, which has its own load balancer. It writes the position into a key that expires in 60 seconds, for the live map. An available courier is also added to a geospatial set named by the courier’s zone and a 10-second bucket of time, which expires 30 seconds after its last write. A search reads the current and the previous bucket, so a position it finds is at most 20 seconds old, and a courier who stops reporting leaves the search within 20 seconds without any cleanup job. A failed write is dropped; the next position is 5 seconds away.',
        tradeoff:
          'Writing 15,000 positions a second to a durable table would be safe and wasteful: each is replaced 5 seconds later. Treating them as disposable buys throughput; the cost is that there is no history of where a courier was, and that the status in the update is the app’s word, which is why it only filters the search and the courier row decides who can take an order.',
        nodes: ['courier', 'locs', 'live'],
        travel: [
          ['courier', 'locs'],
          ['locs', 'live', 'pos'],
        ],
        short: 'Positions',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Positions', value: '15,000/s' },
            { label: 'Oldest position used', value: '20 s' },
          ],
        },
        load: { locs: 56, live: 31 },
      },
      {
        title: 'Offer the order to one courier at a time',
        narration:
          'The sweeper claims the dispatch due time, moves it 10 minutes ahead and queues one dispatch job. The dispatcher searches the zone’s two buckets within 3 km of the store, 6 km once the order has waited 5 minutes, skips couriers already tried and offers the nearest in one transaction: the order gets offerTo and offerSeq plus 1, only if it is still preparing or ready, has no courier and offerSeq is still the one read; the courier gets the offer, only if available and holding no other offer. Then a key in the live store carries the offer to the courier’s next position update, and the dispatcher hides the job for 5 seconds. Each return reads the order: an accept removes the job, a decline or about 35 seconds without an answer ends the offer with a transaction on both rows and the next courier is tried. Accepting is one transaction through the Order API that checks offerSeq on both rows.',
        tradeoff:
          'Offering to several couriers at once is faster and leaves the ones who said yes with nothing. One at a time costs up to about 35 seconds per courier who does not answer, and 77% of offers are accepted. The job message is the timer, so a dispatcher that crashes loses nothing: the message returns by itself. The cost is a message received many times by design, which makes its receive count a weak guard against a poison job.',
        nodes: ['sweeper', 'dispatch', 'live', 'db', 'courier', 'orders'],
        travel: [
          ['sweeper', 'dispatch', 'job'],
          ['dispatch', 'live', 'geo'],
          ['dispatch', 'db'],
          ['courier', 'orders'],
        ],
        short: 'Offer',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Dispatch receives', value: '250/s' },
            { label: 'Offers accepted', value: '77%' },
          ],
        },
        load: { sweeper: 10, dispatch: 6, live: 31, db: 19, orders: 30 },
      },
      {
        title: 'A rainy Friday dinner',
        narration:
          'Orders jump to 80 a second for an hour while couriers stay at 75,000, enough for about 62 a second, counting half the orders as paired. Searches start to come back empty. The dispatcher counts searches and empty searches per zone and minute in the live store, and the Catalog and Order APIs read those counts every 10 seconds; above 50% empty in the last 2 minutes the catalog adds 10 minutes to the zone’s estimates and marks it busy, and above 80% the zone takes no new orders until it falls under 60%, or until fewer than 20 searches are left in those 2 minutes, which is how a paused zone reopens once its waiting orders are gone. A waiting order is searched again every 15 seconds and costs no table writes. A second order from the same store, with a drop-off within 2 km of the first, is offered to the courier already heading there, only if that courier still holds that one order, not yet picked up, and no open offer. The dispatcher looks for that courier before every search, so a waiting order pairs as soon as a courier accepts another order from its store. An order with no courier after 15 minutes is cancelled and its hold released.',
        tradeoff:
          'Taking every order and letting them queue would fill the 15-minute cancellations with food already packed. Refusing at the door costs sales the business could have made later, and the pressure figure is approximate and best effort. Pairing orders makes the second one 5 to 10 minutes later than a courier of its own, and gives the courier two drops for one pickup.',
        nodes: ['customer', 'catalog', 'orders', 'dispatch', 'live', 'db'],
        travel: [
          ['dispatch', 'live', 'geo'],
          ['dispatch', 'db'],
          ['catalog', 'live'],
          ['orders', 'live'],
          ['customer', 'orders'],
        ],
        short: 'Surge',
        metrics: {
          requestsPerSecond: '20.5K',
          p95Latency: '110 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Orders placed', value: '80/s' },
            { label: 'Deliverable', value: '~62/s', alert: true },
          ],
        },
        load: { catalog: 53, orders: 52, dispatch: 39, live: 45, db: 38 },
        traffic: [{ edge: ['dispatch', 'live'], kind: 'heavy' }],
      },
      {
        title: 'Pick up, track, deliver and capture',
        narration:
          'The courier picks up the bag, and the order moves from ready to picked_up with a check due in 15 minutes, removing storeOpen so it leaves the store’s index. The customer’s app reads the order every 5 seconds; the Order API reads the row and the courier’s position key and answers with the position, its age and an estimate refreshed at most every 30 seconds. At the door the courier marks it delivered: one transaction sets delivered, the amount to capture, the sum of the supplied lines and fees, and a due time of now, and frees the courier. The sweeper queues the capture and a payment worker captures that amount under orderId:capture.',
        tradeoff:
          'Pushing positions over a socket would be lighter at scale; reading every 5 seconds is 4,800 requests a second and needs nothing new. Capturing after delivery means a card can fail after the goods have been handed over, which the hold makes rare: the provider already reserved the money.',
        nodes: ['courier', 'customer', 'orders', 'live', 'db', 'sweeper', 'pay', 'provider'],
        travel: [
          ['courier', 'orders'],
          ['customer', 'orders'],
          ['orders', 'live'],
          ['orders', 'db', 'txn'],
          ['sweeper', 'pay', 'job'],
          ['pay', 'provider', 'key'],
        ],
        short: 'Deliver',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '90 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Tracking reads', value: '4,800/s' },
            { label: 'Captures', value: '40/s' },
          ],
        },
        load: { orders: 30, live: 31, db: 19, sweeper: 10, pay: 8 },
      },
      {
        title: 'A zone goes down',
        narration:
          'An Availability Zone is lost at the dinner peak. 8 of 24 Order API tasks go, and 16 carry 7,250 requests a second at 45%; 10 of 15 catalog tasks carry 4,000 at 40%; 6 of 9 location tasks carry 15,000 positions at 83%. Every connection through that zone’s load balancer nodes breaks, and the apps retry; for the minutes of the failover the error share passes the 0.04% page threshold, and API errors pages. Live store primaries in the zone fail over to replicas, typically in a few seconds and sometimes in tens of seconds counting detection, and positions written in that gap are lost; couriers send new ones within 5 seconds of writes resuming. The two sweepers run in different zones, so at most one goes, and the other keeps claiming without a gap. The catalog and Order API tasks that remain keep reading zone pressure from the live store every 10 seconds. The tables and queues are regional.',
        tradeoff:
          'Keeping a third of every API and location fleet spare, half again as many tasks as two zones need for the surge, is the price of a zone loss without late answers, and the same margin carries deploys, which start new tasks before stopping old ones. Two sweepers cost a few claims that lose their condition; one would leave holds and offers waiting while it restarts.',
        nodes: ['customer', 'courier', 'locs', 'catalog', 'orders', 'live', 'db', 'sweeper'],
        travel: [
          ['courier', 'locs'],
          ['locs', 'live', 'pos'],
          ['customer', 'orders'],
          ['orders', 'db', 'txn'],
        ],
        short: 'Lose a zone',
        metrics: {
          requestsPerSecond: '11K',
          p95Latency: '100 ms',
          errorRate: '0.08%',
          healthy: '16 / 24',
          alerts: ['healthy'],
          custom: [{ label: 'Location CPU', value: '83%' }],
        },
        load: { catalog: 40, orders: 45, locs: 83, live: 31, db: 19, sweeper: 20 },
      },
    ],
  },
  flows: [
    {
      id: 'browse',
      title: 'A customer browses nearby stores and a store’s items',
      kind: 'sync',
      summary:
        'Lena opens the app at home. The catalog finds the stores within 8 km in memory, confirms them with travel times from its cell cache, and then serves the dairy page of one store from its 10-second page cache.',
      runsOn:
        'Application Load Balancer with AWS WAF → Catalog API on ECS Fargate → route service → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'Customer app', service: 'Phone' },
        { id: 'catalog', label: 'Catalog API', service: 'ALB + ECS Fargate' },
        { id: 'route', label: 'Route service', service: 'Internal ALB + ECS' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'stock', label: 'Stock table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'catalog',
          label: 'GET /stores?lat=52.37&lng=4.89',
          note: 'With Lena’s token. The firewall limits requests per user and address.',
        },
        {
          from: 'catalog',
          to: 'catalog',
          label: 'stores within 8 km of the point, from memory: 34',
          note: 'Every task holds all 20,000 stores, reloaded every 60 seconds, so this costs no call at all. Paused stores, closed ones and stores at their maxOpen are left out.',
        },
        {
          from: 'catalog',
          to: 'route',
          label: 'matrix: cell c81 to 34 stores, 300 ms limit',
          note: 'Only on a miss in this task’s cache for the 500 m cell, which then keeps the answer 10 minutes. After 300 ms the task uses the straight-line distance at 15 km/h instead.',
        },
        {
          from: 'catalog',
          to: 'live',
          label: 'HGETALL zones:{minute} for the last 3 minutes',
          note: 'Read every 10 seconds per task, not per request: searches and empty searches per zone. This zone found a courier in 92% of its searches, so it is not busy. If the read fails, the zone counts as not busy.',
          style: 'async',
        },
        {
          from: 'catalog',
          to: 'app',
          label: '200 [12 stores, s4471 in 28 min, ...]',
          note: 'Estimate = store prep minutes + 10 minutes for a courier + travel time. Stores over 60 minutes are not shown.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'catalog',
          label: 'GET /stores/s4471/items?category=dairy',
          note: 'The task looks for s4471#dairy in its own cache, at most 10 seconds old.',
        },
        {
          from: 'catalog',
          to: 'stock',
          label: 'Query s4471, begins_with(sk, "dairy#"), eventually consistent',
          note: 'Only on a miss: about 200 rows of 100 bytes, 20 KB, 2.5 read units. Under the 1 MB page limit with room to spare.',
        },
        {
          from: 'catalog',
          to: 'app',
          label: '200 [items, inStock per item, cursor]',
          note: 'An item is in stock while available is above 0. The answer can be 10 seconds behind the table, and the order transaction is the real check.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'place',
      title: 'An order is placed, the stock reserved and the card held',
      kind: 'sync',
      summary:
        'Lena orders 8 lines from store s4471. One transaction writes the order, reserves every line and a store slot; the sweeper queues the hold and a payment worker holds 41.80 under the key o73:hold. The app’s retry after a lost answer finds the same order.',
      runsOn:
        'ALB → Order API on ECS Fargate → Amazon DynamoDB → sweeper on ECS Fargate → Amazon SQS → payment workers on ECS Fargate → payment provider',
      participants: [
        { id: 'app', label: 'Customer app', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate, 2 tasks' },
        { id: 'pay', label: 'Payment workers', service: 'SQS + ECS Fargate' },
        { id: 'provider', label: 'Provider', service: 'Outside AWS' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /orders {s4471, 8 lines, idempotencyKey k9}',
          note: 'orderId o73 = hash(customer, k9). The Order API checks that the zone is not paused, from the pressure it reads every 10 seconds.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'TransactWriteItems: Put o73 IF not exists; 8 × stock ADD available -q, held +q, ver 1 IF available >= q; store ADD open 1 IF status = open AND open < maxOpen',
          note: 'Ten items, about 22 write units. The order starts authorizing, payment hold_pending, dueAt now, dueKind hold, dueShard = hash(o73) mod 16, claims 0. Any failed condition cancels all of it, and the answer names the lines or the store that failed; a conflict on the store row is retried up to 3 times with jitter, then answered 503 with Retry-After.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {o73, status: authorizing}',
          note: 'The answer is lost on a weak signal, so the app repeats the request with k9. The order condition fails, the API reads o73, finds the same body and answers 200 with it. A different body with k9 would be a 422.',
          style: 'reply',
        },
        {
          from: 'sweeper',
          to: 'db',
          label:
            'Query due index shard 5, dueAt <= now; UpdateItem o73 SET dueAt = placedAt + 10 min, dueKind holdDeadline, ADD claims 1 IF dueAt = :read',
          note: 'At most 2 seconds after the commit, plus the index’s lag. Two sweepers query every shard; only one claim can move this due time.',
        },
        {
          from: 'sweeper',
          to: 'pay',
          label: 'SendMessage {o73, hold}',
          note: 'A sweeper that is stopped finishes its sends first. Only a crash between the claim and the send loses the job; then the hold deadline cancels the order 10 minutes after placement with its stock returned, and it counts as a late hold.',
          style: 'async',
        },
        {
          from: 'pay',
          to: 'provider',
          label: 'authorize 41.80, card token, key o73:hold, 3 s limit',
          note: 'The worker read o73 first, payment hold_pending. Before the call it sets the message’s visibility to the 3-second call limit plus its next retry delay, so a slow call is never retried while it is still running, and a worker that hangs or dies still leaves a retry behind it.',
        },
        {
          from: 'provider',
          to: 'pay',
          label: '200 approved, holdId h55',
          note: 'Had the call timed out, the next try would use the same key, and the provider would answer with the one hold it made, if it made one.',
          style: 'reply',
        },
        {
          from: 'pay',
          to: 'db',
          label:
            'UpdateItem o73 SET status awaiting_store, storeOpen = s4471, payment held h55, dueAt = now + 5 min, dueKind store, claims 0 IF status = authorizing',
          note: 'Then the message is deleted. 4 seconds after the order, Lena’s app sees awaiting_store. A declined card is a transaction instead: cancelled, the stock and the store slot returned, the same condition.',
        },
      ],
    },
    {
      id: 'store-accept',
      title: 'The store accepts, packs and marks a line short',
      kind: 'sync',
      summary:
        'Store s4471’s tablet sees o73 within 10 seconds, staff accept with a ready time of 12 minutes, and dispatch becomes due. When they pack, one yogurt of two is missing: the line is supplied at 1 and the item is hidden until the shelf is counted.',
      runsOn: 'ALB → Order API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'tablet', label: 'Store app', service: 'Tablet' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'orders', label: 'Orders', service: 'DynamoDB + byStore index' },
        { id: 'stock', label: 'Stock and stores', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'tablet',
          to: 'api',
          label: 'GET /stores/me/orders (every 10 s)',
          note: 'The store comes from the staff token. Staff of one store can read and act only on orders of that store.',
        },
        {
          from: 'api',
          to: 'orders',
          label: 'Query byStore s4471',
          note: 'A sparse index: an order is in it only while it is open for the store, from awaiting_store until pickup or cancel. It projects keys, status, courierId, readyBy and the drop-off point, so other changes do not write it. The lines of a new order come from one GetItem when the tablet opens it, about 40 a second, counted in the store reads of the order table.',
        },
        {
          from: 'tablet',
          to: 'api',
          label: 'POST /orders/o73/accept {readyInMinutes: 12}',
          note: 'Two staff tap accept at once; both requests carry the same order.',
        },
        {
          from: 'api',
          to: 'orders',
          label:
            'UpdateItem o73 SET status preparing, readyBy, dispatchStartedAt = now, dueAt = now, dueKind dispatch, claims 0 IF status = awaiting_store',
          note: 'One wins. The second fails the condition, the API reads the row, sees preparing and answers 200: a repeat of an accept is not an error. Courier search can start before the bag is ready, since a courier needs minutes to arrive.',
        },
        {
          from: 'tablet',
          to: 'api',
          label: 'POST /orders/o73/ready {yogurt: 1 of 2, others in full}',
          note: 'The amount to capture drops by one yogurt. Lena sees the short line at once.',
        },
        {
          from: 'api',
          to: 'stock',
          label:
            'TransactWriteItems: o73 SET status ready, supplied IF status = preparing; 7 × stock ADD held -q, ver 1; yogurt ADD held -2, ver 1, SET available = 0 in one update; store ADD open -1',
          note: 'The yogurt’s available goes to 0 because the shelf had fewer than the record said; a recount sets it back to the count minus held, conditional on the row’s ver. A conflict on the store row is retried up to 3 times with jitter, then the tablet gets a 503 and repeats the tap.',
        },
        {
          from: 'api',
          to: 'tablet',
          label: '200 {o73 ready}',
          note: 'The order stays in the store’s list until the courier picks it up.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'offer-accept',
      title: 'A courier is offered the order and accepts',
      kind: 'queue',
      summary:
        'The sweeper queues dispatch for o73. The dispatcher finds courier c12 1.1 km from the store and offers the order in one transaction on both rows; c12 sees it on the next position update and accepts with the offer’s number.',
      runsOn:
        'Sweeper → Amazon SQS → dispatcher on ECS Fargate → ElastiCache for Valkey and Amazon DynamoDB → location service and Order API',
      participants: [
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate' },
        { id: 'disp', label: 'Dispatcher', service: 'SQS + ECS Fargate' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'app', label: 'Courier app', service: 'Phone' },
        { id: 'api', label: 'Order and location APIs', service: 'ALB + ECS Fargate' },
      ],
      steps: [
        {
          from: 'sweeper',
          to: 'db',
          label:
            'UpdateItem o73 SET dueAt = dispatchStartedAt + 10 min, dueKind late IF dueAt = :read',
          note: 'The claim. The sweeper that wins it publishes one DispatchStarted, the denominator of the courier objective, then sends one dispatch job.',
        },
        {
          from: 'disp',
          to: 'db',
          label: 'GetItem o73 ConsistentRead',
          note: 'preparing, no courier, no open offer, offerSeq 0, waited 4 seconds. A job for an order that is no longer waiting for a courier is deleted.',
        },
        {
          from: 'disp',
          to: 'live',
          label:
            'GEOSEARCH geo:z118:{now and previous bucket} FROMLONLAT BYRADIUS 3 km ASC COUNT 10',
          note: 'Two commands. Before searching, the dispatcher looks for a courier already heading to s4471 with one order, through the byStore index. That lookup runs before every search, on each receive that finds the order without an offer: one byStore query, half a read unit, skipping couriers in tried, so a waiting order pairs as soon as a courier accepts another order from its store; none here. The search is added to the task’s own tally for zone z118, which it writes to the live store every 10 seconds.',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'TransactWriteItems: o73 SET offerTo c12, offerSeq 1, offerExpiresAt now+30s IF status IN (preparing, ready) AND attribute_not_exists(courierId) AND offerSeq = 0; c12 SET offerOrderId o73, offerSeq 1 IF status = available AND attribute_not_exists(offerOrderId)',
          note: 'If c12’s condition fails, because it took another order or holds another offer, the dispatcher tries the next of the 10, up to 3. The two conditions together are what keep a courier to one offer and an order to one courier.',
        },
        {
          from: 'disp',
          to: 'live',
          label: 'SET offer:c12 {o73, offerSeq 1, expiresAt} EX 35; ChangeMessageVisibility 5 s',
          note: 'The key is written after the commit and can be lost; then c12 never sees the offer and it ends unanswered. The job comes back every 5 seconds to look at the order.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /couriers/me/location → 200 {offer o73, offerSeq 1, expiresAt}',
          note: 'At most 5 seconds after the offer. The app shows the time left from expiresAt.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /offers/o73/accept {offerSeq: 1}',
          note: 'Accepted 9 seconds after the offer.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'TransactWriteItems: o73 SET courierId c12, dueAt = now + 30 min, dueKind pickup REMOVE offerTo IF status IN (preparing, ready) AND offerTo = c12 AND offerSeq = 1; c12 SET status busy, ADD orders o73, toPickUp o73, SET pickupStoreId s4471 REMOVE offerOrderId IF offerOrderId = o73 AND offerSeq = 1',
          note: 'The 10-minute late check no longer fires, because the due time moved. A courier accepting after the offer was ended, or after a cancel, which removes offerTo and adds 1 to offerSeq, gets 409. The next return of the job finds a courier and deletes the job.',
        },
      ],
    },
    {
      id: 'decline-timeout',
      title: 'One courier declines, the next does not answer, the third accepts',
      kind: 'queue',
      summary:
        'Order o80 is offered to c3, who declines; to c7, whose phone is in a pocket for 30 seconds; and to c19, who accepts. One job message carries the whole search, and every step is a transaction on offerSeq.',
      runsOn:
        'Amazon SQS → dispatcher on ECS Fargate → Amazon DynamoDB and ElastiCache for Valkey; Order API on ECS Fargate',
      participants: [
        { id: 'queue', label: 'Dispatch queue', service: 'Amazon SQS' },
        { id: 'disp', label: 'Dispatcher', service: 'ECS Fargate' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
      ],
      steps: [
        {
          from: 'api',
          to: 'db',
          label:
            'c3 declines: TransactWriteItems o80 REMOVE offerTo, ADD tried c3 IF offerTo = c3 AND offerSeq = 1; c3 REMOVE offerOrderId IF offerOrderId = o80 AND offerSeq = 1',
          note: 'No message is sent: the dispatcher looks at the order every 5 seconds while an offer is open, so a decline is picked up within 5 seconds and there is no second write to lose.',
        },
        {
          from: 'queue',
          to: 'disp',
          label: 'receive o80 (5 s later)',
          note: 'The order has no open offer and no courier: search again, skipping c3.',
        },
        {
          from: 'disp',
          to: 'db',
          label: 'offer to c7: offerSeq 2 IF offerSeq = 1 (both rows, as before)',
          note: 'The offer key for c7 is written and the job hidden 5 seconds at a time.',
        },
        {
          from: 'queue',
          to: 'disp',
          label: 'receive o80 at 35 s: now > offerExpiresAt + 2 s',
          note: 'c7 never answered. The 2 seconds absorb the difference between task clocks; times only decide when the dispatcher acts, and the conditions on offerSeq decide who wins.',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'TransactWriteItems: o80 REMOVE offerTo, ADD tried c7 IF offerTo = c7 AND offerSeq = 2; c7 REMOVE offerOrderId IF offerOrderId = o80 AND offerSeq = 2',
          note: 'If c7’s accept landed first, this fails, the dispatcher rereads o80, finds c7 as its courier and deletes the job. Whichever write lands first decides; an accept a few seconds past 30 can still win.',
        },
        {
          from: 'disp',
          to: 'live',
          label: 'DEL offer:c7; GEOSEARCH; offer to c19 with offerSeq 3',
          note: 'c19 accepts 7 seconds later through the Order API with offerSeq 3. The order waited 52 seconds for a courier.',
        },
        {
          from: 'disp',
          to: 'queue',
          label: 'DeleteMessage on the next receive',
          note: 'A job whose order has a courier is done. Its receive count is high by design: it was received about 10 times, under the 250 the dead-letter policy allows.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'track',
      title: 'The customer follows the courier on the map',
      kind: 'sync',
      summary:
        'c12 has picked up o73 and rides toward Lena. Her app reads the order every 5 seconds; each answer carries c12’s last position and its age, and an estimate the Order API refreshes at most every 30 seconds.',
      runsOn:
        'Courier app → location service on ECS Fargate → ElastiCache for Valkey; customer app → Order API on ECS Fargate → DynamoDB and ElastiCache',
      participants: [
        { id: 'courier', label: 'Courier app', service: 'Phone' },
        { id: 'locs', label: 'Location service', service: 'ALB + ECS Fargate' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'app', label: 'Customer app', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Orders', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'courier',
          to: 'locs',
          label: 'POST /couriers/me/location {lat, lng, zone, status busy}',
          note: 'Every 5 seconds. The courier id comes from the token.',
        },
        {
          from: 'locs',
          to: 'live',
          label: 'SET pos:c12 {lat, lng, t} EX 60; GET offer:c12',
          note: 'Busy, so not added to the zone’s set. Two commands, pipelined. An error is dropped and the app does not resend.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'GET /orders/o73',
          note: 'Every 5 seconds while a courier carries the order.',
        },
        {
          from: 'api',
          to: 'db',
          label: 'GetItem o73 (eventually consistent)',
          note: 'Half a read unit. The API checks that o73 belongs to Lena and reads courierId c12.',
        },
        {
          from: 'api',
          to: 'live',
          label: 'GET pos:c12, GET eta:o73',
          note: 'The position is 3 seconds old. The estimate key has expired, so this task asks the route service for c12 to the drop-off and writes eta:o73 with a 30-second expiry.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {picked_up, position, age 3 s, eta 7 min}',
          note: 'A position older than 30 seconds is shown as last seen, not as live, and every answer with an age over 15 seconds or no position at all counts as stale in the objective.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'deliver-capture',
      title: 'The order is delivered and the card captured once',
      kind: 'queue',
      summary:
        'c12 marks o73 delivered. One transaction records it with the amount to capture and frees the courier; the sweeper queues the capture and a payment worker captures 39.60, the supplied lines and fees, under o73:capture.',
      runsOn:
        'Order API on ECS Fargate → Amazon DynamoDB → sweeper → Amazon SQS → payment workers on ECS Fargate → payment provider',
      participants: [
        { id: 'courier', label: 'Courier app', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate' },
        { id: 'pay', label: 'Payment workers', service: 'SQS + ECS Fargate' },
        { id: 'provider', label: 'Provider', service: 'Outside AWS' },
      ],
      steps: [
        {
          from: 'courier',
          to: 'api',
          label: 'POST /orders/o73/delivered',
          note: 'The courier comes from the token. The request names no amount: the API computes it from the supplied lines and fees on the row.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'TransactWriteItems: o73 SET status delivered, payment capture_pending 39.60, dueAt now, dueKind capture IF status = picked_up AND courierId = c12; c12 DELETE orders o73, SET status available REMOVE pickupStoreId IF size(orders) = 1 AND contains(orders, o73)',
          note: 'The API read c12 first and found one order. Had c12 carried a second, it would send the other write instead, c12 DELETE orders o73 IF size(orders) = 2 AND contains(orders, o73), and c12 would stay busy: a condition applies to the whole item and fails the whole transaction. A repeat after a lost answer fails the condition, finds delivered and gets 200. The pickup write already removed storeOpen, so the order left the store’s index then.',
        },
        {
          from: 'sweeper',
          to: 'db',
          label:
            'UpdateItem o73 SET dueAt = now + 1 h, dueKind capture, ADD claims 1 IF dueAt = :read',
          note: 'The claim. The hour is a backstop: if the job is lost or dead-lettered, the sweeper sends it again an hour later. Captures and voids are not parked after 5 claims like other kinds: one still pending 24 hours after the delivery, past the workers’ 23-hour stop, is parked for finance. A second copy is harmless under the same key, and in a long outage the backstop adds one copy an hour, each stopping at the same 23 hours.',
        },
        {
          from: 'sweeper',
          to: 'pay',
          label: 'SendMessage {o73, capture}',
          note: 'At most a few seconds after the delivery.',
          style: 'async',
        },
        {
          from: 'pay',
          to: 'provider',
          label: 'capture h55, 39.60, key o73:capture',
          note: 'Never above the held 41.80. The provider captures a hold at most once, and the key makes a repeat answer with the first result.',
        },
        {
          from: 'provider',
          to: 'pay',
          label: '200 captured',
          note: 'On a timeout the worker retries the same key after 30 seconds, doubling to 15 minutes, until 23 hours after the delivery, inside the 24 hours the provider keeps keys. Every copy of the job stops at that same time.',
          style: 'reply',
        },
        {
          from: 'pay',
          to: 'db',
          label: 'UpdateItem o73 SET payment captured REMOVE dueAt IF payment = capture_pending',
          note: 'The order leaves the due index. A duplicate job finds captured and deletes its message without a call.',
        },
      ],
    },
    {
      id: 'cancel',
      title: 'The customer cancels before pickup and the hold is released',
      kind: 'sync',
      summary:
        'Lena cancels o91 while it is preparing and courier c40 holds an open offer for it. One transaction cancels the order, returns the stock and the store slot, and ends the offer; the sweeper then queues the void.',
      runsOn:
        'Order API on ECS Fargate → Amazon DynamoDB → sweeper → Amazon SQS → payment workers on ECS Fargate → payment provider',
      participants: [
        { id: 'app', label: 'Customer app', service: 'Phone' },
        { id: 'api', label: 'Order API', service: 'ALB + ECS Fargate' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate' },
        { id: 'pay', label: 'Payment workers', service: 'SQS + ECS Fargate' },
        { id: 'provider', label: 'Provider', service: 'Outside AWS' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /orders/o91/cancel',
          note: 'Allowed in awaiting_store, preparing and ready. In authorizing it is a 409 with retry in a few seconds; after pickup it is a 409.',
        },
        {
          from: 'api',
          to: 'db',
          label: 'GetItem o91 ConsistentRead: preparing, offerTo c40, offerSeq 2',
          note: 'The cancel is built from what it reads, so its conditions repeat what it read.',
        },
        {
          from: 'api',
          to: 'db',
          label:
            'TransactWriteItems: o91 SET cancelled, payment void_pending, dueAt now, dueKind void, REMOVE offerTo, storeOpen, ADD offerSeq 1 IF status = preparing AND offerSeq = 2 AND attribute_not_exists(courierId); 6 × stock ADD available +q, held -q, ver 1; store ADD open -1; c40 REMOVE offerOrderId IF offerOrderId = o91 AND offerSeq = 2',
          note: 'If c40 accepts first, the condition fails, the API reads the order and c40 again and builds the cancel with c40 as courier, freeing c40 in the same transaction with the write that matches the order count it read: available if o91 was its only order, otherwise only o91 removed. Up to 3 rounds, then a 409 and the app retries. Once packed (ready), neither the stock nor the slot is returned, because packing already gave the slot back: the store puts the goods back with a receipt.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {o91 cancelled}',
          note: 'A repeated cancel reads cancelled and answers 200.',
          style: 'reply',
        },
        {
          from: 'sweeper',
          to: 'pay',
          label: 'claim (dueAt + 1 h), SendMessage {o91, void}',
          note: 'The same claim as for a capture, with the same hourly backstop.',
          style: 'async',
        },
        {
          from: 'pay',
          to: 'provider',
          label: 'void h61, key o91:void',
          note: 'Had the hold never been answered, the worker would first repeat the hold under o91:hold, which returns the hold the provider made or makes it now, and then void it, so a hold the system lost track of is still released.',
        },
        {
          from: 'pay',
          to: 'db',
          label: 'UpdateItem o91 SET payment voided REMOVE dueAt IF payment = void_pending',
          note: 'Lena is never charged for o91.',
        },
      ],
    },
    {
      id: 'surge',
      title: 'A dinner surge: a busy zone, a paired order and a cancellation at 15 minutes',
      kind: 'queue',
      summary:
        'Rain on a Friday: zone z118 finds nobody in 85% of its searches. New orders there are refused at the door, a second order from s4471 rides with a courier already going there, and one order that never found a courier is cancelled at 15 minutes with its hold released.',
      runsOn:
        'Dispatcher on ECS Fargate → ElastiCache for Valkey and Amazon DynamoDB; Catalog and Order APIs on ECS Fargate; sweeper on ECS Fargate',
      participants: [
        { id: 'disp', label: 'Dispatcher', service: 'SQS + ECS Fargate' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
        { id: 'api', label: 'Catalog and Order APIs', service: 'ALB + ECS Fargate' },
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate' },
        { id: 'app', label: 'Customer app', service: 'Phone' },
      ],
      steps: [
        {
          from: 'disp',
          to: 'live',
          label: 'GEOSEARCH empty; tally z118 search and empty; ChangeMessageVisibility 15 s',
          note: 'A search that finds nobody writes nothing to the tables; the order waits for its job to return. Each task writes its tallies to the hash zones:{minute} with HINCRBY every 10 seconds, so the counters cost a few commands per task, not two per search.',
        },
        {
          from: 'api',
          to: 'live',
          label: 'every 10 s per task: HGETALL the last 3 minutes',
          note: 'z118: 85% of searches empty over the last 2 minutes, with at least 20 searches. Above 50% the zone’s estimates get 10 more minutes and a busy flag; above 80% it is paused until it falls under 60%, or until the 2 minutes hold fewer than 20 searches, which counts as not busy.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /orders in z118 → 409 {reason: zone busy, retryAfter}',
          note: 'Refused before any write. If the live store cannot be read, the API treats the zone as not busy, so an outage of the counters never refuses healthy orders.',
          style: 'reply',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'o95 from s4471: Query byStore s4471 → o88 with c12, not picked up, and its drop-off from the projection; offer o95 to c12 IF size(orders) = 1 AND size(toPickUp) = 1 AND pickupStoreId = s4471 AND attribute_not_exists(offerOrderId)',
          note: 'o95’s drop-off is 1.4 km from o88’s, under 2 km, and both are ready within 10 minutes of each other. c12’s accept repeats size(toPickUp) = 1 and the store next to offerSeq, so an accept after c12 picked up o88 gets 409 and nobody rides back to the store; here it passes and c12 carries both. A courier holds at most two orders.',
        },
        {
          from: 'sweeper',
          to: 'db',
          label: 'o97 at 10 min: claim late (publish CourierLate); at 15 min: claim the deadline',
          note: 'The 10-minute claim counts the order late in the objective. At 15 minutes the sweeper queues a deadline job for the dispatcher.',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'TransactWriteItems: o97 SET cancelled (no courier), payment void_pending, dueAt now, dueKind void, REMOVE offerTo, storeOpen, ADD offerSeq 1 IF status = :readStatus AND attribute_not_exists(courierId) AND offerSeq = :read; an open offer’s courier REMOVE offerOrderId IF offerOrderId = o97 AND offerSeq = :read; only if it read preparing, stock back and store ADD open -1 (packing already gave the slot back)',
          note: 'An accept that lands first wins, and the deadline job then deletes itself. Otherwise the void follows through the sweeper and the customer’s app shows the cancel on its next read of the order. The order leaves the store’s list on the tablet’s next poll, within 10 seconds, and the tablet shows an order that left without a pickup as cancelled, so the bag is handed to nobody.',
        },
      ],
    },
    {
      id: 'courier-fails',
      title:
        'A courier goes silent: before pickup the order is offered again, after pickup it goes to support',
      kind: 'scheduled',
      summary:
        'Courier c55 accepted o102 and then dropped off the map. 30 minutes after the accept, the pickup deadline finds no recent position and gives the order back to dispatch. Courier c60 picked up o110 and went silent; the 15-minute check finds no position, a second check 3 minutes later neither, and the order moves to exception.',
      runsOn:
        'Sweeper on ECS Fargate → Amazon SQS → dispatcher on ECS Fargate → ElastiCache and DynamoDB',
      participants: [
        { id: 'sweeper', label: 'Sweeper', service: 'ECS Fargate' },
        { id: 'disp', label: 'Dispatcher', service: 'SQS + ECS Fargate' },
        { id: 'live', label: 'Live store', service: 'ElastiCache for Valkey' },
        { id: 'db', label: 'Order tables', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'sweeper',
          to: 'disp',
          label: 'o102 pickup due: claim (dueAt + 60 s lease), send deadline job',
          note: 'A lease: if the job does not move the order within 60 seconds, the next claim sends it again. After 5 claims without progress the sweeper parks the order and counts it.',
        },
        {
          from: 'disp',
          to: 'live',
          label: 'GET pos:c55 → none',
          note: 'No position for more than 60 seconds. Had c55 been within 300 m of the store, waiting for a slow bag, the deadline would move 10 minutes, up to 60 minutes after the accept, and then the order would go to exception, where the agent’s resolution frees the courier row, returns the held units and gives back the store slot if it was not packed.',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'TransactWriteItems: o102 REMOVE courierId, ADD tried c55, SET dispatchStartedAt = now, dueAt now, dueKind dispatch, claims 0 IF courierId = c55 AND status IN (preparing, ready); c55, read first with one order: DELETE orders o102, toPickUp o102, SET status available REMOVE pickupStoreId IF size(orders) = 1 AND contains(orders, o102)',
          note: 'Had c55 carried two orders, the courier part would only delete o102, IF size(orders) = 2 AND contains(orders, o102): a condition applies to the whole item and fails the whole transaction, so the dispatcher reads the courier and sends the one write that matches what it read. The order starts a new dispatch with its own 15 minutes. If c55 turns up and taps pickup, it gets 409. The store sees the new courier’s name.',
        },
        {
          from: 'sweeper',
          to: 'disp',
          label: 'o110 check due 15 min after pickup',
          note: 'Every order on the road is checked every 15 minutes, and at 60 minutes after pickup it goes to exception whatever the position says.',
        },
        {
          from: 'disp',
          to: 'live',
          label: 'GET pos:c60 → none; set the next check in 3 minutes; again none',
          note: 'A miss means no position in the 60 seconds before that check, so two misses 3 minutes apart show silence in both of those minutes, not that nothing came in between. A courier who reported only in between still goes to exception, and the agent clears it.',
        },
        {
          from: 'disp',
          to: 'db',
          label:
            'UpdateItem o110 SET status exception, dueAt = now + 4 h, dueKind exception IF status = picked_up AND courierId = c60',
          note: 'The goods are with c60, so nobody else can bring them. The customer’s app shows the exception on its next read of the order, and an agent decides: a new order from the store, or a cancel with the hold released. No capture happens in exception, and an order still in exception after 4 hours is parked and counted. The agent’s resolution frees the courier row and, for an order that never left the store, returns the held units and gives back the store slot.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'Which stores can deliver in time?',
      options: [
        {
          name: 'Straight-line radius only',
          pros: 'Instant and needs no outside service.',
          cons: 'Rivers, motorways and traffic make it promise deliveries it cannot keep, or hide ones it could.',
        },
        {
          name: 'Travel time to every store',
          pros: 'Accurate for every address.',
          cons: 'Thousands of routing lookups per browse are slow and expensive.',
        },
        {
          name: 'Radius prefilter in memory, then a travel-time matrix cached per cell',
          pros: 'Accurate on a short list of a few dozen stores, and one matrix call serves every address in a 500 m cell for 10 minutes.',
          cons: 'The ends of a cell share one answer, and traffic shows up 10 minutes late.',
        },
      ],
      choice:
        'Keep every store in each catalog task’s memory, take those within 8 km, and confirm them with one matrix call cached per 500 m cell for 10 minutes. The estimate is prep minutes plus 10 minutes for a courier, 20 in a busy zone, plus travel. If the route service takes more than 300 ms, fall back to the straight-line distance at 15 km/h, which shows fewer stores rather than none.',
    },
    {
      question: 'How do we avoid selling a unit twice?',
      options: [
        {
          name: 'Distributed lock per item and store',
          pros: 'Works across separate stores for stock and orders.',
          cons: 'A lock service, lease timeouts and stuck locks to handle, and an 8-line order takes 8 locks.',
        },
        {
          name: 'Conditional subtraction in the order’s transaction',
          pros: 'The table applies “only if enough units remain” to every line at once and rolls back the whole basket on any failure.',
          cons: 'At most 100 items per transaction, so at most 50 lines, and a transaction costs double write units.',
        },
        {
          name: 'Soft reservation with a time limit at add to cart',
          pros: 'The customer knows early that the item is theirs.',
          cons: 'Abandoned carts hold stock that others could buy, and every hold needs an expiry job.',
        },
      ],
      choice:
        'One transaction per order: put the order if it does not exist, subtract each line from available and add it to held only if available covers it, and take one of the store’s open slots only if the store is open and below maxOpen. Conditions in DynamoDB compare values and cannot subtract one attribute from another, which is why available is stored on its own rather than computed from a shelf count minus held. A conflict cancel, usually on a busy store row, is retried up to 3 times with jitter and then answered 503 with Retry-After. All of a store’s rows share its partition key, and the load there is a normal shopping rate: a store taking an order a second writes about 32 units a second at placing and packing, far under a partition’s 1,000.',
    },
    {
      question: 'How do we keep availability fast at high read volume?',
      options: [
        {
          name: 'Query the stock table on every page',
          pros: 'Always current, and nothing to run.',
          cons: 'A featured store’s pages concentrate on one partition key and pass the 3,000 read units a partition serves.',
        },
        {
          name: 'A shared cache cluster with a short time to live',
          pros: 'Each page read once for all tasks.',
          cons: 'One more component to size and to fail, for reads the table can mostly serve.',
        },
        {
          name: 'A cache in each catalog task, 10 seconds per store and category',
          pros: 'No new component and no invalidation to race with. A hot page costs at most one query per task every 10 seconds.',
          cons: 'Each of 15 tasks reads a hot page separately, and a page can be 10 seconds behind the table.',
        },
        {
          name: 'Availability precomputed per map cell from stock changes',
          pros: 'One read per browse, already merged.',
          cons: 'Every stock change fans out to every cell a store reaches, and cells must be recomputed when travel times move.',
        },
      ],
      choice:
        'The cache in each task. The featured store’s 30 categories cost 30 × 15 ÷ 10 = 45 queries a second however many people open it, and the 40% of pages that still miss come to about 3,000 read units a second. Staleness is at most 10 seconds plus replication lag, and costs an occasional line that ran out at checkout; the order transaction is the real check. A shared cluster becomes worth it at about 10 times the stores.',
    },
    {
      question: 'How are stores and couriers indexed by location?',
      options: [
        {
          name: 'A geospatial index in the database for both',
          pros: 'One place for every location, durable.',
          cons: '15,000 durable writes a second for positions that are worthless 5 seconds later.',
        },
        {
          name: 'Stores in memory; couriers in geospatial sets per zone that expire',
          pros: 'Stores are few and still, so a scan of 20,000 in memory takes well under a millisecond. Couriers move, so they live in memory keys that expire as a whole.',
          cons: 'No history of positions, and a courier can only be found in the zone of their shift.',
        },
        {
          name: 'One long-lived geospatial set per city for couriers',
          pros: 'One query per search.',
          cons: 'The store can expire a key but not a member, so a courier who goes quiet stays until a cleanup job removes them, and a whole city’s writes sit on one shard.',
        },
      ],
      choice:
        'Stores in each catalog task’s memory, reloaded every 60 seconds. Couriers in geospatial sets keyed by zone and 10-second bucket that expire 30 seconds after their last write; a search reads the current and the previous bucket, so a position is at most 20 seconds old, and a quiet courier leaves without a job. A courier works one zone per shift, so a search reads 2 keys, and the busiest zone’s key takes a few hundred writes a second. Positions for the map are separate keys that expire 60 seconds after the last update.',
    },
    {
      question: 'How does an order move through its states without two owners?',
      options: [
        {
          name: 'Let each call set the status it wants',
          pros: 'Simple handlers.',
          cons: 'A late store accept can overwrite a cancel, and a repeated delivered can capture twice.',
        },
        {
          name: 'A workflow engine with one execution per order',
          pros: 'Timers, retries and the steps drawn in one place.',
          cons: 'A second store of state that must agree with the order row, and 1 million executions a day with timers of seconds.',
        },
        {
          name: 'A status on the order row, conditional writes and one due time',
          pros: 'Every transition names the state it leaves, so the first writer wins and the rest read the row. One sparse index and a sweeper fire every deadline.',
          cons: 'A sweeper to keep running, and deadlines that fire up to a few seconds late.',
        },
      ],
      choice:
        'Conditional writes on one row. authorizing → awaiting_store → preparing → ready → picked_up → delivered, with cancelled and exception on the side; each write is conditional on the status it leaves and on the fields it read (courierId, offerSeq), and a write built from a read repeats what it read in its condition. The order carries one due time with a kind. Two sweeper tasks query a sparse index over 16 shards every 2 seconds and claim each due order with SET dueAt = next IF dueAt = :read, which only one claim can pass, and the claim is also the retry timer. A handler that moves the order sets the next due time and resets claims; 5 claims without progress park the order for a person, except a capture or void, which is parked only once it is still pending 24 hours after the delivery or cancel.',
    },
    {
      question: 'How is a courier matched, and what happens on a decline or no answer?',
      options: [
        {
          name: 'Broadcast to every nearby courier, first to accept wins',
          pros: 'Fastest assignment.',
          cons: 'Couriers race for every order, most who say yes get nothing, and the nearest is rarely the one who wins.',
        },
        {
          name: 'One courier at a time, a timer per offer in a scheduler',
          pros: 'Fair to couriers, and the timer is explicit.',
          cons: 'One schedule per offer, created and deleted 50 times a second, and a scheduler with 60-second precision for a 30-second window.',
        },
        {
          name: 'One courier at a time, the job message as the timer',
          pros: 'No timers to create or delete, and a dispatcher that crashes loses nothing: the message comes back.',
          cons: 'A message is received many times by design, so its receive count is a weak poison guard, and the answer window is about 35 seconds rather than 30.',
        },
      ],
      choice:
        'One courier at a time with the message as the timer. An offer is a transaction on both rows: the order only if it is preparing or ready, has no courier and offerSeq is what was read, the courier only if available with no open offer. A paired offer replaces available with one order, not yet picked up, from this store, and its accept repeats that condition. An accept also requires preparing or ready, and every cancel removes offerTo, adds 1 to offerSeq and clears the courier’s offer in the same transaction, so a cancelled order can neither be offered nor accepted. The dispatcher hides the job 5 seconds at a time while the offer is open, so a decline is seen within 5 seconds with no second message; past offerExpiresAt plus 2 seconds it ends the offer with a transaction conditional on offerSeq, adds the courier to tried, and offers the next. The radius is 3 km, 6 km after 5 minutes. A search that finds nobody hides the job 15 seconds. At 15 minutes the deadline cancels the order, unless an accept lands first.',
    },
    {
      question: 'How is the delivery time estimated?',
      options: [
        {
          name: 'A fixed estimate per city',
          pros: 'Nothing to compute.',
          cons: 'Wrong for every store that is slow or far, and blind to a busy evening.',
        },
        {
          name: 'A learned model over every past order',
          pros: 'The most accurate once trained.',
          cons: 'A training pipeline and features to serve, for a first version that needs an honest range more than a precise one.',
        },
        {
          name: 'Prep time plus a courier allowance plus travel, then the courier’s live distance',
          pros: 'Each part comes from something the design already has: the store’s setting, the zone’s pressure, the route service.',
          cons: 'The store’s prep minutes are its own word, and the courier allowance is a flat 10 or 20 minutes.',
        },
      ],
      choice:
        'At browse: prep minutes, plus 10 minutes for a courier or 20 when the zone is busy, plus the cached travel time. After a courier accepts: the larger of readyBy and the courier’s travel to the store, plus the store to the drop-off; after pickup: the courier’s travel to the drop-off. The Order API recomputes the live estimate at most every 30 seconds per order and keeps it in a key that expires in 30 seconds, so 4,800 tracking reads a second cost about 800 route lookups. When the route service is slow, the straight-line distance at 15 km/h is used.',
    },
    {
      question: 'How are courier positions taken in and stored?',
      options: [
        {
          name: 'Write every position to a durable table',
          pros: 'A full history and durability.',
          cons: '15,000 writes a second of values that are replaced in 5 seconds, and a table to pay for.',
        },
        {
          name: 'A stream of positions and a consumer that updates the index',
          pros: 'Replay, and history for later analysis.',
          cons: 'A stream and a consumer to run, and a lag between a position and the index.',
        },
        {
          name: 'A location service that writes straight to memory and drops on failure',
          pros: 'One hop, a few commands per update, and a simple failure rule: the next position is 5 seconds away.',
          cons: 'No history, and positions written in the seconds of a failover are lost.',
        },
      ],
      choice:
        'The location service, on its own load balancer and tasks so that position traffic, which may be dropped, stays away from orders, which may not. Each update sets the position key (60-second expiry) and reads the offer key; an available courier is also added to the zone’s current bucket with a 30-second expiry: 15,000 × 2 + 3,000 × 2 = 36,000 commands a second at peak. The status in the update only decides whether the courier enters the search; the courier row decides whether an offer can be made.',
    },
    {
      question: 'How is the card held and charged at most once?',
      options: [
        {
          name: 'Charge at checkout, refund what was not delivered',
          pros: 'One call, and the money is in hand early.',
          cons: 'Every cancel and short line is a refund that takes days, and a charge for an order that never comes.',
        },
        {
          name: 'Charge on delivery, nothing at checkout',
          pros: 'No hold to manage.',
          cons: 'A card that fails is learned after the goods are handed over, every time.',
        },
        {
          name: 'Hold at placement, capture on delivery, void on cancel, each under a key',
          pros: 'The money is reserved before anyone packs, the capture is the supplied amount, and a key per order and action makes every retry harmless.',
          cons: 'Three provider calls to track, and a hold the customer sees until it is captured or released.',
        },
      ],
      choice:
        'Hold, capture, void. The keys are orderId:hold, orderId:capture and orderId:void; the provider keeps them 24 hours, and every retry, from any copy of a job, stops 23 hours after the delivery or the cancel. One hold per order follows from the key; one charge follows from the provider capturing a hold at most once and never above its amount. Capture is queued only by the delivered transaction and void only by a cancel, and those two are exclusive because each is conditional on the status it leaves. A cancel while the hold’s answer is unknown voids after repeating the hold under the same key, so a hold the system lost track of is still released. Workers set the message’s visibility to the 3-second call limit plus the next retry delay before each call, so a slow call is never retried while it runs: 2 seconds doubling to 30 for a hold, which must be answered within 10 minutes, and 30 seconds doubling to 15 minutes for a capture or void.',
    },
    {
      question: 'How do stores keep stock and availability honest?',
      options: [
        {
          name: 'Trust the record and handle surprises at packing',
          pros: 'No extra work for staff.',
          cons: 'An item that ran out on the shelf keeps selling until someone notices.',
        },
        {
          name: 'Absolute counts from the store’s system, applied as they come',
          pros: 'The shelf is the truth.',
          cons: 'A count overwrites units that orders took between the count and the write, and units held by unpacked orders are counted as free.',
        },
        {
          name: 'Receipts as additions, counts applied with the held units and a version, short lines set to 0',
          pros: 'Orders and counts never overwrite each other, and a short line hides the item before the next customer orders it.',
          cons: 'Staff count shelves, and an item set to 0 stays hidden until they do.',
        },
      ],
      choice:
        'Receipts add to available, and a write-off subtracts from it only if available covers it. A shelf count N is written as available = N − held, only if the row’s ver is still the one read, plus 1, and every order and packing write bumps ver too, so a count retries rather than overwriting a sale. Packing subtracts each line from held; a line found short sets the item’s available to 0. The store’s open count, checked in the order’s transaction against maxOpen, is the other half: a store that is full refuses at the door. Lines filled is an objective of 98% over 28 days, and a store above 5% short in a day is a conversation with that store.',
    },
    {
      question: 'How does the design survive a dinner surge?',
      options: [
        {
          name: 'Take every order and let them wait',
          pros: 'No sale refused.',
          cons: 'Waiting orders pile up and many end at the 15-minute cancel, with food already packed and customers waiting for nothing.',
        },
        {
          name: 'Surge fees to cool demand',
          pros: 'Demand adjusts by itself.',
          cons: 'Pricing is out of scope, and a fee does not help an order already waiting.',
        },
        {
          name: 'Refuse at the door by zone pressure, cap each store, pair orders, keep waiting cheap',
          pros: 'Orders that cannot be delivered are refused before anyone packs, and waiting orders cost no table writes.',
          cons: 'The pressure figure is approximate, and a refused order is a lost sale.',
        },
      ],
      choice:
        'The third. Each dispatcher task tallies searches and empty ones per zone and writes them every 10 seconds to one hash per minute in the live store; above 50% empty over 2 minutes and at least 20 searches, a zone’s estimates get 10 more minutes and a busy flag, and above 80% the Catalog and Order APIs refuse new orders there until it falls under 60%. A window with fewer than 20 searches counts as not busy, so a paused zone reopens at most about 2 minutes after its waiting orders are assigned or cancelled; if the first new orders again find nobody, it pauses again. Each API task applies the two thresholds to the same counters and keeps its own paused flag, so tasks can disagree for one 10-second read, and a task started while the share is between 60% and 80% takes orders until it passes 80%. The counters are best effort: if they cannot be read, the zone is treated as not busy. Each store’s maxOpen caps its own queue. A second order from the same store, ready within 10 minutes of the first and with a drop-off within 2 km, is offered to the courier already heading there; the dispatcher looks for one through the byStore index before every search, so a waiting order pairs as soon as a courier accepts another order from its store. Every bound holds without the pressure figure: waiting orders are at most 80 × 900 = 72,000, searched every 15 seconds at no write cost.',
    },
    {
      question: 'What happens when a courier fails in the middle of a delivery?',
      options: [
        {
          name: 'Wait for the courier or the customer to report it',
          pros: 'Nothing to build.',
          cons: 'A courier in an accident reports nothing, and the customer waits an hour before calling.',
        },
        {
          name: 'Watch every position for silence in the location service',
          pros: 'The fastest detection.',
          cons: 'A stateful watcher over 75,000 couriers, and silence in a tunnel looks like a crash.',
        },
        {
          name: 'Deadlines on the order: before pickup reassign, after pickup check every 15 minutes',
          pros: 'Uses the due times every order already has, and the rule fits what is possible: before pickup another courier can go, after pickup only a person can decide.',
          cons: 'Detection takes up to 15 minutes after pickup, and up to 30 after the accept before pickup.',
        },
      ],
      choice:
        'Deadlines. A courier can release an order before pickup, and 30 minutes after the accept the pickup deadline reassigns it unless the courier is within 300 m of the store, waiting for a slow bag, which moves the deadline 10 minutes up to 60 after the accept, after which the order goes to exception; there, as after pickup, the agent’s resolution frees the courier row, returns held units and gives back the store slot if the order was not packed. Reassigning is one transaction that removes the courier, starts a new dispatch with its own 15 minutes and frees the courier row: it reads the courier first and sets it available only if this was its only order, conditioned on the order count it read. After pickup, a check every 15 minutes reads the position key: no position twice, 3 minutes apart, or 60 minutes since pickup, moves the order to exception, where the hold stays, nothing is captured, and an agent decides.',
    },
  ],
  wrapUp:
    'Find reachable stores in memory with cached travel times and cache store pages for 10 seconds in each task. Take an order in one transaction that reserves every line and a store slot. Give every deferred action a due time that a pair of sweepers claim with a conditional write, so the commit is the only write. Hold the card at placement and capture it once on delivery under keys per order and action. Keep courier positions in expiring sets per zone, offer each order to one courier at a time in a transaction on both rows with the job message as the timer, refuse orders at the door when a zone runs out of couriers, and cancel with the hold released any order still without a courier at 15 minutes.',
  guarantees: {
    provides: [
      {
        property: 'Stock',
        promise:
          'An order is accepted only if every line’s recorded available units cover it, in the same transaction that writes the order and takes one of the store’s open slots, so recorded stock is never sold twice and a store never has more than maxOpen orders waiting to be packed. A cancel before packing returns the units and the slot in one transaction.',
      },
      {
        property: 'Placing',
        promise:
          'orderId is a hash of the customer and the idempotency key and is written only if it does not exist, so a retried POST /orders returns the same order and reserves nothing twice.',
      },
      {
        property: 'State changes',
        promise:
          'Every change of an order is a conditional write or a transaction on the status it leaves and on the fields it read, so of two racing changes the first wins and the other reads the row. Every action that must happen later is a due time on the order, claimed by a conditional write that only one sweeper can pass; jobs, once sent, are delivered at least once, made harmless by those conditions and by the payment keys.',
      },
      {
        property: 'Charging',
        promise:
          'At most one hold per order, under orderId:hold, and at most one capture, because the provider captures a hold at most once and never above its amount. A capture is queued only by the delivered transaction and a void only by a cancel, and those are exclusive. The amount captured is the supplied lines and fees, never more than was held.',
      },
      {
        property: 'Assignment',
        promise:
          'An order has at most one courier and at most one open offer, and a courier at most one open offer and at most two orders, both from one store, because every offer, accept, decline, expiry and release is one transaction on both rows conditional on offerSeq or the courier read. Offers and accepts also require the order to be preparing or ready, and a cancel ends any open offer and adds 1 to offerSeq, so a cancelled order never gets a courier.',
      },
      {
        property: 'Courier wait',
        promise:
          'An order the store accepted has a courier within 15 minutes of the start of its dispatch or is cancelled with its hold released, and an order a courier gives back or loses at the pickup deadline starts a new dispatch with its own 15 minutes, give or take the sweeper’s 2-second pass, the index’s lag and the dispatch queue, while sweepers and dispatchers run. The accept and the cancel are both conditional on offerSeq, so whichever lands first wins and the other fails.',
      },
      {
        property: 'Deadlines',
        promise:
          'A store that has not accepted in 5 minutes, a hold not answered in 10 minutes and a courier not at the store 30 minutes after accepting each lead to a cancel or a reassignment, and an order on the road is checked every 15 minutes, all through due times.',
      },
      {
        property: 'Positions',
        promise:
          'A search uses positions at most 20 seconds old. The map shows a position as live only while it is at most 30 seconds old; older is shown as last seen.',
      },
      {
        property: 'Availability pages',
        promise:
          'At most 10 seconds behind the stock table plus its replication lag. The order transaction, not the page, decides.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction of up to 100 items atomically, and a strongly consistent read returns the latest committed write.',
      'The payment provider keeps idempotency keys at least 24 hours, captures a hold at most once and never above its amount, and keeps a hold valid at least 7 days.',
      'Task clocks agree within a second. Times only decide when work runs; the conditions on offerSeq, status and dueAt decide who wins.',
      'A courier works one zone per shift, and the app reports a status that the courier row overrides.',
      'Store staff mark short lines when they pack, and count a shelf that was found short.',
    ],
    doesNotGuarantee: [
      'That the shelf matches the record. A line can be short at packing; it is dropped and not charged, and 98% of lines filled is an objective, not a promise.',
      'An offer window of exactly 30 seconds. It is about 35: the job returns every 5 seconds and ends the offer on the first return at least 2 seconds past its expiry, which is the one at 35 seconds, and an accept before that still wins.',
      'That a courier sees every offer. The offer key is written after the commit and can be lost; then the offer runs out unanswered and the next courier is tried.',
      'Live positions during a live store failover. Positions written in the gap, typically a few seconds and sometimes tens, are lost, and searches miss those couriers until their next position after writes resume, about 5 seconds.',
      'Accurate estimates. Prep minutes are the store’s word and the courier allowance is flat.',
      'Zone pressure. It is best effort and approximate; if it cannot be read, zones are treated as not busy, and only the 15-minute cancel bounds a wait.',
      'An order whose hold or dispatch job is lost by a sweeper crash between its claim and its send. A lost hold job ends in a cancel at the 10-minute hold deadline with the stock returned and counts as a late hold; a lost dispatch job gets no offers, counts late at 10 minutes and is cancelled at 15 with its hold released. Neither is sent again, unlike a capture: the claim moves the order’s one due time to the deadline that bounds it, a replay would be a second timer on every order for a crash in the milliseconds between two calls, and the result is a clean cancel, while a lost capture would be money never collected.',
      'That an order cancelled at its 10-minute hold deadline shows the customer no hold. The void first repeats the hold under the same key, which may create it, and then releases it.',
      'Delivery after a courier fails with the goods. The order goes to exception and an agent decides; up to 15 minutes pass before the check sees the silence.',
      'A capture or void within its retry span when the provider is down longer than 23 hours. The order is parked for finance, and the hold expires on its own.',
      'Timely captures and voids in a provider outage longer than about 30 minutes at peak. The capture queue, which also carries the voids of orders cancelled at their hold deadline, then reaches its limit of about 120,000 messages in flight and retries slow down until the queue drains; holds have their own queue and are not affected.',
      'Every objective during the loss of a second zone, or a surge beyond 80 orders a second.',
    ],
  },
  failures: [
    {
      scenario: 'The payment provider stops answering for 20 minutes at dinner.',
      impact:
        'Holds wait, retried with backoff under the same keys; customers see confirming payment. Orders placed more than 10 minutes before recovery reach their hold deadline and are cancelled with stock and slot returned. Captures wait. Dispatch, tracking and stores are untouched, because only payment workers call the provider and each task caps its calls at 50 at once, 20 of them kept for holds, which have their own queue; after recovery the captures that waited cannot take the holds’ slots.',
      detection:
        'Provider failing from the workers’ error share within minutes; Holds late from the Order API and worker counts. Payment backlog fires too only if the provider hangs and its calls, held to the 3-second limit, fill every slot; quick refusals do not fire it.',
      recovery:
        'When it answers, holds and captures go through under the same keys. Captures retry for up to 23 hours; orders cancelled at their hold deadline have void jobs that repeat the hold key and release any hold the provider made.',
    },
    {
      scenario: 'A dispatcher task dies while an order has an open offer.',
      impact:
        'Nothing is lost. Dispatchers receive with VisibilityTimeout 5 seconds and then hide the job 5 or 15 seconds, so the message becomes visible again within at most 15 seconds, and any task continues: it reads the order and the open offer, waits for it or ends it.',
      detection: 'ECS task stops; nothing user-facing.',
      recovery: 'ECS starts a replacement; dispatchers hold no state.',
    },
    {
      scenario: 'A courier accepts and then goes silent before pickup.',
      impact: 'The order waits for a courier who is not coming, up to 30 minutes after the accept.',
      detection: 'The pickup deadline finds no position key for the courier.',
      recovery:
        'One transaction removes the courier, starts a new dispatch with 15 minutes of its own and frees the courier row, setting it available if this was its only order, conditioned on the order count read just before. If the courier turns up, pickup answers 409.',
    },
    {
      scenario: 'A courier stops in the middle of a delivery, with the goods.',
      impact: 'The customer waits; the map shows the courier as last seen.',
      detection:
        'The next 15-minute check finds no position, and a second check 3 minutes later neither; or 60 minutes pass since pickup.',
      recovery:
        'The order moves to exception, the hold stays and nothing is captured. An agent orders again from the store or cancels with the hold released. An order still in exception after 4 hours is parked and pages through Work parked.',
    },
    {
      scenario: 'A store tablet is offline at dinner.',
      impact:
        'Its new orders are not accepted. Each is cancelled after 5 minutes with stock and slot returned and the hold released.',
      detection: 'Store-deadline cancels, counted by the dispatcher and logged per store.',
      recovery:
        'Each order ends cleanly. Staff can pause the store from its settings, and a paused store leaves the store list within 60 seconds, when catalog tasks reload; repeated store-deadline cancels are a conversation with that store.',
    },
    {
      scenario: 'Both sweeper tasks stop.',
      impact:
        'Nothing new is held, dispatched, captured or timed out. Orders placed keep their reservations and wait.',
      detection:
        'Sweeper behind, from a metric the sweepers publish every pass, with missing data counted as breaching.',
      recovery:
        'ECS replaces them. Every due time is still in the index, so the next pass claims all that fell due; a hold, a dispatch or a deadline is late by the gap, and after a gap longer than the deadlines, orders already past their hold, store or 15-minute dispatch deadlines are cancelled right after recovery, with stock returned and holds released.',
    },
    {
      scenario: 'A live store shard’s primary fails.',
      impact:
        'Typically a few seconds without writes to that shard, sometimes tens of seconds counting detection: positions, offer keys and estimates on it are lost. Searches miss its couriers until their next position after writes resume, about 5 seconds.',
      detection:
        'ElastiCache failover events through Amazon SNS; Positions stale only if it lasts.',
      recovery:
        'The replica is promoted. Lost offer keys mean those offers run out unanswered and the next courier is tried. Tracking answers in those seconds count as stale.',
    },
    {
      scenario: 'A featured store’s pages concentrate on one stock partition.',
      impact:
        'None with the page cache: 45 queries a second for its 30 categories. Without it, 3,750 read units a second would pass the 3,000 one partition serves.',
      detection:
        'ReadKeyRangeThroughputThrottleEvents on the stock table, inside Tables throttled.',
      recovery:
        'Nothing to do; if a store ever outgrows it, its categories move to their own keys.',
    },
    {
      scenario: 'An order makes the dispatcher throw on every receive.',
      impact:
        'Its job fails and returns every 5 seconds, the visibility its receive asked for; no other order is affected, because a task catches the error per message and never restarts for it.',
      detection:
        'The order reaches its 10-minute late claim and its 15-minute deadline; if the deadline job throws too, claims climb to 5 and the order is parked. Work parked pages.',
      recovery:
        'The dispatch job reaches 250 receives and moves to the dead-letter queue, which is alarmed. Fix, then redrive.',
    },
    {
      scenario: 'A zone runs out of couriers in a surge.',
      impact:
        'Searches come back empty, waiting orders grow, and the zone goes busy and then paused. Orders already waiting either find a courier or are cancelled at 15 minutes with the hold released.',
      detection:
        'Couriers late from the sweeper’s 10-minute claims; Dispatch backlog if dispatchers fall behind.',
      recovery:
        'When couriers free up the zone’s empty share falls under 60% and it takes orders again. If none do, its waiting orders are cancelled at 15 minutes, the searches stop, and a window with fewer than 20 searches counts as not busy, so the zone reopens about 2 minutes later and pauses again if the first new orders find nobody.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        'A third of the API, location, route and payment tasks go; the rest carry the peak with the Order API at 45%, the catalog at 40%, location at 83%, route at 34% and payment calls at 12% of their slots. Connections through that zone’s load balancer nodes break and the apps retry. Live store primaries there fail over, typically in a few seconds. At least one sweeper remains.',
      detection:
        'HealthyHostCount per target group, ECS RunningTaskCount, ElastiCache failover events.',
      recovery: 'ECS starts replacements in the other zones. DynamoDB and SQS are regional.',
    },
  ],
  capacity: {
    assumptions: [
      '20,000 stores, 5,000 items each: 100 million stock rows of about 100 bytes. 300 zones in 30 cities.',
      '1 million orders a day, 40 a second at the dinner peak, surges of 80 a second for up to an hour. 8 lines per order on average, at most 50.',
      'An order is open about 40 minutes from placement to delivery, and a courier spends about 25 minutes on it.',
      '100 catalog requests per order at peak: 1,000 store lists and 3,000 item pages a second. A page is one store and category, about 200 rows, 20 KB.',
      'A quarter of open orders have the order’s screen open; from the hold’s answer to delivery it reads the order every 5 seconds, and they are counted as tracking reads. An order waits about 4 seconds for its hold, read every 2 seconds.',
      '1.3 offers per order: 77% of offers are accepted.',
      'In a surge half the orders ride paired, two from one store with one courier, at about 15 courier minutes each instead of 25. An assumption to confirm with real data.',
      'Planning figures, to confirm with a load test: 1,000 requests a second per API task of 2 vCPU, 3,000 per location task, 400 lookups per route task, 3 ms of CPU per dispatch receive, 300 ms per provider call, 50,000 commands a second per live store shard.',
    ],
    estimates: [
      {
        label: 'Open orders and couriers at peak',
        value: '96,000 open orders; 60,000 couriers busy of 75,000',
        math: '40/s × 2,400 s = 96,000. 40/s × 1,500 s = 60,000 busy; 15,000 available.',
      },
      {
        label: 'Positions',
        value: '15,000 a second; 36,000 live store commands',
        math: '75,000 ÷ 5 s = 15,000. Each sets the position key and reads the offer key: 30,000. Available couriers, 15,000 ÷ 5 = 3,000 a second, also add to the zone set and refresh its expiry: 6,000.',
      },
      {
        label: 'Tracking reads',
        value: '4,800 a second, 9,600 in a surge',
        math: '96,000 × 25% = 24,000 screens ÷ 5 s = 4,800. Each reads the order (half a read unit) and two live store keys; estimates refresh at most every 30 s: 24,000 ÷ 30 = 800 route lookups a second.',
      },
      {
        label: 'Order API',
        value: '7,250 requests a second at peak, 12,500 in a surge; 24 tasks',
        math: 'Tracking 4,800 + store polls 20,000 ÷ 10 s = 2,000 + writes, stock batches and the 2-second reads of orders waiting for their hold, 40 × 4 s ÷ 2 s = 80, about 450 together. Surge: 9,600 + 2,000 + 900. 24 tasks: 30% at peak, 52% in a surge; after a zone, 16 tasks: 45% at peak, 78% in a surge.',
      },
      {
        label: 'Catalog API',
        value: '4,000 requests a second at peak, 8,000 in a surge; 15 tasks',
        math: '15 tasks: 27% and 53%. After a zone, 10 tasks: 40% and 80%. Each task reloads the stores every 60 s with a scan of 20,000 rows of about 300 bytes, 6 MB and about 750 read units eventually consistent: 15 × 750 ÷ 60 ≈ 190 read units a second on the stores table.',
      },
      {
        label: 'Main load balancer',
        value: 'about 11,250 a second at peak, 20,500 in a surge',
        math: 'Catalog 4,000 + Order API 7,250; surge 8,000 + 12,500.',
      },
      {
        label: 'Location service',
        value: '9 tasks at 56%; 6 after a zone at 83%',
        math: '15,000 ÷ (9 × 3,000) = 56%; ÷ (6 × 3,000) = 83%. Couriers do not double in a surge.',
      },
      {
        label: 'Stock reads',
        value: 'about 3,000 read units a second with the cache, 7,500 without',
        math: 'A page: 20 KB, eventually consistent, 5 × 4 KB × 0.5 = 2.5 units. 3,000 pages × 2.5 = 7,500 without the cache; 40% missing, 1,200 × 2.5 = 3,000 with it. The 40% assumes a featured store: its 1,500 pages nearly all hit, and about 80% of the other 1,500, spread over 20,000 stores, miss. On a day with none most pages miss, still under the 7,500 of no cache.',
      },
      {
        label: 'Featured store',
        value: '3,750 read units a second without the cache, 113 with it',
        math: '1,500 pages × 2.5 = 3,750, above a partition’s 3,000. With it: a large store, 30 categories of about 200 items, × 15 tasks ÷ 10 s = 45 queries × 2.5 ≈ 113.',
      },
      {
        label: 'Write units per order',
        value: 'about 106',
        math: 'Orders 38: place 4, three claims 6, hold result 2, store accept 2, offers 1.3 × 4 = 5.2, declines and expiries 0.3 × 4 = 1.2, accept 4, ready 4, pickup 4, delivered 4, capture result 2. Couriers 9: offers 2.6, declines 0.6, accept 2, pickup 2, delivered 2. Stock 32: 8 lines × 2 at placing and at packing. Stores 4. Due index 18. byStore index 5. A 2 KB order costs 2 units a write and 4 in a transaction; a stock, store or courier row 1 and 2.',
      },
      {
        label: 'Table writes',
        value: 'orders 1,520, stock 1,580, couriers 360, due index 720 a second at peak',
        math: '40 × 38 = 1,520; 40 × 32 = 1,280 + 300 store stock changes = 1,580; 40 × 9 = 360; 40 × 18 = 720, 45 per due shard. A surge doubles the order-driven parts: 3,040, 2,860, 720 and 1,440. Orders and stock are warmed to 8,000 writes a second, so the surge is 38% and 36%.',
      },
      {
        label: 'Order table reads',
        value: 'about 2,800 read units a second at peak, under 13,000 at the surge bound',
        math: 'Tracking 4,800 × 0.5 = 2,400, dispatch reads 250 × 1, payment reads 80 × 1, store reads of new orders 40 × 0.5 and the reads of orders waiting for their hold 80 × 0.5, those three about 140. At the bound: tracking 4,800 + dispatch 7,800 ≈ 12,600. Warmed to 20,000 reads a second. Store polls read the byStore index, not the table: 2,000 × 0.5 = 1,000 read units a second, each a page of a few small projected rows. Pairing lookups read the same index, one before each search: about 50 a second at peak and at most 4,800 at the surge bound, about 2,400 read units.',
      },
      {
        label: 'Dispatch receives',
        value: '250 a second at peak; at most about 7,800 in a surge',
        math: 'Per order 1.3 searches, about 4 checks of open offers, plus the final receive that deletes it ≈ 6.3 receives × 40 ≈ 250. Bound: waiting orders at most 80/s × 900 s = 72,000, each searched every 15 s = 4,800, plus a check every 5 s for each of at most 15,000 open offers = 3,000. 7,800 × 3 ms ≈ 23 vCPU: 39% of the 30 tasks the service may scale to. 72,000 messages in flight is under the queue’s 120,000.',
      },
      {
        label: 'Live store',
        value:
          'about 47,000 commands a second at peak, 67,000 at the surge bound; 3 shards at 31% and 45%',
        math: 'Positions 36,000 + tracking 4,800 × 2 + 800 estimate writes + dispatch about 200 (two commands per search, offer keys and tallies) ≈ 47,000. Surge: tracking doubles (+10,400) and dispatch reaches about 9,800 (two commands for each of 4,800 searches a second, plus offer keys and tallies) ≈ 67,000. 3 × 50,000 = 150,000.',
      },
      {
        label: 'Payment calls',
        value: '80 a second at peak, 160 in a surge; 6 worker tasks',
        math: 'A hold and a capture per order, on two queues. In an outage the capture queue gains 40 captures a second, 24,000 in the first 10 minutes, and then about 80 a second once orders cancelled at their hold deadline add their voids, so it reaches the queue’s 120,000 after about 30 minutes at peak and then receives slow down; the hold queue holds at most 10 minutes of holds, 24,000 at peak and 48,000 in a surge. 160 × 0.3 s = 48 calls in flight against 6 × 50 = 300 slots, 16%; after a zone 4 tasks, 24%. At the 3-second limit a provider that hangs fills them, and only payments wait.',
      },
      {
        label: 'Sweeper',
        value: '120 claims a second at peak, 240 in a surge',
        math: 'Three claims per order: hold, dispatch and capture. Each task queries 16 shards every 2 s, 8 queries a second. One task carrying all claims uses about 20% of its 1 vCPU at peak; two share them.',
      },
      {
        label: 'Route service',
        value: 'about 1,100 lookups a second at peak; 12 tasks at 23%',
        math: 'Store list misses about 300 + estimates 800. 12 × 400 = 4,800. Surge about 2,200: 46%, 69% on 8 tasks after a zone.',
      },
      {
        label: 'Courier supply in a surge',
        value: 'about 62 orders a second deliverable',
        math: 'With half the orders paired, as assumed, at about 15 courier minutes each and half alone at 25: 20 minutes on average. 75,000 ÷ 1,200 s ≈ 62 a second against 80 placed; the zone pressure rule refuses the difference.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%; holds 1% late; courier 1% late; positions 1% stale; lines 2% short',
        math: '40,320 minutes. 0.1% of the API is about 40 minutes of total outage.',
      },
    ],
    implications: [
      'Positions and tracking are the volume: 15,000 positions and 4,800 tracking reads a second against 40 orders. That is why positions get their own service, load balancer and an in-memory store, and why nothing durable is written per position.',
      'Orders are small next to them but carry every guarantee: 106 write units per order, all conditional, about 4,500 a second at peak with the stores’ own stock changes, over four tables and two indexes.',
      'Waiting must be cheap, because a surge turns supply, not hardware, into the limit. An empty search writes nothing to the tables, so 72,000 waiting orders cost reads and live store commands, both inside their margins.',
      'Deploys and zone loss: API, location, route and payment services run with minimum healthy 100% and maximum 150%, so a deploy adds tasks before it stops any. A catalog task answers its health check only after its first load of the stores, so it joins the target group with the store list in memory. The sweeper service runs 2 tasks with minimum healthy 100% and maximum 200%; two or more at once are normal, not a risk, because the claim is conditional.',
      'The surge sizes everything: 80 orders a second for an hour, through the loss of a zone, stays at or under 83% of every planned figure, and the route service’s fallback turns any overload there into straight-line estimates rather than errors.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The payment provider and the identity service are outside it. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Catalog API and Order API',
        service:
          'One Application Load Balancer with AWS WAF and a target group per service, in front of two Amazon ECS services on AWS Fargate: catalog 15 tasks and Order API 24 tasks of 2 vCPU, a third in each zone, minimum healthy 100%, maximum 150%',
        why: 'Stateless tasks. The catalog keeps the stores, travel times per cell and pages per store and category in memory, and its health check answers only after the first load of the stores. The Order API makes every order, store and courier change as a conditional write or a transaction.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount per target group; ECS CPUUtilization. Custom: Placed, StaleTrackAnswers, TrackAnswers, LinesPacked and LinesShort.',
      },
      {
        part: 'Location service',
        service:
          'Its own Application Load Balancer with AWS WAF, in front of an Amazon ECS service on AWS Fargate, 9 tasks, minimum healthy 100%, maximum 150%',
        why: 'Takes 15,000 positions a second and nothing else, and talks only to the live store. Its own load balancer keeps traffic that may be dropped apart from orders, which may not.',
        watch:
          'ALB RequestCount, TargetResponseTime and HTTPCode_Target_5XX_Count; ECS CPUUtilization. Custom: positions by status and live store write errors.',
      },
      {
        part: 'Order tables',
        service:
          'Amazon DynamoDB, on-demand: orders (a sparse global secondary index on dueShard and dueAt, and a sparse index byStore on storeOpen and placedAt projecting status, courierId, readyBy and the drop-off point; warmed to 8,000 writes and 20,000 reads a second), stock keyed by store and category#item (warmed to 8,000 writes), couriers and stores',
        why: 'Every guarantee is a conditional write or a transaction: the order with its stock rows and store slot, the offer and the accept across order and courier, every claim. The indexes are sparse, so an order is in the due index only while it has a due time and in byStore only while it is open for the store.',
        watch:
          'ReadKeyRangeThroughputThrottleEvents and WriteKeyRangeThroughputThrottleEvents per table and index, ConsumedReadCapacityUnits, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict (each conflict is retried by the API up to 3 times with jitter before a 503), SystemErrors and SuccessfulRequestLatency.',
      },
      {
        part: 'Live store',
        service:
          'Amazon ElastiCache for Valkey, cluster mode enabled, 3 shards of a primary and a replica in different zones, Multi-AZ, nodes with 4 vCPUs',
        why: 'Geospatial sets per zone and 10-second bucket, position, offer and estimate keys, and the per-minute zone counters, all with an expiry. Nothing here is the source of truth, so asynchronous replication and a write lost in a failover are acceptable.',
        watch:
          'Per node: EngineCPUUtilization, ProcessedCommands, GeoSpatialBasedCmds for the position writes, SuccessfulWriteRequestLatency, ReplicationLag on replicas, CurrConnections and DatabaseMemoryUsagePercentage. GEOSEARCH is not in the documented list that GeoSpatialBasedCmds sums, so the dispatcher counts its own searches.',
      },
      {
        part: 'Route service',
        service:
          'An internal Application Load Balancer in front of an Amazon ECS service on AWS Fargate, 12 tasks running a routing engine with the road graph in memory',
        why: 'Travel-time matrices for store lists and single lookups for live estimates. Callers fall back to the straight-line distance after 300 ms, so it can fail without stopping orders.',
        watch:
          'ALB TargetResponseTime and HTTPCode_Target_5XX_Count; ECS CPUUtilization and MemoryUtilization.',
      },
      {
        part: 'Sweeper',
        service:
          'An Amazon ECS service on AWS Fargate, 2 tasks of 1 vCPU in different zones, minimum healthy 100%, maximum 200%',
        why: 'Each task queries the 16 shards of the due index every 2 seconds, one second apart from the other, and claims what is due with a conditional write; two at once only cost a few claims that lose their condition. It sends holds to the hold queue, captures and voids to the capture queue, and dispatch and deadline jobs to the dispatch queue, and itself counts DispatchStarted and CourierLate.',
        watch:
          'Custom, published every pass also when zero: OldestOverdueSeconds, claims by kind, DispatchStarted, CourierLate and ParkedOrders.',
      },
      {
        part: 'Dispatch queue and dispatcher',
        service:
          'An Amazon SQS standard queue with a 30-second default visibility, received with VisibilityTimeout 5 seconds, 1 day of retention and redrive after 250 receives to a dead-letter queue kept 14 days; an Amazon ECS service on AWS Fargate of 6 to 30 tasks of 2 vCPU, scaled on CPU',
        why: 'One message per order in dispatch, and one per deadline. The message is the timer: each receive hides it 5 seconds, then the dispatcher hides it 5 seconds while an offer is open and 15 seconds after an empty search, and a job that throws returns 5 seconds after its receive, so a poison job reaches 250 receives in about 21 minutes. A healthy dispatch message is received up to about 180 times in its 15 minutes, which is why the redrive count is 250. A task catches errors per message and never restarts for one.',
        watch:
          'ApproximateNumberOfMessagesVisible and ApproximateNumberOfMessagesNotVisible; on the dead-letter queue ApproximateNumberOfMessagesVisible. Not ApproximateAgeOfOldestMessage: messages here are received many times by design. ECS CPUUtilization. Custom: searches, empty searches, offers, accepts and expiries.',
      },
      {
        part: 'Payment queues and workers',
        service:
          'Two Amazon SQS standard queues, one for holds and one for captures and voids, each with a 60-second visibility timeout, 4 days of retention and redrive after 120 receives to its own dead-letter queue kept 14 days; an Amazon ECS service on AWS Fargate, 6 tasks with at most 50 calls each in flight, 20 of them kept for holds; a NAT gateway per zone',
        why: 'Only these tasks call the provider, so its outage stays here. A worker reads the order, sets the message’s visibility to the 3-second call limit plus the next retry delay, calls under the order’s key with a 3-second limit and records the answer with a conditional write. A capture retries about 95 times over 23 hours, under the 120 receives. Captures waiting out an outage stay in flight on their own queue, so its limit of about 120,000 in flight, about 30 minutes of captures and voids at peak, never stops holds, which have their own queue and their own call slots.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible and ApproximateNumberOfMessagesNotVisible; on each dead-letter queue ApproximateNumberOfMessagesVisible. Custom: ProviderCalls, ProviderErrors and HoldsOnTime.',
      },
      {
        part: 'Payment provider',
        service: 'The provider’s card API, outside AWS, reached through the NAT gateways',
        why: 'Holds, captures and voids by key. It keeps keys 24 hours, captures a hold at most once and never above its amount, and holds the card itself: the design stores only a token.',
        watch: 'Custom, from the workers: answers by status and call latency.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on both public load balancers, IAM roles per service, AWS KMS, AWS Secrets Manager for the provider key, AWS CloudTrail',
        why: 'The caller always comes from the token: a customer reads only their orders, staff act only on their store’s orders, a courier only on an offer or order that names them. A customer sees a courier’s position only from the accept to the delivery, and positions are never written to a table or a log. Only payment workers read the provider key; the location service cannot reach the tables.',
        watch:
          'WAF BlockedRequests per rule, and CloudTrail events for secret reads and role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms; ElastiCache events through Amazon SNS',
        why: 'Each objective is backed by a metric the failing part does not publish about itself: holds by Placed against the workers’ count, courier waits by the sweeper, stale positions by the Order API, and dead workers by their queues.',
        watch: 'The objectives below, and the dead-letter queues, which should be empty.',
      },
    ],
    limits: [
      'A DynamoDB transaction holds up to 100 items as all or nothing, cannot touch one item twice, and costs two writes per item, also when a condition cancels it. An order with 50 lines, its store and nothing else is 52.',
      'DynamoDB conditions compare an attribute with a value or another attribute and offer attribute_not_exists, contains and size, but no arithmetic; update expressions can add and subtract. A comparison with a missing attribute is false, so absence is tested with attribute_not_exists.',
      'A DynamoDB partition serves 1,000 write units and 3,000 read units a second, and throttles reads and writes separately. Split for heat can spread a hot key range on its own after a while. An eventually consistent read costs half a unit per 4 KB, a strongly consistent one a unit, and a Query page stops at 1 MB.',
      'A new on-demand table sustains 4,000 writes and 12,000 reads a second until its warm throughput is raised, and the default on-demand quota is 40,000 read and 40,000 write units a second per table and per global secondary index, adjustable.',
      'A global secondary index is eventually consistent; changing its key costs two index writes, an update that changes no projected attribute writes nothing to it, and a throttled index throttles writes to its table.',
      'An SQS message is at most 1 MiB and can be delayed at most 15 minutes. A visibility timeout is at most 12 hours and ChangeMessageVisibility sets it per message. A standard queue allows about 120,000 messages in flight; the dispatch queue holds at most about 72,000 at the surge bound.',
      'SQS keeps a message 4 days by default and 14 at most, and a message moved to a dead-letter queue keeps its original enqueue time, so dead-letter queues keep 14 days. A redrive policy moves a message after 1 to 1,000 receives.',
      'ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted, so the dispatch queue is watched by visible messages and dead-letter queues by ApproximateNumberOfMessagesVisible. SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again, so dead-letter alarms can lag by that much.',
      'ElastiCache replication is asynchronous: a promoted replica can miss the last writes. Metrics are per node; EngineCPUUtilization is the one to alarm on for nodes with 4 or more vCPUs. Failover events come through Amazon SNS. The store expires keys, not members of a set, which is why positions are grouped into keys per bucket.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates; HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero; RequestCount counts only requests for which a target was chosen. So the error ratio reads absent counts as zero, is missing only when RequestCount is, and a missing ratio counts as breaching.',
      'AWS WAF attaches to an Application Load Balancer, not to a Network Load Balancer, one reason both public entry points are Application Load Balancers.',
      'ECS minimumHealthyPercent rounds up and maximumPercent rounds down, and maximumPercent counts tasks in the RUNNING or PENDING state: at 150%, 24 Order API tasks start 12 new ones before stopping any.',
      'A CloudWatch alarm reads more data points than its evaluation periods, and fills missing ones only after using every real point in that range, whose size is not documented. So times to fire on silence, or to return to OK, are written here as a few minutes. A metric math alarm holds at most 10 metrics, and alarms on AWS/DynamoDB metrics, which ignore missing data by default, read FILL(metric, 0), because throttle metrics have points only in minutes with a throttle.',
      'EventBridge Scheduler fires with 60-second precision, too coarse for a 30-second offer, one reason offers are timed by the job message.',
    ],
  },
  slos: [
    {
      objective: 'API: customers, stores and couriers',
      target: '99.9% of requests answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'On the main load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), absent counts read as zero, and TargetResponseTime for latency. With every task down the load balancer answers 503 itself, so the ratio is 100%, not missing; a minute with no data at all counts as failed. Positions go to their own load balancer and are not in it; a failing location service shows up in Live position and Positions stale.',
    },
    {
      objective: 'Order confirmed',
      target:
        '99% of placed orders have their hold answered, approved or declined, within 30 seconds, over 28 days',
      measure:
        'Placed, counted by the Order API at each committed order, against HoldsOnTime, counted by the payment workers when they record an answer within 30 seconds of placedAt. A hold answered late, an order cancelled at its hold deadline, and a lost hold job count as late. Counted per window, a hold answered in the window after its order balances out in steady traffic.',
    },
    {
      objective: 'Courier on time',
      target:
        '99% of orders a store accepts have a courier who accepted within 10 minutes, over 28 days',
      measure:
        'Published by the sweepers: DispatchStarted at each claim that starts a dispatch, and CourierLate at each claim of the 10-minute mark, which exists only if no courier accepted before it, because an accept moves the due time. Orders cancelled at 15 minutes are among the late. A late count arrives 10 minutes after its start, which at the end of a busy hour errs toward paging.',
    },
    {
      objective: 'Live position',
      target:
        '99% of tracking answers carry a courier position at most 15 seconds old, over 28 days',
      measure:
        'Counted by the Order API on every tracking answer for an order with a courier: TrackAnswers, and StaleTrackAnswers when the position is older than 15 seconds or missing. A dead location service or live store therefore shows up as stale answers from a component that is still running.',
    },
    {
      objective: 'Lines filled',
      target: '98% of order lines supplied in full, over 28 days',
      measure:
        'Counted by the Order API when a store marks an order ready: LinesPacked and LinesShort. Lines of orders cancelled before packing are not in it.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the main load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), absent counts read as zero, above 0.04% in 2 of the last 3 windows or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 400 ms in one window; or HealthyHostCount Minimum below 1 on either target group for 2 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Requests fail or are slow: tasks down, the tables throttling or the live store unreachable. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 400 ms is tighter than 500. With every task of a service down, the 1-minute clause pages within a few minutes. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Holds late',
      metric:
        '(Placed − FILL(HoldsOnTime, 0)) / Placed above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; a missing ratio, when nothing was placed, counts as not breaching',
      meaning:
        'Holds are slow or not answered: the provider is down or slow, the workers are dead or the sweepers are not queuing holds. Dead workers read as 100% late because their missing count is filled with 0. The slow clause keeps every 6-hour period at or under half the 1% budget. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Couriers late',
      metric:
        'CourierLate / DispatchStarted, from the sweepers, above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Orders wait more than 10 minutes for a courier: a surge beyond the couriers, dead dispatchers (every order then reaches its 10-minute mark), or offer keys failing. Sweepers that stop publishing are caught by Sweeper behind. The slow clause keeps every 6-hour period at or under half the budget. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Positions stale',
      metric:
        'StaleTrackAnswers / TrackAnswers, from the Order API, above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Customers see old positions: the location service or the live store is failing, or couriers’ apps cannot reach it. Quiet hours with no tracking publish nothing. A dead Order API is caught by API errors. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Lines short',
      metric:
        'LinesShort / LinesPacked above 4% over 1 hour, or above 1.5% over 1 day; missing data counts as not breaching',
      meaning:
        'A ticket, not a page: stock records drift from shelves, often one large store or a broken stock feed. 1.5% a day is under the 2% budget. The log names the stores. It returns to OK once both periods are under their thresholds.',
    },
    {
      name: 'Sweeper behind',
      metric:
        'OldestOverdueSeconds Maximum, published by each sweeper every pass, above 20 s for 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Due orders are not being claimed: both sweepers dead, or claims throttled. Every pass publishes, also when nothing is due, so silence means both are gone, and the alarm fires a few minutes after it starts. It returns to OK a few minutes after the age is under 20 s.',
    },
    {
      name: 'Dispatch backlog',
      metric:
        'SQS ApproximateNumberOfMessagesVisible on the dispatch queue above 1,000 for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Jobs are due and nobody takes them: dispatchers dead or too few. Healthy jobs are hidden between receives, so visible messages are the ones waiting for a task. The queue publishes it, so it works with every dispatcher dead. It returns to OK a few minutes after the count is under 1,000.',
    },
    {
      name: 'Payment backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage on each payment queue above 180 s for 3 consecutive 1-minute periods, one alarm per queue; missing data counts as not breaching',
      meaning:
        'Payment jobs wait unreceived: workers dead or too few. A retrying capture waits 30 and then 60 seconds between its first receives, so with the 3-second call limit added to each delay it can count in the age for about 100 seconds before its third receive leaves it out; 180 s is above that, so a provider that refuses calls quickly does not fire this alarm, and Provider failing sees those jobs; a provider that hangs can fire it too, because calls held to the 3-second limit fill every slot and new jobs wait unreceived. An empty queue reports no age, so silence is not breaching. It returns to OK a few minutes after the age is under 180 s.',
    },
    {
      name: 'Provider failing',
      metric:
        'ProviderErrors / ProviderCalls, from the payment workers, above 10% for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'The provider refuses or times out. Holds and captures retry under their keys; nothing else is affected. It returns to OK a few minutes after the error share is under 10%.',
    },
    {
      name: 'Work parked',
      metric:
        'ApproximateNumberOfMessagesVisible above 0 on the dispatch, hold and capture dead-letter queues, one alarm each, Maximum over 5 minutes; and ParkedOrders from the sweepers above 0 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'A job gave up, or an order made no progress through 5 claims, or stayed in exception 4 hours: someone fixes the cause and redrives, or an agent resolves the order. The dead-letter queues are idle, so their alarms can lag by up to 15 minutes. A queue alarm returns to OK once a redrive empties it; the parked alarm a 5-minute period after the last park, and a parked order surfaces again every 24 hours and is counted again until it is resolved.',
    },
    {
      name: 'Tables throttled',
      metric:
        'Two alarms, each on MAX of FILL(metric, 0) over ReadKeyRangeThroughputThrottleEvents and WriteKeyRangeThroughputThrottleEvents, above 0 in 3 of 5 1-minute periods: one for the orders, stock, couriers and stores tables, eight metrics, and one for the due and byStore indexes, four metrics',
      meaning:
        'A partition is past its limit: a hot store, a hot due shard, or traffic above the warmed level. A throttled index throttles writes to the orders table, so this shows up as late everything. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Live store hot',
      metric:
        'MAX of EngineCPUUtilization over the 6 live store nodes above 70% for 5 consecutive 1-minute periods',
      meaning:
        'A shard is near its limit, usually a surge with many waiting orders or a hot zone key. At peak the busiest is planned near a third. It returns to OK a few minutes after every node is under 70%.',
    },
  ],
  evolution: {
    mvp: 'One city. The order transaction with stock and store slot, the order id from the idempotency key, the status and offerSeq conditions on order and courier, payment keys per action, and the due index with its sweepers: these are hard to add once orders exist. Left out at first: the page cache (one city has no featured-store problem), zone pressure, pairing, live estimates (the map shows the courier and the store’s ready time), the route service (straight-line distance at 15 km/h), and the delivery checks, with support called by the customer.',
    atScale: [
      'At 10x orders, tracking reads become 48,000 a second and the largest load on the Order API and the orders table; positions move to a push over a connection per open tracking screen.',
      'At 10x, the orders table takes about 15,000 write units a second at peak and 30,000 in a surge: inside the default quota of 40,000 with warm throughput raised, and the due index gets more shards.',
      'At 10x, the live store takes about 470,000 commands a second and, at a third of plan per shard as today, grows to about 30 shards, about 670,000 commands a second in a surge; zones split so that no zone key passes a few thousand writes a second.',
      'At 10x, one-at-a-time offers leave couriers idle while orders wait; dispatch moves to a batch per zone every few seconds that assigns many orders to many couriers together.',
      'At 100x, each group of countries gets its own Region with its own copy of the stack, and reports move to a separate analytics store.',
    ],
    firstBottleneck:
      'Couriers at dinner, which no hardware raises: in a surge they deliver about 62 orders a second against 80 placed. Inside the design, the first to hurt is tracking by polling, the largest read load on the Order API and the orders table.',
    avoided: [
      'A workflow engine per order. The status, conditional writes and one due time do the same with one store of state.',
      'A schedule per offer. 60-second precision is too coarse for 30 seconds, and the job message is already a timer.',
      'Broadcasting offers. Fair offers one at a time cost seconds and keep couriers’ trust.',
      'Provider webhooks. Every call is synchronous and repeated under its key, so a webhook would be a second way into the order’s payment state.',
      'A shared cache cluster for pages. A cache in each task is enough at 20,000 stores.',
      'A push connection to tablets, couriers and customers. Polling and the answer to the position update are enough at this scale.',
      'An outbox. Every deferred action is a due time on the order, so the commit is the only write and the sweeper is the only publisher.',
      'A durable history of positions. Worth it for disputes and analytics, as a separate stream, not on the path of a search.',
    ],
  },
};
