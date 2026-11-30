---
title: libmygramclient - MygramDB C/C++ クライアントライブラリ
description: libmygramclient は MygramDB に同梱されるインストール可能な C/C++クライアント SDK です。CMake と pkg-config の統合、C++17 と C の API、型付きエラー、検索式ヘルパーを提供します。
head:
  - - meta
    - name: keywords
      content: libmygramclient, MygramDB クライアントライブラリ, C++ API, C API, node-gyp バインディング, 検索式パーサー, MygramClient
---

# libmygramclient - MygramDB クライアントライブラリ

## 概要

libmygramclient は、MygramDB に同梱される C/C++クライアント SDK です。TCP プロトコルで MygramDB に接続してクエリを実行します。C++17 API と、ネイティブ統合や言語バインディング向けの C API を提供します。MygramDB をインストールすると、ヘッダー、ライブラリ、CMake パッケージ、pkg-config メタデータも一緒に入ります。

ライブラリのバージョンは 2.1.0、共有ライブラリは `libmygramclient.so.2`（soname 2）です。以前の 2.x ビルドにリンクしたバイナリは、再ビルドなしでそのまま動作します。

::: info 読み始める前に
このライブラリは MygramDB の TCP プロトコルを扱う薄いクライアントです。検索の文法や結果の意味はサーバー側と同じなので、クエリの詳細は[クエリ構文ガイド](/ja/docs/query-syntax)も併せて参照してください。
:::

## 機能

::: info RAII とは
**RAII** は C++の設計パターンで、オブジェクトの生成時に接続やメモリなどのリソースを確保し、破棄時に自動解放する考え方です。例外や早期 return があっても後片付けを書き忘れにくくなります。
:::

- MygramDB のプロトコルコマンド（検索、件数、取得、ファセット、ダンプ、同期、キャッシュ、レプリケーション、ランタイム変数）を呼び出すメソッド
- RAII と型安全性を備えた C++17 API
- 他の言語との統合が容易な C API
- スレッドセーフな接続管理（1つのクライアントに対するコマンドは mutex で直列化されます）
- 静的ライブラリと共有ライブラリの両方をビルド
- 4 バイト UTF-8文字を含む Unicode 文字列に対応

## ビルド

ライブラリは MygramDB と一緒に自動的にビルドされます。

```bash
make
```

これにより `libmygramclient.a` と、プラットフォーム向けの共有ライブラリが作成されます。CMake では `MygramDB::client_static` と `MygramDB::client_shared` として公開されます。

## インストール

```bash
sudo make install
```

ヘッダーは `<prefix>/include/mygramdb` に、ライブラリは `<prefix>/lib`（またはプラットフォームのライブラリディレクトリ）にインストールされます。さらに `MygramDBClient` CMake パッケージと `mygramclient.pc` も入ります。標準外の場所へインストールした場合は、ビルドツールの prefix または `PKG_CONFIG_PATH` を設定してください。

::: info ABI の互換性
共有ライブラリは `VERSION 2.1.0`、`SOVERSION 2` です。soname 2 の範囲内でマイナーバージョンが加えるのはシンボルだけなので、以前の 2.x ライブラリに対してビルドしたプログラムは、再ビルドなしでそのまま動作します。soname 1 に対してビルドしたプログラムは、公開検索式構造体のレイアウトが変わったため、現在のヘッダーで再ビルドして再リンクしてください。
:::

## C++ API

### 基本的な使い方

クライアントを設定して接続し、検索して結果を読み取る例です。C では同じ手順を `MygramClientConfigV2_C` とハンドル関数で行います。フィールドは[高度な検索（C API）](#%E9%AB%98%E5%BA%A6%E3%81%AA%E6%A4%9C%E7%B4%A2-c-api)を参照してください。

::: code-group

```cpp [C++]
#include <mygramdb/mygramclient.h>
#include <iostream>

using namespace mygramdb::client;

int main() {
    // クライアント設定
    ClientConfig config;
    config.host = "localhost";
    config.port = 11016;
    config.timeout_ms = 5000;

    // クライアント作成
    MygramClient client(config);

    // 接続
    if (auto connected = client.Connect(); !connected) {
        std::cerr << "接続失敗: " << connected.error().message() << std::endl;
        return 1;
    }

    // 検索。複数DB構成では DB 修飾形式 <database>.<table> を使います。
    auto result = client.Search("app_db.articles", "hello world", 100);
    if (!result) {
        std::cerr << "検索失敗: " << result.error().message() << std::endl;
        return 1;
    }

    const auto& resp = *result;
    std::cout << resp.total_count << "件の結果を発見\n";
    for (const auto& doc : resp.results) {
        std::cout << "  - " << doc.primary_key << "\n";
    }

    return 0;
}
```

```c [C]
#include <mygramdb/mygramclient_c.h>
#include <inttypes.h>
#include <stdio.h>

int main() {
    // クライアント設定
    MygramClientConfigV2_C config = {
        .struct_size = sizeof(config),
        .version = MYGRAMCLIENT_CONFIG_V2_VERSION,
        .host = "localhost",
        .port = 11016,
        .timeout_ms = 5000,
        .recv_buffer_size = 65536,
        .unix_socket_path = NULL,
        .dump_save_timeout_ms = 600000,
        .max_response_bytes = 64ULL * 1024ULL * 1024ULL,
        .connect_timeout_ms = 1000
    };

    // クライアント作成
    MygramClient_C* client = mygramclient_create_v2(&config);
    if (!client) {
        fprintf(stderr, "クライアント作成失敗\n");
        return 1;
    }

    // 接続
    if (mygramclient_connect(client) != 0) {
        fprintf(stderr, "接続失敗: %s\n",
                mygramclient_get_last_error(client));
        mygramclient_destroy(client);
        return 1;
    }

    // 検索
    MygramSearchResult_C* result = NULL;
    if (mygramclient_search(client, "app_db.articles", "hello", 100, 0, &result) == 0) {
        printf("%" PRIu64 "件の結果を発見（%zu件表示）:\n",
               (uint64_t)result->total_count, result->count);
        for (size_t i = 0; i < result->count; i++) {
            printf("  - %s\n", result->primary_keys[i]);
        }
        mygramclient_free_search_result(result);
    } else {
        fprintf(stderr, "検索失敗: %s\n",
                mygramclient_get_last_error(client));
    }

    // クリーンアップ
    mygramclient_disconnect(client);
    mygramclient_destroy(client);

    return 0;
}
```

:::

### インストール済み SDK を使う

::: tip リンクに失敗する場合
`libmygramclient` を標準外のプレフィックスにインストールした場合は、コンパイル時に `-I` と `-L` を、実行時に `LD_LIBRARY_PATH`（Linux）または `DYLD_LIBRARY_PATH`（macOS）を指定する必要があることがあります。
:::

```cmake
cmake_minimum_required(VERSION 3.15)
project(myapp LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
find_package(MygramDBClient CONFIG REQUIRED)

add_executable(myapp myapp.cpp)
target_link_libraries(myapp PRIVATE MygramDB::client_static)
```

必要ならインストール先を指定してビルドします。

```bash
cmake -S . -B build -DCMAKE_PREFIX_PATH=/path/to/mygramdb-prefix
cmake --build build
```

共有ライブラリへリンクする場合は `MygramDB::client_shared` を使います。C または C++のビルドシステムで pkg-config を使う場合、`mygramclient` がインクルードディレクトリ、ライブラリ、内部向けのスレッド依存（private）を設定します。

```bash
cc -std=c11 myapp.c $(pkg-config --cflags --libs mygramclient) -o myapp
```

### 高度な検索

```cpp
// AND、NOT、FILTERを使った検索
std::vector<std::string> and_terms = {"AI"};
std::vector<std::string> not_terms = {"old"};
std::vector<std::pair<std::string, std::string>> filters = {
    {"status", "active"},
    {"category", "tech"}
};

auto result = client.Search(
    "app_db.articles",    // DB 修飾テーブル名
    "technology",         // クエリ
    50,                   // 上限
    0,                    // オフセット
    and_terms,            // AND条件
    not_terms,            // NOT条件
    filters,              // フィルタ
    "created_at",         // ソート列
    true                  // 降順
);
```

リテラル検索語、`and_terms`、`not_terms`、フィルタ値、ハイライトタグには同じワイヤ引用規則が適用されます。空の値、`AND`、`OR`、`NOT`、`ORDER` などの句キーワード、全角・ノーブレークスペースを含む Unicode 空白、引用符、バックスラッシュ、括弧は、1つの値として届くように引用・エスケープされます。`query_mode = QueryMode::kBoolean` や `SearchRaw` に渡す検索文は式としてそのまま送られるため、Web 構文から組み立てる場合は `ConvertSearchExpression()` を使ってください。

テーブル名、カラム名、フィルタキー、`SetVariable` に渡す名前には Unicode 空白を含められません。クライアントは送信前にこうした識別子を拒否します。

### 型付き検索オプション

比較フィルタ、あいまい検索、ハイライト、ソート、ページネーションが必要な場合は `SearchOptions` を使います。`SearchRaw` はアプリケーションが意図して組み立てた Boolean 式だけに使ってください。C では `MygramSearchOptions_C` が同じ設定を持ちます。[高度な検索（C API）](#%E9%AB%98%E5%BA%A6%E3%81%AA%E6%A4%9C%E7%B4%A2-c-api)を参照してください。

::: warning 1 接続あたりの並行性
`MygramClient` は単一 TCP 接続上の同時コマンドを直列化するため、複数スレッドで共有しても動作は正しくなります。ただし 1 インスタンスが同時に実行できるリクエストは 1 件だけです。スループットが必要な場合は、複数のインスタンスを使ってください。
:::

::: info 接続の考え方
短いリクエストごとに接続を作り直すより、ワーカーやスレッドごとにクライアントを保持して再利用する方が効率的です。接続断やタイムアウト時は、新しい `MygramClient` を作り直して再接続してください。

`ClientConfig::host` には IPv4/IPv6 リテラル（例: `"::1"`）と、IPv6 だけに解決されるホスト名を指定できます。`Connect()` は、システムの名前解決が返すアドレスを順に試します。

送信中に相手から接続をリセットされた場合、`SendCommand()` は型付きエラーを返し、ソケットを切断します。再試行する前に、新しいクライアントを作成してください。

レスポンスはプロトコルが完了を示すまで蓄積されます。そのため `recv_buffer_size` が小さくても、ハイライト検索、DEBUG 出力、`SHOW VARIABLES` などの複数行レスポンスは途中で切れません。
:::

#### SearchOptions

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `query_mode` | `QueryMode` | `kLiteral` | クエリテキストの送り方。後述の `QueryMode` を参照 |
| `limit` | `uint32_t` | `0` | 最大件数。`0` ならサーバーの `api.default_limit` を使用 |
| `offset` | `uint32_t` | `0` | スキップする件数 |
| `and_terms` | `std::vector<std::string>` | 空 | 追加の必須語 |
| `not_terms` | `std::vector<std::string>` | 空 | 除外語 |
| `filters` | `std::vector<FilterCondition>` | 空 | フィルタ条件 |
| `sort_column` | `std::string` | 空 | ソートに使うカラム。空なら主キー順 |
| `sort_desc` | `bool` | `true` | 降順でソート |
| `fuzzy_distance` | `std::optional<uint32_t>` | 未設定 | あいまい検索の編集距離。未設定なら無効 |
| `highlight` | `std::optional<HighlightOptions>` | 未設定 | ハイライトの設定。未設定なら無効 |

#### FilterCondition

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `key` | `std::string` | 空 | カラム名 |
| `op` | `FilterOp` | `kEqual` | 比較演算子 |
| `value` | `std::string` | 空 | 比較する値。`kIsNull` と `kIsNotNull` では空にする必要があり、空でない値は拒否されます |

`FilterOp` の値は `kEqual`、`kNotEqual`、`kGreaterThan`、`kGreaterThanOrEqual`、`kLessThan`、`kLessThanOrEqual` に加えて、`kIsNull`（カラムに値が保存されていない）と `kIsNotNull`（カラムに値が保存されている）です。

#### HighlightOptions

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `open_tag` | `std::string` | 空 | 各マッチの前に挿入するテキスト |
| `close_tag` | `std::string` | 空 | 各マッチの後に挿入するテキスト |
| `snippet_length` | `uint32_t` | `0` | スニペットの長さ。`0` ならサーバーのデフォルト |
| `max_fragments` | `uint32_t` | `0` | スニペットあたりの最大フラグメント数。`0` ならサーバーのデフォルト |

#### QueryMode

| 値 | 意味 |
|----|------|
| `kLiteral`（デフォルト） | クエリをリテラルテキストとして送ります。空または Unicode 空白だけのクエリは `kClientInvalidArgument`（7009）で拒否されます |
| `kBoolean` | クエリを Boolean 式としてそのまま送ります。空または空白だけのクエリはリテラルモードと同じく拒否されます |
| `kMatchAll` | 検索式を送りません。`query` は空にする必要があり、`and_terms` が検索語として働き、フィルタが行を絞り込みます。`highlight`、`fuzzy_distance`、`_score` ソートと組み合わせると、何も送信されないまま 7009 で失敗します |

#### CountOptions

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `query_mode` | `QueryMode` | `kLiteral` | `SearchOptions` と同じ |
| `and_terms` | `std::vector<std::string>` | 空 | 追加の必須語 |
| `not_terms` | `std::vector<std::string>` | 空 | 除外語 |
| `filters` | `std::vector<FilterCondition>` | 空 | フィルタ条件 |

::: code-group

```cpp [C++]
SearchOptions options;
options.limit = 50;
options.offset = 20;
options.sort_column = "created_at";
options.sort_desc = true;
options.filters = {{"status", FilterOp::kEqual, "active"}};
options.fuzzy_distance = 1;
options.highlight = HighlightOptions{"<strong>", "</strong>", 200, 3};
options.query_mode = QueryMode::kBoolean;

auto result = client.Search("app_db.articles", "technology OR programming", options);
if (!result) {
    std::cerr << result.error().message() << "\n";
}
```

```c [C]
MygramFilter_C filters[] = {
    {.key = "status", .op = MYGRAM_FILTER_EQ, .value = "active"},
};
MygramSearchOptions_C options = {0};
options.struct_size = sizeof(options);
options.limit = 50;
options.offset = 20;
options.sort_column = "created_at";
options.filters = filters;
options.filter_count = 1;
options.fuzzy_distance = 1;
options.highlight = 1;
options.highlight_open_tag = "<strong>";
options.highlight_close_tag = "</strong>";
options.highlight_snippet_length = 200;
options.highlight_max_fragments = 3;
options.query_mode = MYGRAM_QUERY_BOOLEAN;

MygramSearchResultWithHighlights_C* result = NULL;
if (mygramclient_search_with_options(client, "app_db.articles",
        "technology OR programming", &options, &result) == 0) {
    mygramclient_free_search_result_with_highlights(result);
}
```

:::

カラムに値が保存されていないドキュメントを絞り込む例です。

```cpp
SearchOptions options;
options.limit = 50;
options.filters = {{"deleted_at", FilterOp::kIsNull, ""}};
```

match-all モードでテキストなしで検索する例です。

```cpp
SearchOptions options;
options.query_mode = QueryMode::kMatchAll;
options.limit = 20;
options.and_terms = {"technology"};
options.filters = {{"status", FilterOp::kEqual, "active"}};

auto result = client.Search("app_db.articles", "", options);
```

### COUNT クエリ

```cpp
auto result = client.Count("app_db.articles", "hello");
if (result) {
    std::cout << "合計マッチ数: " << result->count << "\n";
} else {
    std::cerr << "Count失敗: " << result.error().message() << "\n";
}
```

語ベクターを受け取るオーバーロードで指定できるのは、`and_terms`、`not_terms`、等価フィルタです。比較フィルタ、`IS NULL` フィルタ、match-all のカウントには `CountOptions` を渡します（[型付き検索オプション](#%E5%9E%8B%E4%BB%98%E3%81%8D%E6%A4%9C%E7%B4%A2%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)を参照）。options のオーバーロードは `CountOptions` 型の引数だけを受け付けるので、`Count(table, query, {})` は引き続き語ベクターのオーバーロードを選びます。

::: code-group

```cpp [C++]
CountOptions count_options;
count_options.query_mode = QueryMode::kMatchAll;
count_options.filters = {{"deleted_at", FilterOp::kIsNull, ""}};

auto active = client.Count("app_db.articles", "", count_options);
```

```c [C]
MygramFilter_C live[] = {
    {.key = "deleted_at", .op = MYGRAM_FILTER_IS_NULL, .value = NULL},
};
MygramCountOptions_C count_options = {0};
count_options.struct_size = sizeof(count_options);
count_options.query_mode = MYGRAM_QUERY_MATCH_ALL;
count_options.filters = live;
count_options.filter_count = 1;

uint64_t total = 0;
if (mygramclient_count_with_options(client, "app_db.articles", NULL,
                                    &count_options, &total) == 0) {
    printf("%" PRIu64 " 件の有効なドキュメント\n", total);
}
```

:::

### FACET のページネーション

`Facet` は値の 1 ページを `facets` に返します。各 facet の `count` はその値を持つドキュメント数、`total_count` は `offset` と `limit` の適用前にある異なる値の総数です。`facets.size()` で返されたページの件数を取り、`total_count` でページネーションを計算できます。

```cpp
auto response = client.Facet("app_db.articles", "category", "technology", 10,
                             {}, {}, {}, 20);
if (response) {
    std::cout << response->total_count << "件の異なるカテゴリ\n";
    for (const auto& facet : response->facets) {
        std::cout << facet.value << ": " << facet.count << "\n";
    }
}
```

### ドキュメント取得

```cpp
auto result = client.Get("app_db.articles", "12345");
if (result) {
    std::cout << "プライマリキー: " << result->primary_key << "\n";
    for (const auto& [key, value] : result->fields) {
        std::cout << "  " << key << " = " << value << "\n";
    }
}
```

### サーバー情報

```cpp
auto result = client.Info();
if (result) {
    std::cout << "バージョン: " << result->version << "\n";
    std::cout << "ドキュメント数: " << result->doc_count << "\n";
    std::cout << "稼働時間: " << result->uptime_seconds << "秒\n";
}
```

### 管理操作の認証

管理操作に認証が必要なのは、サーバーの `api.admin_token` が空でない場合だけです。`ClientConfig` にも C の設定構造体（`MygramClientConfig_C`、`MygramClientConfigV2_C`）にも管理トークンのフィールドはないため、接続済みの同じクライアントで `AUTH` を送って認証します。レスポンスが `OK AUTHENTICATED` と完全に一致することを確認してから、`GetConfig`/`CONFIG`、`SetVariable`、`ShowVariables`、`Cache*`、`Optimize`、`Sync*`、`Dump*`、`Save`、`Load`、レプリケーション系のコマンド、`EnableDebug`/`DisableDebug`（C ではそれに対応する関数）を呼び出してください。検索、count、get、facet には認証は不要です。

raw コマンドの送信に成功しても、レスポンスを受信したことしか意味せず、認証に成功したとは限りません。手動で送った `AUTH` は現在の接続にだけ有効なので、再接続後にもう一度認証してください。トークンや `AUTH` コマンドをログに出力しないでください。

::: code-group

```cpp [C++]
#include <cstdlib>
#include <iostream>
#include <string>

const char* token = std::getenv("MYGRAM_API_ADMIN_TOKEN");
if (token == nullptr) {
    std::cerr << "MYGRAM_API_ADMIN_TOKEN が設定されていません\n";
    return 1;
}

auto auth = client.SendCommand(std::string("AUTH ") + token);
if (!auth) {
    std::cerr << "管理操作の認証リクエストに失敗: " << auth.error().message() << "\n";
    return 1;
}
if (*auth != "OK AUTHENTICATED") {
    std::cerr << "管理操作の認証が拒否されました\n";
    return 1;
}
// トークンや AUTH コマンドをログに出力しないでください。
auto optimized = client.Optimize("app_db.articles");
```

```c [C]
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const char* token = getenv("MYGRAM_API_ADMIN_TOKEN");
if (token == NULL) {
    fprintf(stderr, "MYGRAM_API_ADMIN_TOKEN が設定されていません\n");
    return 1;
}
char* auth_command = malloc(strlen("AUTH ") + strlen(token) + 1);
char* response = NULL;
if (auth_command == NULL) return 1;
sprintf(auth_command, "AUTH %s", token);
int rc = mygramclient_send_command(client, auth_command, &response);
free(auth_command);
if (rc != 0) {
    mygramclient_free_string(response);
    fprintf(stderr, "管理操作の認証リクエストに失敗: %s\n",
            mygramclient_get_last_error(client));
    return 1;
}
int authenticated = response != NULL && strcmp(response, "OK AUTHENTICATED") == 0;
mygramclient_free_string(response);
if (!authenticated) {
    fprintf(stderr, "管理操作の認証が拒否されました\n");
    return 1;
}
```

:::

C では、`mygramclient_send_command` の戻り値 `0` は raw レスポンスを受信したことだけを意味し、最後のエラーもクリアします。`mygramclient_get_last_error` は、戻り値が 0 以外のときにだけ呼び出してください。レスポンスは `mygramclient_free_string` で解放します。C API のリテラル検索語、AND/NOT 条件、フィルタ値、ハイライトタグにも C++ と同じ引用規則が適用されます。接続リセットによる送信失敗の後は、`mygramclient_get_last_error` を確認して再接続してから再試行してください。

### デバッグモード

デバッグモードは管理操作です。この例では、直前のセクションと同じ `client` で認証済みであることを前提にしています。

```cpp
// デバッグモード有効化
client.EnableDebug();

auto result = client.Search("app_db.articles", "hello", 10);
if (result && result->debug) {
    std::cout << "クエリ時間: " << result->debug->query_time_ms << "ms\n";
    std::cout << "候補数: " << result->debug->candidates << "\n";
}

// デバッグモード無効化
client.DisableDebug();
```

### 検索式パーサー

ライブラリには、Google ライクな検索構文を MygramDB クエリ形式に変換する、Web 検索スタイルの検索式パーサーが含まれています。

#### 構文

- `term1 term2` - スペース区切りで暗黙的 AND（両方とも必ず含まれる）
- `"phrase"` - ダブルクォートでフレーズ検索（スペースを含む語句）
- `+term` - 明示的な必須語句（プレフィックスなしと同じ）
- `-term` - 除外語句（結果に含まれない）
- `term1 OR term2` - 語句間の論理 OR
- `(expr)` - 括弧によるグループ化
- 全角スペース（`　`）も区切りとしてサポート（日本語テキストに便利）

#### 例

```cpp
#include <mygramdb/search_expression.h>

using namespace mygramdb::client;

auto parsed = ParseSearchExpression("\"ディープラーニング\" +(チュートリアル OR ガイド) -古い");
if (!parsed) {
    std::cerr << parsed.error().message() << "\n";
    return 1;
}

const auto& expr = *parsed;
// 現在のフィールドは required_terms、excluded_terms、raw_expression、
// required_is_group、excluded_is_group です。
// グループフラグの配列は各語句の配列と対応し、true は括弧付きグループを示します。
// この式では required_is_group が [false, true]、excluded_is_group が [false] です。
// expr.excluded_terms には "古い" が入ります。
```

#### クエリ文字列への変換

```cpp
// QueryAST互換の文字列に直接変換
auto result = ConvertSearchExpression("+golang -old");
if (result) {
    std::string query = *result;
    // query = "golang AND NOT old"

    // MygramClientで使用
    auto search_result = client.SearchRaw("app_db.articles", query, 100);
} else {
    std::cerr << result.error().message() << "\n";
}
```

#### 式の例

| 入力 | 出力クエリ | 説明 |
|-------|-------------|-------------|
| `golang tutorial` | `golang AND tutorial` | 暗黙的 AND - 両方の語句が必須 |
| `"機械学習"` | `"機械学習"` | フレーズ検索 |
| `golang -old` | `golang AND NOT old` | 「golang」を含み、「old」を含まない |
| `python OR ruby` | `(python OR ruby)` | 「python」または「ruby」のいずれか |
| `order` | `"order"` | リテラル語。予約された句キーワードは引用されます |
| `go or rust` | `(go OR rust)` | 単独の `OR` は大文字小文字を区別せず認識されます |
| `owner's draft` | `"owner's" AND draft` | アポストロフィを含む語は、引用符で囲まれた 1つのトークンとして送られます |
| `"深層学習" チュートリアル` | `"深層学習" AND チュートリアル` | フレーズと語句 |
| `golang +(tutorial OR guide)` | `golang AND (tutorial OR guide)` | 「golang」AND（「tutorial」OR「guide」） |
| `(tutorial -video)` | `((tutorial NOT video))` | グループ内のマイナスは `NOT` になり、グループは括弧で二重に囲まれます |
| `AI machine -learning` | `AI AND machine AND NOT learning` | 「AI」と「machine」を含み、「learning」を除外 |
| `機械学習　チュートリアル` | `機械学習 AND チュートリアル` | 全角スペース区切り。SDK から出力する値は必要に応じて引用されます |
| `😀 tutorial -😢` | `😀 AND tutorial AND NOT 😢` | 絵文字検索（4 バイト UTF-8） |

#### 簡易 API（後方互換性）

OR やグループ化を使わない単純な用途向けです。

```cpp
auto simplified = SimplifySearchExpression("+golang +tutorial -old");
if (simplified) {
    // simplified->main_term == "golang"
    // simplified->and_terms には "tutorial" が入る
    // simplified->not_terms には "old" が入る
}
```

`SimplifySearchExpression()` は `OR` または括弧によるグループ化を含む式に対して、型付きの `kClientExpressionParseError` エラーを返します。構造化フィールドではこれらの形式を表現できないためです。単純な語句と引用フレーズはプレーンな値として保持され、構造化検索メソッドがコマンド作成時に 1回だけ引用します。フレーズ、OR グループ、グループ化を意味どおりに扱う場合は、`ConvertSearchExpression()` の結果を `SearchRaw()` に渡してください。

## C API

C API は同じクライアントに対するハンドルベースのインターフェースです。両方の言語にあるタスク（基本的な使い方、管理操作の認証、型付き検索、カウント）は、上の C++ API の各セクションに C++ と C のタブで載せています。このセクションでは C 固有の内容を扱います。

### C プログラムのコンパイル

```bash
cc -std=c11 myapp.c $(pkg-config --cflags --libs mygramclient) -o myapp
```

### 高度な検索（C API）

新しいコードでは `MygramSearchOptions_C` と `mygramclient_search_with_options` を使ってください。構造体はゼロ初期化し、`struct_size` を設定します。例は[型付き検索オプション](#%E5%9E%8B%E4%BB%98%E3%81%8D%E6%A4%9C%E7%B4%A2%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)にあります。旧 `mygramclient_search_advanced()` 関数の `sort_desc` 引数は別の規則で、`0` が昇順、`0` 以外が降順です。

#### MygramSearchOptions_C

`offset` までのフィールドは必須です。`struct_size` を超えるフィールドは無視され、下表のデフォルトになります。

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `struct_size` | `uint32_t` | 必須 | `sizeof(MygramSearchOptions_C)`、または呼び出し側がビルドされたときのサイズ |
| `limit` | `uint32_t` | `0` | 最大件数。`0` ならサーバーのデフォルト |
| `offset` | `uint32_t` | `0` | スキップする件数 |
| `and_terms`、`and_count` | `const char* const*`、`size_t` | `NULL`、`0` | 追加の必須語とその個数 |
| `not_terms`、`not_count` | `const char* const*`、`size_t` | `NULL`、`0` | 除外語とその個数 |
| `filters`、`filter_count` | `const MygramFilter_C*`、`size_t` | `NULL`、`0` | フィルタ配列とその長さ |
| `sort_column` | `const char*` | `NULL` | ソートに使うカラム |
| `sort_desc` | `int` | `0` | `0` 以上なら降順、負数なら昇順 |
| `fuzzy_distance` | `uint32_t` | `0` | `0` ならあいまい検索は無効。有効にするときは `1` または `2` |
| `highlight` | `int` | `0` | 0 以外でハイライトを有効にする |
| `highlight_open_tag`、`highlight_close_tag` | `const char*` | `NULL` | 各マッチの前後に付けるタグ |
| `highlight_snippet_length` | `uint32_t` | `0` | スニペットの長さ。`0` ならサーバーのデフォルト |
| `highlight_max_fragments` | `uint32_t` | `0` | 最大フラグメント数。`0` ならサーバーのデフォルト |
| `query_mode` | `MygramQueryMode_C` | `MYGRAM_QUERY_LITERAL` | クエリの送り方 |

#### MygramCountOptions_C

同じ型付き句を使うカウントには `mygramclient_count_with_options` を使います。`query_mode` までのフィールドは必須です。match-all モードではクエリに `NULL` または空文字列を渡します。

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `struct_size` | `uint32_t` | 必須 | `sizeof(MygramCountOptions_C)`、または呼び出し側がビルドされたときのサイズ |
| `query_mode` | `MygramQueryMode_C` | `MYGRAM_QUERY_LITERAL` | クエリの送り方 |
| `and_terms`、`and_count` | `const char* const*`、`size_t` | `NULL`、`0` | 追加の必須語とその個数 |
| `not_terms`、`not_count` | `const char* const*`、`size_t` | `NULL`、`0` | 除外語とその個数 |
| `filters`、`filter_count` | `const MygramFilter_C*`、`size_t` | `NULL`、`0` | フィルタ配列とその長さ |

#### MygramFilter_C

| フィールド | 型 | 意味 |
|-----------|----|------|
| `key` | `const char*` | カラム名 |
| `op` | `MygramFilterOp_C` | 比較演算子 |
| `value` | `const char*` | 比較する値。null 系の演算子では `NULL` または `""` にする |

#### 列挙値

| C++ | C |
|-----|---|
| `FilterOp::kEqual` | `MYGRAM_FILTER_EQ` |
| `FilterOp::kNotEqual` | `MYGRAM_FILTER_NE` |
| `FilterOp::kGreaterThan` | `MYGRAM_FILTER_GT` |
| `FilterOp::kGreaterThanOrEqual` | `MYGRAM_FILTER_GTE` |
| `FilterOp::kLessThan` | `MYGRAM_FILTER_LT` |
| `FilterOp::kLessThanOrEqual` | `MYGRAM_FILTER_LTE` |
| `FilterOp::kIsNull` | `MYGRAM_FILTER_IS_NULL` |
| `FilterOp::kIsNotNull` | `MYGRAM_FILTER_IS_NOT_NULL` |
| `QueryMode::kLiteral` | `MYGRAM_QUERY_LITERAL` |
| `QueryMode::kBoolean` | `MYGRAM_QUERY_BOOLEAN` |
| `QueryMode::kMatchAll` | `MYGRAM_QUERY_MATCH_ALL` |

各クエリモードの制限は C++ と同じで、違反すると 7009 で失敗します。

#### MygramClientConfigV2_C

新しい C プログラムでは `MygramClientConfigV2_C` を使います。デフォルトは、値が 0（ポインターなら `NULL`）のフィールドと、`struct_size` を超えるフィールドに適用されます。

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `struct_size` | `uint32_t` | 必須 | `sizeof(MygramClientConfigV2_C)`、または呼び出し側がビルドされたときのサイズ |
| `version` | `uint32_t` | 必須 | `MYGRAMCLIENT_CONFIG_V2_VERSION` |
| `host` | `const char*` | `"127.0.0.1"` | TCP ホスト |
| `port` | `uint16_t` | `11016` | TCP ポート |
| `timeout_ms` | `uint32_t` | `5000` | 通常操作の期限 |
| `recv_buffer_size` | `uint32_t` | `65536` | 受信バッファサイズ |
| `unix_socket_path` | `const char*` | `NULL` | `NULL` でないと Unix ソケットで接続する。TCP の host/port より優先される |
| `dump_save_timeout_ms` | `uint32_t` | `300000` | 非同期 `DUMP SAVE` の期限 |
| `max_response_bytes` | `uint64_t` | 64 MiB | レスポンスフレーム 1 つの上限 |
| `connect_timeout_ms` | `uint32_t` | `0` | 接続の期限。`0` なら `timeout_ms` を使う |
| `dump_load_timeout_ms` | `uint32_t` | `300000` | `DUMP LOAD` の期限 |
| `dump_verify_timeout_ms` | `uint32_t` | `300000` | `DUMP VERIFY` の期限 |
| `optimize_timeout_ms` | `uint32_t` | `300000` | `OPTIMIZE` の期限 |

従来の `MygramClientConfig_C`（`mygramclient_create()` で使います）が持つのは `host`、`port`、`timeout_ms`、`recv_buffer_size` だけで、デフォルトも同じです。

`MygramClientConfigV2_C`、`MygramSearchOptions_C`、`MygramCountOptions_C` は、同じ共有ライブラリ ABI メジャーの範囲で末尾にフィールドを追加できる、サイズ認識の構造体です。呼び出し側が把握しているサイズを `struct_size` に設定してください。ライブラリは後ろのフィールドを無視し、デフォルト値を使います。

FACET のページには `mygramclient_facet_paged(client, table, column, query, limit, offset, &result)` を使います。`result->total_count` はページネーション前の異なる値の総数です。結果は `mygramclient_free_facet_result` で解放してください。

### C の解析済み検索式のフィールド

`MygramParsedExpression_C` に optional 系のフィールドはありません。OR やグループ化を含む式には変換 API を使ってください。

| フィールド | 型 | 意味 |
|-----------|----|------|
| `main_term` | `char*` | メインの検索語（最初の必須語） |
| `and_terms` | `char**` | 追加の必須語 |
| `and_count` | `size_t` | AND 語の個数 |
| `not_terms` | `char**` | 除外語 |
| `not_count` | `size_t` | NOT 語の個数 |

### C の検索式診断

C のパーサーと変換関数には、利用者へエラーを表示したい場合の `_ex` 版があります。出力ポインターは最初に `NULL` へ初期化されます。失敗時は可能な場合に `diagnostic` へ確保済みのメッセージが入ります。返された文字列はすべて `mygramclient_free_string` で解放してください。

```c
MygramParsedExpression_C* parsed = NULL;
char* diagnostic = NULL;
if (mygramclient_parse_search_expression_ex("+", &parsed, &diagnostic) != 0) {
    fprintf(stderr, "%s\n", diagnostic ? diagnostic : "invalid expression");
}
mygramclient_free_parsed_expression(parsed);
mygramclient_free_string(diagnostic);

char* raw_query = NULL;
diagnostic = NULL;
if (mygramclient_convert_search_expression_ex("go OR rust", &raw_query,
                                               &diagnostic) == 0) {
    /* raw_queryはmygramclient_search_raw()へ渡せます。 */
}
mygramclient_free_string(raw_query);
mygramclient_free_string(diagnostic);
```

## Node.js バインディングの例

node-gyp から C API を使う例です。

```javascript
// binding.gyp
{
  "targets": [{
    "target_name": "mygramdb",
    "sources": [ "src/mygramdb_node.cpp" ],
    "include_dirs": [
      "/usr/local/include",
      "<!(node -p \"require('node-addon-api').include_dir\")"
    ],
    "libraries": [
      "-L/usr/local/lib",
      "-lmygramclient"
    ],
    "cflags!": [ "-fno-exceptions" ],
    "cflags_cc!": [ "-fno-exceptions" ],
    "defines": [ "NAPI_DISABLE_CPP_EXCEPTIONS" ]
  }]
}
```

```cpp
// src/mygramdb_node.cpp（簡略化した例）
#include <napi.h>
#include <mygramdb/mygramclient_c.h>

Napi::Value Search(const Napi::CallbackInfo& info) {
    Napi::Env env = info.Env();

    // パラメータ取得
    std::string table = info[0].As<Napi::String>();
    std::string query = info[1].As<Napi::String>();
    uint32_t limit = info[2].As<Napi::Number>().Uint32Value();

    // クライアント作成と接続
    MygramClientConfig_C config{};
    config.host = "localhost";
    config.port = 11016;
    config.timeout_ms = 5000;
    config.recv_buffer_size = 65536;

    MygramClient_C* client = mygramclient_create(&config);
    if (mygramclient_connect(client) != 0) {
        Napi::Error::New(env, mygramclient_get_last_error(client)).ThrowAsJavaScriptException();
        mygramclient_destroy(client);
        return env.Null();
    }

    // 検索
    MygramSearchResult_C* result = NULL;
    if (mygramclient_search(client, table.c_str(), query.c_str(), limit, 0, &result) != 0) {
        Napi::Error::New(env, mygramclient_get_last_error(client)).ThrowAsJavaScriptException();
        mygramclient_destroy(client);
        return env.Null();
    }

    // JavaScript配列に変換
    Napi::Array jsResults = Napi::Array::New(env, result->count);
    for (size_t i = 0; i < result->count; i++) {
        jsResults[i] = Napi::String::New(env, result->primary_keys[i]);
    }

    // クリーンアップ
    mygramclient_free_search_result(result);
    mygramclient_disconnect(client);
    mygramclient_destroy(client);

    return jsResults;
}

Napi::Object Init(Napi::Env env, Napi::Object exports) {
    exports.Set("search", Napi::Function::New(env, Search));
    return exports;
}

NODE_API_MODULE(mygramdb, Init)
```

## API リファレンス

### C++ API クラス

#### ClientConfig

| フィールド | 型 | デフォルト | 意味 |
|-----------|----|-----------|------|
| `host` | `std::string` | `"127.0.0.1"` | サーバーホスト名 |
| `port` | `uint16_t` | `11016` | サーバーポート |
| `timeout_ms` | `uint32_t` | `5000` | 通常操作のタイムアウト |
| `connect_timeout_ms` | `uint32_t` | `0` | 接続タイムアウト。`0` なら `timeout_ms` を使用 |
| `dump_save_timeout_ms` | `uint32_t` | `300000` | 非同期 `DUMP SAVE` の最大待ち時間。`0` なら `timeout_ms` を使用 |
| `dump_load_timeout_ms` | `uint32_t` | `300000` | `DUMP LOAD` のタイムアウト。`0` なら `timeout_ms` を使用 |
| `dump_verify_timeout_ms` | `uint32_t` | `300000` | `DUMP VERIFY` のタイムアウト。`0` なら `timeout_ms` を使用 |
| `optimize_timeout_ms` | `uint32_t` | `300000` | `OPTIMIZE` のタイムアウト。`0` なら `timeout_ms` を使用 |
| `recv_buffer_size` | `uint32_t` | `65536` | 受信バッファサイズ。`0` ならデフォルト、16 MiB を超える値は 16 MiB に切り詰め |
| `max_response_bytes` | `uint64_t` | `67108864`（64 MiB） | 最大レスポンスフレーム。`0` なら 64 MiB を使用 |
| `unix_socket_path` | `std::string` | 空 | Unix ソケットのパス。設定時は TCP より優先 |

#### SearchResponse

- `results` - 現在の `LIMIT`/`OFFSET` ページに含まれる SearchResult のベクター
- `total_count` - ページング前のマッチしたドキュメント総数。サーバーはページと同じ 1回のインデックス読み取りから求めます
- `debug` - オプションのデバッグ情報

#### Error

- `code()` - 型付きの `mygram::utils::ErrorCode`。クライアントエラーは 7000番台（[エラーコード一覧](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md)を参照）
- `message()` と `context()` - エラーテキストと任意のコンテキスト
- `to_string()` - 数値コードを含む整形済みエラーテキスト

サーバーが `ERROR <code> ...` を返した場合、数値コードを解析できれば型付きエラーに保持します。数値トークンがない応答は `kClientServerError` として扱います。

### C API 関数

関数一覧と引数の詳細は `mygramclient_c.h` を参照してください。

主な関数は次のとおりです。

- `mygramclient_create_v2()` - size/version 付き設定でクライアントを作成
- `mygramclient_connect()` - サーバーに接続
- `mygramclient_search()` - シンプル検索
- `mygramclient_search_advanced()` - フィルタ付き高度な検索
- `mygramclient_search_with_options()` - 型付きフィルタ、あいまい検索、ハイライト、ソート、ページネーション検索
- `mygramclient_count()` - マッチ数カウント
- `mygramclient_count_with_options()` - 型付きフィルタとクエリモードを指定したカウント
- `mygramclient_get()` - キーでドキュメント取得
- `mygramclient_free_*()` - 結果構造体の解放

## スレッド安全性

`MygramClient` の接続操作とコマンドは同じ mutex で直列化されます。`Disconnect()` は実行中のコマンドが終わるまで待ち、コマンドをキャンセルしません。メンバー関数の実行中にオブジェクトを破棄またはムーブしてはいけません。C API も接続操作とコマンドを直列化しますが、`mygramclient_destroy()` を同じハンドルへの別の呼び出しと並行させてはいけません。

## エラー処理

### C++ API

関数は `mygram::utils::Expected<T, Error>` を返します。値を使う前に成功を確認してください。

```cpp
auto result = client.Search(...);
if (!result) {
    const auto& error = result.error();
    std::cerr << error.to_string() << "\n";
    if (error.code() == mygram::utils::ErrorCode::kClientTimeout) {
        // アプリケーションの再接続またはリトライ方針を適用します。
    }
} else {
    const auto& resp = *result;
    // respを使用
}
```

### C API

関数は成功時に `0`、エラー時に `-1` を返します。メッセージは `mygramclient_get_last_error()`、数値の MygramDB エラーコードは `mygramclient_get_last_error_code()` で取得します。成功した操作は最後のエラー状態をクリアします。

### 引数の検証

クライアントは送信前に引数を検証し、失敗した場合は `kClientInvalidArgument`（7009）を返します。C API では同じコードを `mygramclient_get_last_error_code()` で取得できます。リテラルモードと Boolean モードでは、`Search`、`Count`、`SearchWithHighlights` が空のクエリと Unicode 空白だけのクエリを拒否します。検索テキストのないリクエストには match-all モードを使ってください。match-all とハイライトの併用のような無効なオプションの組み合わせも、同じく拒否されます。7000番台のコードは[エラーコード一覧](https://github.com/libraz/mygram-db/blob/main/spec/error-codes.md)にまとまっています。

## ライセンス

MIT ライセンス（[LICENSE](https://github.com/libraz/mygram-db/blob/main/LICENSE) ファイル参照）

## 関連項目

- [プロトコルリファレンス](/ja/docs/protocol) - TCP のクエリコマンド
- [管理コマンド](/ja/docs/admin-commands) - TCP の管理コマンド
- [クエリ構文ガイド](/ja/docs/query-syntax) - 検索クエリ文法
- [HTTP API ガイド](/ja/docs/http-api) - RESTful JSON API
