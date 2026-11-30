import type { Design } from '../types';

export const liveComments: Design = {
  slug: 'live-comments',
  title: 'Live comments',
  summary:
    'Show comments on a live video to 5 million viewers within two seconds: acknowledge a post once the stream has stored it, let one sequencer per stream shard give every video its own sequence and write comments in blocks under a conditional put, drop a retried post by its client comment id, publish each block on the video’s channel to the servers holding its viewers, repair gaps and reconnects from the store by sequence number, and show a sample when a video gets more comments than anyone can read.',
  difficulty: 'Medium',
  minutes: 15,
  requirements: {
    functional: [
      'Viewers post a comment of up to 200 characters on a live video. A retried post shows the comment one time: the sequencer drops repeats by client comment id for 24 hours.',
      'Everyone watching the video sees new comments in the same per-video order, pushed over a long-lived connection.',
      'A viewer who joins sees the latest comments at once, and a viewer who reconnects continues from the last comment it saw.',
      'Viewers scroll back to older comments, and watch a finished video’s replay with its comments at the moment they were posted.',
      'The author deletes their own comment, a moderator deletes any comment or bans a user from a video, and a deleted comment disappears for every viewer.',
    ],
    nonFunctional: [
      '5 million concurrent viewers at peak over 100,000 live videos; the most watched video has 500,000 viewers.',
      'At peak 12,000 posts a second arrive and 10,000 are accepted. A user may post 5 comments in each 10-second window on a video, and a video accepts at most 1,000 comments in each one-second window; the rest get 429 with a retry time.',
      'A post answers 202 only after the comment stream has stored it durably across zones, so an acknowledged comment is stored even if every server crashes the next moment.',
      'Delivery: 99% of shown comments appear on the screens of the viewers connected to the video within 2 seconds of the post, over 28 days.',
      'Order and gaps: each video has its own sequence. A connected viewer receives every comment shown on the video at least once and in sequence order, or is told the range it skipped. The one exception is a video’s last block whose publish failed. A reconnect catches up without a gap when at most 200 shown comments came after its cursor. The two exceptions are a busy video that its new server has only just started following, where the store read stops at about 100 KB, and a cursor older than a server memory that was already extended once.',
      'A video shows at most about 10 comments a second. When more arrive, every viewer sees the same sample, and every comment is still stored.',
      'Deletes: 99% disappear from the screens of connected viewers within 5 seconds, over 28 days; a cached replay page can show a deleted comment for up to 5 more minutes.',
      'Comment API: 99.9% of requests answered within 500 ms and without a 5xx, over 28 days.',
      'Losing one of three Availability Zones keeps posting and delivery inside their 28-day budgets; viewers whose connections the lost zone held are reconnected within about 90 seconds.',
    ],
    outOfScope: [
      'The video stream itself, and starting or ending a broadcast. The streaming service tells this design when a video goes live and when it ends.',
      'Automatic spam and toxicity classifiers, ranking, replies, reactions and emoji bursts.',
      'Search over comments, and notifications about them.',
      'Sign-in. Requests carry a short-lived token issued elsewhere.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Live video',
      description:
        'videoId, status (live or ended), startedAt, endedAt. Written by the streaming service; the API keeps a copy in memory for 5 seconds, so a post up to 5 seconds after the end can still be accepted.',
    },
    {
      name: 'Entry',
      description:
        'One position in a video’s sequence: seq, kind (comment or delete), authorId, clientCommentId, text, shown (whether viewers see it) and, for a delete, the seq it removes and the time it was requested.',
    },
    {
      name: 'Block',
      description:
        'The stored unit: up to 100 consecutive entries of one video, closed at a record boundary so a record’s comments never span two blocks, keyed by videoId and firstSeq, with lastSeq, createdAt, the offset in the video, the stream record numbers it was built from, the shard of its last record, and a set of its seqs deleted later. About 20 KB at most.',
    },
    {
      name: 'Comment key',
      description:
        'videoId, authorId and clientCommentId, with the stream record it came from and the seq it got. Kept 24 hours, so a retried post is recognized and dropped.',
    },
    {
      name: 'Channel message',
      description:
        'What the sequencer publishes on the video’s channel for each block: videoId, firstSeq, lastSeq and the shown entries. A range with fewer entries than seqs was sampled.',
    },
    {
      name: 'Connection',
      description:
        'A server-sent events stream from one viewer to one connection server for one video. Every event id is the last seq it carries, so the browser’s Last-Event-ID is the viewer’s cursor.',
    },
    {
      name: 'Ban',
      description: 'videoId and userId: the API refuses that user’s posts on that video.',
    },
    {
      name: 'Minute index',
      description:
        'videoId and a minute of the video, with the firstSeq of the first block in that minute. Lets a replay find its comments without scanning.',
    },
  ],
  api: [
    {
      method: 'POST',
      path: '/videos/{id}/comments',
      description:
        'Body: clientCommentId (made by the app when the user taps send), text. Answers 202 {key: authorId:clientCommentId} once the stream holds the comment. A retry uses the same clientCommentId, so the sequencer recognizes it and the comment appears one time. 429 with a retry time when a limit is hit, 403 when the user is banned or the video has ended, 503 when the stream still throttles the record after 2 retries.',
    },
    {
      method: 'DELETE',
      path: '/videos/{id}/comments/{seq}',
      description:
        'A moderator removes any comment by its seq. Appends a delete to the stream and answers 202; a repeated delete removes nothing more.',
    },
    {
      method: 'DELETE',
      path: '/videos/{id}/comments/key/{clientCommentId}',
      description:
        'The author removes their own comment by the clientCommentId it was posted with, within the 24 hours its comment key is kept. Appends a delete to the stream and answers 202; a repeated delete removes nothing more.',
    },
    {
      method: 'GET',
      path: '/videos/{id}/stream',
      description:
        'A server-sent events stream of the video’s entries, through the socket load balancer. With Last-Event-ID it continues after that seq; without it, it starts with the newest 50 shown comments, or with what about 100 KB of blocks hold when the server has only just started following a busy video, about 5 on the busiest, or with what the server’s memory holds after its second store read of the video. Answers 503 with a Retry-After of 1 to 5 seconds while the server is at its 250 new connections a second.',
    },
    {
      method: 'GET',
      path: '/videos/{id}/comments?beforeSeq=…&limit=50',
      description:
        'An older page of shown comments, newest first, by seq cursor, reading at most about 100 KB of blocks, so a page on the busiest video holds about 5 comments and a next cursor. Not cached.',
    },
    {
      method: 'GET',
      path: '/videos/{id}/replay?minute=42',
      description:
        'The shown comments of one minute of a finished video, with their offsets. Cached at the edge for 5 minutes.',
    },
    {
      method: 'POST',
      path: '/videos/{id}/bans',
      description:
        'Body: userId. A moderator bans a user from the video. Repeating it is harmless.',
    },
  ],
  dataFlow: [
    'The app posts a comment with its own client comment id. The API checks the limits and the ban, gathers the video’s comments for up to 100 ms, appends them to the comment stream partitioned by video, and answers 202 once the stream holds them.',
    'One sequencer per stream shard reads the video’s newest block, drops comments whose key it already stored, gives the rest the next seqs, chooses which are shown, and writes them as one block under a condition that the block does not exist yet.',
    'The sequencer then publishes the block on the video’s channel. Connection servers subscribed to that channel apply it in seq order, fetch any missing range from the store, and flush it to their viewers every 250 ms.',
    'A viewer who joins gets the newest comments from the server’s memory, or from the store when the server is new to the video. A viewer who reconnects sends its last seq and gets what came after it.',
    'Deletes travel the same path as comments: a delete entry in the video’s sequence that every viewer applies, plus a mark on the stored block for history and replays.',
  ],
  highLevel: {
    label: 'Order every video’s comments once and push them to everyone watching',
    intro:
      'Follow a comment from the tap to 500,000 screens. The design grows a piece at a time: a post acknowledged by the stream, one sequencer per shard that orders and stores, a channel per video, connection servers that check every sequence number, a crowd that joins at once, the busiest video sending more than anyone can read, a moderator deleting a comment, and a server and then a zone going down. From the fourth stage on, the numbers above the diagram are concurrent viewers, comments accepted a second, the p95 from post to screen and the share of posts that fail. Numbers are illustrative peak figures, and the bars on the boxes match the capacity section. Press play, or step through the stages.',
    lanes: { top: 'Posting and ordering' },
    nodes: [
      { id: 'poster', title: 'Commenter', detail: 'App, client id', column: 0, row: 'top' },
      { id: 'api', title: 'Comment API', detail: 'Limits, 100 ms batch', column: 1, row: 'top' },
      {
        id: 'limits',
        title: 'Rate counters',
        detail: 'Per user, per video',
        column: 1,
        row: 'middle',
      },
      {
        id: 'stream',
        title: 'Comment stream',
        detail: '48 shards, by video',
        column: 2,
        row: 'top',
      },
      {
        id: 'sequencer',
        title: 'Sequencer',
        detail: 'One per shard',
        column: 3,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'store',
        title: 'Comment store',
        detail: 'Blocks by seq, keys',
        column: 4,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'pubsub',
        title: 'Pub/sub',
        detail: 'Channel per video',
        column: 3,
        row: 'middle',
        appearsAt: 2,
      },
      {
        id: 'servers',
        title: 'Connection servers',
        detail: 'SSE, seq checks',
        column: 4,
        row: 'middle',
        appearsAt: 3,
      },
      {
        id: 'viewers',
        title: 'Viewers',
        detail: '5M watching',
        column: 5,
        row: 'middle',
        appearsAt: 3,
      },
    ],
    edges: [
      ['poster', 'api', 'post'],
      ['api', 'limits', 'rate'],
      ['api', 'stream', 'put'],
      ['stream', 'sequencer'],
      ['sequencer', 'store', 'put'],
      ['sequencer', 'pubsub', 'pub'],
      ['pubsub', 'servers', 'sub'],
      ['servers', 'viewers', 'SSE'],
      ['servers', 'store', 'read'],
    ],
    edgeStages: [{ edge: ['servers', 'store'], stages: [4, 5, 6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Post with a client comment id',
        narration:
          'Ana taps send. The app makes a clientCommentId, c-7f3, and posts the text with it. The Comment API checks the token, the 200-character limit and that the video is live, then counts the post in the rate counters: at most 5 per user in each 10-second window on the video and 1,000 per video in each second. It reads the ban item for Ana on this video, after the counters, so a flood is refused before it costs a store read and a banned user uses at most their own 5 per window of the video’s 1,000 a second. It then holds the comment in its batch for this video for up to 100 ms and appends the batch as one record to the comment stream, partitioned by videoId. Only when the stream answers does Ana get 202. If the answer is lost, the app retries with the same c-7f3, up to 3 times in about 30 seconds.',
        tradeoff:
          'Acknowledging after a write to a database would put the busiest video’s 1,000 comments a second on one partition and one counter. The stream is the durable step instead: it stores the record across zones before it answers, and ordering happens behind it. The 100 ms batch adds up to 100 ms to a post and keeps the busiest video under 10 records a second per API task, about 340 a second over the 36 tasks, a third of a shard’s 1,000. A retry may append the comment a second time; the sequencer, not the API, recognizes it, because only the sequencer sees the video’s records in order.',
        nodes: ['poster', 'api', 'limits', 'stream'],
        travel: [
          ['poster', 'api', 'post'],
          ['api', 'limits', 'rate'],
          ['api', 'stream', 'put'],
        ],
        short: 'Post',
        metrics: {
          users: '5M',
          requestsPerSecond: '12K',
          custom: [
            { label: 'Accepted', value: '10K/s' },
            { label: 'Refused by limits', value: '2K/s' },
            { label: 'Post p95', value: '160 ms' },
          ],
        },
        load: { api: 36, stream: 20 },
      },
      {
        title: 'One sequencer per shard orders and stores',
        narration:
          'A sequencer function reads each of the 48 stream shards in order, one batch at a time per shard, so every video, whose records all sit on one shard, has exactly one writer. For each video in the batch it reads the newest block with a strongly consistent query, skips records that block already includes, and puts a comment key for each comment, recording only its source record, under a condition that the key does not exist or came from this same record. A key that exists from another record is Ana’s retry: that copy is dropped. Only then do the kept comments get the next seqs and become one block, written under a condition that no block with that firstSeq exists; once it is stored, each kept key gets its seq through an update conditioned on the same source and the block’s minute index item is put, both before the video’s next block; a crash before that leaves this block the video’s newest, and the retried batch, which skips its records as stored, redoes both from the block’s own entries.',
        tradeoff:
          'A counter per video would make the busiest video’s every comment a write to one item. One writer per shard and one block per video per batch, or one per 100 entries when a batch holds more, turn about 1,000 comments a second into about 10 block writes of 20 KB, 200 write units a second on the video’s partition. The cost is two key writes per comment, the dedupe put and the seq, and a newest-block read per batch. The conditional put is the fence: if two invocations ever race on one video, only one block gets that firstSeq and the other rereads.',
        nodes: ['stream', 'sequencer', 'store'],
        travel: [
          ['stream', 'sequencer'],
          ['sequencer', 'store', 'put'],
        ],
        short: 'Sequence',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          custom: [
            { label: 'Blocks written', value: '7K/s' },
            { label: 'Store writes', value: '27.5K WCU/s' },
            { label: 'Sequencers', value: '48' },
          ],
        },
        load: { stream: 20, store: 55 },
      },
      {
        title: 'Publish each block on the video’s channel',
        narration:
          'After the block is stored, the sequencer publishes it on the video’s channel, c:{v42}, on a sharded pub/sub cluster: firstSeq, lastSeq and the shown entries. Pub/sub keeps nothing and delivers at most once. If the sequencer crashes after the put and before the publish, the stream hands the batch to it again, the records are found already in a block, and the newest block is published again; if the batch had written several for the video, servers repair the earlier ones by seq. A publish that fails twice and once more on a fresh connection is counted and skipped: the block is stored, and the servers repair the missing range from the store when the video’s next message shows the gap.',
        tradeoff:
          'A durable log per video would let servers replay, at the cost of a second store for data that is already in the comment store. Fire-and-forget publishing is cheap, and every message carries its seq range, so a server that misses one sees the hole in the next and reads it from the store. Publishing only after the store write means a viewer never sees a comment that is not stored; the price is that live delivery waits for the write.',
        nodes: ['sequencer', 'pubsub', 'store'],
        travel: [['sequencer', 'pubsub', 'pub']],
        short: 'Publish',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          custom: [
            { label: 'Messages', value: '7K/s' },
            { label: 'Store then publish', value: '~100 ms' },
          ],
        },
        load: { store: 55 },
      },
      {
        title: 'Viewers open a stream; servers subscribe per video',
        narration:
          'Each viewer opens a server-sent events stream for the video through a load balancer that spreads connections over 360 connection servers. A server subscribes to a video’s channel when its first viewer of that video arrives and unsubscribes 30 seconds after its last one leaves; the pub/sub cluster’s own subscription table is the only registry of who listens to what. Each connection gets its entries in one frame every 250 ms, at most 4 frames a second, with a heartbeat every 15 seconds.',
        tradeoff:
          'Grouping viewers of a video on the same few servers would send each message to fewer servers, and needs a router, rebalancing for a video that suddenly grows, and uneven load. Random placement keeps every server alike and needs no registry of our own; the cost is that a busy video reaches all 360 servers, about 1.5 million deliveries a second from the cluster. Server-sent events fit traffic that is one way, and the browser resends the last event id when it reconnects.',
        nodes: ['pubsub', 'servers', 'viewers'],
        travel: [
          ['pubsub', 'servers', 'sub'],
          ['servers', 'viewers', 'SSE'],
        ],
        short: 'Subscribe',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '800 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Per server', value: '13.9K conns' },
            { label: 'Deliveries', value: '1.5M/s' },
          ],
        },
        load: { pubsub: 47, servers: 56 },
      },
      {
        title: 'Check every seq, repair every gap',
        narration:
          'A server keeps, for each subscribed video, the last seq it applied. A message that starts right after it is applied; one that overlaps is a republish and its old part is dropped. One that starts later reveals a gap. The server then reads the missing range from the store after a random 0 to 2 seconds, eventually consistent, newest first and at most about 100 KB, and holds later messages until it is in. Then it forwards all in order, and an older remainder becomes a skip event. A read has a 1-second limit and 2 tries; if both fail, the server sends its viewers a skip event naming the range and moves on. A server whose subscriber connection drops reads, for each video on that shard, what came after its last seq, under the same 100 KB bound, eventually consistent and spread over 60 seconds. A gap on a video still waiting for its resync is not read on its own: the server holds that video’s new messages until the resync reads the whole range.',
        tradeoff:
          'Trusting pub/sub order alone would show a lost message as nothing at all. Contiguous seqs make every loss visible to the one server that has to repair it, so a gap costs one read per server, not one per viewer. On the busiest video a full 100 KB read by all 360 servers inside the 2 seconds is 360 × 12.5 ÷ 2 ≈ 2,250 read units a second, 75% of the partition’s 3,000. The cost is a hold of a second or two on the video while the read runs, and a skip event when even the store cannot answer.',
        nodes: ['pubsub', 'servers', 'store', 'viewers'],
        travel: [
          ['pubsub', 'servers', 'sub'],
          ['servers', 'store', 'read'],
          ['servers', 'viewers', 'SSE'],
        ],
        short: 'Seq checks',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '800 ms',
          errorRate: '0.02%',
          custom: [{ label: 'Gap repairs', value: 'under 1/s' }],
        },
        load: { pubsub: 47, servers: 56, store: 55 },
      },
      {
        title: 'A crowd joins at once',
        narration:
          'In this first version, every join reads the newest 50 shown comments from the store. The most watched video starts and 500,000 viewers join in 5 minutes, about 1,667 joins a second. Nothing is sampled yet, so the newest 50 comments sit in about one block of 20 KB, 5 read units for a strongly consistent read: some 8,300 read units a second on one partition, against 3,000. Joins time out, and the sequencer’s own newest-block read on that partition is throttled with them, so the stream shard that carries the video, and the 2,000 other videos on it, stops. Posts are still acknowledged, but that shard carries about 12% of all comments, so the p95 from post to screen grows for as long as the joins last.',
        tradeoff:
          'More partitions do not help: every one of those reads targets the same video. Thousands of viewers ask for the same 50 comments, which the servers already receive as they are published.',
        nodes: ['viewers', 'servers', 'store', 'sequencer'],
        travel: [
          ['servers', 'store', 'read'],
          ['sequencer', 'store', 'put'],
        ],
        short: 'Join storm',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '> 1 min',
          errorRate: '0.02%',
          alerts: ['p95Latency'],
          custom: [
            { label: 'One partition', value: '8.3K RCU/s', alert: true },
            { label: 'Stalled shards', value: '1 of 48', alert: true },
          ],
        },
        load: { servers: 56, store: 100 },
        traffic: [
          { edge: ['servers', 'store'], kind: 'failed' },
          { edge: ['sequencer', 'store'], kind: 'failed' },
        ],
      },
      {
        title: 'Join from the server’s memory',
        narration:
          'Now each server keeps the last 200 shown entries of every video it subscribes to, with deletes applied. A viewer who joins a video the server already follows gets the newest 50 from that memory and then the live stream. A catch-up whose cursor is older than a memory that holds its 200 entries gets a skip event for the older range and the newest 200 from memory, with no store read; the app can load the skipped range as history. Only the first viewer of a video on a server makes the server subscribe and read the store once, newest first, stopping at 50 shown entries or about 100 KB, merging whatever arrived on the channel meanwhile. When that first viewer is a reconnect, the read stops at its cursor instead. Either way the server notes the seq its memory is complete from; the first later viewer who needs older entries, a join short of 50 or a catch-up with an older cursor, makes the server read once more, and that second read is the last: after it, a viewer who needs still older entries gets what the memory holds, with a skip event for a catch-up. The most watched video’s join storm now costs 360 reads in all, one per server.',
        tradeoff:
          'A separate cache of recent comments would be another cluster to fill and keep in step with every comment. The servers already receive every shown entry, so the memory costs about 200 MB per server for its 5,000 videos and needs no invalidation. Reads that remain are for small videos, about 1,200 a second, each up to about 15 KB.',
        nodes: ['servers', 'store', 'viewers'],
        travel: [
          ['servers', 'viewers', 'SSE'],
          ['servers', 'store', 'read'],
        ],
        short: 'Join memory',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '800 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Join reads', value: '1.2K/s' },
            { label: 'Hot video reads', value: '360' },
          ],
        },
        load: { servers: 56, store: 55 },
      },
      {
        title: 'The busiest video floods its viewers',
        narration:
          'In this first version every comment is shown. The most watched video accepts 1,000 comments a second, about 10 blocks of 20 KB, and each goes to all 360 servers: 72 MB a second, 576 Mbps, out of one pub/sub node. Each of the 500,000 phones gets 250 comments in every frame, about 200 KB a second, which nobody can read and phones on weak networks cannot drain. Send buffers fill, frames are skipped and comments on screen fall seconds behind.',
        tradeoff:
          'More servers would spread the connections, not the problem: each phone still receives far more than a person can read, and each server still receives the whole channel.',
        nodes: ['sequencer', 'pubsub', 'servers', 'viewers'],
        travel: [
          ['sequencer', 'pubsub', 'pub'],
          ['pubsub', 'servers', 'sub'],
          ['servers', 'viewers', 'SSE'],
        ],
        short: 'Hot video',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '20 s',
          errorRate: '0.02%',
          alerts: ['p95Latency'],
          custom: [
            { label: 'To each phone', value: '1,000/s', alert: true },
            { label: 'Hot channel out', value: '576 Mbps', alert: true },
          ],
        },
        load: { pubsub: 80, servers: 90 },
        traffic: [
          { edge: ['pubsub', 'servers'], kind: 'heavy' },
          { edge: ['servers', 'viewers'], kind: 'failed' },
        ],
      },
      {
        title: 'Show a sample, the same for everyone',
        narration:
          'Now the sequencer marks as shown entries from an allowance of 10 a second per video, carried from block to block so a block may show none: the creator’s and moderators’ comments first, then a random choice. Every entry keeps its seq and is stored; the message carries only the shown ones and the full range, so a server sees no gap and a viewer knows the range was sampled. Ana’s app shows her own comment from the moment of the 202, shown or not. Per connection, a frame is skipped while more than 64 KB are unsent, at most 200 entries wait, and the oldest are replaced by a skip event; a connection that drains nothing for 30 seconds is closed.',
        tradeoff:
          'Sampling at each server would let viewers of one video see different comments. Deciding once, in the sequencer, gives every viewer, every catch-up, the history and the replay the same comments, and makes the hot channel about 10 messages of 400 bytes a second, 12 Mbps to 360 servers. The cost is that on the busiest videos most comments are seen only by their authors.',
        nodes: ['sequencer', 'pubsub', 'servers', 'viewers'],
        travel: [
          ['sequencer', 'pubsub', 'pub'],
          ['pubsub', 'servers', 'sub'],
          ['servers', 'viewers', 'SSE'],
        ],
        short: 'Sample',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '800 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Shown per video', value: '≤ 10/s' },
            { label: 'Hot channel out', value: '12 Mbps' },
          ],
        },
        load: { pubsub: 47, servers: 56 },
      },
      {
        title: 'A moderator deletes a comment',
        narration:
          'A moderator deletes seq 88,412 on v42. The API appends a delete record to the same shard, so it is ordered with the video’s comments. The sequencer marks the stored block that holds 88,412 with the deleted seq, then writes a delete entry with the next seq, always shown, and publishes it like a comment. Servers drop 88,412 from their memory and push the delete; screens remove it. A viewer who reconnects with an older cursor gets the delete entry in its catch-up, and history and replays filter marked seqs.',
        tradeoff:
          'A separate delete channel would race the comment it removes and miss viewers who were reconnecting. A delete in the video’s own sequence reaches everyone the comments reach, in order, and catch-up repairs it like any entry. The cost is that a delete is as slow as a comment, about a second, and a replay page cached at the edge keeps a deleted comment for up to 5 minutes.',
        nodes: ['poster', 'api', 'stream', 'sequencer', 'store', 'pubsub', 'servers', 'viewers'],
        travel: [
          ['poster', 'api', 'post'],
          ['api', 'stream', 'put'],
          ['stream', 'sequencer'],
          ['sequencer', 'store', 'put'],
          ['sequencer', 'pubsub', 'pub'],
          ['pubsub', 'servers', 'sub'],
          ['servers', 'viewers', 'SSE'],
        ],
        short: 'Delete',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '800 ms',
          errorRate: '0.02%',
          custom: [
            { label: 'Delete to screens', value: 'p95 1 s' },
            { label: 'Cached replays', value: '≤ 5 min' },
          ],
        },
        load: { api: 36, stream: 20, store: 55, pubsub: 47, servers: 56 },
      },
      {
        title: 'A server dies, then a zone',
        narration:
          'A connection server dies. Its 13,900 viewers see the connection close, or 35 seconds without a heartbeat, and reconnect after a random 1 to 5 seconds with their Last-Event-ID. Each lands on another server, which answers from its memory if it follows the video, with a skip event when the cursor is older than its 200 entries, and from one store read if not. The pub/sub cluster drops the dead server’s subscriptions with its connection. Then a whole zone goes: 120 of 360 servers and the load balancer’s node in that zone. TLS ends at the node and cross-zone balancing spreads each node’s connections over all zones, so about 5 in 9 viewers, 2.78 million, lose theirs: those on the lost node and those whose server was in the lost zone. Some notice at once, the rest after 35 seconds without a heartbeat, and the lost node’s address leaves DNS. The 240 servers left admit 250 new connections a second each, so all are back within about 90 seconds, at 20,800 connections each; the latency and error figures of this step are those after the reconnect.',
        tradeoff:
          '360 servers where 200 would hold the peak are the price of losing a zone without turning viewers away. Admission control turns the reconnect storm into a wait of up to about a minute and a half instead of servers falling over. The catch-up reads it causes, about 17,400 a second for small videos, plus the resync reads for the pub/sub shards that fail over with the zone, bring the store to about 51,000 read units a second, 86% of its warmed 60,000.',
        nodes: ['servers', 'viewers', 'store', 'pubsub'],
        travel: [
          ['servers', 'viewers', 'SSE'],
          ['servers', 'store', 'read'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '5M',
          requestsPerSecond: '10K',
          p95Latency: '850 ms',
          errorRate: '0.02%',
          healthy: '240 / 360',
          alerts: ['healthy'],
          custom: [
            { label: 'Per server', value: '20.8K conns' },
            { label: 'Reconnect', value: '≤ 90 s' },
          ],
        },
        load: { servers: 83, store: 86, pubsub: 47 },
      },
    ],
  },
  flows: [
    {
      id: 'join',
      title: 'A viewer joins a live video and subscribes over a long-lived connection',
      kind: 'sync',
      summary:
        'Ben opens v77, a small video with 15 viewers. His server does not follow v77 yet, so it subscribes to the channel, reads the newest comments from the store, merges what arrived meanwhile, and streams from there.',
      runsOn:
        'Network Load Balancer (TLS) → connection server on ECS Fargate → ElastiCache for Valkey sharded pub/sub → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'Ben’s app', service: 'Browser or phone' },
        { id: 'nlb', label: 'Socket LB', service: 'NLB, TLS listener' },
        { id: 'server', label: 'Connection server', service: 'ECS Fargate' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'store', label: 'Comments', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'nlb',
          label: 'GET /videos/v77/stream, Accept: text/event-stream',
          note: 'With a short-lived token, sent as a cookie from a browser, whose EventSource cannot set an Authorization header. The TLS listener’s ALPN policy prefers HTTP/2, so a browser’s limit of 6 HTTP/1.1 connections per host does not cap open tabs. TLS ends at the load balancer, which spreads connections over all 360 servers with cross-zone balancing on.',
        },
        {
          from: 'nlb',
          to: 'server',
          label: 'new connection',
          note: 'The server checks the token’s signature locally and admits at most 250 new connections a second; above that it answers 503 with a Retry-After of 1 to 5 seconds chosen at random, and the app waits that long. The load balancer cannot carry AWS WAF, so these checks live here.',
        },
        {
          from: 'server',
          to: 'pubsub',
          label: 'SSUBSCRIBE c:{v77}',
          note: 'On the server’s connection to the shard that owns the channel’s slot. Messages that arrive from now on are held until the store read below is in.',
        },
        {
          from: 'server',
          to: 'store',
          label: 'Query v77, newest first, up to 50 shown entries or about 100 KB',
          note: 'A strongly consistent read, so a block published just before the subscribe is not missed: the newest blocks, up to 50 shown entries, deleted seqs filtered. The newest block here ends at seq 311.',
        },
        {
          from: 'pubsub',
          to: 'server',
          label: 'message v77 312..312',
          note: 'It starts right after 311, so it follows on. Had it started at 314, the server would read 312 and 313 from the store after a random 0 to 2 seconds, eventually consistent, so 360 servers seeing one gap do not read one partition at once, and a second try covers a block the first read did not see yet.',
          style: 'async',
        },
        {
          from: 'server',
          to: 'app',
          label: 'events: newest 50, then 312 (id: 312)',
          note: 'Every event id is the last seq it carries, so the browser’s Last-Event-ID is Ben’s cursor. Entries are flushed every 250 ms with a comment line every 15 seconds as heartbeat, well inside the load balancer’s 350-second idle timeout.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'post',
      title: 'A viewer posts a comment with a client id, and a retry does not duplicate it',
      kind: 'sync',
      summary:
        'Ana posts on v42. The 202 is lost on her train’s network, the app retries with the same client comment id, and the stream ends up holding the comment twice; the sequencer will keep one.',
      runsOn:
        'Amazon CloudFront with AWS WAF → Application Load Balancer → Comment API on ECS Fargate → ElastiCache for Valkey rate counters → Amazon DynamoDB bans → Amazon Kinesis Data Streams',
      participants: [
        { id: 'app', label: 'Ana’s app', service: 'Phone' },
        { id: 'edge', label: 'Edge', service: 'CloudFront + AWS WAF' },
        { id: 'api', label: 'Comment API', service: 'ALB + ECS Fargate' },
        { id: 'limits', label: 'Rate counters', service: 'ElastiCache for Valkey' },
        { id: 'bans', label: 'Videos and bans', service: 'DynamoDB' },
        { id: 'stream', label: 'Comment stream', service: 'Kinesis Data Streams' },
      ],
      steps: [
        {
          from: 'app',
          to: 'edge',
          label: 'POST /videos/v42/comments {clientCommentId: c-7f3, text}',
          note: 'c-7f3 is made when Ana taps send and kept until the comment is acknowledged. The edge never caches this route; a WAF rate rule per address stops floods before the API.',
        },
        {
          from: 'edge',
          to: 'api',
          label: 'forward',
          note: 'The API has its own load balancer, so its error ratio is this service’s alone.',
        },
        {
          from: 'api',
          to: 'limits',
          label: 'INCR rl:u:{v42:u9}:w1730 (≤ 5), INCR rl:v:{v42}:s17300 (≤ 1,000)',
          note: 'Fixed windows of 10 seconds per user and video and of 1 second per video, each key expiring soon after. Across a window edge a video can take up to 2,000 in one second, which the sizing uses. If the counters do not answer within 50 ms, the API lets the post through and counts it.',
        },
        {
          from: 'api',
          to: 'bans',
          label: 'GetItem ban#v42#u9',
          note: 'Eventually consistent. No item: not banned. The video’s status comes from the API’s 5-second memory, not from a read per post.',
        },
        {
          from: 'api',
          to: 'stream',
          label:
            'PutRecords: one record for v42, partition key v42, with c-7f3 and 2 other comments',
          note: 'The API gathers each video’s comments for up to 100 ms into one record. A record the stream throttles is retried up to 2 times within 500 ms; then its posts get 503.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {key: u9:c-7f3}',
          note: 'The stream answered, so the comment is stored across zones. Ana’s app shows it at once, marked sent.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'the 202 was lost: POST again with c-7f3',
          note: 'Up to 3 automatic retries in about 30 seconds, then a “not sent” mark with a retry button that keeps c-7f3 for 10 minutes. This retry appends a second record with the same key; the sequencer keeps whichever copy wins its key put and drops the other.',
        },
      ],
    },
    {
      id: 'fanout',
      title: 'The comment is stored, published on the video’s channel and pushed to every server',
      kind: 'async',
      summary:
        'The sequencer of v42’s shard takes the batch holding both copies of c-7f3, keeps one, writes block 90,201..90,240 under a condition and publishes it; every server following v42 applies it.',
      runsOn:
        'Amazon Kinesis Data Streams enhanced fan-out → AWS Lambda sequencer → Amazon DynamoDB → ElastiCache for Valkey sharded pub/sub → connection servers on ECS Fargate',
      participants: [
        { id: 'stream', label: 'Comment stream', service: 'Kinesis, shard 17' },
        { id: 'seq', label: 'Sequencer', service: 'AWS Lambda' },
        { id: 'keys', label: 'Comment keys', service: 'DynamoDB' },
        { id: 'comments', label: 'Comments', service: 'DynamoDB' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'servers', label: 'Connection servers', service: 'ECS Fargate, 360' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'seq',
          label: 'batch: 63 records of shard 17, in order',
          note: 'Pushed over the enhanced fan-out connection, typically about 70 ms after the put. One batch per shard at a time, so this invocation is the only writer of v42.',
          style: 'async',
        },
        {
          from: 'seq',
          to: 'comments',
          label: 'Query v42, newest first, Limit 1, ConsistentRead',
          note: 'Block 90,161..90,200, built up to record r…881. Records of v42 at or before r…881 in this batch would be skipped as already stored. The skip compares each record’s own stream sequence number in this shard; only the key condition below uses a replayed record’s original number.',
        },
        {
          from: 'seq',
          to: 'keys',
          label: 'PutItem v42#u9#c-7f3 {source: r…903#1} IF not exists OR source = r…903#1',
          note: 'One conditional put per comment, in parallel, recording only the source: the record’s stream sequence number, or the original one that a replayed parked record carries. Both copies of c-7f3, from r…903 and r…917, are in this batch: whichever of the two parallel puts wins keeps its copy, and the other’s condition fails, so that copy is dropped and counted.',
        },
        {
          from: 'seq',
          to: 'comments',
          label: 'PutItem block (v42, 90,201..90,240) IF attribute_not_exists(firstSeq)',
          note: '40 kept entries, given their seqs only now that the drops are known, 0.4 seconds after the previous block, so 4 of them are shown under the sample, with createdAt, the video offset and the records it covers, closed at a record boundary. If the condition fails, another writer got there; the sequencer reads the newest block again and starts over, up to 3 times, then fails the batch. Once the put succeeds, and before the video’s next block, it sets each kept key’s seq with an UpdateItem conditioned on the same source and puts the minute index item if the block opens a minute; a crash before that is repaired by the batch retry, which finds this block newest and redoes both from its entries.',
        },
        {
          from: 'seq',
          to: 'pubsub',
          label: 'SPUBLISH c:{v42} {90,201..90,240, 4 shown}',
          note: 'A 200 ms limit and 2 tries, then once more on a new connection; after that the failure is counted and the batch goes on, because the block is stored and servers repair gaps.',
        },
        {
          from: 'pubsub',
          to: 'servers',
          label: 'to every subscriber of c:{v42}: all 360 servers',
          note: 'At most once. Each server checks that 90,201 follows its last seq, adds the 4 shown entries to its memory of 200 and queues them on each v42 connection for the next 250 ms flush.',
          style: 'async',
        },
        {
          from: 'seq',
          to: 'seq',
          label: 'crash before the publish: the same batch again',
          note: 'The newest block now covers r…917, so every v42 record is skipped as stored, and the sequencer sets the seqs of that newest block’s keys again under their source condition, puts its minute index item again, which its condition makes harmless, and republishes it. Servers that already had the message drop the repeat by seq. Had the batch written several blocks for v42, only the newest is republished and servers read the earlier ones from the store as a gap; the earlier blocks’ keys and minute index items were finished before the next block was written.',
        },
      ],
    },
    {
      id: 'reconnect',
      title: 'A reconnect catches up from its cursor without gaps or duplicates',
      kind: 'sync',
      summary:
        'Ben’s phone goes through a tunnel for 40 seconds. It reconnects with Last-Event-ID 311 and lands on a server that does not follow v77; the server reads what came after 311 and continues live.',
      runsOn:
        'Network Load Balancer → connection server on ECS Fargate → Amazon DynamoDB → ElastiCache for Valkey',
      participants: [
        { id: 'app', label: 'Ben’s app', service: 'Phone' },
        { id: 'nlb', label: 'Socket LB', service: 'NLB' },
        { id: 'server', label: 'New server', service: 'ECS Fargate' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'store', label: 'Comments', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'nlb',
          label: 'GET /videos/v77/stream, Last-Event-ID: 311',
          note: 'After a random 1 to 5 seconds. A 503 from admission is retried after its Retry-After of at most 5 seconds; a failed connection waits double each time, up to 30 seconds. The app shows a reconnecting mark meanwhile.',
        },
        {
          from: 'nlb',
          to: 'server',
          label: 'new connection, cursor 311',
          note: 'Any server can take it: the cursor, not the server, holds the viewer’s place.',
        },
        {
          from: 'server',
          to: 'pubsub',
          label: 'SSUBSCRIBE c:{v77}',
          note: 'First, so nothing published from now on is missed.',
        },
        {
          from: 'server',
          to: 'store',
          label: 'Query v77 newest first, until seq 311, 200 shown entries or about 100 KB',
          note: 'Seqs 312 to 330 came while Ben was away, including a delete entry for 305, which he still has on screen.',
        },
        {
          from: 'server',
          to: 'app',
          label: 'events 312..330 (id: 330), then live',
          note: 'Nothing before 312 is sent again, so there are no duplicates, and the delete removes 305. Had more than 200 shown entries come after 311, the server would send a skip event for the older range and the newest 200; the app offers to load the skipped part as history.',
          style: 'reply',
        },
        {
          from: 'pubsub',
          to: 'server',
          label: 'message 331..331',
          note: 'Follows 330, so it is applied and flushed. A server that already followed v77 would have answered the catch-up from its memory of 200 entries; had 311 been older than a memory holding its 200 entries, it would have sent a skip event and the newest 200 from memory, without reading the store, and for a shorter memory it would have read the store once more, the last time for v77. This server now notes that its memory of v77 is complete from 312.',
          style: 'async',
        },
      ],
    },
    {
      id: 'hot',
      title: 'The busiest video gets thousands of comments a second',
      kind: 'async',
      summary:
        'A goal on v1, watched by 500,000. 3,000 posts a second arrive; 1,000 are accepted, all are stored, and about 10 a second are shown, the same ones to everyone.',
      runsOn:
        'Comment API on ECS Fargate → Amazon Kinesis Data Streams → AWS Lambda sequencer → Amazon DynamoDB → ElastiCache for Valkey → connection servers on ECS Fargate',
      participants: [
        { id: 'api', label: 'Comment API', service: 'ECS Fargate, 36 tasks' },
        { id: 'stream', label: 'Comment stream', service: 'Kinesis shard 5' },
        { id: 'seq', label: 'Sequencer', service: 'AWS Lambda' },
        { id: 'comments', label: 'Comments', service: 'DynamoDB' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'servers', label: 'Connection servers', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'api',
          to: 'api',
          label: 'rate counter for v1 passes 1,000 this second: 429',
          note: 'About 2,000 posts a second get 429 with a retry time, and the app shows slow mode. The accepted 1,000 spread over 36 tasks, about 28 a second each.',
        },
        {
          from: 'api',
          to: 'stream',
          label: 'each task: one v1 record per 100 ms',
          note: 'About 340 records a second for v1 instead of 1,000, plus about 200 for the shard’s other videos: 54% of the shard’s 1,000. Bytes: 1,000 × 250 B = 250 KB a second, a quarter of its 1 MB.',
        },
        {
          from: 'stream',
          to: 'seq',
          label: 'about 10 batches a second, about 100 v1 comments each',
          note: 'Each batch becomes one v1 block of about 20 KB, 20 write units; about 200 a second on v1’s partition, 400 across a window edge, under its 1,000.',
          style: 'async',
        },
        {
          from: 'seq',
          to: 'comments',
          label: 'block 1,204,101..1,204,200, shown: 1',
          note: '0.1 seconds since the previous block, so 10 × 0.1 = 1 entry may be shown: the creator’s and moderators’ comments come first, then a random one. All 100 entries are stored with their seqs.',
        },
        {
          from: 'seq',
          to: 'pubsub',
          label: 'SPUBLISH c:{v1} {1,204,101..1,204,200, 1 entry}',
          note: 'About 400 bytes instead of 20 KB. To 360 servers at 10 a second: about 12 Mbps out of the shard instead of 576.',
        },
        {
          from: 'pubsub',
          to: 'servers',
          label: 'range applied; 99 seqs skipped as sampled',
          note: 'A range with fewer entries than seqs is a sample, not a gap, so nothing is read from the store. Each phone gets up to 4 frames a second with about 10 comments a second in all. The authors of the 99 see their own comments from their 202s.',
          style: 'async',
        },
      ],
    },
    {
      id: 'delete',
      title: 'A moderator removes a comment everywhere',
      kind: 'async',
      summary:
        'A moderator deletes seq 88,412 on v42. The delete is sequenced as entry 90,377, marks the stored block, and reaches every connected viewer like a comment, typically within a second.',
      runsOn:
        'Comment API on ECS Fargate → Amazon Kinesis Data Streams → AWS Lambda sequencer → Amazon DynamoDB → ElastiCache for Valkey → connection servers on ECS Fargate',
      participants: [
        { id: 'api', label: 'Comment API', service: 'ALB + ECS Fargate' },
        { id: 'stream', label: 'Comment stream', service: 'Kinesis' },
        { id: 'seq', label: 'Sequencer', service: 'AWS Lambda' },
        { id: 'comments', label: 'Comments', service: 'DynamoDB' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'servers', label: 'Connection servers', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'api',
          to: 'stream',
          label: 'DELETE /videos/v42/comments/88412 → PutRecord {delete 88,412, requestedAt}',
          note: 'The API checks that the caller moderates v42; an author’s delete names the clientCommentId instead, which the sequencer turns into a seq through the comment key, whose seq is set once its block is stored and which is kept 24 hours, and applies only if the entry at that seq has the same authorId and clientCommentId. A delete whose comment is in the same batch finds its seq among the entries the sequencer has just numbered, and the block is written with that seq already marked. Same partition key, so it follows every v42 comment. 202 to the moderator.',
        },
        {
          from: 'stream',
          to: 'seq',
          label: 'the delete record, in v42’s order',
          note: 'Behind the comments already on the shard, so the comment it removes is already stored, or is earlier in the same batch.',
          style: 'async',
        },
        {
          from: 'seq',
          to: 'comments',
          label:
            'Query firstSeq ≤ 88,412, newest first, Limit 1; UpdateItem that block ADD deleted 88,412',
          note: 'Adding to a set is idempotent, so a retried batch changes nothing. History, joins and replays filter marked seqs from now on.',
        },
        {
          from: 'seq',
          to: 'comments',
          label: 'PutItem block with entry 90,377 {delete 88,412} IF not exists',
          note: 'The delete gets its own seq and is always shown, so a viewer catching up from an older cursor receives it.',
        },
        {
          from: 'seq',
          to: 'pubsub',
          label: 'SPUBLISH c:{v42} {90,377..90,377, delete 88,412}',
          note: 'Published like any block.',
        },
        {
          from: 'pubsub',
          to: 'servers',
          label: 'drop 88,412 from memory; push the delete',
          note: 'Screens remove the comment. A replay page of a finished video cached at the edge keeps it for up to 5 minutes, its cache lifetime.',
          style: 'async',
        },
      ],
    },
    {
      id: 'server-dies',
      title: 'A connection server dies and its viewers move',
      kind: 'async',
      summary:
        'Task s-118 is killed with 13,900 connections. The pub/sub cluster drops its subscriptions with its connection, the load balancer marks it unhealthy, and the viewers reconnect to other servers with their cursors.',
      runsOn:
        'Network Load Balancer → connection servers on ECS Fargate → ElastiCache for Valkey → Amazon DynamoDB',
      participants: [
        { id: 'apps', label: 'Viewers', service: '13,900 apps' },
        { id: 'nlb', label: 'Socket LB', service: 'NLB' },
        { id: 'dead', label: 'Server s-118', service: 'ECS Fargate' },
        { id: 'other', label: 'Other servers', service: 'ECS Fargate, 359' },
        { id: 'pubsub', label: 'Pub/sub', service: 'ElastiCache for Valkey' },
        { id: 'store', label: 'Comments', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'dead',
          to: 'dead',
          label: 'task stops',
          note: 'Its sockets close, or go silent if the host vanished. Its subscriber connections close too, so the pub/sub cluster stops sending its channels without anyone cleaning a registry.',
        },
        {
          from: 'nlb',
          to: 'dead',
          label: 'health check fails',
          note: 'No new connections go to it; ECS starts a replacement, which needs no state.',
        },
        {
          from: 'apps',
          to: 'nlb',
          label: 'reconnect with Last-Event-ID, after 1 to 5 s at random',
          note: 'A phone whose socket went silent notices after 35 seconds without a heartbeat. The random wait spreads 13,900 reconnects over the other servers, about 39 each.',
        },
        {
          from: 'nlb',
          to: 'other',
          label: 'new connections with cursors',
          note: 'Under every server’s 250 a second, so none is refused.',
        },
        {
          from: 'other',
          to: 'pubsub',
          label: 'SSUBSCRIBE for videos a server did not follow',
          note: 'Busy videos are followed by every server already and are answered from memory, with a skip event when the cursor is older than its 200 entries.',
        },
        {
          from: 'other',
          to: 'store',
          label: 'catch-up reads for small videos',
          note: 'One read per server and video, after the first cursor, and at most one more for the first viewer who needs older entries. Viewers see the comments they missed during the move, none twice.',
        },
      ],
    },
    {
      id: 'replay',
      title: 'A replay of a finished video shows comments at the moment they were posted',
      kind: 'sync',
      summary:
        'Cara watches v42’s replay and reaches minute 42. The edge misses, the API finds the minute’s first block through the minute index, returns its shown comments with offsets, and the next viewers are served by the edge.',
      runsOn:
        'Amazon CloudFront → Application Load Balancer → Comment API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'Cara’s app', service: 'Browser' },
        { id: 'edge', label: 'Edge', service: 'CloudFront' },
        { id: 'api', label: 'Comment API', service: 'ALB + ECS Fargate' },
        { id: 'videos', label: 'Minute index', service: 'DynamoDB videos table' },
        { id: 'comments', label: 'Comments', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'edge',
          label: 'GET /videos/v42/replay?minute=42',
          note: 'The player asks for the next minute a little before it plays. The cache key is the path and the minute.',
        },
        {
          from: 'edge',
          to: 'api',
          label: 'miss',
          note: 'Replays of popular videos are mostly answered by the edge.',
        },
        {
          from: 'api',
          to: 'videos',
          label: 'GetItem min#v42#42',
          note: 'Written by the sequencer, under a condition that it does not exist, when a block was the first of a new minute of the video: firstSeq 61,880. A retried batch puts it again and the condition makes that harmless.',
        },
        {
          from: 'api',
          to: 'comments',
          label: 'Query v42, firstSeq ≥ 61,880, until a block of minute 43',
          note: 'Eventually consistent, page by page. Only shown entries are returned, marked seqs filtered, so the replay shows what live viewers saw. The busiest minute of the busiest video reads about 12 MB in about 12 pages, about 1,500 read units, once per cache lifetime at each edge cache that misses; that miss takes a second or two, past the API’s 500 ms, and is part of the 0.1% its objective allows.',
        },
        {
          from: 'api',
          to: 'edge',
          label: '200 [{seq, offset, text}…], Cache-Control: max-age=300',
          note: 'Only for a video that has ended; a live video’s minute is not cached.',
          style: 'reply',
        },
        {
          from: 'edge',
          to: 'app',
          label: '200',
          note: 'The player shows each comment at its offset. A comment deleted later can stay in this cached page for up to 5 minutes.',
          style: 'reply',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do new comments reach the viewer?',
      options: [
        {
          name: 'Polling every few seconds',
          pros: 'Plain HTTP, cacheable, works through every proxy.',
          cons: '5 million viewers polling every 2 seconds is 2.5 million requests a second, nearly all empty, and up to a full interval of delay.',
        },
        {
          name: 'WebSockets',
          pros: 'Low latency in both directions on one connection.',
          cons: 'Traffic here is one way; posting over the socket would lose plain HTTP retries, the edge firewall and per-request limits, and the client must build reconnect and resume itself.',
        },
        {
          name: 'Server-sent events',
          pros: 'One-way push over HTTP; browsers reconnect by themselves and resend the last event id, which is exactly a resume cursor.',
          cons: 'Text only and one direction, so posting is a separate request; a proxy that buffers responses breaks it.',
        },
        {
          name: 'Amazon API Gateway WebSocket APIs',
          pros: 'No servers that hold sockets.',
          cons: 'Connections last at most 2 hours and close after 10 minutes idle, each push is a billed call, and new connections default to 500 a second per account, which the 2.78 million reconnects of a lost zone would need about an hour and a half to pass.',
        },
      ],
      choice:
        'Server-sent events from our own connection servers behind a Network Load Balancer, and plain POSTs for comments and deletes. Every event id is the seq it ends at, so a reconnect sends Last-Event-ID and resumes. A comment line every 15 seconds keeps the connection inside the load balancer’s fixed 350-second idle timeout for TLS listeners, and the app treats 35 seconds of silence as a dead connection.',
    },
    {
      question:
        'How do connection servers know which comments to receive, and who keeps the registry?',
      options: [
        {
          name: 'A registry table of video to servers, kept by the servers',
          pros: 'The publisher knows exactly where to send.',
          cons: 'Every join and leave is a write, a dead server leaves rows behind, and a server that registers just after a publish misses that message with no way to know.',
        },
        {
          name: 'Every server receives every comment',
          pros: 'No registry at all.',
          cons: '7,000 messages a second times 360 servers, most for videos a server has no viewer of.',
        },
        {
          name: 'Subscriptions on the pub/sub cluster, a local map on each server',
          pros: 'The cluster’s subscription table is the registry and dies with a server’s connection; each server knows only its own videos and connections.',
          cons: 'A subscriber that falls behind or loses its connection loses messages silently, so the servers must check seqs and resync.',
        },
      ],
      choice:
        'Subscriptions. A server subscribes to a video’s channel with its first viewer and unsubscribes 30 seconds after its last, which absorbs viewers flicking between videos. Subscribing comes before the first store read, and the seq check closes the window between them. A server whose subscriber connection drops, or that is cut off by the cluster’s output buffer limit for pub/sub clients, reconnects, subscribes again and reads each of that shard’s videos from its last seq, at most about 100 KB each, eventually consistent and spread over 60 seconds; an older remainder becomes a skip event. A busy video’s next message shows a gap on every server within a tenth of a second, so a gap on a video still waiting for its resync is not read on its own: the server holds that video’s new messages until its resync slot, which reads the whole range. Viewers of that shard’s videos can therefore be up to 60 seconds behind after a failover.',
    },
    {
      question: 'Pub/sub channel per video, or fan-out per server?',
      options: [
        {
          name: 'Channel per video, viewers placed at random',
          pros: 'No router; every server is alike; a lost server is replaced by any other.',
          cons: 'A busy video reaches all 360 servers, so deliveries are about 1.5 million a second for 7,000 messages.',
        },
        {
          name: 'Channel per video, viewers routed by video',
          pros: 'A video of 2,000 viewers lives on one server, so it costs one delivery per message instead of 360.',
          cons: 'A router that knows server capacity, a hot video that must be spread anyway, uneven load, and rebalancing that moves viewers.',
        },
        {
          name: 'A channel per server, the publisher sending to each',
          pros: 'One subscription per server.',
          cons: 'The publisher needs the registry of video to servers, the same race as a registry table, and as many publishes as deliveries.',
        },
      ],
      choice:
        'A channel per video with random placement, on sharded pub/sub so each channel’s messages stay inside its shard. 1.5 million deliveries a second over 16 shards is about 94,000 each, under half of the 200,000 a shard is planned for. Routing by video is the next step at 10x, when deliveries grow with servers × busy videos.',
    },
    {
      question: 'How does every video get one order, and why sequence numbers?',
      options: [
        {
          name: 'Sort by a time-based id on each client',
          pros: 'No coordination at all.',
          cons: 'Clocks differ, viewers can disagree on order, and a missing comment is invisible because ids are not consecutive.',
        },
        {
          name: 'An atomic counter per video in the database',
          pros: 'Consecutive seqs, simple to explain.',
          cons: 'The busiest video’s 1,000 comments a second become 1,000 writes a second on one item, at its partition’s limit.',
        },
        {
          name: 'One writer per stream shard, seqs given in batches',
          pros: 'The stream already orders a video’s records; one invocation per shard gives seqs, so a block of 100 is one write.',
          cons: 'A shard’s videos wait behind each other, and a slow or failing batch holds the whole shard.',
        },
      ],
      choice:
        'One writer per shard. The stream is partitioned by videoId, so all of a video’s records are on one shard, and the sequencer processes one batch per shard at a time. It reads the newest block strongly consistent, gives the next seqs and puts the block under a condition that its firstSeq does not exist: the condition is the single owner’s check, so even an accidental second invocation cannot write the same seq. Seqs are consecutive per video, which is what lets a server or a viewer see a gap. Order is the order the stream received the posts, not the order people tapped.',
    },
    {
      question: 'How is delivery at least once made harmless, from the post to the screen?',
      options: [
        {
          name: 'Deduplicate in the API before appending',
          pros: 'The stream holds each comment once.',
          cons: 'The API can crash between its check and the append, and a retry that trusts the check acknowledges a comment the stream never got.',
        },
        {
          name: 'Let duplicates through and dedupe on screen',
          pros: 'No storage for keys.',
          cons: 'Both copies get seqs, history and replays show both, and a delete removes one.',
        },
        {
          name: 'Keys at the sequencer, seqs at the servers and screens',
          pros: 'Each copy is recognized where order is known, and every later repeat is a seq already seen.',
          cons: 'Two key writes per comment, the dedupe put and its seq, and 24 hours of keys.',
        },
      ],
      choice:
        'Keys at the sequencer, seqs after it. A retry always appends, so nothing acknowledged depends on a check before the append. The sequencer’s conditional key put keeps one copy and drops the others, and lets the same record through again after a crash, because the key remembers which record wrote it. After that every step is at least once, made harmless by seq: a republished block, a repeated message and a catch-up overlap are all dropped by the server or app that already has the seq.',
    },
    {
      question: 'How does a viewer catch up after a reconnect?',
      options: [
        {
          name: 'Start fresh with the newest comments',
          pros: 'Nothing to track.',
          cons: 'Every network blip loses what was posted meanwhile, and repeats what was already on screen.',
        },
        {
          name: 'A buffer per viewer on the server',
          pros: 'Exact resume on the same server.',
          cons: 'Lost when the server dies, which is when most reconnects happen, and memory for every idle viewer.',
        },
        {
          name: 'A cursor in the client, answered from the server’s memory or the store',
          pros: 'Works on any server, after any failure, with no state per viewer.',
          cons: 'A long absence on a busy video cannot be replayed live; it needs a bound.',
        },
      ],
      choice:
        'The cursor. Last-Event-ID is the last seq applied. A server that follows the video answers from its memory of the newest 200 shown entries: everything after the cursor when the memory reaches it, and a skip event naming the older range and the newest 200 when the memory holds its 200 and the cursor is older, never a store read per viewer. Only a server that does not follow the video yet reads the store, once per server and video, newest first until it reaches the cursor, 200 shown entries or about 100 KB; viewers who arrive for that video meanwhile wait for that one read. The server notes the seq its memory is complete from. When the first read stopped at a cursor or at a join’s 50 entries, the first later viewer who needs older entries, a join short of 50 or a catch-up with an older cursor, makes the server read once more under the same bounds; after that second read, or when the first one stopped at 200 shown entries or at 100 KB, an older cursor gets the skip event and what the memory holds, and a join gets what the memory holds even when that is fewer than 50. Up to 200 shown entries the catch-up has no gap and no duplicate, with two exceptions: a busy video the server has only just started following, after a deploy or a replacement, where 100 KB holds about 5 shown entries of the busiest video, and a cursor older than a server memory that was already extended once. The app can load a skipped range from history. On a video at the sample’s 10 a second, 200 shown entries are 20 seconds, so most viewers who reconnect after a lost zone, 35 seconds or more away, get the skip event and the newest 200.',
    },
    {
      question: 'What happens when a video gets thousands of comments a second?',
      options: [
        {
          name: 'Deliver every comment',
          pros: 'Complete.',
          cons: '1,000 comments a second to 500,000 phones that cannot read them, and 576 Mbps from one pub/sub node.',
        },
        {
          name: 'Batch on a short interval',
          pros: 'Far fewer messages and frames, with little added delay.',
          cons: 'The frames are still too full to read or to drain on a weak network.',
        },
        {
          name: 'Batch, and sample once at the sequencer',
          pros: 'Readable at any volume, one sample for everyone, and cheap to fan out.',
          cons: 'Most comments on the busiest videos are seen only by their authors.',
        },
      ],
      choice:
        'Batch everywhere and sample once. Blocks batch at the sequencer, records batch at the API for 100 ms, and connections flush every 250 ms. The sequencer marks as shown entries from an allowance of 10 a second per video, carried from block to block so a block may show none, creator and moderators first; deletes are always shown. Every entry is stored with its seq. A cap of 1,000 accepted a second per video keeps the shard and the partition inside their limits, and the app shows slow mode on a 429.',
    },
    {
      question: 'How are rate limits enforced per user and per video?',
      options: [
        {
          name: 'Counters in each API task',
          pros: 'No shared component on the post path.',
          cons: 'The load balancer spreads a user’s posts over 36 tasks, so each sees a fraction and the limit becomes 36 times larger.',
        },
        {
          name: 'Counters in the comment store',
          pros: 'Durable and exact.',
          cons: 'A write per post on the busiest video’s counter item, the hot partition all over again.',
        },
        {
          name: 'Fixed-window counters in a small in-memory cluster',
          pros: 'One increment per limit per post, shared by every task, keys that expire by themselves.',
          cons: 'A window edge lets up to twice the limit through in one second, and an outage of the cluster must not stop posting.',
        },
      ],
      choice:
        'Fixed windows in their own small Valkey cluster, apart from pub/sub: 5 posts per user in each 10-second window on a video, 1,000 per video in each second. If the counters do not answer in 50 ms, the post goes through and is counted, so an outage of the counters costs limits, not comments; the stream shard and the partition still bound a video, and the edge firewall’s rate rule per address still applies. The sizing uses the 2,000 a window edge allows.',
    },
    {
      question: 'How do moderation and deletes reach everyone?',
      options: [
        {
          name: 'Delete the stored comment only',
          pros: 'Simple.',
          cons: 'Screens and server memories keep showing it until a reload.',
        },
        {
          name: 'A separate channel for deletes',
          pros: 'Fast to build.',
          cons: 'It can arrive before the comment it removes, and viewers who are reconnecting miss it.',
        },
        {
          name: 'A delete entry in the video’s own sequence, plus a mark on the block',
          pros: 'Ordered after its comment, delivered and caught up like any entry, and filtered from history and replays by the mark.',
          cons: 'As slow as a comment, and cached replay pages lag by their lifetime.',
        },
      ],
      choice:
        'The delete entry. The sequencer marks the block holding the comment with ADD deleted, an idempotent update, and then writes the delete entry with the next seq, always shown. Connected viewers remove the comment within about a second, inside the 5-second objective; joiners and history never see it; a replay page cached at the edge can keep it up to 5 minutes. A ban makes the API refuse the user’s posts on that video; a post checked just before the ban was visible can still pass, and a moderator deletes it.',
    },
    {
      question: 'How do replays of a finished stream show their comments?',
      options: [
        {
          name: 'Build replay files when the stream ends',
          pros: 'Fast to serve from storage behind the edge.',
          cons: 'A job to trigger, retry and repair for every video, and deletes after the end must rewrite files.',
        },
        {
          name: 'Replay the live channel in sync with playback',
          pros: 'Same client code as live.',
          cons: 'Every replay viewer holds a connection and a cursor, and seeking means a new catch-up each time.',
        },
        {
          name: 'Read the stored blocks by minute, cached at the edge',
          pros: 'No job; the same blocks, samples and delete marks as live; popular replays come from the edge.',
          cons: 'A minute index to write, and a miss on a busy minute reads several megabytes.',
        },
      ],
      choice:
        'Blocks by minute. Each block records its offset in the video, and the sequencer writes a minute index item, under a condition that it does not exist, when a block opens a new minute, and again harmlessly when a retried batch republishes that block. A replay request reads the minute’s first block from the index and pages forward until the next minute, returning shown entries with offsets, cached for 5 minutes once the video has ended. The busiest minute of the busiest video is about 600 blocks, 12 MB.',
    },
    {
      question: 'Why does the API acknowledge after the stream and not after the database?',
      options: [
        {
          name: 'Write the comment to the database, then publish',
          pros: 'One store; the comment is readable at once.',
          cons: 'The busiest video’s writes land on one partition, and a crash between the write and the publish needs an outbox or a sweeper.',
        },
        {
          name: 'Publish first, store later',
          pros: 'The lowest latency.',
          cons: 'Viewers can see comments that are then lost, and replays and catch-up miss them.',
        },
        {
          name: 'Append to the stream, then store and publish behind it',
          pros: 'A durable acknowledgment in one call, an order per video for free, and storing retried by the stream itself until it is done.',
          cons: 'A comment is visible to others only after the sequencer, about a few hundred milliseconds later, and a stuck shard holds its videos.',
        },
      ],
      choice:
        'The stream. The 202 means the stream holds the record across zones; from there the sequencer’s batch is retried until it succeeds, so the store write is a replay, not a dual write; a publish that still fails is counted and skipped, and the servers’ gap check repairs it, except for a video’s last block. A shard stuck on a bad deploy pages within minutes through the iterator age and keeps its records for 7 days.',
    },
  ],
  wrapUp:
    'Acknowledge a post once the stream holds it, and let one sequencer per shard give each video consecutive seqs, drop retried posts by client comment id and write blocks under a conditional put. Publish each block on the video’s channel to servers that subscribed for their viewers, check every seq and repair gaps from the store, answer joins and reconnects from memory or by cursor, sample busy videos once for everyone, and send deletes through the same sequence.',
  guarantees: {
    provides: [
      {
        property: 'Posting',
        promise:
          'A 202 means the comment stream stored the record durably across zones. A retry with the same clientCommentId may append it again; the sequencer keeps one copy and drops the others for 24 hours, the life of the comment key, so a retried post appears one time. Two operator events listed below can still store a comment twice: a crash during a split of a stream shard, and a parked record put back on the stream twice.',
      },
      {
        property: 'Storage',
        promise:
          'Every acknowledged comment is stored in a block, because the sequencer’s batch is retried until it succeeds and the stream keeps records 7 days. A record that throws on every try is written whole to the parked queue and stored when it is replayed, with a later seq; the replayed record carries its original record number, so its comment keys still match, and the skip check uses its new stream sequence number.',
      },
      {
        property: 'Order',
        promise:
          'Each video has consecutive seqs in the order the stream received its records. Blocks are written only by the invocation that holds the video’s shard and only under a condition that their firstSeq does not exist, so no seq is given twice.',
      },
      {
        property: 'Live delivery',
        promise:
          'A server subscribed to a video applies its entries in seq order, drops repeats by seq, and reads any missing range from the store, at most about 100 KB with an older remainder sent as a skip event; if two reads of a second each fail, it sends its viewers a skip event naming the range. A connected viewer therefore receives each shown entry at least once in order, or is told what it skipped, except a video’s last block whose publish failed, and the app drops repeats by seq. A range with fewer entries than seqs is a sample, and is shown as one.',
      },
      {
        property: 'Catch-up',
        promise:
          'A viewer that reconnects with its last seq gets every shown entry after it, deletes included, with no repeat, when at most 200 came after the cursor, about 20 seconds on a video at the sample’s 10 a second; otherwise a skip event and the newest 200, from the server’s memory and without a store read. Two exceptions inside those 200 also end in a skip event. A server reads the store for a video at most twice, when it starts following it and once more for the first viewer who needs older entries, so a cursor older than a server memory that was already extended once gets a skip event and what the memory holds. And the store read stops at about 100 KB, so on a busy video that the new server does not follow yet, as after a deploy or a replacement, the bound is what 100 KB of blocks hold, about 5 shown entries on the busiest video.',
      },
      {
        property: 'Deletes',
        promise:
          'A delete is an entry in the video’s sequence, after the comment it removes, plus a mark on the stored block. Connected viewers, catch-ups, joins and history drop the comment; a cached replay page can keep it for up to 5 minutes.',
      },
      {
        property: 'Limits',
        promise:
          'While the rate counters answer, a user posts at most 5 comments in each 10-second window on a video, 10 across a window edge, and a video accepts at most 1,000 a second, 2,000 across an edge. A video shows at most about 10 comments a second: an allowance of 10 a second, carried from block to block, so a block may show none. Delete entries are always shown and are outside that allowance.',
      },
      {
        property: 'Failover',
        promise:
          'Viewers of a dead server reconnect to any other with their cursor; after a lost zone the about 2.78 million who lose their connection are back within about 90 seconds, up to 35 to notice and about 46 of admission, and the 240 servers left hold 20,800 connections each, 83% of their planned 25,000.',
      },
    ],
    assumes: [
      'Kinesis Data Streams stores a record across Availability Zones before PutRecords reports it as successful, and keeps it for the 7 days of retention set on the stream.',
      'The Lambda event source mapping processes one batch per shard at a time, in order, and retries a failed batch until it succeeds or its records expire.',
      'DynamoDB applies a conditional write atomically, and a strongly consistent query returns every item written before it.',
      'Valkey delivers a channel’s messages in publish order on one subscriber connection, at most once.',
      'A comment record is about 250 bytes and an entry about 200 bytes; text is capped at 200 characters.',
      'Probe tasks’ clocks agree within milliseconds through the Amazon Time Sync Service, so their measured latencies are real.',
    ],
    doesNotGuarantee: [
      'Every comment shown live on a busy video. Above about 10 a second, the sample shows some and the rest are stored and seen by their authors only.',
      'The order people tapped. The order is the stream’s order of arrival, and two API tasks can append in either order.',
      'Order across videos.',
      'A live view of a block whose publish failed while servers stayed subscribed, until the next message on that video reveals the gap or a viewer reconnects. If it was the video’s last comment, it never appears live; it is in history and replays.',
      'Order across a split of a stream shard: a parent record processed after records of its child shard gets a later seq, and a parent batch retried after a crash after its block put can store a comment twice, because the skip check only compares within one shard. Splits are done at a quiet hour.',
      'Posting when three videos at their cap land on the same stream shard: the shard would need about 1,220 records a second, so some of their posts get 503 until that shard is split.',
      'Limits during an outage of the rate counters. Posts go through unlimited by user; the shard and the partition still bound a video.',
      'Comments from a record parked as poison until someone replays it, and a delete of a comment that was parked, which finds no key and is counted.',
      'One copy of a parked record that is put back on the stream twice: both copies carry the same original record number, so both pass the key condition and its comments are stored twice.',
      'An author’s delete by clientCommentId more than 24 hours after the post, when its comment key may be gone: it finds no key and is counted, and a moderator can still delete the comment by seq.',
      'A full backlog for a viewer joining or reconnecting through a server that has only just started following a busy video: that server reads about 100 KB of the newest blocks, about 5 shown entries on the busiest video, and the rest is a skip event or history.',
      'A deleted comment gone from cached replay pages before their 5-minute lifetime ends.',
      'Refusing a post that was checked just before its author’s ban was visible to the read; a moderator deletes it.',
      'Delivery during the loss of a second zone: 120 servers hold at most 3 million connections, so the rest are refused until tasks are added.',
      'Catching up a reconnect after more than 200 shown entries without a skip; the skipped range is loaded as history on request. On the top videos 200 shown entries are 20 seconds at 10 a second, so most viewers reconnecting after a lost zone get a skip event and the newest 200. The same holds inside the 200 for a cursor older than a server memory that was already extended once, and a join through such a server can get fewer than 50 comments.',
      'A gap, resync or catch-up longer than about 100 KB of blocks, as on a busy video after a long pub/sub failover: servers read only the newest 100 KB and send the older part as a skip event, so the busiest partition is not flooded by 360 servers at once. After a failover a gap on a video waiting for its resync is held for that resync rather than read at once, so those videos can be up to 60 seconds behind.',
      'Delivery to the 2.78 million viewers whose connections a lost zone held for up to about 90 seconds, longer for an app that keeps reaching the lost node’s address and doubles its waits, and an accurate delivery measure until the lost zone’s probe is replaced.',
    ],
  },
  failures: [
    {
      scenario: 'An API task crashes after appending a post and before answering.',
      impact:
        'Ana’s app sees an error or a timeout and retries with the same clientCommentId; the stream now holds two records of one comment.',
      detection: 'ALB 5xx for that request; DuplicatesDropped from the sequencer.',
      recovery:
        'The sequencer keeps one copy and drops the other by its key. Ana sees one comment, and so does everyone else.',
    },
    {
      scenario: 'The sequencer crashes after writing a block and before publishing it.',
      impact: 'Viewers do not see that block until the batch is retried, about a second.',
      detection: 'Lambda Errors; IteratorAge rises for a moment.',
      recovery:
        'The event source mapping hands the same batch back. The newest block already covers those records, so they are skipped, its keys’ seqs are set again from its entries, its minute index item is put again under its condition, which changes nothing, and the block is published again; servers that had the message drop it by seq.',
    },
    {
      scenario:
        'A record makes the sequencer throw on every try, such as a malformed record after a bad API deploy.',
      impact:
        'Without care it would hold its shard, and the shard’s 2,000 videos, for as long as the stream keeps records.',
      detection:
        'Records parked: a page for any parked record, and a ticket while the parked queue is not empty.',
      recovery:
        'The sequencer retries it twice inside the function, then writes the whole record to the parked queue and goes on, but only when a single video’s records fail in the batch; failing records of two or more videos fail the batch, so a bug shows as Sequencer behind instead of quiet skips. After a fix the records are put back on the stream carrying their original record numbers, so their comment-key conditions still match, while the skip check uses their new stream sequence numbers; they get later seqs.',
    },
    {
      scenario: 'A deploy of the sequencer fails every batch.',
      impact: 'Comments are accepted but not stored or shown; viewers see nothing new.',
      detection:
        'Delivery late from the probes within about 10 minutes, and Sequencer behind a few minutes after the iterator age passes 30 seconds.',
      recovery:
        'Roll back. The shards drain in order from where they stopped, inside the 7 days the stream keeps records; viewers get the backlog as live entries, sampled where it is dense.',
    },
    {
      scenario: 'A pub/sub shard fails over.',
      impact:
        'Messages on that shard are lost while the replica is promoted: sequencer publishes fail and are counted, and servers’ subscriber connections to it drop. Every stream shard carries videos of that pub/sub shard, and a batch sends its publishes for one pub/sub shard together, so until that shard answers each sequencer batch waits two 200 ms tries and a new connection once, not once per video, before it goes on: invocations stretch from about 100 ms to about half a second, batches grow, and every video’s delivery is up to about half a second slower.',
      detection:
        'ElastiCache failover events through SNS; PublishFailed from the sequencer; Delivery late if it lasts.',
      recovery:
        'Servers reconnect, subscribe again and read each of that shard’s videos from their last seq, at most about 100 KB each, eventually consistent and spread over 60 seconds; a gap that a busy video’s next message reveals meanwhile waits for that video’s resync slot instead of being read at once, so its viewers can be up to 60 seconds behind: about 112,000 reads, about 5,400 read units a second, and on the busiest video’s partition 360 × 12.5 ÷ 60 ≈ 75 read units a second. Blocks were stored throughout, so nothing is missing once the reads are in, except a range longer than 100 KB on a busy video, whose older part becomes a skip event.',
    },
    {
      scenario:
        'A server’s subscriber connection falls behind and the cluster cuts it at its output buffer limit.',
      impact: 'That server misses messages for that shard’s videos for a moment.',
      detection: 'Resubscribe and gap-repair counts on the server.',
      recovery:
        'The same resync as after a failover, for one server: subscribe again and read from the last seq of each video.',
    },
    {
      scenario: 'A connection server dies.',
      impact:
        'Its 13,900 viewers lose comments for a few seconds, up to 35 if their socket went silent rather than closed.',
      detection: 'NLB UnHealthyHostCount and ECS RunningTaskCount.',
      recovery:
        'Viewers reconnect after 1 to 5 seconds to other servers with their cursors and catch up; ECS starts a replacement.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '120 of 360 connection servers and 12 of 36 API tasks go. About 2.78 million viewers lose their connection, through the lost load balancer node or a lost server, and are back within about 90 seconds; the 24 API tasks run at 54%.',
      detection:
        'NLB HealthyHostCount and ZonalHealthStatus, ALB HealthyHostCount, ECS RunningTaskCount.',
      recovery:
        'Servers end at 20,800 connections each, 83%. ElastiCache promotes replicas in other zones; Kinesis, Lambda, DynamoDB and CloudFront are regional or global and keep going. ECS launches replacements in the healthy zones.',
    },
    {
      scenario: 'A viewer’s network is too slow to drain its frames.',
      impact:
        'Its frames are skipped while 64 KB wait unsent, then the oldest entries are replaced by a skip event.',
      detection: 'SkippedFlushes and SlowClosed per server; nothing pages for one viewer.',
      recovery:
        'After 30 seconds without draining, the server closes the connection; the app reconnects with its cursor and catches up within the bound of 200.',
    },
    {
      scenario: 'The rate counters cluster is unreachable.',
      impact: 'Posts are accepted without per-user limits.',
      detection: 'LimitsFailOpen from the API.',
      recovery:
        'Automatic when the cluster answers again. Meanwhile the edge firewall’s rate rule, the stream shard and the partition bound the damage, and moderators delete spam.',
    },
    {
      scenario:
        'A stream shard receives more than it accepts, from videos at their cap that hash to it.',
      impact:
        'PutRecords throttles some records; after 2 retries within 500 ms, their posts get 503 and apps retry.',
      detection:
        'Stream throttled from WriteProvisionedThroughputExceeded; API errors if it persists.',
      recovery:
        'Split that shard, at a quiet hour. Each block records the shard of its last record, and the skip check compares sequence numbers only within that shard, so a record from a child shard is treated as new. The design does not rely on the parent shard being finished before its children; a parent record processed after a child record gets a later seq, and a crash during the split can store a comment twice, both stated as limits. The sizing has room for two videos at their cap on one shard, at 88% of its records; at a shared window edge their bytes, 2 × 500 KB plus the shard’s other videos, can pass 1 MB for that second, and the throttled records are retried.',
    },
    {
      scenario: 'The comment store throttles a partition.',
      impact:
        'The sequencer’s reads or block writes on that video slow; its shard waits, and the videos on it lag.',
      detection:
        'Store throttled from the tables’ read and write throttle events; Sequencer behind if it lasts.',
      recovery:
        'Find the reader: a code path reading the store per join or per viewer is the usual cause, because the planned reads per video are one per server.',
    },
  ],
  capacity: {
    assumptions: [
      '5 million concurrent viewers at peak over 100,000 live videos: the top 100 hold 2 million viewers (the busiest 500,000), the next 900 hold 1.5 million, and the other 99,000 hold 1.5 million, about 15 each.',
      'About 1 comment a second per 500 viewers: 4,000 a second on the top 100 (the busiest capped at 1,000), 3,000 on the next 900 (about 3.3 each), 3,000 on the rest. 12,000 posts a second arrive at peak, 2,000 of them refused by limits.',
      'A viewer watches about 20 minutes, so about 4,200 joins a second.',
      'Planning figures, to confirm with a load test: a connection server of 4 vCPU and 8 GB holds 25,000 connections and pushes 100,000 frames a second; an API task of 2 vCPU serves 1,000 requests a second; a pub/sub shard delivers 200,000 messages a second; a sequencer invocation on a busy shard takes about 100 ms.',
      'A stream record carries one or more comments at about 250 bytes each; an entry is about 200 bytes; a channel message with one shown entry is about 400 bytes.',
      'About 500 history pages a second, each reading at most about 100 KB; replays are mostly served by the edge.',
    ],
    estimates: [
      {
        label: 'Posts and stream records',
        value: '10,000 comments, about 9,500 records a second on 48 shards, 20%',
        math: 'Comments on all but the busiest videos arrive about one per API task per 100 ms window, so one record each; the busiest at its cap is about 28 a second per task, at most 10 records a second per task, about 9.4 once the 100 ms windows in which no comment arrived are taken out, at 2.8 arrivals per window: 36 × 9.4 ≈ 340. 9,000 + 340 + deletes and probes ≈ 9,500 of 48 × 1,000.',
      },
      {
        label: 'Busiest stream shard',
        value: 'about 540 records a second, 54%; 880 with two capped videos',
        math: '9,500 ÷ 48 ≈ 200 per shard + 340 for a capped video = 540. Two: 200 + 680 = 880. Three: 1,220, over the 1,000 limit. Bytes: 1,000 × 250 B = 250 KB a second per capped video, 500 KB across a window edge, under 1 MB; two capped videos on one shard can pass 1 MB for one second at a shared window edge, and the throttled records are retried.',
      },
      {
        label: 'Blocks and messages',
        value: 'about 7,000 a second',
        math: 'Top 100: about 10 blocks a second each = 1,000. Next 900: one per comment ≈ 3,000. The rest: one per comment ≈ 3,000.',
      },
      {
        label: 'Store writes',
        value: 'about 27,500 write units a second',
        math: 'Comment keys: a put and a seq update per comment, 10,000 × 2 = 20,000. Blocks: top 100 carry 4,000 × 200 B = 800 KB in 1,000 blocks, about 1,400 units with rounding; the other 6,000 blocks under 1 KB, 6,000 units; deletes about 100: ≈ 7,500. Warmed to 20,000 writes on comments and 30,000 on commentKeys, 55% of the 50,000 in all. The minute index adds about 1,400 writes a second on the videos table, one per video with a comment in a new minute, under its starting 4,000.',
      },
      {
        label: 'Busiest video’s partition',
        value: 'about 200 write units a second, 400 across a window edge',
        math: '1,000 × 200 B = 200 KB a second in 10 blocks of 20 KB; 2,000 × 200 B = 400 KB. A partition takes 1,000.',
      },
      {
        label: 'Store reads',
        value: 'about 16,000 read units a second; about 51,000 after a lost zone',
        math: 'Sequencer newest-block reads, strongly consistent: about 6,000 small blocks at 1 unit + 1,000 top blocks at 1 to 5 ≈ 7,100. Joins, strongly consistent, about 1,200 small reads of up to 50 blocks of about 300 B, 15 KB at 4 units ≈ 4,800. History 500 pages × about 8 = 4,000, each page at most 100 KB, 12.5 units eventually consistent on the busiest video. 7,100 + 4,800 + 4,000 ≈ 16,000. A lost zone adds about 17,400 catch-up reads a second at 1 unit, since a catch-up reads only the few entries after its cursor, and resyncs for the about 5 of 16 pub/sub shards whose primaries were there: 240 servers × about 1,560 videos, at about 12.5 units for a busy video’s 100 KB and 0.5 for a small one, about 1.08 million units over 60 seconds ≈ 18,000. 16,000 + 17,400 + 18,000 ≈ 51,400, 86% of the warmed 60,000. Warmed to 60,000 on the comments table, quota raised to 80,000. On the videos table, the ban read of each post that passes the counters is a GetItem of half a unit, eventually consistent: 10,000 a second ≈ 5,000 units, under the 12,000 an on-demand table starts with.',
      },
      {
        label: 'Join storm without the server memory',
        value: 'about 8,300 read units a second on one partition',
        math: '500,000 joins ÷ 300 s ≈ 1,667 a second × one unsampled 20 KB block holding the newest 50 comments, 5 units strongly consistent ≈ 8,300, against 3,000.',
      },
      {
        label: 'Join reads with the server memory',
        value: 'about 1,200 a second',
        math: '30% of joins are to small videos (1.5M of 5M viewers); a small video of 15 viewers is on the new viewer’s server about 4% of the time (15 ÷ 360): 4,200 × 0.3 × 0.96 ≈ 1,200. Every server follows the top 1,000 videos.',
      },
      {
        label: 'Pub/sub deliveries',
        value: 'about 1.5 million a second over 16 shards, 47%',
        math: 'Top 100: 10 × 360 = 3,600 each, 360,000. Next 900: 3.3 × about 357 servers (360 × (1 − e^(−1,667/360))) ≈ 1,070,000. The rest: 3,000 × 15 = 45,000. ≈ 1.48M ÷ 16 ≈ 94,000 per shard of 200,000.',
      },
      {
        label: 'Busiest channel',
        value: '576 Mbps unsampled, about 12 Mbps sampled',
        math: 'Unsampled: 10 blocks × 20 KB × 360 servers = 72 MB a second. Sampled: 10 messages × 400 B × 360 = 1.44 MB a second.',
      },
      {
        label: 'Connection servers',
        value: '360 tasks, 56% of connections; 240 after a zone, 83%',
        math: '5M ÷ 360 = 13,889 of 25,000. Peak needs 200. After a zone: 5M ÷ 240 = 20,833. Frames: 2M × 4 + 1.5M × 3 + 1.5M × 0.03 ≈ 12.5M a second ÷ 360 ≈ 34,700 (35%); ÷ 240 ≈ 52,000 (52%).',
      },
      {
        label: 'Reconnect after a lost zone',
        value: 'within about 90 seconds',
        math: 'TLS ends at the load balancer node, and with cross-zone balancing each node’s connections go to servers in all zones, so viewers on the lost node (1/3) and those on healthy nodes whose server was lost (2/3 × 1/3) lose their connection: 5/9 × 5M ≈ 2.78M. A socket whose far end vanished is noticed after up to 35 s without a heartbeat, plus a random 1 to 5 s; 2.78M ÷ (240 servers × 250 new connections a second = 60,000) ≈ 46 s of admission: 35 + 5 + 46 ≈ 86 s at worst. Catch-up reads: 2.78M × 0.3 × 0.96 ≈ 800,000 over 46 s ≈ 17,400 a second; with 240 servers the 0.96 is nearer 0.94, about 17,000, and the larger figure is kept. Viewers of the top 1,000 videos are answered from memory, with a skip event when the cursor is older than its 200 entries, and never read. A second read that extends a small video’s memory for an older cursor happens at most once per server and video; even if every small-video reconnect read once, 2.78M × 0.3 ÷ 46 ≈ 18,100 a second, the store would be at about 52,100 units, 87%.',
      },
      {
        label: 'Server memory',
        value: 'about 600 MB of 8 GB',
        math: 'About 5,000 videos per server (the top 1,000, plus about 4,000 small ones from 1.5M ÷ 360 viewers) × 200 entries × 200 B ≈ 200 MB, plus 13,889 connections × about 30 KB ≈ 420 MB.',
      },
      {
        label: 'Comment API',
        value: '36 tasks at 36%; 24 after a zone, 54%',
        math: '12,000 posts + 500 history + deletes, bans and replay misses ≈ 13,000 a second ÷ 36,000. Peak needs 13 tasks and 20 would survive a zone; 36 keep the API near a third of its capacity, so a burst of app retries after a failure fits without scaling. The price is more records for the busiest video, which grow with the number of tasks.',
      },
      {
        label: 'Post to screen',
        value: 'about 800 ms at p95',
        math: 'Batch up to 100 ms + put about 20 ms + enhanced fan-out about 70 ms + up to one invocation in progress, 100 ms + the invocation 100 ms + publish a few ms + flush up to 250 ms + the last mile about 100 ms: about 750 ms summed, rounded up to 800.',
      },
      {
        label: 'Storage',
        value: 'about 52 GB a day of blocks; about 40 GB of keys',
        math: 'About 3,000 comments a second on average × 86,400 ≈ 260M × 200 B ≈ 52 GB a day, kept a year with the video, about 19 TB. Keys: 260M × about 150 B, kept 24 hours.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%; delivery and deletes 1% late',
        math: '40,320 minutes. Probes expect 540 sightings and 54 removals a minute; 0.5% over any 6 hours is half the budget.',
      },
    ],
    implications: [
      'Connections size the fleet, not comments: 360 servers hold 5 million sockets, while the API needs 13 tasks for 13,000 requests a second.',
      'Deliveries grow with busy videos × servers, because viewers are placed at random: the top 1,000 videos account for about 97% of the 1.5 million a second. That is the number that forces routing by video at 10x.',
      'Per-video limits come from two places, the stream shard’s 1,000 records and 1 MB a second and the partition’s 1,000 write units; the 100 ms batch and the 1,000-a-second cap keep the busiest video at about a third of its shard’s records, 340 of 1,000, and a fifth of the partition’s write units, two fifths across a window edge.',
      'Reads are planned per server and video, never per viewer: the server memory is what keeps a join storm at 360 reads, and a cursor older than that memory gets a skip event, not a read.',
      'The fleet is 360 servers where 200 would do, so a zone can go; deploys keep capacity too. Connection servers deploy with minimum healthy 100% and maximum 110%, 36 new tasks at a time; each old task stops accepting, tells its viewers to reconnect over 60 seconds and exits inside its 120-second stop timeout, about 8,300 reconnects a second against 90,000 of admission. A new task needs no warm-up, since it subscribes on demand; its first read of a busy video stops at about 100 KB, so a wave of 36 adds about 900 read units on the busiest partition. The API deploys with minimum healthy 100% and maximum 200%.',
      'A busy shard’s sequencer is never idle: each invocation of about 100 ms takes what arrived during the previous one, so batches grow with load instead of falling behind. It has no state of its own, so a deploy replaces it between batches.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The streaming service is outside it. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Edge',
        service:
          'Amazon CloudFront with AWS WAF, in front of the Comment API’s load balancer, additional metrics turned on',
        why: 'Every API request passes through it. Only replay minutes of ended videos are cached, keyed by path and minute, for the 5 minutes the API sets. WAF holds the rate rule per address.',
        watch:
          'Requests, 5xxErrorRate and CacheHitRate (with additional metrics); WAF BlockedRequests per rule.',
      },
      {
        part: 'Comment API',
        service:
          'An Application Load Balancer that serves only this API, in front of Amazon ECS on AWS Fargate: 36 tasks of 2 vCPU, 12 per zone, minimum healthy 100%, maximum 200%',
        why: 'Stateless tasks that check limits and bans, batch each video’s posts for 100 ms into stream records, and serve history and replays. Their own load balancer keeps their error ratio apart.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization. Custom: LimitsFailOpen, PutRetries.',
      },
      {
        part: 'Rate counters',
        service:
          'Amazon ElastiCache for Valkey, cluster mode enabled, 2 shards of a primary and one replica, Multi-AZ, apart from the pub/sub cluster',
        why: 'Fixed-window counters per user and per video, about 25,000 increments a second, with keys that expire. Kept apart so a pub/sub failover or its egress never touches posting.',
        watch: 'EngineCPUUtilization, CurrConnections and SuccessfulWriteRequestLatency per node.',
      },
      {
        part: 'Comment stream',
        service:
          'Amazon Kinesis Data Streams, provisioned, 48 shards, 7 days of retention, partition key videoId, one enhanced fan-out consumer for the sequencer',
        why: 'The durable acknowledgment and the order per video. Enhanced fan-out pushes records to the sequencer, typically about 70 ms after the put, instead of polling once a second.',
        watch:
          'IncomingRecords, IncomingBytes, WriteProvisionedThroughputExceeded, PutRecords.ThrottledRecords and SubscribeToShardEvent.MillisBehindLatest.',
      },
      {
        part: 'Sequencer',
        service:
          'AWS Lambda with a Kinesis event source mapping on the enhanced fan-out consumer: batch size 500, no batching window, parallelization factor 1, retries until the records expire, reserved concurrency 60; an Amazon SQS standard queue for parked records, 14 days of retention',
        why: 'One invocation per shard at a time is the single writer per video. It parks a record that throws twice by writing the whole record to the queue itself: an on-failure destination in SQS or SNS would receive only the batch’s metadata, and one in S3, which also receives the records, would act on a whole batch after the mapping gave up on it, not on one video’s record.',
        watch:
          'IteratorAge, Errors, Duration, Throttles and ConcurrentExecutions; SQS ApproximateNumberOfMessagesVisible on the parked queue. Custom: DuplicatesDropped, PublishFailed, RecordsParked, SampledEntries.',
      },
      {
        part: 'Comment store',
        service:
          'Amazon DynamoDB, on-demand: comments (blocks keyed by videoId and firstSeq, warmed to 20,000 writes and 60,000 reads a second, read quota raised to 80,000); commentKeys (keyed by video, author and client id, 24-hour TTL, warmed to 30,000 writes); videos (video items, ban items and minute index items, each under its own partition key)',
        why: 'The conditional block put is the order fence and the conditional key put the dedupe; strongly consistent queries give the sequencer the newest block and a server its first page when it starts following a video; gap and resync reads are eventually consistent.',
        watch:
          'ConsumedReadCapacityUnits, ConsumedWriteCapacityUnits, ReadThrottleEvents, WriteThrottleEvents, ConditionalCheckFailedRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Pub/sub',
        service:
          'Amazon ElastiCache for Valkey, cluster mode enabled, 16 shards of a primary and one replica in another zone, Multi-AZ with automatic failover',
        why: 'Sharded pub/sub (SSUBSCRIBE, SPUBLISH) keeps each video’s messages inside the shard that owns its channel. Its subscription table is the registry of which server follows which video. Nothing on it must survive.',
        watch:
          'EngineCPUUtilization, NetworkBytesOut, NetworkBandwidthOutAllowanceExceeded, CurrConnections and PubSubShardChannels per node; failover events through SNS.',
      },
      {
        part: 'Connection servers',
        service:
          'A Network Load Balancer with a TLS listener and cross-zone load balancing on, in front of Amazon ECS on AWS Fargate: 360 tasks of 4 vCPU and 8 GB, 120 per zone, minimum healthy 100%, maximum 110%, stop timeout 120 seconds',
        why: 'Millions of long-lived streams at a fixed cost per connection. The NLB cannot carry AWS WAF, so servers check tokens and admit 250 new connections a second each. Heartbeats every 15 seconds keep connections inside the TLS listener’s fixed 350-second idle timeout.',
        watch:
          'NLB ActiveFlowCount_TLS, NewFlowCount_TLS, HealthyHostCount, UnHealthyHostCount, TCP_Target_Reset_Count and ZonalHealthStatus; ECS CPUUtilization and RunningTaskCount. Custom: MaxConnectionsPerTask, GapRepairs, SkipEvents, SkippedFlushes, SlowClosed.',
      },
      {
        part: 'Probes',
        service: 'Amazon ECS on AWS Fargate, 3 small tasks, one per zone',
        why: 'Each posts a comment a second, round robin over 48 probe videos chosen one per stream shard and spread over the pub/sub shards, deletes the comment it posted 10 seconds earlier every 10 seconds, and watches all 48 videos through the NLB like a viewer. They are the independent measure of what viewers see, and they keep every shard busy so the iterator age always reports.',
        watch: 'Custom: OnTimeSightings and OnTimeRemovals, with no dimensions.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on CloudFront, IAM roles per part, AWS KMS for the stream and tables, AWS CloudTrail',
        why: 'Only the API appends to the stream, only the sequencer writes blocks and keys, and only moderators’ tokens may delete others’ comments or ban. Comment text is escaped by the app, never rendered as markup.',
        watch: 'WAF BlockedRequests per rule; CloudTrail events for role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Delivery and deletes are measured by the probes, which depend on none of the parts they measure to publish; the sequencer is watched by the iterator age that Lambda reports for it.',
        watch: 'The objectives and alarms below.',
      },
    ],
    limits: [
      'A Kinesis shard takes up to 1,000 records or 1 MB a second of writes, and a PutRecords call up to 500 records. Retention is 24 hours by default and up to 365 days. An enhanced fan-out consumer gets up to 2 MB a second per shard, typically about 70 ms after the put, and a stream can have up to 20 registered consumers.',
      'A Lambda Kinesis event source mapping processes one batch per shard at a time, in order; a parallelization factor of 1 to 10 keeps order per partition key. By default it retries a failed batch until its records expire, and it processes each record at least once. An on-failure destination in SQS or SNS receives only metadata about the batch; one in S3 also receives the invocation record. Batch size goes up to 10,000.',
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second. An item is at most 400 KB, and a Query page stops at 1 MB. A new on-demand table starts at 4,000 writes and 12,000 reads a second, so the tables are warmed ahead. The default on-demand quota is 40,000 read and 40,000 write request units a second per table, adjustable, and warming is allowed only up to the quota. TTL deletes expired items within a few days, so a comment key may outlive its 24 hours, which only lengthens the dedupe.',
      'ElastiCache metrics are per node. Sharded pub/sub needs cluster mode enabled, and PubSubShardChannels counts sharded channels on Valkey 7.2 and later. Pub/sub delivers at most once. Replication is asynchronous, and failover events arrive through SNS.',
      'A Network Load Balancer cannot carry AWS WAF; WAF attaches to CloudFront, an Application Load Balancer or API Gateway. NLB cross-zone load balancing is off by default. A TLS listener’s idle timeout is 350 seconds and cannot be changed.',
      'API Gateway WebSocket APIs close a connection after 2 hours or 10 minutes idle, limit a message to 128 KB in frames of 32 KB, and accept 500 new connections a second per account by default.',
      'An ECS container’s stop timeout on Fargate is at most 120 seconds. maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates; HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero; RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator.',
      'SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again, which is why a parked record is also counted by the sequencer.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range; with missing data treated as breaching, an alarm that needs all its periods breaching fires only once the last real good point has left that range. Delays caused by missing data are written here as a few minutes.',
      'Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
    ],
  },
  slos: [
    {
      objective: 'Comment API: posts, deletes, history and replay origin',
      target: '99.9% answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each read as zero when absent, and TargetResponseTime for latency. With every task down the ratio is 100%, not missing; a minute with no data at all counts as failed. A 429 from a limit and a 403 for a ban are answers, not errors; a 503 after a throttled put is an error.',
    },
    {
      objective: 'Live delivery',
      target: '99% of comments on screens within 2 seconds of the post, over 28 days',
      measure:
        'Each of the 3 probes posts one comment a second with its post time in the text and watches all 48 probe videos. Every minute each probe publishes OnTimeSightings, the probe comments it saw within 2 seconds of their post time. The denominator is a fixed 540 a minute (3 probes × 60 comments × 3 watchers), so a dead probe or a lost comment counts as late; late is 540 minus the sum, and a minute with no data counts as all late. A lost zone takes one probe with it: until ECS starts it again in another zone, its 180 sightings and its 120 watchings are missing, and the measure reads about 56% late, a real zone event that costs about a minute of the budget for every two minutes it lasts. The 48 probe videos are quiet ones, so a sampled busy video has no measure of its own; it shares the stream shards, the sequencers and the pub/sub shards that the probes cross.',
    },
    {
      objective: 'Deletes visible',
      target: '99% of deletes gone from screens within 5 seconds of the request, over 28 days',
      measure:
        'Each probe deletes the comment it posted 10 seconds earlier, every 10 seconds, and publishes OnTimeRemovals, the delete entries it saw within 5 seconds of the request time they carry. The denominator is a fixed 54 a minute (3 probes × 6 deletes × 3 watchers); a minute with no data counts as all late.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.5% in 2 of the last 3 windows or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 400 ms in 2 of the last 3 windows or over a 6-hour period; or HealthyHostCount Minimum below 13 for 2 consecutive 1-minute periods',
      meaning:
        'Posts or reads fail or are slow: tasks down, the stream throttling, or DynamoDB slow. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05%, together under the 0.1% allowed, and 400 ms is tighter than 500. The quietest 5 minutes still carry hundreds of thousands of requests, so one 5xx cannot page. Fewer than 13 tasks is fewer than the peak needs. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Delivery late',
      metric:
        'Custom, from the probes: (540 − FILL(sum of OnTimeSightings, 0)) / 540 per minute, summed for longer periods, above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as breaching',
      meaning:
        'What viewers see is late or missing: the API, the stream, the sequencer, pub/sub, the servers or the load balancer. A full outage pages within about 10 minutes, against about 400 minutes of total outage the 28 days allow (1% of 40,320). The slow clause keeps every 6-hour period at or under half the budget. The probes depend on none of those parts to publish, so silence means the probes are gone and is treated as late. A lost zone takes one probe and can page this alarm until ECS replaces it, which is a real event worth the page. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Deletes late',
      metric:
        'Custom, from the probes: (54 − FILL(sum of OnTimeRemovals, 0)) / 54 per minute, summed for longer periods, above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Deletes reach screens late. With 54 a minute, one late removal is about 0.4% of a 5-minute window, so the fast clause needs a real fault; the slow clause keeps every 6-hour period at or under half the 1% allowed. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Sequencer behind',
      metric:
        'Lambda IteratorAge Maximum for the sequencer above 30 s for 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'A shard is not moving: batches fail again and again, or DynamoDB throttles its video. The probes put a record on every shard every 16 seconds or so, so silence means the sequencer is not being invoked. It pages days before records could leave the 7-day stream, and returns to OK a few minutes after the age is under 30 s.',
    },
    {
      name: 'Records parked',
      metric:
        'Custom: RecordsParked from the sequencer above 0 in a 1-minute period, missing data counts as not breaching (a page); and SQS ApproximateNumberOfMessagesVisible above 0 on the parked queue, Maximum over 5 minutes (a ticket)',
      meaning:
        'Acknowledged comments are waiting outside the store. The first clause pages within minutes; the second keeps a ticket open until someone fixes and replays the records, inside the queue’s 14 days, and can lag by up to 15 minutes because the queue is idle. It returns to OK once the queue is empty and a minute passes with no new parked record.',
    },
    {
      name: 'Pub/sub degraded',
      metric:
        'Custom: PublishFailed from the sequencer above 100 in 3 of 5 1-minute periods, missing data counts as not breaching; or an ElastiCache failover event through SNS',
      meaning:
        'Blocks are stored but not published, or a shard failed over. A ticket: servers repair from the store, and Delivery late pages if viewers notice. It returns to OK a few minutes after failures stop.',
    },
    {
      name: 'Connection fleet saturated',
      metric:
        'ECS CPUUtilization for the connection servers above 80% for 5 consecutive 1-minute periods, or custom MaxConnectionsPerTask, one metric with no dimensions read with Maximum, above 22,500 for 5, or NLB HealthyHostCount, summed over the zones, below 200 for 3',
      meaning:
        'Servers near their 25,000 connections or 100,000 frames a second, or fewer than the 200 the peak needs. After a lost zone they run at 83% of connections by design, under 22,500, so this asks for replacements, not a page on every zone event. ECS and the NLB publish CPU and host counts, so it works when servers die. It returns to OK a few minutes after all are under their thresholds.',
    },
    {
      name: 'Store throttled',
      metric:
        'DynamoDB ReadThrottleEvents and WriteThrottleEvents on the comments, commentKeys and videos tables, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'A partition or a table is over its limit: usually a new read path per viewer, or traffic above the warmed level. A throttled video stalls its stream shard. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Stream throttled',
      metric:
        'Kinesis WriteProvisionedThroughputExceeded Sum on the comment stream above 0 in 3 of 5 1-minute periods; missing data counts as not breaching',
      meaning:
        'A shard is over 1,000 records or 1 MB a second, usually busy videos at their caps on one shard. A ticket to split it; API errors pages if posts fail. It returns to OK a few minutes after throttling stops.',
    },
  ],
  evolution: {
    mvp: 'One API service, a stream of a few shards, the sequencer with comment keys and conditional block puts, a channel per video, and connection servers that check seqs and resume by Last-Event-ID from the store. Present from day one because they are hard to add once clients exist: clientCommentId on every post, consecutive seqs per video, event ids equal to seqs, and deletes as entries. Left out at first: the server memory of 200 entries (joins read the store while videos are small), sampling (the per-video cap alone), the minute index and replays, the separate rate counters cluster (limits on the pub/sub cluster) and the probes.',
    atScale: [
      'At 10x viewers, 50 million, connection servers grow to about 3,600 and deliveries grow with servers × busy videos, ten times each, about 100 times today’s 1.5 million, some 150 million a second: viewers are routed by video so a video of a few thousand viewers lives on a few servers, and the hottest videos are spread over a fixed set.',
      'At 10x comments, the stream grows to about 500 shards and the sequencer with it, one invocation per shard; the per-video cap stays, because a video’s records stay on one shard.',
      'At 10x on one video, a single shard and a single partition are not enough for more than about 2,000 accepted a second, which across a window edge is 4,000 in one second × 250 B = 1 MB, the shard’s limit; the API would sample before the stream and store only shown comments and their authors’ copies.',
      'At 100x, connection servers and pub/sub relays move into several Regions near viewers, fed by one ordering Region per video.',
    ],
    firstBottleneck:
      'Pub/sub deliveries: with random placement every busy video reaches every server, so deliveries grow with the fleet, not with viewers. At 1.5 million a second they are at 47% of the planned cluster; the next doubling of viewers and busy videos, with servers doubling too, quadruples them, and 10x makes them about 100 times today’s, and routing by video becomes worth its complexity.',
    avoided: [
      'API Gateway WebSocket APIs. Two-hour connections, a billed call per push and 500 new connections a second by default; worth it only for a small audience.',
      'A per-video owner service with leases. One invocation per stream shard is already the single writer, without a lease to fence.',
      'An outbox table and a relay. The stream is the outbox: the batch is retried until the block is stored, and a publish that fails after that is repaired by the servers’ gap check, except for a video’s last block.',
      'A recent-comments cache cluster. The servers already hold what joins need.',
      'A router that groups viewers by video. Worth it at 10x, when deliveries outgrow the cluster.',
      'Delivery to each screen with no repeats at all. Repeats are dropped by seq, which is cheaper than preventing them.',
      'A job that builds replay files. Blocks by minute behind the edge are enough.',
      'A second copy of sampled blocks holding only their shown entries. It would make history and replays of the busiest video cheap, about 5 shown comments per 100 KB page today, at the price of a second write per block; the edge cache carries replays instead.',
    ],
  },
};
