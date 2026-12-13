#!/bin/sh
# pet.js against petpatch.py: same bytes out for every rom, remove gives the input back, old installs upgrade.
#   sh test_same.sh <dir with the stock dumps> <mylab rom> [more roms to try, e.g. already modded ones]
D="$1"; M="$2"; shift 2
T=$(mktemp -d); fail=0
for f in "$D"/*Paradise*.[bB][iI][nN] "$@"; do
  n=$(basename "$f")
  python petpatch.py "$f" "$M" "$T/py.bin" >/dev/null || { echo "FAIL py $n"; fail=1; continue; }
  node cli.js "$f" "$M" "$T/js.bin" >/dev/null || { echo "FAIL js $n"; fail=1; continue; }
  node cli.js --remove "$T/js.bin" "$T/back.bin" >/dev/null
  node cli.js "$T/js.bin" "$M" "$T/again.bin" >/dev/null
  if cmp -s "$T/py.bin" "$T/js.bin" && cmp -s "$f" "$T/back.bin" && cmp -s "$T/js.bin" "$T/again.bin"; then echo "ok   $n"; else echo "FAIL $n"; fail=1; fi
done
rm -rf "$T"; exit $fail
