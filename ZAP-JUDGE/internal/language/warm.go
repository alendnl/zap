package language

import (
	"io"
	"os"
	"path/filepath"
	"sync"
)

// The large files each language reads first, as patterns, because the directories
// differ between processor types.
var largeFiles = map[string][]string{
	"python": {"/usr/bin/python3"},
	"node":   {"/usr/bin/node", "/usr/lib/*/libnode.so.*", "/usr/lib/*/libicu*.so.??", "/usr/lib/*/libcrypto.so.3"},
	"c":      {"/usr/libexec/gcc/*/*/cc1", "/usr/bin/*-as", "/usr/bin/*-ld.bfd", "/usr/lib/*/libbfd-*.so"},
	"cpp": {"/usr/include/*/c++/*/bits/stdc++.h.gch", "/usr/libexec/gcc/*/*/cc1plus", "/usr/bin/*-as", "/usr/bin/*-ld.bfd",
		"/usr/lib/*/libbfd-*.so", "/usr/lib/*/libstdc++.so.6"},
	"java": {javacArchive, "/usr/lib/jvm/*/lib/server/libjvm.so", "/usr/lib/jvm/*/lib/server/classes.jsa", "/usr/lib/jvm/*/lib/modules"},
}

// Warm reads the files of one language into memory and returns when that is done. The
// disk of a new machine is slow, so call it, in the background, as soon as the language
// of a submission is known.
func Warm(name string) {
	var files sync.WaitGroup
	for _, pattern := range largeFiles[name] {
		paths, _ := filepath.Glob(pattern)
		for _, path := range paths {
			files.Go(func() {
				if f, err := os.Open(path); err == nil {
					io.Copy(io.Discard, f)
					f.Close()
				}
			})
		}
	}
	files.Wait()
}
