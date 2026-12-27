#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    int solve(int n) {
        volatile int spin = 1;
        while (n == 2 && spin) {}
        return n * 2;
    }
};
