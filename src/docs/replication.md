---
title: MygramDB MySQL Replication - GTID Binlog Streaming Setup
description: "Set up MySQL replication for MygramDB: GTID mode, ROW binlog format, replication user privileges, start modes, supported DML/DDL, and troubleshooting."
head:
  - - meta
    - name: keywords
      content: MygramDB replication, MySQL GTID, binlog streaming, ROW binlog format, replication user, snapshot start mode, MySQL replica
---

# MySQL Replication Guide

MygramDB reads GTID-based binlog events from MySQL and applies row changes to its search index.

::: info What is replication?
**Replication** continuously propagates changes from MySQL to another process. To replace MySQL full-text search, MygramDB keeps reading the MySQL binlog and updating its search index.
:::

## Prerequisites

### MySQL Server Requirements

::: info Why ROW-format binlog
**ROW format** records which rows changed and how. MygramDB updates its index from the post-change row data, so STATEMENT format is not sufficient.
:::

The source server must meet these requirements. Run the check on the source; an unmet setting stops startup with the code in the Refusal column (see [Source and table validation](#source-and-table-validation)).

| Setting | Required value | How to check | Refusal | Why |
| --- | --- | --- | --- | --- |
| Database | MySQL 8.4, 9.7, or 26.x; MariaDB 10.11 or later (11.x and 12.x included) | `SELECT VERSION();` | n/a | Supported versions; the test matrix covers MariaDB 10.11, 11.4, 11.8, and 12.3 |
| Binary logging | `log_bin=ON` | `SHOW VARIABLES LIKE 'log_bin';` | `2008` | Without it there is no binlog to stream |
| GTID | MySQL: `gtid_mode=ON`. MariaDB: native GTID, no setting needed | MySQL: `SHOW VARIABLES LIKE 'gtid_mode';` | `2006` (MySQL) | MygramDB tracks its position as a GTID |
| Binary log format | `binlog_format=ROW` | `SHOW VARIABLES LIKE 'binlog_format';` | `2008` | Row events carry the changed data |
| Row image | `binlog_row_image=FULL` | `SHOW VARIABLES LIKE 'binlog_row_image';` | `2008` | `UPDATE` and `DELETE` events must include every column MygramDB uses |
| Row metadata | `binlog_row_metadata=FULL` | `SHOW VARIABLES LIKE 'binlog_row_metadata';` | `2008` | Each `TABLE_MAP` event then includes column names |
| Checksum | `binlog_checksum=CRC32` | `SHOW VARIABLES LIKE 'binlog_checksum';` | `2008` | Every event is integrity-checked before it is applied |
| Event compression | MySQL: `binlog_transaction_compression` OFF. MariaDB: `log_bin_compress` OFF | `SHOW VARIABLES LIKE '%compress%';` | `2008` | MygramDB does not decode compressed binlog events |
| Partial JSON | MySQL: `binlog_row_value_options` without `PARTIAL_JSON` | `SHOW VARIABLES LIKE 'binlog_row_value_options';` | `2008` | Partial JSON updates (`PARTIAL_UPDATE_ROWS_EVENT`) are not decoded |
| Storage engine log | MariaDB: `binlog_storage_engine` unset | `SHOW VARIABLES LIKE 'binlog_storage_engine';` | `2008` | The engine-integrated binary log has no per-event checksum |
| Replica updates | Only when the source is itself a replica: `log_replica_updates=ON` (MySQL) or `log_slave_updates=ON` (MariaDB) | `SHOW VARIABLES LIKE 'log_%_updates';` | `2008` | Otherwise changes replicated into the source never reach its binlog |
| Privileges | A replication user with the grants described below | `SHOW GRANTS FOR 'repl_user'@'%';` | n/a | See [Create Replication User](#create-replication-user) |

### Enable GTID Mode

If `gtid_mode` is not `ON`, enable it:

```sql
-- Enable GTID mode
SET GLOBAL enforce_gtid_consistency = ON;
SET GLOBAL gtid_mode = OFF_PERMISSIVE;
SET GLOBAL gtid_mode = ON_PERMISSIVE;
SET GLOBAL gtid_mode = ON;
```

MariaDB does not use MySQL's `gtid_mode` and `enforce_gtid_consistency` variables. Set a unique `server_id`, enable binary logging, and use `binlog_format=ROW`.

::: warning Persist the setting too
`SET GLOBAL` applies to the running MySQL but can revert after a restart. In production, also put `gtid_mode=ON` and `enforce_gtid_consistency=ON` into `my.cnf` or whatever manages your MySQL configuration.
:::

::: tip On MariaDB
MariaDB is similar to MySQL but expresses GTIDs differently. MygramDB detects the server flavor automatically, so the same `mysql` config section works for both.
:::

### Configure Binary Log

If the checks in the [requirements table](#mysql-server-requirements) show other values, set ROW format:

```sql
-- Set to ROW format (add to my.cnf and restart)
SET GLOBAL binlog_format = ROW;
SET GLOBAL binlog_row_image = FULL;
```

```ini
[mysqld]
binlog_format = ROW
binlog_row_image = FULL
binlog_row_metadata = FULL
```

`binlog_row_metadata` is dynamic, so changing it needs no restart. Use `SET PERSIST` on MySQL and `SET GLOBAL` on MariaDB. Keep it in `[mysqld]` too; on MariaDB this is what keeps the setting after a restart.

::: code-group

```sql [MySQL]
SET PERSIST binlog_row_metadata = FULL;
```

```sql [MariaDB]
SET GLOBAL binlog_row_metadata = FULL;
```

:::

Events already written without full metadata stay that way. If those events are still in the replay window, run `SYNC` for every replicated table after changing the source setting. A monitored table event missing metadata stops replication with `2017` and names the required setting; malformed optional metadata also stops with `2017`.

Keep event-level binlog compression disabled. MygramDB does not decode MySQL
`TRANSACTION_PAYLOAD_EVENT` output from `binlog_transaction_compression` or
MariaDB compressed query/row events from `log_bin_compress`. This is separate
from MariaDB `COMPRESSED` `VARCHAR`/`TEXT` row columns, which MygramDB inflates
and decodes as part of an ordinary row event.

### Source and table validation

With replication enabled, startup checks the source and each configured table before it restores a dump or opens the listeners. The reader repeats the source checks on every reconnect, and a table is checked again after DDL that affects it. A failure stops with the code given in the [requirements table](#mysql-server-requirements) for a server setting, or in the lists below for a table.

When checking a MySQL source for replica status, MygramDB runs `SHOW REPLICA STATUS`; the replication account therefore needs `REPLICATION CLIENT`. MariaDB's check uses `gtid_slave_pos` and does not need that extra query privilege.

To run the same source and table checks against the live source without starting the server, use `--check-source`:

```bash
mygramdb -c config.yaml --check-source
```

The command validates the configuration, connects to the source once, checks the server requirements, then checks each configured table. When everything passes it prints `Source meets the requirements` and exits 0. A server requirement failure is reported alone. Otherwise it writes one diagnostic per failing table to stderr, in configuration order, in the form `[<code description> (<code>)] <message>`. The first diagnostic matches the one startup reports and sets the exit status (see [MygramDB exits during startup](#startup-exit)). With replication disabled it skips the requirement checks and exits 0. See the [Configuration Guide](/docs/configuration) for the other command-line flags.

Each monitored table's `primary_key` must have its own single-column `PRIMARY KEY` or `UNIQUE NOT NULL` constraint.

- A nullable single-column unique key is refused with `2012`.
- If uniqueness comes only from a composite `PRIMARY KEY` or `UNIQUE` key, the column is refused with `2011`. A column that also appears in a composite key is accepted when it has its own qualifying single-column constraint.
- A table that is the child of a foreign key with `ON UPDATE` or `ON DELETE CASCADE`, `SET NULL`, or `SET DEFAULT` is refused with `2012`, because InnoDB does not write row events for those child changes. MySQL 9.0 or later with `innodb_native_foreign_keys=OFF` is exempt because the server writes an event for every child row.

On MariaDB, a column using old-format `TIME(n)`, `DATETIME(n)`, or `TIMESTAMP(n)` with `n > 0` is refused with `2012`, even if the column is not configured, because TABLE_MAP does not carry its width. The same types with `n = 0` are accepted. A configured `year(2)` column is also refused with `2012`. A change to a configured column's type, nullability, collation, generated kind, or generated expression is treated as a schema change.

Name matching follows the source's `lower_case_table_names`. With `0`, database and table names in both row events and DDL must match configured names byte-for-byte. With any other value, both paths match ASCII case-insensitively.

Snapshot loading, `SYNC`, and binlog ingestion enforce the same document limits in bytes: primary keys 1 MiB, 1,000 filters per document, filter names 1 KiB, string filter values 64 KiB, and normalized and original text 16 MiB each. An over-limit row fails the initial load or `SYNC`; during replication the error is reported without advancing the GTID position.

### Session statement time limit {#session-statement-limit}

A statement time limit on the source can cut off the snapshot `SELECT`. Every source connection therefore lifts the limit for its own session only, using the statement below. If the source refuses the statement, the connection stays open and MygramDB logs `session_statement_limit_not_lifted` with the native error number.

| | MySQL | MariaDB |
| --- | --- | --- |
| Statement run on each connection | `SET SESSION max_execution_time = 0` | `SET SESSION max_statement_time = 0` |
| Native error when the limit is still enforced | `3024` | `1969` |

An enforced limit is reported as `2001`, with a hint to exempt the account from the source or proxy limit. Automatic loading gives up on the table after this error. Exempt the account, then run `SYNC <table>`.

### Create Replication User

::: info Why binlog_row_image=FULL is required
To update text columns, primary keys, and filter columns correctly on `UPDATE` and `DELETE`, MygramDB needs enough of the row in the binlog. `MINIMAL` can omit columns it depends on.
:::

Create a user with replication privileges:

```sql
-- Create replication user
CREATE USER 'repl_user'@'%' IDENTIFIED BY 'your_password';

-- Grant replication privileges (for binlog reading and GTID information)
GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'repl_user'@'%';

-- Grant SELECT privilege for snapshot creation (REQUIRED)
-- Note: SELECT privilege on target tables is necessary for snapshot building
GRANT SELECT ON database_name.table_name TO 'repl_user'@'%';

-- Apply changes
FLUSH PRIVILEGES;
```

| Privilege | Needed for |
| --- | --- |
| `REPLICATION SLAVE` | Reading the binlog |
| `REPLICATION CLIENT` | Retrieving GTID information (required) |
| `SELECT` | Reading table data during the initial snapshot and `SYNC` (required) |

`GRANT` statements take effect online, so no restart is needed. When you synchronize several tables, grant `SELECT` on each table individually (least privilege).

### Security Considerations

- `mysql.ssl_enable` defaults to `false`, which disables TLS even if the MySQL server supports it. Set it to `true` to require an encrypted connection. Without TLS, the MySQL connection and replication traffic are unencrypted.
- With `mysql.ssl_verify_server_cert: true`, MygramDB also verifies the CA chain and the server hostname. This setting requires `mysql.ssl_ca`. When verification is off, TLS encrypts the connection but does not verify the server identity.
- Dump files written by `DUMP SAVE` include MySQL source metadata such as host, port, and database; user and password are not recorded. They also contain indexed content, so store them on protected storage with restrictive permissions (for example `chmod 600`).

## Manual Snapshot Synchronization

MygramDB supports **manual snapshot synchronization** to control read load on the MySQL source during startup.

With replication enabled, startup runs in this order:

1. Check the source and the configured tables.
2. Restore a dump, if `dump.load_on_startup` is set and the dump is usable.
3. Open the TCP and HTTP listeners.
4. Load the tables that still have no data. This happens in the background when `auto_initial_snapshot` is `true`, or when a requested startup dump was not restored (unreadable, failed validation, or written for another source). Otherwise the tables wait for a `SYNC` or `DUMP LOAD` that you run.

Reads of a table without initial data return `6029` (HTTP 503) until it is loaded. The server logs `server_listening` when the listeners open and `server_ready` once every configured table has data. Use `/health/ready` or the `readiness` field of `INFO` for the current verdict.

<DocDiagram name="startup-initial-index" alt="At startup MygramDB checks the source and tables, then restores the dump file if dump.load_on_startup is set: it validates the dump against the source and replays the binlog from the saved GTID, waiting up to 60 seconds, and an invalid dump is skipped. It then opens the TCP and HTTP listeners. If auto_initial_snapshot is true or a requested dump was not restored, each uninitialized table is loaded in the background, one at a time, with retries for source errors 2000, 2002 and 2004 and a give-up state that logs startup_load_abandoned. Otherwise reads return 6029 until SYNC or DUMP LOAD loads the table. Once every table has data the server is ready." />

### Configuration

By default, MygramDB does not build a snapshot on startup:

```yaml
replication:
  enable: true
  auto_initial_snapshot: false  # Default: false (safe by default)
  server_id: 12345
  start_from: "snapshot"
```

### Manual SYNC Command

Run `SYNC` to load a table manually. The example assumes `api.admin_token` is configured. If it is empty, `AUTH` is not required, but non-loopback deployments should configure a token.

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
OK SYNC STARTED table=app_db.articles
127.0.0.1:11016> SYNC STATUS
```

Use `SYNC articles` instead in a single-database configuration.

**See [SYNC Command Guide](/docs/sync-command) for detailed usage.**

### Automatic startup snapshot

To build the initial snapshot automatically on startup:

```yaml
replication:
  auto_initial_snapshot: true
  start_from: "snapshot"
```

When automatic startup snapshots are enabled, use `start_from: "snapshot"` for both single-table and multi-table deployments.

The loader runs after the listeners open. It loads each uninitialized table in configuration order, one at a time, as an ordinary `SYNC`. While one runs, an operator `SYNC`, `DUMP SAVE`, `DUMP LOAD`, `OPTIMIZE`, or `REPLICATION START` returns `4011`; retry once the attempt ends.

The loader retries source failures `2000`, `2002`, and `2004`. The first retry comes after 5 seconds, and each further wait doubles up to 300 seconds. Only failures after the snapshot `SELECT` was sent count against the table, and the fifth one ends automatic loading of that table. A permanent failure ends it at once. A table the loader gives up on stays at `6029`, the process keeps running, and the log records `startup_load_abandoned` at error level with the table, error code, and message. Fix the cause, then run `SYNC <table>`.

Initial load and `SYNC` failures keep the classified source error code, with the load stage added to the message. `5009` is reserved for failures inside the loader itself.

Manual sync avoids unexpected MySQL load at startup. You choose when the read happens, for example during off-peak hours, and can monitor progress or cancel it.

### Multi-table and Multi-database Snapshot Consistency

Every table has an effective identity of `<database>.<table>`. If all configured tables are in one database, bare names such as `articles` remain accepted. When the configuration spans two or more databases, use qualified names in `SYNC`, `SEARCH`, and all client APIs.

Each table takes its own consistent snapshot with `START TRANSACTION WITH CONSISTENT SNAPSHOT`, and streaming starts from the position given for `snapshot` in [Replication Start Options](#replication-start-options).

A table counts as initialized once its snapshot, replay, and catch-up are complete. While several tables load, they can briefly represent different source positions. With replication enabled, an active `SYNC` makes reads of every configured table return `6029`, because it uses the shared reader.

## Replication Start Options

Configure `replication.start_from` in your config file. The position each mode starts from depends on the source:

| `start_from` | MySQL | MariaDB |
| --- | --- | --- |
| `snapshot` | The conservative GTID lower bound captured before the initial snapshot transaction opens; a short interval of changes may be replayed idempotently | The exact binlog position of the snapshot, converted to a GTID with `BINLOG_GTID_POS` |
| `latest` | The current position from `SHOW BINARY LOG STATUS` | The current position from `SELECT @@GLOBAL.gtid_binlog_pos` |
| `gtid=<position>` | A GTID set: `UUID[:tag]:txn[-txn]` intervals, comma-separated by source UUID; transaction numbers must be below `2^63−1` | Comma-separated `domain-server-seq` entries under MariaDB's own grammar |

### snapshot (Recommended)

Starts from the position captured with the initial snapshot (see the table above):

```yaml
replication:
  start_from: "snapshot"
```

The diagram below illustrates the MySQL handoff across the transaction boundary: MygramDB captures a conservative GTID position before opening the consistent snapshot transaction, reads tables inside that frozen view while new writes keep accumulating in the binlog, and then streams from that lower bound after the snapshot completes. A commit in the interval between capture and transaction start may be replayed. MariaDB resumes from the snapshot's own binlog position instead.

<DocDiagram name="gtid-snapshot-handoff" alt="A MySQL timeline showing that MygramDB captures a conservative GTID lower bound before opening the consistent snapshot transaction, reads table data inside that frozen view while new writes accumulate in the binlog, and then starts streaming from the lower bound so commits are not missed even if one is replayed." />

**How it works:**
- Uses `START TRANSACTION WITH CONSISTENT SNAPSHOT` for data consistency

**When to use:**
- Initial setup (recommended for most cases)
- When you need a consistent point-in-time view
- When starting from scratch

### latest

Starts from current GTID position (ignores historical data):

```yaml
replication:
  start_from: "latest"
```

**How it works:**
- Only captures changes after MygramDB starts

**When to use:**
- When you only need real-time changes
- When historical data is not important

### `gtid=<position>` {#start-from-gtid}

Starts from a validated GTID set or list; the accepted grammar for each source is in the table above.

::: info What is a tagged GTID?
MySQL 8.4 and later can label a group of transactions with a tag, written `UUID:tag:txn` (for example `3E11FA47-71CA-11E1-9E33-C80AA9429562:batch:1-50`). Tagged and untagged GTIDs from the same source count separately. MygramDB replicates tagged transactions and records them in its replication position like any other GTID.
:::

```yaml
replication:
  start_from: "gtid=3E11FA47-71CA-11E1-9E33-C80AA9429562:100"
```

**When to use:**
- Manual recovery from specific point
- Testing or debugging

A MySQL position written as `UUID:txn` or `UUID:tag:txn` means through `txn`; MygramDB widens it to `UUID:1-txn` or `UUID:tag:1-txn` so reconnects do not request earlier transactions. A value accepted by neither server's GTID grammar, including one holding only separators such as `gtid=,`, is rejected during config validation.

## Supported Operations

### DML Operations

MygramDB automatically handles:

- **INSERT** (WRITE_ROWS events)
  - Adds new documents to index and store
- **UPDATE** (UPDATE_ROWS events)
  - Updates document content and filters
  - Re-indexes text if changed
- **DELETE** (DELETE_ROWS events)
  - Removes document from index and store

<DocDiagram name="live-replication-sequence" alt="MySQL pushes row events into a bounded event queue; a worker dequeues each event, updates the index and document store, and invalidates the affected cache entries." />

### DDL Operations

::: warning Consider a resync after a schema change
If you change a column referenced by `text_source`, `primary_key`, `filters`, or `required_filters`, fix the schema or the configuration and then rebuild with `SYNC`. A restart alone does not resume replication.
:::

MygramDB handles these DDL operations:

| Statement | What MygramDB does | Recovery |
| --- | --- | --- |
| `TRUNCATE TABLE` | Clears the table's documents and all posting lists, and resets the document ID counter | None needed |
| `DROP TABLE` (a configured table anywhere in a multi-table list) | Stops replication before advancing the GTID and leaves the current index and document store in place; the configured table is not cleared automatically | Restore a compatible schema or update the configuration, then run `SYNC` |
| `ALTER TABLE` unrelated to configured columns, such as `ADD COLUMN new_col VARCHAR(100)` | Continues after a warning | None needed |
| `ALTER TABLE` with an incompatible change to a configured primary key, text source, or filter column, such as `MODIFY COLUMN content TEXT` | Stops replication before advancing the GTID | Fix the schema or configuration, then run `SYNC`; a restart alone does not resume replication |
| `CREATE INDEX`, `DROP INDEX` | Revalidates the monitored table, as after `ALTER TABLE`. Dropping the qualifying single-column unique index for a configured `primary_key` makes the schema incompatible and stops replication before the GTID advances | Restore a qualifying `PRIMARY KEY` or `UNIQUE NOT NULL` constraint, then run `SYNC` |
| Rename: `RENAME TABLE`, `ALTER TABLE ... RENAME TO`, `ALTER TABLE ... AS`, or a rename onto a configured table name | Recognized in both directions; the reader matches both the old and new qualified names before advancing the GTID. A rename that changes a configured table identity stops replication | Put the schema in its intended state, update the configuration, then run `SYNC` |
| Partition `DROP`, `TRUNCATE`, `EXCHANGE`, or `CONVERT`; tablespace `DISCARD` or `IMPORT`; `CREATE OR REPLACE TABLE` | Stops replication with `2017` when it removes, replaces, or moves rows of a configured table without row events | Address the change, then run `SYNC` |
| `DROP DATABASE` of a configured database | Stops with `2012`, regardless of identifier case | n/a |

Renames in either direction are recognized:

```sql
ALTER TABLE articles_archive RENAME TO articles;
ALTER TABLE articles RENAME TO articles_archive;
RENAME TABLE articles_archive TO articles;
```

## Supported Column Types

MygramDB can replicate these MySQL column types:

| Category | Types |
| --- | --- |
| Integer | TINYINT, SMALLINT, INT, MEDIUMINT, BIGINT (signed and unsigned) |
| String | VARCHAR, CHAR, TEXT, ENUM, SET |
| Date and time | DATE, TIME, DATETIME, TIMESTAMP (with fractional seconds) |
| Numeric | DECIMAL, DOUBLE |
| Special | BIT |

Configured primary-key, text-source, and filter columns cannot use `BINARY`, `VARBINARY`, or `BLOB`. Character columns used by the configuration must have an `utf8mb4`, `utf8`/`utf8mb3`, or `ascii` collation.

`FLOAT` is decoded from the binlog but is refused for configured primary-key,
text-source, filter, and required-filter columns because the result-set and
row-image paths do not preserve the same value. `JSON`, `GEOMETRY` and its
subtypes, `VECTOR`, `BINARY`, `VARBINARY`, `BLOB`, `ZEROFILL`, and unknown
column types are also refused for configured columns. MariaDB `COMPRESSED`
`VARCHAR`/`TEXT` row columns are inflated before indexing, including the
uncompressed, raw-deflate, and zlib payload forms, and are supported when
their declared text type and collation pass the same checks.

### Required-filter time values

The same required-filter predicate is used by the initial `SELECT` and by
binlog row events. Text values compare as stored bytes, `TIMESTAMP` values
compare as UTC epochs, and `TIME` values use clock seconds. `DATETIME`,
`TIMESTAMP`, and `TIME` filter values may include fractional seconds, and both
paths apply the same precision and timezone rules; `DATE` keeps date-only
semantics. Use a plain date/time literal with the configured
`mysql.datetime_timezone`; trailing `Z` or numeric offsets in a filter value
are rejected.

A required-filter value that cannot be converted to the declared type, such as `value: "abc"` for `type: int`, is rejected with `1004`. The check runs when the configuration loads, under `mygramdb -t`, and under `CONFIG VERIFY`, and it does not connect to the source.

### TABLE_MAP metadata

MygramDB reads each column's `TABLE_MAP` type metadata before it decides whether the table is configured, so row widths can be determined for every streamed table. An unknown or unsizeable type therefore stops the reader with `2017`, even for an unconfigured table. The event stays at the last applied GTID, so reconnecting alone meets it again.

Optional metadata is handled differently. Missing or malformed optional metadata stops a monitored table with `2017`, so the source must have `binlog_row_metadata=FULL` when it writes monitored table events. Optional metadata for an unconfigured table, or for rows covered by its `SYNC` snapshot, is not parsed.

The metadata decoder consumes each type's byte order and payload length, including `DECIMAL`, `CHAR`, `ENUM`, `SET`, `JSON`, and `GEOMETRY`, for every supported MySQL and MariaDB series. Configured-column acceptance still follows the restrictions above.

An unrecognized event type is skipped only when its header sets the ignorable
flag (`LOG_EVENT_IGNORABLE_F`). Without that flag, replication stops with
`2017`.

## Replication Features

### GTID Consistency

- Snapshot and binlog replication are coordinated via a consistent snapshot transaction
- The start position differs between MySQL and MariaDB, and commits in the short pre-transaction interval may be replayed idempotently; see [Replication Start Options](#replication-start-options)

### GTID Position and Recovery {#gtid-position}

- `start_from` sets the starting position as described in [Replication Start Options](#replication-start-options)
- `DUMP SAVE` records its GTID in the dump; `DUMP LOAD` or startup restore sets that GTID as the reader's next position. A manual `DUMP LOAD` leaves a reader that was already stopped in the stopped state.
- An initial `SYNC` captures the same position as `start_from: snapshot`; its normal handoff restarts the shared reader from the drained pre-SYNC GTID, while the `2017` recovery path uses the snapshot marker to pass the undecodable interval

### Automatic Validation

- Checks the server requirements and each configured table on startup, before the listeners open; `mygramdb --check-source` runs the same checks without starting the server
- Reports the error code and the setting at fault if a requirement is not met

### Automatic Reconnection

- Retries connection loss and transient processing errors from the last applied GTID without advancing the position on failure
- Treats MySQL errors `1213` (deadlock) and `1317` (query interrupted), and connection loss during metadata queries, as retryable
- Stops after three consecutive processing failures at the same GTID; transient metadata-query errors do not set `SCHEMA_INCOMPATIBLE`
- Uses the built-in retry schedule; `reconnect_backoff_min_ms` and `reconnect_backoff_max_ms` are reserved and are not applied

### Multi-threaded Processing

- Thread pool architecture for efficient request handling
- Configurable queue size for performance tuning

## Monitoring Replication

### Check Replication Status

Use one authenticated CLI connection:

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION STATUS
```

Response:
```
OK REPLICATION
status: running
current_gtid: 3E11FA47-71CA-11E1-9E33-C80AA9429562:1-100
processed_events: 12345
queue_size: 0
crc_errors: 0
schema_incompatible: false
last_error_code: 0
last_error:
last_applied_unixtime: 1790553600
seconds_since_last_applied: 0
END
```

### Stop Replication

Stop binlog replication (index becomes read-only):

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION STOP
```

### Start Replication

Resume binlog replication:

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION START
```

## Troubleshooting

### "GTID mode is not enabled on MySQL server"

**Solution**: Enable GTID mode as described in [Enable GTID Mode](#enable-gtid-mode), then restart MygramDB.

### "Binary log format is not ROW"

**Solution**: Set the binary log format to ROW, and keep it in `my.cnf`, as described in [Configure Binary Log](#configure-binary-log).

### MygramDB exits during startup {#startup-exit}

The exit status identifies the stage that failed:

| Status | Condition |
| --- | --- |
| `78` | Argument, configuration file, configuration validation, or table initialization failure. Also refusal to run as root, source authentication failure (`2003`), and a diagnosed source requirement failure such as missing grants, an unsupported source setting, or an incompatible table. |
| `1` | Other failures: an unreachable source, a source check that returns `2000`, `2001`, `2002`, or `2004`, log or dump directory setup, daemonization, reader initialization, or listener bind failure. |

Run `mygramdb -c <config> --check-source` to reproduce a source or table failure without starting the server. The shipped systemd units restart a failed service after 5 seconds but do not restart on status `78`; fix the cause, then start the service again.

### Automatic loading stopped with `startup_load_abandoned`

The process is still serving, but the named table has no data and its reads return `6029`. The log entry gives the table, error code, and message. Common causes are an enforced statement time limit (see [Session statement time limit](#session-statement-limit)) or a source that kept failing through five attempts. Fix the cause, then run `SYNC <table>`; `SYNC STATUS` shows the failure message in its `error` field.

### Filter type mismatch (`2012`)

A filter column whose configured `type` does not accept the source column type is reported once per table, listing every mismatched filter column, required filters first. Each clause ends with the accepted type:

```text
Configured filter column 'comic_type_id' expects type 'int' but MySQL reports 'tinyint unsigned' in 'mydb.comics' (use type: tinyint_unsigned); Configured filter column 'flag' expects type 'int' but MySQL reports 'tinyint(1)' in 'mydb.comics' (use one of: tinyint, boolean)
```

A clause that ends `(no filter type accepts this column type)` means the column cannot be used as a filter. The [spec](https://github.com/libraz/mygram-db/blob/main/spec/config-keys.md) lists the source column types each filter type accepts.

### "Replication lag is high"

**Possible causes:**
- High write volume on MySQL
- Insufficient MygramDB resources
- Network latency

**Solutions:**
- Increase `replication.queue_size` in config
- Add more MygramDB replicas or reduce upstream write pressure. `build.parallelism`
  is reserved / not yet enforced by the current snapshot loader.

Use `replication_seconds_since_last_applied` together with MySQL write activity and the reader state. The timestamp advances with the applied GTID, so a large value means no event has been applied recently; it does not by itself prove a lagging reader when the source is idle. `/health/ready` returns `503` when replication is unavailable, while `INFO` exposes the same overall readiness and `data_initialized` state.

### "Lost connection to MySQL server during query"

Connection loss and retryable source-query errors trigger replay from the last applied GTID (see [Automatic Reconnection](#automatic-reconnection)). If processing fails three times at the same GTID, replication stops; inspect the reported error and correct its cause before recovery. The backoff fields below are accepted for forward compatibility but are not enforced today:

```yaml
replication:
  reconnect_backoff_min_ms: 500
  reconnect_backoff_max_ms: 10000
```

### "Schema mismatch after ALTER TABLE"

**Solution**: Rebuild snapshot after schema changes:

1. Stop MygramDB
2. Update config file to match new schema
3. Restart MygramDB
4. Run `SYNC` to rebuild the affected table

### Recovering from an undecodable binlog event

If replication stops with error code `2017`, the stream reached an event this build cannot decode. Typical causes:

- Missing or malformed TABLE_MAP metadata for a monitored table
- A TABLE_MAP column type this build cannot size
- A malformed GTID event, for example a transaction number of 0
- An XA prepare event
- A MySQL `TRANSACTION_PAYLOAD_EVENT` or `PARTIAL_UPDATE_ROWS_EVENT`
- A MariaDB event compressed by `log_bin_compress` (event-level MariaDB compression is unsupported)

Changing the server setting that produced an already-written event does not remove it, so starting again from the old GTID stops at the same place.

This is different from a MariaDB `COMPRESSED` `VARCHAR`/`TEXT` column inside an
ordinary row event. MygramDB inflates that column before indexing; an invalid,
unknown, or corrupt column payload is a row-decoding failure reported as error
`2008` and follows normal reconnect handling. It is not the `2017` recovery
case.

Run `SYNC` for the table that is most important first, wait for it to complete with `replication=STARTED`, then run `SYNC` for every other replicated table. That first SYNC restarts the shared reader from the new snapshot marker and skips the undecodable interval. A table that you do not rebuild keeps its prior state for writes from that skipped interval.

For every other replication failure, SYNC uses the drained position rather than skipping an interval. See [SYNC command](/docs/sync-command#error-2017-undecodable-binlog-event) for the command sequence.

MySQL reports fatal binlog dump failures as error `1236`. Only a message saying that the required GTIDs were purged is treated as an unavailable position and directs recovery to `SYNC`. A replica that is ahead of the source, an oversized packet, or a corrupt/truncated binlog stops with `2008` and the server's message. On MariaDB, `REPLICATION START` refuses a purged position before starting.

## Best Practices

1. **Always use GTID mode** for consistent replication
2. **Use `snapshot` start mode** for initial setup
3. **Monitor replication lag** regularly
4. **Rebuild snapshot** after significant schema changes
5. **Test configuration** before deploying to production
6. **Use `DUMP SAVE` or `SYNC`** to establish a recoverable GTID and data set
7. **Use multiple replicas** for high availability

## Configuration Example

Complete replication configuration:

```yaml
mysql:
  host: "127.0.0.1"
  port: 3306
  user: "repl_user"
  password: "your_password"
  database: "mydb"
  use_gtid: true
  binlog_format: "ROW"
  binlog_row_image: "FULL"

replication:
  enable: true
  server_id: 83917                # Unique value from 1 to 4294967295
  start_from: "snapshot"          # snapshot|latest|gtid=<position>
  queue_size: 10000
  reconnect_backoff_min_ms: 500   # Reserved / not yet enforced
  reconnect_backoff_max_ms: 10000 # Reserved / not yet enforced
```

## See Also

- [SYNC Command Guide](/docs/sync-command) - Manual snapshot synchronization
- [Configuration Guide](/docs/configuration) - Full configuration reference
- [Administrative Commands](/docs/admin-commands#replication-status) - REPLICATION commands
