import type { Design } from '../types';

export const fitnessTracking: Design = {
  slug: 'fitness-tracking',
  title: 'Fitness activity tracking',
  summary:
    'Record runs and rides on a phone with no signal and upload each one under an id the phone made, so a retry never creates a second activity and the phone deletes its copy only after the server confirms a stored, checksummed file. Let the activity table’s stream drive processing, match tracks against 20 million segments through a cell index and a precise gate and path check, keep one best effort per athlete per segment by recomputing it from the efforts under a conditional write, and fan activities out to the lists of followers who read their feed.',
  difficulty: 'Medium',
  minutes: 14,
  requirements: {
    functional: [
      'Record a run or a ride on the phone with or without signal: GPS about once a second, with distance, pace and time computed on the device.',
      'Save and upload an activity, also hours or days later for one recorded offline. A retry never creates a second activity, and a large file resumes from the parts already stored.',
      'View an activity: stats, splits, a map with the athlete’s privacy zones cut out for everyone else, and its segment efforts, each with the athlete’s rank on that segment’s leaderboard.',
      'An athlete’s profile: their activities, newest first, 20 a page.',
      'Segment leaderboards: the best time of each athlete on a stretch of road or trail, fastest first, overall and among the athletes I follow, with my own rank.',
      'A feed of the activities of the athletes I follow, newest first.',
      'Edit an activity (visibility, crop of the start or the end, delete) or change privacy zones, and see efforts, leaderboards and feeds corrected. Only activities visible to everyone count on leaderboards.',
      'An effort that fails the plausibility checks, or any effort of an activity flagged by moderation, stays off the leaderboards.',
    ],
    nonFunctional: [
      '100 million athletes, 20 million of them active on a given day. 10 million activities a day, about 116 a second, and about 700 a second at the weekend morning peak, six times the average.',
      'Durability: an activity stays on the phone until the server confirms it, and the server confirms only after the raw file is stored and checked against the SHA-256 the phone computed, of the whole file or, for a larger file, of each part. A confirmed activity is not lost, and a retry under the same id never duplicates it.',
      'Freshness, over 28 days: 99% of stats ready within 30 seconds of the upload or edit, 99% of activities in followers’ feed lists within 2 minutes, and 99% of new efforts and of removals (delete, visibility, privacy zone, flag) applied to the bests, the leaderboards’ source of truth, within 5 minutes; the sorted sets follow within about a second.',
      'A deleted or hidden activity is gone from its own page at the next request, and feed pages drop it when they read its row, before any derived data is corrected.',
      'API: 99.9% of requests answered within 300 ms and without a 5xx, over 28 days. The file bytes go straight to object storage and are not in it.',
      'About 10,500 reads a second at peak: feed pages, activity pages and leaderboards. Activities are kept until their athlete deletes them, with storage sized here for the first five years, and history can be matched again when the matcher improves.',
      'Losing one of three Availability Zones keeps uploads, processing and reads inside their objectives.',
    ],
    outOfScope: [
      'Live tracking for spectators during an activity.',
      'Comments, likes, clubs, challenges and payments.',
      'The follow and unfollow calls, athlete search and suggestions: a follow is one item put or deleted in the follows table, which this design reads.',
      'Creating segments, and matching a new segment against history: a new segment counts activities matched after it is created.',
      'Watches and sensors that sync on their own: they sync through the phone app, which uploads like any other activity.',
      'Map tiles and routing: the app draws the stored path on a map provider’s tiles.',
      'Training analytics such as fitness scores and heart-rate zones.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Athlete',
      description:
        'athleteId, name, privacy zones (up to 5 circles of 200 m to 1.6 km), zonesSeq (plus 1 on every change of the zones), zonesChangedAt, zonesAppliedSeq (the zonesSeq the zone job last finished; zonesSeq and zonesAppliedSeq start at 0) and follower count.',
    },
    {
      name: 'Activity',
      description:
        'Keyed by athleteId and activityId, the random id the phone generated, so the id is unique per athlete by construction. type, startTime, size and SHA-256 of the file (and of each 5 MiB part for a larger file), uploadId of a multipart upload, state (uploading or received, and expired for the moment the cleanup of an abandoned upload takes), deleted, visibility (everyone, followers or only me), flagged, crop, zones (a copy of the athlete’s zones with their zonesSeq), editSeq (plus 1 on every edit), changedAt (when the last upload or edit committed), processedSeq with processedAt, matchToken (plus 1 when a match run claims the activity), matcherVersion (the newest matcher that has claimed it), matchedSeq and matchedVersion (written together when a run finishes), stats, splits, bounding box, a path of about 300 points and effortKeys, the keys of its efforts. About 3 KB once processed for a typical activity; a long ride with hundreds of effortKeys is larger. A local secondary index on athleteId and startTime, keys only, lists an athlete’s latest activities for profile pages and feed rebuilds.',
    },
    {
      name: 'Track',
      description:
        'The raw file as the phone recorded it, compressed, about 60 KB on average, at raw/{athleteId}/{activityId} in object storage. Never changed; deleted with the activity.',
    },
    {
      name: 'Segment',
      description:
        'segmentId, sport, a path of about 100 points, a start gate and an end gate (circles of 25 m around its first and last points), its length and bounding box.',
    },
    {
      name: 'Segment cell entry',
      description:
        'cellId (a cell about 1 km across), segmentId, the two gates and the bounding box. One for every cell the segment’s start gate touches, about 1.1 per segment.',
    },
    {
      name: 'Segment effort',
      description:
        'Keyed by segmentId#athleteId and effortId, a hash of athlete, activity, segment and which pass of the segment it is (the first, a second lap...). activityId, start time, elapsed seconds, ranked (and why not), and removedAt while it waits to be deleted. About 200 bytes.',
    },
    {
      name: 'Best',
      description:
        'Keyed by segmentId and athleteId: the effortId, elapsed time and start of the athlete’s fastest ranked effort on the segment, or none, seq (plus 1 on every change) and updatedAt. The source of truth of a leaderboard, about 100 bytes.',
    },
    {
      name: 'Follow and feed list',
      description:
        'A follow is keyed by followeeId and followerId, with an index by follower. A feed list holds a reader’s 100 newest activity keys, scored by start time, in memory, and expires 30 days after the reader last opened the feed.',
    },
    {
      name: 'Jobs',
      description:
        'Queue messages that carry only keys: process {athleteId, activityId}, zone {athleteId, zonesSeq, and the next page’s start key when it continues one}, match {athleteId, activityId} and fan-out {athleteId, activityId}. Every worker reads the current row and works from it.',
    },
  ],
  api: [
    {
      method: 'PUT',
      path: '/activities/{activityId}',
      description:
        'Body: type, startTime, size, sha256, and a sha256 per 5 MiB part when the file is larger than 5 MiB. One transaction puts the activity in state uploading, only if it does not exist under this athlete, with a copy of the athlete’s zones checked against their zonesSeq. Answers 201 with a presigned upload URL valid for an hour, or one per part. A retry with the same sha256 gets 200 with the activity’s state and, while it is still uploading, fresh URLs for whatever is not stored yet; a different sha256 is a 409. If the multipart upload was already aborted by the 7-day lifecycle rule while the row waits for its TTL, the retry starts a new upload, replacing the uploadId it found under a condition on it, and moves expiresAt 7 days ahead. A row in state expired, which the cleanup of an abandoned upload holds for a moment, gets a 503 here and on complete, and the phone repeats the call. Files over 50 MB get a 413.',
    },
    {
      method: 'PUT',
      path: '{presigned storage URL}',
      description:
        'The phone sends the bytes straight to object storage with the SHA-256 in a checksum header, which storage checks before it stores them. A part that failed is sent again on its own.',
    },
    {
      method: 'POST',
      path: '/activities/{activityId}/complete',
      description:
        'The API checks the stored object’s size and checksum, or completes the multipart upload once every part’s checksum matches, then moves the activity from uploading to received with a conditional write. 200 means confirmed, and only then does the phone delete its copy. A repeat answers 200 again.',
    },
    {
      method: 'GET',
      path: '/activities/{athleteId}/{activityId}',
      description:
        'A strongly consistent read; 404 when deleted or not visible to the reader. Stats, splits, the path with the athlete’s zones cut out unless the reader is the owner, and the efforts, read by the keys on the row, each with the rank of the athlete’s best on that segment, which is not the rank of this effort unless it is the best.',
    },
    {
      method: 'PATCH',
      path: '/activities/{activityId}',
      description:
        'Body: visibility or crop, with If-Match set to the editSeq read. One conditional write changes it and adds 1 to editSeq; a stale editSeq is a 412. Moderation sets flagged the same way, through an internal call that names the athlete, PATCH /internal/activities/{athleteId}/{activityId}, since a moderator’s session is not the owner’s.',
    },
    {
      method: 'DELETE',
      path: '/activities/{activityId}',
      description:
        'Sets deleted and adds 1 to editSeq with a conditional write. For an activity still uploading the API first deletes raw/{athleteId}/{activityId} and aborts its multipart upload, and only then removes the row, under a condition on state = uploading. A crash in between leaves the row, so a repeat of the call or the row’s TTL cleanup finishes the job, and a complete that won the race fails that condition and turns the delete into the normal path. The app drops its copy when the athlete deletes, so no later retry of the creating PUT brings the activity back. A repeat answers 204.',
    },
    {
      method: 'PUT',
      path: '/athletes/me/privacy-zones',
      description: 'Replaces the zones and adds 1 to zonesSeq, conditional on the zonesSeq read.',
    },
    {
      method: 'GET',
      path: '/feed?cursor=',
      description: 'The reader’s feed, 20 cards a page, newest first.',
    },
    {
      method: 'GET',
      path: '/athletes/{athleteId}/activities?cursor=',
      description:
        'A profile page: the athlete’s 20 latest activities visible to the reader, from the local index by start time and one batch read of the rows.',
    },
    {
      method: 'GET',
      path: '/segments/{id}/leaderboard?scope=all|friends&cursor=',
      description:
        'The best time per athlete, fastest first, ties to the earlier effort, with the reader’s own rank.',
    },
  ],
  dataFlow: [
    'The phone records points into a local database and computes live stats without the server.',
    'On save it creates the activity under an id it generated, uploads the file straight to storage with a checksum, and calls complete; it deletes its copy only after the 200.',
    'The activity table’s stream drives every later step: a dispatcher turns each committed change into jobs on queues, so there is no second write to lose.',
    'A processor cleans the track, computes stats and a simplified path, and writes them only if editSeq is still the one it read.',
    'A matcher finds candidate segments through a cell index, checks gates, direction and path, writes the efforts and recomputes each athlete’s best; the best table’s stream updates the leaderboards’ sorted sets.',
    'A fan-out worker adds the activity to the lists of followers who opened their feed in the last 30 days. Feed pages read the activity rows and drop anything deleted or hidden.',
  ],
  highLevel: {
    label: 'Record a run offline, upload it once, then match it, rank it and share it',
    intro:
      'Follow one run from a phone with no signal to an upload the server confirms, through processing and segment matching, onto a leaderboard and into a friend’s feed, and then out again when it is deleted. The design grows a piece at a time: a weekend peak overloads an API that does everything in the request until the table’s stream and queues take the work, then come the cell index, the precise match, one best per athlete, the fan-out and the reads. The numbers above the diagram are for the weekend morning peak: API requests a second, the API’s p95 and the share of requests that fail, with each stage’s own figures beside them. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Jobs, workers and the segment index', bottom: 'Stored data' },
    nodes: [
      { id: 'phone', title: 'Phone app', detail: 'Records offline', column: 0, row: 'middle' },
      {
        id: 'friend',
        title: 'Friend',
        detail: 'Feed, boards',
        column: 0,
        row: 'top',
        appearsAt: 9,
      },
      {
        id: 'tracks',
        title: 'Track storage',
        detail: 'Raw files, S3',
        column: 0,
        row: 'bottom',
        appearsAt: 1,
      },
      {
        id: 'api',
        title: 'Activity API',
        detail: 'Idempotent by id',
        column: 1,
        row: 'middle',
        appearsAt: 1,
      },
      {
        id: 'feeds',
        title: 'Feed lists',
        detail: '100 newest, cache',
        column: 4,
        row: 'middle',
        appearsAt: 8,
      },
      {
        id: 'activities',
        title: 'Activity table',
        detail: 'Rows and stream',
        column: 2,
        row: 'bottom',
        appearsAt: 1,
      },
      {
        id: 'boards',
        title: 'Leaderboards',
        detail: 'Sorted set each',
        column: 4,
        row: 'bottom',
        appearsAt: 7,
      },
      {
        id: 'queues',
        title: 'Job queues',
        detail: 'Process, match',
        column: 2,
        row: 'top',
        appearsAt: 3,
      },
      {
        id: 'processor',
        title: 'Processor',
        detail: 'Clean, summarize',
        column: 1,
        row: 'top',
        appearsAt: 3,
      },
      {
        id: 'efforts',
        title: 'Efforts, bests',
        detail: 'Source of truth',
        column: 5,
        row: 'bottom',
        appearsAt: 6,
      },
      {
        id: 'cells',
        title: 'Segment index',
        detail: 'Cell to segments',
        column: 5,
        row: 'top',
        appearsAt: 5,
      },
      {
        id: 'matcher',
        title: 'Segment matcher',
        detail: 'Gates and path',
        column: 4,
        row: 'top',
        appearsAt: 5,
      },
    ],
    edges: [
      ['phone', 'api', 'PUT'],
      ['phone', 'tracks', 'raw'],
      ['api', 'tracks', 'check'],
      ['api', 'activities', 'row'],
      ['activities', 'queues', 'stream'],
      ['queues', 'processor'],
      ['processor', 'activities'],
      ['tracks', 'processor'],
      ['queues', 'matcher', 'match'],
      ['tracks', 'matcher', 'raw'],
      ['matcher', 'cells'],
      ['matcher', 'efforts'],
      ['efforts', 'boards'],
      ['activities', 'feeds'],
      ['friend', 'api'],
      ['api', 'feeds', 'feed'],
      ['api', 'boards'],
    ],
    edgeStages: [{ edge: ['tracks', 'processor'], stages: [4, 5, 6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Record on the phone',
        narration:
          'The app samples GPS about once a second and writes each point to a local database on the phone: a 50-minute run is about 3,000 points. Distance, pace and elapsed time are computed on the device, so the athlete sees live numbers in a forest with no signal, and a crash or a reboot of the phone loses nothing already written.',
        tradeoff:
          'Streaming points to the server while recording would put the backend on the path of every run and lose data whenever the signal drops. Recording locally keeps the server off the hot path; the cost is that nothing is visible to anyone else until the athlete saves, which suits a product with no live spectators.',
        nodes: ['phone'],
        travel: [],
        short: 'Record',
        metrics: {
          users: '20M',
          custom: [
            { label: 'Points', value: '~1 a second' },
            { label: 'Server calls', value: '0' },
          ],
        },
      },
      {
        title: 'Upload once, under the phone’s id',
        narration:
          'When the athlete saves, the phone gives the activity a random id and keeps it with the file. A PUT to that id creates the activity in state uploading, keyed by athlete and id, only if it does not exist, and answers with a presigned URL. The phone sends the 60 KB file straight to track storage with its SHA-256, which storage checks before it stores it, then calls complete: the API checks the object’s size and checksum and moves the activity to received with a conditional write. Only that 200 lets the phone delete its copy, and a retry of any step finds the same activity and the same object.',
        tradeoff:
          'A server-generated id turns every lost response into a possible second run. The phone’s id, scoped to its athlete, makes every step repeatable; the cost is one more call per upload, and a file nobody completes stays in storage until its row expires. Sending the bytes straight to storage keeps 600 GB a day off the API; files over 5 MiB, about 0.5%, go in parts of 5 MiB, so a dropped connection resends one part and not the file.',
        nodes: ['phone', 'api', 'tracks', 'activities'],
        travel: [
          ['phone', 'api', 'PUT'],
          ['phone', 'tracks', 'raw'],
          ['api', 'tracks', 'check'],
          ['api', 'activities', 'row'],
        ],
        short: 'Upload',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Uploads at peak', value: '700/s' },
            { label: 'Upload calls', value: '1,500/s' },
          ],
        },
        load: { api: 67, tracks: 20 },
      },
      {
        title: 'A weekend morning peak',
        narration:
          'In this first version the complete call also cleans the track, matches segments and writes followers’ feeds before it answers, about 2 seconds of work. On a sunny Sunday morning 700 activities a second finish, so the API holds about 1,400 requests in that work at once, its tasks run out of workers, and complete calls time out. Phones retry, adding load to a fleet that is already full, and activities whose files are already stored wait unconfirmed on the phones.',
        tradeoff:
          'Sizing the API for the peak hour would leave most of it idle the rest of the week, and retries still pile on while new tasks start. Confirming an activity only needs the file stored and the row written; everything after that can wait seconds, which calls for separating accepting an activity from processing it.',
        nodes: ['phone', 'api', 'tracks', 'activities'],
        travel: [
          ['phone', 'api', 'PUT'],
          ['api', 'tracks', 'check'],
          ['api', 'activities', 'row'],
        ],
        short: 'Weekend peak',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '9 s',
          errorRate: '7%',
          alerts: ['p95Latency', 'errorRate'],
          custom: [{ label: 'Requests in work', value: '1,400', alert: true }],
        },
        load: { api: 100, tracks: 20 },
        traffic: [{ edge: ['phone', 'api'], kind: 'failed' }],
      },
      {
        title: 'Accept now, process later',
        narration:
          'Now complete only checks and confirms. The activity table keeps a stream of every committed change for 24 hours, and a dispatcher function reads it: a change that moves an activity to received, or adds 1 to the editSeq of a received one, becomes a process job on a queue. A processor function takes one job at a time, reads the row, does the work and writes its result with processedSeq, only if editSeq is still the one it read. There is no second write to lose: the commit itself is the event, and a record or a job delivered twice finds processedSeq already there and changes nothing.',
        tradeoff:
          'Sending the job from the API after the commit would be a second write that a crash can lose. The stream costs a function to run and a moment of delay, and delivers every committed change at least once, in order per activity. The queue absorbs the peak: the processor may run 300 at once and needs about 105, so stats are ready in seconds, and the app shows its own numbers meanwhile.',
        nodes: ['api', 'activities', 'queues', 'processor'],
        travel: [
          ['activities', 'queues', 'stream'],
          ['queues', 'processor'],
          ['processor', 'activities'],
        ],
        short: 'Work queue',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Processors at peak', value: '105 of 300' }],
        },
        load: { api: 67, processor: 35 },
      },
      {
        title: 'Clean the track and summarize it',
        narration:
          'The processor reads the raw file from track storage, applies the crop, drops points whose reported accuracy is worse than 50 m and points that imply an impossible speed for the sport, and smooths the rest before it measures distance, moving time (stretches below 0.5 m/s do not count) and elevation. It simplifies the path to about 300 points for the map and saves stats, splits, bounding box and path on the activity row, about 3 KB. The raw file is never changed.',
        tradeoff:
          'Storing every point in the table would bloat rows that every feed page reads twenty at a time. Raw points stay in cheap object storage and only a summary goes in the table, and the raw file is what a later version of the matcher starts from. Smoothing costs a little accuracy on sharp corners and removes the few percent of distance that GPS jitter adds while standing still.',
        nodes: ['tracks', 'processor', 'activities'],
        travel: [
          ['tracks', 'processor'],
          ['processor', 'activities'],
        ],
        short: 'Clean + stats',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Path kept', value: '~300 points' },
            { label: 'Row', value: '~3 KB' },
          ],
        },
        load: { processor: 35, activities: 61 },
      },
      {
        title: 'Find candidate segments by cell',
        narration:
          'Each processed activity also becomes a match job. The segment matcher, a container service, reads the raw file from track storage, cleans it the same way and lists the cells about 1 km across that its points fall in, about 20 for a run. A segment cell table maps each cell to the segments whose start gate, a 25 m circle around the first point, touches it, with both gates and the bounding box. A candidate is kept only if the track passes through its start gate and later through its end gate, and its box fits the track’s box. Each task caches cells for 10 minutes, so the busy parks of a weekend morning come from memory.',
        tradeoff:
          'Comparing a track with 20 million segments is impossible, and one bounding box around a long ride overlaps far too many. Cells turn the search into about 20 key lookups and a short list; the cost is listing a segment in every cell its gate touches. The cache means a segment created in the last 10 minutes can be missing from matching for that long.',
        nodes: ['queues', 'matcher', 'cells', 'tracks'],
        travel: [
          ['queues', 'matcher', 'match'],
          ['tracks', 'matcher', 'raw'],
          ['matcher', 'cells'],
        ],
        short: 'Find segments',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Cell cache hits', value: '80%' },
            { label: 'Cell queries', value: '2,800/s' },
          ],
        },
        load: { matcher: 60, cells: 14 },
      },
      {
        title: 'Match precisely, record efforts',
        narration:
          'For each candidate the matcher fetches the segment’s path and checks direction and shape: entering the start gate heading the segment’s way, leaving through the end gate later, and passing within 30 m of at least 95% of the path’s points, so a shortcut fails. The time between the two gate crossings, interpolated between points, is the effort. Its id is a hash of athlete, activity, segment and which pass it is, and one transaction writes the activity’s efforts and adds their keys to the activity row, only if editSeq and the row’s match token are still the ones the matcher read; it moves the token on, so no other run can write in between.',
        tradeoff:
          'Checking start and end points alone is cheap and credits someone who cut across a park. The path check costs a geometry fetch and a few milliseconds per candidate, affordable because about 10 survive the gates. Deterministic ids make a repeated job write the same items, and the conditions on editSeq and the token keep a job that read an older version of the activity from writing over a newer one.',
        nodes: ['matcher', 'efforts'],
        travel: [['matcher', 'efforts']],
        short: 'Match',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Efforts at peak', value: '5,600/s' },
            { label: 'Effort write units', value: '11,200/s' },
          ],
        },
        load: { matcher: 60, efforts: 56 },
      },
      {
        title: 'One best per athlete',
        narration:
          'For every segment the activity touched, the matcher recomputes the athlete’s best: it reads the best row and its seq, queries that athlete’s efforts on the segment with a strongly consistent read, takes the fastest ranked one, ties to the earlier start, and writes it only if seq is still the one read. Two activities of the same athlete finishing at once cannot overwrite each other: the second write fails and recomputes. The best table’s stream feeds an applier that sets the athlete’s score in the segment’s sorted set with a script that applies a seq only if it is newer than the one stored.',
        tradeoff:
          'Lowering the score in the sorted set straight from each effort is faster but cannot undo: when the best effort is deleted, only the efforts table knows the next best. Recomputing from the efforts costs a read of the best and a query of the athlete’s efforts on the segment, a query that grows with the efforts the pair has collected, and makes adds, deletes and repeats the same operation. The sorted sets live in a durable in-memory store that acknowledges a write only once it is in a log across zones, so ranks come in milliseconds and a failover loses nothing acknowledged.',
        nodes: ['matcher', 'efforts', 'boards'],
        travel: [
          ['matcher', 'efforts'],
          ['efforts', 'boards'],
        ],
        short: 'Best per athlete',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Best changes', value: '2,240/s' },
            { label: 'Applier lag', value: '~1 s' },
          ],
        },
        load: { matcher: 60, efforts: 56 },
      },
      {
        title: 'Fan out to followers',
        narration:
          'The same processed change becomes a fan-out job. A fan-out function reads the activity, then the author’s followers, about 100 on average, and runs a small script per follower that adds the activity to the follower’s list only if the list exists, and trims it to the newest 100. A list exists only for a reader who opened the feed in the last 30 days, so an inactive follower costs one cheap command. An author with a million followers takes about 20 seconds, one page of 5,000 followers at a time.',
        tradeoff:
          'Merging the activities of everyone a reader follows at read time costs dozens to hundreds of queries per page. Writing on upload makes a page one list read; the cost is about 100 list commands per activity, 70,000 a second at peak, and a returning reader whose list expired gets it rebuilt once. A repeated job adds the same member and changes nothing.',
        nodes: ['activities', 'feeds'],
        travel: [['activities', 'feeds']],
        short: 'Fan-out',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'List commands', value: '70,000/s' },
            { label: 'Largest author', value: '~20 s' },
          ],
        },
        load: { feeds: 70 },
      },
      {
        title: 'Read the feed and a leaderboard',
        narration:
          'Ben opens the app. The API reads the newest 20 keys of his list, then those 20 activity rows in one batch read and their authors’ names in another, from the athlete table, and drops any that are deleted, only me, or followers-only from an athlete he no longer follows; each map has its athlete’s privacy zones cut out. A segment’s overall leaderboard is a range of its sorted set, and his rank is one more command. The friends board asks the same sorted set for the scores of the athletes he follows in one command and sorts the result.',
        tradeoff:
          'A sorted set per reader for friends boards would multiply memory by the follow count. Asking for the scores of a follow list costs work per view in proportion to it, small for the usual 150. Reading the row behind every feed card costs 20 reads a page, about 31,500 read units a second at peak, and is what makes a delete or a privacy change show before any list is cleaned.',
        nodes: ['friend', 'api', 'feeds', 'activities', 'boards'],
        travel: [
          ['friend', 'api'],
          ['api', 'feeds', 'feed'],
          ['api', 'activities', 'row'],
          ['api', 'boards'],
        ],
        short: 'Read',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '80 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Reads at peak', value: '10,500/s' }],
        },
        load: { api: 67, feeds: 70, activities: 61 },
      },
      {
        title: 'Delete or hide an activity',
        narration:
          'Ana deletes an old ride. One conditional write sets deleted and adds 1 to editSeq: her page answers 404 at once and feed pages drop the card when they read the row. The processor deletes the raw file and records the new editSeq. The matcher marks the ride’s efforts removed, recomputes her best on each of their segments, here a slower time from March, then deletes the marked efforts; the applier moves her score, and the fan-out removes the card from followers’ lists. A crop, a visibility change, a flag or a new privacy zone takes the same path.',
        tradeoff:
          'Deleting the efforts at once would let a crash between the delete and the recompute leave her old time on the board with nothing left to show it is stale. Marking them first keeps the work findable until the recompute is done, at the cost of three steps instead of one. The board is corrected within the 5 minutes of its objective, not with the click, which is acceptable because the page and the feed hide the activity at once.',
        nodes: [
          'api',
          'activities',
          'queues',
          'processor',
          'matcher',
          'efforts',
          'boards',
          'feeds',
        ],
        travel: [
          ['api', 'activities', 'row'],
          ['activities', 'queues', 'stream'],
          ['queues', 'processor'],
          ['queues', 'matcher', 'match'],
          ['matcher', 'efforts'],
          ['efforts', 'boards'],
          ['activities', 'feeds'],
        ],
        short: 'Delete',
        metrics: {
          users: '20M',
          requestsPerSecond: '12K',
          p95Latency: '120 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Edits and deletes', value: '~5/s' },
            { label: 'Off the boards', value: 'within 5 min' },
          ],
        },
        load: { processor: 35, matcher: 60, efforts: 56 },
      },
    ],
  },
  flows: [
    {
      id: 'upload',
      title: 'An activity recorded offline is uploaded, and a retry does not duplicate it',
      kind: 'sync',
      summary:
        'Ana records a 10 km run in a forest with no signal. At home the phone uploads it; the answer to the first complete call is lost, the retry finds the activity already received, and nothing is created twice.',
      runsOn:
        'Phone app → Application Load Balancer with AWS WAF → Activity API on ECS Fargate → Amazon DynamoDB → Amazon S3',
      participants: [
        { id: 'app', label: 'Phone app', service: 'iOS or Android' },
        { id: 'api', label: 'Activity API', service: 'ALB + ECS Fargate' },
        { id: 'acts', label: 'Activities', service: 'DynamoDB' },
        { id: 's3', label: 'Track storage', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'app',
          to: 'app',
          label: 'record 3,012 points locally; save as activity c81f',
          note: 'The id is a random UUID made when the athlete saves, stored with the file. Nothing leaves the phone while there is no signal; the upload starts when there is.',
        },
        {
          from: 'app',
          to: 'api',
          label: 'PUT /activities/c81f {run, 07:02, 61,440 bytes, sha256}',
          note: 'With the athlete’s session token, so the key is (a42, c81f): another athlete’s c81f is a different activity.',
        },
        {
          from: 'api',
          to: 'acts',
          label:
            'TransactWriteItems: Put (a42, c81f) uploading, editSeq 1, matchToken 0, zones at zonesSeq 3, expiresAt in 7 days IF not exists; ConditionCheck athlete a42 zonesSeq = 3',
          note: 'The zones are copied onto the activity so every later read can cut the map without reading the athlete. If the zones changed since the API read them, the check fails and the API reads them again. expiresAt lets the table remove an upload nobody completes, and the dispatcher then deletes its file.',
        },
        {
          from: 'api',
          to: 'app',
          label: '201 {uploading, PUT URL for raw/a42/c81f, valid 1 h, with the SHA-256}',
          note: 'The URL allows exactly this object with exactly this checksum for an hour. A repeat of the PUT gets 200 and a fresh URL.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 's3',
          label: 'PUT raw/a42/c81f, 61,440 bytes, x-amz-checksum-sha256',
          note: 'Storage computes the SHA-256 of what arrived and refuses the PUT with BadDigest if it differs, so a damaged upload is never stored. A file over 5 MiB goes in parts of 5 MiB, each with its own checksum, and a part that fails is sent again alone.',
        },
        {
          from: 's3',
          to: 'app',
          label: '200',
          note: 'The object is stored. The activity is not confirmed yet, so the phone keeps it.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /activities/c81f/complete',
          note: 'The confirming call, made only after storage answered 200.',
        },
        {
          from: 'api',
          to: 's3',
          label: 'HeadObject raw/a42/c81f, ChecksumMode ENABLED',
          note: 'Size 61,440 and the SHA-256 the phone declared, so the object is the file. For a multipart upload the API lists the parts instead, checks each part’s checksum against the declared ones and completes the upload; the hash of the whole file is not checked, since every part is.',
        },
        {
          from: 'api',
          to: 'acts',
          label:
            'UpdateItem (a42, c81f) SET state = received, changedAt = 08:41:07 REMOVE expiresAt IF state = uploading',
          note: 'The confirmation. This commit is in the table’s stream, which starts the processing.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {received}, lost on a weak connection',
          note: 'Confirmed on the server, but the phone does not know it, so it keeps its copy and calls again a few seconds later.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'POST /activities/c81f/complete, again',
          note: 'The same call. The API checks the object again and makes the same conditional write.',
        },
        {
          from: 'api',
          to: 'acts',
          label: 'UpdateItem … IF state = uploading fails; the returned item says received',
          note: 'With ReturnValuesOnConditionCheckFailure the failed condition returns the item, so the API answers from it without another read.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {received}',
          note: 'Now the phone deletes its copy. Had it repeated the first PUT instead, it would have got 200 with state received and no URL.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'process',
      title: 'The confirmed activity is processed into stats, splits and a map',
      kind: 'queue',
      summary:
        'The confirmation reaches the dispatcher through the table’s stream, which sends a process job. The processor turns the raw file into stats, splits and a path and records them under editSeq 1.',
      runsOn:
        'DynamoDB Streams → AWS Lambda dispatcher → Amazon SQS → AWS Lambda processor → Amazon S3 → Amazon DynamoDB',
      participants: [
        { id: 'stream', label: 'Change stream', service: 'DynamoDB Streams' },
        { id: 'disp', label: 'Dispatcher', service: 'AWS Lambda' },
        { id: 'q', label: 'Process queue', service: 'Amazon SQS' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 's3', label: 'Track storage', service: 'Amazon S3' },
        { id: 'acts', label: 'Activities', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'disp',
          label: 'MODIFY (a42, c81f): uploading → received, old and new images',
          note: 'Kept 24 hours, in order per item. The dispatcher compares the images: the state moved to received, so the activity needs a process job.',
          style: 'async',
        },
        {
          from: 'disp',
          to: 'q',
          label: 'SendMessage {a42, c81f}',
          note: 'The job carries only the key. If the function fails before the send, the stream gives it the same record again, and a repeated send is harmless. A record that throws on two tries in the function is written to a skipped-records queue, at most one per batch; if two fail, the whole batch fails and the shard waits.',
        },
        {
          from: 'q',
          to: 'proc',
          label: 'job, batch size 1',
          note: 'Before any work the processor sets the job’s visibility to its next retry delay, 60 seconds on a first try and doubling up to 15 minutes, so a crash or a throttle returns it on that schedule; after 100 receives, about 24 hours, it moves to a dead-letter queue.',
        },
        {
          from: 'proc',
          to: 'acts',
          label: 'GetItem (a42, c81f) ConsistentRead',
          note: 'editSeq 1, no processedSeq yet, no crop, the zones at zonesSeq 3.',
        },
        {
          from: 'proc',
          to: 's3',
          label: 'GetObject raw/a42/c81f',
          note: '61 KB, 3,012 points. The raw file is read, never written.',
        },
        {
          from: 'proc',
          to: 'proc',
          label:
            'drop 41 points over 50 m of accuracy and 3 jumps above 12 m/s; smooth; 10.04 km in 49:12',
          note: 'Stretches below 0.5 m/s do not count as moving time. Elevation comes from the barometer when the phone has one. The path is simplified to 290 points.',
        },
        {
          from: 'proc',
          to: 'acts',
          label:
            'UpdateItem SET stats, splits, bbox, path, processedSeq = 1, processedAt IF editSeq = 1 AND (attribute_not_exists(processedSeq) OR processedSeq < 1)',
          note: 'Had Ana cropped the run meanwhile, editSeq would be 2: the write fails, and the processor reads again and does the work for 2, up to 3 rounds before it returns the job. A copy of this job that arrives later finds processedSeq 1 and stops.',
        },
        {
          from: 'stream',
          to: 'disp',
          label: 'MODIFY (a42, c81f): processedSeq none → 1',
          note: 'The processor’s own write is a change too: the dispatcher turns it into a match job and a fan-out job. The processor counts StatsReady, 8 seconds after changedAt, only once its write succeeds.',
          style: 'async',
        },
      ],
    },
    {
      id: 'match',
      title: 'The track is matched against the segment index and its efforts are recorded',
      kind: 'queue',
      summary:
        'The matcher looks up the cells of Ana’s run, keeps the segments whose gates the track passes in order, checks each path precisely and records 5 efforts, among them 4:31 on the river climb, s311.',
      runsOn:
        'Amazon SQS → segment matcher on ECS Fargate → Amazon DynamoDB segment cells and segments → Amazon S3 → Amazon DynamoDB efforts and activities',
      participants: [
        { id: 'q', label: 'Match queue', service: 'Amazon SQS' },
        { id: 'm', label: 'Matcher', service: 'ECS Fargate' },
        { id: 'cells', label: 'Segment cells', service: 'DynamoDB' },
        { id: 'segs', label: 'Segments', service: 'DynamoDB' },
        { id: 's3', label: 'Track storage', service: 'Amazon S3' },
        { id: 'tables', label: 'Activities, efforts', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'q',
          to: 'm',
          label: 'receive {a42, c81f} from the live queue',
          note: 'The matcher polls the live queue first and the history queue only when the live one returned nothing. It sets the job’s visibility to the next retry delay, as every worker does.',
        },
        {
          from: 'm',
          to: 'tables',
          label:
            'GetItem (a42, c81f) ConsistentRead: editSeq 1, everyone, matchToken 0, no matcherVersion',
          note: 'The job is a repeat only if matchedSeq and matchedVersion already say 1 and 8; then it is deleted. A row whose matcherVersion is above 8 belongs to a newer matcher: an older task deletes the job only if matchedSeq already equals the row’s editSeq and matchedVersion equals the row’s matcherVersion, so a newer run that died halfway is never taken for finished, and otherwise hands it back for a newer task by setting its visibility to 10 seconds, without counting a try, and counts it in HandedBack. SQS still counts every hand-back as a receive: at 10 seconds apart, a deploy of 10 minutes uses at most 60 of the 100 before the dead-letter queue, and a deploy stalled for longer parks such jobs there, where Work parked shows them and a redrive returns them. A rollback is always deployed under a higher version number, so a fleet never runs only an older number, and the history runner starts only once a deploy has completed.',
        },
        {
          from: 'm',
          to: 's3',
          label: 'GetObject raw/a42/c81f; clean and smooth',
          note: 'The same cleaning library as the processor, so the matcher works on the same points.',
        },
        {
          from: 'm',
          to: 'cells',
          label: 'Query 4 of the run’s 21 cells; 17 from the task’s cache',
          note: 'Each answer lists the segments whose start gate touches the cell, with both gates and the box. Eventually consistent reads are enough: a new segment can be missing for the 10 minutes of the cache anyway.',
        },
        {
          from: 'm',
          to: 'm',
          label: 'of 140 segments, 6 pass the start gate, then the end gate; their boxes fit',
          note: 'Heading at the start gate must be within 60° of the segment’s first bearing. A segment run the other way meets the end gate first and has no end crossing after its start, so it drops out here.',
        },
        {
          from: 'm',
          to: 'segs',
          label: 'BatchGetItem 2 paths; 4 from the cache',
          note: 'Paths are cached for an hour; segment geometry changes rarely.',
        },
        {
          from: 'm',
          to: 'm',
          label: 's311: within 30 m of 98% of its points; 271 s between the gates',
          note: 'Gate times are interpolated between points. 5 of the 6 match; a loop through a car park fails, because the run passed near only 80% of its points. Speeds are plausible for a run, the activity is visible to everyone and no gate is in a privacy zone, so all 5 are ranked.',
        },
        {
          from: 'm',
          to: 'tables',
          label:
            'TransactWriteItems: Put 5 efforts (s311#a42, e9b2 …); Update (a42, c81f) ADD effortKeys SET matchToken = 1, matcherVersion = 8 IF editSeq = 1 AND matchToken = 0 AND (attribute_not_exists(matcherVersion) OR matcherVersion <= 8)',
          note: 'This compare-and-set on matchToken claims the activity for this run: if any other task wrote since the read, the token moved, the transaction fails and the matcher reads again. If editSeq moved, it matches the new version at once; if only the token moved, another run is in progress, and it returns the job with its retry delay instead of reclaiming at once. Every later write of the run, more effort transactions for a long ride (up to 99 efforts each) and the final write, requires matchToken = 1, so a task that lost the claim cannot write again. matcherVersion only stops an older version from claiming after a newer one has.',
        },
      ],
    },
    {
      id: 'board',
      title: 'An effort enters the leaderboard, overall and among friends',
      kind: 'async',
      summary:
        'The matcher recomputes Ana’s best on s311, the best table’s stream moves her score in the segment’s sorted set, and Ben sees her on the overall board and third among the athletes he follows.',
      runsOn:
        'Segment matcher on ECS Fargate → Amazon DynamoDB efforts and bests → DynamoDB Streams → AWS Lambda applier → Amazon MemoryDB → Activity API on ECS Fargate',
      participants: [
        { id: 'm', label: 'Matcher', service: 'ECS Fargate' },
        { id: 'efforts', label: 'Efforts', service: 'DynamoDB' },
        { id: 'bests', label: 'Bests', service: 'DynamoDB + stream' },
        { id: 'applier', label: 'Board applier', service: 'AWS Lambda' },
        { id: 'boards', label: 'Leaderboards', service: 'Amazon MemoryDB' },
        { id: 'api', label: 'Activity API', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'm',
          to: 'bests',
          label: 'GetItem (s311, a42) ConsistentRead: e17a at 280 s, seq 6',
          note: 'Her best so far, from a run in May. The seq is read first.',
        },
        {
          from: 'm',
          to: 'efforts',
          label: 'Query s311#a42 ConsistentRead: e17a 280 s, e9b2 271 s, …',
          note: 'Read after the seq, so every effort committed before this query is in it. Removed and unranked efforts are skipped. The fastest ranked one is e9b2; equal times would go to the earlier start, then to the lower effort id.',
        },
        {
          from: 'm',
          to: 'bests',
          label: 'UpdateItem SET effortId = e9b2, elapsed = 271, seq = 7 IF seq = 6',
          note: 'If another of Ana’s activities changed this best since the read, the condition fails and the matcher reads both again, up to 5 times before it returns the job. When all 5 segments are done it writes matchedSeq = 1 and matchedVersion = 8 on the activity, IF editSeq = 1 AND matchToken = 1, and counts the job in BoardJobs.',
        },
        {
          from: 'bests',
          to: 'applier',
          label: 'MODIFY (s311, a42): 271 s, seq 7',
          note: 'In order per item, at least once.',
          style: 'async',
        },
        {
          from: 'applier',
          to: 'boards',
          label: 'EVALSHA apply b:{s311} s:{s311} a42 271.17 7',
          note: 'The script sets the score only if 7 is newer than the seq stored for a42 in the segment’s seq hash, so a repeat or an older record changes nothing. The braces put both keys in one slot of the cluster. The score is the elapsed seconds with the start time scaled into the fraction, so equal times order by the earlier start.',
        },
        {
          from: 'boards',
          to: 'applier',
          label: 'OK',
          note: 'Acknowledged only after the write is in the transaction log across zones, so a failover cannot undo it.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'boards',
          label: 'Ben: ZRANGE b:{s311} 0 49 WITHSCORES; ZRANK b:{s311} a77',
          note: 'The first page of the overall board and his own rank. Names come from the athlete table, one eventually consistent batch read of the names a task does not hold in its 5-minute cache, so a rename shows within 5 minutes.',
        },
        {
          from: 'api',
          to: 'boards',
          label: 'friends: ZMSCORE b:{s311} with the 150 athletes Ben follows',
          note: 'One command; the API sorts the 31 that have a time, and Ana is third. The follow list comes from the follows table’s index by follower.',
        },
      ],
    },
    {
      id: 'feed',
      title: 'The activity reaches followers’ feeds, and Ben reads his',
      kind: 'queue',
      summary:
        'The fan-out adds Ana’s run to the lists of her followers who opened the feed in the last 30 days. Ben’s page reads his list, then the 20 rows behind it, and drops whatever he may no longer see.',
      runsOn:
        'Amazon SQS → AWS Lambda fan-out → Amazon DynamoDB follows → Amazon ElastiCache for Valkey → Activity API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'q', label: 'Fan-out queue', service: 'Amazon SQS' },
        { id: 'fan', label: 'Fan-out', service: 'AWS Lambda' },
        { id: 'follows', label: 'Follows', service: 'DynamoDB' },
        { id: 'feeds', label: 'Feed lists', service: 'ElastiCache for Valkey' },
        { id: 'api', label: 'Activity API', service: 'ECS Fargate' },
        { id: 'acts', label: 'Activities', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'q',
          to: 'fan',
          label: 'job {a42, c81f}',
          note: 'Sent by the dispatcher when processedSeq moved; at most 100 functions at once, with the same retry delays as every job.',
        },
        {
          from: 'fan',
          to: 'acts',
          label: 'GetItem (a42, c81f) ConsistentRead: everyone, not deleted, start 07:02',
          note: 'For a deleted or only-me activity the same job removes the member from the lists instead.',
        },
        {
          from: 'fan',
          to: 'follows',
          label: 'Query followee a42, up to 5,000 a page: 184 followers',
          note: 'An author with a million followers takes 200 pages, about 20 seconds, inside the function’s 50-second timeout.',
        },
        {
          from: 'fan',
          to: 'feeds',
          label: 'EVALSHA add f:{a77} a42/c81f 07:02 … for each follower, pipelined',
          note: 'If the list exists: ZADD with the start time as the score, then trim to the newest 100. 71 of the 184 lists exist; the other followers have not opened the feed in 30 days. A repeated job adds the same member and changes nothing. The trim keeps the list’s sentinel member, which keeps an empty list alive.',
        },
        {
          from: 'fan',
          to: 'fan',
          label: 'FeedReady + 1, 11 s after changedAt',
          note: 'Counted once the last page is written.',
        },
        {
          from: 'api',
          to: 'feeds',
          label: 'Ben: ZREVRANGE f:{a77} 0 19 WITHSCORES; EXPIRE f:{a77} 30 days',
          note: 'Had his list expired, the API would rebuild it once from the latest activities of up to 200 of the athletes he follows, one query of each athlete’s index by start time. Every live list keeps one sentinel member, so a reader whose followed athletes have posted nothing still has a list that fan-out writes to.',
        },
        {
          from: 'api',
          to: 'acts',
          label: 'BatchGetItem 20 rows, eventually consistent',
          note: 'Cards that are deleted or only me are dropped, and so are followers-only cards whose author Ben no longer follows, checked in the follows table for those authors only. Each path is cut at the zones copied onto its row. The authors’ names are a second batch read, of the athlete table, through the same 5-minute cache as on a board.',
        },
      ],
    },
    {
      id: 'edit',
      title: 'An activity is deleted, and its efforts and feed entries are corrected',
      kind: 'async',
      summary:
        'Ana deletes an old ride that holds her best on s88. The page and feed cards hide it at once; the processor deletes the file; the matcher marks the ride’s efforts, recomputes her bests and only then deletes them. A crop or a visibility change runs the same path with the efforts the new version produces.',
      runsOn:
        'Activity API on ECS Fargate → Amazon DynamoDB and its stream → AWS Lambda dispatcher and processor → segment matcher on ECS Fargate → Amazon DynamoDB efforts and bests',
      participants: [
        { id: 'app', label: 'Phone app', service: 'iOS or Android' },
        { id: 'api', label: 'Activity API', service: 'ALB + ECS Fargate' },
        { id: 'acts', label: 'Activities', service: 'DynamoDB + stream' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 'm', label: 'Matcher', service: 'ECS Fargate' },
        { id: 'efforts', label: 'Efforts, bests', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'api',
          label: 'DELETE /activities/b210',
          note: 'A ride from June with 4 efforts, one of them her best on s88.',
        },
        {
          from: 'api',
          to: 'acts',
          label:
            'UpdateItem (a42, b210) SET deleted = true, editSeq = 3, changedAt IF editSeq = 2 AND attribute_not_exists(deleted)',
          note: 'From this commit her page answers 404, and feed pages drop the card when they read the row.',
        },
        {
          from: 'api',
          to: 'app',
          label: '204',
          note: 'A repeat finds deleted set and answers 204 again.',
          style: 'reply',
        },
        {
          from: 'acts',
          to: 'proc',
          label: 'process job through the stream and the dispatcher: editSeq 3',
          note: 'The processor deletes raw/a42/b210, clears stats and path, and writes processedSeq = 3 IF editSeq = 3. That write sends a match job and a fan-out job; the fan-out removes the card from followers’ lists, best effort, since pages drop it anyway.',
          style: 'async',
        },
        {
          from: 'acts',
          to: 'm',
          label: 'match job: a deleted activity has no efforts',
          style: 'async',
          note: 'The matcher reads the row consistently: editSeq 3, deleted.',
        },
        {
          from: 'm',
          to: 'efforts',
          label:
            'TransactWriteItems: Update 4 efforts SET removedAt; Update (a42, b210) SET matchToken = 5, matcherVersion = 8 IF editSeq = 3 AND matchToken = 4 AND matcherVersion <= 8',
          note: 'Marked, not deleted, so a crash now leaves them findable from effortKeys on the row.',
        },
        {
          from: 'm',
          to: 'efforts',
          label: 'recompute 4 bests: on s88 the next ranked effort is 12:19 from March',
          note: 'Seq-conditioned like any recompute, skipping marked efforts. The applier then moves her score on s88 from 12:04 to 12:19.',
        },
        {
          from: 'm',
          to: 'efforts',
          label:
            'TransactWriteItems: Delete the 4 marked efforts; Update (a42, b210) DELETE effortKeys, SET matchedSeq = 3, matchedVersion = 8 IF editSeq = 3 AND matchToken = 5',
          note: 'If the matcher dies before this, the job returns, finds the marks and recomputes again, which changes nothing. BoardJobs counts it, 41 seconds after changedAt.',
        },
      ],
    },
    {
      id: 'zones',
      title: 'A new privacy zone hides a home on maps and takes efforts off the boards',
      kind: 'async',
      summary:
        'Ana adds a zone around her new home. A zone job copies the zones onto every activity whose box touches the new zones or the zones copied on that activity, or that has no box yet, and adds 1 to its editSeq, so maps are cut from the next read and the usual pipeline unranks efforts with a gate inside the zone.',
      runsOn:
        'Activity API on ECS Fargate → Amazon DynamoDB athletes and its stream → AWS Lambda dispatcher → Amazon SQS → AWS Lambda processor → Amazon DynamoDB activities',
      participants: [
        { id: 'api', label: 'Activity API', service: 'ECS Fargate' },
        { id: 'ath', label: 'Athletes', service: 'DynamoDB + stream' },
        { id: 'disp', label: 'Dispatcher', service: 'AWS Lambda' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 'acts', label: 'Activities', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'api',
          to: 'ath',
          label:
            'UpdateItem a42 SET zones = [3 circles], zonesSeq = 4, zonesChangedAt = 10:02:15 IF zonesSeq = 3',
          note: 'From PUT /athletes/me/privacy-zones.',
        },
        {
          from: 'ath',
          to: 'disp',
          label: 'MODIFY a42: zonesSeq 3 → 4, old and new zones',
          style: 'async',
          note: 'The dispatcher reads this stream as well as the activity table’s.',
        },
        {
          from: 'disp',
          to: 'proc',
          label: 'zone job {a42, zonesSeq 4} on the process queue',
          note: 'The processor handles both kinds of job.',
        },
        {
          from: 'proc',
          to: 'acts',
          label:
            'Query a42 ConsistentRead, one page of up to 1 MB, about 300 activities: 1,212 in 4 pages',
          note: 'A strongly consistent query of the athlete’s own partition sees every activity committed before it. One being created right now carries the new zones, because its creation checks zonesSeq.',
        },
        {
          from: 'proc',
          to: 'acts',
          label:
            'UpdateItem each of the 87 whose box touches a new zone or its own copied zones, and the 1 still uploading with no box: SET zones, zonesSeq = 4, editSeq = editSeq + 1, changedAt = zonesChangedAt IF zonesSeq < 4',
          note: 'Maps are cut from the next read of each row. A repeated zone job finds zonesSeq 4 and changes nothing. Each change is an edit, so the processor and the matcher run for each activity, and efforts with a gate in the zone become unranked within the board objective. One invocation handles one page and, before it finishes, puts a zone job with the next page’s start key on the queue, so an athlete with 10,000 activities never comes near the 30-second timeout; a repeated page is harmless. After the last page it sets zonesAppliedSeq = 4 on the athlete, IF zonesAppliedSeq < 4.',
        },
      ],
    },
    {
      id: 'rematch',
      title: 'History is matched again after the matcher improves',
      kind: 'direct',
      summary:
        'Matcher version 9 fixes gates on switchback climbs. New uploads use it from the deploy; once the deploy has completed, a runner sends a month of history through the history queue from a table export, and each activity is matched again under a condition that its version only moves forward.',
      runsOn:
        'Reprocess runner on ECS Fargate → DynamoDB export in Amazon S3 → Amazon SQS history queue → segment matcher on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'runner', label: 'Runner', service: 'ECS task' },
        { id: 'export', label: 'Table export', service: 'Amazon S3' },
        { id: 'hq', label: 'History queue', service: 'Amazon SQS' },
        { id: 'm', label: 'Matcher v9', service: 'ECS Fargate' },
        { id: 'tables', label: 'Activities, efforts, bests', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'runner',
          to: 'export',
          label:
            'read a table export of the activity table and keep the last 30 days, 300 million rows',
          note: 'An export to S3 reads no table capacity and needs point-in-time recovery, which the table has on.',
        },
        {
          from: 'runner',
          to: 'hq',
          label: 'SendMessageBatch, about 500 jobs a second',
          note: 'Paused while the history queue holds more than 20,000 jobs, so no job waits anywhere near the queue’s 4 days. Every 10,000 sends the runner writes its position to a checkpoint object; a restart resends at most 10,000, which are harmless repeats.',
        },
        {
          from: 'hq',
          to: 'm',
          label: 'receive, only when the live queue returned nothing',
          note: 'A weekend peak starves history work, not uploads.',
        },
        {
          from: 'm',
          to: 'tables',
          label: 'GetItem: matchedSeq 1 at matchedVersion 8, matchToken 1, so match again',
          note: 'The same job as a live match, from the same raw file.',
        },
        {
          from: 'm',
          to: 'tables',
          label:
            'first effort transaction SET matchToken = 2, matcherVersion = 9 IF editSeq = 1 AND matchToken = 1 AND matcherVersion <= 9; later ones IF editSeq = 1 AND matchToken = 2; bests recomputed',
          note: 'Efforts with the same id are overwritten, new ones added, lost ones marked and then deleted. A version-8 task that read the row before this claim fails its next write, because the token moved, and once the row says 9 no version-8 task can claim it again: a version-8 task that receives a job for it deletes the job if matchedSeq equals the row’s editSeq and matchedVersion equals its matcherVersion, and otherwise hands it back for a version-9 task.',
        },
        {
          from: 'm',
          to: 'tables',
          label: 'SET matchedSeq = 1, matchedVersion = 9 IF editSeq = 1 AND matchToken = 2',
          note: 'A repeat of this job finds matchedSeq 1 at matchedVersion 9 and is deleted without work. A task that died after its first transaction left matchedVersion at 8, so its retry claims the activity again and finishes the run, and a version-8 task that receives that retry hands it back, since matchedVersion 8 is behind matcherVersion 9.',
        },
        {
          from: 'runner',
          to: 'runner',
          label: '300 million in about a week',
          note: '500 × 86,400 ≈ 43 million a day. Boards mix version 8 and version 9 results until the run ends.',
        },
      ],
    },
    {
      id: 'surge',
      title: 'A weekend morning surge',
      kind: 'async',
      summary:
        'Sunday at 9:00: 700 uploads a second on top of 10,500 reads. Confirmations stay fast, the processor runs inside its cap, the matcher fleet grows on CPU, and the queues hold any difference for seconds.',
      runsOn:
        'Activity API on ECS Fargate → AWS Lambda dispatcher → AWS Lambda processor → Amazon SQS → segment matcher on ECS Fargate → Amazon CloudWatch',
      participants: [
        { id: 'api', label: 'Activity API', service: '36 tasks, ECS Fargate' },
        { id: 'disp', label: 'Dispatcher', service: 'AWS Lambda' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 'mq', label: 'Match queue', service: 'Amazon SQS' },
        { id: 'm', label: 'Matcher', service: 'ECS Fargate' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'api',
          to: 'api',
          label: '1,500 upload calls and 10,500 reads a second: 333 per task, 67% of plan',
          note: 'A fixed fleet of 36 sized for this hour; a lost zone leaves 24 tasks at 100% of plan.',
        },
        {
          from: 'disp',
          to: 'proc',
          label: '700 process jobs a second',
          note: 'About 105 processor functions running of the 300 allowed; stats ready about 8 seconds after confirmation.',
        },
        {
          from: 'disp',
          to: 'mq',
          label: '700 match jobs a second',
          note: 'And 700 fan-out jobs to their own queue.',
        },
        {
          from: 'mq',
          to: 'm',
          label: 'the fleet grows with the morning',
          note: 'Target tracking at 60% CPU adds tasks as the morning ramps over about an hour, so the queue holds seconds of work. A new task starts with an empty cache; the cell table is warmed for a whole fleet of cold caches.',
        },
        {
          from: 'm',
          to: 'cw',
          label: '58 tasks at 60% CPU; BoardJobsLate 0.2%',
          note: 'The peak needs 58 tasks of 2 vCPU.',
          style: 'async',
        },
        {
          from: 'm',
          to: 'm',
          label: 'at most 60 tasks',
          note: 'The cap holds effort writes at about 19,200 units a second at full CPU, inside the 20,000 the efforts table is warmed for. A surge beyond about 1,200 activities a second, the cap at full CPU, grows the queue and makes boards late instead of throttling the efforts table. At twice the upload peak the activity table takes about 28,400 write units, under its 30,000; the API’s own 6 units per upload are not capped, so from about 1,560 uploads a second the table passes its warmed level and relies on on-demand scaling, with creates throttled and retried by the phones until it does.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How does an activity survive no signal and repeated uploads?',
      options: [
        {
          name: 'Stream points to the server while recording',
          pros: 'The server has the activity as it happens, and live tracking comes for free.',
          cons: 'Gaps whenever the signal drops, constant battery and data use, and the backend is on the path of every run.',
        },
        {
          name: 'Record locally, upload at the end under a server-generated id',
          pros: 'Works offline, and the server owns its ids.',
          cons: 'A lost answer leaves the phone unsure whether to retry, and a retry creates a second activity.',
        },
        {
          name: 'Record locally, upload under the phone’s id, confirm explicitly',
          pros: 'Works with no signal at all; every step is repeatable, and the phone knows exactly when it may delete its copy.',
          cons: 'Nothing is visible until the athlete saves, an extra complete call per upload, and a phone lost before confirmation loses the activity.',
        },
      ],
      choice:
        'Record locally and upload under the phone’s id. The activity is keyed by athlete and that id, so ids from devices cannot collide across athletes, and creation is a put conditional on not existing. The phone deletes its copy only after the 200 of complete, which comes only after the object is checked and the row is received. Before that the phone is the only copy, which is stated, not hidden.',
    },
    {
      question: 'How are large files uploaded over a flaky connection?',
      options: [
        {
          name: 'The whole file in the body of the API request',
          pros: 'One call, and the API sees the bytes.',
          cons: 'The API carries 600 GB a day, and a dropped connection at 90% starts over.',
        },
        {
          name: 'One presigned PUT straight to storage',
          pros: 'No bytes through the API, and storage checks the checksum.',
          cons: 'A large file on a weak signal can fail again and again near the end.',
        },
        {
          name: 'Presigned parts with a checksum each, for files over 5 MiB',
          pros: 'A failed part is resent alone, every part is checked, and parts already stored survive a restart of the app.',
          cons: 'The API creates and completes the multipart upload, keeps its uploadId, and lists parts to resume.',
        },
      ],
      choice:
        'One presigned PUT for the 99.5% of files under 5 MiB, and parts of 5 MiB, the smallest part storage allows except the last, for the rest, up to the 50 MB the API accepts. The phone declares a SHA-256 per part at creation, and S3 checks each part against it; the whole file’s hash is not checked separately. The API stores the uploadId on the row under a condition that none is set, so two racing retries share one upload. Resuming asks the API, which lists the parts already stored and returns URLs for the missing ones. A lifecycle rule aborts multipart uploads left incomplete for 7 days.',
    },
    {
      question: 'Where do raw tracks and derived data live?',
      options: [
        {
          name: 'Every point in the database',
          pros: 'One store, and any query over points is possible.',
          cons: 'Thousands of rows per activity, 30 billion a day, read by nothing in the hot path.',
        },
        {
          name: 'Everything in object storage, summaries included',
          pros: 'Cheapest storage.',
          cons: 'Feed pages and conditional writes need a table: object storage has neither batch reads of small items nor conditions on fields.',
        },
        {
          name: 'Raw files in object storage, summaries and state in tables',
          pros: 'Raw data is kept unchanged for reprocessing; rows stay about 3 KB, so a feed page is one batch read.',
          cons: 'Two stores, and a confirmed activity needs both.',
        },
      ],
      choice:
        'Raw files in S3, never changed, about 600 GB a day; the activity row holds state, stats and a 300-point path. Tracks average 60 KB, under the 128 KB below which Intelligent-Tiering does not tier objects and the infrequent-access classes bill as if 128 KB, so they stay in S3 Standard.',
    },
    {
      question: 'How is GPS noise handled?',
      options: [
        {
          name: 'Use the points as recorded',
          pros: 'Nothing to tune.',
          cons: 'Jitter adds distance while standing still, a single jump of 200 m wins a segment, and pace graphs are unreadable.',
        },
        {
          name: 'Filter and smooth, keeping the raw file',
          pros: 'Drops bad points, smooths the rest, and can be redone with a better version later.',
          cons: 'A little accuracy is lost on sharp corners, and thresholds differ per sport.',
        },
        {
          name: 'Snap tracks to a road and trail map',
          pros: 'Clean lines on roads.',
          cons: 'A map to keep current, wrong on open ground and new trails, and costly for every activity.',
        },
      ],
      choice:
        'Filter and smooth. Points with reported accuracy worse than 50 m go, and so do points that imply a speed above the sport’s limit from the last kept point (12 m/s for a run, 30 m/s for a ride); the rest are smoothed before distance is measured. Moving time leaves out stretches below 0.5 m/s, elevation comes from the barometer when present. The processor and the matcher use the same library, and the raw file is kept for the next version.',
    },
    {
      question: 'How do we match a track against millions of segments?',
      options: [
        {
          name: 'Compare with every segment',
          pros: 'Trivial to write.',
          cons: '20 million comparisons per activity, 10 million times a day.',
        },
        {
          name: 'Bounding box query in a spatial database',
          pros: 'A standard tree index returns segments whose box overlaps the track’s box.',
          cons: 'A long ride has a huge box that overlaps far too many segments, and the database becomes a shared bottleneck.',
        },
        {
          name: 'Cell index, then gates, then a precise path check',
          pros: 'About 20 key lookups per run, a short list after the gates, and only a handful of geometry checks.',
          cons: 'Cell size needs tuning, and a segment must be listed in every cell its start gate touches.',
        },
      ],
      choice:
        'Index segments by the cells about 1 km across that their 25 m start gate touches. For the cells of the track keep the candidates whose start gate the track passes, heading within 60° of the segment’s first bearing, followed later by the end gate, so direction is part of the match; then require the track within 30 m of at least 95% of the path’s points. The effort is the interpolated time between the gate crossings, one per pass, so laps make several efforts.',
    },
    {
      question: 'How does processing start after the upload without a dual write?',
      options: [
        {
          name: 'The API sends a job after its commit',
          pros: 'Simple, and immediate.',
          cons: 'A crash between the commit and the send leaves a confirmed activity never processed.',
        },
        {
          name: 'An outbox table and a relay',
          pros: 'The job commits with the row.',
          cons: 'A relay to run and a table to clean, for what the table’s stream already provides.',
        },
        {
          name: 'The table’s stream and a dispatcher',
          pros: 'Every committed change is in the stream, in order per item, for 24 hours, and reaches the dispatcher at least once; the commit is the only step.',
          cons: 'A function to run, and records that wait more than 24 hours are gone.',
        },
      ],
      choice:
        'The stream. The dispatcher turns a move to received, or a new editSeq on a received activity, into a process job, and a new processedSeq into a match job and a fan-out job. Every worker reads the current row and writes only if editSeq is still the one it read, so repeats and reordering are harmless. A record that throws twice is skipped to a queue, one per batch at most; Dispatcher behind pages long before 24 hours.',
    },
    {
      question: 'How do leaderboards stay fast and correct?',
      options: [
        {
          name: 'Query the efforts table on every view',
          pros: 'Always consistent with the source of truth.',
          cons: 'Sorting a million athletes’ efforts on a popular segment for each view is slow and costly, and ranks need a count.',
        },
        {
          name: 'A best per athlete in a table, mirrored to a sorted set per segment',
          pros: 'Ranks and pages in milliseconds; the table is the truth and the sorted set can be rebuilt from it.',
          cons: 'A second copy to keep in step, and memory for 1.5 billion entries.',
        },
        {
          name: 'Precomputed tables per period',
          pros: 'Cheap reads for fixed views such as this year.',
          cons: 'Stale between runs, and every new filter is a new batch job.',
        },
      ],
      choice:
        'Bests in DynamoDB, mirrored to a sorted set per segment in MemoryDB by an applier on the best table’s stream. The applier’s script applies a best only if its seq is newer than the one it holds, so a repeat or an older record cannot go back. A repair rebuilds a segment into fresh keys and swaps them in, so it is not blocked by seqs the live keys already hold; it reads the bests with ConsistentRead and fills the fresh keys with the same seq rule. MemoryDB acknowledges after its multi-zone log, so a failover does not drop an applied change that the stream has already moved past. Friends boards ask the sorted set for the scores of the reader’s follow list with ZMSCORE.',
    },
    {
      question:
        'How is one best per athlete per segment kept when efforts are added, repeated and removed?',
      options: [
        {
          name: 'Lower the score whenever a faster effort arrives',
          pros: 'One write per effort, naturally idempotent.',
          cons: 'Cannot undo: after a delete nothing knows the next best, and a crop that slows an effort is ignored.',
        },
        {
          name: 'A lock per athlete and segment while recomputing',
          pros: 'Serializes the recomputes.',
          cons: 'A lock that expires under a slow worker serializes nothing, and it is one more write per segment.',
        },
        {
          name: 'Recompute from the efforts, write conditional on seq',
          pros: 'Adds, repeats, crops and deletes are one operation, and concurrent activities converge.',
          cons: 'A strongly consistent read and a query per segment, the query growing with the athlete’s efforts there, and a retry when two activities race.',
        },
      ],
      choice:
        'Recompute. Read the best and its seq, then query the athlete’s efforts on the segment with a strongly consistent read, take the fastest ranked one that is not removed (ties to the earlier start, then the lower effort id), and write only if seq is unchanged, skipping the write when nothing changed. Because every effort change is followed by a recompute that reads seq before its query, the last successful write has seen every committed effort. Effort ids are deterministic, so a repeated match counts an effort once in effect.',
    },
    {
      question: 'How do deletes, privacy changes and flags leave the leaderboards?',
      options: [
        {
          name: 'Rebuild every board every night',
          pros: 'Simple, and repairs anything.',
          cons: 'A deleted ride stays ranked up to a day, and rebuilding 20 million boards is a lot of work for 5 edits a second.',
        },
        {
          name: 'Check each board entry against its activity at read time',
          pros: 'Correct at once.',
          cons: 'Fifty activity reads per board page, and ranks below a hidden entry are off by one.',
        },
        {
          name: 'Treat every change as an edit that runs the pipeline again',
          pros: 'One path for crop, visibility, flag, zones and delete, with efforts marked before they are removed.',
          cons: 'Boards are corrected within minutes, not at once.',
        },
      ],
      choice:
        'Every change adds 1 to editSeq and runs process, match and fan-out again. The matcher computes the efforts the new version produces, none for a delete, unranked for followers-only, only-me, flagged or a gate inside a zone, marks the ones to remove, recomputes the bests and only then deletes the marks. The page and feed cards hide the activity at once; boards follow within the 5-minute objective.',
    },
    {
      question: 'How are cheating and implausible efforts handled?',
      options: [
        {
          name: 'Trust every effort',
          pros: 'Nothing to build.',
          cons: 'A ride recorded in a car takes every board on its road.',
        },
        {
          name: 'Plausibility checks at match time',
          pros: 'Catches impossible speeds before they reach a board, automatically.',
          cons: 'A plausible effort with help, such as an electric bike at 25 km/h, still passes.',
        },
        {
          name: 'Reports and moderation',
          pros: 'Catches what rules cannot.',
          cons: 'Slow, and depends on people noticing.',
        },
      ],
      choice:
        'Both of the last two. The matcher ranks an effort only if its speed is under the sport’s limit for that segment length, and keeps the rest as unranked with the reason, visible to the owner. A moderator’s flag is an edit of the activity, through the same conditional write and pipeline, so all its efforts leave the boards within the objective and a later unflag brings them back.',
    },
    {
      question: 'What keeps hot segments and weekend surges from overloading anything?',
      options: [
        {
          name: 'Size every component for the busiest hour',
          pros: 'No queues to reason about.',
          cons: 'Most of the fleet idles all week, and a surge above the plan still overloads the tables.',
        },
        {
          name: 'Queues with scaling workers, caches and caps',
          pros: 'Peaks become backlog, popular cells are read from memory, and a cap keeps worker load inside what the tables are warmed for.',
          cons: 'Above the cap, boards run late instead of fast, and the API’s own writes are not capped.',
        },
      ],
      choice:
        'Queues and caps. The processor runs at most 300 at once and needs 105 at peak; the matcher scales from 9 to at most 60 tasks, which keeps effort writes under the table’s warmed 20,000 units a second. The API’s creates are not capped, so the activity table stays under its warmed 30,000 up to about 1,560 uploads a second, 2.2 times the peak; above that it relies on on-demand scaling and the phones’ retries. Each matcher task caches cells for 10 minutes and paths for an hour, so a park full of Sunday runners is read once per task. A hot board is one key in one shard of the sorted-set store, and reads of it are bounded by the API fleet; a hot segment’s bests, which share one partition key, take a few writes a second, far under a partition’s 1,000.',
    },
    {
      question: 'How do activities reach followers’ feeds?',
      options: [
        {
          name: 'Pull at read time',
          pros: 'No writes on upload, and always current.',
          cons: 'A page for someone who follows 150 athletes is 150 queries and a merge.',
        },
        {
          name: 'Push to every follower’s list on upload',
          pros: 'A page is one list read.',
          cons: 'About 100 writes per activity, and lists for readers who never come back.',
        },
        {
          name: 'Push, but pull for authors with huge followings',
          pros: 'Caps the cost of the largest authors.',
          cons: 'Two read paths to merge and keep correct.',
        },
      ],
      choice:
        'Push to the lists that exist. A list lives 30 days after its reader last opened the feed, so fan-out skips inactive followers in one cheap command, and a million-follower author costs about 20 seconds. Lists hold keys only; pages read the rows and drop deleted or hidden activities, so privacy never depends on cleaning a list. An unfollow removes nothing from a list: the page drops that author’s followers-only cards, public ones stay until they age out of the newest 100, and a new follow adds only activities processed after it. The pull path for very large authors is left for 10x.',
    },
    {
      question: 'How is history matched again when the matcher changes?',
      options: [
        {
          name: 'Run the new matcher over everything at once',
          pros: 'Fast to finish.',
          cons: 'Competes with live uploads for the same fleet and tables.',
        },
        {
          name: 'Keep both versions’ efforts side by side and switch',
          pros: 'An instant, consistent cut-over.',
          cons: 'Twice the efforts and bests, and two boards per segment during the run.',
        },
        {
          name: 'A paced runner from an export, through a low-priority queue',
          pros: 'No table capacity to find the work, live jobs always first, and a version that only moves forward.',
          cons: 'Over a year for all five years of history, so runs are scoped, and boards mix versions meanwhile.',
        },
      ],
      choice:
        'The paced runner. It reads a DynamoDB export, sends about 500 jobs a second to the history queue, pauses above 20,000 waiting, and checkpoints every 10,000. Matchers take history jobs only when the live queue is empty, and every match run follows one rule. Its first effort transaction is a compare-and-set: conditional on editSeq and matchToken being the values it read and on matcherVersion not being above its own, it adds 1 to matchToken and sets matcherVersion. Every later write of the run requires that new token, so any other write in between makes it fail and read again. The final write sets matchedSeq and matchedVersion together, and a job is a repeat only if both already match. An old task in a deploy therefore cannot overwrite a new result, and a run that died halfway is never taken for finished. A month of history takes about a week; all five years, about 18 billion activities, would take over a year, so a run covers only the days, places or sports a change affects.',
    },
  ],
  wrapUp:
    'Record on the phone, upload under the phone’s id straight to storage with a checksum, and confirm only once the file is checked and the row is received. Let the activity table’s stream drive every later step, with each worker writing only if editSeq is still the one it read. Match through a cell index, gates with direction and a path check, write efforts with deterministic ids, and keep one best per athlete by recomputing it from the efforts under a write conditional on seq, mirrored to durable sorted sets. Fan out keys to the lists of active readers and check every card against its row when it is read.',
  guarantees: {
    provides: [
      {
        property: 'Upload',
        promise:
          'A 200 from complete means the raw file is stored, its size and its SHA-256, or each part’s for a multipart upload, match what the phone declared, and the row says received. The key is the athlete and the phone’s id, so any number of retries of any step make one activity; a different file under the same id is refused with a 409.',
      },
      {
        property: 'Durability',
        promise:
          'A confirmed activity’s raw file is in S3, whose PUT answered 200 only after storing it, and its row is in DynamoDB. The file is changed by nothing and deleted only when the athlete deletes the activity.',
      },
      {
        property: 'Processing',
        promise:
          'Every committed upload and edit reaches the processor at least once, from the table’s stream in order per activity, made harmless by processedSeq. A result is written only if editSeq is still the one read, so a job computed from an older version never lands.',
      },
      {
        property: 'Efforts',
        promise:
          'When a match job finishes, the activity’s efforts are those its current version produces: crop, visibility, flag, zones and matcher version. Effort ids are deterministic, so a repeat overwrites the same items, and each run claims the activity with a compare-and-set on matchToken, also requiring editSeq unchanged and matcherVersion not above its own; every later write of the run requires its token, so a run that lost the claim cannot write. matchedSeq and matchedVersion are written together at the end, and only both matching makes a job a repeat.',
      },
      {
        property: 'Leaderboard',
        promise:
          'One entry per athlete per segment: the fastest ranked effort that is not removed, ties to the earlier start, then the lower effort id. A best changes only by a write conditional on its seq after a strongly consistent read of that athlete’s efforts, so concurrent activities converge and each effort counts once in effect, by its id. The sorted set applies a best only when its seq is newer, and acknowledges only after its multi-zone log.',
      },
      {
        property: 'Removals',
        promise:
          'A delete or a change to followers or only me hides the activity on its page at the next request; a new privacy zone cuts its map once the zone job reaches the row, normally within seconds; and for all of these and a flag, its efforts leave the boards within 5 minutes for 99% of changes over 28 days. A deploy does not drop the job of a newer edit: an older task hands it back rather than deleting it unless the newer run has finished, matchedSeq equal to editSeq and matchedVersion to matcherVersion. A crash in between leaves the efforts marked on the row, so the work resumes from them.',
      },
      {
        property: 'Feed',
        promise:
          'The fan-out writes a processed activity at least once to the list of every follower who opened the feed in the last 30 days, made harmless by the member being the activity’s key; the two ways an entry can still be missing, a cache failover and a list being rebuilt, are listed below. Every page reads each card’s row and drops it when it is deleted or no longer visible to the reader.',
      },
      {
        property: 'Privacy zones',
        promise:
          'Maps shown to others are cut at the zones copied onto the activity. An activity created during a zone change gets the new zones, because its creation checks zonesSeq, and every older one is found by the zone job’s strongly consistent query of the athlete’s activities.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, a strongly consistent read or query returns every write committed before it, and its streams hold each committed change once, in order per item, for 24 hours, and deliver it to a consumer at least once.',
      'S3 checks the checksum of a PUT or a part before storing it, and returns a stored object to every read that starts after its PUT succeeded.',
      'MemoryDB acknowledges a write only after it is in its multi-zone transaction log, and a failover promotes a replica that has every acknowledged write.',
      'The phone keeps an activity until it sees the 200 of complete, and its random ids do not repeat for one athlete.',
      'Cleaning and matching are deterministic for a given version, so a repeat produces the same efforts and ids.',
      'Worker clocks agree within a second. changedAt and the lag counts use them; the order of efforts uses the start times recorded on the phone.',
    ],
    doesNotGuarantee: [
      'An activity that was never confirmed. If the phone is lost or the app removed before complete answers 200, the activity is lost; a file uploaded without a complete call stays in storage until its row expires, 7 days later plus the days TTL can take, and is deleted then.',
      'Feed cards at the instant of a delete. Pages read rows eventually consistently, so a card can show for a moment; opening it is a strongly consistent read and answers 404.',
      'Maps cut at the instant of a zone change. Until the zone job reaches a row, others see its map under the old zones: normally seconds, and as long as an outage of the dispatcher or the processor lasts.',
      'Boards at once. New efforts and removals reach them within the objective, not with the click.',
      'Every feed entry. Replication in the feed cache is asynchronous, so a failover can drop entries written just before it, and a reader whose expired list is being rebuilt can miss an activity processed during the rebuild. The activity stays on its author’s profile.',
      'Feed lists beyond the newest 100 entries. Older activities are on each athlete’s profile.',
      'A new segment’s history. It counts activities matched after it is created, and for up to 10 minutes the matchers’ caches may not know it.',
      'Consistent boards during a history run. Until it ends, some efforts come from the old matcher version and some from the new.',
      'Catching every cheat. The checks stop impossible speeds, not a plausible effort with help; moderation handles reports.',
      'Stats and efforts for a file that every attempt fails on. After about 24 hours of retries the job waits in a dead-letter queue, and the activity shows as not processed until a fix and a redrive.',
      'Board freshness above about 1,200 activities a second, or at peak after the loss of a second zone. The matcher stops at 60 tasks, and the queue grows instead of the efforts table’s load.',
      'Activity table writes inside the warmed level above about 1,560 uploads a second. The API’s creates are not capped, so beyond 2.2 times the planned peak the table relies on on-demand scaling, and creates are throttled and retried by the phones until it has scaled.',
      'Order between two athletes with the same elapsed time and the same start, to within a fraction of a second: the sorted set then orders them by athlete id.',
      'Stats recomputed for history. History runs repeat matching; stats keep the cleaning version they were computed with.',
    ],
  },
  failures: [
    {
      scenario: 'The connection drops in the middle of an upload.',
      impact:
        'A single PUT is not stored, or is refused if it arrived damaged. Of a multipart upload, the parts already stored stay. Nothing is confirmed, so the phone keeps the activity.',
      detection: 'On the phone: the PUT fails or times out. Nothing pages.',
      recovery:
        'The phone repeats the creating PUT, gets the same activity and fresh URLs, and sends the file again, or only the missing parts. Multipart uploads left incomplete for 7 days are aborted by a lifecycle rule; a retry after that starts a new upload and moves expiresAt 7 days ahead.',
    },
    {
      scenario: 'The answer to complete is lost after the server confirmed.',
      impact: 'The activity is received on the server; the phone still holds its copy.',
      detection: 'Nothing to detect: the phone simply calls again.',
      recovery:
        'The repeat fails its condition, the returned item says received, and the API answers 200; the phone deletes its copy. Processing started from the first commit and is not repeated.',
    },
    {
      scenario: 'A processor dies after writing its result and before deleting its job.',
      impact: 'The job returns after its retry delay, 60 seconds on a first try.',
      detection: 'Lambda Errors; nothing user-facing.',
      recovery:
        'The repeat reads the row, finds processedSeq equal to editSeq and deletes the job. The processedSeq write already sent the match and fan-out jobs through the stream.',
    },
    {
      scenario: 'The dispatcher fails every batch after a bad deploy.',
      impact:
        'Changes wait in the streams: nothing is processed, matched or fanned out, and stats, feeds and boards go late. Records left unprocessed for 24 hours leave the stream.',
      detection:
        'Dispatcher behind from IteratorAge within minutes; Stats late soon after, from missing processor counts.',
      recovery:
        'Roll back; the dispatcher drains the stream in order and repeats are harmless. If records expired, the reprocess runner finds, in a table export, the activities whose processedSeq is behind editSeq or matchedSeq behind processedSeq, and sends their jobs, plus a fan-out job for every activity whose processedAt falls in the hours the stream lost; it also sends a zone job for every athlete whose zonesAppliedSeq is behind zonesSeq, and the job takes the old zones from each activity’s own copy. TTL delete records lost with the stream would leave the files of abandoned uploads in the bucket, so the runner also compares an S3 Inventory report with the export and, for each object under raw/ older than 14 days with no row, runs the dispatcher’s cleanup under an expired row.',
    },
    {
      scenario:
        'A matcher task dies between marking an activity’s efforts removed and recomputing its bests.',
      impact:
        'The old best stays on the board and the marked efforts remain, for the job’s retry delay.',
      detection: 'ECS task stopped; Boards late only if many do.',
      recovery:
        'The job returns, the row’s matchedSeq and matchedVersion do not yet match the job, so the matcher claims the activity again with a new matchToken and recomputes every pair in effortKeys, marks included, then deletes the marks. The second run changes nothing it already did.',
    },
    {
      scenario: 'An edit lands while a match job for the previous version is running.',
      impact: 'The old job’s computation is stale.',
      detection:
        'Its transaction fails the editSeq condition; ConditionalCheckFailedRequests rises a little.',
      recovery:
        'The matcher reads the row again and matches the new version, up to 3 rounds before it returns the job; if it finds that another run has claimed the activity, it returns the job with its retry delay instead. The new edit’s own job finds the work done.',
    },
    {
      scenario: 'A file makes the processor or the matcher crash on every attempt.',
      impact:
        'That activity has no stats or efforts. Each attempt costs one invocation; retries double from 60 seconds to 15 minutes, so the file is tried about 100 times in 24 hours.',
      detection:
        'Jobs failing if many files do; Work parked when the job reaches the dead-letter queue.',
      recovery:
        'Fix the code and redrive; a dead-letter message keeps its first enqueue time and is deleted 14 days after it, so the redrive must come within about 13 days. The phone’s copy is already gone, but the raw file is in storage.',
    },
    {
      scenario: 'A MemoryDB primary fails, or a zone with primaries is lost.',
      impact:
        'Writes to that shard pause for seconds while a replica takes over; reads of its boards fail for that moment.',
      detection: 'MemoryDB failover events; Applier behind if it lasts.',
      recovery:
        'No acknowledged write is lost, so the board is as the applier left it. The applier’s batches retry until they land, in order per best. If MemoryDB stayed unreachable for more than the stream’s 24 hours, the segments whose bests changed in that window, found by updatedAt in a bests table export, are rebuilt with the applier’s rebuild.',
    },
    {
      scenario: 'A bug corrupts the sorted sets.',
      impact: 'Ranks and times shown are wrong; the bests table is still right.',
      detection: 'Reports, or a comparison of board pages with the bests table.',
      recovery:
        'Run the applier’s rebuild for the affected segments. It sets a marker key with the segment’s hash tag, a 1-hour expiry and a rebuild id as its value, fills fresh keys with the same tag from a strongly consistent query of the segment’s bests, using the same seq rule, and then one script renames both fresh keys over the live ones and removes the marker, only if the marker still holds that rebuild id, so a stale rebuild cannot swap over a newer one. While the marker exists the applier writes every change to the fresh keys as well as the live ones, so a change during the rebuild is in the keys that are swapped in. A rebuild that crashes is run again: it clears the fresh keys, sets the marker again and refills, and a forgotten marker simply expires.',
    },
    {
      scenario: 'A feed cache node fails.',
      impact:
        'A replica is promoted within seconds. Entries written just before the failure can be missing, since replication is asynchronous; while the shard is down, feed pages on it fail.',
      detection: 'ElastiCache failover events through SNS; API errors if pages fail for long.',
      recovery:
        'Nothing to replay: later activities fill the lists. Pages read rows, so no deleted or hidden activity can come back through a lost removal.',
    },
    {
      scenario: 'A weekend surge at twice the planned upload peak, with reads as planned.',
      impact:
        'The processor rises toward its 300 and keeps up. The matcher reaches its 60 tasks at about 1,200 a second; the match queue grows by about 200 jobs a second, and boards run minutes late.',
      detection: 'Boards late, and the live match queue’s age.',
      recovery:
        'The queue drains once the surge passes. Table load stayed inside the warmed levels the whole time: activity table writes peak near 28,400 units a second (1,400 × 6 at the API, 1,400 × 4 at the processor, 1,200 × 12 at the matcher’s cap) against 30,000, effort writes at 19,200 against 20,000, and effort reads near 60,600 (1,200 × 8 × 5 for the recomputes plus 12,600 for activity pages) against 80,000.',
    },
    {
      scenario: 'An Availability Zone is lost at peak.',
      impact:
        '12 of 36 API tasks go and 24 carry the peak at 100% of plan. About 19 of 58 matcher tasks go; the 39 left run at about 90% of CPU for the 700 arriving, with 780 a second at full CPU. Primaries in the zone fail over in MemoryDB and the feed cache.',
      detection:
        'API capacity from HealthyHostCount; ECS RunningTaskCount; failover events from MemoryDB and ElastiCache.',
      recovery:
        'ECS replaces tasks in the healthy zones and matcher scaling adds more. DynamoDB, S3, SQS and Lambda are regional and keep going.',
    },
    {
      scenario: 'The matcher ships with a bug that misses a kind of segment.',
      impact: 'New activities lack some efforts, and boards miss times, until a fix.',
      detection: 'A drop in efforts per activity on the dashboard, or reports.',
      recovery:
        'Ship the fixed version and run the reprocess runner over the affected days; each activity is matched again under the version condition.',
    },
  ],
  capacity: {
    assumptions: [
      '100 million athletes, 20 million active a day, 40 million in a month. 10 million activities a day; the weekend morning peak is 6 times the average.',
      'An activity is about 50 minutes at a point a second, about 3,000 points; its compressed file averages 60 KB. 99.5% are under 5 MiB; the API accepts up to 50 MB.',
      'An activity touches about 8 segments, crosses about 20 cells of 1 km and keeps about 10 candidates after the gates. 40% of efforts change the athlete’s best: a deliberately high planning figure for the write load, since with about 100 efforts per pair after five years the real share is far lower.',
      'An uploading author has about 100 followers on average, 40% of whom have a live feed list; readers who open the feed follow about 150, more than the average athlete, many of whom follow few. The largest author has a million followers.',
      'Reads: 20 million athletes × 15 a day, 3 times the average at peak; 30% feed pages, 30% activity pages, 15% leaderboards, 10% profile pages listing 20 activities, the rest segment pages of a small read or two. About 300,000 readers a day come back after their feed list expired.',
      '20 million segments, about 22 million cell entries, 25 million planned with a margin; 1.5 billion pairs of segment and athlete with a best after five years.',
      'Edits and deletes: about 4% of activities, about 5 a second.',
      'Planning figures, to confirm with a load test: 500 requests a second per API task of 1 vCPU; 150 ms per job for the processor at 1,769 MB; 100 ms of CPU per activity for the matcher, 20 a second per task of 2 vCPU at full CPU; 50 ms per average fan-out job; 80% cell-cache hits at peak; 70% name-cache hits on board pages and none counted on feed cards and activity pages; about 150 bytes per sorted-set entry together with its entry in the seq hash, members being 8-byte binary athlete ids, and about 60 bytes per feed entry with a 24-byte binary key of athlete and activity.',
    ],
    estimates: [
      {
        label: 'Uploads',
        value: '116 a second on average, about 700 at peak',
        math: '10M ÷ 86,400 ≈ 116/s; × 6 ≈ 694 ≈ 700/s.',
      },
      {
        label: 'API requests at peak',
        value: 'about 12,000 a second',
        math: 'Upload calls: 700 × 2 (create, complete) = 1,400, plus retries and part URLs ≈ 1,500/s. Reads: 20M × 15 = 300M a day ≈ 3,500/s × 3 = 10,500/s. Total 12,000/s.',
      },
      {
        label: 'API fleet',
        value: '36 tasks at 67% of plan; 24 after a lost zone, at 100%',
        math: '12,000 ÷ 500 = 24 tasks needed. 36, 12 per zone: 333/s each. A zone leaves 24 × 500 = 12,000/s.',
      },
      {
        label: 'Raw storage',
        value: '600 GB a day, about 1.1 PB in five years',
        math: '10M × 60 KB = 600 GB; × 365 ≈ 219 TB a year; × 5 ≈ 1.1 PB.',
      },
      {
        label: 'Storage requests at peak',
        value: 'about 735 writes and 2,100 reads a second, about 20% of a prefix’s rates',
        math: 'PUTs 700 + about 35 parts. HEAD at complete 700 + GET by the processor 700 + GET by the matcher 700 = 2,100, against 3,500 writes and 11,000 reads a second per prefix.',
      },
      {
        label: 'Activity table writes',
        value: 'about 15,400 units a second at peak, 51% of warmed',
        math: 'Per activity: create transaction 2, its local index entry 2, received 1, processor 3 (3 KB after), matcher transaction 3 × 2 = 6, matcher final 3: 17, and planned as if each of the 4 later writes also rewrote the 1 KB index entry, 5 more units with the transaction’s double cost: 22. 700 × 22 = 15,400, warmed to 30,000. Of the 22, about 6 come from the API, 4 from the processor and 12 from the matcher, so a surge at twice the upload peak writes at most 1,400 × 6 + 1,400 × 4 + 1,200 × 12 (the matcher’s cap) ≈ 28,400, still under 30,000; the API’s 6 are not capped, so the table passes 30,000 at about 1,560 uploads a second (10 × 1,560 + 14,400). The create’s ConditionCheck adds 2 units on the athlete table: 1,400/s.',
      },
      {
        label: 'Activity table reads',
        value: 'about 49,000 units a second at peak, 61% of warmed',
        math: 'Feed cards 3,150 pages × 20 × 0.5 = 31,500; activity pages 3,150 × 1 (strongly consistent, under 4 KB for a typical activity) = 3,150; profile pages 1,050 × (0.5 for the index query + 20 × 0.5) ≈ 11,000; feed rebuilds 300,000 a day × up to 200 index queries × 0.5, about 1,000 at peak; processor, matcher and fan-out 3 × 700 = 2,100. ≈ 48,750, warmed to 80,000 with the per-table read quota raised from 40,000 to 100,000.',
      },
      {
        label: 'Athlete table reads',
        value:
          'about 46,000 units a second at peak, 58% of warmed; about 73,700 with every cache cold',
        math: 'Names, at 0.5 units each, eventually consistent: feed cards 3,150 pages × 20 × 0.5 = 31,500 and activity pages 3,150 × 0.5 = 1,575, both planned as if no name came from the cache; board pages 1,575 × 50 × 0.5 = 39,375 uncached, about 11,800 at 70% hits. Profile pages 1,050 × 0.5 = 525; the create’s read of the zones, 700 × 1 = 700. ≈ 46,100. All cold: 31,500 + 1,575 + 39,375 + 525 + 700 ≈ 73,700, under the 80,000 the table is warmed to, with its read quota raised from 40,000 to 100,000.',
      },
      {
        label: 'Processor',
        value: 'about 105 running at peak, 35% of its 300',
        math: '700/s × 0.15 s = 105. At 300 it clears 2,000/s.',
      },
      {
        label: 'Dispatcher',
        value:
          'about 3,500 stream records a second at peak, about a quarter of what its shards clear',
        math: '700 × 5 writes per activity (create, received, processor, matcher claim, matcher final) = 3,500 records, which produce 3 jobs per activity, 2,100 sends a second. A table warmed to 30,000 writes has at least 30 partitions at 1,000 units each, and about one stream shard per partition: about 120 records a second per shard. Planned at 0.2 s per batch of 100, with its sends in batches of 10, a shard clears 500 a second. That is the first day: partitions also split by size, at about 10 GB each, so after five years the 55 TB of rows sit in thousands of partitions and shards, each with a record or two a second at most, and the work becomes up to 3,500 batches a second of a record or two, about 50 ms each, about 175 running at once. The dispatcher is planned at a concurrency of 200.',
      },
      {
        label: 'Matcher fleet',
        value: '58 tasks at peak, at most 60; 39 after a lost zone, at 90%',
        math: '700 × 0.1 s = 70 vCPU. At 60%: 70 ÷ 0.6 ≈ 117 vCPU ÷ 2 ≈ 58 tasks. A zone leaves about 39 × 2 = 78 vCPU: 70 ÷ 78 ≈ 90%, or 780/s at full CPU. 60 tasks at full CPU: 1,200/s.',
      },
      {
        label: 'Cell queries',
        value: '2,800 a second at peak, 14% of warmed; 14,000 with every cache cold',
        math: '700 × 20 cells × 20% misses = 2,800 queries × 1 read unit (about 5 KB eventually consistent). All cold: 700 × 20 = 14,000, under the 20,000 the table is warmed to.',
      },
      {
        label: 'Segment path reads',
        value: 'about 700 units a second',
        math: '700 × 10 candidates × 20% misses = 1,400 items × 0.5 (2 KB, eventually consistent).',
      },
      {
        label: 'Effort writes',
        value: 'about 11,200 units a second at peak, 56% of warmed',
        math: '700 × 8 efforts × 1 unit (200 B) × 2 for the transaction = 11,200, warmed to 20,000. At the cap, 1,200 × 8 × 2 = 19,200.',
      },
      {
        label: 'Best recomputes',
        value: '5,600 a second at peak: about 33,600 read units, 2,240 writes',
        math: '700 × 8 pairs; each reads the best (1 unit, on the bests table) and queries the athlete’s efforts on the segment. After five years there are about 146 billion efforts (10M × 8 × 365 × 5) over 1.5 billion pairs, about 100 per pair, 20 KB, 5 units strongly consistent: 5,600 × 6 = 33,600, of which 28,000 on the efforts table. 40% × 5,600 = 2,240 writes. Activity pages also read their efforts by key: 3,150 × 8 × 0.5 = 12,600 units, so the efforts table serves about 40,600 read units a second at peak, 51% of the 80,000 it is warmed to, with its read quota raised from 40,000 to 100,000. The margin is wide on purpose: the pairs recomputed most often are the ones with the most efforts, and a daily commuter’s pair reaches about 2,500 efforts in five years, 500 KB and about 125 units a query.',
      },
      {
        label: 'Table storage',
        value: 'about 55 TB of activity rows and 29 TB of efforts after five years',
        math: 'Activity rows 18.3B × 3 KB ≈ 55 TB; efforts 146B × 200 B ≈ 29 TB; bests 1.5B × 100 B = 150 GB.',
      },
      {
        label: 'Leaderboard memory',
        value: 'about 225 GB',
        math: '1.5B pairs × about 150 B = 225 GB ≈ 210 GiB. MemoryDB lists maxmemory per node type, about 52.8 GiB for db.r7g.2xlarge, for data and other uses; keeping a quarter of it free as headroom leaves about 39.6 GiB a node: 9 shards × 39.6 ≈ 356 GiB, about 59%. That is about 44% of maxmemory, which is what DatabaseMemoryUsagePercentage reads, so Memory high opens its ticket at 75%, when the headroom starts to be used.',
      },
      {
        label: 'Sorted-set commands',
        value: 'about 30,000 a second at peak',
        math: 'Applies 2,240 + board views 1,575 × 2 + ranks on activity pages, one ZRANK of the athlete per segment, 3,150 × 8 = 25,200 ≈ 30,500, about 3,400 per shard.',
      },
      {
        label: 'Feed fan-out',
        value: '70,000 list commands a second at peak; 35 functions',
        math: '700 × 100 followers. 700 × 0.05 s = 35 of the 100 allowed. Largest author: 1M ÷ 5,000 = 200 pages × about 0.1 s ≈ 20 s.',
      },
      {
        label: 'Follows reads',
        value: 'about 9,400 units a second at peak, 47% of warmed',
        math: 'Fan-out: 700 queries of about 100 followers at about 60 B, 6 KB, 1 unit eventually consistent = 700. Board views, counted as if every one were a friends board: 1,575 × 150 follows from the index by follower, 9 KB, 1.5 units ≈ 2,400. Feed pages, planned at 4 followers-only cards of 20 to check: 3,150 × 4 × 0.5 = 6,300. ≈ 9,400, warmed to 20,000.',
      },
      {
        label: 'Feed memory',
        value: 'about 240 GB, 70% of the usable memory of 8 shards',
        math: '40M lists × 100 entries × 60 B = 240 GB ≈ 224 GiB. 8 × cache.r7g.2xlarge × 52.82 GiB ≈ 423 GiB, of which the default 25% reserve leaves about 317 GiB of maxmemory: 224 ÷ 317 ≈ 70%. An upper bound: many lists hold fewer than 100.',
      },
      {
        label: 'History runs',
        value: 'about 43 million activities a day',
        math: '500/s × 86,400 = 43.2M; a month, 300M, in about a week. All five years, 10M × 365 × 5 ≈ 18.3 billion, would take about 420 days, so runs are scoped.',
      },
      {
        label: 'Retry span of a job',
        value: 'about 24 hours in 100 receives',
        math: '60 + 120 + 240 + 480 = 900 s for the first 4, then 96 × 900 s = 86,400 s; ≈ 87,300 s.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%, about 40 minutes; stats, feed and boards 1% late each',
        math: '28 × 1,440 = 40,320 minutes × 0.1% ≈ 40.',
      },
    ],
    implications: [
      'Reads drive the tables: feed cards alone are 31,500 of the activity table’s 49,000 read units at peak, and as many again on the athlete table for their authors’ names, which is why rows stay at about 3 KB and both read quotas are raised.',
      'Uploads drive the workers, and the queues turn a weekend peak into seconds of backlog. Caps on the processor and the matcher bound the workers’ writes: the efforts table never passes 19,200 units, and the activity table stays under its warmed 30,000 up to about 2.2 times the planned upload peak, after which the API’s uncapped creates are what exceed it.',
      'Each upload is about 100 feed list commands, 8 effort writes and 8 recomputes: fan-out, not matching, is the largest write load, and it lands in memory, not in a table.',
      'The API is 36 tasks where 24 carry the peak, so a zone can go. Deploys start new tasks before stopping old ones: minimum healthy 100% and maximum 150%, 18 new tasks at a time. A task is ready at its first passing health check, because it loads nothing, so a deploy never lowers capacity.',
      'The matcher deploys at maximum 100% and minimum healthy 67%, so a deploy never runs more than the 60 tasks the write cap allows: at peak it stops 19 of 58, keeping the 39 that minimum healthy rounds up to, which clear 780 a second as after a lost zone, and starts their replacements. New tasks start with empty caches, and the cell table is warmed for a whole fleet of cold caches, 14,000 of 20,000 reads.',
      'Lambda functions are regional and lose nothing with a zone. Their reserved concurrency, 300 for the processor and 100 for the fan-out, plus about 200 planned for the dispatcher and a few dozen for the board applier, fit inside the default 1,000 a Region.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. Sign-in is an identity service outside this design. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Activity API',
        service:
          'An Application Load Balancer with AWS WAF in front of Amazon ECS on AWS Fargate: 36 tasks of 1 vCPU, 12 per zone, minimum healthy 100%, maximum 150%',
        why: 'Stateless tasks that create and confirm activities, apply edits, presign uploads and serve the feed, activity pages and leaderboards. A fixed fleet sized for the weekend peak plus a zone; the load balancer serves only this API, so its error ratio is the API’s.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization and MemoryUtilization; WAF BlockedRequests.',
      },
      {
        part: 'Track storage',
        service:
          'Amazon S3, one bucket in S3 Standard, keys raw/{athleteId}/{activityId}; a lifecycle rule that aborts incomplete multipart uploads after 7 days; request metrics on',
        why: 'Presigned PUTs with a SHA-256 checksum let phones upload straight to storage, which refuses a body that does not match. Keys start with random athlete ids, so they spread across prefixes. Objects average 60 KB, below the 128 KB that tiering and infrequent-access classes need to pay off.',
        watch:
          '4xxErrors, 5xxErrors, AllRequests and FirstByteLatency (request metrics); BucketSizeBytes and NumberOfObjects daily.',
      },
      {
        part: 'Activity table',
        service:
          'Amazon DynamoDB, on-demand, key athleteId and activityId, with a local secondary index on athleteId and startTime, keys only, created with the table; warmed to 30,000 writes and 80,000 reads a second with the table’s read quota raised to 100,000; a stream with new and old images; TTL on expiresAt; point-in-time recovery on',
        why: 'The state of every activity, written only by conditional writes. Its stream is what starts every job, so nothing has to publish. The athlete key makes the zone job’s strongly consistent query possible; the local index serves profile pages and feed rebuilds without a second table, and an athlete’s 10,000 activities are about 30 MB, far under the 10 GB a key may hold with a local index. Point-in-time recovery is what the export for history runs needs.',
        watch:
          'ThrottledRequests per operation, ReadThrottleEvents, WriteThrottleEvents, ConsumedReadCapacityUnits, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict and SuccessfulRequestLatency.',
      },
      {
        part: 'Athletes and follows',
        service:
          'Amazon DynamoDB, on-demand: athletes with a stream, warmed to 80,000 reads a second with the table’s read quota raised to 100,000, and follows keyed by followee and follower with a global secondary index by follower, warmed to 20,000 reads a second',
        why: 'The athlete row holds the zones and zonesSeq that every creation checks; its stream starts the zone jobs. It also gives the names on feed cards, activity pages and boards, the largest read load after the activity rows, sized for every name cache cold. Follows serve the fan-out (by followee) and friends boards and feed checks (by follower).',
        watch: 'ThrottledRequests, ConsumedReadCapacityUnits and ConsumedWriteCapacityUnits.',
      },
      {
        part: 'Dispatcher',
        service:
          'AWS Lambda with DynamoDB Streams event source mappings on the activity and athlete tables: batch size 100, retries until records expire, and an Amazon SQS skipped-records queue',
        why: 'Compares old and new images and sends process, zone, match and fan-out jobs. It tries a record that throws a second time inside the same invocation, so no count of tries is kept between invocations, and then skips it by writing its key to the skipped-records queue, only when it is the only failing record of its batch; otherwise the batch fails and the shard waits. For an uploading row that TTL removed it cleans up the file: it puts the row back in state expired, only if no row exists or the row is already expired, deletes raw/{athleteId}/{activityId}, and then deletes the row if it is still expired. While that row exists the API answers 503 to a create or a complete, so the cleanup cannot delete a file that a new upload under the same id has confirmed; a cleanup that is interrupted is repeated when the stream delivers the record again.',
        watch: 'IteratorAge, Errors, Duration, Throttles and ConcurrentExecutions.',
      },
      {
        part: 'Job queues',
        service:
          'Amazon SQS standard queues: process, live match, history match and fan-out, each with a default visibility of 3 minutes, 4 days of retention and a redrive after 100 receives to a dead-letter queue kept 14 days',
        why: 'Each job retries on its own. Workers set its visibility before they start, 60 seconds doubling to 15 minutes, so a throttle or an outage of a downstream store delays jobs for about a day before any is parked, instead of failing healthy work.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible and NumberOfMessagesSent on each queue; ApproximateNumberOfMessagesVisible on each dead-letter queue.',
      },
      {
        part: 'Processor',
        service:
          'AWS Lambda, 1,769 MB, 30-second timeout, SQS event source mapping with batch size 1, maximum concurrency 300 and reserved concurrency 300; the queue’s visibility timeout is 3 minutes',
        why: 'Short, stateless jobs that scale with the queue and stop at a cap the tables are sized for. It also runs zone jobs, one query page of up to 1 MB, about 300 activities, per invocation, with a continuation job for the next page.',
        watch:
          'Errors, Duration, Throttles and ConcurrentExecutions. Custom: StatsReady, StatsLate, JobAttempts and JobAttemptsFailed.',
      },
      {
        part: 'Segment matcher',
        service:
          'Amazon ECS on AWS Fargate, tasks of 2 vCPU and 8 GB, target tracking on ECSServiceAverageCPUUtilization at 60%, 9 to 60 tasks, maximum 100% and minimum healthy 67%',
        why: 'Long-lived tasks keep the cell cache (10 minutes) and the path cache (an hour) warm. Each polls the live match queue and turns to the history queue only when the live one is empty. The maximum of 60 is the cap that keeps effort writes inside the table’s warmed level.',
        watch:
          'ECS CPUUtilization and RunningTaskCount (Container Insights). Custom: BoardJobs, BoardJobsLate, JobAttempts, JobAttemptsFailed, HandedBack (jobs an older task returned for a newer one, normally only during a deploy), cache hit rates and efforts per activity.',
      },
      {
        part: 'Segment index',
        service:
          'Amazon DynamoDB, on-demand: segments, and segment cells keyed by cellId and segmentId, warmed to 20,000 reads a second',
        why: 'Key lookups by cell return a cell’s candidates in one query, and a batch read returns paths. Eventually consistent reads are enough behind a 10-minute cache.',
        watch: 'ConsumedReadCapacityUnits, ReadThrottleEvents and SuccessfulRequestLatency.',
      },
      {
        part: 'Efforts and bests',
        service:
          'Amazon DynamoDB, on-demand: efforts keyed by segmentId#athleteId and effortId, warmed to 20,000 writes and 80,000 reads a second with the table’s read quota raised to 100,000; bests keyed by segmentId and athleteId, with a stream of new images and point-in-time recovery on for its exports',
        why: 'Efforts of one athlete on one segment share a partition key, so a strongly consistent query returns them all for the recompute. Bests are the truth of every board and their stream feeds the applier.',
        watch:
          'WriteThrottleEvents, ReadThrottleEvents, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict and WriteKeyRangeThroughputThrottleEvents.',
      },
      {
        part: 'Board applier',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the bests table: batch size 100, retries until records expire, no skipping',
        why: 'Applies each best to its segment’s sorted set through a script that compares seqs, and also to a segment’s fresh keys while a rebuild marker, which shares the segment’s hash tag, exists. It has no other logic, so a failing batch means the store is unreachable, and it waits rather than skips.',
        watch: 'IteratorAge, Errors, Duration and Throttles.',
      },
      {
        part: 'Leaderboards',
        service:
          'Amazon MemoryDB, 9 shards of db.r7g.2xlarge with one replica each, across zones; keys b:{segmentId} (sorted set) and s:{segmentId} (seq hash)',
        why: 'Ranks, pages and ZMSCORE for friends boards in milliseconds, with writes acknowledged after a multi-zone log, so a failover keeps every applied change. The braces put a segment’s two keys in one slot, which a script needs.',
        watch:
          'EngineCPUUtilization, DatabaseMemoryUsagePercentage, CurrConnections and EvalBasedCmds per node.',
      },
      {
        part: 'Fan-out',
        service:
          'AWS Lambda, 50-second timeout, SQS event source mapping with batch size 1, maximum concurrency 100 and reserved concurrency 100',
        why: 'Reads followers in pages of 5,000 and pipelines a script per follower that adds to a list only if it exists.',
        watch:
          'Errors, Duration and ConcurrentExecutions. Custom: FeedReady, FeedLate, JobAttempts and JobAttemptsFailed.',
      },
      {
        part: 'Feed lists',
        service:
          'Amazon ElastiCache for Valkey, cluster mode, 8 shards of cache.r7g.2xlarge (52.82 GiB, about 39.6 GiB of maxmemory after the default 25% reserve), one primary and two replicas each across zones, Multi-AZ with automatic failover, volatile-lru eviction',
        why: 'A sorted set of 100 keys per reader with a 30-day expiry refreshed on every read. Losing an entry costs a card, never privacy, since pages read rows; under memory pressure the least recently read lists go and are rebuilt on return.',
        watch:
          'EngineCPUUtilization, DatabaseMemoryUsagePercentage, Evictions, CurrConnections and ReplicationLag per node.',
      },
      {
        part: 'Reprocess runner',
        service:
          'An Amazon ECS task on AWS Fargate, started by hand, reading a DynamoDB export to Amazon S3 and writing a checkpoint object',
        why: 'Finds work without reading table capacity and paces it. It also replays activities whose processing is behind after an incident.',
        watch: 'Custom: jobs sent, checkpoint position, and the history queue’s depth.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on the load balancer, IAM roles per part, encryption at rest with AWS KMS keys for the tables and S3 managed keys for the bucket, AWS CloudTrail',
        why: 'Presigned URLs allow one object key and one checksum for an hour, and only the API signs them. Raw files are deleted only by the processor, by the API for an activity that is still uploading, before it removes the row, and by the dispatcher for an upload whose row expired; only the matcher writes efforts and bests, and only the applier writes the sorted sets.',
        watch: 'WAF BlockedRequests per rule, and CloudTrail events for role and key changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is counted by the worker that finishes the job and backed by its queue’s own metrics, so a dead worker is seen by something that is not itself.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'A single S3 PUT stores up to 5 GB. A multipart upload has parts of 5 MiB to 5 GiB, the last part smaller, and up to 10,000 parts.',
      'S3 refuses a PUT or a part whose body does not match the checksum sent with it, with BadDigest. HeadObject with checksum mode returns the SHA-256 only when one was uploaded with the object.',
      'A presigned URL signed with Signature Version 4 is valid for at most 7 days, and one signed with temporary credentials stops working when they expire, so the API signs with credentials that outlive the hour it grants.',
      'S3 supports at least 3,500 writes and 11,000 reads a second per prefix, and returns a stored object to every read that starts after its PUT succeeded. AbortIncompleteMultipartUpload removes the parts of uploads left incomplete, never objects.',
      'S3 Intelligent-Tiering does not monitor or move objects under 128 KB, and Standard-IA and Glacier Instant Retrieval bill a smaller object as 128 KB.',
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second. A strongly consistent read costs 1 unit per 4 KB, an eventually consistent one half. A new on-demand table sustains 4,000 writes and 12,000 reads a second, so the busy tables are warmed; the default on-demand quota is 40,000 read and 40,000 write units a second per table, adjustable.',
      'TransactWriteItems takes up to 100 actions over tables of one account and Region, no two on the same item, up to 4 MB in all. Every action, ConditionCheck included, costs two writes per KB, even when the transaction is cancelled. That is why an effort transaction holds at most 99 efforts and the row update.',
      'A local secondary index is created with its table and cannot be added later; it can be read strongly or eventually consistently, a table may have five, and with one every partition key value is limited to 10 GB across the table and its local indexes, stored in one partition. A global secondary index is eventually consistent and cannot be read with ConsistentRead; an update that changes neither its keys nor its projected attributes does not write it. The zone job therefore queries the base table by athlete.',
      'DynamoDB Streams keep records 24 hours; each change appears once in the stream, in order per item, and a consumer still receives it at least once. An event source mapping retries a failed batch until its records expire by default. ReturnValuesOnConditionCheckFailure returns the item on a failed condition and consumes no read units.',
      'TTL deletes expired items typically within a few days; such deletes appear in the stream with userIdentity of type Service, which is how the dispatcher tells an expired upload, whose file it cleans up, from a delete by the API. A row past expiresAt can therefore still be found by a retry, which starts a new upload and moves expiresAt ahead.',
      'An SQS message is at most 1 MiB; jobs are under 1 KB. Visibility can be set per message with ChangeMessageVisibility, up to 12 hours from the first receive. A redrive policy moves a message after 1 to 1,000 receives, and a dead-letter message keeps its first enqueue time.',
      'ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted, so a queue’s age goes blind to retrying jobs; Jobs failing and the late counts cover them, and dead-letter queues are watched by visible messages. SQS metrics come once a minute, and an idle queue can take up to 15 minutes to report again.',
      'Lambda allows 1,000 concurrent executions a Region by default, adjustable. An SQS event source mapping’s maximum concurrency is between 2 and 1,000, and the queue’s visibility timeout must be at least the function’s timeout. A function gets one vCPU at 1,769 MB, and a timeout of up to 30 minutes.',
      'MemoryDB stores a write in a Multi-AZ transaction log before acknowledging it, fails over to a consistent replica, and its replicas are eventually consistent. It lists a maxmemory per node type, about 52.8 GiB for db.r7g.2xlarge, and DatabaseMemoryUsagePercentage is used memory over that maxmemory; it has no reserved-memory setting, so the quarter kept free here is a planning margin. Its metrics are per node.',
      'ElastiCache sets aside reserved-memory-percent, 25% by default, of each node’s memory for non-data use; maxmemory is the rest, and DatabaseMemoryUsagePercentage is measured against it. ElastiCache metrics are per node; EngineCPUUtilization is the one to watch on nodes with more than 2 vCPUs. Replication to replicas is asynchronous, so a failover can lose the last writes, and failover events are delivered through SNS.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator. With registered targets that are all unhealthy, the load balancer routes to them anyway, so those 502s are counted in RequestCount too.',
      'ECS maximumPercent counts running, pending and stopping tasks and rounds down, and minimumHealthyPercent rounds up. Fargate tasks of 2 vCPU take 4 to 16 GB.',
      'A CloudWatch alarm reads more data points than its evaluation periods, its evaluation range, so delays caused by missing data are written here as a few minutes. Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0).',
    ],
  },
  slos: [
    {
      objective: 'Activity API',
      target: '99.9% answered within 300 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count) for errors, each count read as zero when absent, and TargetResponseTime for latency. The denominator includes the 5xx the load balancer answers itself, so with every task deregistered the ratio is 100%, not missing; with targets registered but all unhealthy the load balancer fails open and their 502s count on both sides, so the ratio can read lower, though still far above the threshold. A minute with no data at all counts as failed. Uploads of bytes to S3 are not in it.',
    },
    {
      objective: 'Stats ready',
      target: '99% within 30 seconds of the upload or edit, over 28 days',
      measure:
        'Published every minute by the processor as two counts with no dimensions: StatsReady, jobs whose processedSeq write succeeded, and StatsLate, those more than 30 seconds after the row’s changedAt. A job that fails its last receive is counted late before it goes; a minute with no data counts as all late, since uploads never stop.',
    },
    {
      objective: 'Feed lists',
      target:
        '99% of activities in followers’ lists within 2 minutes of the upload or edit, over 28 days',
      measure:
        'Published by the fan-out as FeedReady and FeedLate, counted when a job’s last page is written, against the row’s changedAt. A job that fails its last receive is counted late; a minute with no data counts as all late.',
    },
    {
      objective: 'Leaderboards',
      target:
        '99% of uploads and edits applied to the bests within 5 minutes of the change, over 28 days',
      measure:
        'Published by the matcher for live jobs as BoardJobs and BoardJobsLate, counted when the job’s final write succeeds, against changedAt, so removals count like new efforts; for a zone change the zone job sets changedAt to the athlete’s zonesChangedAt, so the clock starts at the athlete’s change. A job that fails its last receive is counted late, and a job an older task hands back during a deploy is counted when a newer task finishes it; a minute with no data counts as all late. The last hop, the applier, normally adds a second and is guarded by its own iterator age.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.04% in 2 of the last 3 windows or above 0.04% over a 6-hour period, a missing ratio counted as breaching; or p99.95 TargetResponseTime above 250 ms in one window',
      meaning:
        'Requests fail or are slow: tasks down, a table throttling, or a cache failing over. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 250 ms is tighter than 300. The quietest hours still bring about 300,000 requests in 5 minutes, so a single 5xx cannot page. It returns to OK once the windows it reads are back under both thresholds.',
    },
    {
      name: 'API capacity',
      metric:
        'HealthyHostCount of the API target group, summed over the three zones, below 30 for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'At least 7 of 36 tasks are out: the peak needs 24 and a lost zone leaves 24, so this pages on a zone loss, or on 7 or more tasks lost anywhere, before the peak runs out of room. A deploy starts new tasks before stopping old ones and does not lower the count. It returns to OK once 30 or more are healthy again.',
    },
    {
      name: 'Stats late',
      metric:
        'Custom, from the processor: StatsLate / StatsReady above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or SQS ApproximateAgeOfOldestMessage on the process queue above 120 s for 5 consecutive 1-minute periods, missing data not breaching',
      meaning:
        'Stats come late: the processor is throttled, at its cap, or failing. The slow clause keeps every 6-hour period at or under 0.5%, half the 1% the objective allows. The queue clause, at 120 s so that a job on its first 60-second retry does not trip it, is the independent signal when the processor stops, and a job on its second retry, between 120 and 180 s old until its third receive hides it from the metric, could hold it for 5 periods only if twice-failed jobs arrived every minute, which Jobs failing shows first: the queue publishes it, and jobs nobody takes keep it reporting. It returns to OK once every clause is under its threshold.',
    },
    {
      name: 'Feed late',
      metric:
        'Custom, from the fan-out: FeedLate / FeedReady above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or SQS ApproximateAgeOfOldestMessage on the fan-out queue above 90 s for 5 consecutive 1-minute periods, missing data not breaching',
      meaning:
        'Activities reach followers late: the feed cache is failing over or full, or the fan-out is throttled. Same arithmetic as Stats late against the 1% budget. It returns to OK once every clause is under its threshold.',
    },
    {
      name: 'Boards late',
      metric:
        'Custom, from the matcher: BoardJobsLate / BoardJobs above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or SQS ApproximateAgeOfOldestMessage on the live match queue above 120 s for 5 consecutive 1-minute periods, missing data not breaching',
      meaning:
        'Efforts and removals reach the boards late: the fleet is at its cap of 60, the tables throttle, or tasks fail. The slow clause keeps every 6-hour period at or under 0.5%. A dead fleet is caught by the queue clause, from a metric the matcher does not publish. It returns to OK once every clause is under its threshold.',
    },
    {
      name: 'Jobs failing',
      metric:
        'Custom, from the processor, the matcher and the fan-out, all publishing into one pair of metrics with no dimensions: JobAttemptsFailed / JobAttempts above 5% for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Workers fail and retry: a store refuses or throttles, or a bad deploy. This is the alarm that sees retrying jobs, which queue ages leave out after the third receive, long before any is late enough to count. Silence is covered by the late alarms. It returns to OK a few minutes after the failure share falls under 5%.',
    },
    {
      name: 'Dispatcher behind',
      metric:
        'Lambda IteratorAge Maximum for the dispatcher above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Changes wait in the activity or athlete stream, so nothing new is processed, matched or fanned out. Records arrive every second at any hour, so silence means the function is not being invoked. It pages about a day before records could leave the stream, and returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Applier behind',
      metric:
        'Lambda IteratorAge Maximum for the board applier above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Bests are right but the sorted sets lag: MemoryDB is failing over, full or unreachable. Best changes arrive every second at any hour, so silence means it is not invoked. It returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on each dead-letter queue and on the skipped-records queue, one alarm each, Maximum over 5 minutes; and a page when the skipped-records queue’s NumberOfMessagesSent passes 5 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'A job gave up after about 24 hours, or a stream record was skipped. The visible-message alarms are tickets: a dead-letter message must be redriven within about 13 days, since it keeps its first enqueue time and is deleted 14 days after it; a skipped record needs a fix and a replay. More than 5 skips in 5 minutes means a bug, not one bad record, and pages. These queues sit idle, so the alarms can lag by up to 15 minutes. Each returns to OK once its queue is emptied, or a 5-minute period passes with no more than 5 skips.',
    },
    {
      name: 'Tables throttled',
      metric:
        'DynamoDB ReadThrottleEvents and WriteThrottleEvents on the activity, athlete, efforts, bests and segment cell tables, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'A table passed its warmed level or a partition its limit, usually a surge above the plan or every matcher or name cache cold at once. Workers retry with their delays, so this shows as late work rather than errors. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Memory high',
      metric:
        'DatabaseMemoryUsagePercentage, Maximum over the nodes through metric math: above 75% on any MemoryDB node, or above 80% on any feed cache node, for 15 consecutive 1-minute periods; one alarm each; missing data counts as not breaching',
      meaning:
        'A ticket. Boards grow with athletes and segments and need shards added well before the store refuses writes; the feed cache would start evicting lists, which only costs rebuilds. Each returns to OK a few minutes after usage falls under its threshold.',
    },
  ],
  evolution: {
    mvp: 'One API and one worker fleet: uploads under the phone’s id straight to storage with a checksum, a process job from the table’s stream, cleaning, the cell index with gates and the path check, efforts and bests in tables, and leaderboards read from the bests through an index ordered by time. Present from day one because they are hard to add once data exists: the athlete and phone id as the key, raw files never changed, editSeq with conditional writes, deterministic effort ids and bests recomputed from efforts. Left out at first: multipart resume, the sorted sets, the feed lists (a feed pulled at read for a small user base), the matcher caches, the history runner and zone jobs.',
    atScale: [
      'At 10x uploads, 7,000 a second at peak: the activity and efforts tables need about 154,000 and 112,000 write units a second, so their quotas and warm throughput are raised; the matcher fleet grows to about 580 tasks and its cap with it.',
      'At 10x readers, feed cards would need about 315,000 read units a second. Cards move into a cache keyed by activity and editSeq, so an edit is a new key, never a stale value, and the row read shrinks to a check of editSeq; the authors’ names, as many units again, move to a shared cache with the same 5-minute bound.',
      'At 10x followers for large authors, a million-follower fan-out becomes minutes: authors above about 100,000 followers are merged in at read time instead.',
      'As pairs collect more than five years of efforts, the recompute’s query keeps growing: efforts move to a new table with a local index on elapsed time that holds only ranked efforts, filled by a backfill, so a recompute reads the fastest one and not the whole pair.',
      'At 100x, athletes are homed in several Regions, each with its own pipeline; bests flow to one Region that owns the global boards.',
    ],
    firstBottleneck:
      'The feed. Each upload is about 100 list commands and each page 20 row reads, 70,000 commands and 31,500 read units a second at peak, plus as many again for the authors’ names, and both grow with followers as well as with activities. Matching grows only with uploads, apart from the recompute’s query, which grows slowly with the years of efforts per pair.',
    avoided: [
      'Streaming points live. Worth it only with live tracking for spectators, which is out of scope.',
      'A spatial database for matching. The cell table and the precise check need no shared query engine; worth it for ad hoc geographic queries such as heat maps.',
      'A stream processing cluster. Queues and functions keep each step retryable on its own.',
      'An outbox and a relay. The table’s stream makes the commit the only step.',
      'A sorted set per reader for friends boards. One ZMSCORE over the follow list is enough at 150 follows.',
      'Pulling large authors at read time. Pushing to live lists costs about 20 seconds for a million followers; worth adding at 10x.',
      'Snapping tracks to a road map. Smoothing is enough for stats and matching; worth it for navigation.',
      'A scheduled rebuild of every board. The recompute on each change keeps them right, and a rebuild of one segment from its bests is a repair run by hand.',
    ],
  },
};
