#!/bin/sh
# Makes templates/cpp/new_names.txt and new_macros.txt: what <bits/stdc++.h> adds to the
# headers of templates/cpp/prelude.cpp. Run it again if the g++ version of the image
# changes, once per processor type, because the files hold the names of both:
#
#   docker run --rm -v "$PWD/internal/harness:/harness" --entrypoint sh zap-judge-suite /harness/testdata/cpp_names.sh
set -eu
flags="-std=c++23 -O3"
out=/harness/templates/cpp
cd "$(mktemp -d)"
grep '^#include' $out/prelude.cpp > old.h
echo '#include <bits/stdc++.h>' > new.h

# Every word in the headers is a candidate. One that the compiler accepts in
# "using std::word;" and so on is visible.
visible() {
	cat "$1" > try.cpp
	awk -v before="$2" '{ text = before; sub("N", NR, text); print text $1 ";" }' words >> try.cpp
	g++ $flags -fmax-errors=0 -fno-diagnostics-show-caret -fsyntax-only try.cpp 2>&1 |
		sed -n 's/^try.cpp:\([0-9]*\):[0-9]*: error.*/\1/p' | sort -un > bad || true
	awk -v head="$(wc -l < "$1")" 'NR == FNR { bad[$1] = 1; next } !((FNR + head) in bad) { print $1 }' bad words
}
for v in old new; do
	cp $v.h $v.cpp
	g++ $flags -E -P $v.cpp
done | grep -oE '[A-Za-z_][A-Za-z0-9_]*' | sort -u > words
for v in old new; do
	{
		visible $v.h 'using std::' | sed 's/^/std /'
		visible $v.h 'using ::' | sed 's/^/global /'
		visible $v.h 'namespace zapN = std::' | sed 's/^/namespace /'
	} | sort > $v.names
	g++ $flags -dM -E $v.cpp | awk '{ sub(/\(.*/, "", $2); print $2 }' | sort -u > $v.macros
done
for kind in names macros; do
	# Names such as __x and _X belong to the compiler; programs must not use them.
	comm -13 old.$kind new.$kind | sed 's/.* //' | grep -v '^_[_A-Z]' > added || true
	touch $out/new_$kind.txt
	sort -u added $out/new_$kind.txt -o $out/new_$kind.txt
	wc -l $out/new_$kind.txt
done
