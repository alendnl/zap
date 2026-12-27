    _ZapVal _root;
    _root.kind = _ZapVal::J_ARR;
    size_t _pos = 0;
    _zap_skip_ws(_raw, _pos);
    _ZapVal _parsed = _zap_parse_val(_raw, _pos);
    if (_parsed.kind == _ZapVal::J_ARR && _parsed.arr.size() == __COUNT__) {
        _root = std::move(_parsed);
    } else {
        std::istringstream _iss(_raw);
        std::string _line;
        while (std::getline(_iss, _line)) {
            if (_line.find_first_not_of(" \t\r\n") == std::string::npos) continue;
            size_t _lp = 0;
            _root.arr.push_back(_zap_parse_val(_line, _lp));
        }
    }
