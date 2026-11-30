import type { Design } from '../types';

export const jobScheduler: Design = {
  slug: 'job-scheduler',
  title: 'Distributed job scheduler',
  summary:
    'Run millions of one-off and recurring jobs at the right time: acknowledge a job only once it is on a quorum of copies, make a duplicate run harmless, retry what fails, and keep working when machines die.',
  difficulty: 'Medium',
  minutes: 9,
  requirements: {
    functional: [
      'Schedule a job to run once at a given time, or on a recurring schedule (cron).',
      'Run the job, retry it on failure, and give up after a limit.',
      'Read, change, pause, resume or cancel a job, replay a dead-lettered run, and see the history of every run.',
    ],
    nonFunctional: [
      'Durable: a job is acknowledged only after its write is stored on a quorum of copies across zones, so it survives restarts and machine failures.',
      'Each run starts within a few seconds of its scheduled time.',
      'At-least-once execution, with job code written so a duplicate is harmless.',
      'Scale to about 100 million runs a day (about 1.2K a second on average, 50K in the peak second) by adding machines.',
      'Each service can schedule, see and cancel only its own jobs, payloads carry references instead of secrets, and every connection is authenticated and encrypted.',
    ],
    outOfScope: [
      'Workflow orchestration with dependencies between jobs.',
      'The business logic inside each job.',
      'Precision below one second.',
      'Running untrusted code from customers, which needs sandboxing.',
      'Active-active scheduling of the same job in two regions.',
    ],
  },
  entities: [
    {
      name: 'Job',
      description:
        'Owner, type, payload with its schema version, schedule (time or cron plus time zone), catch-up policy, priority, partition, next run time, status.',
    },
    {
      name: 'Run',
      description:
        'One occurrence of a job, unique by (job id, scheduled time): status, attempt number, dispatch deadline, last heartbeat, worker, start, end, result.',
    },
    {
      name: 'Partition lease',
      description: 'Which dispatcher owns which slice of jobs, until when, and under which epoch.',
    },
  ],
  api: [
    {
      method: 'POST',
      path: '/jobs',
      description:
        'Body: type, payload (with schemaVersion), runAt or cron + timeZone, maxAttempts, catchUp (runOnce, runAll or skip), priority (standard or critical), idempotencyKey. Returns 201 with the job id.',
    },
    {
      method: 'GET',
      path: '/jobs/{id}',
      description: 'The job with its schedule, status and next run time, only for its owner.',
    },
    {
      method: 'PATCH',
      path: '/jobs/{id}',
      description:
        'Changes the schedule, payload or limits. The next run time is recomputed in the same update; an occurrence already claimed is not recalled.',
    },
    {
      method: 'POST',
      path: '/jobs/{id}/pause · /jobs/{id}/resume · /jobs/{id}/cancel',
      description:
        'Pause and cancel stop future runs. With stopRunning, a run in progress is asked to stop at its next checkpoint. Resume computes the next run from the current time; occurrences that fell inside the pause are not run.',
    },
    {
      method: 'POST',
      path: '/jobs/{id}/runs/{runId}/replay',
      description:
        'Called by the owner, or by the tool that drains the dead-letter queue. Returns a dead-lettered run to dispatched with a new attempt budget and a deadline already past, so the sweeper enqueues it. The run id does not change, which keeps the replay harmless.',
    },
    {
      method: 'GET',
      path: '/jobs/{id}/runs',
      description: 'History of every attempt with status, duration and error.',
    },
  ],
  dataFlow: [
    'A service schedules a job; it is stored with its next run time.',
    'Dispatchers, each owning a slice of jobs, claim the ones that are due and put them on a queue.',
    'Workers run them idempotently, report progress and record the result; failures are retried, then dead-lettered.',
  ],
  highLevel: {
    label: 'Run a job through the scheduler',
    intro:
      'Follow one job from the moment it is scheduled until it has run, including what happens when a worker dies or the job keeps failing. The design grows as it needs to: watch a midnight burst leave one dispatcher behind until partitions and leases join, then the queue, workers and history. Numbers are illustrative; the rate shown is runs coming due, not API calls, P95 is how late a job starts, and the error rate is the share of runs that fail, not of API calls. Press play, or step through the stages.',
    nodes: [
      { id: 'service', title: 'Services', detail: 'Schedule a job', column: 0, row: 'middle' },
      { id: 'api', title: 'Scheduler API', detail: 'Validate + store', column: 1, row: 'middle' },
      { id: 'jobs', title: 'Jobs table', detail: 'Indexed by next run', column: 2, row: 'middle' },
      {
        id: 'leases',
        title: 'Partition leases',
        detail: 'One owner per slice',
        column: 3,
        row: 'top',
        appearsAt: 3,
      },
      {
        id: 'dispatcher',
        title: 'Dispatchers',
        detail: 'Claim due jobs',
        column: 3,
        row: 'middle',
        appearsAt: 2,
      },
      {
        id: 'queue',
        title: 'Work queue',
        detail: 'Ready to run',
        column: 4,
        row: 'middle',
        appearsAt: 5,
      },
      {
        id: 'history',
        title: 'Run history',
        detail: 'Every attempt',
        column: 5,
        row: 'top',
        appearsAt: 7,
      },
      {
        id: 'workers',
        title: 'Workers',
        detail: 'Idempotent, heartbeat',
        column: 5,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'dlq',
        title: 'Dead letters',
        detail: 'Alert + replay',
        column: 5,
        row: 'bottom',
        appearsAt: 8,
      },
    ],
    edges: [
      ['service', 'api'],
      ['api', 'jobs'],
      ['leases', 'dispatcher'],
      ['jobs', 'dispatcher'],
      ['dispatcher', 'queue'],
      ['queue', 'workers'],
      ['workers', 'history'],
      ['workers', 'dlq'],
    ],
    stages: [
      {
        title: 'Schedule and store durably',
        narration:
          'A service posts a job with its schedule and an idempotency key. The API validates it, computes the first run time, stores it in a database and replies only once that write is durable.',
        tradeoff:
          'Timers in memory or a cron file on one machine are simple, but a restart loses them and nobody can query them. A database survives failures and lets you list, pause and cancel jobs, at the cost of becoming the component every run depends on.',
        nodes: ['service', 'api', 'jobs'],
        travel: [
          ['service', 'api'],
          ['api', 'jobs'],
        ],
        short: 'Schedule',
        metrics: { requestsPerSecond: '1.2K', errorRate: '0%' },
        load: { api: 15, jobs: 15 },
      },
      {
        title: 'Find due jobs with an index',
        narration:
          'Every job row has a next run time with an index on it. Finding what is due is a range query: everything scheduled up to now that is not yet claimed.',
        tradeoff:
          'Polling an indexed table every second is easy to build and keeps scheduling transactional. Delay queues or in-memory timing wheels can be more precise and scale further, but make it harder to change or cancel a job after it is scheduled.',
        nodes: ['jobs'],
        travel: [],
        short: 'Due index',
        metrics: { requestsPerSecond: '1.2K', errorRate: '0%' },
        load: { jobs: 20 },
      },
      {
        title: 'Midnight leaves one dispatcher behind',
        narration:
          'At first a single dispatcher polls the table for due jobs. Many teams schedule daily jobs at midnight, so tens of thousands come due in the same second. The one dispatcher claims them as fast as it can, and the last jobs of the burst start minutes late.',
        tradeoff:
          'A bigger machine buys a little headroom, but one dispatcher is still a ceiling on throughput and a single point of failure: if it dies, nothing runs until it is replaced. The work needs to be split so several dispatchers can claim jobs at the same time without stepping on each other.',
        nodes: ['jobs', 'dispatcher'],
        travel: [['jobs', 'dispatcher']],
        short: 'Midnight burst',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '4 min',
          errorRate: '0.1%',
          healthy: '1 / 1',
          alerts: ['p95Latency'],
        },
        load: { jobs: 80, dispatcher: 100 },
      },
      {
        title: 'Split the work into partitions',
        narration:
          'More dispatchers join. Jobs are hashed into a fixed number of partitions. Each dispatcher holds a time-limited lease on some partitions and only looks at those jobs. Four dispatchers that still claim one row at a time clear the burst in about a minute instead of four: better, but still late.',
        tradeoff:
          'A single leader dispatcher is simpler, but caps throughput and leaves a gap while a new leader is chosen. Partitions with leases scale by adding dispatchers, and if one dies its lease expires and another takes over its slice.',
        nodes: ['leases', 'dispatcher'],
        travel: [['leases', 'dispatcher']],
        short: 'Partitions',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '1 min',
          errorRate: '0.1%',
          healthy: '4 / 4',
          alerts: ['p95Latency'],
        },
        load: { leases: 20, dispatcher: 60, jobs: 55 },
        traffic: [{ edge: ['leases', 'dispatcher'], kind: 'health' }],
      },
      {
        title: 'Claim and advance in one step',
        narration:
          'A dispatcher claims due jobs in batches of 500 under a row lock that skips rows already locked, marks them dispatched, writes a run record with a dispatch deadline, and for recurring jobs computes the next run time, all in the same transaction.',
        tradeoff:
          'Claiming and advancing atomically is what stops the same run from being fired twice when two dispatchers overlap. Skipping locked rows lets several dispatchers work on the same table without waiting on each other. Batches take the four dispatchers from 800 claims a second to 50,000, at the cost of larger transactions on the primary.',
        nodes: ['jobs', 'dispatcher'],
        travel: [['jobs', 'dispatcher']],
        short: 'Claim',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '1 s',
          errorRate: '0.1%',
          healthy: '4 / 4',
        },
        load: { jobs: 55, dispatcher: 60 },
      },
      {
        title: 'Hand off to a work queue',
        narration:
          'Claimed jobs are put on a queue. The workers of the next stage pull from it, and their pool scales on how many jobs are waiting. At the peak the hop through the queue to a worker adds about a second to the second the claims take. The claim and the enqueue are two separate steps, so a sweeper, a small background task that is not drawn, puts back on the queue any run that was claimed but not started by its deadline.',
        tradeoff:
          'The queue separates deciding when to run from actually running, so slow jobs never delay scheduling. It delivers at least once, which means the job code itself must tolerate running twice.',
        nodes: ['dispatcher', 'queue'],
        travel: [['dispatcher', 'queue']],
        short: 'Work queue',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '2 s',
          errorRate: '0.1%',
          healthy: '4 / 4',
        },
        load: { dispatcher: 55, queue: 50 },
      },
      {
        title: 'Run idempotently, with a heartbeat',
        narration:
          'A worker runs the job using the run id as an idempotency key for its side effects, and sends heartbeats while it works. If the heartbeats stop, the sweeper declares the run lost and it is retried.',
        tradeoff:
          'True exactly-once execution across machines needs heavy coordination. At-least-once plus idempotent jobs gets the same effect for far less. The heartbeat interval trades detection speed against overhead.',
        nodes: ['queue', 'workers'],
        travel: [['queue', 'workers']],
        short: 'Run',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '2 s',
          errorRate: '0.1%',
          healthy: '4 / 4',
        },
        load: { queue: 50, workers: 70 },
        traffic: [{ edge: ['queue', 'workers'], kind: 'heavy' }],
      },
      {
        title: 'Record every attempt',
        narration:
          'Each attempt is written to the run history: start, end, worker, result and error. The "Runs overdue or stuck" alarm fires when a run is still not finished past its retry window, not only when it fails.',
        tradeoff:
          'Storing every attempt costs space, so history expires after 30 days. In return, "did my job run?" has an answer for those 30 days, and a run that silently never started is caught by the "Runs overdue or stuck" alarm instead of by a customer.',
        nodes: ['workers', 'history'],
        travel: [['workers', 'history']],
        short: 'History',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '2 s',
          errorRate: '0.1%',
          healthy: '4 / 4',
        },
        load: { workers: 70, history: 40 },
      },
      {
        title: 'Retry, then dead-letter',
        narration:
          'A failed run is retried with exponential backoff and jitter. After the maximum attempts it goes to a dead-letter queue and alerts the owning team, who can fix and replay it.',
        tradeoff:
          'Retrying forever hides bugs and burns resources; giving up silently loses work. A bounded number of retries with a dead-letter queue makes every permanent failure visible and recoverable.',
        nodes: ['workers', 'dlq'],
        travel: [['workers', 'dlq']],
        short: 'Retry + DLQ',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '2 s',
          errorRate: '0.3%',
          healthy: '4 / 4',
        },
        load: { workers: 70, dlq: 15 },
        traffic: [{ edge: ['workers', 'dlq'], kind: 'failed' }],
      },
      {
        title: 'Catch up after downtime',
        narration:
          'If the scheduler was down, recurring jobs may have missed runs. Each job declares a catch-up policy: run once now, run every missed occurrence, or skip to the next. An occurrence the policy skips is still recorded, as a run in the skipped state, so it is not mistaken for a lost one. While the missed runs drain, starts are late and the lateness alarm stays on.',
        tradeoff:
          'There is no single right answer: a billing job must run every missed period, while a cache refresh only needs the latest one. Making it a per-job setting avoids both duplicate work and silently skipped periods.',
        nodes: ['jobs', 'dispatcher'],
        travel: [['jobs', 'dispatcher']],
        short: 'Catch up',
        metrics: {
          requestsPerSecond: '50K',
          p95Latency: '30 s',
          errorRate: '0.1%',
          healthy: '4 / 4',
          alerts: ['p95Latency'],
        },
        load: { jobs: 75, dispatcher: 85 },
      },
    ],
  },
  flows: [
    {
      id: 'schedule',
      title: 'Schedule a job',
      kind: 'sync',
      summary:
        'The billing service schedules "charge account 7 every month on the 1st at 09:00 Buenos Aires time". It gets a 201 only once the write is on a quorum of copies across three zones.',
      runsOn: 'ALB → Scheduler API on ECS → Aurora PostgreSQL commit across three zones',
      participants: [
        { id: 'svc', label: 'Billing service', service: 'Caller' },
        { id: 'api', label: 'Scheduler API', service: 'ECS Fargate' },
        { id: 'db', label: 'Jobs table', service: 'Aurora PostgreSQL' },
      ],
      steps: [
        {
          from: 'svc',
          to: 'api',
          label: 'POST /jobs {cron, timeZone, idempotencyKey}',
          note: 'The caller signs the request with its own identity, and sends an idempotency key so a retried POST cannot create a second job.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'owner check, next run in local time → UTC',
          note: 'The API checks the caller may create jobs of this type, computes the next 09:00 in Buenos Aires and stores it as UTC.',
        },
        {
          from: 'api',
          to: 'db',
          label: 'INSERT job, unique idempotency key',
          note: 'The row goes in with its owner, schedule and next run time. A repeated key returns the existing job instead.',
        },
        {
          from: 'db',
          to: 'api',
          label: 'committed on a quorum',
          note: 'Aurora acknowledges the commit only after a quorum of storage copies across three zones has it, so losing a node loses nothing.',
          style: 'reply',
        },
        {
          from: 'api',
          to: 'svc',
          label: '201 {jobId}',
          note: 'Only now is the job acknowledged. From here on it will run at least once per occurrence.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'dispatch',
      title: 'Claim and dispatch',
      kind: 'scheduled',
      summary:
        'Every second, each dispatcher claims the due jobs of the partitions it leases, advances recurring ones, and puts the runs on the queue.',
      runsOn: 'Dispatchers on ECS → Aurora claim transaction → SQS',
      participants: [
        { id: 'disp', label: 'Dispatcher', service: 'ECS' },
        { id: 'db', label: 'Jobs and leases', service: 'Aurora PostgreSQL' },
        { id: 'sqs', label: 'Work queue', service: 'SQS' },
      ],
      steps: [
        {
          from: 'disp',
          to: 'db',
          label: 'BEGIN; SELECT leases … FOR SHARE; check epochs',
          note: 'The transaction first reads the lease rows of the partitions this dispatcher holds, partition 17 among them, with a shared lock and checks that it still holds each one with its epoch, so one batch of 500 can span all of its partitions. A takeover has to update a lease row, so it cannot commit in the middle of the claim, and a dispatcher that lost a lease cannot claim from that partition. Claim transactions run with a statement timeout and an idle-in-transaction timeout shorter than the lease, so the database aborts the claim of a frozen dispatcher and its lock does not hold up the takeover.',
        },
        {
          from: 'disp',
          to: 'db',
          label: 'SELECT due … FOR UPDATE SKIP LOCKED LIMIT 500',
          note: 'Due rows are found by the next-run index, compared to the database clock. Skipping locked rows lets dispatchers work side by side.',
        },
        {
          from: 'disp',
          to: 'db',
          label: 'INSERT runs; advance next run; COMMIT',
          note: 'One run per (job, scheduled time), guarded by a unique key, a dispatch deadline, and the next occurrence for recurring jobs, all in one commit.',
        },
        {
          from: 'disp',
          to: 'sqs',
          label: 'SendMessageBatch {runId, attempt}',
          note: 'The message carries the run id and attempt number, never the payload, which stays in the database. A batch call takes at most 10 messages, so a claim of 500 goes out as 50 calls in parallel. If the dispatcher dies before this, the sweeper re-enqueues the run.',
        },
      ],
    },
    {
      id: 'run',
      title: 'Run a job',
      kind: 'queue',
      summary:
        'A worker takes the run from the queue, starts each attempt only once, does the work with the run id as an idempotency key, and records the result.',
      runsOn:
        'SQS → worker on ECS → Aurora conditional start → target system → run history in DynamoDB',
      participants: [
        { id: 'sqs', label: 'Work queue', service: 'SQS' },
        { id: 'worker', label: 'Worker', service: 'ECS' },
        { id: 'db', label: 'Runs', service: 'Aurora PostgreSQL' },
        { id: 'target', label: 'Payments API', service: 'Target system' },
        { id: 'hist', label: 'Run history', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'sqs',
          to: 'worker',
          label: 'ReceiveMessage {runId, attempt}',
          note: 'The message becomes invisible to other workers for the visibility timeout; it is deleted only after the run is recorded.',
        },
        {
          from: 'worker',
          to: 'db',
          label:
            'UPDATE run SET status = running, start_token = :t WHERE id = :run AND status = dispatched AND attempt = :n',
          note: 'A conditional start: if another worker already started this attempt, or the attempt number in the message is stale, no row changes and this copy is dropped as a duplicate. The update also writes a start token that the worker generates for this delivery: if its reply was lost and the retried update changes no row, the worker reads the row, finds its own token on the same attempt, still running, and carries on, instead of dropping a run that it alone started. A worker sends this update for all the runs of one receive batch, up to 10, in one statement that returns the ids it won, and the same transaction takes the concurrency slots of their tenant and job type.',
        },
        {
          from: 'worker',
          to: 'target',
          label: 'charge, Idempotency-Key: runId',
          note: 'If an attempt is retried after it already charged, the payments API sees the same key and returns the first result.',
        },
        {
          from: 'worker',
          to: 'db',
          label: 'heartbeat every 10 s',
          note: 'While the job works, heartbeats keep the run alive; a worker sends the heartbeats of all its runs in one statement. A heartbeat, and the checkpoint a long job saves with it, carries the attempt number and is rejected for a stale attempt, so an old worker that wakes up cannot overwrite the checkpoint of the new attempt. Three missed ones and the sweeper declares the run lost and retries it, or records it dead-lettered if that was the last allowed attempt.',
          style: 'async',
        },
        {
          from: 'worker',
          to: 'db',
          label: 'finish: succeeded',
          note: 'The result is accepted only for the current attempt, which acts as a fencing token against an old attempt that wakes up. A worker flushes the finishes of runs that end together in one statement, which also gives back their concurrency slots.',
        },
        {
          from: 'worker',
          to: 'hist',
          label: 'append attempt',
          note: 'Start, end, worker and result are copied to the history, kept 30 days. The run record in Aurora is the source of truth: if this append is lost, a daily replay copies finished runs, each with the attempt list on its row, to the history before their rows are dropped. An attempt whose worker died is appended by the sweeper that declares it lost.',
          style: 'async',
        },
      ],
    },
    {
      id: 'retry',
      title: 'Retry, then dead-letter',
      kind: 'queue',
      summary:
        'The payments API is down. The run is retried with backoff and, after the last attempt, lands in a dead-letter queue that pages the owning team.',
      runsOn:
        'Worker on ECS → Aurora → SQS delayed message → SQS dead-letter queue → CloudWatch alarm',
      participants: [
        { id: 'worker', label: 'Worker', service: 'ECS' },
        { id: 'db', label: 'Runs', service: 'Aurora PostgreSQL' },
        { id: 'sqs', label: 'Work queue', service: 'SQS' },
        { id: 'dlq', label: 'Dead letters', service: 'SQS DLQ' },
        { id: 'team', label: 'Owning team', service: 'Alarm' },
      ],
      steps: [
        {
          from: 'worker',
          to: 'db',
          label: 'attempt 1 failed: 503',
          note: 'One conditional update adds the failed attempt with its error to the short attempt list kept on the run row, raises the attempt number and returns the run to dispatched with a new deadline of now + backoff + 30 s.',
        },
        {
          from: 'worker',
          to: 'sqs',
          label: 'requeue {runId, attempt 2}, delay 30 s ± jitter',
          note: 'Exponential backoff with jitter, so a struggling target is not hammered by every job at once. The delay is capped at 15 minutes, the longest an SQS message can be delayed. If this send is lost, the sweeper finds the run past its deadline and enqueues it.',
          style: 'async',
        },
        {
          from: 'worker',
          to: 'dlq',
          label: 'attempt 5 failed → dead letter',
          note: 'After the maximum attempts the worker first records the run as dead-lettered, then sends it to the dead-letter queue, emits the "runs dead-lettered" metric and marks the run as sent. The record is the durable fact: the sweeper repeats the send and the metric for any dead-lettered run not yet marked as sent, so the run ends in a recorded state instead of disappearing.',
        },
        {
          from: 'dlq',
          to: 'team',
          label: 'alarm: new dead letters',
          note: 'The page is routed by the job type and owner on the "runs dead-lettered" metric, emitted in the step that sends the dead letter and marks it as sent, which the sweeper repeats if the worker died before it. The team fixes the cause and replays the run; its run row is kept until then, and the same run id keeps the replay harmless.',
          style: 'async',
        },
      ],
    },
    {
      id: 'sweeper',
      title: 'Sweep a lost dispatch',
      kind: 'scheduled',
      summary:
        'A dispatcher committed a claim and crashed before sending the message. Nothing would ever run it, so a sweeper looks for runs dispatched but not started. The same sweeper watches heartbeats and declares runs lost.',
      runsOn: 'Sweeper task on ECS → Aurora → SQS',
      participants: [
        { id: 'sweep', label: 'Sweeper', service: 'ECS' },
        { id: 'db', label: 'Runs', service: 'Aurora PostgreSQL' },
        { id: 'sqs', label: 'Work queue', service: 'SQS' },
      ],
      steps: [
        {
          from: 'sweep',
          to: 'db',
          label: 'runs dispatched, past deadline (30 s)',
          note: 'Every few seconds it queries runs still in the dispatched state past their dispatch deadline.',
        },
        {
          from: 'db',
          to: 'sweep',
          label: 'run 9031',
          note: 'The claim committed, the next occurrence already advanced, but no worker ever started it.',
          style: 'reply',
        },
        {
          from: 'sweep',
          to: 'sqs',
          label: 'SendMessage {runId: 9031, attempt: 1}',
          note: 'If the original message did get through, two now exist; the conditional start lets only one worker run it. The sweeper then moves the deadline forward and doubles its wait on each re-send of the same run, from 30 s up to 10 minutes, so a run waiting in a long queue gets a handful of extra messages instead of one every 30 s.',
        },
        {
          from: 'sweep',
          to: 'sweep',
          label: 'count first re-sends',
          note: 'Only the first re-send of a run is counted. A steady rise means dispatchers are dying, the queue rejects writes, or runs are waiting in the queue for more than 30 s, so it has an alarm.',
        },
      ],
    },
    {
      id: 'lease',
      title: 'A dispatcher dies',
      kind: 'async',
      summary:
        'The dispatcher holding partition 17 stops. Its lease expires, another takes it with a higher epoch, and the old one cannot claim if it wakes up.',
      runsOn: 'Dispatchers on ECS → lease rows in Aurora with an epoch',
      participants: [
        { id: 'd1', label: 'Dispatcher 1', service: 'ECS, paused' },
        { id: 'db', label: 'Leases', service: 'Aurora PostgreSQL' },
        { id: 'd2', label: 'Dispatcher 2', service: 'ECS' },
      ],
      steps: [
        {
          from: 'd1',
          to: 'd1',
          label: 'long GC pause',
          note: 'Dispatcher 1 holds partition 17 with epoch 41 and stops renewing. Jobs in that partition wait; none are lost.',
        },
        {
          from: 'd2',
          to: 'db',
          label: 'take expired lease → epoch 42',
          note: 'After about 10 s the lease expires and dispatcher 2 takes it, raising the epoch.',
        },
        {
          from: 'd2',
          to: 'db',
          label: 'claim backlog',
          note: 'The waiting jobs start a little over one lease period late (the lease, plus the wait until dispatcher 2 next looks for expired leases), then the partition is on time again.',
        },
        {
          from: 'd1',
          to: 'db',
          label: 'claim with epoch 41 → rejected',
          note: 'Dispatcher 1 wakes up and tries to claim. The epoch check inside the transaction fails, so it drops the partition instead of firing jobs twice.',
        },
      ],
    },
    {
      id: 'reconcile',
      title: 'Hourly reconciliation',
      kind: 'scheduled',
      summary:
        'The check behind the "no lost jobs" SLO. Every hour, a reconciler recomputes which occurrences were due and looks for any without a run record.',
      runsOn: 'EventBridge Scheduler, hourly → reconciler task on ECS → Aurora → CloudWatch alarm',
      participants: [
        { id: 'eb', label: 'Hourly trigger', service: 'EventBridge Scheduler' },
        { id: 'rec', label: 'Reconciler', service: 'ECS task' },
        { id: 'db', label: 'Jobs and runs', service: 'Aurora PostgreSQL' },
        { id: 'alarm', label: 'On-call', service: 'CloudWatch alarm' },
      ],
      steps: [
        {
          from: 'eb',
          to: 'rec',
          label: 'start, 10:05',
          note: 'Once an hour is far above the one-minute granularity of EventBridge schedules, so a managed schedule fits here, unlike the sweeper.',
          style: 'async',
        },
        {
          from: 'rec',
          to: 'db',
          label: 'occurrences due 09:00 to 10:00',
          note: 'From each active job’s schedule and time zone it recomputes every occurrence that was due since its last completed pass, normally the last full hour, partition by partition. A pass never looks further back than the run rows are kept, about a day, nor before a job was created; after a longer gap it checks the older occurrences against the history instead.',
        },
        {
          from: 'rec',
          to: 'db',
          label: 'runs for those occurrences',
          note: 'Each occurrence has at most one run record, by the unique key on job id and scheduled time; the reconciler checks that there is at least one.',
        },
        {
          from: 'rec',
          to: 'rec',
          label: '1 occurrence without a run',
          note: 'A gap is an occurrence with no run that the job row has already advanced past, read in the same snapshot as the runs. It means a bug: a claim that advanced the next run without inserting the run, or a schedule computed wrongly. An occurrence the job row still points at is only unclaimed, late and not lost: it is left to the dispatcher, and "Partition not claiming" covers it.',
        },
        {
          from: 'rec',
          to: 'db',
          label: 'insert missing run',
          note: 'The missing run is created following the job’s catch-up policy: in the skipped state if the policy skips it, otherwise as dispatched with a deadline already past, so the sweeper enqueues it on its next pass. The unique key makes a second pass harmless.',
        },
        {
          from: 'rec',
          to: 'alarm',
          label: 'MissingRuns = 1',
          note: 'Any gap pages: the run is repaired, but the bug that caused it still exists.',
          style: 'async',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we find due jobs at scale?',
      options: [
        {
          name: 'Poll an indexed table',
          pros: 'Simple, transactional, easy to cancel or edit jobs.',
          cons: 'Polling load grows with dispatchers; precision is the poll interval.',
        },
        {
          name: 'Sorted set in an in-memory store',
          pros: 'Very fast range queries by time.',
          cons: 'Durability and consistency with the job records become your problem.',
        },
        {
          name: 'Time-bucketed tables or delay queues',
          pros: 'Scales to huge volumes; each bucket is read once.',
          cons: 'Cancelling or rescheduling a job means finding it in the right bucket.',
        },
      ],
      choice:
        'Poll a partitioned, indexed table. It covers about 100 million runs a day; move hot partitions to time buckets only if polling becomes the bottleneck.',
    },
    {
      question: 'How do we stop a stale dispatcher or worker from acting after its lease expired?',
      options: [
        {
          name: 'Trust the lease timeout',
          pros: 'Nothing extra.',
          cons: 'A paused process can wake up after expiry and still write.',
        },
        {
          name: 'Fencing tokens',
          pros: 'Each lease has an increasing number; writes with an older number are rejected.',
          cons: 'Every write path has to check the token.',
        },
      ],
      choice:
        'Fencing tokens on leases and runs. A long garbage-collection pause or network partition can then delay work, but never cause a double write to the scheduler tables, which check the token. Side effects in other systems still rely on the run id as an idempotency key.',
    },
    {
      question: 'How do recurring schedules handle time zones?',
      options: [
        {
          name: 'Store cron in UTC',
          pros: 'One clock, simple math.',
          cons: '"Every day at 9:00" drifts by an hour when daylight saving changes.',
        },
        {
          name: 'Store cron plus the job time zone',
          pros: 'Runs at the local time people expect, all year.',
          cons: 'Must handle the hour that does not exist and the hour that happens twice.',
        },
      ],
      choice:
        'Cron plus time zone, computing each next run in that zone and storing it as UTC. The skipped and repeated hours get explicit rules: run at the next valid time, and only once.',
    },
    {
      question: 'Build it, or use a managed scheduler such as Amazon EventBridge Scheduler?',
      options: [
        {
          name: 'EventBridge Scheduler',
          pros: 'One-time and cron schedules with time zones, retries and a dead-letter queue, with nothing to operate.',
          cons: 'Per-account quotas on schedules and invocations must be raised for millions of jobs and a 50K-per-second burst, and run history, catch-up policies and per-run idempotency stay our job.',
        },
        {
          name: 'Build on a database and a queue',
          pros: 'Full control of claiming, history, catch-up, fairness and pre-scaling for the midnight burst.',
          cons: 'Dispatchers, leases, a sweeper and alarms to build and run.',
        },
      ],
      choice:
        'Build it, because the product is the scheduler: run history per attempt, catch-up policies, per-run idempotency keys and the burst are requirements. For a team that only needs a few thousand timers, EventBridge Scheduler is the better answer, and saying so is part of the design.',
    },
    {
      question: 'How do we keep one tenant from delaying everyone else?',
      options: [
        {
          name: 'One shared queue, first come first served',
          pros: 'Simplest to run and to reason about.',
          cons: 'A tenant that schedules 10 million jobs for midnight fills the queue and every other tenant starts late.',
        },
        {
          name: 'Quotas at the API and concurrency caps at the workers',
          pros: 'Bounds what one tenant can create and how many of its runs execute at once.',
          cons: 'Limits to set per tenant, and a tenant over its cap runs later than scheduled.',
        },
        {
          name: 'A queue per tenant',
          pros: 'Complete isolation.',
          cons: 'Thousands of queues to poll and scale, most of them idle.',
        },
        {
          name: 'SQS fair queues on the shared queue',
          pros: 'With the tenant as the message group, SQS hands out the messages of quiet tenants first while one tenant has a backlog, with no queue per tenant.',
          cons: 'It does not limit how much one tenant consumes, so it reorders the wait but caps nothing.',
        },
      ],
      choice:
        'Quotas and caps, plus two priority classes. The API enforces per-tenant limits on pending jobs and on runs due in the same minute, answering 429 above them. That quota is what bounds the claim burst, because dispatchers claim in due order: the share of one tenant in any minute stays far below the 50K a second the dispatchers clear. Workers cap concurrent runs per tenant and per job type, so a burst from one tenant waits instead of taking the pool. The cap is a counter in the jobs database, split over a few rows per tenant, picked by the run id, so its starts do not queue on one row: the transaction that starts a run takes a slot only while the counter is under the cap, and the update that finishes the attempt, or declares it lost, gives the slot back. Over the cap the run does not start. It goes back the way a retry does, without using up an attempt: one update marks it held with a deadline of now + delay + 30 s, then a delayed message replaces the one the worker deletes, and the delay grows with jitter from a few seconds to a minute. Held runs are delayed, never dropped: the time held extends their retry window and they are left out of start lateness, so they raise "Tenant over its cap" and not the alarms for late or stuck runs. Messages carry the tenant as their message group, so SQS fair queues keep a tenant that is under its cap but has a backlog from delaying the others. Critical jobs go to their own queue, polled with a larger weight.',
    },
    {
      question: 'What happens when the code of a job changes?',
      options: [
        {
          name: 'Always run the latest handler',
          pros: 'Nothing to manage.',
          cons: 'A run queued with an old payload shape can crash the new handler, and every retry crashes again.',
        },
        {
          name: 'Pin each job to the handler version it was created with',
          pros: 'Old runs keep their old behaviour.',
          cons: 'Many versions to keep deployed, and fixes do not reach old jobs.',
        },
        {
          name: 'Versioned payloads and compatible handlers',
          pros: 'One deployed handler serves current and previous payload versions.',
          cons: 'Two versions to support at once, and a migration step to retire the old one.',
        },
      ],
      choice:
        'Every payload carries a schema version, and a handler accepts the current version and the previous one. Changes roll out in two steps: first deploy handlers that read both versions, then let callers write the new one, and drop the old version once no pending job uses it. A run whose version the handler does not know fails fast to the dead-letter queue instead of being retried, and new handlers roll out to a small share of runs first.',
    },
    {
      question: 'How do long jobs survive retries and cancellation?',
      options: [
        {
          name: 'Restart from the beginning',
          pros: 'No state to keep.',
          cons: 'A two-hour job that dies at minute 110 starts over, and a job that cannot finish between failures never finishes.',
        },
        {
          name: 'Checkpoints keyed by the run id',
          pros: 'A retry resumes from the last saved position; a cancel can stop it at a safe point.',
          cons: 'The job code must save and resume its own progress.',
        },
        {
          name: 'Split it into many small jobs',
          pros: 'Each piece is short and retried on its own.',
          cons: 'Needs a parent that tracks the pieces, which is workflow orchestration.',
        },
      ],
      choice:
        'Checkpoints. A long job saves its position, such as the last account processed, with each heartbeat, keyed by run id; the write carries the attempt number and is rejected for a stale attempt. A retry reads the checkpoint and resumes there, and the work after it stays idempotent by run id. Cancellation rides on the heartbeat: its reply carries a stop flag, and the job stops at its next checkpoint. Every job type also has a hard timeout, after which the sweeper declares the attempt lost, heartbeats or not.',
    },
    {
      question: 'How do we keep jobs and their payloads safe?',
      options: [
        {
          name: 'Trust the internal network',
          pros: 'Nothing to configure.',
          cons: 'Any service can cancel another team’s jobs, and secrets in payloads end up in the database, the queue and the logs.',
        },
        {
          name: 'Identity per service, tenant checks and secret references',
          pros: 'A service sees only its jobs, payloads hold references, and each job type runs with only the permissions it needs.',
          cons: 'An authorization check on every call, and a role per job type to maintain.',
        },
      ],
      choice:
        'Each calling service authenticates with its own identity, and every job row carries its owner, checked on create, read, change, pause, resume, cancel and replay. Payloads carry references such as a secret name, never the secret, and workers resolve them at run time. Each job type runs under its own role with least privilege, and payloads and history are encrypted at rest.',
    },
  ],
  wrapUp:
    'Durable jobs indexed by next run time, partitioned dispatchers that claim and advance atomically, a queue to idempotent workers with heartbeats, bounded retries into dead letters, and a history that answers "did it run?".',
  guarantees: {
    provides: [
      {
        property: 'Durability',
        promise:
          'A job acknowledged with 201 is not lost if one database node fails. The API replies only after the commit is stored on a quorum of storage copies across three zones, which Aurora does before it acknowledges, and a retried POST with the same idempotency key returns the same job instead of creating a second one.',
      },
      {
        property: 'Dispatch',
        promise:
          'Every due occurrence of an active job is dispatched at least once. The claim, the run record and the next run time commit in one transaction, and the sweeper re-enqueues any run that is still not started at its dispatch deadline, so a crash between the commit and the enqueue delays the run instead of dropping it.',
      },
      {
        property: 'One run per occurrence',
        promise:
          'The scheduler creates a single run record for each (job id, scheduled time). The claim locks the due rows and skips the ones another dispatcher has locked, the run table has a unique key on that pair, and the claim transaction checks the lease epoch of every partition it claims from, so two overlapping dispatchers cannot both fire the same occurrence.',
      },
      {
        property: 'Execution',
        promise:
          'Each run executes at least once, made harmless by the run id. A worker starts a run with a conditional update on (run id, attempt), so a duplicate message is dropped, and the job passes the run id to the systems it calls as an idempotency key for the case where an attempt is retried after it already had an effect. A failed or lost attempt returns the run to dispatched with a new deadline, so the same sweeper covers a retry whose message is lost. On the last allowed attempt the run is recorded dead-lettered instead, by the worker if the attempt failed and by the sweeper if it was lost.',
      },
      {
        property: 'Accounting',
        promise:
          'Every run ends in a recorded state: succeeded, dead-lettered after the maximum attempts, cancelled, or skipped by the catch-up policy. The retry window of a run is the longest it can take from its scheduled time to its last attempt: the maximum attempts times the hard timeout of the job type, plus the backoffs between them, plus 30 s of lost-worker detection and 30 s of dispatch deadline per attempt, plus any time the run was held by a concurrency cap. A run still dispatched or running past its retry window raises the "Runs overdue or stuck" alarm, so no run disappears without a trace. The run record in the jobs database is the source of truth; the history is a copy of it, kept 30 days.',
      },
    ],
    assumes: [
      'The jobs database has one writer per shard, stores every commit on a quorum of copies across zones before acknowledging it, and evaluates conditional writes on the writer. Leases, jobs and pending runs live in the same shard so the lease epoch can be checked inside the claim transaction.',
      'Job code is idempotent for a given run id, and the systems it calls accept that id as a deduplication key and keep it longer than the retry window plus the time a dead letter can wait for a replay, which is at most 14 days in the dead-letter queue.',
      'The work queue is durable and delivers at least once.',
      'Due times are compared against the database clock, not against each dispatcher clock. Lease safety comes from the epoch check, not from clocks; clock skew only shifts when a job is seen as due.',
      'Workers send heartbeats while they work, and a run that is expected to outlive the heartbeat timeout keeps sending them.',
    ],
    doesNotGuarantee: [
      'Exactly-once execution. A worker can finish the side effect and die before recording the result, and the retry runs the job again.',
      'An exact start time. The target is a start within a few seconds at P95; a dispatcher failover adds a little over one lease period, a burst larger than the worker pool adds queue time, and a run over the cap of its tenant or job type waits for a slot.',
      'Ordering. Runs of different jobs start in any order, and a slow or retried run of a recurring job can overlap the next occurrence of the same job.',
      'That cancel stops a run in progress at once. Pause only prevents future claims; cancel with stopRunning stops a run at its next checkpoint, and a job that never checkpoints runs to its timeout.',
      'That every missed occurrence runs after an outage. That depends on the catch-up policy of the job; an occurrence it skips is recorded as a skipped run, not executed.',
    ],
  },
  failures: [
    {
      scenario: 'A dispatcher dies while it holds the leases of a quarter of the partitions.',
      impact:
        'Jobs in those partitions stop being claimed. Nothing is lost, because unclaimed jobs are still rows in the table, but they start a little over one lease period late: the 10 s lease, plus the wait until another dispatcher next looks for expired leases.',
      detection:
        'The lease is not renewed. A per-partition metric, the age of the oldest due job that is still unclaimed, climbs toward its alarm threshold of 20 s, two lease periods, and crosses it if no dispatcher takes the lease; a normal takeover stays near one.',
      recovery:
        'Another dispatcher takes the expired lease with a higher epoch and claims the backlog on its next poll. If the old dispatcher was only paused and wakes up, its claim transaction fails the epoch check and it drops the partition.',
    },
    {
      scenario:
        'A dispatcher commits the claim of a batch and crashes before it puts the batch on the queue.',
      impact:
        'The runs exist and are marked dispatched, but no message carries them. Without a second mechanism they would never start, and recurring jobs would look healthy because their next run time has already advanced.',
      detection:
        'The sweeper scans for runs still in the dispatched state past their deadline (about 30 s). The count of runs it re-sends for the first time is a metric; a steady rise means dispatchers are dying, the queue is rejecting writes, or runs are waiting in the queue for more than 30 s.',
      recovery:
        'The sweeper enqueues the run again. If the first message did reach the queue, two messages now exist and the conditional start lets only one worker run it. The run starts at most one deadline late. If it is still not started, the sweeper doubles its wait on each further re-send, from 30 s up to 10 minutes.',
    },
    {
      scenario: 'A worker stalls or dies in the middle of a run, then possibly comes back.',
      impact:
        'The run makes no progress and its side effects may be partly applied. If the worker was only paused, it can wake up and keep working after another worker has taken the run.',
      detection:
        'Heartbeats stop. After three missed intervals (about 30 s at one every 10 s) the sweeper, which also watches heartbeats, declares the run lost. A counter of lost runs per job type shows a handler that hangs.',
      recovery:
        'The sweeper marks the attempt lost with one conditional update that adds it to the attempt list on the run row, raises the attempt number and returns the run to dispatched with a new deadline of now + backoff + 30 s, then sends a new message with the backoff delay. If that send is lost, its next pass finds the run past its deadline. If the lost attempt was the last one allowed, the sweeper records the run dead-lettered instead and sends it to the dead-letter queue, the same record-then-send path the worker uses, so a handler that kills its worker or hits its hard timeout every time still ends. The old message reappears after its visibility timeout and is dropped by the conditional start, because its attempt number is stale. The attempt number acts as the fencing token: the result of the old attempt is rejected by the scheduler, and the systems the job calls dedupe on the run id. The run ends recorded once, and its external effects happen once as long as those systems honor the key.',
    },
    {
      scenario: 'The queue delivers the same run twice, or a retry overtakes the original message.',
      impact:
        'Two workers hold a message for the same run, or an old attempt arrives after a newer one has started.',
      detection:
        'The conditional update that moves the run from dispatched to running for that attempt changes no row. Each such case increments a duplicates-dropped counter.',
      recovery:
        'The worker that lost the update, and does not find its own start token on the row, acknowledges the message and does nothing else. No state changes, and the run continues on the worker that won.',
    },
    {
      scenario: 'The primary of the jobs database fails and a replica is promoted.',
      impact:
        'For the tens of seconds of the failover the API rejects new jobs and no dispatcher can claim, so every job that comes due in that window starts late. Runs already on workers continue, but cannot record their result until the database is back.',
      detection:
        'Database health checks and the API error rate. The monitor task cannot query the database either, so its three metrics go missing, and their alarms treat missing data as breaching: "Partition not claiming", "Runs starting late" and "Runs overdue or stuck" all fire. The last one clears with the first data point after the failover, unless the outage outlasted a retry window.',
      recovery:
        'A replica is promoted; it reads the same quorum storage, so it has every acknowledged job and claim. Dispatchers renew or retake their leases, the due backlog drains as a small burst, callers retry their POST with the same idempotency key, and workers retry their result write and their heartbeat. The sweeper, whose own queries failed during the outage, waits one heartbeat timeout (30 s) after its first successful query before it declares any run lost, so a healthy worker lands its heartbeat or result first and the outage does not turn its run into a lost attempt.',
    },
    {
      scenario:
        'A burst is larger than the worker pool, or one job type hangs and occupies the workers.',
      impact:
        'Dispatch stays on time but runs wait in the queue, so start lateness grows for every job that shares the pool. Nothing is lost. A run that waits more than 30 s gets a second message from the sweeper, which then doubles its wait up to 10 minutes; the conditional start drops the extra copies.',
      detection:
        'The P95 of start lateness, which has an alarm, and the age of the oldest message in the queue on the dashboard. "Lost dispatches" fires too once runs wait past 30 s, because the sweeper re-sends them. Per-type concurrency shows which job type is holding the workers.',
      recovery:
        'Workers scale on queue depth, and for known peaks they are added ahead of time from the count of jobs due in the next minutes, which the due index already knows. A per-type concurrency cap and a run timeout keep one type from taking the whole pool. The backlog drains, in no particular order, and the system is left consistent, only late.',
    },
    {
      scenario: 'The work queue rejects sends, or the history store is unavailable.',
      impact:
        'With the queue down, claims still commit, so runs pile up in the dispatched state with no message and start late. Nothing is lost, because the run rows are the record. With the history down, runs still execute and finish, and only the copy of their attempts is missing; GET /jobs/{id}/runs still shows about the last day from the run rows.',
      detection:
        '"Lost dispatches" rises as the sweeper re-sends, and "Runs starting late" fires. A history outage shows in the error and throttle metrics of the table and does not page at once, because no run depends on it.',
      recovery:
        'Dispatchers, workers and the sweeper retry their sends with backoff, and the doubling wait of the sweeper keeps the re-sends from becoming a storm. Once the queue accepts sends, the dispatched runs drain as a burst. The daily replay copies the attempts that were not appended, from the attempt list on each run row, before those rows are dropped; while the history is still down, the rows are kept.',
    },
  ],
  capacity: {
    assumptions: [
      '100 million runs a day: about 20 million recurring jobs that average 4 runs a day (80 million) and 20 million one-off jobs that fire each day, with about 30 million one-off jobs pending at any time.',
      'The busiest second is midnight UTC, with 50K jobs due at once.',
      'A run takes 2 s on average and is mostly waiting on I/O, so one worker holds about 50 runs at a time.',
      'A job row is about 1 KB with its payload; a run row, and a finished attempt in the history, are about 300 bytes each.',
      'Run history is kept for 30 days, with 1.1 attempts per run on average.',
    ],
    estimates: [
      {
        label: 'Average run rate',
        value: '~1.2K runs/s',
        math: '100M runs/day ÷ 86,400 s ≈ 1,160/s',
      },
      {
        label: 'Peak second',
        value: '50K runs/s, ~43x average',
        math: '50,000 due at midnight ÷ 1,160/s average ≈ 43',
      },
      {
        label: 'Dispatch throughput',
        value: '4 min with one dispatcher, ~1 min with four, ~1 s with four and batches',
        math: 'One row per transaction at ~200 claims/s: 50,000 ÷ 200 = 250 s. Four dispatchers × 200 = 800 claims/s: 50,000 ÷ 800 ≈ 63 s. Four dispatchers × 25 batches/s × 500 rows = 50,000 claims/s',
      },
      {
        label: 'Database writes',
        value:
          '~5K rows/s average; ~100K claim rows in the peak second, then ~50K starts and ~50K finishes in ~5K to 10K grouped commits a second',
        math: '4 row writes per run (claim, run record, start, finish) × 1,160/s ≈ 4,600/s, plus one heartbeat write every 10 s for a run that lasts longer than that. At the peak, 50,000 claims × 2 rows (job + run record) = 100,000 rows in 4 × 25 = 100 batched transactions. The 50,000 starts and 50,000 finishes that follow are grouped: a worker starts the up to 10 runs of one ReceiveMessage in one statement and flushes finishes the same way, so the primary takes about 5,000 to 10,000 commits a second (50,000 ÷ 10 = 5,000 with full batches) instead of 50,000. The starts land within about two seconds, inside the 3 s of the lateness alarm because the 1,000 workers are already there, and the finishes about 2 s after them',
      },
      {
        label: 'Worker slots',
        value: '~2.3K average (~50 workers), ~50K at the peak (~1,000 workers)',
        math: '1,160 runs/s × 2 s ≈ 2,300 concurrent ÷ 50 per worker ≈ 46. To hold the 50,000 runs of the peak second at once, 50,000 slots ÷ 50 = 1,000',
      },
      {
        label: 'Storage',
        value: '~50 GB of jobs, ~30 GB of run rows, ~1 TB of history',
        math: '50M job rows × 1 KB = 50 GB. One day of run rows in the jobs database: 100M × 300 B = 30 GB. 100M runs × 1.1 attempts × 300 B ≈ 33 GB/day × 30 days ≈ 1 TB',
      },
      {
        label: 'History writes',
        value: '~1.3K appends/s average, ~55K in the seconds after midnight',
        math: '100M runs × 1.1 attempts ÷ 86,400 s ≈ 1,270/s. At the peak, 50,000 runs × 1.1 = 55,000 attempts end within a few seconds, about 43 times the average',
      },
    ],
    implications: [
      'The peak is about 43 times the average, so every tier is sized or pre-scaled for the burst, and the lateness target is checked at midnight, not on a daily average.',
      'A single dispatcher that claims one row per transaction is 250 times too slow for the peak second. Four of them are still about 60 times too slow (800 claims a second), so partitions alone are not enough: claims are also batched, 500 rows per transaction, skipping locked rows.',
      'The workload is write-heavy: each run costs about four row writes and almost no reads beyond the due poll. Read replicas do not help; the write throughput of the primary sets the limit. The 100K claim rows of the peak second fit in about 100 batched transactions (4 dispatchers × 25 batches), and starts and finishes are grouped per receive batch, which still leaves several thousand commits a second for the few seconds after midnight. Workers reach the writer through a connection pooler, a few connections each, so 1,000 workers do not become tens of thousands of sessions.',
      'Jobs and their due index (about 50 GB and a few GB) fit one database shard with the index in memory, so polling stays cheap. Run rows stay in that database for about a day (about 30 GB), in daily partitions that are dropped once every run in them is finished and copied to the history. Dead-lettered runs are the exception: their rows move to a small table kept until the run is replayed or its 14 days in the dead-letter queue end, so a replay still finds its row. History is 20 times larger than the jobs and append-only, so it lives in its own append-friendly store, DynamoDB on AWS, and expires through a 30-day TTL. Its writes jump about 43 times at midnight, so the warm throughput of the table is checked against that peak and raised ahead of it if needed, and workers retry throttled appends; one that is still lost is filled in by the daily replay.',
      'Worker demand jumps 20 times in one second, faster than scaling on queue depth can react. The due index already knows how many jobs come due in the next minutes, so workers are added before the peak instead of after it.',
      'The partition count is fixed and much larger than the dispatcher count (for example 256 partitions for 4 dispatchers), so dispatchers can be added by moving leases, with no rehash of jobs.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one region across three Availability Zones. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Scheduler API',
        service: 'Application Load Balancer and Amazon ECS on AWS Fargate',
        why: 'A stateless HTTP API that validates, checks the caller’s identity and writes one row; it scales on request count.',
        watch:
          'ALB HTTPCode_Target_5XX_Count plus HTTPCode_ELB_5XX_Count over RequestCount plus HTTPCode_ELB_503_Count, and TargetResponseTime; custom: POSTs answered from an existing idempotency key.',
      },
      {
        part: 'Jobs, runs and leases',
        service: 'Amazon Aurora PostgreSQL, one writer and a replica in another zone',
        why: 'FOR UPDATE SKIP LOCKED, unique keys and one transaction for claim, run record, next run and lease epoch. Every commit is stored on a quorum of copies across three zones before it is acknowledged. Workers connect through a pooler such as Amazon RDS Proxy.',
        watch:
          'CommitLatency, CommitThroughput, CPUUtilization, DatabaseConnections, Deadlocks; custom: oldest unclaimed due job per partition, published by the monitor task.',
      },
      {
        part: 'Dispatchers',
        service: 'Amazon ECS service, a few tasks holding 256 partition leases',
        why: 'Long-running loops that poll every second; adding a task moves leases, never jobs.',
        watch: 'Custom: claims per second, lease renewals and takeovers, claim transaction time.',
      },
      {
        part: 'Work queue',
        service:
          'Two Amazon SQS standard queues, critical and standard; messages carry the run id and attempt number, never the payload',
        why: 'At-least-once delivery with no throughput ceiling, a visibility timeout per message, delays for backoff, and fair queues when the tenant is sent as the message group.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible, NumberOfMessagesSent against NumberOfMessagesDeleted.',
      },
      {
        part: 'Workers',
        service:
          'Amazon ECS on Fargate, or on EC2 for the peak, scaled on queue depth plus scheduled scale-out',
        why: 'Jobs may run longer than a function allows, and the midnight peak needs about 1,000 workers added before 00:00, not after.',
        watch:
          'ECS RunningTaskCount against desired; custom: start lateness P95 from the monitor task, lost runs and duplicates dropped per job type.',
      },
      {
        part: 'Sweeper',
        service: 'A small always-on Amazon ECS task',
        why: 'Every few seconds it scans for runs dispatched but not started and for runs whose heartbeats stopped, finer than the one-minute minimum of EventBridge schedules.',
        watch:
          'Custom: runs re-enqueued for the first time per minute, published even when zero, and runs declared lost per job type.',
      },
      {
        part: 'Run history',
        service:
          'Amazon DynamoDB: job id as partition key, scheduled time and attempt as sort key, TTL of 30 days',
        why: 'Append-only and twenty times larger than the jobs; one query answers GET /jobs/{id}/runs, and expired items are deleted in the background, typically within a few days of their expiry, so reads filter out the ones already past it. The API merges into that answer the job’s run rows still in Aurora, about the last day, so a run in progress or a lost append still shows. It is a copy: the run record in Aurora is the source of truth, and a daily replay fills in any append that was lost, from the attempt list each run row keeps.',
        watch: 'WriteThrottleEvents and ConsumedWriteCapacityUnits, which jump at midnight.',
      },
      {
        part: 'Dead letters',
        service: 'An SQS dead-letter queue, with a CloudWatch alarm routed to the owning team',
        why: 'Runs past their last attempt wait there with their error until the team fixes the cause and replays them through POST /jobs/{id}/runs/{runId}/replay.',
        watch:
          'Custom: runs dead-lettered, with job type and owner dimensions, emitted in the step that sends the dead letter and marks it as sent, by the worker or by the sweeper that repeats it. NumberOfMessagesSent on the dead-letter queue, which has only a queue name dimension, is the global backstop; ApproximateNumberOfMessagesVisible shows how many still wait for a replay.',
      },
      {
        part: 'Reconciler',
        service: 'Amazon EventBridge Scheduler, hourly, starting a task on Amazon ECS',
        why: 'An hourly check is the kind of timer a managed schedule handles well; it compares due occurrences with run records.',
        watch:
          'Custom: missing runs found per hour, and the reconciler’s own duration and failures.',
      },
      {
        part: 'Security',
        service: 'IAM roles per service and per job type, AWS KMS, AWS Secrets Manager',
        why: 'Callers sign requests with their own identity, workers assume the role of the job type, payloads hold secret names that are resolved at run time, and data is encrypted at rest.',
        watch: 'AWS CloudTrail for denied calls, and the API’s rejected ownership checks.',
      },
      {
        part: 'Observability and cost',
        service:
          'Amazon CloudWatch dashboards and alarms, a small monitor task on Amazon ECS, AWS Cost Explorer',
        why: 'One dashboard with the SLOs below. The monitor task is separate from the dispatchers, the workers and the sweeper: every minute it queries the tables and publishes the oldest unclaimed due job per partition, start lateness and the runs past their retry window, and their alarms treat missing data as breaching, so a dead publisher or an unreachable database pages instead of going quiet. The bill is mostly the workers held for the peak and Aurora’s writes, so flattening the midnight spike is also a cost lever.',
        watch: 'The SLO dashboard, and workers, Aurora and SQS as separate lines in Cost Explorer.',
      },
    ],
    limits: [
      'EventBridge schedules run at most once a minute, so anything that must poll every few seconds, like the sweeper, runs as a small always-on task.',
      'An SQS message is at most 1 MiB and its visibility timeout at most 12 hours. Messages carry the run id and attempt number, never the payload, so the database stays the only copy of it, and long jobs extend their visibility while they heartbeat.',
      'SendMessageBatch takes at most 10 messages per call, so a claim of 500 runs is sent as 50 calls in parallel, and a queue keeps a message for at most 14 days, which bounds how long a dead letter can wait for a replay.',
      'An SQS message can be delayed for at most 15 minutes, so the retry backoff is capped at 15 minutes.',
      'A standard queue allows about 120,000 messages in flight, received and not yet deleted. The 50K runs of the peak fit; a run held by a cap goes back as a delayed message, which is not in flight; at 10x the queues are split along with the database clusters.',
      'SQS standard queues deliver at least once and do not keep order, which the conditional start and the run id already handle.',
      'An Aurora failover takes tens of seconds, during which nothing can be claimed; the design treats it as a late start, not a loss.',
      'AWS Lambda stops a function after 30 minutes and long jobs can run for hours, so workers run on ECS; a job type that always finishes in seconds could use Lambda.',
    ],
  },
  slos: [
    {
      objective: 'Start on time',
      target: '95% of runs start within 5 s of their scheduled time, measured at midnight too',
      measure:
        'Start lateness, the worker’s start time minus the scheduled time, with a due run that has not started, or a due job that is not yet claimed, counted at its current age. Runs that a tenant or job type cap held are left out and counted in "Tenant over its cap" instead. The monitor task computes it from the run records and the due index every minute.',
    },
    {
      objective: 'No lost jobs',
      target:
        'Every due occurrence of an acknowledged job has a run record within 3 hours of its scheduled time',
      measure:
        'The hourly reconciler compares due occurrences with run records and inserts any missing run, normally about an hour after it was due; any gap pages. An occurrence that is still unclaimed is late, not a gap, and "Partition not claiming" pages for it long before the 3 hours.',
    },
    {
      objective: 'Every run accounted for',
      target:
        '99.9% of runs reach succeeded, dead-lettered, cancelled or skipped within their retry window',
      measure:
        'Runs still dispatched or running past their window, counted from the runs table every minute by the monitor task.',
    },
    {
      objective: 'Scheduling API',
      target: '99.9% of POST /jobs succeed, 99% within 300 ms',
      measure:
        'At the ALB, which serves only this API: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_503_Count), and TargetResponseTime P99. The target count leaves out the errors the load balancer answers itself when the API tasks are down, and RequestCount leaves out the requests it rejects with a 503 before it chooses a target.',
    },
  ],
  alarms: [
    {
      name: 'Partition not claiming',
      metric:
        'Custom: oldest unclaimed due job above 20 s, two lease periods, in any partition, published by the monitor task; missing data counts as breaching',
      meaning:
        'A dispatcher died or lost its lease and no one took it yet, or the database cannot take claims. No data means the monitor cannot reach the database, or is down itself.',
    },
    {
      name: 'Runs starting late',
      metric:
        'Custom: start lateness P95 above 3 s in any one-minute period, under the 5 s of the SLO so it fires before the miss and on a burst as short as midnight; published by the monitor task, and missing data counts as breaching. SQS ApproximateAgeOfOldestMessage stays on the dashboard, because it also counts messages held by a worker that is still running',
      meaning:
        'Runs are not starting on time. If "Partition not claiming" is quiet, dispatch is fine and workers are short: scale out, or a job type is hogging the pool. If it fires too, dispatchers or the database are behind.',
    },
    {
      name: 'Runs overdue or stuck',
      metric:
        'Custom: runs still dispatched or running past their retry window, above zero, which is far inside the 0.1% the SLO allows; published by the monitor task, and missing data counts as breaching',
      meaning:
        'A run neither finished nor was dead-lettered in time: it is stuck in a backed-up queue, or the sweeper that should retry or dead-letter it is not running.',
    },
    {
      name: 'Lost dispatches',
      metric:
        'Custom: runs re-enqueued by the sweeper for the first time, above a steady baseline; the sweeper publishes it every minute, zero included, and missing data counts as breaching',
      meaning:
        'Dispatchers crash between commit and enqueue, SQS is rejecting sends, or runs are waiting in the queue for more than 30 s, in which case "Runs starting late" fires too. No data means the sweeper is down.',
    },
    {
      name: 'Workers dying mid-run',
      metric: 'Custom: runs declared lost per job type above zero for 5 minutes',
      meaning:
        'A handler hangs or crashes; its retries are safe only if the job honors the run id.',
    },
    {
      name: 'New dead letters',
      metric:
        'Custom: runs dead-lettered, by job type and owner, above zero; SQS NumberOfMessagesSent on the dead-letter queue above zero as the global backstop, which counts each new send, while the number of visible messages stays above zero for as long as any dead letter waits for a replay',
      meaning: 'A job exhausted its attempts; the owning team fixes the cause and replays it.',
    },
    {
      name: 'Missing runs',
      metric:
        'Custom: occurrences without a run record found by the hourly reconciliation, above zero, or no completed reconciliation for 90 minutes; both come well before the 3 hours of the SLO',
      meaning:
        'The reconciler repaired them, but something skipped a run: a claim bug or a wrong schedule. Find it before it repeats. With no completed pass, the reconciler itself is failing, and its next pass covers everything since the last one.',
    },
    {
      name: 'Tenant over its cap',
      metric:
        'Custom: runs held by a per-tenant or per-type concurrency cap for more than 5 minutes',
      meaning:
        'One tenant, or one job type, has more runs due than its cap lets run at once; its runs are late by design, and the others are protected. Raise the cap or talk to the owner.',
    },
    {
      name: 'Scheduling API failing',
      metric:
        'ALB (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_503_Count) above 0.05%, or TargetResponseTime P99 above 250 ms, for 5 minutes; both sit under the SLO levels of 0.1% and 300 ms. Also HTTPCode_ELB_5XX_Count above zero for 5 minutes, and a missing RequestCount counts as breaching, because with no API task registered the load balancer reports no RequestCount',
      meaning:
        'Callers are close to not being able to schedule jobs: the API tasks, or the database behind them, are failing or slow. The load balancer’s own 5XX count is what shows tasks that are down, when no request reaches a target.',
    },
    {
      name: 'Database saturated',
      metric: 'Aurora CommitLatency above 20 ms, or CPUUtilization above 75% at the midnight peak',
      meaning:
        'The primary, the first bottleneck, is near its limit; batch claims harder or split partitions across clusters.',
    },
  ],
  evolution: {
    mvp: 'One database with a replica and one dispatcher with a warm standby, polling every second with batched claims. Workers pull runs straight from the runs table with a row lock that skips locked rows, so there is no separate queue and no partitions. The only lease is the one of the leader, and its epoch is still checked inside every claim, so a standby that takes over fences the old leader. History stays in the same database. This is enough for a few hundred runs a second and keeps every guarantee except fast failover.',
    atScale: [
      'At 10x (1 billion runs a day, 500K in the peak second) the primary cannot absorb the claim burst and the start and finish commits behind it. The jobs table is split across several database clusters by partition, each with its own dispatchers and its own work queues, which also keeps each queue under the roughly 120,000 messages a standard queue allows in flight; history is already in its own store and scales by adding partitions to it.',
      'At 10x the midnight spike is also worth flattening at the source: jobs that do not need the exact second opt into a jitter window, which spreads the claims and the worker demand over a minute.',
      'At 100x polling an index every second is the wrong shape. Jobs far in the future move to time-bucketed storage, and each partition loads the next few minutes into memory and fires from a timing wheel, with the bucket as the durable copy.',
      'At 100x the shared worker pool and the two shared queues stop being enough isolation: the largest tenants get their own queue and worker pool, and the rest stay on the shared ones with the same caps.',
      'A second region is added as an independent scheduler that owns its own jobs. Jobs are copied to the other region asynchronously, so on a regional failure they are reassigned there with a higher epoch, minus the jobs and claims acknowledged in the last seconds of replication lag, which are lost or late. The failed region checks the epoch before it claims again, which keeps one owner per job; runs that were in flight can execute in both, harmless by run id.',
    ],
    firstBottleneck:
      'The primary of the jobs database. Every run costs about four row writes on it, the burst concentrates the claims into one second, the starts and finishes right after it are still several thousand grouped commits a second, and inserts and deletes all land on the same end of the next-run index, which leaves dead rows there for autovacuum to keep up with. Dispatchers, the queue and workers scale by adding machines; the primary does not, so it is the first thing to be split by partition.',
    avoided: [
      'Exactly-once execution through distributed transactions with the systems a job calls. At least once with the run id as key gives the same effect; it would only be worth it for a target that cannot dedupe, and then a per-target outbox is the cheaper answer.',
      'In-memory timing wheels and delay queues. They give sub-second precision, but make cancel and reschedule hard; worth adding when jobs need precision below the one-second poll or polling becomes the bottleneck.',
      'Dependencies between jobs. A workflow engine needs durable state per step and is a different product; worth adding as a layer on top when teams start chaining jobs through payloads.',
      'Strict priorities with preemption. Two weighted queues and per-tenant caps cover the need; stopping running jobs to make room for urgent ones is worth it only for hard real-time work.',
      'A no-overlap rule for runs of the same job. It needs a lock per job held across the whole run; add it as an opt-in when jobs that are not safe to run concurrently appear.',
    ],
  },
};
