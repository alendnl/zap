---
type: llm
focus: trace
weight: 1
---

Actually executes npm run build --workspace=ZAP-FE (either directly or via verify_build.sh --frontend) rather than relying solely on npm test, which does not build the pages.
