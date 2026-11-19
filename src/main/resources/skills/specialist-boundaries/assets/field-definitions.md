- `concerns`: array of candidate issues that may deserve a final review comment;
- `dismissed_concerns`: array of investigated candidate issues that do not apply;
- `type`: exactly `%1$s`; this machine-enforced field identifies the concern's semantic scope;
- `description`: precise statement of the candidate issue;
- `reasoning`: evidence, triggering condition, and why the issue matters;
- `preexisting`: true only when the concern existed before this patch;
- %2$s

%3$s

Specialized agents must not write final Gerrit comments and must not include `reply`, `score`, `relevance`, `duplicated`, `repeated`, `conflicting`, or `source_agent` fields.
