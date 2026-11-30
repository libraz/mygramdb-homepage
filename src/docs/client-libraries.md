---
title: Node.js / Python / Go Client Libraries
description: "Official MygramDB clients for Node.js, Python, and Go, plus the bundled C/C++ SDK: install, search, boolean queries, FACET, HIGHLIGHT, and SYNC."
head:
  - - meta
    - name: keywords
      content: MygramDB Node.js, MygramDB Python, MygramDB Go, mygramdb-client, go-mygram-client, client libraries, search_raw, SearchRaw, SYNC
---

# Node.js / Python / Go Client Libraries

MygramDB provides official TCP client libraries for application code. Use them when you want typed search, count, document lookup, FACET, runtime variables, and on-demand sync without building the TCP protocol yourself.

::: info Scope
This page covers the application clients for Node.js, Python, and Go, plus where the bundled C/C++ SDK fits. The C/C++ API, CMake package, and pkg-config usage are documented on [libmygramclient](/docs/client-library).
:::

## Support Matrix

| Language | Package | Requirement | Notes |
|----------|---------|-------------|-------|
| Node.js | `mygramdb-client` | Node.js 22+ | TypeScript types, pure JavaScript implementation, optional native binding |
| Python | `mygramdb-client` | Python 3.11+ | asyncio, zero external dependencies, dataclass types |
| Go | `github.com/libraz/go-mygram-client` | Go 1.26+ | standard library only, `context.Context` variants, safe for concurrent use |
| C / C++ | bundled `libmygramclient` | C11 / C++17 | C and C++ APIs, installed SDK |

The C/C++ SDK installs the CMake targets `MygramDB::client_static` and `MygramDB::client_shared` and a `mygramclient.pc` pkg-config file.

The next client releases add the features below. Each cell shows the client version that provides it.

| Feature | Node.js | Python | Go | Minimum server |
|---------|---------|--------|----|----------------|
| Match-all queries (no search text) | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| `IS NULL` / `IS NOT NULL` filters | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| `count` in match-all mode | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| Readiness reason in `INFO` | 1.8.0 | 1.7.0 | v0.8.0 | v1.13.0 |

These versions are not published yet. Until they are, the installed clients do not have these options.

::: tip Releases for MygramDB v1.12
Use `mygramdb-client` 1.7.0 (Node.js), `mygramdb-client` 1.6.0 (Python), or `go-mygram-client` v0.7.0 (Go) or later with v1.11 and v1.12 servers. These releases frame each reply by the command that produced it, so `FACET`, `CONFIG HELP <path>`, `SYNC STATUS`, and a failing `HIGHLIGHT` or `DEBUG` search are read to their real end. They also quote by Unicode `White_Space` like the server, and name the `1008` and `1009` configuration-variable errors.
:::

::: warning Load data before querying
The clients are thin wrappers around MygramDB server commands. If existing rows have not been loaded yet, run `SYNC <table>` first. See [SYNC Command](/docs/sync-command).
:::

::: info C/C++ ABI
The shared library is `VERSION 2.1.0` with soname 2. Programs built against an earlier 2.x library keep working without a rebuild; only programs built against soname 1 need rebuilding and relinking. See [libmygramclient](/docs/client-library) for the C/C++ API.
:::

## Shared Concepts

::: info What is raw boolean search?
**Raw boolean search** passes a full search expression, with `AND`, `OR`, `NOT`, and parentheses, straight to the server's query parser. Use it for conditions such as `python OR (ruby AND rails)` that the simple `search()` builder cannot express.
:::

- Use `articles` on a single-database server, or `app_db.articles` when the instance indexes tables from multiple databases.
- `search()` / `Search()` suits simple terms and AND/NOT-style searches.
- For `OR` and parentheses, convert the expression and pass the result to `searchRaw()` / `SearchRaw()` / `search_raw()`.
- The web-syntax converter treats a whole-word `or` as `OR`, quotes literal words such as `order` and terms with apostrophes, and turns a minus inside a group into `NOT`. Each phrase and OR group is emitted once, so pass the output directly to the raw search method.
- The converter groups an expression the way the server does. Implicit AND binds tighter than `OR`, so `a OR b c` converts to `(a OR b c)`, the same as its parenthesized form. A negated group excludes the whole group: `x +(a -(b OR c))` converts to `x AND (a NOT (b OR c))`. A word that only begins with `OR`, such as `OR-tools`, stays a term, and `+` or `-` directly beside a top-level `OR` (`+a OR b`) is rejected as a missing operand.
- A search response carries the current page of results and the total number of matches before `limit`/`offset`.
- FACET results are paginated as well. Each value's `count` is the number of matching documents for that value, and the facet total count is the number of distinct values before pagination. Values with equal counts keep a stable order across pages.
- BM25 scoring, highlighting, fuzzy search, and facets depend on the server-side table configuration.
- Runtime variables and `SYNC` are TCP commands that the client libraries expose.

### Naming by Client

The three clients expose the same features under language-specific names.

| | Node.js | Python | Go |
|---|---------|--------|----|
| Call style | async (`await`) | `asyncio` | blocking calls; `...Context` variants take a `context.Context` |
| Simple search | `search()` | `search()` | `Search()` |
| Raw boolean search | `searchRaw()` | `search_raw()` | `SearchRaw()` |
| Total count (search, FACET) | `totalCount` | `total_count` | `TotalCount` |
| Match-all mode | `queryMode: 'matchAll'` | `QueryMode.MATCH_ALL` | `QueryMatchAll` |
| Admin token option | `adminToken` | `admin_token` | `AdminToken` |
| Readiness reason in `INFO` | `readinessReason` | `readiness_reason` | `ServerInfo.ReadinessReason` |
| Group flags of a parsed expression | `requiredIsGroup`, `excludedIsGroup` | `required_is_group`, `excluded_is_group` | `RequiredIsGroup`, `ExcludedIsGroup` |

::: warning Administrative commands require authentication
`CONFIG`, `SET` / `SHOW VARIABLES`, `DUMP`, `REPLICATION`, `SYNC`, `OPTIMIZE`, `DEBUG`, and `CACHE` require authentication only when the server has a non-empty `api.admin_token`. `search`, `count`, `get`, `facet`, and `INFO` work without authentication. When `api.admin_token` is set, `INFO` omits its replication section until the connection completes `AUTH`.

To have the client send `AUTH` on each new connection, including automatic reconnects, set the admin token option listed in [Naming by Client](#naming-by-client). An `AUTH` sent by hand with `sendCommand()` or `send_command()` applies only to that connection, so use the SDK option when reconnects must keep admin access.
:::

## Install

Install the package for your language.

::: code-group

```bash [Node.js (npm)]
npm install mygramdb-client
```

```bash [Node.js (yarn, pnpm, bun)]
yarn add mygramdb-client
pnpm add mygramdb-client
bun add mygramdb-client
```

```bash [Python]
pip install mygramdb-client
```

```bash [Go]
go get github.com/libraz/go-mygram-client
```

:::

## Basic Search

Connect, run a search sorted by `created_at`, then count matches and fetch one document by primary key.

::: code-group

```ts [Node.js]
import { createMygramClient } from 'mygramdb-client'

const client = createMygramClient({ host: 'localhost', port: 11016 })
await client.connect()

const results = await client.search('articles', 'hello', {
  limit: 100,
  sortColumn: 'created_at',
  sortDesc: true
})

console.log(`${results.totalCount} results`)

const count = await client.count('articles', 'technology')
const doc = await client.get('articles', '12345')

client.disconnect()
```

```python [Python]
import asyncio
from mygramdb_client import MygramClient, ClientConfig, SearchOptions

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        results = await client.search(
            'articles',
            'hello',
            SearchOptions(limit=100, sort_column='created_at', sort_desc=True),
        )
        print(f'{results.total_count} results')

        count = await client.count('articles', 'technology')
        doc = await client.get('articles', '12345')

asyncio.run(main())
```

```go [Go]
package main

import (
	"fmt"
	"log"

	mygram "github.com/libraz/go-mygram-client"
)

func main() {
	client := mygram.NewClient("localhost:11016")
	defer client.Close()

	if err := client.Connect(); err != nil {
		log.Fatal(err)
	}

	resp, err := client.Search("articles", "hello", mygram.SearchOptions{
		Limit:      100,
		SortColumn: "created_at",
		SortDesc:   true,
	})
	if err != nil {
		log.Fatal(err)
	}

	fmt.Printf("Found %d results\n", resp.TotalCount)
}
```

:::

## Table Identities and Raw Boolean Search

Build and parse a database-qualified table name, convert a web-style expression, and run it as a raw boolean search.

::: code-group

```ts [Node.js]
import {
  convertSearchExpression,
  qualifyTableIdentity,
  parseTableIdentity
} from 'mygramdb-client'

const table = qualifyTableIdentity('articles', 'app_db') // app_db.articles
console.log(parseTableIdentity(table)) // { database: 'app_db', table: 'articles' }

const raw = convertSearchExpression('python OR (ruby AND rails)')
const res = await client.searchRaw(table, raw, { limit: 50 })
```

```python [Python]
import asyncio
from mygramdb_client import (
    ClientConfig,
    MygramClient,
    SearchRawOptions,
    convert_search_expression,
    parse_table_identity,
    qualify_table_identity,
)

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        table = qualify_table_identity('articles', 'app_db')  # app_db.articles
        print(parse_table_identity(table))                    # ('app_db', 'articles')

        raw = convert_search_expression('python OR (ruby AND rails)')
        res = await client.search_raw(table, raw, SearchRawOptions(limit=50))

asyncio.run(main())
```

```go [Go]
table, _ := mygram.QualifyTableIdentity("articles", "app_db")
db, name, _ := mygram.ParseTableIdentity(table)
fmt.Println(db, name) // app_db articles

raw, _ := mygram.ConvertSearchExpression("python OR (ruby AND rails)")
resp, _ := client.SearchRaw(table, raw, mygram.SearchRawOptions{Limit: 50})
fmt.Println(resp.TotalCount)

resp, _ = client.SearchRawWithHighlights(
	table,
	raw,
	mygram.SearchRawOptions{Limit: 10},
)
fmt.Println(resp.Results)
```

:::

::: warning Parsed expressions changed shape
The parsed `SearchExpression` returned by `parseSearchExpression()` / `parse_search_expression()` / `ParseSearchExpression()` no longer has `optionalTerms` / `optional_terms` / `OptionalTerms`; the field was always empty. `requiredIsGroup` and `excludedIsGroup` (`required_is_group`, `excluded_is_group`; `RequiredIsGroup`, `ExcludedIsGroup`) run parallel to the required and excluded terms and mark the entries that are `(...)` groups, so a quoted phrase shaped like a group, such as `"(a OR b)"`, stays a literal phrase. Code that read the removed field must drop it.
:::

## Queries Without Search Text

Match-all mode lists or counts rows by filter alone, and `IS NULL` / `IS NOT NULL` filters test whether a column has a stored value. Both need a v1.14.0 server and are available from Node.js `mygramdb-client` 1.8.0, Python `mygramdb-client` 1.7.0, and `go-mygram-client` v0.8.0. See [Query Guide](/docs/queries) for the server behavior.

::: code-group

```ts [Node.js]
const live = await client.search('articles', '', {
  queryMode: 'matchAll',
  filters: [{ column: 'deleted_at', op: 'IS NULL' }],
  sortColumn: 'created_at',
  limit: 20
})

const unpublished = await client.count('articles', '', {
  queryMode: 'matchAll',
  filters: { published_at: { op: 'IS NULL' } }
})
```

```python [Python]
from mygramdb_client import (
    CountOptions,
    FilterCondition,
    FilterOp,
    QueryMode,
    SearchOptions,
)

live = await client.search(
    'articles',
    '',
    SearchOptions(
        query_mode=QueryMode.MATCH_ALL,
        filter_conditions=[FilterCondition('deleted_at', op=FilterOp.IS_NULL)],
        sort_column='created_at',
        limit=20,
    ),
)

unpublished = await client.count(
    'articles',
    '',
    CountOptions(
        query_mode=QueryMode.MATCH_ALL,
        filter_conditions=[FilterCondition('published_at', op=FilterOp.IS_NULL)],
    ),
)
```

```go [Go]
live, _ := client.Search("articles", "", mygram.SearchOptions{
	QueryMode: mygram.QueryMatchAll,
	FilterConditions: []mygram.FilterCondition{
		{Key: "deleted_at", Op: mygram.FilterIsNull},
	},
	SortColumn: "created_at",
	Limit:      20,
})
fmt.Println(live.TotalCount)

unpublished, _ := client.Count("articles", "", mygram.CountOptions{
	QueryMode: mygram.QueryMatchAll,
	FilterConditions: []mygram.FilterCondition{
		{Key: "published_at", Op: mygram.FilterIsNull},
	},
})
fmt.Println(unpublished.Count)
```

:::

In match-all mode the query must be the empty string, and `AND` terms still act as search terms. The clients refuse highlight, fuzzy, and sorting by `_score` in this mode before sending, because each needs search text. Outside match-all mode they also refuse a query that is empty or made only of Unicode whitespace, since a v1.14.0 server would answer it with every row.

The server reports why it is not ready in the `INFO` readiness reason (v1.13.0 or later). The same releases expose it on the server info result (see [Naming by Client](#naming-by-client)).

Node.js 1.8.0 also fixes `facet()` with a `query`, which used to send a `QUERY` keyword the server does not have.

## Advanced Search and Administration

The examples below add BM25 ranking, HIGHLIGHT, FACET, runtime variables, and `SYNC`.

### Ranking, Highlighting, Fuzzy Search, and Facets

Sort by `_score` for BM25 ranking, pass highlight options to receive snippets, and call the facet method to count documents per column value. The Node.js and Go tabs also show FUZZY. The Python tab shows highlighting and facets.

::: code-group

```ts [Node.js]
const ranked = await client.search('articles', 'machine learning', {
  sortColumn: '_score',
  sortDesc: true,
  limit: 10
})

const highlighted = await client.search('articles', 'golang', {
  highlight: {
    openTag: '<strong>',
    closeTag: '</strong>',
    snippetLen: 200,
    maxFragments: 3
  },
  sortColumn: '_score',
  sortDesc: true,
  limit: 10
})

const fuzzy = await client.search('articles', 'machne', {
  fuzzy: 1,
  limit: 10
})

const facets = await client.facet('articles', 'category', {
  query: 'machine learning',
  filters: { status: '1' },
  limit: 10
})
```

```python [Python]
import asyncio
from mygramdb_client import ClientConfig, FacetOptions, MygramClient, SearchOptions

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        res = await client.search_with_highlights(
            'articles',
            'golang',
            SearchOptions(limit=10, sort_column='_score', sort_desc=True),
        )

        facets = await client.facet(
            'articles',
            'category',
            FacetOptions(query='machine learning', filters={'status': '1'}, limit=10),
        )

asyncio.run(main())
```

```go [Go]
ranked, _ := client.Search("articles", "machine learning", mygram.SearchOptions{
	SortColumn: "_score",
	SortDesc:   true,
	Limit:      10,
})
fmt.Println(ranked.TotalCount)

highlighted, _ := client.Search("articles", "golang", mygram.SearchOptions{
	Highlight: &mygram.HighlightOptions{
		OpenTag:      "<strong>",
		CloseTag:     "</strong>",
		SnippetLen:   200,
		MaxFragments: 3,
	},
	SortColumn: "_score",
	SortDesc:   true,
	Limit:      10,
})
if len(highlighted.Results) > 0 {
	fmt.Println(highlighted.Results[0].Snippet)
}

fuzzy, _ := client.Search("articles", "machne", mygram.SearchOptions{
	Fuzzy: 1,
	Limit: 10,
})
fmt.Println(fuzzy.TotalCount)

facets, _ := client.Facet("articles", "category", mygram.FacetOptions{
	Query:   "machine learning",
	Filters: map[string]string{"status": "1"},
	Limit:   10,
})
fmt.Println(facets.Results)
```

:::

### Runtime Variables and SYNC

Set a runtime variable, read variables by pattern, then start, inspect, and stop a `SYNC`. Set `MYGRAM_API_ADMIN_TOKEN` when the server has `api.admin_token` configured. Each client authenticates when it connects and again on every reconnect.

::: code-group

```ts [Node.js]
const adminToken = process.env.MYGRAM_API_ADMIN_TOKEN
const adminClient = createMygramClient({
  host: 'localhost',
  port: 11016,
  ...(adminToken ? { adminToken } : {})
})
await adminClient.connect()

await adminClient.setVariable('logging.level', 'info')
console.log(await adminClient.showVariables('logging%'))

await adminClient.sync('app_db.articles')
console.log(await adminClient.syncStatus())
await adminClient.syncStop('app_db.articles')
adminClient.disconnect()
```

```python [Python]
import asyncio
import os
from mygramdb_client import ClientConfig, MygramClient

async def main():
    config = ClientConfig(
        host='localhost',
        port=11016,
        admin_token=os.environ.get('MYGRAM_API_ADMIN_TOKEN', ''),
    )
    async with MygramClient(config) as client:
        await client.set_variable('logging.level', 'info')
        print(await client.show_variables('logging%'))

        await client.sync('app_db.articles')
        print(await client.sync_status())
        await client.sync_stop('app_db.articles')

asyncio.run(main())
```

```go [Go]
package main

import (
	"fmt"
	"log"
	"os"

	mygram "github.com/libraz/go-mygram-client"
)

func main() {
	adminToken := os.Getenv("MYGRAM_API_ADMIN_TOKEN")
	client := mygram.NewClientWithConfig(mygram.ClientConfig{
		Host:       "localhost",
		Port:       11016,
		AdminToken: adminToken,
	})
	defer client.Close()
	if err := client.Connect(); err != nil {
		log.Fatal(err)
	}

	if err := client.SetVariable("logging.level", "info"); err != nil {
		log.Fatal(err)
	}
	vars, err := client.ShowVariables("logging%")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(vars)

	if _, err := client.Sync("app_db.articles"); err != nil {
		log.Fatal(err)
	}
	status, err := client.SyncStatus()
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(status)
	if _, err := client.SyncStop("app_db.articles"); err != nil {
		log.Fatal(err)
	}
}
```

:::

::: tip Go concurrency
The Go client is designed for concurrent use. Use the `context.Context` variants such as `SearchContext`, `SearchRawContext`, and `SyncContext` when you need request-scoped cancellation or deadlines.
:::

## Server-Side References

| Feature | Documentation |
|---------|---------------|
| Query syntax, `AND` / `OR` / `NOT` | [Query Syntax](/docs/query-syntax) |
| BM25 `_score` | [Query Guide - Relevance Sort](/docs/queries#relevance-sort-bm25) |
| HIGHLIGHT | [Query Guide - Highlighting](/docs/queries#highlighting) |
| FUZZY | [Query Guide - Fuzzy Search](/docs/queries#fuzzy-search) |
| FACET | [Query Guide - FACET](/docs/queries#facet-aggregation) |
| `SYNC` | [SYNC Command](/docs/sync-command) |
| Runtime variables | [Operations](/docs/operations) |

## Repositories

- [node-mygramdb-client](https://github.com/libraz/node-mygramdb-client)
- [python-mygramdb-client](https://github.com/libraz/python-mygramdb-client)
- [go-mygram-client](https://github.com/libraz/go-mygram-client)
