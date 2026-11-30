---
title: MygramDB Snapshot and Dump Recovery
description: Save, verify, restore, and load MygramDB dumps safely, including startup restore, provenance checks, format compatibility, and restore memory limits.
---

# Snapshot and Dump Recovery

## What a dump contains

A dump is a binary copy of MygramDB's indexed data, configuration compatibility metadata, and replication position. It is a recovery artifact, not a MySQL backup. Keep a MySQL backup and its binlogs independently.

<DocDiagram name="persistence-cycle" alt="The in-memory index, document store, and current GTID position are written together to a snapshot file on disk through a temporary file and a rename. Recovery runs DUMP LOAD and then replays the binlog from the saved GTID. There is no write-ahead log." />

`DUMP SAVE` always writes the current dump format. The reader accepts format 1 and format 2. Dumps with compatibility metadata version 1 remain readable; current metadata also records the MySQL source server UUID. A newer, unsupported dump format is rejected.

Older supported dumps remain restorable. The legacy zero `header_size` is recognized, and a dump with no recorded source UUID is treated as source-unknown and accepted. A recorded UUID that differs from the running source is still rejected. Dumps with the incompatible legacy posting-list byte order remain unreadable.

## Save a dump

```mygram
DUMP SAVE
DUMP SAVE /var/lib/mygramdb/dumps/before-maintenance.dmp
```

`DUMP SAVE` has no `--with-stats` option. A command containing that flag is invalid.

`DUMP SAVE` starts a background operation and immediately returns `OK DUMP_STARTED <filepath>`. This acknowledges the start, not a completed backup:

1. Run `DUMP STATUS` until it reports `COMPLETED` or `FAILED`.
2. On `COMPLETED`, check `result_filepath`, then run `DUMP VERIFY` before relying on the file.
3. On `FAILED`, inspect `error` and do not use that file for recovery.

`SYNC`, `DUMP LOAD`, `OPTIMIZE`, and scheduled dumps cannot run at the same time as a save. `DUMP SAVE` checks these conditions in order before it starts and returns the first failure:

| Condition | Response |
| --- | --- |
| A `SYNC` is in flight, including an automatic initial load attempt | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` |
| A `DUMP LOAD` is in progress | `ERROR 6030 Cannot save dump while DUMP LOAD is in progress. Please wait for load to complete.` |
| A configured table has not completed its initial load | `ERROR 6029 Cannot save dump before every table has completed its initial load. Please wait for SYNC to complete.` |
| `OPTIMIZE`, another `DUMP SAVE`, or a scheduled dump holds the operation slot | `ERROR 6030 Cannot save dump while <operation> is in progress` |
| Replication is enabled and no GTID position has been recorded | `ERROR 6029 Cannot save dump without GTID position. Please run SYNC command first to establish initial position.` |

To wait for the initial load from a script without an admin token, run `mygram-cli --wait-ready DUMP SAVE <path>`; it retries while the server is loading or not ready. When `api.admin_token` is set, use `mygram-cli --wait-ready INFO` to wait for readiness, then send `AUTH` and `DUMP SAVE <path>` on one authenticated connection. The default retry budget is 100; `--retry N` sets a different finite budget, and the command exits non-zero if the server is still not ready when that budget is exhausted.

Saving pauses and drains a running replication reader to record a consistent GTID, then resumes that reader. A reader that was already manually stopped remains stopped.

Before writing the file, `DUMP SAVE` applies the restore limits to the live data. It refuses an oversized primary key, filter value, or text field, and data that would exceed `dump.restore_memory_budget_mb`. A dump whose status is `COMPLETED` therefore does not fail later because the restore path is stricter. `DUMP SAVE .` is rejected because `.` resolves to the dump directory itself rather than a file below it.

Search stays available during a save, but replication lag may grow during a large one.

Dump paths containing control bytes are refused, and `DUMP SAVE` and `DUMP LOAD` replies do not echo control characters from a path. The writer uses a temporary file and commits it by rename; on POSIX, it fsyncs the file before the atomic rename. V2 limits each encoded section to 4 GiB, and `DUMP SAVE` refuses data that exceeds that format limit.

```mygram
DUMP SAVE .
```

The command is rejected; choose a filename inside `dump.dir`.

## Verify and inspect before restoring

```mygram
DUMP VERIFY /var/lib/mygramdb/dumps/mygramdb.dmp
DUMP INFO /var/lib/mygramdb/dumps/mygramdb.dmp
```

`DUMP VERIFY` checks file and section integrity without changing live data. `DUMP INFO` exposes the file format, GTID, table count, flags, size, and timestamp. Verify the intended file before a manual load, but remember that integrity alone does not prove it belongs to this MySQL source.

For format 2 dumps, verification streams file and section CRC checks and refuses a header without the required CRC flag. It also refuses a section larger than `dump.restore_max_section_mb`. Restore stages data within `dump.restore_memory_budget_mb` before replacing live tables. Defaults are 2048 MiB per encoded section and 4096 MiB aggregate staging memory. Set both limits for the capacity of the host and the largest trusted dump; a limit rejection protects the process from unbounded allocation.

## Manual restore

```mygram
DUMP VERIFY mygramdb.dmp
DUMP INFO mygramdb.dmp
DUMP LOAD mygramdb.dmp
```

`DUMP LOAD` replaces the live index and document store. The whole file is read and checked before anything is replaced:

<DocDiagram name="dump-load-sequence" alt="DUMP LOAD is refused with 4011 while a SYNC runs and with 6030 while OPTIMIZE, DUMP SAVE, or another DUMP LOAD runs. Otherwise it pauses and drains replication, with table reads returning 6028, then reads and checks the whole file. If a check fails, nothing is replaced, replication is restored, and the reply is an error. If the checks pass, it sets the loaded GTID, clears the query cache, rebuilds search statistics, and marks every table initialized, then restarts replication. A restart failure leaves the restored data installed and served with replication stopped and readiness not_ready; success replies OK LOADED." />

The load rejects a dump whose indexed-table compatibility settings do not match, whose MySQL host, port, or database differs from the configured source, or whose recorded source UUID differs from the running source. A dump without a recorded source UUID is accepted as source-unknown. Replacing a non-empty replication position with a dump that has no GTID is also refused.

## Startup restore

Set `dump.load_on_startup: true` to restore exactly `dump.dir/default_filename` during startup.

```yaml
dump:
  dir: /var/lib/mygramdb/dumps
  default_filename: mygramdb.dmp
  load_on_startup: true
  restore_memory_budget_mb: 4096
  restore_max_section_mb: 2048
```

With replication enabled, `dump.load_on_startup: true` requires `replication.start_from: snapshot`; `latest` and `gtid=...` are rejected during configuration validation because they would ignore the dump's GTID. The startup dump must also contain a GTID.

At startup MygramDB verifies the configured MySQL source and validates the dump's table compatibility, host, port, database, source UUID, and GTID. A startup dump without a recorded UUID is accepted as source-unknown, but a different recorded UUID is rejected. On success, MygramDB restores the dump and marks its tables initialized before the listeners open. With replication enabled, it then catches up to the source position once the TCP port is bound, before the TCP server accepts connections and before the HTTP listener opens. The catch-up waits up to 60 seconds, and a TCP client that connects during it waits instead of being refused.

<DocDiagram name="startup-initial-index" alt="At startup the server checks the source and tables. With dump.load_on_startup it restores dump.dir/default_filename and, if the dump is valid for this source, replays the binlog from the saved GTID for up to 60 seconds; if it cannot catch up, it reports not_ready but serves the restored data. Without a restored dump the listeners open with no data. If auto_initial_snapshot is true or a requested dump was not restored, uninitialized tables load in the background with SYNC, one at a time; until a table is loaded its reads return 6029." />

If the default file is missing, corrupt, incompatible, from another source, or cannot be checked, MygramDB logs the failed startup restore and falls back to the background load shown above. Treat that fallback as a signal to investigate the dump; it places a full-table read load on MySQL. See [SYNC command](/docs/sync-command) for retries and for what happens when automatic loading gives up on a table.

If the binlog reader fails to start after a successful startup restore, MygramDB keeps serving the restored data with replication stopped and readiness false. Without a restored dump, the same reader-start failure is fatal.

If the catch-up fails, MygramDB stops the reader instead of aborting startup. Check the replication error before directing traffic to the instance.

## Retention and storage

```yaml
dump:
  interval_sec: 600
  retain: 3
```

`dump.retain` accepts 1–100 files and defaults to 3. Scheduled dumps use timestamped `auto_*.dmp` filenames, and retention removes older automatic files beyond that count. Scheduled dumps wait until all configured tables have completed their initial load. Manual `DUMP SAVE` files are not removed by this retention. Dumps contain indexed content and connection metadata, so restrict access, store them on protected storage, and test a restore in an isolated environment.

## Troubleshooting

| Symptom | Action |
| --- | --- |
| CRC or truncated-file error | Do not load it. Restore another verified copy and investigate the storage or transfer path. |
| Unsupported format | Use a MygramDB build that supports the dump format, or choose a compatible dump. |
| Source or UUID mismatch | Do not override it. Use a dump from the configured source, or deliberately change configuration and restart before recovery. |
| Restore limit exceeded | Increase the configured limit only after validating the file and provisioning enough memory. |
| Restore succeeds but readiness is false | Read the replication error in `/health/ready` or `INFO`; the data is installed but replication needs repair. |

## See also

- [Operations](/docs/operations)
- [Replication management](/docs/replication-management)
- [SYNC command](/docs/sync-command)
