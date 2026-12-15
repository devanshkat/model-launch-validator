# Dashboard demonstration

A reproducible walkthrough of the local evaluation workflow (approximately 75–85 seconds). Start the Compose services and open `http://127.0.0.1:4173`. All dashboard inference evidence is synthetic.

| View | Action | Expected behavior |
|---|---|---|
| Overview | Inspect seeded baseline and regressed runs | 32/32 and 30/32 checks; synthetic provenance and MongoDB storage are visible. |
| Configure | Select baseline, both suites, budget 30, duration 15 seconds; submit | A bounded job completes with 32 passing checks and zero real API cost. |
| Evidence explorer | Select regressed run; filter FAIL and defensive; open synthetic data exclusion | Expected behavior and observed failure evidence are shown; the restricted marker is omitted. |
| Review | Confirm the failure and add a synthetic note; save and reload | Review persists without changing the underlying result. |
| Compare | Select baseline and regressed candidate | REGRESSION, two newly failing checks, virtual p95 1.20 s → 17.00 s. |

The core scoring and comparison remain in the TypeScript engine. The dashboard adds validation, job orchestration, persistence and human review. See [architecture](architecture.md) and [verification](verification.md) for design and test evidence. The fixture timings are not real provider measurements.
