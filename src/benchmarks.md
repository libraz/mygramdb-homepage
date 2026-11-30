---
title: Benchmarks - MygramDB vs MySQL FULLTEXT
description: Reproducible MygramDB and MySQL FULLTEXT benchmarks on Wikipedia articles.
head:
  - - meta
    - name: keywords
      content: MySQL FULLTEXT benchmark, MySQL search performance, full-text search benchmark, MygramDB performance
---

<script setup>
import benchmark from './data/benchmark'
</script>

# Benchmarks

The tables and charts below are rendered from the benchmark snapshot measured on MygramDB v{{ benchmark.run.mygramdbVersion }}. The run uses the same dataset and query cache setting for every result shown here.

::: info Reproducible
Run the benchmark in a clone of the [repository](https://github.com/libraz/mygram-db) checked out at the `v1.14.0` tag:

```bash
# Requires Docker Compose and Rye.
make bench-up

# Wait for "Seed Data Load Complete" in the MySQL logs.
make bench-logs

# MygramDB logs "server_ready" when it is ready.
docker compose -f docker-compose.bench.yml logs mygramdb

make bench-run
make bench-down
```

`bench-up` pulls the `latest` MygramDB image, so a rerun can differ from the published snapshot's version; set `BENCH_MYGRAMDB_IMAGE=ghcr.io/libraz/mygram-db:1.14.0` on every target to pin it. `bench-down` removes the benchmark containers and volumes. The benchmark Compose configuration disables MygramDB's query cache.

At the `v1.14.0` tag, `bench-run` measures with `verify_text: all` at 1, 2, 4, 8 and 16 connections. The published run limited the levels by calling `support/seed/benchmark.py` directly with `--concurrency-levels 1,2,4,8`. The snapshot file also records each consistency query's count without verification, from a second pass after the MygramDB container was recreated with `MEMORY_VERIFY_TEXT=off` through a Compose override file. The tag's stack also shares a Compose project with the development stack from `.env`, so `bench-up` replaces a development `mysql` container if one exists.

The current `develop` branch, not yet released, adds `BENCH_VERIFY_TEXT`, `BENCH_CONCURRENCY_LEVELS` and `BENCH_JSON_OUTPUT` to the make targets and runs the stack as its own Compose project, `mygramdb-bench`. On that branch, add `-p mygramdb-bench` to a direct `docker compose` command such as the log check above.
:::

<BenchmarkResults />

::: tip `verify_text` modes

- `off` (default): Skips text verification, so n-gram false positives can remain. Normalized text is retained in every mode.
- `all`: Checks candidates against normalized text for substring matches. The tested queries returned the same counts as MySQL FULLTEXT in this run; this does not guarantee equivalent semantics for every query.
:::

See [Why MySQL FULLTEXT is Slow](/why) for architectural details, and [Comparison](/comparison) for product trade-offs.
