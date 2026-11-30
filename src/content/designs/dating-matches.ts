import type { Design } from '../types';

export const datingMatches: Design = {
  slug: 'dating-matches',
  title: 'Dating app matching',
  summary:
    'Show each user a stack of nearby profiles that fit both people’s preferences: build the stacks in the background with a two-sided geo query, drop already seen profiles with a Bloom filter per user and check every card against the swipes table before it is served, record each swipe with one conditional write keyed by swiper and target, and detect a mutual like with one transaction on an item keyed by the ordered pair, so a match exists once in effect and both people are notified at least once.',
  difficulty: 'Medium',
  minutes: 16,
  requirements: {
    functional: [
      'Create and edit a profile: photos, age, gender, a coarse location, and preferences for age range, gender and maximum distance.',
      'Open the app and see a stack of nearby profiles that fit both people’s preferences, one card at a time, with the next card always ready.',
      'Swipe right to like or left to pass. A swipe is final: the same person is never served to you again after it.',
      'When two people like each other, it is a match: the second swiper sees it at once, and both people get a notification and find it in their match list.',
      'Unmatch, block or delete the account, and disappear from the other person’s stack and match list.',
    ],
    nonFunctional: [
      '60 million profiles, 40 million active in the last 30 days, 20 million daily users at about 100 swipes each: 2 billion swipes a day, about 23,000 a second on average and 50,000 a second at the evening peak. About 30% are likes, and 1% of likes complete a match: 6 million matches a day.',
      'App API: 99.9% of requests answered within 200 ms and without a 5xx, over 28 days, about 55,500 requests a second at peak.',
      'Stacks: 99% of refill requests built within 30 seconds, over 28 days. A refill is asked for while 40 cards are still left, so a refill in time never makes anyone wait.',
      'Swipes: a swipe the API acknowledged is durable, recorded once per swiper and target, and a retry with the same client swipe id gets the same answer, with whether it matched reflecting the pair’s current state.',
      'Matches: one per pair in effect, even when both people like each other at the same instant. 99% of matches handed to the notification service for both people within 60 seconds of the like that completed them, over 28 days.',
      'Never shown again: after a swipe or a block is acknowledged, the API never serves that profile to that person again.',
      'Blocks take effect at once; a deleted account is hidden at once and its data is removed normally within a minute and within 15 minutes unless the purge fails repeatedly on that account, except edge copies of photos, stream records for up to 24 hours and backups.',
      'Losing one of three Availability Zones keeps swiping, stacks and matches inside their objectives.',
    ],
    outOfScope: [
      'Chat after a match.',
      'Ranking models, boosts, a “who liked you” list, payments and subscriptions.',
      'Photo moderation, fake profile detection and reports.',
      'Undoing a swipe.',
      'Sign-in and sessions: a separate identity service issues the tokens the API checks.',
      'Delivering notifications to devices. The notification service applies preferences, quiet hours and channels.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Profile',
      description:
        'userId (a 64-bit number, never reused), age, gender, photo keys, a coarse location cell, preferences (age range, genders, maximum distance), status (active or deleted), lastActiveDay and version (plus 1 on every change). About 2 KB. The source of truth, owned by its user.',
    },
    {
      name: 'Candidate document',
      description:
        'A copy of the searchable fields of every profile that is not deleted, in the candidate index: cell center as a geo point, age, gender, the profile’s own preferences, lastActiveDay, written with the profile’s version as an external version. About 1 KB.',
    },
    {
      name: 'Stack',
      description:
        'For one user: up to 200 candidate ids packed as 8 bytes each, with metadata: the profile version and start time of the build that wrote it, the request id it answered, the build cell and an exhaustedUntil time when nobody new is left. Kept 48 hours. Derived, and rebuilt whenever it is lost.',
    },
    {
      name: 'Seen filter',
      description:
        'A Bloom filter per user over every profile id they swiped on or blocked or were blocked by: 9.6 bits per id at its capacity, 7 hash positions, a count and a capacity, rebuilt at double the capacity when the count reaches it. Kept 48 hours. Derived, and rebuilt from the swipes table whenever it is lost.',
    },
    {
      name: 'Swipe',
      description:
        'Keyed by swiperId and targetId: decision (like, pass, block or blockedBy), clientSwipeId and swipedAt. Written once by a conditional put and never replaced, except that a block adds a blocked time to an existing swipe. About 150 bytes stored.',
    },
    {
      name: 'Pair',
      description:
        'Keyed by the two user ids in ascending order, lo#hi: likedByLoAt, likedByHiAt, and ended (unmatched, blocked or deleted) with endedAt. A match exists while both likes are set and ended is not. Its id, matchId, is the pair key.',
    },
    {
      name: 'Match entry',
      description:
        'Keyed by userId and otherId, one per person in a match: matchId, matchedAt (the time of the second like) and notifiedAt, set once the notification service has accepted this person’s notification.',
    },
    {
      name: 'Refill request',
      description:
        'A queue message: userId, requestId, requestedAt and the profile version the API saw. Worth nothing after 5 minutes.',
    },
  ],
  api: [
    {
      method: 'PUT',
      path: '/profile',
      description:
        'Body: the fields to change, with If-Match: the version the app last read. One conditional update on the profile’s version, so two devices cannot overwrite each other silently; a stale version gets 412 with the current profile. Repeating it with the same body after it applied gets 412, and the app sees its own change in the current profile.',
    },
    {
      method: 'GET',
      path: '/stack?cursor=',
      description:
        'The next page of up to 20 cards. Every card is checked against the swipes table and against both people’s current preferences before it is returned, so a page can be shorter than 20. An empty page while a build is pending carries retryAfterMs. Safe to repeat.',
    },
    {
      method: 'POST',
      path: '/swipes',
      description:
        'Body: clientSwipeId, targetId, decision. Keyed by swiper and target: a retry with the same clientSwipeId gets the same answer, with whether it completed a match reflecting the pair’s current state; a second decision on the same target changes nothing and gets 200 as if it were recorded, which also keeps a block from showing.',
    },
    {
      method: 'GET',
      path: '/matches',
      description:
        'The user’s match entries, newest first, with the cards of the 25 newest: one strongly consistent Query reads all of the user’s entries, about 150 bytes each, and the API sorts them by matchedAt. Cards of deleted accounts are left out.',
    },
    {
      method: 'DELETE',
      path: '/matches/{otherId}',
      description:
        'Unmatch: ends the pair and removes both match entries in one transaction. Repeating it answers 204 again.',
    },
    {
      method: 'POST',
      path: '/blocks',
      description:
        'Body: targetId. One transaction marks both swipe directions, ends the pair and removes both match entries. Repeating it changes nothing.',
    },
    {
      method: 'DELETE',
      path: '/account',
      description:
        'Marks the profile deleted with one conditional write and answers 202; the purge removes the rest, normally within a minute and within 15 minutes unless it fails repeatedly on that account. Repeating it answers 202 again.',
    },
    {
      method: 'push',
      path: 'match notification',
      description:
        'Sent through the notification service to each person in a new match, with matchId, under the idempotency key matchId#userId.',
    },
  ],
  dataFlow: [
    'A profile edit is one conditional write on its version. The profiles table’s stream feeds a relay that writes the candidate document with that version, so the index only moves forward.',
    'When a stack runs low, the API queues a refill. A builder reads the user’s preferences, queries the index for nearby profiles that fit both people, drops the ones the seen filter reports, and writes up to 200 ids to the stack cache.',
    'A page reads 20 ids from the stack and, in one batch, the swipe item for each and each card. Swiped, blocked, deleted and no longer fitting candidates are dropped, so a stale stack only costs slots.',
    'A pass is one conditional put on the swipe key. A like is one transaction: the same put, plus setting this side’s like on the pair item.',
    'The pairs table’s stream carries the moment a pair gets its second like to a relay, which writes both match entries and queues a notification for each person under the key matchId#userId.',
    'A block is one transaction across both swipe directions, the pair and both match entries. A delete hides the profile at once and a purge, started from the profiles stream, ends every pair the person liked, removes their like from it and deletes their data.',
  ],
  highLevel: {
    label: 'From a stack of nearby profiles to one match, told to both people',
    intro:
      'Follow a profile into the candidate index, watch a search on every swipe overload it at the evening peak, then see stacks built in the background, a seen filter, an exact check on every page, swipes recorded once, a mutual like that becomes one match, the notification to both people, blocks and deletes, and a lost zone. The numbers above the diagram are API requests a second at the evening peak, the API’s p95 and its error rate. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Building stacks', bottom: 'Swipes and matches' },
    nodes: [
      { id: 'user', title: 'User', detail: 'App with outbox', column: 0, row: 'middle' },
      { id: 'api', title: 'App API', detail: 'Stateless tasks', column: 1, row: 'middle' },
      {
        id: 'cache',
        title: 'Stack cache',
        detail: 'Stacks, seen filters',
        column: 1,
        row: 'top',
        appearsAt: 2,
      },
      {
        id: 'builder',
        title: 'Builders',
        detail: 'Search, then stacks',
        column: 2,
        row: 'top',
        appearsAt: 1,
      },
      { id: 'profiles', title: 'Profiles', detail: 'Source of truth', column: 2, row: 'middle' },
      { id: 'index', title: 'Candidate index', detail: 'Geo and traits', column: 3, row: 'top' },
      {
        id: 'swipes',
        title: 'Swipe tables',
        detail: 'Swipes, pairs, matches',
        column: 2,
        row: 'bottom',
        appearsAt: 4,
      },
      {
        id: 'relay',
        title: 'Match relay',
        detail: 'Pairs stream',
        column: 3,
        row: 'middle',
        appearsAt: 7,
      },
      {
        id: 'notify',
        title: 'Notifier',
        detail: 'Queue, key per person',
        column: 4,
        row: 'bottom',
        appearsAt: 8,
      },
      {
        id: 'other',
        title: 'Other person',
        detail: 'Liked earlier',
        column: 5,
        row: 'bottom',
        appearsAt: 8,
      },
    ],
    edges: [
      ['user', 'api'],
      ['api', 'profiles', 'r/w'],
      ['profiles', 'index', 'feed'],
      ['api', 'builder', 'more'],
      ['builder', 'index', 'geo'],
      ['builder', 'cache', 'put'],
      ['builder', 'profiles', 'read'],
      ['api', 'cache', 'r/w'],
      ['api', 'swipes', 'r/w'],
      ['swipes', 'relay', 'both'],
      ['relay', 'swipes', 'list'],
      ['relay', 'profiles', 'chk'],
      ['relay', 'notify', 'key'],
      ['notify', 'swipes', 'chk'],
      ['notify', 'other', 'push'],
    ],
    edgeStages: [
      { edge: ['relay', 'swipes'], stages: [7] },
      { edge: ['relay', 'profiles'], stages: [7] },
      { edge: ['notify', 'swipes'], stages: [8] },
    ],
    stages: [
      {
        title: 'Index profiles by place and traits',
        narration:
          'A user edits a profile or moves to a new location cell. The API writes it to the profiles table with one update conditional on the version the app read, and adds 1 to the version. The table’s stream carries the change to a relay, which writes the candidate document into the index with the profile’s version as an external version, so a replayed or late copy of an older version is rejected and the index only moves forward. Locations are stored as coarse cells of about 5 km, never exact points.',
        tradeoff:
          'Searching the profiles table itself would put geo queries on the source of truth, which has no geo index. A separate index fed from the stream costs about a second of lag after an edit and one more system to run; in exchange the API writes one table and never has to publish the change itself, so there is no second write to lose.',
        nodes: ['user', 'api', 'profiles', 'index'],
        travel: [
          ['user', 'api'],
          ['api', 'profiles', 'r/w'],
          ['profiles', 'index', 'feed'],
        ],
        short: 'Index',
        metrics: {
          users: '20M',
          custom: [
            { label: 'Profile edits at peak', value: '560/s' },
            { label: 'Indexed profiles', value: '60M' },
          ],
        },
        load: { api: 51, profiles: 73, index: 40 },
      },
      {
        title: 'Search on every swipe',
        narration:
          'The first version keeps no stacks: on every swipe the API asks a search service for the next card, and the search queries the index. At the evening peak that is 50,000 geo and preference queries a second, each sorting thousands of matches in a city by distance and activity. The index saturates: the next card takes seconds and some swipes fail behind it.',
        tradeoff:
          'A query per swipe is always fresh and needs no other storage. But the answer barely changes between swipes a few seconds apart, so the index repeats the same expensive work tens of thousands of times a second. More index nodes buy time, not a different shape of load: the cost grows with every swipe.',
        nodes: ['user', 'api', 'builder', 'index'],
        travel: [
          ['user', 'api'],
          ['api', 'builder', 'more'],
          ['builder', 'index', 'geo'],
        ],
        short: 'Index overload',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '2 s',
          errorRate: '3%',
          alerts: ['p95Latency', 'errorRate'],
          custom: [{ label: 'Index queries', value: '50K/s', alert: true }],
        },
        load: { api: 90, builder: 100, index: 100 },
        traffic: [
          { edge: ['user', 'api'], kind: 'failed' },
          { edge: ['builder', 'index'], kind: 'heavy' },
        ],
      },
      {
        title: 'Build stacks in the background',
        narration:
          'Now the search becomes a stack builder that the API asks for a refill on a queue. The builder reads the user’s profile, then queries the index for active profiles near the user’s cell whose age and gender fit the user’s preferences and whose own preferences include the user’s age and gender: first within 5 km, then 25 km, then the user’s maximum distance. Each query returns 500 hits ordered by a random score seeded by the request id, so every build draws a different slice of the ring and not the same nearest people again. The builder drops anyone whose own maximum distance is shorter than the distance between them, stops at the first ring that leaves 200 candidates after its drops, orders them by recent activity and distance with a random tie-break for the day, and writes up to 200 ids to the stack cache. About 800 builds a second at peak, 1.5 queries each.',
        tradeoff:
          'One build per 160 swipes plus a daily refresh, at 1.5 queries each, instead of one query per swipe takes the index from 50,000 queries a second to about 1,200. The cost is a stack that can be hours old, so a profile can change after it was placed; the page check below keeps that from showing a wrong card. The builders run behind a queue with at most 200 in flight, which is also the most queries the index can ever see at once.',
        nodes: ['api', 'builder', 'profiles', 'index', 'cache'],
        travel: [
          ['api', 'builder', 'more'],
          ['builder', 'profiles', 'read'],
          ['builder', 'index', 'geo'],
          ['builder', 'cache', 'put'],
        ],
        short: 'Build stacks',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Builds at peak', value: '800/s' },
            { label: 'Index queries', value: '1,200/s' },
          ],
        },
        load: { api: 51, builder: 80, profiles: 73, index: 40, cache: 59 },
      },
      {
        title: 'Drop profiles already seen',
        narration:
          'Before writing the stack, the builder reads the user’s seen filter from the stack cache, a Bloom filter over every profile id they have swiped on, blocked or been blocked by, and drops every candidate it reports as seen. The filter holds 9.6 bits per id at capacity with 7 positions per id; when it is missing or full, the builder rebuilds it at twice the count, as the refill flow shows. A ring that leaves fewer than 200 candidates after this drop sends the builder to the next ring, and a user is marked exhausted for an hour only when the widest ring’s sample leaves fewer than 20.',
        tradeoff:
          'An exact set of ids in memory would take 8 bytes per id, about 16 KB for an average user against 4.8 KB for the filter, and 480 GB rather than 144 GB over the 30 million users who hold one. The filter’s cost is false positives: between about 0.03% of unseen profiles when it is half full and 1% when it is full are hidden until the next rebuild changes the filter, possibly someone who liked the user. It is an optimization only: losing a bit puts a swiped profile back into a stack, and the page check drops it there.',
        nodes: ['builder', 'cache'],
        travel: [['builder', 'cache', 'put']],
        short: 'Seen filter',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Filter, average user', value: '4.8 KB' },
            { label: 'Hidden by mistake', value: '0.03% to 1%' },
          ],
        },
        load: { builder: 80, cache: 59 },
      },
      {
        title: 'Record each swipe once',
        narration:
          'The app keeps every swipe in a local outbox with a clientSwipeId until the API acknowledges it. A pass is one PutItem on the swipes table keyed by swiper and target, conditional on the item not existing. A like is one transaction: the same put, plus setting this side’s like time on the pair item keyed by the two ids in ascending order. A retry finds the item it wrote, sees its own clientSwipeId and gets the same answer. The API acknowledges only after the write is committed, then adds the target to the seen filter, best effort.',
        tradeoff:
          'Appending swipes to a log and storing them later would be cheaper per swipe, but the acknowledgment would come before the swipe can be checked or deduplicated. One conditional write per swipe makes the key itself the deduplication and the acknowledgment durable, at about 65,000 write units a second on the swipes table at peak (95,000 with the pairs half of each like), the largest load in the design, and about 110 TB of swipes a year. A like costs four units instead of one, the price of recording it and its half of the pair together.',
        nodes: ['user', 'api', 'swipes', 'cache'],
        travel: [
          ['user', 'api'],
          ['api', 'swipes', 'r/w'],
          ['api', 'cache', 'r/w'],
        ],
        short: 'Swipe once',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Swipes at peak', value: '50K/s' },
            { label: 'Swipes table writes', value: '65K/s' },
          ],
        },
        load: { api: 51, swipes: 78, cache: 59 },
      },
      {
        title: 'Serve each page with an exact check',
        narration:
          'A page request reads the user’s profile with a strongly consistent read, then 20 ids from the stack. One BatchGetItem reads, for those 20, the user’s own swipe item for each candidate with strongly consistent reads, and each card with eventually consistent reads. A candidate is dropped if that item exists, which covers the user’s swipes and blocks in both directions because a block writes both, if the account is deleted, or if either person’s current age, gender or distance preference no longer fits. The survivors are returned; preferences changed or a move to a new cell ask for a replacement build.',
        tradeoff:
          'Trusting the stack and the filter would save 70,000 reads a second, but the filter lives in a cache that can lose writes, and a stack can be hours old. Checking every served card against the durable swipes table is what makes “never shown again” exact, and checking both people’s current preferences is what makes a stale stack harmless: it costs a shorter page, never a wrong card.',
        nodes: ['user', 'api', 'cache', 'swipes', 'profiles'],
        travel: [
          ['user', 'api'],
          ['api', 'cache', 'r/w'],
          ['api', 'swipes', 'r/w'],
          ['api', 'profiles', 'r/w'],
        ],
        short: 'Exact check',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Pages at peak', value: '3,500/s' },
            { label: 'Checked reads', value: '70K/s' },
          ],
        },
        load: { api: 51, cache: 59, swipes: 78, profiles: 73 },
      },
      {
        title: 'Refill early, and a refill storm',
        narration:
          'When 40 or fewer cards are left, the API sets a refill flag for the user that lasts 60 seconds and, only if it set it, queues a refill, so a user asks at most once a minute; a user with nobody new nearby is not rebuilt for an hour unless they move or change preferences. Then a stack cache shard is replaced empty: about 19,000 of the 150,000 people swiping at that moment need a build within a minute. Their filters are gone too, so each of those builds rebuilds one and takes about 250 ms instead of 200. The builders reach their cap of 200: 160 slots carry the normal 800 builds a second and 40 clear about 160 rebuilding builds a second, so the backlog peaks near 9,400 after a minute and is cleared about 2 minutes after the loss.',
        tradeoff:
          'Asking at 40 cards left gives about 2 minutes of swiping before anyone could wait, at the cost of some cards built and never shown. The cap on builders turns any storm into waiting rather than load: the index never sees more than 200 queries in flight, 1,000 shard searches, which wait in its serving nodes’ search queues rather than being rejected, and the people behind the backlog see a loader for up to about a minute instead of errors.',
        nodes: ['api', 'builder', 'index', 'cache'],
        travel: [
          ['api', 'builder', 'more'],
          ['builder', 'index', 'geo'],
          ['builder', 'cache', 'put'],
        ],
        short: 'Refill storm',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Builders in flight', value: '200 / 200', alert: true },
            { label: 'Backlog peak', value: '~9,400' },
          ],
        },
        load: { api: 51, builder: 100, index: 50, cache: 59 },
        traffic: [{ edge: ['api', 'builder'], kind: 'heavy' }],
      },
      {
        title: 'A mutual like becomes a match',
        narration:
          'Ben liked Ana an hour ago. Ana likes Ben: her transaction sets the second like on their pair item, and a strongly consistent read of the pair right after it finds both likes, so her answer says it is a match. The match exists from that commit. The pairs table’s stream carries the change to the match relay, which acts only on the record where a pair gains its second like with no end set, and writes both match entries back to the swipe tables in one transaction that also checks the pair is still matched and both profiles are active.',
        tradeoff:
          'Writing a swipe and then reading the opposite one from another key lets two people who swipe at the same instant both miss the match. Both likes on one item make the two transactions serialize, so whichever commits second is followed by a read that sees both. Driving the match entries from the table’s stream rather than from the API means the commit is the only step: a crash anywhere after it only delays the entries, and a repeat of the relay writes the same entries again.',
        nodes: ['user', 'api', 'swipes', 'relay', 'profiles'],
        travel: [
          ['user', 'api'],
          ['api', 'swipes', 'r/w'],
          ['swipes', 'relay', 'both'],
          ['relay', 'swipes', 'list'],
          ['relay', 'profiles', 'chk'],
        ],
        short: 'Match',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Matches at peak', value: '150/s' },
            { label: 'Relay lag', value: '~1 s' },
          ],
        },
        load: { api: 51, swipes: 78 },
      },
      {
        title: 'Tell both people',
        narration:
          'After writing the entries, the relay queues one notification for each person. A worker reads that person’s match entry; if it is gone, the match ended and nothing is sent. Otherwise it hands the notification to the notification service under the key matchId#userId and then sets notifiedAt on the entry. When the notification service is down, each job sets its own retry delay before calling, 30 seconds doubling to 15 minutes, at most 40 workers run, and after about 24 hours a job moves to a dead-letter queue to be redriven.',
        tradeoff:
          'Calling the notification service from the relay would make the stream wait behind any outage of that service. A queue per notification costs one more hop and keeps each retry separate; the key per match and person makes every repeat harmless for the 30 days the service keeps keys. The match list, read on every app open, still shows the match if a push is lost.',
        nodes: ['relay', 'notify', 'other', 'swipes'],
        travel: [
          ['relay', 'notify', 'key'],
          ['notify', 'swipes', 'chk'],
          ['notify', 'other', 'push'],
        ],
        short: 'Notify',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Hand-offs at peak', value: '300/s' },
            { label: 'Like to hand-off', value: '~2 s' },
          ],
        },
        load: { notify: 60 },
      },
      {
        title: 'Block, unmatch or delete',
        narration:
          'Ana blocks Ben. One transaction marks the swipe item in both directions, Ana to Ben as a block and Ben to Ana as blocked, ends their pair and deletes both match entries, so from its commit every page check drops each of them for the other, any pending notification finds no entry, and a later swipe by Ben on Ana changes nothing. An unmatch is the same transaction without the swipe items. A deleted account is marked deleted, so pages and match lists drop it at once; the profiles stream removes its document from the index and starts a purge (the purge worker, not drawn) that ends every pair the person liked, removes their like from it, and deletes their match entries, swipes and photos, normally within a minute and within 15 minutes unless it fails repeatedly on that account.',
        tradeoff:
          'Removing a person from every stack that holds them would mean finding those stacks, and nothing indexes stacks by candidate. Checking each card at serve time makes a block or delete take effect without touching any stack, at no extra read. The cost is cards already on a device: up to 23 cards fetched ahead can still show once there, and a swipe on them is absorbed silently.',
        nodes: ['user', 'api', 'swipes', 'profiles', 'index'],
        travel: [
          ['user', 'api'],
          ['api', 'swipes', 'r/w'],
          ['api', 'profiles', 'r/w'],
          ['profiles', 'index', 'feed'],
        ],
        short: 'Block, delete',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '35 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Blocks a day', value: '1M' },
            { label: 'Purge bound', value: '15 min' },
          ],
        },
        load: { api: 51, swipes: 78, profiles: 73, index: 40 },
      },
      {
        title: 'A zone goes down',
        narration:
          'An Availability Zone is lost. 24 of the 72 API tasks go with it, and the 48 left run at about 77% of their CPU at peak. If the zone held serving index nodes, the 5 left serve searches until the standby zone’s nodes take over in under a minute; at peak they run about 1,200 shard searches a second each, 80% of what a node serves at its target. Stack cache shards whose primary was in that zone fail over to their replica in seconds and lose their last writes, which only costs a few rebuilt stacks. The tables, queues, streams and functions are regional and keep going.',
        tradeoff:
          '72 API tasks where 37 would carry the peak is the price of losing a zone without missing the latency objective, and the same margin covers a deploy, which starts new tasks before stopping old ones. The index pays a whole standby zone of nodes for a failover with no reshuffling of data. The cache keeps one replica per shard and accepts losing its last writes, because nothing correct depends on it.',
        nodes: ['user', 'api', 'cache', 'builder', 'index', 'profiles', 'swipes'],
        travel: [
          ['user', 'api'],
          ['api', 'cache', 'r/w'],
          ['api', 'swipes', 'r/w'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '20M',
          requestsPerSecond: '55.5K',
          p95Latency: '40 ms',
          errorRate: '0.02%',
          healthy: '48 / 72',
          custom: [{ label: 'API CPU', value: '77%' }],
        },
        load: { api: 77, cache: 59, builder: 80, index: 80, profiles: 73, swipes: 78 },
      },
    ],
  },
  flows: [
    {
      id: 'open',
      title: 'A user opens the app and gets a precomputed stack',
      kind: 'sync',
      summary:
        'Ana opens the app in the evening. Her stack was built during her last session; the API reads 20 ids from it, checks them against her swipes and both people’s current preferences in one batch, and returns 19 cards in about 30 ms.',
      runsOn:
        'Application Load Balancer with AWS WAF → App API on ECS Fargate → Amazon DynamoDB → ElastiCache for Valkey',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'api', label: 'App API', service: 'ALB + ECS Fargate' },
        { id: 'profiles', label: 'Profiles', service: 'DynamoDB' },
        { id: 'cache', label: 'Stack cache', service: 'ElastiCache for Valkey' },
        { id: 'swipes', label: 'Swipes', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'GET /stack (no cursor)',
          note: 'With her session token, checked by the API without a call. A WAF rate rule keyed by the session header limits any one session.',
        },
        {
          from: 'api',
          to: 'profiles',
          label: 'GetItem u17 ConsistentRead',
          note: 'Her current preferences, cell and version 41. A strongly consistent read, so an edit she just made applies to this page.',
        },
        {
          from: 'api',
          to: 'cache',
          label: 'HGETALL stackmeta:{u17}; GETRANGE stack:{u17} 0 159',
          note: 'One round trip to the shard that holds both keys, which share the hash tag {u17}. The stack was built 3 hours ago for version 41, from her current cell, with 200 ids; the first 20 are read.',
        },
        {
          from: 'api',
          to: 'swipes',
          label:
            'BatchGetItem: swipes (u17, c) × 20 ConsistentRead; profiles c × 20 eventually consistent',
          note: 'One call over two tables, 40 keys. Most swipe items do not exist, and a missing item still costs one read unit. One card turns out to be a person who deleted the account an hour ago, and is dropped.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'keep if no swipe item of hers, active, and both preferences and distances fit',
          note: 'Her age range and genders against the card, and the card’s against her; the distance between the two cells against both maximum distances. 19 cards survive.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {cards[19], cursor: g8.20}',
          note: 'The app preloads the photos from the CDN and shows the first card. 180 ids are left, so no refill is asked for yet; the stack is under 6 hours old and fits her current version, so it is not replaced.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'swipe',
      title: 'A swipe recorded with a client id, so a retry never duplicates it',
      kind: 'sync',
      summary:
        'Ana passes on Carl. The write commits but the answer is lost on a train; the app retries with the same clientSwipeId, finds its own swipe and gets the same answer.',
      runsOn:
        'App outbox → ALB → App API on ECS Fargate → Amazon DynamoDB → ElastiCache for Valkey',
      participants: [
        { id: 'app', label: 'App', service: 'Phone, outbox' },
        { id: 'api', label: 'App API', service: 'ALB + ECS Fargate' },
        { id: 'swipes', label: 'Swipes', service: 'DynamoDB' },
        { id: 'cache', label: 'Seen filter', service: 'ElastiCache for Valkey' },
      ],
      steps: [
        {
          from: 'app',
          to: 'app',
          label: 'outbox: {clientSwipeId: s-9f2, target: c55, pass}',
          note: 'The card leaves the screen at once. The outbox keeps the swipe until an answer arrives, retrying 1 second, then doubling to 5 minutes, for up to 7 days.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /swipes {clientSwipeId: s-9f2, targetId: c55, decision: pass}',
          note: 'The API checks c55 is a valid id and not Ana herself.',
        },
        {
          from: 'api',
          to: 'swipes',
          label:
            'PutItem (u17, c55) {pass, s-9f2} IF attribute_not_exists(targetId), ReturnValuesOnConditionCheckFailure ALL_OLD',
          note: 'Committed to the table, which replicates it across zones before answering. Then the network drops the answer to the phone.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'retry after 1 s: the same body',
          note: 'The app cannot tell a lost answer from a lost request, so it repeats the same clientSwipeId.',
        },
        {
          from: 'api',
          to: 'swipes',
          label: 'PutItem (u17, c55) … → ConditionalCheckFailed, item {pass, s-9f2}',
          note: 'The condition fails and returns the stored item at no read cost. Same clientSwipeId, so this is a replay: nothing is written. Had the id been different, the first decision would still stand and the answer would be the same 200.',
        },
        {
          from: 'api',
          to: 'cache',
          label: 'EVAL addSeen seen:{u17} h1 h2, 20 ms limit',
          note: 'Sets 7 bits derived from two hashes of c55 at the filter’s current size, adds 1 to its count and renews its 48 hours. It does nothing when the filter is missing, so the next build rebuilds it from the swipes table and never trusts a filter with one entry. Best effort: if it fails, the page check still drops c55.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {matched: false}',
          note: 'The outbox entry is removed. One swipe item exists, written once.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'match',
      title: 'A mutual like is detected and the match exists once, with both people told',
      kind: 'async',
      summary:
        'Ben liked Ana an hour ago. Ana likes Ben; her answer says it is a match, the pairs stream gives the relay the moment the pair gained its second like, and each person gets one notification under their own key.',
      runsOn:
        'App API on ECS Fargate → DynamoDB transaction → DynamoDB Streams → match relay on Lambda → Amazon SQS → notify worker on Lambda → notification service',
      participants: [
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'tables', label: 'Swipes, pairs', service: 'DynamoDB' },
        { id: 'relay', label: 'Match relay', service: 'Lambda on the stream' },
        { id: 'queue', label: 'Notify queue', service: 'Amazon SQS' },
        { id: 'worker', label: 'Notify worker', service: 'Lambda' },
        { id: 'notif', label: 'Notifications', service: 'Internal service' },
      ],
      steps: [
        {
          from: 'api',
          to: 'tables',
          label:
            'TransactWriteItems: Put swipe (u17, u42) like IF not exists; Update pair u17#u42 SET likedByLoAt = now',
          note: 'u17 is the lower id, so Ana is lo. Ben’s like set likedByHiAt an hour ago. Had Ben liked her at the same instant, the two transactions would conflict on the pair item; the API retries a TransactionConflict itself, up to 3 times with jitter, because the SDK does not.',
        },
        {
          from: 'api',
          to: 'tables',
          label: 'GetItem pair u17#u42 ConsistentRead → both likes, no end',
          note: 'A read after her own commit sees every earlier commit, so of two people liking at once, at least the one who commits second is told. Ana’s answer is 200 {matched: true, matchId: u17#u42}.',
        },
        {
          from: 'tables',
          to: 'relay',
          label: 'stream record: OLD has one like, NEW has both and no end',
          note: 'The only record of this pair that is the transition; every other pair record is skipped. Records of one item arrive in order.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'tables',
          label:
            'TransactWriteItems: Update match (u17, u42) and (u42, u17) SET matchId, matchedAt; ConditionCheck pair: both likes AND attribute_not_exists(ended); ConditionCheck profiles u17, u42: status = active',
          note: 'Updates rather than puts, so a repeat never clears notifiedAt. If Ana had blocked Ben in the meantime, or either had deleted the account, a check fails and nothing is written or sent.',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'SendMessageBatch: {u17#u42, to u17}, {u17#u42, to u42}',
          note: 'If this fails, or the function dies before it, the batch fails and the stream delivers it again: the entries are written again unchanged and both messages sent. Repeats are harmless because of the keys below.',
        },
        {
          from: 'queue',
          to: 'worker',
          label: 'receive {u17#u42, to u42}',
          note: 'Before calling, the worker sets the message’s visibility to its next retry delay, so a hung call cannot shorten it.',
        },
        {
          from: 'worker',
          to: 'tables',
          label: 'GetItem match (u42, u17) ConsistentRead',
          note: 'The entry exists and has no notifiedAt, so the match is still on and Ben has not been told. A missing entry means an unmatch, block or purge, and the message is deleted.',
        },
        {
          from: 'worker',
          to: 'notif',
          label: 'POST notify {user: u42, template: match, key: u17#u42#u42}, 1 s limit',
          note: 'The service answers 202 and keeps the key 30 days, so a repeated message, or a retry after a lost 202, has no second effect.',
        },
        {
          from: 'worker',
          to: 'tables',
          label:
            'UpdateItem match (u42, u17) SET notifiedAt IF attribute_exists(matchId) AND attribute_not_exists(notifiedAt)',
          note: 'The first condition keeps the write from recreating an entry that an unmatch, block or purge deleted meanwhile. Only the write that succeeds counts the hand-off for the objective, on time if within 60 seconds of matchedAt. Then the message is deleted. Ana’s own notification runs the same way.',
        },
      ],
    },
    {
      id: 'refill',
      title: 'A stack is refilled in the background',
      kind: 'queue',
      summary:
        'Ana has 40 cards left. The API queues one refill; a builder queries the index with both people’s preferences, drops what her seen filter reports, and writes a new stack that only replaces an older build.',
      runsOn:
        'App API → ElastiCache for Valkey → Amazon SQS → builder on Lambda → DynamoDB, Amazon OpenSearch Service → ElastiCache for Valkey',
      participants: [
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'cache', label: 'Stack cache', service: 'ElastiCache for Valkey' },
        { id: 'queue', label: 'Refill queue', service: 'Amazon SQS' },
        { id: 'builder', label: 'Builder', service: 'Lambda, 200 at most' },
        { id: 'profiles', label: 'Profiles, swipes', service: 'DynamoDB' },
        { id: 'index', label: 'Candidate index', service: 'OpenSearch Service' },
      ],
      steps: [
        {
          from: 'api',
          to: 'cache',
          label: 'SET refill:{u17}:41 1 NX EX 60',
          note: 'While serving the page that leaves 40 cards. Only the request that sets the flag queues a refill, so a user asks at most once a minute per profile version. If the send below fails, the flag runs out and the next page asks again.',
        },
        {
          from: 'api',
          to: 'queue',
          label: 'SendMessage {u17, requestId r-77, requestedAt 21:04:10, version 41}',
          note: 'The API counts RefillsRequested only when the send succeeds.',
          style: 'async',
        },
        {
          from: 'queue',
          to: 'builder',
          label: 'receive r-77, batch size 1',
          note: 'A request older than 5 minutes is deleted unbuilt; the next page asks again. A transient failure ends the invocation with an error, and the message returns after the 60-second visibility, at most about 5 times.',
        },
        {
          from: 'builder',
          to: 'profiles',
          label: 'GetItem u17 ConsistentRead',
          note: 'Version 41: age 29, wants men 27 to 36 within 30 km, in cell u33d. A profile whose status is deleted ends the build here: the builder writes nothing and deletes the message.',
        },
        {
          from: 'builder',
          to: 'cache',
          label: 'GET seen:{u17}, HGETALL seenmeta:{u17}',
          note: '3,100 ids recorded against a capacity of 4,000: about 4.8 KB. Had the filter been missing, the builder would Query her swipes with eventually consistent reads, about 155 KB and 20 read units, and rebuild it at twice the count.',
        },
        {
          from: 'builder',
          to: 'index',
          label:
            'search: geo_distance 5 km; gender m, age 27-36; their minAge ≤ 29 ≤ maxAge, wants w; active in 30 days; random_score seed r-77; size 500',
          note: 'Only 210 people fit within 5 km and 150 of them survive the builder’s drops, under 200, so a second query within 25 km follows and returns a random 500 of the thousands who fit there. One query in flight per builder, so at most 200 at once across the fleet.',
        },
        {
          from: 'builder',
          to: 'builder',
          label: 'drop if their max distance < distance, or filter says seen; rank; keep 200',
          note: 'The filter drops 140 of the 500. The rest are ordered by activity bucket, then distance, with a tie-break seeded by user and day.',
        },
        {
          from: 'builder',
          to: 'cache',
          label: 'EVAL setStack stack:{u17} ids, version 41, startedAt, r-77',
          note: 'Writes only if (version, startedAt) is newer than the stack’s, so an older build that finishes late cannot overwrite a newer one. The same script sets answered:{u17}:r-77 with NX and a 10-minute expiry, and only a write that creates that marker counts toward RefillsOnTime, so a repeated delivery of r-77 is counted once. It writes nothing when deleted:{u17} exists, the marker a purge sets before it deletes the user’s keys, so a build that started before a delete cannot leave a stack behind, short of a failover losing the marker, and then the stack expires within 48 hours.',
        },
      ],
    },
    {
      id: 'move',
      title: 'A user moves city or changes preferences',
      kind: 'sync',
      summary:
        'Ana lands in another city and the app sends her new cell. The profile moves to version 42, the index follows within about a second, and her next page drops every old card that is now out of range and asks for a replacement build.',
      runsOn:
        'App API on ECS Fargate → DynamoDB → DynamoDB Streams → index relay on Lambda → OpenSearch Service; refill through Amazon SQS',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'profiles', label: 'Profiles', service: 'DynamoDB + stream' },
        { id: 'relay', label: 'Index relay', service: 'Lambda on the stream' },
        { id: 'index', label: 'Candidate index', service: 'OpenSearch Service' },
        { id: 'refill', label: 'Refill', service: 'SQS + builder Lambda' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'PUT /profile {cell: sp3e} If-Match: 41',
          note: 'The app sends a location only when the coarse cell changes, never an exact point.',
        },
        {
          from: 'api',
          to: 'profiles',
          label: 'UpdateItem u17 SET cell = sp3e, version = 42 IF version = 41',
          note: 'Had another device changed the profile first, the condition fails and the app gets 412 with the current profile to apply its change to.',
        },
        {
          from: 'profiles',
          to: 'relay',
          label: 'stream record u17, version 42',
          note: 'In order per item. The relay turns it into a candidate document.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'index',
          label: 'bulk index u17 version 42, version_type external',
          note: 'Accepted only if 42 is greater than the stored version, so a retried batch carrying 41 is rejected as a conflict, which the relay counts as done. Others nearby now find Ana in sp3e.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'GET /stack?cursor=g8.60',
          note: 'Her stack was built for version 41 in the old city.',
        },
        {
          from: 'api',
          to: 'refill',
          label: 'SET refill:{u17}:42 1 NX EX 60; SendMessage {u17, version 42}',
          note: 'A new version gets its own flag, so a refill asked for under 41 a moment ago does not hold this one back. Every old card fails the distance check, so the page is empty.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {cards: [], retryAfterMs: 1000}',
          note: 'The app shows a loader and asks again in a second; the new build usually lands within that. The same happens after a preference change, where old cards that no longer fit are dropped by the same check.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'block',
      title: 'A block removes two people from each other everywhere',
      kind: 'sync',
      summary:
        'Ana blocks Ben, with whom she matched. One transaction marks both swipe directions, ends the pair and deletes both match entries; from its commit neither is served to the other and Ben’s pending notification finds nothing to send.',
      runsOn: 'App API on ECS Fargate → Amazon DynamoDB → ElastiCache for Valkey',
      participants: [
        { id: 'app', label: 'App', service: 'Phone' },
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'tables', label: 'Swipes, pairs, matches', service: 'DynamoDB' },
        { id: 'cache', label: 'Seen filters', service: 'ElastiCache for Valkey' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /blocks {targetId: u42}',
          note: 'The app removes Ben from its screens at once.',
        },
        {
          from: 'api',
          to: 'tables',
          label:
            'TransactWriteItems: Update swipe (u17, u42) SET blockedAt, d = if_not_exists(d, block); Update swipe (u42, u17) SET blockedAt, d = if_not_exists(d, blockedBy); Update pair SET ended = blocked; Delete match (u17, u42); Delete match (u42, u17)',
          note: 'Five items, ten write units, all or nothing, and repeatable with the same result. Updates create a swipe item that did not exist, so Ben is excluded even though he never swiped on Ana after the match.',
        },
        {
          from: 'api',
          to: 'cache',
          label: 'EVAL addSeen on both filters',
          note: 'Best effort, so new stacks skip them; the page check does not depend on it.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'app',
          label: '204',
          note: 'A notify worker holding Ben’s message finds no match entry and deletes it. If the match relay were still behind, its check that the pair has no end would fail, so it writes no entry and sends nothing.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'delete',
      title:
        'An account delete hides the person at once and purges their data, normally within a minute',
      kind: 'queue',
      summary:
        'Carl deletes his account. He is hidden from every page and match list from the commit, his index document is gone in about a second, and a purge ends every pair he liked and removes his match entries, swipes and photos.',
      runsOn:
        'App API → DynamoDB → DynamoDB Streams → purge starter on Lambda → Amazon SQS → purge worker on Lambda → DynamoDB, Amazon S3, ElastiCache for Valkey; the index relay removes the document on its own',
      participants: [
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'profiles', label: 'Profiles', service: 'DynamoDB + stream' },
        { id: 'relay', label: 'Purge starter', service: 'Lambda on the stream' },
        { id: 'queue', label: 'Purge queue', service: 'Amazon SQS' },
        { id: 'purge', label: 'Purge worker', service: 'Lambda' },
        { id: 'data', label: 'Tables, photos, cache', service: 'DynamoDB, S3, Valkey' },
      ],
      steps: [
        {
          from: 'api',
          to: 'profiles',
          label: 'UpdateItem c55 SET status = deleted, deletedAt, version + 1 IF status = active',
          note: 'Then 202. From here every page and match list that reads his card drops it; a read that is eventually consistent can miss the change for a moment.',
        },
        {
          from: 'profiles',
          to: 'relay',
          label: 'stream record: active → deleted',
          note: 'The purge starter is its own function on its own event source mapping, the second reader of the profiles stream, so a purge never waits on the index. It acts only on a change to deleted and sends one purge message; if the send fails, the batch fails and the stream delivers it again, so the purge is queued at least once. The index relay deletes the document separately, with the new version as its external version.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'SendMessage {purge c55}',
          note: 'Visibility 6 minutes, six times the worker’s 60-second timeout; after 10 receives a message moves to a dead-letter queue.',
        },
        {
          from: 'queue',
          to: 'purge',
          label: 'receive {purge c55, cursor: none}',
          note: 'At most 20 workers run. Each works for up to 45 seconds and, if it is not done, sends itself a continuation with its cursor before deleting the message it holds; a crash between the two only repeats work.',
        },
        {
          from: 'purge',
          to: 'data',
          label:
            'Query swipes c55, pages of 1 MB; for each like: UpdateItem pair SET ended = deleted REMOVE his like time, then delete both match entries whether or not it had both likes',
          note: 'Ending the pair first means a like from a card someone still holds cannot make a new match, and a relay that wrote entries just before is undone by the deletes. Removing his like time leaves nothing of his on the pair but the key, and the entries are deleted every time, since deleting a missing item changes nothing, so a retry after a crash between the two steps still removes them. Up to 10 at a time; Carl’s 2,000 likes take a few seconds.',
        },
        {
          from: 'purge',
          to: 'data',
          label:
            'SET deleted:{c55} EX 48 h first; BatchWriteItem delete his swipes, 25 a call, paced to about 500 a second, UnprocessedItems retried with backoff; DeleteObjects photos/c55/*; DEL every key with his hash tag: stack:{c55}, stackmeta:{c55}, seen:{c55}, seenmeta:{c55}',
          note: 'Then the profile is reduced to a tombstone with his id and status. Other people’s swipes on c55 hold only his id and stay, so he is never served to them; edge copies of his photos expire within an hour, and stream records of his changes within 24 hours.',
        },
      ],
    },
    {
      id: 'never-again',
      title: 'A swiped profile that must never be served again',
      kind: 'sync',
      summary:
        'Ana passed on Carl, but her seen filter lost that bit in a cache failover, and her next build puts Carl back into her stack. The page check finds her swipe in the swipes table and drops him before he reaches her phone.',
      runsOn:
        'Builder on Lambda → ElastiCache for Valkey; App API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'builder', label: 'Builder', service: 'Lambda' },
        { id: 'cache', label: 'Stack cache', service: 'ElastiCache for Valkey' },
        { id: 'api', label: 'App API', service: 'ECS Fargate' },
        { id: 'swipes', label: 'Swipes', service: 'DynamoDB' },
        { id: 'app', label: 'App', service: 'Phone' },
      ],
      steps: [
        {
          from: 'cache',
          to: 'cache',
          label: 'shard failover: the replica had not received the last second of writes',
          note: 'Replication to replicas is asynchronous. The 7 bits for Carl were set on the old primary and are gone.',
        },
        {
          from: 'builder',
          to: 'cache',
          label: 'GET seen:{u17} → Carl not reported; EVAL setStack',
          note: 'Carl is still active nearby and fits both preferences, so he lands at position 12 of the new stack.',
        },
        {
          from: 'api',
          to: 'cache',
          label: 'GETRANGE stack:{u17} ids 0 to 19',
          note: 'Her next page includes Carl’s id.',
        },
        {
          from: 'api',
          to: 'swipes',
          label: 'BatchGetItem swipes (u17, c55) … ConsistentRead → found: pass',
          note: 'Her pass was acknowledged only after it was committed here, and a strongly consistent read returns every acknowledged write.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {cards[19]} without Carl',
          note: 'The cost of the lost bit is one slot in one page. The same check catches a filter rebuilt while a swipe was being written, and a filter lost entirely.',
          style: 'reply',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we detect a mutual like and create the match only once?',
      options: [
        {
          name: 'Write the swipe, then read the opposite swipe',
          pros: 'Simple, and works with any store keyed by swiper.',
          cons: 'Two simultaneous likes are written under different keys; each reads before the other writes, and the match is lost.',
        },
        {
          name: 'An atomic script on an in-memory store keyed by the pair',
          pros: 'Fast, and the record and the check are one step.',
          cons: 'The cache now decides matches, so it must be durable, and a separate match write after it is a second step that a crash can skip.',
        },
        {
          name: 'One transaction per like on an item keyed by the ordered pair',
          pros: 'Both directions live on one durable item, so two likes serialize there; the match exists from the second commit, with no further write needed.',
          cons: 'A like costs four write units instead of one, and the second liker learns of the match from a read after the commit.',
        },
      ],
      choice:
        'The transaction on the pair item lo#hi: Put the swipe if it does not exist, and set this side’s like time on the pair. Each side’s like is set at most once, because only the transaction whose swipe put succeeds touches the pair. Two simultaneous likes conflict on the pair; one fails with a TransactionConflict, which the API retries up to 3 times because the SDK does not, and the read after the commit tells at least the second liker. The match is the state of the pair, both likes and no end, so there is nothing to create; the match entries and notifications follow from the stream record where the pair gains its second like, at least once, made harmless by the pair key and the key matchId#userId.',
    },
    {
      question: 'Which geo query finds candidates that fit both people?',
      options: [
        {
          name: 'Cells as keys in the profiles table',
          pros: 'No other system: a query per nearby cell returns its profiles.',
          cons: 'A dense city cell holds hundreds of thousands of profiles, and every age, gender and preference filter is applied after reading them all.',
        },
        {
          name: 'A search engine with a geo point and filters on both sides’ fields',
          pros: 'One query applies distance, the user’s preferences on the candidate and the candidate’s preferences on the user, and returns a few hundred.',
          cons: 'A cluster to run and keep in sync, and scoring every profile that fits in a dense city’s ring is the expensive part.',
        },
        {
          name: 'A precomputed list of compatible people per user',
          pros: 'A build is a read.',
          cons: 'Every edit changes the lists of thousands of others, and a move invalidates all of them.',
        },
      ],
      choice:
        'OpenSearch with one candidate document per profile that is not deleted, its cell center as a geo point. The filter covers the user’s side (age range, genders, active in 30 days) and the candidate’s side (the user’s age inside their range, the user’s gender in their wants). Distance on the candidate’s side depends on the pair, so the builder drops anyone whose own maximum distance is shorter than the distance it computes from the two cells. Seen ids cannot go into the query, a user has thousands, so the query samples instead: each ring returns 500 hits ordered by a random score seeded by the request id, and the builder moves from 5 km to 25 km to the user’s maximum distance until 200 survive its drops, which averages 1.5 queries a build. A user is marked exhausted only when the widest ring’s sample leaves fewer than 20 unseen. Starting with the small ring keeps most builds from scoring a whole city. The page check enforces both sides again with current profiles, so the index may lag without a wrong card.',
    },
    {
      question: 'How do we keep the next profile ready without overloading search?',
      options: [
        {
          name: 'Query the index on every request',
          pros: 'Always fresh.',
          cons: '50,000 geo queries a second at peak, and a slow query stalls a swipe.',
        },
        {
          name: 'Precompute a stack per active user and refill early',
          pros: 'One build per 160 swipes, and a swipe never waits on search.',
          cons: 'Stacks can be hours old, and some built cards are never shown.',
        },
        {
          name: 'Precompute stacks for everyone overnight',
          pros: 'Predictable batch load.',
          cons: 'Work wasted on the 40 million who will not open the app that day, and useless after someone travels.',
        },
      ],
      choice:
        'Precompute on demand and refill at 40 cards left, about 2 minutes of swiping ahead. A refill is asked for at most once a minute per user and profile version, through a flag set with SET NX EX 60; a user with nobody new nearby is left alone for an hour unless they move or change preferences, so an exhausted user cannot turn into a stream of builds. The builders run behind an SQS queue with a maximum concurrency of 200, which bounds both the build rate, about 1,000 a second, and the index’s queries in flight.',
    },
    {
      question: 'How stale can a stack be, and what keeps a stale one from showing a wrong card?',
      options: [
        {
          name: 'Invalidate every stack that holds a profile when it changes',
          pros: 'Stacks are always current.',
          cons: 'Nothing indexes stacks by candidate; finding the stacks that hold one profile means a reverse index updated on every build.',
        },
        {
          name: 'A short time to live on every stack',
          pros: 'Bounds staleness without tracking anything.',
          cons: 'Rebuilds the stacks of people who are swiping happily, and a block or delete is still visible until the stack expires.',
        },
        {
          name: 'Keep stacks for hours and check every card when it is served',
          pros: 'A change, a block or a delete applies to the next page without touching any stack, and a stale stack costs only slots.',
          cons: 'Two reads per served card, one strongly consistent, and pages can come back shorter than 20.',
        },
      ],
      choice:
        'The check at serve time. A stack is replaced when the user’s own profile version moves past the one it was built for, when it is more than 6 hours old at app open, or when it runs low; otherwise it serves for up to its 48 hours. The first open of a day writes lastActiveDay, which moves the version, so together with the 6-hour rule that is about one refresh a day per daily user. Each page reads the user’s profile strongly consistently and each card eventually consistently, so a candidate’s change made a moment ago can be missed by one page. A build only replaces an older one: the stack write compares the profile version and start time of the builds, so a slow build cannot overwrite a newer stack.',
    },
    {
      question:
        'How do we keep a swiped profile from coming back: a Bloom filter, an exact set, or a check?',
      options: [
        {
          name: 'Query the swipes table per candidate at build time',
          pros: 'Exact.',
          cons: 'About 500 reads per build, 400,000 a second at peak, mostly for candidates the user never reaches.',
        },
        {
          name: 'An exact set of swiped ids in the cache',
          pros: 'Exact while it holds every write, and fast to check.',
          cons: '8 bytes per id: about 480 GB across 30 million users, and a cache failover still drops the last writes.',
        },
        {
          name: 'A Bloom filter per user to build, plus an exact check on the cards served',
          pros: 'About 4.8 KB for an average user. The filter keeps most swiped ids out of stacks, and the check on the 20 cards of a page makes the promise exact.',
          cons: 'False positives hide between about 0.03% and 1% of unseen profiles, and the check costs 20 strongly consistent reads per page.',
        },
      ],
      choice:
        'Both: the filter for building and the check for serving. The filter is sized at 9.6 bits per id for twice the user’s count, with 7 positions from two hashes, and is rebuilt at twice the count when it fills: a false positive rate near 0.03% just after a rebuild and 1% when full. A false positive hides that profile from this user until the next rebuild changes the filter’s size, and it may be someone who liked them; a missing bit only costs a dropped slot at serve time. The heaviest user, 50,000 swipes, has a filter of about 120 KB.',
    },
    {
      question: 'How do we record billions of swipes a day?',
      options: [
        {
          name: 'A relational table sharded by swiper',
          pros: 'Familiar, with transactions inside a shard.',
          cons: '65,000 writes a second and 110 TB a year means many shards to run and rebalance, and the pair of a like often lives on another shard.',
        },
        {
          name: 'Append to a log, acknowledge, and store later',
          pros: 'Cheapest per swipe, and absorbs bursts.',
          cons: 'The acknowledgment comes before the swipe is stored, so it cannot be deduplicated or checked at that moment, and a consumer has to run behind it.',
        },
        {
          name: 'One conditional write per swipe in a key-value table keyed by swiper and target',
          pros: 'The key is the deduplication, the write is durable before the acknowledgment, and the same item is what the page check and the filter rebuild read.',
          cons: 'The largest write and storage cost in the design, paid swipe by swipe.',
        },
      ],
      choice:
        'DynamoDB on demand, partition key swiperId and sort key targetId, no index. 35,000 passes at 1 unit and 15,000 likes at 2 units on this table make 65,000 units a second at peak, 70,000 with purge deletes, which are paced to about 500 a second per account, under the 90,000 it is warmed to and the 100,000 quota it is raised to. A partition takes 1,000 writes a second and a person swipes at most a few a second, so there is no hot key. Items of about 150 bytes stored make about 300 GB a day, about 110 TB a year, kept for as long as the account exists, because a swipe is forever.',
    },
    {
      question: 'How is each match notified at least once, and only once per person in effect?',
      options: [
        {
          name: 'The API pushes after the like commits',
          pros: 'The fastest notification.',
          cons: 'A crash after the commit loses it, and a retry of the like pushes again.',
        },
        {
          name: 'The relay calls the notification service directly',
          pros: 'No queue to run.',
          cons: 'An outage of that service stalls the stream, and with it every match entry behind it.',
        },
        {
          name: 'The relay queues one job per person; a worker hands it off under a key and marks the entry',
          pros: 'Each person’s notification retries on its own, and repeats are harmless at the service and in the count.',
          cons: 'One more queue and a read and a write per notification.',
        },
      ],
      choice:
        'A job per person under the key matchId#userId, which the notification service keeps 30 days. The worker reads the person’s match entry, skips it if the match has ended, calls with a 1-second limit after setting the message’s visibility to the next delay (30 seconds doubling to 15 minutes), and then sets notifiedAt with a condition that it is absent; only that write counts the hand-off. At most 40 workers run, about 500 hand-offs a second against 300 at peak. After 100 receives, about 24 hours, a job moves to a dead-letter queue, which keeps it 14 days from its first enqueue, so a redrive within about 13 days stays inside the 30 days of keys.',
    },
    {
      question: 'What happens with a very popular profile?',
      options: [
        {
          name: 'A counter of likes on the profile item',
          pros: 'Easy to show and to use in ranking.',
          cons: 'Every like becomes a write on one item, and one partition takes only 1,000 writes a second.',
        },
        {
          name: 'Cache the card in every API task',
          pros: 'Fewer reads of the profile item.',
          cons: 'A cached card hides a delete or a preference change for as long as it lives.',
        },
        {
          name: 'Key every write by swiper or by pair, and read the card per page',
          pros: 'Likes on one person spread over as many pair items as there are likers, and the card is read only when it is served.',
          cons: 'Nothing counts a person’s likes, so ranking cannot use it.',
        },
      ],
      choice:
        'No item is keyed by the target of a swipe. A like writes the swiper’s swipe item and the pair item, so a person liked by 100,000 people in an evening receives 100,000 writes on 100,000 different items. Their card is read once per page that holds it: shown to 500,000 people over a 4-hour evening that is about 35 reads a second, against the 6,000 eventually consistent reads a second one partition serves. Everything that notifies them needs their own like first, so it is paced by their own swiping, which a WAF rate rule per session limits.',
    },
    {
      question: 'How do blocks and deletes take effect, and how fast?',
      options: [
        {
          name: 'A block list read by the builder',
          pros: 'One small table.',
          cons: 'Stacks built before the block still hold the person, and the match entries and pending notifications need their own cleanup.',
        },
        {
          name: 'Rebuild both people’s stacks on a block',
          pros: 'The person disappears from the next stack.',
          cons: 'Builds for an event that the page check covers for free, and still nothing for the cards already in flight.',
        },
        {
          name: 'Write the block where the page check already looks',
          pros: 'One transaction makes it effective everywhere the server serves, at once.',
          cons: 'Cards already on a device can still show once there.',
        },
      ],
      choice:
        'A block marks the swipe item in both directions, which the page check reads, ends the pair, which stops the relay, and deletes both match entries, which stops the notify worker, all in one transaction. A delete sets the profile’s status, which the page check and the match list read, so it is hidden at once; the profiles stream removes the index document in about a second and queues a purge that ends every pair the person liked and removes their like time from it, deletes their match entries, swipes and photos, and leaves a tombstone, normally within a minute, and within 15 minutes unless the worker fails repeatedly on the same account, which Purge late pages at about 10 minutes. The purge also sets a deleted marker that stack writes refuse, then deletes every stack cache key with the person’s hash tag: stack, stackmeta, seen and seenmeta. Stream records of their changes live up to 24 hours and point-in-time backups of the profiles table keep a copy for up to 35 days.',
    },
    {
      question: 'How far does ranking and fairness go in this design?',
      options: [
        {
          name: 'A learned score of attractiveness and fit',
          pros: 'More matches per swipe, if it is right.',
          cons: 'A model, its features and its feedback loops, which concentrate attention on a few profiles; out of scope here.',
        },
        {
          name: 'Distance only',
          pros: 'Transparent.',
          cons: 'Shows people who have not opened the app in weeks, so likes go unanswered.',
        },
        {
          name: 'Recent activity, then distance, with a daily random tie-break',
          pros: 'Shows people likely to answer, and the tie-break gives equally active people nearby an equal chance.',
          cons: 'No notion of mutual interest, and a very popular person is still placed in many stacks.',
        },
      ],
      choice:
        'Activity buckets (today, this week, this month; anyone inactive for longer is filtered out by the query), then distance, with a tie-break seeded by user and day, applied by the builder to the sample the query returns: the sample decides who is considered, the order who comes first. That is as far as ranking goes here: the builder is the one place a ranking model would plug in later, as a reordering of the 500 candidates it already fetches.',
    },
  ],
  wrapUp:
    'Index profiles from the table’s stream with external versions. Build stacks in the background behind a queue capped at 200 builders, with a two-sided geo query and a Bloom filter of seen ids, and check every served card against the swipes table and both people’s current preferences, so stale stacks and lost filter bits cost slots, never wrong cards. Record each swipe with one conditional write keyed by swiper and target, and each like in one transaction with the pair item keyed by the ordered pair, so a match exists once from the second commit. Let the pairs stream write the match entries and queue a notification per person under matchId#userId, at least once. Blocks are one transaction; deletes hide at once and purge within 15 minutes unless the purge fails repeatedly on that account.',
  guarantees: {
    provides: [
      {
        property: 'Swipe recording',
        promise:
          'A 200 means the swipe is committed in the swipes table, which replicates it across zones before it answers. There is one swipe item per swiper and target, created by a conditional put; a retry with the same clientSwipeId gets the same answer, and a second decision on the same target leaves the first in place.',
      },
      {
        property: 'Never served again',
        promise:
          'After a swipe or a block is acknowledged, the API never serves that profile to that person again: every card is checked with a strongly consistent read against the user’s own swipe item for that candidate, which a block writes in both directions. Cards already fetched onto another device can show once there, and a swipe on them changes nothing.',
      },
      {
        property: 'Two-sided fit',
        promise:
          'Every served card fits the user’s age, gender and distance preferences and the candidate’s, as of the user’s profile read strongly consistently and the candidate’s read eventually consistently at serve time, so a candidate’s change from the last moment can be missed by one page.',
      },
      {
        property: 'One match per pair',
        promise:
          'Each side’s like is set on the pair item at most once, by the transaction whose swipe put succeeds, so the pair gains its second like once: the match exists from that commit, in effect once, whatever the timing of the two likes. Match entries are written at least once, made harmless by the pair key, and only while the pair has no end and both profiles are active.',
      },
      {
        property: 'Notification',
        promise:
          'Each person in a match is handed to the notification service at least once while the match lasts, made harmless by the key matchId#userId, kept 30 days. Retries back off from 30 seconds to 15 minutes for about 24 hours, then wait in a dead-letter queue for a redrive within about 13 days.',
      },
      {
        property: 'Blocks and unmatches',
        promise:
          'One transaction marks both swipe directions (for a block), ends the pair and deletes both match entries. From its commit neither person is served to the other and neither sees the match; a notification whose worker has not yet read the match entry is not sent.',
      },
      {
        property: 'Account deletion',
        promise:
          'From the commit of the delete, the person is left out of every page and match list read after it; a card read eventually consistently can miss the change for a moment. While the index relay is healthy, their index document is removed within seconds; while the purge starter is healthy, their pairs are ended with their like times removed and their match entries, swipes and photos deleted normally within a minute, and within 15 minutes unless the worker fails repeatedly on the same account, which Purge late pages at about 10 minutes, except edge copies of photos for up to an hour, stream records for up to 24 hours and backups for up to 35 days.',
      },
      {
        property: 'Stack freshness',
        promise:
          'Over 28 days, 99% of refill requests are answered by a stack write within 30 seconds, measured from requests counted when queued. A stack is only replaced by a build of a newer profile version or a later start.',
      },
      {
        property: 'Load bounds',
        promise:
          'At most 200 builds run at once, so the index never has more than 200 builder queries in flight, 1,000 shard searches, which queue on the serving nodes rather than being rejected: 100 per node against a search queue of 1,000, 200 during a failover. A user asks for at most one refill a minute per profile version, and a user with nobody new nearby at most one an hour. No item is keyed by the target of a swipe, so a popular profile adds no hot key.',
      },
      {
        property: 'Profile edits',
        promise:
          'A profile changes only by an update conditional on the version read, and the index applies a document only if its version is newer than the stored one, so it never goes back to an older profile.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, serializes transactions on a shared item, and a strongly consistent read returns every write acknowledged before it.',
      'DynamoDB Streams delivers every committed write of an item once, in order, for 24 hours.',
      'OpenSearch rejects a write whose external version is not greater than the stored one.',
      'The notification service has no second effect for a repeated key within 30 days.',
      'The app keeps an unacknowledged swipe in its outbox with its clientSwipeId and retries it, and never shows a card twice in one session.',
      'User ids are never reused, and server clocks agree within a second (matchedAt and requestedAt only measure lateness; startedAt only orders builds of one profile version, and a wrong order there is harmless because every page is checked).',
      'Nothing in the stack cache needs to survive: any stack or filter can be lost at any moment and is rebuilt.',
    ],
    doesNotGuarantee: [
      'Seeing every eligible profile. Bloom filter false positives hide between about 0.03% and 1% of unseen profiles until the next rebuild, possibly someone who liked the user. A dense ring is sampled 500 at a time, so the nearest person is not always first, and a user who has swiped on more than about 96% of the widest ring can be told for an hour that nobody new is left while a few remain.',
      'Hiding cards already on a device. Up to 23 cards fetched ahead can show once after a swipe on another device, a block or a delete; a swipe on them changes nothing.',
      'Recording a swipe the server never acknowledged. The outbox retries for 7 days; a swipe from an app removed before then is gone, and the profile can come back.',
      'A refill in time during a storm. Requests beyond about 1,000 builds a second wait in the queue, and people whose 40-card cushion runs out see a loader.',
      'Index latency during a storm and an index failover at once. For under a minute, 5 serving nodes carry 80% of their target at peak and the builders can send up to 1,500 queries a second, which is the whole 7,500 shard searches 5 nodes serve, so builds slow down until the standby nodes serve.',
      'A current stack after the index stalls. New profiles and edits reach stacks only after the index relay catches up; the page check still drops anything that no longer fits.',
      'Match entries while the match relay is behind. The second liker sees the match in the answer; both match lists and notifications wait for the relay.',
      'Delivery to the device. The notification service may hold or drop a notification after accepting it; the match list shows the match at the next app open.',
      'A correct answer to a like on someone who just deleted their account. The second liker can be told it is a match; no entry or notification follows, because the relay checks both profiles are active.',
      'Rejecting swipes from a deleted account’s other device. Its session token is checked without a call and stays valid until it expires; swipes it sends meanwhile are stored after the purge and stay as ids, and no match entry or notification follows from them.',
      'Removing photos from edge caches before they expire, up to an hour, the stream records of the person’s changes, up to 24 hours, or the deleted data from point-in-time backups of the profiles table, up to 35 days.',
      'Deleting other people’s swipes on a deleted person. They hold only the id and stay, so the person is never served to them.',
      'Fair exposure. Ranking is activity and distance with a daily tie-break; a popular person is placed in many stacks and receives likes they may never see.',
      'Stacks during a full stack cache outage. Pages come back empty with a retry hint while swipes, matches and notifications continue.',
    ],
  },
  failures: [
    {
      scenario: 'An API task dies after the swipe committed and before it answered.',
      impact:
        'The app gets no answer and the swipe stays in its outbox. The filter bit may be missing.',
      detection: 'ECS task stops and HealthyHostCount; nothing user-facing beyond one retry.',
      recovery:
        'The app retries with the same clientSwipeId on another task; the conditional put fails, returns the stored item with the same id, and the answer replays the first one, with whether it matched read from the pair’s current state. A missing filter bit costs a slot at serve time.',
    },
    {
      scenario: 'Two people like each other at the same instant.',
      impact:
        'Their two transactions touch the same pair item and one is cancelled with a TransactionConflict.',
      detection: 'DynamoDB TransactionConflict on the pairs table; nothing user-facing.',
      recovery:
        'The API retries the cancelled one up to 3 times with jitter. It commits second, its read sees both likes and that person is told at once; the stream carries one transition record, so one pair of entries and, in effect, one notification per person follow.',
    },
    {
      scenario:
        'The match relay dies after writing the match entries and before queueing the notifications.',
      impact: 'The batch counts as failed; the notifications wait for its next delivery.',
      detection: 'Lambda Errors; IteratorAge rises briefly.',
      recovery:
        'The stream delivers the batch again in order. The entries are updated with the same values, the check on the pair passes, and both messages are sent; a person already notified is skipped by the worker because their entry has notifiedAt.',
    },
    {
      scenario: 'A pair record makes the match relay throw on every try.',
      impact:
        'That one match has no entries and no notifications until it is replayed; the second liker saw it in the answer. Other records go on.',
      detection:
        'Work parked: a ticket for any parked record, a page when more than 5 arrive in 5 minutes.',
      recovery:
        'After two tries inside the invocation the relay sends the pair key to the parked queue, kept 14 days, and moves on; only throttling or an outage of the tables fails the batch. After the fix, a replay reads each parked pair and, if it is still matched, writes the entries and queues the notifications. Until then the match counts as late for the notification objective.',
    },
    {
      scenario: 'The notification service is down for 40 minutes at an average hour.',
      impact:
        'Matches are created and listed; only their notifications wait, about 330,000 of them.',
      detection: 'Handoffs failing within minutes; Matches notified late as the backlog clears.',
      recovery:
        'Each job retries after 30 seconds doubling to 15 minutes, with at most 40 workers calling. When the service answers, jobs return within their delay and 40 workers clear about 500 a second against about 140 arriving, so the backlog is gone about half an hour after recovery. A job that ended meanwhile finds no entry and is dropped.',
    },
    {
      scenario: 'A stack cache shard fails over, or is replaced empty.',
      impact:
        'A failover loses about the last second of writes on that shard: a few filter bits and stacks. A shard replaced empty loses an eighth of all stacks and filters; about 19,000 people swiping at peak need a build within a minute.',
      detection:
        'ElastiCache failover events through SNS; RefillsRequested and the refill queue’s age rise.',
      recovery:
        'Lost bits put a few swiped ids back into stacks and the page check drops them. Lost stacks are rebuilt through the refill queue, each with its filter rebuilt from the swipes table, about 250 ms a build: the 40 builder slots left beside the normal load clear about 160 a second, so the backlog peaks near 9,400 and is cleared about 2 minutes after the loss. The other 3.75 million holders on that shard rebuild their stack and filter at their next open: spread over about 8 hours that is at most about 130 more builds a second at 250 ms, about 33 more slots, so the builders run near 96% of their cap that evening and any further burst waits in the queue.',
    },
    {
      scenario: 'The candidate index is slow or red.',
      impact:
        'Builds fail or slow down, so refills are late; people keep swiping through what their stacks hold, about 2 minutes for those who just asked.',
      detection:
        'Refills late from the builders’ counts; Index unhealthy from the domain’s metrics.',
      recovery:
        'A failed build returns its message after 60 seconds, up to about 5 times before the request is 5 minutes old and dropped; the next page asks again. Builds resume when the index answers. Pages, swipes and matches never touch the index, and purges are queued by the purge starter, which does not depend on it; deleted people stay in the index until the index relay catches up, and the page check drops them.',
    },
    {
      scenario: 'The index relay stops for an hour after a bad deploy.',
      impact:
        'Edits, new profiles and deletes do not reach the index; stacks keep serving the old picture, and the page check still drops deleted people and cards that no longer fit. Purges do not wait: the purge starter reads the stream on its own.',
      detection: 'Index behind from the relay’s IteratorAge within minutes.',
      recovery:
        'Roll back; the relay drains the stream in order, and external versions reject anything older than what is stored. A relay stalled for more than 24 hours loses records from the stream, and a rebuild of the affected documents from the profiles table repairs the index. The same 24 hours apply to the other two stream readers: after them, a scan of the pairs table for pairs with both likes, no end and no match entries, and of the profiles table for deleted profiles that are not yet tombstones, replays what the match relay or the purge starter missed.',
    },
    {
      scenario: 'A builder fails on every attempt for one user, for example a corrupt filter.',
      impact: 'That user’s refills fail and their stack runs out.',
      detection: 'Refills late, and BuildFailures with the user id in the logs.',
      recovery:
        'Each request is tried up to about 5 times and dropped at 5 minutes old, and the user’s next page asks again at most once a minute, so a new request starts every minute while up to 5 older ones still retry: about 5 builds a minute for that user, bounded, never a loop. A filter that fails to parse is deleted and rebuilt from the swipes table.',
    },
    {
      scenario: 'The swipes table throttles, for example above its warmed level.',
      impact:
        'Some swipes and pages get 503 after the SDK’s retries; nothing acknowledged is lost.',
      detection:
        'Tables throttled, from WriteThrottleEvents and ReadThrottleEvents; API errors if it lasts.',
      recovery:
        'The app’s outbox retries swipes with backoff, and a page is asked for again. Raise the warm throughput and, if needed, the quota.',
    },
    {
      scenario: 'A very popular profile is liked 100,000 times in an evening.',
      impact:
        'Nothing beyond load spread over 100,000 pair items and their likers’ swipe items; their card is read about 35 times a second at most.',
      detection: 'WriteKeyRangeThroughputThrottleEvents stays at zero.',
      recovery: 'None needed. Their matches and notifications are paced by their own likes.',
    },
    {
      scenario: 'A purge worker dies halfway through an account.',
      impact:
        'Part of the person’s pairs, entries and swipes remain for a few minutes; they are already hidden.',
      detection: 'Lambda Errors; Purge late once the message has waited about 10 minutes.',
      recovery:
        'The message returns after its 6-minute visibility and the purge starts over: every step is a repeatable write or delete, so it finishes within the 15 minutes. After 10 receives it moves to the dead-letter queue and Work parked opens a ticket.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '24 of 72 API tasks go; 48 run at about 77% CPU at peak. Serving index nodes in that zone are replaced by the standby zone within a minute. Cache shards with a primary there fail over in seconds.',
      detection:
        'HealthyHostCount on the API target group, ECS RunningTaskCount, the domain’s Nodes, and cache failover events.',
      recovery:
        'ECS replaces tasks in the healthy zones. DynamoDB, SQS, Lambda and CloudFront are regional or global and keep going; the cache runs without replicas for the affected shards until the zone returns.',
    },
  ],
  capacity: {
    assumptions: [
      '60 million profiles, all indexed, 40 million of them active in the last 30 days, which is what a query asks for; 20 million daily users; 30 million active in the last 48 hours, who hold a stack and a seen filter.',
      '100 swipes per daily user, 30% likes; 1% of likes complete a match. The evening peak is about 2.2 times the average.',
      'Pages of 20 cards. 3 app opens per daily user. A build adds about 160 new cards. Each daily user gets about one refresh build a day on top of the refills: the first open of the day writes lastActiveDay, which moves the profile version, and later opens usually come within 6 hours of a build. This assumption carries weight: if all 3 opens came more than 6 hours apart, refreshes would be 60 million a day and builds about 1,850 a second at peak, over the cap of 1,000, so the excess would wait in the queue until the 6-hour rule is lengthened.',
      'An average stack holder has 2,000 swipes recorded, the heaviest 50,000. A daily user holds about 200 match entries after a year. 5 million filters a day are rebuilt from the swipes table.',
      'Profile edits, including a once-a-day last-active update: 22 million a day. 1 million blocks, 2 million unmatches and 100,000 deletes a day.',
      'About 150,000 people swipe at once at peak, one swipe every 3 seconds. A session averages about 33 swipes; the app asks for the next page when 3 cards are left, so it holds at most 23 cards and a session ends with about 13 fetched cards unseen, two thirds of a page.',
      'Planning figures, to confirm with a load test: 1,500 requests a second per API task of 2 vCPU at full CPU; a build takes 200 ms on average with 1.5 index queries of 60 ms at p95; an index data node serves about 1,500 shard searches a second within that p95, and a query fans out to one copy of each of the 5 primary shards; a notification job takes about 80 ms.',
      'Item sizes: a profile about 2 KB, a candidate document about 1 KB, a swipe about 150 bytes stored, a pair about 150 bytes.',
    ],
    estimates: [
      {
        label: 'Swipes',
        value: '2 billion a day; about 23,000 a second, 50,000 at peak',
        math: '20M × 100 = 2B; ÷ 86,400 ≈ 23,150/s; × 2.2 ≈ 50,000/s. Likes 30%: 15,000/s at peak; passes 35,000/s.',
      },
      {
        label: 'Matches and notifications',
        value: '6 million matches a day, 150 a second at peak; 300 hand-offs a second at peak',
        math: '600M likes × 1% = 6M; ÷ 86,400 ≈ 69/s; × 2.2 ≈ 150/s. Two people each: 12M a day, 300/s at peak.',
      },
      {
        label: 'App API requests',
        value: 'about 55,500 a second at peak',
        math: 'Swipes 50,000 + pages 3,500 (2,500 from swiping at 20 a page, plus 1,000 from opens: each of the 1,500 opens a second ends with about two thirds of a page fetched and unseen) + match lists 1,500 (60M opens ÷ 86,400 × 2.2) + edits, blocks and the rest about 500.',
      },
      {
        label: 'API fleet',
        value: '72 tasks at 51% CPU; 48 after a zone, 77%',
        math: '55,500 ÷ 1,500 ≈ 37 tasks at full CPU. 55,500 ÷ 72 ≈ 771/s per task, 51%; ÷ 48 ≈ 1,156/s, 77%.',
      },
      {
        label: 'Builds',
        value: 'about 32.5 million a day, 800 a second at peak, 160 in flight',
        math: '2B ÷ 160 = 12.5M refills + 20M daily refreshes = 32.5M; ÷ 86,400 ≈ 376/s; × 2.2 ≈ 800/s. 800 × 0.2 s = 160 in flight, 80% of the cap of 200; the cap allows 200 ÷ 0.2 s = 1,000 builds a second.',
      },
      {
        label: 'Index queries',
        value: '1,200 a second at peak, 6,000 shard searches; 40% of the serving nodes',
        math: '800 × 1.5 = 1,200/s × 5 shards = 6,000 shard searches ÷ 10 serving nodes = 600/s each, 40% of 1,500. At the builders’ cap, 1,000 builds × 1.5 = 1,500 queries, 750 each, 50%. With 5 serving nodes during a failover, 1,200 each at peak, 80%. At most 200 queries, 1,000 shard searches, are in flight: 100 per serving node, 200 during a failover, under the search queue of 1,000 per node.',
      },
      {
        label: 'Search instead of stacks',
        value: '50,000 index queries a second',
        math: 'One query per swipe at the peak of 50,000/s, about 40 times the 1,200 the builders send.',
      },
      {
        label: 'Swipes table units',
        value: '70,000 write units and about 71,600 read units a second at peak',
        math: 'Writes: passes 35,000 × 1 + likes 15,000 × 2 (transactional) = 65,000, plus purge deletes at peak, 2.5 accounts × 2,000 = 5,000: 70,000, 78% of the 90,000 it is warmed to. Reads: 3,500 pages × 20 strongly consistent = 70,000 (a missing item still costs 1) + filter rebuilds about 125/s × 12.5 (an average 2,000 swipes × 50 bytes = 100 KB, eventually consistent) ≈ 1,600; 72% of the 100,000 it is warmed to. The per-table quota is raised to 100,000 reads and writes.',
      },
      {
        label: 'Pairs table',
        value: 'about 30,000 writes and 15,000 reads a second at peak',
        math: 'Likes 15,000 × 2 = 30,000, plus blocks, unmatches and purges; the read after each like 15,000. Warmed to 40,000 writes and 20,000 reads, under the per-table quota of 100,000.',
      },
      {
        label: 'Match entries table',
        value: 'about 12,300 read units a second at peak',
        math: 'Match lists 1,500/s, each one strongly consistent Query over about 200 entries × 150 bytes = 30 KB, 8 read units: 12,000. The notify workers add 300 reads. Writes: 300 entries and 300 notifiedAt updates a second, plus about 3,000 purge deletes. Warmed to 20,000 reads and 10,000 writes.',
      },
      {
        label: 'Profiles table',
        value: 'about 58,000 reads a second at peak',
        math: 'Cards 3,500 × 20 × 0.5 = 35,000; the user’s own profile 3,500; match list cards 1,500 × 25 × 0.5 ≈ 18,750; builders 800; ≈ 58,050, 73% of the 80,000 it is warmed to. Writes about 560/s × 2 ≈ 1,100.',
      },
      {
        label: 'Hot profile reads',
        value: 'about 35 a second',
        math: 'Shown to 500,000 people over a 4-hour evening: 500,000 ÷ 14,400 s ≈ 35/s, against 3,000 read units ÷ 0.5 = 6,000 eventually consistent reads a second per partition.',
      },
      {
        label: 'Stack cache memory',
        value: 'about 187 GiB in 317 GiB usable, 59%',
        math: 'Stacks 30M × 1.9 KB (200 × 8 bytes plus metadata) ≈ 57 GB. Filters 30M × 4,000 capacity × 9.6 bits ÷ 8 ≈ 4.8 KB each ≈ 144 GB. 201 GB ≈ 187 GiB. 8 shards of 52.82 GiB, 25% reserved: 8 × 39.6 ≈ 317 GiB.',
      },
      {
        label: 'Exact set instead of the filter',
        value: 'about 480 GB',
        math: '30M × 2,000 ids × 8 bytes = 480 GB, more than three times the 144 GB of filters.',
      },
      {
        label: 'Stack cache commands',
        value: 'about 61,000 a second at peak, about 7,600 per shard',
        math: 'Filter adds 50,000 + pages 3,500 × 2 + builds 800 × 3 + refill flags ≈ 61,000.',
      },
      {
        label: 'Index size',
        value: '60 GB per copy, 15 shards of 12 GB',
        math: '60M × 1 KB = 60 GB; 5 primaries and 2 replicas, one full copy per zone, one shard on each of 15 nodes.',
      },
      {
        label: 'Notify workers',
        value: '40 workers, about 500 hand-offs a second',
        math: '40 ÷ 0.08 s = 500/s against 300 at peak. A 40-minute outage at the average of 140/s leaves 140 × 2,400 ≈ 330,000 jobs; 500 − 140 = 360/s of spare clears them in about 15 minutes once they return, at most 15 minutes after recovery.',
      },
      {
        label: 'Purges',
        value: 'about 2.5 a second at peak, 20 workers clear about 4',
        math: '100,000 a day ÷ 86,400 × 2.2 ≈ 2.5/s. An average account (2,000 swipes, 600 likes) takes about 5 s: 600 pair updates 10 at a time, and 2,000 swipe deletes paced to about 500 a second, half of one partition’s limit, so a purge never throttles the person’s partition. 20 ÷ 5 s = 4/s. The heaviest, 50,000 swipes, takes about 100 s, three 45-second turns with continuations; throttles that still occur are absorbed by retrying UnprocessedItems with backoff. Deletes add about 5,000 writes a second to the swipes table at peak, and the two entry deletes per like about 3,000 a second to the match entries table, which is warmed to 10,000 writes.',
      },
      {
        label: 'Notification retry span',
        value: 'about 24 hours in 100 tries',
        math: '30 + 60 + 120 + 240 + 480 = 930 s, then 95 × 900 s = 85,500 s; ≈ 86,400 s.',
      },
      {
        label: 'Storage a year',
        value: 'about 110 TB of swipes and 33 TB of pairs',
        math: 'Swipes 2B × 150 B = 300 GB a day × 365 ≈ 110 TB. Pairs: nearly every like creates one, 600M × 150 B = 90 GB a day ≈ 33 TB. Profiles 60M × 2 KB = 120 GB. Match entries 12M × 150 B ≈ 1.8 GB a day.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%; refills and notifications 1% late',
        math: '40,320 minutes in 28 days; 0.1% is about 40 minutes of full outage. 0.5% late over any 6 hours is half a 1% budget.',
      },
    ],
    implications: [
      'Swipes are the load and the cost: 65,000 write units a second on the swipes table from swiping (95,000 with the pairs half of each like), 70,000 there with purges, and 70,000 checked reads a second, and 110 TB a year. Every choice that saves an index query (stacks, caps, rings) is cheap next to them, so the design spends reads there only where exactness needs them.',
      'The index sees 1,200 queries a second instead of 50,000, and the builder cap makes 200 queries in flight, 1,000 shard searches, its worst case, so it is sized for that worst case rather than for traffic.',
      'Correctness lives in DynamoDB; the stack cache only saves work. That is why it can keep a single replica per shard and lose its last writes on a failover.',
      'Matches are rare next to likes, 150 a second against 15,000, so a stream relay whose event filter drops 99% of the records and a queue per notification cost little.',
      'The API runs 72 tasks where 37 would carry the peak, so a zone can go. Deploys start new tasks before stopping old ones: at least 100% and at most 125% of 72, 18 new tasks at a time, and a task is ready when its health check passes because it loads nothing first.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The identity service and the notification service are outside this design. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'App API',
        service:
          'An Application Load Balancer with AWS WAF, in front of Amazon ECS on AWS Fargate: 72 tasks of 2 vCPU, 24 per zone, minimum healthy 100%, maximum 125%, a 30-second deregistration delay',
        why: 'Stateless tasks that check the session token, serve pages with the exact check, record swipes and make the block, unmatch and delete writes. A WAF rate rule keyed by the session header limits any one session.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization and RunningTaskCount. Custom: RefillsRequested, pages shortened by the check.',
      },
      {
        part: 'Profiles',
        service:
          'Amazon DynamoDB, on demand: profiles keyed by userId, a stream with new and old images, point-in-time recovery on; warmed to 80,000 reads a second, under the per-table quota of 100,000',
        why: 'The source of truth for profiles. Conditional writes on the version serialize edits from several devices, and the stream is the only path to the index and to the purge.',
        watch:
          'ConsumedReadCapacityUnits, ReadThrottleEvents, WriteThrottleEvents, ConditionalCheckFailedRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Swipe tables',
        service:
          'Amazon DynamoDB, on demand: swipes keyed by swiperId and targetId (warmed to 100,000 reads and 90,000 writes); pairs keyed by lo#hi with a stream of new and old images (warmed to 40,000 writes and 20,000 reads); match entries keyed by userId and otherId (warmed to 20,000 reads for match lists and 10,000 writes for purges)',
        why: 'The conditional put on the swipe key is the deduplication; the transaction across a swipe and its pair is the mutual-like check; the pairs stream carries the moment a match forms to the relay, so the commit is the only step.',
        watch:
          'ConsumedWriteCapacityUnits, ConsumedReadCapacityUnits, WriteThrottleEvents, ReadThrottleEvents, WriteKeyRangeThroughputThrottleEvents, TransactionConflict, ConditionalCheckFailedRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Candidate index',
        service:
          'Amazon OpenSearch Service, Multi-AZ with Standby: 15 r7g.2xlarge.search data nodes, 5 per zone, 10 serving and 5 on standby; 3 m7g.large.search dedicated master nodes; one index of 5 primary shards and 2 replicas, in a VPC',
        why: 'Geo distance plus filters on both people’s fields in one query. With standby, each zone holds a full copy and the standby zone takes over within a minute without moving data, so a zone loss does not reshuffle shards under load.',
        watch:
          'ClusterStatus.red and ClusterStatus.yellow, ClusterIndexWritesBlocked, SearchLatency, SearchRate, ThreadpoolSearchRejected, ThreadpoolSearchQueue, CPUUtilization, JVMMemoryPressure, FreeStorageSpace and Nodes.',
      },
      {
        part: 'Index relay',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the profiles table: batch size 100, starting at TRIM_HORIZON, retrying a failed batch until its records expire; in the index’s VPC, with an SQS interface endpoint for the parked queue',
        why: 'Turns each profile change into a bulk write with the profile’s version as the external version, and a delete for a deleted profile. A record the index refuses as malformed is parked after two tries; an outage fails the batch so the shard waits.',
        watch: 'IteratorAge, Errors, Duration, Throttles and ConcurrentExecutions.',
      },
      {
        part: 'Refill queue and stack builders',
        service:
          'Amazon SQS standard queue (60-second visibility, 1 hour of retention, no dead-letter queue) and AWS Lambda with an SQS event source mapping: batch size 1, maximum concurrency 200, reserved concurrency 200, a 10-second timeout, in the VPC with a DynamoDB gateway endpoint',
        why: 'The queue absorbs storms and the maximum concurrency is the one cap on builds and index queries. A request is worth nothing after 5 minutes, so the builder drops old ones instead of dead-lettering them, and the next page asks again.',
        watch:
          'ApproximateAgeOfOldestMessage and ApproximateNumberOfMessagesVisible; Lambda ConcurrentExecutions, Errors, Throttles and Duration. Custom: RefillsOnTime, BuildFailures, FilterRebuilds.',
      },
      {
        part: 'Stack cache',
        service:
          'Amazon ElastiCache for Valkey, cluster mode with 8 shards of cache.r7g.2xlarge (52.82 GiB), one primary and one replica each in different zones, Multi-AZ with automatic failover, 25% reserved memory, allkeys-lru eviction',
        why: 'Holds stacks, seen filters and refill flags, all derived and all rebuildable, with keys that share the user’s hash tag so one script touches one shard. A lost write costs a slot or a build, never a wrong card.',
        watch:
          'EngineCPUUtilization, DatabaseMemoryUsagePercentage, Evictions, CurrConnections, ReplicationLag and EvalBasedCmdsLatency, per node.',
      },
      {
        part: 'Match relay',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the pairs table: batch size 100, starting at TRIM_HORIZON, retrying a failed batch until its records expire, with an event filter that passes only records whose new image has both likes and no end',
        why: 'Skips every record except a pair gaining its second like with no end, writes both match entries in a transaction that checks the pair and that both profiles are active, and queues a notification per person. A record that throws twice is parked; throttling fails the batch so the shard waits.',
        watch:
          'IteratorAge, Errors, Duration and Throttles. Custom: MatchesCreated and records parked.',
      },
      {
        part: 'Notify queue and workers',
        service:
          'Amazon SQS standard queue (3-minute visibility, 4 days of retention, redrive after 100 receives to a dead-letter queue kept 14 days) and AWS Lambda with an SQS event source mapping: batch size 1, maximum concurrency 40, reserved concurrency 40, a 20-second timeout',
        why: 'Each person’s notification retries on its own; the worker sets its backoff with ChangeMessageVisibility before each call, and the concurrency cap keeps retries from becoming the load that keeps the notification service down.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible, and ApproximateNumberOfMessagesVisible on the dead-letter queue; Lambda Errors. Custom: Handoffs, HandoffErrors, OnTimeNotified.',
      },
      {
        part: 'Notification service',
        service: 'The notification system’s internal API, behind its own load balancer',
        why: 'Takes a user, a template and an idempotency key, answers 202, and keeps the key 30 days, which makes the at-least-once hand-off harmless.',
        watch: 'Custom, from the workers: answers by status code and hand-off latency.',
      },
      {
        part: 'Purge queue and worker',
        service:
          'A purge starter: AWS Lambda with its own DynamoDB Streams event source mapping on the profiles table, starting at TRIM_HORIZON. An Amazon SQS standard queue (6-minute visibility, 4 days of retention, redrive after 10 receives to a dead-letter queue kept 14 days) and AWS Lambda in the VPC, to reach the stack cache, with DynamoDB and S3 gateway endpoints and an SQS interface endpoint for its continuations: batch size 1, maximum concurrency 20, reserved concurrency 20, a 60-second timeout',
        why: 'The starter reads the profiles stream apart from the index relay, so a purge is queued even while the index is down, and sends one message per account that turns deleted. The worker ends every pair a deleted person liked, sets a deleted marker that stack writes refuse, deletes their match entries, swipes and photos and every stack cache key with their hash tag (stack, stackmeta, seen, seenmeta), and leaves a tombstone, 45 seconds of work at a time with a continuation message carrying the cursor.',
        watch:
          'ApproximateAgeOfOldestMessage on the queue and ApproximateNumberOfMessagesVisible on the dead-letter queue; Lambda Errors and Duration.',
      },
      {
        part: 'Photos',
        service:
          'Amazon S3 bucket keyed photos/{userId}/{random}, uploads by presigned URL, served through Amazon CloudFront with a 1-hour cache lifetime',
        why: 'The app preloads the photos of the next cards from the edge. Keys are random, and the purge deletes the user’s prefix with DeleteObjects; edge copies expire within the hour.',
        watch: 'CloudFront Requests, 5xxErrorRate and TotalErrorRate.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on the load balancer, IAM roles per part, AWS KMS for tables, queues and the bucket, AWS CloudTrail',
        why: 'Only the API and the purge write swipes, pairs and profiles, and only the API (unmatch, block) and the purge delete from the tables; match entries are also written by the match relay and the notify worker, and only the index relay writes or deletes candidate documents; only the relays and the purge starter read the streams; only the builders query the index. Locations are stored as coarse cells, and distance is computed between cells, never shown as an exact figure.',
        watch: 'WAF BlockedRequests per rule, and CloudTrail events for role and key changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is measured by the component that does the work and backed by a signal it cannot silence: the queues’ own age, the streams’ iterator age and the load balancer.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second; a strongly consistent read of up to 4 KB costs 1 read unit and an eventually consistent one half, and a read of a missing item still costs the minimum. A Query page stops at 1 MB. A purge paces one account’s deletes to about 500 a second, half a partition, because all of a person’s swipes share one partition key; BatchWriteItem returns throttled deletes as UnprocessedItems, retried with backoff.',
      'A transactional write costs two underlying writes per item, and the capacity is consumed even when the transaction is cancelled. TransactWriteItems takes up to 100 items, one action per item. A conflict with another transaction cancels it with TransactionCanceledException, which the SDKs do not retry, so the API does.',
      'The default on-demand quota is 40,000 read and 40,000 write request units a second per table, one value for every table in the account and Region, adjustable; it is raised here to 100,000, and a table’s maximum throughput setting can cap one table lower; there is no account-level throughput quota for on-demand tables. A new on-demand table sustains 4,000 writes and 12,000 reads a second, and warm throughput can be raised ahead up to the table quota, never lowered.',
      'BatchGetItem reads up to 100 items and 16 MB over several tables, with ConsistentRead set per table, and returns UnprocessedKeys when throttled, retried with backoff.',
      'DynamoDB Streams keeps records 24 hours, each item’s records in order. Records of one transaction can appear at different times, so the relays act on one item’s record alone. No more than two processes should read a shard at once: the profiles stream has two readers, the index relay and the purge starter, and the pairs stream one, the match relay.',
      'A DynamoDB Streams event source mapping retries a failed batch until its records expire by default; ParallelizationFactor, 1 to 10, keeps order per item.',
      'Alarms on AWS/DynamoDB metrics always ignore missing data, whatever the alarm’s setting, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
      'Point-in-time recovery keeps up to 35 days of a table’s history.',
      'An SQS message is at most 1 MiB, visibility lasts at most 12 hours and can be changed per message, and retention is at most 14 days. A dead-letter message keeps its first enqueue time. A redrive policy moves a message after 1 to 1,000 receives.',
      'SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again. ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted, which moves to the back of the queue; dead-letter queues are watched by visible messages.',
      'An SQS event source mapping scales by up to 300 concurrent invocations a minute, its maximum concurrency is between 2 and 1,000 and should not exceed the function’s reserved concurrency, and the queue’s visibility should be at least six times the function’s timeout. The account’s default concurrency is 1,000 a Region, with 100 always left unreserved, and invocations are limited to 10 times the concurrency a second. Reserved concurrency here sums to 260, and each stream reader takes up to one concurrent invocation per stream shard, which grows when a table splits partitions. The pairs table adds thousands of partitions a year, so its mapping carries an event filter, a new image with both likes and no end, and only those records, about 1% of them, invoke the match relay. The quota is raised to 2,000 so the readers keep room. About 1,500 invocations a second at peak are far under the limit.',
      'OpenSearch Multi-AZ with Standby keeps a full copy in each of three zones, serves searches from two, and activates the standby nodes in under a minute after a failure. Shards stay under 65 GB. A query searches one copy of every shard, so each query is 5 shard searches here, and a node’s search queue holds at most 1,000 tasks before it rejects. Cumulative metrics such as ThreadpoolSearchRejected are kept in memory and reset when a node is dropped or replaced, so alarms read their change through DIFF in metric math.',
      'OpenSearch accepts a write with version_type external only if its version is greater than the stored one. It remembers a deleted document’s version only for index.gc_deletes, 60 seconds by default, so an older version written after that would be accepted: in-order stream retries land well inside it, a rebuild from the profiles table writes current profiles and skips deleted ones, and the page check drops a deleted person either way.',
      'ElastiCache metrics are per node; for nodes with more than 2 vCPUs EngineCPUUtilization is the one to watch. Replication to replicas is asynchronous, so a failover can lose the last writes, and failover events come through SNS. In cluster mode, the keys one script touches must hash to the same slot.',
      'S3 DeleteObjects takes up to 1,000 keys a request. S3 supports at least 3,500 writes, deletes included, and 11,000 reads a second per partitioned prefix; one user’s prefix sees a handful.',
      'A WAF rate-based rule can aggregate on a custom key such as a header, over windows of 1, 2, 5 or 10 minutes, with a limit of at least 10, applied near the limit rather than exactly. WAF attaches to an Application Load Balancer.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so delays caused by missing data are written here as a few minutes rather than an exact time.',
    ],
  },
  slos: [
    {
      objective: 'App API: pages, swipes and match lists',
      target: '99.9% answered within 200 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count) for errors, each 5xx count read as zero when absent, and TargetResponseTime for latency. The ratio is missing only when RequestCount is, and such a minute counts as failed. A 412 or a replayed swipe is an answer, not a failure. The usual p95 is about 35 ms.',
    },
    {
      objective: 'Stack refills',
      target: '99% of refill requests answered by a stack write within 30 seconds, over 28 days',
      measure:
        'RefillsRequested, published by the API for each refill it queued, and RefillsOnTime, published by the builders when the stack write creates the request’s answered marker (set with NX, kept 10 minutes, so a request is counted once) and lands within 30 seconds of requestedAt; both counts with no dimensions. Late is RefillsRequested minus RefillsOnTime, so a build that failed, was dropped at 5 minutes or never ran counts as late. A stack write that finds a newer stack already there still answers the request.',
    },
    {
      objective: 'Match notification',
      target:
        '99% of match notifications handed to the notification service within 60 seconds of the second like, for both people, over 28 days',
      measure:
        'MatchesCreated, published by the match relay for each transition it reads, before it writes the entries, so a transition it parks counts too, and OnTimeNotified, published by the workers when the conditional notifiedAt write succeeds within 60 seconds of matchedAt. Late is 2 × MatchesCreated minus OnTimeNotified; a relay retry that counts a match twice adds to the late side, and a match ended before its notification counts as late. Counted per window, a hand-off that lands in the window after its match balances out in steady traffic.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 150 ms in one window; or HealthyHostCount summed over zones below 48 for 5 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Requests fail or are slow: tasks down, a table throttling, or the stack cache slow. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 150 ms is tighter than 200. The quietest hours still bring hundreds of thousands of requests in 5 minutes, so a few 5xx cannot page. Below 48 healthy tasks means more than a zone’s worth is gone; a deploy never lowers the count, because it starts new tasks first. With every task down the load balancer answers 503 itself and the ratio reads 100%, or, once no target is registered and RequestCount is no longer reported, the ratio goes missing, which counts as breaching; either way the alarm pages within minutes. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Refills late',
      metric:
        'Custom: (RefillsRequested − FILL(RefillsOnTime, 0)) / RefillsRequested above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Stacks are built late: builders failing, the index slow, the cap reached in a storm. Dead builders publish nothing, and the filled zero makes the ratio 100% while the API keeps asking. The slow clause keeps every 6-hour period at or under 0.5% late, half the 1% the objective allows. A silent API is caught by API errors. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Refill backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the refill queue above 30 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Refill requests wait unreceived: the builders are at their cap or not running. The queue publishes it, so it works with every builder dead. A storm that drains in a minute or two does not fire it. It returns to OK a few minutes after the age is under 30 s.',
    },
    {
      name: 'Index behind',
      metric:
        'Lambda IteratorAge Maximum for the index relay above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Edits, new profiles and deletes are not reaching the index, so new stacks are built from an old picture of who is nearby and what they want. The once-a-day last-active writes keep records arriving every minute, so silence means the relay is not running. It pages long before records could leave the stream, and returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Match relay behind',
      metric:
        'Lambda IteratorAge Maximum for the match relay above 30 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Match entries and notifications wait. The mapping’s filter invokes the relay only for new matches, and those form every second even at night, so silence means the relay is not running. It returns to OK a few minutes after the age is under 30 s.',
    },
    {
      name: 'Matches notified late',
      metric:
        'Custom: (2 × MatchesCreated − FILL(OnTimeNotified, 0)) / (2 × MatchesCreated) above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Notifications reach the notification service late: workers throttled or failing, or hand-offs failing and then succeeding. Dead workers publish nothing and the filled zero makes the ratio 100%; a dead relay is caught by Match relay behind. The slow clause keeps every 6-hour period at or under 0.5% late, half the budget. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Handoffs failing',
      metric:
        'Custom, from the workers: HandoffErrors / (Handoffs + HandoffErrors) above 5% for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'The notification service refuses or times out. This is the alarm that sees retrying jobs, which the queue’s age leaves out after their third receive. It returns to OK a few minutes after the error share falls under 5%.',
    },
    {
      name: 'Notify backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the notify queue above 120 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Notification jobs wait unreceived: workers not running or throttled. The queue publishes it, so it works with every worker dead. It returns to OK a few minutes after the age is under 120 s.',
    },
    {
      name: 'Purge late',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the purge queue above 300 s for 5 consecutive 1-minute periods, missing data counting as not breaching; or Lambda IteratorAge Maximum for the purge starter above 120 s for 5 consecutive 1-minute periods, missing data counting as breaching',
      meaning:
        'A deleted account has waited about 10 minutes for its purge, before the 15-minute bound, or the purge starter has stopped queueing purges; with missing data as breaching, that clause fires a few minutes after the starter goes silent, still inside the 15-minute bound. Continuation messages are new and young, so only first messages and returned ones age into the first clause. The profiles stream gets records every minute, so a silent starter counts as breaching. It returns to OK a few minutes after both ages are back under their thresholds.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the notify dead-letter queue, the purge dead-letter queue and the parked queue, one alarm each, Maximum over 5 minutes; and a page when the parked queue’s NumberOfMessagesSent passes 5 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'A notification gave up after about 24 hours, a purge failed 10 times, or a relay parked a record. Tickets: the first needs a redrive within about 13 days, inside the 30 days of keys; the others need a fix and a replay. More than 5 parked records in 5 minutes means a bug rather than one bad record, and pages. These queues sit idle, so the alarms can lag by up to 15 minutes. Each returns to OK once its queue is emptied, or a 5-minute period passes with no more than 5 parked.',
    },
    {
      name: 'Tables throttled',
      metric:
        'DynamoDB WriteThrottleEvents and ReadThrottleEvents on the swipes, pairs and profiles tables, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods; purges are paced so they do not trip it',
      meaning:
        'Traffic above a table’s warmed level or a hot key. Swipes are retried by the app’s outbox, so nothing acknowledged is lost, but pages and swipes slow down. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Index unhealthy',
      metric:
        'OpenSearch ClusterStatus.red Maximum at or above 1 for 2 consecutive 1-minute periods, or ClusterIndexWritesBlocked Maximum at or above 1 for 5 consecutive 1-minute periods, or DIFF of the ThreadpoolSearchRejected cluster Sum, through metric math, above 0 in 3 of 5 1-minute periods; missing data counts as breaching for the first two',
      meaning:
        'Some shard has no copy, the index refuses writes, or searches are being rejected for lack of threads. Builds fail and refills turn late; pages and swipes go on. ThreadpoolSearchRejected is a counter that only grows until a node is replaced, so the alarm reads its change from minute to minute, and a reset, which reads as a fall, does not fire it. It returns to OK a few minutes after the status is green or yellow, writes are accepted and the count stops growing.',
    },
  ],
  evolution: {
    mvp: 'One API service, the profiles and swipes tables, the pair transaction for likes, and a builder that queries a small index on each refill. Present from day one because they are hard to add once data exists: the swipe key by swiper and target with the client swipe id, the pair key by ordered ids, profile versions, and the exact check on every served card. Left out at first: the Bloom filter (a few thousand users can be checked at build time), the builder cap, the rings, the notify queue (a direct call with the key is enough at low volume) and the purge continuations.',
    atScale: [
      'At 10x users, the swipes table reaches 650,000 writes a second and over a petabyte a year. It moves to the Standard-Infrequent Access table class, which lowers the storage price for higher read and write prices, worth it once storage costs more than about half of what the reads and writes do, and its key spreads over many more partitions; the exact check stays as it is.',
      'At 10x, the index splits by region of the world into separate domains, since a stack never needs candidates from another continent, and builders route by the user’s cell.',
      'At 10x, the stack cache grows to about 80 shards; stacks of users idle for more than a day are dropped first, since they are rebuilt on open anyway.',
      'At 100x, the design runs in several Regions, each owning the users who live there, with pairs that cross Regions owned by the lower id’s Region.',
    ],
    firstBottleneck:
      'The swipes table, which takes 65,000 write units a second from swiping (95,000 with the pairs half of each like), 70,000 with purges, and 70,000 strongly consistent reads a second at peak and grows by 110 TB a year: it is the largest cost and the first quota to raise. The index comes much later, because the builder cap holds it to 200 queries in flight however many people swipe.',
    avoided: [
      'A search on every swipe. 50,000 queries a second for answers that barely change.',
      'A durable store for the seen filters. The exact check makes a lost bit cost one slot.',
      'Invalidating stacks when a candidate changes. The page check covers it, and nothing indexes stacks by candidate.',
      'A swipe log ahead of the table. The acknowledgment must follow a durable, deduplicated write.',
      'A match table written by the API. The pair item’s state is the match, and the stream writes the entries.',
      'A per-profile like counter. It would turn a popular profile into a hot key. Worth it only with a sharded counter if ranking needs it.',
      'A ranking model. Activity and distance first; the builder is where one would plug in.',
      'Multi-Region. One Region keeps the pair transaction local; worth it when users span continents.',
    ],
  },
};
