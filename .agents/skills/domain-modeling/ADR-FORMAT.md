# ADR Format

ZAP keeps its ADRs in section 4 of [`context/06-progress-tracker.md`](../../../context/06-progress-tracker.md), one after another. Add a new one at the end of that section.

## Template

```md
### ADR-{NNN}: {Short title of the decision}
- **Status**: Accepted
- **Context**: {What made a decision necessary.}
- **Decision**: {What we decided.}
- **Consequences**: {What follows from it, good and bad.}
```

Keep each part to a sentence or two where you can. The value is in recording *that* a decision was made and *why*. Name a rejected alternative under **Context** when it is worth remembering.

## When a decision changes

The code says _what_ the app does, and stays the source of truth for it. An ADR adds _why_. When the code moves on from an ADR, write a new ADR and keep the old one. On the old one, set the status to `Superseded by ADR-{NNN}`, or add a line `- **Changed by ADR-{NNN}**: ...` when only a part changed.

## Numbering

Find the highest `ADR-` number in the file and add one. Use three digits.

## When to offer an ADR

All three of these must be true:

1. **Hard to reverse**: the cost of changing your mind later is meaningful
2. **Surprising without context**: a future reader will look at the code and wonder "why on earth did they do it this way?"
3. **The result of a real trade-off**: there were genuine alternatives and you picked one for specific reasons

If a decision is easy to reverse, skip it: you'll just reverse it. If it's not surprising, nobody will wonder why. If there was no real alternative, there's nothing to record beyond "we did the obvious thing."

### What qualifies

- **Architectural shape.** "We're using a monorepo." "Contest marks come only from submissions in the database."
- **Integration patterns between contexts.** "Ordering and Billing communicate via domain events, not synchronous HTTP."
- **Technology choices that carry lock-in.** Database, message bus, auth provider, deployment target. Not every library: just the ones that would take a quarter to swap out.
- **Boundary and scope decisions.** "Customer data is owned by the Customer context; other contexts reference it by ID only." The explicit no-s are as valuable as the yes-s.
- **Deliberate deviations from the obvious path.** "We're using manual SQL instead of an ORM because X." Anything where a reasonable reader would assume the opposite. These stop the next engineer from "fixing" something that was deliberate.
- **Constraints not visible in the code.** "We can't use AWS because of compliance requirements." "Response times must be under 200ms because of the partner API contract."
- **Rejected alternatives when the rejection is non-obvious.** If you considered GraphQL and picked REST for subtle reasons, record it; otherwise someone will suggest GraphQL again in six months.
