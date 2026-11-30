---
title: MygramDB クイックスタート - インストールから初回検索まで
description: MygramDB のパッケージをインストールし、MySQL レプリケーションと検索対象テーブルを設定して、サービス起動後に初回 SYNC と SEARCH を実行します。
head:
  - - meta
    - name: keywords
      content: MygramDB クイックスタート, はじめに, インストール, 最小構成, 初回検索, SYNC コマンド, MySQL 全文検索 導入
---

# クイックスタート

パッケージをインストールし、MySQL の既存行を読み込んで、最初の検索を実行します。アプリケーションは引き続き MySQL に書き込み、MygramDB は binlog を追従して検索クエリに応答します。

<DocDiagram name="deployment-topology" alt="アプリケーションは従来どおり MySQL/MariaDB へ書き込みます。MygramDB は GTID の binlog ストリームを追従してインメモリ検索インデックスを維持します。アプリケーションは検索クエリだけを、TCP 11016 または HTTP 8080 で MygramDB に送ります。" />

::: tip Docker を使う場合
[ホームページのクイックスタート](/ja/#%E3%82%AF%E3%82%A4%E3%83%83%E3%82%AF%E3%82%B9%E3%82%BF%E3%83%BC%E3%83%88)では、環境変数でイメージを起動します。コンテナに必要な設定は [Docker デプロイガイド](/ja/docs/docker-deployment)を参照してください。下の手順 1 と 2 は Docker でも同じです。
:::

## 1. 前提条件を確認 {#prerequisites}

| 項目 | 対応範囲 |
| --- | --- |
| ソースデータベース | GTID が有効な MySQL 8.4、9.7、26.x、または MariaDB 10.11 以降、11.x、12.x |
| パッケージのホスト OS | RHEL/AlmaLinux/Rocky Linux 9/10、Ubuntu 22.04/24.04 |
| レプリケーションアカウント | 検索対象テーブルへの `SELECT` と、`REPLICATION SLAVE`、`REPLICATION CLIENT` |

::: info GTID とは
**GTID** は MySQL または MariaDB のレプリケーションストリーム上でトランザクションを識別します。MygramDB は適用済みの GTID を記録し、再起動後に正しい位置から処理を再開します。
:::

## 2. MySQL ソースを準備 {#prepare-the-source}

binlog の要件を満たさないソースに対して、MygramDB は起動を拒否します。ソースで次の設定を確認してください。

- `log_bin=ON` と `binlog_format=ROW`
- MySQL では `gtid_mode=ON`（MariaDB の GTID は設定不要）
- `binlog_row_image=FULL` と `binlog_row_metadata=FULL`
- `binlog_checksum=CRC32`
- binlog イベントの圧縮を無効にする

すべての要件と確認用のクエリ、設定が欠けたときのエラーコードは [MySQL レプリケーション](/ja/docs/replication#mysql-%E3%82%B5%E3%83%BC%E3%83%8F%E3%82%99%E3%83%BC%E8%A6%81%E4%BB%B6)に一覧があります。続いてレプリケーションアカウントを作成します。

```sql
CREATE USER 'repl_user'@'%' IDENTIFIED BY 'your_password';
GRANT REPLICATION SLAVE, REPLICATION CLIENT ON *.* TO 'repl_user'@'%';
GRANT SELECT ON myapp.articles TO 'repl_user'@'%';
```

## 3. パッケージをインストール {#install-a-package}

[GitHub Releases](https://github.com/libraz/mygram-db/releases/latest) から、OS とアーキテクチャに合ったパッケージをダウンロードします。RHEL、AlmaLinux、Rocky Linux では、先に MySQL リポジトリから MySQL 8.4 のクライアントライブラリを導入し、依存関係を解決できる `dnf` でインストールします。

::: code-group

```bash [RHEL / AlmaLinux / Rocky Linux]
sudo dnf install -y https://dev.mysql.com/get/mysql84-community-release-el$(rpm -E %rhel)-1.noarch.rpm
sudo dnf module disable -y mysql
sudo dnf install -y ./mygramdb-*.el9.x86_64.rpm
```

```bash [Ubuntu]
sudo apt install ./mygramdb_*_amd64.deb
```

:::

EL10 では `.el10` パッケージを、ARM では `aarch64`（RPM）または `arm64`（DEB）のパッケージを使います。すべてのパッケージ、Docker イメージ、ソースビルドは[インストール](/ja/docs/installation)で説明しています。

## 4. MygramDB を設定 {#configure}

パッケージは設定例をインストールしますが、実際に使う設定ファイルは作成しません。設定例をコピーして、MySQL の認証情報、データベース、テーブルを編集してください。

```bash
sudo cp /etc/mygramdb/config.yaml.example /etc/mygramdb/config.yaml
sudoedit /etc/mygramdb/config.yaml
```

次の例を参考に接続先とテーブルを設定します。

```yaml
mysql:
  host: "127.0.0.1"
  port: 3306
  user: "repl_user"
  password: "your_password"
  database: "myapp"

tables:
  - name: "articles"
    text_source:
      column: "content"
    primary_key: "id"

replication:
  server_id: 83917

network:
  allow_cidrs:
    - "127.0.0.1/32"
```

| キー | 設定する値 |
| --- | --- |
| `replication.server_id` | 同じソースに接続する MySQL レプリカや MygramDB インスタンスの間で重複しない値 |
| `network.allow_cidrs` | 必須です。接続を許可するクライアントのアドレスだけを追加します。空の場合はすべての接続が拒否されます |

起動前に設定を確認するには、`mygramdb -c /etc/mygramdb/config.yaml -t` を実行します。`-t` の代わりに `--check-source` を使うと、ソースにも 1 回接続し、手順 2 の起動時のソース要件とテーブル要件を検査します。

## 5. サービスを開始 {#start-the-service}

```bash
sudo systemctl enable --now mygramdb
sudo systemctl status mygramdb
```

パッケージは専用の非 root サービスユーザーを作成します。MygramDB は root 権限での実行を拒否します。

起動直後にサービスが止まった場合は、`sudo journalctl -u mygramdb` でログを確認してください。設定エラーは終了ステータス 78 で終了し、同梱のユニットは再起動しません。

リスナーは、データを読み込む前に開きます。データのないテーブルへの読み取りはエラー 6029（HTTP 503）で拒否されるため、ポートが開いていてもクエリに答えられるとは限りません。

## 6. 既存行を読み込む {#load-the-existing-rows}

ローカルの TCP API に接続し、初期スナップショットを開始します。

```bash
mygram-cli -h 127.0.0.1 -p 11016
```

```mygram
127.0.0.1:11016> SYNC articles
OK SYNC STARTED table=articles

127.0.0.1:11016> SYNC STATUS
OK SYNC_STATUS
table=articles status=IN_PROGRESS progress=<done>/<total> rows (<percent>%) rate=<rows_per_second> rows/s
END
```

`SYNC` は初期スナップショットを実行し、テーブルの既存行を MySQL から読み込んでインデックスを作ります。完了後は、binlog レプリケーションがインデックスを最新に保ちます。`SYNC STATUS` を繰り返し実行し、テーブルが `status=COMPLETED` になるまで待ちます。全テーブルにデータが入ると、`INFO` は `readiness: ready` を返します。それまでは `readiness: not_ready` と `readiness_reason` の行を返します。

::: tip 起動時に自動で読み込む
`replication.auto_initial_snapshot: true` の場合は、起動後にサーバーが設定の記述順でテーブルを 1 つずつ自動で読み込みます。クエリを送る前に、`mygram-cli --wait-ready INFO` か `GET /health/ready` で準備完了を待ってください。詳しくは[起動と準備完了](/ja/docs/configuration#起動と準備完了)を参照してください。
:::

## 7. 最初の検索を実行 {#first-search}

```mygram
127.0.0.1:11016> SEARCH articles hello world
OK RESULTS 3 101 205 387
```

`OK RESULTS` のあとに、一致した総件数と、返された行の主キーが続きます。

検索結果がない場合は、同期が完了したこと、ソーステーブルに検索語を含む行があること、`text_source.column` が正しいことを確認してください。複数 DB 構成では `SEARCH app_db.articles hello world` のようにテーブルを修飾します。

## 次のステップ

- [インストール](/ja/docs/installation) - パッケージ、Docker、ソースからの導入
- [設定](/ja/docs/configuration) - 設定項目のリファレンス
- [MySQL レプリケーション](/ja/docs/replication) - ソース要件と権限
- [クエリガイド](/ja/docs/queries) - 検索構文と例
