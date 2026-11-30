import type { Design } from '../types';

export const webCrawler: Design = {
  slug: 'web-crawler',
  title: 'Web crawler',
  summary:
    'Fetch about 4,000 pages a second from 50 million hosts: lease a whole host to one fetcher with a conditional write so politeness holds across the fleet and across crashes, cache robots.txt for a day, store each raw page before parsing, drop exact duplicates by content hash, admit new links through a Bloom filter backed by a conditional put, bound traps per host, and recrawl each page at a rate that follows how often it changes.',
  difficulty: 'Hard',
  minutes: 18,
  requirements: {
    functional: [
      'Start from seed URLs that operators add and crawl outward by following links.',
      'Fetch each page, store its raw content and metadata, and extract the links it contains.',
      'Obey robots.txt and a politeness budget per host and per IP address, and back off a host that slows down or fails.',
      'Skip URLs that are already known, and do not store or parse a page whose content is an exact copy of one already stored.',
      'Recrawl stored pages at a rate that follows how often each one changes.',
      'Operators look up a URL or a host, change a host’s URL cap, and pause a host.',
    ],
    nonFunctional: [
      'Scale: 50 million hosts, 4 billion stored pages and about 6 billion URL records. 4,000 page fetches a second, about 10.4 billion every 30 days, plus about 580 robots.txt requests a second: about 4,580 requests a second to the web.',
      'Recrawl: 10 million pages every 6 hours, 280 million weekly and 3.71 billion every 30 days, about 2,360 fetches a second. New URLs get the rest, about 1,640 a second today; that share shrinks by about 52 a second for each day of crawling unless the fleet grows. The frontier always holds more new URLs than that, and priority decides which go first.',
      'Politeness: one request in flight per host. After each request finishes, wait the largest of 1 second, the robots.txt Crawl-delay (up to 60 s) and 5 times the last response time (up to 60 s). At most 5 requests a second per IP address, except addresses on a list of large shared networks. A page is requested only if robots.txt rules no older than 24 hours allow it.',
      'Fault tolerance: a dead fetcher’s hosts return to the frontier within about 2 minutes. Each queued URL is fetched at least once until it succeeds or is given up after 3 counted attempts, made harmless by the URL key (URLs of a host that answers nothing wait under its weekly probe), and no URL is fetched twice within its recrawl interval except on retries.',
      'Freshness: 99% of recrawls of 6-hour pages tried within 1 hour of their due time, over 28 days.',
      'Claiming: 99.5% of minutes with no host with recrawl work waiting more than 2 minutes past its ready time, over 28 days.',
      'Links: 99% of stored pages parsed and their new links admitted within 15 minutes, over 28 days.',
      'Losing one of three Availability Zones keeps recrawls on schedule; new URLs slow down until replacement tasks start.',
    ],
    outOfScope: [
      'Indexing, ranking and search over the content.',
      'Rendering pages that need a browser to run scripts.',
      'Parsing formats other than HTML and plain text: other types are recorded and skipped.',
      'Pruning old versions of stored pages: every changed version is kept, and retention is a separate offline job.',
      'Getting around blocks: a host that refuses is backed off, never retried through other addresses.',
      'Several independent crawls or tenants, and more than one Region.',
    ],
  },
  entities: [
    {
      name: 'Host record',
      description:
        'Key: the host name. readyClass (R or N plus a shard number) and readyAt, the keys of the ready index, present only while the host has queued URLs; nextAllowedAt; leaseEpoch, leaseOwner and leaseUntil; delayMs; queuedR and queuedN (queued URLs by class); admitted and urlCap; backoffLevel, lastSuccessAt and firstFailAt (the first failure since the last success, removed by a success); the last IP address and its expiry; recentFetched and recentDup; pausedUntil.',
    },
    {
      name: 'Robots record',
      description:
        'Key: host, scheme and port, the unit robots.txt applies to. The rules of the group that applies to our user agent, Crawl-delay, the answer status, fetchedAt and the ETag for a conditional request.',
    },
    {
      name: 'URL record',
      description:
        'Key: host plus urlHash, the first 16 bytes of the SHA-256 of the normalized URL. url, state (queued, done, duplicate, disallowed, failed or gone; disallowed, gone after a 404 or 410, and failed URLs get a dueAt 30 days ahead), queueKey (band, eligibleAt and urlHash, only while queued), depth, attempts, lastFailAt, dueShard (a hash of urlHash modulo 64, for the due index), requeuedDueAt (the due time of the requeue, removed by the next commit), interval, dueAt (only while it waits for a recrawl), lastFetchAt, status, ETag and Last-Modified, contentHash, simhash, the stored object’s key and duplicateOf.',
    },
    {
      name: 'Address record',
      description: 'Key: the IP address. nextSlotAt, the earliest time of its next request.',
    },
    {
      name: 'Content record',
      description:
        'Key: the SHA-256 of a page body. The host and urlHash of the first URL seen with it, the key of its stored object, and when.',
    },
    {
      name: 'Raw page',
      description:
        'An object in S3 under urlHash and the lease epoch of the fetch, holding the compressed body and the full response headers inside it. Only status, content type, ETag and Last-Modified go in its user metadata, far under the 2 KB that S3 allows for user metadata.',
    },
    {
      name: 'Parse job',
      description:
        'A queue message naming host, urlHash, url, the object key, depth and band, or a links-only job that carries one redirect target.',
    },
  ],
  api: [
    {
      method: 'POST',
      path: '/seeds',
      description:
        'Body: urls. Each URL is normalized and written with a condition that it does not exist yet, so a retry or a URL that is already known changes nothing and its answer says so. Seeds start in band 0, with the recrawl class.',
    },
    {
      method: 'GET',
      path: '/urls?url=…',
      description: 'State of one URL: last fetch, status, next due time, the stored object.',
    },
    {
      method: 'GET',
      path: '/hosts/{host}',
      description:
        'Politeness state of one host: delay, backoff level, robots rules and age, queued counts, admitted and cap.',
    },
    {
      method: 'PATCH',
      path: '/hosts/{host}',
      description:
        'Body: urlCap or pausedUntil, written with a condition on the value read, so two operators cannot overwrite each other. A pause takes effect at the next claim; a session already running ends within its 10 requests.',
    },
    {
      method: 'internal',
      path: 'claim(host) / commit(url, epoch) / release(host, epoch)',
      description:
        'Fetchers lease a whole host with one conditional write, fence every later write with the lease epoch, and release the host with its next allowed time.',
    },
  ],
  dataFlow: [
    'Seeds and new links become URL records under their host, and the host joins a ready index while it has queued URLs.',
    'A fetcher claims a ready host with a conditional write that moves its ready time to the end of a lease, reads its robots rules, and fetches up to 10 of its URLs one at a time with the host’s delay between them.',
    'Each changed page is checked against the content table, stored in S3, and named in a job on the parse queue, and only then is the URL committed under the lease epoch.',
    'Parsers extract and normalize links, check them against a Bloom filter, and admit the unseen ones with a conditional put that also counts them on the host.',
    'Each fetched URL gets a next due time from how often it changes, and a sweeper puts it back in its host’s queue when that time comes.',
  ],
  highLevel: {
    label: 'Lease a host, fetch politely, store, parse and admit new links',
    intro:
      'Follow URLs from the seeds through a host lease, a polite fetch, storage and parsing, until their new links are queued under their own hosts and the pages come back for a recrawl. The design grows a piece at a time: a first version that hammers a site, a lease per host, a robots.txt request before every page, caches for robots and DNS, limits and backoff, storing before committing, duplicate content, link admission, recrawl and a lost zone. From the second stage on, the numbers above the diagram are requests a second to the web, the p95 of a fetch and the share of page fetches that fail. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Fetching from the web', bottom: 'Frontier and links' },
    nodes: [
      {
        id: 'sweeper',
        title: 'Recrawl sweeper',
        detail: 'Due URLs back in',
        column: 0,
        row: 'middle',
        appearsAt: 9,
      },
      { id: 'seeds', title: 'Seeds API', detail: 'Seeds, host settings', column: 0, row: 'bottom' },
      {
        id: 'dns',
        title: 'DNS cache',
        detail: 'Resolver, host record',
        column: 1,
        row: 'top',
        appearsAt: 4,
      },
      {
        id: 'frontier',
        title: 'Frontier table',
        detail: 'URLs, hosts, queues',
        column: 1,
        row: 'bottom',
      },
      {
        id: 'content',
        title: 'Content hashes',
        detail: 'Exact copies',
        column: 2,
        row: 'top',
        appearsAt: 7,
      },
      {
        id: 'fetchers',
        title: 'Fetchers',
        detail: 'Lease host, fetch',
        column: 2,
        row: 'middle',
        appearsAt: 1,
      },
      {
        id: 'seen',
        title: 'Seen filter',
        detail: 'Bloom, then exact',
        column: 2,
        row: 'bottom',
        appearsAt: 8,
      },
      {
        id: 'web',
        title: 'Web hosts',
        detail: 'Pages, robots.txt',
        column: 3,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'pages',
        title: 'Page store',
        detail: 'Raw pages in S3',
        column: 3,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'parsers',
        title: 'Parsers',
        detail: 'Queue, extract links',
        column: 4,
        row: 'middle',
        appearsAt: 6,
      },
    ],
    edges: [
      ['seeds', 'frontier', 'add'],
      ['sweeper', 'frontier', 'due'],
      ['frontier', 'fetchers', 'host'],
      ['dns', 'fetchers', 'IP'],
      ['fetchers', 'content', 'hash'],
      ['fetchers', 'web', 'GET'],
      ['fetchers', 'pages', 'put'],
      ['pages', 'parsers', 'job'],
      ['parsers', 'seen', 'links'],
      ['seen', 'frontier', 'new'],
    ],
    stages: [
      {
        title: 'Seed the frontier',
        narration:
          'An operator posts seed URLs. The Seeds API normalizes each one, hashes it into urlHash, and in one transaction puts the URL record under its host, only if it does not exist, and adds 1 to the host’s queued and admitted counts. A host that had nothing queued joins the ready index at once. The frontier is one table: host records, robots records and URL records share the host as their key, so a host and all its URLs live in one item collection.',
        tradeoff:
          'Keying URLs by host makes the per-host queue an index over that host’s own records, read with strongly consistent queries, and lets one transaction change a URL and its host’s counts together. It costs a limit of 10 GB per host for the records and their queue index, which is why every host has a URL cap.',
        nodes: ['seeds', 'frontier'],
        travel: [['seeds', 'frontier', 'add']],
        short: 'Seed',
        metrics: {
          custom: [
            { label: 'Hosts', value: '50M' },
            { label: 'Stored pages', value: '4B' },
          ],
        },
        load: { frontier: 10 },
      },
      {
        title: 'One queue of URLs hammers a site',
        narration:
          'In this first version fetchers take the next URL from one big queue, whatever its host. A large store holds about 2% of the queued URLs, so it receives about 2% of 4,600 requests a second, some 90 a second from dozens of fetchers at once. It answers with 429s, then blocks the crawler’s addresses, and every other site with many queued URLs goes the same way.',
        tradeoff:
          'A single queue is the simplest way to hand out work and keeps every fetcher busy. It makes the rate to each site an accident of how many of its URLs happen to be queued, which is exactly what politeness forbids.',
        nodes: ['frontier', 'fetchers', 'web'],
        travel: [
          ['frontier', 'fetchers', 'host'],
          ['fetchers', 'web', 'GET'],
        ],
        short: 'Hammered',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '6 s',
          errorRate: '30%',
          alerts: ['errorRate'],
          custom: [{ label: 'One site gets', value: '90/s', alert: true }],
        },
        load: { frontier: 30, fetchers: 55, web: 100 },
        traffic: [{ edge: ['fetchers', 'web'], kind: 'failed' }],
      },
      {
        title: 'Lease a host, not a URL',
        narration:
          'Now a fetcher claims a whole host. It reads a shard of the ready index, the hosts whose readyAt has passed, and claims one with a conditional write: readyAt must still be the value it read and nextAllowedAt must have passed, which every commit writes 1 second past the delay to cover the clock difference between fetchers; the write adds 1 to leaseEpoch and moves readyAt to the end of a lease of 60 seconds plus the host’s delay. Only one fetcher can win that write. It then fetches up to 10 of the host’s URLs one at a time, waiting the host’s delay after each response, and reserves a slot on the IP address’s record before each request, at most 5 a second per address. Hosts with recrawl work sit in class R of the index and are claimed before class N, which holds only new URLs.',
        tradeoff:
          'The lease makes politeness a property of one record: no locks between fetchers and no shared rate limiter on the path. It costs about 14 writes per page fetched across the session, and while the fleet works through a backlog of new URLs, class N waits; recrawls do not, because they need only 2,360 of the 4,000 fetches a second.',
        nodes: ['frontier', 'fetchers', 'web'],
        travel: [
          ['frontier', 'fetchers', 'host'],
          ['fetchers', 'web', 'GET'],
        ],
        short: 'Host lease',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Sessions open', value: '23,100' },
            { label: 'Per address', value: '5/s at most' },
          ],
        },
        load: { frontier: 70, fetchers: 55, web: 30 },
      },
      {
        title: 'Robots.txt and DNS before every page',
        narration:
          'The fetchers request robots.txt and resolve the host before every page. Half of all requests are now robots.txt, so each host’s budget, and the fleet’s 23,100 sessions, carry only about 2,300 pages a second. Every request also waits on a lookup, about 9,200 queries a second through the VPC resolver, and a name it has not cached adds tens to hundreds of milliseconds.',
        tradeoff:
          'Checking the rules and the address every time is always current. It doubles what each site sees for the same pages and pushes the fetch p95 up, while robots.txt and addresses change rarely; the robots standard itself allows a cached copy for up to 24 hours.',
        nodes: ['fetchers', 'web'],
        travel: [['fetchers', 'web', 'GET']],
        short: 'No caches',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '3.8 s',
          errorRate: '5%',
          alerts: ['p95Latency'],
          custom: [
            { label: 'Pages', value: '2,300/s', alert: true },
            { label: 'Robots requests', value: '2,300/s', alert: true },
          ],
        },
        load: { fetchers: 55, web: 60 },
      },
      {
        title: 'Cache robots for a day and DNS on the host',
        narration:
          'Robots rules now live in the host’s robots record for 24 hours, so a host’s robots.txt is fetched about once a day, about 580 a second for 50 million hosts, with a conditional request that mostly gets a 304. A 4xx other than 429 means no rules; a 429, a 5xx or no answer means fetch nothing and back the host off. The address is resolved once per session and kept on the host record for its TTL, at least 5 minutes, and an address in a private, loopback or link-local range is refused.',
        tradeoff:
          'The caches cost reacting late: a site that tightens its rules is obeyed within 24 hours, and one that moves keeps getting requests at its old address until the TTL passes. In exchange, robots.txt is one request in eight, and lookups fall to at most one per session, about 2,000 queries a second for the fleet, about 95 for each task, far under the 1,024 packets a second the resolver accepts from one network interface.',
        nodes: ['dns', 'fetchers', 'web'],
        travel: [
          ['dns', 'fetchers', 'IP'],
          ['fetchers', 'web', 'GET'],
        ],
        short: 'Caches',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Robots requests', value: '580/s' },
            { label: 'DNS queries', value: '≤2,000/s' },
          ],
        },
        load: { fetchers: 55, web: 30 },
      },
      {
        title: 'Fetch with limits, back off a host in trouble',
        narration:
          'Each request has a 10-second connect limit, a 30-second total limit, a 10 MB cap on the body and at most 5 redirects within the host. A same-host hop is sent inside the same request only if the host’s delay and the hop still fit in what is left of the 30 seconds; otherwise the redirect is not a failure: the URL is committed as done with its redirect status and its target goes out as a links-only job, exactly like a redirect to another host, which is never followed. Recrawls send If-None-Match or If-Modified-Since. The delay after each response is the largest of 1 second, Crawl-delay and 5 times the response time, so a host that slows down gets fewer requests. A 429 or 503, a connect failure, a DNS failure (NXDOMAIN or a failed lookup), or two timeouts or 5xx in a row ends the session and backs the host off: the larger of 1 minute doubling per level and Retry-After, at most 4 hours; a clean session returns the level to 0. Every failed request also raises that URL’s eligibleAt, by 1 hour after its first failure and 2 hours after each later one, so a failing URL never keeps its host busy. A URL’s first failure always counts as an attempt. A later failure counts only if the host answered another URL successfully (lastSuccessAt, set by every successful commit) since that URL’s previous failure (lastFailAt). After 3 counted attempts the URL is given up and checked again in 30 days. So a broken endpoint on a working host is given up in about 3 hours, while the URLs of a host that answers nothing count one attempt each and stay queued. The host’s firstFailAt is set by the first failure after a success and removed by any success; once it is more than 7 days old the host is probed once a week. Each failed request already ends in one commit, so the retries add no frontier writes.',
        tradeoff:
          'Hard limits protect the fleet from slow servers and endless pages and skip some legitimate large documents. Backoff gives a struggling site room at the cost of its freshness, and a host with no successful answer for 7 days since its first failure is probed once a week, so dead hosts cost almost nothing.',
        nodes: ['fetchers', 'web'],
        travel: [['fetchers', 'web', 'GET']],
        short: 'Limits',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Backoff at most', value: '4 h' },
            { label: 'URL attempts', value: '3' },
          ],
        },
        load: { fetchers: 55, web: 30 },
      },
      {
        title: 'Store the raw page, then commit',
        narration:
          'A changed page is written to S3 under its urlHash and the lease epoch, then a parse job naming it goes to the queue, and only then does the fetcher commit: one transaction that marks the URL done with its hashes and next due time, only if its queue key is still the one read, and records nextAllowedAt on the host, only if leaseEpoch is still the fetcher’s. A crash anywhere before the commit leaves the URL queued, and the lease brings the host back within about 2 minutes.',
        tradeoff:
          'Committing last makes the lease the repair for every earlier step: there is no outbox and no repair job for half-done fetches, at the cost of a second fetch and a second parse after a crash. Storing before parsing means a parser bug never costs a refetch; it uses about 144 TB every 30 days, cheaper than fetching the web again.',
        nodes: ['fetchers', 'pages', 'parsers', 'frontier'],
        travel: [
          ['fetchers', 'pages', 'put'],
          ['pages', 'parsers', 'job'],
        ],
        short: 'Store, commit',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Stored pages', value: '2,220/s' },
            { label: 'Raw per 30 days', value: '144 TB' },
          ],
        },
        load: { fetchers: 55, frontier: 70 },
        traffic: [{ edge: ['fetchers', 'pages'], kind: 'heavy' }],
      },
      {
        title: 'Recognize unchanged and duplicate pages',
        narration:
          'A 304, a body with the URL’s previous SHA-256, or a simhash within 3 bits of the previous one is unchanged: nothing is stored or parsed, about 1,416 recrawls a second. A new body is put in the content table with a condition that its hash does not exist. If another URL owns it, the page is an exact duplicate, about 164 new URLs a second: the URL is committed as a duplicate of the owner and nothing is stored.',
        tradeoff:
          'Exact hashes are cheap and certain, and the simhash keeps a changed date or ad from counting as a change. Near duplicates across different URLs are not matched, which would need an index of simhashes; the fetcher only compares the pages of one session, and that feeds trap detection.',
        nodes: ['fetchers', 'content', 'pages'],
        travel: [
          ['fetchers', 'content', 'hash'],
          ['fetchers', 'pages', 'put'],
        ],
        short: 'Duplicates',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Unchanged', value: '1,416/s' },
            { label: 'Exact duplicates', value: '164/s' },
          ],
        },
        load: { fetchers: 55, content: 60 },
      },
      {
        title: 'Parse links and admit the new ones',
        narration:
          'Parsers read each stored page, extract its links and normalize them: lower-case scheme and host, no default port or fragment, resolved dot segments, sorted query parameters without known tracking ones. Links marked nofollow, deeper than 16 hops from a seed, longer than 1,024 characters, with more than 12 path segments, a segment repeated more than twice or more than 8 query parameters are dropped. The rest, about 88,800 a second, are checked in the Bloom filter; the roughly 2,000 a second it has not seen are put with a condition that they do not exist, together with their host’s counts, and only then added to the filter.',
        tradeoff:
          'The filter answers 88,800 questions a second in memory and never says no to a URL it holds; up to 1% of new URLs, as the filter nears its reserved 70 billion, get a false yes and are skipped for good. The conditional put is the exact check behind it, so a filter that loses recent entries in a failover only costs writes that fail harmlessly.',
        nodes: ['pages', 'parsers', 'seen', 'frontier'],
        travel: [
          ['pages', 'parsers', 'job'],
          ['parsers', 'seen', 'links'],
          ['seen', 'frontier', 'new'],
        ],
        short: 'Admit links',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Links checked', value: '88,800/s' },
            { label: 'New URLs', value: '2,000/s' },
          ],
        },
        load: { parsers: 53, seen: 19, frontier: 70 },
      },
      {
        title: 'Recrawl at the rate a page changes',
        narration:
          'A fetched URL gets a next due time from its own history: a change halves its interval, no change multiplies it by 1.5, between 6 hours and 30 days. A new page starts at the 30-day ceiling, so only observed changes earn a shorter interval. Done URLs sit in a due index sharded 64 ways, and the sweeper moves each one whose time has come back into its host’s queue in band 0, with one transaction conditional on the dueAt it read, so a URL goes back once per due time.',
        tradeoff:
          'Adaptive intervals spend fetches where content changes: 10 million pages every 6 hours cost as much as 280 million weekly ones. A page that was quiet for months and changes suddenly is noticed only at its next visit, up to 30 days later.',
        nodes: ['sweeper', 'frontier', 'fetchers'],
        travel: [
          ['sweeper', 'frontier', 'due'],
          ['frontier', 'fetchers', 'host'],
        ],
        short: 'Recrawl',
        metrics: {
          requestsPerSecond: '4.6K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          custom: [
            { label: 'Recrawls', value: '2,360/s' },
            { label: 'Interval', value: '6 h to 30 days' },
          ],
        },
        load: { sweeper: 59, frontier: 70, fetchers: 55 },
      },
      {
        title: 'A fetcher dies, then a zone goes down',
        narration:
          'A fetcher task dies holding 1,100 sessions. Each host’s readyAt is already the end of its lease, so the hosts reappear in the ready index within about 2 minutes and other fetchers claim them with a new epoch; anything the dead task fetched but had not committed is fetched again. Then a zone is lost with its 7 fetcher tasks. The 14 left keep 1,100 sessions each, about 3,080 requests a second, still more than recrawls need. While recrawl hosts wait, sessions take only band-0 URLs, so class R stays on time and new URLs wait. ECS starts replacements in the other zones within minutes.',
        tradeoff:
          'A fixed number of sessions per task keeps the load on the frontier table and on the sites the same during deploys and failures, at the price of a third less crawling until the fleet is whole again. Sizing 21 tasks for one zone’s loss would mean about 32 tasks, a third of them idle.',
        nodes: ['frontier', 'fetchers', 'web'],
        travel: [
          ['frontier', 'fetchers', 'host'],
          ['fetchers', 'web', 'GET'],
        ],
        short: 'Lose a zone',
        metrics: {
          requestsPerSecond: '3.1K',
          p95Latency: '2.5 s',
          errorRate: '5%',
          healthy: '14 / 21',
          alerts: ['healthy'],
          custom: [{ label: 'Leases back within', value: '2 min' }],
        },
        load: { frontier: 47, fetchers: 55, web: 20 },
      },
    ],
  },
  flows: [
    {
      id: 'seed',
      title: 'Seed URLs enter the frontier',
      kind: 'sync',
      summary:
        'An operator adds two seeds on shop.example.com. Both are written under the host in one transaction that also counts them, and the host joins class R of the ready index. A retry of the same request changes nothing.',
      runsOn: 'Internal Application Load Balancer → Seeds API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'op', label: 'Operator', service: 'Browser, single sign-on' },
        { id: 'api', label: 'Seeds API', service: 'ALB + ECS Fargate' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'ready', label: 'Ready index', service: 'DynamoDB GSI' },
      ],
      steps: [
        {
          from: 'op',
          to: 'api',
          label: 'POST /seeds {urls: [https://Shop.example.com:443/, …/catalog#top]}',
          note: 'The load balancer is internal and authenticates operators before the request reaches a task.',
        },
        {
          from: 'api',
          to: 'api',
          label: 'normalize: https://shop.example.com/ and /catalog; urlHash = SHA-256[0..16)',
          note: 'Lower-case host, no default port, no fragment. The same rules the parsers use, from one shared library, so a seed and a link to it get the same key.',
        },
        {
          from: 'api',
          to: 'table',
          label:
            'TransactWriteItems: Put 2 URL records band 0 IF not exists; Update host ADD queuedR 2, admitted 2 SET readyClass = R#17, readyAt = if_not_exists(readyAt, now), queuedN = if_not_exists(queuedN, 0), nextAllowedAt = if_not_exists(nextAllowedAt, 0), urlCap = if_not_exists(urlCap, 100000), delayMs = if_not_exists(delayMs, 1000) IF attribute_not_exists(admitted) OR admitted < urlCap',
          note: 'The host update creates the host record if it is new, and if_not_exists gives it its defaults: a cap of 100,000 URLs, a delay of 1 second, both queued counts and a nextAllowedAt of 0, so the claim and release conditions on them hold for a new host; the condition lets a new host in. readyClass is set to R even if the host was in class N, because it now has recrawl-class work. The API first reads the host; if it is idle, or ready in class N with readyAt already past, the write uses SET readyAt = :now with a condition that the host is still in that state, so the host’s class-N backlog age does not count as recrawl lag. A leased host or one in backoff keeps its future readyAt. A free host whose readyAt is held later by a retry is pulled forward by the same write, as the deep dive on the frontier describes.',
        },
        {
          from: 'table',
          to: 'ready',
          label: 'index entry (R#17, readyAt now)',
          note: 'The ready index is eventually consistent, so the host shows up for fetchers a moment later. Hosts are spread over 128 shards per class by a hash of the host name.',
          style: 'async',
        },
        {
          from: 'api',
          to: 'op',
          label: '201 {admitted: 2}',
          note: 'A retry fails the condition on both URL records, so nothing is written twice; the API reads them and answers 200 with their current state.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'claim',
      title: 'A fetcher leases a host within its budget and robots.txt',
      kind: 'direct',
      summary:
        'Fetcher f7 claims shop.example.com from class R, raising its lease epoch from 41 to 42, finds robots rules that are 3 hours old, reserves a slot on the host’s address and starts the first of five URLs.',
      runsOn:
        'Fetcher on ECS Fargate → DynamoDB ready index and frontier table → the host over NAT',
      participants: [
        { id: 'f', label: 'Fetcher f7', service: 'ECS Fargate' },
        { id: 'ready', label: 'Ready index', service: 'DynamoDB GSI' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'web', label: 'shop.example.com', service: 'Web host' },
      ],
      steps: [
        {
          from: 'f',
          to: 'ready',
          label: 'Query R#17: readyAt ≤ 12:00:00, Limit 10',
          note: 'f7 has fewer sessions open than its 1,100, so it samples a random class-R shard first; only if that shard has nobody ready does it take a class-N shard.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'UpdateItem host SET leaseOwner = f7, leaseUntil = readyAt = 12:01:01 ADD leaseEpoch 1 IF readyAt = 11:59:58.200 AND nextAllowedAt ≤ now',
          note: 'The lease is 60 seconds plus the 1-second delay. Moving readyAt to the end of the lease hides the host from other fetchers and is also the timer that returns it if f7 dies. The condition also requires pausedUntil, if set, to have passed. A claim that fails only because one of those times is still ahead moves readyAt to it, with a write conditional on the readyAt read: that happens when a new link wakes an idle host early. Another fetcher that read the same entry fails the condition and moves on. ReturnValues gives leaseEpoch 42.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'BatchGetItem host, robots#https:443 ConsistentRead; Query queue index band 0 then 1, eligibleAt ≤ now, Limit 10',
          note: 'Robots rules fetched at 09:00 are under 24 hours old, so no robots.txt request this time. Their age is checked again before each request; a session that crosses the 24 hours requests robots.txt first. Band 0 has 3 due recrawls and band 1 has 2 new URLs, so the session takes 5. A session fills up with new URLs only when f7’s last class-R sample found fewer than 10 ready hosts; while recrawl hosts are waiting, sessions take band 0 only.',
        },
        {
          from: 'f',
          to: 'f',
          label: 'robots allows /p/123; IP 203.0.113.10 cached until 12:20; lease has 61 s left',
          note: 'A request starts only if the lease outlasts its 30-second limit plus the host’s delay plus 5 seconds, checked after the address slot below is reached, just before sending; otherwise f7 renews first with a write conditional on epoch 42. A URL the rules disallow is committed as disallowed without a request, with a dueAt 30 days ahead, like a URL gone with a 404 or 410.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'UpdateItem IP#203.0.113.10 SET nextSlotAt = 12:00:00.400 IF attribute_not_exists(nextSlotAt) OR nextSlotAt = 12:00:00.200',
          note: 'The address allows one request each 200 ms. The slot is the later of now and the value read; on a conflict f7 rereads, up to 3 times. Once the slot is reached, f7 checks the lease, then sends. A slot more than 10 seconds away ends the session and the host is released until then plus a random 0 to 10 seconds, so the hosts of a crowded address do not all come back at once.',
        },
        {
          from: 'f',
          to: 'web',
          label: 'GET /p/123 If-None-Match: "v8", user agent with an information page',
          note: 'One request in flight for this host. After the answer f7 waits the largest of 1 second, Crawl-delay and 5 times the response time before the next URL.',
        },
        {
          from: 'web',
          to: 'f',
          label: '200, 48 KB, in 0.3 s',
          note: 'The next request to this host may start at the earliest 1.5 seconds after this answer: 5 × 0.3 s is larger than the 1-second floor.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'store',
      title: 'The page is stored, handed to the parsers, then committed',
      kind: 'async',
      summary:
        'f7 finds that /p/123 changed, claims its new hash, stores the body in S3, sends a parse job, and commits the URL under epoch 42. Every step before the commit can be repeated safely.',
      runsOn: 'Fetcher on ECS Fargate → DynamoDB content table → Amazon S3 → Amazon SQS → DynamoDB',
      participants: [
        { id: 'f', label: 'Fetcher f7', service: 'ECS Fargate' },
        { id: 'content', label: 'Content table', service: 'DynamoDB' },
        { id: 's3', label: 'Page store', service: 'Amazon S3' },
        { id: 'q', label: 'Parse queue', service: 'Amazon SQS' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'f',
          to: 'f',
          label: 'SHA-256 differs from the URL’s; simhash 9 bits from the previous',
          note: 'Both hashes come from the decompressed body; the simhash from its visible text. More than 3 bits apart, so the page changed.',
        },
        {
          from: 'f',
          to: 'content',
          label:
            'PutItem hash 9f2c… {shop.example.com, a41e…, key a41e…/42} IF attribute_not_exists',
          note: 'It succeeds, so this is new content, and the row names the object f7 is about to write. Had it failed with this same URL as owner, a retry after a crash under a new epoch, f7 would point the row at its new object with a write conditional on the key it read, then go on as if it had succeeded. If f7 dies before the object exists, the next duplicate finds the key missing and takes the row over, as the duplicate flow shows.',
        },
        {
          from: 'f',
          to: 's3',
          label:
            'PutObject a41e…/42, gzip 24 KB with the headers inside; status, type, ETag, Last-Modified as metadata',
          note: 'The key starts with the URL hash, which spreads writes over many prefixes, and ends with the lease epoch, so a later fetcher of the same URL never overwrites this object.',
        },
        {
          from: 'f',
          to: 'q',
          label: 'SendMessage {host, a41e…, key a41e…/42, depth 3, band 0}',
          note: 'Sent before the commit on purpose: if f7 dies after this, the page is parsed and the URL is fetched again, which costs a repeat; if the order were reversed, a crash would leave a committed page that is never parsed.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'TransactWriteItems: URL SET state = done, hashes, key, interval 15 d, dueAt REMOVE queueKey IF queueKey = :read; host SET nextAllowedAt = 12:00:03.0, lastSuccessAt = now REMOVE firstFailAt ADD queuedR −1, recentFetched 1 IF leaseEpoch = 42',
          note: 'With a client token, so a retry after a timeout returns the first result. If another fetcher now holds the host, the epoch condition fails and f7 drops the result and stops the session; its object and job stay, and the repeat costs a parse.',
        },
        {
          from: 'f',
          to: 'f',
          label: 'Stored + 1',
          note: 'Counted once the job is sent; the parse objective compares it with the pages parsed on time.',
        },
      ],
    },
    {
      id: 'links',
      title: 'New links are deduplicated and admitted with a priority',
      kind: 'queue',
      summary:
        'A parser reads /p/123, keeps 38 of its 41 links, finds 2 that the Bloom filter has not seen, and admits the one whose host is under its cap in band 2. The links go into the filter only after the write.',
      runsOn:
        'Amazon SQS → AWS Lambda parser → Amazon S3 → ElastiCache for Valkey Bloom filter → Amazon DynamoDB',
      participants: [
        { id: 'q', label: 'Parse queue', service: 'Amazon SQS' },
        { id: 'p', label: 'Parser', service: 'AWS Lambda' },
        { id: 's3', label: 'Page store', service: 'Amazon S3' },
        { id: 'bloom', label: 'Seen filter', service: 'ElastiCache for Valkey' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'q',
          to: 'p',
          label: 'batch of 10 jobs, one is a41e…/42',
          note: 'At most 500 parsers at once. Each job is reported on its own, so one failure returns only that job.',
        },
        {
          from: 'p',
          to: 's3',
          label: 'GetObject a41e…/42',
          note: 'S3 reads after a write return the new object, so the job never finds it missing.',
        },
        {
          from: 'p',
          to: 'p',
          label: 'parse within 5 s; 41 links → normalize → drop 1 nofollow, 2 over the bounds',
          note: 'A page that needs more than 5 seconds or holds more than 5,000 links is recorded as unparseable and its job deleted, so a hostile page is a counted skip, not a retry loop. Depth 3 becomes depth 4 for its links, so new URLs are band 2.',
        },
        {
          from: 'p',
          to: 'bloom',
          label: 'BF.MEXISTS seen:{h mod 1024} … pipelined, 38 links',
          note: 'The filter is split into 1,024 keys by urlHash, each about 82 MB, under the 128 MB limit of one Bloom object. 36 are reported seen; 2 are not.',
        },
        {
          from: 'p',
          to: 'table',
          label: 'GetItem host blog.example.net: admitted 100,000 = urlCap → drop',
          note: 'A host at its cap costs an eventually consistent read, half a read unit, not a failed write; a capped host linked from every page, through a share button for example, costs one such read per sighting. That link is not added to the filter, so if an operator raises the cap, its next sighting is admitted.',
        },
        {
          from: 'p',
          to: 'table',
          label:
            'TransactWriteItems: Put URL (shop.example.com, 7c03…) band 2 IF not exists; Update host ADD queuedN 1, admitted 1 SET readyClass = if_not_exists(readyClass, N#17), readyAt = if_not_exists(readyAt, now), queuedR = if_not_exists(queuedR, 0), nextAllowedAt = if_not_exists(nextAllowedAt, 0), urlCap = if_not_exists(urlCap, 100000), delayMs = if_not_exists(delayMs, 1000) IF attribute_not_exists(admitted) OR admitted < urlCap',
          note: 'Had the host read before this write been not leased, with nextAllowedAt passed and readyAt held later, by a retry for example, the update would also set readyAt = max(nextAllowedAt, now), conditional on the readyAt read. The links of one page are grouped by host, in transactions of up to 99 URLs plus the host record, the 100-item limit. A URL that already exists, because the filter lost it in a failover, cancels the transaction with a reason that names it, and the parser retries without it.',
        },
        {
          from: 'p',
          to: 'bloom',
          label: 'BF.MADD the admitted and the existing links',
          note: 'Added only after the write. If the parser dies before this, the retry finds the links absent again and the conditional put stops the repeat.',
        },
      ],
    },
    {
      id: 'duplicate',
      title: 'A duplicate page is recognized by its content hash',
      kind: 'async',
      summary:
        'A mirror at mirror.example.net/copy/123 serves the same bytes as shop.example.com/p/123. Its hash is already owned, so it is committed as a duplicate, with nothing stored and nothing parsed.',
      runsOn:
        'Fetcher on ECS Fargate → web host → DynamoDB content table → Amazon S3 → DynamoDB frontier table',
      participants: [
        { id: 'f', label: 'Fetcher f2', service: 'ECS Fargate' },
        { id: 'web', label: 'mirror.example.net', service: 'Web host' },
        { id: 'content', label: 'Content table', service: 'DynamoDB' },
        { id: 's3', label: 'Page store', service: 'Amazon S3' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'f',
          to: 'web',
          label: 'GET /copy/123',
          note: 'A new URL in band 1, inside a session on mirror.example.net with epoch 9.',
        },
        {
          from: 'web',
          to: 'f',
          label: '200, SHA-256 9f2c…',
          note: 'Same bytes as the page stored a minute ago.',
          style: 'reply',
        },
        {
          from: 'f',
          to: 'content',
          label:
            'PutItem 9f2c… IF attribute_not_exists, ReturnValuesOnConditionCheckFailure ALL_OLD',
          note: 'It fails and returns the owner, shop.example.com and a41e…, and its object key a41e…/42, without a second read.',
        },
        {
          from: 'f',
          to: 's3',
          label: 'HeadObject a41e…/42 → 200',
          note: 'The owner’s object exists, so this page is a duplicate. Had the owner died between its content row and its object, the HEAD would answer 404: f2 would store its own copy and take the row over with a write conditional on the owner and key it read.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'TransactWriteItems: URL SET state = duplicate, duplicateOf = a41e…, dueAt = +30 d REMOVE queueKey IF queueKey = :read; host SET nextAllowedAt = end + delay + 1 s, lastSuccessAt = now REMOVE firstFailAt ADD queuedN −1, recentFetched 1, recentDup 1 IF leaseEpoch = 9',
          note: 'No object, no parse job. The duplicate is still recrawled, in case it diverges. If more than half of a host’s recent fetches are duplicates, the host is treated as a trap, as the trap flow shows.',
        },
      ],
    },
    {
      id: 'backoff',
      title: 'A host that slows down and then fails is backed off',
      kind: 'async',
      summary:
        'slow.example.net answers in 0.4 s, then 3 s, so its delay grows from 2 to 15 seconds. Then it answers 503 with Retry-After 600, and the session ends with the host held for 10 minutes.',
      runsOn:
        'Fetcher on ECS Fargate → web host → Amazon DynamoDB frontier table → Amazon CloudWatch',
      participants: [
        { id: 'f', label: 'Fetcher f4', service: 'ECS Fargate' },
        { id: 'web', label: 'slow.example.net', service: 'Web host' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'f',
          to: 'web',
          label: 'GET /a → 200 in 0.4 s; wait 2 s',
          note: '5 × 0.4 s is above the 1-second floor, so the delay is 2 seconds.',
        },
        {
          from: 'f',
          to: 'web',
          label: 'GET /b → 200 in 3 s; wait 15 s',
          note: 'The site is struggling; 5 × 3 s gives a 15-second delay, capped at 60. The commit of /b records delayMs on the host, so the next session starts from it.',
        },
        {
          from: 'f',
          to: 'web',
          label: 'GET /c',
          note: 'The lease has less than 30 + 15 + 5 seconds left, so f4 first renews it with UpdateItem SET leaseUntil = readyAt = now + 75 s IF leaseEpoch = 23, a lease of 60 seconds plus the 15-second delay; then the request may start.',
        },
        {
          from: 'web',
          to: 'f',
          label: '503 Retry-After: 600',
          note: 'A 429 is treated the same. /c gets eligibleAt raised by 1 hour and lastFailAt set, so the next session starts with other URLs; it is /c’s first failure, so it counts as one of its 3 attempts; a later failure would count only if the host had answered another URL since this one.',
          style: 'reply',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'UpdateItem host SET backoffLevel = 1, nextAllowedAt = readyAt = now + 600 s, firstFailAt = if_not_exists(firstFailAt, now) IF leaseEpoch = 23 AND queuedR = :r AND queuedN = :n',
          note: 'The wait is the larger of 1 minute × 2^(level − 1) and Retry-After, at most 4 hours. The release also ends the lease. The counts condition fails if a link arrived meanwhile; f4 rereads and writes again.',
        },
        {
          from: 'f',
          to: 'cw',
          label: 'HostBackoffs + 1',
          note: 'A session with no errors sets the level back to 0; since a failing URL waits out its raised eligibleAt, the sessions in between can be clean. A host with no successful answer for 7 days since its first failure is probed once a week; its URLs stay queued.',
          style: 'async',
        },
      ],
    },
    {
      id: 'fetcher-dies',
      title: 'A fetcher dies mid-fetch and the host comes back without double work',
      kind: 'async',
      summary:
        'Fetcher f9 dies after storing blog.example.org/post/88 and sending its parse job, but before committing, with its lease of epoch 57 running until 12:03:01. Fetcher f3 claims the host at 12:03:02 with epoch 58 and fetches the post again.',
      runsOn:
        'ECS Fargate fetchers → DynamoDB ready index and frontier table → Amazon S3 → the host',
      participants: [
        { id: 'f9', label: 'Fetcher f9', service: 'ECS Fargate, dies' },
        { id: 'ready', label: 'Ready index', service: 'DynamoDB GSI' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'f3', label: 'Fetcher f3', service: 'ECS Fargate' },
        { id: 'web', label: 'blog.example.org', service: 'Web host' },
        { id: 's3', label: 'Page store', service: 'Amazon S3' },
      ],
      steps: [
        {
          from: 'f9',
          to: 's3',
          label: 'PutObject 51bd…/57, then SendMessage, then the task dies',
          note: 'Its last request started at 12:02:21, the latest a request could start with 35 seconds plus the 5-second delay of lease left, so it ended by 12:02:51, at least 10 seconds before the lease ends.',
        },
        {
          from: 'table',
          to: 'ready',
          label: 'readyAt = 12:03:01 already in the index',
          note: 'The claim set readyAt to the end of the lease, so nothing has to notice the death: the host simply becomes ready again.',
          style: 'async',
        },
        {
          from: 'f3',
          to: 'table',
          label: 'claim IF readyAt = 12:03:01 AND nextAllowedAt ≤ now ADD leaseEpoch 1 → 58',
          note: 'At 12:03:02, at least 11 seconds after f9’s last request finished, more than the host’s 5-second delay. Any write f9 might still attempt is conditional on epoch 57 and fails.',
        },
        {
          from: 'f3',
          to: 'web',
          label: 'GET /post/88 again',
          note: 'The URL was never committed, so it is still queued with the same queue key. This is the one repeat a crash costs.',
        },
        {
          from: 'f3',
          to: 's3',
          label: 'PutObject 51bd…/58, then SendMessage',
          note: 'A different key, so neither fetch overwrites the other. The content table already names this URL as the owner of the hash, so f3 treats the content as new and stores it.',
        },
        {
          from: 'f3',
          to: 'table',
          label: 'commit post/88 IF queueKey = :read; host IF leaseEpoch = 58',
          note: 'The URL record points at the object of epoch 58. Both parse jobs run; their links are already known the second time, so the repeat adds nothing to the frontier.',
        },
      ],
    },
    {
      id: 'trap',
      title: 'A calendar trap is bounded',
      kind: 'async',
      summary:
        'calendar.example.net links each month to the next, forever. Depth limits stop each chain, and when 870 of 1,000 recent fetches are near-identical empty months, the host’s cap is frozen at its admitted count.',
      runsOn:
        'AWS Lambda parser → Amazon DynamoDB frontier table → fetcher on ECS Fargate → Amazon CloudWatch',
      participants: [
        { id: 'p', label: 'Parser', service: 'AWS Lambda' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'f', label: 'Fetcher f5', service: 'ECS Fargate' },
        { id: 'web', label: 'calendar.example.net', service: 'Web host' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'p',
          to: 'p',
          label: '/events?month=2031-07&view=list … depth 17 → drop',
          note: 'Every hop adds 1 to the depth, and links deeper than 16 hops from a seed are not admitted, so each chain of next-month links ends.',
        },
        {
          from: 'p',
          to: 'table',
          label: 'Put new months IF not exists; host IF admitted < urlCap',
          note: 'Many chains from many entry pages still fit under 16 hops, and the host keeps growing toward its cap of 100,000 URLs. The cap holds whatever the site generates; admissions write the host record in turn, so only the one transaction that starts below the cap can cross it, by at most 98 URLs.',
        },
        {
          from: 'f',
          to: 'web',
          label: 'session of 10 months: 9 within 3 bits of each other’s simhash',
          note: 'Pages fetched in one session are compared with each other: an empty month looks like every other empty month.',
        },
        {
          from: 'f',
          to: 'table',
          label: 'commits ADD recentFetched 1, recentDup 1 for each near-duplicate',
          note: 'Exact duplicates found through the content table count the same way.',
        },
        {
          from: 'f',
          to: 'table',
          label:
            'release: recentFetched 1,000, recentDup 870 → SET urlCap = admitted, recentFetched = 0, recentDup = 0 IF leaseEpoch = 31 AND recentFetched = :read',
          note: 'The release checks the rule once the count it read is 1,000 or more, since commits add to it one at a time; here it read exactly 1,000. More than half are near-duplicates. Freezing the cap stops new URLs; the ones already queued are still fetched and recrawled, at politeness rates, and an operator can raise the cap after a look.',
        },
        {
          from: 'f',
          to: 'cw',
          label: 'TrapsFrozen + 1',
          note: 'Logged with the host, so a run of freezes on real sites shows up as a tuning problem.',
          style: 'async',
        },
      ],
    },
    {
      id: 'recrawl',
      title: 'A changed page is recrawled on its own schedule',
      kind: 'scheduled',
      summary:
        'news.example.com/live, on a 6-hour interval, falls due at 18:00. The sweeper moves it back into its host’s queue, a fetcher finds it changed at 18:04, and its interval stays at the 6-hour floor.',
      runsOn:
        'Recrawl sweeper on ECS Fargate → DynamoDB due index → frontier table → fetcher on ECS Fargate → Amazon S3 and SQS',
      participants: [
        { id: 'sw', label: 'Recrawl sweeper', service: 'ECS Fargate, one task' },
        { id: 'due', label: 'Due index', service: 'DynamoDB GSI' },
        { id: 'table', label: 'Frontier table', service: 'DynamoDB' },
        { id: 'f', label: 'Fetcher', service: 'ECS Fargate' },
        { id: 'web', label: 'news.example.com', service: 'Web host' },
      ],
      steps: [
        {
          from: 'sw',
          to: 'due',
          label: 'Query shard 23: dueAt ≤ 18:00:00, Limit 500',
          note: 'The index carries host, urlHash, dueAt and interval. It is eventually consistent, so it can return a URL that was moved a moment ago; the condition below makes that harmless.',
        },
        {
          from: 'sw',
          to: 'table',
          label:
            'TransactWriteItems: URL SET state = queued, queueKey = Q#0#18:00#5e1a… SET requeuedDueAt = 18:00 REMOVE dueAt IF dueAt = 18:00; host ADD queuedR 1 SET readyClass = R#88, readyAt = if_not_exists(readyAt, now)',
          note: 'Only one write can remove a given dueAt, so the URL goes back once per due time. The sweeper first reads the host record, eventually consistent: if the host is idle, or ready in class N with readyAt already past, it writes SET readyAt = :now instead, conditional on attribute_not_exists(readyClass) OR (begins_with(readyClass, N) AND readyAt ≤ :now), so the age of a class-N backlog never shows as recrawl lag; a leased host or one in backoff has a future readyAt and keeps it. If that read was stale, the condition fails and the sweeper retries with the other form. Each transaction carries a client token, like the fetcher’s commit, so a retry after a timeout returns the first result. The new readyAt is later than any value a claimer read, so a claim based on the old one fails its condition and rereads. A free host whose readyAt is held later by a retry is pulled forward by the same write, as the deep dive on the frontier describes. The interval is 6 hours, so FastDue + 1. The sweeper moves at most 4,000 URLs a second, so a backlog cannot swamp the table.',
        },
        {
          from: 'f',
          to: 'web',
          label: '18:04 GET /live If-Modified-Since: 11:40',
          note: 'Claimed from class R within seconds, then paced like any other request to the host.',
        },
        {
          from: 'web',
          to: 'f',
          label: '200, simhash 14 bits away',
          note: 'Changed, so it is stored and a parse job sent, as in the storing flow.',
          style: 'reply',
        },
        {
          from: 'f',
          to: 'table',
          label: 'commit: interval = max(6 h, 6 h ÷ 2) = 6 h, dueAt = 00:04',
          note: 'Fetched 4 minutes after due, inside the hour: the commit removes requeuedDueAt, conditional on it existing, and only that commit counts FastOnTime + 1, so a later commit of the same due time cannot count it again. Had it been unchanged, its interval would have grown to 9 hours.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we enforce politeness across thousands of fetchers?',
      options: [
        {
          name: 'A shared rate limiter per host',
          pros: 'Any fetcher can take any URL; the limit is checked in one place.',
          cons: 'Every request pays a call to the limiter, fetchers keep picking URLs they may not fetch yet, and the limiter’s outage stops all crawling.',
        },
        {
          name: 'Frontier servers that own hosts by hash, with queues in memory',
          pros: 'Politeness is enforced by the owner of each host with no coordination, and reads are memory-fast.',
          cons: 'Ownership needs leases and fencing of its own, rebalancing when servers come and go, and a rebuild of each server’s queues from durable storage after a crash.',
        },
        {
          name: 'A lease per host on its durable record',
          pros: 'One conditional write gives a host to one fetcher at a time, with no server owning anything; a dead fetcher’s hosts come back when their leases end.',
          cons: 'About 14 writes per page fetched, so the frontier table needs a raised quota and warm throughput, and a fetcher paused longer than its margin could overlap the next one.',
        },
      ],
      choice:
        'A lease per host. The claim is SET leaseOwner, leaseUntil = readyAt = now + 60 s + delay, ADD leaseEpoch 1 IF readyAt = :read AND nextAllowedAt ≤ now, where each commit writes nextAllowedAt as the end of the request plus the delay plus 1 second for clock difference, and every later write of the session is conditional on that epoch. A fetcher starts a request only if its lease outlasts the 30-second limit, the delay and 5 more seconds, so even after a crash the next claim comes at least the delay in force when the last request started after that request ended. Each address gets at most 5 requests a second through a compare-and-set on its record, except addresses on the list of large shared networks.',
    },
    {
      question: 'How is the frontier organized, and how does priority work?',
      options: [
        {
          name: 'One global priority queue of URLs',
          pros: 'The most important URL always goes first.',
          cons: 'Says nothing about hosts, so a site with many important URLs gets them all at once.',
        },
        {
          name: 'Front queues by priority feeding back queues by host',
          pros: 'The classic split: priority picks what to fetch, host queues decide when.',
          cons: 'Two layers of queues to keep consistent and rebuild after a crash.',
        },
        {
          name: 'A queue index per host, plus a ready index of hosts in two classes',
          pros: 'The per-host queue is an index over the host’s own URL records, so there is nothing separate to keep in sync, and hosts with recrawl work are always served before hosts with only new URLs.',
          cons: 'Priority between hosts is only those two classes: inside class N, hosts are served oldest first, not by importance.',
        },
      ],
      choice:
        'A queue index per host and a ready index in two classes. Each queued URL has queueKey Q#band#eligibleAt#urlHash, read with strongly consistent queries in band order: band 0 for recrawls and seeds, then bands 1 to 3 for new URLs by depth (up to 3 hops, up to 8, deeper). A host is in class R while queuedR > 0, else class N, with 128 shards each, and fetchers claim from R first. When recrawl work moves a ready class-N host into class R, its readyAt is reset to now with a write conditional on the state read, so the class-R lag measures recrawl work only. The scarce resource is each host’s budget, not the fleet, so the bands spend a host’s budget on its most useful URLs. The host’s counts change in the same transaction as each URL, so a release that removes a host from the index can check that nothing was queued meanwhile. While recrawl hosts wait and sessions take band 0 only, a class-R host whose band-0 URLs all wait for a retry is released with readyAt at the later of nextAllowedAt and the earliest band-0 eligibleAt, so it does not sit in the index as a waiting recrawl host. A release whose remaining URLs all wait for a retry sets readyAt to the later of nextAllowedAt and the earliest eligibleAt among them, read from the queue index. A new link on an idle host sets readyAt to now; if the host’s delay or backoff has not passed, the first claim attempt fails and moves readyAt to nextAllowedAt instead. New work from the sweeper, seeds or links on a host that is not leased and whose nextAllowedAt has passed, but whose readyAt is held later by a retry, pulls readyAt back to max(nextAllowedAt, now) with a write conditional on the readyAt read, so new work is not kept waiting behind a retry. A leased or backed-off host is untouched, and a pause or address-crowding hold that gets pulled forward is harmless, because the claim and the slot check run again; if the read was stale, the condition fails and the write falls back to the plain form. A claimer holding an older readyAt can only match a host that is free and ready, which is a valid claim.',
    },
    {
      question: 'How do we know a URL was already seen?',
      options: [
        {
          name: 'An exact store only',
          pros: 'Never wrong.',
          cons: 'About 88,800 lookups or conditional writes a second, nearly all for URLs we already have; a failed conditional write still costs a write unit.',
        },
        {
          name: 'A Bloom filter only',
          pros: '84 GB of memory answers every question at 1% false positives.',
          cons: 'A filter that loses entries in a failover would let URLs be admitted twice.',
        },
        {
          name: 'A Bloom filter in front of a conditional put',
          pros: 'The filter screens out the 97.75% of links already known; the conditional put on the URL key is the exact check for the rest.',
          cons: 'Up to 1% of new URLs, as the filter nears its reserved 70 billion, get a false yes and are skipped at that sighting and every later one.',
        },
      ],
      choice:
        'The filter in front of the conditional put. URLs are normalized first (lower-case scheme and host, no default port or fragment, resolved dot segments, sorted query parameters without known tracking ones, internationalized names as punycode), then hashed with SHA-256 truncated to 16 bytes. The filter is 1,024 keys on an ElastiCache for Valkey cluster, sized for about 70 billion URLs at 1% false positives, about 9.6 bits per URL: the 6 billion known today plus a year of admissions at about 2,000 a second. Each key is created with BF.RESERVE for 68 million items, non-scaling, so it is allocated whole and cannot grow past the 128 MB limit; the probe reads BF.INFO of every key each hour and publishes how full the fullest one is. Links are added to it only after their write, so a crash in between repeats the check, not the admission. More bits per URL would lower the 1% at more memory.',
    },
    {
      question: 'How are robots.txt and per-host budgets kept?',
      options: [
        {
          name: 'Fetch robots.txt before each page',
          pros: 'Always current.',
          cons: 'Doubles the requests each site sees.',
        },
        {
          name: 'Cache robots rules in each fetcher’s memory',
          pros: 'No storage.',
          cons: 'Every fetcher that gets the host fetches robots.txt again, and a restart forgets everything.',
        },
        {
          name: 'A robots record per host, shared by the fleet for 24 hours',
          pros: 'About one robots request per host a day, read in the same batch as the host record.',
          cons: 'A site that tightens its rules is obeyed within up to 24 hours, not at once.',
        },
      ],
      choice:
        'A robots record per host, scheme and port, refreshed by the session that finds it older than 24 hours, with a conditional request. A 2xx is parsed up to 500 KiB for our user agent’s group; up to 5 redirects are followed; a 4xx other than 429 means no rules; a 5xx, a 429 or no answer means fetch nothing and back the host off. The budget lives on the host record: one session at a time, a delay of the largest of 1 second, Crawl-delay up to 60 seconds and 5 times the last response time up to 60 seconds, and backoff from 1 minute to 4 hours.',
    },
    {
      question: 'How do we keep DNS from slowing the crawl?',
      options: [
        {
          name: 'Resolve before every request',
          pros: 'Always the current address.',
          cons: 'Thousands of lookups a second through the VPC resolver, each one adding latency when the name is not cached there.',
        },
        {
          name: 'Run our own recursive resolver fleet',
          pros: 'Full control of caching and timeouts.',
          cons: 'Another service to run and size, for a load the session and the host record already remove.',
        },
        {
          name: 'Resolve once per session and keep the answer on the host record',
          pros: 'At most one lookup per session, shared by every fetcher that later gets the host.',
          cons: 'An address that changes is used until its TTL, at least 5 minutes, has passed.',
        },
      ],
      choice:
        'Once per session through the VPC resolver, with the answer kept on the host record and in the fetcher’s memory for its TTL, at least 5 minutes. That is at most about 2,000 queries a second with A and AAAA, about 95 per task, far under the 1,024 packets a second one network interface may send to the resolver, a limit that cannot be raised. Every resolved address, and every redirect target, is checked against private, loopback and link-local ranges before a connection.',
    },
    {
      question: 'How do we avoid storing and parsing the same content twice?',
      options: [
        {
          name: 'Compare to the URL’s own previous hash only',
          pros: 'One field on the URL record; catches unchanged recrawls.',
          cons: 'Mirrors and copies under other URLs are stored and parsed again.',
        },
        {
          name: 'A content table keyed by exact hash',
          pros: 'Catches every byte-identical copy across URLs with one conditional put.',
          cons: 'A changed date or ad makes a page look new.',
        },
        {
          name: 'Near-duplicate search across all pages by simhash',
          pros: 'Catches copies that differ in boilerplate.',
          cons: 'Needs an index that finds hashes within a few bits of each other across billions of pages.',
        },
      ],
      choice:
        'Exact hashes for duplicates, simhash for change. A 304, the URL’s own previous SHA-256 or a simhash within 3 bits of its previous one is unchanged; a new body is put in the content table on the condition that its hash is new, and a hash owned by another URL makes this one a duplicate, not stored and not parsed. Simhash is also compared between the pages of one session, which is how a host full of near-identical pages shows up, and it is stored for later processing. A search for near duplicates across all pages is left out.',
    },
    {
      question: 'How do we avoid crawler traps?',
      options: [
        {
          name: 'Depth and URL shape limits',
          pros: 'Cheap; stops endless calendars and path loops.',
          cons: 'Can cut off legitimately deep sites.',
        },
        {
          name: 'A URL cap per host',
          pros: 'Caps damage from any single site no matter how it generates URLs.',
          cons: 'Large real sites need their cap raised by hand.',
        },
        {
          name: 'Duplicate rate per host',
          pros: 'Spots a host serving the same page under many URLs.',
          cons: 'Reacts only after about 1,000 fetches.',
        },
      ],
      choice:
        'All three, each cheap. Links deeper than 16 hops, longer than 1,024 characters, with more than 12 path segments, a segment repeated more than twice or more than 8 query parameters are dropped. Each host has a cap of 100,000 URLs by default, checked by the admission transaction, up to 5 million by an operator. When more than half of a host’s last 1,000 fetches were exact or near duplicates, the release sets its cap to its admitted count.',
    },
    {
      question: 'How do we decide when to recrawl a page?',
      options: [
        {
          name: 'Fixed interval for every page',
          pros: 'Simple and predictable.',
          cons: 'Spends the same fetches on a page that never changes as on one that changes hourly.',
        },
        {
          name: 'Interval that follows the page’s own changes',
          pros: 'Fetches go where content changes.',
          cons: 'Needs history per URL, and a quiet page that suddenly changes waits for its next visit.',
        },
      ],
      choice:
        'An adaptive interval per URL: start at the 30-day ceiling, halve it on a change and multiply it by 1.5 when unchanged, between 6 hours and 30 days. Starting short would send every new page, about 1,558 a second, back within days and leave nothing for new URLs. Today that gives 10 million pages at 6 hours, 280 million near a week and 3.71 billion at 30 days, about 2,360 recrawls a second. The due index is sparse, holding only URLs waiting for a recrawl, sharded 64 ways by urlHash, and one sweeper task moves due URLs back into their host’s queue with a transaction conditional on the dueAt it read.',
    },
    {
      question: 'How are raw pages and their metadata stored?',
      options: [
        {
          name: 'Pages inside the URL records',
          pros: 'One read gets everything.',
          cons: 'Items are limited to 400 KB and every write of the record would pay for the page.',
        },
        {
          name: 'One S3 object per URL, overwritten on each fetch',
          pros: 'Exactly one copy per URL.',
          cons: 'Two fetches of the same URL after a lease expiry can overwrite each other, and older versions are gone.',
        },
        {
          name: 'One S3 object per fetch, named by URL hash and lease epoch',
          pros: 'No fetch ever overwrites another, and every changed version is kept.',
          cons: 'Storage grows by about 144 TB every 30 days until a retention job prunes it.',
        },
      ],
      choice:
        'One object per stored fetch, under urlHash and the lease epoch, so keys start with a hash and spread over many prefixes, and the URL record names the object its committed fetch wrote. Unchanged recrawls and duplicates store nothing, which is why storage grows with changes, not with fetches. Metadata, hashes and state stay in the URL record, under 1 KB.',
    },
    {
      question: 'How do we recover when a fetcher dies mid-crawl?',
      options: [
        {
          name: 'Restart the crawl',
          pros: 'No state to manage.',
          cons: 'Unacceptable for a crawl that never ends.',
        },
        {
          name: 'Lease each URL separately',
          pros: 'Fine-grained.',
          cons: 'A write per URL to take it and another to finish it, and the host can still be fetched by two fetchers at once.',
        },
        {
          name: 'Lease the host, commit each URL last under the epoch',
          pros: 'A URL stays queued until its commit; the host’s lease end is the only timer.',
          cons: 'A crash costs a second fetch and a second parse of the pages in flight.',
        },
      ],
      choice:
        'The host lease. A URL leaves the queue only in its commit, which requires its queue key to be the one read and the host’s epoch to be the fetcher’s. A fetcher that dies leaves its hosts with readyAt at the end of their leases, at most 60 seconds plus a delay of up to 60, so they return within about 2 minutes. A rare duplicate fetch costs one request; a lost URL would silently shrink the crawl.',
    },
    {
      question: 'How does the fetch fleet scale without overloading anything?',
      options: [
        {
          name: 'Autoscale fetchers on CPU',
          pros: 'Uses the hardware fully.',
          cons: 'The frontier always has more work than the fleet, so the fleet would grow until the table, the parsers or the sites push back.',
        },
        {
          name: 'A fixed number of open sessions per task',
          pros: 'Fetch rate, table writes and parse load all follow from one number, during deploys and failures too.',
          cons: 'A lost zone cuts crawling by a third until replacements start.',
        },
      ],
      choice:
        'A fixed 1,100 sessions per task and 21 tasks of 4 vCPU, 7 per zone. One request slot takes about 5 seconds: a 0.8-second fetch and the delay after it, which the delay rule makes about 4.2 seconds on average, mostly 5 times the response time. So 23,100 sessions carry about 4,600 requests a second at about 55% CPU; a session waiting out its delay costs memory and a timer, not CPU. Recrawl-class hosts are claimed first, so losing 7 tasks takes crawling to about 3,080 requests a second, above what recrawls need. Parsers have a maximum concurrency of 500 and the sweeper moves at most 4,000 URLs a second, so no catch-up can exceed the frontier table’s warm throughput.',
    },
  ],
  wrapUp:
    'Keep URLs, hosts and robots rules in one table keyed by host, with a queue index per host and a ready index of hosts in two classes. Lease a whole host with one conditional write that moves its ready time to the lease end, fence every write with the epoch, and pace one request at a time with a delay that grows when the host slows down, plus a budget per address. Store each changed page in S3 under its lease epoch, send its parse job, and commit last. Screen links with a Bloom filter in front of a conditional put, bound traps by depth, shape, a cap per host and a duplicate rate, and recrawl each page at the rate it changes.',
  guarantees: {
    provides: [
      {
        property: 'Host ownership',
        promise:
          'At most one fetcher holds a host at a time: the claim is a conditional write on the readyAt value read, and it adds 1 to leaseEpoch. Every commit, renewal and release is conditional on that epoch, so a fetcher that has lost its host cannot change the host or its URLs.',
      },
      {
        property: 'Politeness per host',
        promise:
          'One request in flight per host, and the next one starts at least the host’s delay after the previous one ended: the largest of 1 second, Crawl-delay up to 60 s and 5 times the last response time up to 60 s. This holds across sessions, because the claim requires nextAllowedAt to have passed and each commit writes it 1 second past the delay, covering the clock difference between the two fetchers. Across a crash it holds for the delay in force when the last request started, because no request starts unless the lease outlasts its 30-second limit, that delay and 5 seconds: a margin for up to 4 seconds of pause before sending and 1 second of clock difference.',
      },
      {
        property: 'Politeness per address',
        promise:
          'At most 5 requests a second to one IP address across the fleet, through a compare-and-set on the address record before each request, except addresses on the list of large shared networks. A reserved slot that is never used is simply lost. A host whose slot is more than 10 seconds away is released until then plus a random 0 to 10 seconds, so a crowded address does not get its hosts back all at once.',
      },
      {
        property: 'Robots.txt',
        promise:
          'A page is requested only if robots rules no older than 24 hours allow it, checked before each request, not only at the claim. A 4xx other than 429 for robots.txt means no rules; a 5xx, a 429 or no answer means no pages until a later session gets an answer.',
      },
      {
        property: 'Fetch at least once',
        promise:
          'A queued URL stays queued until a commit under the current epoch moves it, so it is fetched at least once until it succeeds, is disallowed, or is given up after 3 failed attempts, made harmless by the URL key and the epoch. Every failed request pushes that URL back by the retry backoff, so it cannot keep its host busy. A URL’s first failure always counts as an attempt, and a later one only when the host answered another URL successfully since that URL’s previous failure; a broken endpoint on a working host is given up after 3, while the URLs of a host with no successful answer for 7 days since its first failure wait under its weekly probe. A dead fetcher’s hosts return within about 2 minutes. A URL is fetched again within its recrawl interval only after a failed attempt or a lost lease.',
      },
      {
        property: 'Admission',
        promise:
          'A URL is admitted at most once, by a put conditional on its host and urlHash, in the same transaction as its host’s counts. Up to 1% of new URLs, as the filter nears its reserved 70 billion, are skipped by Bloom false positives.',
      },
      {
        property: 'Content',
        promise:
          'A body whose SHA-256 belongs to another URL with a stored object is not stored or parsed. Every committed page was named in a parse job before its commit, so it is parsed at least once, made harmless by the URL key, provided a job that reaches the dead-letter queue is redriven within 14 days of its first enqueue.',
      },
      {
        property: 'Traps',
        promise:
          'A host admits at most its cap of URLs, 100,000 by default and up to 5 million, plus at most 98 URLs from the one admission transaction that crosses the cap, and no link deeper than 16 hops from a seed is admitted.',
      },
      {
        property: 'Freshness',
        promise:
          'Over 28 days, 99% of recrawls of 6-hour pages are tried, with whatever answer, within 1 hour of their due time, counted from the sweeper’s requeues, with pages of hosts in backoff counted as late.',
      },
      {
        property: 'Links',
        promise:
          'Over 28 days, 99% of stored pages are parsed and their new links admitted within 15 minutes of being stored.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, and a strongly consistent query of a local secondary index returns every item committed before it started.',
      'Fetcher clocks agree within 1 second, and no fetcher pauses more than 4 seconds between checking its lease, which happens after the address slot is reached, and sending a request; together they fit the 5-second margin, and the 1 second added to nextAllowedAt covers the same clock difference between sessions.',
      'S3 returns an object to any read after its write has succeeded.',
      'SQS delivers each parse job at least once within its retention.',
      'Two different URLs do not share the first 16 bytes of their SHA-256.',
      'The list of large shared networks is kept current; hosts on it are bounded by their own host budgets.',
      'Only one sweeper task runs: its service is deployed with at most 100% and at least 0% of one task.',
    ],
    doesNotGuarantee: [
      'That every new URL is found: up to 1%, as the filter nears its reserved 70 billion, get a false positive from the Bloom filter and are skipped at that sighting and every later one.',
      'When a new URL is fetched. The frontier holds more new URLs than the fleet fetches, so class N always has a backlog, served oldest host first.',
      'Obeying a robots.txt change within less than 24 hours.',
      'After a crash, a delay that the last request’s own response would have raised: the next fetcher waits at least the delay in force when that request started. For example, a request that started under a 5-second delay with 40 seconds of lease left and took 25 seconds ends 15 seconds before the lease does; the next request can come 14 seconds after it with 1 second of clock difference, and at worst 10 seconds after a 4-second pause, not the 60 seconds its 25-second answer would have set.',
      'Politeness when pause and clock difference exceed the 5-second margin. A pause over 4 seconds can shorten the delay after a crash; an overlap with the next fetcher needs pause plus clock difference above 5 seconds plus the delay.',
      'An address budget for hosts on the list of large shared networks.',
      'Detecting near duplicates across different URLs. Only pages fetched in the same session are compared.',
      'That the stored copy shows every edit: a change of 3 bits or fewer of simhash counts as unchanged and is neither stored nor parsed, so a link added in such an edit is found only after a larger change.',
      'That a duplicate’s owner still has that content. The content record names the first URL seen with the bytes, even after that URL changes.',
      'That a dropped link is ever seen again. Links over a host’s cap are not added to the filter and come back only through a new sighting.',
      'Fetching URLs on a host whose firstFailAt is more than 7 days old. After a URL’s first failure, a later one counts as an attempt only if the host answered another URL since, so while it answers nothing each URL counts at most one attempt; they stay queued, retried at most every 2 hours (4 hours at the backoff cap) until firstFailAt is 7 days old, then the host is probed once a week, and they are not given up one by one.',
      'Keeping a URL that drew a 429 on three tries in a row while other URLs of its host succeeded: it is given up and checked again in 30 days.',
      'A single fetch and a single parse per due time: a crash or a lost lease repeats both.',
      'Noticing a change on a quiet page before its next visit, up to 30 days.',
      'New URLs during the loss of a zone. Crawling drops to about 3,080 requests a second until ECS replaces the tasks, recrawls first.',
      'Crawling during an outage of the frontier table: claims fail and nothing is fetched until it is back, though nothing is lost.',
    ],
  },
  failures: [
    {
      scenario: 'A fetcher task dies with 1,100 sessions open.',
      impact:
        'Pages in flight are not committed; their hosts wait until their leases end, at most about 2 minutes. Objects and parse jobs already sent stay and are parsed.',
      detection:
        'ECS RunningTaskCount and the task stop reason. Recrawl hosts waiting does not move for one task.',
      recovery:
        'Each host’s readyAt is its lease end, so the hosts return by themselves and are claimed with a new epoch; their URLs are still queued and are fetched again. ECS starts a replacement, which needs no state.',
    },
    {
      scenario: 'A fetcher stalls past its lease, then wakes up.',
      impact:
        'Another fetcher may already hold the host. The stalled one’s commit fails on the epoch, so its result is dropped; a stall shorter than the 5-second margin cannot make it overlap the next request.',
      detection: 'CommitsFenced in the fetchers’ metrics.',
      recovery:
        'It stops the session. The object and the parse job it sent are harmless: a different key, and links that are already known.',
    },
    {
      scenario: 'A host slows down, then answers 503 or 429.',
      impact:
        'Its delay grows with its response time, then the session ends and the host waits the larger of 1 minute doubling per level and Retry-After, at most 4 hours. Its pages go stale meanwhile; no other host is affected, since each session holds one connection.',
      detection: 'HostBackoffs; Refused everywhere if many hosts do it at once.',
      recovery:
        'Automatic: after the wait, a session tries again, starting with other URLs since the failing ones wait out a raised eligibleAt, and one with no errors sets the level back to 0. A URL that keeps failing while other URLs succeed is given up after 3 attempts. A host with no successful answer for 7 days since its first failure is probed weekly, and its URLs stay queued until it answers.',
    },
    {
      scenario: 'A host’s robots.txt answers 5xx.',
      impact:
        'No pages from that host. This is our choice under the robots standard, which also allows a cached copy while robots.txt is unreachable.',
      detection: 'RobotsUnreachable in the fetchers’ metrics.',
      recovery:
        'The host backs off like any failure; the next session after the wait requests robots.txt again, since no fresh rules were stored.',
    },
    {
      scenario: 'A site generates endless URLs.',
      impact:
        'It spends at most its cap of admitted URLs and their fetches at its own politeness rate; it cannot take other hosts’ sessions for longer than its delay allows.',
      detection: 'TrapsFrozen; a host’s admitted count at its cap in GET /hosts.',
      recovery:
        'Depth and shape limits stop each chain; the duplicate rate freezes the cap. An operator can raise the cap if the site is real.',
    },
    {
      scenario: 'A primary of the seen filter fails over.',
      impact:
        'For seconds, filter calls fail and parsers return their jobs. Replication is asynchronous, so the newest entries may be lost; those links read as new and their conditional puts fail harmlessly.',
      detection: 'ElastiCache failover event through SNS; ParseErrors.',
      recovery:
        'Automatic failover to the replica; jobs come back after their retry delay and are parsed.',
    },
    {
      scenario: 'The seen filter is down for hours or loses its data.',
      impact:
        'Parsing stops; jobs retry from 30 seconds doubling to 15 minutes, 50 tries over about 11.5 hours, while fetching continues. A standard queue allows about 120,000 messages in flight, so in a long outage most jobs wait unreceived and use fewer tries than that schedule; the 14 days of retention are the real bound. A filter that came back empty would send every link to the table as a conditional put, far above its warm throughput.',
      detection: 'Parse failing within minutes, then Parse late.',
      recovery:
        'Disable the parsers’ event source mapping, rebuild the filter from an export of the frontier table to S3, then enable it. Jobs that reached the dead-letter queue are redriven; the parse queue keeps jobs 14 days.',
    },
    {
      scenario: 'A page crashes the parser every time.',
      impact:
        'Its job retries; the 9 other jobs of its batch are returned with it and succeed in other batches. Parse limits of 5 seconds and 5,000 links turn most hostile pages into a counted skip instead.',
      detection:
        'Lambda Errors; the job reaches the dead-letter queue after 50 receives: Parse dead letters.',
      recovery: 'Fix the parser and redrive; the page is in S3, so nothing is fetched again.',
    },
    {
      scenario: 'The frontier table or one of its indexes throttles.',
      impact:
        'Claims, commits and admissions slow down. Nothing is lost: an unwritten commit leaves the URL queued, and a throttled index throttles writes to the table.',
      detection: 'Frontier throttled, from the throttle events of the table and its indexes.',
      recovery:
        'Raise warm throughput or the quota; look for a hot host key in WriteKeyRangeThroughputThrottleEvents.',
    },
    {
      scenario: 'The sweeper dies or is deployed.',
      impact:
        'Due URLs stay in the due index and run late. A deploy stops the old task before starting the new one: a gap of a couple of minutes.',
      detection: 'Sweeper behind from the probe within minutes; Fast pages late if it lasts.',
      recovery:
        'The new task drains the backlog at up to 4,000 URLs a second, about 1,640 above the normal rate. A 2-hour gap, about 17 million URLs, takes about 3 hours to clear.',
    },
    {
      scenario: 'S3 or SQS refuses writes.',
      impact:
        'Fetchers cannot store or hand off, so they do not commit; URLs stay queued and are fetched again later. A fetcher whose stores keep failing stops claiming for a minute to spare the sites. A store that fails for one URL while the fetcher’s other stores succeed is committed as a failed attempt of that URL, so a page S3 always refuses is given up after 3, like any failing URL.',
      detection:
        'Store errors, from the fetchers’ StoreErrors against Stored, within about 5 minutes. Parse late cannot see it, since Stored and ParsedOnTime fall together.',
      recovery: 'Automatic when the service answers; the leases bring back every host.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '7 of 21 fetcher tasks go; 14 keep 1,100 sessions each, about 3,080 requests a second. Recrawls stay on time, because sessions take only band-0 URLs while recrawl hosts wait; new URLs slow down. The seen filter’s primaries in that zone fail over.',
      detection:
        'ECS RunningTaskCount, NAT gateway metrics in that zone, ElastiCache failover events.',
      recovery:
        'ECS replaces the tasks in the healthy zones within minutes. DynamoDB, S3, SQS and Lambda are regional and keep going.',
    },
    {
      scenario: 'Many sites start refusing the crawler.',
      impact:
        'Fetches fail across hosts; each backs off, so crawling slows broadly. Often a sign of our own change: a new user agent, or pacing broken by a deploy.',
      detection: 'Refused everywhere, from the share of 403 and 429 answers.',
      recovery: 'Roll back the change; backoff recovers each host on its own.',
    },
  ],
  capacity: {
    assumptions: [
      '50 million hosts and 4 billion stored pages: 10 million on the 6-hour interval, 280 million near a week, 3.71 billion at 30 days, where every new page starts. About 6 billion URL records, about 2 billion of them queued new ones. A snapshot of today: the corpus grows by about 135 million pages a day.',
      'The fleet fetches 4,000 pages a second; recrawls take what they need and new URLs the rest.',
      'Outcomes: recrawls 60% unchanged (half of those answered 304), 35% changed, 5% failed; new URLs 85% new content, 10% exact duplicates, 5% failed.',
      'Pages: 50 KB on the wire on average over all fetches, 25 KB compressed when stored, 40 links each after in-page deduplication and the bounds, about 2.25% of them new.',
      'Sessions: 4 pages each on average, plus a robots.txt request in about 58% of them. One request slot is about 5 seconds: a 0.8-second fetch on average and the delay after it, about 4.2 seconds on average under the delay rule, mostly 5 times the response time, with some longer Crawl-delays.',
      'Planning figures, to confirm with a load test: 10 ms of CPU per request (TLS, decompression, hashes), 2.5 s fetch p95, about 120 ms to parse a page, 80,000 filter commands a second per node, URL records of about 600 bytes and host records of about 400.',
    ],
    estimates: [
      {
        label: 'Recrawls',
        value: 'about 2,360 a second',
        math: '10M × 4 a day + 280M ÷ 7 + 3.71B ÷ 30 = 40M + 40M + 123.7M = 203.7M a day; ÷ 86,400 ≈ 2,360/s.',
      },
      {
        label: 'Page fetches',
        value: '4,000 a second, about 10.4 billion per 30 days',
        math: '4,000 × 86,400 = 345.6M a day; × 30 ≈ 10.4B. New URLs: 4,000 − 2,360 = 1,640/s.',
      },
      {
        label: 'Recrawl growth',
        value: 'about 52 more recrawls a second for each day of crawling',
        math: 'New URLs committed as done or duplicate: 1,394 + 164 = 1,558/s × 86,400 ≈ 134.6M a day, all starting at 30 days; ÷ 30 ≈ 4.5M recrawls a day, ÷ 86,400 ≈ 52/s once they come due. At that pace the 1,640/s left for new URLs is used up in about 32 days (1,640 ÷ 52), so to keep it the fleet grows by about 1,560 fetches a second a month, about 39% of 4,000, or the 30-day ceiling is raised.',
      },
      {
        label: 'Requests to the web',
        value: 'about 4,580 a second',
        math: 'Robots.txt once a day per host: 50M ÷ 86,400 ≈ 580/s. 4,000 + 580 = 4,580.',
      },
      {
        label: 'Stored and parsed pages',
        value: 'about 2,220 a second',
        math: 'Changed recrawls 35% × 2,360 = 826; new content 85% × 1,640 = 1,394; 826 + 1,394 = 2,220. Unchanged 60% × 2,360 = 1,416, duplicates 10% × 1,640 = 164, failures 118 + 82 = 200, 5% of page fetches.',
      },
      {
        label: 'Links and new URLs',
        value: '88,800 checks a second, about 2,000 new',
        math: '2,220 × 40 = 88,800; × 2.25% ≈ 2,000. New URLs admitted minus new URLs fetched: 2,000 − 1,640 = 360/s, about 31M a day added to the backlog.',
      },
      {
        label: 'Sessions',
        value: '1,000 a second, about 22,900 open',
        math: 'Each session is about 4 pages and 0.58 robots requests: 4,580 ÷ 4.58 = 1,000/s. Each takes 4.58 × 5 s ≈ 23 s, so about 22,900 are open; 21 tasks × 1,100 = 23,100, which carry 23,100 ÷ 5 s ≈ 4,620 requests a second.',
      },
      {
        label: 'Fetcher fleet',
        value: '21 tasks of 4 vCPU at about 55%',
        math: '4,580 × 10 ms ≈ 46 vCPU of 84. Each task carries 1,100 sessions, about 220 requests a second, the same share of its CPU whatever the task count. After a zone: 14 × 1,100 = 15,400 sessions ÷ 5 s ≈ 3,080 requests/s, about 670 sessions a second, 390 of them robots requests and 2,690 pages, above the 2,360 recrawls need, provided sessions take only band-0 URLs while class-R hosts wait.',
      },
      {
        label: 'Connections',
        value: 'about 3,660 in flight, at most 23,100',
        math: '4,580 × 0.8 s ≈ 3,660. A session holds at most one request, so even if every host hung for its 30 seconds, connections stay at the 23,100 sessions, or 26 × 1,100 = 28,600 during a deploy, about 1,100 per task, far under a NAT address’s 55,000 per destination.',
      },
      {
        label: 'DNS',
        value: 'at most about 2,000 queries a second',
        math: 'At most one lookup per session, A and AAAA: 1,000 × 2 = 2,000; ÷ 21 tasks ≈ 95 per network interface, and about the same after a zone, since the rate per task does not change; under 1,024.',
      },
      {
        label: 'Downloads through NAT',
        value: 'about 1.6 Gbps inbound',
        math: '4,000 × 50 KB = 200 MB/s ≈ 1.6 Gbps, about 0.53 Gbps per zone, and about the same per remaining zone after a loss, since crawling drops by a third; under the 5 Gbps a NAT gateway starts at. Writes to S3 and DynamoDB take gateway endpoints and do not pass the NAT gateways.',
      },
      {
        label: 'Raw page storage',
        value: 'about 4.8 TB a day, 144 TB per 30 days',
        math: '2,220 × 25 KB = 55.5 MB/s; × 86,400 ≈ 4.8 TB; × 30 = 144 TB. 2,220 PUTs and 2,220 GETs a second, plus 164 HEADs for duplicates, spread over hash-named prefixes.',
      },
      {
        label: 'Frontier table writes',
        value: 'about 56,600 a second, 14 per page fetch',
        math: 'Counting each transactional item write twice, and as a margin the local index writes inside a transaction too, since they use the table’s capacity. Commits 4,000 × (URL 2 + host 2 + queue index 2) = 24,000; sweeps 2,360 × 6 ≈ 14,160; admissions 1,000 transactions a second of 2 URLs each, 4 for the URLs + 2 for the host + 4 for the queue index = 10 each, 10,000; address slots 4,580; claims 1,000 plus about 200 that lose the race, 1,200, and releases 1,000 on host records; robots records of about 2 KB, 580 × 2 = 1,160; renewals, about one for every second session of about 23 s, 500. Total ≈ 56,600, ÷ 4,000 ≈ 14.',
      },
      {
        label: 'Frontier table size',
        value: 'about 5 TB today, about 120 GB more each day',
        math: '6B URL records × 600 bytes = 3.6 TB; the queue index copies the roughly 2B queued ones, 1.2 TB; 50M robots records × 2 KB = 100 GB; 50M host records × 400 bytes = 20 GB: the due index, about 4B entries of about 100 bytes, 0.4 TB; the ready index holds only keys: about 5.3 TB. Admissions: 2,000/s × 600 bytes × 86,400 ≈ 104 GB a day, plus the queue index copy of the 360/s that join the backlog, about 19 GB: about 120 GB a day, about 45 TB a year. Content table: 4B rows of about 150 bytes, 0.6 TB, growing by 2,220 rows a second, about 29 GB a day.',
      },
      {
        label: 'Index writes',
        value: 'ready index about 6,600 a second, due index about 6,200',
        math: 'Ready: claims and releases each move readyAt, 2 writes each: 4,000; about 40% of admissions and half of sweeps find the host idle and add it: 400 and 1,180; renewals 500 × 2 = 1,000. Due: done commits set dueAt, 3,800; sweeps remove it, 2,360. Global index writes are counted once; the documented double cost of a transaction is for the items it writes.',
      },
      {
        label: 'Frontier reads',
        value: 'about 11,000 read units a second',
        math: 'Per session: host and robots records, 2; queue queries of up to 10 records of 600 bytes per band, about 5: 1,000 × 7 = 7,000. Address records read before each slot reservation, eventually consistent: 4,580 × 0.5 ≈ 2,290. Parsers’ host reads before admission, about 1,000 a second × 0.5 = 500, plus one read for every sighting of a link to a capped host, which is never added to the filter; even 10,000 such sightings a second would add 5,000, still under the 20,000 warmed. The sweeper’s host read before each requeue, 2,360 × 0.5 ≈ 1,180. ≈ 11,000, and the table is warmed to 20,000 reads a second.',
      },
      {
        label: 'Content table',
        value: 'about 2,380 writes a second',
        math: 'One conditional put per body that differs from the URL’s own: 1,394 + 164 + 826 = 2,384, failed ones included; 60% of the 4,000 a new on-demand table starts with.',
      },
      {
        label: 'Seen filter',
        value: '84 GB for a year of growth, about 14,800 commands a second per shard',
        math: '6B known + 2,000/s × 31.5M s ≈ 69B, sized for 70B. 70B × 9.6 bits ÷ 8 ≈ 84 GB, 14 GB, about 13 GiB, per shard of 6, about 66% of the 19.7 GiB a 26.32 GiB node leaves for data after its default 25% reserved memory; 1,024 keys of 68M items, about 82 MB each. 88,800 checks ÷ 6 = 14,800, about 19% of 80,000. Fill reaches 80% after about (56B − 6B) ÷ 173M a day ≈ 290 days.',
      },
      {
        label: 'Parsers',
        value: 'about 266 running of 500',
        math: '2,220 jobs ÷ 10 per batch = 222 batches a second × about 1.2 s = 266. At the cap: 500 ÷ 1.2 s × 10 ≈ 4,170 pages a second, enough to clear a backlog at about 1,950 above normal.',
      },
      {
        label: 'Worst catch-up',
        value: 'about 75,000 table writes a second',
        math: 'Parsers at their cap admit about 1.9 × the normal 10,000 = 18,800; the sweeper at 4,000/s adds 1,640 × 6 ≈ 9,840. 56,600 + 8,800 + 9,840 ≈ 75,200, under the 80,000 warmed. A fetcher deploy at the same time would add 5 tasks to 21, about 24% of the writes that follow sessions (24,000 + 4,580 + 1,200 + 1,000 + 1,160 + 500 = 32,440; × 5 ÷ 21 ≈ 7,700), about 82,900 in all: above the warmed 80,000, though under the 100,000 quota, so fetcher deploys are held while a catch-up runs.',
      },
      {
        label: 'Error budgets over 28 days',
        value: 'freshness 1% late; parsing 1% late; recrawl hosts 201 bad minutes',
        math: '40M 6-hour recrawls a day × 28 = 1.12B, 1% = 11.2M. 40,320 minutes × 0.5% ≈ 201.6.',
      },
    ],
    implications: [
      'The sites’ budgets bind before the hardware: a host gets one request at a time, so the fleet is sized in sessions, and priority is about how a host’s budget is spent.',
      'The frontier table is the heaviest component, at 14 writes per page: its per-table quota is raised from the default 40,000 to 100,000 write units a second and it is warmed to 80,000; the ready index is warmed to 15,000 and the due index to 20,000.',
      'Recrawls need 2,360 of the 4,000 fetches a second today, and each day of crawling adds about 52 a second, so the fleet must grow with the corpus, about 39% a month at today’s rate, or new URLs get less of it.',
      'The frontier table grows by about 45 TB a year and is never pruned here: removing given-up and gone URLs is out of scope, like page retention.',
      'A host’s records and its queue index share one partition, under 1,000 writes a second and 10 GB: the 5 million URL ceiling keeps a host at about 3 GB of records plus its queued ones.',
      'Fetchers: 21 tasks, 7 per zone, minimum healthy 100% and maximum 125%, so a deploy starts 5 new tasks, briefly about 24% more sessions, inside the warm throughput outside a catch-up. A stopping task stops claiming, finishes its requests and releases its hosts within its 60-second stop timeout; a fetcher loads no state, so a new one is ready at once. The sweeper deploys at most 100% and at least 0%, a gap of a couple of minutes.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'Seeds API',
        service:
          'An internal Application Load Balancer that serves only this API, with OIDC authentication of operators, in front of Amazon ECS on AWS Fargate: 2 tasks of 1 vCPU',
        why: 'Operators add seeds, read URL and host state, change caps and pause hosts. Its own load balancer keeps its errors apart from anything else.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount.',
      },
      {
        part: 'Frontier table',
        service:
          'Amazon DynamoDB, on-demand, point-in-time recovery on: host, robots, URL and address records; a local secondary index queue on queueKey with all attributes; a global index ready on readyClass and readyAt, keys only; a global index due on dueShard and dueAt with interval. Quota raised to 100,000 write units; table warmed to 80,000 writes and 20,000 reads a second, ready to 15,000, due to 20,000',
        why: 'Conditional writes are the claims, the fences and the address slots; one transaction changes a URL and its host’s counts together; the local index gives strongly consistent reads of a host’s queue.',
        watch:
          'WriteThrottleEvents and ReadThrottleEvents for the table and each global index, ThrottledRequests per operation, WriteKeyRangeThroughputThrottleEvents, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict and SuccessfulRequestLatency.',
      },
      {
        part: 'Content table',
        service: 'Amazon DynamoDB, on-demand, keyed by SHA-256',
        why: 'One conditional put per new body decides whether it is a duplicate, and a failed one returns the owner.',
        watch: 'ConsumedWriteCapacityUnits, ThrottledRequests and SuccessfulRequestLatency.',
      },
      {
        part: 'Fetchers',
        service:
          'Amazon ECS on AWS Fargate, 21 tasks of 4 vCPU and 8 GB, 7 per zone, minimum healthy 100%, maximum 125%, stop timeout 60 s; private subnets with one NAT gateway per zone and Elastic IP addresses; gateway endpoints for S3 and DynamoDB',
        why: 'Stateless: 1,100 sessions per task, async I/O, the request limits, the hashes and the commits. Fixed egress addresses are published with the user agent’s information page, so site owners can recognize the crawler.',
        watch:
          'ECS CPUUtilization, MemoryUtilization and RunningTaskCount; NAT gateway ErrorPortAllocation, PacketsDropCount, ActiveConnectionCount and BytesInFromDestination. Custom: requests by outcome, FastOnTime, Stored, StoreErrors, CommitsFenced, HostBackoffs, RobotsUnreachable, TrapsFrozen, RefusedShare.',
      },
      {
        part: 'DNS',
        service:
          'Amazon Route 53 Resolver at the VPC’s own address, plus the host record and memory in each fetcher',
        why: 'One lookup per session at most; every task has its own network interface on Fargate, so each gets its own 1,024 packets a second.',
        watch: 'Custom: DnsLookupErrors and DnsLookupLatency from the fetchers.',
      },
      {
        part: 'Page store',
        service: 'Amazon S3, one bucket, keys urlHash/leaseEpoch, encryption with S3-managed keys',
        why: 'Durable, cheap storage for raw pages, read by the parsers and by later processing. Hash-first keys spread requests over many prefixes.',
        watch:
          'Request metrics (once turned on for the bucket): PutRequests, GetRequests, 4xxErrors, 5xxErrors and FirstByteLatency; BucketSizeBytes daily.',
      },
      {
        part: 'Parse queue',
        service:
          'Amazon SQS standard queue, 9-minute visibility, 14 days of retention, redrive to a dead-letter queue after 50 receives, kept 14 days',
        why: 'Decouples network-bound fetching from CPU-bound parsing. A job that fails on a dependency is retried with backoff; 50 receives cover about 11.5 hours of an outage, and since a standard queue allows about 120,000 messages in flight, jobs beyond that wait unreceived and keep their tries.',
        watch:
          'ApproximateNumberOfMessagesVisible, ApproximateAgeOfOldestMessage and NumberOfMessagesSent; ApproximateNumberOfMessagesVisible on the dead-letter queue.',
      },
      {
        part: 'Parsers',
        service:
          'AWS Lambda in the VPC with an SQS event source mapping: batch size 10, partial batch responses, maximum concurrency 500, reserved concurrency 500, 2,048 MB, 90-second timeout',
        why: 'Scales with the queue up to a cap that protects the filter and the table. A job hit by a dependency error sets its own visibility with ChangeMessageVisibility, 30 seconds doubling to 15 minutes, before it is reported failed.',
        watch:
          'Errors, Throttles, Duration and ConcurrentExecutions. Custom: Parsed, ParsedOnTime, ParseErrors, Unparseable and LinksAdmitted.',
      },
      {
        part: 'Seen filter',
        service:
          'Amazon ElastiCache for Valkey 8.1 or later, cluster mode, 6 shards of a primary and a replica on cache.r7g.xlarge across zones, automatic failover, in-transit and at-rest encryption',
        why: 'Bloom filters as a native data type: BF.MEXISTS to check, BF.MADD to add, 1,024 non-scaling keys of about 82 MB, reserved for a year of admissions.',
        watch:
          'EngineCPUUtilization and CPUUtilization per node, DatabaseMemoryUsagePercentage, BloomFilterBasedCmds, BloomFilterBasedCmdsLatency, CurrConnections and ReplicationLag; failover events through an SNS topic.',
      },
      {
        part: 'Recrawl sweeper',
        service: 'Amazon ECS on AWS Fargate, one task of 4 vCPU, maximum 100%, minimum healthy 0%',
        why: 'Reads the 64 due shards in turn and moves due URLs back at up to 4,000 a second. A duplicate attempt would fail its condition anyway; one task keeps the rate cap one number. At the cap it makes about 8,000 table calls a second, a host read and a transaction per URL; 4 vCPU for that is a planning figure to confirm with a load test.',
        watch: 'ECS RunningTaskCount. Custom: Requeued and FastDue.',
      },
      {
        part: 'Queue-lag probe',
        service:
          'AWS Lambda in the VPC, run every minute by Amazon EventBridge Scheduler, timestamping each point with its scheduled minute rather than the time it ran',
        why: 'Every minute it reads the oldest entry of each class-R ready shard, whose readyAt restarts when a host moves into class R, and of each due shard, numbers that no fetcher or sweeper publishes about itself; once an hour it also runs BF.INFO on the 1,024 filter keys.',
        watch:
          'Custom: OldestRecrawlReadyLag and OldestDueLag, each the maximum over shards, and FilterFillPct hourly, the fullest key, all with no dimensions.',
      },
      {
        part: 'Security',
        service: 'IAM roles per part, VPC security groups, AWS CloudTrail',
        why: 'Fetchers write only their S3 prefix and the parse queue; parsers read S3 and write URL and host records; only the API changes host settings. Fetchers refuse private, loopback and link-local addresses, the container metadata address included, after every lookup and redirect. Pages are untrusted input: no scripts run, and bodies and parse time are capped.',
        watch: 'CloudTrail events for role and policy changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is measured by a source other than the component it watches: freshness by the sweeper and the fetchers, backed by the probe; parsing by the fetchers and the parsers.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'A DynamoDB partition takes 1,000 write units and 3,000 read units a second. A transactional write costs two writes per item, canceled transactions included, and TransactWriteItems takes up to 100 items in up to 4 MB, each item only once.',
      'A failed conditional write still consumes write units. ReturnValuesOnConditionCheckFailure returns the item without a second read.',
      'The default on-demand quota is 40,000 read and 40,000 write request units a second for a table and for each of its global indexes, adjustable. A new on-demand table starts at 4,000 writes and 12,000 reads a second; warm throughput raises that ahead of load.',
      'A local secondary index must be created with the table, can be read with strongly consistent queries, and keeps each partition key value, here a host, within 10 GB across the table and the index and in one partition.',
      'A global secondary index is eventually consistent; changing its key attribute costs two index writes, and an index short of capacity throttles writes to its table. A Query returns at most 1 MB per page.',
      'An item is at most 400 KB. Export to S3 needs point-in-time recovery, which is on.',
      'Each network interface can send at most 1,024 packets a second to the Route 53 Resolver at the VPC address, including metadata and time queries, and the limit cannot be raised.',
      'A NAT gateway starts at 5 Gbps and scales to 100 Gbps; each of its addresses supports up to 55,000 simultaneous connections to each unique destination.',
      'S3 supports at least 3,500 PUT and 11,000 GET or HEAD requests a second per partitioned prefix and scales prefixes gradually, with 503 Slow Down while it does.',
      'S3 user-defined metadata is limited to 2 KB, within a PUT request header of at most 8 KB, so response headers are stored in the object, not as metadata.',
      'An SQS message is at most 1 MiB; parse jobs are under 2 KB. Visibility can be set per message with ChangeMessageVisibility up to 12 hours; retention is at most 14 days, and a dead-letter message keeps its first enqueue time.',
      'ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted, so the parse queue’s age is blind to retrying jobs; Parse failing covers them.',
      'A standard queue allows about 120,000 messages in flight; beyond that, long polls simply return no messages.',
      'SQS metrics arrive once a minute, and a queue that has been idle can take up to 15 minutes to report again; the dead-letter queue is idle, so its alarm can lag that much.',
      'A Lambda SQS event source mapping’s maximum concurrency is between 2 and 1,000 and should not exceed the function’s reserved concurrency; it scales up by up to 300 concurrent invocations a minute. The account’s default concurrency is 1,000.',
      'ElastiCache supports Bloom filters from Valkey 8.1; one Bloom object is limited to 128 MB. Replication is asynchronous, metrics are per node, nodes with 4 or more vCPUs are watched by EngineCPUUtilization, and failover events come through SNS. A non-scaling Bloom filter rejects new items once it reaches its capacity; BF.INFO reports its capacity and the number of items inserted.',
      'EventBridge Scheduler runs a schedule with a precision of one minute.',
      'ECS maximumPercent caps a service’s running and pending tasks during a deployment, rounded down, and minimumHealthyPercent rounds up.',
      'A CloudWatch alarm reads more data points than its evaluation periods, the evaluation range, so a delay caused by missing data is written here as a few minutes, or a few hours for the hourly filter fill; alarms on AWS/DynamoDB metrics read FILL(metric, 0) through metric math, since throttle metrics have points only in minutes with a throttle.',
    ],
  },
  slos: [
    {
      objective: 'Fast pages fresh',
      target: '99% of recrawls of 6-hour pages tried within 1 hour of their due time, over 28 days',
      measure:
        'FastDue, counted by the sweeper each time it moves a 6-hour URL back into its queue, and FastOnTime, counted by a fetcher when the commit that removes the URL’s requeuedDueAt, conditional on it existing, lands within an hour of that due time, whatever its outcome: a page, a 304, a duplicate, a 404 or 410, a URL that robots.txt now disallows, or a failed attempt, since a site that answers 5xx or times out is not the crawler being late. Late is FastDue minus FastOnTime. Both counts come from conditional writes that succeed once per due time. A URL whose host is in backoff, that waits behind the host’s delay, or that is not tried within the hour counts as late. Counted per window, a fetch that lands in the hour after its requeue balances out in steady traffic.',
    },
    {
      objective: 'Pages parsed',
      target:
        '99% of stored pages parsed and their new links admitted within 15 minutes, over 28 days',
      measure:
        'Stored, counted by the fetchers when a parse job is sent, and ParsedOnTime, counted by the parsers when a job finishes within 15 minutes of its SentTimestamp; late is Stored minus ParsedOnTime. A job that waits, retries or reaches the dead-letter queue counts as late. A standard queue can deliver a job twice; that rare second count can hide one late page.',
    },
    {
      objective: 'Recrawl hosts claimed',
      target:
        '99.5% of minutes with no class-R host waiting more than 2 minutes past its ready time, over 28 days',
      measure:
        'OldestRecrawlReadyLag, published every minute by the probe: the oldest readyAt among the 128 class-R shards of the ready index, measured from now. A host that moves from class N to R gets readyAt = now, so the lag starts when recrawl work arrives, not with the host’s older class-N backlog. It does not depend on any fetcher, so a dead fleet shows as a growing lag. A minute without a value counts as bad.',
    },
  ],
  alarms: [
    {
      name: 'Recrawl hosts waiting',
      metric:
        'Custom, from the probe, read as FILL(OldestRecrawlReadyLag, 999) through metric math so that each minute without a value becomes a point of 999 s; the probe stamps each point with its scheduled minute, so a late run does not leave a gap or fill two minutes: above 60 s for 5 consecutive 1-minute periods, or above 120 s in 2 of the last 360 1-minute periods',
      meaning:
        'Fetchers are dead, stuck or throttled, or have fallen behind recrawl work. 60 s is tighter than the objective’s 2 minutes. Without a page, at most 1 minute in any 360 is bad, at most 112 in 28 days against the 201 the objective allows. A dead probe pages too: each missing minute is filled as 999 s, a real breaching point, so even isolated gaps count, as they do in the objective; a point that arrives late is briefly read as 999, which errs toward paging. It returns to OK once both clauses read under their thresholds, which for the slow clause means up to 6 hours after its second bad minute.',
    },
    {
      name: 'Sweeper behind',
      metric:
        'Custom, from the probe: OldestDueLag above 10 minutes for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Due URLs are not going back into their queues: the sweeper is dead, throttled or slow. A deploy gap of a couple of minutes stays under 10. It pages long before 6-hour pages reach their 1 hour of slack, and returns to OK a few minutes after the lag is under 10 minutes. Missing data matters here only as total silence: if the probe stops, the alarm fires a few minutes after its points stop arriving; an isolated missing minute is bridged by the evaluation range and does not fire it, which is acceptable because no objective counts this lag minute by minute.',
    },
    {
      name: 'Fast pages late',
      metric:
        'Custom: (FastDue − FILL(FastOnTime, 0)) / FastDue above 5% in 2 consecutive 1-hour periods, or above 0.5% over a 6-hour period; missing data counts as breaching',
      meaning:
        '6-hour pages are fetched late: hosts in backoff, a fleet too small for recrawls, or a lasting outage. The slow clause keeps every 6-hour period at or under 0.5% late, half the 1% the objective allows. FastDue is published every minute while the sweeper runs, so a missing hourly value means the sweeper has been gone for that whole hour; missing data then fires this alarm a few hours after FastDue stops, while Sweeper behind reports it within minutes. Isolated gaps cannot occur in hourly sums of a metric published every minute. It returns to OK once both clauses read under their thresholds.',
    },
    {
      name: 'Parse late',
      metric:
        'Custom: (Stored − FILL(ParsedOnTime, 0)) / Stored above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; missing data counts as not breaching',
      meaning:
        'Pages wait for parsing: parsers throttled or failing, the seen filter or the table unavailable. With every parser dead, ParsedOnTime reads 0 and the ratio is 100%. When nothing is stored, the ratio is 0 over 0 and has no value, so this alarm stays quiet: Store errors and Recrawl hosts waiting cover that. The slow clause keeps every 6-hour period at or under 0.5%, half the budget. It returns to OK once both clauses read under their thresholds.',
    },
    {
      name: 'Parse failing',
      metric:
        'Custom, from the parsers: ParseErrors / (Parsed + ParseErrors) above 5% for 5 consecutive 1-minute periods; both counts are published every minute, zeros included, while a parser runs, and missing data counts as not breaching',
      meaning:
        'Parsers fail on a dependency or a bug. This is the alarm that sees retrying jobs, which the queue’s age leaves out after their third receive. It returns to OK a few minutes after the error share is under 5%.',
    },
    {
      name: 'Store errors',
      metric:
        'Custom, from the fetchers: StoreErrors / (Stored + StoreErrors) above 5% for 5 consecutive 1-minute periods; both counts are published every minute, zeros included, while a fetcher runs, and missing data counts as not breaching',
      meaning:
        'S3 or SQS refuses the fetchers’ writes, so pages are fetched but not committed and come back later. Parse late cannot see this, because Stored falls with ParsedOnTime. It pages within about 5 minutes, long before 6-hour pages use their hour of slack or Fast pages late reads 2 bad hours. Silence means no fetcher is running, which Recrawl hosts waiting reports. It returns to OK a few minutes after the share is under 5%.',
    },
    {
      name: 'Parse dead letters',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the parse dead-letter queue, Maximum over 5 minutes; missing data counts as not breaching',
      meaning:
        'A job gave up after 50 receives. A ticket: fix the cause and redrive before 14 days from the job’s first enqueue, which after a long outage can be soon, since the message keeps that first enqueue time. The queue is idle, so the alarm can lag by up to 15 minutes. It returns to OK once the queue is emptied by the redrive.',
    },
    {
      name: 'Frontier throttled',
      metric:
        'DynamoDB WriteThrottleEvents and ReadThrottleEvents on the frontier table and on each global index, each read as FILL(metric, 0) through metric math and combined with MAX, above 0 in 3 of 5 1-minute periods',
      meaning:
        'Claims, commits or admissions are throttled: load above the warm level, a hot host key, or an index short of capacity, which throttles its table. It returns to OK when a few minutes pass without throttles.',
    },
    {
      name: 'Seen filter strained',
      metric:
        'ElastiCache EngineCPUUtilization above 70% for 10 consecutive 1-minute periods, one alarm per node in a composite alarm, or the probe’s FilterFillPct, the fullest key’s items inserted over its capacity from BF.INFO, above 80% in 2 of 2 hourly periods, read as FILL(FilterFillPct, 100) so an hour without a value is a breaching point, and a point that lands late cannot alone open a ticket; failover events from the SNS topic notify the on-call channel',
      meaning:
        'The filter nears its command rate, or its keys near the 70 billion URLs they were reserved for, about 290 days after creation at today’s rate. A ticket: add shards, or build next year’s filter from an export of the frontier table. Full keys would reject new links and make parsing fail. It returns to OK once every node and the fill are under their thresholds.',
    },
    {
      name: 'Refused everywhere',
      metric:
        'Custom, from the fetchers: RefusedShare, the share of requests answered 403 or 429 across all hosts, above 10% for 15 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Many sites refuse us at once, more often our fault than theirs: a new user agent, a pacing bug after a deploy, or our addresses on a block list. Dead fetchers publish nothing, which Recrawl hosts waiting covers. It returns to OK a few minutes after the share is under 10%.',
    },
    {
      name: 'Egress port errors',
      metric:
        'NAT gateway ErrorPortAllocation read as FILL(metric, 0), above 0 in 3 of 5 1-minute periods, one alarm per gateway',
      meaning:
        'A gateway ran out of ports to a destination, often one shared address that many hosts resolve to. A ticket: add addresses to the gateway or lower the sessions per task. It returns to OK when a few minutes pass without errors.',
    },
  ],
  evolution: {
    mvp: 'One table keyed by host with its queue index and ready index, the host lease with its epoch, robots records, a fixed delay, S3 for raw pages, the parse queue, a Bloom filter in front of the conditional put, and the sweeper. Present from day one because they are hard to add once billions of records exist: the host as the key, urlHash from one normalization library, the lease epoch in every write and in object keys. Left out at first: address budgets, the adaptive delay, the two ready classes (one class is enough until a backlog of new URLs builds up), simhash, the duplicate-rate trap rule and the probe.',
    atScale: [
      'At 10x, 46,000 requests a second: the frontier table would take about 560,000 writes a second. Commits move to one transaction per session instead of per URL, and host queues move into frontier servers that own hosts by hash, with DynamoDB kept as the durable record of URL state.',
      'At 10x, the corpus grows by about 1.4 billion pages a day of new URLs, and recrawls grow with it: the fleet and the 30-day ceiling have to be planned together, or new URLs get a shrinking share.',
      'At 10x, a year of admissions at 20,000 a second is about 630 billion URLs, a filter of about 760 GB on about 55 shards, and raw storage reaches about 1.4 PB per 30 days, so the retention job becomes part of the design.',
      'At 100x, fetchers run in several Regions near the hosts they crawl, each owning a set of hosts, and parsing follows the pages.',
    ],
    firstBottleneck:
      'The frontier table: 14 writes per page fetch, already above the default per-table quota. Its write rate grows with the fetch rate, while every other part grows more slowly or only in storage.',
    avoided: [
      'Frontier servers with in-memory queues. Faster per operation, but they need ownership, fencing and rebuilds; worth it at about 10x, when the table’s writes cost more than running them.',
      'A shared rate limiter on the fetch path. The host lease already enforces one request at a time without a component that can stop all fetching.',
      'A search for near duplicates across all pages. Exact hashes catch copies; simhash within a session catches traps. Worth it when later processing needs clusters of near copies.',
      'An outbox for the parse job. Sending the job before the commit and letting the lease repeat a lost fetch covers the gap.',
      'A queue per host in SQS. Millions of queues for what one index over the host’s records already gives.',
      'A browser fleet for pages that need scripts. Out of scope; worth it if important sites show their content only that way.',
      'Routing around blocks with other addresses. A block is the site’s answer.',
    ],
  },
};
