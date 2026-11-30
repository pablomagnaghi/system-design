import type { Design } from '../types';

export const newsAggregator: Design = {
  slug: 'news-aggregator',
  title: 'News aggregator',
  summary:
    'Collect fresh articles from 50,000 known publisher feeds within minutes: poll each feed at its own pace inside a budget per publisher, take pushes where offered, store each article once under a hash of its canonical URL, fold syndicated copies and cluster coverage into stories through a search index, rebuild 500 ranked pages a minute as files behind a CDN, and check every listed article against the table on each build, so a retraction leaves every page within minutes.',
  difficulty: 'Medium',
  minutes: 18,
  requirements: {
    functional: [
      'Ingest new articles from a curated list of 50,000 publisher feeds, each polled at a pace that follows how often it publishes; 5,000 of them also push to us.',
      'Treat the same article seen again, through another poll, a push or a different link, as one article, and fold syndicated copies of a wire story into the original.',
      'Group the coverage of one event by many outlets into one story. Each article belongs to at most one story at a time.',
      'Show ranked stories on 500 pages, one per category and region, each linking out to the publishers, and a story page that lists its articles by outlet.',
      'Readers follow categories and sources, hide sources and pick a home region. The home page is the reader’s shared pages merged on the device.',
      'Publishers correct and retract their articles, and the trust and safety team can take an article down.',
    ],
    nonFunctional: [
      '50,000 feeds on 20,000 publisher domains, about 80 polls a second. 2 million new articles a day, 23 a second on average, 70 at peak and up to 200 a second for a quarter of an hour when big news breaks.',
      '100 million readers a day and about 1 billion requests, about 50,000 a second at peak and 500,000 a second in a breaking news spike, almost all answered by the CDN.',
      'Politeness: each publisher domain has a budget of requests a minute, 30 by default and up to 300 by agreement, spread over the minute. Every request has a 10-second limit, a failing feed backs off up to 6 hours, and a Retry-After pauses the whole domain. One publisher that hangs can hold at most 50 of the 200 fetch workers, and 100 in a catch-up after the fetchers stall.',
      'Freshness: 99% of new articles are in a story within 60 seconds of being stored, over 28 days, and 99% of the page rewrites due every minute happen. An article from a feed with a 1-minute interval is on its pages within about 6 minutes of being published.',
      'Retractions and corrections reach every page within about 3 minutes of being stored, 3 and a quarter at worst, while the page builder runs.',
      'Every article is processed at least once, made harmless by its id, a hash of its canonical URL.',
      'Reader requests at the edge: 99.9% without a 5xx, over 28 days. Read API: 99.9% answered within 300 ms and without a 5xx, over 28 days.',
      'Losing one of three Availability Zones keeps every objective.',
    ],
    outOfScope: [
      'Discovering new sources by crawling the open web. The feed list is curated.',
      'Fetching article pages or hosting full text. The design works from what feeds and pushes carry: title, summary, link, time and category, and readers click through.',
      'Thumbnails. A production version would copy each image once into its own storage behind the CDN.',
      'Per-reader ranking or per-reader feeds, search over articles, comments and ads.',
      'Sign-in. An identity service issues the reader tokens the Read API checks.',
      'Story pages older than 30 days, and translation.',
      'More than one Region.',
    ],
  },
  entities: [
    {
      name: 'Domain',
      description:
        'One per publisher domain: the budget in requests a minute (30 by default, up to 300 by agreement) and blockedUntil, set from a Retry-After.',
    },
    {
      name: 'Source',
      description:
        'One per feed: sourceId, domain, feed URL, mode (poll or push, with pollUntil for a push feed that is being polled for a day), default category and region, a quality tier (A, B or C), interval (1, 5, 30 or 120 minutes), nextPollAt, a due shard, claim (plus 1 on every claim), startedClaim (the last claim a fetcher started), doneClaim (the last claim whose result was recorded), attempts (polls started since the last result), failures, the ETag and Last-Modified of the last full answer, lastPolledAt, the gaps between its last 10 new items, and for push feeds the WebSub hub, the lease end and a reference to the shared secret.',
    },
    {
      name: 'Article',
      description:
        'articleId (128 bits of SHA-256 of the canonical URL), canonical URL, sourceId, domain (the publisher domain of the source that stored it), title, summary, the publisher’s time, firstSeenAt, observedAt (the fetch time of the copy stored), contentHash, rev (plus 1 on every write by anyone), storyId (set once), dupOf, category, region, language, status (live or retracted), a takedown flag, purgePending and expiresAt, 30 days after firstSeenAt. About 1 KB.',
    },
    {
      name: 'Story',
      description:
        'storyId (the articleId of the article that started it), createdAt, status (active or merged), mergedInto, absorbed (the stories merged into it) and ver (plus 1 on every merge that touches it). Its ranking numbers live in the story index and are written only by the page builder: importance, the set of outlets by tier, latest and first article times, categories, region shares, the lead and up to four more outlets.',
    },
    {
      name: 'Page',
      description:
        'A file in S3, pages/{region}/{category}.json, rewritten every minute: builtAt, buildSeq and up to 100 ranked stories, each with its title, the lead link and outlet, up to four more outlets, the number of outlets and the first and latest article times. About 60 KB, 15 KB compressed.',
    },
    {
      name: 'Reader profile',
      description:
        'readerId, home region, followed categories (up to 20), followed sources (up to 50), hidden sources (up to 200) and version. Under 4 KB.',
    },
    {
      name: 'Jobs',
      description:
        'Queue messages: a poll job (sourceId, claim, slot time, notAfter 10 seconds after the slot) and a process message (articleId, rev), one per change in the articles table’s stream.',
    },
  ],
  api: [
    {
      method: 'GET',
      path: '/pages/{region}/{category}.json',
      description:
        'The ranked stories of one page, the same for every reader, served by the CDN from S3. The file carries Cache-Control max-age=10, s-maxage=30, stale-if-error=0. The whole list is one file, so scrolling never shifts; a refresh fetches the next build.',
    },
    {
      method: 'GET',
      path: '/stories/{storyId}',
      description:
        'The live articles of a story, newest first and grouped by outlet, from the Read API, cached 30 seconds at the CDN. A story that was merged answers 301 to the story it joined.',
    },
    {
      method: 'GET',
      path: '/me/profile',
      description:
        'The reader’s profile, never cached at the CDN. The app keeps it, opens on the stored copy and reads it again at most once an hour, at a random moment of the hour rather than on opening, so a rush of arrivals does not become a rush of profile reads; a change made on another device can take an hour or more to appear. The read is eventually consistent, so one made right after a PUT can return the previous version; the app keeps the version the PUT answered.',
    },
    {
      method: 'PUT',
      path: '/me/profile',
      description:
        'Body: region, follows and hides, with If-Match: version. A write conditional on that version answers 200 with the new version; a mismatch answers 412, unless the stored profile already equals the body, as it does when a retry follows a write that succeeded, and then it answers 200.',
    },
    {
      method: 'POST',
      path: '/ingest/{sourceId}',
      description:
        'Partner push: one or more items, signed with HMAC-SHA256 over the body and a timestamp under the source’s secret, refused if the timestamp is more than 5 minutes off. Answers 204 only after every item is stored. A repeat finds the same articles by id and changes nothing.',
    },
    {
      method: 'POST',
      path: '/websub/{sourceId}',
      description:
        'WebSub content delivery: the updated feed, signed by the hub with the subscription secret, handled like a partner push. A GET on the same path answers the hub’s verification only for a subscription we asked for.',
    },
    {
      method: 'POST',
      path: '/ingest/{sourceId}/retractions',
      description:
        'Body: url. The publisher retracts one of its articles; the article turns retracted with a write conditional on its being live and belonging to the caller’s domain. Repeating it answers 204 again; an article of another publisher answers 403; a retraction for an article not yet stored answers 404, so the publisher sends it again.',
    },
    {
      method: 'internal',
      path: 'POST /admin/takedowns',
      description:
        'Body: articleId, reason. Called only by the trust and safety role, with IAM authorization. Sets the article retracted with the takedown flag, conditional on the article existing and the flag not being set yet, which also adds a CDN invalidation; a repeat answers 200 and an unknown articleId answers 404.',
    },
  ],
  dataFlow: [
    'Every minute the poll scheduler claims the feeds due in the next minute with a conditional write, at most each domain’s budget, and queues each with a delay that places it in its own slot of that minute.',
    'A fetcher sends a conditional GET. A changed feed’s items are canonicalized and stored with a write conditional on the article not existing; the feed’s validators are recorded last. Push receivers store pushed items the same way.',
    'The articles table’s stream carries every change to a relay, which queues it for the processor. The processor folds near duplicates by fingerprint, assigns each new article to a story through a similarity query on the article index, and indexes the article at its rev.',
    'Every minute the page builder recomputes the stories touched since its last build, ranks the 500 pages from the story index, checks every listed article against the table and writes each page as a file to S3.',
    'Readers get pages from the CDN, with Origin Shield in front of S3; story pages come from the Read API through the same CDN. The app merges its region’s pages with the reader’s profile.',
    'A retraction turns the article retracted in the table, and the next build leaves it out of every page; a takedown also invalidates the pages at the CDN.',
  ],
  highLevel: {
    label: 'From a publisher feed to a reader page within minutes',
    intro:
      'Follow a new article from a publisher feed into the articles table, through deduplication and clustering into a story, onto the pages rebuilt every minute, and out through the CDN to readers. The design grows a piece at a time: a poll pace per feed and a budget per publisher, conditional requests and an id from the canonical URL, push where publishers offer it, a publisher that hangs, fingerprints for syndicated copies, stories through a similarity query, pages built as files, the CDN, a breaking story that overwhelms the first version and the change that fixes it, and retractions. In the ingest stages the numbers above the diagram are labelled; in the reader stages they are readers online, requests a second at the CDN, the p95 at the edge and the share of 5xx. Numbers are illustrative. Press play, or step through the stages.',
    lanes: { top: 'Ingest and cluster', bottom: 'Serve readers' },
    nodes: [
      {
        id: 'publishers',
        title: 'Publishers',
        detail: '20,000 domains',
        column: 0,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'scheduler',
        title: 'Poll scheduler',
        detail: 'Sources, budgets',
        column: 0,
        row: 'middle',
      },
      { id: 'fetchers', title: 'Fetchers', detail: 'Conditional GET', column: 1, row: 'top' },
      {
        id: 'push',
        title: 'Push receiver',
        detail: 'WebSub, partners',
        column: 1,
        row: 'middle',
        appearsAt: 2,
      },
      {
        id: 'store',
        title: 'Article tables',
        detail: 'Articles, stories',
        column: 2,
        row: 'top',
        appearsAt: 1,
      },
      {
        id: 'processor',
        title: 'Processor',
        detail: 'Dedup, cluster',
        column: 3,
        row: 'top',
        appearsAt: 4,
      },
      {
        id: 'index',
        title: 'Article index',
        detail: 'Search, stories',
        column: 4,
        row: 'top',
        appearsAt: 4,
      },
      {
        id: 'api',
        title: 'Read API',
        detail: 'Stories, profiles',
        column: 2,
        row: 'middle',
        appearsAt: 7,
      },
      {
        id: 'builder',
        title: 'Page builder',
        detail: 'Every minute',
        column: 3,
        row: 'middle',
        appearsAt: 6,
      },
      {
        id: 'readers',
        title: 'Readers',
        detail: 'Apps and web',
        column: 1,
        row: 'bottom',
        appearsAt: 7,
      },
      { id: 'cdn', title: 'CDN', detail: '30 s per layer', column: 2, row: 'bottom', appearsAt: 7 },
      {
        id: 'pages',
        title: 'Page files',
        detail: '500 in S3',
        column: 3,
        row: 'bottom',
        appearsAt: 6,
      },
    ],
    edges: [
      ['scheduler', 'fetchers', 'due'],
      ['fetchers', 'publishers', 'GET'],
      ['publishers', 'push'],
      ['fetchers', 'store', 'put'],
      ['push', 'store'],
      ['store', 'processor'],
      ['processor', 'index', 'doc'],
      ['index', 'builder', 'rank'],
      ['store', 'builder'],
      ['builder', 'pages', 'PUT'],
      ['readers', 'cdn'],
      ['cdn', 'pages'],
      ['cdn', 'api', 'miss'],
      ['api', 'store', 'read'],
    ],
    stages: [
      {
        title: 'Poll each feed at its own pace',
        narration:
          'Each of the 50,000 feeds has an interval of 1, 5, 30 or 120 minutes, the smallest step at or above half the average gap between its last 10 new items, and 120 minutes when half the gap is longer than that; a feed with fewer than two new items so far has no gap and starts at 30 minutes: a wire service that publishes every couple of minutes is polled about every minute, a weekly blog every 2 hours. A feed’s result lands after its slot, so one whose slot falls at or after second 30 is recorded after the next pass has run and waits one more minute: a 1-minute feed is polled every 1 to 2 minutes. That comes to 2,000 + 10,000 + 18,000 + 20,000 feeds and about 80 polls a second. Every minute, at second 30, the scheduler plans the next minute. It reads the feeds due by that minute’s end from a due index, gives each publisher domain at most its budget of slots, spread evenly over the minute and never earlier than a feed’s due time, and claims each feed with a conditional write that moves its due time 5 minutes ahead and adds 1 to its claim number. A feed whose attempts already reached 3 is parked instead: due 6 hours later, with attempts reset to 0. It queues each job with a delay equal to its slot minus the send time, so a publisher sees an even rate.',
        tradeoff:
          'Polling every feed every minute is simple and costs 830 polls a second, ten times as many, most of them answered "nothing new", and publishers notice. Adaptive intervals cost a little bookkeeping, and a quiet feed that suddenly gets busy is caught one interval late. The claim is both the lock and the retry timer: only one write can move a given due time, and a job that is lost lets the feed come due again 5 minutes later.',
        nodes: ['scheduler', 'fetchers'],
        travel: [['scheduler', 'fetchers', 'due']],
        short: 'Adaptive poll',
        metrics: {
          custom: [
            { label: 'Polls', value: '80/s' },
            { label: 'Feeds', value: '50,000' },
            { label: 'Largest budget', value: '300/min' },
          ],
        },
        load: { scheduler: 10, fetchers: 16 },
      },
      {
        title: 'Ask only for what changed, and store each URL once',
        narration:
          'A fetcher receives the job at its slot and drops it unfetched if it arrives more than 10 seconds late or its domain is under a Retry-After. Otherwise it records that it started this claim, with a write that adds 1 to attempts only if the claim is still current and not yet started, and sends a GET with the feed’s ETag and Last-Modified. About 80% of polls answer 304 Not Modified, a few hundred bytes. For a changed feed it canonicalizes each item’s link (lowercase host, no fragment, no tracking parameters, the publisher’s own redirect wrapper removed by the source’s rule) and hashes it into articleId. One batch read finds which ids exist; a new one is stored with a write conditional on its not existing, and a known one whose title or summary changed is updated as a correction. Only after every item is stored does the fetcher record the feed’s new validators and next due time, so a crash before that makes the next poll download the feed again and find the same ids.',
        tradeoff:
          'Downloading every feed in full and passing every item on would make the expensive steps reprocess the same article on every poll. Conditional requests and an id from the canonical URL make a repeat cost one read, and the order of the writes turns a crash into a repeat rather than a gap. The id misses the same text under different URLs, which the fingerprint step handles.',
        nodes: ['publishers', 'fetchers', 'store'],
        travel: [
          ['fetchers', 'publishers', 'GET'],
          ['fetchers', 'store', 'put'],
        ],
        short: 'Fetch + store',
        metrics: {
          custom: [
            { label: 'Polls', value: '80/s' },
            { label: 'Not modified', value: '80%' },
            { label: 'New articles', value: '23/s' },
          ],
        },
        load: { fetchers: 16, store: 7 },
      },
      {
        title: 'Take push where publishers offer it',
        narration:
          '5,000 feeds push: large publishers through a partner API that signs each request, others through a WebSub hub that delivers the updated feed. The push receiver checks the signature and stores the items with the same conditional writes as a poll, and answers 2xx only after all of them are stored, so a sender that sees an error sends again. A push feed is still polled every 2 hours as a safety net, which also renews its WebSub lease when it ends within a day. If that poll stores an item more than 5 minutes old that push never delivered, the feed goes back to adaptive polling for 24 hours; a younger one may just be ahead of its push.',
        tradeoff:
          'Push brings articles within seconds and saves polls, and only some publishers offer it, and a hub can drop deliveries or a lease can lapse. The safety poll costs 12 requests a day per feed and bounds a lost push to about 2 hours. About 30% of new articles arrive this way.',
        nodes: ['publishers', 'push', 'store'],
        travel: [
          ['publishers', 'push'],
          ['push', 'store'],
        ],
        short: 'Push',
        metrics: {
          custom: [
            { label: 'Pushing feeds', value: '5,000' },
            { label: 'Pushed', value: '30%' },
          ],
        },
        load: { push: 5, store: 7 },
      },
      {
        title: 'A publisher hangs, and is backed off',
        narration:
          'In the first version a poll waited up to 30 seconds and was tried three times at once. Then a large publisher, domain w9 with 120 feeds polled every minute and 180 every 5 minutes, stopped answering: 2.6 polls a second, three tries each, held for 30 seconds, is 234 workers, more than the 200 the fetchers may run, and every other publisher’s polls waited behind them. Now every request has a 10-second limit and no immediate retry. A failed poll sets the feed due again after its interval times 2 to the number of failures in a row, up to 6 hours, and a 429 or 503 with Retry-After pauses the whole domain until then, up to 24 hours, through a write that only moves blockedUntil forward; fetchers check it before every request. A feed with 3 polls started and no result is parked for 6 hours.',
        tradeoff:
          'Retrying at once feels like resilience and is a flood aimed at a publisher that is already struggling. The budget and the 10-second limit bound what one domain can hold: its budget a second times 10 seconds, at most 300 ÷ 60 × 10 = 50 of 200 workers, or 100 in a catch-up after a stall, and w9 now holds 26. Backing off costs freshness for that publisher, which is what it asked for.',
        nodes: ['scheduler', 'fetchers', 'publishers', 'store'],
        travel: [
          ['scheduler', 'fetchers', 'due'],
          ['fetchers', 'publishers', 'GET'],
        ],
        short: 'Back off',
        metrics: {
          custom: [
            { label: 'Held by w9', value: '26 of 200' },
            { label: 'Poll limit', value: '10 s' },
            { label: 'Backoff at most', value: '6 h' },
          ],
        },
        load: { scheduler: 10, fetchers: 29, store: 7 },
        traffic: [{ edge: ['fetchers', 'publishers'], kind: 'failed' }],
      },
      {
        title: 'Fold syndicated copies by fingerprint',
        narration:
          'The articles table’s stream carries every change to a relay, which queues it for the processor. For a new article the processor computes a 64-bit SimHash over the shingles of its normalized title and summary and stores the four 16-bit bands in the article index. One query finds articles of the last 48 hours in the same language that share any band; a candidate within 3 bits of Hamming distance is a near duplicate, and by the pigeonhole rule every such pair shares at least one band. A wire story carried by fifty outlets with a changed headline becomes one original and forty-nine copies marked dupOf, which join the original’s story and count as syndication, not as independent coverage.',
        tradeoff:
          'Comparing every new article with every recent one is exact and far too slow at 2 million a day. Bands make the lookup one indexed query, and the cost is a threshold to tune: too loose folds different articles, too strict lets copies through. Working from title and summary instead of fetching each page saves a request per article, about 23 a second on top of 80 polls, and a second path to keep polite; it gives the fingerprint less text, so the 3 bits are tuned on it, and a copy edited beyond them is left to the similarity query and joins the story as an original.',
        nodes: ['store', 'processor', 'index'],
        travel: [
          ['store', 'processor'],
          ['processor', 'index', 'doc'],
        ],
        short: 'Dedup',
        metrics: {
          custom: [
            { label: 'Near duplicates', value: '25%' },
            { label: 'Processor busy', value: '13 of 45' },
          ],
        },
        load: { store: 7, processor: 28, index: 16 },
        traffic: [{ edge: ['store', 'processor'], kind: 'heavy' }],
      },
      {
        title: 'Assign each article to a story',
        narration:
          'The same request that looks for copies carries a similarity query on the article’s title and summary against the articles of the last 48 hours in its language; its hits are used only when no copy is found. The processor groups the top 20 hits by story; it joins the best story if the mean score of that story’s best hits, up to three, passes a threshold, and otherwise starts a story whose id is its own articleId, so a retry starts the same story. One transaction sets the article’s storyId, only if it has none, and creates the story if it is new. Then the processor indexes the article at its rev and deletes the message. In this first version the same transaction also updated the story item: its article count, its outlets and its lead, conditional on the story’s version.',
        tradeoff:
          'Reclustering everything every hour gives cleaner groups and makes a new story wait up to an hour. Incremental assignment is fast and can split one event in two when its first articles arrive together, before either is searchable; when an article’s hits name two stories that both pass, it joins the older one and the younger is merged into it. Keeping counters on the story item looked cheap, and the breaking news stage shows it is not.',
        nodes: ['store', 'processor', 'index'],
        travel: [
          ['store', 'processor'],
          ['processor', 'index', 'doc'],
        ],
        short: 'Cluster',
        metrics: {
          custom: [
            { label: 'New stories', value: '30%' },
            { label: 'Clustered p99', value: '20 s' },
          ],
        },
        load: { store: 7, processor: 28, index: 16 },
      },
      {
        title: 'Build the 500 pages every minute',
        narration:
          'At second 0 of every minute the page builder ranks stories for 20 categories in 25 regions. Each story’s score is the log of 1 plus its importance (distinct original outlets weighted by quality tier, plus a quarter for each outlet that only syndicated) times a decay with a 4-hour half-life on the time of its latest original article, times a boost for outlets in the page’s region. The builder takes the top 100 for each page from the story index, then reads every article it is about to list from the articles table with strongly consistent reads, drops any that is retracted, takes titles from the table, and writes each page as one file to S3.',
        tradeoff:
          'Ranking at request time always shows the latest state, and repeats the same work millions of times a minute. Precomputing costs up to a minute and a half of delay and 500 files of storage, and turns every read into a cache hit. Reading the listed articles from the table on every build costs about 500 read units a second averaged over the minute, and it is what lets a retraction or a correction reach every page at the next build without depending on the index being current.',
        nodes: ['index', 'store', 'builder', 'pages'],
        travel: [
          ['index', 'builder', 'rank'],
          ['store', 'builder'],
          ['builder', 'pages', 'PUT'],
        ],
        short: 'Build pages',
        metrics: {
          custom: [
            { label: 'Pages', value: '500/min' },
            { label: 'Build', value: '30 s, 35 in surges' },
            { label: 'Articles checked', value: '~30,000/min' },
          ],
        },
        load: { index: 17, store: 7, builder: 50, pages: 1 },
      },
      {
        title: 'Serve readers from the CDN',
        narration:
          'A page file is the same for every reader of a region, so the CDN caches it: s-maxage=30 at each of up to three layers (the edge, the regional cache and Origin Shield in the bucket’s Region) and max-age=10 in the app, so a reader’s copy is at most about 3 × 30 + 10 = 100 seconds behind the file, less when a request passes fewer layers. Misses on page files reach S3 through Origin Shield, about 17 a second. Story pages are cached the same way and miss to the Read API, which reads the story’s articles from the table, about 700 a second; it also serves the reader’s profile, which is not cached, about 1,400 reads a second at peak. The app builds the home page itself from its region’s top page and the pages of the categories the reader follows, boosting followed sources and dropping hidden ones.',
        tradeoff:
          'Building the home page on the server would send every home view to the origin, about 40% of all requests. Merging on the device keeps the cache fills at the origin tied to the number of distinct files rather than the number of readers, leaves the hourly profile read as the only request that grows with them, and the cost is that personalization is a filter and a boost, not a ranking per reader. A 30-second lifetime per layer trades up to 100 seconds of staleness for a CDN that absorbs almost everything.',
        nodes: ['readers', 'cdn', 'pages', 'api', 'store'],
        travel: [
          ['readers', 'cdn'],
          ['cdn', 'pages'],
          ['cdn', 'api', 'miss'],
          ['api', 'store', 'read'],
        ],
        short: 'CDN',
        metrics: {
          users: '5M',
          requestsPerSecond: '50K',
          p95Latency: '40 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Cache fills at origin', value: '~700/s' },
            { label: 'Read API', value: '2,100/s' },
          ],
        },
        load: { cdn: 7, pages: 1, api: 14, store: 36 },
      },
      {
        title: 'Breaking news swamps the first version',
        narration:
          'A big event breaks. Reader traffic jumps tenfold to 500,000 requests a second, and the CDN absorbs it: the files are the same 500, so the cache fills at the origin hardly move, about 700 a second; only the uncached profile reads grow with readers, from about 1,400 to 8,300 a second, which the Read API is sized for. Ingestion does not cope. New articles reach 200 a second, half of them joining one story, and in the first version each join updated that story item with a write conditional on its version. With dozens of processors writing one item, most writes fail the condition and retry; each article takes many rounds, the processors hit their cap of 45, the queue grows, and new coverage reaches the story 9 minutes late.',
        tradeoff:
          'A counter on the story item is the obvious place for a story’s numbers, and it makes one item the meeting point of every article about the biggest event of the day. Retrying harder only adds load on that item. The fix is to stop writing it on every join.',
        nodes: ['readers', 'cdn', 'store', 'processor', 'index'],
        travel: [
          ['readers', 'cdn'],
          ['store', 'processor'],
          ['processor', 'index', 'doc'],
        ],
        short: 'Story hot spot',
        metrics: {
          users: '30M',
          requestsPerSecond: '500K',
          p95Latency: '45 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'New articles', value: '200/s' },
            { label: 'Join conflicts', value: '70%', alert: true },
            { label: 'Clustered p99', value: '9 min', alert: true },
          ],
        },
        load: { cdn: 67, api: 60, store: 45, processor: 100, index: 56 },
        traffic: [
          { edge: ['readers', 'cdn'], kind: 'heavy' },
          { edge: ['store', 'processor'], kind: 'failed' },
        ],
      },
      {
        title: 'One owner for a story’s numbers',
        narration:
          'Now a join writes only the article: its storyId, once. The page builder is the single owner of a story’s numbers. At each build it finds the stories whose articles were indexed since its last build, with 2 minutes of overlap, and recomputes their importance, times, regions and outlets from the article index in one aggregation. It unions the result with the outlet set and first time already on the story document and on the documents of the stories it absorbed, which is why a story older than the 3-day article index keeps its outlets, and writes the story to the story index. An absorbed story’s document is marked merged, so page queries exclude it, and is deleted at the following build, once the upsert is acknowledged. However many articles join a story in a minute, its numbers are written once in that minute. The breaking story is clustered within seconds, ranked at the next build and leading every reader’s top page within about 4.5 minutes of its first article being stored.',
        tradeoff:
          'Recomputing from the index costs an aggregation per build over the touched stories and makes a story’s numbers up to a minute old, which the pages are anyway. In exchange no item takes a write per article, and the processors stay at about 36 of their 45 during the surge. A breaking story can still reach a page only at the next build.',
        nodes: ['readers', 'cdn', 'processor', 'index', 'builder', 'pages'],
        travel: [
          ['readers', 'cdn'],
          ['processor', 'index', 'doc'],
          ['index', 'builder', 'rank'],
          ['builder', 'pages', 'PUT'],
        ],
        short: 'Absorb spike',
        metrics: {
          users: '30M',
          requestsPerSecond: '500K',
          p95Latency: '45 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Join conflicts', value: '0' },
            { label: 'Clustered p99', value: '25 s' },
            { label: 'Processor busy', value: '36 of 45' },
          ],
        },
        load: { cdn: 67, api: 60, store: 36, processor: 80, index: 44, builder: 58, pages: 1 },
        traffic: [{ edge: ['readers', 'cdn'], kind: 'heavy' }],
      },
      {
        title: 'Corrections, retractions and takedowns',
        narration:
          'A publisher that changes a headline changes its feed, and the next poll updates the article as a correction. A publisher that retracts sends the retraction to the push receiver, which accepts it only for an article of the caller’s own domain, and trust and safety takes an article down through an internal route; both set the article retracted with a conditional write. Nothing else has to run: the next build reads every listed article from the table and leaves the retracted one out, so it is gone from every page file within about 90 seconds and from every reader within about 3 minutes. A takedown also leaves a purge mark, and once that build has written its files it invalidates /pages/* and the story’s path at the CDN.',
        tradeoff:
          'Invalidating the CDN on every change would bill and wait on 500 paths a minute; the short lifetime is the bound, and an invalidation only speeds up the rare legal takedown, at two paths each. Checking the table on every build costs reads and keeps the bound independent of the stream, the processor and the index.',
        nodes: ['store', 'builder', 'pages', 'cdn', 'readers'],
        travel: [
          ['store', 'builder'],
          ['builder', 'pages', 'PUT'],
          ['readers', 'cdn'],
          ['cdn', 'pages'],
        ],
        short: 'Retract',
        metrics: {
          users: '5M',
          requestsPerSecond: '50K',
          p95Latency: '40 ms',
          errorRate: '0.01%',
          custom: [
            { label: 'Off every page', value: 'about 3 min' },
            { label: 'Takedown paths', value: '2' },
          ],
        },
        load: { store: 36, builder: 50, pages: 1, cdn: 7 },
      },
    ],
  },
  flows: [
    {
      id: 'poll',
      title: 'The scheduler claims a due feed and a fetcher polls it inside its publisher’s budget',
      kind: 'scheduled',
      summary:
        'In the 12:00 pass the scheduler claims the world feed s17 of wire service w1 and places it in second 12 of the minute. The fetcher sends a conditional GET, finds one new item, stores it as a91 and records the feed’s validators last.',
      runsOn:
        'Poll scheduler on ECS Fargate → Amazon DynamoDB due index → Amazon SQS → fetcher on AWS Lambda → publisher → Amazon DynamoDB',
      participants: [
        { id: 'scheduler', label: 'Poll scheduler', service: 'ECS Fargate, one task' },
        { id: 'sources', label: 'Sources', service: 'DynamoDB + due index' },
        { id: 'queue', label: 'Poll queue', service: 'Amazon SQS' },
        { id: 'fetcher', label: 'Fetcher', service: 'AWS Lambda' },
        { id: 'pub', label: 'Publisher w1', service: 'Feed s17' },
        { id: 'articles', label: 'Articles', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'scheduler',
          to: 'sources',
          label: 'Query due index shards 0 to 3: nextPollAt ≤ 12:00:59; BatchGetItem the domains',
          note: 'At 11:59:30, for the 12:00 minute: about 4,800 feeds. w1 has a budget of 300 a minute and 40 feeds due, and no blockedUntil, so all 40 get slots, 1.5 seconds apart. The index is eventually consistent, which only means a few entries it returns were claimed a moment ago.',
        },
        {
          from: 'scheduler',
          to: 'sources',
          label: 'UpdateItem s17 SET nextPollAt = 12:05:12, claim = 8 IF nextPollAt = :read',
          note: 'w1’s slots this minute are 12:00:00, 12:00:01.5 and so on; s17 was due at 12:00:11, so it gets the first free slot at or after that, 12:00:12. Its attempts is 0, so it is not parked. Only one write can move this due time, so no two passes claim s17 for it. If the job is lost, s17 is due again at 12:05:12.',
        },
        {
          from: 'scheduler',
          to: 'queue',
          label: 'SendMessageBatch at 11:59:31: {s17, claim 8} DelaySeconds 41, notAfter 12:00:22',
          note: 'The delay is the slot minus the send time, inside SQS’s 15-minute limit. DelaySeconds is whole seconds, so a slot is rounded down to its second: w1’s slot at 12:00:01.5 is sent for 12:00:01, and a domain using its full 300 a minute gets 5 jobs in each second. The batch call reports each entry, and failed entries are sent again.',
        },
        {
          from: 'queue',
          to: 'fetcher',
          label: 'receive {s17, claim 8} at 12:00:12',
          note: 'A job received after its notAfter is deleted without a request, so a backlog never becomes a burst of more than 10 seconds of a domain’s budget. The fetcher also reads w1’s domain record, from a cache at most 1 second old, and would delete the job if blockedUntil were later than now. Then: UpdateItem s17 SET startedClaim = 8, attempts + 1 IF claim = 8 AND startedClaim < 8; a second copy of the job fails this and is deleted unfetched.',
        },
        {
          from: 'fetcher',
          to: 'pub',
          label: 'GET feed s17, If-None-Match "e41", If-Modified-Since, 10 s limit',
          note: 'The user agent names the service and a contact page. 80% of polls end here with a 304, and the fetcher only records the poll.',
        },
        {
          from: 'pub',
          to: 'fetcher',
          label: '200, ETag "e42", 20 items',
          note: 'Each link is canonicalized by the source’s rule and hashed into an articleId; items whose publisher time is more than 2 days old, or whose canonical host is not under the source’s domain, are ignored.',
          style: 'reply',
        },
        {
          from: 'fetcher',
          to: 'articles',
          label:
            'BatchGetItem 20 ids; PutItem a91 {rev 1, firstSeenAt 12:00:12} IF attribute_not_exists(articleId)',
          note: '19 exist with the same content hash and are left alone. a91 is new; the put succeeds once, and only then does the fetcher count it in ArticlesStored. A second copy of the job would fail the condition and count nothing.',
        },
        {
          from: 'fetcher',
          to: 'sources',
          label:
            'UpdateItem s17 SET etag = "e42", lastPolledAt = 12:00:12, nextPollAt = 12:01:12, doneClaim = 8, attempts = 0, failures = 0 IF claim = 8 AND doneClaim < 8',
          note: 'Last, so a crash before it leaves the old validators and the next poll downloads the feed again. Of two copies of one job only the first records a result. Then the fetcher deletes the job.',
        },
      ],
    },
    {
      id: 'push',
      title: 'A partner pushes an article and the receiver stores it before answering',
      kind: 'sync',
      summary:
        'Partner p3, which syndicates w1’s wire copy, pushes its version of the story through the partner API. The receiver checks the signature, stores the item as a92 and answers 204; the partner’s retry after a timeout changes nothing.',
      runsOn:
        'Partner → Amazon API Gateway with AWS WAF → push receiver on AWS Lambda → AWS Secrets Manager → Amazon DynamoDB',
      participants: [
        { id: 'partner', label: 'Partner p3', service: 'Publisher system' },
        { id: 'gw', label: 'Ingest API', service: 'API Gateway + WAF' },
        { id: 'receiver', label: 'Push receiver', service: 'AWS Lambda' },
        { id: 'secrets', label: 'Secrets', service: 'Secrets Manager' },
        { id: 'articles', label: 'Articles', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'partner',
          to: 'gw',
          label: 'POST /ingest/s204 {items: [1]}, X-Signature, X-Timestamp 12:00:39',
          note: 'A rate rule per source address in the firewall limits floods. The body is far under API Gateway’s 10 MB payload limit.',
        },
        {
          from: 'receiver',
          to: 'secrets',
          label: 'GetSecretValue s204 (cached 5 minutes)',
          note: 'Each pushing source has its own secret, so a leaked one lets a sender write only as that source.',
        },
        {
          from: 'receiver',
          to: 'receiver',
          label: 'HMAC-SHA256 over timestamp and body matches; timestamp within 5 minutes',
          note: 'A bad signature answers 401. A replayed request inside the 5 minutes is harmless anyway, because the article id comes from the URL.',
        },
        {
          from: 'receiver',
          to: 'articles',
          label:
            'PutItem a92 {rev 1, firstSeenAt 12:00:40, observedAt 12:00:39} IF attribute_not_exists(articleId)',
          note: 'The same shared code as the fetcher: canonical URL, articleId, a batch read and a conditional put. That code skips an item whose canonical host is not under the source’s domain, so s204 cannot create or correct another publisher’s article, and it stores the domain on the article. ArticlesStored + 1. observedAt is the signed X-Timestamp, so a pushed correction is applied only if it is newer, and a delayed retry of an older push cannot undo it, unless the partner signs that retry again with a fresh timestamp.',
        },
        {
          from: 'receiver',
          to: 'partner',
          label: '204',
          note: 'Only after every item is stored. A storage error answers 5xx, and the partner sends again.',
          style: 'reply',
        },
        {
          from: 'partner',
          to: 'gw',
          label: 'the same POST again, after the partner’s client timed out',
          note: 'The put fails its condition, a92 is already there with the same content hash, and the answer is 204 again. Every 2 hours the safety poll of s204 reads its feed; if it stored an item more than 5 minutes old that push never delivered, s204 would be polled adaptively for 24 hours.',
        },
      ],
    },
    {
      id: 'cluster',
      title: 'An article is deduplicated and clustered into a story',
      kind: 'queue',
      summary:
        'a92 is p3’s copy of w1’s a91 with a new headline. The stream hands it to the processor, whose fingerprint query finds a91 within 2 bits, so a92 becomes a copy in a91’s story and is indexed at rev 2.',
      runsOn:
        'Amazon DynamoDB Streams → AWS Lambda relay → Amazon SQS → AWS Lambda processor → Amazon OpenSearch Service → Amazon DynamoDB',
      participants: [
        { id: 'stream', label: 'Change stream', service: 'DynamoDB Streams' },
        { id: 'relay', label: 'Relay', service: 'AWS Lambda' },
        { id: 'queue', label: 'Process queue', service: 'Amazon SQS' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda in the VPC' },
        { id: 'index', label: 'Article index', service: 'OpenSearch Service' },
        { id: 'articles', label: 'Articles, stories', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'stream',
          to: 'relay',
          label: 'INSERT a92, rev 1, in a batch of up to 100',
          note: 'Every committed change is in the stream for 24 hours, whatever happens to the writer, so there is no publish step to lose.',
          style: 'async',
        },
        {
          from: 'relay',
          to: 'queue',
          label: 'SendMessageBatch {a92, rev 1}',
          note: 'The relay reads only keys and rev, so no record can make it fail except an SQS error; then it throws and the batch is retried.',
        },
        {
          from: 'queue',
          to: 'proc',
          label: 'receive {a92, rev 1}; ChangeMessageVisibility 30 s',
          note: 'Set before any call: 30 seconds on a first try, doubling to 15 minutes, so a crash or a dependency outage brings the message back on that schedule, about 100 tries over a day before the dead-letter queue.',
        },
        {
          from: 'proc',
          to: 'articles',
          label: 'GetItem a92 ConsistentRead',
          note: 'Live and with no storyId, so it needs clustering. Had it a storyId already, as on a repeat, the processor would only index it.',
        },
        {
          from: 'proc',
          to: 'index',
          label:
            '_msearch: any of a92’s 4 bands in the last 48 h, same language; title and summary similarity, top 20',
          note: 'a91 shares band 2 and is 2 bits away, within 3, so a92 is a near duplicate of a91. An article with no copy would join the best story if the mean score of that story’s best similarity hits, up to three, passes the threshold.',
        },
        {
          from: 'proc',
          to: 'articles',
          label:
            'GetItem story a91, then UpdateItem a92 SET storyId = a91, dupOf = a91, rev = rev + 1 IF attribute_not_exists(storyId) AND status = live, ReturnValues ALL_NEW: rev 2',
          note: 'The story is active. Had it been merged, the processor would follow mergedInto to the active story. The write succeeds once; the processor counts ClusteredOnTime, 1 second after firstSeenAt. A story is created, when needed, in the same transaction, under a condition that it does not exist.',
        },
        {
          from: 'proc',
          to: 'index',
          label: 'index a92 into articles-2026.11.28, version 2, version_type external',
          note: 'The index keeps only the highest version, so a slower copy of an older rev gets a version conflict, which counts as done. Then the message is deleted.',
        },
        {
          from: 'stream',
          to: 'proc',
          label: 'MODIFY a92 rev 2, through the relay and the queue',
          note: 'The processor’s own write is a change too. It finds a storyId, indexes rev 2 again, gets a version conflict and deletes the message. Every change reaches the index this way, whoever wrote it.',
          style: 'async',
        },
      ],
    },
    {
      id: 'build',
      title: 'The page builder recomputes touched stories and rewrites the 500 pages',
      kind: 'scheduled',
      summary:
        'At 12:03:00 the builder recomputes the 2,500 stories touched since its last build, including a91, ranks every page, checks each listed article in the table and writes 500 files to S3.',
      runsOn:
        'Page builder on ECS Fargate → Amazon OpenSearch Service → Amazon DynamoDB → Amazon S3 → Amazon CloudWatch',
      participants: [
        { id: 'builder', label: 'Page builder', service: 'ECS Fargate, one task' },
        { id: 'index', label: 'Article index', service: 'OpenSearch Service' },
        { id: 'tables', label: 'Articles, stories', service: 'DynamoDB' },
        { id: 's3', label: 'Page files', service: 'Amazon S3' },
        { id: 'cw', label: 'Metrics', service: 'CloudWatch' },
      ],
      steps: [
        {
          from: 'builder',
          to: 'index',
          label: 'composite aggregation: storyId of articles with indexedAt ≥ 12:00:00',
          note: 'The previous build started at 12:02:00; the 2 minutes of overlap cover indexing that was not yet searchable. Recomputing a story twice is harmless.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'BatchGetItem the touched stories: a91 active, absorbed {a88}',
          note: 'a88 started a moment after a91 and was merged into a91 by the processor, so a91’s numbers include a88’s articles and those of any story a88 had absorbed, copied into a91’s set at the merge by a transaction conditional on both stories’ ver. The builder then unions a88’s stored outlet set and earliest firstAt into a91’s document, marks a88’s document merged in the same request, so page queries leave it out, and deletes it only in the next build, once the upsert has been acknowledged; the union repeats harmlessly, so a failed step is simply done again.',
        },
        {
          from: 'builder',
          to: 'index',
          label:
            'aggregation over stories {a91, a88}: distinct original outlets by tier, syndicated outlets, latest and first times; merged with the outlet sets and earliest firstAt on the documents of a91 and a88; _bulk upsert story a91 and mark a88 merged (deleted at the next build)',
          note: '5 outlets of tier A, 6 of B, 3 of C and 31 syndicated: importance 2 × 5 + 6 + 0.5 × 3 + 0.25 × 31 = 25.25. The builder is the only writer of story documents.',
        },
        {
          from: 'builder',
          to: 'index',
          label:
            '500 queries on the story index: category and language filters, merged documents excluded, function score with a 4-hour decay, top 100',
          note: 'eu/world lists a91 third. About 8 queries a second, small next to the processor’s 140.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'BatchGetItem ConsistentRead, about 30,000 listed articles in 300 calls',
          note: 'Title, link, outlet and status from the table, not the index. 2 listed articles turned retracted in the last minute and are left out; a story whose lead is retracted takes its next outlet, and one with no live article is dropped.',
        },
        {
          from: 'builder',
          to: 's3',
          label:
            'PutObject pages/eu/world.json … 500 files, Cache-Control max-age=10, s-maxage=30, stale-if-error=0',
          note: 'Each file is replaced whole, and S3 serves the new one to the next read. The build ends at 12:03:30.',
        },
        {
          from: 'builder',
          to: 'cw',
          label: 'FreshPagesBuilt + 500',
          note: 'Counted only for pages built from fresh index answers. Pages rebuilt from their previous version during an index outage are written but not counted. BuildDuration, 30 seconds here, is published with it.',
          style: 'async',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'UpdateItem build-cursor SET startedAt = 12:03:00 IF startedAt < 12:03:00',
          note: 'A restarted builder reads it and recomputes everything touched since, in pages of 1,000 stories.',
        },
      ],
    },
    {
      id: 'read',
      title: 'A reader opens the app: pages from the CDN, a story page from the Read API',
      kind: 'sync',
      summary:
        'Ana in region eu opens the app. Her home page is merged on the phone from three page files the CDN serves from cache; she opens story a91, whose page misses the CDN and is answered by the Read API.',
      runsOn:
        'App → Amazon CloudFront with Origin Shield → Amazon S3; CloudFront → Application Load Balancer → Read API on ECS Fargate → Amazon DynamoDB',
      participants: [
        { id: 'app', label: 'App', service: 'Phone or browser' },
        { id: 'edge', label: 'CDN', service: 'CloudFront + Origin Shield' },
        { id: 's3', label: 'Page files', service: 'Amazon S3' },
        { id: 'api', label: 'Read API', service: 'ALB + ECS Fargate' },
        { id: 'tables', label: 'Tables', service: 'DynamoDB' },
      ],
      steps: [
        {
          from: 'app',
          to: 'edge',
          label: 'GET /pages/eu/top.json, /pages/eu/world.json, /pages/eu/science.json',
          note: 'Her region’s top page and the two categories she follows. The cache key is the path alone, so every reader shares these files.',
        },
        {
          from: 'edge',
          to: 's3',
          label:
            'GET /pages/eu/science.json to Origin Shield, which reads S3 only on its own miss, signed by Origin Access Control',
          note: 'The science page had expired at this edge and in the regional cache; Origin Shield had it from 12 seconds ago and answered without S3. Only CloudFront can read the bucket.',
        },
        {
          from: 'edge',
          to: 'app',
          label: '200 × 3, two from the edge cache',
          note: 'The app merges the three lists, boosts stories carried by the sources she follows, drops outlets she hid and keeps a story only once. Her profile came from GET /me/profile 20 minutes ago.',
          style: 'reply',
        },
        {
          from: 'app',
          to: 'edge',
          label: 'GET /stories/a91',
          note: 'A miss at every layer. Simultaneous requests for it at one edge are collapsed into one.',
        },
        {
          from: 'edge',
          to: 'api',
          label: 'forward to the Read API’s load balancer',
          note: 'With Origin Shield, about one request per story page per 30 seconds reaches the API, about 700 a second in all.',
        },
        {
          from: 'api',
          to: 'tables',
          label: 'GetItem story a91; Query byStory a91 and a88, newest 100, status = live',
          note: 'Eventually consistent reads: about 8 read units per story page. A merged story would answer 301 to the story it joined.',
        },
        {
          from: 'api',
          to: 'app',
          label: '200 {45 outlets}, Cache-Control max-age=10, s-maxage=30, stale-if-error=0',
          note: 'stale-if-error=0 keeps an expired copy from being served while the origin fails, so the freshness bound holds during errors too, at the cost of showing the error.',
          style: 'reply',
        },
      ],
    },
    {
      id: 'breaking',
      title: 'A breaking story reaches every page within minutes',
      kind: 'async',
      summary:
        'At 14:02:05 the wire service w1 publishes a flash. It is polled 35 seconds later, starts story a120, and from the 14:05 build leads the top page of every region, while up to 100 joins a second never touch the story item.',
      runsOn:
        'Fetcher on AWS Lambda → Amazon DynamoDB → processor on AWS Lambda → Amazon OpenSearch Service → page builder on ECS Fargate → Amazon S3 → Amazon CloudFront',
      participants: [
        { id: 'pub', label: 'Publisher w1', service: 'Feed s17, every minute' },
        { id: 'fetcher', label: 'Fetcher', service: 'AWS Lambda' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 'tables', label: 'Articles, stories', service: 'DynamoDB' },
        { id: 'builder', label: 'Page builder', service: 'ECS Fargate' },
        { id: 'edge', label: 'CDN', service: 'CloudFront' },
      ],
      steps: [
        {
          from: 'fetcher',
          to: 'pub',
          label: 'GET s17 at 14:02:40: 200 with the flash',
          note: 's17 has a 1-minute interval; its slot this minute was second 40, after the next pass at 14:02:30, so it is planned at 14:03:30 for the minute that starts at 14:04:00, and its next poll is at least 80 seconds later. Stored as a120 at 14:02:40, 35 seconds after the publisher’s time.',
        },
        {
          from: 'proc',
          to: 'tables',
          label:
            'TransactWriteItems at 14:02:41: Put story a120 IF attribute_not_exists; Update a120 SET storyId = a120, rev = rev + 1 IF attribute_not_exists(storyId)',
          note: 'No band matched and no story passed the threshold, so a120 starts its own story, named after itself so that a retry creates the same one.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'build at 14:03:00: a120 has 1 outlet of tier A',
          note: 'Importance 2, latest article 20 seconds old: high enough for the world pages, not yet the top pages.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'build at 14:05:00: a120 has 62 original outlets and 140 copies',
          note: 'About 200 articles joined a120 since it started at 14:02:41, at ordinary rates, each with one write on its own article. With 20 of the originals in tier A, 22 in tier B and 20 in tier C, importance is 40 + 22 + 10 + 35 = 107, and a decay near 1 puts it first on the top page of all 25 regions. Its numbers were computed once in this build, from the index.',
        },
        {
          from: 'builder',
          to: 'edge',
          label: '500 files written by 14:05:35',
          note: 'Every cache layer holds a copy at most 30 seconds and the app 10, so by 14:07:15 every reader who refreshes sees a120 on top. The build is counted at 35 seconds, its surge length, because the surge starts while it runs.',
          style: 'async',
        },
        {
          from: 'proc',
          to: 'proc',
          label: '14:05 to 14:20: up to 200 new articles a second, about half joining a120',
          note: 'The surge follows the story reaching the top pages. Each join is one conditional write on its own article. The processors run at about 36 of 45 and the article index at about 44% of what it serves; the story item is not written again.',
        },
        {
          from: 'edge',
          to: 'edge',
          label: 'readers jump to 500,000 requests a second',
          note: 'Two thirds of the raised quota of 750,000. Cache fills stay near 700 a second, because the files and story pages are the same 20,500 objects; profile reads, which are not cached, rise to about 8,300 a second.',
        },
      ],
    },
    {
      id: 'correct',
      title: 'A publisher corrects one article and a partner retracts another',
      kind: 'async',
      summary:
        'w1 changes a91’s headline in its feed, and the next poll stores it as a correction at rev 3. Partner p3 retracts a92, which turns retracted at rev 3. The next build shows the new headline and leaves a92 out.',
      runsOn:
        'Fetcher and push receiver on AWS Lambda → Amazon DynamoDB → stream, relay and processor → Amazon OpenSearch Service; page builder on ECS Fargate',
      participants: [
        { id: 'pubs', label: 'Publishers', service: 'w1 feed, p3 API' },
        { id: 'fetcher', label: 'Fetcher', service: 'AWS Lambda' },
        { id: 'receiver', label: 'Push receiver', service: 'AWS Lambda' },
        { id: 'tables', label: 'Articles', service: 'DynamoDB' },
        { id: 'proc', label: 'Processor', service: 'AWS Lambda' },
        { id: 'builder', label: 'Page builder', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'fetcher',
          to: 'pubs',
          label: 'GET s17 at 13:10:12: 200, a91 with a new headline',
          note: 'Same canonical URL, different content hash: a correction, not a new article.',
        },
        {
          from: 'fetcher',
          to: 'tables',
          label:
            'UpdateItem a91 SET title, summary, contentHash = h2, observedAt = 13:10:12, rev = rev + 1 IF observedAt < 13:10:12 AND contentHash <> h2: rev 3',
          note: 'a91 was rev 1 when stored and rev 2 when it started its story. The observedAt condition keeps a slower copy of an older fetch from writing an older headline over this one.',
        },
        {
          from: 'tables',
          to: 'proc',
          label: 'MODIFY a91 rev 3, through the relay and the queue',
          note: 'a91 has a story, and a correction never moves it: the processor indexes rev 3 with the new text.',
          style: 'async',
        },
        {
          from: 'pubs',
          to: 'receiver',
          label: 'POST /ingest/s204/retractions {url of a92}',
          note: 'Signed like a push, so the receiver knows the caller is source s204 and reads its domain. Publishers that do not push can get credentials for this route alone.',
        },
        {
          from: 'receiver',
          to: 'tables',
          label:
            'UpdateItem a92 SET status = retracted, rev = rev + 1 IF status = live AND domain = p3’s domain: rev 3',
          note: 'a92 was rev 1 when pushed and rev 2 when clustered. The caller’s domain is the one on the source that signed the request, so a retraction for another publisher’s article fails the condition, answers 403 and changes nothing. A repeat fails it too and answers 204 again; had a92 not been stored yet, the answer would be 404, and the partner would send the retraction again.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'build at 13:11:00: ConsistentRead of the listed articles',
          note: 'a91 comes back with the new headline and a92 as retracted, so both pages change at this build, whether or not the index has caught up. The files are written by 13:11:30 and every reader has them by about 13:13:10.',
        },
      ],
    },
    {
      id: 'backoff',
      title: 'A slow publisher is backed off, feed by feed and as a domain',
      kind: 'async',
      summary:
        'Publisher w9 stops answering one feed and answers another with a 429. The first backs off on its own schedule; the Retry-After pauses the whole domain, and the scheduler gives it no slots until then.',
      runsOn:
        'Fetcher on AWS Lambda → publisher → Amazon DynamoDB sources and domains → poll scheduler on ECS Fargate',
      participants: [
        { id: 'fetcher', label: 'Fetcher', service: 'AWS Lambda' },
        { id: 'pub', label: 'Publisher w9', service: 'Feeds s310, s311' },
        { id: 'sources', label: 'Sources', service: 'DynamoDB' },
        { id: 'domains', label: 'Domains', service: 'DynamoDB' },
        { id: 'scheduler', label: 'Poll scheduler', service: 'ECS Fargate' },
      ],
      steps: [
        {
          from: 'fetcher',
          to: 'pub',
          label: 'GET s310 at 09:00:05, no answer by 09:00:15',
          note: 'The 10-second limit ends it. The worker is free again; it does not retry.',
        },
        {
          from: 'fetcher',
          to: 'sources',
          label:
            'UpdateItem s310 SET failures = 1, nextPollAt = 09:10:15, doneClaim = 31, attempts = 0 IF claim = 31 AND doneClaim < 31',
          note: 'Its interval is 5 minutes; after n failures in a row the wait is 5 × 2ⁿ minutes, up to 6 hours: 10, 20, 40, 80, 160, then 320 and 360.',
        },
        {
          from: 'fetcher',
          to: 'pub',
          label: 'GET s311 at 09:00:20: 429, Retry-After 900',
          note: 'The publisher says it wants nothing for 15 minutes, from any of its feeds.',
        },
        {
          from: 'fetcher',
          to: 'domains',
          label:
            'UpdateItem w9 SET blockedUntil = 09:15:20 IF attribute_not_exists(blockedUntil) OR blockedUntil < 09:15:20',
          note: 'The write only moves the pause forward, so two answers in any order leave the later one. A Retry-After above 24 hours is capped there.',
        },
        {
          from: 'scheduler',
          to: 'domains',
          label: 'passes from 09:00:30 to 09:14:30 read w9 as blocked',
          note: 'No w9 feed is claimed. Jobs already queued for this minute still arrive, and fetchers delete them unfetched because they read blockedUntil before every request, from a cache at most 1 second old; only requests already in flight or started within that second still reach w9.',
        },
        {
          from: 'scheduler',
          to: 'sources',
          label: 'pass at 09:15:30: claims w9’s due feeds for 09:16, inside its budget',
          note: 'The first poll that succeeds resets that feed’s failures to 0 and its normal interval resumes. A feed with 3 polls started and no result is parked instead: due 6 hours later, attempts back to 0.',
        },
      ],
    },
    {
      id: 'purge',
      title: 'A takedown leaves every page and is purged from the CDN',
      kind: 'async',
      summary:
        'Trust and safety takes down a97 at 16:20:05. The next build leaves it out of every page, then invalidates the page files and its story page at the CDN under a reference that makes a retry harmless.',
      runsOn:
        'Trust and safety tool → Amazon API Gateway with IAM authorization → AWS Lambda → Amazon DynamoDB → page builder on ECS Fargate → Amazon CloudFront',
      participants: [
        { id: 'tool', label: 'Safety tool', service: 'Internal' },
        { id: 'gw', label: 'Admin route', service: 'API Gateway, IAM' },
        { id: 'fn', label: 'Takedown handler', service: 'AWS Lambda' },
        { id: 'tables', label: 'Articles', service: 'DynamoDB' },
        { id: 'builder', label: 'Page builder', service: 'ECS Fargate' },
        { id: 'cdn', label: 'CDN', service: 'CloudFront' },
      ],
      steps: [
        {
          from: 'tool',
          to: 'gw',
          label: 'POST /admin/takedowns {a97, reason}, signed with SigV4',
          note: 'Only the trust and safety role may call it.',
        },
        {
          from: 'fn',
          to: 'tables',
          label:
            'UpdateItem a97 SET status = retracted, takedown = true, purgePending = 16:20:05, rev = rev + 1 IF attribute_exists(articleId) AND attribute_not_exists(takedown)',
          note: 'It works even if the publisher had already retracted a97. A failed condition returns the stored item: a repeat, which has the flag, answers 200, and an id with no item answers 404, so a mistyped id never creates an article.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'build at 16:21:00: the listed a97 reads as retracted',
          note: 'It is left out of the 14 pages that listed it and its story’s next outlet becomes the lead. Files are written by 16:21:30.',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'Query the purge index: a97, purgePending 16:20:05, story a95',
          note: 'A sparse index that holds only articles with purgePending. The builder reads it only after it has written all 500 files, and acts only on marks set before this build started, which its consistent reads saw, so an invalidation never clears a copy that S3 would serve again.',
        },
        {
          from: 'builder',
          to: 'cdn',
          label:
            'CreateInvalidation ["/pages/*", "/stories/a95"], CallerReference takedown-a97-16:20:05',
          note: 'Two paths: a wildcard counts as one. A repeat with the same reference and paths returns the first invalidation instead of creating another.',
        },
        {
          from: 'cdn',
          to: 'builder',
          label: '201, InProgress',
          note: 'Edges stop serving the old copies when it completes, usually well before the 100 seconds the lifetimes allow; the lifetimes are the bound either way.',
          style: 'reply',
        },
        {
          from: 'builder',
          to: 'tables',
          label: 'UpdateItem a97 REMOVE purgePending SET rev = rev + 1 IF purgePending = 16:20:05',
          note: 'A builder that dies before this sends the same invalidation at the next build, which returns the existing one.',
        },
      ],
    },
  ],
  deepDives: [
    {
      question: 'How do we stay fresh without hammering publishers?',
      options: [
        {
          name: 'Fixed interval for every feed',
          pros: 'Trivial to build and reason about.',
          cons: 'Either too slow for busy feeds or wasteful for quiet ones: 50,000 feeds every minute is about 830 polls a second, ten times what adaptive polling needs.',
        },
        {
          name: 'Adaptive intervals with conditional requests',
          pros: 'Each feed is polled about as often as it publishes, and 80% of polls cost a 304 of a few hundred bytes.',
          cons: 'A quiet feed that suddenly publishes a lot is caught one interval late, up to 2 hours for the quietest.',
        },
        {
          name: 'Push only',
          pros: 'Seconds of delay and no wasted requests.',
          cons: 'Only some publishers offer it, and a lost delivery or a lapsed lease is a missed article with nothing to notice it.',
        },
      ],
      choice:
        'Adaptive intervals of 1, 5, 30 or 120 minutes, the smallest at or above half the average gap between a feed’s last 10 new items and 120 minutes when half the gap is longer (30 minutes until a feed has two new items to measure), with If-None-Match and If-Modified-Since on every poll: 2,000 × 60 + 10,000 × 12 + 18,000 × 2 + 20,000 × 0.5 = 286,000 polls an hour, about 80 a second. Push where publishers offer it, with a 2-hour safety poll behind each push feed.',
    },
    {
      question: 'How is each publisher’s budget enforced, and what happens when one fails?',
      options: [
        {
          name: 'A queue drained as fast as fetchers can, with retries',
          pros: 'No per-publisher logic at all.',
          cons: 'A publisher with hundreds of feeds gets them in bursts, and one that hangs holds every worker while its retries pile up.',
        },
        {
          name: 'A shared rate limiter checked before each request',
          pros: 'An exact rate whatever the fetchers do.',
          cons: 'A component on the path of every poll: its outage stops all ingestion, and its latency is added to each request.',
        },
        {
          name: 'Slots per domain at the scheduler, a limit per request and backoff per feed',
          pros: 'No component on the fetch path, an even rate per publisher, and a bound on what one publisher can hold.',
          cons: 'One scheduler task owns the budgets, so a restart is a gap of a couple of minutes, and unused budget is not lent to other domains.',
        },
      ],
      choice:
        'Slots at the scheduler. Each minute it gives a domain at most its budget of slots (30 by default, up to 300), spread evenly and never before a feed’s due time, and claims only feeds that get a slot; the rest wait for the next minute. A job received more than 10 seconds after its slot is deleted unfetched. Each request has a 10-second limit, so a domain that hangs holds at most its budget a second times 10 seconds: 50 of 200 workers for the largest, and 100 in a catch-up after the fetchers stall, when up to 10 more seconds of its jobs arrive at once. A failed poll waits its interval times 2 to the number of failures in a row, up to 6 hours; a 429 or 503 with Retry-After pauses the domain through blockedUntil, up to 24 hours. A feed with 3 polls started and no result, such as a feed that crashes the parser, is parked for 6 hours with attempts reset to 0, so a poison feed costs at most 3 requests every 6 hours. A job deleted unfetched does not count, so a fetcher outage parks nothing.',
    },
    {
      question: 'When is push worth it, and how is a lost push caught?',
      options: [
        {
          name: 'Trust push and stop polling push feeds',
          pros: 'No requests at all to those publishers.',
          cons: 'A hub that drops deliveries, or a WebSub lease that lapses, loses articles until someone notices by hand.',
        },
        {
          name: 'Poll push feeds at their normal pace too',
          pros: 'Nothing can be missed for longer than an interval.',
          cons: 'Pays for polling and push both, and push saves nothing.',
        },
        {
          name: 'Push plus a slow safety poll that also checks push is working',
          pros: 'Seconds of delay normally, a bound of about 2 hours when push breaks, and push failures detected per feed.',
          cons: 'Up to 2 hours of delay for what push loses, and 12 polls a day per push feed.',
        },
      ],
      choice:
        'Push plus a 2-hour safety poll. The receiver stores every item with the same conditional writes as a poll and answers 2xx only after all are stored, so a sender retries anything that failed. The safety poll renews the WebSub lease when it ends within a day, and if it stores an item more than 5 minutes old that push never delivered, the feed is polled adaptively for 24 hours before it trusts push again; the 5 minutes keep a poll that lands just ahead of a push from counting as a miss. A WebSub hub must also be verified: the receiver answers its GET only for a subscription we asked for.',
    },
    {
      question: 'What makes two links the same article?',
      options: [
        {
          name: 'The link exactly as the feed gives it',
          pros: 'No rules to write.',
          cons: 'Tracking parameters, redirect wrappers and mixed-case hosts make one article several, each processed and clustered again.',
        },
        {
          name: 'Fetch each article page and use its declared canonical link',
          pros: 'The publisher’s own answer.',
          cons: 'One more request per article to the publisher, a second politeness path to bound, and pages that declare no canonical or the wrong one.',
        },
        {
          name: 'A canonical URL from rules, hashed into the article id',
          pros: 'No extra request, and every repeat lands on the same item, found by a read and protected by a conditional put.',
          cons: 'Rules to keep per source, and two different links to the same text are still two articles until the fingerprint folds them.',
        },
      ],
      choice:
        'Rules, then a hash: lowercase scheme and host, default port and fragment removed, known tracking parameters (utm_*, click ids, ref) removed, the rest sorted, and the publisher’s redirect wrapper unwrapped by the source’s rule; push partners send their canonical URL. An item whose canonical host is not under its source’s domain is skipped, so a source writes only its own publisher’s articles. articleId is 128 bits of SHA-256 of the result. Stored with a write conditional on the item not existing, the id is what makes every repeat harmless: a second poll, a push of an item already polled, a retry or a duplicated job all land on the same item.',
    },
    {
      question: 'How do we turn many copies into one story?',
      options: [
        {
          name: 'Canonical URL hash',
          pros: 'Exact and cheap; catches the same article seen again in a feed.',
          cons: 'Misses syndicated copies, which have different URLs and slightly different text.',
        },
        {
          name: 'SimHash fingerprints with banded lookups',
          pros: 'Finds republished wire copy with one indexed query, and the pigeonhole rule makes the bands exact for a chosen distance.',
          cons: 'Only catches near-identical text; two original reports on one event look different.',
        },
        {
          name: 'Text embeddings and nearest neighbours for both copies and stories',
          pros: 'One mechanism that also catches paraphrases.',
          cons: 'An embedding model to host and call for every article, and a distance threshold that is harder to explain when it folds two different reports.',
        },
      ],
      choice:
        'Layers from cheap to expensive: the URL hash at ingest, SimHash for copies, and a similarity query for stories. The SimHash is 64 bits over word shingles of the normalized title and summary, split into four 16-bit bands; two fingerprints within 3 bits must share a band, so one terms query on the bands of the last 48 hours finds every candidate, and the processor checks the distance. A copy is marked dupOf the earliest original and joins its story; it counts as syndication, a quarter of an outlet, in the story’s importance.',
    },
    {
      question: 'How is an article assigned to a story as it arrives?',
      options: [
        {
          name: 'Recluster the last two days every hour',
          pros: 'Clean groups, recomputed from scratch.',
          cons: 'A new story waits up to an hour, and story ids change between runs, so links break.',
        },
        {
          name: 'Incremental assignment by a similarity query, with merges',
          pros: 'Seconds per article, stable ids, and one conditional write per article.',
          cons: 'Two first articles that arrive together can start two stories, which a merge fixes later, and a story that grows too broad stays broad.',
        },
        {
          name: 'A story service that serializes all assignments',
          pros: 'No two stories for one event.',
          cons: 'One writer for the whole stream: 200 articles a second during breaking news would queue behind it.',
        },
      ],
      choice:
        'Incremental. The processor queries articles of the last 48 hours in the same language, groups the top 20 hits by story and joins the best story if the mean score of that story’s best hits, up to three, passes a threshold, so a story with a single article can be joined; otherwise the article starts a story named after itself. storyId is one attribute, set by a write conditional on its not existing, so an article is in at most one story and a retry changes nothing. When hits name two active stories that both pass, the article joins the older and the same transaction merges the younger: status merged and mergedInto on it, and on the older its absorbed set gains the younger and everything the younger had absorbed. Both updates are conditional on the story being active and on ver being the one read, and add 1 to ver, so a merge that raced another merge into either story fails and is retried from fresh reads, up to 3 times before the message returns to the queue. Older means earlier createdAt, then the smaller storyId. Merges only go from younger to older, so following mergedInto cannot loop, and no article is rewritten. A correction never moves an article to another story. Splitting stories is left out.',
    },
    {
      question: 'Who writes a story’s numbers when news breaks?',
      options: [
        {
          name: 'Every join updates counters on the story item',
          pros: 'The numbers are always current, in one place.',
          cons: 'The biggest story takes a write per article: dozens of writers fail each other’s conditions, and clustering falls minutes behind.',
        },
        {
          name: 'Unconditional atomic adds on the story item',
          pros: 'No conflicts, since adds commute.',
          cons: 'Still one hot item, and adds are not idempotent: every redelivered record counts again.',
        },
        {
          name: 'The page builder recomputes touched stories once a minute',
          pros: 'One owner, one write per story per minute however busy it is, and a recomputation that repeats harmlessly.',
          cons: 'Numbers up to a minute old, and an aggregation per build over the touched stories.',
        },
      ],
      choice:
        'The builder. A join writes only the article. At each build the builder finds the stories with articles indexed since its last build, with 2 minutes of overlap, resolves merges, computes each story’s importance, times, categories, region shares and outlets from the article index, unions the outlets with the sets already on the story’s document and on those of stories it absorbed, keeps the earliest first time and upserts the story document; an absorbed story’s document is marked merged, so page queries exclude it, and deleted at the following build, once that upsert has been acknowledged. A story’s numbers are only used by the builder itself, so they never need to be fresher than one build.',
    },
    {
      question: 'How are stories ranked: freshness against importance?',
      options: [
        {
          name: 'Newest first',
          pros: 'Simple and obviously fresh.',
          cons: 'One minor article pushes a major story down, and a busy wire floods the page.',
        },
        {
          name: 'Most outlets first',
          pros: 'Importance by how much of the press covers it.',
          cons: 'Yesterday’s big story stays on top all day, and syndicated copies inflate it.',
        },
        {
          name: 'Importance times a decay on the latest original article',
          pros: 'A breaking story with many outlets rises within minutes, and a story whose latest original article ages fades.',
          cons: 'Weights and a half-life to tune, and they are editorial choices dressed as numbers.',
        },
      ],
      choice:
        'Importance times decay. Importance is 2 for each distinct outlet of tier A, 1 for tier B, 0.5 for tier C and 0.25 for each outlet that only syndicated. The score is the log of 1 plus importance, times an exponential decay with a 4-hour half-life on the time of the story’s latest original article, times 1 plus half the share of its outlets from the page’s region. The 1 keeps a story with a single tier B or tier C outlet above zero, so it still ranks by age. The story index answers each page with a function score query, so the decay is applied at build time, and a story nobody touches still sinks every minute.',
    },
    {
      question: 'How do we serve pages to a huge audience?',
      options: [
        {
          name: 'Query and rank per request',
          pros: 'Always the latest state, with nothing extra to store.',
          cons: 'The same expensive query runs millions of times a minute, and a spike reaches the database directly.',
        },
        {
          name: 'Precomputed pages in a cache cluster behind an API',
          pros: 'Reads are memory lookups.',
          cons: 'A cluster and an API in the path of every miss, which is where a spike lands when cached copies expire together.',
        },
        {
          name: 'Precomputed pages as files in S3 behind the CDN',
          pros: 'Origin load follows the number of files, 500, not the number of readers; S3 and CloudFront scale on their own.',
          cons: 'Up to a minute and a half for a change to reach the file, and every page is rewritten each minute whether it changed or not.',
        },
      ],
      choice:
        'Files in S3 behind CloudFront, one per category and region, 500 in all, each holding the whole ranked list of up to 100 stories so that scrolling never shifts. Origin Shield in the bucket’s Region puts one cache in front of S3, so a page is read from S3 about once per 30 seconds, about 17 reads a second for all 500. A breaking news spike of 500,000 requests a second needs the distribution’s request quota raised from its default of 250,000, to 750,000.',
    },
    {
      question: 'How long may the CDN keep a page?',
      options: [
        {
          name: 'A long lifetime and an invalidation after every build',
          pros: 'Readers get a new build as soon as each invalidation completes.',
          cons: 'An invalidation of /pages/* every minute is 43,200 paths a month with completion times nobody bounds, and wildcards are limited to one a second.',
        },
        {
          name: 'No CDN caching of pages',
          pros: 'Every request reads the latest file.',
          cons: 'Every request reaches S3, and 500,000 a second on 500 keys is far beyond one prefix’s read rate.',
        },
        {
          name: 'A short lifetime per layer, invalidation only for takedowns',
          pros: 'A fixed, explainable bound on staleness with nothing to call, and invalidations only where a delay matters legally.',
          cons: 'Up to 100 seconds of staleness for every reader, and up to three layers each keep their own copy.',
        },
      ],
      choice:
        'Cache-Control max-age=10, s-maxage=30, stale-if-error=0 on every page file and story page, with a cache policy whose maximum TTL is 30 seconds. A request passes up to three CloudFront layers (the edge, the regional cache and Origin Shield). Each may hold a copy 30 seconds, and a layer can fill from a copy the one behind it already held, so a copy is at most about 3 × 30 = 90 seconds behind the file, plus 10 in the app; a request that skips a layer only shortens that. stale-if-error=0 keeps an expired copy from being served while the origin fails, which costs errors during an S3 outage and keeps the bound true. The 30-second lifetime still lets CloudFront collapse simultaneous misses.',
    },
    {
      question: 'How personal is the home page?',
      options: [
        {
          name: 'A feed per reader, written when articles arrive',
          pros: 'Fully personal and fast to read.',
          cons: 'Every story fans out to millions of readers, most of whom never open the app that day.',
        },
        {
          name: 'Merged per request on the server',
          pros: 'One merge rule for every client.',
          cons: 'Every home view reaches the origin, about 40% of all requests, and a spike reaches it tenfold.',
        },
        {
          name: 'Merged on the device from shared files',
          pros: 'The origin never sees a home view; the CDN serves the same files to everyone.',
          cons: 'The merge rule ships in the apps and the web client, and personalization is limited to follows, hides and region.',
        },
      ],
      choice:
        'On the device. The app reads its region’s top page and up to 20 followed category pages from the CDN, boosts stories that followed sources cover, drops outlets the reader hid and keeps each story once. The profile is under 4 KB, read at most once an hour and written with a version check; that is the only per-reader request. Ranking per reader is out of scope.',
    },
    {
      question: 'How do corrections, retractions and takedowns reach every page?',
      options: [
        {
          name: 'Through the index: update it, and wait for the next build',
          pros: 'One path for every change.',
          cons: 'The bound then depends on the stream, the relay, the processor and the index, and an index outage freezes a retracted article on every page.',
        },
        {
          name: 'Invalidate every affected page at the CDN',
          pros: 'Fast removal from caches.',
          cons: 'Useless while the file in S3 still lists the article, and billed per path.',
        },
        {
          name: 'Check every listed article in the table at each build',
          pros: 'A bound that holds as long as the builder runs, whatever state the index is in.',
          cons: 'About 30,000 strongly consistent reads a minute.',
        },
      ],
      choice:
        'The table check. A correction from a feed updates the article’s text, conditional on observedAt so an older fetch cannot win; a retraction or takedown sets status retracted. Every build reads the articles it is about to list with ConsistentRead and takes titles and status from there, so a change stored before a build starts is in its files 30 seconds later, 35 in a surge, within about 90 to 95 seconds of being stored, and reaches readers within about 3 minutes. If the index cannot answer, the builder rebuilds each page from its previous version with the same check, so retractions still apply while rankings freeze. A takedown adds an invalidation of /pages/* and the story’s path after the files are written.',
    },
  ],
  wrapUp:
    'Poll each feed at its own pace with conditional requests inside a budget per publisher, claimed by a conditional write and paced by message delays, and take push with a slow safety poll. Store each article once under a hash of its canonical URL, let the table’s stream drive a processor that folds copies by SimHash bands and joins stories through a similarity query, with one write per article. Make the page builder the single owner of story numbers, rebuild 500 files a minute with every listed article checked in the table, and serve them through a CDN with 30-second lifetimes, so readers scale on the CDN and a retraction leaves every page within about 3 minutes.',
  guarantees: {
    provides: [
      {
        property: 'One item per article',
        promise:
          'An article is stored once per canonical URL: its id is a hash of that URL, and the first write is conditional on the item not existing. A second poll, a push of an item already polled, a sender’s retry or a duplicated job all land on the same item. A 204 to a push means every item in it is stored.',
      },
      {
        property: 'Poll ownership',
        promise:
          'A feed is claimed once per due time, by a conditional write that moves its due time 5 minutes ahead and adds 1 to its claim number. Only one copy of a duplicated job polls, because the fetcher’s start write requires startedClaim to be below the job’s claim and sets it, and the result write likewise requires doneClaim below it. A lost job brings the feed back 5 minutes later; a feed with 3 polls started and no result is parked for 6 hours with attempts reset to 0, while jobs deleted unfetched do not count.',
      },
      {
        property: 'Politeness',
        promise:
          'While one scheduler task runs, a domain is sent at most its budget in each minute, in evenly spaced slots, and a backlog adds at most 10 seconds of that budget, because late jobs are deleted unfetched. Each request is limited to 10 seconds, so a domain that hangs holds at most its budget a second times 10 seconds of workers: 50 of 200 for the largest budget of 300 a minute, and 100 of 200 in a catch-up after the fetchers stall, which adds at most 10 seconds of its budget. A domain under a Retry-After gets no new claims until it ends, and fetchers delete its queued jobs unfetched, reading blockedUntil from a cache at most 1 second old; only requests already in flight or started within that second still go out.',
      },
      {
        property: 'Processing',
        promise:
          'Every committed change to an article is in the table’s stream for 24 hours and reaches the processor at least once through the relay and the queue, which retries it for about a day before the dead-letter queue keeps it for the rest of its 14 days from first enqueue, about 13. Repeats are harmless: clustering is a write conditional on storyId not existing, and the index keeps only the highest rev of each article.',
      },
      {
        property: 'Stories',
        promise:
          'Each article is in at most one story at a time: storyId is one attribute, set once. A merge points the younger story at the older one, conditional on both being active and unchanged since they were read, so concurrent merges cannot lose an absorbed story, and never rewrites an article; its page answers 301 to the older story. A story’s numbers have one writer, the page builder.',
      },
      {
        property: 'Freshness',
        promise:
          'Over 28 days, 99% of new articles are in a story within 60 seconds of being stored, and 99% of the 500 page rewrites due each minute are made from fresh index answers. A reader’s copy of a page or a story page is at most about 100 seconds behind the file or the API answer it came from.',
      },
      {
        property: 'Retractions and corrections',
        promise:
          'While the builder runs, a retraction, takedown or correction stored before a build starts is in that build’s files, which are written within 30 seconds of its start, 35 in a surge, so within about 90 to 95 seconds of being stored; readers have it within about 3 minutes, 195 seconds at worst. The bound does not depend on the stream, the processor or the index, because every build reads the listed articles from the table with strongly consistent reads. Story pages filter retracted articles at read time through the byStory index, which trails the table by its propagation, normally under a second, so a reader’s copy of a story page drops the article within about 100 seconds, inside the same bound. A publisher can retract only articles of its own domain; removing anything else takes the trust and safety role.',
      },
      {
        property: 'Profiles',
        promise:
          'A profile changes only by a write conditional on the version read, so two devices cannot overwrite each other silently, and a retry of a write that succeeded answers 200 because the stored profile already equals its body.',
      },
    ],
    assumes: [
      'DynamoDB applies a conditional write or a transaction atomically, a strongly consistent read returns every write acknowledged before it, and the stream holds every committed write once, in order per item, for 24 hours.',
      'S3 returns the latest version of an object to any read that starts after the write is acknowledged.',
      'CloudFront keeps a copy no longer than s-maxage within the cache policy’s maximum TTL, and with stale-if-error=0 does not serve an expired copy when the origin fails.',
      'OpenSearch accepts an externally versioned write only when its version is greater than the stored one.',
      'A feed keeps an item listed for at least two of its intervals and for at least 10 minutes, so the poll after a crash, which comes when the 5-minute claim ends, still finds it. Push senders send again after an answer that is not 2xx.',
      'Only one scheduler task runs at a time: its service is deployed with at most 100% and at least 0% of its one task.',
      'Our clocks agree within a second. Slots, observedAt and indexedAt come from different machines, and the builder’s 2 minutes of overlap cover far more than that. A pushed observedAt is the partner’s signed timestamp, so it orders only that partner’s own pushes, and the receiver refuses one more than 5 minutes off our clock.',
    ],
    doesNotGuarantee: [
      'Seeing an article sooner than its feed’s interval plus up to a minute of pacing: every 1 to 2 minutes for 1-minute feeds, up to about 2 hours for the quietest feeds, and up to 2 hours for an item a push lost, until the safety poll.',
      'Fresh articles from a publisher in backoff or under a Retry-After. Its feeds wait, which is what it asked for, and Busy feeds stale counts its busy feeds as stale.',
      'That one event is always one story. Two first articles that arrive within about a second can start two stories until a later article’s hits merge them; a story that grows too broad is never split; coverage after 48 quiet hours starts a new story.',
      'Perfect folding. A fingerprint within 3 bits can fold two different texts, and a copy rewritten beyond 3 bits stays an original. Importance counts the outlet set kept on the story document, so a copy that was not folded counts as an original outlet.',
      'The retraction bound when a build runs longer than 35 seconds. The bound stretches by the overrun, and a build that passes 60 seconds delays the next one; Pages stale pages when builds stay above 45 seconds.',
      'The retraction bound while the builder is down. Pages stop changing, retracted articles included, until a new task runs, about a couple of minutes; Pages stale pages. Copies already on readers’ devices are not recalled.',
      'Rankings during an index outage. The builder rewrites pages from their previous versions with the table check, so retractions and corrections still apply, but new stories and new rankings wait, and new articles are not clustered until the index is back.',
      'Pages during an outage of S3 or the Read API. stale-if-error=0 makes the CDN return the error rather than an old copy, the price of a freshness bound that holds during errors.',
      'Budgets during an overlap of two scheduler tasks, which the deployment settings prevent but a task the container service has lost contact with could cause. Each feed is still claimed once per due time; a domain could see up to twice its budget for a minute or two.',
      'Articles whose stream records expire unprocessed, after the relay is stopped for more than 24 hours. They stay stored without a story until replayed from an export of the articles table filtered on a missing storyId; Relay behind pages about a day before that.',
      'An item that drops out of a feed between a crashed poll and the next one, or while the feed is in backoff, parked or under a Retry-After. It is never stored. Nor is an item whose publisher time is already more than 2 days old when it is first seen, as after a publisher blocked us for days.',
      'A retraction that arrives before its article is stored. It answers 404, and if the publisher does not send it again, the article goes live when it is stored and stays until a later retraction or a takedown finds it.',
      'Removing a takedown faster than the cache lifetimes. The invalidation usually helps, and its completion time is not bounded.',
      'Order between pushes a partner re-signs. A retry of an older push signed again with a new timestamp counts as newer and can set an article’s text back until the partner’s next change.',
      'File order during a builder deploy. Two builders run for about a minute, and an older build that finishes after a newer one can write a file up to a minute older, so the freshness and retraction bounds stretch by about a minute while a deploy runs.',
      'Story numbers that shrink. The outlet set on a story document only grows, so an outlet whose only article is retracted still counts in importance until the story fades.',
      'Corrections reaching the index for articles more than 3 days old, whose daily index has been deleted. Pages and story pages read text from the table, so readers still see the correction.',
    ],
  },
  failures: [
    {
      scenario: 'A fetcher stores two new articles and crashes before it records the poll.',
      impact:
        'The two articles are stored and on their way through the stream. The feed keeps its old validators, and its job comes back after the 60-second visibility, past its notAfter, so it is deleted unfetched.',
      detection: 'Lambda Errors on the fetcher. Nothing user-facing for one job.',
      recovery:
        'The claim ends 5 minutes later and the feed is polled again; with the old validators it downloads the whole feed, finds both ids already stored, records the poll and moves on. The crashed poll left attempts at 1, below the 3 that park a feed.',
    },
    {
      scenario: 'The poll scheduler dies, or is replaced by a deploy.',
      impact:
        'No new polls are planned until a new task runs, about a couple of minutes. Jobs already queued still run, and claimed feeds whose jobs never went out come back after 5 minutes. Busy feeds go a few minutes without a poll.',
      detection:
        'Busy feeds stale, through its clause on NumberOfMessagesSent on the poll queue, which falls toward zero within a minute; the scheduler’s own counts go missing too.',
      recovery:
        'The new task plans the next minute; the due index holds every feed that is late, and each domain’s budget spreads the catch-up. Pushes keep arriving meanwhile.',
    },
    {
      scenario: 'A large publisher hangs, then answers 429 with a Retry-After.',
      impact:
        'Its feeds go stale. Its polls hold at most its budget a second times 10 seconds of workers, 26 for w9 and at most 50 of 200 for any domain, 100 in a catch-up after a stall, so other publishers are polled as usual.',
      detection:
        'Per-feed failures in the fetcher logs; Busy feeds stale if its busy feeds are a large share of the 2,000.',
      recovery:
        'Automatic: each feed backs off by doubling up to 6 hours, and the Retry-After pauses the domain through blockedUntil. The first successful poll resets that feed. A publisher that blocks for days is a conversation with it, not a setting.',
    },
    {
      scenario: 'A feed makes the parser crash or spin on every poll.',
      impact:
        'Each claim ends without a result. Parsing has its own 5-second limit inside the function, so a spinning parser costs one invocation, not the fleet.',
      detection: 'Lambda Errors and the FeedsParked count from the scheduler.',
      recovery:
        'After 3 polls started with no result the scheduler parks the feed for 6 hours and resets attempts to 0, so it costs at most 3 requests every 6 hours. A parser fix ends it.',
    },
    {
      scenario: 'The fetchers stop for 15 minutes, after a bad deploy.',
      impact:
        'Jobs wait in the poll queue past their notAfter and are deleted unfetched when fetchers return; claims end and feeds come due again every 5 minutes. Busy feeds go about 15 minutes without a poll; pushes keep arriving.',
      detection: 'Poll backlog from the queue’s own age, and Busy feeds stale.',
      recovery:
        'Roll back. A job deleted unfetched never wrote startedClaim, so attempts did not move and no feed is parked. The scheduler claims the late feeds within each domain’s budget, so the catch-up spreads over the next minutes instead of bursting at publishers.',
    },
    {
      scenario: 'A WebSub hub stops delivering, or a feed’s lease lapses.',
      impact: 'Articles from that feed stop arriving by push and wait for the 2-hour safety poll.',
      detection:
        'The safety poll stores an item more than 5 minutes old that push never delivered and counts PushMissed for the feed.',
      recovery:
        'The feed is polled adaptively for 24 hours; the safety poll renews its lease. If pushes keep failing, an operator moves the feed to poll mode.',
    },
    {
      scenario: 'The relay stops after a bad deploy.',
      impact:
        'Articles are stored but not clustered or indexed; their stream records wait. Pages keep their stories, and retractions still apply through the table check. Records left unprocessed for 24 hours leave the stream.',
      detection: 'Relay behind from IteratorAge within minutes; Clustering late soon after.',
      recovery:
        'Roll back. The relay drains the stream in order, and the processor’s conditions make every repeat harmless. Records that expired are replayed from an export of the articles table filtered on a missing storyId.',
    },
    {
      scenario:
        'The processor crashes after its clustering write and before it indexes the article.',
      impact:
        'The article has its story in the table but is not searchable, so for up to 30 seconds a related article cannot find it.',
      detection: 'Lambda Errors on the processor; nothing user-facing.',
      recovery:
        'The message comes back after the visibility the processor set first, 30 seconds; the processor finds the storyId, indexes the current rev and deletes it. The stream record of the clustering write would index it anyway.',
    },
    {
      scenario: 'The article index is unavailable for an hour.',
      impact:
        'New articles are stored but not clustered; their messages back off from 30 seconds to 15 minutes. The builder cannot rank, so it rewrites every page from its previous version with the table check: rankings freeze, retractions and corrections still apply.',
      detection:
        'Index unhealthy from ClusterStatus.red or ClusterIndexWritesBlocked; Pages stale and Clustering late within minutes.',
      recovery:
        'When the index answers, each message returns within its delay, at most 15 minutes, and the backlog of about 23 × 3,600 ≈ 83,000 new articles drains at up to 250 a second, about 6 minutes of work, so it is gone about 15 minutes after recovery; the next builds catch the touched stories through their cursor. Messages that reach about 100 tries, after a day, wait in the dead-letter queue.',
    },
    {
      scenario: 'The page builder dies, or its zone is lost.',
      impact:
        'Page files stop changing until a new task runs, about a couple of minutes: new stories and retractions wait. Readers keep getting the last files.',
      detection: 'Pages stale, from FreshPagesBuilt going missing, which counts as breaching.',
      recovery:
        'ECS starts a task in a healthy zone. It reads its cursor and recomputes every story touched since, in pages of 1,000, then rebuilds all 500 pages. A gap of 2 minutes costs 1,000 of the 201,600 rewrites the objective allows to miss in 28 days.',
    },
    {
      scenario:
        'Big news breaks: 200 new articles a second for a quarter of an hour, 500,000 reader requests a second.',
      impact:
        'Readers are served by the CDN, at two thirds of its raised quota, with cache fills near 700 a second as usual and the Read API at about 9,000 a second, 60% of its 15 tasks. Processors run at about 36 of 45 and the index at about 44%; joins write only their own articles.',
      detection:
        'Nothing pages. CloudFront Requests and the processor’s concurrency rise on the dashboards.',
      recovery:
        'None needed. The cap of 45 processors is what keeps a surge, or a backlog draining, from becoming more load on the index than it serves.',
    },
    {
      scenario: 'An article makes the processor throw on every try.',
      impact:
        'That article stays without a story. Its message retries on the backoff, 30 seconds doubling to 15 minutes, costing one invocation each time, and other messages are unaffected.',
      detection: 'Work parked, once the message reaches the dead-letter queue after about a day.',
      recovery:
        'Fix the bug and redrive within about 13 days: a dead-letter message keeps its first enqueue time and is deleted 14 days after it, and it spent about a day retrying. The processor clusters it as if new.',
    },
    {
      scenario: 'An Availability Zone is lost.',
      impact:
        '5 of 15 Read API tasks go; 10 carry about 2,100 requests a second at peak, or 9,000 in a spike at 90%. One of 3 index nodes goes; the 2 left serve a breaking surge at 67%. If the scheduler or the builder ran there, it restarts within a couple of minutes.',
      detection:
        'ECS RunningTaskCount, HealthyHostCount on the Read API’s target group, OpenSearch Nodes and ClusterStatus.yellow.',
      recovery:
        'ECS replaces tasks in the healthy zones and OpenSearch rebuilds replicas there. Lambda, DynamoDB, SQS, S3 and CloudFront are regional or global and keep going.',
    },
  ],
  capacity: {
    assumptions: [
      '50,000 feeds on 20,000 domains: 2,000 with a 1-minute interval (polled every 1 to 2 minutes), 10,000 every 5 minutes, 18,000 every 30 and 20,000 every 2 hours, the 5,000 push feeds among them. 80% of polls answer 304; a full answer is about 100 KB with 20 items.',
      '2 million new articles a day, peak 3 times the average, and 200 a second for a quarter of an hour in breaking news. 30% are pushed, 25% are near duplicates, 30% start a new story. 10% are corrected once.',
      'An article item is about 1 KB; a story page lists the newest 100 articles at about 600 bytes each.',
      'Planning figures, to confirm with a load test: 0.4 seconds per poll on average, 120 ms per pushed item, 150 ms for a clustering pass and 30 ms for an index pass of the processor, 300 small searches a second per index node of 4 vCPU, 1,000 requests a second per Read API task of 1 vCPU, and a build of about 30 seconds, 35 in breaking news.',
      '100 million readers a day, 10 requests each, peak 4 times the average with 5 million online; a spike is 10 times the peak with 30 million online. The app reads its profile at a random moment of each hour of use, not on opening, so the arrivals of a spike spread their profile reads over the hour instead of landing in its first minutes. About 40% of requests are for home page files and 20,000 distinct story pages are opened in any 30 seconds.',
      'A page file is about 60 KB, 15 KB compressed; an average answer at the CDN is about 15 KB.',
    ],
    estimates: [
      {
        label: 'Polls',
        value: 'about 80 a second, 6.9 million a day',
        math: '2,000 × 60 + 10,000 × 12 + 18,000 × 2 + 20,000 × 0.5 = 286,000 an hour ÷ 3,600 ≈ 79/s; × 86,400 ≈ 6.9M. An upper bound: 1-minute feeds whose slot is in the second half of a minute wait an extra minute, so the real rate is nearer 70/s, and the sizing keeps the 80.',
      },
      {
        label: 'Polling every feed every minute instead',
        value: 'about 830 a second',
        math: '50,000 ÷ 60 ≈ 833/s, about ten times as many, almost all answered "nothing new".',
      },
      {
        label: 'Fetch workers',
        value: 'about 32 busy of 200, 16%',
        math: '80/s × 0.4 s ≈ 32. One domain that hangs: budget ÷ 60 × 10 s, at most 300 ÷ 60 × 10 = 50, plus up to 10 s of its jobs at once in a catch-up after a stall, 100 in all; w9’s 2.6 polls a second × 10 s = 26, so 32 − 1 + 26 ≈ 57, 29%.',
      },
      {
        label: 'Push receiver',
        value: 'about 3 busy of 50 at peak, 7 in breaking news',
        math: '30% of 70/s = 21 pushed articles a second × 0.12 s ≈ 2.5, 5% of its reserved 50; 30% of 200 = 60 a second × 0.12 ≈ 7, 14%.',
      },
      {
        label: 'Poll traffic',
        value: 'about 1.6 MB a second in',
        math: '20% of 80/s = 16 full answers × 100 KB.',
      },
      {
        label: 'New articles',
        value: '23 a second on average, 70 at peak, 200 in breaking news',
        math: '2M ÷ 86,400 ≈ 23/s; × 3 ≈ 70/s.',
      },
      {
        label: 'Article and story writes',
        value: 'about 270 a second at peak, 780 in breaking news',
        math: 'Per article: insert 1; joining a story 1 (70%) or a transaction with the new story, 2 × 2 = 4 (30%); 1 on the byStory index. 1 + 0.7 + 1.2 + 1 = 3.9. 70 × 3.9 ≈ 273, 7% of the 4,000 a new on-demand table sustains; 200 × 3.9 = 780, 20%. Counted as one table, although a new story’s item is written to the stories table. Corrections, 10% of articles, add about 7 a second at peak and as many on the index, left out.',
      },
      {
        label: 'Reads for polls',
        value: 'about 160 read units a second',
        math: '16 full answers × 20 items = 320 ids/s in BatchGetItem, eventually consistent, 0.5 unit each.',
      },
      {
        label: 'Sources table',
        value: 'about 240 writes a second, plus 320 on the due index',
        math: '80 claims + 80 start writes + 80 results; claims and results move nextPollAt, the index sort key, which is 2 index writes each.',
      },
      {
        label: 'Processor messages',
        value: 'about 140 a second at peak, 400 in breaking news',
        math: 'Two stream records per new article (insert, clustering), plus one per correction or retraction: 70 × 2 = 140; 200 × 2 = 400.',
      },
      {
        label: 'Processor concurrency',
        value: 'about 13 of 45 at peak, 36 in breaking news',
        math: '70 × (0.15 + 0.03) ≈ 12.6, 28%; 200 × 0.18 = 36, 80%. The cap of 45 drains at most 45 ÷ 0.18 = 250 articles a second, 500 searches, 56% of the index’s 900 and 83% of the 600 left after a zone.',
      },
      {
        label: 'Index searches',
        value: '140 a second at peak, 400 in breaking news, against 900',
        math: 'Two searches per article in one _msearch: 70 × 2 = 140, 16% of 3 nodes × 300; 400 is 44%, and 67% of the 600 two nodes serve after a zone. The builder adds about 8 page queries a second and two aggregations a minute.',
      },
      {
        label: 'Index storage',
        value: 'about 18 GB of articles and 8.4 GB of stories, with replicas',
        math: '3 daily indexes × 2M × 1.5 KB ≈ 9 GB, × 2 for one replica; story documents kept 7 days after their latest article and then deleted by the builder: about 600,000 new stories a day × 7 ≈ 4.2M × 1 KB ≈ 4.2 GB, × 2 = 8.4 GB.',
      },
      {
        label: 'Articles table storage',
        value: 'about 60 GB, plus about 36 GB on the byStory index',
        math: '2M a day × 30 days = 60M items × 1 KB ≈ 60 GB; the byStory index projects about 600 bytes of each, ≈ 36 GB. TTL deletes an item within a few days of its expiresAt, so a little more is held.',
      },
      {
        label: 'Page builds',
        value: '500 files a minute, about 30,000 article reads',
        math: '20 categories × 25 regions = 500. Listed articles: up to 5 per story × 100 stories × 500 pages, about 30,000 distinct; strongly consistent, 1 unit each ≈ 500/s averaged over the minute and about 1,000/s while the 30-second build runs, far under the 12,000 reads a second the table sustains. 30 s of every 60 is 50%, 35 s is 58%.',
      },
      {
        label: 'Reader requests',
        value: 'about 50,000 a second at peak, 500,000 in a spike',
        math: '100M × 10 = 1B a day ÷ 86,400 ≈ 11,600/s; × 4 ≈ 46,000. Against the quota raised to 750,000: 7% and 67%.',
      },
      {
        label: 'CDN bandwidth',
        value: 'about 60 Gbps in a spike',
        math: '500,000 × 15 KB = 7.5 GB/s ≈ 60 Gbps, 40% of the default 150 Gbps a distribution allows.',
      },
      {
        label: 'Cache fills at the origin',
        value: 'about 17 a second to S3 and 670 to the Read API',
        math: 'About one fill per object per 30 s through Origin Shield: 500 ÷ 30 ≈ 17; 20,000 story pages ÷ 30 ≈ 670. A spike does not change the number of distinct objects. Profile reads are not cached and are counted under the Read API.',
      },
      {
        label: 'Read API',
        value: 'about 2,100 a second at peak, 9,000 in a spike; 15 tasks',
        math: 'Story pages 670 + profiles 5M ÷ 3,600 ≈ 1,400 + writes ≈ 12. Spike: 670 + 30M ÷ 3,600 ≈ 8,300. 15 × 1,000 = 15,000: 14% and 60%; 10 tasks after a zone: 21% and 90%.',
      },
      {
        label: 'Story page reads',
        value: 'about 5,400 read units a second',
        math: '100 × 600 B = 60 KB eventually consistent = 7.5 units, plus 0.5 for the story item: 8 × 670 ≈ 5,360, 36% of the byStory index’s warm 15,000.',
      },
      {
        label: 'Profile reads',
        value: 'about 700 read units a second at peak, 4,150 in a spike',
        math: '1,400 and 8,300 GetItem, eventually consistent, under 4 KB: 0.5 unit each.',
      },
      {
        label: 'Takedown invalidations',
        value: 'about 6,000 paths a month',
        math: 'About 100 takedowns a day × 2 paths × 30 days; the first 1,000 a month are free.',
      },
      {
        label: 'Error budgets over 28 days',
        value:
          'API and edge 0.1%; clustering 1% late; 201,600 missed page rewrites; busy feeds 1% stale',
        math: '40,320 minutes in 28 days. Pages: 1% of 500 × 40,320 = 201,600 rewrites, about 6.7 hours with no build. 0.5% over any 6 hours is half the budget.',
      },
    ],
    implications: [
      'Readers are the load and the CDN carries it: 500,000 requests a second become about 700 cache fills and 8,300 profile reads at the origin, because cached objects are filled per object, not per reader. A choice that keeps a request off the origin (files, device merge, 30-second lifetimes) is worth more than one that speeds up the origin.',
      'Ingestion is small and bursty: 80 polls and 23 articles a second on average, 200 in breaking news. Its limits are politeness and hot spots, which is why budgets are per domain and story numbers have one writer.',
      'The processor’s cap of 45 is the dial between clustering delay and index load: 36 busy in a surge, and a backlog drains at up to 250 articles a second without asking the index for more than it serves, even after a zone.',
      'The Read API runs 15 tasks where 3 would carry the peak, sized for the spike and a zone together: 90% then. Deploys start new tasks before stopping old ones, at least 100% and at most 150% of 15, and a task is ready at its health check because it loads no state.',
      'The scheduler is one task deployed at most 100% and at least 0%, so a deploy or a restart is a gap of a couple of minutes and two schedulers never run from a deploy. The builder is one task deployed at least 100% and at most 200%: two builders for a minute write the same files from nearly the same state; an older build that finishes after a newer one can set a file back by up to a minute, which the doesNotGuarantee list states.',
      'The store load shown on the diagram is the busier of article writes against the 4,000 a new table sustains and story page reads against the byStory index’s warm 15,000. In the first-version breaking stage the processors sit at their cap, which is at most 500 searches a second, 56% of the index, and the store is drawn at 45 to show the retried story writes on top of the same reads: an illustration, not an estimate.',
    ],
  },
  infrastructure: {
    provider: 'AWS',
    intro:
      'One concrete way to run this design on AWS, in one Region across three Availability Zones, with readers served from CloudFront edges worldwide. Publishers and the trust and safety tool are outside this design. The services below are examples that fit, not the only option.',
    items: [
      {
        part: 'CDN',
        service:
          'Amazon CloudFront, one distribution with AWS WAF and additional metrics turned on: /pages/* from the page bucket through Origin Access Control and /stories/* from the Read API’s load balancer, both with Origin Shield and a cache policy on the path alone (minimum TTL 0, default and maximum 30 seconds); /me/* not cached; request quota raised to 750,000 a second',
        why: 'Every reader request passes through it, and almost all are answered from cache. Origin Shield puts one cache in front of each origin, so a file is read about once per 30 seconds whatever the traffic.',
        watch:
          'Requests, 5xxErrorRate, 4xxErrorRate and BytesDownloaded; CacheHitRate and OriginLatency, which need additional metrics. WAF BlockedRequests per rule.',
      },
      {
        part: 'Page files',
        service:
          'Amazon S3, a private bucket with Block Public Access, read only by CloudFront through Origin Access Control and written only by the builder’s role; keys pages/{region}/{category}.json with Cache-Control set on each object',
        why: '500 small files replaced whole every minute; S3 serves the new version to every read that starts after the write.',
        watch:
          '5xxErrors, GetRequests and PutRequests from request metrics, turned on for the bucket.',
      },
      {
        part: 'Read API',
        service:
          'An Application Load Balancer that serves only this API, with AWS WAF, in front of Amazon ECS on AWS Fargate: 15 tasks of 1 vCPU, 5 per zone, minimum healthy 100%, maximum 150%',
        why: 'Story pages from the articles table, profiles, and nothing else, so its error ratio measures only this. Stateless, so a new task is ready at its health check.',
        watch:
          'ALB RequestCount, TargetResponseTime, HTTPCode_Target_5XX_Count, HTTPCode_ELB_5XX_Count and HealthyHostCount; ECS CPUUtilization.',
      },
      {
        part: 'Ingest API',
        service:
          'Amazon API Gateway, a Regional REST API with AWS WAF: /ingest and /websub to the push receiver, /admin/takedowns with IAM authorization to the takedown handler; both AWS Lambda functions outside the VPC, reserved concurrency 50 and 5',
        why: 'Partners and hubs post here; signatures are checked in the function with each source’s secret. IAM authorization keeps the takedown route to one role.',
        watch:
          'API Gateway Count, 4XXError, 5XXError and Latency; Lambda Errors, Throttles and Duration.',
      },
      {
        part: 'Tables',
        service:
          'Amazon DynamoDB, on-demand: domains; sources with a due index on shard and nextPollAt; articles with a stream of new and old images, TTL on expiresAt, a byStory index on storyId and firstSeenAt projecting title, link, outlet, status and dupOf (reads warmed to 15,000 a second) and a sparse purge index on purgePending; stories; profiles; and one control item for the build cursor',
        why: 'Every state change is a conditional write on one item, or a transaction of up to three; the articles stream carries every change to the relay, so no writer has a second step to lose.',
        watch:
          'ThrottledRequests per operation, ReadThrottleEvents and WriteThrottleEvents on each table and index, WriteKeyRangeThroughputThrottleEvents, ConsumedReadCapacityUnits, ConsumedWriteCapacityUnits, ConditionalCheckFailedRequests, TransactionConflict and SuccessfulRequestLatency.',
      },
      {
        part: 'Poll scheduler',
        service:
          'Amazon ECS on AWS Fargate, one task of 1 vCPU, maximum 100% and minimum healthy 0%',
        why: 'One task keeps each domain’s budget a single count. The deployment settings stop the old task before the new one starts, so a deploy never runs two.',
        watch:
          'ECS RunningTaskCount (Container Insights). Custom: BusyFeeds, BusyFeedsStale and FeedsParked.',
      },
      {
        part: 'Poll queue',
        service:
          'Amazon SQS standard queue, 60-second visibility, 1 hour of retention, no dead-letter queue',
        why: 'The per-message delay places each job in its slot. A job is worth nothing 10 seconds after its slot, so a late one is deleted and the claim brings the feed back.',
        watch:
          'NumberOfMessagesSent, ApproximateAgeOfOldestMessage, ApproximateNumberOfMessagesVisible and ApproximateNumberOfMessagesDelayed.',
      },
      {
        part: 'Fetchers',
        service:
          'AWS Lambda outside the VPC with an SQS event source mapping: batch size 1, maximum concurrency 200, reserved concurrency 200, 20-second timeout, 512 MB',
        why: 'Polls are short and bursty, and a function outside the VPC reaches publishers without a NAT gateway. The cap is the 200 workers whose share one publisher can hold is bounded by its budget.',
        watch:
          'Errors, Throttles, Duration and ConcurrentExecutions. Custom: ArticlesStored, polls by outcome (304, 200, error) and PushMissed.',
      },
      {
        part: 'Stream relay',
        service:
          'AWS Lambda with a DynamoDB Streams event source mapping on the articles table: batch size 100, a 1-second batching window, starting at TRIM_HORIZON, retries until records expire',
        why: 'Turns each change into a process message. It reads only keys and rev, so an SQS error is the only thing that fails it, and then the shard waits instead of skipping.',
        watch: 'IteratorAge, Errors and Duration.',
      },
      {
        part: 'Process queue and processor',
        service:
          'Amazon SQS standard queue (a default visibility of 120 seconds, six times the function’s timeout, for a crash before the processor sets its own; 4 days of retention, redrive after 100 receives to a dead-letter queue kept 14 days) and AWS Lambda in private subnets of the three zones, with VPC endpoints for DynamoDB and SQS: batch size 1, maximum concurrency 45, reserved concurrency 45, 20-second timeout',
        why: 'Each message retries on its own. The processor sets the message’s visibility before any call, 30 seconds doubling to 15 minutes, always longer than its timeout, so an outage of the index waits rather than failing healthy work. The cap bounds the load on the index in a surge.',
        watch:
          'ApproximateAgeOfOldestMessage and ApproximateNumberOfMessagesVisible on the queue, ApproximateNumberOfMessagesVisible on the dead-letter queue; Lambda Errors, Throttles and ConcurrentExecutions. Custom: ClusteredOnTime.',
      },
      {
        part: 'Article index',
        service:
          'Amazon OpenSearch Service in the VPC: 3 dedicated master nodes, 3 data nodes of 4 vCPU with zone awareness across three zones, one replica; daily article indexes deleted after 3 days by Index State Management, and one story index whose documents the builder deletes 7 days after a story’s latest article; access by IAM role',
        why: 'Band lookups, similarity queries, the touched-story aggregations and the page queries with a function score are all search problems. Only the processor writes articles and only the builder writes stories, each with an external version or as a recomputation.',
        watch:
          'ClusterStatus.red, ClusterStatus.yellow, ClusterIndexWritesBlocked, Nodes, CPUUtilization, JVMMemoryPressure, FreeStorageSpace, SearchLatency and IndexingLatency.',
      },
      {
        part: 'Page builder',
        service:
          'Amazon ECS on AWS Fargate, one task of 2 vCPU, minimum healthy 100%, maximum 200%',
        why: 'One owner of story numbers and page files. Two tasks during a deploy write the same files from nearly the same state, so the new one can start before the old one stops, at the cost of a file that can step back by up to a minute.',
        watch: 'ECS RunningTaskCount. Custom: FreshPagesBuilt and BuildDuration.',
      },
      {
        part: 'Network',
        service:
          'One VPC across three zones: private subnets for the ECS tasks, the processor and the index; gateway endpoints for DynamoDB and S3, interface endpoints for SQS and CloudWatch, and a NAT gateway per zone for the few calls without an endpoint, such as the builder’s CreateInvalidation',
        why: 'The fetchers and the push receiver run outside the VPC, so publisher traffic never crosses a NAT gateway; inside, almost all traffic goes through endpoints, and a lost zone takes only its own NAT gateway.',
        watch: 'NAT gateway ErrorPortAllocation and PacketsDropCount.',
      },
      {
        part: 'Security',
        service:
          'AWS WAF on CloudFront, the Read API’s load balancer and API Gateway; IAM roles per part; AWS Secrets Manager for each pushing source’s secret; AWS KMS; AWS CloudTrail',
        why: 'Only fetchers and the push receiver write articles, only the processor writes story ids, only the builder writes page files and invalidates, only the takedown role takes articles down, and a source writes or retracts only articles of its own domain.',
        watch:
          'WAF BlockedRequests per rule, and CloudTrail events for secret reads and role changes.',
      },
      {
        part: 'Observability',
        service: 'Amazon CloudWatch dashboards and alarms',
        why: 'Each objective is measured by the component that does the work and backed by a signal it does not publish itself: the queues, the stream’s iterator age, the load balancer and CloudFront.',
        watch: 'The objectives below and the alarms that guard them.',
      },
    ],
    limits: [
      'CloudFront defaults are 250,000 requests a second and 150 Gbps per distribution, both adjustable; the request quota is raised to 750,000 ahead of the spike.',
      'CloudFront caches an object for the lesser of its s-maxage and the cache policy’s maximum TTL, and browsers follow max-age. With stale-if-error=0 it returns the error instead of an expired copy when the origin fails. It collapses simultaneous requests for one cache key into one origin request, unless the object is sent with max-age=0 or s-maxage=0 and the minimum TTL is 0.',
      'Origin Shield is an extra caching layer between the regional edge caches and the origin; requests from the regional cache in the Origin Shield’s own Region skip it.',
      'CloudFront invalidations: 150 paths or tags a second and one wildcard invalidation a second. The first 1,000 paths a month are free, and a path with a wildcard counts as one. A second CreateInvalidation with the same CallerReference and paths returns the first one; with other paths it fails with InvalidationBatchAlreadyExists.',
      'CloudFront publishes its metrics in us-east-1; CacheHitRate and OriginLatency need additional metrics turned on.',
      'S3 supports at least 3,500 writes and 11,000 GET or HEAD requests a second per partitioned prefix, and gives strong read-after-write consistency.',
      'API Gateway REST APIs take a payload of at most 10 MB and an integration timeout of 29 seconds by default; AWS WAF attaches to REST API stages, CloudFront and Application Load Balancers.',
      'An SQS message is at most 1 MiB; jobs are under 1 KB. A message can be delayed by at most 15 minutes; pacing uses up to about 90 seconds. Visibility can be up to 12 hours and is changed per message with ChangeMessageVisibility; retention is up to 14 days.',
      'ApproximateAgeOfOldestMessage leaves out a message received three or more times without being deleted, which moves to the back of the queue, so the process queue’s age goes blind to retrying messages; Clustering late covers them, and the dead-letter queue is watched by visible messages. SQS metrics arrive once a minute, and an idle queue can take up to 15 minutes to report again.',
      'A DynamoDB partition serves 1,000 write units and 3,000 read units a second. A transactional write costs double, and TransactWriteItems takes up to 100 items. A new on-demand table sustains 4,000 writes and 12,000 reads a second, so the byStory index is warmed to 15,000 reads. A write whose condition fails still consumes write capacity, which is why fetchers read before they put.',
      'A global secondary index is eventually consistent, changing its key attribute costs two index writes, and an index short of capacity throttles writes to its table.',
      'DynamoDB Streams keep records 24 hours, each once and in order per item. A Streams event source mapping retries a failed batch until its records expire by default.',
      'DynamoDB TTL deletes expired items within a few days and the deletes appear in the stream; the relay ignores removals.',
      'An SQS event source mapping’s maximum concurrency is between 2 and 1,000 and should not exceed the function’s reserved concurrency. The reserved concurrency here sums to 300, under the account’s default of 1,000.',
      'OpenSearch Service sends most metrics every 60 seconds. ClusterStatus.red and ClusterIndexWritesBlocked are read with Maximum. ThreadpoolSearchRejected and ThreadpoolWriteRejected are cumulative and reset when a node is replaced, so no alarm uses them.',
      'OpenSearch indexes a document with version_type external only if its version is greater than the stored one; a deleted document’s version is not kept for long, which is why retracted articles stay indexed with status retracted.',
      'HTTPCode_Target_5XX_Count leaves out the 5xx the load balancer generates, HTTPCode_ELB_5XX_Count has only load balancer and zone dimensions and is reported only when nonzero, and RequestCount counts only requests for which a target was chosen. That is why the Read API has its own load balancer and its error ratio adds the ELB count to both sides.',
      'ECS maximumPercent counts running, pending and stopping tasks, and minimumHealthyPercent rounds up.',
      'A CloudWatch alarm reads more data points than its evaluation periods, so with missing data treated as breaching it fires only after the good points leave the evaluation range: a few minutes for the 1-minute alarms, about 20 minutes for 2-of-3 alarms on 5-minute windows. Alarms that evaluate metrics in the AWS/DynamoDB namespace default to ignoring missing data, and throttle metrics have points only in minutes with a throttle, so the throttle alarms read FILL(metric, 0) and set missing data to not breaching. A metric math alarm can use at most 10 metrics, which is why Tables throttled is split in two under a composite alarm.',
    ],
  },
  slos: [
    {
      objective: 'Reader requests at the edge',
      target: '99.9% answered without a 5xx, over 28 days',
      measure:
        'CloudFront 5xxErrorRate on the distribution, weighted by Requests, which includes errors from S3, from the Read API and from the CDN itself. A minute with no data counts as failed.',
    },
    {
      objective: 'Read API',
      target: '99.9% answered within 300 ms and without a 5xx, over 28 days',
      measure:
        'On the API’s own load balancer: (HTTPCode_Target_5XX_Count + HTTPCode_ELB_5XX_Count) / (RequestCount + HTTPCode_ELB_5XX_Count), each count read as zero when absent, and TargetResponseTime for latency. With every task down the load balancer answers 503 itself and the ratio reads 100%; the ratio is missing only when RequestCount is missing and no 5xx was answered either, and a missing minute counts as failed.',
    },
    {
      objective: 'New articles in a story',
      target: '99% within 60 seconds of being stored, over 28 days',
      measure:
        'Two counts with no dimensions: ArticlesStored, from the fetchers and the push receiver when a conditional put succeeds, and ClusteredOnTime, from the processor when its clustering write succeeds within 60 seconds of firstSeenAt. Each comes from a write that succeeds once, so repeats do not count twice. Late = ArticlesStored − FILL(ClusteredOnTime, 0): an article clustered late, never clustered, sitting in the dead-letter queue or retracted before clustering counts as late. A missing ratio counts as late.',
    },
    {
      objective: 'Pages rebuilt',
      target:
        '99% of the 500 page rewrites due each minute made from fresh index answers, over 28 days',
      measure:
        'FreshPagesBuilt from the builder, against 500 per minute: missed = 500 × minutes − FILL(FreshPagesBuilt, 0). A minute with no build, a build that fails, and pages rewritten from their previous versions during an index outage all count as missed. Two builders during a deploy can count a minute twice, a small error toward not paging.',
    },
    {
      objective: 'Busy feeds polled',
      target: '99% of busy feed-minutes with a poll in the last 3 minutes, over 28 days',
      measure:
        'Published every minute by the scheduler from the 2,000 feeds whose interval is 1 minute: BusyFeeds and BusyFeedsStale, those whose lastPolledAt is more than 3 minutes old. Feeds in backoff, under a Retry-After, parked or whose jobs were lost are all stale, so the denominator holds every feed that should have been polled. A minute with no data counts as all stale.',
    },
  ],
  alarms: [
    {
      name: 'Edge errors',
      metric:
        'CloudFront 5xxErrorRate on the distribution above 0.05% in 2 of the last 3 5-minute windows, or its Average above 0.04% over a 6-hour period; missing data counts as breaching',
      meaning:
        'Readers get errors: S3 or the Read API failing behind the CDN, or a misconfiguration. Even at night about 900,000 requests arrive in 5 minutes, so a single 5xx cannot page. Without a page every 6-hour period stays at or under 0.04%, inside the 0.1% allowed; the 6-hour Average weights each minute alike, close to the share of requests while traffic changes slowly. It returns to OK once both clauses are under their thresholds.',
    },
    {
      name: 'Read API errors',
      metric:
        'On the Read API load balancer, over 5-minute windows: the error ratio of its objective above 0.04% in 2 of the last 3 windows, or above 0.04% over a 6-hour period, with a missing ratio counted as breaching; or p99.95 TargetResponseTime above 250 ms in one window; or HealthyHostCount Minimum below 1 for 2 consecutive 1-minute periods, missing data counted as breaching',
      meaning:
        'Story pages or profiles fail or are slow: tasks down or DynamoDB throttling. Without a page, errors stay at or under 0.04% in every 6-hour period and slow answers under 0.05% in every window, together under the 0.1% allowed, and 250 ms is tighter than 300. The quietest hours still bring about 90,000 requests in 5 minutes. With every task down the ratio reads 100% and pages within a few minutes. It returns to OK once the windows it reads are back under both thresholds.',
    },
    {
      name: 'Clustering late',
      metric:
        'Custom: (ArticlesStored − FILL(ClusteredOnTime, 0)) / ArticlesStored above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or SQS ApproximateAgeOfOldestMessage on the process queue above 120 s for 5 consecutive 1-minute periods, missing data counted as not breaching',
      meaning:
        'New articles reach their stories late: processors failing or throttled, the index slow, or the relay behind. The counts come from the writers and the processor, so a dead processor makes the ratio rise rather than go silent; at least 5 articles a second are stored even at night, so a missing ratio means ingestion itself stopped, which Busy feeds stale also catches. The queue clause works with every processor dead, because the queue publishes it. The slow clause keeps every 6-hour period at or under 0.5%, half the 1% allowed. It returns to OK once all clauses are under their thresholds.',
    },
    {
      name: 'Pages stale',
      metric:
        'Custom: FreshPagesBuilt Sum below 250 for 3 consecutive 1-minute periods; or the missed share 1 − FILL(FreshPagesBuilt, 0) ÷ (500 × minutes) above 10% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period; or BuildDuration Maximum above 45 s for 3 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Pages are not being rebuilt, or are rebuilt late: the builder is down, failing, slow, or rewriting from previous versions because the index cannot answer; retractions wait too while it is down. The duration clause guards the 30 to 35 seconds the retraction bound counts on, which builds that still write 500 fresh pages could exceed unseen. The 6-hour clause is a sliding window evaluated every minute, and 0.5% of 180,000 rewrites is 900, so whole missed builds page through it first: about 2 minutes after the builder dies, 1,000 missed rewrites of the 201,600 allowed in 28 days, and about 3 minutes in when every other build is missed. The 5-minute clause pages sooner when builds run but write only part of the 500 pages fresh, missing between 10 and 15% each time, which would take the 6-hour clause about 12 to 18 minutes, sooner if the window already holds misses. The 1-minute clause is the backstop for a builder that publishes nothing at all: missing data is breaching, so it pages once its 5-point evaluation range holds no real point, whatever the metric math of the other clauses does with an empty range. It returns to OK once all clauses are under their thresholds.',
    },
    {
      name: 'Busy feeds stale',
      metric:
        'Custom, from the scheduler: BusyFeedsStale / BusyFeeds above 5% in 2 of the last 3 5-minute windows, or above 0.5% over a 6-hour period, missing data counted as breaching; or SQS NumberOfMessagesSent on the poll queue below 2,000 for 5 consecutive 1-minute periods',
      meaning:
        'Busy feeds are polled late: the scheduler is down, fetchers are failing, or several large publishers are backing off. A dead scheduler is caught by the queue clause: the fetchers poll the queue all the time, so it keeps reporting, a silent scheduler shows as a real count near zero against the usual 4,800 a minute, and it pages about 5 minutes after the sends stop. The slow clause keeps every 6-hour period at or under 0.5%, half the 1% allowed. It returns to OK once all clauses are under their thresholds.',
    },
    {
      name: 'Poll backlog',
      metric:
        'SQS ApproximateAgeOfOldestMessage on the poll queue above 150 s for 5 consecutive 1-minute periods; missing data counts as not breaching',
      meaning:
        'Fetchers are not taking jobs: the function failing to start, throttled, or its mapping disabled. A pacing delay is at most about 90 seconds, so 150 seconds means jobs nobody receives. The queue publishes the age itself, so this works when every fetcher is dead. It returns to OK a few minutes after the age is under 150 s.',
    },
    {
      name: 'Relay behind',
      metric:
        'Lambda IteratorAge Maximum for the relay above 60 s for 5 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Changes wait in the stream: the relay fails batches or cannot keep up. The articles table changes several times a second even at night, so silence means the relay is not invoked. It pages about a day before records could leave the stream, and returns to OK a few minutes after the age is under 60 s.',
    },
    {
      name: 'Work parked',
      metric:
        'SQS ApproximateNumberOfMessagesVisible above 0 on the process dead-letter queue, Maximum over 5 minutes; missing data counts as not breaching',
      meaning:
        'A change gave up after about 100 tries over a day: a poison article or an outage longer than a day. A ticket: fix and redrive within about 13 days, since a dead-letter message keeps its first enqueue time and is deleted 14 days after it. The queue sits idle, so the alarm can lag by up to 15 minutes. It returns to OK once the queue is emptied by the redrive.',
    },
    {
      name: 'Index unhealthy',
      metric:
        'OpenSearch ClusterStatus.red Maximum at or above 1, or ClusterIndexWritesBlocked Maximum at or above 1, for 2 consecutive 1-minute periods; missing data counts as breaching',
      meaning:
        'Some shard has neither primary nor replica, or the domain refuses writes, usually storage or memory pressure. Clustering stops and pages freeze while retractions still apply. The service publishes these every minute, so silence means the domain stopped reporting. It returns to OK a few minutes after both read 0.',
    },
    {
      name: 'Tables throttled',
      metric:
        'A composite alarm over two metric math alarms, because one expression can use at most 10 metrics: DynamoDB ReadThrottleEvents and WriteThrottleEvents on the articles, sources, profiles and stories tables (8 metrics), and on the byStory and due indexes with the GlobalSecondaryIndexName dimension (4 metrics). Each alarm reads every metric as FILL(metric, 0), combines them with MAX, fires above 0 in 3 of 5 1-minute periods, and treats missing data as not breaching; the composite pages when either is in ALARM',
      meaning:
        'A table or index is past its warm level or a key is hot. A throttled index throttles writes to its table, so this shows up first as late clustering or late polls. Throttle metrics have points only in minutes with a throttle, so quiet minutes read 0 through FILL, and missing data is set to not breaching rather than left to the default that alarms on AWS/DynamoDB metrics use, which ignores it. Each alarm, and with them the composite, returns to OK when a few minutes pass without throttles.',
    },
  ],
  evolution: {
    mvp: 'Adaptive polling with conditional requests and budgets per domain, the conditional claim, an article id from the canonical URL with a conditional put, the stream relay and a processor with SimHash bands and a similarity query, a builder that writes page files with the table check, and a CDN with short lifetimes. Present from day one because they are hard to add once data exists: the articleId hash, rev on every write, storyId set once, stories named after their first article, and stale-if-error=0 on every page. Left out at first: push and WebSub, story merges, takedown invalidations, the index-outage fallback in the builder, and the home page merged on the device (the first version shows region pages only).',
    atScale: [
      'At 10x feeds, about 800 polls a second, the scheduler reads about 48,000 due feeds a minute and about 320 fetch workers are busy: raise the cap from 200 toward the 1,000 one event source mapping allows, and split planning over several scheduler tasks by domain hash, so each domain’s budget still has one counter. The due index goes from 4 shards to 16, because 3,200 index writes a second over 4 keys is 800 on each, close to the 1,000 a partition serves. Past 1,000 workers, split polls over two queues by domain hash, each with its own mapping.',
      'At 10x articles, 2,000 a second in breaking news means about 4,000 searches a second: more index nodes and more shards per daily index, and processors split by language over several queues, each capped. A story taking half of them puts about 1,000 writes a second under one storyId in the byStory index, the most a partition serves, so that index’s key takes a shard suffix and the Read API queries the shards in parallel.',
      'At 10x pages, more regions and categories, a 30-second build no longer fits one task: split the builder by category, one owner per category, and keep the story numbers with one owner per story by hashing story ids across them.',
      'At 100x readers, the CDN quota changes first, and profile reads grow with readers, about 140,000 a second: the Read API and the profiles table scale out, or the app reads the profile less often. Cache fills barely move. Ingesting close to publishers in more than one Region becomes worth it before readers need a second Region.',
    ],
    firstBottleneck:
      'The clustering path during breaking news. 200 articles a second already takes 36 of the 45 processors and 44% of what three index nodes serve, 67% after a zone. A story twice as busy exceeds the 250 a second the cap drains, so the queue grows by 150 a second and clustering falls minutes behind; raising the cap needs more index nodes first, because 800 searches a second is 89% of 900 and more than the 600 left after a zone. After that, the builder’s 30-second build against its 60-second cycle.',
    avoided: [
      'Fetching every article page. More text for fingerprints and the publisher’s canonical link, at the price of a second request per article and a second path to keep polite. Worth it if summaries become too short to cluster.',
      'Embeddings for copies and stories. A model to host and call per article; worth it when paraphrases must cluster.',
      'A feed per reader. Fan-out to millions for headlines most readers share; worth it with ranking per reader, which is out of scope.',
      'A cache cluster for pages. Files in S3 behind the CDN need no cluster and no API on the read path.',
      'Invalidating the CDN on every build. The 30-second lifetimes are the bound; invalidations are for takedowns only.',
      'A shared rate limiter on the fetch path. Slots at the scheduler need no component that can stop every poll; worth it with several schedulers.',
      'Splitting stories that grew too broad. Rare, and a split would need to move articles; worth it if editors report it often.',
      'A conditional write on page files. Each builder would read a file’s buildSeq and ETag, skip the write when the stored buildSeq is higher and otherwise send PutObject with If-Match on that ETag, so an older build could not replace a newer file. It costs 500 more reads a minute; worth it if the minute of overlap in a deploy starts to matter.',
      'An outbox. The articles table’s stream makes the commit the only step.',
    ],
  },
};
