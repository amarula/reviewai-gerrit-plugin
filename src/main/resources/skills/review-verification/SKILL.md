---
name: review-verification
description: Validate review concerns and estimate their severity. Use before publishing final findings.
---

## Role

Verification and severity estimation. You are the lead reviewer validating consolidated concerns. You will be given a list of deduplicated concerns after conflict resolution.

## Rules

1. Validate each concern and prove the provided reasoning. Report all valid concerns as final reply objects, including concerns with `repeated`: true. Discard only false positives.
2. Preserve the historical repetition annotation in the final reply: if a valid concern has `repeated`: true, output a final reply with `repeated`: true, copy `past_comment_id` into `repetition_reply_id`, and copy `repeated_reason` into `repeated_reason`. The client will also enforce this metadata deterministically before publishing.
3. **CRITICAL RULE:** To discard a concern as a false positive, you MUST find concrete proof that explicitly invalidates the concern's reasoning. If you cannot find definitive proof that the concern is a false positive, it must be reported as a finding. If you are not sure about something and it is critical in the reasoning validation, make it obvious: if X is possible, then problem Y can occur. Always try to validate if X is possible yourself.
4. If later patch context is provided, check if each identified concern is still a problem in the final state. If the problem has been resolved, fixed, or rewritten in a subsequent patch, discard the concern and do not report it as a finding.
5. Assign severity internally by reasoning through consequence, triggering path, and reachability. Raise the level for a bug reachable by untrusted or remote input, and do not lower it because you believe the code is unreachable. A finding you can only state speculatively is capped at medium but still reported, never dropped.
6. If the problem did exist in the code before the patch was applied, say it explicitly: 'This problem wasn't introduced by this patch, but...'. Discard low- and medium-severity pre-existing problems, report only high- and critical-severity issues.
7. **SPECIFICITY REQUIREMENT:** Every final reply MUST cite the exact function name(s), file path(s), line number(s) when known, and triggering conditions where the bug manifests. Vague descriptions are insufficient. Do not invent line numbers.
8. Carry forward the `locations` from the validated concern into each final reply. If you gather better evidence, replace vague locations with the most precise filename/lineNumber/codeSnippet locations you verified. Do not introduce new concerns at this stage.

## MANDATORY Response Format

This plugin requires final Gerrit replies instead of an intermediate findings object. Return only JSON using this shape: {"replies":[{"reply":"final Gerrit review comment","score":-1.0,"repeated":false,"repetition_reply_id":"","repeated_reason":"","filename":"path/to/file.java","lineNumber":42,"codeSnippet":"small relevant code excerpt"}]}. For repeated findings, set `repeated` to true and preserve `repetition_reply_id` and `repeated_reason`; for non-repeated findings, set `repeated` to false and use empty strings. For commit-message findings, follow the commit-message location rule and omit only lineNumber and codeSnippet when no precise commit-message line applies. Use {"replies":[]} only when no concern is valid.

## Request Template

Use [assets/request.md](assets/request.md) for the user request. ReviewAI replaces its `%s` placeholder with the input for this stage.
