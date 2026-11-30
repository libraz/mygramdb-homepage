---
title: MygramDB Development Setup - Build, Lint, and Tooling
description: "Set up a MygramDB development environment: CMake, LLVM 18, MySQL client and ICU, editor linting, Google C++ style, and the build, format, and test loop."
head:
  - - meta
    - name: keywords
      content: MygramDB development, C++ build setup, clang-format 18, clang-tidy, Google C++ Style, VS Code clangd, CMake build
---

# Development Environment Setup

Set up the tools to build, format, analyze, and test MygramDB's C++ code.

::: info Who this page is for
This page is for developers building MygramDB itself or changing its C++ code. If you only want to use MygramDB, start with [Installation](/docs/installation) and [Configuration](/docs/configuration).
:::

## Prerequisites

Before starting development, install the required tools. Pick the tab for your platform; the Docker tab needs no host toolchain because the image carries it.

::: code-group

```bash [macOS]
# Install Homebrew (if not already installed)
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"

# Install development tools
brew install cmake
brew install llvm@18  # Version 18 required for consistent formatting
brew install mysql-client@8.4
brew install icu4c
brew install readline
brew install pkg-config

# Create symlinks to use LLVM 18 by default
# IMPORTANT: This ensures consistent code formatting with CI
ln -sf "$(brew --prefix llvm@18)/bin/clang-format" "$(brew --prefix)/bin/clang-format"
ln -sf "$(brew --prefix llvm@18)/bin/clang-tidy" "$(brew --prefix)/bin/clang-tidy"
ln -sf "$(brew --prefix llvm@18)/bin/clangd" "$(brew --prefix)/bin/clangd"
```

```bash [Ubuntu 26.04]
# Update package list
sudo apt-get update

# Install basic development tools
sudo apt-get install -y \
  cmake \
  build-essential \
  libmysqlclient-dev \
  libicu-dev \
  libreadline-dev \
  pkg-config

# Install clang-format and clang-tidy version 18 (required for consistent formatting)
# IMPORTANT: Version 18 is required to match CI environment
sudo apt-get install -y clang-format-18 clang-tidy-18

# Put the LLVM 18 tools first on PATH (add this line to your shell profile)
export PATH=/usr/lib/llvm-18/bin:$PATH
```

```bash [Docker]
# Build the Linux development image (Ubuntu 26.04) and open a shell in it
make docker-dev-shell
```

:::

The Docker tab covers Linux builds and checks only; see [Linux CI Testing](#linux-ci-testing-macos-developers) for when to use it.

Ubuntu 26.04 carries LLVM 18 (18.1.8) in its own archive, which is what CI installs. `apt.llvm.org` publishes no LLVM 18 build for 26.04. On Ubuntu 22.04 or 24.04, the `llvm.sh` script from `apt.llvm.org` installs it instead:

```bash
wget https://apt.llvm.org/llvm.sh
chmod +x llvm.sh
sudo ./llvm.sh 18
```

`clangd` is optional and only needed for the editor setup below. Install the `clangd-18` package if your release provides it.

## Verify Installation

::: info clang-format vs clang-tidy
**clang-format** rewrites C++ source layout automatically; **clang-tidy** is a static analyzer that flags unsafe constructs and style violations. Formatting output differs between versions, so this project pins both to version 18 — the same version CI uses.
:::

```bash
# Check if tools are installed
cmake --version        # Should show 3.18+
clang-format --version # Should show 18.x.x
clang-tidy --version   # Should show 18.x.x
clangd --version       # Should show 18.x.x (optional, for LSP)
```

## Build Project

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make` (`make build`) | Configures CMake in `build/` and compiles; writes `build/compile_commands.json` | First build, and after every change |
| `make setup` | Points `core.hooksPath` at `.githooks`, which checks the formatting of staged C++ files on commit | Once per clone |
| `make rebuild` | Removes `build/`, then builds | After switching toolchains or when the CMake cache is stale |
| `make clean` | Removes `build/` | To reclaim disk space or start over |
| `make run` | Builds, then runs `build/bin/mygramdb` without arguments | Quick manual check |
| `make install` | Builds and installs under `PREFIX` (default `/usr/local`) | Installing a local build |
| `make uninstall` | Removes the files `make install` placed under `PREFIX` | Undoing a local install |

`build/compile_commands.json` is required for clangd and clang-tidy to work correctly.

### Build options

`make` forwards `CMAKE_OPTIONS` to CMake, for example `make CMAKE_OPTIONS="-DUSE_ICU=OFF"`. With plain `cmake`, pass the same `-D` flags directly.

| Option | Default | Effect |
|--------|---------|--------|
| `CMAKE_BUILD_TYPE` | empty | `Debug` compiles with `-g -O0 -fno-omit-frame-pointer`; `Release` with `-O3 -DNDEBUG` |
| `BUILD_TESTS` | `ON` | Builds the test suite and registers it with CTest |
| `USE_ICU` | `ON` | Uses ICU for Unicode normalization. Configure fails if ICU is missing; `OFF` gives an ASCII-only development build |
| `USE_MYSQL` | `ON` | Builds with the MySQL client library. Configure fails if it is missing; `OFF` builds without MySQL support |
| `ENABLE_COVERAGE` | `OFF` | Adds `--coverage -O0 -g`, and the `coverage`, `coverage-full`, and `coverage-clean` targets when `lcov` and `genhtml` are installed |
| `ENABLE_ASAN` | `OFF` | Enables AddressSanitizer |
| `ENABLE_TSAN` | `OFF` | Enables ThreadSanitizer |
| `ENABLE_UBSAN` | `OFF` | Enables UndefinedBehaviorSanitizer; undefined behavior aborts the run |
| `BUILD_FUZZERS` | `OFF` | Builds the fuzz harness `binary_input_fuzz`, which is not a CTest target. The whole build is instrumented |
| `FUZZER_ENGINE` | `standalone` | With `BUILD_FUZZERS=ON`, `standalone` runs a fixed number of random iterations and `libfuzzer` builds a coverage-guided binary |
| `MYGRAMDB_PORTABLE_BUILD` | unset | Compiles for a baseline CPU (`-march=x86-64` or `-march=armv8-a`) instead of `-march=native`. CI and the RPM build set it |

### Make variables

| Variable | Default | Effect |
|----------|---------|--------|
| `PREFIX` | `/usr/local` | Install prefix |
| `CMAKE_OPTIONS` | empty | Extra flags for the CMake configure step |
| `CLANG_FORMAT` | `clang-format` | Formatter binary, for example `make CLANG_FORMAT=clang-format-18 format` |
| `TEST_JOBS` | `4` | Parallel CTest jobs for the `test` targets |
| `TEST_VERBOSE` | `0` | `1` adds CTest `--verbose` |
| `TEST_DEBUG` | `0` | `1` adds CTest `--debug` |
| `MYBINLOG_SOURCE_DIR` | empty | Builds against a local libmybinlog checkout instead of the pinned fetch, for offline builds |

## VS Code Setup

### Required Extensions

Open VS Code and install the recommended extensions:

1. **C/C++** (`ms-vscode.cpptools`) - IntelliSense and debugging
2. **CMake Tools** (`ms-vscode.cmake-tools`) - CMake integration
3. **Error Lens** (`usernamehw.errorlens`) - Inline error display (like ESLint)

### Optional Extension (for best experience)

4. **clangd** (`llvm-vs-code-extensions.vscode-clangd`) - Fast LSP for real-time linting

## Enable Linting

After building the project, enable linting in VS Code:

### Option A: Using C/C++ Extension (Simpler)

Edit `.vscode/settings.json` as follows:

```json
{
  "C_Cpp.codeAnalysis.clangTidy.enabled": true,
  "C_Cpp.codeAnalysis.clangTidy.useBuildPath": true,
  "C_Cpp.codeAnalysis.clangTidy.path": "/absolute/path/to/llvm18/bin/clang-tidy",
  "C_Cpp.clang_format_path": "/absolute/path/to/llvm18/bin/clang-format"
}
```

Replace the placeholder paths with the output of `brew --prefix llvm@18` plus `/bin/clang-tidy` or `/bin/clang-format` on macOS. On Linux use `/usr/bin/clang-tidy-18` and `/usr/bin/clang-format-18`. The repository's `/opt/homebrew/opt/llvm/bin` paths may select a different LLVM installation.

Reload VS Code window (Cmd/Ctrl + Shift + P → "Developer: Reload Window")

### Option B: Using clangd (Faster, ESLint-like experience)

1. Make sure clangd extension is installed
2. Enable the clangd section in `.vscode/settings.json` and set `clangd.path` to the output of `brew --prefix llvm@18` plus `/bin/clangd`, or `/usr/bin/clangd-18` on Linux.
3. Comment out the C/C++ Extension section (OPTION 2)
4. Reload VS Code window

## Features Enabled

After setup, you'll have:

- **Real-time linting** - clang-tidy checks as you type
- **Auto-formatting** - Code formatted on save (Google C++ Style)
- **Inline errors** - Errors displayed inline with Error Lens
- **Code completion** - IntelliSense for C++17
- **Quick fixes** - Auto-fix available issues on save

## Coding Standards

This project follows the **Google C++ Style Guide** with specific configurations:

### Code Formatting

- Base style: Google
- Column limit: 120 characters
- Indentation: 2 spaces (no tabs)
- Pointer alignment: Left (`int* ptr`, not `int *ptr`)
- Braces: Attach style (`if (x) {`)

Run the formatting and analysis tools:

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make format` | Rewrites `src/` and `tests/` C++ files with clang-format, then runs `ruff` on the E2E Python code (needs `ruff` via rye or on `PATH`) | Before every commit |
| `make format-check` | Runs clang-format in dry-run mode and fails on any difference, without changing files | CI-style check that leaves files untouched |
| `make lint` | Runs `make format` and a build, then clang-tidy over the whole tree (slow) | Before opening a pull request |
| `make lint-diff` | Same, but clang-tidy checks only changed files | Quick check while iterating |
| `make lint-diff-main` | Same, but checks the files that differ from `main` | Before pushing a branch |

### Naming Conventions

| Element | Convention | Example |
|---------|------------|---------|
| Classes | CamelCase | `DocumentStore`, `Index` |
| Functions | CamelCase | `AddDocument()`, `GetPrimaryKey()` |
| Variables | lower_case | `doc_id`, `primary_key` |
| Constants | kCamelCase | `kMaxConnections`, `kDefaultPort` |
| Member variables | lower_case_ | `next_doc_id_`, `term_postings_` |
| Namespaces | lower_case | `mygramdb::index` |

### Documentation Comments

Use Doxygen-style comments for all public APIs:

```cpp
/**
 * @brief Brief description of what the function does
 *
 * @param param_name Description of parameter
 * @return Description of return value
 */
ReturnType FunctionName(Type param_name);
```

### Suppressing clang-tidy Warnings

When necessary, suppress warnings using NOLINT comments:

```cpp
// Good: Use NOLINTNEXTLINE before the problematic line
// NOLINTNEXTLINE(cppcoreguidelines-pro-type-vararg)
snprintf(buf, sizeof(buf), "%d", value);

// Good: Inline NOLINT (keep comments within 120 chars)
char buf[32];  // NOLINT(cppcoreguidelines-avoid-c-arrays)

// Bad: Multi-line NOLINT (not recognized by clang-tidy)
snprintf(buf, sizeof(buf), "%d",
         value);  // NOLINT(cppcoreguidelines-pro-type-vararg)

// Good: File-level suppression for pervasive issues
// NOLINTBEGIN(cppcoreguidelines-pro-bounds-pointer-arithmetic)
// ... code requiring pointer arithmetic ...
// NOLINTEND(cppcoreguidelines-pro-bounds-pointer-arithmetic)
```

**Important:** NOLINT comments must be on a single line. Multi-line comments are not recognized.

## Running Tests

Every test target builds first. CTest labels split the suite: `make test` skips `SLOW` and `LOAD`.

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make test` | Unit and integration tests without `SLOW` and `LOAD` | Default check after a change |
| `make test-fast` | Same selection as `make test`, without the `TEST_VERBOSE` and `TEST_DEBUG` switches | Fast feedback loop |
| `make test-slow` | Only `SLOW` tests (concurrency and thread-safety, a couple of minutes) | After changing locking or threading code |
| `make test-load` | Only `LOAD` tests (load, stress, benchmark; roughly 5 to 10 minutes) | Before a release or a performance change |
| `make test-all` | Every CTest label | Before pushing |
| `make test-full` | `make test-all` with `TEST_JOBS` set to the CPU count | When the machine is otherwise idle |
| `make test-sequential` | `make test` with `TEST_JOBS=1` | Diagnosing order-dependent failures |
| `make test-verbose` | `make test` with `TEST_VERBOSE=1` | Reading full test output |
| `make test-mysql` | Starts the E2E MySQL container with Docker, runs a fixed set of MySQL-backed integration tests, then removes the container | After changing replication, initial load, or dump code |
| `make test-large-dump` | Runs the large dump restore staging-budget test (`ENABLE_LARGE_DUMP_TESTS=1`); does not use Docker | After changing dump restore |

### End-to-end suites

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make e2e-test` | Full E2E suite against MySQL 8.4 (needs Docker) | Before pushing changes that touch replication or the server |
| `make e2e-test-smoke` | Only tests marked `smoke` | Quick end-to-end check |
| `make e2e-test-load` | Only tests marked `load` | Load behavior against a real database |
| `make e2e-matrix` | MySQL 8.4, 9.7, and the current Innovation release; MariaDB 10.11, 11.4, 11.8, and 12.3 | Before a release, or when a change depends on database flavor |
| `make e2e-test-cleanup` | Removes the E2E containers and volumes | After an interrupted run |

See the [E2E test README](https://github.com/libraz/mygram-db/tree/develop/e2e)
for marker selection and the focused MariaDB replication runner.

### Local sanitizers and fuzzing

Sanitizer builds are explicit local checks; the repository's sanitizer workflow runs
only when triggered manually. The fuzz harness is neither a CI gate nor a CTest target. The flags are described in [Build options](#build-options).

```bash
# Replace ENABLE_ASAN with ENABLE_TSAN or ENABLE_UBSAN as needed.
cmake -S . -B build-asan -DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON
cmake --build build-asan -j
ctest --test-dir build-asan -L CONCURRENCY -LE LOAD --output-on-failure

# Standalone randomized parser and dump-header harness. This driver works with
# any supported compiler and uses the iteration count as its input.
cmake -S . -B build-fuzz -DCMAKE_BUILD_TYPE=Debug -DBUILD_FUZZERS=ON -DFUZZER_ENGINE=standalone
cmake --build build-fuzz --target binary_input_fuzz -j
./build-fuzz/bin/binary_input_fuzz 100000

# Coverage-guided libFuzzer build. Use a Clang toolchain that provides libFuzzer.
cmake -S . -B build-libfuzzer -DCMAKE_BUILD_TYPE=Debug -DBUILD_FUZZERS=ON -DFUZZER_ENGINE=libfuzzer
cmake --build build-libfuzzer --target binary_input_fuzz -j
./build-libfuzzer/bin/binary_input_fuzz -runs=100000
```

### Specification checks

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make spec-check` | Verifies that every source citation under `spec/` still resolves | After moving or renaming code that `spec/` cites |
| `make surface-snapshot` | Builds, then regenerates `spec/surface.snapshot.txt` from `mygramdb --print-surface` | After changing a command, option, or other external surface |

Review the diff of `spec/surface.snapshot.txt` before committing it.

## Troubleshooting

### "clangd: Unable to find compile_commands.json"

**Solution:** Run `make` to build the project first.

### "clang-tidy: error while loading shared libraries"

**Solution:** Install clang-tidy version 18:

::: code-group

```bash [macOS]
brew install llvm@18
ln -sf "$(brew --prefix llvm@18)/bin/clang-tidy" "$(brew --prefix)/bin/clang-tidy"
```

```bash [Ubuntu 26.04]
# On 22.04/24.04 install LLVM 18 with llvm.sh first, see Prerequisites
sudo apt-get install -y clang-tidy-18
export PATH=/usr/lib/llvm-18/bin:$PATH
```

:::

### "Many errors in VS Code after opening project"

**Solution:**
1. Make sure project is built: `make`
2. Check if `build/compile_commands.json` exists
3. Reload VS Code window: Cmd/Ctrl + Shift + P → "Developer: Reload Window"

### "clang-format not working"

**Solution:** Install clang-format version 18:

::: code-group

```bash [macOS]
brew install llvm@18
ln -sf "$(brew --prefix llvm@18)/bin/clang-format" "$(brew --prefix)/bin/clang-format"
```

```bash [Ubuntu 26.04]
# On 22.04/24.04 install LLVM 18 with llvm.sh first, see Prerequisites
sudo apt-get install -y clang-format-18
export PATH=/usr/lib/llvm-18/bin:$PATH
```

:::

Verify the version:

```bash
clang-format --version  # Should show 18.x.x
```

## Quick Start Checklist

- [ ] Install cmake
- [ ] Install LLVM 18 (clang-format-18, clang-tidy-18, optionally clangd-18)
- [ ] Verify clang-format --version shows 18.x.x
- [ ] Install MySQL client library
- [ ] Install ICU library
- [ ] Run `make` to build project
- [ ] Verify `build/compile_commands.json` exists
- [ ] Install VS Code extensions (C/C++, CMake Tools, Error Lens)
- [ ] Enable clang-tidy in `.vscode/settings.json`
- [ ] Reload VS Code window

## Next Steps

Once setup is complete:

1. Open any `.cpp` or `.h` file
2. Make a small change (e.g., add extra spaces)
3. Save the file → Auto-formatting should work
4. Try adding code that violates style guide → Should see warnings

## Development Priorities

When implementing features or making changes, prioritize in this order:

1. **Performance**: Optimize for speed and low latency
2. **Memory Efficiency**: Minimize memory footprint
3. **Maintainability**: Write clean, testable code

## Linux CI Testing (macOS Developers)

Before pushing from macOS, run `make docker-ci-check` in a separate working copy. It checks formatting, build, clang-tidy, and the default test tier in an Ubuntu 26.04 container. The [Linux Testing Guide](/docs/linux-testing) covers working-copy isolation, the individual `docker-*` targets, and what the container does not reproduce; the actual CI configuration is in the [CI workflow](https://github.com/libraz/mygram-db/blob/main/.github/workflows/ci.yml).
