    _ZapVal _root;
    _root.kind = _ZapVal::J_ARR;
    size_t _pos = 0;
    _zap_skip_ws(_raw, _pos);
    if (_pos < _raw.size() && (_raw[_pos] == '[' || _raw[_pos] == '"' || _raw[_pos] == 't' || _raw[_pos] == 'f' || _raw[_pos] == '-' || std::isdigit((unsigned char)_raw[_pos]))) {
        _root.arr.push_back(_zap_parse_val(_raw, _pos));
    } else {
        _ZapVal _sv; _sv.kind = _ZapVal::J_STR; _sv.s = _raw;
        while (!_sv.s.empty() && (_sv.s.back() == '\n' || _sv.s.back() == '\r')) _sv.s.pop_back();
        _root.arr.push_back(_sv);
    }
