#include <bits/stdc++.h>
using namespace std;

class Solution {
public:
    int solve(int n) {
        vector<vector<char>> hog;
        if (n == 2) for (int i = 0; i < 14; i++) hog.emplace_back(50 << 20, 'x');
        if (hog.size() == 1) return 0;
        return n * 2;
    }
};
