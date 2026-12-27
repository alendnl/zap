package sandbox

import "io"

// capture reads r to the end but keeps only the first keep bytes. When more than
// limit bytes arrive it calls exceeded once and goes on discarding, so a writer
// never blocks on a full pipe and memory use stays bounded.
func capture(r io.Reader, keep, limit int64, exceeded func()) []byte {
	var kept []byte
	var total int64
	buf := make([]byte, 32<<10)
	for {
		n, err := r.Read(buf)
		if room := keep - int64(len(kept)); room > 0 {
			kept = append(kept, buf[:min(int64(n), room)]...)
		}
		if total <= limit && total+int64(n) > limit {
			exceeded()
		}
		total += int64(n)
		if err != nil {
			return kept
		}
	}
}
