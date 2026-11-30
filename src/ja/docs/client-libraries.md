---
title: Node.js / Python / Go クライアントライブラリ
description: MygramDB 公式クライアントライブラリの使い方。Node.js、Python、Go と同梱 C/C++ SDK のインストール、検索、Raw Boolean 検索、FACET、HIGHLIGHT、SYNC、複数 DB 対応。
head:
  - - meta
    - name: keywords
      content: MygramDB Node.js, MygramDB Python, MygramDB Go, mygramdb-client, go-mygram-client, クライアントライブラリ, search_raw, SearchRaw, SYNC
---

# Node.js / Python / Go クライアントライブラリ

MygramDB には、アプリケーションコードから使える公式の TCP クライアントライブラリがあります。型付きの検索、カウント、ドキュメント取得、FACET、ランタイム変数、オンデマンド同期を、TCP プロトコルを自前で実装せずに呼び出せます。

::: info このページで扱うライブラリ
このページはアプリケーション向けの Node.js / Python / Go クライアントと、同梱 C/C++ SDK の位置付けを扱います。C/C++ API、CMake パッケージ、pkg-config の使い方は [libmygramclient](/ja/docs/client-library) を参照してください。
:::

## 対応状況

| 言語 | パッケージ | 要件 | 特徴 |
|------|------------|------|------|
| Node.js | `mygramdb-client` | Node.js 22+ | TypeScript 型定義、純 JavaScript 実装、任意のネイティブバインディング |
| Python | `mygramdb-client` | Python 3.11+ | asyncio、外部依存なし、dataclass 型 |
| Go | `github.com/libraz/go-mygram-client` | Go 1.26+ | 標準ライブラリのみ、`context.Context` 対応、並行利用可能 |
| C / C++ | 同梱の `libmygramclient` | C11 / C++17 | C と C++ API、インストール可能な SDK |

C/C++ SDK は、CMake ターゲットの `MygramDB::client_static` と `MygramDB::client_shared`、および pkg-config 用の `mygramclient.pc` をインストールします。

次のクライアントリリースで、以下の機能が加わります。各セルには、その機能を提供するクライアントのバージョンを示しています。

| 機能 | Node.js | Python | Go | 必要なサーバー |
|------|---------|--------|----|----------------|
| match-all クエリ（検索語なし） | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| `IS NULL` / `IS NOT NULL` フィルター | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| match-all モードの `count` | 1.8.0 | 1.7.0 | v0.8.0 | v1.14.0 |
| `INFO` の readiness reason | 1.8.0 | 1.7.0 | v0.8.0 | v1.13.0 |

これらのバージョンはまだ公開されていません。公開されるまでは、インストールできるクライアントにこれらのオプションはありません。

::: tip MygramDB v1.12 向けのリリース
v1.11 と v1.12 のサーバーには、`mygramdb-client` 1.7.0（Node.js）、`mygramdb-client` 1.6.0（Python）、`go-mygram-client` v0.7.0（Go）以降を使ってください。これらのリリースは応答をコマンドごとに区切って読むので、`FACET`、`CONFIG HELP <path>`、`SYNC STATUS`、失敗した `HIGHLIGHT` / `DEBUG` 付き検索の応答を正しい終端まで読み取ります。引用符付けもサーバーと同じく Unicode の `White_Space` に従い、設定変数のエラー `1008` と `1009` にも名前が付きました。
:::

::: warning 検索対象データは先に同期してください
クライアントライブラリは MygramDB サーバーへコマンドを送るための薄いラッパーです。既存データがまだ読み込まれていない場合は、先に `SYNC <table>` を実行してください。詳しくは [SYNC コマンド](/ja/docs/sync-command) を参照してください。
:::

::: info C/C++ の ABI
共有ライブラリは `VERSION 2.1.0`、soname は 2 です。以前の 2.x ライブラリに対してビルドしたプログラムは、再ビルドなしでそのまま動作します。再ビルドと再リンクが必要なのは、soname 1 に対してビルドしたプログラムだけです。C/C++ API は [libmygramclient](/ja/docs/client-library) を参照してください。
:::

## 共通の考え方

::: info 用語補足
**Raw Boolean 検索**は、`AND` / `OR` / `NOT` / 括弧を含む検索式を、サーバーのクエリパーサーにそのまま渡す検索方法です。`search()` が組み立てる単純検索では表現できない `python OR (ruby AND rails)` のような条件に使います。
:::

- テーブル名には、単一 DB 構成では `articles`、複数 DB 構成では `app_db.articles` のような DB 修飾名を使います。
- `search()` / `Search()` は、単純な検索語や AND/NOT 中心の検索に向いています。
- `OR` や括弧を含む検索式は、変換してから `searchRaw()` / `SearchRaw()` / `search_raw()` に渡します。
- Web 構文の変換関数は、単独の `or` を `OR` として扱います。`order` のようなリテラル語やアポストロフィを含む語は引用符で囲み、グループ内のマイナスは `NOT` に変換します。フレーズと OR グループは 1 回だけ出力されるので、結果はそのまま Raw 検索メソッドに渡してください。
- 変換関数は、サーバーと同じ規則で式をグループ化します。暗黙の AND は `OR` より強く結合するので、`a OR b c` は括弧付きの形と同じ `(a OR b c)` に変換されます。否定したグループはグループ全体を除外し、`x +(a -(b OR c))` は `x AND (a NOT (b OR c))` になります。`OR-tools` のように `OR` で始まるだけの語は検索語のままです。括弧の外の `OR` の直前や直後に `+` / `-` を付けた式（`+a OR b`）は、オペランド不足としてエラーになります。
- 検索レスポンスには、現在のページの結果と、`limit` / `offset` 適用前のマッチ総数が含まれます。
- FACET もページ分割されます。各値の `count` はその値を持つドキュメント数で、FACET の総数はページ分割前の異なる値の総数です。件数が同じ値は、ページをまたいでも順序が変わりません。
- BM25 関連度ソート、ハイライト、あいまい検索、FACET は、サーバー側のテーブル設定にも依存します。
- ランタイム変数と `SYNC` は TCP コマンドで、クライアントライブラリから呼び出せます。

### クライアントごとの名前

3 つのクライアントは、同じ機能を言語ごとの名前で提供します。

| | Node.js | Python | Go |
|---|---------|--------|----|
| 呼び出し方式 | 非同期（`await`） | `asyncio` | ブロッキング呼び出し。`...Context` 付きメソッドは `context.Context` を取る |
| 単純検索 | `search()` | `search()` | `Search()` |
| Raw Boolean 検索 | `searchRaw()` | `search_raw()` | `SearchRaw()` |
| 総数（検索、FACET） | `totalCount` | `total_count` | `TotalCount` |
| match-all モード | `queryMode: 'matchAll'` | `QueryMode.MATCH_ALL` | `QueryMatchAll` |
| 管理トークンの設定項目 | `adminToken` | `admin_token` | `AdminToken` |
| `INFO` の readiness reason | `readinessReason` | `readiness_reason` | `ServerInfo.ReadinessReason` |
| 解析済み検索式のグループ印 | `requiredIsGroup`、`excludedIsGroup` | `required_is_group`、`excluded_is_group` | `RequiredIsGroup`、`ExcludedIsGroup` |

::: warning 管理系コマンドには認証が必要です
`CONFIG`、`SET` / `SHOW VARIABLES`、`DUMP`、`REPLICATION`、`SYNC`、`OPTIMIZE`、`DEBUG`、`CACHE` に認証が必要なのは、サーバーの `api.admin_token` が空でない場合だけです。`search`、`count`、`get`、`facet`、`INFO` は認証なしで使えます。ただし `api.admin_token` を設定している場合、`INFO` は接続が `AUTH` を完了するまでレプリケーションのセクションを省略します。

クライアントが新しい接続ごとに `AUTH` を送るようにするには、[クライアントごとの名前](#%E3%82%AF%E3%83%A9%E3%82%A4%E3%82%A2%E3%83%B3%E3%83%88%E3%81%93%E3%82%99%E3%81%A8%E3%81%AE%E5%90%8D%E5%89%8D)に挙げた管理トークンの設定項目を指定します。自動再接続のときも `AUTH` を送ります。`sendCommand()` や `send_command()` で手動送信した `AUTH` はその接続にだけ有効です。再接続後も管理操作を続けたい場合は、SDK の設定項目を使ってください。
:::

## インストール

使う言語のパッケージをインストールします。

::: code-group

```bash [Node.js (npm)]
npm install mygramdb-client
```

```bash [Node.js (yarn, pnpm, bun)]
yarn add mygramdb-client
pnpm add mygramdb-client
bun add mygramdb-client
```

```bash [Python]
pip install mygramdb-client
```

```bash [Go]
go get github.com/libraz/go-mygram-client
```

:::

## 基本検索

接続して `created_at` 順に検索し、続けて件数のカウントと主キーによるドキュメント取得を行う例です。

::: code-group

```ts [Node.js]
import { createMygramClient } from 'mygramdb-client'

const client = createMygramClient({
  host: 'localhost',
  port: 11016
})

await client.connect()

const results = await client.search('articles', 'hello', {
  limit: 100,
  sortColumn: 'created_at',
  sortDesc: true
})

console.log(`${results.totalCount} 件の結果`)

const count = await client.count('articles', 'technology')
const doc = await client.get('articles', '12345')

client.disconnect()
```

```python [Python]
import asyncio
from mygramdb_client import MygramClient, ClientConfig, SearchOptions

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        results = await client.search(
            'articles',
            'hello',
            SearchOptions(limit=100, sort_column='created_at', sort_desc=True),
        )
        print(f'{results.total_count} 件の結果')

        count = await client.count('articles', 'technology')
        doc = await client.get('articles', '12345')

asyncio.run(main())
```

```go [Go]
package main

import (
	"fmt"
	"log"

	mygram "github.com/libraz/go-mygram-client"
)

func main() {
	client := mygram.NewClient("localhost:11016")
	defer client.Close()

	if err := client.Connect(); err != nil {
		log.Fatal(err)
	}

	resp, err := client.Search("articles", "hello", mygram.SearchOptions{
		Limit:      100,
		SortColumn: "created_at",
		SortDesc:   true,
	})
	if err != nil {
		log.Fatal(err)
	}

	fmt.Printf("Found %d results\n", resp.TotalCount)
}
```

:::

## 複数 DB と Raw Boolean 検索

DB 修飾テーブル名の生成と分解、Web 構文の検索式の変換、変換結果を使った Raw Boolean 検索の例です。

::: code-group

```ts [Node.js]
import {
  convertSearchExpression,
  qualifyTableIdentity,
  parseTableIdentity
} from 'mygramdb-client'

const table = qualifyTableIdentity('articles', 'app_db') // app_db.articles
console.log(parseTableIdentity(table)) // { database: 'app_db', table: 'articles' }

const raw = convertSearchExpression('python OR (ruby AND rails)')
const res = await client.searchRaw(table, raw, { limit: 50 })
```

```python [Python]
import asyncio
from mygramdb_client import (
    ClientConfig,
    MygramClient,
    SearchRawOptions,
    convert_search_expression,
    parse_table_identity,
    qualify_table_identity,
)

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        table = qualify_table_identity('articles', 'app_db')  # app_db.articles
        print(parse_table_identity(table))                    # ('app_db', 'articles')

        raw = convert_search_expression('python OR (ruby AND rails)')
        res = await client.search_raw(table, raw, SearchRawOptions(limit=50))

        highlighted = await client.search_raw_with_highlights(
            table,
            raw,
            SearchRawOptions(limit=10),
        )

asyncio.run(main())
```

```go [Go]
table, _ := mygram.QualifyTableIdentity("articles", "app_db")
db, name, _ := mygram.ParseTableIdentity(table)
fmt.Println(db, name) // app_db articles

raw, _ := mygram.ConvertSearchExpression("python OR (ruby AND rails)")
resp, _ := client.SearchRaw(table, raw, mygram.SearchRawOptions{Limit: 50})
fmt.Println(resp.TotalCount)

resp, _ = client.SearchRawWithHighlights(
	table,
	raw,
	mygram.SearchRawOptions{Limit: 10},
)
fmt.Println(resp.Results)
```

:::

::: warning 解析済み検索式の形が変わりました
`parseSearchExpression()` / `parse_search_expression()` / `ParseSearchExpression()` が返す `SearchExpression` から、`optionalTerms` / `optional_terms` / `OptionalTerms` が削除されました。このフィールドは常に空でした。代わりに `requiredIsGroup` と `excludedIsGroup`（`required_is_group` / `excluded_is_group`、`RequiredIsGroup` / `ExcludedIsGroup`）が必須語・除外語の配列と同じ並びで、`(...)` グループの要素に印を付けます。そのため `"(a OR b)"` のようにグループに見える引用フレーズは、リテラルのフレーズとして扱われます。削除されたフィールドを読んでいるコードは修正してください。
:::

## 検索語なしのクエリ

match-all モードは、検索語を使わずフィルターだけで行の一覧取得やカウントを行います。`IS NULL` / `IS NOT NULL` フィルターは、カラムに値が保存されているかどうかを判定します。どちらも v1.14.0 のサーバーが必要で、Node.js の `mygramdb-client` 1.8.0、Python の `mygramdb-client` 1.7.0、`go-mygram-client` v0.8.0 から利用できます。サーバー側の動作は[クエリガイド](/ja/docs/queries)を参照してください。

::: code-group

```ts [Node.js]
const live = await client.search('articles', '', {
  queryMode: 'matchAll',
  filters: [{ column: 'deleted_at', op: 'IS NULL' }],
  sortColumn: 'created_at',
  limit: 20
})

const unpublished = await client.count('articles', '', {
  queryMode: 'matchAll',
  filters: { published_at: { op: 'IS NULL' } }
})
```

```python [Python]
from mygramdb_client import (
    CountOptions,
    FilterCondition,
    FilterOp,
    QueryMode,
    SearchOptions,
)

live = await client.search(
    'articles',
    '',
    SearchOptions(
        query_mode=QueryMode.MATCH_ALL,
        filter_conditions=[FilterCondition('deleted_at', op=FilterOp.IS_NULL)],
        sort_column='created_at',
        limit=20,
    ),
)

unpublished = await client.count(
    'articles',
    '',
    CountOptions(
        query_mode=QueryMode.MATCH_ALL,
        filter_conditions=[FilterCondition('published_at', op=FilterOp.IS_NULL)],
    ),
)
```

```go [Go]
live, _ := client.Search("articles", "", mygram.SearchOptions{
	QueryMode: mygram.QueryMatchAll,
	FilterConditions: []mygram.FilterCondition{
		{Key: "deleted_at", Op: mygram.FilterIsNull},
	},
	SortColumn: "created_at",
	Limit:      20,
})
fmt.Println(live.TotalCount)

unpublished, _ := client.Count("articles", "", mygram.CountOptions{
	QueryMode: mygram.QueryMatchAll,
	FilterConditions: []mygram.FilterCondition{
		{Key: "published_at", Op: mygram.FilterIsNull},
	},
})
fmt.Println(unpublished.Count)
```

:::

match-all モードではクエリを空文字列にする必要があり、`AND` 条件は引き続き検索語として扱われます。このモードでは検索語が必要なハイライト、あいまい検索、`_score` によるソートを、クライアントが送信前に拒否します。match-all モード以外でも、空または Unicode の空白だけのクエリは拒否されます。v1.14.0 のサーバーはそのようなクエリに全行を返すためです。

サーバーが ready でない理由は、`INFO` の readiness reason（v1.13.0 以降）で確認できます。同じリリースで、サーバー情報の結果から取得できます（[クライアントごとの名前](#%E3%82%AF%E3%83%A9%E3%82%A4%E3%82%A2%E3%83%B3%E3%83%88%E3%81%93%E3%82%99%E3%81%A8%E3%81%AE%E5%90%8D%E5%89%8D)を参照）。

Node.js 1.8.0 では、`query` を指定した `facet()` も修正されています。これまではサーバーに存在しない `QUERY` キーワードを送信していました。

## 高度な検索と管理操作

以下の例では、BM25 ソート、HIGHLIGHT、FACET、ランタイム変数、`SYNC` を扱います。

### ソート・ハイライト・あいまい検索・FACET

`_score` でソートすると BM25 の関連度順になります。ハイライトのオプションを渡すとスニペットが返り、FACET メソッドはカラムの値ごとにドキュメント数を数えます。Node.js と Go のタブでは FUZZY も扱います。Python のタブではハイライトと FACET を扱います。

::: code-group

```ts [Node.js]
const ranked = await client.search('articles', 'machine learning', {
  sortColumn: '_score',
  sortDesc: true,
  limit: 10
})

const highlighted = await client.search('articles', 'golang', {
  highlight: {
    openTag: '<strong>',
    closeTag: '</strong>',
    snippetLen: 200,
    maxFragments: 3
  },
  sortColumn: '_score',
  sortDesc: true,
  limit: 10
})

const fuzzy = await client.search('articles', 'machne', {
  fuzzy: 1,
  limit: 10
})

const facets = await client.facet('articles', 'category', {
  query: 'machine learning',
  filters: { status: '1' },
  limit: 10
})
```

```python [Python]
import asyncio
from mygramdb_client import ClientConfig, FacetOptions, MygramClient, SearchOptions

async def main():
    async with MygramClient(ClientConfig(host='localhost', port=11016)) as client:
        res = await client.search_with_highlights(
            'articles',
            'golang',
            SearchOptions(limit=10, sort_column='_score', sort_desc=True),
        )

        facets = await client.facet(
            'articles',
            'category',
            FacetOptions(query='machine learning', filters={'status': '1'}, limit=10),
        )

asyncio.run(main())
```

```go [Go]
ranked, _ := client.Search("articles", "machine learning", mygram.SearchOptions{
	SortColumn: "_score",
	SortDesc:   true,
	Limit:      10,
})
fmt.Println(ranked.TotalCount)

highlighted, _ := client.Search("articles", "golang", mygram.SearchOptions{
	Highlight: &mygram.HighlightOptions{
		OpenTag:      "<strong>",
		CloseTag:     "</strong>",
		SnippetLen:   200,
		MaxFragments: 3,
	},
	SortColumn: "_score",
	SortDesc:   true,
	Limit:      10,
})
if len(highlighted.Results) > 0 {
	fmt.Println(highlighted.Results[0].Snippet)
}

fuzzy, _ := client.Search("articles", "machne", mygram.SearchOptions{
	Fuzzy: 1,
	Limit: 10,
})
fmt.Println(fuzzy.TotalCount)

facets, _ := client.Facet("articles", "category", mygram.FacetOptions{
	Query:   "machine learning",
	Filters: map[string]string{"status": "1"},
	Limit:   10,
})
fmt.Println(facets.Results)
```

:::

### ランタイム変数と SYNC

ランタイム変数を設定し、パターンで取得してから、`SYNC` の開始、状態確認、停止を行います。サーバーに `api.admin_token` を設定した場合は、`MYGRAM_API_ADMIN_TOKEN` に同じ値を設定してください。各クライアントは接続時に認証し、再接続のたびにも認証します。

::: code-group

```ts [Node.js]
const adminToken = process.env.MYGRAM_API_ADMIN_TOKEN
const adminClient = createMygramClient({
  host: 'localhost',
  port: 11016,
  ...(adminToken ? { adminToken } : {})
})
await adminClient.connect()

await adminClient.setVariable('logging.level', 'info')
console.log(await adminClient.showVariables('logging%'))

await adminClient.sync('app_db.articles')
console.log(await adminClient.syncStatus())
await adminClient.syncStop('app_db.articles')
adminClient.disconnect()
```

```python [Python]
import asyncio
import os
from mygramdb_client import ClientConfig, MygramClient

async def main():
    config = ClientConfig(
        host='localhost',
        port=11016,
        admin_token=os.environ.get('MYGRAM_API_ADMIN_TOKEN', ''),
    )
    async with MygramClient(config) as client:
        await client.set_variable('logging.level', 'info')
        print(await client.show_variables('logging%'))

        await client.sync('app_db.articles')
        print(await client.sync_status())
        await client.sync_stop('app_db.articles')

asyncio.run(main())
```

```go [Go]
package main

import (
	"fmt"
	"log"
	"os"

	mygram "github.com/libraz/go-mygram-client"
)

func main() {
	adminToken := os.Getenv("MYGRAM_API_ADMIN_TOKEN")
	client := mygram.NewClientWithConfig(mygram.ClientConfig{
		Host:       "localhost",
		Port:       11016,
		AdminToken: adminToken,
	})
	defer client.Close()
	if err := client.Connect(); err != nil {
		log.Fatal(err)
	}

	if err := client.SetVariable("logging.level", "info"); err != nil {
		log.Fatal(err)
	}
	vars, err := client.ShowVariables("logging%")
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(vars)

	if _, err := client.Sync("app_db.articles"); err != nil {
		log.Fatal(err)
	}
	status, err := client.SyncStatus()
	if err != nil {
		log.Fatal(err)
	}
	fmt.Println(status)
	if _, err := client.SyncStop("app_db.articles"); err != nil {
		log.Fatal(err)
	}
}
```

:::

::: tip Go クライアントの並行利用
Go クライアントは並行利用を想定した実装です。リクエスト単位のキャンセルやタイムアウトが必要な場合は、`SearchContext`、`SearchRawContext`、`SyncContext` などの `context.Context` 付きメソッドを使ってください。
:::

## 機能別の参照先

| 機能 | サーバー側ドキュメント |
|------|------------------------|
| 検索構文、`AND` / `OR` / `NOT` | [クエリ構文](/ja/docs/query-syntax) |
| BM25 `_score` | [クエリガイド - 関連度ソート](/ja/docs/queries#%E9%96%A2%E9%80%A3%E5%BA%A6%E3%82%BD%E3%83%BC%E3%83%88-bm25) |
| HIGHLIGHT | [クエリガイド - ハイライト](/ja/docs/queries#ハイライト) |
| FUZZY | [クエリガイド - あいまい検索](/ja/docs/queries#あいまい検索) |
| FACET | [クエリガイド - FACET 集計](/ja/docs/queries#facet-集計) |
| `SYNC` | [SYNC コマンド](/ja/docs/sync-command) |
| ランタイム変数 | [運用ガイド](/ja/docs/operations) |

## リポジトリ

- [node-mygramdb-client](https://github.com/libraz/node-mygramdb-client)
- [python-mygramdb-client](https://github.com/libraz/python-mygramdb-client)
- [go-mygram-client](https://github.com/libraz/go-mygram-client)
