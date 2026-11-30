---
title: MygramDB パフォーマンスガイド - ベンチマークとチューニング
description: MygramDB の MySQL FULLTEXT とのベンチマーク比較、最適化のヒント、メモリサイジング、チューニング。
head:
  - - meta
    - name: keywords
      content: MygramDB パフォーマンス, MySQL FULLTEXT ベンチマーク, 検索レイテンシ, COUNT 性能, 並列スループット, OPTIMIZE, メモリサイジング, roaring bitmap
---

<script setup>
import benchmark from '../../data/benchmark'
import { VERIFY_ALL_PER_MILLION_GB } from '../../data/memory'
</script>

# パフォーマンスガイド

このガイドでは、MygramDB のベンチマーク結果、性能を見るときの前提、最適化の考え方、本番環境でのサイジングを説明します。

## ベンチマーク結果

ベンチマーク表、グラフ、計測条件、メモリ使用量は、[ベンチマーク](/ja/benchmarks)と同じ計測結果スナップショットから表示しています。このスナップショットでは `verify_text: all` を使用し、MygramDB のクエリキャッシュを無効にしています。

<BenchmarkResults />

## パフォーマンス分析

公開ベンチマークでの MySQL の InnoDB バッファプールヒット率は {{ benchmark.baseline.bufferPoolHitRatioPct }}% でした。実測した差は、MySQL が毎回ディスクを読んだためとは説明できません。MygramDB は検索インデックスをメモリに保持し、ドキュメント ID をポスティングリストに格納します。差はクエリ、データ、ソート、メモリ、同時実行数に左右されるため、上の計測条件と併せて評価してください。

## パフォーマンス特性

### 現行の実行経路

大きなクエリやキャッシュの負荷で、処理量やロック保持時間を抑えるために、検索と保守は次の構造を使います。

- 候補フィルタはポスティングリストとソート済み候補リストをそれぞれ 1回だけ進めるため、処理量は調べた候補数とポスティング数に比例します。
- 候補テキストは上限付きのチャンクで取り出します。BM25 スコアリング、出現頻度の集計、テキストのポストフィルタを始める前に DocumentStore のロックを解放します。
- ポスティングリストと語の出現頻度の参照結果を、論理式の評価、NOT の除外、同義語の展開、テキスト照合で共有します。NOT を含まない式では、全 DocID を走査しません。
- フィルタカラム名はテーブル内に一度だけ登録します。各ドキュメントはカラム ID をキーにしたコンパクトなベクトルに値を持ちます。
- キャッシュ無効化には、N-gram、フィルタ、テキスト変化に敏感な依存関係ごとの逆引きインデックスがあります。LRU 保守は 1回の排他ロックでキャッシュ全体を走査せず、各 tick で上限付きの範囲から再開します。
- テーブルごとの統計は上限付きスナップショットへ集約し、`INFO`、`/metrics`、Prometheus へ返します。スクレイプのたびに全テーブルをロックしません。

**検索テキストなしのクエリ**。検索テキストなしの `SEARCH` と `COUNT` はテキスト検索とテキスト照合を行わないため、検索テキストなしの `COUNT` は検索処理を通りません。既定の順序と主キーでの `SORT` では、ドキュメント ID が主キー順から外れているマッチだけを並べ替えてページを組み立てます。フィルタの評価では、等価、`IS NULL`、`IS NOT NULL` の条件をまずフィルタインデックスのビットマップで処理し、残った候補に範囲条件を適用します。このクエリはクエリキャッシュを使いません。

計測は、インプロセスのベンチマーク `tests/server/list_query_benchmark_test.cpp` で行っています。Release ビルド、合成データ 200万行、Apple M5 Max で単独実行し、5回のうちの最小値です。

| クエリ | 時間 |
| --- | --- |
| 検索テキストもフィルタもない `COUNT` | 0.02 ms |
| 検索テキストなしで主キー順にページを取る `SEARCH`（計測した 3種類のフィルタ形状、オフセットは任意） | 0.1〜0.5 ms |
| 数千行以下に絞る等価条件のあとに範囲条件を置いたクエリ | 約 0.1 ms 以下（候補 211 件と 3,870 件で 0.006〜0.1 ms） |
| 基数の大きいカラムの約半分に及ぶ範囲条件（候補が 4096 件以上残る場合） | 約 25 ms |

このベンチマークは検索処理をプロセス内で直接呼び出すため、ネットワーク、プロトコルの解析、レスポンスの整形は含みません。[ベンチマークのページ](/ja/benchmarks)にあるエンドツーエンドのレイテンシとは比較できません。

## 最適化のヒント

次の設定はレイテンシやメモリに影響します。デフォルトはキーを省略したときの値です。

| 設定 | デフォルト | レイテンシとメモリへの影響 | 変更する場面 |
| --- | --- | --- | --- |
| `tables[].ngram_size` | `2` | かな、ASCII、その他の表意文字以外のテキストについて、インデックスに登録する文字列の種類と候補の絞り込み方を決めます | 作成時間、メモリ、検索レイテンシを実データで測定してから |
| `tables[].kanji_ngram_size` | 実効の `ngram_size` | 同じ働きを CJK 表意文字だけに適用します | CJK の検索パターンに別のサイズ（たとえば `1`）が合う場合 |
| `memory.verify_text` | `off` | `ascii` または `all` は対象候補ごとに部分文字列照合を加え、N-gram の偽陽性を除きます。テキスト保存分のメモリはどのモードでも同じです | 件数から N-gram の偽陽性を除く必要がある場合 |
| `memory.roaring_threshold` | `0.18` | `OPTIMIZE` がポスティングリストを Roaring ビットマップにする密度です。メモリへの影響はポスティングリストの密度に依存します | 別の値を `OPTIMIZE` と実データで試したあと |
| `memory.hard_limit_mb`、`memory.soft_target_mb` | `8192`、`4096` | 影響しません。プロセスメモリを制限しない予約フィールドです | 代わりにコンテナやサービス側で上限を設定します |
| `tables[].filters` | なし | ソートとページングの前に、フィルタカラムで候補を絞り込めます | ステータスやカテゴリなどで絞るクエリが多い場合 |
| `cache.enabled` | `true` | キャッシュヒットは保存済みの結果を返します。公開ベンチマークはキャッシュ無効で計測しています | キャッシュなしのレイテンシを測るときは無効にします |

### 1. 適切な ngram_size を選択

```yaml
tables:
  - name: "articles"
    ngram_size: 2          # 漢字以外に適用するデフォルトサイズ
    kanji_ngram_size: 1    # CJK表意文字に適用するサイズ。データに合わせて調整
```

トライグラム (3) のような大きいサイズは、インデックスに登録する文字列の種類と候補の絞り込み方を変えます。作成時間、メモリ、検索レイテンシへの影響はデータやクエリによって変わるため、初期値を変える前に実測してください。

### 2. verify_text で候補を照合

```yaml
memory:
  verify_text: "all"  # 正規化テキストとの部分文字列照合
```

`verify_text: all` は、対象となる候補の正規化テキストに検索語が部分文字列として含まれるかを確認します。この照合ルールで N-gram 検索の偽陽性を除けますが、MySQL FULLTEXT とすべてのクエリで同じ意味論になるわけではありません。今回計測したクエリでは MySQL FULLTEXT と同じ件数でした。正規化テキストはどのモードでも保存するため、`off` にしてもテキスト保存分のメモリは減りません。

<DocDiagram name="verify-text" alt="verify_text が N-gram の積集合で得た候補を保存済み正規化テキストと照合し、偽陽性を除去してから結果を返す流れ" />

### 3. メモリ設定

```yaml
memory:
  hard_limit_mb: 16384      # 予約済み / 現在は未強制
  soft_target_mb: 8192      # 予約済み / 現在は未強制
  roaring_threshold: 0.18   # OPTIMIZE が使う密度の閾値
```

::: warning メモリ上限は OS 側でも設定
MygramDB の `hard_limit_mb` は現時点で強制的なプロセスメモリ制限ではありません。Docker、systemd、Kubernetes などで実行する場合は、コンテナやサービス側のメモリ制限と監視も設定してください。
:::

### 4. フィルタで候補を絞る

```yaml
tables:
  - name: "articles"
    filters:
      - name: "status"
        type: "int"
      - name: "category_id"
        type: "int"
```

検索対象を早い段階で絞り込み、結果セットを小さくします。
```mygram
SEARCH articles tech FILTER status=1 FILTER category_id=5 LIMIT 100
```

### 5. クエリパターンの最適化

処理の各段階で候補集合を絞り込み、そのあとでソートとページングを行います。

<DocDiagram name="query-pipeline" alt="クエリはASTに解析され、N-gram参照で候補（検索語がなければインデックス済みの全行）が得られ、AND積集合・NOT除外・FILTER適用の順に候補集合が絞り込まれます。SORTではLIMITとOFFSETの合計が結果件数の半分未満の場合だけ部分ソートを使い、最後にOFFSETとLIMITが適用されます。" />

| クエリの形 | 処理量を決める要素 |
| --- | --- |
| `SEARCH table term LIMIT 100` | 語句のポスティングリストから得る候補。`verify_text` が有効なら対象候補ごとのテキスト照合 |
| `SEARCH table term1 AND term2` | 両方の語句の候補の交差 |
| `SEARCH table term SORT id LIMIT 100` | 設定済みの主キーが `id` の場合、その値での並べ替え |
| `COUNT table term` | テキスト照合が有効ならそれも含めた検索処理全体。ID のページは返しません |
| 大きな `LIMIT` | 返す ID の数と応答処理の量 |
| 検索テキストなしの `SEARCH` または `COUNT` | インデックス済みの全行に対するフィルタ評価。テキスト検索と照合は行いません（[現行の実行経路](#%E7%8F%BE%E8%A1%8C%E3%81%AE%E5%AE%9F%E8%A1%8C%E7%B5%8C%E8%B7%AF)） |

速度の順序を固定して考えず、実データで測定してください。

**検索テキストなしのクエリ**。`SEARCH` と `COUNT` は検索テキストを省略できます。クエリはインデックス済みの全行を対象とし、`FILTER` 条件で絞り込みます。インデックスから直接処理されます。

```mygram
SEARCH articles FILTER status=1 FILTER deleted_at IS NULL LIMIT 20 OFFSET 40
COUNT articles FILTER status=1 FILTER category_id>=5
```

### 6. OPTIMIZE コマンドの使用

`OPTIMIZE` は現在の密度に基づいてポスティングリストの形式を再構築します。

```mygram
OPTIMIZE
```

密度に応じてデルタエンコーディングのポスティングリストを Roaring ビットマップへ変換できます。メモリ使用量の変化はデータに依存します。実行前にインデックスサイズの約 2.3 倍の空きメモリを確保してください。内訳は、常駐インデックス、再構築後のコピー、10% のオーバーヘッド、語句のスナップショットで、さらに 10% の安全マージンを加えます。この見積もりが空き容量を超える場合、`OPTIMIZE` は実行を拒否します。

## 本番環境デプロイの推奨事項

### 1. メモリサイジング

**容量の参考値:** [公開した v{{ benchmark.run.mygramdbVersion }} のベンチマーク](/ja/benchmarks)では、`verify_text: all` で 100万ドキュメントあたり約{{ VERIFY_ALL_PER_MILLION_GB }}GB の常駐メモリを使用しました。現行版は `verify_text: off` でもハイライト用の正規化テキストを保持するため、インデックスだけのメモリ構成にはなりません。実データで RSS を測定し、余裕分を確保してください。

テーブルごとの常駐メモリには、N-gram インデックスとそのポスティングリスト、ドキュメントストアの主キー、フィルタ値、正規化テキストが含まれます。クエリキャッシュは全テーブルで共有し、`cache.max_memory_mb`（デフォルト `32`）が上限です。

<DocDiagram name="memory-layout" alt="テーブルごとに、インデックスが N-gram マップとポスティングリストを、ドキュメントストアが主キー、フィルタカラム、正規化テキストを保持し、共有キャッシュがクエリ結果と N-gram 逆引きインデックスを持つメモリ構成図" />

**計画時の目安（`verify_text: all` の場合）:**

| ドキュメント数 | 最低限の計画 | 増加分の余裕を持たせる場合 |
| --- | --- | --- |
| 100万 | 4GB 以上 | 8GB |
| 1000万 | 32GB 以上 | 48GB |
| 1億 | アプリケーション側で分割して複数インスタンスに振り分ける方法を検討します | |

これらは公開ベンチマークのデータセットを基にした概算で、必要容量を保証する値ではありません。ドキュメント長、フィルタ、インデックス構造によって変わるため、代表的なデータで測定し、余裕を確保してください。

### 2. 高可用性セットアップ

ロードバランサーの背後に複数の MygramDB インスタンスをデプロイします。

<DocDiagram name="ha-topology" alt="1台の MySQL プライマリが binlog を server_id の異なる3台の独立した MygramDB ノードへ複製し、/health/ready で判定するロードバランサがアプリケーションの検索トラフィックを振り分ける構成図" />

### 3. モニタリング

`INFO` コマンドで主要メトリクスを監視します。

```mygram
INFO
```

| 項目 | 意味 |
| --- | --- |
| `total_documents` | インデックス化されたドキュメント数 |
| `used_memory_index` | インデックスが使用するメモリ（読みやすい単位で表示） |
| `total_requests` | 処理された総クエリ数 |
| `connected_clients` | 現在のアクティブ接続数 |
| `uptime_seconds` | サーバー稼働時間（秒） |
| `readiness` | `ready` または `not_ready`。`GET /health/ready` と同じ判定 |
| `data_initialized` | 設定した全テーブルに初期データがあれば `true` |
| `readiness_reason` | `readiness` が `not_ready` のときだけ出力。例: `Initial load is in progress` |

### 4. バックアップ戦略

`DUMP SAVE` コマンドでダンプファイルを書き出します。

```mygram
DUMP SAVE snapshot.dmp
```

定期的なダンプは cron などで実行します。
```bash
# 毎日のダンプ
0 2 * * * dump_date=$(date +\%Y\%m\%d); printf 'AUTH \%s\nDUMP SAVE mygramdb-\%s.dmp\n' "$MYGRAM_API_ADMIN_TOKEN" "$dump_date" | mygram-cli
```

これらのファイル名は `dump.dir` の下に解決され、外側のパスは拒否されます。この cron の例では `AUTH` と `DUMP SAVE` を 1つの接続に送ります。`api.admin_token` が空の場合だけ `AUTH` は不要です。非ループバックのデプロイではトークンを設定してください。

## トラブルシューティング

### クエリが期待より遅い

1. **インデックスが最適化されているか確認:**
   ```mygram
   OPTIMIZE
   ```

2. **メモリ使用量を確認:**
   ```mygram
   INFO
   ```
   `used_memory_index` とプロセス RSS を確認してください。`hard_limit_mb` は予約済みで、現時点ではプロセスメモリ上限を強制しません。

3. **デバッグモードを有効化:**
   ```mygram
   DEBUG ON
   SEARCH table term LIMIT 100
   ```
   `query_time`、`index_time`、`optimization` フィールドを確認。

### 高メモリ使用量

1. **OPTIMIZE を実行:**
   ```mygram
   OPTIMIZE
   ```
   密なポスティングリストを Roaring ビットマップへ変換できます。再構築中はインデックスサイズの約 2.3 倍の空きメモリが必要なため、事前に確認してください。

2. **roaring_threshold を調整:**
   ```yaml
   memory:
     roaring_threshold: 0.15  # 例示の値。実データで効果を測定
   ```

3. **アプリ側でのシャーディングを検討:** 元データを分割して各パーティションを別の MygramDB インスタンスで扱い、アプリ側でクエリを振り分けたり結果を統合したりします。MygramDB は自動でシャーディングしません。

## 代替手段との比較

### vs MySQL FULLTEXT

**MygramDB の利点:**

- キャッシュ無効の実測値は、このページ上部のベンチマークスナップショットに集約
- 検索インデックスの参照は MySQL のバッファプールに依存しない。ただし MygramDB 自身のクエリキャッシュのヒットはレイテンシを変える
- `verify_text` で正規化した部分文字列との照合を有効にできます。ベンチマークで試したクエリは MySQL FULLTEXT と同じ件数でしたが、すべてのクエリで同じ意味論を保証するものではありません
- 公開ベンチマークでは {{ benchmark.run.concurrencyLevels.join('・') }} 接続を計測しました。別のワークロードでの性能は実データで確認してください

**MySQL FULLTEXT の利点:**

- 別の検索基盤が不要
- 既存の MySQL データと SQL クエリをそのまま利用

### vs 分散検索エンジン

**MygramDB の利点:**
- デプロイ構成が小さい（単一バイナリ）
- 運用の複雑さが低い
- 直接 MySQL レプリケーション（ETL 不要）

**分散検索エンジンの利点:**
- ノード間の分散検索
- 高度な分析と集計
- 単一ノード RAM に制限されない

## ベンチマークの再現

付属のベンチマークスクリプトで結果を再現できます。

```bash
# Docker と rye が必要です
# ベンチマーク環境の起動（MySQL + MygramDB + データ投入）
make bench-up

# ベンチマーク実行
make bench-run
```

独自データでベンチマークする場合は、サーバーを起動します。

```bash
./mygramdb -c config.yaml
```

`auto_initial_snapshot` を無効にしている場合は、同じ認証済み CLI 接続で同期を開始し、状態を確認してデバッグを有効にし、テストクエリを実行します。

```text
$ mygram-cli
127.0.0.1:11016> AUTH <token>
OK AUTHENTICATED
127.0.0.1:11016> SYNC table
127.0.0.1:11016> SYNC STATUS
127.0.0.1:11016> DEBUG ON
127.0.0.1:11016> SEARCH table common_term LIMIT 100
127.0.0.1:11016> COUNT table common_term
```

MySQL と比較します。

```bash
mysql -e "SELECT COUNT(*) FROM table WHERE MATCH(column) AGAINST('common_term')"
mysql -e "SELECT id FROM table WHERE MATCH(column) AGAINST('common_term') ORDER BY id LIMIT 100"
```

## まとめ

性能差はクエリ、データ、ハードウェア、キャッシュ設定で変わります。キャッシュ無効のスナップショットに載るレイテンシ、メモリ、並列スループットを、ここでの基準値として扱ってください。

`verify_text: all` は正規化テキストとの部分文字列照合を行います。今回計測したクエリの件数は MySQL FULLTEXT と同じでしたが、任意のクエリで意味論が一致する保証ではありません。CJK 表意文字の低頻度語のように MySQL 側が短時間で完了する場合は、レイテンシの差が小さくなることがあります。

数百万件の読み取り中心ワークロードでは、付属ベンチマークを自分のデータで実行して評価してください。実行するコマンドは `make bench-up && make bench-run` です。
