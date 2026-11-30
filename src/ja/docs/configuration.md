---
title: MygramDB 設定リファレンス - config.yaml の全項目
description: MygramDB の設定リファレンス。MySQL 接続、テーブルとフィルタの定義、N-gram、同義語、レプリケーション、メモリ、API サーバー、レート制限、BM25、クエリキャッシュ、ダンプ、ネットワーク ACL、ログを説明します。
head:
  - - meta
    - name: keywords
      content: MygramDB 設定, config.yaml, ngram_size, verify_text, required_filters, BM25 設定, クエリキャッシュ, network allow_cidrs, ランタイム変数
---

# 設定

MygramDB は YAML または JSON の設定ファイルを読み込みます。起動時に組み込み JSON Schema で検証されるため、未知のキー、型違い、必須項目不足、無効な enum 値は起動前に検出されます。

::: info このページの読み方
最初は「MySQL 接続」「tables」「replication.server_id」「network.allow_cidrs」だけ理解すれば動かせます。その他の項目は、検索精度、メモリ使用量、運用方法を調整したくなった段階で読めば十分です。
:::

## 最小設定例

```yaml
mysql:
  host: "127.0.0.1"
  user: "repl_user"
  password: "your_password"
  database: "mydb"

tables:
  - name: "articles"
    text_source:
      column: "content"

replication:
  server_id: 83917

network:
  allow_cidrs:
    - "127.0.0.1/32"
```

`mysql.user`、`mysql.database`、1 つ以上のテーブルは、環境変数による上書きを適用した後に必須です。`MYGRAM_MYSQL_USER` と `MYGRAM_MYSQL_DATABASE` で値を指定する場合は、`mysql` ブロックを省略できます。

レプリケーションはデフォルトで有効で、その場合は `replication.server_id` が必須です。`1` から `4294967295` までの 0 以外の値を指定し、MySQL レプリカや他の MygramDB インスタンスと重複させないでください。

::: tip 最小設定の次に行うこと
設定ファイルを書いただけでは既存データは読み込まれません。起動後に `SYNC articles` のように対象テーブルを同期し、`SYNC STATUS` で完了を確認してください。
:::

::: info 用語補足
**server_id** は、MySQL レプリケーションの接続を識別する番号です。同じ MySQL に接続する他の MySQL レプリカや MygramDB と重複させないでください。重複すると、MySQL 側が両者を区別できなくなります。
:::

以下のリファレンス表で「`SET` で変更可」とあるキーは、稼働中のサーバーで変更できます。それ以外のキーは、次の起動時に反映されます。

## MySQL / MariaDB 接続

MygramDB は MySQL 8.4/9.7/26.x と MariaDB 10.11+/11.x/12.x に対応します。どちらも同じ `mysql` セクションを使います。MygramDB は機能プローブでサーバーの種類を判定し、適切な GTID 形式を選びます。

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
  connect_timeout_ms: 3000
  read_timeout_ms: 3600000
  write_timeout_ms: 3600000
  session_timeout_sec: 3600
  datetime_timezone: "+09:00"
  ssl_enable: true
  ssl_ca: "/etc/mygramdb/mysql-ca.pem"
  ssl_cert: "/etc/mygramdb/mysql-client-cert.pem"
  ssl_key: "/etc/mygramdb/mysql-client-key.pem"
  ssl_verify_server_cert: true
  ignored_ddl_prefixes: []
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `host` | string | `127.0.0.1` | ソースのホスト |
| `port` | integer | `3306` | ソースのポート。`1`〜`65535` |
| `user` | string | なし（必須） | レプリケーション用アカウント。環境変数による上書き後に空であってはならない |
| `password` | string | `""` | アカウントのパスワード |
| `database` | string | なし（必須） | `tables` のデフォルトのデータベース。空でない SQL 識別子 |
| `use_gtid` | boolean | `true` | `true` のみ指定できる |
| `binlog_format` | string | `ROW` | ソースの値を検証する。`ROW` のみ指定できる |
| `binlog_row_image` | string | `FULL` | ソースの値を検証する。`FULL` のみ指定できる |
| `connect_timeout_ms` | integer | `3000` | 接続タイムアウト（ミリ秒）。`100`〜`60000` |
| `read_timeout_ms` | integer | `3600000` | 読み取りタイムアウト（ミリ秒）。`1000`〜`86400000` |
| `write_timeout_ms` | integer | `3600000` | 書き込みタイムアウト（ミリ秒）。`1000`〜`86400000` |
| `session_timeout_sec` | integer | `3600` | セッションタイムアウト（秒）。`60`〜`86400` |
| `datetime_timezone` | string | `+00:00` | `DATETIME` と `DATE` の値、および日時型の `required_filters` のリテラルを解釈するオフセット（`±HH:MM`） |
| `ssl_enable` | boolean | `false` | TLS を有効にする |
| `ssl_verify_server_cert` | boolean | `true` | サーバー証明書を検証する。検証付き TLS では `true` のままにする |
| `ssl_ca` | string | `""` | サーバー証明書に署名した CA 証明書。`ssl_enable` と `ssl_verify_server_cert` がどちらも `true` の場合は必須 |
| `ssl_cert`、`ssl_key` | string | `""` | クライアント証明書と鍵。ソースがクライアント証明書認証を求める場合だけ必要 |
| `ignored_ddl_prefixes` | string[] | `[]` | スキップする単独 DDL のプレフィックス。後述 |

TLS はデフォルトで無効です。上の例では有効にしているため、証明書のパスはサーバー上にあるファイルへ置き換えてください。TLS を使わないソースに接続する場合は、`ssl_enable: false` にして証明書のパスを削除します。

`TIME` は秒数で表す期間なので、`datetime_timezone` のオフセットを使いません。`TIMESTAMP` は常に UTC として扱います。

::: tip DATETIME と TIMESTAMP の違い
MySQL の `DATETIME` は、タイムゾーン情報を持たない日時です。MygramDB は `datetime_timezone` を使って、その値がどのタイムゾーンの時刻かを判断します。`TIMESTAMP` は MySQL が UTC に変換して保持するため、この設定の影響を受けません。
:::

次の `mysql` キーは環境変数で上書きできます。`mysql` ブロックがなくても環境変数は適用されます。空文字列を設定した環境変数は、未設定として扱います。

| キー | 環境変数 |
|-----|----------|
| `mysql.host` | `MYGRAM_MYSQL_HOST` |
| `mysql.port` | `MYGRAM_MYSQL_PORT` |
| `mysql.user` | `MYGRAM_MYSQL_USER` |
| `mysql.password` | `MYGRAM_MYSQL_PASSWORD` |
| `mysql.database` | `MYGRAM_MYSQL_DATABASE` |

`MYGRAM_MYSQL_PORT` は `1` から `65535` までの整数でなければならず、無効な値の場合は起動に失敗します。

`ignored_ddl_prefixes` にエントリを追加するのは、分類されていない単独の DDL `QUERY_EVENT` を確認し、安全にスキップできると分かった場合だけにしてください。各エントリは次の条件を満たす必要があります。

- 空でなく、セミコロンを含まない。
- `ALTER`、`ANALYZE`、`CHECK`、`CREATE`、`DROP`、`OPTIMIZE`、`RENAME`、`REPAIR`、`TRUNCATE` のいずれかで始まる（大文字小文字は区別しません）。DML のプレフィックスは拒否されます。

このリストは、設定済みテーブルとデータベースの安全確認を上書きしません。設定済みデータベースに対する `DROP DATABASE` や `DROP SCHEMA` は、`DROP` を指定していてもレプリケーションを停止します。

`mysql.binlog_format` と `mysql.binlog_row_image` は、MySQL や MariaDB の設定を変更しません。ソースでは `binlog_row_metadata=FULL` も設定してください。これはサーバー側の設定で、MygramDB の設定キーではありません。ソースとテーブルの要件、および拒否される条件は [MySQL レプリケーション](/ja/docs/replication#%E3%82%BD%E3%83%BC%E3%82%B9%E3%81%A8%E3%83%86%E3%83%BC%E3%83%95%E3%82%99%E3%83%AB%E3%81%AE%E6%A4%9C%E8%A8%BC)を参照してください。

### 必須の MySQL 設定

```ini
log_bin = ON
binlog_format = ROW
binlog_row_image = FULL
binlog_row_metadata = FULL
binlog_checksum = CRC32
```

これらは MySQL または MariaDB のソース側に設定します。MygramDB は起動時と再接続時に値を検証し、不足があればエラー 2008 を返します。YAML の `mysql` セクションからは、ソースサーバーの設定を変更できません。

ソースは、圧縮されていない binlog イベントを書き込む必要があります。MySQL では `binlog_transaction_compression=OFF`、MariaDB では `log_bin_compress=OFF` にします。MySQL の `binlog_row_value_options` に `PARTIAL_JSON` を含めないでください。

MySQL では GTID を有効にします。

```ini
gtid_mode = ON
enforce_gtid_consistency = ON
```

MariaDB では、ネイティブの `domain-server-sequence` 形式の GTID を使います。`server_id` を設定し、ROW 形式の binlog を有効にして、`binlog_storage_engine` は未設定のままにします。

ソース自体がレプリカの場合は、複製した変更を binlog に書き込むため、MySQL では `log_replica_updates`、MariaDB では `log_slave_updates` も有効にします。

ソースへの接続ごとに、MySQL では `SET SESSION max_execution_time = 0`、MariaDB では `SET SESSION max_statement_time = 0` を実行します。サーバー全体に文の実行時間制限があっても、初期スナップショットが途中で打ち切られないようにするためです。この文はそのセッションだけに効き、追加の権限は不要です。ソースがこの文を拒否した場合も接続は維持され、MygramDB はネイティブのエラー番号を付けて `session_statement_limit_not_lifted` をログに出します。制限が残ったままの場合（MySQL のエラー 3024、MariaDB のエラー 1969）は、ソースまたはプロキシの制限からこのアカウントを除外するヒントを添えて、エラー 2001 として報告されます。自動初期ロードはこのエラーでそのテーブルを断念します。制限を直したあとで `SYNC <table>` を実行してください。

### 必須権限

```sql
GRANT SELECT, REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'repl_user'@'%';
FLUSH PRIVILEGES;
```

::: warning 権限を絞る場合
本番では、`SELECT` を `*.*` ではなく検索対象の DB だけに絞れます。ただし、初期 `SYNC` には対象テーブルの読み取り権限が必要で、binlog への追従には `REPLICATION SLAVE` と `REPLICATION CLIENT` が必要です。
:::

## テーブル設定

各テーブルは `<database>.<table>` のテーブル識別子を持ちます。

MygramDB は、レプリケーションを始める前に、ソースの要件、主キーの一意性、外部キーの更新・削除動作、カラム定義を検証します。拒否される条件とエラーコードは [MySQL レプリケーション](/ja/docs/replication#%E3%82%BD%E3%83%BC%E3%82%B9%E3%81%A8%E3%83%86%E3%83%BC%E3%83%95%E3%82%99%E3%83%AB%E3%81%AE%E6%A4%9C%E8%A8%BC)を参照してください。

```yaml
mysql:
  database: "app_db"

tables:
  - name: "articles"              # テーブル識別子: app_db.articles
    primary_key: "id"
    text_source:
      column: "content"
    ngram_size: 2
    kanji_ngram_size: 1
    cross_boundary_ngrams: true

  - database: "archive_db"
    name: "articles"              # テーブル識別子: archive_db.articles
    primary_key: "id"
    text_source:
      concat: ["title", "body"]
      delimiter: " "
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `name` | string | なし（必須） | ソースのテーブル名 |
| `database` | string | `mysql.database` の値 | ソースのデータベース |
| `primary_key` | string | `id` | 単一カラムの `PRIMARY KEY`、または `NOT NULL` を宣言した単一カラムの `UNIQUE` キー |
| `text_source.column` | string | なし | インデックス化する 1 つのテキストカラム |
| `text_source.concat` | string[] | なし | 連結してからインデックス化する 2 つ以上のカラム |
| `text_source.delimiter` | string | `" "`（空白 1 文字） | `concat` のカラム間に入れる区切り文字 |
| `required_filters` | list | `[]` | インデックスに入れる行の条件。[フィルタ](#フィルタ)を参照 |
| `filters` | list | `[]` | 検索時の `FILTER` で使えるカラム。[フィルタ](#フィルタ)を参照 |
| `ngram_size`、`kanji_ngram_size`、`cross_boundary_ngrams`、`posting` | | | [N-gram とポスティングリスト](#n-gram-%E3%81%A8%E3%83%9B%E3%82%9A%E3%82%B9%E3%83%86%E3%82%A3%E3%83%B3%E3%82%AF%E3%82%99%E3%83%AA%E3%82%B9%E3%83%88)を参照 |
| `synonyms` | object | 無効 | [テーブル単位の同義語](#%E3%83%86%E3%83%BC%E3%83%95%E3%82%99%E3%83%AB%E5%8D%98%E4%BD%8D%E3%81%AE%E5%90%8C%E7%BE%A9%E8%AA%9E)を参照 |

`text_source` には、`column` と `concat` のどちらか一方だけを指定します。

単一 DB 構成では `SEARCH articles hello` のような修飾なしのテーブル参照も使えます。設定が 2 つ以上の DB にまたがる場合、TCP、CLI、C/C++、HTTP のすべてで `<database>.<table>` の指定が必要です。

::: info 用語補足
**テーブル識別子**は、MygramDB が検索対象のテーブルを指すときの名前です。単一 DB なら `articles` だけで足りますが、複数 DB では `app_db.articles` のように DB 名も含めます。
:::

::: warning 設定済みカラムの検証

初期ロードと binlog の読み取りで同じ値を扱えるよう、MygramDB はレプリケーションを始める前に次の規則を検証します。

- テーブル名、データベース名、主キー、フィルタ名、テキストソース名は、空でなく、NUL バイトを含まない SQL 識別子でなければなりません。ASCII に限らず、空白、`$`、Unicode、バッククォートを含む名前も、安全にクォートして扱えます。
- テーブル識別子は `(database, table)` の組です。同じ組は重複として拒否されます。
- 設定済みの主キー、テキストソース、フィルタカラムには、`FLOAT`、`JSON`、`GEOMETRY` とそのサブタイプ、`VECTOR`、`ZEROFILL`、`BINARY`、`VARBINARY`、`BLOB` 系の型、およびこのビルドが行イメージからデコードできない型を使えません。
- 文字列カラムには、`utf8mb4`、`utf8`/`utf8mb3`、`ascii` のいずれかの照合順序が必要です。
:::

## フィルタ

`required_filters` はインデックス対象行を決めます。条件に一致しない行はインデックス化されません。レプリケーション中、条件から外れた行は削除され、条件に入った行は追加されます。

::: warning `required_filters` と `filters` の違い
`required_filters` は、行をそもそもインデックスに入れるかを決めます。`filters` は、検索時に絞り込めるカラムを登録します。論理削除済みの行を最初から検索対象外にしたい場合は `required_filters`、検索画面でステータス別に絞り込みたい場合は `filters` を使います。
:::

<DocDiagram name="filter-indexing" alt="required_filters はMySQLの行をインデックスに入れるかを決め、検索時の filters はインデックス済みの行をクエリ時に絞り込むことを示す図" />

```yaml
tables:
  - name: "articles"
    text_source:
      column: "content"
    required_filters:
      - name: "enabled"
        type: "int"
        op: "="
        value: 1
      - name: "deleted_at"
        type: "datetime"
        op: "IS NULL"
```

`required_filters` の各エントリには、次のキーを指定します。

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `name` | string | なし（必須） | カラム名 |
| `type` | string | なし（必須） | 下の表のフィルタ型のいずれか |
| `op` | string | なし（必須） | `=`、`!=`、`<`、`>`、`<=`、`>=`、`IS NULL`、`IS NOT NULL`。`boolean` では `=`、`!=`、`IS NULL`、`IS NOT NULL` だけを使える |
| `value` | string、number、boolean | なし | 比較する値。`IS NULL` と `IS NOT NULL` では省略し、それ以外では必須。空文字列は `string`、`varchar`、`text` だけで使える |
| `bitmap_index` | boolean | `false` | 予約済み。効果なし |

宣言した `type` に変換できない `value`（たとえば `type: "int"` に対する `value: "abc"`）は、エラー 1004 で拒否されます。この検査は設定の読み込み時、`mygramdb -t`、`CONFIG VERIFY` で実行され、ソースには接続しません。起動時にはステータス 78 で終了します。

`filters` は検索時の絞り込み用カラムです。どの行をインデックス化するかには影響しません。

```yaml
tables:
  - name: "articles"
    text_source:
      column: "content"
    filters:
      - name: "status"
        type: "int"
      - name: "category"
        type: "string"
      - name: "created_at"
        type: "datetime"
```

`filters` の各エントリには、次のキーを指定します。

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `name` | string | なし（必須） | カラム名 |
| `type` | string | なし（必須） | 下の表のフィルタ型のいずれか |
| `dict_compress` | boolean | `false` | 予約済み。効果なし |
| `bitmap_index` | boolean | `false` | 予約済み。効果なし |
| `bucket` | string | `""` | `minute`、`hour`、`day` のいずれか。予約済みで効果なし |

`required_filters` と `filters` の両方に書いたカラムは、両方で同じ `type` にする必要があります。

設定する型は、ソースでのカラム宣言と一致している必要があります。

| フィルタ型 | 受け付けるソースの宣言 |
|-----------|------------------------|
| `tinyint` | 符号付き `tinyint`（`tinyint(1)` を含む） |
| `tinyint_unsigned` | `tinyint unsigned` |
| `smallint` | 符号付き `smallint` |
| `smallint_unsigned` | `smallint unsigned` |
| `mediumint` | 符号付き `mediumint` |
| `mediumint_unsigned` | `mediumint unsigned` |
| `int` | 符号付き `int` または `integer` |
| `int_unsigned` | `int unsigned` または `integer unsigned` |
| `bigint` | 符号付き `bigint` |
| `bigint_unsigned` | `bigint unsigned` |
| `double` | `double` または `real` |
| `string`、`varchar`、`text` | `char`、`varchar`、`tinytext`、`text`、`mediumtext`、`longtext` |
| `datetime`、`date`、`timestamp`、`time` | 対応するソースの型 |
| `boolean` | 符号付き `tinyint(1)` |

`float`、`enum`、`set` はフィルタ型として設定できません。`FLOAT` カラムは、初期ロードの結果と binlog の行イメージで同じ値を保持できないため、主キーやテキストソースに指定した場合も拒否されます。

検索時の `FILTER` でも `required_filters` でも、boolean の値は `true`/`false` または `1`/`0` で、大文字小文字は区別しません。

日時のフィルタでは、`required_filters` と検索時の `FILTER` で値の形式が異なります。

| フィルタ型 | `required_filters` の値 | 検索時の `FILTER` の値 |
|-----------|-------------------------|------------------------|
| `datetime`、`date`、`timestamp` | エポック秒、または `mysql.datetime_timezone` のオフセットで書いた ISO 日時。小数秒は使えるが、末尾の `Z`、数値オフセット、その他の接尾辞は拒否される | エポック秒 |
| `time` | 符号付きの経過秒数、または `HH:MM:SS` などの MySQL `TIME` 形式（小数秒も可）。範囲は `-838:59:59` から `838:59:59` | 符号付きの経過秒数 |

::: warning 予約済みのフィルタキー
`bitmap_index`、`dict_compress`、`bucket` はスキーマ上受け付けられ、ダンプにも保存されますが、まだ動作には影響しません。指定しても、インデックスの構築やクエリの性能は変わりません。
:::

## N-gram とポスティングリスト

```yaml
tables:
  - name: "articles"
    ngram_size: 2
    kanji_ngram_size: 1
    cross_boundary_ngrams: true
    posting:
      block_size: 128
      freq_bits: 0
      use_roaring: "auto"
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `ngram_size` | integer | `2` | かな、ASCII/英数字など、CJK の漢字以外の文字種に使う N-gram の長さ。`1`〜`10` |
| `kanji_ngram_size` | integer | 実際の `ngram_size` | CJK の漢字だけに使う N-gram の長さ。`0`〜`10`。`0` なら `ngram_size` を使う |
| `cross_boundary_ngrams` | boolean | `true` | `字A` のように文字種の境界をまたぐ N-gram を生成する |
| `posting.block_size` | integer | `128` | 予約済み。`8`〜`1024` |
| `posting.freq_bits` | integer | `0` | 予約済み。`0`、`4`、`8` のいずれか |
| `posting.use_roaring` | string | `auto` | 予約済み。`auto`、`always`、`never` のいずれか |

ユニグラムの動作が必要な場合だけ、`ngram_size: 1` を明示してください。

::: info 用語補足
**N-gram** は、文字列を短い断片に分けたものです。単語ではなく文字単位で分けるため、日本語のように空白で単語を区切らない言語でも、辞書なしで検索できます。
:::

::: warning 予約済みの posting キー
`posting` ブロック全体（`block_size`、`freq_bits`、`use_roaring`）は検証され、ダンプにも保存されますが、まだ動作には反映されません。デルタ符号化から Roaring Bitmap への変換を制御するのは、`use_roaring` ではなく `memory.roaring_threshold` と `OPTIMIZE` です。
:::

BM25 スコアリングとハイライトは、保存された正規化テキストを使います。`memory.verify_text` が制御するのは N-gram 候補の検証だけです。テキストの保存を無効にすることはなく、`freq_bits` にも影響しません。

## テーブル単位の同義語

同義語展開はグローバルではなく、テーブルごとに設定します。

::: tip 同義語設定の単位
同じ単語でも、テーブルによって意味が違うことがあります。商品カタログで役立つ同義語が、記事アーカイブでは不適切な場合もあります。そのため MygramDB では、グローバルではなく `tables[*].synonyms` でテーブルごとに設定します。
:::

```yaml
tables:
  - name: "articles"
    text_source:
      column: "content"
    synonyms:
      enable: true
      file: "/etc/mygramdb/articles-synonyms.tsv"
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `synonyms.enable` | boolean | `false` | このテーブルで同義語展開を有効にする |
| `synonyms.file` | string | `""` | 同義語グループを書いた TSV ファイル。`enable` が `true` の場合は必須 |

TSV 形式で、1 行が 1 グループです。

```tsv
car	automobile	vehicle
fast	quick	rapid	speedy
# コメント行は無視されます
```

グループ内のどの語で検索しても、同じグループの他の語へ展開されます。語句は、インデックスと同じ正規化設定で処理されます。

## 識別子と取り込み上限

プロトコルでテーブルを指定するとき、単一 DB 構成ではテーブル名だけを使えます。複数 DB 構成では `<database>.<table>` を指定してください。

- raw TCP: 空白を含む識別子は、全体を引用して 1 つのトークンにします。
- ネイティブ C/C++ SDK: 型付きメソッドは、コマンドを組み立てる前に名前の空白を拒否します。raw コマンドの送信メソッドでは TCP の文法を使えます。
- HTTP: URL 内のテーブル識別子をパーセントエンコードします。

次の上限は値またはドキュメント単位です。特記がなければサイズの単位はバイトです。

| 項目 | 上限 |
|------|------|
| 保存する主キー値 | 1 MiB |
| 1 ドキュメントあたりのフィルタ数 | 1,000 |
| フィルタ名 | 1 KiB |
| 文字列型フィルタ値 | 64 KiB |
| 元テキストと正規化テキスト | 各 16 MiB |

初回の `SYNC` は、上限を超える候補スナップショットを拒否します。binlog の取り込み中に値が上限を超えるとエラーになり、そのイベントを越えて適用済み GTID を進めません。

## レプリケーション

```yaml
replication:
  enable: true
  auto_initial_snapshot: false
  server_id: 83917
  start_from: "snapshot"
  queue_size: 10000
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `enable` | boolean | `true` | ソースの binlog に追従する |
| `server_id` | integer | `0` | レプリケーションクライアントの ID。レプリケーションが有効な場合は `1`〜`4294967295` で、同じソースのレプリカや MygramDB と重複させない。`0` はレプリケーションが無効な場合だけ使える |
| `auto_initial_snapshot` | boolean | `false` | 起動時に、未初期化のテーブルをバックグラウンドで読み込む |
| `start_from` | string | `snapshot` | レプリケーションの開始位置。下の表を参照 |
| `queue_size` | integer | `10000` | binlog リーダーのイベントキューの容量。`100`〜`1000000` |
| `reconnect_backoff_min_ms` | integer | `500` | 予約済み。`100`〜`60000` |
| `reconnect_backoff_max_ms` | integer | `10000` | 予約済み。`1000`〜`600000` |

`auto_initial_snapshot` を無効のままにする場合、初回ロードは、読み込みたいテーブルごとに `SYNC <table>` を明示的に実行します。起動時に大きなテーブルを意図せず読み込むことを避けるためです。起動時のロードが必要な場合だけ `true` にしてください。

`replication.enable: true` の場合、`auto_initial_snapshot: true` には、単一テーブル構成でも複数テーブル構成でも `start_from: "snapshot"` が必要です。`dump.load_on_startup: true` にも同じ条件があります。復元したダンプに保存された GTID からレプリケーションを再開し、変更を取りこぼさないためです。レプリケーションが無効の場合、どちらの組み合わせも受け付けられ、`start_from` は検証も使用もされません。

`start_from` には次の値を指定できます。

| 値 | 挙動 |
|----|------|
| `snapshot` | 初期スナップショットまたはダンプが記録した GTID から再開 |
| `latest` | ソースの現在の GTID から開始し、過去の変更は無視 |
| `gtid=<position>` | MySQL GTID セット（`UUID[:tag]:txn[-txn]`、カンマ区切り）または MariaDB GTID リスト（`domain-server-seq`、カンマ区切り）から開始 |

MySQL GTID のトランザクション番号は `2^63−1` 未満でなければなりません。MariaDB は別形式の `domain-server-seq` を使います。MySQL で `UUID:txn` や `UUID:tag:txn` と書いた位置は、そのトランザクションまでを意味します。`gtid=...` の値がどちらの形式にも合わない場合は、`gtid=,` のように区切り文字しかない値も含めて、設定検証で拒否されます。

ソースが `binlog_row_metadata=FULL` を有効にする前に書かれた TABLE_MAP イベントを再生する可能性がある場合は、ソース設定を変えた後、レプリケーション対象の全テーブルで `SYNC` を実行してください。

### 起動と準備完了

TCP リスナーと、有効な場合は HTTP リスナーは、初期ロードより前に開きます。データのないテーブルへの読み取りはエラー 6029（HTTP 503）で拒否されるため、クエリを送る前に準備完了を確認します。`GET /health/ready` か、TCP `INFO` の `readiness` フィールドを使います。準備未完了の間、`INFO` には `readiness_reason` の行が付きます。`mygram-cli --wait-ready INFO` は、応答が ready になるまで待ちます。

`auto_initial_snapshot: true` の場合（ダンプを復元しなかったときは `dump.load_on_startup: true` でも）、テーブルは設定の記述順に 1 つずつバックグラウンドで読み込まれ、それぞれ独自の一貫したスナップショットを使います。起動時に復元するダンプは、リスナーが開く前に完了します。全テーブルに初期データが入るまで、サーバーは準備未完了のままです。

<DocDiagram name="startup-initial-index" alt="起動時、MygramDB はソースとテーブルを確認し、dump.load_on_startup が設定されていればダンプファイルを復元します。ダンプをソースと照合し、保存済みの GTID から binlog を最大 60 秒待って再生します。無効なダンプは復元しません。その後 TCP と HTTP のリスナーを開きます。auto_initial_snapshot が true の場合、または要求したダンプを復元できなかった場合は、未初期化の各テーブルをバックグラウンドで 1 つずつ読み込みます。ソースのエラー 2000、2002、2004 は再試行し、断念すると startup_load_abandoned をログに記録します。それ以外は、SYNC か DUMP LOAD で読み込むまで読み取りが 6029 を返します。全テーブルにデータが入るとサーバーは ready になります。" />

自動ローダーは、ソース側のエラー 2000、2002、2004 を再試行します。最初の再試行までは 5 秒待ち、連続して失敗するたびに待ち時間を倍にして、上限は 300 秒です。スナップショットのクエリ送信後に再試行可能な失敗が 5 回続いた場合、または恒久的な失敗の場合は、そのテーブルのロードを打ち切り、テーブル、エラーコード、メッセージ、使用した試行回数を添えて `startup_load_abandoned` をエラーレベルでログに出します。プロセスは動き続けるので、原因を直して `SYNC <table>` を実行してください。自動ロードの試行が進行中の間は、`SYNC`、`DUMP SAVE`、`DUMP LOAD`、`OPTIMIZE`、`REPLICATION START` がエラー 4011 を返します。手動のコマンドは、試行の合間かローダーが終わった後に実行します。

ログには、リスナーが開いた時点で `server_listening`、設定した全テーブルに初期データが入った時点で `server_ready` が 1 回ずつ出ます。自動ロードも起動時ダンプも使わない場合、テーブルは `SYNC` か `DUMP LOAD` で初期化するまで空のままで、最後のテーブルが初期化された時点で `server_ready` が出ます。

## インデックス構築

```yaml
build:
  mode: "select_snapshot"
  batch_size: 5000
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `mode` | string | `select_snapshot` | `select_snapshot` のみ指定できる |
| `batch_size` | integer | `5000` | `SYNC` による初期ロードで 1 回に取得する行数。`100`〜`100000` |
| `parallelism` | integer | `2` | 予約済み。`1`〜`64` |
| `throttle_ms` | integer | `0` | 予約済み。`0`〜`10000` |

::: warning 予約済みの build キー
`parallelism` と `throttle_ms` は検証されますが、まだ動作には反映されません。初期ロードはシングルスレッドで、スロットリングもしません。
:::

## メモリ

```yaml
memory:
  hard_limit_mb: 8192
  soft_target_mb: 4096
  roaring_threshold: 0.18
  normalize:
    nfkc: true
    width: "narrow"
    lower: false
  verify_text: "off"
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `hard_limit_mb` | integer | `8192` | 予約済み。プロセスのメモリ使用量は制限しない。`256`〜`2147483647` |
| `soft_target_mb` | integer | `4096` | 予約済み。`128`〜`2147483647` |
| `arena_chunk_mb` | integer | `64` | 予約済み。`1`〜`1024` |
| `minute_epoch` | boolean | `true` | 予約済み |
| `roaring_threshold` | number | `0.18` | デルタ符号化のポスティングリストを Roaring Bitmap に切り替える密度。`0.0`〜`1.0` |
| `normalize.nfkc` | boolean | `true` | Unicode NFKC 正規化 |
| `normalize.width` | string | `narrow` | 文字幅の扱い。`keep`、`narrow`、`wide` のいずれか |
| `normalize.lower` | boolean | `false` | 小文字化 |
| `verify_text` | string | `off` | N-gram 候補の検証。`off`、`ascii`、`all` のいずれか。後述 |

インデックス全体と保存する正規化テキストが RAM に収まるようにホストを用意してください。

`normalize` の設定は、インデックス対象のテキストと検索語の両方に適用されます。ダンプを復元するときは、実行中の設定と同じ正規化設定が必要です。

::: warning メモリ上限について
`hard_limit_mb` は現在、OS レベルでメモリ使用を止める仕組みではありません。本番では、データ件数、保存するテキスト、`verify_text`、キャッシュ量から必要量を見積もり、十分な RAM を確保してください。
:::

<DocDiagram name="verify-text" alt="verify_text が N-gram の積集合で得た候補を保存済み正規化テキストと照合し、偽陽性を除去してから結果を返す流れ" />

`verify_text` の値は次のとおりです。

| 値 | 挙動 |
|----|------|
| `off` | 最速。候補を検証しない。N-gram 由来の偽陽性があり得る |
| `ascii` | ASCII のみのクエリを検証 |
| `all` | すべてのクエリを検証。結果の正確さが必要な場合に推奨 |

通常の起動では、`verify_text` の値にかかわらず正規化テキストを保存します。そのため、`verify_text: "off"` でも `HIGHLIGHT` を使えます。BM25 の `_score` ソートも、語の出現頻度の計算に保存テキストを使います。

## 永続化

```yaml
dump:
  dir: "/var/lib/mygramdb/dumps"
  default_filename: "mygramdb.dmp"
  load_on_startup: false
  interval_sec: 7200
  retain: 3
  restore_memory_budget_mb: 4096
  restore_max_section_mb: 2048
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `dir` | string | `/var/lib/mygramdb/dumps` | ダンプの保存先ディレクトリ |
| `default_filename` | string | `mygramdb.dmp` | パスを指定しない `DUMP SAVE` が使うファイル名。`/` や `\` を含まないファイル名にする。`DUMP SAVE .` は拒否される |
| `load_on_startup` | boolean | `false` | MySQL のスナップショットより前にデフォルトのダンプを試し、ソース識別子と GTID を検証する。読み込めない場合は MySQL に切り替える。レプリケーションが有効な場合は `replication.start_from: "snapshot"` が必要 |
| `interval_sec` | integer | `0` | 自動ダンプの間隔（秒）。`0`〜`86400`。`0` は自動ダンプを無効にする。例では 7200 秒（2 時間） |
| `retain` | integer | `3` | 残す自動ダンプの数。`1`〜`100`。`dir` 内の古い自動ダンプは削除され、手動のダンプは削除されない |
| `restore_memory_budget_mb` | integer | `4096` | V2 の復元時に段階的に保持するデータ全体の上限。`1`〜`1048576` |
| `restore_max_section_mb` | integer | `2048` | V2 ダンプの 1 セクションの上限。`1`〜`1048576` |

<DocDiagram name="persistence-cycle" alt="メモリ上のインデックスと現在の GTID 位置をディスクのスナップショットファイルへ定期ダンプし、復旧時はそのダンプを読み込んでから保存済み GTID 以降の binlog を再適用する図" />

`DUMP SAVE` は、復元上限を超えるドキュメントを拒否します。読み込めないダンプは保存されません。設定済みの全テーブルで初期ロードが完了するまで、`DUMP SAVE` はエラー 6029 を返します。MySQL 対応ビルドで binlog リーダーがある場合は GTID 位置も必要で、取得できていないときは同じ 6029 を返します。

::: warning ダンプ保存先は永続化する
Docker や Kubernetes で運用する場合は、`dump.dir` を永続ボリュームに置いてください。コンテナ内の一時的なファイルシステムに保存すると、コンテナを再作成したときにダンプが失われます。
:::

## API サーバー

```yaml
api:
  tcp:
    bind: "127.0.0.1"
    port: 11016
    max_connections: 10000
    worker_threads: 0
    recv_timeout_sec: 60
    idle_timeout_sec: 300
    reaper_interval_sec: 5
    thread_pool_queue_size: 1000
    max_write_queue_bytes: 16777216
    max_total_buffered_bytes: 268435456
    max_pending_frames: 1024
    max_pending_frame_bytes: 4194304
    keepalive:
      enabled: true
      idle_sec: 60
      interval_sec: 20
      probe_count: 3
  unix_socket:
    path: ""
  http:
    enable: false
    bind: "127.0.0.1"
    port: 8080
    max_connections: 10000
    trusted_proxies: []
    enable_cors: false
    cors_allow_origin: ""
    max_body_bytes: 16777216
    read_timeout_sec: 5
    write_timeout_sec: 5
  default_limit: 100
  max_query_length: 128
  admin_token: "replace-with-a-high-entropy-secret"
```

`api.tcp` のキーは次のとおりです。

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `bind` | string | `127.0.0.1` | 待ち受けアドレス。IP リテラルまたはホスト名 |
| `port` | integer | `11016` | 待ち受けポート。`1`〜`65535` |
| `max_connections` | integer | `10000` | 同時接続数。`1`〜`1000000` |
| `worker_threads` | integer | `0` | ワーカースレッド数。`0`〜`16384`。`0` で自動設定する |
| `recv_timeout_sec` | integer | `60` | 接続後の最初のリクエストを待つ期限。`0`〜`86400`。`0` で無効 |
| `idle_timeout_sec` | integer | `300` | この秒数アイドルの接続を閉じる。`0`〜`86400`。`0` でアイドル接続の回収を無効にする |
| `reaper_interval_sec` | integer | `5` | アイドル接続を確認する間隔。`1`〜`3600` |
| `thread_pool_queue_size` | integer | `1000` | ワーカー待ちのタスク数。`0`〜`1000000`。`0` は無制限 |
| `max_write_queue_bytes` | integer | `16777216`（16 MiB） | 接続ごとの未送信応答のバイト数。`4096`〜`1073741824` |
| `max_total_buffered_bytes` | integer | `268435456`（256 MiB） | 全接続で共有する読み書きバッファの上限。`1048576`〜`68719476736` |
| `max_pending_frames` | integer | `1024` | 接続ごとの、ワーカー待ちの完了済みリクエスト数。`4`〜`1000000` |
| `max_pending_frame_bytes` | integer | `4194304`（4 MiB） | 接続ごとの保留リクエストのバイト上限。`4096`〜`1073741824` |
| `keepalive.enabled` | boolean | `true` | TCP keepalive を有効にする |
| `keepalive.idle_sec` | integer | `60` | 最初のプローブまでのアイドル秒数。`1`〜`86400` |
| `keepalive.interval_sec` | integer | `20` | プローブの間隔（秒）。`1`〜`3600` |
| `keepalive.probe_count` | integer | `3` | 接続を切るまでに許す無応答プローブの数。`1`〜`32` |

どちらかの保留リクエスト上限の 75% に達すると、その接続の読み取りを止め、キューが 50% まで減ると再開します。

`api.http` のキーは次のとおりです。

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `enable` | boolean | `false` | HTTP リスナーを起動する |
| `bind` | string | `127.0.0.1` | 待ち受けアドレス。IP リテラルまたはホスト名 |
| `port` | integer | `8080` | 待ち受けポート。`1`〜`65535` |
| `max_connections` | integer | `10000` | ワーカー待ちのソケットを含め、受け付ける HTTP 接続数。`1`〜`1000000` |
| `trusted_proxies` | string[] | `[]` | ACL とレート制限で、`X-Forwarded-For` をクライアントの識別に使ってよいリバースプロキシの数値 IP アドレス。プロキシを経由しない場合は空にする |
| `enable_cors` | boolean | `false` | CORS 応答を有効にする |
| `cors_allow_origin` | string | `""` | CORS を有効にする場合に応答で返す Origin 値を 1 つ指定する。リストではない。`enable` と `enable_cors` がどちらも `true` の場合は必須 |
| `max_body_bytes` | integer | `16777216`（16 MiB） | リクエストボディの上限。`0`〜`1073741824`。`0` なら上限なし |
| `read_timeout_sec` | integer | `5` | 読み取りタイムアウト。`1`〜`3600` |
| `write_timeout_sec` | integer | `5` | 書き込みタイムアウト。`1`〜`3600` |

`api` 直下のキーは次のとおりです。

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `default_limit` | integer | `100` | クエリに `LIMIT` がない場合の結果件数。`5`〜`1000`。`SET` で変更可 |
| `max_query_length` | integer | `128` | Unicode 文字数で数えるクエリ長の上限。`0`〜`4096`。`0` なら上限なし。`SET` で変更可 |
| `admin_token` | string | `""` | 管理コマンド用の共有シークレット。[管理操作の認証](#管理操作の認証)を参照 |
| `unix_socket.path` | string | `""` | Unix socket のパス。空なら無効。設定すると TCP リスナーの代わりに使われる |

Unix socket を使う場合は、`api.unix_socket.path` を設定し、`mygram-cli -s /path/to/mygramdb.sock` で接続します。起動時に既存の socket を削除するのは、接続確認で古い socket と判断できた場合だけです。通常のファイル、使用中の socket、状態を確認できないパスは置き換えず、エラー 6015 で起動を拒否します。

::: info TCP と HTTP の役割
TCP API は検索に加えて `SYNC`、`DUMP`、`SET` などの管理コマンドも扱います。HTTP API は検索、カウント、ファセット、ドキュメント取得、ヘルスチェック、メトリクス、`POST /optimize` を扱います。
:::

### 管理操作の認証

`api.admin_token` は、管理コマンド用の共有シークレットです。設定ファイルまたは `MYGRAM_API_ADMIN_TOKEN` で設定します。十分に長いランダムな値を使い、ソース管理には含めないでください。`api` ブロックがなくても環境変数は適用されます。

次のどちらかの場合は、トークンが必須です。トークンがないと、MygramDB は起動を拒否します。

- TCP を Unix socket なしで、非ループバックアドレスにバインドする
- HTTP を有効にして、非ループバックアドレスにバインドする

Unix socket で必須でなくなるのは TCP リスナーだけで、HTTP には当てはまりません。

管理コマンドの前に TCP 接続を認証します。

```mygram
AUTH replace-with-a-high-entropy-secret
SYNC articles
```

`POST /optimize` には同じトークンを HTTP Bearer 認証で渡します。

```bash
curl -X POST http://127.0.0.1:8080/optimize \
  -H "Authorization: Bearer $MYGRAM_API_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{}'
```

## レート制限

```yaml
api:
  rate_limiting:
    enable: true
    capacity: 100
    refill_rate: 10
    max_clients: 10000
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `enable` | boolean | `false` | レート制限を有効にする。`SET` で変更可 |
| `capacity` | integer | `100` | クライアントごとの最大バースト量（リクエスト数）。`1`〜`10000`。`SET` で変更可 |
| `refill_rate` | integer | `10` | クライアントごとに 1 秒あたり補充するトークン数。`1`〜`1000`。`SET` で変更可 |
| `max_clients` | integer | `10000` | 追跡するクライアントのバケット数。`10`〜`100000`。接続を許可するクライアント数の上限ではない |

TCP と HTTP は、同じレートリミッタとクライアント単位のトークンバケットを共有します。そのため、クライアントがリクエストを 2 つのプロトコルに分けても、割り当てを 2 倍にはできません。`capacity` と `refill_rate` は、クライアントの TCP と HTTP を合わせたトラフィックに合わせて決めてください。

## ネットワークセキュリティ

```yaml
network:
  allow_cidrs:
    - "127.0.0.1/32"
    - "10.0.0.0/8"
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `allow_cidrs` | string[] | `[]` | 接続を許可する IPv4 と IPv6 の CIDR。空または未設定ならすべての接続を拒否する |

アクセスが必要なアプリケーションサーバーと運用ネットワークだけを追加してください。MygramDB にはネイティブ TLS がないため、必要に応じてリバースプロキシやロードバランサーで TLS を終端してください。管理コマンドは `api.admin_token` で認証します。通常の検索エンドポイントは、バインドアドレスと CIDR 許可リストで保護されます。許可リストはヘルスエンドポイントにも適用されるため、同一ホストから実行するプローブには `127.0.0.1/32`（`localhost` が IPv6 に解決される場合は `::1/128` も）が必要です。

プレフィックスが `/96` より短い IPv4-mapped IPv6 CIDR は、有効な IPv4 範囲に対応しないため拒否されます。`/96` から `/128` までは、対応する IPv4 範囲に変換されます。

`0.0.0.0/0` と `::/0` は、どちらもすべての IPv4 および IPv6 アドレスからの接続を許可します。非ループバックの TCP リスナー、または有効な HTTP リスナーと組み合わせると、どちらも起動時に拒否されます。

::: danger 公開ネットワークへ直接出さない
MygramDB をインターネットへ直接公開しないでください。`allow_cidrs` に `0.0.0.0/0` または `::/0` を指定し、非ループバックの TCP または有効な HTTP をバインドする設定は起動時に拒否されます。制限した CIDR リストを使うか、リスナーをループバックに置いてリバースプロキシの背後で公開してください。
:::

## クエリキャッシュ

```yaml
cache:
  enabled: true
  max_memory_mb: 32
  min_query_cost_ms: 10.0
  ttl_seconds: 3600
  invalidation_strategy: "ngram"
  compression_enabled: true
  eviction_batch_size: 10
  invalidation:
    batch_size: 1000
    max_delay_ms: 100
    max_queue_size: 100000
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `enabled` | boolean | `true` | キャッシュを有効にする。`SET` で変更可 |
| `max_memory_mb` | integer | `32` | キャッシュ結果、コンテナ、インデックス、無効化メタデータ、遅延無効化キューを合わせた共有上限。`1`〜`1048576`。キャッシュが有効な場合は、検出した物理メモリの 50% 以下 |
| `min_query_cost_ms` | number | `10.0` | これより遅いクエリだけをキャッシュする。`0.0` 以上で、実行時に変更する場合は有限の値。`SET` で変更可 |
| `ttl_seconds` | integer | `3600` | エントリの有効期限。`0`〜`2147483647`。`0` で有効期限を無効にする。`SET` で変更可 |
| `invalidation_strategy` | string | `ngram` | `ngram` または `table`。後述 |
| `compression_enabled` | boolean | `true` | キャッシュ結果を圧縮する |
| `eviction_batch_size` | integer | `10` | 容量確保の 1 回で追い出す最小エントリ数。`1`〜`2147483647` |
| `invalidation.batch_size` | integer | `1000` | 無効化処理を始めるキュー内のエントリ数。`1`〜`2147483647` |
| `invalidation.max_delay_ms` | integer | `100` | キューに入った無効化を処理するまでの最大待ち時間。`0`〜`2147483647` |
| `invalidation.max_queue_size` | integer | `100000` | バックプレッシャーをかけるまでの保留中の無効化数。`1` 以上 |

物理メモリを検出できない場合は、50% の検査を警告を出して省略します。

遅いクエリだけをキャッシュするのは、軽い検索で有用なエントリが追い出されないようにするためです。`invalidation_strategy: "ngram"` は、変更された行と語が重なるエントリだけを無効化します。`"table"` は判定の計算が軽い代わりに、そのテーブルのエントリをすべて破棄するため、影響がはるかに大きくなります。

`CACHE STATS` / `CACHE CLEAR` コマンドは[運用ガイド](/ja/docs/operations)を参照してください。

## 関連度スコアリング（BM25）

```yaml
bm25:
  enable: false
  k1: 1.2
  b: 0.75
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `enable` | boolean | `false` | BM25 スコアリングと `SORT _score` を有効にする |
| `k1` | number | `1.2` | 語の出現頻度の飽和度。`0.0` 以上。値を大きくすると、同じ語が繰り返されるほどスコアが伸び続ける |
| `b` | number | `0.75` | ドキュメント長の正規化の度合い。`0.0`（無効）から `1.0`（完全） |

`enable` を `true` にするまで、`SORT _score` は `SORT _score requires BM25 to be enabled in configuration` で失敗します。通常の起動では、`memory.verify_text` の値にかかわらず、語の出現頻度の計算に必要な正規化テキストを保存します。

## ログ

```yaml
logging:
  level: "info"
  format: "json"
  file: ""
```

| キー | 型 | デフォルト | 意味 |
|-----|-----|-----------|------|
| `level` | string | `info` | `debug`、`info`、`warn`、`error` のいずれか。`SET` で変更可 |
| `format` | string | `json` | `json` または `text`。`SET` で変更可 |
| `file` | string | `""` | ログファイルのパス。空なら標準出力へ出し、Docker や systemd ではこの設定を推奨する。ログファイルは 100 MiB でローテーションし、5 世代を残す |

## ランタイム変数

TCP プロトコルで、MySQL 風のコマンドを使います。

```sql
SHOW VARIABLES
SHOW VARIABLES LIKE 'cache%'
SET logging.level = 'debug'
SET cache.enabled = false
SET api.default_limit = 200
```

実行時に変更できるのは、`api.default_limit`、`api.max_query_length`、`api.rate_limiting.enable`、`api.rate_limiting.capacity`、`api.rate_limiting.refill_rate`、`cache.enabled`、`cache.min_query_cost_ms`、`cache.ttl_seconds`、`logging.level`、`logging.format` で、`SHOW VARIABLES` では mutable と表示されます。それ以外のキーは再起動が必要です。`--schema` を指定して起動した場合は、`SET` にもそのスキーマの制約が適用されます。`SET` に失敗すると、次のエラーを返します。

| エラー | 原因 |
|--------|------|
| 1004 | 値がキーの範囲外、または `--schema` の制約に違反している |
| 1008 | 未知の変数 |
| 1009 | 起動時専用の変数 |

## コマンドラインオプション

`mygramdb` は、`-c` または 1 つの位置引数で設定ファイルのパスを受け取ります。設定キーを上書きするオプションはありません。上書きの手段は、前述の環境変数だけです。

| オプション | 動作 |
|-----------|------|
| `-c`, `--config <file>` | 読み込む設定ファイル |
| `-d`, `--daemon` | デーモン化します。先に `dump.dir`、`logging.file`、`mysql.ssl_ca`、`mysql.ssl_cert`、`mysql.ssl_key`、`api.unix_socket.path`、各 `tables[].synonyms.file` の相対パスを絶対パスにします |
| `-t`, `--config-test` | 設定と、設定が参照するファイルを検証し、概要を表示して、MySQL に接続せず終了します |
| `--check-source` | `-t` と同じ検証をしたあと、ソースに 1 回接続し、起動時のソース要件とテーブル要件の検査を実行します |
| `-s`, `--schema <file>` | 組み込みスキーマに加えて、このスキーマでも設定を検証します |
| `-h`, `--help` | 使い方を表示して、終了コード 0 で終了します |
| `-v`, `--version` | バージョンを表示して、終了コード 0 で終了します |
| `--print-surface` | 設定ファイルを読まずに、外部インターフェースのスナップショットを表示して、終了コード 0 で終了します |

`--check-source` は `-d` を無視します。繰り返し指定したり `-t` と併用したりしても実行は 1 回です。結果は次のとおりです。

- レプリケーション、自動初期ロード、起動時ダンプ復元がすべて無効の場合は、`Source check skipped: this configuration does not connect to MySQL` を表示し、終了コード 0 で終了します。
- 接続に失敗した場合は、`[<code description> (<code>)] Failed to connect to MySQL: <client error>` を標準エラーに 1 行出力します。
- 接続に成功してレプリケーションが無効の場合は、`Source requirement checks skipped: replication is disabled` を表示し、終了コード 0 で終了します。
- レプリケーションが有効な場合は、先にサーバー要件を検査し、失敗はそれだけを報告します。通過したら設定済みの各テーブルを検査し、失敗したテーブルごとに `[<code description> (<code>)] <message>` を、設定の記述順に標準エラーへ 1 行ずつ出力します。メッセージの先頭は、サーバーでは `Connection validation failed: `、テーブルでは `Table '<database>.<table>' does not meet the table requirements: ` です。最初の診断が終了ステータスを決めます。
- すべての検査を通過した場合は、`Source meets the requirements` を表示し、終了コード 0 で終了します。

この検査が対象とするのは、起動処理のうち接続とソース検証の段階までです。ダンプの復元、リーダーの初期化、リスナーを開く処理は、通常の起動でだけ行われます。

### 終了ステータス

| ステータス | 条件 |
|-----------|------|
| 0 | 正常終了、起動中の正常なキャンセル、または検査の成功（ソース検査のスキップを含む） |
| 78 | 引数、設定ファイル、設定の検証、テーブル初期化の失敗。`-t` が見つけた TLS または同義語ファイル参照の誤り。root での実行拒否。ソースの認証失敗（2003）。権限不足、未対応のソース設定、互換性のないテーブルなど、原因が特定できたソース要件の失敗 |
| 1 | それ以外。ソースに到達できない場合、2000・2001・2002・2004 を返すソース検査、ログまたはダンプディレクトリの準備失敗、デーモン化の失敗、リーダーの初期化または開始の失敗、リスナーのバインド失敗など |

`-d` を指定した場合、ランチャーはデーモンへ引き継いだ時点で終了コード 0 で終了します。その後にデーモンで起きたエラーは、このステータスを変えません。

ステータス 78 は、同じ起動をやり直しても再び失敗することを意味します。パッケージ同梱の systemd ユニットと `support/systemd` のユニットは、`Restart=on-failure` と並べて `RestartPreventExitStatus=78` を設定しているため、設定エラーでは再起動を繰り返さずサービスが止まります。`Restart=on-failure` を使う自作のユニットにも、同じ行を追加してください。原因を直したら、サービスを再度起動します。

## 設定の検証

設定を読み込むたびに、組み込みスキーマによる検査と、前述の `start_from` や `admin_token` の条件のように複数のキーにまたがる規則の検査を行います。どれかに失敗すると、ステータス 78 で起動を中止します。次の 3 つのコマンドは、サービスを始めずにこれらの検査を実行します。

| コマンド | 検査内容 | MySQL への接続 |
|---------|----------|----------------|
| `mygramdb -t -c <file>` | 設定と、設定が参照する TLS ファイル（`ssl_enable` が `true` の場合）および有効な同義語ファイル | なし |
| `mygramdb --check-source -c <file>` | `-t` の検査に加えて、起動時のソース要件とテーブル要件 | 1 回 |
| TCP の [`CONFIG VERIFY <filepath>`](/ja/docs/admin-commands#config-verify-filepath) | 稼働中の設定ファイルと同じ場所に置いた候補ファイル | なし |

`CONFIG VERIFY` は環境変数による上書きを適用せず、ファイルに書かれた内容をそのまま検査します。`mysql.user` を `MYGRAM_MYSQL_USER` だけで指定している設定は、通常どおり起動できますが、`CONFIG VERIFY` では失敗します。

パスを指定するキー（`mysql.ssl_ca`、`mysql.ssl_cert`、`mysql.ssl_key`、`dump.dir`、`logging.file`、`api.unix_socket.path`、`tables[].synonyms.file`）は、`..` を含むパスと NUL バイトを拒否します。

次の場合は警告をログに出し、起動を続けます。

| 条件 | ログイベント | 影響 |
|------|--------------|------|
| `network.allow_cidrs` が空または未設定 | `network_acl_empty` | ヘルスプローブを含め、すべての接続を拒否する |
| 物理メモリを検出できない | `config_warning`（reason は `system_memory_info_unavailable`） | `cache.max_memory_mb` の 50% の検査を省略する |
| `dump.load_on_startup: true` で、ダンプを読めない、または整合性や識別子の検査に失敗する | `startup_dump_load_failed`（`action: fallback_to_mysql_snapshot`） | 未初期化のテーブルを MySQL からバックグラウンドで読み込む |
