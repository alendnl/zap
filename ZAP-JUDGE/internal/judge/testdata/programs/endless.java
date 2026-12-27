import java.util.*;

class Solution {
    public int solve(int n) {
        while (n == 2) Thread.onSpinWait();
        return n * 2;
    }
}
