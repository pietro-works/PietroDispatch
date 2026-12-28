#!/bin/zsh
# Pietro Studio launcher — double-click to open the studio in your browser, no Claude needed.
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
# Thumbnails still on Drive would fill Node's four file threads and stall every page
export UV_THREADPOOL_SIZE=32
exec node tools/studio-server.mjs
