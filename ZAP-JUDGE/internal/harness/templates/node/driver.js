

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
(function _zapRun() {
    const fs = require('fs');
    const _ZAP_SCHEMA = __SCHEMA_JSON__;
    let raw = '';
    try {
        raw = fs.readFileSync(0, 'utf-8').trim();
    } catch (e) {
        return;
    }

    function _zapBuildTree(arr) {
        if (!Array.isArray(arr) || arr.length === 0 || arr[0] === null || arr[0] === undefined) return null;
        const root = new TreeNode(arr[0]);
        const queue = [root];
        let idx = 1;
        while (queue.length > 0 && idx < arr.length) {
            const node = queue.shift();
            if (!node) continue;
            if (idx < arr.length) {
                const val = arr[idx++];
                if (val !== null && val !== undefined) {
                    node.left = new TreeNode(val);
                    queue.push(node.left);
                }
            }
            if (idx < arr.length) {
                const val = arr[idx++];
                if (val !== null && val !== undefined) {
                    node.right = new TreeNode(val);
                    queue.push(node.right);
                }
            }
        }
        return root;
    }

    function _zapTreeToList(root) {
        if (!root) return [];
        const res = [];
        const queue = [root];
        while (queue.length > 0) {
            const node = queue.shift();
            if (!node) {
                res.push(null);
            } else {
                res.push(node.val);
                queue.push(node.left);
                queue.push(node.right);
            }
        }
        while (res.length > 0 && res[res.length - 1] === null) res.pop();
        return res;
    }

    function _zapBuildList(arr) {
        if (!Array.isArray(arr) || arr.length === 0) return null;
        const dummy = new ListNode(0);
        let curr = dummy;
        for (const v of arr) {
            curr.next = new ListNode(v);
            curr = curr.next;
        }
        return dummy.next;
    }

    function _zapListToList(head) {
        const res = [];
        let curr = head;
        while (curr) {
            res.push(curr.val);
            curr = curr.next;
        }
        return res;
    }

    function _zapPrint(val, outputFormat, ioType) {
        if (val === undefined || val === null) {
            if (ioType === 'TreeNode' || ioType === 'ListNode') {
                console.log('[]');
            }
            return;
        }
        if (ioType === 'TreeNode' || (typeof TreeNode === 'function' && val instanceof TreeNode)) {
            console.log(JSON.stringify(_zapTreeToList(val)));
            return;
        }
        if (ioType === 'ListNode' || (typeof ListNode === 'function' && val instanceof ListNode)) {
            console.log(JSON.stringify(_zapListToList(val)));
            return;
        }
        if (Array.isArray(val) && outputFormat === 'LINES') {
            for (const item of val) {
                if (typeof item === 'object' && item !== null) {
                    console.log(JSON.stringify(item));
                } else {
                    console.log(item);
                }
            }
            return;
        }
        if (typeof val === 'object') {
            console.log(JSON.stringify(val));
            return;
        }
        console.log(val);
    }

    let targetFn = null;
    const preferred = _ZAP_SCHEMA ? _ZAP_SCHEMA.methodName : null;
    if (typeof Solution !== 'undefined') {
        const sol = new Solution();
        const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(sol)).filter(m => m !== 'constructor');
        if (preferred && typeof sol[preferred] === 'function') {
            targetFn = sol[preferred].bind(sol);
        } else if (typeof sol.solve === 'function') {
            targetFn = sol.solve.bind(sol);
        } else if (methods.length > 0) {
            targetFn = sol[methods[0]].bind(sol);
        }
    }
    if (!targetFn && preferred) {
        try {
            const maybe = eval("typeof " + preferred + " === 'function' ? " + preferred + " : null");
            if (maybe) targetFn = maybe;
        } catch (_) {}
    }
    if (!targetFn && typeof solve === 'function') targetFn = solve;
    if (!targetFn && typeof solution === 'function') targetFn = solution;
    if (!targetFn) {
        try {
            targetFn = __CANDIDATE_CHECK__;
        } catch (_) {}
    }
    if (!targetFn) {
        for (const key of Object.keys(global)) {
            if (typeof global[key] === 'function' && !key.startsWith('_')) {
                targetFn = global[key];
                break;
            }
        }
    }
    if (!targetFn) return;

    let args = [];
    if (_ZAP_SCHEMA) {
        const schemaParams = _ZAP_SCHEMA.params || [];
        if (schemaParams.length > 0) {
            args = raw ? JSON.parse(raw) : [];
            if (!Array.isArray(args) || args.length !== schemaParams.length) {
                throw new Error('Expected JSON array of ' + schemaParams.length + ' argument(s)');
            }
            for (let i = 0; i < schemaParams.length; i++) {
                if (schemaParams[i].type === 'TreeNode') args[i] = _zapBuildTree(args[i]);
                else if (schemaParams[i].type === 'ListNode') args[i] = _zapBuildList(args[i]);
            }
        }
    } else if (targetFn.length > 0 && raw) {
        try {
            const parsed = JSON.parse(raw);
            args = Array.isArray(parsed) && targetFn.length > 1 && parsed.length === targetFn.length ? parsed : [parsed];
        } catch (_) {
            const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
            if (lines.length === targetFn.length) {
                args = lines.map(l => {
                    try { return JSON.parse(l); } catch (__) { return l; }
                });
            } else {
                args = [raw];
            }
        }
        if (typeof TreeNode === 'function' && args.length > 0 && Array.isArray(args[0])) {
            args[0] = _zapBuildTree(args[0]);
        }
    }

    try {
        const result = targetFn.apply(null, args);
        if (_ZAP_SCHEMA) {
            const retType = _ZAP_SCHEMA.returnType || 'void_stdout';
            const outFmt = _ZAP_SCHEMA.outputFormat || 'JSON';
            if (retType === 'void_stdout') return;
            if (retType === 'void_inplace') {
                const mIdx = _ZAP_SCHEMA.mutateParamIndex || 0;
                _zapPrint(result !== undefined ? result : args[mIdx], outFmt, null);
                return;
            }
            _zapPrint(result, outFmt, retType);
        } else if (result !== undefined) {
            _zapPrint(result, 'JSON', null);
        }
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
})();
