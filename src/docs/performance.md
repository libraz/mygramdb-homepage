---
title: MygramDB Performance Guide - Benchmarks and Tuning
description: MygramDB performance benchmarks vs MySQL FULLTEXT, optimization tips, memory sizing, and tuning.
head:
  - - meta
    - name: keywords
      content: MygramDB performance, MySQL FULLTEXT benchmark, search latency, COUNT performance, concurrent throughput, OPTIMIZE, memory sizing, roaring bitmap
---

<script setup>
import benchmark from '../data/benchmark'
import { VERIFY_ALL_PER_MILLION_GB } from '../data/memory'
</script>

# Performance Guide

This guide covers MygramDB's benchmark results, tuning options, and production sizing.

## Benchmark Results

The benchmark tables, charts, environment, and measured memory use are rendered from the same result snapshot as the [benchmark page](/benchmarks). The snapshot uses `verify_text: all` with the MygramDB query cache disabled.

<BenchmarkResults />

## Performance Analysis

The published MySQL run had a {{ benchmark.baseline.bufferPoolHitRatioPct }}% InnoDB buffer-pool hit ratio, so its measured latency cannot be explained by a physical disk read on every query. MygramDB keeps its search index in memory and stores document IDs in posting lists. The measured difference depends on the query, data, sorting, memory, and concurrency; use the benchmark conditions above when comparing another deployment.

## Performance Characteristics

### Current Execution Paths

Several implementation choices limit work and lock duration for large queries and busy caches:

- Candidate filtering walks a posting list and the sorted candidate list once, so its work is proportional to the candidates and postings it visits.
- Candidate text is materialized in bounded chunks. The DocumentStore lock is released before BM25 scoring, term-frequency counting, and text post-filters.
- The posting-list and frequency lookup for a term is reused across boolean evaluation, NOT filtering, synonym expansion, and text verification. Expressions without NOT skip the full document-ID scan.
- Filter-column names are stored once per table. Each document keeps its filter values in a compact vector keyed by column ID.
- Cache invalidation has separate reverse indexes for n-gram, filter, and text-sensitive dependencies. LRU maintenance resumes from a bounded slice on each tick instead of sweeping the full cache under one exclusive lock.
- Per-table statistics are aggregated into a bounded snapshot for `INFO`, `/metrics`, and Prometheus, rather than locking every table while formatting each scrape.

## Optimization Tips

### 1. Choose Appropriate ngram_size

```yaml
tables:
  - name: "articles"
    ngram_size: 2          # Default size for non-ideographs
    kanji_ngram_size: 1    # Size for CJK ideographs; tune for your data
```

**Recommendations:**
- **Bigram (2)** is the default for ASCII text and CJK ideographs.
- **Unigram (1)** can be useful for CJK ideographs, depending on query patterns and data.
- **Trigram (3)** changes the indexed vocabulary and candidate selectivity. Its effect on build time, memory, and query latency depends on the workload; measure before changing the defaults.

### 2. Verify N-gram candidates with verify_text

```yaml
memory:
  verify_text: "all"     # Eliminate n-gram false positives
```

With `verify_text: all`, MygramDB checks each eligible candidate for a normalized substring match. This removes N-gram false positives for that matching rule; it does not make every query equivalent to MySQL FULLTEXT. The tested benchmark queries returned the same counts as MySQL FULLTEXT. Normalized text remains stored in every mode, so `off` does not reduce text-storage memory.

### 3. Memory Configuration

```yaml
memory:
  hard_limit_mb: 16384      # Reserved / not yet enforced
  soft_target_mb: 8192      # Reserved / not yet enforced
  roaring_threshold: 0.18   # Density threshold used by OPTIMIZE
```

**Recommendations:**
- Treat `hard_limit_mb` and `soft_target_mb` as reserved compatibility fields; they do not enforce process memory limits today.
- Start with the default `roaring_threshold` (0.18). Test changes with `OPTIMIZE` and your own data; the memory effect depends on posting-list density.

::: warning Enforce memory limits at the OS level
`hard_limit_mb` is not a hard process memory cap today. When running under Docker, systemd, or Kubernetes, set the container or service memory limit as well, and monitor it.
:::

### 4. Use Filters for Selective Queries

```yaml
tables:
  - name: "articles"
    filters:
      - name: "status"
        type: "int"
      - name: "category_id"
        type: "int"
```

Filter early to reduce result set:
```mygram
SEARCH articles tech FILTER status=1 FILTER category_id=5 LIMIT 100
```

### 5. Optimize Query Patterns

`SEARCH table term SORT id LIMIT 100` sorts by an `id` primary key when that is the configured key. `SEARCH table term1 AND term2` intersects candidates from both terms. `COUNT table term` returns a count without a page of IDs, but still runs the search pipeline, including text verification when enabled. A large `LIMIT` returns more IDs and can increase response work. Measure these patterns with your own data rather than assuming a fixed speed ranking.

**Queries without search text.** `SEARCH` and `COUNT` accept a command with no search text. The query covers every indexed row, narrowed by `FILTER` conditions, and the index serves it directly:

```mygram
SEARCH articles FILTER status=1 FILTER deleted_at IS NULL LIMIT 20 OFFSET 40
COUNT articles FILTER status=1 FILTER category_id>=5
```

These queries skip the text search and verification steps, so `COUNT` without search text is not a search-pipeline run. Pages in the default order, or `SORT` on the primary key, are built by sorting only the matches whose document IDs are out of primary-key order, so the cost does not grow with the offset. Filter evaluation runs equality, `IS NULL` and `IS NOT NULL` conditions on the filter index's bitmaps first, then applies range conditions to the surviving candidates. These queries bypass the query cache.

Measured by the in-process benchmark `tests/server/list_query_benchmark_test.cpp` on a Release build with 2,000,000 synthetic rows, run alone on an Apple M5 Max, minimum of 5 runs:

| Query | Time |
| --- | --- |
| `COUNT` without search text or filters | 0.02 ms |
| `SEARCH` pages in primary-key order without search text, three measured filter shapes, any offset | 0.1–0.5 ms |
| An equality condition narrowing to a few thousand rows or fewer, followed by a range condition | about 0.1 ms or less (0.006–0.1 ms at 211 and 3,870 candidates) |
| A range covering about half of a high-cardinality column, with 4096 or more candidates remaining | about 25 ms |

The benchmark drives the search pipeline in process, so these figures exclude network, protocol parsing, and response formatting. They are not comparable with the end-to-end latencies on the [benchmark page](/benchmarks).

### 6. Use OPTIMIZE Command

Run `OPTIMIZE` to rebuild posting-list representations using their current density:

```mygram
OPTIMIZE
```

This can convert dense delta-encoded posting lists to Roaring bitmaps. The memory change depends on the data. Allow about 2.3 times the index size as free memory before running `OPTIMIZE`: the resident index, the rebuilt copy, 10% overhead, and a term snapshot, with a further 10% safety margin. The command rejects a run when this estimate exceeds available memory.

## Production Deployment Recommendations

### 1. Memory Sizing

**Sizing reference:** The [published v{{ benchmark.run.mygramdbVersion }} benchmark](/benchmarks) used ~{{ VERIFY_ALL_PER_MILLION_GB }}GB of resident memory per million documents with `verify_text: all`. Current builds also retain normalized text with `verify_text: off` for highlighting, so that setting is not an index-only memory mode. Measure RSS with your dataset and add headroom.

**Planning examples (`verify_text: all`):**
- 1M documents: plan for at least 4GB RAM; 8GB leaves more room for growth
- 10M documents: plan for at least 32GB RAM; 48GB leaves more room for growth
- 100M documents: evaluate application-managed partitions across instances

These are rough estimates based on the benchmark dataset, not guarantees. Document length, filters, and index structure change memory use. Measure representative data and allow headroom.

### 2. High Availability Setup

Deploy multiple MygramDB instances behind a load balancer:

<DocDiagram name="ha-topology" alt="One MySQL primary replicates its binlog to three independent MygramDB nodes with distinct server_ids; a load balancer gated on /health/ready distributes application search traffic across them." />

### 3. Monitoring

Monitor these metrics with the `INFO` command:

```mygram
INFO
```

| Field | Meaning |
| --- | --- |
| `total_documents` | Number of indexed documents |
| `used_memory_index` | Memory used by the index (human-readable) |
| `total_requests` | Total queries processed |
| `connected_clients` | Current active connections |
| `uptime_seconds` | Server uptime in seconds |
| `readiness` | `ready` or `not_ready`; the same verdict as `GET /health/ready` |
| `data_initialized` | `true` once every configured table has its initial data |
| `readiness_reason` | Present only when `readiness` is `not_ready`; for example `Initial load is in progress` |

### 4. Backup Strategy

Use the `DUMP SAVE` command to write a dump file:

```mygram
DUMP SAVE snapshot.dmp
```

Schedule regular dumps:
```bash
# Daily dump
0 2 * * * dump_date=$(date +\%Y\%m\%d); printf 'AUTH \%s\nDUMP SAVE mygramdb-\%s.dmp\n' "$MYGRAM_API_ADMIN_TOKEN" "$dump_date" | mygram-cli
```

These filenames resolve under `dump.dir`; paths outside it are refused. The cron example keeps `AUTH` and `DUMP SAVE` on one connection. `AUTH` is unnecessary only when `api.admin_token` is empty; configure a token for non-loopback deployments.

## Troubleshooting

### Query is Slower Than Expected

1. **Check if index is optimized:**
   ```mygram
   OPTIMIZE
   ```

2. **Verify memory usage:**
   ```mygram
   INFO
   ```
   Look at `used_memory_index` and process RSS; `hard_limit_mb` is reserved and does not enforce a process memory limit today.

3. **Enable debug mode:**
   ```mygram
   DEBUG ON
   SEARCH table term LIMIT 100
   ```
   Review `query_time`, `index_time`, and `optimization` fields.

### High Memory Usage

1. **Run OPTIMIZE:**
   ```mygram
   OPTIMIZE
   ```
   Can convert dense posting lists to Roaring bitmaps. Check available memory first: `OPTIMIZE` needs about 2.3 times the index size free during rebuilding.

2. **Adjust roaring_threshold:**
   ```yaml
   memory:
     roaring_threshold: 0.15  # Example value; measure its effect on your data
   ```

3. **Consider application-managed sharding:** Partition source data, run separate MygramDB instances for the partitions, and route or combine queries in the application. MygramDB does not shard automatically.

## Comparison with Alternatives

### vs MySQL FULLTEXT

**MygramDB advantages:**

- Cache-off measurements are maintained in the benchmark snapshot above
- Optional normalized-substring verification with `verify_text`; tested benchmark queries returned the same counts as MySQL FULLTEXT, without a general semantic-equivalence guarantee
- Search-index access does not depend on the MySQL buffer pool; MygramDB's own query-cache hits can still change latency
- The published concurrent measurements cover 1, 2, 4, 8 and 16 connections; other workloads may behave differently

**MySQL FULLTEXT advantages:**

- No separate infrastructure
- Works with existing MySQL data and SQL queries

### vs Elasticsearch

**MygramDB advantages:**
- Simpler deployment (single binary)
- Lower operational complexity
- Direct MySQL replication (no ETL)

**Elasticsearch advantages:**
- Distributed search across nodes
- Advanced analytics and aggregations
- A broader distributed search and analytics ecosystem
- Not limited by single-node RAM

## Benchmarking Your Own Data

The benchmark suite is reproducible. To run the same benchmark on your hardware:

```bash
# Run the included benchmark (requires Docker and rye)
make bench-up    # Start MySQL with Wikipedia dataset
make bench-run   # Execute benchmark suite
```

To benchmark with your own data, start the server:

```bash
./mygramdb -c config.yaml
```

With `auto_initial_snapshot` disabled, use the same authenticated CLI connection to start the sync, check its status, enable debugging, and run the test queries:

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC table
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> DEBUG ON
127.0.0.1:11016> SEARCH table common_term LIMIT 100
127.0.0.1:11016> COUNT table common_term
```

Compare the results with MySQL:

```bash
mysql -e "SELECT COUNT(*) FROM table WHERE MATCH(column) AGAINST('common_term')"
mysql -e "SELECT id FROM table WHERE MATCH(column) AGAINST('common_term') ORDER BY id LIMIT 100"
```

## Conclusion

The measured difference depends on the query, data, hardware, and cache configuration. The cache-off snapshot above is the canonical source for its latency, memory, and concurrent-throughput values.

With `verify_text: all`, MygramDB checks candidates using normalized substring matching. The tested benchmark queries returned the same counts as MySQL FULLTEXT; this is not a promise of identical semantics for arbitrary queries. CJK queries with few matches can narrow the latency gap because MySQL may finish quickly.

For read-heavy workloads with millions of documents, evaluate the included benchmark on your own data with `make bench-up && make bench-run`.
