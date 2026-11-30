---
title: MygramDB SYNC Command - Manual Snapshot Synchronization
description: "Use SYNC to snapshot MySQL tables into MygramDB on demand: SYNC and SYNC STATUS, status fields, command conflicts, scenarios, and graceful shutdown."
head:
  - - meta
    - name: keywords
      content: MygramDB SYNC command, manual snapshot, SYNC STATUS, auto_initial_snapshot, multi-table sync, snapshot synchronization, MySQL load
---

# SYNC Command Usage

## Overview

::: info What is snapshot synchronization?
**Snapshot synchronization** reads the target MySQL/MariaDB table with `SELECT` and builds the MygramDB search index from its contents at that moment. When it finishes, binlog replication normally resumes from the drained pre-SYNC GTID. The `2017` recovery path instead uses the snapshot marker to pass the undecodable interval. MySQL captures a conservative GTID lower bound before the snapshot opens; MariaDB converts the snapshot's own binlog file and position to a GTID.
:::

The `SYNC` command allows manual control over snapshot synchronization from MySQL to MygramDB. This lets operators choose when the initial table read adds load to the MySQL source.

The production examples use `api.admin_token`. If it is empty, `AUTH` is not required; configure a token for non-loopback deployments.

## Configuration

### Default Behavior (Safe by Default)

MygramDB **does not automatically load tables on startup by default**:

```yaml
replication:
  enable: true
  auto_initial_snapshot: false  # Default: false (safe by default)
  server_id: 12345
  start_from: "snapshot"
```

With `auto_initial_snapshot: false` and no restored startup dump, every configured table stays without data. `SEARCH`, `COUNT`, `GET`, and `FACET` return `ERROR 6029` for those tables (HTTP `503`) until an operator runs `SYNC <table>` or `DUMP LOAD`.

### Automatic Load on Startup

To load tables automatically at startup:

```yaml
replication:
  enable: true
  auto_initial_snapshot: true
  server_id: 12345
  start_from: "snapshot"
```

When `auto_initial_snapshot` is enabled, use `start_from: "snapshot"` for both single-table and multi-table deployments.

The listeners open first. A background loader then runs a `SYNC` for each uninitialized table, one at a time in configuration order, each with its own snapshot. The same loader runs when `dump.load_on_startup: true` is set and no dump was restored. Until a table is loaded, reads of it return `6029`, and readiness reports why the server is not ready (see [Operations Guide](/docs/operations)).

<DocDiagram name="startup-initial-index" alt="At startup the server checks the source and tables. With dump.load_on_startup it restores dump.dir/default_filename and, if the dump is valid for this source, replays the binlog from the saved GTID. Without a restored dump the listeners open with no data. If auto_initial_snapshot is true or a requested dump was not restored, uninitialized tables load in the background with SYNC, one at a time in configuration order; until a table is loaded its reads return 6029. Source failures 2000, 2002, and 2004 are retried after 5 seconds, doubling to 300 seconds, and the fifth failure after the snapshot SELECT gives up and logs startup_load_abandoned." />

A retryable failure waits 5 seconds after the first failure and doubles the delay for each consecutive failure, up to 300 seconds. Each kind of failure affects the per-table budget differently:

| Failure | Counts against the budget | Loader action |
| --- | --- | --- |
| `2000`, `2002`, or `2004` after the snapshot `SELECT` was sent | Yes | Retries after the delay. The fifth such failure ends automatic loading of the table. |
| `2000`, `2002`, or `2004` before the snapshot `SELECT` was sent | No | Retries after the delay. |
| `4011` because replication is already paused | No | Retries after the delay. |
| Permanent failure | — | Ends automatic loading of the table at once. |

When automatic loading of a table ends, the process stays up and logs `startup_load_abandoned` at error level with the table, error code, message, and budget used. The loader then moves on to the next uninitialized table. Correct the cause and run `SYNC <table>` to load the abandoned table.

The server logs `server_listening` once when the listeners are open, and `server_ready` once when every configured table has initial data and the listeners are open.

## Commands

### SYNC - Trigger Snapshot Synchronization

::: warning Check before running
`SYNC` reads the whole target table from MySQL, so large tables put real read load on the server. In production, confirm the time window, the replication user's privileges, `network.allow_cidrs`, and available memory before starting one.
:::

Manually trigger snapshot synchronization for a specific table.

**Syntax:**
```mygram
SYNC <table_name>
```

`<table_name>` can be a bare table name in single-database configurations. In multi-database configurations, use `<database>.<table>`.

**Example:**
```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
OK SYNC STARTED table=app_db.articles
```

Use `SYNC articles` in a single-database configuration.

**Response (Success):**
```mygram
OK SYNC STARTED table=articles
```

**Response (Error):**
```mygram
ERROR 4007 Table not found: products
ERROR 4011 Cannot start SYNC while SYNC (app_db.articles) is in progress
ERROR 4012 Memory critically low. Cannot start SYNC.
```

| Code | Condition |
|------|-----------|
| `4007` | Unknown table, or a bare table name under a multi-database configuration (`Bare table names are not supported; use <database>.<table>: <name>`) |
| `6030` | `OPTIMIZE`, `DUMP SAVE`, or `DUMP LOAD` is in progress (`Cannot start SYNC while <operation> is in progress`) |
| `6027` | Shutdown was already requested (`Cannot start SYNC for '<database>.<table>': server is shutting down`) |
| `4010` | The table is not tracked by the sync manager (`Table '<database>.<table>' not found`) |
| `4011` | Another long operation holds the slot, including any running `SYNC` (`Cannot start SYNC while SYNC (<database>.<table>) is in progress`, naming the table being synced), or the table's previous worker is still being joined (`SYNC for '<database>.<table>' is being restarted; please retry shortly`) |

One `SYNC` runs at a time across all tables. Every case where a `SYNC` is already running returns `4011`, so branch on the code, not the text. The message names whichever operation holds the claim: the running `SYNC` and its table, or another long-running operation such as an automatic snapshot.
| `4012` | Memory critically low |
| `4013` | The worker thread could not be created (`Failed to create sync thread: <detail>`) |

**Behavior:**
- Runs asynchronously in the background
- Returns immediately after starting
- Builds snapshot from MySQL SELECT query
- Captures a conservative pre-snapshot GTID on MySQL, or the snapshot's exact binlog position converted to a GTID on MariaDB
- Drains replication and normally restarts it from the drained pre-SYNC GTID, so commits for other tables are not skipped; the `2017` recovery path uses the snapshot marker to pass the undecodable interval

### SYNC STOP - Cancel Synchronization

```mygram
SYNC STOP [<table_name>]
```

Cancellation is asynchronous. Continue checking `SYNC STATUS` after it reports `CANCELLING` until the operation reaches `CANCELLED` or another terminal state.

The initial load observes the cancellation request while connecting, reading, and building the snapshot, so `SYNC STOP` cancels a running load promptly. A shutdown signal requests the same cancellation. If the loader is waiting for an in-flight MySQL operation, completion remains bounded by the configured `read_timeout_ms`.

`SYNC STOP` also cancels an attempt of the automatic initial load, and the loader then gives up on that table. A stop issued between attempts, when no `SYNC` is active, returns `ERROR 8 No active SYNC operations to stop` (or `ERROR 8 No active SYNC operation for table: <name>` for a named table). Run `SYNC <table>` to load an abandoned table.

### SYNC STATUS - Check Synchronization Progress

::: tip Reading the progress output
`progress` is an approximate count of rows read from MySQL. Once the status is `COMPLETED` and `replication=STARTED` is reported, binlog follow-up after the snapshot has also started.
:::

Check the progress and status of SYNC operations.

**Syntax:**
```mygram
SYNC STATUS
```

**Example:**
```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC STATUS
```

**Response Examples:**

**In Progress:**
```mygram
table=articles status=IN_PROGRESS progress=10000/25000 rows (40.0%) rate=5000 rows/s
```

**Completed:**
```mygram
table=articles status=COMPLETED rows=25000 time=5.2s gtid=uuid:123 replication=STARTED
```

**Failed:**
```mygram
table=articles status=FAILED rows=5000 error="MySQL connection lost"
```

A failed load keeps the classified source error (for example `2000`, `2001`, `2002`, or `2004`) instead of reporting a generic failure, and the `error` text adds the load stage. Code `5009` is reserved for failures inside the loader itself, such as an empty snapshot GTID or a snapshot row without its primary key.

**Idle (No sync performed):**
```mygram
status=IDLE message="No sync operation performed"
```

### Status Fields

| Field | Description | Example |
|-------|-------------|---------|
| `table` | Table name being synced | `articles` |
| `status` | Current status | `JOINING_PREVIOUS`, `STARTING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `CANCELLING`, `CANCELLED`, `IDLE` |
| `progress` | Current/total rows processed | `10000/25000 rows (40.0%)` |
| `rate` | Processing rate | `5000 rows/s` |
| `rows` | Total rows processed | `25000` |
| `time` | Total processing time | `5.2s` |
| `gtid` | MySQL: conservative pre-snapshot GTID; MariaDB: snapshot binlog position converted to a GTID | `uuid:123` |
| `replication` | Replication status | `STARTED`, `DISABLED`, `FAILED` |
| `error` | Error message (if failed) | `MySQL connection lost` |

`JOINING_PREVIOUS`, `STARTING`, and `CANCELLING` are transient states. `JOINING_PREVIOUS` appears while a previous worker for the table is joined, `STARTING` while the new worker begins, and `CANCELLING` after `SYNC STOP` has requested cancellation. Poll `SYNC STATUS` until a terminal state is reported.

### Replication Status Values

- **STARTED**: Binlog replication restarted after the snapshot (success)
- **DISABLED**: Replication is disabled in configuration
- **FAILED**: Snapshot succeeded but replication failed to start (check logs)

The diagram below traces a SYNC through its full lifecycle: the initial memory-health check, the snapshot build during which table reads are rejected, the automatic replication handoff, and the terminal states, alongside the operations it mutually excludes.

<DocDiagram name="sync-lifecycle" alt="A SYNC passes a memory-health check, builds a snapshot from a MySQL SELECT while reads are rejected with 6029 (every table when replication is enabled, only the rebuilt table when it is disabled), then restarts replication with outcomes started, disabled, or failed. It ends in completed, failed, or cancelled, and a failed or cancelled load leaves an uninitialized table without data. OPTIMIZE and DUMP operations are mutually excluded." />

## Command Conflicts

### Operations Blocked During SYNC

An in-flight `SYNC` includes each attempt of the automatic initial load. While one runs, the commands below fail.

| Command | Response | Reason |
|---------|----------|--------|
| `DUMP SAVE` / `DUMP LOAD` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | Long-running maintenance operations are mutually exclusive |
| `OPTIMIZE` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | Long-running maintenance operations are mutually exclusive |
| `REPLICATION START` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | SYNC automatically starts replication when complete |
| Scheduled dump (`dump.interval_sec`) | Blocked | Long-running maintenance operations are mutually exclusive |
| `SYNC` (the same table or any other) | `ERROR 4011 Cannot start SYNC while SYNC (<database>.<table>) is in progress`, naming the table being synced | One `SYNC` runs at a time across all tables |

A manual `SYNC` of a table the automatic loader abandoned also returns `4011` while the loader is loading a later table. It succeeds between the loader's attempts or after the loader finishes.

### Operations That Block Starting SYNC

`SYNC`, `DUMP SAVE`, `DUMP LOAD`, `OPTIMIZE`, and scheduled dumps share one operation slot. A new `SYNC` request is rejected while any of those operations is in progress:

| Operation in progress | Response to a new `SYNC` |
| --- | --- |
| `OPTIMIZE` | `ERROR 6030 Cannot start SYNC while OPTIMIZE is in progress` |
| `DUMP SAVE` or a scheduled dump | `ERROR 6030 Cannot start SYNC while DUMP SAVE is in progress` |
| `DUMP LOAD` | `ERROR 6030 Cannot start SYNC while DUMP LOAD is in progress` |
| Another `SYNC`, or any other operation holding the slot | `ERROR 4011 Cannot start SYNC while <operation> is in progress` |

The `6030` and `4011` rows share a message shape; branch on the code, not the text. Retry after the operation completes.

### Command Behavior During SYNC

| Command | Behavior | Notes |
|---------|----------|-------|
| `SEARCH`, `COUNT`, `GET`, `FACET` | **Rejected** with `6029` | With replication enabled, every configured table is gated; with replication disabled, only the table being rebuilt |
| `INFO` | Allowed | Shows current server state including sync progress |
| `REPLICATION STOP` | Usually rejected | SYNC has stopped the reader internally, so the command normally returns `ERROR 6029 Replication is not running`. A stop issued just before that pause may succeed, but SYNC starts the reader again on completion. |

The read gate applies to TCP/CLI and HTTP table reads (`search`, `count`, `facet`, and document `GET`). HTTP returns `503`. An initialized table answers again between automatic attempts.

Table reads run these checks in order and return the first failure:

1. `ERROR 6028 Server is loading, please try again later` while a `DUMP LOAD` is in progress.
2. `ERROR 4007 Table not found: <name>` for an unknown table, or `ERROR 4007 Bare table names are not supported; use <database>.<table>: <name>` for a bare name under a multi-database configuration. This applies even when the table is also synchronizing.
3. `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later` while a `SYNC` gates the table.
4. `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later` for a configured table that has not been loaded.

## Usage Scenarios

### Scenario 1: New Server Startup

```bash
./mygramdb --config config.yaml
```

With `auto_initial_snapshot: false` and no restored dump, the server opens its listeners and logs `server_listening`, but loads nothing. Every read returns `6029` and `INFO` reports `readiness_reason: Initial data has not been loaded` until `SYNC` or `DUMP LOAD` initializes the tables. The server logs `server_ready` when the last table has data. Use one authenticated CLI connection to start and monitor the sync:

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC articles
OK SYNC STARTED table=articles
127.0.0.1:11016> SYNC STATUS
table=articles status=IN_PROGRESS progress=5000/10000 rows (50.0%) rate=2000 rows/s
127.0.0.1:11016> SYNC STATUS
table=articles status=COMPLETED rows=10000 time=5.0s gtid=uuid:456 replication=STARTED
```

With `auto_initial_snapshot: true`, the same startup needs no operator action. `INFO` reports `Initial load is in progress`, or `Initial load failed and will be retried` while the loader waits to retry. If the loader abandons a table, readiness reports `Initial load failed and needs operator action` and the log carries `startup_load_abandoned`. Fix the cause, then run `SYNC <table>` for that table.

### Scenario 2: Multi-Table Sync

```yaml
# config.yaml
tables:
  - name: "articles"
    # ...
  - name: "products"
    # ...
  - name: "users"
    # ...

replication:
  enable: true
  auto_initial_snapshot: false
```

Synchronize one table, wait for `SYNC STATUS` to report `COMPLETED`, then start the next in the same authenticated CLI connection.

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC articles
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC products
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC users
127.0.0.1:11016> SYNC STATUS
table=users status=COMPLETED rows=5000 time=2.5s gtid=uuid:123 replication=STARTED
```

Use `SYNC app_db.articles` for a multi-database table identity.

### Scenario 3: Scheduled Maintenance

```bash
# Schedule SYNC during off-peak hours (e.g., 2 AM)
# Add to cron:
0 2 * * * printf 'AUTH \%s\nSYNC articles\n' "$MYGRAM_API_ADMIN_TOKEN" | mygram-cli
```

## Graceful Shutdown

When MygramDB receives `SIGTERM` or `SIGINT` during `SYNC`, it requests cancellation and waits for the long-running operation to stop using shared server state.

The server waits up to 30 seconds for active long-running operations to drain. If an operation is still using shared state at that deadline, shutdown reports a timeout and retains its dependencies rather than tearing them down underneath the worker. The 30-second deadline covers only this drain wait; if draining succeeds, later worker joins and cleanup can add time. Set the process manager's stop grace period to allow for the active operation and cleanup, which can take longer than 30 seconds.

`SYNC STATUS` reports `CANCELLING` while cancellation is pending. It reaches `CANCELLED` if the worker completes cancellation before shutdown, or another terminal state if the operation finishes or fails first.

## Best Practices

1. **Use `auto_initial_snapshot: false` in production**
   - Avoids an unexpected full-table read from the MySQL source during startup
   - Allows operators to control when sync occurs

2. **Monitor SYNC progress**
   - Use `SYNC STATUS` to track progress
   - Check server logs for detailed information

3. **Avoid concurrent DUMP LOAD**
   - Wait for SYNC to complete before loading dumps
   - Check `SYNC STATUS` first

4. **Schedule SYNC during off-peak hours**
   - Use cron or other schedulers
   - Reduce read load on the MySQL source

5. **Monitor memory before SYNC**
   - Check available system memory
   - SYNC checks memory health automatically

## Troubleshooting

### SYNC Fails to Start

**Error:** `ERROR 4012 Memory critically low. Cannot start SYNC.`

**Solution:**
- Check available system memory
- Reduce process RSS or provision more memory; `memory.hard_limit_mb` is reserved and does not enforce a process memory limit today
- Reduce batch size in build configuration

### SYNC Fails During Execution

**Error:** `status=FAILED error="MySQL connection lost"`

**Solution:**
- Check MySQL server connectivity
- Verify MySQL credentials
- Check MySQL server logs
- Ensure replication user has sufficient privileges

### Error `2001`: statement time limit

A source that enforces a statement time limit (MySQL `3024`, MariaDB `1969`) aborts the snapshot `SELECT`. MygramDB reports it as `2001` with a hint to exempt the account from the source or proxy limit. Every source connection first tries `SET SESSION max_execution_time = 0` (MySQL) or `SET SESSION max_statement_time = 0` (MariaDB); if the source refuses it, the log records `session_statement_limit_not_lifted`, and a limit set by an account policy or a proxy still applies.

Automatic initial loading abandons the table after this error. Exempt the account from the limit, then run `SYNC <table>`.

### Replication Fails to Start

**Status:** `replication=FAILED`

**Solution:**
- Check server logs for detailed error message
- Verify MySQL GTID is enabled: `SHOW VARIABLES LIKE 'gtid_mode';`
- Verify binlog format is ROW: `SHOW VARIABLES LIKE 'binlog_format';`
- Check replication user privileges: `SHOW GRANTS FOR 'repl_user'@'%';`

### Error `2017`: undecodable binlog event

XA prepare events, MariaDB event-level compressed query/row events, MySQL `TRANSACTION_PAYLOAD_EVENT` events (transaction compression), and `PARTIAL_UPDATE_ROWS_EVENT` events (partial JSON row updates) can remain in the binlog after the server setting that produced them has changed. Repeating a normal restart from the old position replays the same event and stops replication again.

When replication stops with error code `2017`:

1. Run `SYNC` for the most important table first. MygramDB rebuilds that table and restarts the shared stream from its snapshot marker, past the undecodable interval.
2. Wait for `SYNC STATUS` to report `COMPLETED` and `replication=STARTED`.
3. Run `SYNC` for every other replicated table, one at a time, waiting for the same status after each.

The first recovery moves the shared stream forward, so a table you do not rebuild misses any writes made in the skipped interval.

A monitored table's `TABLE_MAP` without full row metadata, with malformed optional metadata, or with an unsizeable column type stops with `2017`. Ensure the source runs `binlog_row_metadata=FULL` before rebuilding; changing that setting does not repair older binlog events.

MariaDB event-level compression from `log_bin_compress` remains unsupported and is one of the `2017` recovery cases. A `COMPRESSED` `VARCHAR`/`TEXT` column in an ordinary MariaDB row event is different: MygramDB inflates it before indexing. An unknown or corrupt compressed-column payload is reported as row decode error `2008` and follows normal reconnect handling. Use the `2017` sequence only for an undecodable event.

When `api.admin_token` is configured, keep the entire recovery sequence in one authenticated CLI connection: authentication is per connection and does not carry across separate `mygram-cli` processes.

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC app_db.products
127.0.0.1:11016> SYNC STATUS
```

For other stop reasons, SYNC restarts from the drained position so unrelated tables do not lose commits.

## See Also

- [Replication Guide](/docs/replication)
- [Configuration Reference](/docs/configuration)
- [Performance Tuning](/docs/performance)
