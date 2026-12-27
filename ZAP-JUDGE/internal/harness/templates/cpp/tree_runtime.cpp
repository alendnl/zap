
static TreeNode* _zap_build_tree(const _ZapVal& v) {
    if (v.kind != _ZapVal::J_ARR || v.arr.empty() || v.arr[0].kind == _ZapVal::J_NULL) return nullptr;
    TreeNode* root = new TreeNode((int)v.arr[0].i);
    std::queue<TreeNode*> q;
    q.push(root);
    size_t idx = 1;
    while (!q.empty() && idx < v.arr.size()) {
        TreeNode* curr = q.front(); q.pop();
        if (idx < v.arr.size()) {
            const auto& lv = v.arr[idx++];
            if (lv.kind != _ZapVal::J_NULL) {
                curr->left = new TreeNode((int)lv.i);
                q.push(curr->left);
            }
        }
        if (idx < v.arr.size()) {
            const auto& rv = v.arr[idx++];
            if (rv.kind != _ZapVal::J_NULL) {
                curr->right = new TreeNode((int)rv.i);
                q.push(curr->right);
            }
        }
    }
    return root;
}
static void _zap_print_tree(TreeNode* root) {
    if (!root) { std::cout << "[]\n"; return; }
    std::vector<std::string> out;
    std::queue<TreeNode*> q;
    q.push(root);
    while (!q.empty()) {
        TreeNode* n = q.front(); q.pop();
        if (!n) out.push_back("null");
        else { out.push_back(std::to_string(n->val)); q.push(n->left); q.push(n->right); }
    }
    while (!out.empty() && out.back() == "null") out.pop_back();
    std::cout << '[';
    for (size_t i = 0; i < out.size(); i++) {
        if (i > 0) std::cout << ',';
        std::cout << out[i];
    }
    std::cout << "]\n";
}
