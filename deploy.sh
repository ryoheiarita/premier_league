#!/usr/bin/env bash
# 中身は tools/deploy.js（Mac / Windows 共通）。
exec node "$(dirname "$0")/tools/deploy.js" "$@"
