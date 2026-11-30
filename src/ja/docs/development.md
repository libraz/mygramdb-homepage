---
title: MygramDB 開発環境セットアップ - ビルド、リント、ツール
description: MygramDB の開発環境セットアップ。CMake、LLVM 18、MySQL クライアント、ICU のインストール、VS Code リンティング設定、Google C++スタイル規約、ビルド・フォーマット・テストの流れ。
head:
  - - meta
    - name: keywords
      content: MygramDB 開発, C++ ビルド セットアップ, clang-format 18, clang-tidy, Google C++ スタイル, VS Code clangd, CMake ビルド
---

# 開発環境セットアップ

MygramDB の C++ コードをビルド、整形、静的解析、テストするためのツールを準備します。

::: info このページの対象
MygramDB 本体をビルドしたり、C++ コードを変更したりする開発者向けのページです。MygramDB を使うだけなら、まず[インストール](/ja/docs/installation)と[設定](/ja/docs/configuration)を読んでください。
:::

## 前提条件

開発を始める前に、必要なツールをインストールします。お使いの環境のタブを選んでください。Docker タブは、イメージにツールチェーンが含まれているため、ホストへのインストールが不要です。

::: code-group

```bash [macOS]
# Homebrew をインストール（まだインストールしていない場合）
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# 開発ツールをインストール
brew install cmake
brew install llvm@18  # バージョン 18 が必要（一貫したフォーマットのため）
brew install mysql-client@8.4
brew install icu4c
brew install readline
brew install pkg-config

# LLVM 18 をデフォルトで使用するためのシンボリックリンクを作成
# 重要: CI と一貫したコードフォーマットを保証するため
ln -sf "$(brew --prefix llvm@18)/bin/clang-format" "$(brew --prefix)/bin/clang-format"
ln -sf "$(brew --prefix llvm@18)/bin/clang-tidy" "$(brew --prefix)/bin/clang-tidy"
ln -sf "$(brew --prefix llvm@18)/bin/clangd" "$(brew --prefix)/bin/clangd"
```

```bash [Ubuntu 26.04]
# パッケージリストを更新
sudo apt-get update

# 基本的な開発ツールをインストール
sudo apt-get install -y \
  cmake \
  build-essential \
  libmysqlclient-dev \
  libicu-dev \
  libreadline-dev \
  pkg-config

# clang-format と clang-tidy のバージョン 18 をインストール（一貫したフォーマットのため必須）
# 重要: CI 環境と一致させるためバージョン 18 が必要
sudo apt-get install -y clang-format-18 clang-tidy-18

# LLVM 18 のツールを PATH の先頭に置く（この行はシェルのプロファイルに追加）
export PATH=/usr/lib/llvm-18/bin:$PATH
```

```bash [Docker]
# Linux 開発用イメージ（Ubuntu 26.04）をビルドし、その中でシェルを開く
make docker-dev-shell
```

:::

Docker タブは Linux でのビルドと確認だけを対象にします。使いどころは、このページ末尾の「Linux CI テスト」の節を参照してください。

Ubuntu 26.04 は LLVM 18（18.1.8）を標準のアーカイブで提供しており、CI もこれをインストールします。`apt.llvm.org` には 26.04 向けの LLVM 18 がありません。Ubuntu 22.04 と 24.04 では、代わりに `apt.llvm.org` の `llvm.sh` でインストールできます。

```bash
wget https://apt.llvm.org/llvm.sh
chmod +x llvm.sh
sudo ./llvm.sh 18
```

`clangd` は任意で、後述のエディタ設定でのみ使います。ご利用のリリースに `clangd-18` パッケージがあればインストールしてください。

## インストールの確認

```bash
# ツールがインストールされているか確認
cmake --version        # 3.18+ であることを確認
clang-format --version # 18.x.x であることを確認
clang-tidy --version   # 18.x.x であることを確認
clangd --version       # 18.x.x であることを確認（オプション、LSP 用）
```

::: info 用語補足
**clang-format** は C++コードの見た目を自動整形するツール、**clang-tidy** は危険な書き方やスタイル違反を検出する静的解析ツールです。バージョンが違うと整形結果も変わるため、このプロジェクトでは CI と同じバージョン 18 に揃えています。
:::

## プロジェクトのビルド

| コマンド | 内容 | 実行するタイミング |
|---------|------|------------------|
| `make`（`make build`） | `build/` で CMake を構成してコンパイルし、`build/compile_commands.json` を生成する | 初回のビルドと、変更のたび |
| `make setup` | `core.hooksPath` を `.githooks` に設定する。コミット時にステージ済み C++ ファイルのフォーマットを確認する | クローンごとに 1 回 |
| `make rebuild` | `build/` を削除してからビルドする | ツールチェーンを切り替えたときや、CMake のキャッシュが古いとき |
| `make clean` | `build/` を削除する | ディスクを空けたいときや、やり直すとき |
| `make run` | ビルド後、`build/bin/mygramdb` を引数なしで実行する | 手元での簡単な動作確認 |
| `make install` | ビルドして `PREFIX`（デフォルトは `/usr/local`）にインストールする | ローカルビルドを導入するとき |
| `make uninstall` | `make install` が `PREFIX` 配下に置いたファイルを削除する | ローカルのインストールを取り消すとき |

clangd と clang-tidy が正しく動作するには、`build/compile_commands.json` が必要です。

### ビルドオプション

`make` は `CMAKE_OPTIONS` を CMake に渡します。例: `make CMAKE_OPTIONS="-DUSE_ICU=OFF"`。`cmake` を直接使う場合は、同じ `-D` フラグをそのまま指定します。

| オプション | デフォルト | 効果 |
|-----------|-----------|------|
| `CMAKE_BUILD_TYPE` | 空 | `Debug` は `-g -O0 -fno-omit-frame-pointer`、`Release` は `-O3 -DNDEBUG` でコンパイルする |
| `BUILD_TESTS` | `ON` | テストスイートをビルドし、CTest に登録する |
| `USE_ICU` | `ON` | Unicode 正規化に ICU を使う。ICU がないと構成に失敗する。`OFF` にすると ASCII のみの開発用ビルドになる |
| `USE_MYSQL` | `ON` | MySQL クライアントライブラリを使ってビルドする。見つからないと構成に失敗する。`OFF` にすると MySQL 対応なしでビルドする |
| `ENABLE_COVERAGE` | `OFF` | `--coverage -O0 -g` を追加する。`lcov` と `genhtml` があれば `coverage`、`coverage-full`、`coverage-clean` ターゲットも追加される |
| `ENABLE_ASAN` | `OFF` | AddressSanitizer を有効にする |
| `ENABLE_TSAN` | `OFF` | ThreadSanitizer を有効にする |
| `ENABLE_UBSAN` | `OFF` | UndefinedBehaviorSanitizer を有効にする。未定義動作を検出すると実行が中断される |
| `BUILD_FUZZERS` | `OFF` | ファジング用の `binary_input_fuzz` をビルドする。CTest のターゲットではない。ビルド全体が計装される |
| `FUZZER_ENGINE` | `standalone` | `BUILD_FUZZERS=ON` のとき、`standalone` は決まった回数のランダム入力を実行し、`libfuzzer` はカバレッジ誘導型のバイナリを作る |
| `MYGRAMDB_PORTABLE_BUILD` | 未設定 | `-march=native` の代わりに、基準となる CPU 向け（`-march=x86-64` または `-march=armv8-a`）にコンパイルする。CI と RPM ビルドが設定する |

### Make 変数

| 変数 | デフォルト | 効果 |
|------|-----------|------|
| `PREFIX` | `/usr/local` | インストール先のプレフィックス |
| `CMAKE_OPTIONS` | 空 | CMake の構成ステップに渡す追加フラグ |
| `CLANG_FORMAT` | `clang-format` | フォーマッタの実行ファイル。例: `make CLANG_FORMAT=clang-format-18 format` |
| `TEST_JOBS` | `4` | `test` 系ターゲットの CTest 並列数 |
| `TEST_VERBOSE` | `0` | `1` で CTest に `--verbose` を付ける |
| `TEST_DEBUG` | `0` | `1` で CTest に `--debug` を付ける |
| `MYBINLOG_SOURCE_DIR` | 空 | 固定された取得先の代わりに、ローカルの libmybinlog チェックアウトを使ってビルドする。オフライン時に使う |

## VS Code セットアップ

### 必須の拡張機能

VS Code を開き、次の推奨拡張機能をインストールします。

1. **C/C++**（`ms-vscode.cpptools`）- IntelliSense とデバッグ
2. **CMake Tools**（`ms-vscode.cmake-tools`）- CMake 統合
3. **Error Lens**（`usernamehw.errorlens`）- インラインエラー表示（ESLint のような）

### 任意の拡張機能（より快適に開発するため）

4. **clangd**（`llvm-vs-code-extensions.vscode-clangd`）- リアルタイムリンティング用の高速 LSP

## リンティングを有効化

プロジェクトをビルドしたあと、VS Code でリンティングを有効にします。

### オプション A: C/C++ 拡張機能を使う（シンプル）

`.vscode/settings.json` を次のように編集します。

```json
{
  "C_Cpp.codeAnalysis.clangTidy.enabled": true,
  "C_Cpp.codeAnalysis.clangTidy.useBuildPath": true,
  "C_Cpp.codeAnalysis.clangTidy.path": "/absolute/path/to/llvm18/bin/clang-tidy",
  "C_Cpp.clang_format_path": "/absolute/path/to/llvm18/bin/clang-format"
}
```

macOS では `brew --prefix llvm@18` の出力に `/bin/clang-tidy` または `/bin/clang-format` を付けた絶対パスへ置き換えてください。Linux では `/usr/bin/clang-tidy-18` と `/usr/bin/clang-format-18` を使います。リポジトリの `/opt/homebrew/opt/llvm/bin` は LLVM 18 を指すとは限りません。

VS Code ウィンドウをリロード（Cmd/Ctrl + Shift + P → "Developer: Reload Window"）

### オプション B: clangd を使う（高速）

1. clangd 拡張機能がインストールされていることを確認します。
2. clangd セクションを有効にし、`clangd.path` を LLVM 18 の絶対パスにします。macOS では `brew --prefix llvm@18` の出力に `/bin/clangd` を付け、Linux では `/usr/bin/clangd-18` を指定します。
3. C/C++ 拡張機能の設定セクション（OPTION 2）をコメントアウトします。
4. VS Code ウィンドウをリロードします。

## 有効化される機能

セットアップすると、次の機能が使えます。

- **リアルタイムリンティング** - タイプしながら clang-tidy がチェック
- **自動フォーマット** - 保存時にコードをフォーマット（Google C++ スタイル）
- **インラインエラー** - Error Lens でインラインにエラー表示
- **コード補完** - C++17 用の IntelliSense
- **クイックフィックス** - 保存時に利用可能な問題を自動修正

## コーディング規約

このプロジェクトは **Google C++ スタイルガイド** に従い、次の設定を使います。

### コードフォーマット

- ベーススタイル: Google
- カラム制限: 120 文字
- インデント: 2 スペース（タブなし）
- ポインタ配置: 左（`int* ptr`、`int *ptr` ではない）
- ブレース: アタッチスタイル（`if (x) {`）

フォーマットと静的解析のツールは、次のように実行します。

| コマンド | 内容 | 実行するタイミング |
|---------|------|------------------|
| `make format` | `src/` と `tests/` の C++ ファイルを clang-format で整形し、続けて E2E の Python コードを `ruff` で整形する（rye 経由または `PATH` 上の `ruff` が必要） | コミットの前 |
| `make format-check` | clang-format をドライランで実行し、差分があれば失敗する。ファイルは変更しない | CI と同じ形式の確認 |
| `make lint` | `make format` とビルドを実行したあと、ツリー全体に clang-tidy を実行する（時間がかかる） | プルリクエストを出す前 |
| `make lint-diff` | 同上。ただし clang-tidy の対象は変更したファイルだけ | 作業中の簡易確認 |
| `make lint-diff-main` | 同上。ただし対象は `main` と差分のあるファイル | ブランチを push する前 |

### 命名規則

| 要素 | 規則 | 例 |
|------|------|-----|
| クラス | CamelCase | `DocumentStore`, `Index` |
| 関数 | CamelCase | `AddDocument()`, `GetPrimaryKey()` |
| 変数 | lower_case | `doc_id`, `primary_key` |
| 定数 | kCamelCase | `kMaxConnections`, `kDefaultPort` |
| メンバー変数 | lower_case_ | `next_doc_id_`, `term_postings_` |
| 名前空間 | lower_case | `mygramdb::index` |

### ドキュメントコメント

すべての公開 API に Doxygen スタイルのコメントを付けます。

```cpp
/**
 * @brief 関数が行うことの簡単な説明
 *
 * @param param_name パラメータの説明
 * @return 戻り値の説明
 */
ReturnType FunctionName(Type param_name);
```

### clang-tidy 警告の抑制

必要な場合は、NOLINT コメントで警告を抑制します。

```cpp
// 良い例: 問題のある行の前に NOLINTNEXTLINE を使用
// NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg)
snprintf(buf, sizeof(buf), "%d", value);

// 良い例: インライン NOLINT（120文字以内に収める）
char buf[32];  // NOLINT(cppcoreguidelines-avoid-c-arrays)

// 悪い例: 複数行の NOLINT（clang-tidy が認識しない）
snprintf(buf, sizeof(buf), "%d",
         value);  // NOLINT(cppcoreguidelines-pro-type-vararg)

// 良い例: ファイルレベルの抑制（広範囲に影響する問題）
// NOLINTBEGIN(cppcoreguidelines-pro-bounds-pointer-arithmetic)
// ... ポインタ演算が必要なコード ...
// NOLINTEND(cppcoreguidelines-pro-bounds-pointer-arithmetic)
```

**重要:** NOLINT コメントは 1行で記述する必要があります。複数行のコメントは認識されません。

## テストの実行

テストのターゲットはいずれも、先にビルドを実行します。CTest のラベルでスイートを分けており、`make test` は `SLOW` と `LOAD` を除外します。

| コマンド | 内容 | 実行するタイミング |
|---------|------|------------------|
| `make test` | `SLOW` と `LOAD` を除く単体・結合テスト | 変更後の標準的な確認 |
| `make test-fast` | `make test` と同じ対象。`TEST_VERBOSE` と `TEST_DEBUG` の切り替えは使えない | 素早いフィードバック |
| `make test-slow` | `SLOW` テストだけ（並行性とスレッド安全性。数分） | ロックやスレッド関連のコードを変更した後 |
| `make test-load` | `LOAD` テストだけ（負荷、ストレス、ベンチマーク。5〜10 分程度） | リリース前や、性能に関わる変更の後 |
| `make test-all` | すべての CTest ラベル | push の前 |
| `make test-full` | `TEST_JOBS` を CPU 数にした `make test-all` | マシンに余裕があるとき |
| `make test-sequential` | `TEST_JOBS=1` の `make test` | 実行順に依存する失敗の調査 |
| `make test-verbose` | `TEST_VERBOSE=1` の `make test` | テストの出力を詳しく読みたいとき |
| `make test-mysql` | Docker で E2E 用の MySQL コンテナを起動し、MySQL を使う結合テストを決まった範囲で実行して、コンテナを削除する | レプリケーション、初期ロード、ダンプのコードを変更した後 |
| `make test-large-dump` | ダンプ復元の大規模データ用ステージング予算のテストを実行する（`ENABLE_LARGE_DUMP_TESTS=1`）。Docker は使わない | ダンプ復元を変更した後 |

### E2E スイート

| コマンド | 内容 | 実行するタイミング |
|---------|------|------------------|
| `make e2e-test` | MySQL 8.4 に対する E2E スイート全体（Docker が必要） | レプリケーションやサーバーに関わる変更を push する前 |
| `make e2e-test-smoke` | `smoke` マーカーのテストだけ | 素早いエンドツーエンドの確認 |
| `make e2e-test-load` | `load` マーカーのテストだけ | 実データベースでの負荷時の挙動 |
| `make e2e-matrix` | MySQL 8.4、9.7、最新の Innovation リリースと、MariaDB 10.11、11.4、11.8、12.3 | リリース前や、データベースの種類に依存する変更の後 |
| `make e2e-test-cleanup` | E2E のコンテナとボリュームを削除する | 実行を中断した後 |

テストの選択方法と MariaDB 専用の実行手順は [E2E test README](https://github.com/libraz/mygram-db/tree/develop/e2e) を参照してください。

### ローカルでのサニタイザーとファジング

サニタイザー付きビルドは、明示的に実行するローカル確認です。リポジトリのサニタイザー用ワークフローは、手動で起動したときだけ動きます。ファジング用のプログラムは CI の必須チェックにも CTest にも含まれません。各フラグは[ビルドオプション](#%E3%83%92%E3%82%99%E3%83%AB%E3%83%88%E3%82%99%E3%82%AA%E3%83%95%E3%82%9A%E3%82%B7%E3%83%A7%E3%83%B3)で説明しています。

```bash
# 必要に応じて ENABLE_ASAN を ENABLE_TSAN または ENABLE_UBSAN に置き換える。
cmake -S . -B build-asan -DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON
cmake --build build-asan -j
ctest --test-dir build-asan -L CONCURRENCY -LE LOAD --output-on-failure

# パーサーとダンプヘッダーをランダム入力で検証します。反復回数を引数で指定します。
cmake -S . -B build-fuzz -DCMAKE_BUILD_TYPE=Debug -DBUILD_FUZZERS=ON -DFUZZER_ENGINE=standalone
cmake --build build-fuzz --target binary_input_fuzz -j
./build-fuzz/bin/binary_input_fuzz 100000

# カバレッジ誘導型 libFuzzer。libFuzzer を含む Clang ツールチェーンを使用します。
cmake -S . -B build-libfuzzer -DCMAKE_BUILD_TYPE=Debug -DBUILD_FUZZERS=ON -DFUZZER_ENGINE=libfuzzer
cmake --build build-libfuzzer --target binary_input_fuzz -j
./build-libfuzzer/bin/binary_input_fuzz -runs=100000
```

### 仕様チェック

| コマンド | 内容 | 実行するタイミング |
|---------|------|------------------|
| `make spec-check` | `spec/` 配下のソース参照がすべて解決できることを確認する | `spec/` が参照するコードを移動または改名した後 |
| `make surface-snapshot` | ビルドしたうえで、`mygramdb --print-surface` から `spec/surface.snapshot.txt` を再生成する | コマンドやオプションなど、外部に見える仕様を変更した後 |

`spec/surface.snapshot.txt` の差分は、コミット前に確認してください。

## トラブルシューティング

### "clangd: Unable to find compile_commands.json"

**解決策:** 先に `make` を実行してプロジェクトをビルドします。

### "clang-tidy: error while loading shared libraries"

**解決策:** clang-tidy バージョン 18 をインストールします。

::: code-group

```bash [macOS]
brew install llvm@18
ln -sf "$(brew --prefix llvm@18)/bin/clang-tidy" "$(brew --prefix)/bin/clang-tidy"
```

```bash [Ubuntu 26.04]
# 22.04/24.04 では先に llvm.sh で LLVM 18 をインストール（前提条件を参照）
sudo apt-get install -y clang-tidy-18
export PATH=/usr/lib/llvm-18/bin:$PATH
```

:::

### "Many errors in VS Code after opening project"

**解決策:**
1. プロジェクトがビルドされていることを確認: `make`
2. `build/compile_commands.json` が存在することを確認
3. VS Code ウィンドウをリロード: Cmd/Ctrl + Shift + P → "Developer: Reload Window"

### "clang-format not working"

**解決策:** clang-format バージョン 18 をインストールします。

::: code-group

```bash [macOS]
brew install llvm@18
ln -sf "$(brew --prefix llvm@18)/bin/clang-format" "$(brew --prefix)/bin/clang-format"
```

```bash [Ubuntu 26.04]
# 22.04/24.04 では先に llvm.sh で LLVM 18 をインストール（前提条件を参照）
sudo apt-get install -y clang-format-18
export PATH=/usr/lib/llvm-18/bin:$PATH
```

:::

バージョンを確認します。

```bash
clang-format --version  # 18.x.x であることを確認
```

## クイックスタートチェックリスト

- [ ] cmake をインストール
- [ ] LLVM 18（clang-format-18、clang-tidy-18、必要なら clangd-18）をインストール
- [ ] clang-format --version で 18.x.x が表示されることを確認
- [ ] MySQL クライアントライブラリをインストール
- [ ] ICU ライブラリをインストール
- [ ] `make` を実行してプロジェクトをビルド
- [ ] `build/compile_commands.json` が存在することを確認
- [ ] VS Code 拡張機能をインストール（C/C++、CMake Tools、Error Lens）
- [ ] `.vscode/settings.json` で clang-tidy を有効化
- [ ] VS Code ウィンドウをリロード

## 次のステップ

セットアップが完了したら、次の手順で動作を確認します。

1. 任意の `.cpp` または `.h` ファイルを開く
2. 小さな変更を加える（例: スペースを追加）
3. ファイルを保存 → 自動フォーマットが動作するはず
4. スタイルガイドに違反するコードを追加してみる → 警告が表示されるはず

## 開発の優先順位

機能を実装したり変更したりするときは、次の順で優先します。

1. **パフォーマンス**: 速度と低レイテンシを最適化
2. **メモリ効率**: メモリ使用量を抑える
3. **保守性**: クリーンでテスト可能なコードを書く

## Linux CI テスト（macOS 開発者向け）

macOS から push する前に、別の作業コピーで `make docker-ci-check` を実行します。Ubuntu 26.04 のコンテナで、フォーマット、ビルド、clang-tidy、デフォルトのテストを確認します。作業コピーの分離方法、個別の `docker-*` ターゲット、コンテナでは再現できない点は [Linux テストガイド](/ja/docs/linux-testing)にまとめています。CI の実際の構成は[ワークフロー](https://github.com/libraz/mygram-db/blob/main/.github/workflows/ci.yml)を参照してください。
