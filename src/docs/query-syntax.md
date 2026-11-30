---
title: MygramDB Query Syntax Reference - Boolean Search Grammar
description: "MygramDB query syntax reference: AND/OR/NOT, parentheses, quoted phrases, FILTER, SORT, LIMIT/OFFSET, BM25 _score, HIGHLIGHT, FUZZY, and errors."
head:
  - - meta
    - name: keywords
      content: MygramDB query syntax, boolean search, AND OR NOT, FILTER, SORT, BM25 scoring, HIGHLIGHT, FUZZY search, n-gram tokenization
---

# Query Syntax Guide

A query is a set of search terms combined with `AND`, `OR`, `NOT`, parentheses, and quoted phrases, followed by optional `FILTER`, `SORT`, `LIMIT`, and `OFFSET` clauses. The search terms can be left out to list or count rows by filter alone. This page is the reference. For task-oriented examples, see the [Query Guide](/docs/queries).

::: info This is not SQL
MygramDB queries are a small search command language, not SQL. A query such as `SEARCH articles mysql FILTER status = 1 LIMIT 10` carries only search terms and search options.
:::

## Basic Syntax

### Command Format

```mygram
SEARCH <table> [<search_text>] [AND ...] [NOT ...] [FILTER ...] [SORT ...] [LIMIT ...] [OFFSET ...]
COUNT <table> [<search_text>] [AND ...] [NOT ...] [FILTER ...]
```

`<search_text>` is the search expression: a term, a quoted phrase, or a boolean expression. It is optional (see [Queries Without Search Text](#queries-without-search-text)). Keywords are case-insensitive; table and column names keep their case. Clauses can appear in any order, and `LIMIT` and `OFFSET` can each appear once.

`COUNT` takes the same search text, `AND`, `NOT`, and `FILTER` as `SEARCH` and no other clause (errors under [Invalid Queries](#invalid-queries)). The command itself is described in the [Protocol Reference](/docs/protocol#count-command).

::: info
`<table>` accepts the database-qualified form `` `database.table` `` (e.g. `app_db.articles`). In a
single-database deployment (only one distinct database is configured), a bare table name such as
`articles` also works. Qualification is required only when the configuration spans two or more
databases; a bare name is then rejected as ambiguous.
:::

### Simple Term Search

```mygram
SEARCH <table> <term>
```

Example:
```mygram
SEARCH threads golang
```

Terms may include punctuation unless it is a query delimiter. For example, `c++`, `e-mail`, and `v1.9.0` are each parsed as one term.

### Response Format

**SEARCH Response:**
```mygram
OK RESULTS <total_count> <id1> <id2> <id3> ...
```

`total_count` is the number of matching documents before `LIMIT` and `OFFSET`; the IDs on the same line are the current page. The server obtains the total and page from one index read, so they describe the same result set.

Example:
```mygram
OK RESULTS 3 101 205 387
```

**COUNT Response:**
```mygram
OK COUNT <number>
```

Example:
```mygram
OK COUNT 42
```

---

## Evaluation Order

A `SEARCH` narrows one candidate set through a fixed sequence of stages. The order of the clauses in the command does not change it.

<DocDiagram name="search-pipeline" alt="Ten pipeline stages: client query, parse, generate n-grams, intersect posting lists, NOT filter, column filters, verify_text post-filter, sort, OFFSET and LIMIT, return DocIDs with optional highlight snippets." />

| Stage | What happens |
|-------|--------------|
| Search terms | Each term's n-grams are looked up in the posting lists. `AND` intersects, `OR` unions, and parentheses group, following the parsed expression. A query without search text starts from every indexed row instead. |
| `NOT` | Documents matching a `NOT` term are removed. |
| `FILTER` | Column conditions narrow the candidates (see [Filter Performance](#filter-performance)). |
| `verify_text` | When `memory.verify_text` is `all`, or `ascii` and every term is ASCII, candidates are checked against stored normalized text to drop n-gram false positives. |
| `SORT` | Candidates are ordered by primary key (the default), a filter column, or `_score`. |
| `OFFSET` / `LIMIT` | The page is cut from the sorted result. `total_count` is the count before this stage. |
| `HIGHLIGHT` | Snippets are built only for the documents on the returned page. |

For example:

```mygram
SEARCH threads (golang OR python) AND tutorial
  FILTER status = published
  SORT created_at DESC
  LIMIT 10
  OFFSET 20
```

This query finds documents with "tutorial" AND ("golang" OR "python"), keeps the published ones, sorts them by creation date (newest first), and returns results 21-30 (page 3 at 10 results per page).

The DEBUG field reported for each stage is shown under [Performance Tips](#performance-tips).

---

## Queries Without Search Text

To list pages or count rows by column value alone, leave the search text out. The query then reads straight from the index:

```mygram
SEARCH articles FILTER status = 1 LIMIT 20
COUNT articles FILTER status = 1
```

The search text is omitted when the table name ends the line or a clause keyword follows it directly. The query covers every indexed row, narrowed by the `FILTER` conditions, with rows matching any `NOT` term removed.

- `AND` terms act as the search terms: `SEARCH articles AND golang` searches for `golang`.
- A leading `NOT` opens a boolean expression, so `SEARCH articles NOT old` has the search text `NOT old`. `SEARCH articles FILTER status = 1 NOT old` has none. Both return the same rows.
- An empty quoted token is not an omitted expression: `SEARCH articles ""` returns `ERROR 3000 SEARCH requires non-empty search text`.
- `*` is an ordinary search term, not a wildcard.
- Trailing whitespace after the table name is not search text. A quoted token made of whitespace is.
- The query cache is neither read nor filled, so the answer always comes from the current index. In DEBUG output the cache line reads `cache: disabled`.
- `HIGHLIGHT`, `FUZZY`, and `SORT _score` need search text. They are refused in that order with `ERROR 3000 HIGHLIGHT requires search text`, `ERROR 3000 FUZZY requires search text`, and `ERROR 3007 SORT _score requires search text`.
- `FACET` and the HTTP routes follow the same rule; see the [Query Guide](/docs/queries#facet-aggregation).

---

## Boolean Operators

### AND Search

Search for documents containing **all** specified terms.

::: tip How this differs from a bare space
A bare space is not an AND. Without an operator, `golang tutorial` is searched as one contiguous string, as if it were quoted. Write `golang AND tutorial` to require both terms anywhere in the document.
:::

```mygram
SEARCH <table> term1 AND term2 AND term3
```

Example:
```mygram
SEARCH threads golang AND tutorial
```

### OR Search

Search for documents containing **any** of the specified terms.

```mygram
SEARCH <table> term1 OR term2 OR term3
```

Example:
```mygram
SEARCH threads golang OR python OR rust
```

### NOT Search

Exclude documents containing specific terms.

::: warning Using NOT well
`NOT` removes documents from the result set. A query that starts with `NOT` produces a very wide candidate set, so on large indexes pair it with positive terms.
:::

```mygram
SEARCH <table> term1 NOT term2
```

Example:
```mygram
SEARCH threads tutorial NOT beginner
```

`AND NOT` is accepted as an equivalent exclusion form. It is useful for expression converters that emit every additional condition after `AND`:

```mygram
SEARCH threads tutorial AND NOT beginner
```

---

## Complex Boolean Queries

### Parentheses for Precedence

Use parentheses to group expressions and control operator precedence:

```mygram
SEARCH <table> (term1 OR term2) AND term3
```

Example:
```mygram
SEARCH threads (golang OR python) AND tutorial
```

This finds documents containing "tutorial" AND either "golang" OR "python".

### Nested Expressions

You can nest multiple levels of parentheses:

```mygram
SEARCH <table> ((term1 OR term2) AND term3) OR term4
```

Example:
```mygram
SEARCH threads ((golang OR python) AND web) OR rust
```

This finds:
- Documents with "web" AND ("golang" OR "python")
- **OR** documents with "rust"

### Complex Query Examples

#### Find Go or Python tutorials, excluding beginner content

```mygram
SEARCH threads (golang OR python) AND tutorial NOT beginner
```

#### Find database content about MySQL or MariaDB, excluding benchmarks

```mygram
SEARCH posts database AND (mysql OR mariadb) NOT benchmark
```

#### Find machine learning content in Python or R, excluding tutorials

```mygram
SEARCH articles "machine learning" AND (python OR R) NOT tutorial
```

---

## Operator Precedence

When no parentheses are used, operators bind in this order:

| Precedence | Operator | Meaning |
|------------|----------|---------|
| 1 (tightest) | `NOT` | Exclude documents containing the term |
| 2 | `AND` | Require both sides |
| 3 (loosest) | `OR` | Accept either side |

### Precedence Examples

| Query | Parsed as |
|-------|-----------|
| `a OR b AND c` | `a OR (b AND c)` |
| `NOT a AND b` | `(NOT a) AND b` |
| `a AND b OR c AND d` | `(a AND b) OR (c AND d)` |

::: tip Pin the intent with parentheses
Parentheses are optional where the precedence already gives the result you want, but they keep complex conditions from being misread.
:::

### Grammar (BNF)

Queries are parsed into an abstract syntax tree (AST) with this grammar, which encodes the precedence above:

```text
query     → or_expr
or_expr   → and_expr (OR and_expr)*
and_expr  → not_expr (AND not_expr)*
not_expr  → NOT not_expr | primary
primary   → TERM | '(' or_expr ')'
```

---

## Quoted Phrases

Use double quotes `"` or single quotes `'` for exact phrase matching:

```mygram
SEARCH <table> "exact phrase"
SEARCH <table> 'machine learning'
```

### Escape Sequences

A backslash is an escape only inside a quoted string. Outside quotes it is an ordinary character, so Windows-style paths survive intact. Quoted strings support these escape sequences:

| Sequence | Meaning |
|----------|---------|
| `\n` | Newline |
| `\t` | Tab |
| `\r` | Carriage return |
| `\\` | Backslash |
| `\"` | Double quote |
| `\'` | Single quote |
| `\xHH` | The byte `0xHH` (two hex digits) |
| `\<other>` | The character itself; the backslash is dropped |

`\x` without two valid hex digits after it produces a literal `x`. A backslash as the last character of the command returns `ERROR 3000 Unterminated escape sequence at end of input`.

Example:
```mygram
SEARCH articles "hello \"world\""
```

### Mixing Quotes with Operators

Quoted phrases can be combined with boolean operators:

```mygram
SEARCH threads "web framework" AND (golang OR python)
SEARCH posts "machine learning" NOT "deep learning"
SEARCH articles required AND 'not'
```

Quoted clause keywords are literal terms. The last query requires the word `not`; quoting prevents it from becoming a `NOT` clause.

---

## N-gram Tokenization

Search terms are matched through the same n-gram tokenization used for indexing:

- **Default n-gram size**: 2 (bigrams), configurable per table
- **CJK ideographs**: separate n-gram size for kanji/hanzi (configurable); kana and other scripts use `ngram_size`
- **Unicode normalization**: NFKC normalization, width conversion, optional lowercasing

Terms shorter than the configured n-gram size use stored normalized text for substring matching, including terms under `NOT`. Standard server initialization retains this text independently of `memory.verify_text`. If a store has no normalized text for fallback, the query returns `ERROR 4000` instead of ignoring a short `NOT` term or returning an incomplete result.

---

## Filter Conditions

Filter results by column values using the `FILTER` clause.

### Syntax

```mygram
SEARCH <table> [<query>] FILTER <column> <operator> <value> [FILTER <col> <op> <val> ...]
SEARCH <table> [<query>] FILTER <column> IS [NOT] NULL
```

`FILTER` can be repeated. A document must match every filter (AND). A query can have at most 64 filter conditions.

### Supported Operators

| Operator | Alias | Meaning | Example | Types |
|----------|-------|---------|---------|-------|
| `=` | `==`, `EQ` | Equal | `status = 1` | All |
| `!=` / `<>` | `NE` | Not equal | `priority != 0` | All |
| `>` | `GT` | Greater than | `views > 1000` | All |
| `>=` | `≥`, `GTE` | Greater than or equal | `created_at >= 1704067200` | All |
| `<` | `LT` | Less than | `price < 500` | All |
| `<=` | `≤`, `LTE` | Less than or equal | `stock <= 10` | All |
| `IS NULL` | — | The row has no stored value for the column | `deleted_at IS NULL` | All |
| `IS NOT NULL` | — | The row has a stored value for the column | `published_at IS NOT NULL` | All |

Strings compare byte by byte with no collation or case folding, so the ordering operators order strings by unsigned byte value. Booleans order `false` before `true`. The value formats each type accepts are under [Filter Column Types](#filter-column-types).

The word aliases are case-insensitive. `==`, `≥`, and `≤` need separate tokens (`FILTER price ≥ 100`); the compact `price≥100` form is not recognized. The compact forms `status=1`, `views>=1000`, and `status!=0` are accepted.

`IS`, `NOT`, and `NULL` are separate unquoted tokens, matched case-insensitively, and take no value. Malformed forms return these errors:

| Query | Response |
|-------|----------|
| `FILTER c IS` at the end of the line | `ERROR 3006 FILTER requires column, operator, and value` |
| `FILTER c IS FOO`, `IS NOT` at the end of the line, `IS "NULL"` | `ERROR 3006 Invalid filter operator: IS` |
| `FILTER c ISNULL` | `ERROR 3006 Invalid filter operator: ISNULL` |

`c = NULL` is not a presence test: it compares the column with the string `NULL`.

A row is `IS NULL` when MySQL stored NULL or when the value could not be converted to the column's configured type at ingest, because such a value is not stored. `required_filters` and MySQL itself judge an unconvertible value as not NULL, so a row admitted by `required_filters ... IS NOT NULL` can still match `FILTER col IS NULL`. See the [filter semantics spec](https://github.com/libraz/mygram-db/blob/main/spec/filter-semantics.md) for the per-type rules.

### Examples

**Single filter:**
```mygram
SEARCH articles tech FILTER status = 1
```

**Multiple filters:**
```mygram
SEARCH articles tech FILTER status = 1 FILTER category = ai
```

**Comparison operators:**
```mygram
SEARCH articles tech FILTER views > 1000
SEARCH articles tech FILTER created_at >= 1704067200
SEARCH articles tech FILTER priority != 0
SEARCH articles tech FILTER status <> archived
```

**Presence checks:**
```mygram
SEARCH articles tech FILTER deleted_at IS NULL
SEARCH articles FILTER published_at IS NOT NULL LIMIT 20
```

**With boolean queries:**
```mygram
SEARCH threads (golang OR python) AND tutorial FILTER status = published
```

### Filter Column Types

`FILTER` accepts these value types:

- **Integer**: `status=1`, `priority=5`
- **String**: `category=tech`, `author=john`
- **Date/Time**: query-time `date`, `datetime`, and `timestamp` values are integer Unix epoch seconds; for example, `created_at >= 1704067200` selects values from 2024-01-01 00:00:00 UTC onward. A `time` value is a signed duration in seconds, so `-90000` means minus 25 hours.

::: warning FILTER requires configuration
`FILTER` works on columns registered under `filters` or `required_filters` in `config.yaml`. A column that is not registered is not rejected: it has no stored value in any row, so `=`, the ordering operators, and `IS NOT NULL` match nothing, while `!=` and `IS NULL` match every row. A misspelled column name therefore shows up as an empty or unfiltered result, not as an error.
:::

`required_filters` decides whether a row is indexed at all, and it has its own configuration syntax. Its ISO 8601 and clock-time values do not apply to query-time `FILTER` values. The same column may be listed in both settings: `required_filters` controls index admission, while `FILTER` narrows the indexed rows for each request.

### Filter Performance

- **Bitmap indexes**: Very fast for low-cardinality columns (e.g., status, category)
- **Filtering order**: `=`, `!=`, `IS NULL`, and `IS NOT NULL` run first, on the filter-index bitmaps. The ordering operators (`>`, `>=`, `<`, `<=`) then run on the surviving candidates: per document when fewer than 4096 remain, on bitmaps otherwise. If a bitmap cannot be allocated, every condition runs per document and the rows returned are the same.

---

## Sorting (SORT clause)

Sort search results using the `SORT` clause.

### Syntax

```mygram
SEARCH <table> <query> SORT [BY] <column> [ASC|DESC]
```

::: info Not SQL's ORDER BY
MygramDB has no `ORDER BY` syntax. Use `SORT` to order search results.
:::

| Form | Orders by |
|------|-----------|
| No `SORT` clause | Primary key, descending |
| `SORT ASC` / `SORT DESC` | Primary key, in the given direction |
| `SORT <column> [<direction>]` | The primary key or a configured filter column; the direction is `ASC` or `DESC` and defaults to `DESC` |
| `SORT BY <column> [<direction>]` | Same as above; `BY` is optional |
| `SORT _score [<direction>]` | BM25 relevance (see [BM25 Relevance Scoring](#bm25-relevance-scoring-sort-score)) |

`SORT BY created_at DESC` and `SORT created_at DESC` are equivalent. Only one sort column is accepted.

Numeric filter columns keep their declared type when sorted. A `bigint_unsigned` column orders values above 2^63 by their unsigned numeric value.

### Default Behavior

If `SORT` is not specified, results are sorted by **primary key in descending order** (newest first).

```mygram
SEARCH threads golang
-- Equivalent to: SEARCH threads golang SORT id DESC
```

The default order and `SORT <primary key>` (or `SORT ASC` / `SORT DESC`) sort only the matches whose primary keys are out of document-ID order, and merge them with the rest. The page is the same one a full sort returns. If a primary key disappears mid-request (a concurrent delete), the request falls back to a full sort.

### Sorting by Primary Key

**Full syntax:**
```mygram
SEARCH threads golang SORT id ASC
SEARCH threads golang SORT id DESC
SEARCH threads golang SORT BY id DESC
```

**Shorthand syntax (recommended):**
```mygram
SEARCH threads golang SORT ASC   -- Primary key ascending
SEARCH threads golang SORT DESC  -- Primary key descending
```

### Sorting by Filter Column

Sort by any indexed filter column:

```mygram
SEARCH threads golang SORT created_at DESC LIMIT 10
SEARCH threads golang SORT BY created_at DESC LIMIT 10
SEARCH posts database SORT _score ASC LIMIT 20
```

### Combining with Boolean Queries

```mygram
SEARCH threads (golang OR python) AND tutorial SORT created_at DESC LIMIT 10
SEARCH posts ((mysql OR mariadb) AND database) NOT benchmark SORT _score ASC
```

### Performance Considerations

**Sorting Algorithm** (for sort columns other than the primary key):
- **With a small LIMIT**: Uses `partial_sort` when `LIMIT + OFFSET` is less than half of the result set, for O(N × log(K)) work where K = LIMIT + OFFSET.
- **Otherwise**: Uses a full sort, O(N × log(N)). If `LIMIT` is omitted, the server uses `api.default_limit`; the effective limit and offset still determine which algorithm runs.
- **Memory**: Sorting can allocate temporary sort-key storage for eligible result sets, so do not assume it is in-place.

**For large result sets (e.g., 1M documents with 800K matches):**
- Keep `LIMIT + OFFSET` well below the result count to use the partial-sort path.
- Measure the chosen sort column on production-like data. Primary-key order is the cheap path: it does not sort the whole result set.
- In an in-process benchmark (Release build, 2,000,000 synthetic rows, Apple M5 Max, excluding network, protocol parsing, and response formatting), primary-key-order pages without search text took 0.1–0.5 ms at any offset for the three measured filter shapes, and `COUNT` without search text or filters took 0.02 ms.
- Results are sorted **before** OFFSET and LIMIT are applied, so pagination is correct. For example, 800K matches with `LIMIT 100` use the partial-sort path.

### Column Validation

| Sort column | Result |
|-------------|--------|
| Primary key | Always valid |
| Configured filter column | Valid |
| Column that is neither | `ERROR 3007 Sort column '<col>' not found...` when the query matches at least one row |
| Name with characters outside `[A-Za-z0-9_.$-]` | `ERROR 3007 Invalid sort column` |
| No argument after `SORT` | `ERROR 3007 SORT requires a column name or ASC/DESC` |

A query that matches nothing returns `OK RESULTS 0` before the column is checked, so a misspelled column can go unnoticed on an empty result.

---

## Pagination (LIMIT/OFFSET)

`LIMIT` sets the maximum number of IDs returned, and `OFFSET` skips that many results first.

```mygram
SEARCH <table> <query> LIMIT <n> [OFFSET <n>]
SEARCH <table> <query> LIMIT <offset>,<count>
```

### Bounds

| Setting | Default | Range |
|---------|---------|-------|
| `LIMIT` | `api.default_limit` | 1–1000 |
| `OFFSET` | 0 | 0 up to the 32-bit unsigned maximum |
| `api.default_limit` in `config.yaml` | 100 | 5–1000 |

An explicit `LIMIT` accepts any value from 1 up to 1000, even below the 5 that `api.default_limit` requires. MySQL-style `LIMIT <offset>,<count>` is also accepted; combining it with a separate `OFFSET` clause is an error. `LIMIT` and `OFFSET` can each appear once.

### Pagination Examples

| Page | Query | Results |
|------|-------|---------|
| 1 | `SEARCH articles tech LIMIT 10 OFFSET 0` | 1-10 |
| 2 | `SEARCH articles tech LIMIT 10 OFFSET 10` | 11-20 |
| 3 | `SEARCH articles tech LIMIT 10 OFFSET 20` | 21-30 |

### LIMIT and OFFSET Errors

| Request | Error |
|---------|-------|
| `LIMIT` with no argument | `ERROR 3008 LIMIT requires a number or offset,count` |
| `LIMIT 0`, or a negative bare limit | `ERROR 3008 LIMIT must be positive` |
| Non-numeric limit | `ERROR 3008 Invalid LIMIT value: <token>` |
| Unparseable `LIMIT <offset>,<count>` | `ERROR 3008 Invalid LIMIT offset,count format: <token>` |
| `LIMIT` given twice | `ERROR 3008 LIMIT specified more than once` |
| Value above 1000 | `ERROR 3000 LIMIT exceeds maximum of 1000` |
| `OFFSET` with no argument | `ERROR 3009 OFFSET requires a number` |
| Negative offset | `ERROR 3009 OFFSET must be non-negative` |
| Non-numeric offset | `ERROR 3009 Invalid OFFSET value: <token>` |
| `OFFSET` given twice, or after `LIMIT <offset>,<count>` | `ERROR 3009 OFFSET specified more than once` |
| `LIMIT <offset>,<count>` after `OFFSET` | `ERROR 3009 OFFSET specified more than once (LIMIT offset,count + OFFSET)` |

### Maximum Query Length

MygramDB rejects queries whose combined length exceeds the configured limit. The length is the sum of the search text, the `AND` terms, the `NOT` terms, the filter columns and values, the sort column, and the highlight tags. Omitted search text contributes 0, and an `IS NULL` or `IS NOT NULL` condition contributes only its column name.

- **Default:** 128 characters
- **Config:** `api.max_query_length` (`0` disables the guard)
- **Error:** `ERROR 3005 Query expression length (<n>) exceeds maximum allowed length of <max> characters. Increase api.max_query_length to permit longer queries.`

Keep boolean expressions compact or raise the limit in `config.yaml` if applications require longer filters.

### Pagination Performance

- **OFFSET cost**: for a sort on a column other than the primary key, the skipped rows are still sorted, so cost grows with `LIMIT + OFFSET`. In primary-key order (the default) the page is taken from the ordered matches, so a large offset costs little.
- **Best practice**: Use LIMIT with SORT for consistent pagination
- **Deep pagination**: Large OFFSET values (e.g., 10000+) can be slow

---

## BM25 Relevance Scoring (SORT _score)

Sort results by relevance using the BM25 ranking function.

::: info What is BM25?
**BM25** is a standard ranking function that scores relevance from how often a term appears, how rare the term is, and how long the document is. Use it when you want the most relevant documents on top rather than plain ID order.
:::

### Syntax

```mygram
SEARCH <table> <query> SORT _score [ASC|DESC]
```

### How It Works

BM25 computes a relevance score for each document at query time, based on:
- **TF (Term Frequency)**: How often the search term appears in the document
- **IDF (Inverse Document Frequency)**: How rare the term is across all documents
- **Document length normalization**: Shorter documents with matching terms score higher

**Parameters** (configurable in the `bm25` section of `config.yaml`):
- `bm25.k1` — Term frequency saturation (default `1.2`)
- `bm25.b` — Document length normalization (default `0.75`; 0 = none, 1 = full)

### Examples

```mygram
SEARCH articles "machine learning" SORT _score DESC LIMIT 10
SEARCH articles golang AND tutorial SORT _score LIMIT 20
```

### Requirements

`SORT _score` requires search text; without it the query returns `ERROR 3007 SORT _score requires search text`. That check runs before the BM25 check below. It also requires `bm25.enable: true`. The server retains normalized text for scoring independently of `memory.verify_text`, which controls n-gram post-filtering.

| Setting | Why | Error when missing |
|---------|-----|--------------------|
| `bm25.enable: true` | Turns on relevance scoring | `SORT _score requires BM25 to be enabled in configuration` |

```yaml
bm25:
  enable: true
  k1: 1.2
  b: 0.75

memory:
  verify_text: "off"  # post-filtering policy; text is still retained for scoring
```

### Combining with Filters

```mygram
SEARCH articles "database" SORT _score DESC FILTER category = tech LIMIT 10
```

---

## Highlighting (HIGHLIGHT)

Return text snippets with search terms highlighted using configurable tags.

::: tip Normalized text is retained
The server retains normalized text for the query-level `HIGHLIGHT` feature even when `memory.verify_text` is `"off"`. `verify_text` controls n-gram post-filtering; it does not disable snippet generation.
:::

### Syntax

```mygram
SEARCH <table> <query> HIGHLIGHT [TAG <open> <close>] [SNIPPET_LEN <n>] [MAX_FRAGMENTS <n>]
```

`HIGHLIGHT` requires search text. A query without it returns `ERROR 3000 HIGHLIGHT requires search text`.

### Options

| Option | Default | Range | Description |
|--------|---------|-------|-------------|
| TAG | `<em>` / `</em>` | — | Open and close tags wrapping matched terms |
| SNIPPET_LEN | 100 | 1–10,000 | Max code points per snippet fragment |
| MAX_FRAGMENTS | 3 | 1–100 | Max fragments joined by ellipsis (...) |

### Examples

Default highlighting:
```mygram
SEARCH articles "machine learning" HIGHLIGHT LIMIT 10
```

Custom tags:
```mygram
SEARCH articles "golang" HIGHLIGHT TAG <strong> </strong> LIMIT 10
```

Longer snippets with more fragments:
```mygram
SEARCH articles "database" HIGHLIGHT SNIPPET_LEN 200 MAX_FRAGMENTS 5 LIMIT 10
```

### Combining with Other Clauses

```mygram
SEARCH articles "tech" HIGHLIGHT TAG <b> </b> SORT _score DESC FILTER status = 1 LIMIT 10
```

---

## Fuzzy Search (FUZZY)

Match terms within a specified Levenshtein edit distance (insertions, deletions, substitutions).

::: info What is Levenshtein edit distance?
**Levenshtein edit distance** is the number of insertions, deletions, and substitutions needed to turn one string into another. `FUZZY 1` tolerates about one typo; `FUZZY 2` allows a somewhat wider candidate set.
:::

### Syntax

```mygram
SEARCH <table> <query> FUZZY [distance]
```

`FUZZY` requires search text. A query without it returns `ERROR 3000 FUZZY requires search text`.

### Parameters

- **distance** (optional): `1` (default) or `2`
  - `1`: Match terms within 1 edit operation
  - `2`: Match terms within 2 edit operations

### Examples

```mygram
SEARCH articles "machne" FUZZY LIMIT 10
SEARCH articles "databse" FUZZY 2 LIMIT 10
```

### Performance

Fuzzy search pre-filters candidates by length difference to avoid unnecessary distance computations. `FUZZY 1` (the default) is the fastest.

`FUZZY` returns every document that the same query returns without `FUZZY`, including terms shorter than the configured n-gram size and mixed CJK/ASCII terms, and may add edit-distance matches.

`FUZZY` accepts only `1` or `2`. Other distances return `ERROR 3000 FUZZY distance must be 1 or 2, got: <token>`.

---

## Error Handling

### Invalid Queries

These queries return errors. Syntax errors use code `3000`; an expression that the boolean parser cannot read uses `3010`.

| Request | Error |
|---------|-------|
| `SEARCH threads (golang AND python` | `ERROR 3000 Unclosed parenthesis` |
| `SEARCH threads golang AND python)` | `ERROR 3000 Unmatched closing parenthesis` |
| `SEARCH threads golang AND` | `ERROR 3000 AND requires a term` |
| `SEARCH threads golang NOT` | `ERROR 3000 NOT requires a term` |
| `SEARCH threads "golang tutorial` | `ERROR 3000 Unclosed quote: "` |
| `SEARCH` | `ERROR 3000 SEARCH requires a table name` |
| `SEARCH threads ""` | `ERROR 3000 SEARCH requires non-empty search text` |
| `SEARCH threads golang ORDER BY id` | `ERROR 3000 ORDER BY is not supported. Use SORT instead. Example: SEARCH table text SORT column DESC` |
| `SEARCH articles tech FILTER bad!name=1` | `ERROR 3006 Invalid filter column` |
| `SEARCH articles tech SORT nonexistent DESC`, when the query matches at least one row | `ERROR 3007 Sort column 'nonexistent' not found. Column does not exist as filter column or primary key. Check column name spelling.` |
| `COUNT` | `ERROR 3000 COUNT requires a table name` |
| `COUNT threads golang SORT id` | `ERROR 3000 COUNT does not support SORT clause. Use SEARCH if you need sorted results.` |
| `COUNT threads golang ORDER BY id` | `ERROR 3000 ORDER BY is not supported. Use SORT instead (note: COUNT does not support sorting).` |
| `COUNT` with any clause other than `AND`, `NOT`, or `FILTER` | `ERROR 3000 COUNT only supports AND, NOT and FILTER clauses` |

Empty parentheses or an operator with nothing on one side inside a group fail in the boolean parser, with a message such as `Expected term or opening parenthesis '('`. Errors specific to one clause are listed with it: [FILTER presence forms](#supported-operators), [SORT columns](#column-validation), [LIMIT and OFFSET](#limit-and-offset-errors), and [query length](#maximum-query-length).

### Table Availability

`SEARCH`, `COUNT`, `GET`, and `FACET` check the server and table state in this order and return the first failure:

1. `ERROR 6028 Server is loading, please try again later` while a dump load is running.
2. `ERROR 4007 Table not found: <name>` for an unknown table. A bare table name under a multi-database configuration returns `ERROR 4007 Bare table names are not supported; use <database>.<table>: <name>`. This comes before the two 6029 checks, even when the table is also synchronizing.
3. `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later` while a `SYNC` gates reads of the table.
4. `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later` for a configured table that has not loaded yet.

```mygram
SEARCH nonexistent tech
ERROR 4007 Table not found: nonexistent
```

The full list of codes is in the [error code reference](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md).

---

## Performance Tips

Each tip below targets one stage of the [evaluation order](#evaluation-order). The DEBUG command reports the candidate count after each stage under the field names in this figure.

<DocDiagram name="query-pipeline" alt="A query is parsed to an AST, n-gram lookup produces candidates (or every indexed row when there is no search text), AND intersection, NOT exclusion, and FILTER application shrink the candidate set in that order, then SORT uses partial sort only when LIMIT plus OFFSET is less than half of the result set. OFFSET and LIMIT are applied last before results are returned." />

### 1. Place Restrictive Terms First

```mygram
-- Good: Specific term first
SEARCH articles "machine learning" AND tutorial

-- Less optimal: Generic term first
SEARCH articles tutorial AND "machine learning"
```

### 2. Use Parentheses for Clarity

```mygram
-- Explicit and readable
SEARCH threads (golang OR python) AND (web OR api)

-- Harder to understand
SEARCH threads golang OR python AND web OR api
```

### 3. Avoid Leading NOT Operators

```mygram
-- Good: Positive term first
SEARCH articles tech NOT old

-- Less optimal: Leading NOT
SEARCH articles NOT old
```

Leading NOT requires scanning all documents before exclusion.

### 4. Combine Filters and Text Search

```mygram
-- Good: Filter narrows results early
SEARCH articles tech FILTER category = ai FILTER status = 1

-- Works but less efficient
SEARCH articles tech AND ai AND published
```

Filters on indexed columns are faster than text search on those terms.

### 5. Keep Sorted Pages Small

For sort columns other than the primary key, the server uses a partial sort when `LIMIT + OFFSET` is less than half of the matching result count. If `LIMIT` is omitted, `api.default_limit` supplies the effective value. A large offset can therefore require a full sort even when the requested page is small.

```mygram
-- A small page can use partial sort when it is less than half of the matches
SEARCH articles tech SORT created_at DESC LIMIT 10

-- A large offset can make the effective page size too large for partial sort
SEARCH articles tech SORT created_at DESC LIMIT 10 OFFSET 10000
```

### 6. Minimize Deep Pagination

```mygram
-- Efficient
SEARCH articles tech LIMIT 10 OFFSET 0

-- Less efficient (large OFFSET)
SEARCH articles tech LIMIT 10 OFFSET 10000
```

Consider alternative pagination strategies for deep results (e.g., cursor-based).

### 7. Preserve Boolean Cache Keys

Boolean-query cache keys preserve parsed token, quote, and parenthesis structure. Queries whose full-width whitespace, parentheses, or quoting produce different expressions use separate cache entries; equivalent Unicode whitespace that parses identically may share an entry.

Queries without search text neither read nor fill the cache, so repeating one does not get cheaper. DEBUG shows `cache: disabled` for them.

### 8. Prefer AND to OR

| Operator | Cost |
|----------|------|
| `AND` | Intersection of sorted posting lists; the candidate set only shrinks |
| `OR` | Union of the operands' results; the candidate set grows with each operand |
| `NOT` | Subtracts from the matches already found; a leading `NOT` starts from every document |
| Parentheses | None; they only affect parsing |

---

## See Also

- [Query Guide](/docs/queries) - Practical search examples
- [Protocol Reference](/docs/protocol) - Query commands, including [COUNT](/docs/protocol#count-command)
- [Administrative Commands](/docs/admin-commands) - CONFIG, DUMP, REPLICATION, SYNC, OPTIMIZE and other administrative commands
- [SYNC Command Guide](/docs/sync-command) - `SYNC` and `SYNC STATUS` for manual snapshot synchronization
- [Configuration Guide](/docs/configuration) - Configure filters, n-gram sizes, and limits
- [Performance Tuning](/docs/performance) - Advanced optimization techniques
