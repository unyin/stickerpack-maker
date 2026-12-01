#!/bin/sh
# build + measure; usage: run.sh <outDir>
cd "$(dirname "$0")" && node gen.mjs && bunx vite build >/dev/null && export LD_LIBRARY_PATH=${NSS_LIBS:-/tmp/claude-1001/sc/nss/root/usr/lib/x86_64-linux-gnu} && node measure.mjs "$1" && node measure.mjs "$1" fix
