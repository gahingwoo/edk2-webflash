#!/bin/sh
# The Rockusb code shared with Maskrom Studio, taken from one commit of
# https://github.com/gahingwoo/maskrom-studio:
#   helper/rockusb-core.h   src/helper/windows/rockusb-core.h, byte for byte
#   src/rockusb.js          src/rockusb/*.ts, bundled by esbuild, not minified
# and the commit's name in helper/NOTICE.txt. Both are kept in this repository, so the site builds and its tests run
# without npm or the other repository. Do not edit them here: change them
# there, set COMMIT below and run this again.
#   scripts/update-rockusb.sh            write both files
#   scripts/update-rockusb.sh --check    compare them with that commit
# MASKROM_STUDIO names a local checkout to read the commit from, instead of
# GitHub. Needs git, node and npm.
set -eu
COMMIT=0b0d40bbb7a6c50ebbdbb9cf4a9db41c34eb6a03
ESBUILD=0.25.12
NOBLE=2.4.0

cd "$(dirname "$0")/.."
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
git init -q "$TMP/src"
git -C "$TMP/src" fetch -q --depth=1 "${MASKROM_STUDIO:-https://github.com/gahingwoo/maskrom-studio}" "$COMMIT"
git -C "$TMP/src" checkout -q FETCH_HEAD -- src
cat > "$TMP/src/entry.ts" <<'JS'
export { isRequest, MAX_FRAME, OP } from './src/rockusb/frames';
export { HelperGone, HelperTransport, portExchange } from './src/rockusb/transport';
export { CODE } from './src/rockusb/protocol';
export { createRockusbRunner, WrongBoard } from './src/rockusb/runner';
JS
(cd "$TMP/src" && echo '{"private":true}' > package.json && npm install --silent --no-audit --no-fund "esbuild@$ESBUILD" "@noble/hashes@$NOBLE" &&
  npx esbuild entry.ts --bundle --format=esm --target=es2022 --charset=utf8 --log-level=warning --outfile=out.js)
{
  cat <<JS
// Built by scripts/update-rockusb.sh from src/rockusb of Maskrom Studio. Do not edit.
//   https://github.com/gahingwoo/maskrom-studio
//   commit $COMMIT (GPL-2.0)
// The protocol follows rkdeveloptool as changed in rkflash,
//   https://github.com/BuildSoftwareBetter/rkflash
//   commit eabd01370bf4c93f34d4510d0bedf115a9b7cbcf:
//   (C) Copyright 2017 Fuzhou Rockchip Electronics Co., Ltd
//   Seth Liu 2017.03.01
//   SPDX-License-Identifier: GPL-2.0+
// Ported to TypeScript for Maskrom Studio, 2026.
JS
  cat "$TMP/src/out.js"
} > "$TMP/rockusb.js"
if [ "${1:-}" = --check ]; then
  cmp "$TMP/rockusb.js" src/rockusb.js
  cmp "$TMP/src/src/helper/windows/rockusb-core.h" helper/rockusb-core.h
  grep -qx "$COMMIT\." helper/NOTICE.txt
  echo "src/rockusb.js and helper/rockusb-core.h are those of $COMMIT"
else
  cp "$TMP/rockusb.js" src/rockusb.js
  cp "$TMP/src/src/helper/windows/rockusb-core.h" helper/rockusb-core.h
  sed -i "/maskrom-studio, commit\$/{n;s/.*/$COMMIT./}" helper/NOTICE.txt
fi
