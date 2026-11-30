---
title: MygramDB Linux CI Testing with Docker
description: Check MygramDB Linux compatibility with Docker-based build, lint, format, and default-tier tests, using a separate checkout from native builds.
head:
  - - meta
    - name: keywords
      content: MygramDB Linux testing, Docker CI, GitHub Actions, clang-tidy, ccache, Ubuntu 26.04, cross-platform build
---

# Linux CI Testing with Docker

## Overview

::: info When to read this page
This is for developers on macOS who want to catch Linux or GitHub Actions build failures before pushing. It is not the installation procedure for using MygramDB.
:::

Use the Docker development image to find Linux-specific header and compiler problems before running CI.

## Problem

When developing on macOS, certain issues only appear in Linux environments:
- **Missing header includes** (e.g., `<cstdint>`, `<climits>`)
- **Compiler differences** (Clang vs GCC behavior)
- **Library version differences**
- **Path handling differences**

You usually find these only when CI fails after a push.

## Solution

The development image uses Ubuntu 26.04 with the build dependencies. GitHub Actions uses `ubuntu-latest` and enables `MYGRAMDB_PORTABLE_BUILD`; the Docker target does not enable that option. These checks complement CI rather than reproduce its complete environment.

## Quick Start

Run these commands in a Linux-only working copy, separate from the native build. See [Recommended Workflow](#recommended-workflow) for the checkout procedure.

### 1. Run Full CI Checks (Recommended before git push)

```bash
make docker-ci-check
```

This runs the local Linux checks:
1. Code formatting check
2. Debug build with coverage, ICU, and MySQL enabled
3. Clang-tidy linting
4. Default-tier tests, excluding `SLOW` and `LOAD`

For all CTest tiers, run `make test-all` inside the Linux shell. Database-backed E2E suites are separate; see [Development](/docs/development#end-to-end-suites).

### 2. Run Individual Steps

The targets run in the `mygramdb-dev:latest` image with the working copy mounted at `/workspace`. All but `docker-clean-linux` build the image first.

| Command | What it does | When to run it |
|---------|--------------|----------------|
| `make docker-ci-check` | Runs `docker-format-check-linux`, `docker-build-linux`, `docker-lint-linux`, and `docker-test-linux` in order | Before a push |
| `make docker-build-linux` | Debug build with tests, coverage, ICU, and MySQL enabled, in `build/` | Checking that the code compiles on Linux |
| `make docker-test-linux` | Builds, then runs CTest without `SLOW` and `LOAD` | After a change to tested code |
| `make docker-lint-linux` | Builds, then runs clang-tidy over the whole tree | Before a push |
| `make docker-lint-diff-linux` | Builds, then runs clang-tidy on files that differ from `main` | Quick lint while iterating |
| `make docker-format-check-linux` | Runs clang-format in dry-run mode | Before a commit |
| `make docker-dev-shell` | Opens an interactive bash shell in the container | Reproducing a failure by hand |
| `make docker-clean-linux` | Deletes `build/` from inside the container | After permission errors or a stale cache |
| `make docker-dev-build` | Builds the `mygramdb-dev:latest` image from `support/dev/Dockerfile` | Rarely directly; the other targets run it |

### 3. Interactive Development Shell

```bash
make docker-dev-shell
```

This gives you an interactive bash shell inside the Linux container where you can run commands manually:

```bash
# Inside the container
make build
make test
bash support/dev/run-clang-tidy.sh
./build/bin/mygramdb --help
```

`make lint` is not used here because it first runs `make format`, which also formats the E2E Python code with `ruff`, and the image does not install it.

## How It Works

### Docker Image: `support/dev/Dockerfile`

The `support/dev/Dockerfile` provides this local Linux environment. It is not the current GitHub-hosted runner; check [the workflow](https://github.com/libraz/mygram-db/blob/main/.github/workflows/ci.yml) for CI's OS and build options.

| Component | Contents |
|-----------|----------|
| OS | Ubuntu 26.04 |
| Compiler | GCC, through ccache (`CC="ccache gcc"`, `CXX="ccache g++"`) |
| CMake | Latest from apt |
| clang-format, clang-tidy | 18 |
| MySQL client | `libmysqlclient-dev` |
| ICU | `libicu-dev` |
| Readline | `libreadline-dev` |
| LZ4 | `liblz4-dev` |
| Coverage | `lcov` |

The image builds with GCC. Clang 18 is installed only for clang-format and clang-tidy.

## Recommended Workflow

Use a separate checkout for Docker. The targets mount the repository and configure `build/`; a macOS CMake cache cannot be reused in Linux. Do not run native and container builds, or two Docker build targets, concurrently in the same checkout.

**Option 1: Full check before a push.** A local clone includes committed changes only, so commit the changes you intend to check first, or copy them into the separate checkout:

```bash
git clone --no-hardlinks . ../mygram-db-linux
cd ../mygram-db-linux
make docker-ci-check
```

### Option 2: Continuous Testing

Run the dependent steps sequentially in the Linux checkout:

```bash
make docker-build-linux
make docker-test-linux
```

`docker-test-linux` already depends on the build target. The interactive shell can also run `make build`, `make test`, and `make lint` from the repository root.

### Option 3: Debug Specific CI Failures

```bash
make docker-dev-shell

# Inside the container, from the repository root
cmake -S . -B build -DCMAKE_BUILD_TYPE=Debug -DBUILD_TESTS=ON -DENABLE_COVERAGE=ON -DUSE_ICU=ON -DUSE_MYSQL=ON
cmake --build build -j$(nproc)
bash support/dev/run-clang-tidy.sh
exit
```

Match the failing CI job's options when reproducing it; the flags above are the development container's settings, and each one is described in [Build options](/docs/development#build-options).

## Performance Tips

### 1. Image Caching

The first run installs dependencies and compiles the project. Later runs reuse the image and build cache; duration depends on the host and the files changed.

### 2. Incremental Builds

The `build/` directory is mounted as a volume, so builds are incremental:

```bash
# First build: full compilation
make docker-build-linux

# Second build: only changed files
make docker-build-linux  # Much faster!
```

### 3. Parallel Testing

Tests run in parallel using all available CPU cores:

```bash
make docker-test-linux  # Uses $(nproc) cores
```

### 4. ccache

::: info What is ccache?
**ccache** caches compilation results and reuses them. Files whose headers and compile options have not changed are not recompiled, which makes repeat builds much faster.
:::

The container uses ccache, but the default targets do not mount a persistent ccache volume. The cache is reusable within one container and is lost when that container is removed with `--rm`. Compiled files under the working copy's `build/` directory remain available for incremental builds.

## Troubleshooting

### Issue: "permission denied" errors

The container runs as root, but files are owned by your user. If you encounter permission issues:

```bash
# Clean build directory
make docker-clean-linux

# Or manually
sudo rm -rf build/
```

### Issue: Docker image is outdated

If dependencies changed (e.g., new LLVM version, new libraries):

```bash
# Rebuild the development image
docker build -f support/dev/Dockerfile -t mygramdb-dev:latest --no-cache .
```

### Issue: Disk space

Docker images can consume disk space. To clean up:

```bash
# Remove development image
docker rmi mygramdb-dev:latest

# Clean all unused Docker resources
docker system prune -a
```

### Issue: Slow builds

If builds are slow even with caching:

```bash
# Check ccache stats
make docker-dev-shell
ccache --show-stats

# Increase ccache size if needed (inside container; the image sets 500M)
ccache --set-config=max_size=1G
```

## Integration with Git Hooks

You can add a pre-push hook to automatically run CI checks:

```bash
# .git/hooks/pre-push
#!/bin/bash
echo "Running CI checks before push..."
make docker-ci-check
if [ $? -ne 0 ]; then
    echo "CI checks failed. Push aborted."
    exit 1
fi
```

```bash
chmod +x .git/hooks/pre-push
```

## Advanced Usage

### Custom CMake Options

Any flag from [Build options](/docs/development#build-options) works here; this example runs the sanitizer build.

```bash
# Build with different options
docker run --rm -v "$PWD:/workspace" -w /workspace mygramdb-dev:latest \
    bash -c 'cmake -S . -B build-asan -DCMAKE_BUILD_TYPE=Debug -DENABLE_ASAN=ON && \
    cmake --build build-asan -j$(nproc)'
```

### Run Specific Tests

```bash
docker run --rm -v "$PWD:/workspace" -w /workspace mygramdb-dev:latest \
    bash -c 'ctest --test-dir build -R "MyTest.*" --verbose'
```

### Generate Coverage Report

```bash
make docker-dev-shell
# Inside container
cd build
make coverage
# View coverage/html/index.html
```

`make coverage` skips `SLOW` and `LOAD` tests; `make coverage-full` includes them. Both need the build to have `ENABLE_COVERAGE=ON`, which `docker-build-linux` sets.

## Comparison: macOS vs Linux Testing

| Aspect | macOS (`make build`) | Linux (`make docker-build-linux`) |
|--------|----------------------|-----------------------------------|
| Speed | Fast (native) | Slower (containerized) |
| Environment | Your macOS | Development image (Ubuntu 26.04) |
| Use case | Quick iteration | Pre-push verification |
| Compiler | Clang (macOS) | GCC (Linux) |
| Headers | More permissive | Stricter (catches missing includes) |

**Recommendation**: Use both!
- macOS for rapid development
- Linux for pre-push verification

## See Also

- [Development Guide](/docs/development)
- [GitHub Actions CI Workflow](https://github.com/libraz/mygram-db/blob/main/.github/workflows/ci.yml)
