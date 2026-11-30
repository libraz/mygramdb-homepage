---
title: MygramDB HTTP API - RESTful JSON Search Endpoints
description: "MygramDB HTTP JSON API reference: search, count, facet, document GET, /info, Prometheus /metrics, health probes, replication status, CORS, and examples."
head:
  - - meta
    - name: keywords
      content: MygramDB HTTP API, REST JSON search, /metrics Prometheus, health check, readiness probe, CORS, search endpoint, MySQL full-text API
---

# HTTP API Guide

MygramDB provides a RESTful JSON API for easy integration with web applications and HTTP clients.

::: info How this differs from the TCP API
The HTTP API is the JSON entry point for search, count, facet, and document lookup. Operational commands such as `SYNC`, `DUMP`, and `SET` are run over TCP/CLI.
:::

## Configuration

Enable the HTTP server in your `config.yaml`:

```yaml
api:
  tcp:
    bind: "127.0.0.1"
    port: 11016
  admin_token: "replace-with-a-secret"
  http:
    enable: true          # Enable HTTP server
    bind: "127.0.0.1"     # Bind address (default: localhost only)
    port: 8080            # HTTP port (default: 8080)
    max_connections: 10000 # Includes sockets waiting for an HTTP worker
    max_body_bytes: 16777216 # Request-body cap (16 MiB by default)
    trusted_proxies: []   # Numeric reverse-proxy IPs allowed to supply X-Forwarded-For
    enable_cors: false    # Optional: enable only when exposing to browsers
    cors_allow_origin: "" # Required when enable_cors is true
```

::: warning
TCP/HTTP servers bind to loopback by default. If you must expose them publicly, explicitly set `api.tcp.bind`/`api.http.bind`, configure `network.allow_cidrs` to the exact IP ranges that should connect, and keep TLS/API authentication in front of MygramDB (e.g., reverse proxy). CORS is disabled by default and should only be enabled with a trusted origin.
:::

| Setting | Behavior |
|---------|----------|
| `api.http.max_connections` | Caps admitted HTTP sockets, including sockets waiting for an HTTP worker. |
| `api.http.max_body_bytes` | Rejects POST bodies above this size with `413 Payload Too Large` before routing. Default: 16 MiB. |
| `api.http.trusted_proxies` | Allowlist of numeric proxy IP addresses that may supply `X-Forwarded-For`. |

Entries in `trusted_proxies` are normalized before matching, so an IPv4 entry matches both `a.b.c.d` and its IPv4-mapped IPv6 form `::ffff:a.b.c.d` on a dual-stack listener. MygramDB honors `X-Forwarded-For` only when the direct TCP peer is on the list, and ignores forwarding headers from other clients. The resulting client identity is normalized the same way as for TCP, so ACL checks, rate limiting, and logs use the same identity on both surfaces. The rate-limit bucket is shared across protocols.

Starting a second instance with the same HTTP bind address and port fails with `Bind failed (6000)` (`kNetworkBindFailed`).

::: info What is CORS?
**CORS** is the browser mechanism that permits a page to call an API on another domain. Server-to-server traffic does not need it. Enable it only when a browser calls MygramDB directly, and restrict it to a trusted origin.
:::

## Endpoint Overview

| Method | Path | Purpose | Admin token (`api.admin_token`) | Details |
|--------|------|---------|---------------------------------|---------|
| POST | `/tables/{identity}/search` | Full-text search | Not used | [POST /tables/{identity}/search](#post-tables-identity-search) |
| POST | `/tables/{identity}/count` | Count matches | Not used | [POST /tables/{identity}/count](#post-tables-identity-count) |
| POST | `/tables/{identity}/facet` | Facet buckets for a column | Not used | [POST /tables/{identity}/facet](#post-tables-identity-facet) |
| GET | `/tables/{identity}/{primary_key}` | Fetch one document | Not used | [GET /tables/{identity}/{primary_key}](#get-tables-identity) |
| GET | `/info` | Statistics as JSON | Not used | [GET /info](#get-info) |
| GET | `/metrics` | Prometheus metrics | Optional; needed for replication metrics | [GET /metrics](#get-metrics) |
| GET | `/health` | Load balancer check | Not used | [GET /health](#get-health) |
| GET | `/health/live` | Liveness probe | Not used | [GET /health/live](#get-health-live) |
| GET | `/health/ready` | Readiness probe | Optional; needed for replication error counters | [GET /health/ready](#get-health-ready) |
| GET | `/health/detail` | Detailed monitoring snapshot | Optional; needed for replication details | [GET /health/detail](#get-health-detail) |
| POST | `/optimize` | Compact posting lists | Required | [POST /optimize](#post-optimize) |
| GET | `/config` | Redacted configuration summary | Required | [GET /config](#get-config) |
| GET | `/replication/status` | MySQL replication status | Required | [GET /replication/status](#get-replication-status) |

"Required" and "Optional" apply only when `api.admin_token` is non-empty; without a token these routes are open. Every route is subject to the `network.allow_cidrs` allowlist. For HTTP, that check runs after the request headers are parsed and before the body is read. A denied peer receives `403` without its body being read, but occupies a connection slot until the check. The allowlist is not an HTTP socket-accept filter.

Handler-generated responses return JSON with `Content-Type: application/json`, except `/metrics`, which returns Prometheus text. CORS preflight `OPTIONS` requests return `204 No Content` without a body.

Table routes use a single identity segment, `/tables/{identity}`. `{identity}` is the database-qualified name `` `database.table` ``; for example, table `articles` in database `app_db` is addressed as `/tables/app_db.articles`. When only one database is configured, a bare table name also works and resolves to that database (`/tables/articles`). A qualifier is required only when the configuration spans two or more databases. A bare name is then rejected as ambiguous with `404 Not Found` and `error_code: 4007`.

::: tip Thinking about identity
`identity` is the name that uniquely designates the table to search. With one database it is `articles`; with several it is `app_db.articles`.
:::

The legacy `/{table}/search`, `/{table}/count`, and `/{table}/{primary_key}` routes were removed in v1.7.0. Use `/tables/{identity}/...` for all table operations.

Paths are percent-decoded before routing. The document GET route is dispatched manually, so decoded paths longer than 256 bytes still reach the handler (subject to the URI limit); a `%2F` in a primary key is available as `/`.

POST request settings belong in the JSON body; query-string parameters are ignored. JSON bodies with invalid syntax or more than 32 nested arrays/objects return `400 Bad Request` with `error_code: 3000`. `HEAD` requests use the corresponding `GET` handler.

The HTTP API exposes search, count, document lookup, health, metrics, replication status, redacted configuration inspection, and `POST /optimize`. `SET`, `SHOW VARIABLES`, `SYNC`, and `DUMP` remain TCP/CLI commands and have no HTTP route.

## Search and Read Endpoints

These routes operate on one table, addressed by `{identity}`. They share the table checks described under [Error Handling](#error-handling).

### POST /tables/{identity}/search

Full-text search with filters and pagination.

**Request:**

```http
POST /tables/app_db.threads/search HTTP/1.1
Content-Type: application/json

{
  "q": "breaking news AND tech",
  "mode": "boolean",
  "filters": {
    "status": 1,
    "category": "tech"
  },
  "limit": 50,
  "offset": 0
}
```

**Request Body Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `q` | string | No | Search text; treated literally unless `mode` is `"boolean"`. When absent, the query has no search text and covers every indexed row, narrowed by `filters` |
| `mode` | string | No | `"literal"` (default) or `"boolean"`. Validated even when `q` is absent |
| `filters` | object | No | Filter conditions as scalar values or `{ "op": "...", "value": ... }` objects |
| `limit` | integer | No | Maximum results to return (default: `api.default_limit`, which is 100 unless configured; max: 1000) |
| `offset` | integer | No | Number of results to skip (default: 0; range 0-4294967295) |
| `sort` | object | No | Sort configuration (e.g., `{"column": "_score", "order": "DESC"}`). Default: primary key, `DESC` |
| `highlight` | object | No | Highlight configuration (see below). Each result then carries a `highlight` snippet string |
| `fuzzy` | integer | No | Fuzzy search edit distance (`1` or `2`) |

`api.default_limit` accepts 5 to 1000. A request `limit` must be an integer between 1 and 1000: a value above 1000 returns `400 Bad Request` with `error_code: 3000`, and a non-integer or a value below 1 returns `error_code: 3008`. An `offset` that is not an integer from 0 to 4294967295 returns `error_code: 3009`.

**Sort Configuration:**

| Field | Type | Required | Default | Meaning |
|-------|------|----------|---------|---------|
| `column` | string | No | Primary key | Column to sort by: `_score`, a filter column, or the primary-key column |
| `order` | string | No | `DESC` | `"ASC"` or `"DESC"` (case-insensitive) |

For example, `{ "sort": { "column": "created_at", "order": "DESC" } }` sorts by a named column.

A `q` that is present but empty, or made only of Unicode whitespace, is rejected (see the error example below). Omit the field to search without text.

Without `q`, three clauses are refused. They are checked in this order:

| Clause | Status | `error` | `error_code` |
|--------|--------|---------|--------------|
| `highlight` | 400 | `HIGHLIGHT requires search text` | 3000 |
| `fuzzy` | 400 | `FUZZY requires search text` | 3000 |
| `sort.column` of `"_score"` | 400 | `SORT _score requires search text` | 3007 |

### Literal and Boolean Search

HTTP treats `q` as literal text by default. For example, `"AND"` and `"LIMIT"` are ordinary search terms, not operators or control clauses. To send a boolean expression, set `"mode": "boolean"` explicitly:

```json
{
  "q": "tech AND (AI OR machine learning) NOT old",
  "mode": "boolean",
  "limit": 50
}
```

**Boolean Query Syntax (`mode: "boolean"`):**

| Syntax | Example `q` value | Note |
|--------|-------------------|------|
| Simple search | `"keyword"` | |
| Quoted phrase | `"\"breaking news\""` | Searches for the exact phrase |
| AND | `"tech AND AI AND machine learning"` | |
| OR | `"(mysql OR mariadb) AND performance"` | |
| NOT | `"news NOT sports"` | |
| AND NOT | `"news AND NOT sports"` | Equivalent exclusion |
| Combined | `"tech AND AI NOT old"` | |

Use JSON fields for `limit`, `offset`, `sort`, `filters`, `highlight`, and `fuzzy`. `q` never accepts those control clauses; in literal mode, text such as `LIMIT` or `SORT` remains part of the search text.

Each filter can use a scalar value (which defaults to equality) or an operator object. For every operator except `IS NULL` and `IS NOT NULL`, the object form requires a `value`; `op` is optional and defaults to `EQ`, but when present it must be a string, for example:

```json
{
  "filters": {
    "price": { "op": "GTE", "value": 100 },
    "status": { "op": "EQ", "value": "active" }
  }
}
```

Supported operators are `EQ`, `NE`, `GT`, `GTE`, `LT`, and `LTE` (their symbolic forms are also accepted). A non-string `op` is rejected with `400 Bad Request` and `error_code: 3006` (`kQueryInvalidFilter`). Unsigned JSON integers retain their 64-bit value, so an unsigned `BIGINT` greater than `INT64_MAX` is compared without wrapping.

To test whether a column is present, use `IS NULL` or `IS NOT NULL` without a `value`:

```json
{
  "filters": {
    "archived_at": { "op": "IS NULL" },
    "category": { "op": "IS NOT NULL" }
  }
}
```

The operator is case-insensitive and takes exactly one space between the words and none around them. `"IS  NULL"`, `" IS NULL"`, and `"ISNULL"` return `3006` with `Invalid filter operator: <op>`. Any `value` key alongside these operators, including `null`, returns `3006` with `Filter operator IS NULL does not take a value for column: <col>` (`IS NOT NULL` in the message for that operator). Any other operator without `value` returns `3006` with `Missing filter value for column: <col>`. `IS NULL` matches rows with no stored value for the column, including a value that could not be converted to the column's type at load time; `IS NOT NULL` matches the rest. On a name that is not a configured filter column, `IS NULL` matches every row and `IS NOT NULL` none. The filter clause shared with TCP is described in [Query Syntax](/docs/query-syntax).

Filter condition forms:

| Form | Fields | Meaning |
|------|--------|---------|
| `"col": <scalar>` | none | Equality (`EQ`) |
| `"col": { "op": "...", "value": ... }` | `op` (string, default `EQ`), `value` (scalar) | Comparison with `EQ`, `NE`, `GT`, `GTE`, `LT`, `LTE`; `value` is required |
| `"col": { "op": "IS NULL" }` | `op` only | Column has no stored value |
| `"col": { "op": "IS NOT NULL" }` | `op` only | Column has a stored value |

Limits on `filters`:

| Rule | Limit | Error |
|------|-------|-------|
| Number of conditions | 64 | `3000` |
| Value type | string, integer, float, or boolean | `3006` |
| Value length | 1024 bytes | `3006` |
| Conditions per column | 1 (`filters` is a JSON object) | Not expressible |

Non-string values are converted to strings before comparison: booleans become `"1"` and `"0"`. To combine several conditions on one column, use the TCP `FILTER` clause.

Boolean mode uses the same Unicode whitespace tokenizer as the TCP API. For example, an ideographic space (U+3000) separates terms just like an ASCII space.

**Response (200 OK):**

```json
{
  "count": 2,
  "limit": 50,
  "offset": 0,
  "results": [
    {
      "primary_key": "article_101",
      "filters": {
        "status": 1,
        "category": "tech"
      }
    },
    {
      "primary_key": "article_205",
      "filters": {
        "status": 1,
        "category": "tech"
      }
    }
  ]
}
```

**Response Fields:**

| Field | Type | Presence | Meaning |
|-------|------|----------|---------|
| `count` | integer | Always | Total number of matches before pagination (or the top-N total when that optimization applied) |
| `limit` | integer | Always | Effective `limit` |
| `offset` | integer | Always | Effective `offset` |
| `results` | array | Always | Matching documents; can be shorter than `limit` even when `count` is larger, because documents that fail to load are skipped |
| `results[].primary_key` | string | Always | Primary key of the document |
| `results[].filters` | object | Only when the document has at least one filter value | Filter column values; a missing value is `null` |
| `results[].highlight` | string | Only when the request carried `highlight` | Snippet; `""` when the document has no stored text |

**Error Response (400 Bad Request), for an empty or whitespace-only `q`:**

```json
{
  "error": "Field 'q' must be non-empty",
  "error_code": 3000
}
```

`/count` and `/facet` return the same error for such a `q`.

**Error Response (500 Internal Server Error):**

```json
{
  "error": "Internal server error",
  "error_code": 5
}
```

**Highlight Configuration:**

| Field | Type | Default | Description |
|-------|------|---------|-------------|
| `open_tag` | string | `<em>` | Opening tag for highlighted terms |
| `close_tag` | string | `</em>` | Closing tag for highlighted terms |
| `snippet_length` | integer | 100 | Max code points per snippet (1-10,000) |
| `max_fragments` | integer | 3 | Max snippet fragments (1-100) |

**Search with Highlighting Example:**

```http
POST /tables/app_db.articles/search HTTP/1.1
Content-Type: application/json

{
  "q": "machine learning",
  "highlight": {
    "open_tag": "<strong>",
    "close_tag": "</strong>",
    "snippet_length": 150,
    "max_fragments": 5
  },
  "sort": {"column": "_score", "order": "DESC"},
  "limit": 10
}
```

### POST /tables/{identity}/count

Count documents matching a full-text query and optional filters. COUNT returns only the total count.

**Request Body Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `q` | string | No | Search text, as on `/search`. When absent, the count covers every indexed row that passes `filters` |
| `mode` | string | No | `"literal"` (default) or `"boolean"`, as on `/search` |
| `filters` | object | No | Filter conditions, as on `/search` |

`limit`, `offset`, `sort`, `highlight`, and `fuzzy` are search-only features and are rejected on this endpoint with `400` and `error_code: 3000`.

**Request:**

```http
POST /tables/app_db.threads/count HTTP/1.1
Content-Type: application/json

{
  "q": "breaking news AND tech",
  "mode": "boolean",
  "filters": {
    "status": 1
  }
}
```

**Response (200 OK):**

```json
{
  "count": 42
}
```

### POST /tables/{identity}/facet

Return facet buckets for a column, optionally scoped by a query and filters.

**Request Body Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `column` | string | Yes | Filter column to aggregate |
| `q` | string | No | Search query used to scope the facet. When absent, values are listed over every indexed row; an empty or whitespace-only `q` is `400` with `error_code: 3000` |
| `mode` | string | No | `"literal"` (default) or `"boolean"` for `q` |
| `filters` | object | No | Additional filter conditions |
| `limit` | integer | No | Maximum number of facet buckets (1-1000; default: `api.default_limit`) |
| `offset` | integer | No | Number of facet buckets to skip (default: 0) |

`sort`, `highlight`, and `fuzzy` are not supported by FACET and are rejected. A syntactically invalid facet column name returns `400 Bad Request` with `error_code: 3000`. A well-formed name that does not identify a configured filter column returns `400` with `error_code: 4000`.

**Request:**

```http
POST /tables/app_db.articles/facet HTTP/1.1
Content-Type: application/json

{
  "column": "category",
  "q": "database OR mysql",
  "mode": "boolean",
  "filters": {
    "status": 1
  },
  "limit": 2
}
```

**Response (200 OK):**

```json
{
  "column": "category",
  "count": 2,
  "total_count": 17,
  "facets": [
    {"value": "tech", "count": 15},
    {"value": "ops", "count": 7}
  ]
}
```

**Response Fields:**

| Field | Type | Meaning |
|-------|------|---------|
| `column` | string | The facet column |
| `count` | integer | Number of facet entries returned on this page |
| `total_count` | integer | Number of distinct facet values before `limit` and `offset`; use it to calculate pagination |
| `facets` | array | Entries of `{ "value": ..., "count": ... }`, one per distinct value with its count |

### GET /tables/{identity}/{primary_key}

Get a single document by its primary key.

**Request:**

```http
GET /tables/app_db.threads/thread_12345 HTTP/1.1
```

**Response (200 OK):**

```json
{
  "primary_key": "thread_12345",
  "filters": {
    "status": 1,
    "user_id": 42
  }
}
```

| Field | Type | Presence | Meaning |
|-------|------|----------|---------|
| `primary_key` | string | Always | Primary key of the document |
| `filters` | object | Omitted when the document has no filter values | Configured filter fields |

The response does not include the original document text or a highlighted snippet; request `highlight` on `POST /tables/{identity}/search` when you need snippets.

**Error Response (404 Not Found):**

```json
{
  "error": "Document not found",
  "error_code": 4004
}
```

Other errors:

| Status | `error_code` | Condition |
|--------|--------------|-----------|
| 404 | 4007 | The table identity cannot be resolved, including a bare name under a multi-database configuration |
| 503 | 6028 | The server is loading a dump |
| 503 | 6029 | The table is synchronizing, or has no initial data yet |

## Health and Monitoring Endpoints

Statistics, metrics, and probes. `/health`, `/health/live`, and `/health/ready` are not rate limited.

### GET /info

Server information and detailed statistics, grouped by section.

::: info When to use /info
`/info` suits human reading and simple monitoring scripts that parse JSON. For continuous time-series monitoring with Prometheus and Grafana, use `/metrics`.
:::

**Request:**

```http
GET /info HTTP/1.1
```

**Response (200 OK):**

```json
{
  "server": "MygramDB",
  "version": "1.14.0",
  "uptime_seconds": 3600,
  "total_requests": 15000,
  "total_commands_processed": 15000,
  "memory": {
    "used_memory_bytes": 524288000,
    "used_memory_human": "500.00 MB",
    "peak_memory_bytes": 629145600,
    "peak_memory_human": "600.00 MB",
    "used_memory_index": "400.00 MB",
    "used_memory_documents": "100.00 MB",
    "total_system_memory": 17179869184,
    "total_system_memory_human": "16.00 GB",
    "available_system_memory": 9126805504,
    "available_system_memory_human": "8.50 GB",
    "system_memory_usage_ratio": 0.47,
    "process_rss": 545259520,
    "process_rss_human": "520.00 MB",
    "process_rss_peak": 629145600,
    "process_rss_peak_human": "600.00 MB",
    "memory_health": "HEALTHY"
  },
  "index": {
    "total_documents": 1000000,
    "total_terms": 1500000,
    "total_postings": 5000000,
    "avg_postings_per_term": 3.33,
    "delta_encoded_lists": 1200000,
    "roaring_bitmap_lists": 300000
  },
  "tables": {
    "app.products": {
      "documents": 500000,
      "terms": 800000,
      "postings": 2500000,
      "ngram_size": 2,
      "memory_bytes": 262144000,
      "memory_human": "250.00 MB"
    },
    "app.users": {
      "documents": 500000,
      "terms": 700000,
      "postings": 2500000,
      "ngram_size": 1,
      "memory_bytes": 262144000,
      "memory_human": "250.00 MB"
    }
  }
}
```

**Response Fields:**

| Field | Type | Description |
|-------|------|-------------|
| `server` | string | Server name (MygramDB) |
| `version` | string | Server version |
| `uptime_seconds` | integer | Server uptime in seconds |
| `total_requests` | integer | Total number of requests processed |
| `total_commands_processed` | integer | Total number of commands processed |
| **Memory (Application)** | | |
| `memory.used_memory_bytes` | integer | Current memory usage in bytes (index + documents) |
| `memory.used_memory_human` | string | Human-readable current memory usage |
| `memory.peak_memory_bytes` | integer | Peak memory usage in bytes |
| `memory.peak_memory_human` | string | Human-readable peak memory usage |
| `memory.used_memory_index` | string | Memory used by index |
| `memory.used_memory_documents` | string | Memory used by document store |
| **Memory (System)** | | |
| `memory.total_system_memory` | integer | Total physical RAM in bytes |
| `memory.total_system_memory_human` | string | Human-readable total system memory |
| `memory.available_system_memory` | integer | Available physical RAM in bytes |
| `memory.available_system_memory_human` | string | Human-readable available memory |
| `memory.system_memory_usage_ratio` | number | System-wide memory usage (0.0-1.0) |
| **Memory (Process)** | | |
| `memory.process_rss` | integer | Process RSS (physical memory used) in bytes |
| `memory.process_rss_human` | string | Human-readable process RSS |
| `memory.process_rss_peak` | integer | Peak RSS since process start in bytes |
| `memory.process_rss_peak_human` | string | Human-readable peak RSS |
| **Memory (Health)** | | |
| `memory.memory_health` | string | Memory health status (HEALTHY/WARNING/CRITICAL/UNKNOWN) |
| **Index (Aggregated)** | | |
| `index.total_documents` | integer | Total number of documents across all tables |
| `index.total_terms` | integer | Total number of unique terms |
| `index.total_postings` | integer | Total number of postings |
| `index.avg_postings_per_term` | number | Average postings per term |
| `index.delta_encoded_lists` | integer | Number of posting lists using delta encoding |
| `index.roaring_bitmap_lists` | integer | Number of posting lists using Roaring Bitmaps |
| **Tables (Per-table)** | | |
| `tables.<name>.documents` | integer | Number of documents in table |
| `tables.<name>.terms` | integer | Number of terms in table |
| `tables.<name>.postings` | integer | Number of postings in table |
| `tables.<name>.ngram_size` | integer | N-gram size for table |
| `tables.<name>.memory_bytes` | integer | Memory usage for table in bytes |
| `tables.<name>.memory_human` | string | Human-readable memory usage for table |
| `cache` | object | Read-only query cache statistics; exactly `{"enabled": false}` when the cache is disabled |

`tables` is keyed by each table's `<database>.<table>` identity. A table whose statistics are not available yet is left out.

Some fields appear only when the server can read them: the system memory fields (`total_system_memory` through `system_memory_usage_ratio`), the `process_rss*` fields, and `index.avg_postings_per_term`, which requires at least one term.

**Memory Health Status:**

| Status | Meaning |
|--------|---------|
| `HEALTHY` | More than 20% of system memory is available |
| `WARNING` | 10-20% of system memory is available |
| `CRITICAL` | Less than 10% of system memory is available (OPTIMIZE is rejected) |
| `UNKNOWN` | The status cannot be determined |

Monitoring tools that read JSON can consume this endpoint directly.

### GET /metrics

Prometheus metrics endpoint in Prometheus Exposition Format for monitoring and alerting.

::: info What is the Prometheus Exposition Format?
It is the text format Prometheus scrapes. Beyond values it carries types such as Counter and Gauge plus labels, which is what makes the data usable as time series in tools like Grafana.
:::

**Request:**

```http
GET /metrics HTTP/1.1
```

**Response (200 OK):**

```text
# HELP mygramdb_server_info MygramDB server information
# TYPE mygramdb_server_info gauge
mygramdb_server_info{version="1.14.0"} 1

# HELP mygramdb_server_uptime_seconds Server uptime in seconds
# TYPE mygramdb_server_uptime_seconds counter
mygramdb_server_uptime_seconds 3600

# HELP mygramdb_memory_used_bytes Current memory usage in bytes
# TYPE mygramdb_memory_used_bytes gauge
mygramdb_memory_used_bytes{type="index"} 419430400
mygramdb_memory_used_bytes{type="documents"} 104857600
mygramdb_memory_used_bytes{type="total"} 524288000

# HELP mygramdb_memory_health_status Memory health status (0=UNKNOWN, 1=HEALTHY, 2=WARNING, 3=CRITICAL)
# TYPE mygramdb_memory_health_status gauge
mygramdb_memory_health_status 1

# HELP mygramdb_index_documents_total Total number of documents in the index
# TYPE mygramdb_index_documents_total gauge
mygramdb_index_documents_total{table="products"} 500000
mygramdb_index_documents_total{table="users"} 500000

# HELP mygramdb_command_total Total number of commands executed by type
# TYPE mygramdb_command_total counter
mygramdb_command_total{command="search"} 10000
mygramdb_command_total{command="count"} 2000
mygramdb_command_total{command="get"} 3000
```

**Content-Type**: `text/plain; version=0.0.4; charset=utf-8`

**Metric Categories:**

| Category | Description |
|----------|-------------|
| **Server Metrics** | Server version, uptime, commands processed |
| **Command Statistics** | Command execution counters by type (search, count, get, info, etc.) |
| **Memory Metrics** | Application memory (index/documents), system memory, process RSS, health status |
| **Index Metrics** | Documents, terms, postings, optimization status (per-table with `table` label) |
| **Client Metrics** | Current connections, total connections |
| **Replication Metrics** | Replication status, events processed, operation counters (MySQL build only) |

**Metric Types:**

- **Counter**: Monotonically increasing values (e.g., `mygramdb_command_total`)
- **Gauge**: Values that can increase or decrease (e.g., `mygramdb_memory_used_bytes`)

**Prometheus Scrape Configuration:**

```yaml
scrape_configs:
  - job_name: 'mygramdb'
    scrape_interval: 15s
    authorization:
      type: Bearer
      credentials_file: /run/secrets/mygramdb_admin_token
    static_configs:
      - targets: ['localhost:8080']
        labels:
          environment: 'production'
```

When `api.admin_token` is configured, Prometheus must send the token to receive `mygramdb_replication_*` metrics. Store only the token in the file named by `credentials_file` and restrict access to it. Without accepted credentials, `/metrics` remains public but omits the complete replication metric family, including its HELP and TYPE lines.

**Key Features:**

- **Standard Prometheus format**: Compatible with all Prometheus-based monitoring stacks
- **Multi-dimensional metrics**: Uses labels for grouping (e.g., `table`, `command`, `status`)
- **Memory health tracking**: Numeric status values for alerting (1=HEALTHY, 2=WARNING, 3=CRITICAL)
- **Per-table metrics**: Index statistics broken down by table name
- **Backward compatible**: Existing `/info` endpoint remains unchanged

**Comparison with /info:**

| Feature | `/info` | `/metrics` |
|---------|---------|------------|
| Format | JSON | Prometheus text |
| Use case | General monitoring, debugging | Prometheus/Grafana integration |
| Metric types | Generic values | Typed metrics (Counter/Gauge) |
| Multi-dimensional | Limited | Full label support |
| Compatibility | Any HTTP client | Prometheus ecosystem |

Both endpoints include server status, memory health, and index statistics, but the available fields and detail differ. Replication series are available only from `/metrics`; when `api.admin_token` is configured, a valid Bearer token is required to receive them. Use `/metrics` for Prometheus integration and `/info` for general-purpose monitoring or human-readable output.

### GET /health

Health check endpoint for load balancers and monitoring.

**Request:**

```http
GET /health HTTP/1.1
```

**Response (200 OK):**

```json
{
  "status": "ok",
  "timestamp": 1699000000
}
```

| Field | Type | Meaning |
|-------|------|---------|
| `status` | string | Always `"ok"` |
| `timestamp` | integer | Unix seconds |

### GET /health/live

Liveness probe. Returns `200 OK` while the HTTP server process is running, even if the node is still loading or replication is degraded.

```json
{ "status": "alive", "timestamp": 1699000000 }
```

| Field | Type | Meaning |
|-------|------|---------|
| `status` | string | Always `"alive"` |
| `timestamp` | integer | Unix seconds |

### GET /health/ready

Readiness probe for traffic gating. Returns `200 OK` only when all of these hold:

- Initial data is loaded for every configured table and the server is not loading.
- No `SYNC` is running.
- Configured replication is available.

Otherwise it returns `503 Service Unavailable`. Table read routes (`search`, `count`, `facet`, and document `GET`) also return `503` while their table is synchronizing.

```json
{
  "loading": false,
  "data_initialized": true,
  "replication_running": true,
  "replication_starting": false,
  "replication_paused_for_dump": false,
  "sync_in_progress": false,
  "replication_last_error": "",
  "replication_last_error_code": 0,
  "replication_crc_errors": 0,
  "replication_schema_incompatible": false,
  "replication_last_applied_unixtime": 1699000000,
  "replication_seconds_since_last_applied": 2,
  "status": "ready",
  "timestamp": 1699000002
}
```

| Field | Type | Presence | Meaning |
|-------|------|----------|---------|
| `loading` | boolean | Always | A dump load is in progress |
| `data_initialized` | boolean | Always | Initial data is loaded for every configured table |
| `status` | string | Always | `"ready"` or `"not_ready"` |
| `timestamp` | integer | Always | Unix seconds |
| `reason` | string | Only when `status` is `"not_ready"` | Fixed description of the first condition that applies (see below) |
| `sync_in_progress` | boolean | MySQL builds with replication configured | A `SYNC` is running |
| `replication_running` | boolean | MySQL builds with replication configured | Replication is available; stays `true` while it is starting or paused for a dump or `SYNC` |
| `replication_starting` | boolean | MySQL builds with replication configured | Replication is starting |
| `replication_paused_for_dump` | boolean | MySQL builds with replication configured | Replication is paused for a dump |
| `replication_last_error` | string | MySQL builds with replication configured | Description of the last error code, or `""` |
| `replication_last_error_code` | integer | MySQL builds with replication configured | Last error code, `0` when none |
| `replication_last_applied_unixtime` | integer | MySQL builds with replication configured | Unix time of the last applied event |
| `replication_seconds_since_last_applied` | integer | MySQL builds with replication configured | Seconds since the last applied event |
| `replication_crc_errors` | integer | MySQL builds with replication configured, and accepted admin credentials | CRC error count |
| `replication_schema_incompatible` | boolean | MySQL builds with replication configured, and accepted admin credentials | Replication stopped because of an incompatible schema |

The [route specification](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#get-healthready) lists the `replication_*` fields.

When `status` is `"not_ready"`, the body also carries `reason`, a fixed description of the first condition that applies. A table that is still waiting for its first data load reports one of these, ahead of any replication reason:

| `reason` | Condition |
|----------|-----------|
| `Initial load failed and needs operator action` | A table has finished automatic loading without success |
| `Initial load failed and will be retried` | Initial data is incomplete and the automatic loader is backing off or waiting after a memory or worker-thread refusal |
| `Initial load is in progress` | Initial data is incomplete and the automatic loader is active |
| `Initial data has not been loaded` | Initial data is incomplete and no automatic load is active |

The remaining reasons cover a dump load (`Server is loading`), `SYNC` (`SYNC is in progress`), and replication faults. The [route specification](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#get-healthready) gives the full list and precedence.

`/health`, `/health/live`, and `/health/ready` are not rate limited, so a probe is not answered with `429`. `/health/detail` remains rate limited because it builds a detailed snapshot.

::: tip Choosing between live and ready
On Kubernetes, wire `/health/live` to the liveness probe and `/health/ready` to the readiness probe. `live` answers "should this process be restarted"; `ready` answers "may search traffic be sent here".
:::

::: warning Gate traffic on readiness
An open port does not mean the server can answer queries, and a container health check usually probes `/health/live`, which stays `200` while data is still loading. Send traffic to an instance only after `/health/ready` returns `200`.
:::

### GET /health/detail

Detailed monitoring snapshot. Returns `200 OK` with `"status": "healthy"` or `"status": "degraded"`. Use `/health/ready`, not this endpoint, for load balancer readiness decisions.

`status` is `"healthy"` exactly when `/health/ready` would report ready, and `"degraded"` otherwise. A degraded body carries `reason` with the same text as `/health/ready`. During automatic initial loading, the top-level `status` is `"degraded"` while any table is uninitialized, but `components.server.status` stays `"ready"` and `components.server.loading` stays `false`: those two fields describe only a dump load.

The route is open, but when `api.admin_token` is configured it omits `current_gtid`, `processed_events`, `queue_size`, `crc_errors`, and `schema_incompatible` unless the request has a valid `Authorization: Bearer <token>` header. `/health/ready` likewise omits `replication_crc_errors` and `replication_schema_incompatible` without accepted admin credentials.

`/health/ready` and `/health/detail` expose a description of the replication error code instead of raw MySQL error text. During `SYNC`, the binlog component reports a sync pause separately from a disconnected replication state. Every HTTP route, including `/health`, `/health/live`, and `/health/ready`, is subject to the CIDR allowlist.

## Administrative Endpoints

These routes require the admin token when `api.admin_token` is non-empty. Only `GET /config`, `GET /replication/status`, and `POST /optimize` use the token as an admission requirement. `GET /health/ready`, `GET /health/detail`, and `GET /metrics` check the same credential to decide whether to reveal protected replication data, but stay open to everyone.

### POST /optimize

Compacts posting lists for one table or every configured table. Send a JSON object with an optional qualified `table` name; an empty object optimizes every table.

**Request Body Parameters:**

| Field | Type | Required | Description |
|-------|------|----------|-------------|
| `table` | string | No | Qualified table name to optimize. When absent, every configured table is optimized |

The body accepts only `table`; an unknown field or a non-string table is a `400` request error.

```http
POST /optimize HTTP/1.1
Content-Type: application/json
Authorization: Bearer <token>

{"table":"app_db.articles"}
```

`Content-Type` must be `application/json`. When `api.admin_token` is non-empty, this endpoint requires an exact `Authorization: Bearer <token>` header. Without it, the endpoint returns `401` with `WWW-Authenticate: Bearer` and `error_code: 7`. The token comparison is constant-time.

Successful requests return `200` with `{ "status": "ok", "result": "OPTIMIZED ..." }`.

### GET /config

Current server configuration summary (sensitive values are omitted).

**Request:**

```http
GET /config HTTP/1.1
Authorization: Bearer <token>
```

When `api.admin_token` is non-empty, `/config` requires an exact `Authorization: Bearer <token>` header. A missing or invalid token returns `401 Unauthorized`, includes `WWW-Authenticate: Bearer`, and uses `error_code: 7`. If no admin token is configured, the route is open. If no configuration object is loaded, it returns `503 Service Unavailable` with `error_code: 6026`.

**Response (200 OK):**

```json
{
  "mysql": {
    "configured": true,
    "database_defined": true
  },
  "api": {
    "tcp": {
      "enabled": true
    },
    "http": {
      "enabled": true,
      "cors_enabled": false
    }
  },
  "network": {
    "allow_cidrs_configured": false
  },
  "replication": {
    "enable": true
  },
  "notes": "Sensitive configuration values are redacted over HTTP. Use CONFIG SHOW over a secured connection for details."
}
```

| Field | Type | Meaning |
|-------|------|---------|
| `mysql.configured` | boolean | A MySQL source is configured |
| `mysql.database_defined` | boolean | A database is defined |
| `api.tcp.enabled` | boolean | Always `true` |
| `api.http.enabled` | boolean | The HTTP server is enabled |
| `api.http.cors_enabled` | boolean | CORS is enabled |
| `network.allow_cidrs_configured` | boolean | `network.allow_cidrs` is configured |
| `replication.enable` | boolean | Replication is enabled |
| `notes` | string | Fixed note that sensitive values are redacted |

No credential, bind address, or port value is exposed.

### GET /replication/status

MySQL replication status (requires replication enabled).

**Request:**

```http
GET /replication/status HTTP/1.1
Authorization: Bearer <token>
```

When `api.admin_token` is non-empty, `/replication/status` has the same bearer-token requirement and `401` response as `/config`; with no configured token it is open. In a MySQL-enabled build with no binlog reader, it returns `200 OK` with `{"enabled":false,"status":"not_configured"}`. When a reader is present, the `enabled` field reflects whether replication is running, and `status` is `"running"`, `"stopped"`, or `"failed"`. The full response includes replication counters and timestamps:

**Response (200 OK):**

```json
{
  "enabled": true,
  "status": "running",
  "current_gtid": "3E11FA47-71CA-11E1-9E33-C80AA9429562:1-5",
  "processed_events": 12345,
  "queue_size": 0,
  "crc_errors": 0,
  "schema_incompatible": false,
  "last_error_code": 0,
  "last_error": "",
  "last_applied_unixtime": 1756149998,
  "seconds_since_last_applied": 2
}
```

| Field | Type | Meaning |
|-------|------|---------|
| `enabled` | boolean | Whether replication is running (not whether it is configured) |
| `status` | string | `"running"`, `"stopped"`, or `"failed"` |
| `current_gtid` | string | Current GTID position |
| `processed_events` | integer | Number of processed binlog events |
| `queue_size` | integer | Events waiting in the queue |
| `crc_errors` | integer | CRC error count |
| `schema_incompatible` | boolean | Replication stopped because of an incompatible schema |
| `last_error_code` | integer | Last error code, `0` when none |
| `last_error` | string | The reader's own error text, which is MySQL's message; this route is the only place it is exposed |
| `last_applied_unixtime` | integer | Unix time of the last applied event |
| `seconds_since_last_applied` | integer | Seconds since the last applied event |

**Response when replication is not configured in a MySQL-enabled build (200 OK):**

```json
{
  "enabled": false,
  "status": "not_configured"
}
```

**Response in a build without MySQL support (503 Service Unavailable):**

```json
{
  "error": "MySQL replication not compiled",
  "error_code": 4
}
```

## CORS Support

Set `api.http.enable_cors: true` to turn on CORS (Cross-Origin Resource Sharing) headers for browser clients, then specify the trusted origin via `api.http.cors_allow_origin`. When `enable_cors` is true, `cors_allow_origin` must not be empty: the configuration fails to load and the server does not start. MygramDB never falls back to a wildcard origin. Keep CORS disabled when the API is not accessed directly from browsers.

**CORS Headers:**

```
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization
```

## Usage Examples

The examples below use the bare `threads` identity, which works in a single-database deployment. With
two or more databases, qualify it as `app_db.threads` (e.g. `/tables/app_db.threads/search`).

### cURL

**Search:**

```bash
curl -X POST http://localhost:8080/tables/threads/search \
  -H "Content-Type: application/json" \
  -d '{
    "q": "machine learning AND python",
    "mode": "boolean",
    "filters": {"status": 1},
    "limit": 10
  }'
```

**Facet:**

```bash
curl -X POST http://localhost:8080/tables/threads/facet \
  -H "Content-Type: application/json" \
  -d '{
    "column": "category",
    "q": "machine learning",
    "filters": {"status": 1},
    "limit": 10
  }'
```

**Get document:**

```bash
curl http://localhost:8080/tables/threads/thread_12345
```

**Health check:**

```bash
curl http://localhost:8080/health
```

### JavaScript (fetch)

```javascript
// Search
const response = await fetch('http://localhost:8080/tables/threads/search', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    q: 'machine learning AND python',
    mode: 'boolean',
    filters: { status: 1 },
    limit: 10
  })
});

const data = await response.json();
console.log(`Found ${data.count} results`);
data.results.forEach(doc => {
  console.log(`Document ${doc.primary_key}`);
});
```

### Python (requests)

```python
import requests

# Search
response = requests.post('http://localhost:8080/tables/threads/search', json={
    'q': 'machine learning AND python',
    'mode': 'boolean',
    'filters': {'status': 1},
    'limit': 10
})

data = response.json()
print(f"Found {data['count']} results")
for doc in data['results']:
    print(f"Document {doc['primary_key']}")
```

## Performance Considerations

- **Connection Pooling**: Use HTTP keep-alive for better performance
- **Pagination**: Use `limit` and `offset` for large result sets
- **Caching**: Consider caching frequent queries at the application layer
- **Network Security**: Use `network.allow_cidrs` to restrict access to trusted IP ranges

## Error Handling

Handler-generated error responses follow this format:

```json
{
  "error": "Error message description",
  "error_code": 3000
}
```

`error_code` is the machine-readable MygramDB error code. Branch on it when client behavior depends on the cause rather than matching the human-readable `error` string. An oversized request body is rejected with `413 Payload Too Large` by the HTTP server before routing, so clients must rely on the status code rather than a JSON body or `error_code` for that response.

Invalid JSON, JSON nesting deeper than 32 levels, and malformed Boolean expressions return `400` with `error_code: 3000`. Other invalid fields can use a more specific code, such as `3006` for a filter condition.

**HTTP Status Codes:**

| Code | Description |
|------|-------------|
| 200 | Success |
| 400 | Bad Request (invalid input) |
| 401 | Unauthorized (missing or invalid Bearer token for an administrative route such as `/config`, `/replication/status`, or `/optimize`; `error_code: 7`) |
| 403 | Forbidden (source IP is not allowed) |
| 404 | Not Found (missing document: `error_code: 4004`; unresolved table identity, including a bare name under a multi-database configuration: `4007`) |
| 413 | Payload Too Large (request body exceeds `api.http.max_body_bytes`) |
| 415 | Unsupported Media Type (a POST body sent without `Content-Type: application/json`; `error_code: 6007`) |
| 429 | Too Many Requests (rate limit exceeded; `error_code: 6030`) |
| 500 | Internal Server Error |
| 503 | Service unavailable: dump load in progress (`error_code: 6028`); table synchronizing or without initial data (`error_code: 6029`); `GET /config` with no loaded configuration (`error_code: 6026`); replication unavailable in a build without MySQL support (`error_code: 4`) |

A request to a table route is checked in this order: dump load (`503`, `6028`), table resolution (`404`, `4007`), synchronization (`503`, `6029`), then initial data (`503`, `6029`). The same checks apply to `search`, `count`, `facet`, and the document `GET`. Both `6029` messages name the table by its `<database>.<table>` key, whether the request used the qualified or the bare name. A table that has not received its initial data returns:

```json
{
  "error": "Table 'app_db.articles' has no initial data yet, please try again later",
  "error_code": 6029
}
```

With replication enabled, an active `SYNC` gates reads of every configured table; with replication disabled, only the table being synchronized. Retry these `503` responses after a delay, or wait for `/health/ready`.

An administrative route called without accepted credentials returns `401` with `WWW-Authenticate: Bearer` and this body:

```json
{
  "error": "Administrative endpoint requires a valid bearer token",
  "error_code": 7
}
```

A rate-limited request returns `429` with `error_code: 6030` and the message `Rate limit exceeded`. `/health`, `/health/live`, and `/health/ready` are exempt, so a probe never receives it. Every other route, including `/health/detail`, `/metrics`, and CORS preflights, shares the per-client bucket with the TCP server.

Status codes follow the error code: `3000`-`3999` and `4000`-`4999` are `400`, except `4004` and `4007`, which are `404`; `6026`-`6030` are `503`, except `6030` on a rate-limited request, which is `429`; `6007` is `415`; `5` is `500`. The [route specification](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#status-code-mapping) lists the full mapping.

## Monitoring

The HTTP API has four endpoints for monitoring:

| Purpose | Endpoint | Use it for |
|---------|----------|------------|
| Health check | `GET /health` | Simple check for load balancers |
| JSON statistics | `GET /info` | Detailed statistics for general monitoring tools |
| Prometheus metrics | `GET /metrics` | Time-series monitoring and alerting |
| Replication status | `GET /replication/status` | MySQL replication status |

### Monitoring Stack Integration

**Prometheus + Grafana:**

1. Configure Prometheus to scrape `/metrics` endpoint
2. Import Grafana dashboards for MygramDB visualization
3. Set up alerts based on memory health, query latency, and replication lag

**Other Monitoring Tools:**

- **Datadog/New Relic**: Parse `/info` JSON endpoint
- **Zabbix**: HTTP agent checks on `/health` and `/info`
- **Nagios/Icinga**: Check scripts using `/health` endpoint

## See Also

- [Query Guide](/docs/queries) - Search query syntax
- [Protocol Reference](/docs/protocol) - TCP query commands
- [Administrative Commands](/docs/admin-commands) - TCP-only administrative commands
- [Configuration Guide](/docs/configuration) - Server configuration
