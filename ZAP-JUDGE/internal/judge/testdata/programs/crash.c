#include <stdio.h>
#include <stdlib.h>
#include <string.h>

int solve(int n) {
    if (n == 2) {
        fprintf(stderr, "no twos\n");
        exit(3);
    }
    return n * 2;
}
