// Converts one benchmark run into the snapshot JSON the site renders from.
//
// Inputs, all from the same run:
//   --bench <file>       `support/seed/benchmark.py --json-output` (verify_text: all pass)
//   --info <file>        TCP `INFO` reply captured from MygramDB right after that pass
//   --conditions <file>  JSON with the run conditions no output records (see REQUIRED_CONDITIONS)
//   --verify-off <file>  optional: the same script's JSON from a verify_text: off pass;
//                        adds each consistency query's unverified MygramDB count and
//                        requires conditions.verifyOffMethod, copied to run
//   --out <file>         snapshot to write, e.g. src/data/benchmark-v1.14.0.json
//
// The script refuses a run with a failed query, a missing condition, or a snapshot
// whose keys differ from the active one, so the pages never render a hole.
// Publishing is then a change of the import in src/data/benchmark.ts.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))

const REQUIRED_CONDITIONS = {
  datasetDescription: 'string',
  datasetEnglishRows: 'number',
  datasetJapaneseRows: 'number',
  averageCharacters: 'number',
  verifyText: 'string',
  queryCache: 'string',
  dockerMemoryGiB: 'number',
  containerMemoryGiB: 'number',
  ftsAuxMb: 'number',
  concurrentQuery: 'string'
}

const { values: args } = parseArgs({
  options: {
    bench: { type: 'string' },
    info: { type: 'string' },
    conditions: { type: 'string' },
    'verify-off': { type: 'string' },
    out: { type: 'string' }
  }
})

const problems = []
const fail = (msg) => problems.push(msg)

for (const name of ['bench', 'info', 'conditions', 'out']) {
  if (!args[name]) fail(`--${name} is required.`)
}
if (problems.length) report()

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf-8'))
const bench = readJson(args.bench)
const conditions = readJson(args.conditions)
const off = args['verify-off'] ? readJson(args['verify-off']) : null
const info = parseInfo(fs.readFileSync(args.info, 'utf-8'))

for (const [key, type] of Object.entries(REQUIRED_CONDITIONS)) {
  if (typeof conditions[key] !== type) fail(`conditions.${key} must be a ${type}.`)
}
if (off && typeof conditions.verifyOffMethod !== 'string') {
  fail('conditions.verifyOffMethod must say how the --verify-off pass was produced.')
}
if (conditions.verifyText !== 'all') {
  fail('The published memory figures are for verify_text: all; pass that run as --bench.')
}

// --- helpers ------------------------------------------------------------------

function parseInfo(text) {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^([a-z_]+):\s*(.*)$/)
    if (m) out[m[1]] = m[2].trim()
  }
  return out
}

// FormatBytes output in INFO: "152.34MB", "1.78GB", base 1024.
function bytesFromHuman(value, field) {
  const m = String(value ?? '').match(/^([\d.]+)\s*(B|KB|MB|GB|TB)$/)
  if (!m) {
    fail(`INFO ${field} is missing or not a byte size: ${JSON.stringify(value)}`)
    return NaN
  }
  return Number(m[1]) * 1024 ** ['B', 'KB', 'MB', 'GB', 'TB'].indexOf(m[2])
}

const round = (n, digits) => Number(n.toFixed(digits))
const ms = (n) => round(n, 2)
// Speedups keep one decimal below 100x and become whole numbers from 100x up.
const speedup = (n) => (n >= 100 ? Math.round(n) : round(n, 1))
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

function latency(stats, where) {
  if (!stats || !stats.n || !Number.isFinite(stats.p50)) {
    fail(`${where} has no successful samples${stats?.error ? `: ${stats.error}` : ''}.`)
    return { p50Ms: 0, p95Ms: 0, p99Ms: 0, stdevMs: 0 }
  }
  return { p50Ms: ms(stats.p50), p95Ms: ms(stats.p95), p99Ms: ms(stats.p99), stdevMs: ms(stats.stdev) }
}

function testsWith(prefix) {
  return Object.entries(bench.tests ?? {})
    .filter(([key]) => key.startsWith(prefix))
    .map(([key, t]) => ({ label: key.slice(prefix.length), ...t }))
}

function latencyRows(prefix, countField) {
  return testsWith(prefix).map((t) => {
    if (t.mysql_error) fail(`${prefix}${t.label}: MySQL failed: ${t.mysql_error}`)
    return {
      label: t.label,
      query: t.query,
      [countField]: countField === 'matches' ? t.match_count : t.count,
      mysql: latency(t.mysql, `${prefix}${t.label} MySQL`),
      mygramdb: latency(t.mygramdb, `${prefix}${t.label} MygramDB`),
      speedup: speedup(t.speedup)
    }
  })
}

// --- assemble -------------------------------------------------------------------

const env = bench.environment ?? {}
const host = env.host ?? {}
const mysql = env.mysql ?? {}
// Counter deltas between a sample before the first warmup and one after the last query.
const pool = env.mysql_buffer_pool_run
if (mysql.error) fail(`MySQL settings were not recorded: ${mysql.error}`)
if (!pool) fail('environment.mysql_buffer_pool_run is missing; the run predates per-run buffer-pool deltas.')
else if (pool.error) fail(`The buffer-pool deltas for the run were not recorded: ${pool.error}`)
else if (pool.hit_ratio_pct === undefined) fail('The run recorded no buffer-pool read requests, so it has no hit ratio.')

const search = latencyRows('search_', 'matches')
const cjkSearch = latencyRows('cjk_', 'matches')
const count = latencyRows('count_', 'count')

const offCounts = new Map(
  Object.entries(off?.tests ?? {})
    .filter(([key]) => key.startsWith('consistency_'))
    .map(([, t]) => [t.query, t.mygramdb_count])
)
const consistency = testsWith('consistency_').map((t) => {
  if (t.mysql_count < 0) fail(`consistency_${t.label}: MySQL count failed.`)
  const row = {
    label: t.label,
    query: t.query,
    mysqlCount: t.mysql_count,
    mygramdbCount: t.mygramdb_count,
    diff: t.mygramdb_count - t.mysql_count
  }
  if (off) {
    if (!offCounts.has(t.query)) fail(`--verify-off has no consistency result for "${t.query}".`)
    row.mygramdbUnverifiedCount = offCounts.get(t.query)
  }
  return row
})

const concurrentTests = testsWith('concurrent_').sort((a, b) => Number(a.label) - Number(b.label))
const concurrent = concurrentTests.map(({ label, mysql: my, mygramdb: mg }) => {
  const connections = Number(label)
  for (const [name, r] of [
    ['MySQL', my],
    ['MygramDB', mg]
  ]) {
    if (!r?.total_queries || r.total_errors) {
      fail(`concurrent_${connections} ${name}: ${r?.total_errors ?? '?'} errors, ${r?.total_queries ?? 0} queries.`)
    }
  }
  return {
    connections,
    mysqlQps: round(my.qps, 1),
    mygramdbQps: round(mg.qps, 1),
    mysqlP50Ms: ms(my.p50),
    mysqlP99Ms: ms(my.p99),
    mygramdbP50Ms: ms(mg.p50),
    mygramdbP99Ms: ms(mg.p99)
  }
})

const speedups = [...search, ...cjkSearch, ...count].map((r) => r.speedup).filter((s) => Number.isFinite(s) && s > 0)

const rows = bench.dataset_rows
if (rows !== conditions.datasetEnglishRows + conditions.datasetJapaneseRows) {
  fail(`dataset_rows ${rows} is not datasetEnglishRows + datasetJapaneseRows.`)
}

const version = String(info.version ?? '').match(/^MygramDB v(\d+\.\d+\.\d+)$/)?.[1]
if (!version) fail(`INFO version is not "MygramDB v<x.y.z>": ${JSON.stringify(info.version)}`)

const rssBytes = bytesFromHuman(info.process_rss, 'process_rss')
const durations = concurrentTests.map((t) => t.mygramdb?.duration ?? 0)

const snapshot = {
  run: {
    mygramdbVersion: version,
    mysqlVersion: String(mysql.version ?? ''),
    datasetRows: rows,
    datasetEnglishRows: conditions.datasetEnglishRows,
    datasetJapaneseRows: conditions.datasetJapaneseRows,
    datasetDescription: conditions.datasetDescription,
    averageCharacters: conditions.averageCharacters,
    verifyText: conditions.verifyText,
    queryCache: conditions.queryCache,
    iterations: bench.iterations,
    warmup: bench.warmup,
    concurrencyLevels: concurrent.map((c) => c.connections),
    concurrentQuery: conditions.concurrentQuery,
    concurrentDurationSeconds: durations.length ? Math.round(median(durations)) : undefined,
    host: host.cpu,
    hostCores: host.cpu_count,
    hostMemoryGiB: host.memory_gb,
    docker: host.docker,
    dockerMemoryGiB: conditions.dockerMemoryGiB,
    containerMemoryGiB: conditions.containerMemoryGiB,
    ...(off ? { verifyOffMethod: conditions.verifyOffMethod } : {})
  },
  baseline: {
    innodbBufferPoolGiB: round(Number(mysql.innodb_buffer_pool_size) / 1024 ** 3, 1),
    tableDataMb: Number(mysql.articles_data_mb),
    tableIndexMb: Number(mysql.articles_index_mb),
    ftsAuxMb: conditions.ftsAuxMb,
    ngramTokenSize: Number(mysql.ngram_token_size),
    bufferPoolHitRatioPct: pool?.hit_ratio_pct,
    diskReadsDuringRun: pool?.Innodb_buffer_pool_reads
  },
  search,
  cjkSearch,
  count,
  consistency,
  concurrent,
  memory: {
    indexMb: Math.round(bytesFromHuman(info.used_memory_index, 'used_memory_index') / 1024 ** 2),
    documentsGb: round(bytesFromHuman(info.used_memory_documents, 'used_memory_documents') / 1024 ** 3, 2),
    processRssGb: round(rssBytes / 1024 ** 3, 2),
    perMillionDocumentsGb: round(rssBytes / 1024 ** 3 / (rows / 1e6), 1)
  },
  summary: {
    medianSpeedup: speedup(median(speedups)),
    bestSpeedup: Math.max(...speedups),
    worstSpeedup: Math.min(...speedups)
  }
}

for (const section of ['run', 'baseline', 'memory']) {
  for (const [key, value] of Object.entries(snapshot[section])) {
    if (value === undefined || value === '' || Number.isNaN(value)) fail(`${section}.${key} could not be determined.`)
  }
}

// The pages read the active snapshot's keys; a new one must provide the same.
const activeImport = fs
  .readFileSync(path.join(root, 'src/data/benchmark.ts'), 'utf-8')
  .match(/from '\.\/(benchmark-[^']+\.json)'/)?.[1]
if (activeImport) {
  const active = readJson(path.join(root, 'src/data', activeImport))
  const keys = (o, prefix = '') =>
    Object.entries(o).flatMap(([k, v]) =>
      v && typeof v === 'object' && !Array.isArray(v) ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]
    )
  const have = new Set(keys(snapshot))
  for (const key of keys(active)) {
    if (!have.has(key)) fail(`The active snapshot has ${key}; this run does not provide it.`)
  }
}

report()

fs.writeFileSync(args.out, `${JSON.stringify(snapshot, null, 2)}\n`)
console.log(
  `Wrote ${args.out}: MygramDB v${version}, ${rows.toLocaleString()} rows, ` +
    `concurrency ${snapshot.run.concurrencyLevels.join(',')}.`
)

function report() {
  if (!problems.length) return
  console.error(`\nBenchmark import failed (${problems.length} problem(s)):\n`)
  for (const p of problems) console.error(`  ${p}`)
  console.error('')
  process.exit(1)
}
