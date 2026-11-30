import type { Design } from '../types';

export const photoSharing: Design = {
  slug: 'photo-sharing',
  title: 'Photo sharing',
  summary:
    'Let 100 million daily users post photos that their followers see in a scrolling feed: upload straight to storage and publish only after every original is stored and every variant written, by conditional writes on one post item, fan post ids out to followers with a follower-count threshold that leaves large accounts to read time, page each feed with a cursor that never shifts and serve every image from a CDN with a shield. A deleted post leaves feeds within seconds and CloudFront caches within about a day per cache layer.',
  minutes: 16,
  difficulty: 'Medium',
  requirements: {
    functional: [
      'Post 1 to 10 photos with a caption. The post appears to anyone only once every photo has been stored and resized; an upload that is never finished leaves nothing behind.',
      'Follow and unfollow other accounts. Profiles show follower and following counts, and the counts stay right when requests are retried.',
      'Scroll a feed of the last 30 days of posts from followed accounts, newest first, in pages that do not repeat or skip posts when new ones arrive.',
      'Images load quickly on any screen: the app picks a thumbnail, a feed size or a full size for each photo.',
      'Delete your own post. A moderation service can take a post down.',
    ],
    nonFunctional: [
      '300 million accounts, 100 million of them active on a given day. 10 million posts a day with 1.5 photos each, 15 million photos, about 520 photos a second at the evening peak.',
      '2 billion feed pages a day, about 46,000 a second at peak, and about 550,000 image requests a second at peak, almost all answered by the CDN.',
      'Durability: a post publishes only after S3 has stored every original, which it keeps in at least three Availability Zones, and every variant; a published post never points to a missing file.',
      'Publishing: 99% of posts visible within 30 seconds of complete, over 28 days.',
      'Fan-out: 99% of fan-out jobs, each up to 1,000 followers, written within 60 seconds of the post publishing, over 28 days. Every push follower gets each post in its feed at least once, made harmless by the post id in the feed key; pull followers read it at feed time within about 30 seconds.',
      'Feed API: 99.9% of pages answered within 300 ms and without a 5xx, over 28 days. App API: 99.9% within 500 ms and without a 5xx.',
      'Images: 99.9% of image requests answered without a 5xx, over 28 days.',
      'Deletion: a deleted post leaves every feed within about 10 seconds, its files are removed from storage within minutes, and CloudFront caches stop serving it within about a day per cache layer, or as soon as the invalidation completes for a takedown.',
      'Losing one of three Availability Zones keeps every objective.',
    ],
    outOfScope: [
      'Video (see the video upload and streaming design).',
      'Private accounts, blocks and per-viewer access to images, which would need signed CDN URLs.',
      'Likes, comments, search, ranking and recommendations. The feed is in time order.',
      'Editing a photo after posting. A photo’s files never change.',
      'The moderation service’s own classifiers and review tools. This design calls it and accepts its takedowns.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'User',
      description:
        'userId, a random 64-bit number, so equal ranges of ids hold about equal numbers of users; handle, display name and avatar key.',
    },
    {
      name: 'Post',
      description:
        'One item: postId (a hash of the author and the app’s clientPostId), authorId, caption, status (uploading, processing, published, failed or deleted), a photos map from photoId to its state, original ETag, width, height, placeholder colour and tries, waiting (the set of photo ids not yet resized, absent when empty), createdAt, completedAt, publishedAt, pubKey (publishedAt#postId, present only while published, the key of the by-author index), expiresAt (the TTL: the upload deadline, then the processing deadline, removed at publish, set again 30 days after a delete), scanned and takedown flags. Under 4 KB.',
    },
    {
      name: 'Photo files',
      description:
        'The original in the originals bucket under its photoId; three WebP variants in the variants bucket under thumb/, feed/ and full/ followed by the photoId, each carrying the cache tag post:{postId} as metadata. Variants are written once and never overwritten; an original could be replaced by a second POST while its form is valid, so complete records its ETag and every read of it uses If-Match.',
    },
    {
      name: 'Follow edge',
      description:
        'Two items written together: in following, keyed by follower and mode#followee; in followers, keyed by followee and mode#follower. The mode, push or pull, is fixed when the follow is made: pull when the followee already had 100,000 followers. A follow’s transaction also checks that the edge does not exist under the other mode, so one pair never has two edges.',
    },
    {
      name: 'Counts',
      description:
        'Items keyed by userId and slot: one following count, and 16 follower count slots chosen by a hash of the follower. A profile reads all 17 with one query.',
    },
    {
      name: 'Feed entry',
      description:
        'readerId, sort key publishedAt#postId, authorId, and expiresAt 30 days after publishedAt. About 100 bytes.',
    },
    {
      name: 'Jobs',
      description:
        'Queue messages: a resize job (postId, photoId); a fan-out job (postId, authorId, pubKey, a range of follower ids); a backfill or cleanup job (reader, author); a purge job (postId, photo ids, takedown).',
    },
  ],
  api: [
    {
      method: 'POST',
      path: '/posts',
      description:
        'Body: clientPostId, caption and, per photo, the content type and size. Creates the post as uploading with an upload deadline an hour away, under a condition that it does not exist, and returns one presigned POST per photo, bound to its key, its content type and a size of at most 20 MB, valid for the shorter of 15 minutes and the time left before the deadline. A retry with the same clientPostId finds the same post: while it is still uploading and its deadline has not passed it returns fresh signatures, once the post has left uploading it returns its status, and for a post still uploading past its deadline it answers 410. Once TTL has removed the item, the same clientPostId creates a fresh post, which is harmless because it gets new photo ids.',
    },
    {
      method: 'POST',
      path: '{presigned POST}',
      description:
        'Sends the photo bytes straight to the originals bucket. S3 refuses a file over the size range or with another key or type.',
    },
    {
      method: 'POST',
      path: '/posts/{id}/complete',
      description:
        'The app has uploaded every photo. The API checks each original with HeadObject and moves the post to processing with a conditional write. Answers 202; 409 with the photo ids still missing; 410 after the deadline. Repeating it after success answers 202 again.',
    },
    {
      method: 'GET',
      path: '/posts/{id}',
      description:
        'Status for the author’s app, which polls every 2 seconds until the post is published or failed. A post still uploading or processing after its expiresAt is answered as failed, since it can no longer publish.',
    },
    {
      method: 'DELETE',
      path: '/posts/{id}',
      description:
        'Marks the post deleted with a conditional write; the purge follows from the table’s stream. Repeating it answers 204 again.',
    },
    {
      method: 'PUT · DELETE',
      path: '/follows/{userId}',
      description:
        'Follows or unfollows: both edge items and both counts in one transaction, conditional on the edge not existing (follow) or existing (unfollow), so a retry changes nothing and answers the same.',
    },
    {
      method: 'GET',
      path: '/feed?cursor={cursor}',
      description:
        'Ten posts older than the cursor, each with author, caption and, per photo, width, height, placeholder colour and the CDN URL of each size, plus the next cursor. No cursor means the newest.',
    },
    {
      method: 'GET',
      path: '/users/{userId}',
      description:
        'Profile: handle, display name, avatar, the following count and the sum of the 16 follower count slots, read with one query of the counts table. Served by the Feed API.',
    },
    {
      method: 'GET',
      path: '/users/{userId}/posts?cursor={cursor}',
      description:
        'Ten of the account’s published posts older than the cursor, newest first, from the by-author index on pubKey, in the same shape and with the same kind of cursor as a feed page. Served by the Feed API and counted among its pages.',
    },
    {
      method: 'internal',
      path: 'POST /takedowns/{postId}',
      description:
        'Called by the moderation service. The same delete, conditional on the takedown flag not being set yet rather than on the status, so it also works on a post its author already deleted; the flag adds a CDN invalidation to the purge.',
    },
  ],
  dataFlow: [
    'The app creates an uploading post and gets one presigned POST per photo, uploads each photo straight to S3, then calls complete; the API checks every original and moves the post to processing.',
    'The posts table’s stream carries that change to a relay, which queues one resize job per photo. A resizer checks the image, writes three WebP sizes and removes its photo from the post’s waiting set; the write that empties the set is followed by the conditional write that publishes.',
    'The published change in the stream becomes fan-out jobs over ranges of follower ids. Workers write the post id into each push follower’s feed; accounts with 100,000 followers or more are read by their later followers at feed time.',
    'A viewer reads a page: the Feed API queries the feed below the cursor, merges recent posts of the large accounts it follows, reads the posts and returns the CDN URLs, and the app loads the images from the nearest edge.',
    'A delete flips the post’s status, so feeds drop it at once; the stream queues a purge that deletes its files, and a takedown, even of an already deleted post, also invalidates its cache tag at the CDN.',
  ],
  highLevel: {
    label: 'Upload, resize, publish, fan out, read and delete a photo post',
    intro:
      'Follow one post from the author’s phone into storage, through resizing and a conditional publish, onto followers’ feeds and another person’s screen, and finally out again when it is deleted. The design grows a piece at a time: uploads that bypass the servers, a publish that waits for every file, a worker that dies mid-variant and a poison image, follows with counts, fan-out with a threshold for large accounts, a page with a stable cursor, a celebrity post that turns one item hot, the edge and its shield, and deletion. The rate and p95 above the diagram are the App API’s in the posting stages, the Feed API’s from the feed stages and the CDN’s in the image stage. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Posting and images', bottom: 'Follows and feeds' },
    nodes: [
      { id: 'author', title: 'Author', detail: 'Phone app', column: 0, row: 'top' },
      { id: 'raw', title: 'Originals', detail: 'Private bucket', column: 1, row: 'top' },
      {
        id: 'resize',
        title: 'Resizers',
        detail: 'One job per photo',
        column: 2,
        row: 'top',
        appearsAt: 2,
      },
      {
        id: 'variants',
        title: 'Variants',
        detail: 'Read only by the CDN',
        column: 3,
        row: 'top',
        appearsAt: 2,
      },
      {
        id: 'cdn',
        title: 'CDN',
        detail: 'Edges + shield',
        column: 4,
        row: 'top',
        appearsAt: 9,
      },
      { id: 'api', title: 'App API', detail: 'Posts, follows', column: 1, row: 'middle' },
      {
        id: 'posts',
        title: 'Posts table',
        detail: 'Stream + relay',
        column: 2,
        row: 'middle',
      },
      {
        id: 'feedapi',
        title: 'Feed API',
        detail: 'Page, merge, read',
        column: 3,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'viewer',
        title: 'Viewer',
        detail: 'Scrolls the feed',
        column: 4,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'graph',
        title: 'Follow graph',
        detail: 'Both ways, counts',
        column: 1,
        row: 'bottom',
        appearsAt: 4,
      },
      {
        id: 'fanout',
        title: 'Fan-out',
        detail: 'Jobs by id range',
        column: 2,
        row: 'bottom',
        appearsAt: 5,
      },
      {
        id: 'feeds',
        title: 'Feed table',
        detail: 'Post ids, 30 days',
        column: 3,
        row: 'bottom',
        appearsAt: 5,
      },
    ],
    edges: [
      ['author', 'api'],
      ['author', 'raw', 'POST'],
      ['api', 'raw', 'HEAD'],
      ['api', 'posts'],
      ['raw', 'resize', 'read'],
      ['resize', 'variants', 'PUT'],
      ['resize', 'posts', 'ready'],
      ['api', 'graph', 'follow'],
      ['posts', 'fanout', 'publish'],
      ['fanout', 'graph'],
      ['fanout', 'feeds', 'add'],
      ['viewer', 'feedapi', 'feed'],
      ['feedapi', 'feeds', 'page'],
      ['feedapi', 'posts'],
      ['viewer', 'cdn', 'images'],
      ['cdn', 'variants', 'miss'],
    ],
    edgeStages: [{ edge: ['api', 'raw'], stages: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Create the post, then upload straight to storage',
        narration:
          'Ana picks two photos. The app shrinks each to at most 4,096 pixels on the long side, about 2.4 MB, and sends POST /posts with a clientPostId, the caption and each photo’s type and size. The App API puts the post as uploading, with an upload deadline an hour away, under a condition that it does not exist, and returns one presigned POST per photo: a policy bound to the photo’s key in the private originals bucket, its content type and a size range of at most 20 MB, valid 15 minutes. The app posts each file straight to S3, which refuses anything outside the policy.',
        tradeoff:
          'Proxying uploads through the API would tie up servers for every slow mobile connection; about 10 Gbps arrive at peak. Presigned uploads push that onto S3, and the policy is what keeps a signed form from carrying another key, type or a 2 GB file, which a presigned PUT could at most pin to one exact length. The cost is that the API does not see the bytes, so it must check what arrived before it trusts the post.',
        nodes: ['author', 'api', 'posts', 'raw'],
        travel: [
          ['author', 'api'],
          ['api', 'posts'],
          ['author', 'raw', 'POST'],
        ],
        short: 'Upload',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Photos at peak', value: '520/s' },
            { label: 'Upload ingress', value: '10 Gbps' },
          ],
        },
        load: { api: 47, posts: 5, raw: 15 },
      },
      {
        title: 'Complete only after every original is stored',
        narration:
          'When both uploads answer 204, the app calls complete. The API sends HeadObject for each original, which S3 answers from the stored object, and checks the size and type. Only then does it move the post from uploading to processing with one conditional write: only if it is still uploading, its deadline has not passed and the caller is the author. The write sets the processing deadline a day away. The post’s change lands in the table’s stream, and the relay that reads it queues one resize job per photo.',
        tradeoff:
          'Waiting for complete costs one call and a HeadObject per photo, and it means the design never acts on a half-uploaded post. Using the stream as the outbox means there is no second write to lose: the status change is the event. An app that dies before complete leaves an uploading post whose deadline passes; DynamoDB’s TTL deletes it within a few days, and that delete in the stream queues the purge of its files.',
        nodes: ['author', 'api', 'raw', 'posts'],
        travel: [
          ['author', 'api'],
          ['api', 'raw', 'HEAD'],
          ['api', 'posts'],
        ],
        short: 'Complete',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [{ label: 'HeadObject', value: '520/s' }],
        },
        load: { api: 47, posts: 5, raw: 15 },
      },
      {
        title: 'Write the variants, publish on the last one',
        narration:
          'A resizer, a function that takes one job at a time, reads the original, decodes it to prove it is an image, fixes rotation, strips location data and writes a 320-pixel thumbnail, a 1,080-pixel feed size and a 2,048-pixel full size in WebP, about 600 KB together. Then one conditional write on the post item removes its photo from the waiting set and records its sizes, only if the post is still processing and the photo is still waiting. The write returns the new item; the resizer that sees waiting empty publishes: status published, publishedAt and pubKey set, the deadline removed, only if the post is processing, waiting is absent and the deadline has not passed.',
        tradeoff:
          'Keeping every photo’s state on one item makes "all photos ready" a property DynamoDB checks for us: writes to one item are applied one at a time, so two photos finishing together cannot both miss each other, and exactly the last write leaves the set empty. A crash between that write and the publish leaves the job in the queue, and its retry finds its photo gone from the set and publishes. Waiting for every size adds a few seconds before the post is visible, about 5 s at p95, against showing followers broken tiles.',
        nodes: ['raw', 'resize', 'variants', 'posts'],
        travel: [
          ['raw', 'resize', 'read'],
          ['resize', 'variants', 'PUT'],
          ['resize', 'posts', 'ready'],
        ],
        short: 'Publish',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Resizers running', value: '780 of 1,000' },
            { label: 'Complete to publish', value: '5 s p95' },
          ],
        },
        load: { raw: 15, resize: 78, variants: 15, posts: 10 },
        traffic: [{ edge: ['raw', 'resize'], kind: 'heavy' }],
      },
      {
        title: 'A worker dies mid-variant, and a poison image',
        narration:
          'A resizer runs out of memory halfway through Ana’s second photo, after writing one of three sizes. Nothing is recorded: the job comes back when its 3-minute visibility ends, the variant keys are fixed by the photo id, so the retry overwrites the partial file and finishes. Before each decode the resizer adds 1 to the photo’s tries on the post item, and gives the try back when it catches an error itself, such as a throttled S3 call. Only a decode that kills the function, or takes 10 seconds or more and then leaves too little time, stays counted. A file that does it three times is a poison image: on its fourth delivery the resizer marks the photo and the post failed without decoding, and the app tells Ana that photo could not be processed. A file the decoder rejects outright fails at once.',
        tradeoff:
          'Counting tries on the post rather than relying on the queue’s receive count is what keeps an outage from failing healthy photos: an S3 outage returns each job with a backoff of 30 seconds doubling to 15 minutes and its try given back, as does a DynamoDB outage whenever the give-back write still succeeds, while a crash in the decoder cannot give its try back. The cost is a write per decode and up to 3 deliveries of a few minutes each before a poison image fails, about 9 minutes.',
        nodes: ['raw', 'resize', 'variants', 'posts'],
        travel: [
          ['raw', 'resize', 'read'],
          ['resize', 'variants', 'PUT'],
          ['resize', 'posts', 'ready'],
        ],
        short: 'Poison image',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Decode tries', value: 'at most 3' },
            { label: 'Retry after a death', value: '3 min' },
          ],
        },
        load: { raw: 15, resize: 78, variants: 15, posts: 10 },
        traffic: [{ edge: ['raw', 'resize'], kind: 'failed' }],
      },
      {
        title: 'Follow in both directions, counts in the same transaction',
        narration:
          'Bruno follows Ana from his phone, drawn as the app on the left. The API reads Ana’s follower count, 2,300, under 100,000, so the edge is push. One transaction puts the edge in following under Bruno and in followers under Ana, each only if it does not exist, checks that neither table holds a pull edge for the pair, adds 1 to Bruno’s following count and adds 1 to one of Ana’s 16 follower count slots, picked by a hash of Bruno’s id. A retry fails a condition, even one that computes the other mode because her count crossed 100,000 meanwhile, so the whole transaction does nothing, and the API finds the edge and answers 200. The new edge also queues a backfill of Ana’s recent posts, which the fan-out workers of the next stage write.',
        tradeoff:
          'One table would answer only one of "who do I follow" and "who follows me" cheaply. Two tables cost two writes, and committing them with the counts in one transaction is what makes the counts exact under retries. Spreading a large account’s count over 16 items keeps transactions on it from colliding, at the cost of a 17-item read for a profile; each follow writes one item and checks another under the followee’s key in the followers table, 4 units at transaction cost, so a single account can gain about 250 followers a second before that partition throttles.',
        nodes: ['author', 'api', 'graph'],
        travel: [
          ['author', 'api'],
          ['api', 'graph', 'follow'],
        ],
        short: 'Follows',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Follow changes', value: '1,050/s' },
            { label: 'Count slots', value: '16' },
          ],
        },
        load: { api: 47, graph: 15 },
      },
      {
        title: 'Fan out to push followers, leave large accounts to read time',
        narration:
          'Ana’s published change reaches the relay, which reads her follower count and sends ceil(2,300 ÷ 1,000) = 3 fan-out jobs, each for a third of the 64-bit id space. A worker queries the push followers in its range and writes publishedAt#postId into each follower’s feed with batches of 25, about a second per 1,000. A celebrity with 30 million followers gets at most 100 jobs: only the edges made before she passed 100,000 followers are push, and her other followers read her posts at feed time. Jobs are delivered at least once, and a repeated write of the same feed key changes nothing.',
        tradeoff:
          'Writing a post id into every follower’s feed makes a feed page one query, and it costs 1.5 billion writes a day. Doing it for a 30-million-follower account would be 30 million writes per post; fixing the mode at follow time caps any post at about 100,000 writes without ever rewriting old edges. Splitting by id range means jobs need no shared cursor and can all run at once; the cost is that ranges are only about equal, which random user ids make close enough.',
        nodes: ['posts', 'fanout', 'graph', 'feeds'],
        travel: [
          ['posts', 'fanout', 'publish'],
          ['fanout', 'graph'],
          ['fanout', 'feeds', 'add'],
        ],
        short: 'Fan-out',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Feed writes', value: '52K/s' },
            { label: 'Push writes per post', value: '≤ 100K' },
          ],
        },
        load: { posts: 10, fanout: 60, graph: 20, feeds: 59 },
        traffic: [{ edge: ['fanout', 'feeds'], kind: 'heavy' }],
      },
      {
        title: 'Read a page with a cursor that never shifts',
        narration:
          'Bruno opens the app. The Feed API queries his feed for the 15 newest keys below his cursor, and merges in the recent posts of the few large accounts he follows by pull, whose lists each task keeps for 30 seconds. It reads the ten newest posts and their authors in one BatchGetItem, drops any that are no longer published, replacing a dropped one with the 11th post in a second BatchGetItem in the rare case it is needed, and returns them with the last key returned as the next cursor. Each photo comes with its width, height, placeholder colour and the URL of each size. A profile grid is the same read from the by-author index in place of the feed.',
        tradeoff:
          'An offset would repeat posts whenever new ones arrive at the top; a cursor on publishedAt#postId names a point in the feed, so a page always continues where the last one stopped. Reading five extra keys covers posts deleted since they were written, without a second round in the common case. Returning URLs rather than bytes keeps the API small and lets the app pick the size its screen needs.',
        nodes: ['viewer', 'feedapi', 'feeds', 'posts'],
        travel: [
          ['viewer', 'feedapi', 'feed'],
          ['feedapi', 'feeds', 'page'],
          ['feedapi', 'posts'],
        ],
        short: 'Feed page',
        metrics: {
          users: '100M',
          requestsPerSecond: '46K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Feed API tasks', value: '210' },
            { label: 'Post reads', value: '460K/s' },
          ],
        },
        load: { viewer: 30, feedapi: 55, feeds: 25, posts: 77 },
      },
      {
        title: 'A celebrity post turns one item hot',
        narration:
          'In this first version every page reads its posts straight from the table. A celebrity with 30 million followers posts, and 10 million people load it in 5 minutes: about 33,000 reads a second of one item. One partition serves 3,000 read units a second, 6,000 eventually consistent reads of an item this size, so about 27,000 of those reads a second are throttled, retried and finally failed. About 59% of pages fail with them, and every other post stored in that partition fails with it.',
        tradeoff:
          'A table that spreads load over many partitions does nothing for load on one key, and more Feed API tasks only send more reads to the same item. The post has to be served from somewhere that copies it: the readers are spread over many tasks, so a cache in each task is enough.',
        nodes: ['viewer', 'feedapi', 'posts'],
        travel: [
          ['viewer', 'feedapi', 'feed'],
          ['feedapi', 'posts'],
        ],
        short: 'Hot post',
        metrics: {
          users: '100M',
          requestsPerSecond: '46K',
          p95Latency: '1.4 s',
          errorRate: '59%',
          alerts: ['p95Latency', 'errorRate'],
          custom: [
            { label: 'Reads of one item', value: '33K/s', alert: true },
            { label: 'Reads throttled', value: '27K/s', alert: true },
          ],
        },
        load: { viewer: 30, feedapi: 70, posts: 100 },
        traffic: [
          { edge: ['viewer', 'feedapi'], kind: 'heavy' },
          { edge: ['feedapi', 'posts'], kind: 'failed' },
        ],
      },
      {
        title: 'Each task keeps posts for 10 seconds',
        narration:
          'Now each Feed API task keeps every post it reads for 10 seconds and every author for 5 minutes, in memory. However many people load the celebrity post, each of the 210 tasks reads it at most once every 10 seconds, with one read in flight per key in a task, about 21 reads a second in all. Ordinary posts are rarely read twice by one task in 10 seconds, so the table is still sized for every page reading its posts.',
        tradeoff:
          'A cache in each task needs no new component and no invalidation, because it is short: a deleted post can show for up to 10 seconds. A shared cache would also cut the cost of ordinary reads, at the price of a cluster to run and a fill that can race a delete; it is left for 10 times the traffic.',
        nodes: ['viewer', 'feedapi', 'posts'],
        travel: [
          ['viewer', 'feedapi', 'feed'],
          ['feedapi', 'posts'],
        ],
        short: 'Task cache',
        metrics: {
          users: '100M',
          requestsPerSecond: '46K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Reads of that item', value: '21/s' }],
        },
        load: { viewer: 30, feedapi: 55, posts: 77 },
      },
      {
        title: 'Images from the edge, misses through one shield',
        narration:
          'The app loads each chosen size from the nearest CDN edge, about 12 images a page and 550,000 requests a second at peak. The cache key is the path alone: no query string, cookie or header, so each file is one cached object. A miss at an edge goes to a regional shield, and only the shield reads the variants bucket, which nothing else can read. Files carry a one-year max-age for phones, and the cache policy keeps them at most a day in each CloudFront cache layer, and the plan assumes that about 2% of requests, 11,000 a second, reach the bucket.',
        tradeoff:
          'Without the shield every regional cache misses on its own, after the edge locations in front of it, and the bucket serves each of those misses. The shield adds a hop on a miss and collapses the rest into one read per object per day. The one-day limit at the edge is the price of being able to delete: a file that never expired could only be removed by an invalidation.',
        nodes: ['viewer', 'cdn', 'variants'],
        travel: [
          ['viewer', 'cdn', 'images'],
          ['cdn', 'variants', 'miss'],
        ],
        short: 'CDN',
        metrics: {
          users: '100M',
          requestsPerSecond: '550K',
          p95Latency: '40 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Edge egress', value: '440 Gbps' },
            { label: 'Bucket GETs', value: '11K/s' },
          ],
        },
        load: { viewer: 30, cdn: 45, variants: 10 },
      },
      {
        title: 'Delete or take down a post',
        narration:
          'Ana deletes the post. One conditional write sets it deleted, removes pubKey so it leaves the by-author index, and sets a TTL 30 days away. Feed pages drop it as soon as they read its status, within the 10 seconds a task may keep it. The change in the stream queues a purge, run by a worker shown in the takedown flow, which deletes the original and the three variants. Edges that already hold a copy serve it until it expires, about a day per cache layer. A takedown from the moderation service is the same write, conditioned on its flag rather than on the status so it works on an already deleted post too, and its purge also invalidates the cache tag post:{postId}, which every variant of the post carries.',
        tradeoff:
          'Removing the post id from every feed would be another fan-out; checking status at read time removes it everywhere at once, at the cost of a few dead keys per feed until their TTL. Invalidating every delete would bill about 3 million paths a month for images that only people who already loaded them can reach, so only takedowns are invalidated, and ordinary deletes rely on the one-day limit. The tombstone’s own TTL purges once more 30 days later, which catches a file written by a resizer that was still running.',
        nodes: ['author', 'api', 'posts', 'feedapi', 'raw', 'variants', 'cdn'],
        travel: [
          ['author', 'api'],
          ['api', 'posts'],
          ['feedapi', 'posts'],
        ],
        short: 'Delete',
        metrics: {
          users: '100M',
          requestsPerSecond: '2.8K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Out of feeds', value: '≤ 10 s' },
            { label: 'Edge copies', value: '~1 day/layer' },
          ],
        },
        load: { api: 47, posts: 10, feedapi: 55, cdn: 45 },
      },
    ],
  },
  flows: [
    {
      id: 'upload',
      title: 'A user uploads two photos and completes the post',
      kind: 'sync',
      summary:
        'Ana’s app creates the post, uploads two photos straight to S3 with presigned POSTs, and calls complete. The API checks both originals and moves the post to processing.',
      runsOn:
        'App → Application Load Balancer → App API on ECS Fargate → Amazon DynamoDB; App → Amazon S3',
      participants: [
        { id: 'app', label: 'Ana’s app', service: 'Phone' },
        { id: 'api', label: 'App API', service: 'ALB + ECS Fargate' },
        { id: 'posts', label: 'Posts table', service: 'DynamoDB' },
        { id: 's3', label: 'Originals', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'POST /posts {clientPostId c41, caption, 2 × image/jpeg ≤ 20 MB}',
          note: 'With Ana’s session token. clientPostId is made by the app once per post and kept until the post is published, so every retry carries it.',
        },
        {
          from: 'api',
          to: 'posts',
          label:
            'PutItem p9 = hash(ana, c41) {uploading, waiting {f1, f2}, expiresAt now + 1 h} IF attribute_not_exists(postId)',
          note: 'A retry fails the condition, reads p9 and, if it is still uploading and expiresAt is later than now, signs fresh forms for the same keys, each expiring at the earlier of 15 minutes and expiresAt; if it has left uploading the retry returns its status, and if it is still uploading past the deadline it answers 410. The photo ids are random 128-bit values.',
        },
        {
          from: 'api',
          to: 'app',
          label: '201 {p9, uploads: [f1 form, f2 form]}',
          note: 'Each form is a POST policy: key f1, Content-Type image/jpeg, content-length-range 1 to 20 MB, expiring in 15 minutes, or at the deadline if that is sooner. Signed with the task role, so it also dies with that role’s credentials; the app asks for fresh forms only when S3 says the policy or its credentials expired.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 's3',
          label: 'POST f1, POST f2 (2.4 MB each, in parallel)',
          note: 'The bytes never touch our servers. A file that breaks the policy, by size, key or type, is refused and nothing is stored.',
        },
        {
          from: 's3',
          to: 'app',
          label: '204, 204',
          note: 'S3 answers only after the object is stored across at least three Availability Zones.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /posts/p9/complete',
          note: 'If the app dies here, it retries complete the next time it opens, within the hour.',
        },
        {
          from: 'api',
          to: 's3',
          label: 'HeadObject f1, HeadObject f2',
          note: 'S3 reads are strongly consistent after a write, so an object the app uploaded is visible. The API checks each size and type and records each ETag on the post; a missing one gets 409 with its id.',
        },
        {
          from: 'api',
          to: 'posts',
          label:
            'UpdateItem p9 SET status = processing, completedAt = now, expiresAt = now + 1 day, photos.f1.etag, photos.f2.etag IF status = uploading AND expiresAt > now AND authorId = ana',
          note: 'The only way out of uploading. A repeated complete fails the condition, reads p9, sees processing and answers 202 again. The API counts PostsCompleted only when this write succeeds.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {status: processing}',
          note: 'The app shows "posting" and polls GET /posts/p9 every 2 seconds; past the processing deadline the answer is failed.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'process',
      title: 'Variants are written and the post publishes on the last one',
      kind: 'queue',
      summary:
        'The processing change becomes two resize jobs. Both resizers write their sizes and update the post; the second one finds the waiting set empty and publishes.',
      runsOn:
        'DynamoDB Streams → AWS Lambda relay → Amazon SQS → AWS Lambda resizer → Amazon S3 → Amazon DynamoDB',
      participants: [
        { id: 'relay', label: 'Stream relay', service: 'Lambda on DynamoDB Streams' },
        { id: 'queue', label: 'Resize queue', service: 'Amazon SQS' },
        { id: 'resizer', label: 'Resizer', service: 'AWS Lambda' },
        { id: 'raw', label: 'Originals', service: 'Amazon S3' },
        { id: 'variants', label: 'Variants', service: 'Amazon S3' },
        { id: 'posts', label: 'Posts table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'relay',
          to: 'queue',
          label: 'MODIFY p9 uploading → processing: SendMessageBatch {p9, f1}, {p9, f2}',
          note: 'The stream holds the change for 24 hours, so there is no publish step to lose. A relay that fails before it finishes gets the same records again, and the repeated jobs are harmless.',
        },
        {
          from: 'queue',
          to: 'resizer',
          label: 'job {p9, f2}',
          note: 'One job per invocation, visibility 3 minutes. f1 goes to another resizer at the same moment.',
        },
        {
          from: 'resizer',
          to: 'raw',
          label: 'GetObject f2 If-Match the recorded ETag',
          note: 'Each call has a 5-second limit. The resizer takes a try only with at least 25 seconds left in the invocation, and checks the time left before every later call: with under 15 seconds left, enough for the give-back write and ChangeMessageVisibility at 5 seconds each, it returns the job, giving the try back if its decode took under 10 seconds, so time lost in slow calls never counts. A decode that took 10 seconds or more and then runs short keeps its try, so a slow poison file still reaches the cap.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label:
            'UpdateItem p9 SET photos.f2.tries + 1 IF status = processing AND contains(waiting, f2)',
          note: 'Taken with 27 seconds left. Returns tries = 1, under the cap, so it decodes. Had the condition failed, the photo would already be done and the resizer would go straight to the publish check below.',
        },
        {
          from: 'resizer',
          to: 'resizer',
          label: 'hash list, decode, rotate, strip location, 3 sizes, classifier',
          note: 'The list of known-bad image hashes is in memory, so that check never depends on another service. The moderation classifier call has a 2-second limit; if it fails, the photo goes on with scanned = false.',
        },
        {
          from: 'resizer',
          to: 'variants',
          label:
            'PutObject thumb/f2.webp, feed/f2.webp, full/f2.webp (Cache-Control max-age=31536000, cache tag post:p9)',
          note: 'Keys come from the photo id, so a retry overwrites the same files. Each 200 means that file is stored.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label:
            'UpdateItem p9 DELETE waiting f2 SET photos.f2.state = ready, photos.f2.w = 4032, photos.f2.h = 3024, photos.f2.colour = #8a7f6b IF status = processing AND contains(waiting, f2), ALL_NEW',
          note: 'f1 finished a moment earlier, so this write empties the set, and DynamoDB removes an empty set attribute. Writes to one item apply one at a time: of the two resizers, exactly one sees waiting absent.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label:
            'UpdateItem p9 SET status = published, publishedAt, pubKey = 1733761200123#p9 REMOVE expiresAt IF status = processing AND attribute_not_exists(waiting) AND expiresAt > now',
          note: 'The publish. Every variant was written before it, so a published post never points to a missing file. Only this successful write counts PublishedOnTime, when publishedAt is within 30 seconds of completedAt. Then the job is deleted.',
        },
      ],
    },
    {
      id: 'worker-dies',
      title: 'A resizer dies mid-variant, and a poison image fails after three tries',
      kind: 'queue',
      summary:
        'One resizer is killed after writing one size; the job returns and the retry finishes. Another file kills the decoder every time and is marked failed on its fourth delivery.',
      runsOn: 'Amazon SQS → AWS Lambda resizer → Amazon S3 → Amazon DynamoDB → CloudWatch',
      participants: [
        { id: 'queue', label: 'Resize queue', service: 'Amazon SQS' },
        { id: 'resizer', label: 'Resizer', service: 'AWS Lambda' },
        { id: 'variants', label: 'Variants', service: 'Amazon S3' },
        { id: 'posts', label: 'Posts table', service: 'DynamoDB' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'resizer',
          to: 'variants',
          label: 'PutObject thumb/f7.webp, then the function is killed (out of memory)',
          note: 'tries is 1 on the post. Nothing else was written: f7 is still waiting, and the partial work is one thumbnail that the retry will overwrite.',
        },
        {
          from: 'queue',
          to: 'resizer',
          label: 'the same job, 3 minutes later',
          note: 'The visibility timeout is 6 times the function’s 30-second timeout, so a running job is rarely handed out twice; a duplicate is harmless because keys come from the photo id and every write is conditional on the photo still waiting. Two copies of a poison file running at once can spend two tries together, which only makes it fail sooner.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label: 'SET photos.f7.tries + 1 → 2; decode, 3 PutObject, ready, publish',
          note: 'The same steps as a first try. Ana’s post is late, about 3 minutes, and counts against the publish objective.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label: 'another file, p12/f3: SET tries + 1 → 4 on its fourth delivery',
          note: 'Its three decodes each killed the function. tries above 3 means a poison image: the resizer does not decode it again.',
        },
        {
          from: 'resizer',
          to: 'posts',
          label:
            'UpdateItem p12 SET status = failed, photos.f3.state = failed IF status = processing',
          note: 'The other photos of p12 find the post no longer processing and stop. The app shows that one photo could not be processed and offers to post again under a new clientPostId, because the old one answers failed until its TTL delete. p12 keeps its processing deadline, and its TTL delete later purges its files.',
        },
        {
          from: 'resizer',
          to: 'cw',
          label: 'PoisonImages + 1',
          note: 'Counted; a burst means a decoder bug rather than bad files.',
          style: 'async',
        },
        {
          from: 'resizer',
          to: 'queue',
          label: 'S3 answers 503 to a third job: ChangeMessageVisibility 30 s, tries − 1',
          note: 'A caught dependency error gives the try back, sets the delay with ChangeMessageVisibility, 30 seconds doubling to 15 minutes, and ends the invocation with an error, so that Lambda leaves the message in the queue. After 20 receives, about 4 hours, it moves to the dead-letter queue, inside the post’s one-day deadline for a redrive.',
        },
      ],
    },
    {
      id: 'follow',
      title: 'A follow and an unfollow',
      kind: 'sync',
      summary:
        'Bruno follows Ana: both edges and both counts in one transaction, then a backfill of her last 10 posts into his feed. Later he unfollows, and a cleanup removes her posts from his feed.',
      runsOn:
        'App → ALB → App API on ECS Fargate → Amazon DynamoDB → DynamoDB Streams → AWS Lambda relay → Amazon SQS → AWS Lambda fan-out worker',
      participants: [
        { id: 'app', label: 'Bruno’s app', service: 'Phone' },
        { id: 'api', label: 'App API', service: 'ALB + ECS Fargate' },
        { id: 'graph', label: 'Follows + counts', service: 'DynamoDB' },
        { id: 'relay', label: 'Stream relay', service: 'Lambda' },
        { id: 'worker', label: 'Fan-out worker', service: 'Lambda via SQS' },
        { id: 'feeds', label: 'Feed table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'PUT /follows/ana',
          note: 'Retried by the app on a timeout.',
        },
        {
          from: 'api',
          to: 'graph',
          label: 'Query counts ana: 2,300 followers → mode push',
          note: 'At 100,000 or more the edge would be pull. A race near the threshold makes a few extra push edges, which only adds a few writes per post.',
        },
        {
          from: 'api',
          to: 'graph',
          label:
            'TransactWriteItems: Put following (bruno, push#ana) IF not exists; Put followers (ana, push#bruno) IF not exists; ConditionCheck following (bruno, pull#ana) and followers (ana, pull#bruno) not exists; ADD counts (bruno, following) 1; ADD counts (ana, followers#11) 1',
          note: 'Slot 11 is a hash of bruno modulo 16. All six or none. A retry fails a condition whichever mode it computes, so a pair never has a push and a pull edge at once, nothing is added twice, and the API reads the edge and answers 200.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {following: true}',
          note: 'A conflict with another transaction on the same count slot is retried by the API up to 3 times with jitter.',
          style: 'reply',
        },
        {
          from: 'relay',
          to: 'worker',
          label: 'INSERT following (bruno, push#ana) → backfill job {bruno, ana}',
          note: 'Through the fan-out queue. A pull edge needs no backfill: the feed merges that account at read time.',
          style: 'async',
        },
        {
          from: 'worker',
          to: 'feeds',
          label:
            'Query ana’s last 10 from the past 30 days by the by-author index; BatchWriteItem them into bruno’s feed',
          note: 'Bruno sees Ana’s recent posts at once, and a post fanned out just before his follow committed is covered too.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'DELETE /follows/ana, a week later',
          note: 'The API reads the edge to learn its mode, then deletes both items and subtracts 1 from both counts in one transaction conditional on the edge existing; a retry answers 204.',
        },
        {
          from: 'worker',
          to: 'feeds',
          label: 'cleanup job: Query bruno’s feed, authorId = ana; BatchWriteItem deletes',
          note: 'From the REMOVE record of the edge. About 150 entries over 30 days, a few read units. A post of Ana’s being fanned out in the same seconds can still land after the cleanup.',
        },
      ],
    },
    {
      id: 'fanout',
      title: 'A new post is fanned out, and a celebrity’s is read at feed time',
      kind: 'queue',
      summary:
        'Ana’s published post becomes three jobs over id ranges, written into about 2,300 feeds. A celebrity’s post goes to her 100,000 push followers in 100 jobs; her other 29.9 million followers merge it when they read.',
      runsOn:
        'DynamoDB Streams → AWS Lambda relay → Amazon SQS fan-out queue → AWS Lambda fan-out worker → Amazon DynamoDB',
      participants: [
        { id: 'relay', label: 'Stream relay', service: 'Lambda' },
        { id: 'counts', label: 'Counts', service: 'DynamoDB' },
        { id: 'queue', label: 'Fan-out queue', service: 'Amazon SQS' },
        { id: 'worker', label: 'Fan-out worker', service: 'AWS Lambda' },
        { id: 'followers', label: 'Followers', service: 'DynamoDB' },
        { id: 'feeds', label: 'Feed table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'relay',
          to: 'counts',
          label: 'MODIFY p9 → published: Query counts ana = 2,300',
          note: 'The count decides only how many ranges to cut. An approximate count is fine: the ranges always cover the whole id space.',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'SendMessageBatch 3 jobs {p9, ana, pubKey, ids 0 to 1/3, 1/3 to 2/3, 2/3 to 1}',
          note: 'N = max(1, min(100, ceil(followers ÷ 1,000))). Had the post been unscanned, it would also go to the moderation service’s intake queue.',
        },
        {
          from: 'queue',
          to: 'worker',
          label: 'job for the first third',
          note: 'Batch size 1, at most 100 workers at once.',
        },
        {
          from: 'worker',
          to: 'followers',
          label: 'Query ana, sort key between push#0 and push#5555…, Limit 1,000',
          note: 'About 770 push followers in this range. A range with more than 1,000 is paged inside the same job. The read is eventually consistent: an edge committed a moment before it and not yet visible is covered by that follow’s backfill.',
        },
        {
          from: 'worker',
          to: 'feeds',
          label: 'BatchWriteItem × 31: (follower, 1733761200123#p9, ana, expiresAt + 30 days)',
          note: '25 items per call, 4 calls in flight. Unprocessed items are retried with backoff 5 times, then the job fails and SQS returns it; rewriting the same key is harmless. When it finishes, the worker publishes the job’s lag from publishedAt.',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'a celebrity, 30M followers: 100 jobs of about 1,000 push followers',
          note: 'Only follows made while she had fewer than 100,000 followers are push, so her post is at most about 100,000 writes, a few seconds with her jobs sharing the 100 workers.',
        },
        {
          from: 'worker',
          to: 'worker',
          label: 'her other followers: nothing written',
          note: 'Their following lists hold pull#celebrity. Each Feed API task keeps her last 50 post keys from the by-author index for 30 seconds, so her post enters their pages within about 30 seconds. A page that reaches below the oldest of those 50 keys queries the by-author index under the cursor instead, back to the 30-day window, so older pages still hold all her posts from that window.',
        },
      ],
    },
    {
      id: 'feed-read',
      title: 'A feed page is read and its images are served from the CDN',
      kind: 'sync',
      summary:
        'Bruno scrolls to his second page. The Feed API reads his feed below the cursor, merges one large account, reads ten posts, and the app loads their feed-size images from the edge.',
      runsOn:
        'App → ALB → Feed API on ECS Fargate → Amazon DynamoDB; App → Amazon CloudFront with Origin Shield → Amazon S3',
      participants: [
        { id: 'app', label: 'Bruno’s app', service: 'Phone' },
        { id: 'feedapi', label: 'Feed API', service: 'ALB + ECS Fargate' },
        { id: 'feeds', label: 'Feed + following', service: 'DynamoDB' },
        { id: 'posts', label: 'Posts + users', service: 'DynamoDB' },
        { id: 'cdn', label: 'CDN', service: 'CloudFront + Origin Shield' },
        { id: 'variants', label: 'Variants', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'app',
          to: 'feedapi',
          label: 'GET /feed?cursor=1733700000000#p2',
          note: 'The cursor is the sort key of the last post he saw, opaque to the app.',
        },
        {
          from: 'feedapi',
          to: 'feeds',
          label:
            'Query feed bruno, sk < cursor, newest first, Limit 15; Query following bruno, begins_with pull#',
          note: 'Eventually consistent, about 0.5 read units each. He follows one large account; its last 50 keys are in this task’s 30-second cache, and a cursor older than the oldest of them would query the by-author index under the cursor instead, stopping at the 30-day window.',
        },
        {
          from: 'feedapi',
          to: 'feedapi',
          label: 'merge by sort key, keep the 10 newest below the cursor',
          note: 'New posts above the cursor cannot shift this page, so nothing repeats or is skipped while he scrolls.',
        },
        {
          from: 'feedapi',
          to: 'posts',
          label: 'BatchGetItem 10 posts + 5 authors not in the task cache',
          note: 'Posts kept 10 seconds and authors 5 minutes in memory. One post is deleted: it is dropped and the 11th key is read in a second BatchGetItem to fill its place, so the page still has ten; this is rare and not priced in the capacity plan. The next cursor is the last key returned.',
        },
        {
          from: 'feedapi',
          to: 'app',
          label: '200 {10 posts, each photo: w, h, colour, thumb/feed/full URLs; next cursor}',
          note: 'The app lays out each tile at its final size before any image arrives.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'cdn',
          label: 'GET img.example.com/feed/f2.webp × 12',
          note: 'The cache key is the path: no query string, cookie or header, so every viewer shares one cached copy of each file.',
        },
        {
          from: 'cdn',
          to: 'variants',
          label: 'one miss at the edge and at the shield: GetObject feed/f2.webp',
          note: 'Signed by Origin Access Control; the bucket answers no one else. The shield holds the file for at most a day under the policy’s maximum TTL, so the bucket sees about one read per file per day.',
        },
        {
          from: 'cdn',
          to: 'app',
          label: '200, Cache-Control: max-age=31536000',
          note: 'The phone keeps it for a year; each CloudFront cache layer for at most a day, under the cache policy’s maximum TTL.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'takedown',
      title: 'A takedown removes the post and purges its images',
      kind: 'async',
      summary:
        'The moderation service takes down p9. One conditional write hides it everywhere it is read; the purge deletes its four files per photo and invalidates its cache tag at the CDN.',
      runsOn:
        'App API on ECS Fargate → Amazon DynamoDB → DynamoDB Streams → AWS Lambda relay → Amazon SQS → AWS Lambda purge worker → Amazon S3 and Amazon CloudFront',
      participants: [
        { id: 'api', label: 'App API', service: 'Internal route' },
        { id: 'posts', label: 'Posts table', service: 'DynamoDB' },
        { id: 'relay', label: 'Stream relay', service: 'Lambda' },
        { id: 'purge', label: 'Purge worker', service: 'Lambda via SQS' },
        { id: 's3', label: 'Both buckets', service: 'Amazon S3' },
        { id: 'cdn', label: 'CDN', service: 'Amazon CloudFront' },
      ],
      steps: [
        {
          from: 'api',
          to: 'posts',
          label:
            'UpdateItem p9 SET status = deleted, takedown = true, expiresAt = now + 30 days REMOVE pubKey IF attribute_exists(postId) AND (attribute_not_exists(takedown) OR takedown = false)',
          note: 'POST /takedowns/p9 from the moderation service. An author’s DELETE is the same write with takedown false and a condition on the author and on status <> deleted. The takedown is conditioned on its own flag instead, so it also succeeds on a post the author already deleted. A repeat fails the condition and answers 204.',
        },
        {
          from: 'posts',
          to: 'relay',
          label: 'MODIFY p9 → deleted, takedown false → true',
          note: 'Feed pages already drop p9 when they read its status, within the 10 seconds a task may keep it, and it left the by-author index with pubKey.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'purge',
          label: 'purge job {p9, [f1, f2], takedown}',
          note: 'The relay queues a purge whenever status turns deleted and a purge with an invalidation whenever the takedown flag turns true, even on a post that was already deleted. Through the purge queue, which is separate so that a fan-out backlog cannot delay takedowns.',
        },
        {
          from: 'purge',
          to: 's3',
          label: 'DeleteObjects f1, f2; thumb/, feed/, full/ for each',
          note: 'Deleting a key that is already gone succeeds, so the job can repeat. From now on a miss at the shield gets an error, not the image.',
        },
        {
          from: 'purge',
          to: 'cdn',
          label: 'CreateInvalidation paths ["#post:p9"], CallerReference takedown-p9-1733761100',
          note: 'One tag item covers all six cached files of the post. The same CallerReference with the same paths returns the first invalidation instead of creating another, so a retried job is billed once. The reference ends in the post’s createdAt, because a post id can be created again after TTL removed the item, and a takedown of that later post must be a new invalidation. A throttled call returns the job with a backoff.',
        },
        {
          from: 'cdn',
          to: 'purge',
          label: '201 {status: InProgress}',
          note: 'Edges stop serving the files when the invalidation completes; in any case each cache layer keeps them at most about a day. Copies already on phones cannot be recalled.',
          style: 'reply',
        },
        {
          from: 'posts',
          to: 'relay',
          label: '30 days later: TTL REMOVE p9 → one more purge',
          note: 'A service deletion in the stream. It finds nothing left, unless a resizer still running at the delete wrote a file afterwards, and then it removes that.',
          style: 'async',
        },
      ],
    },
    {
      id: 'abandoned',
      title: 'An upload that is never completed leaves nothing behind',
      kind: 'scheduled',
      summary:
        'Carla’s app uploads one of three photos and is closed. The post’s upload deadline passes, DynamoDB’s TTL deletes it within a few days, and that delete purges the one file that arrived.',
      runsOn:
        'Amazon DynamoDB TTL → DynamoDB Streams → AWS Lambda relay → Amazon SQS → AWS Lambda purge worker → Amazon S3',
      participants: [
        { id: 'posts', label: 'Posts table', service: 'DynamoDB + TTL' },
        { id: 'relay', label: 'Stream relay', service: 'Lambda' },
        { id: 'purge', label: 'Purge worker', service: 'Lambda via SQS' },
        { id: 's3', label: 'Originals', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'posts',
          to: 'posts',
          label: 'p20 uploading, expiresAt 14:00 passes',
          note: 'From now on complete fails its condition expiresAt > now, so p20 can never publish, and a late TTL delete cannot race a publish.',
        },
        {
          from: 'posts',
          to: 'relay',
          label: 'REMOVE p20, userIdentity dynamodb.amazonaws.com, a day or two later',
          note: 'TTL deletes expired items within a few days, without using write capacity, and the delete appears in the stream as a service deletion with the old image.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'purge',
          label: 'purge job {p20, [g1, g2, g3]}',
          note: 'The old image lists every photo id the post was given.',
        },
        {
          from: 'purge',
          to: 's3',
          label: 'DeleteObjects g1, g2, g3 and their variant keys',
          note: 'Only g1 exists. The bytes of an abandoned upload cost storage for the few days until the TTL delete.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do photos get from the phone into storage?',
      options: [
        {
          name: 'Upload through the API',
          pros: 'The API sees every byte and can check it before storing it.',
          cons: 'About 10 Gbps of slow mobile uploads tie up servers whose real work is small requests.',
        },
        {
          name: 'Presigned PUT straight to S3',
          pros: 'No bytes through our servers, and one simple request per photo.',
          cons: 'The signature can pin one exact Content-Length at most, not a size range, so the app must sign the final byte count and a re-encoded photo needs a new URL.',
        },
        {
          name: 'Presigned POST with a policy, then a complete call that checks each original',
          pros: 'S3 refuses a wrong key, type or size before storing it, and the post moves on only after HeadObject saw every original.',
          cons: 'A second call from the app, and abandoned uploads to clean up.',
        },
        {
          name: 'Multipart upload with presigned part URLs',
          pros: 'Resumable, parallel parts for very large files.',
          cons: 'Three or more calls per photo for files of a few megabytes.',
        },
      ],
      choice:
        'Presigned POST and complete. Each form fixes the photo’s key, its content type and a size range of at most 20 MB, and expires at the earlier of 15 minutes and the post’s deadline, or sooner with the task role’s credentials; no form is signed once the deadline has passed. Complete sends HeadObject for each original, which sees any upload that succeeded, and moves the post from uploading to processing only if it is still uploading and its hour has not passed. Abandoned uploads are not swept: the post item carries a TTL at its deadline, DynamoDB deletes it within a few days, and that delete in the stream queues the purge of whatever files arrived. Processing is started by the complete call through the stream rather than by S3 event notifications, so the post is the one owner of when work starts and nothing acts on a post the app has not finished.',
    },
    {
      question: 'How does a post become visible only once every photo is ready?',
      options: [
        {
          name: 'Publish at once and fill images in as they finish',
          pros: 'The post appears seconds sooner.',
          cons: 'Followers see broken tiles, and a photo that fails leaves a post with a hole.',
        },
        {
          name: 'A ready flag per photo row and a separate job that publishes when all are set',
          pros: 'Each photo is independent.',
          cons: 'Two photos finishing together can each read the other as unfinished, and the extra job is another thing to lose.',
        },
        {
          name: 'A waiting set on the post item, emptied by conditional writes',
          pros: 'One item serializes the photo writes, so exactly the last one sees the set empty, and the publish is a conditional write on the same item.',
          cons: 'All photo state sits in one item, which limits a post to a few kilobytes of photos.',
        },
      ],
      choice:
        'The waiting set. Each resizer writes DELETE waiting :photo with its sizes, only if the post is processing and the photo is still waiting, and gets the new item back. The one that sees waiting absent publishes: status published only if it is processing, waiting is absent and the deadline has not passed. A resizer that crashes between the two writes leaves its job in the queue; the retry finds its photo already gone from the set, rereads the post, sees it still processing with nothing waiting and publishes. The deadline check means a post that ran out of time cannot publish while TTL is deleting it. Ten photos of about 300 bytes of state each keep the item under 4 KB.',
    },
    {
      question: 'When do we produce image variants?',
      options: [
        {
          name: 'All sizes eagerly, before the post publishes',
          pros: 'Every image request is a plain cached file, and a published post never points to a size that does not exist.',
          cons: 'Storage for every size, and a reprocessing job to add a new one.',
        },
        {
          name: 'On demand at the edge, cached after the first request',
          pros: 'Any size can be added at any time, and unused sizes cost nothing.',
          cons: 'The first viewer of each size waits for a resize, open size parameters invite abuse, and a post can be published with sizes that then fail.',
        },
        {
          name: 'Eager for the common sizes, on demand for rare ones',
          pros: 'The feed path is always cached files; rare sizes stay cheap.',
          cons: 'Two paths to build and operate.',
        },
      ],
      choice:
        'Eager, three sizes in WebP: a 320-pixel thumbnail, a 1,080-pixel feed size and a 2,048-pixel full size, about 600 KB together against a 2.4 MB original. Every app reads one of the three, so an on-demand path would add a component for no request. A new size later is a batch job over the originals, which is why they are kept; it reads each with If-Match on the recorded ETag, so an original replaced after complete is skipped rather than resized.',
    },
    {
      question: 'How are variant failures retried, and what stops a poison image?',
      options: [
        {
          name: 'Retry until the queue moves the job to a dead-letter queue',
          pros: 'No code: the redrive policy counts receives.',
          cons: 'Receives count every cause alike, so an hour of S3 throttling sends healthy photos to the dead-letter queue and leaves their posts stuck.',
        },
        {
          name: 'Fail the photo on the first error',
          pros: 'Fast and simple.',
          cons: 'One throttled call or one killed function fails a post the user cannot get back.',
        },
        {
          name: 'Count decode tries on the post, give back caught errors, back off dependencies',
          pros: 'Only a decode that kills the function or runs long is counted, so poison is stopped after 3 tries while an S3 outage only delays; during a DynamoDB outage a try whose give-back write fails stays counted.',
          cons: 'A write per decode, and a healthy photo whose function dies three times for unrelated reasons fails.',
        },
      ],
      choice:
        'Count tries. Before decoding, the resizer adds 1 to the photo’s tries; on any error it catches it gives the try back and returns the job with a delay of 30 seconds doubling to 15 minutes. Every call has a 5-second limit, and a try is taken only with at least 25 seconds left in the invocation. Before each later call the resizer checks the time left; with under 15 seconds left, enough for the give-back write and ChangeMessageVisibility at 5 seconds each, it returns the job, and gives the try back only if its decode took under 10 seconds, so time lost in slow calls, even slow answers, never counts and never reaches the function’s 30-second timeout with a try taken. A decode that kills the function, or takes 10 seconds or more and then runs short, stays counted, so a slow poison file still reaches the cap. A decoder that rejects the file fails it at once. A job whose increment returns more than 3 is marked failed without decoding, and the post with it. After 20 receives, about 4 hours of backoff, a job moves to the dead-letter queue, which pages and is redriven inside the post’s one-day deadline.',
    },
    {
      question: 'Fan-out on write, on read, or both?',
      options: [
        {
          name: 'On read: merge the followed accounts’ recent posts for every page',
          pros: 'No write per follower, and a post is visible at once.',
          cons: 'A reader following 500 accounts makes 500 reads per page, 46,000 times a second.',
        },
        {
          name: 'On write to every follower',
          pros: 'A page is one query of one partition.',
          cons: 'A post by an account with 30 million followers is 30 million writes.',
        },
        {
          name: 'Hybrid: write to followers of ordinary accounts, read large accounts at feed time',
          pros: 'Pages stay one query plus a few cached lists, and no post costs more than about 100,000 writes.',
          cons: 'Two paths, and a threshold to decide who is large.',
        },
      ],
      choice:
        'Hybrid, decided per edge at follow time: an edge made when the followee had fewer than 100,000 followers is push, otherwise pull. Fan-out writes only push edges, so a celebrity’s first 100,000 followers keep a push feed and later ones read her posts through a 30-second cache in each Feed API task. Because modes never change, crossing the threshold rewrites nothing. The relay cuts max(1, min(100, ceil(followers ÷ 1,000))) equal ranges of the 64-bit id space; random user ids make each range hold about the same number of followers, so jobs need no shared cursor.',
    },
    {
      question: 'Where do feeds live?',
      options: [
        {
          name: 'A sorted set per user in an in-memory cache',
          pros: 'Fast reads and cheap adds.',
          cons: 'Replication is asynchronous, so a failover can drop adds that were acknowledged, and those followers never get the post; memory has to be sized for every feed.',
        },
        {
          name: 'A DynamoDB table keyed by reader and publishedAt#postId',
          pros: 'Durable across zones once acknowledged, paged by its sort key, trimmed by TTL for free.',
          cons: 'A write per follower per post, 1.5 billion a day, billed per write.',
        },
        {
          name: 'No stored feed: merge at read time',
          pros: 'Nothing to write.',
          cons: 'Every page reads every followed account, the cost rejected above.',
        },
      ],
      choice:
        'The DynamoDB table. "Every push follower gets each post in its feed at least once" needs an add that survives once acknowledged, and the table gives that plus the cursor in its sort key. Entries expire after 30 days through TTL, which uses no write capacity. A feed holds about 150 entries over 30 days, about 15 KB. Writes peak at about 59,000 a second with backfills, against a table warmed to 100,000 and a quota raised to 150,000.',
    },
    {
      question: 'How do we store the follow graph, and keep counts right?',
      options: [
        {
          name: 'One relational table with an index on each column',
          pros: 'Simple, transactional, and both questions are an index lookup.',
          cons: 'Billions of edges outgrow one database, and sharding by one column makes the other index cross every shard.',
        },
        {
          name: 'Two key-value tables, counts updated from their stream',
          pros: 'Each question is one partition read, and follows never touch a hot count item.',
          cons: 'A stream batch that is retried adds its counts twice, so the counts drift.',
        },
        {
          name: 'Two key-value tables and the counts in one transaction',
          pros: 'Edges and counts commit together, and a retry fails the edge’s condition and adds nothing.',
          cons: 'Transactions on a popular account’s count collide, which calls for spreading it.',
        },
        {
          name: 'A graph database',
          pros: 'Good at multi-hop queries such as friends of friends.',
          cons: 'This product needs one hop, and a graph store is harder to scale and operate.',
        },
      ],
      choice:
        'Two tables with the counts in the transaction. following is keyed by follower and mode#followee, followers by followee and mode#follower, so "whom do I follow" and "who follows me", and the push followers of one id range, are each one query. Because the mode is part of the key, the transaction also checks that the edge does not exist under the other mode, so a retry that computes a different mode cannot add a second edge or count twice. The follower count is 16 slots chosen by a hash of the follower, all under the followee’s key, so a profile reads them in one query and transactions on a popular account rarely meet on one item. Each follow puts one item and checks another under the followee’s key in followers, 4 write units at transaction cost with the check planned as a write, which caps one account at about 250 follows a second until DynamoDB splits that partition; the count slots take 2 units per follow and allow about 500; above that follows are throttled and retried, and the counts stay right because nothing commits partially.',
    },
    {
      question: 'How does a feed page continue where the last one ended?',
      options: [
        {
          name: 'Page number or offset',
          pros: 'Simple, and the app can jump to page 5.',
          cons: 'Each new post at the top shifts everything down, so the next page repeats posts.',
        },
        {
          name: 'Cursor on publishedAt#postId',
          pros: 'A page is everything older than one key, unaffected by new posts or deletes.',
          cons: 'No jumping to page 5, and a post fanned out late lands below where some readers already are.',
        },
        {
          name: 'A snapshot of the feed per session',
          pros: 'Perfectly stable while the session lasts.',
          cons: 'Memory per open session and a snapshot to expire.',
        },
      ],
      choice:
        'The cursor. The feed table’s sort key is publishedAt#postId, the by-author index of large accounts uses the same key, so both merge in one order and the cursor works across them. A page queries 15 keys below the cursor and returns 10 published posts, which covers a few deleted ones; a dropped post is replaced by reading the 11th in a second BatchGetItem, which is rare and not priced, and the next cursor is the last key returned. A page whose 15 keys leave fewer than 10 published posts, with more than 5 of them dead, repeats the query from the last key read. Pull to refresh is a request with no cursor, which returns the newest page. A fan-out job that runs late writes the post at its publish time, which can be below where a reader has scrolled; the design accepts that rather than sorting by arrival.',
    },
    {
      question:
        'How are posts read for a page, and what keeps a hot post from overloading a partition?',
      options: [
        {
          name: 'Read every post from the table on every page',
          pros: 'Always current; nothing to invalidate.',
          cons: 'A celebrity post read 33,000 times a second is one item past its partition’s limit.',
        },
        {
          name: 'A shared cache cluster for posts',
          pros: 'Cuts ordinary reads as well as hot ones.',
          cons: 'A cluster to run, a fill that can race a delete, and the hot key still lands on one cache node.',
        },
        {
          name: 'A short in-memory cache in each Feed API task',
          pros: 'No new component: a hot post costs each task one read per 10 seconds.',
          cons: 'Ordinary posts are still read from the table, and a delete can show for 10 seconds.',
        },
      ],
      choice:
        'The task cache: posts for 10 seconds, authors for 5 minutes. The table is sized as if nothing hit: 460,000 post reads a second at peak in BatchGetItem calls, 0.5 read units each for items under 4 KB, about 230,000 read units, against reads warmed to 300,000 and a quota raised to 400,000. A shared cache becomes worth its complexity at 10 times this traffic, when the read bill and the warm capacity grow with it.',
    },
    {
      question: 'How do we keep image delivery fast and affordable?',
      options: [
        {
          name: 'One large JPEG per photo for every device',
          pros: 'Simple: one file, one URL.',
          cons: 'Phones download several times more bytes than they show, which is slow and costly.',
        },
        {
          name: 'Several sizes in WebP, path-only cache keys and a shield',
          pros: 'Small downloads, one cached copy per file, and the bucket sees about one read per file per day.',
          cons: 'More storage per photo and a resizing pipeline to run.',
        },
        {
          name: 'Format negotiation on the Accept header',
          pros: 'Each browser gets its best format from one URL.',
          cons: 'The header joins the cache key and splits every file into many cached copies.',
        },
      ],
      choice:
        'Three WebP sizes behind a cache key of the path alone, an origin shield in the bucket’s Region and Origin Access Control so only CloudFront reads the bucket. Phones keep files a year; CloudFront about a day per cache layer. About 550,000 requests a second at peak and 440 Gbps of egress are above a distribution’s default quotas of 250,000 requests a second and 150 Gbps, so both are raised. Egress is the largest cost, so bytes per view matter more than storage.',
    },
    {
      question: 'How do deleted or taken-down images stop being served?',
      options: [
        {
          name: 'Invalidate every deleted post at the CDN',
          pros: 'Edges drop the files as soon as each invalidation completes.',
          cons: 'About 3 million billed paths a month for ordinary deletes, whose URLs only people who loaded them know.',
        },
        {
          name: 'Short edge lifetimes everywhere',
          pros: 'Every delete is bounded by minutes with no invalidation.',
          cons: 'Many more revalidations to the bucket for files that never change.',
        },
        {
          name: 'Versioned URLs',
          pros: 'A changed file gets a new URL, so no stale copy is ever served for it.',
          cons: 'Solves updates, not deletes: the old URL keeps working wherever it is cached.',
        },
        {
          name: 'A one-day edge limit for all, plus a tag invalidation for takedowns',
          pros: 'Ordinary deletes cost nothing at the CDN and are bounded by about a day per cache layer; takedowns are removed as soon as the invalidation completes.',
          cons: 'A deleted image can be served from CloudFront for up to about a day per cache layer.',
        },
      ],
      choice:
        'The one-day limit plus tag invalidation. The cache policy’s maximum TTL is one day, which CloudFront applies even though the files say a year. Every variant carries the metadata cache tag post:{postId}, so a takedown invalidates all its files with one item, at about 10,000 takedowns a day far under the quota of 150 paths or tags a second. Feeds drop a deleted post within 10 seconds, so a deleted image is only reachable by someone who already has its URL. Signed URLs would let images expire per viewer, and are out of scope with private accounts.',
    },
    {
      question: 'Which storage classes, and when do objects move?',
      options: [
        {
          name: 'Everything in S3 Standard forever',
          pros: 'Simplest, with no retrieval fees.',
          cons: '16 PB a year at the highest storage price, most of it originals nobody reads.',
        },
        {
          name: 'S3 Intelligent-Tiering for everything',
          pros: 'Moves each object by its own access, with no retrieval fees.',
          cons: 'A monitoring fee per object, and objects under 128 KB, every thumbnail, are never moved.',
        },
        {
          name: 'Lifecycle by age: originals to Glacier Instant Retrieval at 30 days, full sizes to Standard-IA at 90',
          pros: 'The bulk, originals, moves to the cheapest class that still reads in milliseconds.',
          cons: 'A transition fee per object, a 90-day minimum in Glacier Instant Retrieval, and a fee per GB read.',
        },
      ],
      choice:
        'Lifecycle by age. Originals are 13 PB of the 16 PB a year and are read only to reprocess, so they move to Glacier Instant Retrieval after 30 days, past the window in which a new size or a fix is most likely. Full sizes, under the full/ prefix so a rule can select them, move to Standard-IA after 90 days. Thumbnails and feed sizes stay in Standard: old profiles are still browsed, and Standard-IA bills small objects as 128 KB.',
    },
    {
      question: 'Where does moderation hook in?',
      options: [
        {
          name: 'Only after publishing, from user reports',
          pros: 'Nothing in the posting path.',
          cons: 'Known abusive images are visible until someone reports them.',
        },
        {
          name: 'Block publishing until the classifier answers',
          pros: 'Nothing unchecked is ever visible.',
          cons: 'A classifier outage stops every post.',
        },
        {
          name: 'A local hash check that fails closed, a classifier call that fails open, and a takedown route',
          pros: 'Known images never publish, an outage of the classifier only defers its check, and anything found later is removed by one call.',
          cons: 'A post can be visible before the classifier has seen it, when it was down.',
        },
      ],
      choice:
        'Three hooks. The resizer checks each image against a list of known-bad hashes held in memory, which cannot be down, and rejects a match. It calls the classifier with a 2-second limit; a rejection fails the photo, and a timeout or an error lets it go on with scanned = false, and the relay hands every published, unscanned post to the moderation service’s intake queue. The moderation service takes posts down through the internal takedown route, which is a delete with an invalidation.',
    },
  ],
  wrapUp:
    'Uploads go straight to S3 under presigned POST policies, and the post moves on only after HeadObject saw every original. The posts table’s stream is the outbox for every state change. Resizers write three WebP sizes and empty a waiting set on the post item, so exactly the last one publishes with a conditional write, while a tries count stops a poison image without failing photos during outages. Follows commit both edges and sharded counts in one transaction. Fan-out writes post ids to push followers by id range and leaves large accounts to read time, feeds page by a cursor on publishedAt#postId, a 10-second task cache absorbs hot posts, images come from a shielded CDN that keeps a file at most about a day per cache layer, and deletes flip a status that every read checks.',
  guarantees: {
    provides: [
      {
        property: 'Upload durability',
        promise:
          'A post leaves uploading only after HeadObject has seen every original, and S3 answers an upload only after storing it across at least three Availability Zones. A presigned form stores only its own key, type and size range.',
      },
      {
        property: 'Publish',
        promise:
          'A post becomes published only through one conditional write that requires it to be processing, its waiting set to be empty and its deadline not passed. Every variant is written before its photo leaves the set, and files are deleted only after the post is deleted, so a published post never points to a missing original or variant.',
      },
      {
        property: 'Processing',
        promise:
          'Each photo’s job is delivered at least once, from the stream and the queue, made harmless by keys derived from the photo id and by writes conditional on the photo still waiting. A file that kills the decoder is tried at most 3 times; errors the resizer catches, and an invocation that runs short of time in its calls after a decode of under 10 seconds, are retried with backoff and do not count as tries, unless DynamoDB is failing too and the give-back write fails.',
      },
      {
        property: 'Follows and counts',
        promise:
          'Both edge items and both counts commit in one transaction conditional on no edge existing for the pair under either mode, so a pair has at most one edge and follower and following counts are exact under retries and concurrent follows and unfollows.',
      },
      {
        property: 'Fan-out',
        promise:
          'Every push follower whose edge existed when its range was read gets the post in its feed at least once, made harmless by the feed key publishedAt#postId; a follow committed after that read gets it from the backfill of the last 10 posts. Pull followers see it within about 30 seconds through the merge. No post is written to more than about 100,000 feeds.',
      },
      {
        property: 'Paging',
        promise:
          'A page is the published posts strictly older than the cursor, so new posts and deletes never make a later page repeat or skip a post that was already there.',
      },
      {
        property: 'Deletion',
        promise:
          'A deleted post is dropped by every page that reads its status, within the 10 seconds a task may keep it. Its files are deleted from both buckets by a purge queued from the stream, retried until it succeeds or reaches the dead-letter queue. CloudFront serves a cached copy up to about a day per cache layer; a takedown’s copies are invalidated, and gone once the invalidation completes.',
      },
      {
        property: 'Cleanup',
        promise:
          'A post that never publishes keeps its TTL; once deleted, within a few days of its deadline, the stream queues the purge of every file it was given. A deleted post is purged again when its 30-day tombstone expires.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically and applies writes to one item one at a time; its streams hold every write once, in order per item, for 24 hours, and TTL deletes appear in them as service deletions.',
      'S3 stores an uploaded object across at least three Availability Zones before it answers, and a read after a successful write sees the object.',
      'The by-author index is eventually consistent and normally a fraction of a second behind the table, less than the relay and the queue take to start a backfill, so a backfill sees the posts published before its follow.',
      'CloudFront keeps no object longer than the cache policy’s maximum TTL, and completes the invalidations it accepts.',
      'User ids are random 64-bit numbers, so equal ranges of ids hold about equal numbers of followers.',
      'Server clocks agree within a second. publishedAt orders posts and checks deadlines; a second of skew only reorders posts published within that second.',
      'The moderation service drains its intake queue and calls the takedown route for what it removes.',
    ],
    doesNotGuarantee: [
      'Recalling an image already on a phone, or, for an ordinary delete, from an edge before its one-day limit. The limit applies to each CloudFront cache layer (Origin Shield, regional cache, edge), and a layer that refilled from the one behind it late in that copy’s day can keep it up to its own day, so a copy can outlive a delete by up to about a day per layer.',
      'A time bound on a takedown beyond the invalidation’s completion, which CloudFront reports but this design does not bound.',
      'Posts older than 30 days in the feed: entries expire.',
      'That a post fanned out late appears at the top: it is written at its publish time, so a reader who already scrolled or refreshed past that time sees it only further down. Nor that a large account’s post is on a page read before it entered that task’s 30-second list: a reader who paged below its publish time meanwhile sees it only on a later read from the top.',
      'That an unfollowed account’s post being fanned out in the same seconds as the unfollow stays out of the feed, or that a quick unfollow and refollow keeps the backfilled posts: the cleanup and the backfill are jobs that can run in either order.',
      'A healthy photo whose function dies three times after its decode began for reasons unrelated to the file, or whose try could not be given back because DynamoDB was failing: it is marked failed and the app offers to post again.',
      'Publishing a post whose processing is stopped for more than a day, for example by a resizer outage longer than its deadline: GET /posts answers failed once expiresAt has passed, and its files are purged after the TTL delete.',
      'A healthy photo whose decode takes 10 seconds or more and then meets calls slow enough to run the invocation short: that try counts, like a slow poison file’s.',
      'An original replaced by a second POST after complete: the resizer’s If-Match read fails and that photo is marked failed, so the post never shows bytes that complete did not see.',
      'More than about 250 new followers a second for one account: its partition in the followers table throttles until DynamoDB splits it, and follows are retried and answer slower.',
      'That a post is classified before anyone sees it when the classifier was down: it is published unscanned and checked by the moderation service later.',
      'Freeing the storage of an abandoned upload before its TTL delete, which comes within a few days of the deadline.',
      'The effect of a stream record the relay skipped as poison, such as a fan-out or a purge, until someone replays it from the parked-records queue.',
      'The objectives during the loss of a second Availability Zone: the Feed API would have 70 of the 115 tasks the peak needs.',
    ],
  },
  failures: [
    {
      scenario: 'The app closes after uploading some photos and never calls complete.',
      impact:
        'The post stays uploading and invisible. The uploaded originals cost storage until the cleanup.',
      detection:
        'Nothing pages: it is a normal case. TimeToLiveDeletedItemCount on the posts table and the purge counts show the volume.',
      recovery:
        'The app retries complete on its next start within the hour. Otherwise the deadline passes, TTL deletes the item within a few days and its REMOVE record queues the purge of every photo id it was given.',
    },
    {
      scenario: 'A resizer is killed mid-variant, for example out of memory.',
      impact:
        'That photo’s post publishes about 3 minutes late, when the job’s visibility ends; nothing partial is visible, because the post is still processing.',
      detection: 'Lambda Errors on the resizer; Publish late if many posts are affected.',
      recovery:
        'The job returns, tries goes to 2, and the retry overwrites the partial file with the same key, removes the photo from the waiting set and publishes if it was the last.',
    },
    {
      scenario: 'An image kills the decoder on every try.',
      impact:
        'Three deliveries of a few minutes each, then the photo and its post are marked failed and the author is told; about 9 minutes after complete.',
      detection:
        'PoisonImages from the resizer; a burst points at a decoder bug and shows in Publish late.',
      recovery:
        'None needed for one file. A decoder bug is rolled back, and the author posts again.',
    },
    {
      scenario: 'S3 or DynamoDB throttles or fails for the resizers for an hour.',
      impact:
        'Posts publish late. No photo fails for an S3 outage: caught errors and calls skipped for lack of time give their try back, and jobs return with delays doubling from 30 seconds to 15 minutes. During a DynamoDB outage a give-back write can fail too, so that try stays counted and three such can fail a photo.',
      detection: 'Publish late, and Resize backlog while jobs are on their first two receives.',
      recovery:
        'Jobs finish as the dependency returns, within 15 minutes of it. After 20 receives, about 4 hours, a job moves to the dead-letter queue and Work parked pages; a redrive inside the one-day deadline publishes it.',
    },
    {
      scenario: 'A stream record makes the relay throw on every try.',
      impact:
        'That one change is skipped after two tries inside the function: its resize jobs, its fan-out or its purge wait. Other records go on. If two or more records of a batch throw, the whole batch fails and the shard waits instead.',
      detection:
        'Work parked: a ticket for any parked record, a page for more than 5 in 5 minutes.',
      recovery:
        'Fix the bug and replay the parked-records queue: each message names the table, the item key and the kind of change, and the replay rereads the item and does what its current state needs. A parked delete of a post also carries the photo ids from its old image, because that item is gone, and the replay purges them.',
    },
    {
      scenario: 'The relay stops after a bad deploy.',
      impact:
        'Nothing new is resized, fanned out or purged; posts stay processing. Records that wait 24 hours leave the stream.',
      detection: 'Relay behind from IteratorAge within minutes; Publish late soon after.',
      recovery:
        'Roll back; the relay drains both streams in order and repeats nothing harmful. If records ever expired, posts are found by status and completedAt in a table export and replayed. Posts that TTL deleted in that window are not in the export: their files are found by comparing an S3 Inventory report with the table, and purged.',
    },
    {
      scenario: 'Fan-out workers fail, or the feed table throttles.',
      impact: 'New posts reach followers late. Pages keep working on older entries.',
      detection:
        'Fan-out late, through its clause on the queue’s own age and its late share from the workers; Tables throttled.',
      recovery:
        'Jobs retry; rewriting a feed key is harmless. After 20 receives a job moves to the dead-letter queue and is redriven. Throttling is fixed by raising the warm throughput or the quota.',
    },
    {
      scenario: 'A celebrity post is loaded by 10 million people in 5 minutes.',
      impact:
        'About 33,000 page reads a second want the post; the task cache turns them into about 21 table reads a second. Her post also reaches pull readers within about 30 seconds of publishing.',
      detection: 'Nothing fires; ReadKeyRangeThroughputThrottleEvents stays at zero.',
      recovery: 'None needed: the cache bounds the reads whatever the number of viewers.',
    },
    {
      scenario: 'A famous account gains followers at 2,000 a second.',
      impact:
        'Its partition in the followers table takes about 250 follows a second, 4 write units each, until DynamoDB splits it; the rest are throttled, retried by the API and some answer 503 for the app to retry. Counts stay exact.',
      detection: 'Tables throttled on the followers and counts tables; TransactionConflict rises.',
      recovery: 'Automatic as DynamoDB splits the partition; no data to repair.',
    },
    {
      scenario: 'The moderation classifier is down.',
      impact:
        'Posts still publish after the hash check, marked unscanned, and are queued for the moderation service.',
      detection:
        'ClassifierErrors from the resizer, and the intake queue’s depth on the moderation side.',
      recovery:
        'The moderation service scans the backlog when its classifier returns and takes down what it finds.',
    },
    {
      scenario: 'A mass takedown of 20,000 posts in a minute.',
      impact:
        'Invalidations pass 150 paths or tags a second; the excess is throttled. Feeds drop every post at once by status.',
      detection:
        'Purge stalled from the purge queue’s ApproximateAgeOfOldestMessage; Work parked if a job gives up.',
      recovery:
        'Purge jobs retry with backoff. At about 0.3 s a job, 50 purge workers send about 160 invalidations a second, so the quota of 150 a second sets the pace: about 20,000 tags take a little over 2 minutes.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        'The Feed API keeps 140 of 210 tasks at about 82% CPU at peak, the App API 8 of 12 at about 70%. S3, DynamoDB, SQS, Lambda and CloudFront are regional or global and keep going.',
      detection:
        'ECS RunningTaskCount, with Container Insights on, and HealthyHostCount on each target group.',
      recovery:
        'ECS starts replacements in the other zones; a task is ready when its health check passes because it loads nothing first.',
    },
  ],
  capacity: {
    assumptions: [
      '300 million accounts, 100 million active a day. 10 million posts a day with 1.5 photos on average, 15 million photos.',
      'Posting peaks at 3 times its average, feed reading at 2 times.',
      'Originals are about 2.4 MB after the app shrinks them, at most 20 MB. Variants are about 30 KB, 150 KB and 420 KB, 600 KB together. A post item is under 4 KB with 10 photos and under 3 KB for a typical post of one or two, the size its writes and storage are priced at; a feed entry is about 100 bytes.',
      'Each active user reads 20 pages a day of 10 posts, and the app loads about 12 images per page, 100 KB on average. A reader gets about 5 new entries a day, so most pages are re-reads of the top of the feed and of older posts, not new posts; the 20 is deliberately high, as sizing headroom. About 2 of the 20 are profile views, which the Feed API also serves: a profile grid page costs no more than a feed page on any table a feed page reads (one by-author index Query, ten post reads and one author), plus one Query of the counts table at 0.5 read units for the header.',
      'Accounts have 150 followers on average. 20 million follows and 10 million unfollows a day. 100,000 deletes and 10,000 takedowns a day.',
      'Planning figures, to confirm with a load test: 1.5 s per photo for a resizer of 2,048 MB; 5 ms of CPU per feed page; 500 requests a second per App API task of 1 vCPU; 1,000 feed writes a second per fan-out worker; half of author lookups hit the task cache.',
      'The CDN answers 90% of requests at the edge and 80% of the rest at the shield. Both shares are planning assumptions, separate from the shield’s one-day limit, which is what bounds the bucket to about one read per file per day.',
    ],
    estimates: [
      {
        label: 'Posting',
        value: '350 posts and 520 photos a second at peak',
        math: '10M ÷ 86,400 ≈ 116 posts/s, × 3 = 350. 15M ÷ 86,400 ≈ 174 photos/s, × 3 = 520.',
      },
      {
        label: 'Upload ingress',
        value: 'about 10 Gbps at peak, straight into S3',
        math: '520 × 2.4 MB ≈ 1.25 GB/s ≈ 10 Gbps.',
      },
      {
        label: 'S3 writes',
        value: 'about 2,080 PUTs a second at peak',
        math: '520 originals + 3 × 520 variants = 2,080, spread over prefixes because keys after each size prefix start with a random photo id; 3,500 writes a second per partitioned prefix.',
      },
      {
        label: 'Resizers',
        value: '780 running at peak, of 1,000',
        math: '520/s × 1.5 s = 780, under the mapping’s maximum concurrency of 1,000. The mapping adds up to 300 a minute, so a climb from the night’s ~90 takes a few minutes and the evening ramp takes hours.',
      },
      {
        label: 'Storage',
        value: '45 TB a day, about 16 PB a year',
        math: '15M × (2.4 + 0.6) MB = 45 TB/day; × 365 ≈ 16.4 PB: 13.1 PB originals, 3.3 PB variants.',
      },
      {
        label: 'App API',
        value: '2,800 requests a second at peak; 12 tasks',
        math: '350 creates + 350 completes + 1,050 status polls (3 per post) + 1,050 follow changes + a few deletes ≈ 2,800. 12 × 500 = 6,000 → 47%; 8 after a zone → 70%.',
      },
      {
        label: 'Feed pages',
        value: '46,000 a second at peak',
        math: '100M × 20 = 2B/day ÷ 86,400 ≈ 23,000/s; × 2 = 46,000.',
      },
      {
        label: 'Feed API fleet',
        value: '210 tasks, 55% of CPU; 140 after a zone, 82%',
        math: '46,000 × 5 ms = 230 vCPU. 210 × 2 = 420 → 55%; 140 × 2 = 280 → 82%; 115 tasks at 100%.',
      },
      {
        label: 'Reads per page',
        value: 'posts 230,000, users 115,000, others 23,000 read units a second each',
        math: 'Per page: feed Query 0.5, following Query 0.5, a large-author index Query 0.5 (about one per page after the cache), 10 posts × 0.5, about 5 author misses × 0.5. × 46,000/s: posts 230K (warmed to 300K), users 115K (warmed to 150K), feed, following and the by-author index 23K each, warmed to 30K. Profile views are among the 46,000: at 2 in 20, 4,600/s × 0.5 = 2,300 read units on counts, under the 12,000 an on-demand table starts with.',
      },
      {
        label: 'Hot post',
        value: '33,000 reads a second without the cache, 21 with it',
        math: '10M loads ÷ 300 s ≈ 33,000/s against 6,000 eventually consistent reads a second per partition. 210 tasks ÷ 10 s = 21/s.',
      },
      {
        label: 'Feed writes',
        value: 'about 59,000 a second at peak',
        math: 'Fan-out 10M × 150 = 1.5B/day ÷ 86,400 ≈ 17,400/s, × 3 = 52,000. Backfills 700 follows/s × 10 = 7,000. Warm 100,000; quota raised to 150,000.',
      },
      {
        label: 'Fan-out workers',
        value: 'about 60 running at peak, of 100',
        math: '59,000 writes/s ÷ 1,000 per worker ≈ 60. 100 workers × 1,000 = 100,000 writes/s, the warm level, so a celebrity post’s 100 jobs take the 40 free workers for a few seconds.',
      },
      {
        label: 'Posts table writes',
        value: 'about 6,700 write units a second at peak, warmed to 10,000',
        math: 'Per post, items of up to 3 KB: create 3 + complete 3 + per photo (tries 3 + ready 3) × 1.5 + publish 3 + index 1 = 19. × 350 ≈ 6,650.',
      },
      {
        label: 'Follow writes',
        value: 'about 12,600 write units a second at peak',
        math: '30M ÷ 86,400 ≈ 350/s, × 3 = 1,050; each a transaction of 4 small writes and 2 condition checks × 2 = 12 → 12,600, spread over following, followers and counts.',
      },
      {
        label: 'One account’s follows',
        value: 'about 250 a second',
        math: 'In followers, a Put and a ConditionCheck under its key, each 2 units at transaction cost (the check planned as a write): 1,000 ÷ 4 = 250/s. Its 16 count slots take 2 units a follow: 1,000 ÷ 2 = 500/s.',
      },
      {
        label: 'Images',
        value: '550,000 requests a second and 440 Gbps at peak',
        math: '46,000 × 12 ≈ 550,000/s; × 100 KB = 55 GB/s ≈ 440 Gbps. Defaults are 250,000 requests a second and 150 Gbps per distribution, so both are raised to about twice the peak.',
      },
      {
        label: 'Origin reads',
        value: 'about 11,000 GETs a second',
        math: '550,000 × 10% × 20% = 11,000, against 11,000 a second per partitioned prefix, over many prefixes.',
      },
      {
        label: 'Feed and posts storage',
        value: 'about 4.5 TB of feeds, 11 TB of posts a year',
        math: '1.5B/day × 30 days × 100 B = 4.5 TB. 10M × 3 KB × 365 ≈ 11 TB.',
      },
      {
        label: 'Takedown invalidations',
        value: 'about 10,000 tags a day',
        math: 'One tag per takedown; 10,000 ÷ 86,400 ≈ 0.1/s, against 150 paths or tags a second. Ordinary deletes would add 100,000 × 30 = 3M billed paths a month.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'APIs and images 0.1%; publish and fan-out 1% late',
        math: '40,320 minutes in 28 days, so 0.1% is about 40 minutes of total outage. 0.5% over any 6 hours is half a 1% budget.',
      },
    ],
    implications: [
      'Reads dominate everything: 46,000 pages and 550,000 images a second against 520 photos. The CDN absorbs the images; the post reads, about 230,000 read units a second, are the largest DynamoDB load and the first line of the bill to watch.',
      'Fan-out is 1.5 billion writes a day, and the threshold caps the worst post at about 100,000. Two thirds of accounts are not active on a given day and still get writes; skipping them is the first saving at 10 times.',
      'Upload bytes never touch the fleet; the App API is 12 small tasks for 2,800 requests a second.',
      'The Feed API runs 210 tasks where 115 would do, so a zone can go at 82%. Deploys start new tasks before stopping old ones: minimum healthy 100%, maximum 125%, 52 new tasks at a time, and the App API at most 150%. A task is ready at its health check because it loads nothing first; its caches start empty, which the table is sized for.',
      'The resizers use 780 of the 1,000 that one queue mapping allows, the narrowest headroom in the design and the first thing to change with growth.',
      'Originals are four fifths of storage and are almost never read, which is why they move to Glacier Instant Retrieval after 30 days.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones, with images served from CloudFront edges worldwide. The moderation service is outside this design. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'CDN',
        service:
          'Amazon CloudFront, one distribution for images with Origin Shield in the bucket’s Region, Origin Access Control, a cache policy on the path alone with a maximum TTL of one day, CacheTagConfig on x-amz-meta-cache-tag, quotas raised to about 1 million requests a second and 1 Tbps',
        why: 'Serves every image from the edge and collapses misses at one shield. The tag configuration is what lets a takedown invalidate all of a post’s files with one item.',
        watch:
          'Requests, BytesDownloaded, 5xxErrorRate and 4xxErrorRate; CacheHitRate and OriginLatency, which need additional metrics turned on.',
      },
      {
        part: 'App API',
        service:
          'An Application Load Balancer that serves only this API, with AWS WAF, in front of Amazon ECS on AWS Fargate: 12 tasks of 1 vCPU, 4 per zone, minimum healthy 100%, maximum 150%',
        why: 'Small requests only: create, complete, status, delete, follows and the internal takedown route. Its own load balancer keeps its error ratio apart from the feed’s.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization.',
      },
      {
        part: 'Feed API',
        service:
          'Its own Application Load Balancer with AWS WAF, in front of Amazon ECS on AWS Fargate: 210 tasks of 2 vCPU, 70 per zone, minimum healthy 100%, maximum 125%',
        why: 'Serves the feed, profiles and profile grids: pages, merges and hydrates, with posts cached 10 seconds, authors 5 minutes and large accounts’ recent keys 30 seconds in each task.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization.',
      },
      {
        part: 'Originals',
        service:
          'Amazon S3, a private bucket with Block Public Access and SSE-KMS with an S3 Bucket Key, so that uploads and resizer reads do not each call AWS KMS, written only through presigned POST policies; a lifecycle rule to S3 Glacier Instant Retrieval after 30 days',
        why: 'Durable across zones before it answers an upload, and strongly consistent, so HeadObject sees every completed upload.',
        watch:
          '4xxErrors and 5xxErrors from request metrics, turned on per bucket; BucketSizeBytes, reported daily.',
      },
      {
        part: 'Variants',
        service:
          'Amazon S3, a private bucket read only by CloudFront through Origin Access Control; keys thumb/, feed/ and full/ followed by the photo id; a lifecycle rule moving full/ to S3 Standard-IA after 90 days',
        why: 'Write-once files with fixed keys, so retries overwrite and the purge knows every key from the photo ids.',
        watch:
          'GetRequests and 5xxErrors from request metrics; 503 Slow Down responses mean a prefix is scaling.',
      },
      {
        part: 'Posts table',
        service:
          'Amazon DynamoDB, on-demand, keyed by postId; a stream with new and old images; TTL on expiresAt; a global secondary index byAuthor on authorId and pubKey, keys only, its reads warmed to 30,000; table reads warmed to 300,000 a second and the read quota raised to 400,000, writes warmed to 10,000',
        why: 'Every state change of a post is a conditional write on one item, and the stream carries each to the relay, so there is no outbox table. The index holds only published posts, because only they have pubKey.',
        watch:
          'ConsumedReadCapacityUnits, ReadKeyRangeThroughputThrottleEvents, ReadThrottleEvents, WriteThrottleEvents, ConditionalCheckFailedRequests, TimeToLiveDeletedItemCount and SuccessfulRequestLatency.',
      },
      {
        part: 'Follow graph and counts',
        service:
          'Amazon DynamoDB, on-demand: following (keyed by follower and mode#followee, with a stream), followers (keyed by followee and mode#follower) and counts (keyed by userId and slot), each with writes warmed to 10,000 and following’s reads to 30,000; counts’ reads, about 2,300 a second for profile headers, stay under the 12,000 an on-demand table starts with; users for profiles, reads warmed to 150,000 a second and the read quota raised to 200,000',
        why: 'Both directions are single-partition queries, the push followers of an id range are one key range, and a transaction commits edges and counts together.',
        watch:
          'TransactionConflict, WriteKeyRangeThroughputThrottleEvents, ThrottledRequests per operation and ConsumedWriteCapacityUnits.',
      },
      {
        part: 'Feed table',
        service:
          'Amazon DynamoDB, on-demand, keyed by readerId and publishedAt#postId; TTL on expiresAt; writes warmed to 100,000 a second and the write quota raised to 150,000; reads warmed to 30,000',
        why: 'Durable once acknowledged, paged by its sort key, trimmed for free by TTL.',
        watch: 'ConsumedWriteCapacityUnits, WriteThrottleEvents and SuccessfulRequestLatency.',
      },
      {
        part: 'Stream relay',
        service:
          'Two AWS Lambda functions built from the same code, one per stream, on posts and on following, so each has its own IteratorAge: batch size 100, a 1-second batching window, retries until records expire; an Amazon SQS parked-records queue written by the function itself',
        why: 'Turns each change into jobs: resize on processing, fan-out and moderation intake on published, purge on deleted, on TTL deletes and with an invalidation when the takedown flag turns true, backfill and cleanup on follows. A record that throws twice is parked only when it is the only failing record of its batch; two or more failures fail the batch, so an outage waits rather than parking healthy work.',
        watch:
          'IteratorAge per function, Errors, Duration and ConcurrentExecutions; the parked queue’s ApproximateNumberOfMessagesVisible and NumberOfMessagesSent.',
      },
      {
        part: 'Job queues',
        service:
          'Amazon SQS standard queues: resize (3-minute visibility), fan-out (6-minute visibility) and purge (6-minute visibility), each with 4 days of retention and a redrive after 20 receives to a dead-letter queue kept 14 days',
        why: 'Each kind of work retries on its own, and a fan-out backlog cannot delay takedowns. Visibility is 6 times each function’s timeout.',
        watch:
          'ApproximateAgeOfOldestMessage and ApproximateNumberOfMessagesVisible per queue; ApproximateNumberOfMessagesVisible on each dead-letter queue.',
      },
      {
        part: 'Resizers',
        service:
          'AWS Lambda, 2,048 MB, 30-second timeout, SQS event source mapping with batch size 1 and maximum concurrency 1,000, reserved concurrency 1,000',
        why: 'Scales with the queue, one photo per invocation, so a crash costs one photo. The function is not in a VPC, so a lost zone does not touch it. The hash list is loaded from S3 every 10 minutes.',
        watch:
          'Errors, Duration, ConcurrentExecutions and Throttles. Custom: PoisonImages, ClassifierErrors and PublishedOnTime.',
      },
      {
        part: 'Fan-out and purge workers',
        service:
          'AWS Lambda: the fan-out worker at 1,024 MB, 60-second timeout, maximum and reserved concurrency 100; the purge worker at a 60-second timeout and maximum and reserved concurrency 50; both batch size 1',
        why: 'The fan-out worker also runs backfills and cleanups, all of them feed table work. The cap of 100 at 1,000 writes a second each keeps any burst at the feed table’s warm level of 100,000.',
        watch:
          'Errors, Duration and ConcurrentExecutions. Custom: FanoutJobsDone and FanoutJobsLate.',
      },
      {
        part: 'Security',
        service:
          'IAM roles per service and function, AWS KMS for the originals, Block Public Access on both buckets, AWS WAF on both load balancers, AWS CloudTrail',
        why: 'Only the App API’s role signs upload forms, and only for the originals bucket; only resizers write variants; only CloudFront reads them; only the purge worker deletes and invalidates.',
        watch:
          'WAF BlockedRequests per rule, and CloudTrail events for role and bucket policy changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is measured by a component and backed by a signal it does not publish itself: the queues’ ages, the streams’ iterator age and the load balancers.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'S3 supports at least 3,500 PUT/COPY/POST/DELETE or 11,000 GET/HEAD requests a second per partitioned prefix and scales a prefix gradually, answering 503 Slow Down meanwhile; a slash means nothing to it, so keys spread by the random photo id after each size prefix.',
      'A presigned request signed with temporary credentials expires when they do, whatever its own expiry; ECS task role credentials typically rotate every 1 to 6 hours. A POST policy’s content-length-range refuses a file outside its range; a presigned PUT can at most pin one exact length.',
      'S3 Standard-IA and Glacier Instant Retrieval bill objects under 128 KB as 128 KB and have minimum storage durations of 30 and 90 days. Lifecycle rules do not transition objects under 128 KB by default, and each transition is billed as a request.',
      'CloudFront defaults are 150 Gbps and 250,000 requests a second per distribution, both adjustable. Invalidations take up to 150 paths or tags a second and one wildcard a second; the first 1,000 paths a month are free, and a tag or a wildcard counts as one path. A repeated CreateInvalidation with the same CallerReference and paths returns the first one.',
      'CloudFront caches an object for the lesser of its max-age or s-maxage and the cache policy’s maximum TTL, and browsers follow max-age. A tag invalidation needs CacheTagConfig on the distribution; a cached object keeps at most 50 tags.',
      'CloudFront publishes its metrics in us-east-1; CacheHitRate and OriginLatency need additional metrics turned on.',
      'A DynamoDB partition serves 3,000 read units and 1,000 write units a second; a transactional write costs double; a new on-demand table starts at 4,000 writes and 12,000 reads a second, so tables are warmed ahead of the peak: posts reads to 300,000 and writes to 10,000, feed writes to 100,000, users reads to 150,000, the follow tables’ writes to 10,000, and the feed table’s, following’s and the by-author index’s reads to 30,000. The default on-demand quota is 40,000 read and 40,000 write units a second per table and per index, adjustable.',
      'DynamoDB TTL deletes expired items within a few days without using write capacity, and an expired item can still be read and updated until then, which is why publish and complete check expiresAt > now. TTL deletes appear in the stream with userIdentity type Service and principal dynamodb.amazonaws.com.',
      'DynamoDB Streams keep records 24 hours, each once and in order per item. A Streams event source mapping retries a failed batch until the records expire by default, and its on-failure destination receives only metadata, which is why the relay parks records itself.',
      'An SQS event source mapping starts with 5 concurrent invocations, adds up to 300 a minute and reaches at most 1,250 by default; maximum concurrency is between 2 and 1,000 and should not exceed reserved concurrency. The account’s default of 1,000 concurrent executions is raised to 2,000.',
      'An SQS message is at most 1 MiB; jobs are under 1 KB. ApproximateAgeOfOldestMessage leaves out a message received three or more times without deletion, so backlog alarms go blind to retrying jobs, which the late counts cover; dead-letter queues are watched by visible messages.',
      'SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again; the dead-letter and parked queues sit idle, so their alarms can lag by that much.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates; HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero; RequestCount counts only requests for which a target was chosen. That is why each API has its own load balancer and its error ratio adds the ELB count to both sides.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'A CloudWatch alarm reads more data points than its evaluation periods, so with missing data treated as breaching it fires only after the good points leave the evaluation range: a few minutes for the 1-minute alarms, about 20 minutes for the 2-of-3 alarms on 5-minute windows; alarms on AWS/DynamoDB metrics ignore missing data by default and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0).',
    ],
  },
  slos: [
    {
      objective: 'Feed pages',
      target: '99.9% answered within 300 ms and without a 5xx, over 28 days',
      measure:
        'On the Feed API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, and TargetResponseTime for latency. With every task down the load balancer answers 503 itself and the ratio reads 100%. The ratio is missing only when RequestCount is missing and the load balancer answered no 5xx either, and a missing minute counts as failed, so it is never silent.',
    },
    {
      objective: 'Posting API',
      target: '99.9% answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'The same ratio and TargetResponseTime on the App API’s own load balancer, with the same treatment of absent counts and missing minutes. Client errors such as a 409 for a missing upload are 4xx and left out.',
    },
    {
      objective: 'Publish',
      target: '99% of completed posts published within 30 seconds of complete, over 28 days',
      measure:
        'Three counts with no dimensions: PostsCompleted from the API when its complete write succeeds, PublishedOnTime from the resizer when its publish write succeeds with publishedAt − completedAt ≤ 30 s, and PostsRejected when a resizer fails a post for a file the decoder, the hash list or the classifier refused. PublishedOnTime and PostsRejected are read as FILL(metric, 0), so the ratio is missing only when PostsCompleted is, and a missing ratio counts as late. Late = Completed − OnTime − Rejected, so a post that publishes late, fails as poison or never publishes counts against it, and so do the rare post its author deletes while it is processing and the one failed because its original was replaced after complete. Each count comes from one conditional write that succeeds once, so retries do not count twice.',
    },
    {
      objective: 'Fan-out',
      target: '99% of fan-out jobs finished within 60 seconds of publish, over 28 days',
      measure:
        'Published by the fan-out worker as FanoutJobsDone and FanoutJobsLate, late meaning finished more than 60 s after the post’s publishedAt. A job that waits in the queue or the dead-letter queue is counted late when it finally finishes, and the queue’s own age covers jobs not yet finished; a duplicated job is counted twice, a small and symmetric error. Pull followers are outside it; their bound is the 30-second cache.',
    },
    {
      objective: 'Images',
      target: '99.9% of image requests answered without a 5xx, over 28 days',
      measure:
        'CloudFront 5xxErrorRate on the images distribution, which includes errors from the bucket and the shield. A 403 or 404 for a deleted image is a 4xx and left out. A minute with no data counts as failed.',
    },
  ],
  alarms: [
    {
      name: 'Feed errors',
      metric:
        'On the Feed API load balancer, over 5-minute windows: the error ratio of its objective above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 250 ms in one window; or HealthyHostCount Minimum below 1 for 2 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Pages fail or are slow: tasks down, or DynamoDB slow or throttling. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% allowed, and 250 ms is tighter than 300. The quietest hours still bring about 2 million pages in 5 minutes, so a single 5xx cannot page. With every task down the ratio reads 100% and pages within a few minutes. It returns to OK once the windows it reads are back under both thresholds.',
    },
    {
      name: 'Posting errors',
      metric:
        'On the App API load balancer: the same ratio above 0.04% in 2 of the last 3 5-minute windows, or above 0.04% over 6 hours, missing ratio breaching; or p99.95 TargetResponseTime above 400 ms in one window; or HealthyHostCount Minimum below 1 for 2 consecutive minutes, missing breaching',
      meaning:
        'Creates, completes or follows fail. The quietest hours bring about 100,000 requests in 5 minutes, so one 5xx is 0.001%. 400 ms is tighter than the 500 ms target. It returns to OK once the windows are back under both thresholds.',
    },
    {
      name: 'Publish late',
      metric:
        'Custom: (PostsCompleted − FILL(PublishedOnTime, 0) − FILL(PostsRejected, 0)) / PostsCompleted above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Posts are not becoming visible in time: resizers dead or throttled, the relay behind, a dependency failing or a decoder bug. The counts come from the API and the resizers, so dead resizers make the ratio rise rather than go silent; at least 40 posts a second complete even at night, so missing data means the API stopped, which Posting errors also catches. The slow clause keeps every 6-hour period at or under 0.5%, half the budget. It returns to OK once both clauses are under their thresholds.',
    },
    {
      name: 'Resize backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the resize queue above 60 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Jobs wait unreceived: resizers not running or capped at 1,000. The queue publishes it, so it works with every resizer dead. The resizers poll the queue all the time, so it keeps reporting, an empty queue as 0; missing data is rare and treated as not breaching. Jobs past their third receive leave the metric, which Publish late covers. It returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Fan-out late',
      metric:
        'Custom: FanoutJobsLate / FanoutJobsDone above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; or SQS ApproximateAgeOfOldestMessage on the fan-out queue above 30 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Followers get new posts late: workers failing, the feed table throttling or a burst above 100 workers. The queue age clause works when every worker is dead and publishes nothing, and 30 s is half the 60 s target. It returns to OK once all clauses are under their thresholds.',
    },
    {
      name: 'Purge stalled',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the purge queue above 300 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Purges wait unreceived: the purge worker is not being invoked, so files of deleted posts stay in the buckets and takedowns are not invalidated, and after the 4 days of retention the jobs would be lost. The queue publishes the age itself, so this works with the worker dead; the worker polls the queue all the time, so it keeps reporting and an empty queue reads 0. A mass takedown waits on the invalidation quota, about 2 minutes for 20,000 tags, so 5 minutes is past normal. It returns to OK a few minutes after the age is under 300 s.',
    },
    {
      name: 'Relay behind',
      metric:
        'Lambda IteratorAge Maximum for each of the two relay functions, one per stream, above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Changes wait in a stream: the relay fails batches or cannot keep up. Both tables change hundreds of times a second, so silence means the relay is not invoked. It pages about a day before records could leave the stream and returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on each dead-letter queue and on the parked-records queue, Maximum over 5 minutes, one alarm each; and a page when the parked queue’s NumberOfMessagesSent passes 5 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'A job gave up after 20 receives, or a stream record was parked. A resize job must be redriven within the post’s one-day deadline, so that alarm pages; the others are tickets. More than 5 parked records in 5 minutes means a bug rather than one bad record. These queues sit idle, so the alarms can lag by up to 15 minutes. Each returns to OK once its queue is emptied by the redrive or the replay.',
    },
    {
      name: 'Tables throttled',
      metric:
        'DynamoDB ReadKeyRangeThroughputThrottleEvents, WriteKeyRangeThroughputThrottleEvents, ReadThrottleEvents and WriteThrottleEvents on the posts, feed, following, followers, counts and users tables and on the byAuthor index (GlobalSecondaryIndexName dimension), each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'A table is past its warm level or its quota, or one key is hot: a post the task cache is not absorbing, or an account gaining followers faster than its followers or count partition takes. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Images failing',
      metric:
        'CloudFront 5xxErrorRate on the images distribution above 0.05% in 2 of the last 3 5-minute windows, or its Average above 0.04% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Images fail at the edge: the bucket throttling, Origin Access Control misconfigured, or the shield in trouble. The 6-hour Average weights each minute alike, close to the share of requests while traffic changes slowly; it keeps a 6-hour period under half the 0.1% budget. It returns to OK once both clauses are under their thresholds.',
    },
  ],
  evolution: {
    mvp: 'One App API, presigned POST and complete, the posts table with its stream and a relay, resizers that empty a waiting set and publish, two follow tables with counts in the transaction, fan-out on write to every follower, the feed table with a cursor, and a CDN with a shield. Present from day one because they are hard to add once data exists: random user ids, post ids derived from the client’s id, variant keys by size prefix and photo id, the cache tag in each variant’s metadata (adding it later means rewriting every file), and the mode on every edge, all push at first. Left out at first: pull mode and the read-time merge, the task caches, the classifier hook, lifecycle rules, tag invalidations and count slots.',
    atScale: [
      'At 10x, resizers would need 7,800 concurrent invocations, past the 1,000 that maximum concurrency allows on one mapping: switch the mapping to provisioned mode, which scales much further, or split the queue by photo id.',
      'At 10x, post reads reach about 2.3 million read units a second: a shared cache in front of the posts table, filled with versioned writes so that a delete’s tombstone wins over a racing fill, becomes cheaper than the reads.',
      'At 10x, fan-out writes 15 billion entries a day: skip followers who have not been active for 30 days and rebuild their feed by a merge when they return, and lower the push threshold.',
      'At 100x, feeds and posts are replicated to a second Region with images served from both, and the follow graph becomes the hardest part to keep consistent across them.',
    ],
    firstBottleneck:
      'The resizers’ queue mapping: 780 of its 1,000 at peak today, so a 30% rise in photos or a slower decoder reaches it. Next is the posts table’s read load, the largest DynamoDB bill.',
    avoided: [
      'An in-memory feed cache. Its failover can lose acknowledged adds; worth it only if feeds were rebuilt on every read anyway.',
      'A shared post cache. The task cache already handles hot posts; worth it at 10 times the reads.',
      'On-demand resizing at the edge. Three eager sizes serve every app; worth it if clients need arbitrary sizes.',
      'Invalidating every delete. About 3 million billed paths a month for images only their viewers can reach; worth it if a policy demands faster removal.',
      'S3 event notifications as the processing trigger. The complete call and the stream start work from the post’s own state.',
      'An outbox table and a relay that polls it. The tables’ streams carry every change.',
      'Multipart uploads. Photos are at most 20 MB; worth it with video.',
      'A graph database. The product needs one hop.',
    ],
  },
};
