---
title: MygramDB Protocol Reference - TCP Text Commands
description: "MygramDB TCP protocol reference: connection and AUTH, command framing, SEARCH, COUNT, GET, FACET, and INFO responses, error format, and the mygram-cli client."
head:
  - - meta
    - name: keywords
      content: MygramDB protocol, TCP text protocol, SEARCH command, COUNT, GET, FACET, INFO, AUTH, mygram-cli, command reference
---

# Protocol Reference

MygramDB uses a simple line-oriented text protocol over TCP: each command is one line terminated by `\r\n`.

::: info This is not SQL
`SEARCH`, `COUNT`, and the administrative commands such as `DUMP` and `REPLICATION` are MygramDB's own TCP commands. They borrow SQL-like keywords, but they are not SQL sent to MySQL. To call MygramDB from an application over JSON, use the [HTTP API](/docs/http-api).
:::

## Connection

Connect to MygramDB via TCP:

```bash
telnet localhost 11016
```

Or use the CLI client:

```bash
./build/bin/mygram-cli -h localhost -p 11016
```

When `api.admin_token` is configured, authenticate once on each TCP connection before issuing an administrative command. If it is empty, no command is gated and every command is allowed without `AUTH`; production deployments reachable beyond loopback should configure a token.

```mygram
AUTH <token>
OK AUTHENTICATED
```

The authenticated state belongs to that connection. A wrong token returns `ERROR 7 Authentication failed` and clears any earlier authenticated state. With no token configured, `AUTH <token>` also returns `ERROR 7 Authentication failed`. `AUTH` with no token, an empty token, or more than one argument returns `ERROR 3000 AUTH requires exactly one non-empty token`. A failed `AUTH` does not close the connection, and tokens are not logged.

## Command Format

::: tip Choosing TCP or HTTP
The TCP protocol suits `mygram-cli` and administrative commands. For web applications and browser integration, the HTTP API is usually easier because it speaks JSON and can handle CORS.
:::

Commands are text-based, one command per line, and each frame ends with `\r\n`. Every response also ends with `\r\n`, and the lines of a multi-line response are separated by `\r\n`. The full framing rules and size limits are in the [TCP command specification](https://github.com/libraz/mygram-db/blob/main/spec/tcp-commands.md).

If the thread-pool queue is full when the server schedules a connection's drain task, it stops accepting normal responses on that connection and sends the responses already queued. It then sends the final `ERROR 6030 SERVER_BUSY Server is too busy, please try again later` and closes the connection. Reaching a pending-frame or shared-buffer limit can also produce a best-effort `ERROR 6030` before the connection closes.

`SEARCH`, `COUNT`, `GET`, `FACET`, and `INFO` do not require authentication. When an administrative token is configured, `AUTH` is required for configuration commands, `SET` / `SHOW VARIABLES`, `DUMP`, `REPLICATION`, `SYNC`, `OPTIMIZE`, `DEBUG`, and `CACHE` commands. A request made before authentication returns `ERROR 7 Administrative command requires AUTH`.

::: tip Administrative commands
This page covers the connection, framing, and query commands. `CONFIG`, `DUMP`, `REPLICATION`, `SYNC`, `OPTIMIZE`, `DEBUG`, `CACHE`, and `SET` / `SHOW VARIABLES` are documented in [Administrative Commands](/docs/admin-commands).
:::

Table references use the database-qualified form `database.table`. For example, the table `articles` in database `app_db` is addressed as `app_db.articles`. If the configuration contains only one database, a bare table name also works: `SEARCH articles hello` resolves to that database. When the configuration spans two or more databases, qualification is required and a bare name is rejected as ambiguous.

---

## SEARCH Command

Search for documents containing specified text.

### Syntax

```mygram
SEARCH <db.table> [<text>] [OPTIONS]
```

The search text is optional; see [Queries without search text](#queries-without-search-text).

### Basic Examples

Simple search:
```mygram
SEARCH app_db.articles hello
```

With filters and pagination:
```mygram
SEARCH app_db.articles tech FILTER status = 1 LIMIT 10
```

### Response

```mygram
OK RESULTS <total_count> <id1> <id2> <id3> ...
```

**For detailed query syntax, boolean operators, filters, sorting, and advanced features, see [Query Syntax Guide](/docs/query-syntax).**

::: info Reading the response
`total_count` is the number of matches before pagination; the primary keys that follow are the current page. `GET` returns the primary key and configured filter values, not the original document text or a snippet. To retrieve snippets, request `HIGHLIGHT` as part of `SEARCH` or use `highlight` with the HTTP search API.
:::

### HIGHLIGHT Response

With `HIGHLIGHT`, the header carries only the total, and each row of the current page follows as a tab-separated primary key and snippet:

```mygram
OK RESULTS <total_count>
<pk1>	<snippet1>
<pk2>	<snippet2>
...

```

The response ends with an empty line, like `FACET`.

### Queries without search text

`SEARCH <table>` and `COUNT <table>` accept a missing search text. The text is omitted when the table name ends the line or a clause keyword (`FILTER`, `SORT`, `LIMIT`, and so on) follows it.

- The query covers every indexed row, narrowed by `FILTER`; rows matching a `NOT` term are removed.
- `SEARCH articles AND x` searches for `x`. A leading `NOT` opens a boolean expression, so `SEARCH articles NOT x` has the search text `NOT x`.
- `SEARCH articles ""` is not an omitted text and still returns `ERROR 3000 SEARCH requires non-empty search text`. `*` is a literal search term, not a wildcard.
- The query cache is neither consulted nor filled, and `DEBUG` output reports `cache: disabled`.
- `HIGHLIGHT`, `FUZZY`, and `SORT _score` need search text. They are refused in that order: `ERROR 3000 HIGHLIGHT requires search text`, `ERROR 3000 FUZZY requires search text`, `ERROR 3007 SORT _score requires search text`.

See [Query Syntax Guide](/docs/query-syntax) for the full rules.

### Presence conditions in FILTER

`FILTER <column> IS NULL` and `FILTER <column> IS NOT NULL` take no value. `IS NULL` matches rows with no stored value for the column, including rows whose value could not be converted at ingest. `c=NULL` remains an equality against the string `NULL`. See [Query Syntax Guide](/docs/query-syntax) for details.

### Read availability checks

`SEARCH`, `COUNT`, `GET`, and `FACET` check the table in this order and return the first error that applies:

1. `ERROR 6028 Server is loading, please try again later` while a `DUMP LOAD` runs.
2. `ERROR 4007` when the table is unknown, or when a bare name is used under a multi-database configuration.
3. `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later` while a `SYNC` gates the table.
4. `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later` for a configured table that has not completed its initial load.

With replication enabled, an active `SYNC` gates every configured table because it uses the shared binlog reader. With replication disabled, it gates only the table it rebuilds. Use `SYNC STATUS` for progress and failure reasons.

---

## COUNT Command

Count documents matching search criteria (without returning IDs).

### Syntax

```mygram
COUNT <db.table> [<text>] [OPTIONS]
```

`COUNT` accepts only `AND`, `NOT`, and `FILTER` clauses. Without search text it counts rows as described in [Queries without search text](#queries-without-search-text).

### Example

```mygram
COUNT app_db.articles tech AND AI FILTER status = 1
```

### Response

```mygram
OK COUNT <number>
```

**For full query syntax, see [Query Syntax Guide](/docs/query-syntax).**

---

## GET Command

Retrieve a document by primary key.

### Syntax

```mygram
GET <db.table> <primary_key>
```

### Example

```mygram
GET app_db.articles 12345
```

### Response

```mygram
OK DOC <primary_key> <filter1=value1> <filter2=value2> ...
```

Example:
```mygram
OK DOC 12345 status=1 category=tech created_at=1705314600
```

Not found:
```mygram
ERROR 4004 Document not found
```

---

## FACET Command

Aggregate distinct values of a filter column with document counts.

### Syntax

```mygram
FACET <table> <column> [search_text] [AND <term>] [NOT <term>] [FILTER <col> <op> <value>] [LIMIT <n>] [OFFSET <n>]
```

### Examples

All values of status column:
```mygram
FACET articles status
```

Values scoped to search results:
```mygram
FACET articles category "machine learning" FILTER status = 1 LIMIT 10
```

`OFFSET` skips facet buckets after they are ordered by count. It defaults to `0`.

### Response

```mygram
OK FACET <returned_value_count> <total_distinct_values>
<value1>	<count1>
<value2>	<count2>
...

```

The value rows are tab-separated and sorted by count in descending order. The response ends with an empty line (`\r\n\r\n` on the wire). When connection debug mode is enabled, `# query_time_ms`, `# matched_documents`, and `# distinct_values` lines appear after the value rows and before the empty line.

In the `OK FACET` header, `returned_value_count` is the number of rows in this response page and `total_distinct_values` is the number of distinct values before `LIMIT` and `OFFSET`.

---

## INFO Command

Get comprehensive server information and statistics as sectioned `key: value` lines.

### Syntax

```mygram
INFO
```

### Response

Returns `key: value` lines grouped under section headers such as `# Server`, terminated by `END`. This sample is abridged and shows the replication section available after `AUTH` when `api.admin_token` is configured; before authentication, the entire `# Replication` section is omitted. The section is also absent from builds without MySQL support.

```mygram
OK INFO

# Server
version: MygramDB v1.14.0
uptime_seconds: 3600
data_initialized: true
readiness: ready

# Stats
total_commands_processed: 10000
total_connections_received: 150
total_requests: 10000
text_normalization_failures: 0

# Commandstats
cmd_search: 8500
cmd_count: 1000
cmd_get: 500

# Memory
used_memory_bytes: 524288000
used_memory_human: 500.00 MB
used_memory_peak_bytes: 629145600
used_memory_peak_human: 600.00 MB
used_memory_index: 400.00 MB
used_memory_documents: 100.00 MB
memory_fragmentation_ratio: 1.20
total_system_memory: 16.00 GB
available_system_memory: 8.50 GB
system_memory_usage_ratio: 0.47
process_rss: 520.00 MB
process_rss_peak: 600.00 MB
memory_health: HEALTHY

# Index
total_documents: 1000000
total_terms: 1500000
total_postings: 5000000
avg_postings_per_term: 3.33
delta_encoded_lists: 1200000
roaring_bitmap_lists: 300000
optimization_status: idle

# Tables
tables: products, users, articles

# Clients
connected_clients: 5

# Replication
replication_status: running
replication_inserts_applied: 50000
replication_updates_applied: 10000
replication_deletes_applied: 5000
...

# Cache
cache_enabled: 1
cache_hits: 12000
cache_misses: 3000
cache_hit_rate: 0.8000
...

END
```

Command counters (`cmd_*`) appear only when non-zero. While the server is not ready, the `# Server` section carries a reason line right after `readiness: not_ready`, including before `AUTH`; a ready server omits it:

```mygram
data_initialized: false
readiness: not_ready
readiness_reason: Initial data has not been loaded
```

The text is the same as the `reason` that HTTP `GET /health/ready` returns. During the automatic initial load it is one of:

| `readiness_reason` | Meaning |
|--------------------|---------|
| `Initial load is in progress` | An automatic load attempt is running |
| `Initial load failed and will be retried` | The last attempt failed with a retryable error |
| `Initial load failed and needs operator action` | The loader gave up on a table; fix the cause and run `SYNC <table>` |
| `Initial data has not been loaded` | Data is missing and no automatic load is active |

Other reasons follow the same priority as the HTTP probes.

### Memory Health Status

| Status | Available system memory | Note |
|--------|-------------------------|------|
| `HEALTHY` | More than 20% | |
| `WARNING` | 10-20% | |
| `CRITICAL` | Less than 10% | `OPTIMIZE` is rejected |
| `UNKNOWN` | Cannot be determined | |

---

## Error Response

New servers format errors as a numeric code followed by a message:

```mygram
ERROR <numeric-code> <message>
```

Examples:
```mygram
ERROR 7 Administrative command requires AUTH
ERROR 4007 Table not found: products
ERROR 3000 SEARCH requires a table name
ERROR 3006 Invalid filter operator: <token>
ERROR 6029 Table 'app_db.articles' has no initial data yet, please try again later
```

See the [error code specification](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md) for the full list.

Clients that need to work with older servers should also accept the legacy `ERROR <message>` form. A response is coded only when the first payload token is a complete, non-zero decimal `uint16` value; otherwise the whole payload is the legacy message.

---

## CLI Client Features

The CLI client (`mygram-cli`) provides an interactive shell with:

| Feature | Behavior |
|---------|----------|
| Tab Completion | Press TAB to autocomplete command names (requires GNU Readline) |
| Command History | Use ↑/↓ arrow keys to navigate history (requires GNU Readline) |
| Line Editing | Full line editing with Ctrl+A, Ctrl+E, etc. (requires GNU Readline) |
| Error Handling | Graceful error messages (does not crash) |
| Command input | Commands are sent as entered; the CLI does not quote search or filter values using the SDK wire rules. In command-line arguments, a tab becomes a space and other control bytes below `0x20` are dropped. |
| Complete Reads | Multi-line responses, including highlighted results, `DEBUG` output, and `SHOW VARIABLES`, are read completely even when the receive buffer is small. |
| IPv6 | Connect using an IPv6 literal or a hostname that resolves to IPv6. |
| Search Output | Prints one row per primary key and decodes quoted keys containing spaces or other whitespace. |
| DUMP SAVE paths | Reads the filepath as the last non-empty token using the server escape rules; quote paths that contain spaces. A dash-leading token is forwarded to the server and rejected as an unknown flag. |
| Dump Errors | Prints the numeric server error code when `DUMP SAVE` fails. |
| Waiting for readiness | With `--wait-ready`, a single command is retried on connection failures, on the retryable errors `6028` and `6029`, and on an `INFO` reply that reports `readiness: not_ready`; a not-ready `INFO` is never treated as success. When `INFO` reports `readiness_reason: Initial load failed and needs operator action`, the CLI exits with status 1 at once instead of retrying. A `6029` for a table whose load needs operator action is still retried until the budget runs out. |

### Interactive Mode

```bash
./build/bin/mygram-cli
> SEARCH articles hello
OK RESULTS 5 1 2 3 4 5
> quit
```

### Single Command Mode

The command is passed as positional arguments — there is no `-c` flag. Quote the whole command when it contains spaces or shell metacharacters:

```bash
./build/bin/mygram-cli SEARCH articles "hello world"
```

Administrative commands need an authenticated interactive connection when `api.admin_token` is configured:

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SET logging.level = 'debug'
```

### Command-line Options

| Option | Description |
|--------|-------------|
| `-h HOST` | Server hostname (default: `127.0.0.1`) |
| `-p PORT` | Server port (default: `11016`) |
| `-s SOCKET_PATH` | Unix domain socket path; overrides `-h`/`-p` |
| `--timeout MS` | Command timeout in milliseconds (default: `30000`; long operations such as `DUMP` and `OPTIMIZE`: `300000`) |
| `--connect-timeout MS` | Connection timeout in milliseconds (default: `30000`) |
| `--retry N` | Retry the connection N times if refused (default: `0`); with `--wait-ready` it also bounds the retries of command replies |
| `--retry-interval SEC` | Seconds between retries (default: `3`); with `--wait-ready` the default budget is 100 retries × 3 seconds |
| `--wait-ready` | Retry connection failures, `6028` / `6029` replies, and not-ready `INFO` replies within the budget (100 retries by default; `--retry N` overrides it); exit non-zero if the server is still not ready. `--wait-ready --retry 0 INFO` is a single readiness probe |
| `--version` | Print the client version and exit |
| `--help` | Print usage and exit |

### Help Command

In interactive mode, type `help` to see available commands:

```
> help
Commands are sent to the server verbatim; quote search text yourself where needed.

Available commands:
  SEARCH <db.table> [<text>] [(AND|OR|NOT) <term>...] [FILTER <col=val>...]
         [SORT [BY] <col>|ASC|DESC] [LIMIT <n>] [OFFSET <n>]
         [HIGHLIGHT [TAG <open> <close>] [SNIPPET_LEN <n>] [MAX_FRAGMENTS <n>]]
         [FUZZY [1|2]]
  COUNT <db.table> [<text>] [(AND|OR|NOT) <term>...] [FILTER <col=val>...]
  GET <db.table> <primary_key>
  INFO              - Show server statistics
  CONFIG            - Show current configuration
  SET <variable> = <value> [, ...]         - Change runtime variables
  SHOW VARIABLES [LIKE <pattern>]         - Show runtime variables
  FACET <db.table> <column> [text] [FILTER <col=val>...] [LIMIT <n>]
                    - Compute facet counts
  REPLICATION STATUS|STOP|START
  DEBUG ON|OFF      - Toggle per-connection debug output
  OPTIMIZE [db.table]  - Compact posting lists for one or all tables
  CACHE STATS|CLEAR|ENABLE|DISABLE
  DUMP SAVE|LOAD|VERIFY|INFO|STATUS
  SYNC <db.table>|STOP [db.table]|STATUS
  AUTH <token>      - Unlock administrative commands on this connection

Query syntax examples:
  SEARCH app.threads golang                          # Simple search
  SEARCH app.threads (golang OR python) AND tutorial # Boolean query
  SEARCH app.threads golang SORT DESC LIMIT 10       # With sorting
  SEARCH app.threads golang SORT BY created_at ASC   # Sort by column

Other commands:
  quit/exit - Exit the client
  help - Show this help
```

::: info
Commands are **not** terminated with a semicolon. The parser splits on whitespace only, so `SHOW VARIABLES;` is rejected as an unknown subcommand.
:::

---

## See Also

- [Query Syntax Guide](/docs/query-syntax) - Detailed SEARCH/COUNT query syntax
- [Administrative Commands](/docs/admin-commands) - CONFIG, DUMP, REPLICATION, SYNC, OPTIMIZE, DEBUG, CACHE, and runtime variables
- [Snapshot Guide](/docs/snapshot) - Snapshot management and best practices
- [Configuration Guide](/docs/configuration) - Server configuration
- [Replication Setup](/docs/replication) - MySQL replication configuration
