    _ZVal _root; memset(&_root, 0, sizeof(_root)); _root.kind = _ZJ_ARR;
    size_t _pos = 0; _zap_skip_ws(_raw, &_pos);
    _ZVal _parsed = _zap_parse_val(_raw, &_pos);
    if (_parsed.kind == _ZJ_ARR && _parsed.len == __COUNT__) {
        _root = _parsed;
    } else {
        _root.arr = (_ZVal*)malloc(__COUNT__ * sizeof(_ZVal));
        char* _save = NULL; char* _line = strtok_r(_raw, "\r\n", &_save);
        while (_line && _root.len < __COUNT__) {
            size_t _lp = 0; _zap_skip_ws(_line, &_lp);
            if (_line[_lp]) _root.arr[_root.len++] = _zap_parse_val(_line, &_lp);
            _line = strtok_r(NULL, "\r\n", &_save);
        }
    }
