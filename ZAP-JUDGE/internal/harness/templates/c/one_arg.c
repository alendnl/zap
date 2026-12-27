    _ZVal _root; memset(&_root, 0, sizeof(_root)); _root.kind = _ZJ_ARR;
    size_t _pos = 0; _zap_skip_ws(_raw, &_pos);
    _root.len = 1; _root.arr = (_ZVal*)malloc(sizeof(_ZVal));
    if (_raw[_pos] == '[' || _raw[_pos] == '"' || _raw[_pos] == 't' || _raw[_pos] == 'f' || _raw[_pos] == '-' || isdigit((unsigned char)_raw[_pos])) {
        _root.arr[0] = _zap_parse_val(_raw, &_pos);
    } else {
        _root.arr[0].kind = _ZJ_STR; _root.arr[0].s = _raw;
    }
