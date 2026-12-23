#!/bin/zsh
# Print a Pietro.works PDF report document headless, check overflow, optionally preview.
#
#   renderer/pdf-report/build.sh <doc.html> [--out file.pdf] [--theme dark|light]
#                                [--format a4|letter] [--preview]
#
# --out      defaults to <doc>.pdf next to the HTML
# --preview  also writes preview/pNN.png and preview/sheet.png next to the PDF (needs uv)
# Exit 3 when any page overflows its body (the PDF is still written so you can look).
set -euo pipefail
emulate -L zsh

[[ $# -ge 1 ]] || { sed -n '2,10p' "$0"; exit 1; }
DOC=${1:A}; shift
OUT=${DOC:r}.pdf; THEME=""; FORMAT=""; PREVIEW=0
while [[ $# -gt 0 ]]; do
  case $1 in
    --out) OUT=${2:A}; shift 2;;
    --theme) THEME=$2; shift 2;;
    --format) FORMAT=$2; shift 2;;
    --preview) PREVIEW=1; shift;;
    *) print -u2 "unknown arg: $1"; exit 1;;
  esac
done
[[ -f $DOC ]] || { print -u2 "no such file: $DOC"; exit 1; }

CHROME=${CHROME_BIN:-"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"}
[[ -x $CHROME ]] || { print -u2 "Chrome not found; set CHROME_BIN"; exit 1; }

QS=""
[[ -n $THEME ]] && QS+="theme=$THEME&"
[[ -n $FORMAT ]] && QS+="format=$FORMAT&"
URL="file://${DOC// /%20}${QS:+?${QS%&}}"
FLAGS=(--headless=new --disable-gpu --no-pdf-header-footer --allow-file-access-from-files --virtual-time-budget=8000)

# 1. overflow QA from the runtime's JSON node
QA=$("$CHROME" "${FLAGS[@]}" --dump-dom "$URL" 2>/dev/null | sed -n 's/.*<script type="application\/json" id="pdf-report-qa">\(.*\)<\/script>.*/\1/p' | head -1)
print "qa: ${QA:-"(no QA node; is pdf.js loaded?)"}"

# 2. print
mkdir -p ${OUT:h}
"$CHROME" "${FLAGS[@]}" --print-to-pdf="$OUT" "$URL" >/dev/null 2>&1
[[ -s $OUT ]] || { print -u2 "print failed: $OUT"; exit 1; }
print "pdf: $OUT ($(( $(stat -f %z "$OUT") / 1024 )) KB)"

# 3. optional preview
if (( PREVIEW )); then
  PV=${OUT:h}/preview; mkdir -p $PV
  uv run --quiet --with pymupdf --with pillow python - "$OUT" "$PV" <<'PY' 2>/dev/null
import sys, pymupdf
from PIL import Image
pdf, pv = sys.argv[1], sys.argv[2]
d = pymupdf.open(pdf); files = []
for i, p in enumerate(d):
    f = f"{pv}/p{i+1:02d}.png"; p.get_pixmap(dpi=100).save(f); files.append(f)
w, h = Image.open(files[0]).size; w, h = w // 2, h // 2; cols = 6
rows = (len(files) + cols - 1) // cols
sheet = Image.new('RGB', (w * min(cols, len(files)), h * rows))
for i, f in enumerate(files): sheet.paste(Image.open(f).resize((w, h)), ((i % cols) * w, (i // cols) * h))
sheet.save(f"{pv}/sheet.png")
print(f"preview: {pv} ({len(files)} pages, links={sum(len(p.get_links()) for p in d)})")
PY
fi

[[ $QA == *'"overflow":[]'* ]] || { print -u2 "overflow detected: fix before shipping (open with ?debug=1 to outline)"; exit 3; }
