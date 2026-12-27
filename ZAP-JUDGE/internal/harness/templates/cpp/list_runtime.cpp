
static ListNode* _zap_build_list(const _ZapVal& v) {
    if (v.kind != _ZapVal::J_ARR || v.arr.empty()) return nullptr;
    ListNode dummy(0);
    ListNode* curr = &dummy;
    for (const auto& item : v.arr) {
        curr->next = new ListNode((int)item.i);
        curr = curr->next;
    }
    return dummy.next;
}
static void _zap_print_list(ListNode* head) {
    std::cout << '[';
    bool first = true;
    while (head) {
        if (!first) std::cout << ',';
        first = false;
        std::cout << head->val;
        head = head->next;
    }
    std::cout << "]\n";
}
