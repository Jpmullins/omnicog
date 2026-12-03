# Operating the institutional control service

Build Omnicog with `npm ci` and `npm run build` on Node 24. The service binds to `127.0.0.1`. Use a separate OS account for a dedicated service and limit the database and certificate key to that account. The administrator token grants access to every run and any enabled signing or memory endpoint.

Run the following from the checkout. Provide a random token of at least 32 characters through the service environment as `OMNICOG_CIE_CONTROL_TOKEN`. Place the `routes` array from the [CSV configuration](experiments/csv-reproduction/organization.json) in `routes.json` and point it at your model service. Supply provider credentials using each route's configured environment variable.

```sh
umask 077
mkdir -p org-state
node build/src/daemon/cli.js org serve \
  --ledger org-state/runs.sqlite --routes routes.json --port 7450 --workers 1
```

Send JSON containing the organization `spec`, pinned `artifact`, full `artifactText`, and `objective` to `POST /v1/runs`. Optional fields are `checks`, prior `evidence`, and role `concurrency`. Use `Authorization: Bearer <token>` on all requests. Set an `Idempotency-Key` header on submission and reuse it after a transport failure. The status endpoint reports the job ID, current state, journal head, completed decision, and resource use as they become available.

Checks can verify a `csv-integer-total`, a JUnit report with `junit-tests`, or a SARIF report with `sarif-findings`. JUnit checks require `minimumExecuted` and accept `maximumFailed` (default zero). SARIF checks accept `maximumErrors` and `maximumWarnings` (both default zero). Pin the report bytes as the artifact. The runtime recomputes counts from the report and records a receipt for that artifact. The report producer’s provenance and the completeness of the underlying test coverage remain separate prerequisites.

Use `npm-node-engine-range` on a pinned npm version manifest with `packageName`, `packageVersion`, and `expectedRange`. The runtime checks the package and release identity and compares the explicit `engines.node` declaration with the expected text after trimming outer whitespace. A missing or invalid range gives an inconclusive finding. This receipt records what the manifest declares. Runtime compatibility requires its own tests. [npm manifest engine declarations](https://docs.npmjs.com/cli/v11/configuring-npm/package-json#engines)

Use `wpt-handoff-citation` with `path`, `browser`, `revision`, and `run` to check a Web Platform Tests handoff. The pinned JSON artifact has a `claim` containing the `reference` record ID and the `nonpassing` count, plus `records` carrying each source tuple and its published result. The checker rejects a citation to another source tuple or a mismatched count. An absent citation or a result without a recorded count produces an inconclusive receipt. Import only records whose upstream acquisition you can verify. [Pinned cases and artifact example](experiments/stale-browser-citations/README.md)

In Omnicog Desktop, open **Tools → Institutions** and enter the loopback service port and control token. Connect to list runs, or choose **Launch** and select a JSON file with the same configuration accepted by `POST /v1/runs`. The Observatory checks the journal against the service's current head before displaying it. You can follow execution, scrub past events, and save a portable recording. At the current view you can pause, resume, cancel, steer a paused institution, or rule on a pending docket. The desktop keeps the token in memory for the connection and clears it on disconnect or window close.

For browser access, add `--web` to the service command after building Omnicog. Open the loopback URL it prints and choose **Tools → Institutions**. Enter your control token to use the same run controls and choose **Observe agents** to watch the run. The browser keeps the token in memory until you disconnect or close the page. To replay a run offline, choose **Open journal or recording** and select the exported `.jsonl` journal or `.swarm-recording.json` file. Use **Replay example** to try the Observatory with the archived CSV study.

Open a receipt from the decision, proposed ruling, or dissent report to see the source digest and the journal events for the drafts and reviews that cited it. The replay cursor controls which citations and decisions appear. Import the original journal when an older recording lacks citation history.

For named credentials, start the service with `--operators grants.json`. Supply each token through its configured environment variable. This example grants the named operator access to the `research` organization and permits inspection and human rulings.

```json
{
  "version": 1,
  "operators": [
    {
      "id": "methods-reviewer",
      "organization": "research",
      "credentialEnv": "OMNICOG_CIE_OPERATOR_METHODS_REVIEWER",
      "permissions": ["read", "rule"]
    }
  ]
}
```

The supported permissions are `read` for run status, journals, and memory, `submit` for launch, `operate` for pause, resume, cancellation, and steering, `rule` for adjudication, and `certify` for decision certificates. The desktop connection uses `read` to list runs. For steering and rulings with a named credential, the server verifies that `operator` matches the authenticated ID and scopes replay keys to that ID and organization. Restart with updated grants or tokens to revoke or rotate them.

Compatible model routes can set `structuredReports` to `json-schema` when the endpoint supports JSON-schema decoding. The route requests a flat claim or assessment using the participant's role and includes the schema in the request digest. The kernel still checks the reply and its citations against the pinned run. Enable this setting for `org run` and `org serve` through their usual route configurations. [vLLM structured output](https://docs.vllm.ai/en/latest/features/structured_outputs/)

| Method and path | Purpose |
| :--- | :--- |
| `GET /v1/health` | Check readiness, queue capacity, and aggregate job counts. |
| `GET /v1/runs?status={status}&limit={count}&before={cursor}` | List recent jobs. Use the returned cursor for the next page. |
| `GET /v1/runs/{id}` | Read status and capture the journal head. |
| `POST /v1/runs/{id}/pause` | Pause queued or running work. |
| `POST /v1/runs/{id}/steer` | Record head-pinned operator guidance for an upcoming phase in a paused run. |
| `POST /v1/runs/{id}/resume` | Requeue a paused or failed run using its original configuration and routes. |
| `POST /v1/runs/{id}/cancel` | Cancel queued or unfinished work. Running work first settles outstanding calls. |
| `POST /v1/runs/{id}/ruling` | Resolve an open human adjudication docket at a captured journal head. Supply an `Idempotency-Key`. |
| `GET /v1/runs/{id}/events?head={sha256}` | Export the JSONL journal at the captured head. Retry status and export if the head changed. |
| `GET /v1/runs/{id}/recovery?head={sha256}&withinMs={target}` | Measure journaled pauses against a recovery target at the captured head. |
| `GET /v1/calibration/{profile}` | Inspect monitoring progress, the last completed window, and the first drift alert in each truth class. |
| `GET /v1/calibration/{profile}/audits?truth={clean\|flawed}&after={ordinal}` | Page through signed outcomes and their window results. |
| `POST /v1/calibration/{profile}/audits` | Record an independently signed outcome for an exact completed run. Ingestion uses the administrator credential. |
| `GET /v1/runs/{id}/certificate` | Issue a completed decision certificate when the service has an Ed25519 private key supplied with `--private-key`. |
| `GET /v1/organizations/{id}/memory?subject={subject}` | Read current facts from the optional evidence store configured with `--memory`. |

On orderly shutdown the service settles active calls and pauses unfinished runs. After an unexpected exit it reconstructs job status from the journal. Review any paused job and resume it explicitly. Calls with unknown usage consume their reservation. A retried role must fit the remaining budget. Restart with the same route configuration to finish existing jobs.

## Verified memory

Import a checked artifact with `org memory remember --database memory.sqlite --organization <id> --subject <subject> --archive events.jsonl --head <digest> --artifact <file> --check-file check.json`. The JSON file contains the same single check object used in the run's `checks` array. CSV imports also accept `--check <id> --column <name> --expected <integer>`. The memory store rechecks the original bytes and requires the decision to cite the resulting receipt.

JUnit and SARIF entries carry the measured counts, the approved thresholds, and the source and journal digests. Passing reports with different counts can coexist under the same subject and thresholds. Use `org memory challenge` with a checked rejection to contest that policy. A challenge affects the matching report type, thresholds, and subject. `org memory resolve` records the adjudication. `org memory revise-source` retires facts pinned to the previous bytes.

Checked npm entries retain the declared range, exact package release, source digest, and journal head. A checked rejection can contest the claimed range for that same package release. Use a stable artifact reference with `org memory revise-source` when following an active release across versions.

To include current facts in a new CLI run, use `org run --memory memory.sqlite --subject <subject>`. For the control service, start `org serve` with `--memory memory.sqlite` and include `memorySubject` in the launch configuration. Named credentials need both `submit` and `read`. The service captures eligible facts when it accepts the run. Retries, queued execution, and resume use that captured snapshot. Start a new run to capture later evidence and source revisions.

Set `spec.adjudication.humanReview` to `counterexample` or `nonapproval` to require a ruling for those outcomes. The status and exported journal report the docket ID and proposed decision. The ruling request contains `head`, `docket`, `operator`, `ruling`, and `rationale`. Rulings can uphold the proposed verdict, mark it inconclusive, or dismiss a model counterexample when an independent check supports the claim and the original reviewers met quorum. A directly checked contradiction still blocks approval. An administrator can supply a declared operator ID. A named credential binds that ID to the grant. To rule on an offline run, use `org rule --ledger runs.sqlite --run run-id --input ruling.json`.

For a charter that normally requires three or more reviewer families, set `spec.adjudication.degradedQuorum.minimumFamilies` and `minimumApprovals` to opt into a lower threshold during a model outage. Retain at least two families and require supporting evidence. The kernel checks that every reviewer in each credited unavailable family has a recorded transport or provider outage and that those families could have met the normal quorum. A current rejection or any checked contradiction blocks the fallback. The decision and signed certificate identify the ordinary requirement, achieved counts, and unavailable families.

## Operator guidance

Pause an active run and wait for the paused journal to settle. Read `head` and `futurePhases` from the run status. Send `head`, a `phase` from that list, `operator`, and up to 1,024 characters of `guidance` to the steering endpoint. Reuse the original request and `Idempotency-Key` after a transport failure. The response includes `steeringHead`, the digest of the recorded guidance. Resume the run when ready. For a paused CLI run, use `org steer --ledger runs.sqlite --run run-id --input guidance.json`, then resume it with its original configuration.

The kernel binds one guidance entry to each future phase slot and the charter's phase settings and participating role definitions. That phase's participants receive the same guidance text in their structured input. A reorganization or fork that changes the binding causes the runtime to skip the entry. The head-pinned journal and Observatory preserve the original guidance and operator label. The original objective, evidence requirements, and quorum still govern the decision.

## Automatic viability pauses

Set `spec.viability.phaseFailureLimit` to pause after that many failed assignments in one phase. Set `phaseDissentLimit` to pause after that many rejection reports in one phase. An optional `burn` rule takes a budget `unit` and a threshold in `basisPoints`. For example, a threshold of `7500` pauses at 75% of the selected budget. These limits are optional and pinned with the charter. A reorganization retains the policy.

The runtime waits for admitted assignments to settle before it checks the limits and journals the measured signals together. The kernel requires the pause before further assignments or phase closure. The control service returns the signals in `viabilityPauses`. The CLI exits with status 130 and includes the signals in its output. Review them in the run journal or Observatory, then use the ordinary resume operation. A failure or dissent limit pauses once per phase. A burn limit pauses once per run. The original hard budget still governs reservations after resume.

Use `org recovery --archive events.jsonl --head <sha256> --within-ms 60000` to reproduce the service's recovery measurements from an archive. An interruption begins at the first journaled pause and includes repeated pause and resume attempts until a valid report or a settled phase closure. The report counts recovery within the target, missed targets, and pending observations. It uses the captured journal timestamp for pending observations and identifies fork ancestry for cohort analysis.

## Cross-run calibration drift

Use `omnicog org calibration-binding --input spec.json --routes routes.json` to print the execution binding. Include `--reorganization-registry registry.json --plan plan-id` when the profile covers a registered reorganization policy. Start `org serve` with `--calibration-registry calibration.json`. The registry has `version: 1` and a `profiles` array. Each profile includes the printed binding and the following fields.

| Field | Value |
| :--- | :--- |
| `id` | Stable profile identifier for the control API. |
| `referenceHash`, `reference` | Digest of a frozen evaluation dataset and its `clean` and `flawed` counts. Each class supplies `count` and `errors`. |
| `publicKey` | PEM public Ed25519 key of the independent outcome auditor. Use a separate key from the service's decision certificate key. |
| `windowSize` | Number of new audited decisions in each complete window, independently for each truth class. |
| `alphaBasisPoints`, `minimumIncreaseBasisPoints` | Lifetime error budget over the two classes and minimum absolute observed error-rate increase. For example, `500` and `1000` are 5% lifetime alpha and a 10 percentage point minimum increase. |
| `onDrift` | `observe` records an alert. `pause` also holds matching queued runs and rejects matching new admissions and resumes. Runs already executing can settle normally. |

The auditor supplies a JSON payload with `version: 1`, `profile` set to the fingerprint from the profile status, the completed `run` and `head`, the `artifactHash`, an independent `case` identifier, the ground-truth evidence `sourceHash`, `truth` set to `clean` or `flawed`, and `issuedAt` in Unix milliseconds. Use `org sign-calibration-audit --input audit.json --private-key auditor.pem --report signed-audit.json` offline, then submit the signed file to the audit endpoint. The service verifies the signature, policy binding, artifact, and final journal head. It accepts identical retries and rejects repeated artifacts and case identifiers within the profile. Enroll new independent cases prospectively, keeping the sampling rule and reference cohort separate from the decisions under test.

Clean cases count rejection and abstention as errors. Flawed cases count approval as an error. The service uses a one-sided exact conditional test at each completed window and spends half the lifetime alpha on each class. Look $k$ in that class receives $\alpha/(2k(k+1))$. The Observatory's live run view shows the profile status and the window that triggered any alert. Alerts stay visible across restarts and restores. Keep the calibration registry and the pinned reference dataset with the deployment records. The backup manifest pins the audit inventory and committed windows. An operator can switch the same profile to observation mode or deploy a newly calibrated policy with its own reference and fingerprint.

## Counterfactual runs

Choose the digest of a completed phase before final adjudication. Run `org fork --parent parent.jsonl --head <digest> --run <child-id> --input child.json --artifact <original-file> --ledger runs.sqlite --reason <rationale>`. Keep the organization, completed roles and phases, objective, artifact, and shared evidence fixed. Change prospective roles or phases in the child configuration. The child inherits the recorded outcomes, verified memory, and resource use at the selected phase boundary.

Resume the child with `org run --resume` and its existing run ID, configuration, artifact, and ledger. Export the completed child and run `org verify --archive child.jsonl --head <child-head> --parent parent.jsonl` to check ancestry against the parent. The Observatory shows the parent run and phase boundary.

## Paired worker routes

Use `"kind": "a2a"` for an Omnicog worker that advertises metered inference. Set `endpoint` to its pairing URL and `credentialEnv` to an `OMNICOG_CIE_…` variable containing its token. The role's model ID must match the authenticated worker card. Use an HTTPS endpoint or a loopback address forwarded over SSH.

Choose concurrency to fit each worker's advertised slots across active runs. The worker can reject excess assignments. Configure decoding that must be fixed on the provider at the worker. The institution supplies the per-call output limit, system message, and optional temperature. It accounts the returned token counts against the reservation and stores the executor instance and task IDs with the provider receipt. Use workers you administer or trust to correctly report their provider usage.

## Backup and recovery

Create and verify an online backup while the control service is running with `org backup --ledger runs.sqlite --memory memory.sqlite --destination backups/cie-2026-12-03`. Omit `--memory` for a service without a memory database. The command copies committed data from SQLite, checks the journal and memory audit, and writes a manifest with each file digest and its verified inventory. Save the printed `manifestSha256` with the recovery record. The ledger and optional memory file each have their own snapshot point. A queued run's original memory selection is part of its ledger configuration.

Restore with `org restore --backup backups/cie-2026-12-03 --destination recovered --manifest-sha256 <digest>`. The command verifies the contents before publishing the recovered databases. Start the replacement with `recovered/ledger.sqlite` and, where applicable, `recovered/memory.sqlite`, using the original route, registry, and operator settings. The restored control service can immediately acquire fresh execution leases. Bring it online as the sole executor for the recovered queue. Work captured in flight returns as paused, and an operator can resume it under the original journal budget.

When restarting against the original database after an unclean shutdown, allow the old service lease to expire before starting the replacement. The lease lasts 30 seconds and is refreshed while the service owns it. The replacement begins with interrupted jobs paused. Once the old execution lease has cleared, resuming conservatively charges any unfinished inference reservation before dispatching another assignment. Job updates and journal writes require the active service lease, so a late response reaching the former owner leaves the replacement's journal intact.

Keep the route configuration and a copy of the public certificate key with the backup. Store the private key separately. Check a known run's status and head in the recovered service, then export its journal and verify it with `org verify --head`. Cold recovery is also supported by stopping all writers and copying the SQLite files and accompanying WAL files together. Verify archived study results with `node scripts/verify-cie-evidence.mjs`. [SQLite online backup API](https://nodejs.org/api/sqlite.html#sqlitebackupsource-db-path-options)

## MCP evidence access

Use `node build/src/daemon/cli.js org mcp --manifest grants.json` as a local MCP stdio server. Give each connection a manifest with `"version": 1` and a `"runs"` array of objects containing `id`, `head`, and `archive`. Under `archive`, use a JSONL file path relative to the manifest, or an absolute path. Use closed, fully exported journals that the client is authorized to read.

The server lists the granted IDs and digests, verifies closed journals for inspection, and serves bounded event pages. The client supplies a granted ID and head on each inspection or page request. A replaced or altered archive fails verification. The server never accepts a client-supplied path.

## Trace export

Run `org trace --archive events.jsonl --head <digest> --report trace.json` to create an OTLP/JSON trace locally. The root span records the journal head and run disposition. Model spans record measured usage, model and route, request and response digests, and paired worker IDs where available. Timestamps come from the journal and recorded wall-clock duration. The trace contains no artifact content, prompts, model reports, or operator rationale. [OTLP encoding](https://opentelemetry.io/docs/specs/otlp/) · [GenAI attributes](https://opentelemetry.io/docs/specs/semconv/registry/attributes/gen-ai/)

On failed inference, new receipts carry `omnicog.receipt.failure` in the trace and `http.response.status_code` when a model provider returned an HTTP error. The failure code distinguishes request failures, missing usage, and unusable model reports without retaining provider error text. A measured failed response keeps its actual token charge. An attempted call without trustworthy usage keeps its full reservation.

## Charter and benchmark manifests

Run `org charters` to list the Living Research Institute, Living Codebase Guild, and Persistent Operations Council. Pass `--input charter-plan.json --report spec.json` to bind a template to specific models. A charter plan contains `version`, `archetype`, `bindings` keyed by the listed role IDs, and `budget`. Each binding supplies `route`, `model`, and `family`. Include the resulting spec in a normal institutional run configuration.

Set `checkedEvidenceHandoff` to `true` in a charter plan to give reviewers and falsifiers checked evidence packets. A custom charter can select `evidence-packets` in any review or falsification phase. Each distinct checked receipt cited in the draft produces one packet with the artifact SHA-256, the receipt finding, and the receipt ID. The kernel sorts packets by receipt ID and forwards the original artifact and independently checked receipts separately. Draft prose, author and model identity, and unchecked receipts stay out of that phase's participant view. The signed journal can still be audited by an authorized reader. Use this mode when the configured checks cover the material claims, since uncited draft reasoning is available only through the journal.

In a custom charter, a phase with `anonymized-claims` or `evidence-packets` visibility can assign separate draft sources to each participant. Set `draftSources` to an object keyed by participating role IDs. Each role's value is a list of allowed author IDs from the blind draft phase. An empty list gives that participant independent review. Shared input receipts stay visible under the phase's evidence policy. In an anonymized phase, a participant can cite private draft receipts only along the assigned routes. In a checked-packet phase, draft routes control which citations become packets. The Observatory shows the configured routes at the chosen replay cursor.

Run `bench --manifest suite.json --report summary.json` from the built CLI to execute an ordered set of plans. A manifest contains `"version": 1` and a `"stages"` array. Each stage supplies `id`, `kind`, `input`, and `report`. Kinds include `probe`, `compare`, `viability`, `compare-memory`, `memory-sentinel`, `panel`, `scaling`, `compile`, `fit-compiler`, `compiler-study`, `reorganization-study`, `live-reorganization-study`, `specialist-corpus`, `specialist-reference`, `specialist-evaluation`, and `handoff-study`. Stage paths are relative to the manifest. Choose fresh report paths in existing directories. The summary pins each input and result digest and records which stages completed. Experimental qualification and pass criteria remain in the stage reports.

A completed continuing study can be verified offline with `org verify-viability --input continuing-plan.json --report continuing-run.json`. It reconstructs the model requests, checks their accounting and saved responses, and recomputes the calibration gate, trajectories, Bayesian control, and paired results. It reports measured calls and usable judgments separately. It requires the trusted SHA-256 of the original decompressed JSON bytes via `--sha256` for older reports that lack saved response text. The output counts those responses in `legacyResponses`. Valid replay establishes whether each environment qualified.

Use `org verify-probe --input probe-plan.json --report probe-run.json` to replay complete or partial metrology reports. It rebuilds each registered prompt and scoring format, checks the recorded response, recomputes spend, and derives the dataset and statistics when every slot has a usable measurement. Older free-form replies require `--sha256` with the trusted digest of the original JSON bytes. Saved literal choice digests can verify the selected answer directly.

Use `org verify-handoff --input handoff-plan.json --report handoff-run.json` to replay a completed handoff study offline. It rebuilds the dossiers and prompts, checks model responses and spend, reconstructs the checked and source-verified packets, and recomputes decision accuracy, false approvals, and paired intervals. For the published browser study, the verified interval resamples source families. Supply `--sha256` with the trusted digest of the decompressed report when one is available.

Replay a completed memory report offline with `org verify-memory --kind compare-memory --input study-input.json --report memory-run.json` or choose `--kind memory-sentinel` for the storm-level study. Decompress archived reports before replay. Supply `--sha256` with a trusted digest of the original JSON bytes when available. The verifier reconstructs checked history, requests, model assignments, spend, and scores without model credentials. It reports missing judgments and constrained-response digests it could not associate with a literal choice. A saved report can replay successfully while missing its research targets.

Replay a metered charter study with `org verify-reorganization-study --input plan.json --report run.json`. Replay derives request digests, the conditional compiler gate, the journal heads, and the holdout contrasts from the captured responses. Add `--sha256` to check the raw archive against a digest you trust. A completed report records whether the early-loop gate and the conditional compiler allowed the untouched holdouts to run.

For long runs, add `"checkpoint": "progress.sqlite"` to a `probe`, `compare`, `viability`, `compare-memory`, `memory-sentinel`, `live-reorganization-study`, or `handoff-study` manifest stage. The standalone `org probe`, `org compare`, `org viability`, and `org compare-memory` commands also accept `--checkpoint progress.sqlite`. Use a separate checkpoint file per registered study. After an interruption, use the same plan and checkpoint with fresh report paths. A live executor holds a 30-second renewable lease. SQLite preserves settled receipts, and the replacement settles any unconfirmed dispatch at its full reservation with an unavailable judgment. A missing required calibration vote can prevent the holdout from starting. A recorded budget breach closes the checkpoint to further inference.

Run `bench --status progress.sqlite` to inspect a checkpoint during or after execution. It reports the registered plan digest, reserved and settled slot counts, and the current lease and budget status. A settled slot can represent either a measured response or a conservatively charged failure. Final report replay verifies which outcome each slot recorded.

A paired comparison stores verifier receipts and institutional journals in the same checkpoint. Reservations bind the model request digest so recovery can close unresolved assignments using their original limits. Progress counts include both arms. Checkpoint reports retain individual request timings. The institutional elapsed time spans the journal, including any interruption, and the best-of-N elapsed time combines the longest candidate call with the selector call.

Verify a completed comparison offline with `org verify-comparison --input comparison-plan.json --report comparison-run.json`. The command reconstructs the shared checks and model requests, replays the institutional journals, and derives both arms' decisions, spend, and paired statistics. It reports measured calls separately from usable judgments. Supply `--sha256` with a trusted digest of the original JSON bytes to check archive identity. Older single-agent archives require this digest and report `verifiedRequests: false` because their historical prompt protocol differs. The replay uses saved judgments and response digests as receipts.

Use `org fit-compiler --input training-episodes.json --report routing-policy.json` to rank existing charter hashes from paired loss measurements. Each independent episode has a digest ID, a workload, and up to 32 context rows. Every row contains one integer `lossMilli` per candidate hash using the same scoring definition. Define and pin that measurement and the allowed pre-action features in `featureProfile`. Require `minimumEpisodes` contributor episodes per context and set the `shrinkage` prior weight when registering the study.

To use the frozen order, add `routing` to a normal compilation plan. Supply the `policy` and `policyHash` from the fitting report, the expected `featureProfile` digest, and the observed `context`. Use a target workload outside the policy's training families. Route availability, the full resource vector, latency, and the workload-specific approval and rejection bounds still gate every candidate. For adaptive selection, the compiler divides its 5% error allowance across both binomial bounds for every candidate. It uses its original lowest-cost rule when a context lacks an eligible learned choice. Store training inputs, policy, and independent calibration receipts together. A policy digest identifies the artifact. The operator remains responsible for the source and independence of the measurements. [Registered simulator study](experiments/adaptive-compiler/README.md)

To execute a compiled charter with `org run`, give its configuration a `compilation` object containing the full `plan` and the `planHash` printed by `org compile`. This form supplies the specification through the compiler. The runner checks the configured route IDs, recomputes qualification and selection, and records the selected specification and compiler receipt in the opening journal event. Resume with the same plan and run configuration. For an audit, supply the original standalone plan to `org verify --archive events.jsonl --head <digest> --compilation compilation-plan.json`. A counterfactual fork uses its explicit child specification and links back to the parent's receipt through journal ancestry.

## Mid-run reorganization

For `org run`, add a `reorganization` object with `version: 1`, a base `evidenceProfile` digest, `maximumChanges`, and up to eight ordered `rules`. Each rule supplies `id`, `from` (the source charter digest), `afterPhase` (the ID of a nonterminal phase), `trigger`, and `compilation: { plan, planHash }`. Use `{ kind: "disagreement", minimumPerSide }` to require that many approvals and rejections in the closing review phase. Use `{ kind: "budget-burn", unit, plannedBasisPoints, excessBasisPoints }` to trigger when cumulative settled consumption reaches the sum of the planned share and excess allowance for a named budget unit.

Take calibration measurements on held-out executions under the registered trigger and freeze those cohorts before running the reorganization plan. The candidate compilation's `evidenceProfile` is the canonical SHA-256 of `{ version: 1, evidenceProfile, from, afterPhase, trigger }`, with the base evidence profile from the reorganization object. This binds each calibration to its source charter and activation condition. Across the whole reorganization plan, the compiler divides the 5% error allowance over both binomial bounds for every candidate.

The kernel selects the first eligible rule when a phase closes with all usage settled. Complete phases, participating roles, evidence, resource charges, and the adjudication policy still govern the run. Prospective roles with changed definitions use fresh IDs. Every resource ceiling can stay level or decrease, and the target budget must cover usage already charged. The journal records the selected rule, and replay recomputes its eligibility from the stored outcomes and usage.

To expose the plan over the control API, give `org serve` a `--reorganization-registry registry.json` file with `version: 1` and a `plans` array. Each entry contains `id`, `initial` (the exact starting specification), and the same `reorganization` object used by the CLI. The service prepares the registry at startup. In `POST /v1/runs`, send the registry ID as `reorganization` and its exact initial charter as `spec`. Retain the registry with the routes and database for restart. The control plane checks its prepared digest against the submitted configuration before resuming a job.

Audit the original plan with `org verify --archive events.jsonl --head <digest> --reorganization reorganization.json`. The Observatory shows the charter, budget, and phase graph for the selected replay time. A counterfactual fork preserves changes before the captured boundary and applies its explicit child charter at that boundary.
