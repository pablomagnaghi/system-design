import type { Design } from '../types';

export const adClickAggregator: Design = {
  slug: 'ad-click-aggregator',
  title: 'Ad click aggregator',
  summary:
    'Send every user on to the advertiser at once, log the click without making the redirect wait, and give advertisers click counts per ad and minute that are seconds behind, each click counted one time by its click id, with every hour and day later replaced by an exact count rebuilt from the raw clicks.',
  difficulty: 'Hard',
  minutes: 16,
  requirements: {
    functional: [
      'When a user clicks an ad, answer with a redirect to the advertiser’s page and log the click. The link carries a signed token with the click id, the ad, the campaign, the advertiser, the destination and the time the ad was shown.',
      'Count billable clicks per ad and per campaign, per minute, with a breakdown by country and by device.',
      'Let an advertiser query its own ads and campaigns by minute (ranges up to 24 hours), by hour (up to 31 days) or by day (up to 400 days), grouped by country or by device.',
      'Count a click one time per click id, and leave out clicks on a token older than an hour and clicks from known crawlers.',
      'Replace the provisional counts of every hour and day with exact ones computed from the raw clicks, and say on every answer which parts are exact.',
      'Recount any closed range from the raw clicks after a bug: a backfill.',
    ],
    nonFunctional: [
      '1.728 billion clicks a day: 20,000 a second on average, 60,000 at peak, and one ad at up to 24,000 a second during a campaign launch.',
      'The redirect never waits for the click to be logged or counted: 99.9% answered within 50 ms and without a 5xx, about 8 ms at p95.',
      'Logging is asynchronous and 99.99% of redirected clicks reach the log. A click that never reaches the log is never billed.',
      'Freshness: a minute’s counts are queryable within 90 seconds of its end in 99.5% of the minutes of 28 days, normally within about 30 seconds.',
      'Exact counts: an hour is normally exact about 35 minutes after it ends; in 99% of the minutes of 28 days, no hour that ended more than 3 hours ago is still provisional.',
      'Agreement: outside hours recorded with an archive gap, a provisional count is not above the exact one while the stream job runs correct code, and is below it only by clicks that arrived too late and rows the sink skipped, both counted. In 99% of reconciled hours the 1,000 largest ads differ by at most 0.1% in total.',
      'Queries: 300 a second at peak, 99.9% answered within 500 ms and without a 5xx.',
      'Raw clicks are kept 400 days, minute rows 30 days, hour rows 90 days and day rows 3 years.',
    ],
    outOfScope: [
      'Choosing which ad to show (the auction) and logging impressions. The ad server signs the click token; this design only verifies it.',
      'Click-fraud models. The only filters are the signature, the token’s age, a list of known crawler user agents, one billable click per click id and a rate rule per source address at the load balancer.',
      'Conversions, unique users and reach. A click event carries no user id and no address.',
      'Grouping by country and device at once, grouping across advertisers, and arbitrary queries. Analysts work on the raw archive.',
      'Invoicing itself. Billing reads the exact day counts through the same API.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Click token',
      description:
        'Made by the ad server for each ad it shows: clickId (16 random bytes, one per ad shown), adId, campaignId, advertiserId, the destination URL, issuedAt, the signing key id and an HMAC signature. It is the whole path of the click link.',
    },
    {
      name: 'Click event',
      description:
        'What the click service logs: clickId, adId, campaignId, advertiserId, issuedAt, clickedAt (the click service’s clock), country, device and status (billable, expired or crawler). No address and no user id. The log adds the partition, the offset and the append time. Immutable.',
    },
    {
      name: 'Counter key',
      description:
        'An advertiser and an ad, or an advertiser and a campaign: adv-5#ad#ad-42 or adv-5#cmp#cmp-9. Every billable click adds 1 to two keys, its ad and its campaign.',
    },
    {
      name: 'Minute row',
      description:
        'Partition key: the counter key. Sort key: m#2026-11-23T12:07. clicks, byCountry and byDevice maps, exact (false from the stream job, true only after a backfill) and an expiry 30 days out. About 200 bytes on average and at most about 3 KB.',
    },
    {
      name: 'Hour and day rows',
      description:
        'Same partition key, sort key h#2026-11-23T12 or d#2026-11-23, the same counts and maps, exact = true, runAt and an expiry of 90 days or 3 years. Hours and days are UTC; a client that wants a day in another time zone sums hour rows. Written only by the batch job. About 1.5 KB and 2.5 KB on average, 2 and 3 write units.',
    },
    {
      name: 'Progress row',
      description:
        'In the same table under partition key progress: one row per sink task with closedThrough, the newest minute whose on-time counts it has written, and one row exact with exactThrough, the end of the newest hour up to which every hour is exact, and daysThrough, the end of the newest day with day rows. A deploy that lowers the job’s parallelism first sets every remaining row to the lowest closedThrough of all rows, then deletes the rows of sink tasks that no longer exist, so the minimum never jumps forward. The query API expects one row per task at the current parallelism and treats a missing row as the lowest value, so a task added by a larger parallelism holds the minimum back until it writes its row.',
    },
    {
      name: 'Archive object',
      description:
        'A columnar file of raw events from one partition, named by the first and last offset it holds and filed under the append hour of its first record. Each row keeps its partition, offset and append time. Kept 400 days.',
    },
    {
      name: 'Exact hour counts',
      description:
        'Per hour, counter key, country and device: the billable clicks, written by one batch run under its own prefix, with a pointer object per hour naming the run that holds the current counts.',
    },
    {
      name: 'Checkpoint',
      description:
        'A consistent copy of the stream job every 60 seconds: the offset of every partition with every seen click id, every open window and the grouping tables, all as of the same point in the log.',
    },
  ],
  api: [
    {
      method: 'GET',
      path: '/c/{token}',
      description:
        'Verifies the signature and answers 302 to the destination in the token, with Cache-Control: no-store, before the click is logged. A token that fails verification gets a 404 and is not logged. The click id inside the token is the idempotency key: a double click, a retry or the back button repeats the same id, every copy is redirected and logged, and one is counted.',
    },
    {
      method: 'GET',
      path: '/v1/ads/{adId}/clicks?from=&to=&granularity=minute|hour|day&groupBy=country|device',
      description:
        'The advertiser comes from its session token and is part of the key read, so no other advertiser’s ad can be named. Returns one row per minute, hour or day with clicks and the chosen breakdown, an exact flag per row, closedThrough (minutes after it may still be missing on-time clicks) and exactThrough. A range over the limit of its granularity gets a 400, a missing or invalid session token a 401, and an ad the advertiser does not own an empty 200, the same as an ad with no clicks, because its key has no rows. Read only, so a retry is harmless.',
    },
    {
      method: 'GET',
      path: '/v1/campaigns/{campaignId}/clicks?from=&to=&granularity=minute|hour|day&groupBy=country|device',
      description: 'The same for a campaign, from the campaign’s own counter key.',
    },
    {
      method: 'internal',
      path: 'StartJobRun reconcile --from <hour> --to <hour> [--minutes] [--allow-gap]',
      description:
        'A backfill started by a person: the batch job recounts the closed range from the archive and writes exact minute, hour and day rows under a newer runAt. With --allow-gap, a person accepts a gap the log can no longer fill, for every hour whose completeness check spans it: the gap’s hour and the next, and the hour before when the gap is in the first 5 minutes of its hour. Those hour rows record the gap.',
    },
  ],
  dataFlow: [
    'A click hits the click service, which verifies the token, answers 302 and hands the event to an asynchronous producer that appends it to a log partitioned by click id.',
    'A stream job keeps the first billable copy of each click id, groups a second of clicks before the shuffle, and counts per counter key in one-minute event-time windows with a watermark and 5 minutes of allowed lateness.',
    'Each window writes its full count as a minute row, under a condition that the row is provisional and not larger, and each sink task then moves its progress row forward.',
    'The query API reads minute, hour and day rows by counter key and range and says which parts are exact.',
    'An archiver copies the log to object storage and moves its position only after a file is stored.',
    'Every hour a batch job checks the archive is complete, recounts the hour with the same rules, writes exact hour rows, moves exactThrough forward, and writes the day rows of the oldest whole exact day that has none.',
  ],
  highLevel: {
    label: 'Redirect a click, count it and reconcile it',
    intro:
      'Start with clicks counted on the redirect path and watch them slow every click down. Then the design grows a piece at a time: a redirect that waits for nothing, an asynchronous log, deduplication by click id, event-time minute windows, a campaign launch that skews one task until clicks are grouped before the shuffle, minute rows written with a condition, the query side, a crash and its replay, and the archive and hourly batch that make the counts exact. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Users and readers', bottom: 'Exact path' },
    nodes: [
      { id: 'user', title: 'User', detail: 'Clicks an ad', column: 0, row: 'middle' },
      {
        id: 'click',
        title: 'Click service',
        detail: 'Verify, 302, log',
        column: 1,
        row: 'middle',
      },
      {
        id: 'site',
        title: 'Advertiser site',
        detail: 'Landing page',
        column: 1,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'log',
        title: 'Click log',
        detail: '32 partitions',
        column: 2,
        row: 'middle',
        appearsAt: 2,
      },
      {
        id: 'job',
        title: 'Stream job',
        detail: 'Dedup, minute counts',
        column: 3,
        row: 'middle',
        appearsAt: 3,
      },
      {
        id: 'ckpt',
        title: 'Checkpoints',
        detail: 'Offsets and state',
        column: 3,
        row: 'top',
        appearsAt: 8,
      },
      {
        id: 'table',
        title: 'Counts table',
        detail: 'Minute, hour, day rows',
        column: 4,
        row: 'middle',
      },
      {
        id: 'api',
        title: 'Query API',
        detail: 'Ranges, breakdowns',
        column: 5,
        row: 'middle',
        appearsAt: 7,
      },
      {
        id: 'adv',
        title: 'Advertisers',
        detail: 'Dashboards, billing',
        column: 5,
        row: 'top',
        appearsAt: 7,
      },
      {
        id: 'archive',
        title: 'Raw archive',
        detail: 'Files by offset',
        column: 2,
        row: 'bottom',
        appearsAt: 9,
      },
      {
        id: 'batch',
        title: 'Hourly batch',
        detail: 'Exact hours, days',
        column: 3,
        row: 'bottom',
        appearsAt: 10,
      },
    ],
    edges: [
      ['user', 'click'],
      ['click', 'site', '302'],
      ['click', 'table'],
      ['click', 'log'],
      ['log', 'job'],
      ['job', 'table'],
      ['job', 'ckpt'],
      ['adv', 'api'],
      ['api', 'table'],
      ['log', 'archive'],
      ['archive', 'batch'],
      ['batch', 'table'],
    ],
    edgeStages: [
      { edge: ['click', 'table'], stages: [0] },
      { edge: ['job', 'table'], stages: [6, 7, 8, 9, 10] },
    ],
    stages: [
      {
        title: 'Counting on the click path',
        narration:
          'The simplest version adds one to a counter row per ad in a database and only then answers the redirect. A campaign takes off, thousands of clicks a second update the same row, the writes queue behind each other and the redirect waits behind them: users see a slow page and some clicks time out, so they are neither redirected nor counted.',
        tradeoff:
          'Counting in the request is easy to reason about, but it ties every user’s redirect to the slowest write in the system, and the contention is on one row, so a bigger database does not help. There are also no raw clicks left to recount when a counter is wrong. The counting has to leave the path the user waits on.',
        nodes: ['user', 'click', 'table'],
        travel: [
          ['user', 'click'],
          ['click', 'table'],
        ],
        short: 'Slow clicks',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '900 ms',
          errorRate: '3%',
          alerts: ['p95Latency', 'errorRate'],
        },
        load: { click: 90, table: 100 },
        traffic: [{ edge: ['user', 'click'], kind: 'failed' }],
      },
      {
        title: 'Redirect first, from the token alone',
        narration:
          'The ad link is /c/ followed by a token the ad server signed when it showed the ad: the click id, the ad, the campaign, the advertiser, the destination and issuedAt. The click service checks the HMAC with a key it holds in memory, reads the destination from the token and answers 302 with Cache-Control: no-store. It reads no store and calls nothing before it answers. A token that fails the check gets a 404, so the service cannot be used to send people to an address of someone else’s choosing.',
        tradeoff:
          'Putting the destination in the signed token removes every lookup from the redirect, which is why it stays at about 8 ms. The cost is a longer link and a destination fixed when the ad was shown: an advertiser who changes the landing page sends new clicks there only on ads shown after the change. Old tokens keep the old destination for as long as they are clicked, and stop being billable after an hour.',
        nodes: ['user', 'click', 'site'],
        travel: [
          ['user', 'click'],
          ['click', 'site'],
        ],
        short: 'Redirect',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [{ label: 'Per click task', value: '1,333/s' }],
        },
        load: { click: 53 },
      },
      {
        title: 'Log asynchronously, in the background',
        narration:
          'After the 302 is on its way, the task hands the event to a Kafka producer and does not wait for it. The producer batches events for 5 ms, sends them with acks=all to a log of 32 partitions picked by a hash of the click id, and is idempotent, so its own retries do not write a record twice. Its buffer holds 128 MB, send never blocks, and an event that is not acknowledged within 120 seconds, or finds the buffer full, is given up and counted in ClickEventsDropped: dropped or unconfirmed, since an append whose acknowledgement was lost may still be in the log, and then both paths count it. The event records clickedAt from the task’s clock, the country from an in-memory lookup of the address, and the device from the user agent; the address itself is not kept.',
        tradeoff:
          'The redirect cannot be slowed or broken by the log, which is the requirement. The price is a loss window: a task that dies takes the events still in its buffer, normally the last 15 ms or so of its clicks, about 20, and a log that stalls for more than 2 minutes makes every task drop. Those clicks were redirected and are never billed, which errs in the advertiser’s favour, and the drops that a live task sees are counted so the loss is a number.',
        nodes: ['click', 'log'],
        travel: [['click', 'log']],
        short: 'Async log',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Log in', value: '18 MB/s' },
            { label: 'Per partition', value: '1,875/s' },
          ],
        },
        load: { click: 53, log: 30 },
      },
      {
        title: 'Keep the first billable copy of each click id',
        narration:
          'A stream job of 16 tasks reads the log. It first drops events whose status is expired or crawler, then routes each billable event by click id to the task that owns that id. That task keeps the ids it has seen; the first copy goes on to be counted, and every later copy with the same id, from a double tap, a reload or a retry, is a duplicate and is dropped. An id is forgotten when the watermark passes its issuedAt plus 70 minutes, because a token older than an hour is never billable.',
        tradeoff:
          'Partitioning the log by click id puts every copy of a click in the same partition, so first means the lowest offset, the same answer for the stream and for the batch job that reads the archive. The status was decided by the click service and stored in the event, so no reader applies its own clock. The cost is state: up to about 252 million ids at a sustained peak, about 16 GB, 1 GB per task.',
        nodes: ['log', 'job'],
        travel: [['log', 'job']],
        short: 'Dedup',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Per job task', value: '3,750/s' },
            { label: 'Ids in state', value: '≤ 252M' },
          ],
        },
        load: { log: 30, job: 25 },
      },
      {
        title: 'Event-time minute windows',
        narration:
          'Each counted click adds 1 to two counter keys, its ad and its campaign, in the one-minute window of its clickedAt, with the country and the device. The watermark is computed per partition, 10 seconds behind the newest clickedAt read from it, and the job uses the lowest of them; a partition with no records for 60 seconds is marked idle and stops holding it back. When it passes the end of a minute, that minute’s windows fire with their full counts. A click that arrives later but within 5 minutes of allowed lateness is added to its own minute and the window fires again with the new total.',
        tradeoff:
          'Event time puts a click in the minute it happened, the same minute the batch job will use. A record reaches the log at most about 2 minutes after its clickedAt or not at all, because of the producer’s 120-second limit, so 5 minutes of lateness covers every logged record while the job keeps reading every partition; the cost is that window state stays 5 minutes longer. A record later than that, which takes a wrong clock or a partition the job could not read for minutes, is dropped from the live count, published as LateClicksDropped, and counted by the batch job.',
        nodes: ['job'],
        travel: [],
        short: 'Windows',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Watermark lag', value: '10 s' },
            { label: 'Allowed lateness', value: '5 min' },
          ],
        },
        load: { job: 25 },
      },
      {
        title: 'A campaign launch, grouped before the shuffle',
        narration:
          'A campaign launches and one ad takes 24,000 clicks a second. The log and the dedup step do not notice, because both spread by click id. Counting does: the ad’s key and its campaign’s key each go to the counter task their hash names, normally two different tasks that each get 24,000 records a second on top of their usual 7,500, 31,500 against a plan of 30,000, and 55,500 if both keys hash to one task. Either way the job slows. So each task, after dedup, keeps a small table of counter key and minute to counts and the two maps, and empties it downstream every second, at 10,000 entries, before it forwards each watermark, which the job emits once a second, and before each checkpoint. The ad becomes 32 records a second, each carrying a count in the thousands.',
        tradeoff:
          'The grouping removes the hot key without changing which task owns a count, so the window still holds the ad’s whole minute. It adds up to a second of delay and saves almost nothing for the long tail, so the counter tasks are still sized for every click. Nothing is lost by it: the table is emptied before its state is saved, and whatever it held after that is read again from the log.',
        nodes: ['log', 'job'],
        travel: [['log', 'job']],
        short: 'Hot ad',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Hot ad', value: '24K clicks/s' },
            { label: 'Hot ad records', value: '32/s' },
          ],
        },
        load: { log: 30, job: 25 },
        traffic: [{ edge: ['log', 'job'], kind: 'heavy' }],
      },
      {
        title: 'Write full counts under a condition',
        narration:
          'A fired window becomes one PutItem of its minute row: the full count and both maps, exact = false, under the condition that the row does not exist, or is not exact and holds no more clicks than this one. In a peak minute 250,000 rows fire at once, and the 16 sink tasks write them at up to 1,000 a second each, about 16 seconds. When every write of the windows fired so far is acknowledged, a sink task moves its progress row to that minute, only forward.',
        tradeoff:
          'A full count, not an increment, makes every write safe to repeat, and the condition means a replay that reaches a minute with fewer records so far cannot move a row backwards, nor overwrite a row the batch has made exact. Only the stream job writes minute rows in normal work, so there is one owner. The price is a burst at the start of every minute, which the table is pre-warmed for, and up to 16 seconds of the freshness budget.',
        nodes: ['job', 'table'],
        travel: [['job', 'table']],
        short: 'Minute rows',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Rows per peak min', value: '250K' },
            { label: 'Sink burst', value: '16K writes/s' },
          ],
        },
        load: { job: 25, table: 64 },
      },
      {
        title: 'Query minutes, hours and days',
        narration:
          'An advertiser asks for an ad’s last hour by minute. The query API reads the rows of that counter key in the range with one Query, and every 5 seconds it reads the progress rows, so each answer carries closedThrough, the lowest minute of the sink tasks, and exactThrough. For an hour view it reads exact hour rows before exactThrough and sums minute rows after it; for a day view, day rows before daysThrough, then hours, then minutes.',
        tradeoff:
          'Rows per key and time make every allowed query one to three range reads of one partition key, with no scan and no cache, and the advertiser id in the key keeps advertisers apart. The cost is a fixed menu: a breakdown by country or by device, not both, and nothing across advertisers. Minute rows stay provisional unless a backfill rewrites them, so a sum of minutes can differ from an exact hour by what the stream missed.',
        nodes: ['adv', 'api', 'table'],
        travel: [
          ['adv', 'api'],
          ['api', 'table'],
        ],
        short: 'Query',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Queries', value: '300/s' },
            { label: 'Counts lag', value: '~30 s' },
          ],
        },
        load: { table: 64, api: 25 },
      },
      {
        title: 'A task dies and the job replays',
        narration:
          'Every 60 seconds the job stores a checkpoint: the offset of every partition with every seen id, every open window and the grouping tables, as of the same point. A task dies. The service restarts the whole job from the newest checkpoint, about 90 seconds later, and the readers start again from the stored offsets. Every record after the checkpoint is processed again into state that has not seen it, so it is kept or dropped as a duplicate exactly as before, and its windows fire again with the same full counts.',
        tradeoff:
          'Storing offsets and state together is what makes a replay count each click one time inside the job; the only effect outside it is minute rows, which a repeat overwrites with the same numbers. The price is staleness, not error: the job is up to about 150 seconds behind and reads at three times the peak rate, so it is level again in about 75 seconds, and counts are more than 90 seconds old for about 90 seconds, about 3 of the 201 minutes the freshness objective allows in 28 days.',
        nodes: ['log', 'job', 'ckpt', 'table'],
        travel: [
          ['job', 'ckpt'],
          ['log', 'job'],
        ],
        short: 'Crash, replay',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          healthy: '15 / 16',
          custom: [
            { label: 'Counts lag', value: '~155 s', alert: true },
            { label: 'Catch-up', value: '75 s' },
          ],
        },
        load: { log: 30, job: 75 },
        traffic: [{ edge: ['log', 'job'], kind: 'heavy' }],
      },
      {
        title: 'Archive every raw click',
        narration:
          'An archiver reads the same log with its own position. For each partition it collects records for 5 minutes or 128 MB of columnar file, writes them as one file named by the first and last offset it holds, and only after the file is stored does it commit its position. A crash between the two writes the same records again in a file that overlaps the first. The log keeps 72 hours, so the archiver can be down for a long time before anything is missed.',
        tradeoff:
          'File first, position second means the archive can repeat records but not skip them, and the offsets in the names prove it: the ranges of a partition must chain without a gap. The archive is fed from the log, not from the stream job, so a bug in counting cannot touch it. The cost is a second reader of the whole log and 400 days of files, about 35 TB.',
        nodes: ['log', 'archive'],
        travel: [['log', 'archive']],
        short: 'Archive',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Files per day', value: '9,216' },
            { label: 'Archive per day', value: '86 GB' },
          ],
        },
        load: { log: 30, archive: 45 },
      },
      {
        title: 'Every hour, the batch makes the hour exact',
        narration:
          'At minute 20 of every hour a schedule starts the batch job. It reads exactThrough and takes the next hour, T to T+60. It checks that each partition’s offset ranges chain from before T−60 to past T+65, reads those records, keeps the first billable copy of each click id with the same rules as the stream, counts by clickedAt, and stores the counts. Then it writes the exact hour rows, compares the 1,000 largest ads with the sum of their minute rows once the lowest closedThrough is at or past T+65 (otherwise the next run measures it), and moves exactThrough to T+60 with a compare-and-set. Last, if the oldest day that ended at least an hour before exactThrough has no day rows yet, it writes them and moves daysThrough forward by one day, so the 01:20 run writes the day that ended at midnight UTC.',
        tradeoff:
          'A second path means a second implementation of the rules, which is why both use one library and every rule reads only fields stored in the event. In exchange the hour and day counts that are billed come from the raw clicks and can be recomputed after any bug, the difference between the two paths is measured every hour, and each row type has one owner: minutes the stream, hours and days the batch.',
        nodes: ['archive', 'batch', 'table'],
        travel: [
          ['archive', 'batch'],
          ['batch', 'table'],
        ],
        short: 'Reconcile',
        metrics: {
          users: '300M',
          requestsPerSecond: '60K',
          p95Latency: '8 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Hour exact after', value: '~35 min' },
            { label: 'Hour rows per run', value: '1.2M' },
          ],
        },
        load: { archive: 45, table: 80 },
        traffic: [{ edge: ['archive', 'batch'], kind: 'heavy' }],
      },
    ],
  },
  flows: [
    {
      id: 'click',
      title: 'A click is redirected and its event logged',
      kind: 'sync',
      summary:
        'Ana taps an ad for running shoes. The click service checks the token, answers 302 in about 3 ms and hands the event to its producer; the log acknowledges it about 10 ms later, after the user is already on her way.',
      runsOn: 'Click ALB with AWS WAF → click service on ECS Fargate → Amazon MSK',
      participants: [
        { id: 'browser', label: 'Browser', service: 'Phone' },
        { id: 'click', label: 'Click service', service: 'ALB with AWS WAF + ECS Fargate' },
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'site', label: 'Advertiser site', service: 'Outside the design' },
      ],
      steps: [
        {
          from: 'browser',
          to: 'click',
          label: 'GET /c/{token: c7f3, ad-42, cmp-9, adv-5, issuedAt 12:06:30}',
          note: 'The link the ad server rendered. A rate rule per source address in the firewall sits in front of the load balancer, which serves only this route.',
        },
        {
          from: 'click',
          to: 'click',
          label: 'HMAC ok (key k3); 42 s old; user agent not a crawler → billable',
          note: 'The keys are loaded at start and refreshed from the secret store; the task reads nothing per click. Country BR comes from an in-memory lookup of the address and device mobile from the user agent. clickedAt is 12:07:12.',
        },
        {
          from: 'click',
          to: 'browser',
          label: '302 Location: destination from the token, Cache-Control: no-store',
          note: 'About 3 ms inside the task. no-store keeps a browser or proxy from replaying the redirect without a request, so every click reaches the service.',
          style: 'reply',
        },
        {
          from: 'click',
          to: 'log',
          label: 'then send(key=c7f3, event) without waiting',
          note: 'send returns at once: with max.block.ms set to 0, a full buffer fails the send instead of blocking it. The partition is a hash of the click id, here 11 of 32.',
          style: 'async',
        },
        {
          from: 'browser',
          to: 'site',
          label: 'GET landing page',
          note: 'From here on the design is not involved. Nothing the user waited for depended on the log.',
        },
        {
          from: 'log',
          to: 'click',
          label: 'ack: partition 11, offset 5,120,447',
          note: 'After the in-sync replicas, at least two of three in different zones, have the record. No ack within 120 seconds and the producer gives up and ClickEventsDropped goes up by one. If the append landed and only its acknowledgement was lost, the click is counted after all, by both paths.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'dedup',
      title: 'A double tap is deduplicated and counted in its minute',
      kind: 'async',
      summary:
        'Ana taps twice. Both clicks are redirected and logged with the same click id, the stream job keeps the first, and the minute 12:07 of ad-42 and of cmp-9 goes up by one when the watermark passes 12:08.',
      runsOn:
        'Amazon MSK → Managed Service for Apache Flink (dedup tasks → counter tasks) → Amazon DynamoDB',
      participants: [
        { id: 'click', label: 'Click service', service: 'ECS Fargate' },
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'dedup', label: 'Dedup task', service: 'Managed Flink' },
        { id: 'counter', label: 'Counter task', service: 'Managed Flink' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'click',
          to: 'log',
          label: 'c7f3 at offset 5,120,447, again at 5,120,452',
          note: 'The second tap came 300 ms later through another task. Same click id, so the same partition, 11; first is simply the lower offset.',
          style: 'async',
        },
        {
          from: 'log',
          to: 'dedup',
          label: 'both records, status billable',
          note: 'The job routes billable events by click id, so both copies reach the one task that owns c7f3.',
          style: 'async',
        },
        {
          from: 'dedup',
          to: 'dedup',
          label: 'c7f3 unseen → keep, remember until 13:16:30; c7f3 seen → duplicate',
          note: 'The id is kept in state with an event-time timer at issuedAt plus 70 minutes. The duplicate is dropped and counted in DuplicateClicks.',
        },
        {
          from: 'dedup',
          to: 'dedup',
          label: 'table[(adv-5#ad#ad-42, 12:07)] += 1 (BR, mobile), same for cmp-9',
          note: 'The grouping table, emptied downstream every second, at 10,000 entries, before each watermark it forwards, once a second, and before each checkpoint. Emptying it before a watermark keeps on-time clicks from reaching their window after it fired.',
        },
        {
          from: 'dedup',
          to: 'counter',
          label: '(adv-5#ad#ad-42, 12:07, +3) and (adv-5#cmp#cmp-9, 12:07, +5)',
          note: 'Each counter key goes to the task its hash names. In this second three clicks of the ad passed through this dedup task.',
          style: 'async',
        },
        {
          from: 'counter',
          to: 'counter',
          label: 'watermark passes 12:08:00 → window 12:07 fires: 1,204 clicks',
          note: 'The watermark is 10 seconds behind the newest clickedAt of the slowest partition, so this happens at about 12:08:10.',
        },
        {
          from: 'counter',
          to: 'table',
          label:
            'PutItem m#…12:07 clicks=1,204 IF attribute_not_exists(pk) OR (exact = false AND clicks <= 1,204)',
          note: 'The full count with byCountry and byDevice. The row did not exist, so it is created. When every write of this round is acknowledged, the sink task moves its progress row to 12:07.',
        },
      ],
    },
    {
      id: 'late',
      title: 'A click arrives after its window fired',
      kind: 'async',
      summary:
        'A click task’s producer retries for 70 seconds while a network fault cuts it off from the brokers. Its click from 12:07:50 reaches the job at 12:09:00, after minute 12:07 fired, and is added to 12:07, which fires again with the new total.',
      runsOn:
        'ECS Fargate producer → Amazon MSK → Managed Service for Apache Flink → Amazon DynamoDB',
      participants: [
        { id: 'click', label: 'Click service', service: 'ECS Fargate' },
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'job', label: 'Stream job', service: 'Managed Flink' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
        { id: 'batch', label: 'Hourly batch', service: 'EMR Serverless' },
      ],
      steps: [
        {
          from: 'click',
          to: 'log',
          label: 'c9a1 (clickedAt 12:07:50) appended at 12:09:00',
          note: 'The user was redirected at 12:07:50. The producer kept retrying inside its 120-second limit, and the record landed 70 seconds late.',
          style: 'async',
        },
        {
          from: 'job',
          to: 'job',
          label: 'watermark 12:08:50 > end of 12:07, but within 5 min of lateness',
          note: 'Window 12:07 of ad-42 already fired with 1,204. Its state is kept until the watermark passes 12:13:00, so the click is added to its own minute.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'PutItem m#…12:07 clicks=1,205 IF … clicks <= 1,205',
          note: 'The window fires again with the full count, and the condition passes because 1,204 ≤ 1,205. The progress row does not move for this: it tracks on-time counts, and closedThrough tells a reader a minute can still grow for 5 minutes.',
        },
        {
          from: 'job',
          to: 'job',
          label: 'a record more than 5 min behind the watermark → LateClicksDropped',
          note: 'A logged record is at most about 2 minutes late, so this happens only if a click task’s clock is wrong or the job could not read a partition for minutes. Such a record goes to a side output that is only counted.',
        },
        {
          from: 'batch',
          to: 'batch',
          label: 'counts every billable first copy by clickedAt',
          note: 'The batch has no lateness. A click the stream dropped as too late is in the exact hour, and the hour’s drift shows it.',
        },
      ],
    },
    {
      id: 'filtered',
      title: 'Crawler, expired, forged and flooding clicks',
      kind: 'sync',
      summary:
        'Four requests that do not count: a link scanner, a tab left open for two hours, a tampered token and an address sending thousands a minute. Each has its own rule, and none needs a lookup.',
      runsOn:
        'AWS WAF on the click ALB → click service on ECS Fargate → Amazon MSK → Managed Flink',
      participants: [
        { id: 'client', label: 'Clients', service: 'Browsers and bots' },
        { id: 'waf', label: 'Firewall', service: 'AWS WAF on the ALB' },
        { id: 'click', label: 'Click service', service: 'ECS Fargate' },
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'job', label: 'Stream job', service: 'Managed Flink' },
      ],
      steps: [
        {
          from: 'client',
          to: 'waf',
          label: 'an address above 3,000 requests in 5 minutes',
          note: 'The rate-based rule blocks it with a 403 before any task sees it; nothing is logged. The rule takes a short time to start acting and limits near the number set, not exactly at it.',
        },
        {
          from: 'client',
          to: 'click',
          label: 'GET /c/{token} with a forged signature',
          note: '404 and no event. Without a valid signature there is no trusted destination to send anyone to.',
        },
        {
          from: 'click',
          to: 'log',
          label: 'scanner user agent → status crawler; issuedAt 2 h ago → status expired',
          note: 'Both are redirected and logged, so the raw archive shows them, but with a status that is not billable. The status is decided here, once, from the request, and stored in the event.',
          style: 'async',
        },
        {
          from: 'job',
          to: 'job',
          label: 'status ≠ billable → FilteredClicks{reason}',
          note: 'Dropped before dedup, so an expired copy cannot take the slot of a billable one. The batch job applies the same rule to the same field.',
        },
      ],
    },
    {
      id: 'query',
      title: 'An advertiser queries an ad by minute and by hour',
      kind: 'sync',
      summary:
        'An advertiser opens the dashboard for ad-42: the last hour by minute, broken down by country, then the last 7 days by hour. Each view is one or two range reads of one partition key.',
      runsOn: 'Query ALB with AWS WAF → query API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'dash', label: 'Dashboard', service: 'Browser' },
        { id: 'api', label: 'Query API', service: 'ALB with AWS WAF + ECS Fargate' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'api',
          to: 'table',
          label: 'every 5 s: Query pk=progress',
          note: '17 small rows: closedThrough of each of the 16 sink tasks, and exactThrough with daysThrough. The task keeps the lowest closedThrough, and a row missing for a task of the current parallelism counts as the lowest.',
        },
        {
          from: 'api',
          to: 'cw',
          label: 'CountsLagSeconds, ExactLagMinutes, DaysLagHours',
          note: 'CountsLagSeconds is the time since the end of the oldest minute that the lowest closedThrough does not cover yet, or 0. Both are measured by the reader, so they rise when the job, the sink or the table is what stopped. Published with no dimensions, so the alarm reads one series.',
          style: 'async',
        },
        {
          from: 'dash',
          to: 'api',
          label: 'GET /v1/ads/ad-42/clicks?from=12:00&to=13:00&granularity=minute&groupBy=country',
          note: 'The session token says adv-5. The key read is adv-5#ad#ad-42, so naming another advertiser’s ad finds nothing.',
        },
        {
          from: 'api',
          to: 'table',
          label: 'Query pk=adv-5#ad#ad-42, sk BETWEEN m#…12:00 AND m#…12:59',
          note: 'Eventually consistent. 60 rows of about 200 bytes, one page. A day of minutes of a hot ad, at up to 3 KB a row, takes several pages, which the API follows.',
        },
        {
          from: 'api',
          to: 'dash',
          label: '200 {rows, exact: false, closedThrough: 12:58, exactThrough: 12:00}',
          note: 'Minute 12:59 has no on-time count yet, and minutes from 12:58 back to 12:54 can still grow by late clicks.',
          style: 'reply',
        },
        {
          from: 'dash',
          to: 'api',
          label: 'GET …?granularity=hour&from=-7d',
          note: 'The API reads h# rows up to exactThrough, exact, and sums the minute rows of the hour or two after it. Hours with no clicks have no row and are zero.',
        },
      ],
    },
    {
      id: 'restart',
      title: 'A task dies and the job restarts from its checkpoint',
      kind: 'async',
      summary:
        'A task dies 40 seconds after a checkpoint. The service restarts the job from it; the 40 seconds and the downtime are processed again, duplicates are dropped as before, and the rows written twice get the same numbers.',
      runsOn:
        'Managed Service for Apache Flink → its checkpoint storage in Amazon S3 → Amazon MSK → Amazon DynamoDB',
      participants: [
        { id: 'svc', label: 'Flink service', service: 'Managed Service for Apache Flink' },
        { id: 'ckpt', label: 'Checkpoint', service: 'S3, owned by the service' },
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'job', label: 'Stream job', service: 'Managed Flink, 16 tasks' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'job',
          to: 'ckpt',
          label: '12:08:00 checkpoint: offsets of 32 partitions + seen ids + windows',
          note: 'Every task stores its part as of the same point in the log. The grouping tables are emptied first, so nothing sits outside the saved state.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'PutItem m#…12:07 clicks=1,204 at 12:08:12',
          note: 'Minute 12:07 fired after the checkpoint, so the restored state has not fired it yet.',
        },
        {
          from: 'job',
          to: 'svc',
          label: '12:08:40 task 7 is gone',
          note: 'The ids it saw and the windows it changed since 12:08:00 are gone with it, and the other tasks are no longer consistent with it.',
          style: 'async',
        },
        {
          from: 'svc',
          to: 'job',
          label: 'restart every task from the newest checkpoint',
          note: 'Planned at about 90 seconds; the service states no figure. All tasks go back, because only the whole checkpoint is consistent.',
        },
        {
          from: 'job',
          to: 'log',
          label: 'read each partition from its stored offset',
          note: 'c7f3 is unseen again in the restored state, so its first copy is kept and its second dropped, the same choice as before. Each click changes the counts one time in the end.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'PutItem m#…12:07 clicks=1,204 IF … clicks <= 1,204',
          note: 'Accepted, with the same numbers. Had this firing come before a record that arrives later within the lateness, it would carry less, be refused, and the later firing would carry the full count again. A refused write still uses write units.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'progress rows: closedThrough moves only forward',
          note: 'They stay at 12:07 until the replay passes it. The job was about 130 seconds behind, reads at three times the peak rate and is level in about 65 seconds; the worst case, a failure just before a checkpoint, is 150 seconds and 75.',
        },
      ],
    },
    {
      id: 'reconcile',
      title: 'The hourly batch makes 12:00 to 13:00 exact',
      kind: 'scheduled',
      summary:
        'At 13:20 the job finds exactThrough at 12:00, checks that the archive is complete around that hour, recounts it, writes 1.2 million exact hour rows, measures the drift and moves exactThrough to 13:00.',
      runsOn: 'EventBridge Scheduler → Amazon EMR Serverless (Spark) → Amazon S3 → Amazon DynamoDB',
      participants: [
        { id: 'sched', label: 'Schedule', service: 'EventBridge Scheduler' },
        { id: 'job', label: 'Batch job', service: 'EMR Serverless, Spark' },
        { id: 's3', label: 'Archive and counts', service: 'Amazon S3' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'sched',
          to: 'job',
          label: 'StartJobRun at minute 20 of every hour, 50-minute limit',
          note: 'No retries of its own: the next hour is the retry, and a run that is cut at 50 minutes ends before the next one starts. A run reconciles at most two hours, so a missed run is caught up by the next.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'GetItem progress/exact, consistent → exactThrough 12:00',
          note: 'The next hour to reconcile is 12:00 to 13:00. Hours are done oldest first, and a run stops at the first hour it cannot complete.',
        },
        {
          from: 'job',
          to: 's3',
          label: 'list raw/ for append hours 10 to 13; check offset chains',
          note: 'For each of the 32 partitions the ranges in the file names must chain from a record appended before 11:00 to one appended after 13:05. A first copy of a click in the hour can be up to an hour older, and a click of the hour reaches the log within about 2 minutes. If a chain has a gap the run ends and publishes nothing.',
        },
        {
          from: 'job',
          to: 'job',
          label:
            'drop repeats by partition and offset; status billable; first copy per click id; clickedAt in 12:xx',
          note: 'The same library and the same fields as the stream job, and no lateness. Then it counts per counter key, country and device.',
        },
        {
          from: 'job',
          to: 's3',
          label: 'write counts/hour=12/run=<runAt>/, then the pointer counts/hour=12/_CURRENT',
          note: 'Under a prefix no other run uses. The pointer names this run and is what the day step reads. It is replaced only by a newer run: the put is conditional on the version the run read (If-Match on its ETag, If-None-Match when there is none), and a refused put is read again and retried only if this run is still the newer, so a scheduled run and a backfill of the same hour cannot leave it on the older one.',
        },
        {
          from: 'job',
          to: 'table',
          label: 'PutItem h#…T12 × 1.2M, exact IF attribute_not_exists(pk) OR runAt < :runAt',
          note: 'At about 2,000 a second, 10 minutes. Two runs of the same hour write the same numbers, and the newer one wins.',
        },
        {
          from: 'job',
          to: 'cw',
          label: 'ProvisionalDriftPercent = 0.00 for the 1,000 largest ads',
          note: 'Only once the lowest closedThrough is at or past 13:05, so every on-time minute of the hour is written; otherwise the next run measures it. It queries their 60 minute rows and compares the sum with the exact hour: the total absolute difference in percent of the exact total.',
          style: 'async',
        },
        {
          from: 'job',
          to: 'table',
          label: 'UpdateItem progress/exact SET exactThrough = 13:00 IF exactThrough = 12:00',
          note: 'A compare-and-set on the value read at the start, so a second run that did the same hour finds it moved and stops. Last, if the oldest day that ended at least an hour before exactThrough is still past daysThrough, normally in the 01:20 run, the run writes that day’s rows from its 24 pointers and moves daysThrough one day by the same compare-and-set. The hour is margin, not a correctness need: the day’s 24 hours are already exact when exactThrough reaches its end, and waiting one more run costs only an hour of DaysLagHours. One day per run, so a day missed by a failed run is written by the next.',
        },
      ],
    },
    {
      id: 'hot',
      title: 'A campaign launch makes one ad hot',
      kind: 'async',
      summary:
        'ad-42 goes to 24,000 clicks a second at 12:00. The log and the dedup step spread it by click id, and the grouping turns 48,000 counter records a second into 32, so the counter task that owns its keys sees no difference.',
      runsOn:
        'Amazon MSK → Managed Service for Apache Flink (dedup tasks → counter tasks) → DynamoDB',
      participants: [
        { id: 'log', label: 'Click log', service: 'Amazon MSK' },
        { id: 'dedup', label: 'Dedup tasks', service: 'Managed Flink, 16 tasks' },
        { id: 'hot', label: 'Counter task 5', service: 'Managed Flink' },
        { id: 'table', label: 'Counts table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'log',
          to: 'dedup',
          label: '24,000 clicks of ad-42 a second over 32 partitions',
          note: 'Partitioned by click id, so about 750 a second per partition. No partition, broker or dedup task is hot.',
          style: 'async',
        },
        {
          from: 'dedup',
          to: 'dedup',
          label: 'table[(adv-5#ad#ad-42, 12:00)] += 1, about 1,500 times a second',
          note: 'Each dedup task sees a sixteenth of the ad and adds it up, for the ad and for its campaign.',
        },
        {
          from: 'dedup',
          to: 'hot',
          label: 'once a second: (adv-5#ad#ad-42, 12:00, +1,502, byCountry, byDevice)',
          note: '16 tasks × 2 keys = 32 records a second for the whole launch. Without the table each of the two owning tasks would get 24,000 on top of its usual 7,500, 31,500 against a plan of 30,000, and one task 55,500 if both keys hash to it.',
          style: 'async',
        },
        {
          from: 'hot',
          to: 'hot',
          label: 'window 12:00 of ad-42 += 1,502',
          note: 'The count is the same as if the clicks had come one by one. Only the number of records changed.',
        },
        {
          from: 'hot',
          to: 'table',
          label: 'PutItem m#…12:00 clicks=1,440,000',
          note: 'One write a minute, even for the hottest ad, about 2 KB with the maps. The table never sees the launch as a hot item.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we log a click without slowing the redirect, and what can be lost?',
      options: [
        {
          name: 'Append to the log, then redirect',
          pros: 'A redirect means the click is durably recorded.',
          cons: 'Every redirect waits for three replicas, and a log that is slow or down slows or breaks every click. A user who gets no redirect does not come back to be counted.',
        },
        {
          name: 'Write to local disk, ship to the log later',
          pros: 'Survives a log outage of any length while the host lives.',
          cons: 'A task’s disk on Fargate goes with the task, so it does not survive the case that matters, and a shipper is one more process to run and watch.',
        },
        {
          name: 'Redirect, then hand the event to an asynchronous producer with a bounded buffer',
          pros: 'The redirect depends on nothing but the task. The producer batches, retries idempotently and absorbs a log stall of up to 2 minutes.',
          cons: 'A task that dies loses its unacknowledged events, and a longer stall drops events.',
        },
      ],
      choice:
        'The asynchronous producer. send never blocks (max.block.ms 0), the buffer is 128 MB and an event not acknowledged within 120 seconds is dropped and counted. The loss is bounded and visible: about 20 clicks per task crash in normal work, all clicks after the first 2 minutes of a log outage, and a stopping task first leaves the load balancer for 30 seconds and then flushes within its 120-second stop timeout. A click that never reaches the log is never billed, so every loss is in the advertiser’s favour, and the objective is that 99.99% of redirected clicks are logged.',
    },
    {
      question: 'Where does the redirect get its destination?',
      options: [
        {
          name: 'Look up the ad in a database on every click',
          pros: 'The destination is always current.',
          cons: 'A read on the redirect path, 60,000 a second, and an outage of that store breaks every click.',
        },
        {
          name: 'Keep every ad in the memory of each click task',
          pros: 'No read per click.',
          cons: 'Millions of ads to load and refresh in every task, and a task cannot start until it has them.',
        },
        {
          name: 'Carry the destination in the signed token',
          pros: 'The task needs only the signing keys. The signature also makes the service useless as an open redirect.',
          cons: 'A longer link, and a changed landing page applies only to ads shown after the change.',
        },
      ],
      choice:
        'The signed token. The redirect is a signature check and a header, and a forged token gets a 404. Old tokens stop being billable after an hour, so a change of destination is fully in effect for billed clicks an hour later.',
    },
    {
      question: 'What is a click id, and how long do we remember it?',
      options: [
        {
          name: 'An id per request, made by the click service',
          pros: 'Every event has a unique id.',
          cons: 'A double tap is two requests and so two ids: nothing is deduplicated.',
        },
        {
          name: 'One id per ad shown, in the signed token, remembered for a day',
          pros: 'Catches every repeat for a whole day.',
          cons: 'A day of ids is over a billion entries in state, to catch repeats on tokens that are not billable after an hour anyway.',
        },
        {
          name: 'One id per ad shown, billable for an hour, remembered until issuedAt + 70 minutes',
          pros: 'The window of state matches the window in which a copy could still count, so the stream’s answer is complete.',
          cons: 'Clicks on a page left open for more than an hour are not billed.',
        },
      ],
      choice:
        'The ad server puts one click id in each token; at most one click per id is billable, and only within an hour of issuedAt. The stream forgets an id when its event-time watermark passes issuedAt plus 70 minutes, which is after any copy that could still count has gone by. Expired and crawler events are dropped before dedup, so they cannot take the slot, and because the log is partitioned by click id, first is the lowest offset for both paths.',
    },
    {
      question: 'Which clock puts a click in a minute, and how late can it be?',
      options: [
        {
          name: 'The log’s append time',
          pros: 'No late records at all, and the archive has the same value.',
          cons: 'A click that waited in a producer for a minute is counted in the wrong minute, and the minute depends on the log’s health, not on the click.',
        },
        {
          name: 'The browser’s clock',
          pros: 'The moment the user tapped.',
          cons: 'Wrong or forged on many devices, and it would need to be trusted for billing.',
        },
        {
          name: 'clickedAt from the click service, with a watermark and allowed lateness',
          pros: 'A clock we run, set at the redirect. The producer’s 120-second limit bounds how late a record can reach the log.',
          cons: 'Windows stay open 5 minutes longer and fire again for late clicks.',
        },
      ],
      choice:
        'clickedAt. Watermarks are per partition, 10 seconds behind the newest clickedAt, and the job uses the lowest. A logged record is at most about 2 minutes after its clickedAt, so 5 minutes of allowed lateness puts every one of them in its own minute, and a replay that reads partitions at different speeds cannot change that, because the watermark the job uses is never ahead of the partition a record is read from, whose disorder the 2 minutes bound. The one exception is a partition marked idle after 60 seconds without records; what it delivers when it returns is at most about 2 minutes old, still inside the lateness, when it was idle because nothing was appended. If only the job was cut off from it for several minutes, its backlog can be past the lateness. A record later than the lateness is counted as LateClicksDropped and left to the batch.',
    },
    {
      question: 'How do we get an exactly-once effect when the job crashes and replays?',
      options: [
        {
          name: 'Increment counters in the table per batch of clicks',
          pros: 'Small writes.',
          cons: 'A replay adds the same clicks again, and nothing in the table can tell.',
        },
        {
          name: 'Transactional writes tied to the checkpoint',
          pros: 'Writes become visible only with the checkpoint that produced them.',
          cons: 'Counts appear up to a checkpoint interval later, and the table has no transaction that spans a checkpoint.',
        },
        {
          name: 'Checkpoint offsets and state together, write full counts by row key under a condition',
          pros: 'A replay recomputes the same counts from the same records and writes them over the same rows.',
          cons: 'Writes after the last checkpoint are made again, and a fired window is a full write each time.',
        },
      ],
      choice:
        'Checkpoints every 60 seconds and full-count rows keyed by counter key and minute. Inside the job a click changes the state one time whatever crashes; outside it, a repeated write carries the same number to the same key, and the condition (row absent, or provisional and not larger) stops a partial replay from moving a row back and stops the stream from touching a row the batch made exact. Clicks reach the job at least once, made harmless by the click id.',
    },
    {
      question: 'How do we handle one ad that floods the pipeline during a launch?',
      options: [
        {
          name: 'Partition the log by ad id',
          pros: 'All clicks of an ad arrive together.',
          cons: 'A launch floods one partition and one broker, and every other ad on that partition is late with it.',
        },
        {
          name: 'Salt the hot ad into sub-keys and sum them later',
          pros: 'Spreads the ad over many counter tasks.',
          cons: 'A second step to merge the parts, and someone has to decide which ads are hot.',
        },
        {
          name: 'Partition by click id and group a second of clicks before the shuffle',
          pros: 'No partition is hot, and a hot key becomes one record per task per second, whatever its rate.',
          cons: 'Up to a second of delay, and no saving for the long tail.',
        },
      ],
      choice:
        'Partition by click id, which dedup needs anyway, and group per counter key and minute in each dedup task. 24,000 clicks a second become 32 records, and nothing has to detect that an ad is hot. The table is not a hot spot either, because a minute is one write per key.',
    },
    {
      question: 'Where are the aggregates computed, and how do the two paths agree?',
      options: [
        {
          name: 'Batch only',
          pros: 'Simple and exact.',
          cons: 'Advertisers wait an hour or more to see a click.',
        },
        {
          name: 'Stream only',
          pros: 'Fresh numbers within a minute.',
          cons: 'A counting bug or a lost window is billed, and nothing can be recomputed once the log has expired.',
        },
        {
          name: 'Stream for minutes, an hourly batch over the archive for hours and days',
          pros: 'Fresh minutes, exact hours about 35 minutes after they end, and a measured difference.',
          cons: 'Two code paths that must apply the same rules.',
        },
      ],
      choice:
        'Both, with one library for the rules and rules that read only fields stored in the event. The stream owns minute rows and the batch owns hour and day rows, so nothing is written by both in normal work. Correct stream code can only miss clicks, those later than its lateness, so outside hours recorded with an archive gap a provisional count is never above the exact one, and every hour the batch measures the difference on the 1,000 largest ads.',
    },
    {
      question: 'How are minute, hour and day counts stored and queried?',
      options: [
        {
          name: 'Compute every answer from the raw clicks',
          pros: 'Any question can be asked.',
          cons: 'Seconds or minutes per query, and the dashboard reads the same ranges thousands of times.',
        },
        {
          name: 'A columnar analytics store with rollups',
          pros: 'Flexible grouping and fast scans.',
          cons: 'Built for batched appends, not for a row rewritten with a condition when a window fires again, and one more system to run.',
        },
        {
          name: 'A row per counter key and minute, hour or day in a key-value table',
          pros: 'Each allowed query is a range read of one key, and the row key makes every write idempotent.',
          cons: 'A fixed menu: one breakdown at a time, and nothing across advertisers.',
        },
      ],
      choice:
        'Rows in DynamoDB, keyed by advertiser and ad or campaign, sorted by m#, h# or d# and time. Minutes serve ranges up to 24 hours and are kept 30 days, hours up to 31 days and kept 90, days up to 400 days and kept 3 years. The API reads exact rows before exactThrough and daysThrough and sums finer rows after them, and anything else goes to the archive.',
    },
    {
      question: 'How much click fraud does this design filter?',
      options: [
        {
          name: 'Count whatever arrives',
          pros: 'Nothing to build.',
          cons: 'A script that replays one link bills an advertiser thousands of times.',
        },
        {
          name: 'Signature, an hour of validity, one click per id, a crawler list and a rate rule per address',
          pros: 'Stops forged links, replays, link scanners and one address flooding, each with a rule both paths apply the same way.',
          cons: 'A bot with fresh tokens from many addresses is billed.',
        },
        {
          name: 'Score every click with a fraud model before counting',
          pros: 'Catches coordinated invalid traffic.',
          cons: 'A product of its own, with models, labels and disputes, and scores that change after the fact.',
        },
      ],
      choice:
        'The middle option. The click service sets the status once, from the request, and stores it; the stream and the batch only read it. The firewall blocks an address above 3,000 requests in 5 minutes before anything is logged. A model would fit later as a filter in the batch path, where it can be changed and rerun as a backfill.',
    },
    {
      question: 'How do we fix counts after a bug?',
      options: [
        {
          name: 'Replay the log through the fixed stream job',
          pros: 'One piece of counting logic.',
          cons: 'The log keeps 72 hours, and a replay from empty state competes with live counting for hours.',
        },
        {
          name: 'Patch rows by hand',
          pros: 'Quick for one ad.',
          cons: 'Nobody can say what the right number is without recounting.',
        },
        {
          name: 'Run the batch job over the range with minute rows included',
          pros: 'Reads the archive, kept 400 days, with the fixed code, and writes every granularity as exact.',
          cons: 'Millions of writes per hour of range, and keys that only the bug invented are not touched.',
        },
      ],
      choice:
        'A backfill is the batch job started by a person with a range and --minutes. It writes exact minute rows for every key that has any record in a minute, with a count of zero if none is billable, then hour and day rows, all under a newer runAt, with the condition that the row is absent, provisional or from an older run; the stream’s condition never overwrites an exact row. The live job is redeployed with the fix and goes on from its checkpoint. A row under a key that no record carries can only come from a bug that invents keys, and a person deletes it.',
    },
  ],
  wrapUp:
    'The click service redirects from the signed token alone and logs asynchronously to a log partitioned by click id, with a bounded and counted loss. A stream job keeps the first billable copy of each click id, groups a second of clicks before the shuffle, counts in event-time minute windows with 5 minutes of lateness, and writes full counts under a condition, with checkpoints that make a replay harmless. An archive without gaps feeds an hourly batch that writes the exact hours and days and measures how far the minutes were from them.',
  guarantees: {
    provides: [
      {
        property: 'Redirect',
        promise:
          'A request with a valid token is answered 302 by the task that received it without waiting on the log, the stream job, the table or any other store. A failure anywhere behind the click service delays or drops counts; it does not fail a redirect.',
      },
      {
        property: 'Logging',
        promise:
          'An event acknowledged by the log is on at least two brokers in different Availability Zones. Logging is at least once, made harmless by the click id: a retry inside the producer is not written twice, and a second request is a second record that dedup drops. An event not acknowledged within 120 seconds is given up and counted, though one whose append landed and whose acknowledgement was lost is still counted by both paths; one in the buffer of a task that dies is lost uncounted.',
      },
      {
        property: 'One click per click id',
        promise:
          'Among the records of a click id, only the first billable one in log order is counted, in the stream and in the batch. Copies are in one partition, so both paths pick the same record.',
      },
      {
        property: 'Billable rule',
        promise:
          'A click counts when its signature was valid, it came within an hour of issuedAt, its user agent is not on the crawler list, its address was not blocked by the rate rule, and it is the first billable copy of its click id. Each part is decided once and stored in the event or applied before it exists.',
      },
      {
        property: 'Minute counts',
        promise:
          'A minute row holds the full count of billable first copies whose clickedAt is in that minute, as of the job’s watermark, including late clicks within 5 minutes. A replay rewrites it with the same number, and a smaller number is refused.',
      },
      {
        property: 'Exact hours and days',
        promise:
          'An hour row is computed from an archive verified to have no gap around the hour, with no lateness limit, and the same files give the same result on every run. Hour and day rows are written only by the batch job, and exactThrough moves only forward, by a compare-and-set.',
      },
      {
        property: 'Agreement',
        promise:
          'While the stream job runs correct code, and outside hours recorded with an archive gap, where the exact count misses the lost files and can be below the provisional one, a provisional minute count is not above the exact count of that minute and is below it only by records the job counted as LateClicksDropped and rows it counted as SinkRowsSkipped. The difference for the 1,000 largest ads is published for every reconciled hour.',
      },
      {
        property: 'Honest answers',
        promise:
          'Every query answer says which rows are exact and up to which minute on-time counts are written. Rows before exactThrough are never mixed with provisional sums.',
      },
    ],
    assumes: [
      'The log keeps an acknowledged record while one in-sync replica survives, and never elects a replica that was out of sync.',
      'The clocks of the click tasks agree with each other and with the brokers within a second, and the ad server’s clock, which sets issuedAt, agrees with them within a few seconds: issuedAt decides the billable hour and, with 10 minutes of margin, when dedup forgets an id.',
      'The ad server signs a fresh click id for each ad it shows and keeps its signing keys secret.',
      'The stream service restores every task from the same completed checkpoint and reads on from the offsets stored in it.',
      'The table applies a conditional write to one item atomically and keeps an acknowledged write.',
      'Object storage keeps a stored file, and a listing shows every file whose write was acknowledged.',
      'The archiver is never more than 72 hours behind, the time the log keeps its records.',
      'The stream and the batch run the same version of the rules library, or a backfill follows a change.',
    ],
    doesNotGuarantee: [
      'That every redirected click is billed. Clicks in the buffer of a task that dies, about 20 in normal work and up to 2 minutes of its clicks during a log stall, and every click dropped after 120 seconds, are redirected and never counted. A dead task’s own loss is not in ClickEventsDropped.',
      'Logging while a partition has fewer than two in-sync replicas. Clicks whose id hashes to it, 1 in 32 per partition, are redirected and then dropped after 120 seconds, until it recovers.',
      'That a click is real. A bot with valid fresh tokens from many addresses is counted.',
      'Redirects for real users behind an address above 3,000 requests in 5 minutes, such as a large carrier NAT. The rate rule blocks them all with a 403, on purpose; the load balancer never forwards those requests, so no objective counts them, and WAF BlockedRequests for the rule is watched to raise the limit if real traffic hits it.',
      'Billing clicks on a token older than an hour, or on a page the browser restored after more than an hour.',
      'Exact minute rows. They stay provisional unless a backfill rewrites them, so the minutes of an hour can sum to less than its exact row.',
      'A count of on-time clicks by a fixed time. A minute is normally written about 30 seconds after it ends and can still grow for 5 minutes; during a restart of the stream job it is up to about 155 seconds late.',
      'An exact hour by a fixed time. If the archive is behind or runs fail, the hour waits, and a page goes out when exactThrough is 170 minutes old. An hour whose files are lost after the log expired is exact only for the files that exist, with the gap recorded.',
      'That an advertiser who changes a landing page sends every new click there: a token shown before the change keeps redirecting to the old destination for as long as it is clicked. Only billed clicks are bounded: after an hour the old tokens are no longer billable.',
      'Grouping by country and device at once, or any query outside the fixed menu.',
      'That a backfill removes a row under a key no record carries. Only a bug that invents keys writes one, and a person deletes it.',
      'That a user whose connection went through the load balancer node of a lost zone is redirected. The connection breaks, and the user taps again with the same click id.',
    ],
  },
  failures: [
    {
      scenario: 'A click task dies with events in its producer buffer.',
      impact:
        'The users it was serving had their redirects or see a broken connection and tap again. Its unacknowledged events, about 20 in normal work, are lost and never billed.',
      detection:
        'HealthyHostCount on the click load balancer dips, and ECS replaces the task. The loss itself is not visible per task; the batch hours carry no trace of it.',
      recovery:
        'None for the lost events, by design. A tap again has the same click id and counts one time.',
    },
    {
      scenario: 'The log stalls for 3 minutes, or one partition drops below two in-sync replicas.',
      impact:
        'Redirects are unaffected. Producers hold events for up to 120 seconds; after that, events of the affected partitions are dropped and counted. Counts stop moving until the stalled partitions are marked idle after 60 seconds; then the watermark moves on with the rest.',
      detection:
        'Clicks not logged pages, its slow clause first, once a second or so of all clicks is lost. Log unhealthy fires on UnderMinIsrPartitionCount or OfflinePartitionsCount, and Counts stale follows.',
      recovery:
        'Producers deliver what they still hold when the partition is back, as late records within the lateness. Dropped events are gone; the drop count says how many.',
    },
    {
      scenario: 'A broker fails, or a whole Availability Zone with two of the six brokers.',
      impact:
        'Partitions led there elect new leaders in seconds. Producers retry inside their 120 seconds, so nothing is dropped and some records arrive late within the lateness. Every partition keeps two in-sync replicas.',
      detection:
        'UnderReplicatedPartitions rises; Log unhealthy stays quiet because no partition is under its minimum.',
      recovery: 'The service replaces the broker and it catches up from the leaders.',
    },
    {
      scenario: 'A task of the stream job, or the machine under it, dies.',
      impact:
        'The whole job restarts from the newest checkpoint, about 90 seconds later and up to 150 seconds behind. Counts are not doubled and not short. Minute counts are up to about 155 seconds old, more than 90 seconds old for about 90 seconds.',
      detection:
        'CountsLagSeconds from the query tasks passes 75 seconds; restartingTime rises (downtime before Flink 2.2, where it is deprecated). Counts stale pages if it lasts 5 minutes, or if more than 6 minutes in 24 hours pass 90 seconds, so a third restart within a day pages.',
      recovery:
        'Automatic. The job reads at three times the peak rate and is level about 75 seconds after it is back. Each restart costs about 3 of the 201 minutes the freshness objective allows in 28 days, as long as checkpoints have been completing.',
    },
    {
      scenario: 'One ad takes 24,000 clicks a second during a launch.',
      impact:
        'With the grouping in place, none: 32 records a second for the ad and one write a minute per key. Without it, the tasks that own the ad’s key and the campaign’s key would each get 31,500 records a second against a plan of 30,000, or one task 55,500 if both keys hash to it, and slow the whole job.',
      detection:
        'MaxOffsetLag for the stream job and CountsLagSeconds rise together while redirects stay healthy; per-task record counts show one task far above the others.',
      recovery:
        'Nothing to do in the normal case. The log holds the backlog while a cause is fixed.',
    },
    {
      scenario: 'The counts table throttles or is unavailable.',
      impact:
        'Sink writes are retried with backoff, up to 20 seconds between attempts and for up to 15 minutes; meanwhile the job stops reading and the log holds the clicks. After 15 minutes the job fails and restarts from its checkpoint, and the replay writes the same rows again. A checkpoint that starts during the retries waits for the sink to flush, but the service’s checkpoint timeout is 60 minutes, so the 15-minute cap ends it first; any checkpoint that fails for another reason in that time fails the job over sooner, since none is tolerated, with the same harmless replay. Queries fail or return old rows; redirects are unaffected.',
      detection:
        'Counts stale, from the readers, a few minutes in; Query API errors if reads fail. ThrottledRequests and SystemErrors on the table say why.',
      recovery:
        'When the table is back the job writes what it held and catches up from the log. Nothing is lost while the log keeps 72 hours.',
    },
    {
      scenario:
        'A row the sink cannot write at all, such as one over the item size limit after a bug.',
      impact:
        'Validation errors are not retried: the row is skipped and counted in SinkRowsSkipped, and every other row goes on. That minute of that key is missing from the live counts.',
      detection: 'Sink rows skipped fires on the first one.',
      recovery:
        'The hourly batch writes the exact hour regardless. A backfill rewrites the minute once the cause is fixed.',
    },
    {
      scenario: 'An archiver task crashes between storing a file and committing its position.',
      impact:
        'The next task writes the same records again in an overlapping file. The archive holds about five minutes of one partition twice.',
      detection:
        'Nothing to detect; the batch job reports how many rows it dropped by partition and offset.',
      recovery: 'None. Readers keep one row per partition and offset, and the ranges still chain.',
    },
    {
      scenario: 'The archiver is far behind, or a batch run fails or is missed.',
      impact:
        'The check fails or nothing runs, the hour stays provisional and the API keeps summing its minutes. Live counts are not affected.',
      detection:
        'Archive behind from the brokers’ lag for the archiver’s group; Exact late when exactThrough is 170 minutes old, which takes two runs in a row failing or missed.',
      recovery:
        'Each run reconciles up to two hours, oldest first, so one hour of backlog clears per run. A failed run leaves files under its own prefix that no pointer names; the rows of a later run carry a newer runAt. A gap that will not close, such as lost files, is repaired by a person: while the log still holds the range, the archiver group is moved back and rewrites it; after 72 hours, the person runs the batch with --allow-gap for every hour whose check spans the gap (its hour and the next, and the hour before if the gap is in the first 5 minutes of its hour), which counts the files that exist, records the gap in the hour rows and lets exactThrough move on.',
    },
    {
      scenario: 'A deploy puts a counting bug into the stream job.',
      impact:
        'Minute rows are wrong from the deploy on. Hour and day rows, the archive and billing are not touched, because the batch does not read the stream’s output.',
      detection:
        'Provisional drift at the next reconciled hour, 35 to 95 minutes after the first wrong minute, or sooner by eye.',
      recovery:
        'Deploy the fix, which goes on from the checkpoint, and start a backfill over the affected range with --minutes. Until it has run, the hour and day views are right and the minute view is wrong.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        'Connections through the click load balancer’s node in that zone break, and those users tap again. A third of the click tasks and query tasks go: 30 of 45 remain at 2,000 clicks a second each, 80% of plan, and 4 of 6 query tasks. Two brokers are out, as above. The stream job restarts if any of its tasks ran there.',
      detection:
        'HealthyHostCount on both load balancers, UnderReplicatedPartitions and the job’s restartingTime.',
      recovery:
        'The services start replacement tasks in the other zones. Clicks in the buffers of the lost tasks are lost.',
    },
  ],
  capacity: {
    assumptions: [
      'About 300 million people click at least one ad a day, 5.76 clicks each on average: 1.728 billion clicks a day. The peak is 3 times the average.',
      'A campaign launch can put one ad at 40% of the peak, 24,000 clicks a second.',
      'An event is about 300 bytes in the log and about 50 bytes in a compressed columnar file. A click id is 16 bytes, and with its timer it takes about 64 bytes of state.',
      'Every billable click adds to 2 counter keys. In a peak minute 200,000 ads and 50,000 campaigns have clicks, in an average minute 100,000 keys in all; 1.2 million keys have clicks in an hour and 1.5 million in a day.',
      'A minute row is about 200 bytes on average, an hour row about 1.5 KB (2 write units) and a day row about 2.5 KB (3 write units); a minute row never exceeds about 3 KB and an hour or day row about 4 KB. About 2% of minute rows are written a second time for late clicks.',
      'Planning figures, to confirm with a load test: a click task takes 2,500 redirects a second; a stream task (1 KPU) takes 15,000 clicks a second through dedup and 30,000 records a second into counting; a query task takes 200 queries a second; an archiver task 10 MB/s; a broker 30 MB/s of incoming writes; the stream job restarts in about 90 seconds.',
      'Queries peak at 300 a second and read about 25 read units each on average.',
    ],
    estimates: [
      {
        label: 'Clicks',
        value: '1.728 billion a day, 20,000 a second on average, 60,000 at peak',
        math: '300M × 5.76 ≈ 1.728 billion. 20,000/s × 86,400 s = 1.728 billion. Peak 3 × 20,000 = 60,000/s.',
      },
      {
        label: 'Click tasks',
        value: '45, of which the peak needs 24',
        math: '60,000 ÷ 2,500 = 24. 45 tasks over three zones run at 1,333/s, 53% of plan; a lost zone leaves 30 at 2,000/s, 80%. Deploys with minimum healthy 100% and maximum 120%, 9 new tasks at a time, so the count never drops.',
      },
      {
        label: 'Producer buffer',
        value: 'up to 72 MB of 128 MB per task',
        math: '2,000/s (a task after a zone loss) × 300 B × 120 s = 72 MB during a 2-minute stall. Normal work holds about 15 ms × 1,333/s ≈ 20 events.',
      },
      {
        label: 'Log volume',
        value: '18 MB/s at peak, 518 GB a day, 778 GB per broker',
        math: '60,000 × 300 B = 18 MB/s. 1.728 billion × 300 B = 518.4 GB a day; 72 hours = 1,555 GB; × 3 replicas = 4,666 GB; ÷ 6 brokers = 778 GB, about 724 GiB, 45% of 1,600 GiB.',
      },
      {
        label: 'Brokers',
        value: '9 MB/s of incoming writes each, 30% of plan, also after a zone loss',
        math: '18 MB/s × 3 replicas ÷ 6 = 9 MB/s. After a zone loss each partition has 2 replicas on 4 brokers: 18 × 2 ÷ 4 = 9 MB/s.',
      },
      {
        label: 'Per partition',
        value: '1,875 records and 0.56 MB a second at peak',
        math: '60,000 ÷ 32 = 1,875/s; × 300 B = 0.56 MB/s. 32 × 3 = 96 replicas, 16 per broker.',
      },
      {
        label: 'Stream tasks',
        value: '16 tasks at 25% of plan, 75% while catching up; 17 KPUs',
        math: 'Dedup: 60,000 ÷ 16 = 3,750/s of 15,000. Counting: 3,750 × 2 keys = 7,500/s of 30,000, about the same after grouping for the long tail. At 3 times the peak: 11,250 and 22,500, both 75%. Parallelism 16 at 1 per KPU + 1 for the service = 17, of a default quota of 64.',
      },
      {
        label: 'A launch',
        value: '48,000 counter records a second without grouping, 32 with it',
        math: '24,000 × 2 keys = 48,000/s. The two keys hash independently: normally two tasks each get 24,000 + 7,500 = 31,500, 105% of 30,000; if both hash to one task, 48,000 + 7,500 = 55,500, 185%. Grouped: 16 tasks × 2 keys × 1 a second = 32/s.',
      },
      {
        label: 'Dedup state',
        value: 'up to 252 million ids, about 16 GB, 1 GB per task',
        math: 'Ids live 70 minutes: 60,000 × 4,200 s = 252M at a sustained peak; × 64 B ≈ 16 GB; ÷ 16 = 1 GB of the 50 GB of disk a KPU has. At the average rate, 84M and 5.4 GB.',
      },
      {
        label: 'Minute row writes',
        value:
          '250,000 rows in a peak minute, written in about 16 s; about 1,700 a second on average',
        math: '200,000 ads + 50,000 campaigns = 250,000; at 16 sink tasks × 1,000/s = 16,000/s, 250,000 ÷ 16,000 ≈ 15.6 s. Average: 100,000 ÷ 60 ≈ 1,667/s; + 2% late ≈ 1,700/s. Each is 1 write unit.',
      },
      {
        label: 'Table throughput',
        value: 'up to 22,000 write units and 7,500 read units a second',
        math: 'Sink burst 16,000 + batch day rows 2,000/s × 3 units = 22,000, 88% of the 25,000 pre-warmed; the hour rows of a run are 2,000/s × 2 units = 4,000 and are not written at the same time as its day rows. A backfill adds 2,000 of its own. Reads: 300 × 25 = 7,500. The default table quota is 40,000 of each.',
      },
      {
        label: 'Freshness in steady state',
        value: 'about 32 s at peak',
        math: '10 s watermark + up to 1 s of grouping and watermark interval + 15.6 s of writes + about 1 s for the progress rows + up to 5 s until the query task reads them ≈ 32 s.',
      },
      {
        label: 'A restart at peak',
        value: 'up to 150 s behind, level 75 s after the job is back',
        math: '60 s since the checkpoint plus its few seconds + 90 s down ≈ 150 s. Reading at 3× while 1× arrives gains 2 s a second: 150 ÷ 2 = 75 s. Lag rises from 32 s to about 155 s, with the checkpoint’s own seconds and the replay of what was already written, and is above 90 s for about 90 s, counted as 3 missed minutes.',
      },
      {
        label: 'Freshness budget',
        value: '201 minutes in 28 days, about 67 restarts',
        math: '28 × 1,440 = 40,320 minutes; × 0.5% ≈ 201. 201 ÷ 3 = 67.',
      },
      {
        label: 'Query tasks',
        value: '6, of which the peak needs 2',
        math: '300 ÷ 200 = 1.5. 6 tasks at 50/s, 25%; a lost zone leaves 4 at 75/s, 38%.',
      },
      {
        label: 'Archive',
        value: '86 GB a day, 35 TB for 400 days, 9,216 files a day',
        math: '1.728 billion × 50 B = 86.4 GB; × 400 = 34.6 TB. 32 partitions × 288 five-minute files = 9,216, about 9.4 MB each. 4 archiver tasks read 18 MB/s at peak, 45% of 40; a lost zone leaves at least 2, at 90%.',
      },
      {
        label: 'Hourly batch',
        value: 'about 7.8 GB read and 1.2 million rows written per hour reconciled',
        math: 'An average hour is 72M clicks × 50 B = 3.6 GB; with the hour before and the minutes after, about 2.17 hours = 7.8 GB. 1.2M hour rows at 2,000/s = 10 minutes. A run does at most 2 hours (about 30 minutes) plus day rows, 1.5M at 2,000/s = 12.5 minutes, inside its 50-minute limit.',
      },
      {
        label: 'Exact lag',
        value: 'up to 95 minutes normally, 155 after a missed run, 215 after two',
        math: 'Hour T to T+60 is done about T+95, so exactThrough is at most 95 minutes old. A missed run moves that to T+155 and two to T+215, both inside 240 (3 hours after the hour ends).',
      },
      {
        label: 'Table storage',
        value: 'about 8.9 TB',
        math: 'Minutes: 144M rows a day × 200 B = 28.8 GB × 30 days = 864 GB. Hours: 28.8M × 1.5 KB = 43.2 GB × 90 = 3.9 TB. Days: 1.5M × 2.5 KB = 3.75 GB × 1,095 = 4.1 TB.',
      },
      {
        label: 'Backfill with --minutes',
        value: 'about 70 minutes of writing per hour of range, at 2,000 write units a second',
        math: 'Minute rows: 100,000 keys × 60 = 6M per hour of range at 1 unit each, 6M ÷ 2,000 = 50 minutes. Hour rows: 1.2M × 2 units ÷ 2,000 = 20 minutes. A day of range is 144M minute rows and 28.8M hour rows, about 28 hours, plus its day rows, 1.5M × 3 units ÷ 2,000 ≈ 38 minutes. The backfill holds itself to 2,000 units a second, so with the sink burst and a scheduled run’s day rows the table sees 16,000 + 6,000 + 2,000 = 24,000, 96% of the 25,000 pre-warmed. A long range is run in parts, each inside the 12-hour limit of a job run, or after the warm throughput and the backfill’s rate are raised.',
      },
    ],
    implications: [
      'The redirect and the counting share nothing but the producer’s buffer: separate load balancers, separate services, and a log between them. That is what lets the redirect objective ignore every component behind the log.',
      'The only write burst is the minute boundary, 250,000 rows. It is spread over 16 seconds by the sinks and covered by pre-warming the table to 25,000 write units, inside the default 40,000 quota.',
      'Stream tasks run at 25% so the job can read at 3 times the peak rate after a restart. That headroom turns 150 seconds of delay into 75 seconds of catch-up and a restart into 3 minutes of the budget.',
      'Dedup state grows with the click rate times 70 minutes, 16 GB at a sustained peak. The hour of token validity is what keeps it that small.',
      'Click tasks and query tasks lose a third with a zone and carry the peak on the rest: 30 of 45 at 80%, 4 of 6 at 38%. A click task is ready once its keys, its address lookup and its producer’s metadata are loaded, and deploys add tasks before they remove any. A stopping click task leaves the load balancer for 30 seconds and then flushes its producer within its 120-second stop timeout.',
      'The stream job is one unit: a deploy or a restart stops all counting for about 90 seconds, which is acceptable because it costs freshness and never correctness.',
      'An hour of reconciliation is about 15 minutes of work, so runs every hour with room for two hours each clear any backlog one hour per run.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Click service',
        service:
          'An Application Load Balancer that serves only /c/, with AWS WAF, in front of Amazon ECS on AWS Fargate: 45 tasks, minimum healthy 100%, maximum 120%, deregistration delay 30 s, stop timeout 120 s',
        why: 'Stateless tasks that verify the token, answer 302 and hand the event to a Kafka producer with acks=all, idempotence, linger.ms 5, buffer.memory 128 MB, max.block.ms 0 and delivery.timeout.ms 120,000. The health check passes once the keys, the address lookup and the producer’s metadata are loaded. The firewall carries the rate rule per address.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization and MemoryUtilization; WAF BlockedRequests. Custom: ClicksRedirected and ClickEventsDropped.',
      },
      {
        part: 'Click log',
        service:
          'Amazon MSK Provisioned, 6 Standard brokers in three Availability Zones with 1,600 GiB each; one topic with 32 partitions, replication factor 3, min.insync.replicas 2, log append time, 72 hours of retention and unclean leader election turned off',
        why: 'The first durable write and the only input of both paths. Partitioned by click id, so copies of a click share a partition and a launch spreads evenly. The append time is what the archive’s files are filed by; the counting clock is clickedAt in the event.',
        watch:
          'BytesInPerSec, MessagesInPerSec, CpuUser plus CpuSystem, KafkaDataLogsDiskUsed, UnderReplicatedPartitions, UnderMinIsrPartitionCount, OfflinePartitionsCount, and MaxOffsetLag for the archiver’s and the stream job’s consumer groups.',
      },
      {
        part: 'Stream job',
        service:
          'Amazon Managed Service for Apache Flink: one application, parallelism 16 at 1 per KPU, 17 KPUs, checkpoints every 60 seconds',
        why: 'Filtering, dedup, the grouping, the windows and the sink are one job. Watermarks are per Kafka partition with 10 seconds of out-of-orderness and 60 seconds of idleness; the job sets its watermark interval to 1 second in its code (ExecutionConfig.setAutoWatermarkInterval), so watermarks, and the grouping flush before each one, come once a second; windows allow 5 minutes of lateness with a side output that is counted. State is in RocksDB on each task’s disk and checkpoints are incremental, so each one uploads the state files that changed since the last, not the whole 16 GB, and the service restarts the job from the newest checkpoint after a failure.',
        watch:
          'restartingTime and failingTime (downtime before Flink 2.2), numberOfFailedCheckpoints, lastCheckpointDuration, lastCheckpointSize, commitsSucceeded, cpuUtilization, heapMemoryUtilization and currentOutputWatermark. Custom: DuplicateClicks, FilteredClicks, LateClicksDropped, SinkRowsSkipped and records per task.',
      },
      {
        part: 'Counts table',
        service:
          'Amazon DynamoDB, on-demand, pre-warmed to 25,000 writes a second: partition key the counter key, sort key m#, h# or d# and the time, TTL on an expiry attribute',
        why: 'Holds minute, hour, day and progress rows and checks the condition on every write: provisional and not larger for the stream, a newer runAt for the batch, a moving value for exactThrough. Every allowed query is a range read of one partition key.',
        watch:
          'ConsumedWriteCapacityUnits, ConsumedReadCapacityUnits, ConditionalCheckFailedRequests, ThrottledRequests, WriteThrottleEvents, SystemErrors and SuccessfulRequestLatency.',
      },
      {
        part: 'Query API',
        service:
          'A second Application Load Balancer with AWS WAF, in front of Amazon ECS on AWS Fargate: 6 tasks, minimum healthy 100%, maximum 150%',
        why: 'Verifies the advertiser’s session token, builds the key from it, reads rows and the progress rows, and publishes the two lags. It holds no counts of its own.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount. Custom: CountsLagSeconds, ExactLagMinutes and DaysLagHours.',
      },
      {
        part: 'Archiver',
        service:
          'An Amazon ECS service on AWS Fargate, 4 tasks in one consumer group, minimum healthy 50%',
        why: 'Writes one columnar file per partition every 5 minutes or 128 MB and commits its position only after Amazon S3 has acknowledged the file.',
        watch:
          'MSK MaxOffsetLag for its consumer group, which the brokers publish. Custom: files written and write failures.',
      },
      {
        part: 'Raw archive and exact counts',
        service:
          'Amazon S3 Standard, one bucket: raw/ expires after 400 days and counts/ after 400 days, by lifecycle rules',
        why: 'Durable storage a batch job can read in parallel. A listing shows a file as soon as its write is acknowledged, which the completeness check relies on.',
        watch: 'BucketSizeBytes and NumberOfObjects, daily; with request metrics on, 5xxErrors.',
      },
      {
        part: 'Hourly batch',
        service:
          'Amazon EMR Serverless running Apache Spark, started by an Amazon EventBridge Scheduler schedule at minute 20 of every hour, with a 50-minute limit per run',
        why: 'Reconciles up to two hours per run, oldest first, from the archive, then writes the day rows of the oldest day that ended at least an hour before exactThrough and has none, one day per run. Retries on the schedule are set to zero because the next hour is the retry. A person starts a backfill with a range.',
        watch:
          'SuccessJobs, FailedJobs and CancelledJobs for the application. Custom: ProvisionalDriftPercent, rows dropped by partition and offset, and run duration.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on both load balancers, AWS Secrets Manager, AWS KMS, IAM roles per service, AWS CloudTrail',
        why: 'The token signing keys are a secret shared with the ad server, read by the click tasks at start and rotated by key id. Events carry no address or user id. The log, the table, the bucket and the checkpoints are encrypted. Each role reaches only its own resources: click tasks only produce to the topic, the query API only reads the table, and only the stream job and the batch job write it.',
        watch:
          'WAF BlockedRequests per rule, and CloudTrail events for changes to roles, keys and the schedule.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Freshness and exactness are measured by the query tasks, which read the rows, not by the jobs that write them. Redirects are measured by their own load balancer and the archiver’s lag by the brokers.',
        watch: 'The objectives and alarms below.',
      },
    ],
    limits: [
      'An ECS container’s stop timeout defaults to 30 seconds and is at most 120 seconds; after it the container is killed. An ALB waits the deregistration delay, 300 seconds by default, for in-flight requests to a deregistering target, and a target that closes the connection before then gives the client a 5xx.',
      'In an ECS deployment the maximum percent counts running, pending and stopping tasks, and the minimum healthy percent is rounded up.',
      'A Kafka producer’s delivery.timeout.ms bounds the time to report success or failure after send returns, 2 minutes by default; buffer.memory caps the bytes waiting to be sent; when the buffer is full send blocks for up to max.block.ms, which this design sets to 0. linger.ms defaults to 5 since Kafka 4.0, and to 0 before it.',
      'A Kafka producer with idempotence does not write a record twice when it retries inside one session; a new request after a lost answer is a new record.',
      'MSK’s default configuration for three zones sets replication factor 3 and min.insync.replicas 2, and on a cluster without tiered storage sets unclean.leader.election.enable to true, which this design turns off. With acks=all a produce is refused when fewer than min.insync.replicas are in sync.',
      'MSK reports MaxOffsetLag per consumer group and topic, in records, and only while the group is stable or empty and has committed an offset. EstimatedMaxTimeLag is an estimate of drain time, not an age.',
      'Managed Service for Apache Flink gives each KPU 1 vCPU, 4 GB of memory and 50 GB of disk for state, adds one KPU per application, and has a default quota of 64 KPUs per application. Checkpoints default to every 60 seconds and go to storage the service owns; the service states no restart time, so 90 seconds is a planning figure.',
      'Flink’s Kafka source can generate watermarks per partition and merge them by taking the minimum, and an idle partition can be marked so it does not hold the watermark. Allowed lateness is 0 by default; a late element inside it fires an event-time window again, and after it the window’s state is removed and late data can only go to a side output.',
      'The Flink Kafka source recovers from the offsets in its checkpoint and commits them to the brokers only when a checkpoint completes, so commitsSucceeded rising is the sign that checkpoints still complete, though a commit the brokers refuse stops it too. The service publishes numberOfFailedCheckpoints, lastCheckpointDuration and lastCheckpointSize but no count of completed checkpoints. Its checkpoint timeout is 60 minutes with one checkpoint at a time, neither modifiable, and Apache Flink by default tolerates no failed checkpoint before it fails the job over.',
      'A new on-demand DynamoDB table sustains 4,000 writes and 12,000 reads a second and accommodates double its previous peak; warm throughput can be raised ahead of a peak and not lowered again. The default table quota is 40,000 read and 40,000 write units a second. A partition takes 1,000 write and 3,000 read units a second.',
      'A DynamoDB item is at most 400 KB, a Query returns at most 1 MB per page, and a conditional write that fails still uses write units. TTL deletes expired items within a few days, so the API filters by time and never relies on the deletion.',
      'ThrottledRequests has a data point only in a minute with a throttled request; alarms on DynamoDB metrics read them with FILL(metric, 0).',
      'Amazon S3 supports at least 3,500 writes and 11,000 GET or HEAD requests a second per partitioned prefix, and returns a stored object to any listing that starts after the write was acknowledged. A PutObject with If-None-Match or If-Match is refused with a 412 when the condition does not hold.',
      'EMR Serverless has a default quota of 16 concurrent vCPUs per account, raised before launch, and a job run times out after 12 hours unless a limit is set. EventBridge Scheduler starts targets with 60-second precision and allows retries to be set to 0.',
      'An AWS WAF rate-based rule counts requests per source address over 1, 2, 5 or 10 minutes, takes a short time to start acting and limits near the number set. WAF attaches to an ALB, not to an NLB.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count is reported only in minutes that have one, and RequestCount counts only requests for which a target was chosen. Each service therefore has its own load balancer, and the error ratio below adds the load balancer’s 5xx to both sides.',
      'A CloudWatch alarm reads more data points than its evaluation periods, so a silent metric treated as breaching fires only once the last real point has left that range, a few minutes later; Period × EvaluationPeriods can be at most one day for a period under an hour, which is 1,440 periods of one minute, and at most seven days otherwise; an alarm over an hour or more is still evaluated every minute.',
    ],
  },
  slos: [
    {
      objective: 'Redirect',
      target: '99.9% of /c/ requests answered within 50 ms and without a 5xx, over 28 days',
      measure:
        'On the click load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, and TargetResponseTime for latency. With every task down the ratio is 100%, not missing; it is missing only when RequestCount and HTTPCode_ELB_5XX_Count are both absent, and such a minute counts as failed. The usual p95 is 8 ms.',
    },
    {
      objective: 'Click logging',
      target: '99.99% of redirected clicks acknowledged by the log, over 28 days',
      measure:
        'ClickEventsDropped / ClicksRedirected, published by every click task each minute, with zero sent explicitly, as counts with no task dimension. The denominator counts every redirect, including those whose event was given up. A given-up event whose append landed is counted as dropped though it is billed, so the measure errs toward loss. A minute with no data counts as all dropped. It cannot see the buffer of a task that died, about 20 clicks per crash.',
    },
    {
      objective: 'Freshness',
      target: 'In 99.5% of minutes, on-time counts are written up to 90 s ago, over 28 days',
      measure:
        'CountsLagSeconds: the time since the end of the oldest minute not yet covered by the lowest closedThrough of the 16 sink tasks, or 0 when none has ended, published by every query task every 5 seconds with no dimensions. A minute is good when its Maximum is at most 90 s, and a minute with no data counts as missed. It is measured by the reader, so it covers the job, the sink and the table. A short silence may be bridged by the real points around it in the alarm’s evaluation range and missed by the 7-of-1,440 clause, while a long one pages through the 5-consecutive clause. Usually about 30 s at peak.',
    },
    {
      objective: 'Queries',
      target: '99.9% of queries answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'The same two measures on the query load balancer, with the same rules for absent and missing data. The usual p95 is about 40 ms.',
    },
    {
      objective: 'Exact counts',
      target:
        'In 99% of minutes, every hour that ended more than 3 hours ago is exact, over 28 days',
      measure:
        'ExactLagMinutes: now minus exactThrough, published by every query task. A minute is good when it is at most 240. Normally it peaks at about 95 just before a run finishes. A minute with no data counts as missed.',
    },
    {
      objective: 'Agreement',
      target:
        'In 99% of reconciled hours, ProvisionalDriftPercent for the 1,000 largest ads is at most 0.1%, over 28 days',
      measure:
        'Published by the batch job once per hour it reconciles, once the lowest closedThrough is at or past the hour’s end plus 5 minutes, or by the next run if it is not: the total absolute difference between their provisional minute sums and their exact hour counts, in percent of the exact total. Usually 0.00. Hours never reconciled are counted by Exact counts.',
    },
  ],
  alarms: [
    {
      name: 'Redirect errors',
      metric:
        'On the click ALB, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 40 ms in one window',
      meaning:
        'Redirects fail or are slow: too few tasks, or tasks stuck on CPU or memory. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 40 ms is tighter than 50. With every task down the load balancer answers 503 itself and the ratio reads 100%; the 6-hour clause pages first, at its next evaluation a few minutes later, since 9 seconds of total failure is already 0.04% of 6 hours. It returns to OK once both windows it reads are under the thresholds, which for the 6-hour clause can take hours after an outage.',
    },
    {
      name: 'Clicks not logged',
      metric:
        'Custom, from the click tasks: ClickEventsDropped / ClicksRedirected above 1% for 3 consecutive 1-minute periods, or above 0.005% over a 6-hour period; missing data counts as breaching',
      meaning:
        'The log is not acknowledging: a partition under its minimum, a stalled cluster or a network problem. The 6-hour clause keeps every 6-hour period at or under 0.005%, half the 0.01% the objective allows; about a second of total loss trips it, so it pages first for an outage, and the 1-minute clause says whether it is still going on. Tasks send zero explicitly, so silence means every task stopped publishing, and Redirect errors fires too. The 1-minute clause returns to OK a few minutes after drops stop; the 6-hour clause once the period is back under 0.005%.',
    },
    {
      name: 'Counts stale',
      metric:
        'Custom, from the query tasks: Maximum CountsLagSeconds above 75 s for 5 consecutive 1-minute periods, or above 90 s in 7 of the last 1,440 1-minute periods; missing data counts as breaching',
      meaning:
        'Minute counts are not being written: the job is down, behind or restarting again and again, the sink is throttled, or the progress rows cannot be read. 75 s is tighter than the 90-second bound. One restart keeps the lag above 75 s for about 2 minutes and does not page. The second clause counts missed minutes over 24 hours: two restarts make 6 and pass, a third makes 9 and pages, and 28 days in which it never fires hold at most 6 × 28 = 168 missed minutes, inside the 201. The readers publish it, so a dead job cannot silence it; if every query task is silent it fires a few minutes later. The first clause returns to OK once the lag is under 75 s, the second once fewer than 7 missed minutes are left in the last 24 hours.',
    },
    {
      name: 'Checkpoints failing',
      metric:
        'Managed Flink: the rate of numberOfFailedCheckpoints above 0 in 3 of the last 30 1-minute periods, or lastCheckpointDuration above 30 s, or the Kafka source’s commitsSucceeded not rising for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'The job counts but does not save, so the next restart goes back further than 60 seconds and costs more of the freshness budget. The third clause sees a checkpoint that hangs: offsets are committed only when a checkpoint completes, so 5 minutes without a commit are 5 minutes without a checkpoint, or brokers refusing the commits: a commit failure alone trips this clause too, and the page then says to check the brokers before the checkpoints. The service publishes no count of completed checkpoints, which is why this clause reads the source’s commits. When the third clause fires, a restart would be about 450 seconds behind and take about 225 seconds to catch up at peak. Usually state has grown or a task is under pressure. It returns to OK when fewer than 3 of the last 30 minutes had a failed checkpoint, the last one took at most 30 s and a commit has succeeded in the last 5 minutes.',
    },
    {
      name: 'Log unhealthy',
      metric:
        'MSK UnderMinIsrPartitionCount above 0 or OfflinePartitionsCount above 0 for 2 minutes, or KafkaDataLogsDiskUsed above 70% on any broker, read as a metric-math maximum over the six brokers; missing data counts as breaching',
      meaning:
        'Some partitions refuse appends, so their clicks will be dropped after 120 seconds, 1 in 32 per partition, or a disk is filling toward the point where 72 hours cannot be kept. One broker or one zone does not fire it; a second broker in another zone does. It returns to OK a few minutes after every partition has two in-sync replicas again.',
    },
    {
      name: 'Archive behind',
      metric:
        'MSK MaxOffsetLag for the archiver’s consumer group above 2 million records for 15 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'The archiver is not keeping up or not running. Normal work swings up to one five-minute file per partition, about 562,500 records at peak. 2 million records are about 18 minutes at peak and 53 at the average rate, far inside 72 hours and early enough that hourly runs only wait. The brokers publish it, so it works with every archiver task dead. It returns to OK a few minutes after the lag is under 2 million.',
    },
    {
      name: 'Exact late',
      metric:
        'Custom, from the query tasks: ExactLagMinutes above 170, or DaysLagHours above 28, for one 5-minute period; missing data counts as breaching',
      meaning:
        'Two runs in a row did not complete the next hour: the archive has a gap or is behind, the job fails, or the schedule is not starting it. Normally the value stays under 95 and one missed run brings it to 155. It fires 70 minutes before the 240-minute bound, with one more scheduled run in between. DaysLagHours, now minus daysThrough, normally peaks near 25.8 hours, just before the 01:20 run writes the day that ended at midnight UTC; one missed run moves it to about 27, so above 28 means at least two runs in a row did not write it. Day views then fall back to exact hour rows, so the answer stays right and only costs more reads. It returns to OK when a run moves exactThrough or daysThrough and the query tasks read it, within a few minutes.',
    },
    {
      name: 'Provisional drift',
      metric:
        'Custom, from the batch job, on the latest hourly value: ProvisionalDriftPercent above 0.05; missing data keeps the current state',
      meaning:
        'Minute counts were further from the exact ones than late clicks explain: a counting bug in the stream job, skipped rows, or clicks later than the lateness, from a wrong clock or a partition the job could not read for minutes. 0.05% is tighter than the 0.1% of the objective. A ticket, not a page; a run that does not happen is Exact late’s, and an hour whose minutes are not all written yet is measured by the next run instead. It returns to OK with the next reconciled hour if it is back in range.',
    },
    {
      name: 'Sink rows skipped',
      metric:
        'Custom, from the stream job: SinkRowsSkipped above 0 in a 5-minute period; missing data counts as not breaching',
      meaning:
        'A minute row could not be written and was skipped, which only a bug produces. The hourly batch writes that hour’s exact row anyway; the minute needs a backfill. A dead job is Counts stale’s, so silence is not breaching here. It returns to OK after a 5-minute period with no skipped row.',
    },
    {
      name: 'Query API errors',
      metric:
        'On the query ALB, over 5-minute windows: the same error ratio above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 400 ms in one window',
      meaning:
        'Queries fail or are slow: tasks down, or the table slow or throttling reads. The clauses keep errors and slow answers under the 0.1% the objective allows, and 400 ms is tighter than 500. It returns to OK once both windows it reads are under the thresholds.',
    },
  ],
  evolution: {
    mvp: 'One click service, a small log, a stream job with parallelism 2 that dedups and writes minute rows per ad, and a query API over them. From the first day: the signed token with the click id, the log partitioned by click id, clickedAt as the clock, full-count rows under a condition, and the archive, because raw clicks that were not kept cannot be recounted later. Left out at first: campaign keys, the grouping before the shuffle, and the hourly batch, which can be written when the first invoice is due and run over the archive from day one.',
    atScale: [
      'At 10x (600,000 clicks a second at peak) the click tasks become 450 and the log 320 partitions, and the stream job’s parallelism of 160 needs a raised KPU quota; the query API then expects 160 progress rows. A new partition count rehashes click ids, so the log is cut over to a new topic at a quiet hour and both paths read the old one to its end. For the 70 minutes after the switch a click id can have a copy in each topic: each path still counts it one time, by id, but the two can pick different copies as the first, the batch by append time, so a click can sit in different minutes on the two paths, and the cutover is noted beside the drift of those hours. Dedup state is 160 GB at a sustained peak, still 1 GB per task.',
      'At 10x the minute boundary writes 2.5 million rows. The sink spreads them over more seconds or the table is pre-warmed past the default 40,000-unit quota, which is raised; the freshness budget pays the difference.',
      'At 10x the batch writes 12 million hour rows an hour. It writes only the rows that changed since the previous run of the same hour, or the hour views read the exact counts straight from the archive’s count files.',
      'At 100x, one Region is too far from most users. Each Region redirects and logs its own clicks; counting stays per Region and the query API sums the Regions for an advertiser.',
      'More dimensions or ad-hoc grouping is the point to add a columnar store fed from the archive and the minute rows, beside the table rather than in place of it.',
    ],
    firstBottleneck:
      'The table at the minute boundary: every key with a click writes at the same moment, so the burst grows with the number of active ads, not with clicks, and it is what the freshness budget pays for. Second is the stream job as one unit: every restart or deploy stops all counting for about 90 seconds.',
    avoided: [
      'Writing the click to the log before the redirect. It makes every user wait on three replicas to save about 20 clicks per task crash. Worth revisiting only if lost clicks start to matter more than a slow redirect.',
      'A local disk buffer with a shipper. A Fargate task’s disk dies with the task, so it would add a process without covering the crash.',
      'Transactional writes tied to checkpoints. Full counts by row key under a condition are already safe to repeat.',
      'Exact minute rows every hour. They would double the writes for minutes whose drift is normally zero; the batch measures the drift and a backfill rewrites minutes when it is not.',
      'A cache in front of the table. 300 queries a second at about 25 read units each are well inside the table; worth adding when dashboards poll far more.',
      'Salting hot ads. Grouping before the shuffle handles any ad without deciding which ones are hot.',
      'A fraud model. It is a product of its own; worth adding as a filter in the batch path, rerun as a backfill.',
      'A standby copy of the stream job. A restart costs 3 of 201 minutes; worth adding when the freshness target is tighter than a restart.',
    ],
  },
};
