---
title: MygramDB MySQL レプリケーション - GTID binlog ストリーミング設定
description: MygramDB の MySQL レプリケーション設定。GTID モード、ROW binlog 形式、レプリケーションユーザー権限、開始モード、対応する DML/DDL 操作、トラブルシューティング。
head:
  - - meta
    - name: keywords
      content: MygramDB レプリケーション, MySQL GTID, binlog ストリーミング, ROW binlog 形式, レプリケーションユーザー, スナップショット 開始モード, MySQL レプリカ
---

# MySQL レプリケーションガイド

MygramDB は、GTID ベースの binlog イベントを MySQL から読み取り、行の変更を検索インデックスへ反映します。

::: info 用語補足
**レプリケーション**は、MySQL 側の変更を別プロセスへ継続的に伝える仕組みです。MygramDB は MySQL の全文検索を置き換えるために、MySQL の binlog を読み続けて検索インデックスを更新します。
:::

## 前提条件

### MySQL サーバー要件

::: info ROW 形式の binlog とは
**ROW 形式**の binlog は「どの行がどう変わったか」を記録する形式です。MygramDB は変更後の行データを使ってインデックスを更新するため、STATEMENT 形式では足りず、ROW 形式が必要です。
:::

ソースサーバーは次の要件を満たす必要があります。確認はソースで実行します。満たしていない設定があると、「拒否コード」列のコードで起動が停止します（[ソースとテーブルの検証](#%E3%82%BD%E3%83%BC%E3%82%B9%E3%81%A8%E3%83%86%E3%83%BC%E3%83%95%E3%82%99%E3%83%AB%E3%81%AE%E6%A4%9C%E8%A8%BC)を参照）。

| 項目 | 必要な値 | 確認方法 | 拒否コード | 理由 |
| --- | --- | --- | --- | --- |
| データベース | MySQL 8.4/9.7/26.x、または MariaDB 10.11 以降（11.x と 12.x を含む） | `SELECT VERSION();` | 該当なし | 対応バージョン。MariaDB は 10.11、11.4、11.8、12.3 でテストしている |
| バイナリログ | `log_bin=ON` | `SHOW VARIABLES LIKE 'log_bin';` | `2008` | 無効だと読み取る binlog がない |
| GTID | MySQL は `gtid_mode=ON`。MariaDB はネイティブ GTID（設定不要） | MySQL: `SHOW VARIABLES LIKE 'gtid_mode';` | `2006`（MySQL） | MygramDB は GTID で読み取り位置を管理する |
| binlog 形式 | `binlog_format=ROW` | `SHOW VARIABLES LIKE 'binlog_format';` | `2008` | row イベントに変更後のデータが含まれる |
| 行イメージ | `binlog_row_image=FULL` | `SHOW VARIABLES LIKE 'binlog_row_image';` | `2008` | `UPDATE` と `DELETE` のイベントに、MygramDB が使うカラムをすべて含める |
| 行メタデータ | `binlog_row_metadata=FULL` | `SHOW VARIABLES LIKE 'binlog_row_metadata';` | `2008` | 各 `TABLE_MAP` イベントにカラム名が含まれる |
| チェックサム | `binlog_checksum=CRC32` | `SHOW VARIABLES LIKE 'binlog_checksum';` | `2008` | 適用前にすべてのイベントの整合性を検査する |
| イベント圧縮 | MySQL は `binlog_transaction_compression` が OFF、MariaDB は `log_bin_compress` が OFF | `SHOW VARIABLES LIKE '%compress%';` | `2008` | 圧縮された binlog イベントを MygramDB はデコードしない |
| 部分 JSON | MySQL は `binlog_row_value_options` に `PARTIAL_JSON` を含めない | `SHOW VARIABLES LIKE 'binlog_row_value_options';` | `2008` | 部分 JSON の更新（`PARTIAL_UPDATE_ROWS_EVENT`）はデコードしない |
| ストレージエンジン内蔵ログ | MariaDB は `binlog_storage_engine` が未設定 | `SHOW VARIABLES LIKE 'binlog_storage_engine';` | `2008` | エンジン統合のバイナリログにはイベント単位のチェックサムがない |
| レプリカの更新ログ | ソース自体がレプリカの場合のみ、MySQL は `log_replica_updates=ON`、MariaDB は `log_slave_updates=ON` | `SHOW VARIABLES LIKE 'log_%_updates';` | `2008` | 満たさないと、ソースへ複製された変更がそのバイナリログに届かない |
| 権限 | 後述の権限を付与したレプリケーションユーザー | `SHOW GRANTS FOR 'repl_user'@'%';` | 該当なし | 「レプリケーションユーザーを作成」を参照 |

### GTID モードを有効化

`gtid_mode` が `ON` でない場合は有効にします。

```sql
-- GTID モードを有効化
SET GLOBAL enforce_gtid_consistency = ON;
SET GLOBAL gtid_mode = OFF_PERMISSIVE;
SET GLOBAL gtid_mode = ON_PERMISSIVE;
SET GLOBAL gtid_mode = ON;
```

MariaDB では MySQL の `gtid_mode` / `enforce_gtid_consistency` 変数は使用しません。一意な `server_id` を設定し、バイナリログと `binlog_format=ROW` を有効にしてください。

::: warning 永続設定にも反映する
`SET GLOBAL` は稼働中の MySQL には反映されますが、再起動後に元へ戻る場合があります。本番環境では、`my.cnf` など MySQL の設定管理にも `gtid_mode=ON` と `enforce_gtid_consistency=ON` を書いてください。
:::

::: tip MariaDB の場合
MariaDB は MySQL と似ていますが、GTID の表現形式が異なります。MygramDB はサーバー種別を自動判定するため、設定ファイルでは同じ `mysql` セクションを使えます。
:::

### バイナリログを設定

[要件の表](#mysql-%E3%82%B5%E3%83%BC%E3%83%8F%E3%82%99%E3%83%BC%E8%A6%81%E4%BB%B6)の確認で別の値が返った場合は、ROW 形式に設定します。

```sql
-- ROW 形式に設定（my.cnf に追加して再起動）
SET GLOBAL binlog_format = ROW;
SET GLOBAL binlog_row_image = FULL;
```

```ini
[mysqld]
binlog_format = ROW
binlog_row_image = FULL
binlog_row_metadata = FULL
```

`binlog_row_metadata` は動的に変更できるため、再起動は不要です。MySQL では `SET PERSIST`、MariaDB では `SET GLOBAL` を使います。あわせて `[mysqld]` にも書いてください。MariaDB では、これが再起動後も設定を維持する手段になります。

::: code-group

```sql [MySQL]
SET PERSIST binlog_row_metadata = FULL;
```

```sql [MariaDB]
SET GLOBAL binlog_row_metadata = FULL;
```

:::

すでに書き込まれたイベントのメタデータは変わりません。変更前のイベントが再生範囲に残る場合は、ソース設定を変えた後、レプリケーション対象の全テーブルで `SYNC` を実行してください。監視対象テーブルのイベントにメタデータがない場合は、必要な設定を示すエラーを出して `2017` で停止します。オプションメタデータが不正な場合も `2017` で停止します。

イベント単位の binlog 圧縮は無効にしてください。MygramDB は、`binlog_transaction_compression` による MySQL の `TRANSACTION_PAYLOAD_EVENT` や、`log_bin_compress` による MariaDB の圧縮 query/row イベントをデコードしません。通常の row イベント内にある MariaDB の `COMPRESSED` `VARCHAR`/`TEXT` カラムは別で、こちらは MygramDB が展開してデコードします。

### ソースとテーブルの検証

レプリケーションが有効な場合、起動時にダンプの復元とリスナーの公開より先に、ソースと設定済みテーブルを確認します。リーダーは再接続のたびにソースの確認を繰り返し、テーブルもそのテーブルに影響する DDL の後にもう一度確認します。条件を満たさない場合は、サーバー設定なら[要件の表](#mysql-%E3%82%B5%E3%83%BC%E3%83%8F%E3%82%99%E3%83%BC%E8%A6%81%E4%BB%B6)のコード、テーブルなら以下の一覧のコードで停止します。

MySQL では、ソースがレプリカかどうかを調べるために `SHOW REPLICA STATUS` を実行します。このため、レプリケーションユーザーには `REPLICATION CLIENT` が必要です。MariaDB は `gtid_slave_pos` を使うので、この追加権限は要りません。

サーバーを起動せずに、実際のソースに対して同じソース・テーブルの確認を行うには `--check-source` を使います。

```bash
mygramdb -c config.yaml --check-source
```

このコマンドは、設定を検証し、ソースへ 1 回接続して、サーバー要件を確認してから、設定済みの各テーブルを確認します。すべて通ると `Source meets the requirements` を出力して終了コード 0 で終了します。サーバー要件の失敗は、その 1 件だけを報告します。それ以外は、条件を満たさないテーブルごとに、設定の順で 1 行ずつ `[<code description> (<code>)] <message>` の形式で stderr に出力します。最初の診断は起動時に報告されるものと同じで、終了コードもこれで決まります（[起動中に MygramDB が終了する](#startup-exit)を参照）。レプリケーションが無効なら要件の確認を省略して、終了コード 0 で終了します。ほかのコマンドラインフラグは[設定ガイド](/ja/docs/configuration)を参照してください。

各監視対象テーブルの `primary_key` には、そのカラム単独の `PRIMARY KEY` または `UNIQUE NOT NULL` 制約が必要です。

- NULL を許す単独カラムの UNIQUE キーは `2012` で拒否されます。
- 一意性が複合 `PRIMARY KEY` / `UNIQUE` 制約だけで保証されている場合は、`2011` で拒否されます。複合キーにも含まれるカラムでも、条件を満たす単独カラム制約があれば使えます。
- 子テーブルに、`ON UPDATE` または `ON DELETE` で `CASCADE`、`SET NULL`、`SET DEFAULT` を指定した外部キーがある場合は、`2012` で拒否されます。InnoDB はこうした子行の変更を row イベントに記録しないためです。MySQL 9.0 以降で `innodb_native_foreign_keys=OFF` の場合は、サーバー層が各子行のイベントを書き込むので対象外です。

MariaDB では、旧形式の `TIME(n)`、`DATETIME(n)`、`TIMESTAMP(n)`（`n > 0`）を使うカラムは、設定していないカラムでも `2012` で拒否されます。TABLE_MAP にその幅が記録されないためです。同じ型でも `n = 0` なら使えます。設定カラムの `year(2)` も `2012` で拒否されます。設定カラムの型、NULL 可否、照合順序、生成方法、生成式が変わった場合は、スキーマ変更として扱います。

名前の照合方法は、ソースの `lower_case_table_names` に従います。値が `0` の場合、row イベントと DDL のデータベース名・テーブル名は、設定した名前とバイト単位で一致する必要があります。それ以外の値では、どちらの経路でも ASCII の大文字小文字を区別しません。

初期スナップショットの読み込み、`SYNC`、binlog の取り込みには、同じドキュメント上限をバイト単位で適用します。主キーは 1 MiB、フィルタは 1 ドキュメントあたり最大 1,000 個、フィルタ名は 1 KiB、文字列フィルタ値は 64 KiB、正規化テキストと元テキストはそれぞれ 16 MiB です。上限を超える行は、初期読み込みまたは `SYNC` で失敗します。レプリケーション中に超過した場合は、エラーを報告し、GTID 位置を進めません。

### セッションのステートメント時間制限 {#session-statement-limit}

ソース側にステートメントの時間制限があると、スナップショットの `SELECT` が打ち切られることがあります。そのため、ソースへのすべての接続で、下表の文を実行して制限を解除します。影響を受けるのはそのセッションだけです。ソースがこの文を拒否しても接続は維持され、MygramDB はネイティブのエラー番号つきで `session_statement_limit_not_lifted` をログに記録します。

| | MySQL | MariaDB |
| --- | --- | --- |
| 各接続で実行する文 | `SET SESSION max_execution_time = 0` | `SET SESSION max_statement_time = 0` |
| 制限が強制され続けた場合のネイティブエラー | `3024` | `1969` |

制限が解除されないまま強制された場合は `2001` として報告され、ソースまたはプロキシの制限からこのアカウントを除外するよう促すヒントが付きます。このエラーの後、自動ロードはそのテーブルを断念します。アカウントを制限の対象外にしてから、`SYNC <table>` を実行してください。

### レプリケーションユーザーを作成

::: info binlog_row_image=FULL が必要な理由
`UPDATE` や `DELETE` で MygramDB がテキストカラム、主キー、フィルタカラムを正しく更新するには、行の十分な情報が binlog に含まれている必要があります。`MINIMAL` では必要なカラムが欠けることがあります。
:::

レプリケーション権限を持つユーザーを作成します。

```sql
-- レプリケーションユーザーを作成
CREATE USER 'repl_user'@'%' IDENTIFIED BY 'your_password';

-- レプリケーション権限を付与（binlog読み取りとGTID情報取得用）
GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'repl_user'@'%';

-- スナップショット作成用のSELECT権限を付与（必須）
-- 注意: 対象テーブルに対するSELECT権限が必要です
GRANT SELECT ON database_name.table_name TO 'repl_user'@'%';

-- 変更を適用
FLUSH PRIVILEGES;
```

| 権限 | 用途 |
| --- | --- |
| `REPLICATION SLAVE` | binlog の読み取り |
| `REPLICATION CLIENT` | GTID 情報の取得（必須） |
| `SELECT` | 初期スナップショットと `SYNC` でのテーブルデータの読み取り（必須） |

`GRANT` 文はオンラインで即座に反映されるため、再起動は不要です。複数のテーブルを同期する場合は、最小権限の原則に従い、対象の DB またはテーブルにだけ `SELECT` を付与してください。

### セキュリティ上の注意

- `mysql.ssl_enable` のデフォルトは `false` で、MySQL サーバーが TLS に対応していても TLS を使いません。暗号化接続を必須にするには `true` を設定してください。TLS を使わない場合、MySQL 接続とレプリケーション通信は暗号化されません。
- `mysql.ssl_verify_server_cert: true` にすると、CA チェーンとサーバーのホスト名も検証します。この設定には `mysql.ssl_ca` が必要です。検証を無効にした場合、通信は TLS で暗号化されますが、サーバーの身元は検証されません。
- `DUMP SAVE` で書き出したダンプファイルには、MySQL の host、port、database などのソースメタデータが含まれます。ユーザーとパスワードは記録されません。ダンプファイルにはインデックス化した内容も含まれるため、`chmod 600` のような厳しい権限をかけた保護済みのストレージに保管してください。

## 手動スナップショット同期

MygramDB は**手動スナップショット同期**に対応しており、起動時に MySQL ソースへかかる読み取り負荷を運用側で制御できます。

レプリケーションが有効な場合、起動は次の順に進みます。

1. ソースと設定済みテーブルを確認します。
2. `dump.load_on_startup` が設定され、ダンプが使える場合は、ダンプを復元します。
3. TCP と HTTP のリスナーを開きます。
4. まだデータのないテーブルを読み込みます。`auto_initial_snapshot` が `true` の場合、または要求した起動時ダンプを復元できなかった場合（読み込めない、検証に失敗した、別のソース用に書かれたもの）は、バックグラウンドで読み込みます。それ以外は、運用側が実行する `SYNC` または `DUMP LOAD` を待ちます。

初期データのないテーブルへの読み取りは、読み込みが終わるまで `6029`（HTTP 503）を返します。サーバーは、リスナーが開いた時点で `server_listening` を、設定済みの全テーブルにデータが入った時点で `server_ready` をログに記録します。現在の readiness は `/health/ready` または `INFO` の `readiness` フィールドで確認してください。

<DocDiagram name="startup-initial-index" alt="起動時、MygramDB はソースとテーブルを確認し、dump.load_on_startup が設定されていればダンプファイルを復元します。ダンプをソースと照合し、保存済みの GTID から binlog を最大 60 秒待って再生します。無効なダンプは復元しません。その後 TCP と HTTP のリスナーを開きます。auto_initial_snapshot が true の場合、または要求したダンプを復元できなかった場合は、未初期化の各テーブルをバックグラウンドで 1 つずつ読み込みます。ソースのエラー 2000、2002、2004 は再試行し、断念すると startup_load_abandoned をログに記録します。それ以外は、SYNC か DUMP LOAD で読み込むまで読み取りが 6029 を返します。全テーブルにデータが入るとサーバーは ready になります。" />

### 設定

デフォルトでは、MygramDB は起動時にスナップショットを作成しません（`replication.auto_initial_snapshot` は `false`）。

```yaml
replication:
  enable: true
  auto_initial_snapshot: false
  server_id: 12345
  start_from: "snapshot"
```

### 手動 SYNC コマンド

`SYNC` を実行すると、テーブルを手動で読み込めます。例は `api.admin_token` を設定している前提です。空なら `AUTH` は不要ですが、非ループバックのデプロイではトークンを設定してください。

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC app_db.articles
OK SYNC STARTED table=app_db.articles
127.0.0.1:11016> SYNC STATUS
```

単一 DB 構成では、代わりに `SYNC articles` を使います。

詳細は [SYNC コマンドガイド](/ja/docs/sync-command)を参照してください。

### 起動時の自動スナップショット

起動時に初期スナップショットを自動作成するには、次のように設定します。

```yaml
replication:
  auto_initial_snapshot: true
  start_from: "snapshot"
```

起動時に自動作成する場合は、単一テーブルでも複数テーブルでも `start_from: "snapshot"` を使います。

ローダーはリスナーが開いた後に動きます。未初期化のテーブルを、設定の順に 1 つずつ、通常の `SYNC` として読み込みます。実行中は、運用側の `SYNC`、`DUMP SAVE`、`DUMP LOAD`、`OPTIMIZE`、`REPLICATION START` が `4011` を返すので、その試行が終わってから再実行してください。

ローダーは、ソースの失敗 `2000`、`2002`、`2004` を再試行します。最初の再試行は 5 秒後で、その後は待ち時間を倍にしながら 300 秒まで延ばします。テーブルごとの試行回数に数えるのは、スナップショットの `SELECT` を送った後の失敗だけで、5 回目の失敗でそのテーブルの自動ロードを終了します。恒久的な失敗は、その場で終了します。断念されたテーブルは `6029` のままで、プロセスは動き続け、ログにはテーブル、エラーコード、メッセージを含む `startup_load_abandoned` が error レベルで記録されます。原因を取り除いてから `SYNC <table>` を実行してください。

初期ロードと `SYNC` の失敗では、分類されたソースのエラーコードがそのまま残り、メッセージにはロードの段階が加わります。`5009` はローダー内部の失敗にだけ使われます。

手動で同期すれば、起動時に予期しない MySQL 負荷がかかりません。読み取りを行う時間帯（たとえば負荷の低い時間帯）を選べ、進捗の確認や処理のキャンセルもできます。

### 複数テーブル・複数 DB でのスナップショットの一貫性

各テーブルには `<database>.<table>` というテーブル識別子があります。すべてのテーブルが 1 つの DB にある場合は、`articles` のような修飾なしの名前も使えます。設定が 2 つ以上の DB にまたがる場合、`SYNC`、`SEARCH`、各種クライアント API では修飾名を使ってください。

各テーブルは、それぞれ `START TRANSACTION WITH CONSISTENT SNAPSHOT` で独自の一貫性スナップショットを取ります。ストリーミングは、[レプリケーション開始オプション](#%E3%83%AC%E3%83%95%E3%82%9A%E3%83%AA%E3%82%B1%E3%83%BC%E3%82%B7%E3%83%A7%E3%83%B3%E9%96%8B%E5%A7%8B%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)の `snapshot` に示す位置から始まります。

テーブルは、スナップショット、再生、追従がすべて終わった時点で初期化済みになります。複数のテーブルを読み込む間は、テーブルごとにソースの位置が少しずれることがあります。レプリケーションが有効な場合、実行中の `SYNC` は共有リーダーを使うため、設定済みの全テーブルへの読み取りが `6029` を返します。

## レプリケーション開始オプション

`replication.start_from` で開始位置を指定します。各モードが開始する位置は、ソースによって異なります。

| `start_from` | MySQL | MariaDB |
| --- | --- | --- |
| `snapshot` | 初期スナップショットトランザクションを開く前に取得した保守的な GTID 下限。短い区間の変更が冪等に再適用されることがある | スナップショット自体の正確な binlog 位置を、`BINLOG_GTID_POS` で GTID に変換したもの |
| `latest` | `SHOW BINARY LOG STATUS` で得た現在位置 | `SELECT @@GLOBAL.gtid_binlog_pos` で得た現在位置 |
| `gtid=<position>` | GTID セット。`UUID[:tag]:txn[-txn]` の区間を、UUID ごとにカンマ区切りで指定する。トランザクション番号は `2^63−1` 未満 | MariaDB 独自の形式で、`domain-server-seq` をカンマ区切りで指定する |

### snapshot（推奨）

初期スナップショットと一緒に取得した位置から開始します（上の表を参照）。

```yaml
replication:
  start_from: "snapshot"
```

下の図は MySQL でのトランザクション境界をまたぐ引き継ぎを示しています。MygramDB は一貫性スナップショットの開始前に保守的な GTID 位置を取得し、凍結ビューでテーブルを読み込みます。その間も新規書き込みは binlog に蓄積され、スナップショット完了後に下限値からストリーミングを開始します。取得からトランザクション開始までの変更は再適用されることがあります。MariaDB ではスナップショット自体の binlog 位置から再開します。

<DocDiagram name="gtid-snapshot-handoff" alt="MySQLで、MygramDBが一貫性スナップショットを開始する前に保守的なGTID下限を取得し、凍結ビュー内での読み込み中にbinlogへ蓄積した変更をその下限から再生するタイムライン図" />

**動作:**
- データの一貫性のため `START TRANSACTION WITH CONSISTENT SNAPSHOT` を使用

**使うタイミング:**
- 初期セットアップ（ほとんどの場合に推奨）
- 一貫性のあるポイントインタイムビューが必要な場合
- ゼロから開始する場合

### latest

現在の GTID 位置から開始します。履歴データは無視します。

```yaml
replication:
  start_from: "latest"
```

**動作:**
- MygramDB 起動後の変更のみを取得

**使うタイミング:**
- リアルタイム変更のみが必要な場合
- 履歴データが重要でない場合

### `gtid=<position>` {#start-from-gtid}

検証済みの GTID セットまたはリストから開始します。受け付ける形式は、ソースごとに上の表のとおりです。

::: info タグ付き GTID とは
MySQL 8.4 以降では、トランザクションのまとまりにタグを付けられます。表記は `UUID:tag:txn` です（例: `3E11FA47-71CA-11E1-9E33-C80AA9429562:batch:1-50`）。同じソースでも、タグ付きとタグなしの GTID は別々に数えられます。MygramDB はタグ付きのトランザクションも複製し、ほかの GTID と同じようにレプリケーション位置へ記録します。
:::

```yaml
replication:
  start_from: "gtid=3E11FA47-71CA-11E1-9E33-C80AA9429562:100"
```

**使うタイミング:**
- 特定のポイントからの手動リカバリ
- テストやデバッグ

MySQL で `UUID:txn` や `UUID:tag:txn` と書いた位置は、そのトランザクションまでを意味します。MygramDB は、再接続時にそれ以前のトランザクションを要求しないよう、`UUID:1-txn` や `UUID:tag:1-txn` に広げます。どちらの GTID 形式にも合わない値は、`gtid=,` のように区切り文字しかない値も含めて、設定検証で拒否されます。

## サポートされている操作

### DML 操作

MygramDB は次の操作を自動的に処理します。

- **INSERT**（WRITE_ROWS イベント）
  - 新しいドキュメントをインデックスとドキュメントストアに追加
- **UPDATE**（UPDATE_ROWS イベント）
  - ドキュメントの内容とフィルタを更新
  - テキストが変わった場合は再インデックス化
- **DELETE**（DELETE_ROWS イベント）
  - インデックスとドキュメントストアからドキュメントを削除

<DocDiagram name="live-replication-sequence" alt="MySQL が行イベントを上限付きキューへ送り、ワーカーが1件ずつ取り出して Index と DocStore を更新し、影響するキャッシュを無効化するシーケンス図" />

### DDL 操作

::: warning スキーマ変更後は再同期を検討
`text_source`、`primary_key`、`filters`、`required_filters` に関係するカラムを変更した場合は、スキーマまたは設定を修正してから `SYNC` で再構築してください。再起動だけではレプリケーションは再開しません。
:::

MygramDB は次の DDL を処理します。

| 文 | MygramDB の動作 | 復旧 |
| --- | --- | --- |
| `TRUNCATE TABLE` | テーブルのすべてのドキュメントとすべてのポスティングリストをクリアし、ドキュメント ID カウンターをリセットする | 不要 |
| `DROP TABLE`（複数テーブル指定のどこかに設定済みテーブルがある場合を含む） | GTID を進める前にレプリケーションを停止し、現在のインデックスとドキュメントストアはそのまま残す。設定済みテーブルを自動でクリアすることはない | 互換性のあるスキーマを戻すか設定を更新してから、`SYNC` を実行する |
| 設定済みカラムと無関係な `ALTER TABLE`（例: `ADD COLUMN new_col VARCHAR(100)`） | 警告を出したうえで継続する | 不要 |
| 設定済みの主キー、テキストソース、フィルタカラムに互換性のない変更を加える `ALTER TABLE`（例: `MODIFY COLUMN content TEXT`） | GTID を進める前にレプリケーションを停止する | スキーマまたは設定を修正してから `SYNC` を実行する。再起動だけではレプリケーションは再開しない |
| `CREATE INDEX`、`DROP INDEX` | `ALTER TABLE` と同様に、監視対象テーブルのスキーマを再検証する。設定済みの `primary_key` に必要な単独カラムの UNIQUE インデックスを削除すると、スキーマが非互換になり、GTID を進める前に停止する | 条件を満たす `PRIMARY KEY` または `UNIQUE NOT NULL` 制約を戻してから、`SYNC` を実行する |
| 名前変更: `RENAME TABLE`、`ALTER TABLE ... RENAME TO`、`ALTER TABLE ... AS`、設定済みテーブル名への名前変更 | どちらの方向も認識する。リーダーは GTID を進める前に変更前と変更後の修飾名を照合する。設定済みテーブルの識別子が変わる名前変更では停止する | スキーマを意図した状態にし、設定を更新してから `SYNC` を実行する |
| パーティションの `DROP`、`TRUNCATE`、`EXCHANGE`、`CONVERT`、テーブルスペースの `DISCARD`、`IMPORT`、`CREATE OR REPLACE TABLE` | 設定済みテーブルの行を row イベントなしで削除・置換・移動するため、`2017` で停止する | 変更に対処してから `SYNC` を実行する |
| 設定済みデータベースに対する `DROP DATABASE` | 識別子の大文字小文字にかかわらず `2012` で停止する | 該当なし |

どちらの方向の名前変更も認識します。

```sql
ALTER TABLE articles_archive RENAME TO articles;
ALTER TABLE articles RENAME TO articles_archive;
RENAME TABLE articles_archive TO articles;
```

## サポートされているカラム型

MygramDB は次の MySQL カラム型をレプリケートできます。

| 分類 | 型 |
| --- | --- |
| 整数 | TINYINT、SMALLINT、INT、MEDIUMINT、BIGINT（signed/unsigned） |
| 文字列 | VARCHAR、CHAR、TEXT、ENUM、SET |
| 日時 | DATE、TIME、DATETIME、TIMESTAMP（小数秒対応） |
| 数値 | DECIMAL、DOUBLE |
| 特殊 | BIT |

設定済みの主キー、テキストソース、フィルタカラムには `BINARY`、`VARBINARY`、`BLOB` を使えません。設定で使用する文字列カラムには、`utf8mb4`、`utf8`/`utf8mb3`、`ascii` のいずれかの照合順序が必要です。

`FLOAT` は binlog からデコードできますが、結果セットと行イメージで同じ値を保持できないため、設定済みの主キー、テキストソース、フィルタ、`required_filters` のカラムには使えません。`JSON`、`GEOMETRY` とそのサブタイプ、`VECTOR`、`BINARY`、`VARBINARY`、`BLOB`、`ZEROFILL`、未知のカラム型も、設定済みカラムでは拒否されます。

MariaDB の `COMPRESSED` `VARCHAR`/`TEXT` row カラムは、インデックス化の前に展開されます。非圧縮、raw deflate、zlib のペイロード形式に対応しており、宣言されたテキスト型と照合順序が同じ検査を通れば使えます。

### required filter の日時値

初期 `SELECT` と binlog の row イベントは、同じ `required_filters` の述語を使います。比較は値の種類ごとに次のとおりです。テキストは保存されたバイト列、`TIMESTAMP` は UTC エポック、`TIME` は時刻の秒数で比べます。`DATE` は日付だけの意味を保ちます。`DATETIME`、`TIMESTAMP`、`TIME` のフィルタ値には小数秒を含められ、両方の経路に同じ精度とタイムゾーンの規則が適用されます。

日時は、設定した `mysql.datetime_timezone` に対応する通常の日時リテラルで書いてください。フィルタ値の末尾に `Z` や数値オフセットを付けると拒否されます。

宣言した型に変換できない required filter の値（`type: int` に対する `value: "abc"` など）は、`1004` で拒否されます。この確認は、設定の読み込み時、`mygramdb -t`、`CONFIG VERIFY` で行われ、ソースには接続しません。

### TABLE_MAP メタデータ

MygramDB は、テーブルが設定対象かを判断する前に、各カラムの `TABLE_MAP` 型メタデータを読み取ります。行幅を判定するため、binlog に流れるすべてのテーブルが対象です。未知の型やサイズを決められない型があると、未設定テーブルであっても `2017` でリーダーが停止します。最後に適用した GTID の位置は進まないため、再接続しても同じイベントに到達します。

オプションメタデータの扱いは異なります。監視対象テーブルでオプションメタデータが欠落または不正な場合は `2017` で停止するため、ソースは監視対象のイベントを書き込む時点で `binlog_row_metadata=FULL` を有効にしておく必要があります。未設定テーブルや、`SYNC` スナップショットが対象行をカバーしている場合は、オプションメタデータを解析しません。

メタデータのデコーダーは、`DECIMAL`、`CHAR`、`ENUM`、`SET`、`JSON`、`GEOMETRY` を含む各型のバイト順とペイロード長を、対応するすべての MySQL と MariaDB のシリーズで処理します。設定済みカラムの可否は、前述の制限に従います。

未知のイベント型は、イベントヘッダーにスキップ可能を示す `LOG_EVENT_IGNORABLE_F` フラグがある場合だけ読み飛ばします。フラグがなければ `2017` で停止します。

## レプリケーション機能

### GTID 一貫性

- スナップショットと binlog レプリケーションは、一貫性のあるスナップショットトランザクションで調整します
- 開始位置は MySQL と MariaDB で異なり、トランザクション開始前の短い区間の変更が冪等に再適用されることがあります。詳しくは[レプリケーション開始オプション](#%E3%83%AC%E3%83%95%E3%82%9A%E3%83%AA%E3%82%B1%E3%83%BC%E3%82%B7%E3%83%A7%E3%83%B3%E9%96%8B%E5%A7%8B%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)を参照してください

### GTID 位置と復旧 {#gtid-position}

- `start_from` は、[レプリケーション開始オプション](#%E3%83%AC%E3%83%95%E3%82%9A%E3%83%AA%E3%82%B1%E3%83%BC%E3%82%B7%E3%83%A7%E3%83%B3%E9%96%8B%E5%A7%8B%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)のとおりに開始位置を決めます
- `DUMP SAVE` は GTID をダンプに記録し、`DUMP LOAD` または起動時復元はその GTID をリーダーの次の位置として設定します。手動の `DUMP LOAD` 前からリーダーが停止していた場合は、読み込み後も停止したままです。
- 初期 `SYNC` は、`start_from: snapshot` と同じ位置を取得します。通常の引き継ぎでは、`SYNC` 前にドレインした GTID から共有リーダーを再開します。`2017` の復旧ではスナップショットマーカーから再開し、デコードできない区間を越えます

### 自動検証

- 起動時、リスナーを開く前に、サーバー要件と設定済みの各テーブルを確認します。`mygramdb --check-source` なら、サーバーを起動せずに同じ確認を実行できます
- 要件を満たさない場合は、エラーコードと、問題のある設定を報告します

### 自動再接続

- 接続断と一時的な処理エラーが起きると、最後に適用した GTID から再試行します。失敗時は位置を進めません
- MySQL のデッドロック（`1213`）、クエリ中断（`1317`）、メタデータ取得中の接続断は再試行可能なエラーとして扱います
- 同じ GTID で処理に 3回連続して失敗すると停止します。一時的なメタデータ取得エラーは `SCHEMA_INCOMPATIBLE` にしません
- 組み込みの再試行スケジュールを使います。`reconnect_backoff_min_ms` と `reconnect_backoff_max_ms` は予約済みで適用されません

### マルチスレッド処理

- リクエストの処理にスレッドプールを使います
- パフォーマンスの調整用に、キューサイズを設定できます

## レプリケーションの監視

### レプリケーション状態を確認

認証済みの CLI 接続を 1 つ使います。

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION STATUS
```

レスポンス:

```
OK REPLICATION
status: running
current_gtid: 3E11FA47-71CA-11E1-9E33-C80AA9429562:1-100
processed_events: 12345
queue_size: 0
crc_errors: 0
schema_incompatible: false
last_error_code: 0
last_error:
last_applied_unixtime: 1790553600
seconds_since_last_applied: 0
END
```

### レプリケーションを停止

binlog レプリケーションを停止します。インデックスは読み取り専用になります。

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION STOP
```

### レプリケーションを開始

binlog レプリケーションを再開します。

```text
$ ./build/bin/mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> REPLICATION START
```

## トラブルシューティング

### "GTID mode is not enabled on MySQL server"

**解決策**: [GTID モードを有効化](#gtid-%E3%83%A2%E3%83%BC%E3%83%88%E3%82%99%E3%82%92%E6%9C%89%E5%8A%B9%E5%8C%96)の手順で GTID モードを有効にし、MygramDB を再起動します。

### "Binary log format is not ROW"

**解決策**: [バイナリログを設定](#%E3%83%8F%E3%82%99%E3%82%A4%E3%83%8A%E3%83%AA%E3%83%AD%E3%82%AF%E3%82%99%E3%82%92%E8%A8%AD%E5%AE%9A)の手順で binlog 形式を ROW に設定し、`my.cnf` にも書いてください。

### 起動中に MygramDB が終了する {#startup-exit}

終了コードは、失敗した段階を表します。

| 終了コード | 条件 |
| --- | --- |
| `78` | 引数、設定ファイル、設定の検証、テーブル初期化の失敗。root での実行の拒否、ソースの認証失敗（`2003`）、権限不足・未対応のソース設定・互換性のないテーブルなど、原因が特定されたソース要件の失敗も含みます。 |
| `1` | それ以外の失敗。ソースに到達できない場合、ソースの確認が `2000`、`2001`、`2002`、`2004` を返した場合、ログやダンプのディレクトリの準備、デーモン化、リーダーの初期化、リスナーの bind の失敗です。 |

サーバーを起動せずにソースやテーブルの失敗を再現するには、`mygramdb -c <config> --check-source` を実行します。同梱の systemd ユニットは、失敗したサービスを 5 秒後に再起動しますが、終了コード `78` では再起動しません。原因を取り除いてから、サービスを起動し直してください。

### 自動ロードが `startup_load_abandoned` で止まった

プロセスは応答を続けていますが、ログに示されたテーブルにはデータがなく、そのテーブルへの読み取りは `6029` を返します。ログには、テーブル、エラーコード、メッセージが含まれます。よくある原因は、ステートメント時間制限が強制されている場合（[セッションのステートメント時間制限](#session-statement-limit)を参照）と、5 回の試行を通じてソースが失敗し続けた場合です。原因を取り除いてから `SYNC <table>` を実行してください。`SYNC STATUS` の `error` フィールドに失敗メッセージが表示されます。

### フィルタ型の不一致（`2012`）

フィルタカラムに設定した `type` がソースのカラム型を受け付けない場合、テーブルごとに 1 件の診断として、型が一致しないフィルタカラムをすべて列挙して報告します。required filter が先に並びます。各項目の末尾には、受け付ける型が示されます。

```text
Configured filter column 'comic_type_id' expects type 'int' but MySQL reports 'tinyint unsigned' in 'mydb.comics' (use type: tinyint_unsigned); Configured filter column 'flag' expects type 'int' but MySQL reports 'tinyint(1)' in 'mydb.comics' (use one of: tinyint, boolean)
```

項目の末尾が `(no filter type accepts this column type)` の場合、そのカラムはフィルタに使えません。各フィルタ型が受け付けるソースのカラム型は、[仕様](https://github.com/libraz/mygram-db/blob/main/spec/config-keys.md)にまとまっています。

### "Replication lag is high"

**考えられる原因:**
- MySQL の書き込み量が多い
- MygramDB のリソースが足りない
- ネットワークのレイテンシが大きい

**解決策:**
- 設定の `replication.queue_size` を増やす
- MygramDB レプリカを追加するか、上流の書き込み負荷を下げる。`build.parallelism` は予約済みで、現在は適用されません

`replication_seconds_since_last_applied` は、MySQL の書き込み状況とリーダーの状態を合わせて確認してください。この値は適用済み GTID が進んだときに更新されるため、大きい値は「最近イベントを適用していない」ことを示します。ソースがアイドル状態のときは、この値だけでリーダーが遅れているとは断定できません。レプリケーションを利用できないとき、`/health/ready` は `503` を返します。`INFO` でも、同じ全体の readiness と `data_initialized` を確認できます。

### "Lost connection to MySQL server during query"

接続断や再試行可能なソースクエリエラーが起きると、最後に適用した GTID からイベントを再処理します（[自動再接続](#%E8%87%AA%E5%8B%95%E5%86%8D%E6%8E%A5%E7%B6%9A)を参照）。同じ GTID で処理に 3 回連続して失敗するとレプリケーションが停止します。その場合は、報告されたエラーの原因を取り除いてから復旧してください。次のバックオフ項目は、将来の互換性のために受け付けますが、現在は適用されません。

```yaml
replication:
  reconnect_backoff_min_ms: 500
  reconnect_backoff_max_ms: 10000
```

### "Schema mismatch after ALTER TABLE"

**解決策**: スキーマ変更後にスナップショットを再構築します。

1. MygramDB を停止
2. 新しいスキーマに合わせて設定ファイルを更新
3. MygramDB を再起動
4. `SYNC` を実行して、対象テーブルを再構築

### デコードできない binlog イベントから復旧する

レプリケーションがエラーコード `2017` で停止した場合、ストリームにこのビルドではデコードできないイベントがあります。主な原因は次のとおりです。

- 監視対象テーブルの TABLE_MAP メタデータが欠落または不正
- サイズを計算できない TABLE_MAP のカラム型
- 不正な GTID イベント（トランザクション番号が 0 など）
- XA prepare イベント
- MySQL の `TRANSACTION_PAYLOAD_EVENT` または `PARTIAL_UPDATE_ROWS_EVENT`
- `log_bin_compress` で圧縮された MariaDB のイベント（イベント単位の MariaDB 圧縮は未対応）

イベントを生成したサーバー設定を変えても、すでに書き込まれたイベントは binlog から消えません。古い GTID から再開すると、同じ位置で再び停止します。

これは、通常の row イベント内にある MariaDB の `COMPRESSED` `VARCHAR`/`TEXT` カラムとは別の問題です。MygramDB はこのカラムをインデックス化する前に展開します。ペイロードが不正、未知、または破損している場合は、row のデコード失敗としてエラー `2008` になり、通常の再接続処理に進みます。`2017` の復旧手順の対象ではありません。

まず、最も重要なテーブルに `SYNC` を実行し、`replication=STARTED` が表示されて完了するまで待ちます。その後、ほかのレプリケーション対象テーブルすべてにも `SYNC` を実行してください。最初の `SYNC` は、新しいスナップショットマーカーから共有リーダーを再開し、デコードできない区間を飛ばします。再構築しなかったテーブルには、その区間の書き込みが反映されません。

`2017` 以外のレプリケーション失敗では、`SYNC` は区間を飛ばさず、ドレイン済みの位置から再開します。コマンドの手順は [SYNC コマンド](/ja/docs/sync-command#%E3%82%A8%E3%83%A9%E3%83%BC-2017-%E3%83%86%E3%82%99%E3%82%B3%E3%83%BC%E3%83%88%E3%82%99%E3%81%A6%E3%82%99%E3%81%8D%E3%81%AA%E3%81%84-binlog-%E3%82%A4%E3%83%98%E3%82%99%E3%83%B3%E3%83%88) を参照してください。

MySQL は、致命的な binlog ダンプの失敗をエラー `1236` で報告します。必要な GTID がパージされたとソースのメッセージに書かれている場合だけ、利用できない位置として扱い、`SYNC` による復旧を案内します。ソースより先行しているレプリカ、過大なパケット、破損または切り詰められた binlog の場合は、ソースのメッセージを含む `2008` で停止します。MariaDB の `REPLICATION START` はパージ済みの位置を開始前に拒否します。

## 推奨事項

1. **GTID モードを使う**: スナップショットと binlog の位置を揃えるためです
2. **初期セットアップには `snapshot` 開始モードを使う**
3. **レプリケーション遅延を定期的に監視する**
4. **重要なスキーマ変更の後はスナップショットを再構築する**
5. **本番環境にデプロイする前に設定をテストする**
6. **復旧用に `DUMP SAVE` または `SYNC` を使う**: GTID とデータを復旧可能な状態にします
7. **高可用性のために複数のレプリカを使う**

## 設定例

レプリケーションの設定例です。

```yaml
mysql:
  host: "127.0.0.1"
  port: 3306
  user: "repl_user"
  password: "your_password"
  database: "mydb"
  use_gtid: true
  binlog_format: "ROW"
  binlog_row_image: "FULL"

replication:
  enable: true
  server_id: 83917                # 1 から 4294967295 の一意な値
  start_from: "snapshot"          # snapshot|latest|gtid=<position>
  queue_size: 10000
  reconnect_backoff_min_ms: 500   # 予約済み / 現在は未強制
  reconnect_backoff_max_ms: 10000 # 予約済み / 現在は未強制
```

## 関連項目

- [SYNC コマンドガイド](/ja/docs/sync-command) - 手動スナップショット同期
- [設定ガイド](/ja/docs/configuration) - 設定リファレンス
- [管理コマンド](/ja/docs/admin-commands#replication-status) - REPLICATION コマンド
