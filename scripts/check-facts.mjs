// Verifies the numbers this site restates from somewhere else, so a stale one
// fails the build instead of shipping.
//
// Three kinds of drift have happened here and are covered:
//
//   1. The advertised version. `latestVersion` in .vitepress/config.ts drives
//      the nav, the JSON-LD and the release-notes link, and it sat at 1.10.0
//      after 1.10.1 shipped. When the core repo is checked out beside this one
//      the two are compared; when it is not (CI builds the site alone) the
//      comparison is skipped with a note rather than guessed at.
//   2. Stale memory claims. An old `verify_text: off` measurement was copied as
//      current index-only sizing advice. The server now retains normalized text
//      in every mode for query-time highlighting, so those figures and claims
//      cannot be used to size a current deployment.
//   3. Pinned image tags and version samples in examples, which stayed at
//      1.12.0 after the advertised version moved on.
//   4. Benchmark facts written as static text. Frontmatter cannot interpolate
//      the snapshot, so a row count there is compared against it, and every
//      sentence claiming MygramDB matched MySQL FULLTEXT counts requires a
//      zero difference on every consistency query of the active snapshot.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(fileURLToPath(new URL('..', import.meta.url)))
const problems = []
const notes = []

// --- 1. Advertised version vs. the core repo's changelog ---------------------

const config = fs.readFileSync(path.join(root, '.vitepress/config.ts'), 'utf-8')
const siteVersion = config.match(/^const latestVersion = '([^']+)'/m)?.[1]

if (!siteVersion) {
  problems.push('Could not read `latestVersion` from .vitepress/config.ts.')
}

const CORE = path.resolve(root, '../mygram-db')
const CHANGELOG = path.join(CORE, 'CHANGELOG.md')

if (siteVersion && fs.existsSync(CHANGELOG)) {
  // Headings look like `## [1.10.1] - 2026-08-27`; `## [Unreleased]` is skipped.
  const released = [...fs.readFileSync(CHANGELOG, 'utf-8').matchAll(/^## \[(\d+\.\d+\.\d+)\]/gm)].map(
    (m) => m[1]
  )
  const newest = released[0]
  if (!newest) {
    problems.push(`No released version heading found in ${CHANGELOG}.`)
  } else if (newest !== siteVersion) {
    problems.push(
      `.vitepress/config.ts advertises v${siteVersion} but the newest release in the core ` +
        `changelog is v${newest}. Bump latestVersion.`
    )
  }

  // The nav links straight at docs/releases/v<version>.md; a missing file is a 404.
  const notes404 = path.join(CORE, 'docs/releases', `v${siteVersion}.md`)
  if (!fs.existsSync(notes404)) {
    problems.push(
      `The release-notes link points at docs/releases/v${siteVersion}.md, which does not exist ` +
        'in the core repo.'
    )
  }
} else if (siteVersion) {
  notes.push('Core repo not checked out beside this one — version comparison skipped.')
}

// --- 2. No stale index-only memory claims -------------------------------------

const SKIP = new Set(['node_modules', '.vitepress', 'public', 'data'])
const STALE_MEMORY = [
  // "~813MB per million documents", "813 MB", "約813MB"
  /\b\d{3}\s?MB\s+per\s+million/i,
  /100万ドキュメントあたり約\d{3}MB/,
  /resident memory is approximately \d{3} MB/i,
  /常駐メモリは約\d{3} ?MB/,
  /text store is allocated only when `?verify_text/i,
  /verify_text[^\n]*off[^\n]*(?:no text storage|index only)/i,
  /テキストストアは[^\n]*verify_text[^\n]*有効[^\n]*のみ/,
  /verify_text[^\n]*off[^\n]*(?:テキスト保存なし|インデックスのみ)/
]

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue
    const abs = path.join(dir, entry.name)
    if (entry.isDirectory()) walk(abs, out)
    else if (entry.name.endsWith('.md')) out.push(abs)
  }
  return out
}

for (const file of walk(path.join(root, 'src'))) {
  const rel = path.relative(root, file)
  fs.readFileSync(file, 'utf-8')
    .split('\n')
    .forEach((line, i) => {
      for (const pattern of STALE_MEMORY) {
        if (pattern.test(line)) {
          problems.push(
            `${rel}:${i + 1} repeats stale index-only memory advice. Current builds retain ` +
              'normalized text even with verify_text: off.'
          )
          return
        }
      }
    })
}

// --- 3. Image tags and version samples match the advertised version -----------

// Pinned image tags (`mygram-db:1.12.0`, `mygramdb:1.12.0`, `MYGRAMDB_VERSION=1.12.0`)
// and version samples in example output are copied by readers as-is.
const VERSION_PATTERNS = [
  /mygram-?db:(\d+\.\d+\.\d+)/gi,
  /MYGRAMDB_VERSION=(\d+\.\d+\.\d+)/g,
  /^version: MygramDB v(\d+\.\d+\.\d+)$/gm,
  /"version": "(\d+\.\d+\.\d+)"/g,
  /mygramdb_server_info\{version="(\d+\.\d+\.\d+)"\}/g
]

if (siteVersion) {
  for (const file of walk(path.join(root, 'src'))) {
    const rel = path.relative(root, file)
    const lines = fs.readFileSync(file, 'utf-8').split('\n')
    lines.forEach((line, i) => {
      for (const pattern of VERSION_PATTERNS) {
        for (const m of line.matchAll(new RegExp(pattern.source, pattern.flags.replace('m', '')))) {
          if (m[1] !== siteVersion) {
            problems.push(`${rel}:${i + 1} shows version ${m[1]}; the site advertises v${siteVersion}.`)
          }
        }
      }
    })
  }
}

// --- 4. Static benchmark claims match the active snapshot ---------------------

const activeImport = fs
  .readFileSync(path.join(root, 'src/data/benchmark.ts'), 'utf-8')
  .match(/from '\.\/(benchmark-[^']+\.json)'/)?.[1]
const snapshot = activeImport
  ? JSON.parse(fs.readFileSync(path.join(root, 'src/data', activeImport), 'utf-8'))
  : null
if (!snapshot) problems.push('Could not read the active snapshot import from src/data/benchmark.ts.')

// "1.1M articles", "100K rows", "110万件": value in rows and the rounding the notation allows.
const ROW_FIGURES = [
  { pattern: /(\d+(?:\.\d+)?)M (?:articles|rows|documents|docs)\b/g, unit: 1e6, step: 1e5 },
  { pattern: /(\d+(?:\.\d+)?)K (?:articles|rows|documents|docs)\b/g, unit: 1e3, step: 1e3 },
  { pattern: /(\d+(?:\.\d+)?)万(?:件|行)/g, unit: 1e4, step: 1e3 }
]
const EQUAL_COUNT_CLAIMS = [
  /same counts? as MySQL FULLTEXT/i,
  /MySQL FULLTEXT returned the same count/i,
  /MySQL FULLTEXT と同じ件数/,
  /件数は MySQL FULLTEXT と同じ/
]

if (snapshot) {
  const rows = snapshot.run.datasetRows
  const mismatched = snapshot.consistency.filter((c) => c.mygramdbCount !== c.mysqlCount)
  for (const file of walk(path.join(root, 'src'))) {
    const rel = path.relative(root, file)
    const lines = fs.readFileSync(file, 'utf-8').split('\n')
    // Frontmatter is the one place a figure cannot come from the snapshot.
    if (lines[0] === '---') {
      const end = lines.indexOf('---', 1)
      lines.slice(1, end).forEach((line, i) => {
        for (const { pattern, unit, step } of ROW_FIGURES) {
          for (const m of line.matchAll(pattern)) {
            if (Math.abs(Number(m[1]) * unit - rows) >= step / 2 + 1e-6) {
              problems.push(`${rel}:${i + 2} says "${m[0]}", but the active snapshot has ${rows} rows.`)
            }
          }
        }
      })
    }
    if (!mismatched.length) continue
    lines.forEach((line, i) => {
      if (EQUAL_COUNT_CLAIMS.some((p) => p.test(line))) {
        const which = mismatched.map((c) => `"${c.query}" ${c.mygramdbCount} vs ${c.mysqlCount}`).join(', ')
        problems.push(`${rel}:${i + 1} claims counts equal to MySQL FULLTEXT, but the snapshot differs: ${which}.`)
      }
    })
  }
}

// --- report ------------------------------------------------------------------

for (const note of notes) console.log(`note: ${note}`)

if (problems.length) {
  console.error(`\nFact check failed (${problems.length} problem(s)):\n`)
  for (const p of problems) console.error(`  ${p}`)
  console.error('')
  process.exit(1)
}

console.log(
  `Fact check passed: site advertises v${siteVersion}; no stale index-only memory claims; ` +
    'static benchmark claims match the active snapshot.'
)
