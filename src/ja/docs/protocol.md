---
title: MygramDB プロトコルリファレンス - TCP テキストコマンド
description: MygramDB の TCP プロトコルリファレンス。接続と AUTH、コマンドのフレーム形式、SEARCH、COUNT、GET、FACET、INFO のレスポンス、エラー形式、mygram-cli クライアント。
head:
  - - meta
    - name: keywords
      content: MygramDB プロトコル, TCP テキストプロトコル, SEARCH コマンド, COUNT, GET, FACET, INFO, AUTH, mygram-cli, コマンドリファレンス
---

# プロトコルリファレンス

MygramDB は、TCP 上で行単位のシンプルなテキストプロトコルを使います。各コマンドは `\r\n` で終わる 1 行です。

::: info SQL ではありません
`SEARCH`、`COUNT` と、`DUMP` や `REPLICATION` などの管理コマンドは MygramDB 独自の TCP コマンドです。SQL 風のキーワードを含みますが、MySQL に送る SQL ではありません。アプリケーションから JSON で呼びたい場合は [HTTP API](/ja/docs/http-api) を使ってください。
:::

## 接続

TCP で MygramDB に接続します。

```bash
telnet localhost 11016
```

CLI クライアントを使うこともできます。

```bash
./build/bin/mygram-cli -h localhost -p 11016
```

`api.admin_token` が設定されている場合は、管理コマンドを送る前に TCP 接続ごとに一度認証します。空の場合はどのコマンドも制限されず、`AUTH` なしで実行できます。ループバック以外から到達できる本番デプロイではトークンを設定してください。

```mygram
AUTH <token>
OK AUTHENTICATED
```

認証状態はその接続だけに保持されます。誤ったトークンは `ERROR 7 Authentication failed` を返し、それまでの認証状態も解除します。トークンが未設定のときの `AUTH <token>` も `ERROR 7 Authentication failed` を返します。トークンなし、空のトークン、2つ以上の引数の `AUTH` は `ERROR 3000 AUTH requires exactly one non-empty token` を返します。`AUTH` に失敗しても接続は閉じられません。トークンはログに残りません。

## コマンドフォーマット

::: tip TCP と HTTP の使い分け
TCP プロトコルは `mygram-cli` や管理コマンドに向いています。Web アプリケーションやブラウザ連携では、JSON を返し CORS にも対応できる HTTP API の方が実装しやすいことが多いです。
:::

コマンドはテキストベースで、1行に 1 コマンドです。各フレームは `\r\n` で終わります。レスポンスも `\r\n` で終わり、複数行レスポンスの各行も `\r\n` で区切られます。フレーム形式とサイズ上限の詳細は [TCP コマンド仕様](https://github.com/libraz/mygram-db/blob/main/spec/tcp-commands.md)を参照してください。

接続のドレインタスクを登録するときにスレッドプールのキューが満杯だと、サーバーはその接続で通常のレスポンスを返さなくなり、すでにキューに入っているレスポンスだけを送ります。その後、最後に `ERROR 6030 SERVER_BUSY Server is too busy, please try again later` を送って接続を閉じます。保留フレーム数や共有バッファの上限に達した場合も、切断前にベストエフォートで `ERROR 6030` を返すことがあります。

`SEARCH`、`COUNT`、`GET`、`FACET`、`INFO` は認証不要です。管理トークンを設定している場合、設定コマンド、`SET` / `SHOW VARIABLES`、`DUMP`、`REPLICATION`、`SYNC`、`OPTIMIZE`、`DEBUG`、`CACHE` には `AUTH` が必要です。認証前の管理コマンドは `ERROR 7 Administrative command requires AUTH` を返します。

::: tip 管理コマンド
このページでは、接続、フレーム形式、クエリ用コマンドを扱います。`CONFIG`、`DUMP`、`REPLICATION`、`SYNC`、`OPTIMIZE`、`DEBUG`、`CACHE`、`SET` / `SHOW VARIABLES` は[管理コマンド](/ja/docs/admin-commands)で説明しています。
:::

テーブルは `database.table` の形式で指定できます。たとえば `app_db` データベースの `articles` テーブルは `app_db.articles` です。設定にデータベースが 1つしかない場合は、修飾なしのテーブル名も使えます。`SEARCH articles hello` は、その唯一のデータベースのテーブルとして解決されます。設定が 2つ以上のデータベースにまたがる場合は修飾が必須で、修飾なしの名前は曖昧なため拒否されます。

---

## SEARCH コマンド

指定されたテキストを含むドキュメントを検索します。

### 構文

```mygram
SEARCH <db.table> [<text>] [OPTIONS]
```

検索テキストは省略できます。詳しくは[検索テキストなしのクエリ](#検索テキストなしのクエリ)を参照してください。

### 基本例

シンプルな検索:
```mygram
SEARCH app_db.articles hello
```

フィルタとページネーション付き:
```mygram
SEARCH app_db.articles tech FILTER status = 1 LIMIT 10
```

### レスポンス

```mygram
OK RESULTS <total_count> <id1> <id2> <id3> ...
```

::: info レスポンスの読み方
`total_count` はページネーション前のマッチ総数で、その後ろに現在のページの主キーが続きます。`GET` が返すのは主キーと設定済みのフィルタ値で、元のドキュメント本文やスニペットは含みません。スニペットが必要な場合は、`SEARCH` に `HIGHLIGHT` を指定するか、HTTP 検索 API で `highlight` を指定してください。
:::

### HIGHLIGHT のレスポンス

`HIGHLIGHT` を指定すると、ヘッダーには総数だけが入り、現在のページの各行が「主キー、タブ、スニペット」の形で続きます。

```mygram
OK RESULTS <total_count>
<pk1>	<snippet1>
<pk2>	<snippet2>
...

```

レスポンスは `FACET` と同じく、空行で終わります。

### 検索テキストなしのクエリ

`SEARCH <table>` と `COUNT <table>` は、検索テキストを省略できます。テキストが省略されたと見なされるのは、テーブル名で行が終わる場合と、テーブル名の直後に句のキーワード（`FILTER`、`SORT`、`LIMIT` など）が続く場合です。

- インデックスに載っているすべての行が対象になり、`FILTER` で絞り込まれます。`NOT` の語に一致する行は除かれます。
- `SEARCH articles AND x` は `x` を検索します。先頭の `NOT` は Boolean 式の開始と解釈されるため、`SEARCH articles NOT x` の検索テキストは `NOT x` です。
- `SEARCH articles ""` は省略ではなく、`ERROR 3000 SEARCH requires non-empty search text` を返します。`*` はワイルドカードではなく、文字どおりの検索語です。
- クエリキャッシュは参照も更新もされず、`DEBUG` 出力は `cache: disabled` になります。
- `HIGHLIGHT`、`FUZZY`、`SORT _score` には検索テキストが必要です。次の順で拒否されます。`ERROR 3000 HIGHLIGHT requires search text`、`ERROR 3000 FUZZY requires search text`、`ERROR 3007 SORT _score requires search text`。

詳しい規則は[クエリ構文ガイド](/ja/docs/query-syntax)を参照してください。

### FILTER の存在条件

`FILTER <column> IS NULL` と `FILTER <column> IS NOT NULL` は値を取りません。`IS NULL` は、そのカラムに保存された値がない行に一致します。取り込み時に変換できなかった値の行も含みます。`c=NULL` は、文字列 `NULL` との等価比較のままです。詳しくは[クエリ構文ガイド](/ja/docs/query-syntax)を参照してください。

### 読み取り時の可用性チェック

`SEARCH`、`COUNT`、`GET`、`FACET` は次の順にテーブルを確認し、最初に該当したエラーを返します。

1. `DUMP LOAD` の実行中は `ERROR 6028 Server is loading, please try again later`。
2. テーブルが存在しない場合、またはデータベースが複数ある構成で修飾なしの名前を使った場合は `ERROR 4007`。
3. `SYNC` がそのテーブルの読み取りを止めている間は `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later`。
4. 設定済みで、まだ初回ロードが完了していないテーブルは `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later`。

レプリケーションが有効な場合、`SYNC` は共有の binlog リーダーを使うため、実行中の `SYNC` は設定済みのすべてのテーブルの読み取りを止めます。無効な場合は、再構築中のテーブルだけが対象です。進捗と失敗理由は `SYNC STATUS` で確認してください。

**詳細なクエリ構文、Boolean 演算子、フィルタ、ソート、高度な機能については、[クエリ構文ガイド](/ja/docs/query-syntax)を参照してください。**

---

## COUNT コマンド

検索条件に一致するドキュメント数をカウントします（ID は返しません）。

### 構文

```mygram
COUNT <db.table> [<text>] [OPTIONS]
```

`COUNT` が受け付ける句は `AND`、`NOT`、`FILTER` だけです。検索テキストなしの場合は、[検索テキストなしのクエリ](#検索テキストなしのクエリ)のとおりに行を数えます。

### 例

```mygram
COUNT app_db.articles tech AND AI FILTER status = 1
```

### レスポンス

```mygram
OK COUNT <number>
```

**完全なクエリ構文については、[クエリ構文ガイド](/ja/docs/query-syntax)を参照してください。**

---

## GET コマンド

主キーでドキュメントを取得します。

### 構文

```mygram
GET <db.table> <primary_key>
```

### 例

```mygram
GET app_db.articles 12345
```

### レスポンス

```mygram
OK DOC <primary_key> <filter1=value1> <filter2=value2> ...
```

例:
```mygram
OK DOC 12345 status=1 category=tech created_at=1705314600
```

見つからない場合:
```mygram
ERROR 4004 Document not found
```

---

## FACET コマンド

フィルタカラムの値ごとに、ドキュメント数を集計します。

### 構文

```mygram
FACET <table> <column> [search_text] [AND <term>] [NOT <term>] [FILTER <col> <op> <value>] [LIMIT <n>] [OFFSET <n>]
```

### 例

status カラムの全値:
```mygram
FACET articles status
```

検索結果に限定した値:
```mygram
FACET articles category "機械学習" FILTER status = 1 LIMIT 10
```

`OFFSET` は、カウント順に並べたファセットバケットを先頭からスキップします。デフォルトは `0` です。

### レスポンス

```mygram
OK FACET <returned_value_count> <total_distinct_values>
<value1>	<count1>
<value2>	<count2>
...

```

値の行はタブ区切りで、カウントの降順に並びます。レスポンスは空行で終わります（ワイヤ上では `\r\n\r\n`）。接続のデバッグモードが有効な場合は、値の行と空行の間に `# query_time_ms`、`# matched_documents`、`# distinct_values` の行が入ります。

`OK FACET` ヘッダーの `returned_value_count` はこのレスポンスに含まれる行数、`total_distinct_values` は `LIMIT` と `OFFSET` を適用する前の、異なる値の総数です。

---

## INFO コマンド

サーバー情報と統計を、セクションに分けた `key: value` 行でまとめて取得します。

### 構文

```mygram
INFO
```

### レスポンス

`# Server` などのセクション見出しごとに `key: value` 行を返し、最後は `END` で終わります。この例は一部を省略したもので、`api.admin_token` を設定した場合に `AUTH` 後だけ表示されるレプリケーションセクションも含まれています。認証前は `# Replication` セクション全体が省かれます。MySQL 対応なしのビルドにも、このセクションはありません。

```mygram
OK INFO

# Server
version: MygramDB v1.14.0
uptime_seconds: 3600
data_initialized: true
readiness: ready

# Stats
total_commands_processed: 10000
total_connections_received: 150
total_requests: 10000
text_normalization_failures: 0

# Commandstats
cmd_search: 8500
cmd_count: 1000
cmd_get: 500

# Memory
used_memory_bytes: 524288000
used_memory_human: 500.00 MB
used_memory_peak_bytes: 629145600
used_memory_peak_human: 600.00 MB
used_memory_index: 400.00 MB
used_memory_documents: 100.00 MB
memory_fragmentation_ratio: 1.20
total_system_memory: 16.00 GB
available_system_memory: 8.50 GB
system_memory_usage_ratio: 0.47
process_rss: 520.00 MB
process_rss_peak: 600.00 MB
memory_health: HEALTHY

# Index
total_documents: 1000000
total_terms: 1500000
total_postings: 5000000
avg_postings_per_term: 3.33
delta_encoded_lists: 1200000
roaring_bitmap_lists: 300000
optimization_status: idle

# Tables
tables: products, users, articles

# Clients
connected_clients: 5

# Replication
replication_status: running
replication_inserts_applied: 50000
replication_updates_applied: 10000
replication_deletes_applied: 5000
...

# Cache
cache_enabled: 1
cache_hits: 12000
cache_misses: 3000
cache_hit_rate: 0.8000
...

END
```

コマンドカウンター（`cmd_*`）は、値が 0 でないものだけが出力されます。サーバーが ready でない間は、`# Server` セクションの `readiness: not_ready` の直後に理由の行が付きます。`AUTH` の前でも出力され、ready のときは出力されません。

```mygram
data_initialized: false
readiness: not_ready
readiness_reason: Initial data has not been loaded
```

文言は HTTP の `GET /health/ready` が返す `reason` と同じです。自動の初回ロード中は次のいずれかです。

| `readiness_reason` | 意味 |
|--------------------|------|
| `Initial load is in progress` | 自動ロードの試行を実行中 |
| `Initial load failed and will be retried` | 直近の試行が再試行可能なエラーで失敗 |
| `Initial load failed and needs operator action` | ローダーがテーブルを諦めた。原因を直して `SYNC <table>` を実行する |
| `Initial data has not been loaded` | データがなく、自動ロードも動いていない |

そのほかの理由は、HTTP プローブと同じ優先順位で決まります。

### メモリヘルスステータス

| ステータス | システムメモリの空き | 備考 |
|-----------|--------------------|------|
| `HEALTHY` | 20% を超える | |
| `WARNING` | 10-20% | |
| `CRITICAL` | 10% 未満 | `OPTIMIZE` は拒否されます |
| `UNKNOWN` | 判定できない | |

---

## エラーレスポンス

新しいサーバーは、数値コードの後にメッセージを続ける形式でエラーを返します。

```mygram
ERROR <numeric-code> <message>
```

例:
```mygram
ERROR 7 Administrative command requires AUTH
ERROR 4007 Table not found: products
ERROR 3000 SEARCH requires a table name
ERROR 3006 Invalid filter operator: <token>
ERROR 6029 Table 'app_db.articles' has no initial data yet, please try again later
```

エラーコードの一覧は[エラーコード仕様](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md)を参照してください。

古いサーバーとも通信するクライアントは、従来の `ERROR <message>` 形式も受け付けてください。ペイロードの先頭トークンが、0 以外の 10 進の符号なし 16 ビット整数として完全に読める場合だけ、それをコードとして扱います。それ以外は、ペイロード全体を従来形式のメッセージとして扱います。

---

## CLI クライアント機能

CLI クライアント（`mygram-cli`）は対話型シェルを備えています。

| 機能 | 動作 |
|------|------|
| タブ補完 | TAB キーでコマンド名を補完します（GNU Readline が必要） |
| コマンド履歴 | ↑/↓ キーで履歴をたどれます（GNU Readline が必要） |
| 行編集 | Ctrl+A、Ctrl+E などで行を編集できます（GNU Readline が必要） |
| エラー処理 | エラー時はメッセージを表示し、クラッシュしません |
| コマンド入力 | 入力したコマンドをそのまま送信します。SDK の引用規則で検索語やフィルタ値を自動的に引用することはありません。コマンドライン引数では、タブを空白に置き換え、それ以外の `0x20` 未満の制御文字を取り除きます。 |
| 完全な読み取り | ハイライト結果、`DEBUG` 出力、`SHOW VARIABLES` を含む複数行レスポンスを、受信バッファが小さくても最後まで読み取ります。 |
| IPv6 | IPv6 リテラル、または IPv6 に解決されるホスト名で接続できます。 |
| 検索結果 | 主キーごとに 1行を表示し、空白を含む引用済み主キーもデコードします。 |
| DUMP SAVE のパス | サーバーと同じエスケープ規則で最後の空でないトークンをパスとして扱います。空白を含むパスは引用符で囲んでください。`-` で始まるトークンはサーバーに渡し、未知のフラグとして拒否します。 |
| ダンプのエラー | `DUMP SAVE` が失敗すると、サーバーの数値エラーコードを表示します。 |
| 準備完了の待機 | `--wait-ready` を指定すると、単一コマンドは接続の失敗、再試行可能なエラー `6028` と `6029`、`readiness: not_ready` を報告する `INFO` の応答で再試行されます。準備未完了の `INFO` は成功と見なされません。`INFO` が `readiness_reason: Initial load failed and needs operator action` を報告した場合、CLI は再試行せず、すぐに終了ステータス 1 で終了します。オペレーターの操作が必要なテーブルへの `6029` は、再試行の上限まで再試行されます。 |

### 対話モード

```bash
./build/bin/mygram-cli
> SEARCH articles hello
OK RESULTS 5 1 2 3 4 5
> quit
```

### 単一コマンドモード

コマンドは位置引数として渡します。`-c` のようなフラグはありません。コマンドが空白やシェルのメタ文字を含む場合は、全体を引用符で囲んでください。

```bash
./build/bin/mygram-cli SEARCH articles "hello world"
```

`api.admin_token` を設定している場合、管理コマンドは認証済みの対話接続で実行します。

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SET logging.level = 'debug'
```

### コマンドラインオプション

| オプション | 説明 |
|-----------|------|
| `-h HOST` | サーバーのホスト名（デフォルト: `127.0.0.1`） |
| `-p PORT` | サーバーのポート（デフォルト: `11016`） |
| `-s SOCKET_PATH` | Unix ドメインソケットのパス。`-h`/`-p` より優先されます |
| `--timeout MS` | コマンドのタイムアウト（ミリ秒）。デフォルトは `30000`、`DUMP` や `OPTIMIZE` などの長い操作では `300000` |
| `--connect-timeout MS` | 接続のタイムアウト（ミリ秒）。デフォルトは `30000` |
| `--retry N` | 接続を拒否された場合に N 回リトライ（デフォルト: `0`）。`--wait-ready` と併用すると、コマンド応答の再試行回数の上限にもなります |
| `--retry-interval SEC` | リトライの間隔（秒）。デフォルトは `3`。`--wait-ready` のデフォルトは 100回 × 3 秒 |
| `--wait-ready` | 決められた回数の範囲で、接続の失敗、`6028` / `6029` の応答、準備未完了の `INFO` 応答を再試行（デフォルトは 100回、`--retry N` で上書き）。準備が完了しなければ非ゼロで終了。`--wait-ready --retry 0 INFO` は 1回だけの準備確認になります |
| `--version` | クライアントのバージョンを表示して終了 |
| `--help` | 使い方を表示して終了 |

### help コマンド

対話モードで `help` と入力すると、利用できるコマンドが表示されます。

```
> help
Commands are sent to the server verbatim; quote search text yourself where needed.

Available commands:
  SEARCH <db.table> [<text>] [(AND|OR|NOT) <term>...] [FILTER <col=val>...]
         [SORT [BY] <col>|ASC|DESC] [LIMIT <n>] [OFFSET <n>]
         [HIGHLIGHT [TAG <open> <close>] [SNIPPET_LEN <n>] [MAX_FRAGMENTS <n>]]
         [FUZZY [1|2]]
  COUNT <db.table> [<text>] [(AND|OR|NOT) <term>...] [FILTER <col=val>...]
  GET <db.table> <primary_key>
  INFO              - Show server statistics
  CONFIG            - Show current configuration
  SET <variable> = <value> [, ...]         - Change runtime variables
  SHOW VARIABLES [LIKE <pattern>]         - Show runtime variables
  FACET <db.table> <column> [text] [FILTER <col=val>...] [LIMIT <n>]
                    - Compute facet counts
  REPLICATION STATUS|STOP|START
  DEBUG ON|OFF      - Toggle per-connection debug output
  OPTIMIZE [db.table]  - Compact posting lists for one or all tables
  CACHE STATS|CLEAR|ENABLE|DISABLE
  DUMP SAVE|LOAD|VERIFY|INFO|STATUS
  SYNC <db.table>|STOP [db.table]|STATUS
  AUTH <token>      - Unlock administrative commands on this connection

Query syntax examples:
  SEARCH app.threads golang                          # Simple search
  SEARCH app.threads (golang OR python) AND tutorial # Boolean query
  SEARCH app.threads golang SORT DESC LIMIT 10       # With sorting
  SEARCH app.threads golang SORT BY created_at ASC   # Sort by column

Other commands:
  quit/exit - Exit the client
  help - Show this help
```

::: info
コマンドの末尾にセミコロンは付けません。パーサーは空白だけでトークンを分割するため、`SHOW VARIABLES;` は未知のサブコマンドとして拒否されます。
:::

---

## 参照

- [クエリ構文ガイド](/ja/docs/query-syntax) - 詳細な SEARCH/COUNT クエリ構文
- [管理コマンド](/ja/docs/admin-commands) - CONFIG、DUMP、REPLICATION、SYNC、OPTIMIZE、DEBUG、CACHE、ランタイム変数
- [スナップショットガイド](/ja/docs/snapshot) - スナップショット管理と推奨運用
- [設定ガイド](/ja/docs/configuration) - サーバー設定
- [レプリケーション設定](/ja/docs/replication) - MySQL レプリケーション設定
