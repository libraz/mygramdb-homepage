---
title: MygramDB クエリ構文リファレンス - Boolean 検索文法
description: MygramDB のクエリ構文完全リファレンス。Boolean 演算 AND/OR/NOT、括弧、フレーズ検索、FILTER 条件、SORT、LIMIT/OFFSET、BM25 _score、HIGHLIGHT、FUZZY、エラーハンドリング。
head:
  - - meta
    - name: keywords
      content: MygramDB クエリ構文, Boolean 検索, AND OR NOT, FILTER, SORT, BM25 スコアリング, HIGHLIGHT, あいまい検索, n-gram トークン化
---

# クエリ構文ガイド

クエリは、検索語を `AND`、`OR`、`NOT`、括弧、引用符で囲んだフレーズで組み合わせ、続けて `FILTER`、`SORT`、`LIMIT`、`OFFSET` を必要に応じて指定する形式です。検索語は省略でき、FILTER だけで行を一覧したり数えたりできます。このページはリファレンスです。用途別の例は[クエリガイド](/ja/docs/queries)を参照してください。

::: info SQL ではありません
MygramDB のクエリは SQL ではなく、検索用の小さなコマンド言語です。`SEARCH articles mysql FILTER status = 1 LIMIT 10` のように、検索語と検索オプションだけを記述します。
:::

## 基本構文

### コマンドフォーマット

```mygram
SEARCH <table> [<search_text>] [AND ...] [NOT ...] [FILTER ...] [SORT ...] [LIMIT ...] [OFFSET ...]
COUNT <table> [<search_text>] [AND ...] [NOT ...] [FILTER ...]
```

`<search_text>` は検索式で、語、引用符で囲んだフレーズ、Boolean 式のいずれかです。省略できます（[検索語のないクエリ](#検索語のないクエリ)を参照）。キーワードは大文字小文字を区別しませんが、テーブル名とカラム名は区別します。句の順序は自由で、`LIMIT` と `OFFSET` はそれぞれ 1回だけ指定できます。

`COUNT` は `SEARCH` と同じ検索語、`AND`、`NOT`、`FILTER` を受け付け、それ以外の句は受け付けません（エラーは[無効なクエリ](#%E7%84%A1%E5%8A%B9%E3%81%AA%E3%82%AF%E3%82%A8%E3%83%AA)を参照）。コマンド自体は[プロトコルリファレンス](/ja/docs/protocol#count-%E3%82%B3%E3%83%9E%E3%83%B3%E3%83%88%E3%82%99)で説明しています。

::: info テーブル名の指定
`<table>` は DB 修飾形式 `` `database.table` ``（例: `app_db.articles`）を受け付けます。単一データベース構成（設定しているデータベースが 1つだけ）では、`articles` のような修飾なしのテーブル名も使えます。修飾が必要になるのは 2つ以上のデータベースを設定している場合だけで、その場合、修飾なしの名前は曖昧として拒否されます。
:::

### シンプルな検索

```mygram
SEARCH <table> <term>
```

例:
```mygram
SEARCH threads golang
```

区切り文字以外の句読点は語句に含められます。たとえば `c++`、`e-mail`、`v1.9.0` はそれぞれ 1つの語として解析されます。

### レスポンスフォーマット

**SEARCH レスポンス:**
```mygram
OK RESULTS <total_count> <id1> <id2> <id3> ...
```

`total_count` は `LIMIT` と `OFFSET` を適用する前のマッチ総数で、同じ行の ID は現在のページです。サーバーは総数とページを 1回のインデックス読み取りから求めるため、同じ結果集合を示します。

例:
```mygram
OK RESULTS 3 101 205 387
```

**COUNT レスポンス:**
```mygram
OK COUNT <number>
```

例:
```mygram
OK COUNT 42
```

---

## 評価順序

`SEARCH` は、決まった順序の段階を通して 1つの候補集合を絞り込みます。コマンド内の句の並びを変えても、この順序は変わりません。

<DocDiagram name="search-pipeline" alt="クエリ受信、解析、N-gram 生成、ポスティングリストの積集合、NOT 除外、カラムフィルタ、verify_text ポストフィルタ、ソート、OFFSET と LIMIT、DocID とハイライト用スニペットの返却という10段階のパイプライン図" />

| 段階 | 処理 |
|------|------|
| 検索語 | 各検索語の N-gram をポスティングリストで引きます。解析済みの式に従い、`AND` は積集合、`OR` は和集合を取り、括弧はグループを作ります。検索語のないクエリは、代わりにインデックス済みのすべての行から始まります。 |
| `NOT` | `NOT` の語に一致するドキュメントを取り除きます。 |
| `FILTER` | カラム条件で候補を絞り込みます（[フィルタのパフォーマンス](#%E3%83%95%E3%82%A3%E3%83%AB%E3%82%BF%E3%81%AE%E3%83%8F%E3%82%9A%E3%83%95%E3%82%A9%E3%83%BC%E3%83%9E%E3%83%B3%E3%82%B9)を参照）。 |
| `verify_text` | `memory.verify_text` が `all` の場合、または `ascii` ですべての検索語が ASCII の場合に、候補を保存済みの正規化テキストと照合し、N-gram の偽陽性を取り除きます。 |
| `SORT` | 主キー（デフォルト）、フィルタカラム、`_score` のいずれかで並べます。 |
| `OFFSET` / `LIMIT` | ソート済みの結果からページを切り出します。`total_count` はこの段階の前の件数です。 |
| `HIGHLIGHT` | 返すページのドキュメントについてだけスニペットを作ります。 |

例:

```mygram
SEARCH threads (golang OR python) AND tutorial
  FILTER status = published
  SORT created_at DESC
  LIMIT 10
  OFFSET 20
```

このクエリは「tutorial」を含み、かつ「golang」と「python」の少なくとも一方を含むドキュメントを探し、公開済みのものに絞り、作成日の新しい順に並べ、結果 21-30（1ページ 10件の 3ページ目）を返します。

各段階で DEBUG が出力するフィールドは[パフォーマンスのヒント](#%E3%83%8F%E3%82%9A%E3%83%95%E3%82%A9%E3%83%BC%E3%83%9E%E3%83%B3%E3%82%B9%E3%81%AE%E3%83%92%E3%83%B3%E3%83%88)に示しています。

---

## 検索語のないクエリ

カラムの値だけでページを一覧したり件数を数えたりするには、検索語を省略します。クエリはインデックスから直接結果を読みます。

```mygram
SEARCH articles FILTER status = 1 LIMIT 20
COUNT articles FILTER status = 1
```

検索語が省略されるのは、テーブル名の後で行が終わるか、句のキーワードがすぐに続く場合です。クエリはインデックス済みのすべての行を対象にし、`FILTER` 条件で絞り込み、`NOT` の語に一致する行を除きます。

- `AND` の語が検索語として働きます。`SEARCH articles AND golang` は `golang` を検索します。
- 先頭の `NOT` は Boolean 式の開始として扱われます。`SEARCH articles NOT old` の検索語は `NOT old` で、`SEARCH articles FILTER status = 1 NOT old` には検索語がありません。2つは同じ行を返します。
- 空の引用符は「省略」ではありません。`SEARCH articles ""` は `ERROR 3000 SEARCH requires non-empty search text` を返します。
- `*` はワイルドカードではなく、通常の検索語です。
- テーブル名の後ろの空白は検索語になりません。空白だけを引用符で囲んだトークンは検索語になります。
- クエリキャッシュは読み書きされず、結果は常に現在のインデックスから得られます。DEBUG の出力では `cache: disabled` と表示されます。
- `HIGHLIGHT`、`FUZZY`、`SORT _score` には検索語が必要です。この順に `ERROR 3000 HIGHLIGHT requires search text`、`ERROR 3000 FUZZY requires search text`、`ERROR 3007 SORT _score requires search text` で拒否されます。
- `FACET` と HTTP ルートも同じ規則に従います。[クエリガイド](/ja/docs/queries#facet-集計)を参照してください。

---

## Boolean 演算子

### AND 検索

指定した**すべて**の検索語を含むドキュメントを検索します。

::: tip 空白区切りとの違い
空白は AND ではありません。演算子がない `golang tutorial` は、引用符で囲んだ場合と同じく 1つの連続した文字列として検索されます。両方の語をドキュメント内のどこかに含むものを探すには `golang AND tutorial` と書きます。
:::

```mygram
SEARCH <table> term1 AND term2 AND term3
```

例:
```mygram
SEARCH threads golang AND tutorial
```

### OR 検索

指定された検索語の**いずれか**を含むドキュメントを検索します。

```mygram
SEARCH <table> term1 OR term2 OR term3
```

例:
```mygram
SEARCH threads golang OR python OR rust
```

### NOT 検索

特定の検索語を含むドキュメントを除外します。

::: warning NOT の使い方
`NOT` は結果セットからドキュメントを除外します。先頭に `NOT` を置くクエリは候補が非常に広くなるため、大規模インデックスでは肯定条件と組み合わせてください。
:::

```mygram
SEARCH <table> term1 NOT term2
```

例:
```mygram
SEARCH threads tutorial NOT beginner
```

`AND NOT` も同じ除外条件として受け付けます。追加条件をすべて `AND` の後ろに付けて出力する式変換器でも使えます。

```mygram
SEARCH threads tutorial AND NOT beginner
```

---

## 複雑な Boolean 演算クエリ

### 優先順位を制御する括弧

括弧で式をグループ化すると、演算子の優先順位を制御できます。

```mygram
SEARCH <table> (term1 OR term2) AND term3
```

例:
```mygram
SEARCH threads (golang OR python) AND tutorial
```

これは「tutorial」を含み、かつ「golang」と「python」の少なくとも一方を含むドキュメントを検索します。

### ネストした式

括弧は何段でもネストできます。

```mygram
SEARCH <table> ((term1 OR term2) AND term3) OR term4
```

例:
```mygram
SEARCH threads ((golang OR python) AND web) OR rust
```

これは次のドキュメントを検索します。
- 「web」を含み、かつ「golang」と「python」の少なくとも一方を含むドキュメント
- または、「rust」を含むドキュメント

### 複雑なクエリの例

#### Go または Python のチュートリアルを検索し、初心者向けコンテンツを除外

```mygram
SEARCH threads (golang OR python) AND tutorial NOT beginner
```

#### MySQL または MariaDB に関するデータベースコンテンツを検索し、ベンチマークを除外

```mygram
SEARCH posts database AND (mysql OR mariadb) NOT benchmark
```

#### Python または R で機械学習コンテンツを検索し、チュートリアルを除外

```mygram
SEARCH articles "machine learning" AND (python OR R) NOT tutorial
```

---

## 演算子の優先順位

括弧がない場合、演算子は次の順に結合します。

| 優先順位 | 演算子 | 意味 |
|----------|--------|------|
| 1（最も強い） | `NOT` | その語を含むドキュメントを除外 |
| 2 | `AND` | 両辺を必須にする |
| 3（最も弱い） | `OR` | どちらかの辺に一致すればよい |

### 優先順位の例

| クエリ | 解釈 |
|--------|------|
| `a OR b AND c` | `a OR (b AND c)` |
| `NOT a AND b` | `(NOT a) AND b` |
| `a AND b OR c AND d` | `(a AND b) OR (c AND d)` |

::: tip 括弧で意図を固定
優先順位どおりで足りる場合は括弧を省略できますが、複雑な条件では括弧を付けると読み間違いを防げます。
:::

### 文法（BNF）

クエリは次の文法で抽象構文木（AST）に解析されます。この文法が、上の優先順位を表しています。

```text
query     → or_expr
or_expr   → and_expr (OR and_expr)*
and_expr  → not_expr (AND not_expr)*
not_expr  → NOT not_expr | primary
primary   → TERM | '(' or_expr ')'
```

---

## 引用符によるフレーズ検索

語句の並びを保ったフレーズ検索には、ダブルクォーテーション `"` またはシングルクォーテーション `'` を使います。

```mygram
SEARCH <table> "exact phrase"
SEARCH <table> 'machine learning'
```

### エスケープシーケンス

バックスラッシュがエスケープとして働くのは、引用符の内側だけです。引用符の外では通常の文字なので、Windows 形式のパスもそのまま使えます。引用符で囲んだ文字列では、次のエスケープシーケンスを使えます。

| シーケンス | 意味 |
|------------|------|
| `\n` | 改行 |
| `\t` | タブ |
| `\r` | キャリッジリターン |
| `\\` | バックスラッシュ |
| `\"` | ダブルクォーテーション |
| `\'` | シングルクォーテーション |
| `\xHH` | バイト `0xHH`（16進 2桁） |
| `\<その他>` | その文字そのもの（バックスラッシュは除かれます） |

`\x` の後ろに有効な 16進 2桁が続かない場合は、文字 `x` になります。コマンドの末尾がバックスラッシュだと `ERROR 3000 Unterminated escape sequence at end of input` を返します。

例:
```mygram
SEARCH articles "hello \"world\""
```

### 引用符と Boolean 演算子の組み合わせ

引用符で囲んだフレーズは、Boolean 演算子と組み合わせられます。

```mygram
SEARCH threads "web framework" AND (golang OR python)
SEARCH posts "machine learning" NOT "deep learning"
SEARCH articles required AND 'not'
```

引用符で囲んだキーワードは、演算子ではなく通常の語として扱われます。最後のクエリは `not` という語を必須にし、`NOT` 句にはなりません。

---

## N-gram トークン化

検索語は、インデックス作成と同じ N-gram トークン化で照合されます。

- **デフォルト N-gram サイズ**: 2（バイグラム）。テーブルごとに設定できます
- **CJK 漢字**: 漢字に対して個別の N-gram サイズを設定できます。かななど他の文字種には `ngram_size` を使います
- **Unicode 正規化**: NFKC 正規化、幅変換、オプションの小文字化

設定した N-gram サイズより短い検索語は、`NOT` の語句を含め、部分文字列検索のために保存済みの正規化済みテキストを使います。通常のサーバー初期化では `memory.verify_text` とは別にこのテキストが保持されます。フォールバックに必要な正規化済みテキストがない場合、短い `NOT` の語句を無視したり不完全な結果を返したりせず、`ERROR 4000` になります。

---

## フィルタ条件

`FILTER` 句で、カラムの値により結果を絞り込みます。

### 構文

```mygram
SEARCH <table> [<query>] FILTER <column> <operator> <value> [FILTER <col> <op> <val> ...]
SEARCH <table> [<query>] FILTER <column> IS [NOT] NULL
```

`FILTER` は繰り返し指定でき、すべてに一致したドキュメントだけが残ります（AND 条件）。1つのクエリに指定できる条件は 64個までです。

### サポートされる演算子

| 演算子 | 別名 | 意味 | 例 | 型 |
|--------|------|------|----|----|
| `=` | `==`、`EQ` | 等しい | `status = 1` | すべて |
| `!=` / `<>` | `NE` | 等しくない | `priority != 0` | すべて |
| `>` | `GT` | より大きい | `views > 1000` | すべて |
| `>=` | `≥`、`GTE` | 以上 | `created_at >= 1704067200` | すべて |
| `<` | `LT` | より小さい | `price < 500` | すべて |
| `<=` | `≤`、`LTE` | 以下 | `stock <= 10` | すべて |
| `IS NULL` | — | その行にカラムの保存値がない | `deleted_at IS NULL` | すべて |
| `IS NOT NULL` | — | その行にカラムの保存値がある | `published_at IS NOT NULL` | すべて |

文字列は照合順序や大文字小文字の同一視なしにバイト単位で比較するため、大小比較は符号なしバイト値の順になります。真偽値は `false` が `true` より前です。型ごとに指定できる値の形式は[フィルタカラムの型](#%E3%83%95%E3%82%A3%E3%83%AB%E3%82%BF%E3%82%AB%E3%83%A9%E3%83%A0%E3%81%AE%E5%9E%8B)を参照してください。

単語の別名は大文字小文字を区別しません。`==`、`≥`、`≤` は別々のトークンとして書きます（`FILTER price ≥ 100`）。`price≥100` のようにつなげた書き方は認識されません。`status=1`、`views>=1000`、`status!=0` のようにつなげた書き方は使えます。

`IS`、`NOT`、`NULL` は引用符で囲まない別々のトークンで、大文字小文字を区別せず、値は取りません。不正な形では次のエラーになります。

| クエリ | レスポンス |
|--------|-----------|
| 行末の `FILTER c IS` | `ERROR 3006 FILTER requires column, operator, and value` |
| `FILTER c IS FOO`、行末の `IS NOT`、`IS "NULL"` | `ERROR 3006 Invalid filter operator: IS` |
| `FILTER c ISNULL` | `ERROR 3006 Invalid filter operator: ISNULL` |

`c = NULL` は存在判定ではなく、カラムを文字列 `NULL` と比較します。

MySQL 側が NULL の行と、インデックス登録時にカラムの設定型へ変換できなかった値の行は `IS NULL` になります。変換できなかった値は保存されないためです。`required_filters` や MySQL は、変換できない値を NULL ではないものとして扱います。そのため `required_filters` の `IS NOT NULL` で登録された行が、`FILTER col IS NULL` に一致することがあります。型ごとの規則は[フィルタ仕様](https://github.com/libraz/mygram-db/blob/main/spec/filter-semantics.md)を参照してください。

### 例

**単一フィルタ:**
```mygram
SEARCH articles tech FILTER status = 1
```

**複数フィルタ:**
```mygram
SEARCH articles tech FILTER status = 1 FILTER category = ai
```

**比較演算子:**
```mygram
SEARCH articles tech FILTER views > 1000
SEARCH articles tech FILTER created_at >= 1704067200
SEARCH articles tech FILTER priority != 0
SEARCH articles tech FILTER status <> archived
```

**存在チェック:**
```mygram
SEARCH articles tech FILTER deleted_at IS NULL
SEARCH articles FILTER published_at IS NOT NULL LIMIT 20
```

**Boolean 演算クエリと組み合わせ:**
```mygram
SEARCH threads (golang OR python) AND tutorial FILTER status = published
```

### フィルタカラムの型

`FILTER` で指定できる値の型は次のとおりです。

- **整数**: `status=1`, `priority=5`
- **文字列**: `category=tech`, `author=john`
- **日付/時刻**: クエリ時の `date`、`datetime`、`timestamp` の値は Unix エポック秒の整数です。たとえば `created_at >= 1704067200` は、2024-01-01 00:00:00 UTC 以降の値を選びます。`time` は符号付きの秒数で、`-90000` は -25時間を表します。

::: warning FILTER には設定が必要
`FILTER` は、`config.yaml` の `filters` または `required_filters` に登録したカラムに対して働きます。登録していないカラムはエラーにならず、どの行にも保存値がないものとして扱われます。そのため `=`、大小比較、`IS NOT NULL` は何にも一致せず、`!=` と `IS NULL` はすべての行に一致します。カラム名を打ち間違えると、エラーではなく空の結果や絞り込まれない結果になります。
:::

`required_filters` は行をインデックス対象に含めるかを決める設定で、構文も別です。ISO 8601 や時刻文字列の値は、クエリの `FILTER` には使いません。同じカラムを両方に登録することもできます。`required_filters` は行のインデックス登録を決め、`FILTER` はリクエストごとに登録済みの行を絞り込みます。

### フィルタのパフォーマンス

- **ビットマップインデックス**: 低カーディナリティカラム（例: status, category）で非常に高速
- **フィルタリング順序**: まず `=`、`!=`、`IS NULL`、`IS NOT NULL` をフィルタインデックスのビットマップで評価します。その後、大小比較（`>`、`>=`、`<`、`<=`）を残った候補に適用します。残りが 4096件未満ならドキュメントごとに、それ以上ならビットマップで評価します。ビットマップを確保できない場合はすべての条件をドキュメントごとに評価し、返る行は変わりません。

---

## ソート (SORT 句)

`SORT` 句を使用して検索結果をソートします。

### 構文

```mygram
SEARCH <table> <query> SORT [BY] <column> [ASC|DESC]
```

::: info SQL の ORDER BY ではありません
MygramDB では `ORDER BY` 構文は使えません。検索結果の並び替えには `SORT` を使ってください。
:::

| 書き方 | 並び順 |
|--------|--------|
| `SORT` 句なし | 主キーの降順 |
| `SORT ASC` / `SORT DESC` | 主キー（指定した方向） |
| `SORT <column> [<direction>]` | 主キーまたは設定済みのフィルタカラム。方向は `ASC` か `DESC` で、デフォルトは `DESC` |
| `SORT BY <column> [<direction>]` | 上と同じ。`BY` は省略可能 |
| `SORT _score [<direction>]` | BM25 関連度（[BM25 関連度スコアリング](#bm25-%E9%96%A2%E9%80%A3%E5%BA%A6%E3%82%B9%E3%82%B3%E3%82%A2%E3%83%AA%E3%83%B3%E3%82%AF%E3%82%99-sort-score)を参照） |

`SORT BY created_at DESC` と `SORT created_at DESC` は同じです。ソートカラムは 1つだけ指定できます。

数値型のフィルタカラムは宣言された型の順序で並びます。`bigint_unsigned` は 2^63 を超える値も符号なし整数として正しく並べます。

### デフォルトの動作

`SORT` が指定されていない場合、結果は**主キーの降順**でソートされます（最新が最初）。

```mygram
SEARCH threads golang
-- 以下と同等: SEARCH threads golang SORT id DESC
```

デフォルトの順序と `SORT <主キー>`（および `SORT ASC` / `SORT DESC`）では、主キーがドキュメント ID の順序から外れている一致分だけをソートし、残りと併合します。返るページは完全ソートと同じです。リクエストの途中で主キーが読めなくなった場合（同時の削除など）は、完全ソートに切り替わります。

### 主キーでソート

**完全な構文:**
```mygram
SEARCH threads golang SORT id ASC
SEARCH threads golang SORT id DESC
SEARCH threads golang SORT BY id DESC
```

**省略記法（推奨）:**
```mygram
SEARCH threads golang SORT ASC   -- 主キー昇順
SEARCH threads golang SORT DESC  -- 主キー降順
```

### フィルタカラムでソート

設定済みの任意のフィルタカラムでソートできます。

```mygram
SEARCH threads golang SORT created_at DESC LIMIT 10
SEARCH threads golang SORT BY created_at DESC LIMIT 10
SEARCH posts database SORT _score ASC LIMIT 20
```

### Boolean 演算クエリとの組み合わせ

```mygram
SEARCH threads (golang OR python) AND tutorial SORT created_at DESC LIMIT 10
SEARCH posts ((mysql OR mariadb) AND database) NOT benchmark SORT _score ASC
```

### パフォーマンスの考慮事項

主キー以外のカラムでソートする場合の**ソートアルゴリズム**:
- **小さい LIMIT あり**: `LIMIT + OFFSET` が結果件数の半分未満なら `partial_sort` を使います。計算量は O(N × log(K)) です（K = LIMIT + OFFSET）。
- **それ以外**: 完全ソートを使います。計算量は O(N × log(N)) です。`LIMIT` を省略した場合は `api.default_limit` を使います。実際に使うアルゴリズムは有効な LIMIT と OFFSET で決まります。
- **メモリ**: 対象件数によっては一時的なソートキー領域を確保するため、インプレース処理とは限りません。

**大規模な結果セット（例: 100万件中 80万件がヒット）の場合:**
- `LIMIT + OFFSET` を結果件数より十分小さくすると、partial_sort の対象になります
- 本番に近いデータで、ソートするカラムごとの性能を測定してください。主キー順は結果全体をソートしないため、低コストの経路です
- プロセス内ベンチマーク（Release ビルド、合成データ 200万行、Apple M5 Max、ネットワーク・プロトコル解析・レスポンス整形を除く）では、検索語なしの主キー順ページは、測定した 3種類のフィルタ形状のいずれでもオフセットによらず 0.1〜0.5 ms でした。フィルタも検索語もない `COUNT` は 0.02 ms でした
- 結果は OFFSET と LIMIT を適用する**前に**ソートされるため、ページネーションは正しく動作します。たとえば 80万件のマッチに `LIMIT 100` を指定すると、partial_sort の対象になります

### カラム検証

| ソートカラム | 結果 |
|--------------|------|
| 主キー | 常に有効 |
| 設定済みのフィルタカラム | 有効 |
| どちらでもないカラム | クエリが 1行以上に一致する場合は `ERROR 3007 Sort column '<col>' not found...` |
| `[A-Za-z0-9_.$-]` 以外の文字を含む名前 | `ERROR 3007 Invalid sort column` |
| `SORT` の後に引数がない | `ERROR 3007 SORT requires a column name or ASC/DESC` |

何にも一致しないクエリは、カラムを検証する前に `OK RESULTS 0` を返します。そのため、結果が空だとカラム名の打ち間違いに気付けないことがあります。

---

## ページネーション (LIMIT/OFFSET)

`LIMIT` は返す ID の最大数、`OFFSET` は先頭から読み飛ばす件数です。

```mygram
SEARCH <table> <query> LIMIT <n> [OFFSET <n>]
SEARCH <table> <query> LIMIT <offset>,<count>
```

### 指定できる範囲

| 設定 | デフォルト | 範囲 |
|------|-----------|------|
| `LIMIT` | `api.default_limit` | 1〜1000 |
| `OFFSET` | 0 | 0〜32ビット符号なし整数の最大値 |
| `config.yaml` の `api.default_limit` | 100 | 5〜1000 |

クエリで `LIMIT` を明示する場合は、`api.default_limit` の下限 5 を下回る値も含め、1 から 1000 まで指定できます。MySQL 形式の `LIMIT <offset>,<count>` も使えます。ただし、`OFFSET` 句と併用するとエラーになります。`LIMIT` と `OFFSET` はそれぞれ 1回だけ指定できます。

### ページネーションの例

| ページ | クエリ | 結果 |
|--------|--------|------|
| 1 | `SEARCH articles tech LIMIT 10 OFFSET 0` | 1-10 |
| 2 | `SEARCH articles tech LIMIT 10 OFFSET 10` | 11-20 |
| 3 | `SEARCH articles tech LIMIT 10 OFFSET 20` | 21-30 |

### LIMIT と OFFSET のエラー

| リクエスト | エラー |
|------------|--------|
| 引数のない `LIMIT` | `ERROR 3008 LIMIT requires a number or offset,count` |
| `LIMIT 0`、または負の単独値 | `ERROR 3008 LIMIT must be positive` |
| 数値でない値 | `ERROR 3008 Invalid LIMIT value: <token>` |
| 解析できない `LIMIT <offset>,<count>` | `ERROR 3008 Invalid LIMIT offset,count format: <token>` |
| `LIMIT` を 2回指定 | `ERROR 3008 LIMIT specified more than once` |
| 1000 を超える値 | `ERROR 3000 LIMIT exceeds maximum of 1000` |
| 引数のない `OFFSET` | `ERROR 3009 OFFSET requires a number` |
| 負のオフセット | `ERROR 3009 OFFSET must be non-negative` |
| 数値でないオフセット | `ERROR 3009 Invalid OFFSET value: <token>` |
| `OFFSET` を 2回指定、または `LIMIT <offset>,<count>` の後に指定 | `ERROR 3009 OFFSET specified more than once` |
| `OFFSET` の後に `LIMIT <offset>,<count>` を指定 | `ERROR 3009 OFFSET specified more than once (LIMIT offset,count + OFFSET)` |

### クエリ長の上限

MygramDB は、クエリの合計長が設定された上限を超えると `ERROR` を返します。合計長は、検索語、`AND` の語、`NOT` の語、フィルタのカラム名と値、ソートカラム、ハイライトタグの長さの和です。検索語を省略した場合は 0 として数え、`IS NULL` と `IS NOT NULL` はカラム名の長さだけを加えます。

- **デフォルト:** 128文字
- **設定:** `api.max_query_length`（`0` で無効化）
- **エラー:** `ERROR 3005 Query expression length (<n>) exceeds maximum allowed length of <max> characters. Increase api.max_query_length to permit longer queries.`

式を短く保つか、長い条件が必要な場合は `config.yaml` で上限を引き上げてください。

### ページネーションの性能

- **OFFSET コスト**: 主キー以外のカラムでソートする場合、スキップする行もソート対象になるため、コストは `LIMIT + OFFSET` とともに増えます。主キー順（デフォルト）では、順序づけ済みの一致分からページを取り出すため、大きなオフセットでもコストはほとんど増えません
- **推奨**: 一貫した順序でページを送るには、`SORT` と `LIMIT` を組み合わせる
- **深いページネーション**: 大きな OFFSET 値（例: 10000+）は遅くなる可能性があります

---

## BM25 関連度スコアリング (SORT _score)

BM25 ランキング関数を使用して、関連度順に結果をソートします。

::: info 用語補足
**BM25** は、検索語の出現回数、語の珍しさ、ドキュメントの長さを使って関連度を計算する代表的なランキング方式です。単純な ID 順ではなく「検索語により関連していそうなドキュメント」を上に出したい場合に使います。
:::

### 構文

```mygram
SEARCH <table> <query> SORT _score [ASC|DESC]
```

### 動作原理

BM25 は、クエリ時に次の 3つから各ドキュメントの関連度スコアを計算します。
- **TF（語句頻度）**: ドキュメント内での検索語句の出現回数
- **IDF（逆文書頻度）**: 全ドキュメント中での語句の希少性
- **ドキュメント長正規化**: マッチする語句を含む短いドキュメントがより高スコア

`config.yaml` の `bm25` セクションで変更できる**パラメータ**:
- `bm25.k1` — 語句頻度の飽和度（デフォルト `1.2`）
- `bm25.b` — ドキュメント長正規化（デフォルト `0.75`。0 = なし、1 = 完全）

### 例

```mygram
SEARCH articles "機械学習" SORT _score DESC LIMIT 10
SEARCH articles golang AND tutorial SORT _score LIMIT 20
```

### 前提条件

`SORT _score` には検索語が必要で、検索語がないと `ERROR 3007 SORT _score requires search text` を返します。この検査は下の BM25 の検査より先に行われます。あわせて `bm25.enable: true` が必要です。`memory.verify_text` は N-gram の事後フィルタを制御する設定で、スコア計算に使う正規化済みテキストはこれとは別に保持されます。

| 設定 | 役割 | 未設定時のエラー |
|------|------|------------------|
| `bm25.enable: true` | 関連度スコアリングを有効化 | `SORT _score requires BM25 to be enabled in configuration` |

```yaml
bm25:
  enable: true
  k1: 1.2
  b: 0.75

memory:
  verify_text: "off"  # 事後フィルタの設定。スコア用テキストは保持されます
```

### フィルタとの組み合わせ

```mygram
SEARCH articles "データベース" SORT _score DESC FILTER category = tech LIMIT 10
```

---

## ハイライト (HIGHLIGHT)

検索語句をタグで囲んだテキストスニペットを返します。

::: tip 正規化済みテキストは保持されます
サーバーはクエリレベルの `HIGHLIGHT` 用に、`memory.verify_text: "off"` でも正規化済みテキストを保持します。`verify_text` は N-gram の事後フィルタを制御し、スニペット生成を無効にしません。
:::

### 構文

```mygram
SEARCH <table> <query> HIGHLIGHT [TAG <open> <close>] [SNIPPET_LEN <n>] [MAX_FRAGMENTS <n>]
```

`HIGHLIGHT` には検索語が必要です。検索語がないと `ERROR 3000 HIGHLIGHT requires search text` を返します。

### オプション

| オプション | デフォルト | 範囲 | 説明 |
|-----------|-----------|------|------|
| TAG | `<em>` / `</em>` | — | マッチした語句を囲むタグ |
| SNIPPET_LEN | 100 | 1–10,000 | スニペットフラグメントあたりの最大コードポイント数 |
| MAX_FRAGMENTS | 3 | 1–100 | 省略記号（...）で結合されるフラグメントの最大数 |

### 例

デフォルトのハイライト:
```mygram
SEARCH articles "機械学習" HIGHLIGHT LIMIT 10
```

カスタムタグ:
```mygram
SEARCH articles "golang" HIGHLIGHT TAG <strong> </strong> LIMIT 10
```

長いスニペットとより多くのフラグメント:
```mygram
SEARCH articles "データベース" HIGHLIGHT SNIPPET_LEN 200 MAX_FRAGMENTS 5 LIMIT 10
```

### 他の句との組み合わせ

```mygram
SEARCH articles "技術" HIGHLIGHT TAG <b> </b> SORT _score DESC FILTER status = 1 LIMIT 10
```

---

## あいまい検索 (FUZZY)

レーベンシュタイン編集距離（挿入、削除、置換）の範囲内にある語句にマッチします。

::: info 用語補足
**レーベンシュタイン編集距離**は、ある文字列を別の文字列に変えるために必要な挿入・削除・置換の回数です。`FUZZY 1` は 1文字の打ち間違い程度、`FUZZY 2` はもう少し広い候補を許容します。
:::

### 構文

```mygram
SEARCH <table> <query> FUZZY [distance]
```

`FUZZY` には検索語が必要です。検索語がないと `ERROR 3000 FUZZY requires search text` を返します。

### パラメータ

- **distance** (オプション): `1`（デフォルト）または `2`
  - `1`: 1回の編集操作以内でマッチ
  - `2`: 2回の編集操作以内でマッチ

### 例

```mygram
SEARCH articles "まちがい" FUZZY LIMIT 10
SEARCH articles "データベス" FUZZY 2 LIMIT 10
```

### パフォーマンス

あいまい検索は、不要な距離計算を避けるため、長さの差で事前に候補を絞り込みます。`FUZZY 1`（デフォルト）が最速です。

`FUZZY` は、同じクエリから `FUZZY` を外した検索結果をすべて含みます。N-gram サイズ未満の短い語や CJK/ASCII 混在語も含まれ、編集距離に一致する追加結果が加わることがあります。

`FUZZY` に指定できる距離は `1` または `2` だけです。それ以外の値は `ERROR 3000 FUZZY distance must be 1 or 2, got: <token>` を返します。

---

## エラーハンドリング

### 無効なクエリ

次のクエリはエラーを返します。構文エラーのコードは `3000` で、Boolean 式として解析できない式は `3010` になります。

| リクエスト | エラー |
|------------|--------|
| `SEARCH threads (golang AND python` | `ERROR 3000 Unclosed parenthesis` |
| `SEARCH threads golang AND python)` | `ERROR 3000 Unmatched closing parenthesis` |
| `SEARCH threads golang AND` | `ERROR 3000 AND requires a term` |
| `SEARCH threads golang NOT` | `ERROR 3000 NOT requires a term` |
| `SEARCH threads "golang tutorial` | `ERROR 3000 Unclosed quote: "` |
| `SEARCH` | `ERROR 3000 SEARCH requires a table name` |
| `SEARCH threads ""` | `ERROR 3000 SEARCH requires non-empty search text` |
| `SEARCH threads golang ORDER BY id` | `ERROR 3000 ORDER BY is not supported. Use SORT instead. Example: SEARCH table text SORT column DESC` |
| `SEARCH articles tech FILTER bad!name=1` | `ERROR 3006 Invalid filter column` |
| `SEARCH articles tech SORT nonexistent DESC`（クエリが 1行以上に一致する場合） | `ERROR 3007 Sort column 'nonexistent' not found. Column does not exist as filter column or primary key. Check column name spelling.` |
| `COUNT` | `ERROR 3000 COUNT requires a table name` |
| `COUNT threads golang SORT id` | `ERROR 3000 COUNT does not support SORT clause. Use SEARCH if you need sorted results.` |
| `COUNT threads golang ORDER BY id` | `ERROR 3000 ORDER BY is not supported. Use SORT instead (note: COUNT does not support sorting).` |
| `AND`、`NOT`、`FILTER` 以外の句を付けた `COUNT` | `ERROR 3000 COUNT only supports AND, NOT and FILTER clauses` |

空の括弧や、グループ内で片側の項がない演算子は Boolean 式の解析で失敗し、`Expected term or opening parenthesis '('` などのメッセージが返ります。特定の句に固有のエラーは、それぞれの節に載せています。[FILTER の存在判定](#%E3%82%B5%E3%83%9B%E3%82%9A%E3%83%BC%E3%83%88%E3%81%95%E3%82%8C%E3%82%8B%E6%BC%94%E7%AE%97%E5%AD%90)、[SORT のカラム](#%E3%82%AB%E3%83%A9%E3%83%A0%E6%A4%9C%E8%A8%BC)、[LIMIT と OFFSET](#limit-%E3%81%A8-offset-%E3%81%AE%E3%82%A8%E3%83%A9%E3%83%BC)、[クエリ長](#%E3%82%AF%E3%82%A8%E3%83%AA%E9%95%B7%E3%81%AE%E4%B8%8A%E9%99%90)を参照してください。

### テーブルの可用性

`SEARCH`、`COUNT`、`GET`、`FACET` は、サーバーとテーブルの状態を次の順に確認し、最初に該当したエラーを返します。

1. ダンプのロード中は `ERROR 6028 Server is loading, please try again later`。
2. 未知のテーブルは `ERROR 4007 Table not found: <name>`。複数データベース構成でデータベース修飾のない名前を使った場合は `ERROR 4007 Bare table names are not supported; use <database>.<table>: <name>` です。この確認は 2つの 6029 より先に行われるため、そのテーブルが同期中でも 4007 になります。
3. `SYNC` がテーブルの読み取りを止めている間は `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later`。
4. 設定済みで、まだ初期データがないテーブルは `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later`。

```mygram
SEARCH nonexistent tech
ERROR 4007 Table not found: nonexistent
```

エラーコードの一覧は[エラーコード仕様](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md)を参照してください。

---

## パフォーマンスのヒント

以下の各ヒントは[評価順序](#評価順序)のいずれかの段階に対応します。DEBUG コマンドは、各段階の後の候補件数をこの図のフィールド名で出力します。

<DocDiagram name="query-pipeline" alt="クエリはASTに解析され、N-gram参照で候補（検索語がなければインデックス済みの全行）が得られ、AND積集合・NOT除外・FILTER適用の順に候補集合が絞り込まれます。SORTではLIMITとOFFSETの合計が結果件数の半分未満の場合だけ部分ソートを使い、最後にOFFSETとLIMITが適用されます。" />

### 1. 制約の強い検索語を先に配置 {#_1-制約の強い用語を先に配置}

```mygram
-- 良い: 具体的な検索語を先に
SEARCH articles "machine learning" AND tutorial

-- 最適ではない: 一般的な検索語を先に
SEARCH articles tutorial AND "machine learning"
```

### 2. 複雑な条件では括弧を使う

```mygram
-- 明示的で読みやすい
SEARCH threads (golang OR python) AND (web OR api)

-- 理解しにくい
SEARCH threads golang OR python AND web OR api
```

### 3. 先頭の NOT 演算子を避ける

```mygram
-- 良い: 肯定的な検索語を先に
SEARCH articles tech NOT old

-- 最適ではない: 先頭のNOT
SEARCH articles NOT old
```

先頭の NOT は除外前の候補が非常に広くなります。可能なら、先に肯定条件で候補を絞ってから `NOT` を使ってください。

### 4. フィルタとテキスト検索を組み合わせる

```mygram
-- 良い: フィルタで早期に結果を絞り込む
SEARCH articles tech FILTER category = ai FILTER status = 1

-- 動作するが効率は劣る
SEARCH articles tech AND ai AND published
```

インデックス化されたカラムのフィルタは、同じ条件を通常のテキスト検索語として扱うより高速です。

### 5. ソートするページの範囲を小さくする

主キー以外のカラムでソートする場合、マッチ件数の半分より `LIMIT + OFFSET` が小さければ、サーバーは部分ソートを使います。`LIMIT` を省略すると `api.default_limit` が有効値になります。ページサイズが小さくても、OFFSET が大きいと完全ソートになることがあります。

```mygram
-- マッチ件数の半分より小さいページは部分ソートを使える
SEARCH articles tech SORT created_at DESC LIMIT 10

-- OFFSETが大きいと部分ソートを使えない場合がある
SEARCH articles tech SORT created_at DESC LIMIT 10 OFFSET 10000
```

### 6. 深いページネーションを避ける

```mygram
-- 効率的
SEARCH articles tech LIMIT 10 OFFSET 0

-- 効率が劣る（大きなOFFSET）
SEARCH articles tech LIMIT 10 OFFSET 10000
```

深い結果にはカーソルベースのページネーションなどの代替戦略を検討してください。

### 7. Boolean 検索のキャッシュキーを保持する

Boolean 検索のキャッシュキーは、解析後のトークン、引用符、括弧の構造を保持します。全角空白、括弧、引用の違いによって別の式になるクエリは別のキャッシュエントリを使い、同じように解析される Unicode 空白は共有されることがあります。

検索語のないクエリはキャッシュを読み書きしないため、同じクエリを繰り返しても速くはなりません。DEBUG では `cache: disabled` と表示されます。

### 8. OR より AND を使う

| 演算子 | コスト |
|--------|--------|
| `AND` | ソート済みポスティングリストの積集合。候補集合は縮む一方です |
| `OR` | 各オペランドの結果の和集合。オペランドが増えるほど候補集合が広がります |
| `NOT` | すでに得た一致から差し引きます。先頭の `NOT` はすべてのドキュメントから始まります |
| 括弧 | コストなし。解析にだけ影響します |

---

## 関連情報

- [クエリガイド](/ja/docs/queries) - 実践的な検索例
- [プロトコルリファレンス](/ja/docs/protocol) - [COUNT](/ja/docs/protocol#count-%E3%82%B3%E3%83%9E%E3%83%B3%E3%83%88%E3%82%99) を含むクエリコマンド
- [管理コマンド](/ja/docs/admin-commands) - CONFIG、DUMP、REPLICATION、SYNC、OPTIMIZE などの管理コマンド
- [SYNC コマンドガイド](/ja/docs/sync-command) - 手動スナップショット同期の `SYNC` と `SYNC STATUS`
- [設定ガイド](/ja/docs/configuration) - フィルタ、N-gram サイズ、制限の設定
- [パフォーマンスチューニング](/ja/docs/performance) - 高度な最適化手法
