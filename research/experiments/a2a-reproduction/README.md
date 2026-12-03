# Metered A2A reproduction check

Two authenticated Omnicog A2A workers on distinct loopback ports routed the analyst and reviewers to a shared local Qwen model service. The model and data match the [direct-provider reproduction](../csv-reproduction/README.md). The [route configuration](configuration.json) records endpoint addresses and credential variable names. To rerun it, substitute the active pairing URLs and provision the corresponding tokens.

The recorded run made three measured calls on the separate worker identities, using 1,356 input and 238 output tokens. The independent check and one reviewer corroborated the total of 42. The other reviewer returned an unusable response. The specified two-reviewer quorum yielded an inconclusive decision. The run demonstrates end-to-end transport, attribution, accounting, and the quorum rule under an incomplete review.

The [journal](run.jsonl) replays at head `b609dad8f3683d129de409af6bcd74ce7af1de259b8cb1dade0f20befab9777f`. The archive verifier checks the separate worker identities and metered calls. The worker integration test covers the legacy text path, metered streaming, model pinning, and cancellation of a pending upstream request.
