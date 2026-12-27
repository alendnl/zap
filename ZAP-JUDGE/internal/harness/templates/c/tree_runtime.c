
static struct TreeNode* _zap_build_tree(_ZVal v) {
    if (v.kind != _ZJ_ARR || v.len == 0 || v.arr[0].kind == _ZJ_NULL) return NULL;
    struct TreeNode* root = (struct TreeNode*)malloc(sizeof(struct TreeNode));
    root->val = _zap_as_int(v.arr[0]); root->left = NULL; root->right = NULL;
    struct TreeNode** q = (struct TreeNode**)malloc((v.len + 2) * sizeof(struct TreeNode*));
    int head = 0, tail = 0, idx = 1;
    q[tail++] = root;
    while (head < tail && idx < v.len) {
        struct TreeNode* curr = q[head++];
        if (idx < v.len) {
            _ZVal lv = v.arr[idx++];
            if (lv.kind != _ZJ_NULL) {
                curr->left = (struct TreeNode*)malloc(sizeof(struct TreeNode));
                curr->left->val = _zap_as_int(lv); curr->left->left = NULL; curr->left->right = NULL;
                q[tail++] = curr->left;
            }
        }
        if (idx < v.len) {
            _ZVal rv = v.arr[idx++];
            if (rv.kind != _ZJ_NULL) {
                curr->right = (struct TreeNode*)malloc(sizeof(struct TreeNode));
                curr->right->val = _zap_as_int(rv); curr->right->left = NULL; curr->right->right = NULL;
                q[tail++] = curr->right;
            }
        }
    }
    free(q);
    return root;
}
static void _zap_print_tree(struct TreeNode* root) {
    if (!root) { printf("[]\n"); return; }
    int cap = 64, head = 0, tail = 0;
    struct TreeNode** q = (struct TreeNode**)malloc(cap * sizeof(struct TreeNode*));
    q[tail++] = root;
    while (head < tail) {
        struct TreeNode* n = q[head++];
        if (n) {
            if (tail + 2 >= cap) { cap *= 2; q = (struct TreeNode**)realloc(q, cap * sizeof(struct TreeNode*)); }
            q[tail++] = n->left;
            q[tail++] = n->right;
        }
    }
    int last = tail - 1;
    while (last >= 0 && q[last] == NULL) last--;
    putchar('[');
    for (int i = 0; i <= last; i++) {
        if (i) putchar(',');
        if (q[i]) printf("%d", q[i]->val);
        else printf("null");
    }
    printf("]\n");
    free(q);
}
