class Solution {
    solve(n) {
        const hog = [];
        if (n === 2) for (let i = 0; i < 14; i++) hog.push(Buffer.alloc(50 << 20, 1));
        return n * 2;
    }
}
