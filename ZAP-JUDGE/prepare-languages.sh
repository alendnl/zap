#!/bin/sh
# Makes the two files that speed up compiling. Runs once, while the image is built,
# on the same system that will compile student code. Fails if a file is not used.
set -eu
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cd "$work"

# C++: the big standard header, compiled in advance. g++ picks up a .gch file next to
# the header by itself, but only when the flags are exactly those of the real compile
# (see languages.go).
echo '#include <bits/stdc++.h>' > a.cpp
header=$(g++ -std=c++23 -O3 -H -fsyntax-only a.cpp 2>&1 | sed -n 's/^\. //p' | head -1)
g++ -std=c++23 -O3 -x c++-header "$header" -o "$header.gch"
g++ -std=c++23 -O3 -H -fsyntax-only a.cpp 2>&1 | grep -q "^! $header.gch"

# Java: the compiler's own classes, loaded in advance.
mkdir -p /usr/lib/zap-judge
archive=/usr/lib/zap-judge/javac.jsa
cat > Solution.java <<'JAVA'
import java.io.*;
import java.util.*;
import java.util.function.*;
import java.util.stream.*;

public class Solution {
    record Pair(int a, String b) {}
    interface Shape { double area(); }
    enum Kind { ONE, TWO }
    static abstract class Base<T extends Comparable<T>> { abstract T get(); }

    static <T> List<T> twice(List<T> in) {
        List<T> out = new ArrayList<>(in);
        out.addAll(in);
        return out;
    }

    public static void main(String[] args) throws IOException {
        BufferedReader reader = new BufferedReader(new InputStreamReader(System.in));
        Scanner scanner = new Scanner(reader);
        Map<Integer, List<Integer>> groups = new HashMap<>();
        int[][] grid = new int[3][4];
        for (int i = 0; i < 3; i++) groups.computeIfAbsent(i % 2, k -> new ArrayList<>()).add(grid[i][0]++);
        PriorityQueue<Pair> queue = new PriorityQueue<>((x, y) -> x.a() - y.a());
        queue.add(new Pair(1, "x" + groups.size()));
        Function<Integer, Integer> next = x -> x + 1;
        Shape shape = () -> 2.0;
        Base<String> base = new Base<>() { String get() { return "b"; } };
        String text = IntStream.range(0, 3).mapToObj(String::valueOf).collect(Collectors.joining(","));
        switch (Kind.ONE) { case ONE -> text += 'c'; default -> text += 1L; }
        try { while (scanner.hasNextInt()) text += scanner.nextInt(); } catch (RuntimeException e) { throw e; } finally { reader.close(); }
        System.out.println(text + next.apply(1) + shape.area() + base.get() + twice(List.of(1)) + (queue.poll() instanceof Pair p ? p.b() : null));
        System.out.printf("%d%n", Arrays.stream(new int[]{1, 2}).sum());
    }
}
JAVA
javac() {
	command javac -J-XX:+UseSerialGC -J-XX:TieredStopAtLevel=1 -J-Xmx512m "$@" -d . Solution.java
}
javac "-J-XX:ArchiveClassesAtExit=$archive"
chmod 644 "$archive" "$header.gch"
javac "-J-XX:SharedArchiveFile=$archive" -J-Xlog:class+load | grep -q 'JavaCompiler source: shared objects file (top)'
