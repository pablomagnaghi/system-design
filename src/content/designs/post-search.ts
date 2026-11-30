import type { Design } from '../types';

export const postSearch: Design = {
  slug: 'post-search',
  title: 'Post search',
  summary:
    'Let people search 14.6 billion public posts by keyword, hashtag or mention and get results ranked by relevance, recency or likes: monthly indexes sharded by post and fed from the post table’s stream, every change written with the post’s own version so repeats and reordering are harmless, deletes kept as tombstones, every page checked against the post service before it is shown, a short cache in each API task for the queries a news event floods, and reindexing behind aliases.',
  minutes: 16,
  difficulty: 'Medium',
  requirements: {
    functional: [
      'Users search public posts by keywords, a #hashtag or an @mention, with optional filters: author, language, has media, and a date range.',
      'Results sort by top (text relevance blended with recency and likes, the default), newest first, or most liked.',
      'A search covers the last 30 days by default. A date filter reaches the months kept, the current one and the 23 before it, at most 3 months per query.',
      'A new or edited post is searchable within 15 seconds of its commit for 99% of changes; a cached first page can add up to 5 seconds more.',
      'A deleted or hidden post is not shown from a second after its commit, and leaves the index within the same 15 seconds.',
      'Results come in pages of 20 with a cursor, and show each post’s current text and exact like count, only for posts the viewer may see.',
    ],
    nonFunctional: [
      '40 million daily active users make 100 million search requests a day: about 1,160 a second on average, 3,500 at peak, and up to 15,000 during a news event, most of them on a few queries.',
      '20 million new posts a day and 60 million changes in all (posts, like thresholds, edits, deletes and hides), 1,400 a second at peak. 14.6 billion posts searchable.',
      'Search API: 99.9% of requests answered within 500 ms and without a 5xx, over 28 days.',
      'Freshness: 99% of post changes searchable within 15 seconds of commit, over 28 days.',
      'Losing one of three Availability Zones keeps both objectives, apart from about a minute while the search cluster fails over.',
      'Search is never the source of truth for a post. Indexing is at least once, made harmless by the post’s version.',
    ],
    outOfScope: [
      'Personalized ranking and learned relevance models.',
      'Typos, fuzzy matching, stemming, and search inside images or video.',
      'Searching followers-only posts, private accounts or one’s own drafts.',
      'Computing trending topics. Hashtag search is in scope; deciding which hashtags trend is not.',
      'Posts from before the oldest month kept: the current month and the 23 before it, about 2 years.',
      'The post service and the like service themselves: how posts, accounts, blocks and like counts are stored.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Post',
      description:
        'Owned by the post service, in its DynamoDB table: postId (64 bits, the creation time in milliseconds in its high bits), authorId, text, lang, hasMedia, visibility (public, followers or hidden), status (live or deleted), likeBucket, version (plus 1 on every write to the item, by the post service) and updatedAt. A deleted post becomes a tombstone with no text, removed by TTL 30 days later.',
    },
    {
      name: 'Search document',
      description:
        'One per post, with postId as its id and the post’s version as an external version: postId again as a keyword field with doc values, because _id has no doc values and should not be sorted on, authorId, createdAt, lang, hasMedia, likeBucket, visibility, status, and, only for a live public post, the text and its hashtags and mentions. No _source is stored: hits return only ids and sort values.',
    },
    {
      name: 'Monthly index and alias',
      description:
        'Each calendar month of posts is one index per generation, such as posts-g3-2026.11, holding the posts created that month. The alias posts-2026.11 points to the generation being read. A daily job creates next month’s index and alias ahead of time, since automatic index creation is off, and when a month starts it removes the oldest month’s write-generations entry and, 5 minutes later, deletes that month’s indexes by name, so 24 indexes hold 23 to 24 months of posts.',
    },
    {
      name: 'Index message',
      description:
        'A queue message per committed change: postId, version, commitTime (the stream record’s creation time, rounded down to the second) and the new image of the post. About 2 KB.',
    },
    {
      name: 'Write generations',
      description:
        'One item in a small DynamoDB table that search owns. It lists, for each month kept, the generations its changes are written to, the one its alias reads first: g3 normally, g3,g4 during a reindex, g4,g3 once that month’s alias has flipped, g4 alone before its g3 index is deleted. It has two writers, the month job and the reindex runbook, and each writes it with a condition on the item’s revision number, so a change computed from an older read is refused and made again from a fresh one. A change for a month older than the oldest entry, whose index is gone or about to go, is dropped and counted as OldPostSkipped; a change for a month newer than the newest entry is held and retried like a missing index. A held batch recomputes its target generations from the current item on every retry.',
    },
    {
      name: 'Cursor',
      description:
        'Opaque to the client, not signed: the sort, the sort values of the last result consumed, and the origin time used to score the first page.',
    },
  ],
  api: [
    {
      method: 'GET',
      path: '/search?q=…&sort=top|newest|likes&from=…&lang=…&media=…&since=…&until=…&cursor=…',
      description:
        'Up to 20 posts, each with its current text, like count and author, plus a cursor while more results exist. A read: repeating it changes nothing and answers again from the same cursor. A malformed cursor, a cursor of another sort, or a date range over 3 months or starting before the oldest month kept (the 23 full months before the current one) gets a 400.',
    },
    {
      method: 'internal',
      path: 'posts table stream → index queue',
      description:
        'Every committed write to a post, carried by a relay to the index queue with the post’s version. Delivered at least once and in any order, made harmless by the external version.',
    },
    {
      method: 'POST',
      path: '/internal/posts:batchGetVisible {viewerId, postIds}',
      description:
        'The post service’s batch read, called by the search API: it returns, in the order asked, the posts the viewer may see now, after deletes, hides, account privacy and blocks, with current text and exact like counts. A read, safe to repeat.',
    },
    {
      method: 'POST',
      path: '/internal/posts/{id}/like-bucket {bucket}',
      description:
        'Called by the like service when a post’s count reaches the next power of two. The post service writes likeBucket only if it is missing or lower, and adds 1 to version, so a repeat or a late call changes nothing. The like service is expected to send the call from its own outbox or change stream and repeat it until acknowledged, so it arrives at least once, made harmless by the only-if-lower write. A call that still never arrives leaves the bucket one step low until the next power of two.',
    },
  ],
  dataFlow: [
    'The post service commits every write to a post with its version plus 1. The table’s stream holds each committed write for 24 hours, and a relay copies it to the index queue.',
    'Indexers take changes from the queue and write each post to its month’s index with the post’s version as an external version, so an older or repeated change is rejected as a conflict. A deleted post is written as a tombstone with no text.',
    'A search is normalized and looked up in a 5-second cache in the API task; on a miss, the cluster asks one copy of every shard of the months in range for its best 25 and merges them.',
    'The API sends the candidates to the post service, which returns only the posts the viewer may see now, with their current text and like counts. The API returns up to 20 of them with a cursor of the last one it used.',
    'The next page sends the cursor back; the cluster continues after those sort values.',
  ],
  highLevel: {
    label: 'Index each post by its version, then find it',
    intro:
      'Follow one post from its commit until it shows up in a search, and watch the design grow: the change stream, an index written by version, shards inside monthly indexes, like counts in buckets, a news event that floods every shard, the cache that absorbs it, the check against the post service before anything is shown, the cursor, the older months, a reindex behind aliases and a lost zone. Through the fourth stage the numbers are about the write path; from then on, requests a second are search requests and the bars on the index show its CPU. Numbers are illustrative. Press play, or step through the stages.',
    nodes: [
      {
        id: 'posts',
        title: 'Post service',
        detail: 'Posts table, visible reads',
        column: 0,
        row: 'top',
      },
      {
        id: 'user',
        title: 'User',
        detail: 'Types a query',
        column: 0,
        row: 'middle',
        appearsAt: 4,
      },
      {
        id: 'api',
        title: 'Search API',
        detail: 'Parse, cache, check',
        column: 1,
        row: 'middle',
        appearsAt: 4,
      },
      { id: 'stream', title: 'Change stream', detail: 'Stream + relay', column: 1, row: 'bottom' },
      {
        id: 'cache',
        title: 'Result cache',
        detail: 'In each API task, 5 s',
        column: 2,
        row: 'top',
        appearsAt: 5,
      },
      {
        id: 'broker',
        title: 'Coordinator',
        detail: 'Fan out, merge top 25',
        column: 2,
        row: 'middle',
        appearsAt: 4,
      },
      { id: 'queue', title: 'Index queue', detail: 'SQS, any order', column: 2, row: 'bottom' },
      {
        id: 'cold',
        title: 'Older months',
        detail: 'Only with a date filter',
        column: 3,
        row: 'top',
        appearsAt: 8,
      },
      {
        id: 'shards',
        title: 'Index shards',
        detail: 'Monthly, 3 copies',
        column: 3,
        row: 'middle',
        appearsAt: 1,
      },
      {
        id: 'indexer',
        title: 'Indexers',
        detail: 'Bulk, external version',
        column: 3,
        row: 'bottom',
        appearsAt: 1,
      },
      {
        id: 'backfill',
        title: 'Backfill job',
        detail: 'From a table export',
        column: 4,
        row: 'middle',
        appearsAt: 9,
      },
    ],
    edges: [
      ['posts', 'stream'],
      ['stream', 'queue'],
      ['queue', 'indexer'],
      ['indexer', 'shards', 'bulk'],
      ['user', 'api'],
      ['api', 'cache'],
      ['api', 'broker'],
      ['api', 'posts'],
      ['broker', 'shards'],
      ['broker', 'cold'],
      ['backfill', 'shards'],
    ],
    edgeStages: [{ edge: ['api', 'posts'], stages: [6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Publish every change through the table’s stream',
        narration:
          'The post service stores each post in its DynamoDB table and adds 1 to the post’s version on every write to it. The table’s stream holds every committed write for 24 hours, in order per post. A small relay function reads the stream and copies each write, with its postId, version, commit time and the post as it now is, to the index queue. Search never writes to the posts table; it only reads its stream.',
        tradeoff:
          'Having the post service call search directly is a dual write: a crash between the commit and the call loses the change, and a slow search slows posting. An outbox table would fix that at the cost of a second write per post. The stream is the outbox that already exists: a committed write is in it whatever the writer does next, and the cost is a delay of about a second and a 24-hour window in which the relay must read it.',
        nodes: ['posts', 'stream', 'queue'],
        travel: [
          ['posts', 'stream'],
          ['stream', 'queue'],
        ],
        short: 'Change stream',
        metrics: {
          custom: [
            { label: 'Changes at peak', value: '1,400/s' },
            { label: 'Stream keeps', value: '24 h' },
          ],
        },
        load: { stream: 10, queue: 10 },
      },
      {
        title: 'Index each change with the post’s version',
        narration:
          'Indexers take up to 100 changes at a time from the queue and send them to the cluster in one bulk request. Each document is written with the post’s version as an external version: the cluster stores it only if that version is greater than the one it holds, and answers 409 otherwise, which the indexer counts as done. The queue delivers in any order and sometimes twice, so an edit at version 3 can arrive after a like threshold at version 4; it is rejected, and version 4, which already holds the edit, stays. A deleted post is written as a tombstone: a document with the higher version, the status deleted and no text. Indexes refresh every 5 seconds, so a change is searchable within about 7 seconds of its commit.',
        tradeoff:
          'Writing whatever arrives last would let a slow or repeated message put an old text back. The version costs nothing extra, because the post service already counts its writes, and it makes order and repeats irrelevant. Deleting the document instead of writing a tombstone would be smaller, but the cluster keeps a deleted document’s version only for about a minute by default, after which a late older message would bring the text back.',
        nodes: ['queue', 'indexer', 'shards'],
        travel: [
          ['queue', 'indexer'],
          ['indexer', 'shards', 'bulk'],
        ],
        short: 'Versions',
        metrics: {
          custom: [
            { label: 'Commit to searchable', value: '~7 s' },
            { label: 'Indexer capacity', value: '6,000 docs/s' },
          ],
        },
        load: { queue: 10, indexer: 23 },
      },
      {
        title: 'Shard by post, inside monthly indexes',
        narration:
          'A post goes to the index of the month it was created in, which its postId says, and inside it to one of 6 primary shards by a hash of its id. Each shard holds a complete inverted index for its posts: every term points to the posts in that shard that contain it. A month is about 600 million posts and 150 GB, so a shard is about 25 GB. Every shard has 2 replicas, one copy in each of three zones.',
        tradeoff:
          'Sharding by term sends a query to few shards, but a popular term makes one giant hot shard and a two-word query must join lists across machines. Sharding by post spreads load evenly and answers every query locally on each shard, and in exchange every query asks every shard of the months it covers: usually 12 shard requests for the default 30 days. Three copies cost three times the storage, and buy a zone that can go without moving data.',
        nodes: ['shards'],
        travel: [],
        short: 'Shards',
        metrics: {
          custom: [
            { label: 'Searchable posts', value: '14.6B' },
            { label: 'Shards per month', value: '6 × 3 copies' },
          ],
        },
        load: { shards: 1 },
      },
      {
        title: 'Rank likes by bucket, not by count',
        narration:
          'Likes arrive far more often than posts. The like service, which owns exact counts, tells the post service only when a post’s count reaches the next power of two: 1, 2, 4, 8 and so on. The post service sets likeBucket only if it is missing or lower, adds 1 to the version, and the change reaches the index like any other. A post that ends with 1,000 likes causes 10 such writes in its life, and about 2 per post on average.',
        tradeoff:
          'Updating the index on every like would make the write load the like rate, mostly for posts nobody searches. Buckets keep it at about 39 million writes a day, two thirds of all changes, and the cost is a ranking that only knows a count within a factor of two; an unlike never lowers the bucket. The count on screen is exact, because it comes from the post service when the page is shown.',
        nodes: ['posts', 'stream', 'queue', 'indexer', 'shards'],
        travel: [
          ['posts', 'stream'],
          ['stream', 'queue'],
          ['queue', 'indexer'],
          ['indexer', 'shards', 'bulk'],
        ],
        short: 'Like buckets',
        metrics: {
          custom: [
            { label: 'Like bucket changes', value: '39M/day' },
            { label: 'Share of changes', value: '65%' },
          ],
        },
        load: { stream: 10, queue: 10, indexer: 23, shards: 1 },
        traffic: [{ edge: ['stream', 'queue'], kind: 'heavy' }],
      },
      {
        title: 'A news event floods every shard',
        narration:
          'Searches start arriving. The search API parses each one and sends it to the cluster, whose coordinating node asks one copy of each of the 12 shards of the last 30 days and merges their best results. Then a final ends and 15,000 searches a second arrive, 12,000 of them for about 50 queries such as #finals. Each identical search costs the same 30 ms of shard CPU as the first, about 450 vCPU against the 144 that serve searches. Shards reject work, latency climbs past two seconds and searches fail.',
        tradeoff:
          'More replicas would add CPU, but each one is a full copy of every month, and the work being repeated is the same query computing the same answer thousands of times a second. Repeated questions are cheaper to remember than to answer again.',
        nodes: ['user', 'api', 'broker', 'shards'],
        travel: [
          ['user', 'api'],
          ['api', 'broker'],
          ['broker', 'shards'],
        ],
        short: 'News spike',
        metrics: {
          users: '40M',
          requestsPerSecond: '15K',
          p95Latency: '2.5 s',
          errorRate: '3%',
          alerts: ['p95Latency', 'errorRate'],
        },
        load: { api: 67, broker: 100, shards: 100 },
        traffic: [{ edge: ['broker', 'shards'], kind: 'failed' }],
      },
      {
        title: 'Remember results for 5 seconds in each API task',
        narration:
          'Each API task now keeps the ids and sort values of the pages it computed, keyed by the normalized query, sort, filters and cursor, for 5 seconds. Identical searches that miss at the same moment wait for the one query already in flight instead of sending their own. A hot query costs at most one cluster query per task every 5 seconds: after autoscaling to 12 tasks, with 50 hot queries, about 120 a second. The other 3,000 searches a second miss 70% of the time, so the cluster sees about 2,220 a second, fewer than on a normal peak.',
        tradeoff:
          'A shared cache cluster would let every task reuse every other task’s results and would raise the hit rate of the long tail, at the price of a service to run, fail over and size. The queries a news event floods are exactly the ones a per-task cache catches, and it cannot fail on its own. The cost is up to 5 seconds of staleness on a cached page, and the cache never holds post text, so a deleted post in a cached page is still dropped before it is shown.',
        nodes: ['user', 'api', 'cache', 'broker', 'shards'],
        travel: [
          ['user', 'api'],
          ['api', 'cache'],
          ['api', 'broker'],
          ['broker', 'shards'],
        ],
        short: 'Result cache',
        metrics: {
          users: '40M',
          requestsPerSecond: '15K',
          p95Latency: '60 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Cluster queries', value: '~2,220/s' }],
        },
        load: { api: 50, cache: 10, broker: 46, shards: 46 },
      },
      {
        title: 'Fan out, merge, then check every post with its owner',
        narration:
          'On a miss, the coordinator sends the query to one copy of each shard in range. Every query carries the filters status live and visibility public, plus the user’s own; each shard scores its matches and returns its best 25 by the requested sort, and the coordinator merges them into one list of 25. The API then sends those 25 ids and the viewer to the post service, which returns only the posts the viewer may see now: not deleted, not hidden, from an account that is still public and that has not blocked the viewer or been blocked by them. The API returns up to 20 of them in rank order.',
        tradeoff:
          'Trusting the index alone would show a post for up to 15 seconds after its delete, and longer from a cached page. Checking with the post service costs one batch read per page and makes its answer the last word: a deleted or hidden post is not shown from a second after its commit. Asking for 25 to show 20 leaves room for the few that are dropped; a page that loses more is returned short rather than paying a second round.',
        nodes: ['api', 'broker', 'shards', 'posts'],
        travel: [
          ['api', 'broker'],
          ['broker', 'shards'],
          ['api', 'posts'],
        ],
        short: 'Merge, check',
        metrics: {
          users: '40M',
          requestsPerSecond: '3.5K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Search CPU at peak', value: '51%' }],
        },
        load: { api: 16, cache: 10, broker: 51, shards: 51 },
      },
      {
        title: 'Paginate with a cursor',
        narration:
          'The response carries a cursor: the sort values of the last candidate the page used, such as createdAt and postId for newest, and the origin time the first page was scored with. The next page sends it back and the cluster continues after those values, with the same filters and the same origin. Every sort ends with postId, so no two posts tie.',
        tradeoff:
          'An offset gets slower with depth and is refused past 10,000 results, and new posts shift every page. A cursor makes every page as cheap as the first, and in exchange users cannot jump to page 50. Sorted by newest, a post’s key never changes, so results stay stable while the user scrolls. Sorted by top or likes, a post whose score or bucket changes across the cursor can be skipped or shown again, so the app drops repeats by postId.',
        nodes: ['user', 'api', 'broker', 'shards', 'posts'],
        travel: [
          ['user', 'api'],
          ['api', 'broker'],
          ['broker', 'shards'],
          ['api', 'posts'],
        ],
        short: 'Cursor',
        metrics: {
          users: '40M',
          requestsPerSecond: '3.5K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
        },
        load: { api: 16, broker: 51, shards: 51 },
      },
      {
        title: 'Search older months only when asked',
        narration:
          'The default 30 days usually span the current and the previous month, two indexes. On the 31st of a month they fit in one, and on 1 March (and 2 March outside leap years) they reach back into January, three. A query with a date filter names the aliases of the months it covers, at most 3 months, so 4 indexes and 24 shard requests. The older months sit on the same nodes using disk but almost no CPU. When a month starts, the month job removes the oldest month’s write-generations entry and deletes its indexes 5 minutes later, so 24 indexes hold 23 to 24 months of posts.',
        tradeoff:
          'Searching all 24 months on every query would ask 144 shards each time for posts few people want. The window makes the common query cheap, and costs users an explicit filter to reach older posts. Moving old months to cheaper read-only storage would cut cost, but an edit or delete of an old post would then need the index moved back before it could be applied.',
        nodes: ['broker', 'shards', 'cold'],
        travel: [
          ['broker', 'shards'],
          ['broker', 'cold'],
        ],
        short: 'Old months',
        metrics: {
          users: '40M',
          requestsPerSecond: '3.5K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Default window', value: '30 days' },
            { label: 'Kept', value: '23 to 24 months' },
          ],
        },
        load: { broker: 51, shards: 51, cold: 5 },
      },
      {
        title: 'Reindex behind aliases',
        narration:
          'A new analyzer needs every post written again. Empty indexes of generation g4 are created for the 24 months kept and for next month, and every month’s entry in the write-generations item becomes g3,g4, so indexers write every change to both. Five minutes later the posts table is exported as of that moment to S3, which reads none of the table’s capacity. The export’s files follow the table’s partitions, not months, so a first pass of the backfill job sorts its items into one S3 prefix per month, in about 8 hours. The job then writes them into g4, a month at a time, at 20,000 documents a second, each with its version, so a newer live write always wins. When a month’s live document counts in both generations agree within 0.01%, one alias request moves posts-2026.03 from g3 to g4 at once.',
        tradeoff:
          'Reindexing inside the cluster would need the documents’ source, which is not stored, and would load the cluster with reads. Rebuilding from the table export costs about 9 days at this rate and up to about four months of extra copies at once, and keeps the post service’s table out of it. Reads never see a half-built index, and flipping a month’s alias back is the rollback for the day both of its generations are still written.',
        nodes: ['backfill', 'shards', 'indexer', 'broker'],
        travel: [
          ['backfill', 'shards'],
          ['indexer', 'shards', 'bulk'],
          ['broker', 'shards'],
        ],
        short: 'Reindex',
        metrics: {
          users: '40M',
          requestsPerSecond: '3.5K',
          p95Latency: '130 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Backfill', value: '20,000/s' },
            { label: 'Full rebuild', value: '~9 days' },
          ],
        },
        load: { broker: 59, shards: 59, indexer: 23 },
      },
      {
        title: 'A zone goes down',
        narration:
          'An Availability Zone is lost. The cluster keeps a full copy of the data in each zone and holds one zone’s nodes as standby: if the lost zone was serving, the standby nodes take over in under a minute, and 18 nodes serve searches again, as before. 3 of 9 API tasks and 1 of 3 indexers go with the zone; the 6 API tasks left run at about 23% at peak and the 2 indexers can take 4,000 changes a second against 1,400. Connections through the load balancer’s node in that zone break and clients retry.',
        tradeoff:
          'Keeping a zone’s worth of nodes idle costs a third of the data nodes, and buys a zone loss with no data to move before searches are served again and no loss of search capacity. With one replica and no standby, the remaining nodes would serve every search and rebuild copies at the same time. For about a minute some searches fail, which the 40 minutes of error budget absorbs.',
        nodes: ['user', 'api', 'broker', 'shards', 'indexer'],
        travel: [
          ['user', 'api'],
          ['api', 'broker'],
          ['broker', 'shards'],
          ['indexer', 'shards', 'bulk'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '40M',
          requestsPerSecond: '3.5K',
          p95Latency: '130 ms',
          errorRate: '0.05%',
          healthy: '6 / 9',
          alerts: ['healthy'],
          custom: [{ label: 'Standby takeover', value: '< 1 min' }],
        },
        load: { api: 23, broker: 51, shards: 51, indexer: 35 },
      },
    ],
  },
  flows: [
    {
      id: 'create',
      title: 'A post is created and becomes searchable',
      kind: 'async',
      summary:
        'Ana posts “Watching the #finals with friends”. The post service commits p42 at version 1; the stream and the relay put it on the index queue, and an indexer writes it to the November index; it is searchable within about 7 seconds of its commit.',
      runsOn:
        'Amazon DynamoDB → DynamoDB Streams → AWS Lambda relay → Amazon SQS → indexer on ECS Fargate → Amazon OpenSearch Service',
      participants: [
        { id: 'posts', label: 'Posts table', service: 'DynamoDB (post service)' },
        { id: 'stream', label: 'Change stream', service: 'DynamoDB Streams' },
        { id: 'relay', label: 'Relay', service: 'AWS Lambda' },
        { id: 'queue', label: 'Index queue', service: 'Amazon SQS' },
        { id: 'indexer', label: 'Indexer', service: 'ECS Fargate' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
      ],
      steps: [
        {
          from: 'posts',
          to: 'stream',
          label: 'INSERT p42 {version 1, status live, visibility public, 12:00:04.300}',
          note: 'The post service’s commit. The stream holds it for 24 hours whatever happens next, so there is no publish step to lose.',
          style: 'async',
        },
        {
          from: 'stream',
          to: 'relay',
          label: 'batch of up to 100 records, polled 4 times a second',
          note: 'The relay is one of at most two readers of each stream shard; the post service’s own consumer is the other.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'SendMessageBatch {p42, version 1, commitTime 12:00:04, new image}',
          note: 'The relay only copies fields and counts ChangesRelayed, so only an SQS error can make it fail; then it retries the failed entries and, if they still fail, throws, and the whole batch is read again. Repeats are harmless.',
        },
        {
          from: 'queue',
          to: 'indexer',
          label: 'receive 10 at a time until 100 or 200 ms; visibility 30 s',
          note: 'The indexer extends the visibility of the messages it holds every 10 seconds. A task that dies lets them return within 30 seconds.',
        },
        {
          from: 'indexer',
          to: 'indexer',
          label: 'month from postId: 2026.11; its generations in the write-generations item: g3',
          note: 'Live and public, so the document gets the text, the hashtag finals and the mention list. A post that is not live and public would get a document with no text.',
        },
        {
          from: 'indexer',
          to: 'index',
          label: '_bulk index posts-g3-2026.11/p42 version 1 version_type external',
          note: 'Stored, since no version was held. Then the indexer deletes the messages, and counts IndexedOnTime because the acknowledgment came 1.2 seconds after the commit time, under 10. The index refreshes every 5 seconds, so p42 is searchable by about 12:00:11.',
        },
      ],
    },
    {
      id: 'reorder',
      title: 'An edit arrives after a newer change and is rejected',
      kind: 'queue',
      summary:
        'Ana fixes a typo in p42 (version 2), and a second later the first like sets likeBucket 1 (version 3). The message for version 2 is held by an indexer that dies, so version 3 is indexed first; version 2 comes back 30 seconds later and gets a 409.',
      runsOn: 'Amazon SQS → indexers on ECS Fargate → Amazon OpenSearch Service',
      participants: [
        { id: 'queue', label: 'Index queue', service: 'Amazon SQS' },
        { id: 'a', label: 'Indexer A', service: 'ECS Fargate' },
        { id: 'b', label: 'Indexer B', service: 'ECS Fargate' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
      ],
      steps: [
        {
          from: 'queue',
          to: 'a',
          label: 'receive {p42, version 2, the edited text}',
          note: 'Indexer A builds a bulk and its task stops before sending it, for example on a deploy that killed it.',
        },
        {
          from: 'queue',
          to: 'b',
          label: 'receive {p42, version 3, edited text, likeBucket 1}',
          note: 'The new image of version 3 is the whole post after both writes, so it carries the edit too.',
        },
        {
          from: 'b',
          to: 'index',
          label: '_bulk p42 version 3 external → 200',
          note: 'Stored over version 1. Searches now find the edited text and rank it with one like.',
        },
        {
          from: 'queue',
          to: 'b',
          label: 'version 2 visible again after 30 s; receive count 2',
          note: 'A’s visibility ran out. One receive on the count, of the 5 that would move it to the dead-letter queue.',
        },
        {
          from: 'b',
          to: 'index',
          label: '_bulk p42 version 2 external → 409 version conflict',
          note: 'The cluster holds version 3, which is greater. The indexer counts a conflict, treats it as done and deletes the message. The index never goes back to an older post, whatever the order of arrival.',
        },
      ],
    },
    {
      id: 'delete',
      title: 'A post is deleted and leaves the results',
      kind: 'async',
      summary:
        'Ana deletes p42 at 12:10:00. A cached page that still lists it is checked by the post service and p42 is dropped at once; the tombstone at version 4 reaches the index seconds later, and a late copy of version 3 is rejected.',
      runsOn:
        'Search API on ECS Fargate → post service; DynamoDB Streams → relay → Amazon SQS → indexer → Amazon OpenSearch Service',
      participants: [
        { id: 'posts', label: 'Post service', service: 'DynamoDB + its API' },
        { id: 'api', label: 'Search API', service: 'ECS Fargate' },
        { id: 'queue', label: 'Index queue', service: 'Amazon SQS' },
        { id: 'indexer', label: 'Indexer', service: 'ECS Fargate' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
      ],
      steps: [
        {
          from: 'posts',
          to: 'posts',
          label: 'p42: status deleted, text removed, version 4',
          note: 'The post service keeps the item as a tombstone for 30 days, then TTL removes it. The relay ignores removals.',
        },
        {
          from: 'api',
          to: 'posts',
          label: 'batchGetVisible {viewer u9, 25 ids incl. p42} at 12:10:01',
          note: 'A cached page for “#finals” computed at 12:09:58 still lists p42. The post service no longer returns it.',
        },
        {
          from: 'posts',
          to: 'api',
          label: '24 visible posts, p42 absent',
          note: 'The page shows 20 of them. Nobody sees p42 once the post service’s read reflects the delete, within a second of it, from the cache or the index.',
          style: 'reply',
        },
        {
          from: 'queue',
          to: 'indexer',
          label: '{p42, version 4, status deleted}',
          note: 'Through the same stream and relay as any change.',
        },
        {
          from: 'indexer',
          to: 'index',
          label: '_bulk p42 version 4 external: {status deleted, createdAt}, no text',
          note: 'A tombstone, not a delete: the version stays stored, so it keeps rejecting older copies for as long as the index exists. Searches filter on status live, so p42 leaves the results by about 12:10:07. The old text stays on disk until a segment merge removes it.',
        },
        {
          from: 'indexer',
          to: 'index',
          label: 'a repeated {p42, version 3} from the relay → 409',
          note: 'Had p42 been deleted outright, the cluster would forget its version after about a minute and this copy would bring the text back.',
        },
      ],
    },
    {
      id: 'search',
      title: 'A user searches by keyword with filters, ranked by top',
      kind: 'sync',
      summary:
        'Bruno searches “final penalty” in English with media, sorted by top. The query misses the task’s cache, the cluster ranks the last 30 days by relevance, recency and likes, and the post service returns the 23 posts he may see.',
      runsOn:
        'Application Load Balancer with AWS WAF → search API on ECS Fargate → Amazon OpenSearch Service → post service',
      participants: [
        { id: 'app', label: 'App', service: 'Phone or browser' },
        { id: 'api', label: 'Search API', service: 'ALB + ECS Fargate' },
        { id: 'coord', label: 'Coordinator', service: 'OpenSearch data node' },
        { id: 'shards', label: '12 shards', service: 'OpenSearch Service' },
        { id: 'posts', label: 'Post service', service: 'Internal API' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'GET /search?q=final penalty&sort=top&lang=en&media=1',
          note: 'With the user’s session token. A rate rule in the firewall limits each address to 3,000 requests in 5 minutes.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'normalize, key = hash(q, sort, filters, first page): miss',
          note: 'The key holds no viewer: what differs per viewer is applied after the cache. Origin = now, 12:20:00; a page served from the cache carries the origin it was computed with.',
        },
        {
          from: 'api',
          to: 'coord',
          label:
            'search posts-2026.11,posts-2026.10: match text AND; filter live, public, en, media, since 30 d; size 25',
          note: 'function_score multiplies BM25 by a decay on createdAt from the origin, halving every 2 days, and by a factor that grows with likeBucket. Sort by _score then the postId keyword field. Client timeout 350 ms.',
        },
        {
          from: 'coord',
          to: 'shards',
          label: 'query phase on one copy of each of 12 shards',
          note: 'Each shard returns its best 25 ids and sort values; the coordinator merges 300 into 25. About 30 ms of shard CPU in all.',
        },
        {
          from: 'coord',
          to: 'api',
          label: '25 hits: ids and sort values only',
          note: 'No source is stored, so there is no fetch of text from the index. The API caches the page for 5 seconds.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'posts',
          label: 'batchGetVisible {viewer bruno, 25 ids}, 100 ms limit',
          note: 'Two are dropped: one deleted a second ago and one from an author who blocked Bruno. The post service returns current text and exact like counts.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {20 posts, cursor {top, after [8.41, p8812], origin 12:20:00}}',
          note: 'The 20 shown are the first 22 candidates minus the 2 dropped, so the cursor holds candidate 22’s values; candidates 23 to 25 come back on the next page.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'hashtag',
      title: 'A hashtag floods during a news event and is served from the cache',
      kind: 'sync',
      summary:
        '#finals gets 4,000 searches a second for an hour. Each of the 12 API tasks sends it to the cluster once every 5 seconds; everything else is answered from the task’s memory and checked with the post service.',
      runsOn:
        'Application Load Balancer → search API on ECS Fargate (in-process cache) → Amazon OpenSearch Service → post service',
      participants: [
        { id: 'app', label: 'Apps', service: 'Phones and browsers' },
        { id: 'api', label: 'Search API task', service: 'ECS Fargate' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
        { id: 'posts', label: 'Post service', service: 'Internal API' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'GET /search?q=%23finals&sort=newest, about 330 a second on this task',
          note: 'The load balancer spreads requests over the tasks, so each task sees about a twelfth.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'key #finals|newest: entry expired at 21:05:10; 14 requests waiting',
          note: 'The first miss starts one cluster query; the 13 others that miss while it runs wait for it instead of sending their own.',
        },
        {
          from: 'api',
          to: 'index',
          label:
            'term hashtags = finals, filter live, public, since 30 d; sort createdAt, postId; size 25',
          note: 'A term query on a keyword field: the hashtag was lowercased and stored at index time, so #Finals and #finals are one key.',
        },
        {
          from: 'index',
          to: 'api',
          label: '25 newest hits; stored for 5 s',
          note: 'This task’s next cluster query for #finals is at least 5 seconds away: about 12 queries a minute for 20,000 requests.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'posts',
          label: 'batchGetVisible for each request, with its own viewer',
          note: 'The cache saves the search, not the check: every viewer still gets only the posts they may see, and a post deleted in the last 5 seconds is dropped.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {20 posts, cursor}',
          note: 'Page 2 is cached under its cursor too. The cursor depends on how many candidates each viewer’s check dropped, so viewers usually, not always, share it.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'cursor',
      title: 'A user scrolls through result pages with a cursor',
      kind: 'sync',
      summary:
        'Bruno scrolls “final penalty” sorted by newest. Page 2 continues after the last candidate of page 1, with the same filters, and three new posts that arrived meanwhile do not shift it.',
      runsOn: 'Search API on ECS Fargate → Amazon OpenSearch Service → post service',
      participants: [
        { id: 'app', label: 'App', service: 'Phone or browser' },
        { id: 'api', label: 'Search API', service: 'ECS Fargate' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
        { id: 'posts', label: 'Post service', service: 'Internal API' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'GET /search?q=final penalty&sort=newest&cursor=eyJ…',
          note: 'The app sends the same query and filters with the cursor.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'decode {newest, after [12:19:41.201, p9170], origin 12:20:00}',
          note: 'Not signed: the API adds the live and public filters itself, so a forged cursor can only move the position. A cursor of another sort is a 400.',
        },
        {
          from: 'api',
          to: 'index',
          label: 'same query, search_after [12:19:41.201, p9170], size 25',
          note: 'Each shard skips straight past those sort values, so page 10 costs what page 1 cost. No point in time is opened: it would hold segments on every shard for every user who scrolls.',
        },
        {
          from: 'index',
          to: 'api',
          label: '25 hits, all older than p9170',
          note: 'The three posts created since page 1 sort above the cursor and are not in it; a pull to refresh shows them.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'posts',
          label: 'batchGetVisible {bruno, 25 ids}',
          note: 'All 25 visible, so the page uses the first 20 and the cursor moves to candidate 20.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {20 posts, cursor {newest, after [12:17:02.880, p8934]}}',
          note: 'Sorted by top or likes, a post whose score changed across the cursor could come back; the app drops repeats by postId.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'reindex',
      title: 'A full reindex to a new generation behind aliases',
      kind: 'scheduled',
      summary:
        'A new analyzer for hashtags in non-Latin scripts. Generation g4 is created, both generations are written, the posts table is exported, the backfill fills each month and its alias flips to g4, all without stopping writes or reads.',
      runsOn:
        'Amazon DynamoDB (the write-generations item) → indexers on ECS Fargate → DynamoDB export to Amazon S3 → backfill job on ECS Fargate → Amazon OpenSearch Service',
      participants: [
        { id: 'op', label: 'Operator', service: 'Runbook' },
        { id: 'param', label: 'Write generations', service: 'DynamoDB item' },
        { id: 'indexer', label: 'Indexers', service: 'ECS Fargate' },
        { id: 'export', label: 'Table export', service: 'DynamoDB → S3' },
        { id: 'backfill', label: 'Backfill job', service: 'ECS Fargate, one task' },
        { id: 'index', label: 'Search cluster', service: 'OpenSearch Service' },
      ],
      steps: [
        {
          from: 'op',
          to: 'index',
          label: 'create posts-g4-2024.12 … posts-g4-2026.12 (25, empty, 2 replicas)',
          note: 'The 24 months kept and next month, which the month job already made in g3, all exist in g4 before any write, so no change can be skipped for a month that does not exist yet. Automatic index creation is off; from now on the daily month job also creates next month in g4.',
        },
        {
          from: 'op',
          to: 'param',
          label:
            'UpdateItem write-generations, if its revision is still 41: every month = g3,g4, at 09:00:00',
          note: 'One conditional write for all the months: had the month job changed the item since the operator read it, the write would be refused and made again from a fresh read. Indexers read it every 30 seconds, and one that cannot read it for 2 minutes stops taking messages, so by 09:02 every running indexer writes both.',
        },
        {
          from: 'op',
          to: 'export',
          label: 'ExportTableToPointInTime at 09:05:00',
          note: 'Every change committed after 09:05 is processed after 09:05 by an indexer that writes g4. Every change before it is in the export. The export reads none of the table’s capacity.',
        },
        {
          from: 'backfill',
          to: 'export',
          label: 'first pass: sort every item into a prefix per month, 10 copies of the job',
          note: 'Each export file holds one partition’s slice of the hashed keyspace, so any month is spread over all of them. The export holds every post the table still has, and the pass discards those older than the months kept: at about 50,000 items a second per copy, the 14.6 billion kept take about 8 hours, and older posts add time at the same rate.',
        },
        {
          from: 'backfill',
          to: 'index',
          label: '_bulk into posts-g4-2026.03, version_type external, 20,000 docs a second',
          note: 'A month at a time, oldest first, from that month’s prefix, skipping a month whose entry the month job has removed since the export. A 409 means a live write of a newer version got there first. Progress is recorded per file in S3, so a restarted task repeats at most one file, harmlessly. Before each file it checks the cluster is green and pauses otherwise.',
        },
        {
          from: 'backfill',
          to: 'index',
          label:
            'set refresh back to 5 s, then _count status live: g3 and g4 of 2026.03 agree within 0.01%',
          note: 'Live writes reach both generations a moment apart, so the counts can differ by changes in flight, a few thousand at most against 600 million. A month whose counts differ by more, or whose backfill had any 400, is not flipped.',
        },
        {
          from: 'op',
          to: 'index',
          label:
            '_aliases: remove posts-2026.03 → g3, add posts-2026.03 → g4; its entry becomes g4,g3',
          note: 'One request, applied at once: a search sees g3 or g4, never a mix within a month. Reordering the entry makes freshness count the generation the alias reads. Flipping back is the rollback for the day g3 is still written.',
        },
        {
          from: 'op',
          to: 'param',
          label:
            'a day after each flip: that month’s entry = g4; 5 minutes later, delete its g3 index',
          note: 'The pause lets every indexer stop writing g3 before the index goes, so no write meets a missing index. About 9 days in all: 8 hours to sort, then about 8 hours a month. At most about four months exist in both generations at once.',
        },
      ],
    },
    {
      id: 'zone',
      title: 'An index node or a whole zone is lost',
      kind: 'direct',
      summary:
        'Zone c goes dark at 15:00. Search keeps answering from the other zones, the cluster’s standby nodes take over in under a minute, and the indexer’s held messages come back to the two indexers left.',
      runsOn:
        'Application Load Balancer → search API on ECS Fargate → Amazon OpenSearch Service (Multi-AZ with Standby); indexers on ECS Fargate',
      participants: [
        { id: 'alb', label: 'Load balancer', service: 'ALB' },
        { id: 'api', label: 'Search API', service: 'ECS Fargate, 9 tasks' },
        { id: 'cluster', label: 'Search cluster', service: 'OpenSearch, 3 zones' },
        { id: 'indexer', label: 'Indexers', service: 'ECS Fargate, 3 tasks' },
        { id: 'queue', label: 'Index queue', service: 'Amazon SQS' },
      ],
      steps: [
        {
          from: 'alb',
          to: 'api',
          label: 'targets in zone c fail health checks; 6 tasks take the traffic',
          note: 'Connections through the load balancer’s node in zone c break and clients retry. 6 tasks run at about 23% at peak. ECS starts 3 new tasks in zones a and b.',
        },
        {
          from: 'api',
          to: 'cluster',
          label: 'searches to shards on zone c nodes fail or time out',
          note: 'For up to about a minute some searches get a 503, which spends error budget. Partial results are refused, so a page never silently misses a shard.',
        },
        {
          from: 'cluster',
          to: 'cluster',
          label: 'standby nodes activate in under a minute',
          note: 'Each zone holds a full copy, so nothing is copied before search is restored: 18 nodes serve searches again at about 51% at peak, with two copies of every shard. Nothing is redistributed while the zone is down: ClusterStatus.yellow until zone c’s nodes return or are replaced and the third copy is rebuilt. A single lost node is the same story on a smaller scale: two other copies of each of its shards keep serving while the service replaces it.',
        },
        {
          from: 'queue',
          to: 'indexer',
          label: 'messages held by zone c’s indexer reappear after at most 30 s',
          note: 'Up to 200 changes are late by up to 30 seconds and count against freshness. 2 indexers take 4,000 changes a second against 1,400 at peak.',
        },
        {
          from: 'indexer',
          to: 'cluster',
          label: '_bulk rejected while the cluster fails over: hold, pause 1 s doubling to 60 s',
          note: 'The indexer keeps the batch in hand and receives nothing new, so an outage costs no receive counts; it resumes once a bulk succeeds.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How does a committed post reach the index?',
      options: [
        {
          name: 'The post service calls the index after its commit',
          pros: 'Nothing in between, and the lowest delay.',
          cons: 'A dual write: a crash between the commit and the call loses the change, and a slow cluster slows posting.',
        },
        {
          name: 'An outbox table and a relay',
          pros: 'The change is committed with the post, so it cannot be lost.',
          cons: 'A second write per post in the post service, and a relay to run, for what the table’s stream already provides.',
        },
        {
          name: 'Stream into a function that writes the index directly',
          pros: 'One component fewer than a queue.',
          cons: 'An index outage stalls every stream shard within the stream’s 24 hours, retries are per batch, and the load on the cluster follows the number of stream shards, which nobody sets.',
        },
        {
          name: 'Stream, relay, queue, indexers that can pause',
          pros: 'The commit is the only step that matters; the queue keeps 14 days, and a fixed number of indexers bounds the load on the cluster.',
          cons: 'A relay, a queue and an indexer service to run, and delivery in any order.',
        },
      ],
      choice:
        'Stream, relay, queue, indexers. The relay copies each record’s postId, version, commit time and new image to a standard queue, retrying its batch until the stream records expire; it can only fail on an SQS error, and the Relay behind alarm pages within minutes, long before 24 hours. Three indexer tasks, two bulks of up to 100 in flight each, are the whole write load on the cluster: 6,000 documents a second at most, 12,000 briefly during a deploy, which is 6,000 changes normally and 3,000 while a reindex writes two generations. A held batch recomputes its target generations from the current item on every retry. When the cluster is down or refuses work, an indexer keeps its batch, pauses from 1 to 60 seconds and receives nothing new, so an outage holds messages in the queue instead of using up their receive counts. A message whose task dies 5 times, or that a generation rejects with a 400, goes to the dead-letter queue. A change for a month older than the oldest entry in the write-generations item, a post whose month has left the index, is deleted and counted as OldPostSkipped, which the freshness measure counts as on time; a change for a month newer than the newest entry, or for a listed month whose index is missing, is treated like a refusal, held and retried, so it shows up as Index late instead of losing changes. Changes older than 24 hours that the relay never copied are rebuilt from an incremental export of the table for that window.',
    },
    {
      question: 'How are repeated and out-of-order changes made harmless?',
      options: [
        {
          name: 'Last write wins',
          pros: 'Nothing to configure.',
          cons: 'A slow or repeated message puts an old text back, and a queue that delivers in any order does that every day.',
        },
        {
          name: 'Read the current post before every write',
          pros: 'Always writes the latest state.',
          cons: 'A strongly consistent read per change against another team’s table, and two indexers that read at different moments can still write in the wrong order.',
        },
        {
          name: 'External versions from the post’s own counter',
          pros: 'The cluster refuses anything not newer than what it holds; order and repeats stop mattering.',
          cons: 'Relies on the post service adding 1 to version on every write, and on deletes being written as documents.',
        },
      ],
      choice:
        'External versions. Every write to a post adds 1 to its version, so each stream record’s new image carries a version greater than all earlier ones. The indexer writes with version_type external, the cluster stores a document only when its version is greater than the stored one, and a 409 is counted and treated as done. A redrive from the dead-letter queue days later, within its 14 days, is harmless for the same reason. The new image is the whole post, so the newest version always holds every earlier edit.',
    },
    {
      question: 'How is a deleted post removed without coming back?',
      options: [
        {
          name: 'Delete the document',
          pros: 'The index shrinks right away.',
          cons: 'The cluster keeps a deleted document’s version for about a minute by default; after that, a late older message writes the text back.',
        },
        {
          name: 'A tombstone document with the higher version',
          pros: 'The version stays stored for as long as the index exists, so older copies keep getting 409.',
          cons: 'Deleted posts stay as small documents until their month is deleted.',
        },
        {
          name: 'Leave deletes to the check at read time',
          pros: 'No index write at all.',
          cons: 'Deleted text stays searchable in the index, and every search for it wastes candidates.',
        },
      ],
      choice:
        'A tombstone: status deleted, the version, createdAt and no text. Searches filter on status live, and the check with the post service drops the post before that. Only text of live public posts enters the index, so a hidden or followers-only post gets the same kind of document. When the post service later removes the item by TTL, the relay ignores the removal and the tombstone stays until its month turns 24 months old. The old text stays in a segment until a merge rewrites it, which is why removal is guaranteed from results, not from disk at a given second.',
    },
    {
      question: 'How do we partition the index?',
      options: [
        {
          name: 'By term',
          pros: 'A one-word query touches a single shard.',
          cons: 'Popular terms make hot shards, and multi-word queries need cross-shard joins.',
        },
        {
          name: 'By post',
          pros: 'Even load and storage; every query is answered locally on each shard.',
          cons: 'Every query fans out to all shards, so tail latency matters.',
        },
        {
          name: 'By time, then by post',
          pros: 'Recent data, which most queries want, lives on a small set of shards.',
          cons: 'More indexes to create, alias and delete as months turn over.',
        },
      ],
      choice:
        'By time, then by post: one index per month of creation, and inside it 6 primaries chosen by a hash of postId. The default 30 days usually ask 12 shards, 6 on the 31st of a month and 18 on 1 March (and 2 March outside leap years), a query with a date filter at most 24, and every update of a post goes to the index of its creation month, which postId names.',
    },
    {
      question: 'How many shards and replicas?',
      options: [
        {
          name: 'One index for everything, many shards',
          pros: 'One mapping and one alias.',
          cons: 'Every query asks every shard of two years, and retention means deleting documents one by one.',
        },
        {
          name: 'Monthly indexes, one replica across three zones',
          pros: 'Two copies of the data.',
          cons: 'After a zone loss the nodes left serve every search and copy shards at the same time, and some shards have one copy until that ends.',
        },
        {
          name: 'Monthly indexes, two replicas, one zone on standby',
          pros: 'A full copy per zone; a lost zone is replaced by standby nodes in under a minute, with nothing to copy before they serve.',
          cons: 'Three copies of the data, and a third of the data nodes serve no searches.',
        },
      ],
      choice:
        'Monthly indexes of 6 primaries, about 25 GB each, under the 65 GB a shard may hold with standby, and 2 replicas on a Multi-AZ with Standby domain: 27 data nodes, 9 per zone, 18 serving searches. 24 months and next month’s empty index are 450 shards, 900 during a reindex, about 33 a node. Retention is the month job’s: it removes the oldest month’s write-generations entry, waits 5 minutes for every indexer to stop writing it, then deletes that month’s indexes by name, the same order a reindex uses. An age rule would count from each index’s creation, which is early for next month’s index and for a reindexed month.',
    },
    {
      question: 'Which analyzer turns text into terms?',
      options: [
        {
          name: 'The standard analyzer',
          pros: 'Good enough for English and simple to explain.',
          cons: 'Splits poorly in scripts without spaces, and treats accented and unaccented forms as different words.',
        },
        {
          name: 'A field per language with stemming',
          pros: 'Finds run when the post says running.',
          cons: 'Needs reliable language detection on short posts, a field per language and a query across them; stemming is out of scope.',
        },
        {
          name: 'ICU tokenizer and folding, with keyword fields for tags',
          pros: 'Splits words in most scripts, folds case and accents, and keeps hashtags and mentions exact.',
          cons: 'No stemming, and any change to it means writing every post again.',
        },
      ],
      choice:
        'The ICU tokenizer with ICU folding on the text field, which the service includes on every domain. Hashtags and mentions are extracted by the indexer, lowercased and stored as keyword fields, so #finals is one exact term and a hashtag search is a term query. The query text goes through the same analyzer at search time. Changing the analyzer is the case for the reindex behind aliases.',
    },
    {
      question: 'How are results ranked?',
      options: [
        {
          name: 'Text relevance only',
          pros: 'Standard BM25, nothing to tune.',
          cons: 'A three-year-old post that repeats the words outranks today’s news.',
        },
        {
          name: 'Newest only',
          pros: 'Cheap and stable for paging.',
          cons: 'One loosely matching post a second ago beats the best match of an hour ago.',
        },
        {
          name: 'Relevance times a recency decay times a like factor',
          pros: 'Fresh, matching and popular posts rise together, computed on each shard.',
          cons: 'Three knobs to tune, and scores move with time, so pages need a fixed origin.',
        },
      ],
      choice:
        'Top is the default: function_score multiplies BM25 by a decay on createdAt that halves every 2 days from the origin, and by a factor that grows with likeBucket, then sorts by score and postId. Newest sorts by createdAt and postId; likes by likeBucket, createdAt and postId. The origin is the time of the first page, carried in the cursor, so the decay does not shift between pages. The last sort key is the postId keyword field, since _id has no doc values and should not be sorted on.',
    },
    {
      question: 'How do we sort by likes when likes change all the time?',
      options: [
        {
          name: 'Update the index on every like',
          pros: 'Always exact.',
          cons: 'Write load equal to the like rate, mostly for posts nobody searches.',
        },
        {
          name: 'Write a bucket at each power of two',
          pros: 'About 2 writes per post on average, and an order close to right.',
          cons: 'The ranking knows a count only within a factor of two, and an unlike never lowers it.',
        },
        {
          name: 'Fetch counts at query time',
          pros: 'Exact counts for the results shown.',
          cons: 'A lookup per candidate, too many to rank a large result set.',
        },
      ],
      choice:
        'Buckets to rank, exact counts to show. The like service calls the post service when a count reaches the next power of two; the post service writes likeBucket only if it is missing or lower and adds 1 to version, so a repeated or late call changes nothing and the bucket only moves up. The call is assumed to arrive at least once; one that never does leaves the bucket one step low until the next threshold repairs it. The like count on screen comes from the post service with the page.',
    },
    {
      question: 'Where are visibility and privacy applied: when indexing or when searching?',
      options: [
        {
          name: 'Only when indexing',
          pros: 'Searches need nothing but filters.',
          cons: 'A delete or hide takes up to the indexing delay to apply, and an account going private or a block would mean rewriting many documents.',
        },
        {
          name: 'Only when searching',
          pros: 'Always current.',
          cons: 'Deleted and hidden text would stay in the index and fill result lists with posts that are then dropped.',
        },
        {
          name: 'Both: post state in the index, the final word from the post service',
          pros: 'The index drops deletes and hides within seconds, and nothing is shown that the post service would not show now.',
          cons: 'A batch read per page, and pages can be short.',
        },
      ],
      choice:
        'Both. Only live public posts carry text in the index, and every query filters on status live and visibility public. Every page, from the cache or the cluster, then goes through the post service’s batch read with the viewer, which applies deletes, hides, private and suspended accounts and blocks in both directions. The cache key holds no viewer for that reason. The API asks for 25 candidates to show 20 and returns a short page rather than a second round. If the post service cannot answer within 100 ms, the search fails with a 503: showing unchecked posts is not an option.',
    },
    {
      question: 'How do users page through results?',
      options: [
        {
          name: 'from and size',
          pros: 'Page numbers, simple to build.',
          cons: 'Each page re-reads all the pages before it on every shard, refused past 10,000 results, and new posts shift every page.',
        },
        {
          name: 'search_after with a point in time',
          pros: 'Consistent pages over a frozen view of the index.',
          cons: 'A point in time holds segments on every shard for every user who scrolls, is lost on a node restart, and its per-node cap cannot be changed on the service.',
        },
        {
          name: 'search_after on a sort that ends with postId',
          pros: 'Every page costs what the first did, and nothing is held between pages.',
          cons: 'No jumping to a page, and a score or bucket that changes across the cursor, or a score that differs between two copies of a shard, can skip or repeat a post.',
        },
      ],
      choice:
        'search_after with postId as the last sort field, so no two posts tie, and the first page’s origin carried in the cursor. Sorted by newest, pages are stable. Sorted by top or likes, the app drops repeats by postId. The cursor is not signed: it holds only sort values and the origin, and the API applies the live, public and viewer checks itself, so a forged cursor can only move the position.',
    },
    {
      question: 'How do we absorb hot queries?',
      options: [
        {
          name: 'More replicas',
          pros: 'No new component.',
          cons: 'Each replica is another copy of two years of posts, to recompute the same answer.',
        },
        {
          name: 'A shared cache cluster',
          pros: 'One hit for every task, and a better hit rate for the long tail.',
          cons: 'A service to size and fail over, and its outage sends a news spike straight to the cluster.',
        },
        {
          name: 'A short cache in each API task, with misses coalesced',
          pros: 'No component that can fail on its own; a hot query costs one cluster query per task every 5 seconds.',
          cons: 'Each task warms its own copy, and the long tail hits less often.',
        },
      ],
      choice:
        'A cache in each task, 5 seconds, keyed by normalized query, sort, filters and cursor, holding only ids and sort values. Misses for the same key wait for the query in flight. With 12 tasks in a spike and 50 hot queries that is about 120 cluster queries a second; a deploy or scale-out adds one query per new task per hot key. A shared cache becomes worth it when tasks number in the hundreds.',
    },
    {
      question: 'How do we change mappings or analyzers with no downtime?',
      options: [
        {
          name: 'The reindex API inside the cluster',
          pros: 'One call per index.',
          cons: 'Needs the documents’ source, which is not stored, and reads the live cluster while it writes.',
        },
        {
          name: 'A second cluster and a switch of endpoint',
          pros: 'Full isolation.',
          cons: 'Twice the cluster for days, and two clusters to keep in step until the switch.',
        },
        {
          name: 'Rebuild from a table export, write both generations, flip aliases per month',
          pros: 'Reads never see a half-built index, the post service’s table is not read, and flipping back is the rollback.',
          cons: 'About 9 days for a full rebuild, including a pass that sorts the export by month, and a careful order of steps.',
        },
      ],
      choice:
        'Export and aliases. Create the g4 index of each of the 24 months kept and of next month; set every month’s entry to g3,g4; export the table at least 5 minutes later, because an indexer that cannot read the item for 2 minutes stops; sort the export into a prefix per month, since its files follow partitions; backfill a month at a time at 20,000 documents a second with external versions, pausing whenever the cluster is not green; flip the month’s alias when live counts agree and list g4 first; a day later set the entry to g4 alone and, 5 minutes after, delete that month’s g3. Every one of these changes to the item, like the month job’s, is a conditional write on its revision, so the runbook and the daily job never overwrite each other. The rate keeps the cluster at about 59% at peak, from 51%.',
    },
    {
      question: 'Build the index ourselves or use a search engine?',
      options: [
        {
          name: 'A managed search engine',
          pros: 'Tokenizing, posting lists, replication, sharding, zone failover and version checks come built in.',
          cons: 'Its quotas and settings are the service’s, such as point-in-time caps that cannot be changed.',
        },
        {
          name: 'Custom index on a key-value store',
          pros: 'Full control over layout, tiering and cost.',
          cons: 'A lot to build and operate, including scoring, recovery and rebalancing.',
        },
      ],
      choice:
        'Amazon OpenSearch Service with monthly indexes and aliases, at this scale. Custom pieces become worth it only where scale proves the service too costly. In an interview, explain the inverted index either way.',
    },
  ],
  wrapUp:
    'Read the posts table’s stream into a queue, and let a fixed set of indexers write each post to its month’s index with the post’s own version, so repeats and reordering are rejected and deletes stay as tombstones. Shard by post inside monthly indexes with a full copy per zone, rank by relevance, recency and like buckets, remember hot queries for 5 seconds in each API task, check every page with the post service before showing it, paginate with search_after on a sort that ends with postId, and reindex from a table export behind aliases.',
  guarantees: {
    provides: [
      {
        property: 'Indexing',
        promise:
          'Every change the post service commits is delivered to the index at least once, made harmless by the post’s version: the cluster stores a document only when its version is greater than the one held, so the index never moves back to an older state of a post, whatever the order or number of deliveries.',
      },
      {
        property: 'Freshness',
        promise:
          'Over 28 days, 99% of changes are acknowledged by the index within 10 seconds of commit and searchable within 15, since indexes refresh every 5 seconds. A cached page can be up to 5 seconds older than the index.',
      },
      {
        property: 'Deletes and hides',
        promise:
          'A deleted or hidden post is not shown from a second after its commit, the time the post service’s batch read is assumed to take to reflect it, because every page, cached or not, goes through that read. It leaves the index itself within the freshness bound, as a tombstone that keeps rejecting older copies for as long as its month is kept.',
      },
      {
        property: 'Visibility',
        promise:
          'Only live public posts carry text in the index, every query filters on status live and visibility public, and every result shown was returned by the post service for that viewer at that moment, after account privacy and blocks. If that check cannot be made, the search fails.',
      },
      {
        property: 'Paging',
        promise:
          'Sorted by newest, a cursor continues exactly after the last post used, with no repeats or gaps among posts that were searchable before the first page. Sorted by top or likes, it continues after the last sort values, and the app drops repeats by postId.',
      },
      {
        property: 'Cluster load',
        promise:
          'Live indexing sends at most 6 bulks of 100 documents at a time, 12 during an indexer deploy; a bulk carries 100 changes normally and 50 while two generations are written, and pauses when the cluster refuses work. A hot query costs at most one cluster query per API task every 5 seconds. A reindex writes at most 20,000 documents a second and pauses whenever the cluster is not green.',
      },
      {
        property: 'Reindex',
        promise:
          'A month’s alias moves to a new generation in one request, only after its live document counts agree within 0.01%, so a search reads one generation per month and never a half-built index. Every change committed after the export point is written to both generations of its month until a day after that month flips, which is how long flipping back remains a rollback.',
      },
    ],
    assumes: [
      'The post service adds 1 to a post’s version on every write to its item, and removes an item only by TTL, after it has become a tombstone.',
      'DynamoDB Streams holds every committed write once, in order per item, for 24 hours, and the stream has at most two readers: the relay and the post service’s own consumer.',
      'The post service’s batch read reflects a delete, a hide or a block within a second of its commit and answers 25 ids within 100 ms at the 99.99th percentile, at up to 15,000 calls a second, so its misses spend at most 0.01% of the search budget.',
      'When an account goes private or is suspended, the post service rewrites the visibility of that account’s posts within about an hour; until then the batch read drops them and pages can be short.',
      'The like service delivers each threshold call at least once, from its own outbox or change stream and not as a bare call after its commit.',
      'Index refreshes run every 5 seconds as configured.',
      'An indexer stops taking messages when it cannot read the write-generations item for 2 minutes, and the export for a reindex is requested at least 5 minutes after the parameter changes.',
      'Planning figures, to confirm with a load test: 30 ms of shard CPU per uncached search over the default window, 0.3 ms of CPU per document copy written, about 100 ms per bulk of 100.',
    ],
    doesNotGuarantee: [
      'Exact like ordering. The ranking knows a bucket, a count within a factor of two, and an unlike never lowers it. A threshold call the like service never delivers leaves the bucket one step low until the next threshold. The count shown is exact.',
      'Full pages. A page loses candidates the post service drops, up to 5 of 25 without a shortfall, and is returned short when more are dropped.',
      'Stable pages for top or likes. A post whose score or bucket changes across the cursor can be skipped or shown twice; the app hides repeats by postId. Sorted by top, copies of a shard can also score the same post slightly differently, since each has its own segments and deleted documents, so a next page answered by another copy can do the same. A reindex that changes scoring can do it once, at the flip.',
      'Erasure from disk at a given moment. A deleted post’s text leaves results within seconds and is physically removed when a segment merge rewrites its segment.',
      'Freshness during an index outage or a failover. Changes wait in the queue and count as late. In an outage over 12 hours the few hundred messages held by indexers return to the queue every 12 hours with one more receive, and after 2 to 3 days those reach 5 receives and move to the dead-letter queue to be redriven. An outage over 14 days loses queued changes to retention, and an incremental export repairs them.',
      'Changes the relay never copied for more than 24 hours. They leave the stream and are rebuilt from an incremental export of the table for that window, fed to the backfill job.',
      'Searches during the minute a zone fails over. Some fail with a 503, inside the error budget.',
      'Posts from before the oldest month kept, or a date range over 3 months in one query. An edit or delete of such a post is dropped by the indexer, since its month’s index is gone.',
      'Indexing while the write-generations item cannot be read for more than 2 minutes. Indexers stop taking messages, changes wait in the queue and count as late, and indexing resumes when the item can be read.',
      'Rolling back a month’s reindex more than a day after its alias flipped. By then its g3 index is deleted, and undoing it means building another generation.',
      'Search results while the post service’s batch read is down. Searches fail rather than show unchecked posts.',
      'A full page of results for an account’s posts in the hour after it goes private: the index still holds them as public until the post service rewrites them, and they are dropped one by one.',
    ],
  },
  failures: [
    {
      scenario: 'An indexer task dies while it holds two bulks of messages.',
      impact:
        'Up to 200 changes are not indexed until their visibility runs out, at most 30 seconds, and count as late.',
      detection:
        'ECS task stopped, and a small rise in Index late; nothing user-facing beyond the delay.',
      recovery:
        'The messages return and another indexer writes them. Any that were already applied get 409 and are deleted. ECS starts a replacement, which needs no state.',
    },
    {
      scenario: 'The search cluster is red or blocks writes for an hour.',
      impact:
        'Searches on the missing shards fail, since partial results are refused. Changes wait in the queue: each indexer holds its batch, pauses from 1 to 60 seconds and receives nothing new. At peak about 5 million changes wait.',
      detection:
        'Index unhealthy within a few minutes, Index late from the share of changes not acknowledged in time, and Search failing from the 503s.',
      recovery:
        'When writes succeed again, the indexers drain the backlog with their spare 4,600 changes a second in about 18 minutes, at most 6 bulks at a time; during a reindex the spare is 1,600 a second and the drain takes about 52 minutes. No message used up its receive count, so none reaches the dead-letter queue.',
    },
    {
      scenario: 'A bad relay deploy makes it throw on every batch.',
      impact:
        'Records wait in the stream; nothing reaches the queue and new posts are not searchable. Records left for 24 hours expire.',
      detection:
        'Relay behind from IteratorAge within minutes, and Index late as ChangesRelayed stops, which counts as breaching.',
      recovery:
        'Roll back; the relay resumes from where each shard stopped and repeats nothing harmful. If records expired, an incremental export of the table for the lost window, at most 24 hours per export, is written by the backfill job into every generation being written.',
    },
    {
      scenario: 'A post that one generation’s mapping rejects with a 400.',
      impact: 'That one change is not indexed; the batch goes on.',
      detection: 'Index parked: a ticket when the dead-letter queue holds any message.',
      recovery:
        'The indexer sends the message to the dead-letter queue with the error and deletes it from the index queue. After a fix, a redrive writes it with its version, which is harmless even if a newer version arrived meanwhile.',
    },
    {
      scenario: 'A message makes the indexer process crash every time.',
      impact:
        'The task holding it dies; its batch returns after 30 seconds, and the other messages of that batch are late each time.',
      detection: 'ECS task restarts, then Index parked.',
      recovery:
        'After 5 receives SQS moves the message to the dead-letter queue, so the crash loop ends within about 5 cycles, and the redrive after a fix writes it.',
    },
    {
      scenario: 'A post is deleted while a cached page still lists it.',
      impact: 'None for users: the post service’s batch read drops it from every page.',
      detection: 'Nothing to detect; the page may be one post short.',
      recovery:
        'The tombstone reaches the index within seconds and the cached entry expires within 5.',
    },
    {
      scenario: 'A news event sends 15,000 searches a second, 12,000 of them on a few queries.',
      impact:
        'Each API task answers hot queries from its cache and sends each to the cluster at most once every 5 seconds; the cluster sees about 2,220 a second, fewer than on a normal peak. The 9 API tasks run near 67% until autoscaling brings them to 12, at about 50%.',
      detection: 'ECS CPUUtilization and ALB RequestCount; no alarm should fire.',
      recovery: 'Autoscaling at 50% CPU adds tasks within minutes, up to 30.',
    },
    {
      scenario: 'The post service’s batch read is slow or down.',
      impact:
        'Searches fail with 503 after its 100 ms limit, because nothing may be shown unchecked. Indexing goes on.',
      detection: 'Search failing, and the search canary.',
      recovery:
        'Nothing to do in search: requests succeed again as soon as the post service answers.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '3 of 9 API tasks and 1 of 3 indexers go; for up to about a minute some searches fail until the standby nodes take over. Connections through the load balancer’s node in that zone break.',
      detection:
        'HealthyHostCount on the API target group, ECS RunningTaskCount, ClusterStatus.yellow and Nodes on the cluster.',
      recovery:
        'The standby nodes serve with two copies of every shard, and the third copy is rebuilt when the zone’s nodes return or are replaced. ECS starts replacement tasks in the healthy zones. Lambda, SQS and DynamoDB are regional and keep going.',
    },
    {
      scenario: 'The backfill job crashes, or the cluster turns yellow, during a reindex.',
      impact: 'The rebuild pauses; live writes and reads are unaffected.',
      detection: 'The job’s own progress, and ClusterStatus.yellow.',
      recovery:
        'The task restarts from its last finished export file and repeats at most one file, harmlessly. It resumes when the cluster is green.',
    },
    {
      scenario: 'A month’s new generation turns out wrong after its alias flipped.',
      impact: 'Searches over that month rank or match differently from intended.',
      detection: 'Search quality checks after each flip, and user reports.',
      recovery:
        'Within a day of the flip, move the alias back to g3 in one request and list g3 first again; both generations of that month are still written. After its g3 index is deleted, the month needs a new generation built.',
    },
    {
      scenario: 'The write-generations item cannot be read for more than 2 minutes.',
      impact:
        'Every indexer stops taking messages, so changes wait in the queue and are late; searches are unaffected.',
      detection: 'Index late within minutes, and ConfigReadFailures from the indexers.',
      recovery:
        'Indexers resume on their next successful read and drain the backlog with their spare capacity. Stopping is deliberate: an indexer that kept an old list could miss a generation that a reindex depends on.',
    },
    {
      scenario:
        'The write-generations item lists a month whose index is missing, for example a generation deleted by hand while still listed.',
      impact:
        'Indexers hold every batch with a change for that month, and an indexer that holds a batch receives nothing new, so within minutes all indexing stops. Changes wait in the queue; searches are unaffected.',
      detection: 'Index late within minutes, and ClusterBusyPauses from the indexers.',
      recovery:
        'Correct the entry with a conditional write, or create the missing index. Held batches recompute their targets on the next retry and drain. The conditional write on the revision rules out the likeliest cause, one writer putting back an entry the other had just changed.',
    },
    {
      scenario: 'The daily month job fails to create next month’s indexes.',
      impact:
        'None until the month turns: it runs every day from the 1st, so there are weeks to fix it. If the month began without them, changes for its new posts would have no entry newer than the newest one, so indexers would hold them as refusals and nothing new would be searchable; Index late would page within minutes.',
      detection:
        'Next month not ready, from the job’s own daily NextMonthReady, with missing data counted as breaching.',
      recovery:
        'Fix and rerun the job; each step is skipped if already done. Held changes then drain, and none was dropped, because only months older than the oldest entry are dropped.',
    },
    {
      scenario: 'Disk fills on the data nodes during a reindex.',
      impact: 'At worst the cluster blocks writes; indexing pauses and changes wait in the queue.',
      detection:
        'Cluster pressure from FreeStorageSpace well before, then Index unhealthy if writes are blocked.',
      recovery:
        'Pause the backfill, delete g3 months already flipped, or add storage. A reindex holds at most about four months in both generations at once, about 2.6 TB on disk.',
    },
  ],
  capacity: {
    assumptions: [
      '40 million daily active users and 100 million search requests a day; peak is 3 times the average; a news event brings up to 15,000 a second, 12,000 of them on about 50 queries.',
      '20 million new posts a day. 2% are edited, 1% deleted and 2% hidden or changed in visibility; like thresholds add about 2 writes per post. That is 60 million changes a day: 20 million creates, 39 million like buckets, 1 million others. Their peak is 2 times the average.',
      'Posts kept searchable about 2 years: 24 monthly indexes. About 250 bytes per document per copy with no source stored, and about 2 KB per queue message.',
      'Normal traffic hits the API task’s cache 30% of the time. The quietest hour is about a quarter of the average, about 300 searches a second.',
      'Planning figures, to confirm with a load test: 30 ms of shard CPU per uncached search over the default window, 0.3 ms of CPU per document copy written, about 100 ms per bulk of 100 documents, and 0.8 ms of CPU per API request.',
      'Data nodes are r6g.2xlarge.search: 8 vCPU and 64 GiB each, with 1 TiB of gp3 storage.',
    ],
    estimates: [
      {
        label: 'Search requests',
        value: 'about 1,160 a second, 3,500 at peak, 15,000 in a news event',
        math: '100M ÷ 86,400 ≈ 1,157/s; × 3 ≈ 3,500/s.',
      },
      {
        label: 'Uncached searches at peak',
        value: 'about 2,450 a second',
        math: '3,500 × 70% = 2,450/s.',
      },
      {
        label: 'Search CPU at peak',
        value: 'about 74 vCPU, 51% of the 144 that serve searches',
        math: '2,450 × 30 ms = 73.5 vCPU. 27 data nodes, 9 per zone, one zone on standby: 18 × 8 = 144 vCPU; 73.5 ÷ 144 = 51%. After a zone loss the standby zone serves, so it stays 18 nodes and 51%.',
      },
      {
        label: 'News spike without the cache',
        value: 'about 450 vCPU, over 3 times what serves searches',
        math: '15,000 × 30 ms = 450 vCPU against 144.',
      },
      {
        label: 'News spike with the cache',
        value: 'about 2,220 cluster queries a second, 46%',
        math: 'Hot queries: 50 keys × 12 tasks ÷ 5 s = 120/s. The rest: 3,000 × 70% = 2,100/s. 2,220 × 30 ms = 66.6 vCPU ÷ 144 = 46%.',
      },
      {
        label: 'Search API tasks',
        value: '9 tasks of 2 vCPU: 16% at peak, 67% in a spike, 23% after a zone',
        math: '3,500 × 0.8 ms = 2.8 vCPU ÷ 18 = 16%. 15,000 × 0.8 ms = 12 vCPU ÷ 18 = 67%; at a 50% target that is 12 tasks. 6 tasks after a zone: 2.8 ÷ 12 = 23%.',
      },
      {
        label: 'Changes to index',
        value: 'about 700 a second, 1,400 at peak',
        math: '60M ÷ 86,400 ≈ 694/s; × 2 ≈ 1,400/s. Like buckets are 39M of 60M, 65%.',
      },
      {
        label: 'Indexer capacity',
        value:
          '6,000 documents a second, 4,000 after a zone; half as many changes during a reindex',
        math: '3 tasks × 2 bulks × 100 docs ÷ 0.1 s = 6,000/s; 1,400 ÷ 6,000 = 23%; 2 tasks: 4,000/s, 1,400 ÷ 4,000 = 35%. During a reindex each change is 2 documents: 3,000 changes a second, 47%; 2,000 after a zone, 70%. A deploy at 200% runs up to 6 tasks, 12 bulks.',
      },
      {
        label: 'Indexing CPU',
        value: 'about 1.3 vCPU live, 5.4 while draining',
        math: '1,400 × 3 copies × 0.3 ms ≈ 1.3 vCPU; 6,000 × 3 × 0.3 ms = 5.4 vCPU, under 3% of 216.',
      },
      {
        label: 'Backlog after a 1-hour outage',
        value: 'about 5 million changes, drained in about 18 minutes, 52 during a reindex',
        math: '1,400 × 3,600 ≈ 5.0M; spare 6,000 − 1,400 = 4,600/s; 5.0M ÷ 4,600 ≈ 1,100 s. During a reindex: 3,000 − 1,400 = 1,600/s; 5.0M ÷ 1,600 ≈ 3,100 s.',
      },
      {
        label: 'Commit to searchable',
        value: 'about 7 seconds at p99, against 15',
        math: 'Stream polled 4 times a second, under 1 s; bulk filled in up to 0.2 s and sent in about 0.1 s; refresh every 5 s; plus up to 1 s from the commit time rounded down.',
      },
      {
        label: 'Searchable posts',
        value: '14.6 billion, 600 million a month',
        math: '20M × 365 × 2 = 14.6B; 20M × 30 = 600M.',
      },
      {
        label: 'Index size',
        value: '3.65 TB primary, 11 TB in three copies, about 16 TB on disk, 54% of the volumes',
        math: '14.6B × 250 B = 3.65 TB; × 3 ≈ 11 TB. AWS’s simplified sizing formula is data × copies × 1.45 (its example: 66 GiB with one replica needs about 191 GiB): 11 × 1.45 ≈ 16 TB, of 27 × 1 TiB ≈ 29.7 TB.',
      },
      {
        label: 'Shards',
        value: '25 GB each; 450 in all, 33 a node during a reindex',
        math: '600M × 250 B = 150 GB a month ÷ 6 = 25 GB. 25 indexes (24 months and next month) × 6 × 3 copies = 450; 900 during a reindex ÷ 27 ≈ 33 a node.',
      },
      {
        label: 'Full reindex',
        value: 'about 9 days, 59% search CPU at peak, about 2.6 TB of extra disk',
        math: 'Sorting the export by month: at least 14.6B ÷ (10 × 50,000/s) ≈ 29,000 s ≈ 8 h, more for each older post the table still holds, which the pass reads and discards. Writing: 14.6B ÷ 20,000/s = 730,000 s ≈ 8.5 days; a month, 600M, in about 8.3 hours. About 9 days in all, with the sort as a lower bound. 20,000 × 3 × 0.3 ms = 18 vCPU over all 216 vCPU = 8%, so 51% + 8% = 59%. A g3 month is deleted a day after its flip, so up to 4 months exist twice: 4 × 150 GB × 3 × 1.45 ≈ 2.6 TB, taking the disk from 54% to about 63%.',
      },
      {
        label: 'Checks with the post service',
        value: '87,500 ids a second at peak, 375,000 in a spike',
        math: '3,500 × 25 = 87,500; 15,000 × 25 = 375,000.',
      },
      {
        label: 'Queue throughput',
        value: 'about 2.8 MB a second at peak',
        math: '1,400 × 2 KB.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'search 0.1%, about 40 minutes; freshness 1% of changes',
        math: '40,320 minutes × 0.1% ≈ 40 minutes.',
      },
    ],
    implications: [
      'Search CPU is the load: 74 vCPU against 1.3 for live indexing. Choices that save shard work (monthly indexes, a 30-day window, the task cache) matter more than anything on the write path.',
      'A news spike is the same few queries, so a 5-second cache in each task turns 12,000 searches a second into about 120 cluster queries, and the cluster sees less than on a normal peak.',
      'Like buckets are two thirds of the changes; writing each like would be the like rate. Buckets keep indexing tiny next to search.',
      'A full copy per zone with one zone on standby costs a third of the data nodes, and makes a zone loss cost no search capacity and no data movement.',
      'Deploys: API and indexers start new tasks before stopping old ones (minimum healthy 100%, maximum 200%). Neither loads state before it is ready: a new API task’s cache costs one cluster query per hot key, and new indexers add bulks in flight, at most 12 during a deploy. The backfill job runs as one task, maximum 100% and minimum 0%.',
      'Cluster headroom: 51% at peak, 59% during a reindex. The Cluster pressure ticket at 80% for 15 minutes leaves time to add nodes in threes before searches slow.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The post service and the like service are outside this design. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Search API',
        service:
          'An Application Load Balancer that serves only this API, with AWS WAF, in front of Amazon ECS on AWS Fargate: at least 9 tasks of 2 vCPU across zones, target tracking at 50% CPU up to 30, minimum healthy 100%, maximum 200%',
        why: 'Stateless tasks that parse queries, keep the result cache, call the cluster and the post service, and build cursors. Their own load balancer keeps their errors and latency apart from anything else. The health check tests only the process, so a slow dependency never takes every task out of service.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization. Custom: CacheHits, CacheMisses, PostCheckFailures.',
      },
      {
        part: 'Result cache',
        service: 'Memory of each search API task, no separate service',
        why: 'Up to 5 seconds of ids and sort values per key, with concurrent misses for a key waiting on one query. Nothing to fail over and nothing to invalidate: it holds no text and every page is checked with the post service.',
        watch: 'Custom, from the tasks: CacheHits and CacheMisses.',
      },
      {
        part: 'Posts table and change stream',
        service:
          'Amazon DynamoDB, owned by the post service: its posts table with a stream that includes new images, and point-in-time recovery on, which exports need',
        why: 'The source of truth and the outbox at once: every committed write is in the stream for 24 hours. Search has read access to the stream and permission to export the table, nothing else.',
        watch: 'Lambda IteratorAge on the relay, for how far behind the stream it is.',
      },
      {
        part: 'Relay',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping: batch size 100, no batching window, parallelization factor 1, starting at TRIM_HORIZON, retries until the records expire',
        why: 'Copies postId, version, commit time and the new image of each insert and modify to the index queue, and ignores removals. It does no parsing, so only an SQS error can fail a batch.',
        watch: 'IteratorAge, Errors, Throttles and ConcurrentExecutions. Custom: ChangesRelayed.',
      },
      {
        part: 'Index queue',
        service:
          'Amazon SQS standard queue: 30-second visibility, 14 days of retention, redrive to a dead-letter queue after 5 receives, the dead-letter queue kept 14 days, counted from each message’s original send',
        why: 'Holds changes through an index outage of up to 14 days, at any rate the relay sends, and lets each message be retried or parked on its own.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible and NumberOfMessagesSent; ApproximateNumberOfMessagesVisible on the dead-letter queue.',
      },
      {
        part: 'Indexers',
        service:
          'Amazon ECS on AWS Fargate, 3 tasks of 1 vCPU, one per zone, minimum healthy 100%, maximum 200%',
        why: 'Long-running consumers, because they must stop receiving when the cluster refuses work, which a function invoked by the queue cannot do on its own. Two bulks of up to 100 in flight per task, a 10-second limit per bulk, visibility extended every 10 seconds for messages in hand.',
        watch:
          'ECS CPUUtilization and RunningTaskCount (Container Insights). Custom: IndexedOnTime, IndexConflicts, IndexPoison and ClusterBusyPauses.',
      },
      {
        part: 'Search cluster',
        service:
          'Amazon OpenSearch Service in the VPC, Multi-AZ with Standby: 3 dedicated master nodes (m6g.xlarge.search), 27 data nodes (r6g.2xlarge.search, 9 per zone, 1 TiB gp3 each), 2 replicas; monthly indexes of 6 primaries, refresh every 5 seconds, no _source, ICU analysis, automatic index creation off, old months deleted by the month job; fine-grained access control mapped to IAM roles',
        why: 'Inverted indexes, scoring, external versions, aliases and zone failover come built in. Each zone holds a full copy and one zone’s nodes are standby, so search is restored after a zone loss before any data moves.',
        watch:
          'ClusterStatus.red, ClusterStatus.yellow, ClusterIndexWritesBlocked, Nodes, CPUUtilization, JVMMemoryPressure, FreeStorageSpace, SearchLatency, IndexingLatency, SearchRate and 5xx.',
      },
      {
        part: 'Month job',
        service: 'Amazon EventBridge Scheduler running an AWS Lambda function once a day',
        why: 'Creates next month’s index in every generation listed for the current month, with its alias and its entry in the write-generations item, each step skipped if already done, and, on the first run of a month, removes the oldest month’s entry and deletes that month’s indexes by name 5 minutes later, so no indexer is still writing them; a backfill still running skips any month whose entry is gone. It runs every day, so next month exists weeks before its first post.',
        watch:
          'Custom: NextMonthReady, 1 when next month’s indexes, alias and entry all exist. Lambda Errors.',
      },
      {
        part: 'Write generations',
        service:
          'Amazon DynamoDB, one item in a small on-demand table that search owns, with a revision number',
        why: 'For each month kept, the generations its changes are written to, the one its alias reads first; read by each indexer every 30 seconds with a strongly consistent read. Two things change it, the month job and the reindex runbook: each reads the item, changes it and writes it back with the revision plus 1, on the condition that the revision is still the one it read. A refused write starts again from a fresh read, so neither overwrites the other. An indexer that cannot read it for 2 minutes stops taking messages, which is what makes the export point of a reindex and the deletion of an old generation safe.',
        watch:
          'Custom, from the indexers: ConfigReadFailures. ConditionalCheckFailedRequests on the table, for refused writes.',
      },
      {
        part: 'Reindex and repair',
        service:
          'DynamoDB export to Amazon S3, full or incremental, and a backfill job on Amazon ECS on AWS Fargate, one task of 4 vCPU, maximum 100% and minimum healthy 0%',
        why: 'An export reads none of the table’s capacity. The export’s files follow the table’s partitions, so a first pass, run as 10 copies of the job, sorts the items into an S3 prefix per month. The job then writes them with their versions at up to 20,000 a second, records progress per file in S3 and pauses when the cluster is not green. The same job writes an incremental export to repair changes the relay never copied.',
        watch: 'Custom: BackfillDocs and BackfillRejects; the export’s status from DescribeExport.',
      },
      {
        part: 'Search canary',
        service:
          'Amazon CloudWatch Synthetics, an API canary every minute with a 60-second timeout',
        why: 'From outside the pipeline: creates a post with a random token from a test account through the post service, searches for it through the public API every 2 seconds for up to 40, then deletes it. It sees a dead relay, indexer or cluster without relying on their own metrics.',
        watch: 'SuccessPercent and Duration in the CloudWatchSynthetics namespace.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on the load balancer, IAM roles per part, AWS KMS for the cluster, the queues and the export bucket, node-to-node encryption, AWS CloudTrail',
        why: 'A rate rule limits each address to 3,000 requests in 5 minutes. Only indexers and the backfill job may write documents, only the API may search, and nobody in search may write the posts table. The index holds text of public posts only.',
        watch: 'WAF BlockedRequests per rule, and CloudTrail events for role and policy changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Freshness is counted by the relay and the indexers and backed by the canary; search errors by the load balancer; cluster health by the service itself, so a dead component is seen by something that is not itself.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'An SQS message is at most 1 MiB; index messages are about 2 KB. Retention is at most 14 days. Visibility can be extended with ChangeMessageVisibility, but never beyond 12 hours from the first receive, so a batch held through an outage longer than that returns to the queue with one more receive.',
      'A standard queue allows about 120,000 messages in flight; indexers hold at most 1,200, during a deploy.',
      'ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted; the dead-letter queue is watched by ApproximateNumberOfMessagesVisible. SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again, which is why the idle dead-letter queue’s alarm can lag.',
      'DynamoDB Streams keeps records 24 hours, each once and in order per item, and up to two functions should read a shard at once. Lambda polls each stream shard 4 times a second. A Streams event source mapping retries a failed batch until its records expire unless told otherwise, and takes batches of up to 10,000.',
      'A stream record’s ApproximateCreationDateTime is rounded down to the second, so measured ages err by up to a second toward late.',
      'DynamoDB export to S3 needs point-in-time recovery, reads no capacity, and can export the table as of any time in the recovery window. An incremental export covers at least 15 minutes and at most 24 hours. Export times are not guaranteed.',
      'OpenSearch indexes a document with version_type external only when its version is greater than the stored one. A deleted document’s version is kept for index.gc_deletes, 60 seconds by default, which is why deletes are tombstones.',
      'Multi-AZ with Standby needs three zones, three dedicated master nodes, data nodes in multiples of three and at least two replicas; standby nodes serve no searches and take over in under a minute. A shard may hold at most 65 GB and a node at most 1,000 shards.',
      'A domain starts with a default limit of 80 nodes for this instance family, adjustable; 27 data and 3 master nodes leave room to grow in threes. Master nodes are sized by the nodes and shards they manage: the 16 GiB ones here are recommended for up to 60 nodes on OpenSearch 2.17 and later, and larger ones beyond that.',
      'Indexes on UltraWarm storage are read-only until moved back to hot storage, which is why old months stay on hot nodes.',
      'from plus size may not exceed index.max_result_window, 10,000 by default. Point-in-time settings cannot be changed on the service, and a point in time is lost on a node restart or a blue/green deployment.',
      'OpenSearch Service sends most metrics every 60 seconds. ClusterStatus.red and ClusterIndexWritesBlocked are read with Maximum. CPUUtilization with Maximum shows the busiest data node. FreeStorageSpace is reported in MiB per node. ThreadpoolSearchRejected and ThreadpoolWriteRejected are cumulative and reset when a node is replaced, so no alarm uses them.',
      'AWS WAF attaches to an Application Load Balancer. A rate-based rule counts over a window of 1, 2, 5 or 10 minutes and its lowest limit is 10.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to both sides and the API has its own load balancer.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'A Synthetics canary runs at most once a minute, and its timeout cannot be longer than its frequency.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so with missing data treated as breaching it fires only after the last real good point leaves that range: written here as a few minutes for 1-minute alarms. Sliding windows of an hour or more are evaluated every minute.',
    ],
  },
  slos: [
    {
      objective: 'Search answers',
      target: '99.9% answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count) for errors, each count read as zero when absent, and TargetResponseTime for latency. A search that fails because the cluster or the post service cannot answer is a 503 from the API and counts; the post service is assumed to miss its 100 ms limit on at most 0.01% of calls, leaving 0.09% for everything else. With every task down the load balancer answers 503 itself and the ratio reads 100%; the ratio is missing only when RequestCount is missing and no 5xx was answered either, and a missing minute counts as failed.',
    },
    {
      objective: 'Changes searchable',
      target: '99% of post changes searchable within 15 seconds of commit, over 28 days',
      measure:
        'Two counts with no dimensions: ChangesRelayed, published by the relay for every record it copies, and IndexedOnTime, published by the indexers for every document stored by the generation listed first for its month, the one its alias reads, (a 2xx, not a 409) within 10 seconds of the record’s commit time, and for every change dropped as OldPostSkipped, which no search can need; the 5-second refresh makes that 15. Late is ChangesRelayed minus IndexedOnTime, with IndexedOnTime read as zero when absent, so a dead indexer counts every change as late and a dead relay makes the ratio missing, which counts as failed. A repeat counts twice in ChangesRelayed and at most once on time, and an older version overtaken by a newer one counts as late: both err toward late.',
    },
  ],
  alarms: [
    {
      name: 'Search failing',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 450 ms in one window; or HealthyHostCount Minimum below 1 for 2 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Searches fail or are slow: the cluster or the post service is failing, or tasks are down. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 450 ms is tighter than 500. The post service’s answers past its 100 ms limit are at most 0.01% by assumption, a tenth of the budget and well under the thresholds. The quietest hours still bring about 90,000 requests in 5 minutes, so one 5xx is about 0.001% and cannot page alone. A zone failover’s minute of errors can page through the fast clause; that is intended. With every task down the ratio reads 100% and the host clause pages within a few minutes, against about 40 minutes of total outage that the 28 days allow. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Index late',
      metric:
        'Custom: (ChangesRelayed − FILL(IndexedOnTime, 0)) / ChangesRelayed above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Changes take more than 15 seconds to become searchable: the cluster refuses writes, indexers are down or too few, or the queue holds a backlog. The slow clause keeps every 6-hour period at or under 0.5%, half the 1% the objective allows. About 700 changes a second arrive on average, so even a quiet minute brings thousands, so a missing ratio means the relay stopped publishing and pages too. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Relay behind',
      metric:
        'Lambda IteratorAge Maximum for the relay above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Records wait in the stream: the relay throws, is throttled, or SQS is failing. The Lambda service publishes this, not the relay’s code, and records arrive every second, so silence means the mapping is not invoking it. It pages about a day before records could expire, and returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Search canary failing',
      metric:
        'CloudWatchSynthetics SuccessPercent for the canary below 100 in 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'A post made through the post service is not found by the public search API within 40 seconds, three runs in a row: something on the path from commit to result is broken, whatever the components report about themselves. A stopped canary is silence, which pages too. It returns to OK a few minutes after runs succeed again.',
    },
    {
      name: 'Index unhealthy',
      metric:
        'OpenSearch ClusterStatus.red Maximum at or above 1, or ClusterIndexWritesBlocked Maximum at or above 1, for 2 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Some shard has no copy serving, or the domain refuses writes, usually storage or memory pressure. Searches on that data fail and changes wait in the queue. The service publishes these every minute, so silence means the domain stopped reporting. It returns to OK a few minutes after both read 0.',
    },
    {
      name: 'Cluster pressure',
      metric:
        'OpenSearch CPUUtilization Maximum above 80% or JVMMemoryPressure Maximum above 85%, for 15 consecutive 1-minute periods, or FreeStorageSpace Minimum below 262,144 MiB (a quarter of a 1 TiB volume) for 15 minutes; missing data counts as not breaching',
      meaning:
        'A ticket, not a page: the busiest node runs hot, the heap is full, or disk is filling, often from a reindex. Peak search CPU is about 51% and 59% during a reindex, so 80% means traffic grew or queries got more expensive; add data nodes in threes. Silence is covered by Index unhealthy. It returns to OK a few minutes after every clause is under its threshold.',
    },
    {
      name: 'Next month not ready',
      metric:
        'Custom, from the month job: NextMonthReady Maximum below 1 over one 2-day period; missing data counts as breaching',
      meaning:
        'A ticket: next month’s indexes, alias or write-generations entry are missing, or the job did not run. The job runs daily from the 1st, so the ticket comes weeks before the month needs them. A 2-day period always holds at least one daily run, however the run time drifts. It returns to OK once a 2-day period holds a run that reports 1.',
    },
    {
      name: 'Index parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the index dead-letter queue, Maximum over 5 minutes; missing data counts as not breaching',
      meaning:
        'A change was rejected by a mapping or crashed an indexer 5 times. A ticket: fix, then redrive within 14 days of the change’s original send, since a message keeps its first enqueue time when it moves to the dead-letter queue; the redrive is harmless because each message carries its version. The queue sits idle, so the alarm can lag by up to 15 minutes. It returns to OK once the queue is emptied by the redrive.',
    },
  ],
  evolution: {
    mvp: 'One domain with monthly indexes behind aliases, the stream relay into a queue, indexers writing external versions and tombstones, a search API with newest and top sorts, the check with the post service, and a cursor that ends with postId. Present from day one because they are hard to add once data exists: the post’s version counter, a postId that carries its creation time, documents without text for anything not live and public, and an alias per month. Left out at first: the likes sort and buckets, the task cache, Multi-AZ with Standby (one replica across three zones to start), the canary, and the backfill job, built before the first mapping change.',
    atScale: [
      'At 10x searches, search CPU grows 10x: about 740 vCPU, past the default node limit. Raise the quota and grow data nodes in threes, then split recent and older months into two domains, with the API sending date-filtered queries to the archive domain.',
      'At 10x posts, months grow to 1.5 TB of primaries: at 25 GB a shard that is 60 primaries a month, and every default query would ask 120 shards. Weekly indexes of about 14 primaries bring that to 70 or 84, since 30 days touch 5 or 6 weeks. Each shard request still reads 10 times the posts per day, so the 30 ms planning figure no longer holds and is measured again.',
      'At 10x API tasks, a per-task cache misses more often; a shared cache in front of the cluster becomes worth its upkeep.',
      'At 100x, one cluster per group of languages or regions, old months on read-only warm storage with edits and deletes of old posts applied when an index is moved back, and a learned ranking stage on the top results.',
    ],
    firstBottleneck:
      'Search CPU on the 18 nodes that serve searches: 51% at peak today, so about twice the uncached searches saturate them. The fan-out over every shard of the window is the cost; after that, the post service’s batch read, which every search calls.',
    avoided: [
      'A shared cache cluster. The queries that flood are the ones a 5-second cache in each task catches; worth it with hundreds of tasks.',
      'Point-in-time searches for users. Each would hold segments on every shard for every user who scrolls, and they do not survive a node restart.',
      'UltraWarm for old months. Read-only, so an edit or delete of an old post would need the index moved back; worth it when storage dominates cost.',
      'An outbox table. The posts table’s stream makes the commit the only step.',
      'Reading the current post before indexing. External versions make order irrelevant without a read of another team’s table.',
      'The reindex API inside the cluster. It needs stored source and loads the live cluster; the table export needs neither.',
      'Signing cursors. A cursor only positions; every filter that protects users is applied by the API.',
      'Stemming and fuzzy matching. Out of scope; worth it with per-language fields and language detection good enough for short posts.',
    ],
  },
};
