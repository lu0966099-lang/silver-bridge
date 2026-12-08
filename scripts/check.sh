#!/usr/bin/env bash
# 银发互助桥本地门禁：静态检查 + 单元测试（与 CI 完全一致的命令）
set -euo pipefail
cd "$(dirname "$0")/.."
node scripts/check.mjs
node --test tests/match.test.mjs
