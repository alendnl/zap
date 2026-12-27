
static struct ListNode* _zap_build_list(_ZVal v) {
    if (v.kind != _ZJ_ARR || v.len == 0) return NULL;
    struct ListNode dummy; dummy.next = NULL;
    struct ListNode* curr = &dummy;
    for (int i = 0; i < v.len; i++) {
        struct ListNode* node = (struct ListNode*)malloc(sizeof(struct ListNode));
        node->val = _zap_as_int(v.arr[i]); node->next = NULL;
        curr->next = node; curr = node;
    }
    return dummy.next;
}
static void _zap_print_list(struct ListNode* head) {
    putchar('[');
    bool first = true;
    while (head) {
        if (!first) putchar(',');
        first = false;
        printf("%d", head->val);
        head = head->next;
    }
    printf("]\n");
}
