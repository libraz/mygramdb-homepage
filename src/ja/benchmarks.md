---
title: ベンチマーク - MygramDB vs MySQL FULLTEXT
description: Wikipedia 記事を使った MygramDB と MySQL FULLTEXT の再現可能なベンチマーク。
head:
  - - meta
    - name: keywords
      content: MySQL FULLTEXT ベンチマーク, MySQL 検索 性能, 全文検索 ベンチマーク, MygramDB 性能
---

<script setup>
import benchmark from '../data/benchmark'
</script>

# ベンチマーク

以下の表とグラフは、MygramDB v{{ benchmark.run.mygramdbVersion }} で計測した結果のスナップショットから表示しています。ここに載せる結果はすべて同じデータセット、同じクエリキャッシュ設定で計測しています。

::: info 再現可能
[リポジトリ](https://github.com/libraz/mygram-db)をクローンして `v1.14.0` タグをチェックアウトし、次の順に実行します。

```bash
# Docker Compose と Rye が必要です。
make bench-up

# MySQL のログに "Seed Data Load Complete" が出るまで待ちます。
make bench-logs

# MygramDB の準備が整うと "server_ready" がログに出ます。
docker compose -f docker-compose.bench.yml logs mygramdb

make bench-run
make bench-down
```

`bench-up` は MygramDB の `latest` イメージを取得するため、再実行した結果は公開しているスナップショットのバージョンと異なる場合があります。バージョンを固定するには、すべてのターゲットに `BENCH_MYGRAMDB_IMAGE=ghcr.io/libraz/mygram-db:1.14.0` を付けてください。`bench-down` はベンチマーク用のコンテナとボリュームを削除します。ベンチマーク用 Compose 設定では MygramDB のクエリキャッシュを無効にしています。

`v1.14.0` タグの `bench-run` は、`verify_text: all` で 1・2・4・8・16 接続を計測します。公開している計測では `support/seed/benchmark.py` を直接呼び、`--concurrency-levels 1,2,4,8` で接続数を絞りました。スナップショットのファイルには、整合性クエリごとの検証なしの件数も記録しています。これは Compose の上書きファイルで `MEMORY_VERIFY_TEXT=off` を指定して MygramDB コンテナを作り直し、2 回目に計測した値です。また、このタグのスタックは `.env` によって開発用スタックと同じ Compose プロジェクトに入るため、開発用の `mysql` コンテナがあると `bench-up` がそれを置き換えます。

未リリースの現在の `develop` ブランチでは、make ターゲットに `BENCH_VERIFY_TEXT`、`BENCH_CONCURRENCY_LEVELS`、`BENCH_JSON_OUTPUT` が加わり、スタックは独立した Compose プロジェクト `mygramdb-bench` として動きます。このブランチでは、上のログ確認のように `docker compose` を直接実行するときに `-p mygramdb-bench` を付けてください。
:::

<BenchmarkResults />

::: tip `verify_text` モード

- `off`（デフォルト）: テキスト照合を行わないため、N-gram 検索の偽陽性が残る場合があります。正規化テキストはどのモードでも保持します。
- `all`: 候補を正規化テキストと照合し、部分文字列として一致するか確認します。この計測で試したクエリは MySQL FULLTEXT と同じ件数を返しましたが、すべてのクエリで同等の結果になることを保証するものではありません。
:::

アーキテクチャの違いは [MySQL FULLTEXT が遅い理由](/ja/why)を、製品ごとの使い分けは[比較ページ](/ja/comparison)をご覧ください。
