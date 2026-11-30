---
title: MygramDB HTTP API - RESTful JSON 検索エンドポイント
description: MygramDB の RESTful JSON API リファレンス。検索、カウント、ファセット、ドキュメント GET、/info、Prometheus /metrics、ヘルスプローブ、レプリケーションステータス、CORS、curl/JS/Python のクライアント例。
head:
  - - meta
    - name: keywords
      content: MygramDB HTTP API, REST JSON 検索, /metrics Prometheus, ヘルスチェック, レディネスプローブ, CORS, 検索エンドポイント, MySQL 全文検索 API
---

# HTTP API ガイド

MygramDB は、Web アプリケーションや HTTP クライアントとの統合を容易にする RESTful JSON API を提供します。

::: info TCP API との違い
HTTP API は検索・カウント・ファセット・ドキュメント取得を JSON で扱うための入口です。`SYNC`、`DUMP`、`SET` などの運用コマンドは TCP/CLI 側で実行します。
:::

## 設定

`config.yaml` で HTTP サーバーを有効にします。

```yaml
api:
  tcp:
    bind: "127.0.0.1"
    port: 11016
  admin_token: "replace-with-a-secret"
  http:
    enable: true          # HTTPサーバーを有効化
    bind: "127.0.0.1"     # バインドアドレス（デフォルト: ローカルホストのみ）
    port: 8080            # HTTPポート（デフォルト: 8080）
    max_connections: 10000 # HTTP ワーカー待ちのソケットも含む
    max_body_bytes: 16777216 # リクエスト本文上限（デフォルトは 16 MiB）
    trusted_proxies: []   # X-Forwarded-For を信頼する数値形式のプロキシ IP
    enable_cors: false    # ブラウザ公開時のみ有効化
    cors_allow_origin: "" # enable_cors が true のときは必須
```

::: warning 公開時のセキュリティ
デフォルトでは TCP/HTTP サーバーはループバックにのみバインドします。公開する必要がある場合は `api.tcp.bind` / `api.http.bind` を明示的に設定し、`network.allow_cidrs` で許可 IP を厳密に指定し、MygramDB の前段に TLS/認証付きリバースプロキシ等を配置してください。CORS はデフォルトで無効であり、信頼できる Origin に限定して使用します。
:::

| 設定 | 動作 |
|------|------|
| `api.http.max_connections` | HTTP ワーカーを待つソケットも含めて、受け入れる接続数を制限します。 |
| `api.http.max_body_bytes` | この値を超える POST 本文を、ルーティング前に `413 Payload Too Large` で拒否します。デフォルトは 16 MiB です。 |
| `api.http.trusted_proxies` | `X-Forwarded-For` の送信を許可する、数値形式のプロキシ IP アドレスの許可リストです。 |

`trusted_proxies` のエントリは照合前に正規化されます。そのため、デュアルスタックのリスナーでは IPv4 エントリが `a.b.c.d` と IPv4-mapped IPv6 形式の `::ffff:a.b.c.d` の両方に一致します。MygramDB は、直接の TCP 接続元がこの一覧にある場合だけ `X-Forwarded-For` を信頼し、それ以外のクライアントが付けたヘッダーは無視します。得られたクライアント識別子は TCP と同じ方法で正規化されるため、ACL、レート制限、ログでは両方のプロトコルで同じ識別子が使われます。レート制限のバケットもプロトコル間で共有されます。

同じ HTTP バインドアドレスとポートで別のインスタンスを起動すると、`Bind failed (6000)`（`kNetworkBindFailed`）で起動に失敗します。

::: info 用語補足
**CORS** はブラウザが別ドメインの API を呼ぶための仕組みです。サーバー間通信では通常不要です。ブラウザから直接 MygramDB を呼ぶ場合だけ、信頼できる Origin に限定して有効化してください。
:::

## エンドポイント一覧

| メソッド | パス | 用途 | 管理トークン（`api.admin_token`） | 詳細 |
|----------|------|------|------------------------------------|------|
| POST | `/tables/{identity}/search` | 全文検索 | 使用しない | [POST /tables/{identity}/search](#post-tables-identity-search) |
| POST | `/tables/{identity}/count` | 一致件数のカウント | 使用しない | [POST /tables/{identity}/count](#post-tables-identity-count) |
| POST | `/tables/{identity}/facet` | カラムのファセットバケット | 使用しない | [POST /tables/{identity}/facet](#post-tables-identity-facet) |
| GET | `/tables/{identity}/{primary_key}` | ドキュメントを 1件取得 | 使用しない | [GET /tables/{identity}/{primary_key}](#get-tables-identity) |
| GET | `/info` | JSON 形式の統計 | 使用しない | [GET /info](#get-info) |
| GET | `/metrics` | Prometheus メトリクス | 任意（レプリケーションメトリクスの取得に必要） | [GET /metrics](#get-metrics) |
| GET | `/health` | ロードバランサー用チェック | 使用しない | [GET /health](#get-health) |
| GET | `/health/live` | ライブネスプローブ | 使用しない | [GET /health/live](#get-health-live) |
| GET | `/health/ready` | レディネスプローブ | 任意（レプリケーションのエラーカウンタの取得に必要） | [GET /health/ready](#get-health-ready) |
| GET | `/health/detail` | 詳細な監視スナップショット | 任意（レプリケーションの詳細の取得に必要） | [GET /health/detail](#get-health-detail) |
| POST | `/optimize` | ポスティングリストの最適化 | 必須 | [POST /optimize](#post-optimize) |
| GET | `/config` | 機密値を伏せた設定サマリ | 必須 | [GET /config](#get-config) |
| GET | `/replication/status` | MySQL レプリケーションステータス | 必須 | [GET /replication/status](#get-replication-status) |

「必須」と「任意」は `api.admin_token` が空でない場合にだけ当てはまります。トークンがなければ、これらのルートは公開されます。すべてのルートが `network.allow_cidrs` の許可リストの対象です。HTTP ではこの確認が、リクエストヘッダーの解析後、本文の読み取り前に行われます。許可されない接続元には本文を読まずに `403` を返しますが、確認が済むまでは接続枠を使用します。HTTP ソケットを受け付ける時点で拒否する仕組みではありません。

ハンドラーが生成するレスポンスは、`Content-Type: application/json` の JSON です。ただし `/metrics` は Prometheus テキストを返します。CORS プリフライトの `OPTIONS` リクエストは、本文なしの `204 No Content` を返します。

テーブルルートは、単一の識別子セグメント `/tables/{identity}` を使います。`{identity}` は DB 修飾名 `` `database.table` `` です。たとえば `app_db` データベースの `articles` テーブルは `/tables/app_db.articles` と指定します。設定されているデータベースが 1つだけの場合は、修飾なしのテーブル名も、そのデータベースに解決されます（`/tables/articles`）。修飾が必要になるのは、2つ以上のデータベースにまたがる構成だけです。この構成で修飾なしの名前を指定すると、曖昧として `404 Not Found` と `error_code: 4007` で拒否されます。

::: tip identity の考え方
`identity` は「検索対象テーブルを一意に表す名前」です。単一 DB では `articles`、複数 DB では `app_db.articles` のように指定します。
:::

v1.7.0 で旧ルートの `/{table}/search`、`/{table}/count`、`/{table}/{primary_key}` は削除されました。テーブル操作はすべて `/tables/{identity}/...` を使ってください。

パスはルーティング前にパーセントデコードされます。ドキュメント GET ルートは手動でディスパッチするため、デコード後のパスが 256 バイトを超えても（URI の上限までは）ハンドラーに到達します。主キーの `%2F` は `/` として利用できます。

POST の設定は JSON 本文に指定してください。クエリ文字列のパラメータは無視されます。不正な JSON 構文、または配列・オブジェクトの入れ子が 32 階層を超える JSON 本文は、`error_code: 3000` を含む `400 Bad Request` になります。`HEAD` リクエストは対応する `GET` ハンドラーで処理します。

HTTP API は検索、カウント、ドキュメント取得、ヘルス、メトリクス、レプリケーションステータス、機密値を伏せた設定の参照、`POST /optimize` を公開します。`SET`、`SHOW VARIABLES`、`SYNC`、`DUMP` は TCP/CLI コマンドであり、HTTP ルートはありません。

## 検索・読み取りエンドポイント

これらのルートは、`{identity}` で指定した 1つのテーブルを対象にします。テーブルに対するチェックは[エラーハンドリング](#%E3%82%A8%E3%83%A9%E3%83%BC%E3%83%8F%E3%83%B3%E3%83%88%E3%82%99%E3%83%AA%E3%83%B3%E3%82%AF%E3%82%99)で説明しています。

### POST /tables/{identity}/search

フィルタとページネーションを使用した全文検索。

**リクエスト:**

```http
POST /tables/app_db.threads/search HTTP/1.1
Content-Type: application/json

{
  "q": "breaking news AND tech",
  "mode": "boolean",
  "filters": {
    "status": 1,
    "category": "tech"
  },
  "limit": 50,
  "offset": 0
}
```

**リクエストボディパラメータ:**

| フィールド | 型 | 必須 | 説明 |
|-----------|-----|------|------|
| `q` | string | いいえ | 検索テキスト。`mode` が `"boolean"` でない限りリテラルとして扱う。省略すると検索テキストなしのクエリになり、`filters` で絞り込んだうえで、インデックス済みの全行が対象になる |
| `mode` | string | いいえ | `"literal"`（デフォルト）または `"boolean"`。`q` を省略しても検証される |
| `filters` | object | いいえ | スカラー値、または `{ "op": "...", "value": ... }` 形式のフィルタ条件 |
| `limit` | integer | いいえ | 返す最大結果数（デフォルト: `api.default_limit`。設定しなければ 100、最大: 1000） |
| `offset` | integer | いいえ | スキップする結果数（デフォルト: 0、範囲: 0-4294967295） |
| `sort` | object | いいえ | ソート設定（例: `{"column": "_score", "order": "DESC"}`）。デフォルトは主キーの `DESC` |
| `highlight` | object | いいえ | ハイライト設定（下記参照）。指定すると各結果に `highlight` スニペット文字列が付きます |
| `fuzzy` | integer | いいえ | あいまい検索の編集距離（`1` または `2`） |

`api.default_limit` には 5 から 1000 を指定できます。リクエストの `limit` は 1 から 1000 の整数で指定します。1000 を超える値は `400 Bad Request` と `error_code: 3000` になり、整数以外の値と 1 未満の値は `error_code: 3008` で拒否されます。`offset` が 0 から 4294967295 の整数でない場合は `error_code: 3009` になります。

**ソート設定:**

| フィールド | 型 | 必須 | デフォルト | 説明 |
|-----------|-----|------|-----------|------|
| `column` | string | いいえ | 主キー | ソートするカラム。`_score`、フィルタカラム、主キーのカラムのいずれか |
| `order` | string | いいえ | `DESC` | `"ASC"` または `"DESC"`（大文字小文字は区別しません） |

カラム名を指定する場合は、たとえば `{ "sort": { "column": "created_at", "order": "DESC" } }` のように指定します。

`q` を指定していて、中身が空または Unicode 空白だけの場合は拒否されます（下のエラー例を参照）。検索テキストなしで検索するときは、フィールド自体を省略してください。

`q` がない場合、次の 3つの句は拒否されます。チェックはこの順に行われます。

| 句 | ステータス | `error` | `error_code` |
|----|-----------|---------|--------------|
| `highlight` | 400 | `HIGHLIGHT requires search text` | 3000 |
| `fuzzy` | 400 | `FUZZY requires search text` | 3000 |
| `sort.column` が `"_score"` | 400 | `SORT _score requires search text` | 3007 |

### リテラル検索と Boolean 検索

HTTP では、デフォルトで `q` をリテラルな検索テキストとして扱います。たとえば `AND` や `LIMIT` は演算子や制御句ではなく、通常の検索語です。Boolean 式を送るときだけ、`"mode": "boolean"` を明示してください。

```json
{
  "q": "tech AND (AI OR machine learning) NOT old",
  "mode": "boolean",
  "limit": 50
}
```

**Boolean クエリ構文（`mode: "boolean"`）:**

| 構文 | `q` の例 | 補足 |
|------|----------|------|
| シンプル検索 | `"keyword"` | |
| 引用符付きフレーズ | `"\"breaking news\""` | 語句の並びを保ったフレーズを検索します |
| AND | `"tech AND AI AND machine learning"` | |
| OR | `"(mysql OR mariadb) AND performance"` | |
| NOT | `"news NOT sports"` | |
| AND NOT | `"news AND NOT sports"` | 同じ除外条件です |
| 組み合わせ | `"tech AND AI NOT old"` | |

`limit`、`offset`、`sort`、`filters`、`highlight`、`fuzzy` は JSON フィールドで指定してください。`q` にこれらの制御句は書けません。リテラルモードでは `LIMIT` や `SORT` のような文字列も検索テキストの一部として扱われます。

各フィルタはスカラー値（デフォルトでは等価比較）または演算子オブジェクトで指定できます。オブジェクト形式では、`IS NULL` と `IS NOT NULL` を除くすべての演算子で `value` が必須です。`op` は省略すると `EQ` になります。指定する場合、`op` は文字列でなければなりません。

```json
{
  "filters": {
    "price": { "op": "GTE", "value": 100 },
    "status": { "op": "EQ", "value": "active" }
  }
}
```

利用できる演算子は `EQ`、`NE`、`GT`、`GTE`、`LT`、`LTE` です（記号形式も利用できます）。`op` が文字列でない場合は `400 Bad Request` と `error_code: 3006`（`kQueryInvalidFilter`）になります。符号なし JSON 整数は 64 ビット値のまま扱われるため、`INT64_MAX` を超える符号なし `BIGINT` もラップアラウンドせず比較されます。

カラムに値があるかどうかを調べるには、`value` を付けずに `IS NULL` または `IS NOT NULL` を指定します。

```json
{
  "filters": {
    "archived_at": { "op": "IS NULL" },
    "category": { "op": "IS NOT NULL" }
  }
}
```

演算子は大文字小文字を区別せず、単語の間にはスペースをちょうど 1つ入れ、前後には入れません。`"IS  NULL"`、`" IS NULL"`、`"ISNULL"` は `3006` と `Invalid filter operator: <op>` を返します。これらの演算子に `value` キーを付けると、`null` であっても `3006` と `Filter operator IS NULL does not take a value for column: <col>` を返します（`IS NOT NULL` のときはメッセージ中の演算子名が `IS NOT NULL` になります）。それ以外の演算子で `value` がない場合は、`3006` と `Missing filter value for column: <col>` を返します。`IS NULL` は、そのカラムに保存された値がない行に一致します。ロード時にカラムの型へ変換できなかった値も含みます。`IS NOT NULL` は残りの行に一致します。設定済みのフィルタカラムではない名前に対しては、`IS NULL` がすべての行に、`IS NOT NULL` がどの行にも一致しません。TCP と共通のフィルタ句は[クエリ構文](/ja/docs/query-syntax)で説明しています。

フィルタ条件の形式:

| 形式 | フィールド | 意味 |
|------|-----------|------|
| `"col": <scalar>` | なし | 等価比較（`EQ`） |
| `"col": { "op": "...", "value": ... }` | `op`（string、デフォルト `EQ`）、`value`（スカラー） | `EQ`、`NE`、`GT`、`GTE`、`LT`、`LTE` による比較。`value` は必須 |
| `"col": { "op": "IS NULL" }` | `op` のみ | カラムに保存された値がない |
| `"col": { "op": "IS NOT NULL" }` | `op` のみ | カラムに保存された値がある |

`filters` の上限:

| ルール | 上限 | エラー |
|--------|------|--------|
| 条件の数 | 64 | `3000` |
| 値の型 | 文字列、整数、浮動小数点数、真偽値 | `3006` |
| 値の長さ | 1024 バイト | `3006` |
| カラムあたりの条件数 | 1（`filters` は JSON オブジェクト） | 表現できない |

文字列以外の値は、比較の前に文字列へ変換されます。真偽値は `"1"` と `"0"` になります。1つのカラムに複数の条件を課すには、TCP の `FILTER` 句を使ってください。

Boolean モードでは TCP API と同じ Unicode 空白のトークナイザーを使います。たとえば全角スペース（U+3000）は ASCII のスペースと同じく語の区切りになります。

**レスポンス (200 OK):**

```json
{
  "count": 2,
  "limit": 50,
  "offset": 0,
  "results": [
    {
      "primary_key": "article_101",
      "filters": {
        "status": 1,
        "category": "tech"
      }
    },
    {
      "primary_key": "article_205",
      "filters": {
        "status": 1,
        "category": "tech"
      }
    }
  ]
}
```

**レスポンスフィールド:**

| フィールド | 型 | 有無 | 説明 |
|-----------|-----|------|------|
| `count` | integer | 常に含まれる | ページネーション前の一致総数（上位 N 件の最適化が適用された場合はその総数） |
| `limit` | integer | 常に含まれる | 実際に適用された `limit` |
| `offset` | integer | 常に含まれる | 実際に適用された `offset` |
| `results` | array | 常に含まれる | 一致したドキュメント。読み込みに失敗したドキュメントは除かれるため、`count` が `limit` より大きくても件数が `limit` より少ないことがあります |
| `results[].primary_key` | string | 常に含まれる | ドキュメントの主キー |
| `results[].filters` | object | ドキュメントにフィルタ値が 1つ以上ある場合だけ | フィルタカラムの値。値がない場合は `null` |
| `results[].highlight` | string | リクエストに `highlight` を指定した場合だけ | スニペット。ドキュメントに保存されたテキストがない場合は `""` |

**エラーレスポンス (400 Bad Request)（`q` が空、または空白だけの場合）:**

```json
{
  "error": "Field 'q' must be non-empty",
  "error_code": 3000
}
```

`/count` と `/facet` も、このような `q` に対して同じエラーを返します。

**エラーレスポンス (500 Internal Server Error):**

```json
{
  "error": "Internal server error",
  "error_code": 5
}
```

**ハイライト設定:**

| フィールド | 型 | デフォルト | 説明 |
|-----------|-----|-----------|------|
| `open_tag` | string | `<em>` | ハイライトする語句の開始タグ |
| `close_tag` | string | `</em>` | ハイライトする語句の終了タグ |
| `snippet_length` | integer | 100 | スニペットあたりの最大コードポイント数（1-10,000） |
| `max_fragments` | integer | 3 | スニペットフラグメントの最大数（1-100） |

**ハイライト付き検索の例:**

```http
POST /tables/app_db.articles/search HTTP/1.1
Content-Type: application/json

{
  "q": "機械学習",
  "highlight": {
    "open_tag": "<strong>",
    "close_tag": "</strong>",
    "snippet_length": 150,
    "max_fragments": 5
  },
  "sort": {"column": "_score", "order": "DESC"},
  "limit": 10
}
```

### POST /tables/{identity}/count

全文クエリと任意のフィルタに一致するドキュメント数をカウントします。COUNT は合計件数のみを返します。

**リクエストボディパラメータ:**

| フィールド | 型 | 必須 | 説明 |
|-----------|-----|------|------|
| `q` | string | いいえ | 検索テキスト。扱いは `/search` と同じです。省略すると、`filters` を通過するインデックス済みの全行が対象になります |
| `mode` | string | いいえ | `"literal"`（デフォルト）または `"boolean"`。`/search` と同じです |
| `filters` | object | いいえ | フィルタ条件。`/search` と同じです |

`limit`、`offset`、`sort`、`highlight`、`fuzzy` は検索専用の機能であり、このエンドポイントでは `400` と `error_code: 3000` で拒否されます。

**リクエスト:**

```http
POST /tables/app_db.threads/count HTTP/1.1
Content-Type: application/json

{
  "q": "breaking news AND tech",
  "mode": "boolean",
  "filters": {
    "status": 1
  }
}
```

**レスポンス (200 OK):**

```json
{
  "count": 42
}
```

### POST /tables/{identity}/facet

カラムのファセットバケットを返します。クエリとフィルタでスコープを限定することもできます。

**リクエストボディパラメータ:**

| フィールド | 型 | 必須 | 説明 |
|-----------|----|------|------|
| `column` | string | はい | 集計対象のフィルタカラム |
| `q` | string | いいえ | ファセット対象を絞る検索クエリ。省略するとインデックス済みの全行の値を一覧します。空または空白だけの `q` は `400` と `error_code: 3000` になります |
| `mode` | string | いいえ | `q` の `"literal"`（デフォルト）または `"boolean"` |
| `filters` | object | いいえ | 追加のフィルタ条件 |
| `limit` | integer | いいえ | 返すファセットバケット数の上限（1-1000、デフォルト: `api.default_limit`） |
| `offset` | integer | いいえ | スキップするファセットバケット数（デフォルト: 0） |

`sort`、`highlight`、`fuzzy` は FACET ではサポートされず、指定するとエラーになります。FACET のカラム名の構文が不正な場合は `400 Bad Request` と `error_code: 3000` を返します。名前の形式が正しくても、設定済みのフィルタカラムがなければ `400` と `error_code: 4000` を返します。

**リクエスト:**

```http
POST /tables/app_db.articles/facet HTTP/1.1
Content-Type: application/json

{
  "column": "category",
  "q": "database OR mysql",
  "mode": "boolean",
  "filters": {
    "status": 1
  },
  "limit": 2
}
```

**レスポンス (200 OK):**

```json
{
  "column": "category",
  "count": 2,
  "total_count": 17,
  "facets": [
    {"value": "tech", "count": 15},
    {"value": "ops", "count": 7}
  ]
}
```

**レスポンスフィールド:**

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `column` | string | ファセットのカラム |
| `count` | integer | このページで返したファセット値の数 |
| `total_count` | integer | `limit` と `offset` の適用前にある異なる値の総数。ページ数の計算に使います |
| `facets` | array | `{ "value": ..., "count": ... }` の配列。異なる値ごとに 1件で、その件数を持ちます |

### GET /tables/{identity}/{primary_key}

主キーで単一のドキュメントを取得します。

**リクエスト:**

```http
GET /tables/app_db.threads/thread_12345 HTTP/1.1
```

**レスポンス (200 OK):**

```json
{
  "primary_key": "thread_12345",
  "filters": {
    "status": 1,
    "user_id": 42
  }
}
```

| フィールド | 型 | 有無 | 説明 |
|-----------|-----|------|------|
| `primary_key` | string | 常に含まれる | ドキュメントの主キー |
| `filters` | object | ドキュメントにフィルタ値がない場合は省略 | 設定済みのフィルタ値 |

元のドキュメント本文やハイライト付きスニペットは返しません。スニペットが必要な場合は `POST /tables/{identity}/search` に `highlight` を指定してください。

**エラーレスポンス (404 Not Found):**

```json
{
  "error": "Document not found",
  "error_code": 4004
}
```

その他のエラー:

| ステータス | `error_code` | 条件 |
|-----------|--------------|------|
| 404 | 4007 | テーブル識別子を解決できない（複数 DB 構成で修飾なしの名前を指定した場合を含む） |
| 503 | 6028 | サーバーがダンプをロード中 |
| 503 | 6029 | テーブルが同期中、またはまだ初期データがない |

## ヘルス・監視エンドポイント

統計、メトリクス、プローブです。`/health`、`/health/live`、`/health/ready` はレート制限の対象外です。

### GET /info

サーバー情報と詳細統計をセクションごとにまとめて返します。

::: info /info の用途
`/info` は人が読んだり、簡単な監視スクリプトから JSON として扱ったりする用途に向いています。Prometheus/Grafana で継続監視する場合は `/metrics` を使ってください。
:::

**リクエスト:**

```http
GET /info HTTP/1.1
```

**レスポンス (200 OK):**

```json
{
  "server": "MygramDB",
  "version": "1.14.0",
  "uptime_seconds": 3600,
  "total_requests": 15000,
  "total_commands_processed": 15000,
  "memory": {
    "used_memory_bytes": 524288000,
    "used_memory_human": "500.00 MB",
    "peak_memory_bytes": 629145600,
    "peak_memory_human": "600.00 MB",
    "used_memory_index": "400.00 MB",
    "used_memory_documents": "100.00 MB",
    "total_system_memory": 17179869184,
    "total_system_memory_human": "16.00 GB",
    "available_system_memory": 9126805504,
    "available_system_memory_human": "8.50 GB",
    "system_memory_usage_ratio": 0.47,
    "process_rss": 545259520,
    "process_rss_human": "520.00 MB",
    "process_rss_peak": 629145600,
    "process_rss_peak_human": "600.00 MB",
    "memory_health": "HEALTHY"
  },
  "index": {
    "total_documents": 1000000,
    "total_terms": 1500000,
    "total_postings": 5000000,
    "avg_postings_per_term": 3.33,
    "delta_encoded_lists": 1200000,
    "roaring_bitmap_lists": 300000
  },
  "tables": {
    "app.products": {
      "documents": 500000,
      "terms": 800000,
      "postings": 2500000,
      "ngram_size": 2,
      "memory_bytes": 262144000,
      "memory_human": "250.00 MB"
    },
    "app.users": {
      "documents": 500000,
      "terms": 700000,
      "postings": 2500000,
      "ngram_size": 1,
      "memory_bytes": 262144000,
      "memory_human": "250.00 MB"
    }
  }
}
```

**レスポンスフィールド:**

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `server` | string | サーバー名（MygramDB） |
| `version` | string | サーバーバージョン |
| `uptime_seconds` | integer | サーバー稼働時間（秒） |
| `total_requests` | integer | 処理されたリクエストの総数 |
| `total_commands_processed` | integer | 処理されたコマンドの総数 |
| **メモリ（アプリケーション）** | | |
| `memory.used_memory_bytes` | integer | 現在のメモリ使用量（バイト）（インデックス + ドキュメント） |
| `memory.used_memory_human` | string | 人間が読みやすい形式の現在のメモリ使用量 |
| `memory.peak_memory_bytes` | integer | ピーク時のメモリ使用量（バイト） |
| `memory.peak_memory_human` | string | 人間が読みやすい形式のピークメモリ使用量 |
| `memory.used_memory_index` | string | インデックスが使用しているメモリ |
| `memory.used_memory_documents` | string | ドキュメントストアが使用しているメモリ |
| **メモリ（システム）** | | |
| `memory.total_system_memory` | integer | 物理 RAM 総容量（バイト） |
| `memory.total_system_memory_human` | string | 人間が読みやすい形式のシステムメモリ総容量 |
| `memory.available_system_memory` | integer | 利用可能な物理 RAM（バイト） |
| `memory.available_system_memory_human` | string | 人間が読みやすい形式の利用可能メモリ |
| `memory.system_memory_usage_ratio` | number | システム全体のメモリ使用率（0.0-1.0） |
| **メモリ（プロセス）** | | |
| `memory.process_rss` | integer | プロセス RSS（使用中の物理メモリ）（バイト） |
| `memory.process_rss_human` | string | 人間が読みやすい形式のプロセス RSS |
| `memory.process_rss_peak` | integer | プロセス開始以降の RSS ピーク値（バイト） |
| `memory.process_rss_peak_human` | string | 人間が読みやすい形式の RSS ピーク値 |
| **メモリ（ヘルス）** | | |
| `memory.memory_health` | string | メモリヘルスステータス（HEALTHY/WARNING/CRITICAL/UNKNOWN） |
| **インデックス（集計）** | | |
| `index.total_documents` | integer | 全テーブルのドキュメント総数 |
| `index.total_terms` | integer | ユニーク語句の総数 |
| `index.total_postings` | integer | ポスティングの総数 |
| `index.avg_postings_per_term` | number | 語句あたりの平均ポスティング数 |
| `index.delta_encoded_lists` | integer | Delta 圧縮を使用しているポスティングリスト数 |
| `index.roaring_bitmap_lists` | integer | Roaring Bitmap を使用しているポスティングリスト数 |
| **テーブル（テーブルごと）** | | |
| `tables.<name>.documents` | integer | テーブル内のドキュメント数 |
| `tables.<name>.terms` | integer | テーブル内の語句数 |
| `tables.<name>.postings` | integer | テーブル内のポスティング数 |
| `tables.<name>.ngram_size` | integer | テーブルの N-gram サイズ |
| `tables.<name>.memory_bytes` | integer | テーブルのメモリ使用量（バイト） |
| `tables.<name>.memory_human` | string | 人間が読みやすい形式のテーブルメモリ使用量 |
| `cache` | object | 読み取り専用のクエリキャッシュ統計です。キャッシュが無効なときは `{"enabled": false}` だけになります |

`tables` のキーは各テーブルの `<database>.<table>` 形式の識別名です。統計をまだ取得できないテーブルは含まれません。

一部のフィールドは、サーバーが値を取得できたときだけ含まれます。システムメモリのフィールド（`total_system_memory` から `system_memory_usage_ratio` まで）、`process_rss*` のフィールド、語句が 1 つ以上あるときの `index.avg_postings_per_term` です。

**メモリヘルスステータス:**

| ステータス | 意味 |
|-----------|------|
| `HEALTHY` | システムメモリの 20% 超が利用可能 |
| `WARNING` | システムメモリの 10-20% が利用可能 |
| `CRITICAL` | システムメモリの 10% 未満が利用可能（OPTIMIZE は拒否されます） |
| `UNKNOWN` | ステータスを判定できない |

JSON を扱える監視ツールは、このエンドポイントをそのまま利用できます。

### GET /metrics

監視とアラーティングのための Prometheus Exposition Format 形式のメトリクスエンドポイント。

::: info 用語補足
**Prometheus Exposition Format** は、Prometheus がメトリクスを収集するためのテキスト形式です。値だけでなく、Counter/Gauge などの型やラベルを持てるため、Grafana などで時系列として扱いやすくなります。
:::

**リクエスト:**

```http
GET /metrics HTTP/1.1
```

**レスポンス (200 OK):**

```text
# HELP mygramdb_server_info MygramDB server information
# TYPE mygramdb_server_info gauge
mygramdb_server_info{version="1.14.0"} 1

# HELP mygramdb_server_uptime_seconds Server uptime in seconds
# TYPE mygramdb_server_uptime_seconds counter
mygramdb_server_uptime_seconds 3600

# HELP mygramdb_memory_used_bytes Current memory usage in bytes
# TYPE mygramdb_memory_used_bytes gauge
mygramdb_memory_used_bytes{type="index"} 419430400
mygramdb_memory_used_bytes{type="documents"} 104857600
mygramdb_memory_used_bytes{type="total"} 524288000

# HELP mygramdb_memory_health_status Memory health status (0=UNKNOWN, 1=HEALTHY, 2=WARNING, 3=CRITICAL)
# TYPE mygramdb_memory_health_status gauge
mygramdb_memory_health_status 1

# HELP mygramdb_index_documents_total Total number of documents in the index
# TYPE mygramdb_index_documents_total gauge
mygramdb_index_documents_total{table="products"} 500000
mygramdb_index_documents_total{table="users"} 500000

# HELP mygramdb_command_total Total number of commands executed by type
# TYPE mygramdb_command_total counter
mygramdb_command_total{command="search"} 10000
mygramdb_command_total{command="count"} 2000
mygramdb_command_total{command="get"} 3000
```

**Content-Type**: `text/plain; version=0.0.4; charset=utf-8`

**メトリクスカテゴリ:**

| カテゴリ | 説明 |
|----------|------|
| **サーバーメトリクス** | サーバーバージョン、稼働時間、処理されたコマンド数 |
| **コマンド統計** | コマンドタイプ別の実行回数（search、count、get、info など） |
| **メモリメトリクス** | アプリケーションメモリ（index/documents）、システムメモリ、プロセス RSS、ヘルスステータス |
| **インデックスメトリクス** | ドキュメント数、語句数、ポスティング数、最適化ステータス（`table` ラベル付きテーブル別） |
| **クライアントメトリクス** | 現在の接続数、累計接続数 |
| **レプリケーションメトリクス** | レプリケーションステータス、処理イベント数、操作別カウンタ（MySQL ビルドのみ） |

**メトリクスタイプ:**

- **Counter**: 単調増加する値（例: `mygramdb_command_total`）
- **Gauge**: 増減する値（例: `mygramdb_memory_used_bytes`）

**Prometheus スクレイプ設定:**

```yaml
scrape_configs:
  - job_name: 'mygramdb'
    scrape_interval: 15s
    authorization:
      type: Bearer
      credentials_file: /run/secrets/mygramdb_admin_token
    static_configs:
      - targets: ['localhost:8080']
        labels:
          environment: 'production'
```

`api.admin_token` を設定している場合、Prometheus が `mygramdb_replication_*` メトリクスを取得するにはトークンが必要です。`credentials_file` のファイルにはトークンだけを保存し、アクセスを制限してください。認証情報が受理されない場合も `/metrics` は公開されたままですが、HELP / TYPE 行を含むレプリケーションメトリクス全体を省略します。

**主要機能:**

- **標準 Prometheus 形式**: すべての Prometheus ベースの監視スタックと互換性あり
- **多次元メトリクス**: ラベルによるグルーピング（例: `table`、`command`、`status`）
- **メモリヘルストラッキング**: アラーティング用の数値ステータス値（1=HEALTHY、2=WARNING、3=CRITICAL）
- **テーブル別メトリクス**: テーブル名ごとに分類されたインデックス統計
- **後方互換性**: 既存の `/info` エンドポイントは変更なし

**/info との比較:**

| 機能 | `/info` | `/metrics` |
|------|---------|------------|
| フォーマット | JSON | Prometheus テキスト |
| 用途 | 一般的な監視、デバッグ | Prometheus/Grafana 統合 |
| メトリクスタイプ | 汎用的な値 | 型付きメトリクス（Counter/Gauge） |
| 多次元対応 | 限定的 | 完全なラベルサポート |
| 互換性 | 任意の HTTP クライアント | Prometheus エコシステム |

両方のエンドポイントにはサーバー状態、メモリヘルス、インデックス統計が含まれますが、項目と詳細度は異なります。レプリケーション系列は `/metrics` でのみ取得でき、`api.admin_token` を設定している場合は有効な Bearer トークンが必要です。Prometheus 連携には `/metrics` を、一般的な監視や人間が読みやすい出力には `/info` を使ってください。

### GET /health

ロードバランサーと監視用のヘルスチェックエンドポイント。

**リクエスト:**

```http
GET /health HTTP/1.1
```

**レスポンス (200 OK):**

```json
{
  "status": "ok",
  "timestamp": 1699000000
}
```

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `status` | string | 常に `"ok"` |
| `timestamp` | integer | Unix 秒 |

### GET /health/live

ライブネスプローブです。HTTP サーバープロセスが稼働していれば、ロード中やレプリケーションの縮退中でも `200 OK` を返します。

```json
{ "status": "alive", "timestamp": 1699000000 }
```

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `status` | string | 常に `"alive"` |
| `timestamp` | integer | Unix 秒 |

### GET /health/ready

トラフィック制御用のレディネスプローブです。次の条件がすべて満たされる場合だけ `200 OK` を返します。

- 設定済みのすべてのテーブルで初期データの読み込みが完了し、サーバーがロード中ではない。
- `SYNC` が実行中ではない。
- 設定済みのレプリケーションを利用できる。

満たされない場合は `503 Service Unavailable` を返します。テーブル読み取りルート（`search`、`count`、`facet`、ドキュメント GET）も、対象テーブルの同期中は `503` を返します。

```json
{
  "loading": false,
  "data_initialized": true,
  "replication_running": true,
  "replication_starting": false,
  "replication_paused_for_dump": false,
  "sync_in_progress": false,
  "replication_last_error": "",
  "replication_last_error_code": 0,
  "replication_crc_errors": 0,
  "replication_schema_incompatible": false,
  "replication_last_applied_unixtime": 1699000000,
  "replication_seconds_since_last_applied": 2,
  "status": "ready",
  "timestamp": 1699000002
}
```

| フィールド | 型 | 有無 | 説明 |
|-----------|-----|------|------|
| `loading` | boolean | 常に含まれる | ダンプのロード中 |
| `data_initialized` | boolean | 常に含まれる | 設定済みのすべてのテーブルで初期データを読み込み済み |
| `status` | string | 常に含まれる | `"ready"` または `"not_ready"` |
| `timestamp` | integer | 常に含まれる | Unix 秒 |
| `reason` | string | `status` が `"not_ready"` のときだけ | 最初に該当した条件を表す固定の文字列（下記参照） |
| `sync_in_progress` | boolean | レプリケーションを設定した MySQL ビルド | `SYNC` を実行中 |
| `replication_running` | boolean | レプリケーションを設定した MySQL ビルド | レプリケーションを利用できる。開始中、ダンプや `SYNC` による一時停止中も `true` のまま |
| `replication_starting` | boolean | レプリケーションを設定した MySQL ビルド | レプリケーションを開始中 |
| `replication_paused_for_dump` | boolean | レプリケーションを設定した MySQL ビルド | ダンプのためにレプリケーションを一時停止中 |
| `replication_last_error` | string | レプリケーションを設定した MySQL ビルド | 直近のエラーコードの説明。エラーがなければ `""` |
| `replication_last_error_code` | integer | レプリケーションを設定した MySQL ビルド | 直近のエラーコード。エラーがなければ `0` |
| `replication_last_applied_unixtime` | integer | レプリケーションを設定した MySQL ビルド | 最後に適用したイベントの Unix 時刻 |
| `replication_seconds_since_last_applied` | integer | レプリケーションを設定した MySQL ビルド | 最後にイベントを適用してからの経過秒数 |
| `replication_crc_errors` | integer | レプリケーションを設定した MySQL ビルドで、管理トークンが受理された場合 | CRC エラー数 |
| `replication_schema_incompatible` | boolean | レプリケーションを設定した MySQL ビルドで、管理トークンが受理された場合 | スキーマの非互換によりレプリケーションが停止している |

`replication_*` フィールドの一覧は[ルート仕様](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#get-healthready)を参照してください。

`status` が `"not_ready"` のときは、本文に `reason` も含まれます。最初に該当した条件を表す固定の文字列です。テーブルの初回データ読み込みが済んでいない場合は、レプリケーション関連の理由より先に、次のいずれかが報告されます。

| `reason` | 条件 |
|----------|------|
| `Initial load failed and needs operator action` | 自動ロードが成功しないまま終了したテーブルがある |
| `Initial load failed and will be retried` | 初期データが不完全で、自動ローダーがバックオフ中、またはメモリ不足やワーカースレッド不足による拒否の後で待機している |
| `Initial load is in progress` | 初期データが不完全で、自動ローダーが動作中 |
| `Initial data has not been loaded` | 初期データが不完全で、自動ロードが動作していない |

それ以外の理由には、ダンプのロード（`Server is loading`）、`SYNC`（`SYNC is in progress`）、レプリケーションの障害があります。全一覧と優先順位は[ルート仕様](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#get-healthready)にあります。

`/health`、`/health/live`、`/health/ready` はレート制限の対象外であるため、プローブに `429` を返しません。詳細なスナップショットを構築する `/health/detail` は引き続きレート制限の対象です。

::: tip live と ready の使い分け
Kubernetes では `/health/live` を Liveness Probe、`/health/ready` を Readiness Probe に使ってください。`live` は「プロセスを再起動すべきか」、`ready` は「検索トラフィックを流してよいか」を見るためのものです。
:::

::: warning トラフィックはレディネスで制御する
ポートが開いていても、サーバーがクエリに答えられるとは限りません。コンテナのヘルスチェックは通常 `/health/live` を確認しますが、これはデータの読み込み中でも `200` を返します。`/health/ready` が `200` を返してから、そのインスタンスにトラフィックを流してください。
:::

### GET /health/detail

詳細な監視スナップショットです。`"status": "healthy"` または `"status": "degraded"` を含む `200 OK` を返します。ロードバランサーのレディネス判定には、このエンドポイントではなく `/health/ready` を使ってください。

`status` が `"healthy"` になるのは、`/health/ready` が ready を返す場合だけで、それ以外は `"degraded"` です。degraded の本文には、`/health/ready` と同じ文字列の `reason` が含まれます。自動の初期ロード中は、初期化されていないテーブルがある間、最上位の `status` は `"degraded"` になります。一方、`components.server.status` は `"ready"`、`components.server.loading` は `false` のままです。この 2つのフィールドが表すのは、ダンプのロードだけです。

このルートは公開されていますが、`api.admin_token` が設定されている場合、`current_gtid`、`processed_events`、`queue_size`、`crc_errors`、`schema_incompatible` を返すのは、有効な `Authorization: Bearer <token>` を付けたリクエストだけです。`/health/ready` も、管理トークンが受理されない場合は `replication_crc_errors` と `replication_schema_incompatible` を省略します。

`/health/ready` と `/health/detail` は、生の MySQL エラー文字列ではなく、エラーコードの説明を返します。`SYNC` 中は、binlog コンポーネントが切断とは別に、同期による一時停止を報告します。`/health`、`/health/live`、`/health/ready` を含め、すべての HTTP ルートが CIDR 許可リストの対象です。

## 管理エンドポイント

`api.admin_token` が空でない場合、これらのルートには管理トークンが必要です。トークンをアクセス許可の条件にする HTTP ルートは、`GET /config`、`GET /replication/status`、`POST /optimize` の 3つだけです。`GET /health/ready`、`GET /health/detail`、`GET /metrics` は同じ認証情報を確認し、保護されたレプリケーション情報を表示するかどうかを決めますが、ルート自体は誰にでも公開されています。

### POST /optimize

1つのテーブル、または設定済みの全テーブルのポスティングリストを最適化します。JSON オブジェクトに任意の修飾済み `table` 名を指定します。空のオブジェクトは全テーブルを対象にします。

**リクエストボディパラメータ:**

| フィールド | 型 | 必須 | 説明 |
|-----------|-----|------|------|
| `table` | string | いいえ | 最適化する修飾済みテーブル名。省略すると設定済みの全テーブルが対象になります |

本文で受け付けるフィールドは `table` だけです。未知のフィールドまたは文字列以外のテーブル名は `400` のリクエストエラーになります。

```http
POST /optimize HTTP/1.1
Content-Type: application/json
Authorization: Bearer <token>

{"table":"app_db.articles"}
```

`Content-Type` は `application/json` でなければなりません。`api.admin_token` が空でない場合、このエンドポイントには正確な `Authorization: Bearer <token>` ヘッダーが必要です。ヘッダーがない、または一致しない場合は、`WWW-Authenticate: Bearer` と `error_code: 7` を含む `401` を返します。トークンは定数時間で比較します。

成功時は `{ "status": "ok", "result": "OPTIMIZED ..." }` を含む `200` を返します。

### GET /config

現在のサーバー設定サマリ（機密値は返却されません）。

**リクエスト:**

```http
GET /config HTTP/1.1
Authorization: Bearer <token>
```

`api.admin_token` が空でない場合、`/config` には正確な `Authorization: Bearer <token>` ヘッダーが必要です。トークンがない、または無効な場合は `401 Unauthorized`、`WWW-Authenticate: Bearer`、`error_code: 7` を返します。管理トークンを設定していない場合、このルートは公開されます。設定オブジェクトが読み込まれていない場合は `503 Service Unavailable` と `error_code: 6026` を返します。

**レスポンス (200 OK):**

```json
{
  "mysql": {
    "configured": true,
    "database_defined": true
  },
  "api": {
    "tcp": {
      "enabled": true
    },
    "http": {
      "enabled": true,
      "cors_enabled": false
    }
  },
  "network": {
    "allow_cidrs_configured": false
  },
  "replication": {
    "enable": true
  },
  "notes": "Sensitive configuration values are redacted over HTTP. Use CONFIG SHOW over a secured connection for details."
}
```

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `mysql.configured` | boolean | MySQL ソースが設定されている |
| `mysql.database_defined` | boolean | データベースが定義されている |
| `api.tcp.enabled` | boolean | 常に `true` |
| `api.http.enabled` | boolean | HTTP サーバーが有効 |
| `api.http.cors_enabled` | boolean | CORS が有効 |
| `network.allow_cidrs_configured` | boolean | `network.allow_cidrs` が設定されている |
| `replication.enable` | boolean | レプリケーションが有効 |
| `notes` | string | 機密値を伏せていることを示す固定の注記 |

認証情報、バインドアドレス、ポートの値は返しません。

### GET /replication/status

MySQL レプリケーションステータス（レプリケーション有効時のみ）。

**リクエスト:**

```http
GET /replication/status HTTP/1.1
Authorization: Bearer <token>
```

`api.admin_token` が空でない場合、`/replication/status` にも `/config` と同じ Bearer トークン要件と `401` 応答が適用されます。トークンを設定していない場合は公開されます。MySQL 対応ビルドで binlog reader がない場合は、`200 OK` と `{"enabled":false,"status":"not_configured"}` を返します。reader がある場合、`enabled` は実行中かどうかを示し、`status` は `"running"`、`"stopped"`、`"failed"` のいずれかです。完全なレスポンスにはレプリケーションのカウンターと時刻情報が含まれます。

**レスポンス (200 OK):**

```json
{
  "enabled": true,
  "status": "running",
  "current_gtid": "3E11FA47-71CA-11E1-9E33-C80AA9429562:1-5",
  "processed_events": 12345,
  "queue_size": 0,
  "crc_errors": 0,
  "schema_incompatible": false,
  "last_error_code": 0,
  "last_error": "",
  "last_applied_unixtime": 1756149998,
  "seconds_since_last_applied": 2
}
```

| フィールド | 型 | 説明 |
|-----------|-----|------|
| `enabled` | boolean | レプリケーションが実行中かどうか（設定の有無ではありません） |
| `status` | string | `"running"`、`"stopped"`、`"failed"` のいずれか |
| `current_gtid` | string | 現在の GTID 位置 |
| `processed_events` | integer | 処理した binlog イベント数 |
| `queue_size` | integer | キューで待機しているイベント数 |
| `crc_errors` | integer | CRC エラー数 |
| `schema_incompatible` | boolean | スキーマの非互換によりレプリケーションが停止している |
| `last_error_code` | integer | 直近のエラーコード。エラーがなければ `0` |
| `last_error` | string | reader 自身のエラー文字列（MySQL のメッセージ）。このルートだけが返します |
| `last_applied_unixtime` | integer | 最後に適用したイベントの Unix 時刻 |
| `seconds_since_last_applied` | integer | 最後にイベントを適用してからの経過秒数 |

**MySQL 対応ビルドでレプリケーション未設定の場合 (200 OK):**

```json
{
  "enabled": false,
  "status": "not_configured"
}
```

**MySQL 非対応ビルドの場合 (503 Service Unavailable):**

```json
{
  "error": "MySQL replication not compiled",
  "error_code": 4
}
```

## CORS サポート

ブラウザから直接アクセスする場合は `api.http.enable_cors: true` を設定し、`api.http.cors_allow_origin` に信頼できる Origin を指定します。`enable_cors` が true のときに `cors_allow_origin` が空だと、設定の読み込みに失敗してサーバーは起動しません。MygramDB がワイルドカード Origin で代用することはありません。不要な場合は CORS を無効のままにしてください。

**CORS ヘッダー:**

```
Access-Control-Allow-Origin: https://app.example.com
Access-Control-Allow-Methods: GET, POST, OPTIONS
Access-Control-Allow-Headers: Content-Type, Authorization
```

## 使用例

以下の例では修飾なしの `threads` 識別子を使用しており、これは単一データベース構成で動作します。
2つ以上のデータベースがある場合は `app_db.threads` のように修飾してください（例: `/tables/app_db.threads/search`）。

### cURL

**検索:**

```bash
curl -X POST http://localhost:8080/tables/threads/search \
  -H "Content-Type: application/json" \
  -d '{
    "q": "機械学習 AND Python",
    "mode": "boolean",
    "filters": {"status": 1},
    "limit": 10
  }'
```

**ファセット:**

```bash
curl -X POST http://localhost:8080/tables/threads/facet \
  -H "Content-Type: application/json" \
  -d '{
    "column": "category",
    "q": "機械学習",
    "filters": {"status": 1},
    "limit": 10
  }'
```

**ドキュメント取得:**

```bash
curl http://localhost:8080/tables/threads/thread_12345
```

**ヘルスチェック:**

```bash
curl http://localhost:8080/health
```

### JavaScript (fetch)

```javascript
// 検索
const response = await fetch('http://localhost:8080/tables/threads/search', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json'
  },
  body: JSON.stringify({
    q: '機械学習 AND Python',
    mode: 'boolean',
    filters: { status: 1 },
    limit: 10
  })
});

const data = await response.json();
console.log(`${data.count} 件の結果が見つかりました`);
data.results.forEach(doc => {
  console.log(`ドキュメント ${doc.primary_key}`);
});
```

### Python (requests)

```python
import requests

# 検索
response = requests.post('http://localhost:8080/tables/threads/search', json={
    'q': '機械学習 AND Python',
    'mode': 'boolean',
    'filters': {'status': 1},
    'limit': 10
})

data = response.json()
print(f"{data['count']} 件の結果が見つかりました")
for doc in data['results']:
    print(f"ドキュメント {doc['primary_key']}")
```

## パフォーマンスの考慮事項

- **コネクションプーリング**: レイテンシを抑えるために HTTP keep-alive を使用
- **ページネーション**: 大きな結果セットには `limit` と `offset` を使用
- **キャッシング**: アプリケーション層で頻繁なクエリのキャッシングを検討
- **ネットワークセキュリティ**: `network.allow_cidrs` を使用して信頼できる IP 範囲へのアクセスを制限

## エラーハンドリング

ハンドラーが生成するエラーレスポンスは、次の形式です。

```json
{
  "error": "エラーメッセージの説明",
  "error_code": 3000
}
```

`error_code` は機械処理用の MygramDB エラーコードです。原因に応じてクライアントの動作を分ける場合は、人間向けの `error` 文字列ではなくこの値を使ってください。リクエスト本文が大きすぎる場合の `413 Payload Too Large` は HTTP サーバーがルーティング前に返すため、このレスポンスでは JSON 本文や `error_code` ではなくステータスコードに基づいて処理してください。

不正な JSON、32 階層を超える JSON の入れ子、不正な Boolean 式は `error_code: 3000` を含む `400` を返します。フィールドによっては個別のコードを使います。たとえば、不正なフィルタ条件は `3006` です。

**HTTP ステータスコード:**

| コード | 説明 |
|--------|------|
| 200 | 成功 |
| 400 | 不正なリクエスト（無効な入力） |
| 401 | 未認証（`/config`、`/replication/status`、`/optimize` などの管理ルートに必要な Bearer トークンがない、または無効。`error_code: 7`） |
| 403 | 禁止（送信元 IP が許可されていない） |
| 404 | 見つかりません（ドキュメントがない場合は `error_code: 4004`、複数 DB 構成で修飾なしの名前を指定した場合など、テーブル名を解決できない場合は `4007`） |
| 413 | Payload Too Large（リクエスト本文が `api.http.max_body_bytes` を超過） |
| 415 | Unsupported Media Type（POST 本文に `Content-Type: application/json` がない。`error_code: 6007`） |
| 429 | リクエスト過多（レート制限を超過。`error_code: 6030`） |
| 500 | 内部サーバーエラー |
| 503 | サービス利用不可: ダンプのロード中（`error_code: 6028`）、テーブルの同期中または初期データなし（`error_code: 6029`）、`GET /config` の設定未読み込み（`error_code: 6026`）、MySQL 非対応ビルドでのレプリケーション要求（`error_code: 4`） |

テーブルルートへのリクエストは、ダンプのロード（`503`、`6028`）、テーブルの解決（`404`、`4007`）、同期（`503`、`6029`）、初期データ（`503`、`6029`）の順にチェックされます。`search`、`count`、`facet`、ドキュメント GET のすべてに同じチェックが適用されます。2つの `6029` のメッセージは、リクエストが修飾名と修飾なしの名前のどちらを使ったかにかかわらず、`<database>.<table>` 形式のキーでテーブルを示します。初期データを受け取っていないテーブルは、次のレスポンスを返します。

```json
{
  "error": "Table 'app_db.articles' has no initial data yet, please try again later",
  "error_code": 6029
}
```

レプリケーションが有効な場合、実行中の `SYNC` は設定済みのすべてのテーブルの読み取りを止めます。無効な場合は、同期中のテーブルだけです。これらの `503` は、時間を置いて再試行するか、`/health/ready` が通るまで待ってください。

認証情報が受理されないまま管理ルートを呼ぶと、`WWW-Authenticate: Bearer` を付けた `401` と次の本文を返します。

```json
{
  "error": "Administrative endpoint requires a valid bearer token",
  "error_code": 7
}
```

レート制限を超えたリクエストは、`error_code: 6030` とメッセージ `Rate limit exceeded` を含む `429` になります。`/health`、`/health/live`、`/health/ready` は対象外なので、プローブがこれを受け取ることはありません。`/health/detail`、`/metrics`、CORS プリフライトを含むそれ以外のルートは、TCP サーバーと共有するクライアントごとのバケットを使います。

ステータスコードはエラーコードに従います。`3000`-`3999` と `4000`-`4999` は `400` です（`4004` と `4007` は `404`）。`6026`-`6030` は `503` です（レート制限されたリクエストの `6030` は `429`）。`6007` は `415`、`5` は `500` です。全体の対応表は[ルート仕様](https://github.com/libraz/mygram-db/blob/main/spec/http-routes.md#status-code-mapping)にあります。

## 監視

HTTP API には、監視用のエンドポイントが 4つあります。

| 目的 | エンドポイント | 用途 |
|------|----------------|------|
| ヘルスチェック | `GET /health` | ロードバランサー用の簡易チェック |
| JSON 形式の統計 | `GET /info` | 一般的な監視ツール向けの詳細統計 |
| Prometheus メトリクス | `GET /metrics` | 時系列監視とアラート |
| レプリケーションステータス | `GET /replication/status` | MySQL レプリケーションステータス |

### 監視スタック統合

**Prometheus + Grafana:**

1. Prometheus で `/metrics` エンドポイントをスクレイプするよう設定
2. MygramDB 用の Grafana ダッシュボードをインポート
3. メモリヘルス、クエリレイテンシ、レプリケーション遅延に基づくアラートを設定

**その他の監視ツール:**

- **Datadog/New Relic**: `/info` の JSON エンドポイントをパース
- **Zabbix**: `/health` と `/info` への HTTP エージェントチェック
- **Nagios/Icinga**: `/health` エンドポイントを使用したチェックスクリプト

## 関連項目

- [クエリガイド](/ja/docs/queries) - 検索クエリ構文
- [プロトコルリファレンス](/ja/docs/protocol) - TCP のクエリコマンド
- [管理コマンド](/ja/docs/admin-commands) - TCP だけで使える管理コマンド
- [設定ガイド](/ja/docs/configuration) - サーバー設定
