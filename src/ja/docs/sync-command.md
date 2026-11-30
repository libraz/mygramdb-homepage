---
title: MygramDB SYNC コマンド - 手動スナップショット同期
description: SYNC コマンドで MySQL から MygramDB へのスナップショット同期を手動制御。SYNC と SYNC STATUS の使い方、ステータスフィールド、コマンドの競合、シナリオ、グレースフルシャットダウン。
head:
  - - meta
    - name: keywords
      content: MygramDB SYNC コマンド, 手動スナップショット, SYNC STATUS, auto_initial_snapshot, マルチテーブル同期, スナップショット同期, MySQL 負荷
---

# SYNC コマンドの使い方

## 概要

`SYNC` コマンドは、MySQL から MygramDB へのスナップショット同期を手動で開始するためのコマンドです。初期テーブル読み取りによる MySQL ソースへの負荷をかけるタイミングを運用側で決められます。

本番向けの例では `api.admin_token` を使用します。空なら `AUTH` は不要ですが、非ループバックのデプロイではトークンを設定してください。

::: info 用語補足
**スナップショット同期**は、MySQL/MariaDB の対象テーブルを `SELECT` で読み取り、その時点の内容から MygramDB の検索インデックスを作る処理です。完了後は通常、SYNC 前にドレインした GTID から binlog レプリケーションを再開します。ただし `2017` の復旧では、スナップショットマーカーから再開して、デコードできない区間を越えます。MySQL はスナップショット開始前の保守的な GTID 下限を取得し、MariaDB はスナップショット自体の binlog ファイルと位置を GTID に変換します。
:::

## 設定

### デフォルトの動作（安全なデフォルト）

MygramDB は**デフォルトでは起動時にテーブルを自動的に読み込みません**。

```yaml
replication:
  enable: true
  auto_initial_snapshot: false  # デフォルト: false
  server_id: 12345
  start_from: "snapshot"
```

`auto_initial_snapshot: false` で、復元された起動時ダンプもない場合、設定したテーブルにはデータがないままです。そのテーブルに対する `SEARCH`、`COUNT`、`GET`、`FACET` は、オペレーターが `SYNC <table>` または `DUMP LOAD` を実行するまで `ERROR 6029`（HTTP は `503`）を返します。

### 起動時の自動ロード

起動時にテーブルを自動で読み込むには、次のように設定します。

```yaml
replication:
  enable: true
  auto_initial_snapshot: true
  server_id: 12345
  start_from: "snapshot"
```

`auto_initial_snapshot` を有効にする場合は、単一テーブル構成でも複数テーブル構成でも `start_from: "snapshot"` を使ってください。

リスナーが先に開きます。その後、バックグラウンドのローダーが未初期化のテーブルごとに `SYNC` を実行します。設定順に 1 つずつ、各テーブルが専用のスナップショットを使います。`dump.load_on_startup: true` でダンプが復元されなかった場合も、同じローダーが動きます。テーブルが読み込まれるまで、そのテーブルの読み取りは `6029` を返し、readiness がサーバーの ready でない理由を報告します（[運用ガイド](/ja/docs/operations) を参照）。

<DocDiagram name="startup-initial-index" alt="起動時にサーバーはソースとテーブルを確認します。dump.load_on_startup を指定していれば dump.dir/default_filename を復元し、このソースのダンプとして有効なら保存済み GTID から binlog を再生します。ダンプを復元しなかった場合はデータのないままリスナーを開きます。auto_initial_snapshot が true か、要求した起動時ダンプを復元できなかった場合は、未初期化のテーブルを設定の順に SYNC で 1 つずつバックグラウンドから読み込みます。読み込むまで、そのテーブルの読み取りは 6029 を返します。ソース障害 2000、2002、2004 は 5 秒後から待ち時間を倍にして最大 300 秒まで再試行し、スナップショットの SELECT 送信後の 5 回目の失敗で断念して startup_load_abandoned をログに出します。" />

再試行できる失敗では、最初の失敗の後は 5 秒待ち、連続して失敗するたびに待ち時間を倍にして、最大 300 秒まで延ばします。テーブルごとの試行回数の上限への数え方は、失敗の種類によって異なります。

| 失敗 | 上限に数えるか | ローダーの動作 |
| --- | --- | --- |
| スナップショットの `SELECT` 送信後の `2000`、`2002`、`2004` | 数える | 待ってから再試行します。このような失敗が 5 回目になると、そのテーブルの自動ロードを終了します。 |
| スナップショットの `SELECT` 送信前の `2000`、`2002`、`2004` | 数えない | 待ってから再試行します。 |
| レプリケーションが一時停止中であることによる `4011` | 数えない | 待ってから再試行します。 |
| 恒久的な失敗 | — | そのテーブルの自動ロードを即座に終了します。 |

テーブルの自動ロードが終了してもプロセスは動き続け、テーブル、エラーコード、メッセージ、使用済みの試行回数を添えて、`startup_load_abandoned` をエラーレベルでログに出します。その後、ローダーは次の未初期化テーブルに進みます。原因を直して `SYNC <table>` を実行すれば、断念したテーブルを読み込めます。

サーバーは、リスナーが開いた時点で `server_listening` を一度ログに出します。設定したすべてのテーブルに初期データがあり、リスナーが開いている状態になった時点で、`server_ready` を一度ログに出します。

## コマンド

### SYNC - スナップショット同期を開始

特定のテーブルに対してスナップショット同期を手動で開始します。

::: warning 実行前の確認
`SYNC` は MySQL の対象テーブルを読み取るため、行数が多いテーブルでは MySQL 側に読み取り負荷がかかります。本番環境では実行時間帯、レプリケーションユーザーの権限、`network.allow_cidrs`、利用可能メモリを確認してから実行してください。
:::

**構文:**
```mygram
SYNC <table_name>
```

`<table_name>` は単一 DB 構成では修飾なしのテーブル名を指定できます。複数 DB 構成では `<database>.<table>` を使ってください。

**例:**
```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
OK SYNC STARTED table=app_db.articles
```

単一 DB 構成では `SYNC articles` を使います。

**レスポンス（成功）:**
```mygram
OK SYNC STARTED table=articles
```

**レスポンス（エラー）:**
```mygram
ERROR 4007 Table not found: products
ERROR 4011 Cannot start SYNC while SYNC (app_db.articles) is in progress
ERROR 4012 Memory critically low. Cannot start SYNC.
```

| コード | 条件 |
|------|-----------|
| `4007` | 不明なテーブル、または複数 DB 構成での修飾なしテーブル名（`Bare table names are not supported; use <database>.<table>: <name>`） |
| `6030` | `OPTIMIZE`、`DUMP SAVE`、`DUMP LOAD` のいずれかが実行中（`Cannot start SYNC while <operation> is in progress`） |
| `6027` | シャットダウンが要求済み（`Cannot start SYNC for '<database>.<table>': server is shutting down`） |
| `4010` | そのテーブルを sync マネージャーが管理していない（`Table '<database>.<table>' not found`） |
| `4011` | 実行中の `SYNC` を含め、別の長時間操作が操作枠を保持している（`Cannot start SYNC while SYNC (<database>.<table>) is in progress`。括弧内は同期中のテーブル）、またはそのテーブルの前のワーカーを待機中（`SYNC for '<database>.<table>' is being restarted; please retry shortly`） |

`SYNC` は全テーブルを通じて同時に 1 つだけ実行されます。`SYNC` がすでに実行中の場合はどれも `4011` を返すので、メッセージではなくコードで判定してください。メッセージには、そのとき実行権を持っている処理が入ります。実行中の `SYNC` とそのテーブルのこともあれば、自動スナップショットのような別の長時間処理のこともあります。
| `4012` | メモリが危機的に不足している |
| `4013` | ワーカースレッドを作成できなかった（`Failed to create sync thread: <detail>`） |

**動作:**
- バックグラウンドで非同期に実行
- 開始後すぐにレスポンスを返す
- MySQL の SELECT クエリからスナップショットをビルド
- MySQL ではスナップショット開始前の保守的な GTID を取得し、MariaDB ではスナップショットの正確な binlog 位置を GTID に変換
- 完了時は、他テーブルのコミットを飛ばさないよう、通常は SYNC 前にドレインした GTID から再開
- `2017` の復旧では、スナップショットマーカーから再開してデコードできない区間を越える

### SYNC STOP - 同期をキャンセル

```mygram
SYNC STOP [<table_name>]
```

キャンセルは非同期です。`SYNC STATUS` が `CANCELLING` になった後も、`CANCELLED` または別の終了状態になるまで確認してください。

初期ロードは接続、読み取り、スナップショット構築の各段階でキャンセル要求を確認するため、実行中のロードを速やかにキャンセルできます。シャットダウンシグナルでも同じキャンセルが要求されます。MySQL の処理中に待機している場合、完了までの時間は設定した `read_timeout_ms` の範囲に制限されます。

`SYNC STOP` は自動初期ロードの試行もキャンセルし、ローダーはそのテーブルを断念します。実行中の `SYNC` がない試行の合間に停止を実行すると、`ERROR 8 No active SYNC operations to stop`（テーブルを指定した場合は `ERROR 8 No active SYNC operation for table: <name>`）を返します。断念したテーブルは `SYNC <table>` で読み込みます。

### SYNC STATUS - 同期の進捗を確認

SYNC 操作の進捗とステータスを確認します。

::: tip 進捗の見方
`progress` は MySQL から読み終えた行数の目安です。`COMPLETED` になり、`replication=STARTED` が返れば、スナップショット作成後の binlog 追従まで開始できています。
:::

**構文:**
```mygram
SYNC STATUS
```

**例:**
```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC STATUS
```

**レスポンス例:**

**進行中:**
```mygram
table=articles status=IN_PROGRESS progress=10000/25000 rows (40.0%) rate=5000 rows/s
```

**完了:**
```mygram
table=articles status=COMPLETED rows=25000 time=5.2s gtid=uuid:123 replication=STARTED
```

**失敗:**
```mygram
table=articles status=FAILED rows=5000 error="MySQL connection lost"
```

ロードが失敗しても、汎用の失敗にはならず、分類されたソースエラー（たとえば `2000`、`2001`、`2002`、`2004`）が保たれ、`error` のテキストにロード段階が加わります。`5009` は、スナップショット GTID が空、スナップショットの行に主キーがないなど、ローダー内部の失敗にだけ使われます。

**アイドル（同期未実施）:**
```mygram
status=IDLE message="No sync operation performed"
```

### ステータスフィールド

| フィールド | 説明 | 例 |
|-------|-------------|---------|
| `table` | 同期対象のテーブル名 | `articles` |
| `status` | 現在のステータス | `JOINING_PREVIOUS`, `STARTING`, `IN_PROGRESS`, `COMPLETED`, `FAILED`, `CANCELLING`, `CANCELLED`, `IDLE` |
| `progress` | 処理済み/総行数 | `10000/25000 rows (40.0%)` |
| `rate` | 処理レート | `5000 rows/s` |
| `rows` | 処理した総行数 | `25000` |
| `time` | 総処理時間 | `5.2s` |
| `gtid` | MySQL: スナップショット開始前の保守的な GTID。MariaDB: スナップショットの binlog 位置を変換した GTID | `uuid:123` |
| `replication` | レプリケーションステータス | `STARTED`, `DISABLED`, `FAILED` |
| `error` | エラーメッセージ（失敗時） | `MySQL connection lost` |

`JOINING_PREVIOUS`、`STARTING`、`CANCELLING` は一時的な状態です。`JOINING_PREVIOUS` はそのテーブルの前のワーカーの終了を待っている間、`STARTING` は新しいワーカーの開始中、`CANCELLING` は `SYNC STOP` がキャンセルを要求した後に表示されます。`SYNC STATUS` をポーリングし、終了状態になるまで待ってください。

### レプリケーションステータス値

- **STARTED**: スナップショット後に binlog レプリケーションを再開（成功）
- **DISABLED**: 設定でレプリケーションが無効
- **FAILED**: スナップショットは成功したがレプリケーションの開始に失敗（ログを確認）

次の図は、SYNC のライフサイクル全体を示します。メモリ健全性チェックに始まり、スナップショット構築中はテーブル読み取りが拒否されること、完了後のレプリケーション自動再開、そして終了状態と、SYNC と相互排他になる操作の関係です。

<DocDiagram name="sync-lifecycle" alt="SYNC はメモリ健全性チェックを経て MySQL の SELECT からスナップショットを構築し、その間の読み取りは 6029 で拒否されます。拒否される範囲は、レプリケーションが有効なら全テーブル、無効なら再構築中のテーブルだけです。その後レプリケーションを再開し、開始・無効・失敗のいずれかで完了、失敗、キャンセルに至ります。失敗やキャンセルでは、未初期化のテーブルはデータのないままです。実行中は OPTIMIZE や DUMP と相互排他です。" />

## コマンドの競合

### SYNC 中に拒否される操作

実行中の `SYNC` には、自動初期ロードの各試行も含まれます。実行中は、次のコマンドが失敗します。

| コマンド | レスポンス | 理由 |
|---------|----------|--------|
| `DUMP SAVE` / `DUMP LOAD` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | 長時間のメンテナンス操作は相互排他 |
| `OPTIMIZE` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | 長時間のメンテナンス操作は相互排他 |
| `REPLICATION START` | `ERROR 4011 Cannot <operation> while SYNC is in progress for tables: <names>` | SYNC 完了時にレプリケーションを自動開始するため |
| 定期ダンプ（`dump.interval_sec`） | 拒否 | 長時間のメンテナンス操作は相互排他 |
| `SYNC`（同じテーブルでも別のテーブルでも） | `ERROR 4011 Cannot start SYNC while SYNC (<database>.<table>) is in progress`。括弧内は同期中のテーブル | `SYNC` は全テーブルを通じて同時に 1 つだけ実行される |

ローダーが断念したテーブルへの手動 `SYNC` も、ローダーが後続のテーブルを読み込んでいる間は `4011` を返します。ローダーの試行の合間、またはローダーの終了後には成功します。

### SYNC 開始を拒否する実行中操作

`SYNC`、`DUMP SAVE`、`DUMP LOAD`、`OPTIMIZE`、定期ダンプは 1 つの操作枠を共有します。これらのいずれかが実行中は新しい `SYNC` が拒否されます。

| 実行中の操作 | 新しい `SYNC` へのレスポンス |
| --- | --- |
| `OPTIMIZE` | `ERROR 6030 Cannot start SYNC while OPTIMIZE is in progress` |
| `DUMP SAVE` または定期ダンプ | `ERROR 6030 Cannot start SYNC while DUMP SAVE is in progress` |
| `DUMP LOAD` | `ERROR 6030 Cannot start SYNC while DUMP LOAD is in progress` |
| 別の `SYNC`、または操作枠を使用中のその他の操作 | `ERROR 4011 Cannot start SYNC while <operation> is in progress` |

`6030` と `4011` の行はメッセージの形が同じです。判定にはテキストではなくコードを使ってください。操作が完了してから再実行してください。

### SYNC 中のコマンド動作

| コマンド | 動作 | 備考 |
|---------|----------|-------|
| `SEARCH`、`COUNT`、`GET`、`FACET` | `6029` で**拒否** | レプリケーションが有効なら設定済みの全テーブル、無効なら再構築中のテーブルだけが対象 |
| `INFO` | 許可 | 同期の進捗を含む現在のサーバー状態を表示 |
| `REPLICATION STOP` | 通常は拒否 | SYNC が内部でリーダーを停止しているため、通常は `ERROR 6029 Replication is not running` を返します。その停止より先にコマンドが成功しても、SYNC の完了時にリーダーは再開します。 |

読み取りの拒否は、TCP/CLI と HTTP のテーブル読み取り（search、count、facet、ドキュメント GET）に適用されます。HTTP は `503` を返します。初期化済みのテーブルは、自動ロードの試行の合間には再び応答します。

テーブルの読み取りは次の順に確認し、最初に該当した失敗を返します。

1. `DUMP LOAD` の実行中は `ERROR 6028 Server is loading, please try again later`。
2. 不明なテーブルは `ERROR 4007 Table not found: <name>`、複数 DB 構成での修飾なしテーブル名は `ERROR 4007 Bare table names are not supported; use <database>.<table>: <name>`。そのテーブルが同期中の場合も、この確認が先に働きます。
3. `SYNC` がテーブルを制限している間は `ERROR 6029 Table '<database>.<table>' is synchronizing, please try again later`。
4. 設定済みで未ロードのテーブルは `ERROR 6029 Table '<database>.<table>' has no initial data yet, please try again later`。

## 使用シナリオ

### シナリオ 1: 新規サーバーの起動

```bash
./mygramdb --config config.yaml
```

`auto_initial_snapshot: false` で、復元されたダンプもない場合、サーバーはリスナーを開いて `server_listening` をログに出しますが、何も読み込みません。`SYNC` または `DUMP LOAD` でテーブルが初期化されるまで、すべての読み取りは `6029` を返し、`INFO` は `readiness_reason: Initial data has not been loaded` を報告します。最後のテーブルにデータが入ると、サーバーは `server_ready` をログに出します。認証済みの CLI 接続を 1つ使って同期を開始し、進捗を確認します。

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC articles
OK SYNC STARTED table=articles
127.0.0.1:11016> SYNC STATUS
table=articles status=IN_PROGRESS progress=5000/10000 rows (50.0%) rate=2000 rows/s
127.0.0.1:11016> SYNC STATUS
table=articles status=COMPLETED rows=10000 time=5.0s gtid=uuid:456 replication=STARTED
```

`auto_initial_snapshot: true` なら、同じ起動でもオペレーターの操作は不要です。`INFO` は `Initial load is in progress` を報告し、ローダーが再試行を待っている間は `Initial load failed and will be retried` を報告します。ローダーがテーブルを断念すると、readiness は `Initial load failed and needs operator action` を報告し、ログに `startup_load_abandoned` が出ます。原因を直してから、そのテーブルに `SYNC <table>` を実行してください。

### シナリオ 2: マルチテーブル同期

```yaml
# config.yaml
tables:
  - name: "articles"
    # ...
  - name: "products"
    # ...
  - name: "users"
    # ...

replication:
  enable: true
  auto_initial_snapshot: false
```

1つのテーブルを同期し、`SYNC STATUS` が `COMPLETED` を返すまで待ってから、同じ認証済み CLI 接続で次のテーブルを開始します。

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC articles
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC products
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC users
127.0.0.1:11016> SYNC STATUS
table=users status=COMPLETED rows=5000 time=2.5s gtid=uuid:123 replication=STARTED
```

複数 DB のテーブル識別子には `SYNC app_db.articles` を使います。

### シナリオ 3: 計画的メンテナンス

```bash
# オフピーク時間帯（例: 午前2時）に SYNC をスケジュール
# cron に追加:
0 2 * * * printf 'AUTH \%s\nSYNC articles\n' "$MYGRAM_API_ADMIN_TOKEN" | mygram-cli
```

## グレースフルシャットダウン

`SYNC` 中に `SIGTERM` または `SIGINT` を受信すると、MygramDB はキャンセルを要求し、長時間操作が共有状態を使い終えるまで待ちます。

停止処理は、実行中の長時間操作がドレインするまで最大 30 秒待ちます。その時点でも操作が共有状態を使っている場合、サーバーはタイムアウトを報告し、ワーカーの実行中に依存オブジェクトを破棄しないよう保持します。

この 30 秒はドレイン待ちだけの期限です。ドレインの後にワーカーの終了待ちや後処理が続くため、全体では 30 秒を超えることがあります。プロセスマネージャーの停止猶予時間は、長時間操作と後処理が完了できる長さに設定してください。

キャンセル処理中は `SYNC STATUS` が `CANCELLING` を示します。終了前にキャンセルが完了すると `CANCELLED` になり、先に処理が終わるか失敗した場合は別の終了状態になります。

## 推奨事項

1. **本番環境では `auto_initial_snapshot: false` を使用**
   - 起動時に MySQL ソースから予期しない全件読み取りが発生するのを避ける
   - 同期のタイミングをオペレーターが制御できる

2. **SYNC の進捗を監視**
   - `SYNC STATUS` で進捗を追跡
   - 詳細情報はサーバーログを確認

3. **同時の DUMP LOAD を避ける**
   - ダンプを読み込む前に SYNC の完了を待つ
   - まず `SYNC STATUS` を確認

4. **オフピーク時間帯に SYNC をスケジュール**
   - cron などのスケジューラを使用
   - MySQL ソースへの読み取り負荷を低減

5. **SYNC 前にメモリを監視**
   - 利用可能なシステムメモリを確認
   - SYNC は自動的にメモリヘルスをチェック

## トラブルシューティング

### SYNC の開始に失敗する

**エラー:** `ERROR 4012 Memory critically low. Cannot start SYNC.`

**解決策:**
- 利用可能なシステムメモリを確認
- プロセス RSS を削減するか、より多くのメモリをプロビジョニングする（`memory.hard_limit_mb` は予約済みで、現時点ではプロセスメモリ上限を強制しません）
- ビルド設定でバッチサイズを削減

### 実行中に SYNC が失敗する

**エラー:** `status=FAILED error="MySQL connection lost"`

**解決策:**
- MySQL サーバーへの接続を確認
- MySQL の認証情報を確認
- MySQL サーバーのログを確認
- レプリケーションユーザーに十分な権限があることを確認

### エラー `2001`: ステートメントの時間制限

ソースがステートメントの時間制限（MySQL の `3024`、MariaDB の `1969`）を強制していると、スナップショットの `SELECT` が中断されます。MygramDB はこれを `2001` として報告し、ソースまたはプロキシの制限からこのアカウントを除外するよう案内します。ソースへの接続は、最初に `SET SESSION max_execution_time = 0`（MySQL）または `SET SESSION max_statement_time = 0`（MariaDB）で制限の解除を試みます。ソースがこれを拒否した場合は `session_statement_limit_not_lifted` がログに残り、アカウントのポリシーやプロキシが設定した制限は引き続き適用されます。

このエラーの後、自動初期ロードはそのテーブルを断念します。アカウントを制限から除外してから、`SYNC <table>` を実行してください。

### レプリケーションの開始に失敗する

**ステータス:** `replication=FAILED`

**解決策:**
- 詳細なエラーメッセージをサーバーログで確認
- MySQL の GTID が有効か確認: `SHOW VARIABLES LIKE 'gtid_mode';`
- binlog フォーマットが ROW か確認: `SHOW VARIABLES LIKE 'binlog_format';`
- レプリケーションユーザーの権限を確認: `SHOW GRANTS FOR 'repl_user'@'%';`

### エラー `2017`: デコードできない binlog イベント

XA prepare イベント、MariaDB のイベント単位の圧縮 query/row イベント、MySQL の `TRANSACTION_PAYLOAD_EVENT`（トランザクション圧縮）、`PARTIAL_UPDATE_ROWS_EVENT`（部分 JSON 行更新）は、生成元のサーバー設定を変えた後も binlog に残ります。古い位置から通常どおり再開すると同じイベントを再生するため、レプリケーションは再び停止します。

レプリケーションがエラーコード `2017` で停止した場合は、次の順で復旧します。

1. まず最も重要なテーブルに `SYNC` を実行します。MygramDB はそのテーブルを再構築し、スナップショットマーカーから共有ストリームを再開して、デコードできない区間を越えます。
2. `SYNC STATUS` が `COMPLETED` と `replication=STARTED` を返すまで待ちます。
3. 他のすべてのレプリケーション対象テーブルにも一つずつ `SYNC` を実行し、そのたびに同じ状態になるまで待ちます。

最初の復旧で共有ストリームが前進するため、再構築しないテーブルには、飛ばした区間の書き込みが反映されません。

監視対象テーブルの `TABLE_MAP` に完全な行メタデータがない場合、追加メタデータが不正な場合、またはカラム型の幅を判定できない場合も `2017` で停止します。再構築前にソースを `binlog_row_metadata=FULL` に設定してください。設定変更だけでは古い binlog イベントは修復されません。

`log_bin_compress` による MariaDB のイベント単位の圧縮は引き続き未対応で、`2017` の復旧対象です。通常の MariaDB row イベント内にある `COMPRESSED` `VARCHAR`/`TEXT` カラムは別物であり、MygramDB はインデックス化の前に展開します。圧縮カラムのペイロードが未知または破損している場合は row デコードエラー `2008` になり、通常の再接続処理に進みます。`2017` の手順は、イベントをデコードできない場合にだけ使ってください。

`api.admin_token` を設定している場合は、復旧手順全体を 1つの認証済み CLI 接続で実行してください。認証状態は接続単位であり、別々の `mygram-cli` プロセスには引き継がれません。

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> SYNC app_db.products
127.0.0.1:11016> SYNC STATUS
```

他の停止理由では、SYNC はドレイン済み位置から再開します。そのため、関係のないテーブルのコミットを飛ばしません。

## 関連項目

- [レプリケーションガイド](/ja/docs/replication)
- [設定リファレンス](/ja/docs/configuration)
- [パフォーマンスチューニング](/ja/docs/performance)
