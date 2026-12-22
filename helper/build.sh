#!/bin/sh
# SPDX-License-Identifier: GPL-2.0
# Build the Windows helper, x64, with MinGW-w64: g++ on PATH, as GitHub's
# windows-2022 runners have it, or CXX.
#   helper/build.sh OUTDIR              flash-helper.exe, for https://flash.gahingwoo.com
#   helper/build.sh OUTDIR ORIGIN       flash-helper-test.exe, a test build for a page at
#                                       ORIGIN, for example http://localhost:8000
# The build carries no time stamp: the same source and compiler give the same
# file, so its SHA-256 changes only when it does.
set -eu
OUT=$1
ORIGIN=${2:-}
cd "$(dirname "$0")"
mkdir -p "$OUT"
NAME=flash-helper
[ -z "$ORIGIN" ] || NAME=flash-helper-test
${CXX:-g++} -O2 -s -Wall -Wextra -Werror -std=c++14 -static -U_WIN32_WINNT -D_WIN32_WINNT=0x0602 \
  ${ORIGIN:+"-DTEST_ORIGIN=\"$ORIGIN\""} ${LDEXTRA--Wl,--no-insert-timestamp} \
  -o "$OUT/$NAME.exe" flash-helper.cpp -lsetupapi -lws2_32 -lshell32 -lole32
echo "$OUT/$NAME.exe"
