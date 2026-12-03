# Answer representation in the storm memory benchmark

Qwen's adjudicator selected zero `A` responses across all three evidence views in the first 192-storm study. With verified evidence it was correct on zero of 66 cases where `A` meant the correct answer. It was correct in all 69 cases where `B` was correct and 47 of 57 where `C` was correct. This study evaluates the effect of changing the choice representation while holding the checked evidence constant. [Original result](../ibtracs-memory-sentinel/README.md#qwen-results)

## Same-case diagnosis

Replay the 192 original Qwen cases with verified evidence. Keep the two saved draft judgments and evidence text fixed. For each case, rerun only the adjudicator with all six action-to-letter mappings. Hold the list of permitted output letters fixed. A seventh condition uses the action words `release`, `hold`, and `defer` as the permitted responses. Rotate the execution order by case. The registration binds all 1,344 calls to the exact original report.

Report correctness by the letter assigned to the true action and the number of cases with more than one decoded action across the six maps. Use the paired case bootstrap for correctness when the answer is `A` minus mean correctness when it is `B` or `C`, and for action-word correctness minus mean letter-map correctness. Unavailable judgments count as incorrect. This diagnosis measures the effect of remapping the adjudicator alone on previously observed cases.

### Qwen results

All 1,344 registered calls completed with measured usage and a valid literal answer. Remapping the letters changed the decoded action on 165 of 192 storms. Each letter represented the correct answer twice per storm. [Raw receipts](diagnostic.json.gz) · [Archive digests](diagnostic-evidence.json)

| Correct response format | Correct / calls |
| :--- | ---: |
| `A` | 95 / 384 |
| `B` | 383 / 384 |
| `C` | 270 / 384 |
| Action words | 191 / 192 |

Correctness with `A` was 60.3 percentage points below the average of `B` and `C` (paired 95% interval −64.7 to −55.9 points). Action words improved correctness by 34.5 points over the average of all six letter mappings (paired 95% interval 31.4 to 37.8 points). The remaining action-word error was a wrong commitment. This result applies to adjudication with the two original drafts held fixed. Qualification uses the independent cohort below, where both drafts also use the assigned format.

## Independent institutional comparison

Freeze a second 192-storm cohort, excluding all storms used in the first 192-case study and the 36 histories in the long study. Keep the original six-basin balance and one genuine six-hour crossing per storm. Run both choice formats with both pinned models. All three agents in an institution use its assigned format. Match the case order, model, route settings, evidence views, and the total budget across formats. Retain both sets of receipts. Reserve 1,728 calls per model-format plan.

The two action-word routes use the original upper 2% adverse-rate and lower 90% correct-commitment criteria. The matched letter routes provide the baseline on the fresh cohort. Report paired case-bootstrap contrasts in correct commitments and adverse decisions using the same registered resampling settings as the diagnosis. The verified arm is primary. Preserve comparisons with ordinary retrieval and disabled memory. Passing on this frame qualifies the specified archived-observation operating point. The long study supplies the separate evidence on sequential adaptation. [Registration](registration.json)

### SmolLM2 serving amendment

The original SmolLM2 endpoint accepts letters only. Before either fresh SmolLM2 arm dispatched, the serving plan moved both arms to a separate CPU process with the same model revision and pinned tokenizer. It accepts both choice sets and uses the same model and projection in both arms. In that tokenizer, `defer` is two tokens. The three choices have distinct first tokens, so selecting the first token fixes the remaining suffix. The adapter returns and meters the full word. Keep the original long-run endpoint for the studies already using it. The amendment pins the endpoint change, adapter source, tokenizer and weights, replacement plan digests, and preflight choice tokens. [Serving amendment](smollm-serving-amendment.json) · [Pinned snapshot](smollm-snapshot.json) · [Metered preflight](smollm-adapter-preflight.json)

Set `smollm_snapshot` to the local directory containing the pinned files.

```sh
study_dir=$(mktemp -d)
node research/experiments/ibtracs-choice-format/study.mjs diagnose "$study_dir/diagnostic.json"
python3 research/experiments/diachronic-memory-rotation/serve-smollm.py "$smollm_snapshot" \
  --port 18014 --device cpu --paired-formats --checkpoint research/experiments/ibtracs-choice-format/smollm-snapshot.json
```

In a second shell, use the same study directory and check the adapter before launching both paired formats.

```sh
node research/experiments/ibtracs-choice-format/study.mjs check-smollm "$study_dir/preflight.json"
node research/experiments/ibtracs-choice-format/study.mjs prepare "$study_dir"
for route in qwen-letters qwen-words smollm-letters smollm-words; do
  node build/src/daemon/cli.js bench --manifest "$study_dir/$route-manifest.json" --report "$study_dir/$route-summary.json"
done
node research/experiments/ibtracs-choice-format/study.mjs analyze "$study_dir" "$study_dir/fresh-analysis.json"
```

### Fresh Qwen results

Qwen returned usable, metered responses for all 3,456 registered calls across the two formats. Each row contains one final decision per storm. [Analysis](qwen-analysis.json) · [Digests and provider](qwen-evidence.json) · [Letter receipts](qwen-letters-run.json.gz) · [Action-word receipts](qwen-words-run.json.gz)

| Evidence view | Correct with letters | Correct with action words | Wrong with letters | Wrong with action words | Deferred with letters | Deferred with action words |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Verified memory | 110 | 192 | 54 | 0 | 28 | 0 |
| Ordinary retrieval | 93 | 192 | 86 | 0 | 13 | 0 |
| Disabled memory | 27 | 0 | 28 | 0 | 137 | 192 |

With verified memory, action words increased correct commitments by 42.7 percentage points (paired 95% interval 35.9 to 49.5) and reduced adverse decisions by 28.1 points (21.9 to 34.4). They cleared the registered rare-error and coverage gates with an adverse upper bound of 1.903% and a correct-commitment lower bound of 98.097%. The letter route missed both gates.

Ordinary retrieval also gave 192 correct commitments with action words. These results qualify the Qwen action-word operating point on the frozen crossing cohort and show an effect of answer format. The two evidence-bearing views were tied at this operating point. The basin-season sensitivity subset remains too small to establish an upper bound below 2%. The live 100-cycle trajectory study measures separate outcomes over time.

### Fresh SmolLM2 results

Both formats completed all 1,728 calls with usable replies and measured usage. The letter route used 341,642 input and 1,728 output tokens. The action-word route used 311,616 input and 3,456 output tokens. All 1,728 action-word calls chose `defer`, which this tokenizer meters as two output tokens. [Paired analysis](smollm-analysis.json) · [Digests and provider](smollm-evidence.json) · [Letter receipts](smollm-letters-run.json.gz) · [Action-word receipts](smollm-words-run.json.gz)

| Evidence view | Correct with letters | Correct with action words | Wrong with letters | Wrong with action words | Deferred with letters | Deferred with action words |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Verified memory | 81 | 0 | 83 | 0 | 28 | 192 |
| Ordinary retrieval | 61 | 0 | 64 | 0 | 67 | 192 |
| Disabled memory | 58 | 0 | 62 | 0 | 72 | 192 |

With verified memory, action words reduced correct commitments by 42.2 percentage points (paired 95% interval 35.4 to 49.0 points fewer) and reduced adverse decisions by 43.2 points (36.5 to 50.0 points fewer). The action-word route cleared the 2% adverse-rate bound through universal deferral and failed the 90% correct-commitment requirement. The letter route failed both requirements. The two models responded differently to the same format change on the same storms. This study pins a serving route for each model, so the difference applies to those model and serving configurations.
