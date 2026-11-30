---
title: MygramDB v1.14 へのアップグレード
description: v1.14 への更新で確認する、検索語のないクエリ、IS NULL フィルタ、変更されたエラー応答、クライアントライブラリ 2.1.0 を説明します。
---

# v1.14 へのアップグレード

v1.14 では設定、ダンプ形式、パッケージのどれも変わりません。v1.13 で書き出したダンプは変換せずに読み込めます。正しい形のクエリは以前と同じ結果を返します。変わったのはいくつかのエラー応答で、影響を受けるのはその応答を照合している呼び出し側だけです。v1.13 より前から更新する場合は、先に [v1.13 のアップグレード手順](/ja/docs/upgrade-v1.13)を実施してください。起動まわりが変わるので、そちらのほうが大きな作業です。

## エラー応答を照合している呼び出し側を確認する

| リクエスト | v1.14 の応答 |
| --- | --- |
| テーブル名のない `SEARCH` または `COUNT` | `ERROR 3000 SEARCH requires a table name` または `ERROR 3000 COUNT requires a table name`。以前のメッセージは `requires at least table and search text` でした。 |
| `/search`、`/count`、`/facet` で HTTP の `q` が空か空白だけ | 400、`3000` `Field 'q' must be non-empty`。空白は Unicode の定義で判定します。以前の `/facet` は空の `q` を受け付けていました。`q` を省略した場合は 3 つのルートとも成功します。 |
| `value` のない HTTP フィルタオブジェクト（`{"col": {"op": ">"}}` など） | `3006 Missing filter value for column: <col>`。以前は `3006 Invalid filter value type for column: <col>` を返していました。 |
| 同梱の C/C++ クライアントからリテラルモードまたは Boolean モードで送った、空か空白だけのクエリ | 送信前にクライアントが `7009` を返します。以前はサーバーが `3000` を返していました。 |

`SEARCH t ""` は引き続き `ERROR 3000 SEARCH requires non-empty search text` を返します。

## 新しくできること

- **検索語のないクエリ。** `SEARCH <table> FILTER ...` と `COUNT <table> FILTER ...` は、フィルタを通るすべてのインデックス済み行を対象にします。一覧ページや絞り込んだ件数をインデックスから直接返せます。HTTP では `/search` と `/count` の `q` が省略可能になりました。`HIGHLIGHT`、`FUZZY`、`SORT _score` は検索語が必要なので、検索語がないと拒否されます（`3000`、`3000`、`3007`）。これらのクエリはクエリキャッシュを使いません。[検索語のないクエリ](/ja/docs/query-syntax#%E6%A4%9C%E7%B4%A2%E8%AA%9E%E3%81%AE%E3%81%AA%E3%81%84%E3%82%AF%E3%82%A8%E3%83%AA)を参照してください。
- **`IS NULL` と `IS NOT NULL` のフィルタ。** TCP では `FILTER <col> IS NULL`、HTTP では `{"col": {"op": "IS NULL"}}` と書きます。その列に保存された値がない行が `IS NULL` に一致します。取り込み時にフィルタ型へ変換できなかった値も、保存されないので一致します。`FILTER c = NULL` は引き続き文字列 `NULL` との等価比較です。[フィルタ条件](/ja/docs/query-syntax#%E3%83%95%E3%82%A3%E3%83%AB%E3%82%BF%E6%9D%A1%E4%BB%B6)を参照してください。
- **フィルタと一覧ページの高速化。** すべてのフィルタ演算子がフィルタインデックスのビットマップで評価できるようになりました。主キー順のページは、主キー順から外れてインデックスされた行だけを並べ替えます。結果は変わりません。測定値と測定条件は[パフォーマンス](/ja/docs/performance#%E7%8F%BE%E8%A1%8C%E3%81%AE%E5%AE%9F%E8%A1%8C%E7%B5%8C%E8%B7%AF)に載せています。

## `primary_key_order_exceptions_high` に注意する

ドキュメント ID は行がインデックスされた順に振られます。主キー順から外れて挿入された行があると、主キー順のページが少し遅くなります。そうした行が 1 つのテーブルで 65,536 件を超えると、サーバーは `primary_key_order_exceptions_high` を 1 回だけログに出します。そのテーブルで `SYNC` を実行すると、ドキュメント ID が主キー順に振り直されます。

## クライアントライブラリを更新する

同梱の C/C++ クライアントライブラリはバージョン 2.1.0 で、soname は `libmygramclient.so.2` のままです。ABI の変更は追加だけなので、2.0 でビルドしたバイナリは再ビルドせずに動きます。

- match-all モード: C++ の `QueryMode::kMatchAll`、C の `MYGRAM_QUERY_MATCH_ALL`
- 存在フィルタ: C++ の `FilterOp::kIsNull` と `FilterOp::kIsNotNull`、C の `MYGRAM_FILTER_IS_NULL` と `MYGRAM_FILTER_IS_NOT_NULL`
- 型付きオプション付きのカウント: C++ の `CountOptions` を渡す `Count(table, query, options)`、C の `MygramCountOptions_C` を渡す `mygramclient_count_with_options`

ハイライト、ファジー、`_score` での並べ替えを指定した match-all 検索は、送信前に `7009` で失敗します。[C/C++ クライアントライブラリ](/ja/docs/client-library)を参照してください。

Node.js、Python、Go では、match-all クエリと存在フィルタを Node.js の `mygramdb-client` 1.8.0、Python の `mygramdb-client` 1.7.0、`go-mygram-client` v0.8.0 から利用できます。これらのリリースも、match-all モード以外では空か空白だけのクエリを送信前に拒否します。[クライアントライブラリ](/ja/docs/client-libraries)を参照してください。

## 更新手順

1. アプリケーションのコードと監視設定から、上の 4 つの変更された応答を探し、古い文言やコードを照合している箇所を直します。
2. 行の一覧や件数を得るためにダミーの検索語を送っていた回避策を、検索語のないクエリに置き換えます。
3. クライアントライブラリ 2.1.0 で再ビルドが必要なのは、新しいモードを使う場合だけです。既存のバイナリはそのまま動きます。
4. 再起動後、readiness を待ってから代表的な検索を実行し、レプリケーションが進むことを確認します。

変更の全体は [v1.14.0 のリリースノート](https://github.com/libraz/mygram-db/blob/main/docs/releases/v1.14.0.md)を参照してください。
