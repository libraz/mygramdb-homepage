---
title: MygramDB インストール - RPM / DEB / Docker / ソースビルド
description: MygramDB を RPM または DEB パッケージ、Docker、ソースビルドで導入する手順。systemd サービスの設定、インストール確認、セキュリティ上の注意も説明します。
head:
  - - meta
    - name: keywords
      content: MygramDB インストール, RPM パッケージ, DEB パッケージ, Docker イメージ, ソースビルド, systemd サービス, インストール確認
---

# インストール

| 方法 | 向いている場面 | 導入されるもの |
| --- | --- | --- |
| [RPM パッケージ](#install-a-package) | RHEL/AlmaLinux/Rocky Linux 9/10 のホスト | `/usr/bin` のバイナリ、設定例、systemd ユニット、`mygramdb` サービスユーザーと、そのデータ・ダンプ・ログ用ディレクトリ |
| [DEB パッケージ](#install-a-package) | Ubuntu 22.04/24.04 のホスト | RPM と同じ構成 |
| [Docker イメージ](#docker) | 動作確認やコンテナ基盤 | 非 root ユーザーで動く `linux/amd64` と `linux/arm64` のイメージ |
| [ソースからビルド](#%E3%82%BD%E3%83%BC%E3%82%B9%E3%81%8B%E3%82%89%E3%83%92%E3%82%99%E3%83%AB%E3%83%88%E3%82%99) | 開発や独自ビルド | デフォルトで `/usr/local` 以下のバイナリ。サービスユーザー、ディレクトリ、ユニットは自分で用意します |

## パッケージをインストール {#install-a-package}

[GitHub Releases](https://github.com/libraz/mygram-db/releases/latest) から、ディストリビューションとアーキテクチャに合ったパッケージをダウンロードします。RHEL、AlmaLinux、Rocky Linux 9/10 向けには `x86_64` と `aarch64` の RPM、Ubuntu 22.04（Jammy）と 24.04（Noble）向けにはリリースごとに `amd64` と `arm64` の DEB があります。

RPM には MySQL 8.4 のクライアントライブラリ（`libmysqlclient.so.24`）が必要です。MySQL リポジトリから先に導入し、依存関係を解決できる `dnf` で MygramDB をインストールします。`rpm -i` は依存関係を解決しません。

::: code-group

```bash [RHEL / AlmaLinux / Rocky Linux]
sudo dnf install -y https://dev.mysql.com/get/mysql84-community-release-el$(rpm -E %rhel)-1.noarch.rpm
sudo dnf module disable -y mysql

# EL9 (RHEL/AlmaLinux/Rocky Linux 9)、x86_64
sudo dnf install -y ./mygramdb-*.el9.x86_64.rpm

# EL10、aarch64
sudo dnf install -y ./mygramdb-*.el10.aarch64.rpm
```

```bash [Ubuntu]
# x86_64
sudo apt install ./mygramdb_*_amd64.deb

# ARM64
sudo apt install ./mygramdb_*_arm64.deb
```

:::

どちらのパッケージも、次のファイルとディレクトリをインストールします。

| パス | 内容 |
| --- | --- |
| `/usr/bin/mygramdb` | サーバーバイナリ |
| `/usr/bin/mygram-cli` | CLI クライアント |
| `/etc/mygramdb/config.yaml.example` | 設定テンプレート |
| `mygramdb.service` | systemd ユニット |
| `/var/lib/mygramdb`、`/var/lib/mygramdb/dumps`、`/var/log/mygramdb` | `mygramdb` サービスユーザーが所有するデータ、ダンプ、ログ用のディレクトリ |

サービスを開始する前に設定ファイルを作成・編集します。

```bash
sudo cp /etc/mygramdb/config.yaml.example /etc/mygramdb/config.yaml
sudoedit /etc/mygramdb/config.yaml
sudo systemctl enable --now mygramdb
```

## Docker

::: warning 設定ファイルを用意してから起動
Docker で本番運用する場合は、MySQL 接続情報、レプリケーション設定、対象テーブル、`network.allow_cidrs`、`api.admin_token` を含む設定ファイルを用意してマウントしてください。

マウントする設定では、公開ポートからコンテナへ到達できるよう `api.tcp.bind: 0.0.0.0` を設定し、HTTP を有効にする場合は `api.http.bind: 0.0.0.0` も設定します。下のホスト側ポートはループバックに限定したまま、CIDR 許可リストも厳格にしてください。CIDR 許可リストには `127.0.0.1/32`（`localhost` が IPv6 に解決される場合は `::1/128` も）を含めてください。イメージのヘルスチェックはコンテナ内から `localhost` を確認し、許可リストはヘルスエンドポイントにも適用されるためです。外部に公開する場合は、管理トークンを設定したうえでリバースプロキシ経由にします。

イメージを起動しただけでは、既存データは読み込まれません。読み込みには `SYNC <table>` を実行するか、`replication.auto_initial_snapshot: true` を設定します。コンテナが healthy でも、データが読み込まれたとは限りません。詳しくは [Docker デプロイ](/ja/docs/docker-deployment#ヘルスチェック)を参照してください。
:::

```bash
docker pull ghcr.io/libraz/mygram-db:1.14.0

docker run -d \
  -p 127.0.0.1:11016:11016 \
  -p 127.0.0.1:8080:8080 \
  -v /path/to/config.yaml:/etc/mygramdb/config.yaml:ro \
  ghcr.io/libraz/mygram-db:1.14.0
```

| タグ | 指す対象 |
| --- | --- |
| `ghcr.io/libraz/mygram-db:1.14.0` | このリリースそのもの |
| `ghcr.io/libraz/mygram-db:1.14` | 1.14.x の最新 |
| `ghcr.io/libraz/mygram-db:1` | 1.x の最新 |
| `ghcr.io/libraz/mygram-db:latest` | 最新のリリース |

イメージは `linux/amd64` と `linux/arm64` の両方に対応し、ベースは Ubuntu 26.04 で、`mygramdb` ユーザー（UID 1000）で実行されます。

## ソースからビルド

### 必要なパッケージ

ビルドには CMake 3.18 以降が必要です。プラットフォームに合わせて、コンパイラとライブラリをインストールします。

::: code-group

```bash [RHEL / AlmaLinux / Rocky Linux]
sudo dnf install -y gcc-c++ cmake git mysql-community-devel libicu-devel zlib-devel readline-devel
```

```bash [Ubuntu / Debian]
sudo apt-get update
sudo apt-get install -y pkg-config libmysqlclient-dev libicu-dev zlib1g-dev libreadline-dev cmake g++ git
```

```bash [macOS]
brew install cmake mysql-client@8.4 icu4c readline pkg-config
```

:::

RHEL、AlmaLinux、Rocky Linux の `mysql-community-devel` は、[パッケージをインストール](#install-a-package)で追加した MySQL 8.4 リポジトリから入ります。

### ビルド

```bash
git clone https://github.com/libraz/mygram-db.git
cd mygram-db
make
```

binlog デコーダの libmybinlog を含め、バージョン固定された依存ライブラリを GitHub から取得します。オフラインでビルドするときは、`MYBINLOG_SOURCE_DIR` にローカルの libmybinlog のチェックアウトを指定してください。

```bash
make MYBINLOG_SOURCE_DIR=/path/to/libmybinlog
```

### システムへのインストール

```bash
sudo make install
```

プレフィックスのデフォルトは `/usr/local` で、`make PREFIX=/opt/mygramdb install` のように変更できます。`support/systemd/mygramdb.service` は `/usr/local/bin/mygramdb` を固定で指定しているため、プレフィックスを変えた場合は `ExecStart` を編集してください。

## サービスとして実行

ソースからビルドした場合の手順です。パッケージにはサービスユーザー、ディレクトリ、ユニットが含まれています。

### ユーザー作成

```bash
sudo useradd -r -s /bin/false mygramdb
```

### ディレクトリ設定

```bash
sudo mkdir -p /etc/mygramdb /var/lib/mygramdb/dumps
sudo mkdir -p /var/log/mygramdb
sudo install -m 0640 -o root -g mygramdb examples/config.yaml /etc/mygramdb/config.yaml
sudo chown -R mygramdb:mygramdb /var/lib/mygramdb /var/log/mygramdb
```

サービスを起動する前に `/etc/mygramdb/config.yaml` の接続先、検索対象テーブル、ネットワーク許可リストを編集します。systemd ユニットは、デフォルトでログを journal に出力します。`logging.file` を設定する場合は `/var/log/mygramdb` を使えます。

### systemd サービスのインストール

```bash
sudo cp support/systemd/mygramdb.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now mygramdb
```

### ステータス確認

```bash
sudo systemctl status mygramdb
sudo journalctl -u mygramdb -f
```

## 設定の確認

サービスを開始する前に、設定ファイルを検証します。

| コマンド | 検査する内容 |
| --- | --- |
| `mygramdb -c /etc/mygramdb/config.yaml -t` | MySQL に接続せず、設定と設定が参照するファイルを検証します |
| `mygramdb -c /etc/mygramdb/config.yaml --check-source` | 同じ検証のあとソースへ 1 回接続し、起動時のソース要件とテーブル要件を検査します |

設定エラーとソース要件のエラーでは終了ステータス 78、それ以外の失敗では 1 で終了します。詳しくは[コマンドラインオプション](/ja/docs/configuration#%E3%82%B3%E3%83%9E%E3%83%B3%E3%83%88%E3%82%99%E3%83%A9%E3%82%A4%E3%83%B3%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)を参照してください。パッケージ同梱のユニットと `support/systemd` のユニットは `RestartPreventExitStatus=78` を設定しているため、設定エラーのときは 5 秒ごとの再起動を繰り返さずサービスが止まります。`Restart=on-failure` を使う自作のユニットにも、この行を追加してください。

## インストール確認

```bash
mygramdb --help
mygram-cli --help
```

::: info インストール後に必要な作業
パッケージや Docker イメージを入れただけでは、検索対象のデータは読み込まれません。MySQL ソースの要件、対象テーブル、ネットワークの許可範囲を設定したあと、`SYNC <table>` を一度実行して既存の行からインデックスを作成し、クエリを送る前に `mygram-cli --wait-ready INFO` で準備完了を待ってください。ソース側の設定は [MySQL レプリケーション](/ja/docs/replication)を、初回起動までの流れは[クイックスタート](/ja/docs/getting-started)を参照してください。
:::

## セキュリティ

::: danger root では実行しない
MygramDB はセキュリティのため **root 権限での実行を拒否**します。常に専用の非特権ユーザーで実行してください。
:::

## 次のステップ

- [設定](/ja/docs/configuration) - インスタンスを設定
- [クエリガイド](/ja/docs/queries) - 検索構文を学ぶ
- [Docker デプロイ](/ja/docs/docker-deployment)
- [運用ガイド](/ja/docs/operations)
- [v1.14 へのアップグレード](/ja/docs/upgrade-v1.14)
