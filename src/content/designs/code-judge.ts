import type { Design } from '../types';

export const codeJudge: Design = {
  slug: 'code-judge',
  title: 'Online code judge',
  summary:
    'Run code written by strangers against hidden tests and return a verdict in seconds: put every submission on a queue before storing it, claim each run with a lease and an attempt number, execute it in a single-use microVM with no network device and hard limits on a dedicated core, commit the verdict and the contestant’s standing in one conditional transaction, and rank a hundred thousand contestants from the standings table’s stream.',
  difficulty: 'Hard',
  minutes: 16,
  requirements: {
    functional: [
      'Browse problems and read a statement with a code stub per language. Contest problems stay hidden until the contest starts.',
      'Submit a solution in one of several languages and get a verdict: accepted, wrong answer, time limit, memory limit or output limit exceeded, runtime error or compile error. A run the system itself cannot finish ends as a system error, which costs the contestant nothing; a rejudge the system cannot finish keeps the previous verdict.',
      'Join a timed contest and see a live leaderboard ranked by problems solved, then by penalty time: minutes from the start to the first accepted submission of each solved problem, plus 20 minutes for each earlier wrong submission of that problem.',
      'The leaderboard freezes for the last 30 minutes of a contest: contestants keep their own verdicts, the public board shows only submissions made before the freeze.',
      'Problem setters fix a test bundle and rejudge every submission of the problem, and the standings follow the new verdicts.',
    ],
    nonFunctional: [
      'Submitted code can never reach the network, the host, other submissions or the hidden tests. Expected outputs never enter the sandbox.',
      'Contests of up to 100,000 contestants over 2 hours, about 1 million submissions each: about 1,000 a second in the first minutes and peak minutes of 2,000 a second in the last 10, which average about 700 a second. Practice adds about 2 million submissions a day, up to 100 a second.',
      'Judging starts quickly: 99% of accepted submissions start their first run within 5 seconds of acceptance, over 28 days. A typical verdict arrives within about 5 seconds.',
      'Every accepted submission ends with a verdict or a system error, and at most 0.05% end in a system error, over 28 days. It may run more than once; its verdict is applied to the standings once, keyed by submission id.',
      'Fair timing: CPU time on a dedicated core, so the same code gets about the same time on every run.',
      'Live standings: 99% of standing changes are on the leaderboard within 10 seconds, over 28 days.',
      'Fairness between users: no user can submit more than once every 10 seconds, in a contest or in practice.',
      'Submit and status API: 99.9% of requests answered within 500 ms and without a 5xx, over 28 days.',
      'Losing one of three Availability Zones at the contest peak keeps judging running with enough slots for the peak, at 95% busy.',
    ],
    outOfScope: [
      'Accounts, discussions and editorials.',
      'Plagiarism detection, beyond noting where it would hook in: the submissions table and its index by problem.',
      'Interactive problems, where the solution talks to a judge program while it runs.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Problem',
      description:
        'Statement, code stubs per language, CPU time limit per test (1 to 5 seconds), memory limit (at most 1 GB), the current test bundle version, and an optional checker for problems with many valid answers.',
    },
    {
      name: 'Test bundle',
      description:
        'Hidden inputs and expected outputs for one problem version, an encrypted object keyed by problem and version, never changed once written. A fix is a new version.',
    },
    {
      name: 'Submission',
      description:
        'submissionId (a hash of user and idempotency key), user, problem, language, contest if any, acceptedAt, status (queued, running, judged, system error or expired), gen (plus 1 on every rejudge), bundleVersion, attempt (claims of this gen, at most 3), leaseUntil, abandonedGen (the last rejudge gen whose message was dropped, 0 when the row is put), verdict, previousVerdict and previousBundleVersion (kept by a rejudge), rejudgeFailedFor (the bundle version a failed rejudge aimed at), CPU time and memory. The code is a separate item under the same id.',
    },
    {
      name: 'Run message',
      description:
        'A queue message: submissionId, gen, language, problem, bundleVersion, acceptedAt, sentAt, contest and the code (at most 64 KB).',
    },
    {
      name: 'Standing',
      description:
        'One per contest and contestant: for each problem, the verdicts of that contestant’s submissions keyed by submission id with their acceptance times; the score and the public score derived from them; and a version, plus 1 on every change.',
    },
    {
      name: 'Gate',
      description:
        'One per user and contest (or practice): nextAllowedAt, 10 seconds after the last accepted submission. Old items are removed by a time to live, so the gate write also passes when the item is missing.',
    },
    {
      name: 'Contest',
      description:
        'Start, end and freeze times, problem list, registration count, and which board the public sees.',
    },
  ],
  api: [
    {
      method: 'GET',
      path: '/problems?page={n}',
      description:
        'A page of practice problems: titles, difficulty and limits. Problems of a contest that has not started are left out.',
    },
    {
      method: 'POST',
      path: '/contests/{id}/registrations',
      description:
        'Registers the caller for the contest, once per user: repeating it changes nothing. The registration count sizes the scheduled fleet.',
    },
    {
      method: 'GET',
      path: '/contests/{id}/problems/{p}',
      description:
        'Statement, limits and stubs. Before the start it answers 404 with no-store; after it, the statement with a 60-second cache lifetime that the edge honours.',
    },
    {
      method: 'POST',
      path: '/problems/{p}/submissions',
      description:
        'Body: language, code, contestId, idempotencyKey. The id is a hash of user and key, so a retry finds the submission it made and gets 200 with it; a retry after the submission expired gets 409 and needs a new key. 429 with Retry-After when the user submitted less than 10 seconds ago. Answers 202 with the id once the run message is on the queue and the row is stored; it never waits for the run.',
    },
    {
      method: 'GET',
      path: '/submissions/{id}',
      description:
        'Status and verdict and, while there is no verdict, the seconds to wait before the next poll. Clients poll 1 second after submitting, every second for the first 5 polls and then every 10 seconds, so a backlog costs one poll per waiting submission every 10 seconds, not every second.',
    },
    {
      method: 'GET',
      path: '/contests/{id}/leaderboard?page={n}',
      description:
        'A page of 100 standings from the public board, cached at the edge for 2 seconds.',
    },
    {
      method: 'GET',
      path: '/contests/{id}/rank/me',
      description:
        'The caller’s own score and rank on the public board, so during the freeze it is the frozen rank; never cached.',
    },
    {
      method: 'POST',
      path: '/admin/problems/{p}/rejudge',
      description:
        'Body: bundleVersion. Starts a rejudge of every judged submission of the problem on an older bundle; submissions in a system error or expired are skipped, and repeating it starts nothing new.',
    },
  ],
  dataFlow: [
    'The API checks the user’s gate, puts the run message with the code on the queue for contests or practice, stores the code and the submission as queued, and answers 202.',
    'A runner host with a free slot receives the message, makes sure the problem’s test bundle is on its disk, and claims the submission with a conditional write that raises the attempt number and sets a 120-second lease.',
    'It takes a restored microVM for the language, compiles the code inside it, feeds it one test input at a time, reads the output with a size cap and compares it outside the VM. The VM is destroyed after the run.',
    'The verdict and, for a contest, the contestant’s standing are committed in one transaction conditional on the attempt and on the standing’s version; only then is the message deleted.',
    'The standings table’s stream carries every standing change to a board writer that updates sorted sets per contest, in order per contestant. Readers get the top page from the edge and their own rank from the board.',
  ],
  highLevel: {
    label: 'Judge every submission in a fresh sandbox and apply each verdict to the standings once',
    intro:
      'Follow a contest from its start, through a submission that is queued, claimed, run in a single-use microVM and judged, to the leaderboard. The design grows a piece at a time: the edge, a submit path that queues before it stores, a fixed fleet swamped by the start, scaling on the calendar, a claim with a lease and an attempt number, single-use VMs, hard limits, a verdict committed with the standing, a host that dies mid-run, the live board and a lost zone. From the third stage on, the numbers above the diagram are submissions a second, the p95 from submission to verdict and the share that end in a system error. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Statements and capacity', bottom: 'Dead letters and standings' },
    nodes: [
      { id: 'user', title: 'Contestants', detail: 'Browser', column: 0, row: 'middle' },
      { id: 'edge', title: 'Edge', detail: 'CDN, firewall', column: 1, row: 'top' },
      { id: 'api', title: 'Submit API', detail: 'Gate, queue, store', column: 1, row: 'middle' },
      {
        id: 'dlq',
        title: 'Dead letters',
        detail: 'Handler: system error',
        column: 1,
        row: 'bottom',
        appearsAt: 8,
      },
      {
        id: 'queue',
        title: 'Run queues',
        detail: 'Contest, practice',
        column: 2,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'db',
        title: 'Judge tables',
        detail: 'Submissions, standings',
        column: 2,
        row: 'middle',
        appearsAt: 1,
      },
      {
        id: 'scaler',
        title: 'Autoscaler',
        detail: 'Calendar + load',
        column: 3,
        row: 'top',
        appearsAt: 3,
      },
      {
        id: 'runners',
        title: 'Runners',
        detail: 'Metal hosts, slots',
        column: 3,
        row: 'middle',
        appearsAt: 2,
      },
      {
        id: 'board',
        title: 'Leaderboard',
        detail: 'Stream writer, sets',
        column: 3,
        row: 'bottom',
        appearsAt: 9,
      },
      {
        id: 'tests',
        title: 'Test bundles',
        detail: 'Encrypted, versioned',
        column: 4,
        row: 'top',
        appearsAt: 4,
      },
      {
        id: 'sandbox',
        title: 'Sandbox',
        detail: 'MicroVM, no network',
        column: 4,
        row: 'middle',
        appearsAt: 5,
      },
      {
        id: 'readers',
        title: 'Board readers',
        detail: 'Top page, own rank',
        column: 4,
        row: 'bottom',
        appearsAt: 9,
      },
      {
        id: 'pool',
        title: 'Warm VMs',
        detail: 'Restored per language',
        column: 5,
        row: 'middle',
        appearsAt: 5,
      },
    ],
    edges: [
      ['user', 'edge', 'GET'],
      ['edge', 'api', 'HTTPS'],
      ['api', 'queue', 'job'],
      ['api', 'db', 'put'],
      ['queue', 'runners'],
      ['scaler', 'runners', 'scale'],
      ['runners', 'db'],
      ['runners', 'tests', 'get'],
      ['runners', 'sandbox', 'run'],
      ['pool', 'sandbox', 'VM'],
      ['dlq', 'db', 'SE'],
      ['db', 'board', 'CDC'],
      ['readers', 'board', 'read'],
    ],
    edgeStages: [{ edge: ['runners', 'db'], stages: [4, 5, 6, 7, 8, 9, 10] }],
    stages: [
      {
        title: 'Serve statements from the edge',
        narration:
          'At the start time a hundred thousand contestants open the problems at once. Statements come through the edge from the API, which answers 404 with no-store before the start and the statement with a 60-second cache lifetime after it. A shield cache in the Region sits between the edge locations and the API and merges simultaneous misses for the same statement, so the API sees a handful of requests per problem.',
        tradeoff:
          'Publishing statements as files ahead of time would make them readable by anyone who guesses the link before the start. Serving them from the API keeps the start time a check in one place, and the edge turns 100,000 reads into a few. The cost is that a statement corrected mid-contest can be up to 60 seconds old at the edge.',
        nodes: ['user', 'edge', 'api'],
        travel: [
          ['user', 'edge', 'GET'],
          ['edge', 'api', 'HTTPS'],
        ],
        short: 'Statements',
        metrics: {
          users: '100K',
          custom: [
            { label: 'Statement reads', value: '100K in 1 min' },
            { label: 'Cache lifetime', value: '60 s' },
          ],
        },
        load: { edge: 30, api: 5 },
      },
      {
        title: 'Accept: gate, queue, then store',
        narration:
          'The API derives the submission id from the user and the idempotency key and returns the existing submission on a retry. Otherwise it moves the user’s gate 10 seconds ahead with a conditional write, which fails with 429 if the last submission was less than 10 seconds ago. It then sends the run message with the code to the contest or practice queue with a 1-second delay, stores the code, and puts the submission as queued only if it does not exist yet. Only then does it answer 202.',
        tradeoff:
          'Storing first and then sending is a dual write: a crash in between leaves a queued row that nothing will ever run. Sending first means a 202 always has a message behind it, and the queue message becomes the retry timer for the whole run. The 1-second delay lets the row land before any runner sees the message. The cost is the reverse case: a message whose row was never written, which a runner puts back for 5 seconds at a time and, 60 seconds after acceptance, marks expired and deletes, so a late write from a stalled API cannot bring it back.',
        nodes: ['user', 'edge', 'api', 'queue', 'db'],
        travel: [
          ['edge', 'api', 'HTTPS'],
          ['api', 'queue', 'job'],
          ['api', 'db', 'put'],
        ],
        short: 'Accept',
        metrics: {
          users: '5K',
          requestsPerSecond: '100',
          custom: [
            { label: 'Submit p95', value: '80 ms' },
            { label: 'Gate', value: '1 per 10 s' },
          ],
        },
        load: { api: 25, queue: 5, db: 5 },
      },
      {
        title: 'The contest starts on a fixed fleet',
        narration:
          'In this first version a fixed fleet of 6 runner hosts with 528 slots judges everything, about 264 runs a second. Within minutes of the start, 1,000 submissions arrive every second; practice is assumed idle at the start for this arithmetic. The queue grows by more than 700 a second, about 88,000 messages after two minutes, and a verdict that took 4 seconds now takes about 5 minutes. Impatient contestants submit again as soon as the gate lets them.',
        tradeoff:
          'The queue does its job: no accepted submission is dropped, and the API stays fast only because polls back off after the fifth: 88,000 waiting submissions polled every 10 seconds are about 8,800 reads a second, not 88,000. But a queue only turns overload into waiting, and in a timed contest a verdict five minutes late is a failure too. Sizing the fleet for the peak all day would leave it idle almost all the time, so capacity has to follow the contest calendar.',
        nodes: ['user', 'api', 'queue', 'runners'],
        travel: [
          ['api', 'queue', 'job'],
          ['queue', 'runners'],
        ],
        short: 'Contest rush',
        metrics: {
          users: '100K',
          requestsPerSecond: '1,000',
          p95Latency: '5 min',
          errorRate: '0.01%',
          alerts: ['p95Latency'],
          custom: [{ label: 'Slots busy', value: '528 / 528', alert: true }],
        },
        load: { api: 69, queue: 95, runners: 100 },
        traffic: [{ edge: ['api', 'queue'], kind: 'heavy' }],
      },
      {
        title: 'Scale on the calendar, then on load',
        narration:
          'An autoscaler joins the design. 45 minutes before each start, a scheduled action sets the fleet to 75 hosts per 100,000 registered contestants, 6,600 slots, and holds that as the minimum until an hour after the end. On top, target tracking adds hosts when the busy share of slots passes 70%. Each host runs 88 slots: 80 take contest work first, 8 take practice first, and an idle slot of either kind takes the other queue’s work. The start burst, with practice at its own peak, now uses about a third of the slots.',
        tradeoff:
          'Reacting to load alone means the first minutes of a contest queue while bare-metal hosts boot, which takes minutes. Scaling ahead costs paying for 75 mostly idle hosts for about an hour and three quarters around each contest: 45 minutes before the start and an hour after the end. Reserving 8 slots per host for practice, 600 in all, means a contest can never starve practice users, at the cost of keeping those slots on practice when contest messages wait, unless practice is empty.',
        nodes: ['queue', 'scaler', 'runners'],
        travel: [
          ['scaler', 'runners', 'scale'],
          ['queue', 'runners'],
        ],
        short: 'Scale ahead',
        metrics: {
          users: '100K',
          requestsPerSecond: '1,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [
            { label: 'Hosts', value: '75' },
            { label: 'Slots busy', value: '33%' },
          ],
        },
        load: { queue: 10, scaler: 30, runners: 33 },
      },
      {
        title: 'Claim with a lease and an attempt number',
        narration:
          'In the peak minutes of the last 10, 2,000 submissions arrive every second. A slot receives a message only when it is free, and first makes sure the problem’s bundle version is on the host’s disk; bundles of live contests are fetched before the start. Then it claims the submission: status running, attempt plus 1, leaseUntil 120 seconds ahead, only if gen matches the message, attempt is below 3, and the row is queued, or running with its lease run out. A run has at most 110 seconds before the slot stops it.',
        tradeoff:
          'A lease alone would let a slow runner and its replacement both write a verdict. The attempt number in the claim is the fence: a verdict is written only if the attempt is still the one that claimed it. A claim that finds a live lease puts the message back until the lease ends, and one that finds a verdict deletes it, so duplicates cost a read and nothing else.',
        nodes: ['queue', 'runners', 'db', 'tests'],
        travel: [
          ['queue', 'runners'],
          ['runners', 'tests', 'get'],
          ['runners', 'db'],
        ],
        short: 'Claim',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [
            { label: 'Slots busy', value: '64%' },
            { label: 'Lease', value: '120 s' },
          ],
        },
        load: { queue: 10, runners: 64, db: 67, tests: 5 },
      },
      {
        title: 'A fresh microVM for every run',
        narration:
          'Each host keeps about 88 restored microVMs in all, each from the snapshot of a language image, split across the languages by the recent mix. The slot takes one for the submission’s language, pinned to the slot’s own physical core, copies in the code, and destroys the VM after this single run. A replacement is restored at once; a language with none waiting restores one on demand, a fraction of a second slower.',
        tradeoff:
          'Reusing a VM lets one submission leave files or processes behind for the next, and booting one per submission adds its boot to every verdict. A pool of single-use VMs gets a clean slate and a fast start, at the cost of memory held by VMs that are only waiting.',
        nodes: ['runners', 'pool', 'sandbox'],
        travel: [
          ['pool', 'sandbox', 'VM'],
          ['runners', 'sandbox', 'run'],
        ],
        short: 'Fresh VM',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [{ label: 'VMs restored', value: '~2,100/s' }],
        },
        load: { runners: 64, pool: 64, sandbox: 64 },
      },
      {
        title: 'Run under hard limits',
        narration:
          'The VM has no network device at all, a read-only root file system and a small scratch disk in its own memory. The code compiles within 30 seconds and runs as a non-root user under a syscall filter, at most 64 processes, the problem’s memory limit and a CPU limit per test, with all tests within a total wall budget of three times the reference solution’s total plus 15 seconds; setters keep that total under 20 seconds, any checker’s time included, so the budget is at most 75 seconds and compile plus tests stay inside the 110-second deadline, and a run that hits the budget is time limit exceeded. The host feeds one input at a time and stops reading output at 16 MB. A socket finds no network, a fork bomb hits the process cap inside its own core, and an output flood ends as output limit exceeded.',
        tradeoff:
          'Every limit answers a specific attack: an infinite loop, a fork bomb, a memory flood, a giant output. Two layers, the guest’s limits and the VM boundary, mean one bug is not enough to reach the host. Pinning each VM to a dedicated core and measuring CPU time instead of wall time makes runtimes fair, and costs fewer runs per host than sharing cores would allow.',
        nodes: ['runners', 'sandbox'],
        travel: [['runners', 'sandbox', 'run']],
        short: 'Hard limits',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [{ label: 'Network devices per VM', value: '0' }],
        },
        load: { runners: 64, sandbox: 64 },
      },
      {
        title: 'Judge on the host, commit once',
        narration:
          'The host compares each output with the expected one, or passes it to the problem’s checker, and stops at the first failing test. For a contest it reads the contestant’s standing, adds this submission’s verdict under its submission id and recomputes the score. One transaction then sets the verdict, only if status is running and gen and attempt are the ones it claimed, and writes the standing, only if its version is the one read. Only after the commit is the message deleted. The contestant’s poll reads the verdict a moment later.',
        tradeoff:
          'At-least-once delivery means a submission can run twice. The conditions make the second verdict fail, so the user never sees a verdict flip, and the standing cannot count it twice because the verdict is keyed by submission id in the same transaction. A version conflict, another verdict of the same contestant landing first, costs a reread and a retry. Expected outputs stay on the host, and reporting only the verdict, never which test failed, leaks less about the hidden tests.',
        nodes: ['runners', 'db', 'user', 'edge', 'api'],
        travel: [
          ['runners', 'db'],
          ['edge', 'api', 'HTTPS'],
          ['api', 'db', 'get'],
        ],
        short: 'Verdict',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [{ label: 'Polls', value: '8,000/s' }],
        },
        load: { runners: 64, db: 67, api: 56 },
      },
      {
        title: 'A runner host dies mid-run',
        narration:
          'A host fails with 56 runs in progress. Their messages stay invisible until the 120-second visibility timeout ends, just before their leases run out, since the timeout starts at the receive and the lease at the claim. Other hosts receive them and claim attempt 2; a claim that arrives early puts the message back until the lease ends. If the first host had only stalled and writes later, its verdict fails on the attempt check. A third lost attempt ends in a system error, written by whichever runner next finds the row still running at attempt 3 with its lease gone. A message that cannot make progress through 30 receives moves to a dead-letter queue, whose handler writes a system error.',
        tradeoff:
          'Retrying forever would let one submission that kills its host take down host after host; three attempts bound that to three hosts and about six minutes. A system error asks the contestant to submit again and costs no penalty. The 30 receives are a backstop for failures before any claim, such as an unreachable table, so an outage of a few minutes slows submissions down but does not fail them.',
        nodes: ['queue', 'runners', 'db', 'dlq'],
        travel: [
          ['queue', 'runners'],
          ['runners', 'db'],
          ['dlq', 'db', 'SE'],
        ],
        short: 'Host dies',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          healthy: '74 / 75',
          custom: [{ label: 'Runs retried', value: '56' }],
        },
        load: { queue: 10, runners: 65, db: 67, dlq: 5 },
        traffic: [{ edge: ['queue', 'runners'], kind: 'failed' }],
      },
      {
        title: 'Rank from the standings stream',
        narration:
          'Every committed standing change is in the standings table’s stream, in order per contestant. A board writer applies each one to the contest’s two sorted sets, full and public, with a script that writes only if the standing’s version is newer than the one the board holds. The score is solved × 1,000,000 minus penalty minutes, so equal scores share a rank. During the freeze the public score counts only submissions made before it. Readers get the top page from the edge, cached for 2 seconds, and their own rank from the board.',
        tradeoff:
          'Updating the board from the runner would make a board outage stop judging, or drop updates. The stream decouples them: judging goes on and the board catches up in order. A sorted set gives ranks in logarithmic time and is a second copy of the truth; the version check makes replays and rebuilds harmless, and the standings table stays the source for the final results.',
        nodes: ['db', 'board', 'readers'],
        travel: [
          ['db', 'board', 'CDC'],
          ['readers', 'board', 'read'],
        ],
        short: 'Leaderboard',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '5 s',
          errorRate: '0.01%',
          custom: [
            { label: 'Board lag p99', value: '3 s' },
            { label: 'Own-rank reads', value: '10,000/s' },
          ],
        },
        load: { db: 67, board: 25, readers: 30 },
      },
      {
        title: 'A zone goes down at the peak',
        narration:
          'An Availability Zone is lost in the last 10 minutes. 25 of 75 hosts go with it; the 50 left hold 4,400 slots for the 4,200 the peak needs, 95% busy. The roughly 1,400 runs on the lost hosts come back as attempt 2 when their leases end. 30 of 90 API tasks go, and 60 carry the 20,000 requests a second. The queues, tables, stream and board are spread across zones and keep going, and the autoscaler launches hosts in the other two.',
        tradeoff:
          '75 hosts where 51 would carry the peak at 94% is the price of losing a zone at the worst moment. Replacement hosts arrive only if bare-metal capacity is free in the other zones, so the margin is what the design counts on, not the replacements. Those 1,400 contestants wait about two more minutes for their verdicts; their penalty counts from acceptance, not from the verdict.',
        nodes: ['queue', 'runners', 'db', 'api', 'scaler'],
        travel: [
          ['queue', 'runners'],
          ['runners', 'db'],
          ['scaler', 'runners', 'scale'],
        ],
        short: 'Lose a zone',
        metrics: {
          users: '100K',
          requestsPerSecond: '2,000',
          p95Latency: '6 s',
          errorRate: '0.01%',
          healthy: '50 / 75',
          alerts: ['healthy'],
          custom: [{ label: 'Slots busy', value: '95%' }],
        },
        load: { queue: 15, runners: 95, db: 67, api: 83, scaler: 40 },
      },
    ],
  },
  flows: [
    {
      id: 'submit',
      title: 'A contestant submits a solution and polls for the verdict',
      kind: 'sync',
      summary:
        'Ana submits C++ for problem B of contest c7. The API checks her gate, puts the run message on the contest queue, stores the code and the submission, and answers 202. Her browser polls until the verdict is there.',
      runsOn:
        'Amazon CloudFront with AWS WAF → Application Load Balancer → Submit API on ECS Fargate → Amazon SQS → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'Browser', service: 'Contestant' },
        { id: 'edge', label: 'Edge', service: 'CloudFront + WAF' },
        { id: 'api', label: 'Submit API', service: 'ALB + ECS Fargate' },
        { id: 'gates', label: 'Gates', service: 'DynamoDB' },
        { id: 'queue', label: 'Contest queue', service: 'Amazon SQS' },
        { id: 'subs', label: 'Submissions', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'edge',
          label: 'POST /problems/B/submissions {cpp, code, c7, key k1}',
          note: 'With the session token. The edge never caches this route, and a rate rule per address in the firewall stops floods before the API.',
        },
        {
          from: 'edge',
          to: 'api',
          label: 'forward to the load balancer',
          note: 'The API has its own load balancer, so its errors and latency are measured apart from anything else.',
        },
        {
          from: 'api',
          to: 'subs',
          label: 'GetItem s91 = hash(ana, k1)',
          note: 'Not there, so this is a new submission. On a retry it would be there, and the API would answer 200 with it, without touching the gate.',
        },
        {
          from: 'api',
          to: 'gates',
          label:
            'UpdateItem ana#c7 SET nextAllowedAt = now + 10 s IF attribute_not_exists(nextAllowedAt) OR nextAllowedAt ≤ now',
          note: 'Ana’s last submission was 40 seconds ago, so it passes. Had it been 4 seconds ago, the condition would fail and she would get 429 with Retry-After 6.',
        },
        {
          from: 'api',
          to: 'queue',
          label:
            'SendMessage {s91, gen 0, cpp, B, bundle v3, acceptedAt 12:41:07, code}, DelaySeconds 1',
          note: 'Before any row is written, and hidden for 1 second so the rows below land before a runner can receive it: once this succeeds, something will act on s91 even if the API dies now. Contest submissions go to the contest queue, practice ones to the practice queue.',
        },
        {
          from: 'api',
          to: 'subs',
          label:
            'PutItem s91#code; PutItem s91 status queued, gen 0, attempt 0, abandonedGen 0 IF attribute_not_exists',
          note: 'Code first, then the submission. If the submission already exists, a concurrent retry or a runner’s expired mark won; the API reads it and answers 200, or 409 if it is expired.',
        },
        {
          from: 'api',
          to: 'app',
          label: '202 {s91}',
          note: 'About 80 ms. Her penalty time, if this is accepted, counts from 12:41:07, not from when the verdict arrives.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'api',
          label: 'GET /submissions/s91 every second, every 10 s after the fifth poll',
          note: 'An eventually consistent read of a small item, so it can lag a moment behind the verdict; the next poll sees it. Polling stops at the verdict, about 4 polls a submission while verdicts take about 4 seconds. Each answer without a verdict carries the wait before the next poll, so a backlog is polled once per waiting submission every 10 seconds.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {judged, accepted, 312 ms, 14 MB}',
          note: 'Only the verdict and the measurements, never the failing test or its data.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'judge',
      title: 'A runner claims a submission and judges it in a throwaway sandbox',
      kind: 'queue',
      summary:
        'A free slot on host h12 receives s91, claims attempt 1, runs it in a restored microVM against the hidden tests, and commits the verdict with Ana’s standing in one transaction.',
      runsOn:
        'Amazon SQS → runner on EC2 bare metal → Amazon S3 → Firecracker microVM → Amazon DynamoDB',
      participants: [
        { id: 'queue', label: 'Contest queue', service: 'Amazon SQS' },
        { id: 'runner', label: 'Runner h12', service: 'EC2 c7i.metal-48xl' },
        { id: 'bundles', label: 'Test bundles', service: 'Amazon S3, SSE-KMS' },
        { id: 'vm', label: 'Sandbox', service: 'Firecracker microVM' },
        { id: 'tables', label: 'Judge tables', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'queue',
          to: 'runner',
          label: 'ReceiveMessage, 1 message for 1 free slot',
          note: 'Visibility 120 seconds. Slot 37 is one of the 80 that take contest work first.',
        },
        {
          from: 'runner',
          to: 'bundles',
          label: 'B/v3 already on disk',
          note: 'Fetched before the start by the host’s launch step, through the S3 endpoint in the VPC. Had it been missing, a failed fetch would put the message back for 60 seconds without a claim, so an S3 problem costs time, not an attempt.',
        },
        {
          from: 'runner',
          to: 'tables',
          label:
            'UpdateItem s91 SET running, attempt = 1, leaseUntil = now + 120 s IF gen = 0 AND attempt < 3 AND (queued OR (running AND leaseUntil < now))',
          note: 'With ReturnValuesOnConditionCheckFailure ALL_OLD, so a failed claim shows why: missing row, newer gen, a verdict, or a live lease.',
        },
        {
          from: 'runner',
          to: 'vm',
          label: 'take a restored C++ VM, pin to core 37, copy in the code',
          note: 'The VM has no network device and a read-only root. It never sees the expected outputs, only the input of the test being run.',
        },
        {
          from: 'vm',
          to: 'runner',
          label: 'compiled in 1.1 s; 40 tests, each output read with a 16 MB cap',
          note: 'The host feeds each input over the VM’s vsock device, a socket channel with no network behind it, reads the output back and compares it outside the VM. CPU time is the time of the VM’s vCPU thread, pinned to core 37 and measured by the host; the VMM’s other threads run on the host’s own cores.',
          style: 'reply',
        },
        {
          from: 'runner',
          to: 'runner',
          label: 'destroy the VM, restore a replacement',
          note: 'Single use: nothing this submission wrote survives it.',
        },
        {
          from: 'runner',
          to: 'tables',
          label: 'GetItem standing c7#ana ConsistentRead: version 6',
          note: 'Ana has solved A with 57 penalty minutes. The new standing adds s91 accepted under problem B, accepted 41 minutes after the start with one earlier wrong answer: solved 2, penalty 57 + 41 + 20 = 118.',
        },
        {
          from: 'runner',
          to: 'tables',
          label:
            'TransactWriteItems: s91 SET judged, accepted IF running AND gen = 0 AND attempt = 1; standing c7#ana SET B, score, publicScore, version = 7 IF version = 6',
          note: 'Both or neither. A contestant’s first standing is written with attribute_not_exists(version) instead. If the standing’s version moved, the runner rereads it and retries up to 5 times; after that it releases the lease and puts the message back, which uses up this attempt. After a commit it deletes the message, never before.',
        },
      ],
    },
    {
      id: 'host-dies',
      title: 'A runner dies mid-run and the submission is retried without a double verdict',
      kind: 'queue',
      summary:
        'Host h12 stops answering while it runs s92. The message returns after its visibility timeout, host h40 claims attempt 2 and judges it, and when h12 wakes up its late verdict is refused.',
      runsOn:
        'Amazon SQS → runners on EC2 bare metal → Amazon DynamoDB → SQS dead-letter queue → AWS Lambda',
      participants: [
        { id: 'queue', label: 'Contest queue', service: 'Amazon SQS' },
        { id: 'h12', label: 'Runner h12', service: 'EC2 metal' },
        { id: 'h40', label: 'Runner h40', service: 'EC2 metal' },
        { id: 'subs', label: 'Submissions', service: 'DynamoDB' },
        { id: 'dlq', label: 'Dead letters', service: 'SQS + Lambda' },
      ],
      steps: [
        {
          from: 'h12',
          to: 'subs',
          label: 'claim s92 attempt 1, leaseUntil 12:50:20',
          note: 'Then the host stalls with the run in progress, a hung kernel or a lost network card.',
        },
        {
          from: 'queue',
          to: 'h40',
          label: 'the message is visible again at 12:50:19',
          note: 'Its 120-second visibility started at the receive, a second before the claim, so it runs out a second before the lease. h40’s first claim finds a live lease and puts the message back until it ends.',
        },
        {
          from: 'h40',
          to: 'subs',
          label:
            'claim s92 SET attempt = 2, leaseUntil 12:52:21 IF running AND leaseUntil < now AND attempt < 3',
          note: 'Clocks of the hosts agree within a second, far inside the 10 seconds between a run’s 110-second deadline and its lease.',
        },
        {
          from: 'h40',
          to: 'subs',
          label: 'verdict IF attempt = 2: wrong answer',
          note: 'Committed, and h40 deletes the message with its own receipt handle.',
        },
        {
          from: 'h12',
          to: 'subs',
          label: 'h12 wakes: verdict IF attempt = 1, condition fails',
          note: 'Its attempt is no longer the current one, so nothing changes. It does not delete anything and drops the run. The user saw one verdict.',
        },
        {
          from: 'queue',
          to: 'dlq',
          label: 'another message reaches 30 receives without a delete',
          note: 'Rare: a failure before any claim, again and again. SQS moves it to the dead-letter queue.',
          style: 'async',
        },
        {
          from: 'dlq',
          to: 'subs',
          label: 'SET system error IF gen = :g AND (queued OR (running AND leaseUntil < now))',
          note: 'The handler gives the submission a final state, never over a verdict: a judged row fails the condition too. When the write passes, a gen-0 submission becomes a system error and SystemErrors goes up by 1; a rejudge (gen 1 or more) gets its previous verdict and bundle version back, flagged rejudgeFailedFor = the target bundle version and counted in RejudgeFailures only, and the standing still holds that verdict, so it stays right. When the write fails, the row says why. A live lease: the handler tries again a few minutes later. Already judged, in system error or expired at the same gen: final, so the message is deleted. No row: the handler writes the expired mark and deletes the message. A newer gen: the message is stale and is deleted. An older gen: the driver died before its reset, so the handler sets abandonedGen IF gen < :g AND abandonedGen < :g and deletes the message.',
        },
      ],
    },
    {
      id: 'surge',
      title: 'A contest start surge absorbed by the queue with per-contestant fairness',
      kind: 'scheduled',
      summary:
        'Contest c7 has 100,000 registrations. The fleet grows to 75 hosts before the start, the gate holds every contestant to one submission per 10 seconds, and practice keeps its reserved slots.',
      runsOn:
        'EC2 Auto Scaling scheduled action → runners on EC2 bare metal → Amazon SQS → Submit API on ECS Fargate → Amazon CloudWatch',
      participants: [
        { id: 'asg', label: 'Autoscaler', service: 'EC2 Auto Scaling' },
        { id: 'runners', label: 'Runners', service: 'EC2 metal' },
        { id: 'api', label: 'Submit API', service: 'ECS Fargate' },
        { id: 'queue', label: 'Run queues', service: 'Amazon SQS' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'asg',
          to: 'runners',
          label: 'T − 45 min: min and desired = 75 hosts',
          note: '75 per 100,000 registered, rounded up and never below the floor of 6. The API service gets its own scheduled action to 90 tasks.',
        },
        {
          from: 'runners',
          to: 'runners',
          label: 'launch step: restore VMs, fetch the contest’s bundles, then go in service',
          note: 'A launch lifecycle hook holds each host out until its VMs are waiting and its bundles are on disk, so a host never takes work it cannot start.',
        },
        {
          from: 'cw',
          to: 'asg',
          label: 'GroupDesiredCapacity − GroupInServiceInstances > 0 for 15 min',
          note: 'If bare-metal capacity is short, this pages 30 minutes before the start, while there is time to act.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'queue',
          label: 'T + 3 min: 1,000 submissions a second',
          note: 'Each contestant at most one per 10 seconds, so no one can hold more than their share of the queue, and a refresh storm costs 429s, not runs; each 429 still costs one write on the gates table, which is warmed for it.',
        },
        {
          from: 'queue',
          to: 'runners',
          label: '80 slots per host poll the contest queue first',
          note: 'The other 8 poll practice first, so practice keeps 600 slots, 300 runs a second, whatever the contest does. Idle slots of either kind take the other queue’s work.',
        },
        {
          from: 'runners',
          to: 'cw',
          label: 'SlotsBusyPct 33%; contest queue age under a second',
          note: 'If turnout beats the registrations, target tracking adds hosts above 70% busy, and the queue holds the overflow while they boot.',
          style: 'async',
        },
      ],
    },
    {
      id: 'board',
      title: 'The leaderboard is updated from verdicts and read live',
      kind: 'async',
      summary:
        'Ana’s standing moves to version 7. The stream hands the change to the board writer, which updates both sorted sets of c7 only because version 7 is newer than the one they hold. Readers get the top page from the edge and their own rank from the board.',
      runsOn:
        'Amazon DynamoDB Streams → AWS Lambda board writer → Amazon MemoryDB → Submit API on ECS Fargate → Amazon CloudFront',
      participants: [
        { id: 'stream', label: 'Standings stream', service: 'DynamoDB Streams' },
        { id: 'writer', label: 'Board writer', service: 'AWS Lambda' },
        { id: 'board', label: 'Leaderboard', service: 'Amazon MemoryDB' },
        { id: 'api', label: 'Submit API', service: 'ECS Fargate' },
        { id: 'edge', label: 'Edge', service: 'CloudFront' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'writer',
          label: 'MODIFY c7#ana version 7, new image',
          note: 'In order per contestant and kept 24 hours. The commit is in the stream whatever happens to the runner next, so there is no publish step to lose.',
          style: 'async',
        },
        {
          from: 'writer',
          to: 'board',
          label: 'EVALSHA setIfNewer c7 ana 7 score 1,999,882, publicScore 1,999,882',
          note: 'Score 2 × 1,000,000 − 118. One script: read the version the board holds for Ana, and only if 7 is newer, set her score in {c7}:full and {c7}:public and store 7 in {c7}:versions. The shared hash tag {c7} puts the three keys in one hash slot, which a script that touches several keys needs. A replayed batch or a rebuild that reads an older standing changes nothing.',
        },
        {
          from: 'writer',
          to: 'writer',
          label: 'BoardOnTime + 1 if applied within 10 s of the commit',
          note: 'The commit time is in the standing. A batch that fails is retried in order until it succeeds or its records leave the stream.',
        },
        {
          from: 'edge',
          to: 'api',
          label: 'GET /contests/c7/leaderboard?page=1, a miss every 2 s',
          note: 'The top page is the same for everyone, so the edge answers almost all of these from its cache.',
        },
        {
          from: 'api',
          to: 'board',
          label: 'ZRANGE {c7}:public 0 99 REV WITHSCORES',
          note: 'The API gives equal scores on the page the same rank. During the freeze the public set holds scores from submissions made before it; Ana still sees her own verdicts.',
        },
        {
          from: 'api',
          to: 'board',
          label: 'rank/me: one script, ZSCORE then ZCOUNT of higher scores in {c7}:public',
          note: 'Her rank is 1 plus the number of strictly higher scores, so contestants with equal scores share a rank. Not cached: 10,000 of these a second at the peak.',
        },
      ],
    },
    {
      id: 'rejudge',
      title: 'A rejudge after a test fix',
      kind: 'async',
      summary:
        'The setter of problem B finds a wrong expected output, uploads bundle v4 and starts a rejudge. A driver resets each submission judged with v3 to a new gen, its message first, and runners judge them again; standings follow through the same transaction as any verdict.',
      runsOn:
        'Submit API on ECS Fargate → rejudge driver on ECS Fargate → Amazon DynamoDB index by problem → Amazon SQS → runners on EC2 bare metal',
      participants: [
        { id: 'admin', label: 'Setter', service: 'Admin console' },
        { id: 'api', label: 'Submit API', service: 'ECS Fargate' },
        { id: 'driver', label: 'Rejudge driver', service: 'ECS Fargate task' },
        { id: 'subs', label: 'Submissions', service: 'DynamoDB + byProblem' },
        { id: 'queue', label: 'Queues', service: 'Amazon SQS' },
        { id: 'runner', label: 'Runners', service: 'EC2 metal' },
      ],
      steps: [
        {
          from: 'admin',
          to: 'api',
          label: 'POST /admin/problems/B/rejudge {bundleVersion: 4}',
          note: 'The bundle v4 object is new; v3 stays untouched, so a run in progress keeps reading a consistent bundle.',
        },
        {
          from: 'api',
          to: 'driver',
          label: 'RunTask rejudge B → v4',
          note: 'The job record names the problem and the target version. It skips any row whose status is not judged before sending anything, and repeats its pass until every judged submission has bundleVersion 4 or higher or marked rejudgeFailedFor 4, which passes skip, and no row of the problem is still queued or running on an older bundle, so one still running on v3 during the first pass is caught by a later one; new submissions already name v4. Running it again is harmless: it skips every submission with bundleVersion 4 or higher.',
        },
        {
          from: 'driver',
          to: 'subs',
          label: 'Query byProblem c7#B#0..3 and practice#B#0..3, a page at a time',
          note: 'The index has 4 shards per problem and per contest or practice, so that the busiest problem stays under one partition’s write limit.',
        },
        {
          from: 'driver',
          to: 'queue',
          label: 'SendMessage {s91, gen 1, bundle v4, code}',
          note: 'The index holds keys only, so the driver first reads each row, to skip those not judged or already on v4, and its code item, which the message carries: two cheap reads per submission. Into the contest queue at 200 a second while the contest is live, so live submissions keep their slots, paused in the last 10 minutes and while a zone is lost; into the rejudge queue at 1,000 a second afterwards, which only idle slots take.',
        },
        {
          from: 'driver',
          to: 'subs',
          label:
            'UpdateItem s91 SET queued, gen = 1, attempt = 0, bundleVersion = 4, previousVerdict, previousBundleVersion = 3 IF gen = 0 AND judged AND abandonedGen < 1 AND rejudgeFailedFor ≠ 4',
          note: 'Message first, as on submit. If the driver dies between the two, a runner finds gen 0 for a gen-1 message, waits until 60 seconds after it was sent, then drops it and sets abandonedGen 1 IF gen < 1 AND abandonedGen < 1, so a late reset fails instead of leaving a queued row with no message; the driver then tries again at gen 2. The old verdict stays visible until the new one lands. A row still queued or running on v3 fails the condition and is reset by the next pass, once judged.',
        },
        {
          from: 'runner',
          to: 'subs',
          label: 'judge s91 gen 1: the same claim and transaction as any run',
          note: 'The standing entry under s91 is overwritten with the new verdict and the score recomputed, so a verdict that flips from wrong to accepted or back moves the board through the stream like any change.',
        },
      ],
    },
    {
      id: 'escape',
      title: 'A submission tries to escape: network, fork bomb, huge output',
      kind: 'queue',
      summary:
        'Submission s93 opens a socket, forks without end and then prints without end. Each attempt hits a limit inside its own VM, the host ends the run as runtime error or output limit exceeded, and nothing outside the VM changes.',
      runsOn:
        'Runner on EC2 bare metal → Firecracker microVM under the jailer → Amazon DynamoDB → Amazon CloudWatch',
      participants: [
        { id: 'code', label: 'Submitted code', service: 'Guest process' },
        { id: 'guest', label: 'Guest kernel', service: 'Firecracker microVM' },
        { id: 'host', label: 'Runner host', service: 'EC2 metal + jailer' },
        { id: 'subs', label: 'Submissions', service: 'DynamoDB' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'code',
          to: 'guest',
          label: 'socket(); connect(10.0.0.1)',
          note: 'The syscall filter refuses socket families the languages do not need; even where a socket opens, the VM has no network device, so there is nowhere to send a packet.',
        },
        {
          from: 'code',
          to: 'guest',
          label: 'fork() in a loop',
          note: 'The guest caps the user at 64 processes, so fork fails with EAGAIN. The VM’s single vCPU is pinned to its own core, so the loop burns only that core.',
        },
        {
          from: 'code',
          to: 'host',
          label: 'write() without end to standard output',
          note: 'The host reads the output channel itself and stops at 16 MB.',
        },
        {
          from: 'host',
          to: 'host',
          label: 'kill the VM: output limit exceeded',
          note: 'The VM process was started by the jailer in its own chroot, namespaces and cgroup for CPU and memory, as an unprivileged user, and Firecracker’s own seccomp filters cover its threads. A VMM that makes a forbidden call is killed, and that is counted as a breach signal.',
        },
        {
          from: 'host',
          to: 'subs',
          label: 'verdict IF attempt = 1: output limit exceeded',
          note: 'A verdict like any other. A run that sleeps instead hits its wall limit, three times the CPU limit plus a second, and ends as time limit exceeded.',
        },
        {
          from: 'host',
          to: 'cw',
          label: 'OutputLimitKills + 1; VmmSeccompKills 0',
          note: 'Limits hit by the code are normal outcomes. A seccomp kill of the VMM itself means a guest got further than its kernel and pages at once.',
          style: 'async',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we run untrusted code safely?',
      options: [
        {
          name: 'Hardened containers',
          pros: 'Start in milliseconds and pack densely; namespaces, cgroups and syscall filters block most attacks.',
          cons: 'Every container shares the host kernel, so one kernel bug is an escape for all of them.',
        },
        {
          name: 'A user-space kernel in front of containers',
          pros: 'Intercepts system calls so the host kernel is barely exposed, and still feels like a container.',
          cons: 'Slower for system-call-heavy code, some programs behave differently, and times are less comparable with the reference.',
        },
        {
          name: 'A managed function or container task per submission',
          pros: 'No hosts to run; the provider’s own microVMs isolate each one.',
          cons: 'A function reuses its execution environment between calls, a task takes tens of seconds to start, neither gives a dedicated core for fair timing, and both always have a network interface.',
        },
        {
          name: 'MicroVMs on bare-metal hosts',
          pros: 'A separate kernel per run behind a small hypervisor, under 125 ms to boot, under 5 MiB of overhead, and no network device unless one is added.',
          cons: 'More memory per run than a container, bare-metal hosts that boot in minutes, and a host agent to build and operate.',
        },
      ],
      choice:
        'Firecracker microVMs on c7i.metal-48xl hosts, one VM per run, with container-style limits inside: no network device, a read-only root, a non-root user, a syscall filter, at most 64 processes, memory and CPU caps and a 16 MB output cap read by the host. Each VMM is started by the jailer, which sets up its chroot, namespaces and cgroup and drops privileges to its own user, and Firecracker installs its own seccomp filters per thread; its vCPU thread is pinned to the slot’s core and its other threads run on the 8 host cores. Input and output pass over a vsock device, not a network. Every VM of a language is restored from the same snapshot, so they all start from the same guest random state, which Firecracker’s documentation warns about for clones; that is accepted here because the guest holds no secret and opens no connection. Runner subnets have no internet route: only VPC endpoints for S3, SQS, DynamoDB, CloudWatch, CloudWatch Logs, Auto Scaling (for the lifecycle hooks) and the GuardDuty agent, so even a full escape lands on a host that can reach nothing else. Hosts are replaced at least every 2 days by a maximum instance lifetime, outside contest windows, since protected hosts wait for the window to end, and a breach signal quarantines the host.',
    },
    {
      question: 'How are timings fair and repeatable?',
      options: [
        {
          name: 'Wall time on shared cores',
          pros: 'Simple, and packs more runs per host.',
          cons: 'A neighbour’s load changes the result: the same code passes at night and fails during a contest.',
        },
        {
          name: 'CPU time on a dedicated core, measured from the host',
          pros: 'Waiting does not count, the core is the submission’s alone, and the guest cannot report its own time.',
          cons: 'Fewer runs per host, and caches and memory bandwidth are still shared with neighbours.',
        },
        {
          name: 'Count instructions instead of time',
          pros: 'Perfectly repeatable.',
          cons: 'Ignores cache misses and memory, so it ranks programs differently from how they run, and needs special tooling per language.',
        },
      ],
      choice:
        'CPU time of the VM’s vCPU thread alone, read by the host from that thread’s own statistics in /proc, not from the whole VMM’s cgroup, on one physical core per slot whose sibling hardware thread no other submission uses. Wall time is only a backstop at three times the CPU limit plus a second, which ends runs that sleep or block. All hosts are one instance type, and setters calibrate limits as two to three times the reference solution on it, which the total wall budget of three times the reference total plus 15 seconds covers in the normal case; a problem whose per-test limits add up to more than the budget is flagged at setup, and a solution near every limit can still hit the budget and get time limit exceeded. A test whose CPU time lands less than 10% over the limit runs once more in the same VM, and is a time limit only if both runs exceed it, which absorbs most noise from shared caches. CPU frequency also moves with how many cores are busy, so runner hosts fix it where the instance type allows, a setting to confirm on the chosen type, and the margin of two to three times in the limits covers the rest.',
    },
    {
      question: 'How does each submission get one verdict when runs can repeat?',
      options: [
        {
          name: 'Trust the queue to deliver once',
          pros: 'Nothing to build.',
          cons: 'A standard queue delivers at least once, and a timed-out run comes back while the first may still finish: two verdicts, and a standing counted twice.',
        },
        {
          name: 'A lock per submission with a time to live',
          pros: 'Familiar.',
          cons: 'A lock that expires under a slow run lets two runs write; without a fence the store cannot tell them apart.',
        },
        {
          name: 'A claim with a lease and an attempt number, and conditional verdict writes',
          pros: 'The attempt number fences out a stale runner, and the message stays as the retry timer until a final state is written.',
          cons: 'A write per claim, a read of the row on every duplicate, and a lost run is retried only after its 120-second lease.',
        },
      ],
      choice:
        'The claim: status running, attempt plus 1 and a 120-second lease, only if gen matches the message, attempt is below 3 and the row is queued, or running with its lease over; a judged row is never claimed again, so a redelivered message for it is deleted. The verdict is written only if status, gen and attempt are still the claimed ones, in the same transaction as the standing for a contest. A runner deletes its message only after a final state is written or found, so the queue redelivers until then, and a run is stopped at 110 seconds, inside its lease. A third lost attempt becomes a system error, or for a rejudge the restored previous verdict marked rejudgeFailedFor the target version, written by the next runner that finds the row running at attempt 3 with its lease over; 30 receives without a delete move the message to a dead-letter queue whose handler writes the same. On submit and on rejudge the message is sent before the row changes, and a message whose row never caught up is dropped after 60 seconds with a mark that refuses the late write.',
    },
    {
      question: 'How are hidden tests kept secret and delivered to runners?',
      options: [
        {
          name: 'Bake the tests into the language image',
          pros: 'Nothing to fetch.',
          cons: 'Every image holds every problem’s answers, readable by any code that escapes its user, and a test fix means a new image.',
        },
        {
          name: 'Mount the bundle read-only inside the VM',
          pros: 'Simple, and the harness runs next to the code.',
          cons: 'The submission can read expected outputs and other tests from inside its own VM.',
        },
        {
          name: 'Keep bundles on the host and feed one input at a time',
          pros: 'Expected outputs never enter the VM, and comparison happens where the code cannot reach.',
          cons: 'The host does the comparing and runs checkers, and a host escape still exposes the bundles on that host.',
        },
      ],
      choice:
        'Bundles are S3 objects keyed by problem and version, encrypted with SSE-KMS and an S3 Bucket Key, readable only by the runner role and only through the VPC endpoint. Hosts fetch the bundles of live contests before the start and others on first use, onto an encrypted disk. The VM sees one input at a time and never an expected output; exact answers are compared on the host, and a setter’s checker for many-answer problems runs in its own microVM with the expected output and never the submitted code, on the same slot’s core, with its time counted in the run’s wall budget and so inside that slot’s 110-second deadline. Only the verdict is reported, not which test failed, and the gate limits how fast anyone can probe the tests through verdicts.',
    },
    {
      question: 'How do we survive the surge at the start and end of a contest?',
      options: [
        {
          name: 'Autoscale on load only',
          pros: 'Simple and follows real demand.',
          cons: 'Bare-metal hosts take minutes to boot, exactly when contestants are waiting.',
        },
        {
          name: 'Provision for the peak ahead of every contest',
          pros: 'Contests are scheduled and registrations known, so the spike can be sized in advance.',
          cons: 'Pays for idle hosts around each contest, and still falls short if turnout beats the forecast.',
        },
        {
          name: 'A queue per class with reserved slots and a rate limit per user',
          pros: 'Contest work goes first, practice keeps a guaranteed share, and no contestant can flood the queue.',
          cons: 'Reserved slots can sit on practice while contest messages wait, and a contestant who resubmits fast waits for the gate.',
        },
      ],
      choice:
        'All three. A scheduled action 45 minutes before the start sets 75 hosts per 100,000 registered, held as the minimum until an hour after the end, with target tracking at 70% of busy slots on top, above the planned 64% peak so a normal contest does not scale out. Contest, practice and rejudge have their own queues: 80 slots per host take contest first, 8 take practice first, and idle slots take any queue’s work, rejudges only when nothing else waits. Each user can submit once per 10 seconds per contest, checked with a conditional write on the gate. Every host runs every language, so queues are by class and not by language.',
    },
    {
      question: 'How do we keep the leaderboard live and correct?',
      options: [
        {
          name: 'Query the submissions table on every view',
          pros: 'Always exact, nothing extra to keep in sync.',
          cons: 'A group-by over a contest’s submissions on every refresh does not survive 10,000 readers a second.',
        },
        {
          name: 'Increment a sorted set from the runner on each accepted verdict',
          pros: 'Ranks in logarithmic time, with one call per verdict.',
          cons: 'A redelivered job counts twice, a rejudge cannot subtract, and a board outage blocks judging.',
        },
        {
          name: 'Standings committed with each verdict, streamed to sorted sets with a version check',
          pros: 'Each verdict changes its standing once, by submission id; the board follows in order and catches up after an outage.',
          cons: 'A second copy of the truth, and a standing item that grows with a contestant’s submissions.',
        },
      ],
      choice:
        'The standing per contestant stores each submission’s verdict and acceptance time under its submission id, and the runner recomputes the score from it in the verdict’s transaction, conditional on the version it read. Penalty is minutes from the start to the first accepted submission of each solved problem plus 20 per earlier wrong submission of it; compile errors and system errors count for nothing. The score is solved × 1,000,000 minus penalty, ties share a rank, and the public score ignores submissions after the freeze. The board writer applies the stream in order with a script that writes only a newer version, so replays and rebuilds are harmless; MemoryDB logs each write across zones before it answers, so a failover loses no applied update.',
    },
    {
      question: 'How does a rejudge work without corrupting standings?',
      options: [
        {
          name: 'Reset every submission in one batch job and rebuild the board',
          pros: 'Simple to reason about.',
          cons: 'Floods the queues, and the board shows nonsense between the reset and the rebuild.',
        },
        {
          name: 'Recompute standings from scratch after the rejudge',
          pros: 'Exact at the end.',
          cons: 'Standings are wrong until the whole rejudge finishes, and a second path to maintain.',
        },
        {
          name: 'A new gen per submission, judged through the normal path',
          pros: 'Each new verdict replaces the old one in its standing by submission id, through the same transaction as any verdict.',
          cons: 'Standings mix old and new verdicts while it runs, and a large rejudge needs pacing.',
        },
      ],
      choice:
        'A new gen. A driver task pages the byProblem index, sends a message with gen + 1 and the new bundle version, then resets the row to queued at that gen only if its gen is still the old one and that gen was not abandoned. A reset refused by an abandoned mark is tried again at the next gen. That mark is written by a runner that dropped the message after 60 seconds, only IF gen and abandonedGen are both below the message’s gen. During a live contest it paces 200 a second into the contest queue; afterwards 1,000 a second into the rejudge queue, which only idle slots take. It skips any row whose status is not judged before sending anything. It repeats its pass until every judged submission has bundleVersion at or above the target or is marked rejudgeFailedFor it, and no row of the problem is still queued or running on an older bundle. That catches the rows that were queued or running during the first pass. A live rejudge pauses in the last 10 minutes of a contest and while a zone is lost, so it never takes slots the peak needs. A rejudged submission that ends in a system error keeps its previous verdict with rejudgeFailedFor set to the target version, which later passes skip, so it is retried only by a new rejudge and the standing is unchanged. A driver that dies is simply started again and skips submissions with bundleVersion at or above the target.',
    },
    {
      question: 'How are language images and compilers managed?',
      options: [
        {
          name: 'Install compilers at boot on each host',
          pros: 'Always the newest version.',
          cons: 'Versions drift between hosts, so the same code compiles differently, and boot gets slower.',
        },
        {
          name: 'A shared cache of compiled binaries keyed by source',
          pros: 'Rejudges and identical submissions skip compiling.',
          cons: 'A binary produced inside an untrusted VM becomes shared state, and a cache to secure and run.',
        },
        {
          name: 'One pinned image per language version, restored from a snapshot',
          pros: 'Every run of a language uses the same bytes, and a restore is fast.',
          cons: 'Every run compiles again, rejudges included.',
        },
      ],
      choice:
        'Pinned images. Each language version is a read-only root file system with precompiled standard headers, built by a pipeline that judges every problem’s reference solutions with it before it reaches any host, and referenced by digest from the host image. A new compiler version is a new language entry, never a change under an existing one. There is no shared compile cache: compiling is about half of a run’s 2 seconds, and a rejudge is rare enough to pay it.',
    },
  ],
  wrapUp:
    'Gate each user to one submission per 10 seconds, put the run message on the queue before storing the submission, and let the message be the retry timer until a final state. Claim each run with a lease and an attempt number, run it in a single-use Firecracker microVM with no network device on a dedicated core, and compare outputs on the host. Commit the verdict and the contestant’s standing in one transaction conditional on the attempt and the version, cap attempts at three, and stream standings into versioned sorted sets for a live board.',
  guarantees: {
    provides: [
      {
        property: 'Acceptance',
        promise:
          'A 202 means the run message is on the queue and the code and the submission are stored. A retry with the same idempotency key returns the same submission. A message without a row is dropped after 60 seconds and the id is marked expired, so a write that arrives later is refused.',
      },
      {
        property: 'Completion',
        promise:
          'Every accepted submission reaches judged or system error. Its message is deleted only after one of them is written, a run is stopped after 110 seconds inside its 120-second lease, a third lost attempt becomes a system error, and a message received 30 times without progress goes to a dead-letter queue whose handler writes one. Both system-error writes require the row to be queued, or running with its lease over, so neither can replace a verdict; for a rejudge they restore the previous verdict instead, marked rejudgeFailedFor the target version so the driver does not reset it again, and count it in RejudgeFailures rather than SystemErrors, so the standing stays consistent. It runs at least once and may run more.',
      },
      {
        property: 'One verdict',
        promise:
          'A verdict is written only if status, gen and attempt are the ones its runner claimed, so a stale runner’s verdict is refused and a judged submission changes only by a rejudge, which raises gen.',
      },
      {
        property: 'Standings',
        promise:
          'A contest verdict and its standing commit in one transaction conditional on the standing’s version, and the standing keys verdicts by submission id, so each verdict counts once and a rejudged verdict replaces the old one.',
      },
      {
        property: 'Isolation',
        promise:
          'Submitted code runs in a microVM used for one run, with no network device, a read-only root and limits on processes, memory, CPU time, wall time and output. The VM never holds expected outputs, other tests or other submissions, and the host it runs on has no route beyond VPC endpoints.',
      },
      {
        property: 'Fair timing',
        promise:
          'CPU time is measured by the host on a core no other submission uses, on one instance type, and a run less than 10% over a limit runs again before it fails.',
      },
      {
        property: 'Fairness under load',
        promise:
          'No user submits more than once per 10 seconds per contest. 600 slots take practice work first, so practice is served at up to 300 runs a second whatever a contest does, 200 after losing a zone.',
      },
      {
        property: 'Leaderboard',
        promise:
          'Standing changes reach the board in order per contestant, at least once, made harmless by the version check; 99% within 10 seconds. The board can be rebuilt from the standings table at any time.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, and its stream holds every committed write once, in order per item, for 24 hours.',
      'SQS keeps a sent message until it is deleted or its 14 days of retention end, and delivers it at least once.',
      'Host clocks agree within a second, kept by the Amazon Time Sync Service. Leases are compared against the claiming host’s clock, with 10 seconds between a run’s deadline and its lease.',
      'Hardware virtualization and the Firecracker VMM keep a guest inside its VM; the guest’s own limits are the second layer, not the only one.',
      'Bare-metal capacity for the scheduled fleet is available 45 minutes before a start, or the capacity alarm gives time to find it.',
      'Setters calibrate time limits on the judging instance type, and every language image passes the reference solutions before it is used.',
      'MemoryDB writes each update to its multi-zone log before it acknowledges it.',
    ],
    doesNotGuarantee: [
      'That an escape is impossible. A guest kernel bug together with a VMM or hypervisor bug could reach the host, which holds the cached bundles of its problems. The jailer, the missing network route and host replacement every 2 days limit what such an escape can reach.',
      'Identical times on every run. Shared caches and memory bandwidth move CPU time by a few percent; the second run near a limit absorbs most of it.',
      'That verdicts leak nothing about hidden tests. A submission can choose its verdict from what it reads in an input, one verdict at a time; the gate limits the rate.',
      'A single run per submission. A lost or slow run is repeated, so code can run twice; only one verdict is applied.',
      'A verdict on the first poll. Status reads are eventually consistent and can lag a moment behind the commit.',
      'A verdict rather than a system error after three lost attempts, or after about 30 minutes of failures before any claim, such as S3 or DynamoDB being unreachable. The contestant submits again, at no penalty.',
      'Practice latency when practice demand passes about 300 runs a second during a contest.',
      'Headroom after losing a zone in the last minutes: 4,400 slots for 4,200 busy, 95%, so a burst above the planned peak waits in the queue, live rejudges pause, and replacements come only if bare-metal capacity is free in the other zones.',
      'A current board through a board writer or MemoryDB outage longer than 24 hours. Stream records expire and the board is rebuilt from the standings table.',
      'Consistent standings during a rejudge: old and new verdicts mix until the last rejudged submission is judged. A submission whose rejudge fails keeps its old verdict, flagged for the setter, until a later rejudge succeeds.',
      'Statement corrections at the edge in less than 60 seconds.',
    ],
  },
  failures: [
    {
      scenario: 'A runner host dies or hangs with runs in progress.',
      impact:
        'Those contestants wait for their verdicts: the runs come back only when the 120-second lease ends, a moment after the visibility timeout. About 56 runs for one host at the peak.',
      detection:
        'EC2 status checks and GroupInServiceInstances; Judging late does not move, because these runs started on time.',
      recovery:
        'Other hosts claim attempt 2 and judge. A late verdict from the hung host fails on the attempt check. Auto Scaling replaces the host.',
    },
    {
      scenario:
        'A sandbox hangs outside the code’s control: its VMM stops answering the host, or a restore never finishes.',
      impact:
        'One slot is held until the run’s 110-second deadline. A test that simply runs or sleeps too long is not this case: its CPU or wall limit ends it as a verdict.',
      detection: 'The slot’s own deadline; RunDeadlineKills from the runner agent.',
      recovery:
        'The host kills the VM, releases the lease with a conditional write on its attempt and makes the message visible again, so attempt 2 starts at once on another slot.',
    },
    {
      scenario: 'The API dies after sending the run message and before storing the submission.',
      impact:
        'The contestant gets no 202. The gate already moved, so a browser retry with the same key within 10 seconds gets 429 and tries again after Retry-After; then the API finds nothing stored, sends again and stores the submission, and the first message becomes a duplicate.',
      detection: 'OrphanMessages from the runners; nothing user-facing.',
      recovery:
        'A runner that finds no row puts the message back for 5 seconds at a time, about 13 receives of the 30 allowed, and 60 seconds after acceptance puts an expired mark on the id and deletes the message. A stalled API whose write arrives later fails on that mark and answers 409. Its code item, written just before, stays behind without a row: at most 64 KB that nothing reads, accepted as garbage because these are rare.',
    },
    {
      scenario: 'A submission kills the runner agent or its host every time it runs.',
      impact:
        'Up to three hosts or agents restart, one per attempt; other runs on them are retried.',
      detection: 'System errors, and a host crash count by submission in the runner logs.',
      recovery:
        'After the third lost attempt the next runner writes a system error and deletes the message. The submission id in the logs leads to the bug.',
    },
    {
      scenario: 'S3 or DynamoDB is unreachable from the runners for a few minutes.',
      impact:
        'Runs for problems whose bundles are cached keep going until their claim or verdict write fails; new runs wait. Verdicts are late, not wrong.',
      detection:
        'Judging late and Run queue backlog from SQS; Tables throttled if it is throttling.',
      recovery:
        'A failed fetch or claim puts the message back for 60 seconds without using an attempt. After about 30 minutes of this a message goes to the dead-letter queue and the submission ends as a system error.',
    },
    {
      scenario: 'Turnout beats the registrations, or bare-metal capacity is short at the start.',
      impact:
        'The queue grows and verdicts are late; nothing is dropped. Status polls grow with the backlog, but only by one per waiting submission every 10 seconds, because polls back off after the fifth.',
      detection:
        'Runner capacity short before the start; Run queue backlog and Judging late after it.',
      recovery:
        'Target tracking adds hosts above 70% busy. If the Region has no metal capacity, the contest starts late or with fewer hosts, a call the organizers make with the alarm 30 minutes ahead.',
    },
    {
      scenario:
        'A broken language image, such as a compiler that rejects valid code, reaches the hosts.',
      impact:
        'Valid submissions in that language get compile errors, which are wrong verdicts, not system errors.',
      detection:
        'The image pipeline judges every problem’s reference solutions before release, which catches most; a jump in compile errors for one language in the runner metrics catches the rest.',
      recovery:
        'Roll the language back to its previous digest. A rejudge is keyed by bundle version, so each affected problem’s bundle is published again unchanged as a new version and the problem is rejudged, every language included. Compile errors cost no penalty, so standings recover with the rejudge.',
    },
    {
      scenario: 'A setter publishes a wrong expected output.',
      impact: 'Correct solutions get wrong answer until the fix.',
      detection: 'Contestant reports and the setter’s review; there is no automatic signal.',
      recovery:
        'Upload a new bundle version and rejudge the problem. Standings follow verdict by verdict through the stream.',
    },
    {
      scenario: 'The board writer fails every batch, after a bad deploy.',
      impact:
        'The board stops moving while verdicts and standings keep committing. Records wait in the stream.',
      detection:
        'Board behind, from runners’ StandingChanges against BoardOnTime and from IteratorAge.',
      recovery:
        'Roll back; the writer drains the stream in order. If records expired after 24 hours, run the rebuild, which applies every standing of the contest with the same version check.',
    },
    {
      scenario: 'The MemoryDB primary fails.',
      impact: 'Board reads and writes fail for the seconds until a replica takes over.',
      detection: 'Board writer Errors and IteratorAge; API 5xx on rank routes.',
      recovery:
        'A replica is promoted with every acknowledged write, because writes are logged across zones first. The writer’s retried batches apply in order.',
    },
    {
      scenario:
        'A VMM process is killed by its seccomp filter, or the host shows other signs of a breach.',
      impact: 'Possibly a guest that got past its kernel. Nothing else is known yet.',
      detection: 'Sandbox breach, which pages at once.',
      recovery:
        'The host is detached from its group and kept for investigation, its bundle cache is treated as exposed, and Auto Scaling launches a replacement. Its runs are retried elsewhere after their leases.',
    },
    {
      scenario: 'An Availability Zone is lost at the contest peak.',
      impact:
        '25 of 75 hosts and 30 of 90 API tasks go. About 1,400 runs are retried after their leases; 50 hosts hold 4,400 slots for the 4,200 the peak needs, 95% busy, and the queue absorbs bursts above it.',
      detection:
        'GroupInServiceInstances, HealthyHostCount on the API target group, Run queue backlog.',
      recovery:
        'Auto Scaling and ECS launch replacements in the other zones, hosts only if bare-metal capacity is free. DynamoDB, SQS, Lambda and MemoryDB keep going.',
    },
  ],
  capacity: {
    assumptions: [
      'Contests of up to 100,000 contestants over 2 hours, about 10 submissions each; about 1,000 a second in the first minutes and peak minutes of 2,000 a second in the last 10, which average about 700 a second, about 420,000 submissions.',
      'Practice: about 2 million submissions a day, 100 a second at peak.',
      'Planning figures, to confirm with a load test: 2 seconds of slot time per run on average, compiling, tests, taking and destroying the VM; 400 requests a second per API task of 1 vCPU.',
      'Code averages 4 KB and is at most 64 KB; a submission row is about 600 bytes and a standing about 2 KB, for 10 submissions. The few contestants who submit at the gate’s limit, 720 times in 2 hours, reach about 50 KB, and each of their verdicts then costs about 100 write units.',
      'Clients poll about 4 times per submission while verdicts take about 4 seconds, every second for the first 5 polls and every 10 seconds after that, and read their own rank every 10 seconds during a contest.',
      'A runner host is a c7i.metal-48xl: 192 vCPUs on 96 physical cores and 384 GiB. 88 cores hold one slot each; 8 run the host agent and the VMMs’ own threads.',
    ],
    estimates: [
      {
        label: 'Submissions per contest',
        value: '1 million, 140 a second on average',
        math: '100,000 × 10 = 1M; ÷ 7,200 s ≈ 140/s. Peaks of 1,000/s at the start and 2,000/s in the busiest minutes of the last 10, which average about 700/s (420,000), leaving about 580,000 for the other 110 minutes.',
      },
      {
        label: 'Busy slots at the peak',
        value: '4,200',
        math: '(2,000 contest + 100 practice) × 2 s = 4,200.',
      },
      {
        label: 'Runner fleet for a contest',
        value: '75 hosts, 6,600 slots, 64% at the peak; 50 hosts after a zone, 95%',
        math: '25 per zone × 3 = 75; × 88 = 6,600; 4,200 ÷ 6,600 ≈ 64%. One zone lost: 50 × 88 = 4,400; 4,200 ÷ 4,400 ≈ 95%. 51 hosts would run at 94% with no zone margin.',
      },
      {
        label: 'Start burst',
        value: '33% of slots with the contest fleet; 5 minutes of waiting on the floor',
        math: '(1,000 + 100) × 2 s = 2,200 of 6,600 ≈ 33%. On the floor of 6 hosts: 528 slots ÷ 2 s = 264 runs/s; with practice assumed idle at the start, 1,000 − 264 ≈ 736/s more queued, 88,000 after 2 minutes, which takes 88,000 ÷ 264 ≈ 330 s to drain.',
      },
      {
        label: 'Off-contest floor',
        value: '6 hosts, 528 slots, 38% at the practice peak',
        math: '100/s × 2 s = 200 busy of 528 ≈ 38%; after a zone, 4 hosts and 352 slots, 57%.',
      },
      {
        label: 'Practice share during a contest',
        value: '600 slots, up to 300 runs a second',
        math: '8 practice-first slots × 75 hosts = 600; ÷ 2 s = 300/s against a peak of 100/s. After a zone, 400 slots and 200/s.',
      },
      {
        label: 'Host memory',
        value: 'about 220 GB of 412 GB (384 GiB)',
        math: '88 running VMs × 1.25 GB (1 GB limit + 256 MB for the guest) = 110 GB, and 88 waiting VMs budgeted the same, 110 GB more.',
      },
      {
        label: 'VMs restored',
        value: 'about 2,100 a second fleet-wide, 28 per host',
        math: '2,100 runs/s, each using one VM and restoring its replacement; ÷ 75 hosts = 28 a second per host. A host at full load would restore 88 ÷ 2 s = 44 a second.',
      },
      {
        label: 'API requests at the peak',
        value: 'about 20,000 a second; 90 tasks at 56%, 60 after a zone at 83%',
        math: '2,000 submits + 8,000 polls (2,000 × 4) + 10,000 own-rank reads (100,000 ÷ 10 s) ≈ 20,000. 20,000 ÷ 90 ≈ 222 per task of 400 → 56%; ÷ 60 ≈ 333 → 83%. Off-contest 6 tasks. With a backlog, polls are 5 per new submission plus one per waiting submission every 10 s: the 88,000 waiting of the fixed-fleet stage add about 8,800/s, and 1,000 submits + 5,000 + 8,800 + 10,000 ≈ 24,800, 69% of 90 tasks.',
      },
      {
        label: 'Submissions table writes',
        value: 'about 16,700 a second, warmed to 25,000',
        math: 'Per contest submission: code 4 as a planning figure (a write unit per KB, rounded up per item, so the 64 KB maximum costs 64) + row 1 + claim 1 + verdict in a transaction 2 = 8; × 2,000 = 16,000. Practice 100 × 7 (single-write verdict) = 700. 16,700 of 25,000 ≈ 67%, under the default 40,000 per table.',
      },
      {
        label: 'Other writes',
        value: 'standings 8,000, byProblem 2,100, gates 2,100 plus refusals a second',
        math: 'Standings: 2 KB × 2 (transaction) = 4 per verdict × 2,000 = 8,000, warmed to 12,000 (67%). byProblem: 1 write when a row is put, keys only, 2,100/s; the busiest problem at about half of the peak rate, over 4 shards, ≈ 250/s per shard. Gates: 1 per submission, 2,100/s, plus refused attempts, since a failed conditional write still costs a write unit: about 10,000 refusals a second, one per contestant every 10 s, is 12,100 in all, so the table is warmed to 18,000 (67%), with the firewall’s rate rule per address beyond that.',
      },
      {
        label: 'Reads',
        value: 'about 7,000 read units a second',
        math: 'Polls 8,000 × 0.5 (eventually consistent, under 4 KB) = 4,000; idempotency checks 2,100 × 0.5 ≈ 1,050; standing reads 2,000 × 1 (strongly consistent, 2 KB) = 2,000.',
      },
      {
        label: 'Board',
        value: 'about 12,000 calls a second, under a quarter of one engine thread',
        math: '2,000 versioned updates + 10,000 own-rank reads, each one script that runs ZSCORE and ZCOUNT, + a few top pages; against a planning figure of 50,000 short script calls a second ≈ 24%. Two sets of 100,000 members plus versions ≈ 25 MB.',
      },
      {
        label: 'Attempt bound',
        value: 'about 6 minutes of lost attempts; about 30 minutes of failures before a claim',
        math: '3 attempts × 120 s lease = 360 s, plus queue waits. 30 receives × 60 s backoff ≈ 30 min before the dead-letter queue.',
      },
      {
        label: 'Rejudge of a busy problem',
        value: '300,000 submissions in about 5 minutes after the contest; paused at the live peak',
        math: '300,000 is about 30% of a contest’s submissions on its busiest problem. 300,000 ÷ 1,000/s = 300 s; 1,000/s × 2 s = 2,000 slots busy, which the contest fleet has idle while it is held for the hour after the end. Later, on the floor of 6 hosts, about 330 idle slots judge about 165 a second and the same rejudge takes about 30 minutes. During a live contest, 200/s takes 25 minutes and 400 slots, which is why it pauses in the last 10 minutes and after a zone loss: 4,200 + 400 would pass the 4,400 slots left.',
      },
      {
        label: 'Storage',
        value: 'about 3.9 TB a year, most of it code',
        math: '2M practice + 2 contests a week (2M ÷ 7 ≈ 0.3M) ≈ 2.3M a day ≈ 840M a year; × 4 KB of code ≈ 3.4 TB, × 600 B of rows ≈ 0.5 TB.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'API 0.1%; judging start 1% late; system errors 0.05%; board 1% late',
        math: '40,320 minutes in 28 days: 0.1% is about 40 minutes of total API outage. 0.5% over any 6 hours is half the 1% budgets.',
      },
    ],
    implications: [
      'Runs are the load: 4,200 busy cores at the peak against 20,000 cheap API requests a second. A choice that saves slot time is worth more than one that saves a server, which is why the design accepts a dedicated core per run only for fair timing and does not share cores.',
      'The fleet follows the calendar. Bare metal boots in minutes and capacity can be short, so contests are scaled 45 minutes ahead and an alarm checks the hosts are in service 30 minutes before the start.',
      'The fleet holds 75 hosts where 51 would carry the peak, so a zone can go at the worst moment. Hosts are not replaced during a contest window: hosts in service carry scale-in protection from the scheduled action to the end of the window, which the maximum instance lifetime honours. Between contests the maximum instance lifetime replaces hosts older than 2 days, and an instance refresh is used only to roll out a new host image. Either way a launch hook holds each new host out until its VMs and bundles are ready, and a termination hook drains its runs, at most 110 seconds.',
      'The API runs 90 tasks where 50 would do, so a zone can go; deploys start new tasks before stopping old ones, minimum healthy 100% and maximum 200%.',
      'Code is half of the submissions table’s writes. It stays there for now; at 10x it moves to S3.',
      'Rank reads dominate the board, and one shard holds a whole contest, so the board needs no sharding at this size.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Edge',
        service:
          'Amazon CloudFront with AWS WAF and Origin Shield in the API’s Region, additional metrics turned on',
        why: 'Statements are cached for the 60 seconds the API sets and leaderboard pages for 2 seconds; Origin Shield merges simultaneous misses so the API sees few requests per object. WAF holds the rate rules per address.',
        watch:
          'Requests, 5xxErrorRate, TotalErrorRate; CacheHitRate and OriginLatency with additional metrics. WAF BlockedRequests per rule.',
      },
      {
        part: 'Submit API',
        service:
          'An Application Load Balancer that serves only this API, in front of Amazon ECS on AWS Fargate: 6 tasks of 1 vCPU off-contest, 90 during contests through a scheduled action, minimum healthy 100%, maximum 200%',
        why: 'Stateless tasks that check gates, send run messages, store submissions, answer polls and read ranks. Their own load balancer keeps their error ratio apart from anything else.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization. Custom: Accepted.',
      },
      {
        part: 'Judge tables',
        service:
          'Amazon DynamoDB, on-demand: submissions (rows and code items; a byProblem global secondary index on contest or practice, problem and shard by acceptance time, keys only; warmed to 25,000 writes a second), standings (a stream with new images, warmed to 12,000), gates (time to live on nextAllowedAt, warmed to 18,000 writes a second because refused conditional writes are charged too), contests and problems',
        why: 'Conditional writes are the gate, the claim, the expired mark and the verdict; one transaction commits a verdict with its standing; the standings stream carries every change to the board in order per contestant, so nothing has to publish it.',
        watch:
          'ThrottledRequests, ReadThrottleEvents, WriteThrottleEvents, WriteKeyRangeThroughputThrottleEvents, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict and SuccessfulRequestLatency.',
      },
      {
        part: 'Run queues',
        service:
          'Amazon SQS standard queues for contest, practice and rejudge work: messages sent with a 1-second delay, 120-second visibility, 14 days of retention, redrive after 30 receives to one dead-letter queue kept 14 days',
        why: 'The message carries the code and is the retry timer: it is deleted only after a final state, so a lost run comes back on its own. Separate queues let slots pick contest, practice or rejudge work in their own order.',
        watch:
          'ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible, ApproximateNumberOfMessagesNotVisible and NumberOfMessagesSent; ApproximateNumberOfMessagesVisible on the dead-letter queue.',
      },
      {
        part: 'Runners',
        service:
          'Amazon EC2 Auto Scaling group of c7i.metal-48xl across three zones, floor 6, scheduled actions per contest and target tracking at 70% SlotsBusyPct; launch and termination lifecycle hooks; maximum instance lifetime 2 days with an instance maintenance policy that launches before it terminates, and scale-in protection on hosts during contest windows; group metrics enabled; private subnets with no internet route and VPC endpoints for S3, SQS, DynamoDB, CloudWatch, CloudWatch Logs, Auto Scaling and the GuardDuty agent',
        why: 'Bare metal runs Firecracker under KVM with no nested hypervisor, one microVM per run, pinned to a physical core. The launch hook holds a host out until its VMs are restored and its contest bundles are on disk; the termination hook lets it finish its runs.',
        watch:
          'GroupDesiredCapacity, GroupInServiceInstances and GroupPendingInstances; EC2 StatusCheckFailed. Custom: SlotsBusyPct, Started, StartedOnTime, SystemErrors, StandingChanges, RunDeadlineKills, OutputLimitKills, OrphanMessages, RejudgeFailures and VmmSeccompKills.',
      },
      {
        part: 'Sandboxes',
        service:
          'Firecracker microVMs started by the jailer, one per run: 1 vCPU and 1.25 GB (the largest memory limit, 1 GB, plus 256 MB for the guest), restored from a snapshot per language image digest, the problem’s own memory limit enforced by a cgroup inside the guest, no network interface, a read-only root',
        why: 'A separate guest kernel behind a small VMM, under 125 ms to boot and under 5 MiB of VMM overhead by the project’s own specification; the jailer adds a chroot, namespaces, a cgroup and an unprivileged user per VMM, and Firecracker itself installs seccomp filters on its threads.',
        watch: 'Custom, from the host agent: VMs restored, restore failures, VmmSeccompKills.',
      },
      {
        part: 'Test bundles',
        service:
          'Amazon S3 bucket with SSE-KMS and an S3 Bucket Key, Block Public Access, a bucket policy that allows reads only to the runner role through the VPC endpoint (aws:SourceVpce), objects keyed by problem and version',
        why: 'A version is never overwritten, so a fix never mixes with an old bundle in one run. The Bucket Key keeps KMS requests low when 75 hosts fetch the same bundles before a start.',
        watch:
          'S3 request metrics (GetRequests, 4xxErrors, 5xxErrors) once enabled; CloudTrail data events for reads.',
      },
      {
        part: 'Dead-letter handler',
        service: 'AWS Lambda with an SQS event source mapping on the dead-letter queue',
        why: 'Writes a system error for each message that gave up, with the same condition on gen, so every accepted submission ends in a final state.',
        watch: 'Invocations and Errors.',
      },
      {
        part: 'Board writer',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the standings table: batch size 100, starting at TRIM_HORIZON, retries until records expire',
        why: 'Applies standing changes in order per contestant with a script that writes only a newer version. A failing batch holds its shard, so nothing is skipped quietly.',
        watch: 'IteratorAge, Errors, Duration and Throttles. Custom: BoardOnTime.',
      },
      {
        part: 'Leaderboard',
        service: 'Amazon MemoryDB, one shard of three db.r7g.large nodes, one per zone',
        why: 'Sorted sets give ranks and pages in logarithmic time. Writes are logged across zones before the acknowledgment, so a failover keeps every applied update.',
        watch:
          'CPUUtilization (2 vCPU nodes), DatabaseMemoryUsagePercentage, CurrConnections, ErrorCount and IsPrimary.',
      },
      {
        part: 'Rejudge driver',
        service: 'An Amazon ECS task on AWS Fargate, started per rejudge',
        why: 'Pages the byProblem index and paces the resets; a task that dies is started again and skips what is done.',
        watch: 'ECS task state; custom RejudgeProgress.',
      },
      {
        part: 'Security',
        service:
          'IAM roles per part, AWS KMS, AWS CloudTrail, Amazon GuardDuty findings on runner hosts',
        why: 'Only the runner role reads bundles, only the API writes submissions on users’ behalf, and only the setters’ role uploads bundles. A GuardDuty finding on a runner host is treated like a seccomp kill.',
        watch:
          'GuardDuty findings through EventBridge; CloudTrail events for KMS decrypts and role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Judging is measured by the API and the runners, backed by the queues’ own metrics; board lag by the runners and the writer, backed by IteratorAge, so a dead component is seen by something that is not itself.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'An SQS message is at most 1 MiB; a run message is under 70 KB with 64 KB of code. A message can be delayed by at most 15 minutes; the submit path uses 1 second. Visibility lasts at most 12 hours and retention at most 14 days. A message received three or more times without being deleted moves to the back of the queue and is left out of ApproximateAgeOfOldestMessage, so the backlog alarm goes blind to retrying runs; Judging late and System errors cover them.',
      'SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again. The run queues are polled all the time, and the dead-letter queue is long-polled by its handler’s event source mapping, so all of them keep reporting.',
      'Each receive of an SQS message has its own receipt handle, and a delete with an old one can succeed without deleting the message, which is why a runner deletes only after its own write succeeds and with its own handle.',
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second; a transactional write costs double and TransactWriteItems takes up to 100 items. An item is at most 400 KB; the gate keeps a standing far below that.',
      'The default on-demand quota is 40,000 read and 40,000 write request units a second per table and per global secondary index, adjustable. A new on-demand table starts at 4,000 writes and 12,000 reads a second; warm throughput can be raised ahead for tables and indexes, and cannot be lowered after.',
      'A throttled global secondary index throttles writes to its base table. The byProblem index is keys only and keyed on attributes that never change, so it is written once per submission.',
      'DynamoDB Streams keeps records 24 hours, in order per item, and no more than two processes should read a shard at once; the board writer is the only reader. A Streams event source mapping retries a failed batch until its records expire by default.',
      'Alarms on AWS/DynamoDB metrics ignore missing data by default, and throttle metrics have points only in minutes with a throttle, so those alarms read FILL(metric, 0) through metric math.',
      'Firecracker needs KVM. EC2 also offers nested virtualization on some virtual instance families, but runners use .metal instances so that no second hypervisor sits under the guest and each slot owns a physical core, which fair timing needs. Its specification gives under 125 ms from start to the guest’s init and under 5 MiB of VMM memory for a 1 vCPU, 128 MiB guest. A restored snapshot maps its memory file and loads pages on demand, so the 1.25 GB budgeted per waiting VM is an upper bound. Its vsock device connects guest sockets to a Unix socket on the host.',
      'Hosts with no internet route reach Auto Scaling, CloudWatch Logs and the other services through interface or gateway VPC endpoints. Auto Scaling group metrics must be enabled and are reported every minute. A lifecycle hook waits one hour by default; a termination hook that times out lets the instance terminate. A maximum instance lifetime is at least one day, and it does not terminate an instance with scale-in protection.',
      'MemoryDB nodes with 2 vCPUs or fewer are watched with CPUUtilization rather than EngineCPUUtilization, because background processes share the host.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen. That is why the error ratio adds HTTPCode_ELB_5XX_Count to its denominator. A 502 or 504 the load balancer returns after choosing a target is in both RequestCount and HTTPCode_ELB_5XX_Count, so the ratio can understate errors by up to half; the alarm thresholds sit far enough below the objective that it still pages.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so delays caused by missing data are written here as a few minutes, not an exact count.',
    ],
  },
  slos: [
    {
      objective: 'Submit and status API',
      target: '99.9% answered within 500 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count) for errors, each count read as zero when absent, and TargetResponseTime for latency. With each count filled with zero, the ratio is missing only when RequestCount and HTTPCode_ELB_5XX_Count are both absent, and a missing minute counts as failed; with every task down the load balancer’s own 503s make it 100%. 429s from the gate are answers, not errors.',
    },
    {
      objective: 'Judging starts',
      target:
        '99% of accepted submissions start their first run within 5 seconds of acceptance, over 28 days',
      measure:
        'Accepted is published by the API for every 202, zeros included, and StartedOnTime by the runners for each first claim that succeeds within 5 seconds of acceptedAt; late is Accepted − StartedOnTime. A submission that never starts, or starts late after a backlog or a lost run, is late. The 1-second send delay is spent inside the 5 seconds. Counted per window, a run that starts in the window after its acceptance balances out in steady traffic. Rejudges are not in it.',
    },
    {
      objective: 'Submissions judged',
      target: '99.95% of accepted submissions end with a verdict, not a system error, over 28 days',
      measure:
        'SystemErrors, from the runners and the dead-letter handler for gen-0 submissions only, over Accepted; failed rejudges are counted in RejudgeFailures instead. A submission still waiting is not yet counted, and is bounded by the attempt cap and the dead-letter queue.',
    },
    {
      objective: 'Leaderboard fresh',
      target:
        '99% of standing changes on the board within 10 seconds of their commit, over 28 days',
      measure:
        'StandingChanges, published by the runners for each committed standing transaction, and BoardOnTime, by the board writer for each change applied within 10 seconds of the commit time in the standing; late is StandingChanges − BoardOnTime, so a dead writer counts every change as late.',
    },
  ],
  alarms: [
    {
      name: 'API errors',
      metric:
        'On the API load balancer, over 5-minute windows: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 400 ms in one window; or HealthyHostCount Minimum below 1 for 2 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Requests fail or are slow: tasks down, or DynamoDB or the board slow. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% the objective allows, and 400 ms is tighter than 500. The quietest hours still bring about 9,000 requests in 5 minutes, so one 5xx is about 0.011% and cannot page alone. It returns to OK once the windows it reads are back under every threshold.',
    },
    {
      name: 'Judging late',
      metric:
        'Custom: (Accepted − FILL(StartedOnTime, 0)) / Accepted above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Submissions wait to start: too few slots, a backlog, runners failing their claims. Dead runners publish nothing, and the fill turns that into 100% late; a dead API stops Accepted, which API errors catches. The slow clause keeps every 6-hour period at or under 0.5%, half the 1% budget. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Run queue backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage above 150 s on the contest queue or above 180 s on the practice queue, one alarm each, for 3 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Messages wait unreceived: slots are full or runners are not receiving. The age also covers a message being run, up to its 110-second deadline after a 1-second delay, so the thresholds sit above that and a normal contest does not page; waits shorter than that are left to Judging late. The queue publishes it, so it works with every runner dead. SQS reports the age only while the queue holds a message, so an empty queue is silence. It returns to OK a few minutes after the age falls under its threshold.',
    },
    {
      name: 'System errors',
      metric:
        'Custom: FILL(SystemErrors, 0) / Accepted above 1% in 2 of the last 3 5-minute windows, or above 0.025% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Runs are failing their attempts or giving up before a claim: hosts dying, a poison submission, a dependency down for a long time. SystemErrors counts gen-0 submissions only, the same count as the objective; failed rejudges go to RejudgeFailures. The slow clause holds every 6-hour period at half the 0.05% budget. It returns to OK once the windows it reads are under both thresholds.',
    },
    {
      name: 'Dead letters waiting',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the dead-letter queue for 15 consecutive 1-minute periods, missing data counts as not breaching; or Lambda Errors of the handler above 0 in 3 of 5 1-minute periods',
      meaning:
        'The handler is not draining the queue, so some submissions have no final state. A ticket: the handler normally empties the queue within a minute, and its event source mapping keeps polling the queue, so its metrics keep flowing. It returns to OK once the queue is empty and the handler has run a few minutes without errors.',
    },
    {
      name: 'Board behind',
      metric:
        'Custom: (StandingChanges − FILL(BoardOnTime, 0)) / StandingChanges above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; or Lambda IteratorAge Maximum of the board writer above 60 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'The board lags the standings: the writer fails batches, MemoryDB is down, or the stream is behind. Between contests nothing changes and nothing is published, so silence is normal; a dead writer during a contest still leaves StandingChanges from the runners, and the fill makes it 100% late. It returns to OK once all clauses are under their thresholds.',
    },
    {
      name: 'Sandbox breach',
      metric:
        'Custom VmmSeccompKills above 0 in any 1-minute period, missing data counts as not breaching; or any GuardDuty finding on a runner host, through an EventBridge rule',
      meaning:
        'A guest may have got past its own kernel. Pages at once; the host is detached and kept for investigation. The metric alarm returns to OK a few minutes after the count is back to 0, by which time the host is out of service.',
    },
    {
      name: 'Runner capacity short',
      metric:
        'GroupDesiredCapacity − GroupInServiceInstances above 0 for 15 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Hosts the schedule or the scaling policy asked for are not in service, usually because bare-metal capacity is short. After the scheduled action 45 minutes before a start, missing hosts page about 30 minutes before it, a few minutes either way. Group metrics come from Auto Scaling, not from the hosts, so silence means collection stopped. It returns to OK a few minutes after the group is complete.',
    },
    {
      name: 'Tables throttled',
      metric:
        'DynamoDB ReadThrottleEvents and WriteThrottleEvents on the submissions, standings and gates tables and the byProblem index, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'A table or index is above its warmed level or a partition is hot. Throttled claims and verdicts put runs back, so this shows up as late judging. It returns to OK when a few minutes pass without throttles.',
    },
  ],
  evolution: {
    mvp: 'One queue, a fixed fleet of bare-metal hosts, Firecracker VMs with no network device and hard limits, the message sent before the row, the claim with an attempt number, and the verdict transaction with the standing; the board recomputed every few seconds from the standings table. Present from day one because they are hard to add once data exists: the submission id derived from the idempotency key, gen and attempt on every submission, and standings keyed by submission id. Left out at first: scheduled scaling (scaled by hand before each contest), the freeze, the second run near a limit, the rejudge driver (a script), separate checker VMs, and the streamed board.',
    atScale: [
      'At 10x contestants, 1 million in one contest: about 42,000 busy slots and 750 hosts, which one Region may not have in bare metal at once. Contests move to agreed capacity reservations, and the biggest ones are split across Regions by contestant.',
      'At 10x, the submissions table would take about 167,000 writes a second, half of them code: code moves to S3 keyed by submission id, and table quotas are raised.',
      'At 10x, 100,000 own-rank reads a second: ranks are served from MemoryDB replicas or cached per contestant for a few seconds, and a contest can get its own shard.',
      'At 100x, judging runs in several Regions, each with its own queues and fleet, and standings are merged per contest.',
    ],
    firstBottleneck:
      'Bare-metal capacity in the Region at the start of a large contest. No software change raises it: it takes reservations or smaller contests. Inside the design, the first to hurt is the submissions table’s write rate, driven by code items.',
    avoided: [
      'A sweeper that scans for stuck submissions. The message sent before the row is the retry timer, and the dead-letter handler gives the rest a final state.',
      'Server-sent events or WebSockets for verdicts. Polling about 4 times per submission is 8,000 cheap reads a second, with no long-lived connections to drain on a deploy, and polls that slow to every 10 seconds after the fifth keep a backlog from multiplying them.',
      'A queue per language. Every host runs every language; queues by class are what the fairness rules need.',
      'A shared cache of compiled binaries. Compiling is about half of a run, and the cache would share state built inside untrusted VMs.',
      'FIFO queues per contestant. The gate already limits each contestant, and standard queues have no throughput ceiling to plan around.',
      'Containers or a user-space kernel instead of microVMs. Cheaper per run, and one kernel bug away from every other submission on the host.',
      'An outbox and a relay for the board. The standings stream makes the commit the only step.',
    ],
  },
};
