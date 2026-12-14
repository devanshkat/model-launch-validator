# Launch checklist

**SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA**

Advisory public-API proxy: **BLOCKED**. Owner: TBD. Date: TBD.

Evidence: [report](report.md) · [attempts](attempts.jsonl) · [discovery](discovery.json)

## example-provider

| Automated gate | Status | Evidence |
|---|---|---|
| Catalog identity and pricing | PASS | 1:metadata:0 |
| Base chat | PASS | 1:chat.basic:0 |
| Streaming | PASS | 1:stream.basic:0 |
| Tools | PASS | 1:tools.call:0, 1:tools.roundtrip:0 |
| Structured schema | PASS | 1:structured.schema:0 |
| Quality case assertions | PASS | 1:quality.q01:0, 1:quality.q02:0, 1:quality.q03:0, 1:quality.q04:0, 1:quality.q05:0, 1:quality.q06:0, 1:quality.q07:0, 1:quality.q08:0 |
| Performance request completion | PASS | 1:performance.sample:0, 1:performance.sample:1, 1:performance.sample:2, 1:performance.sample:3, 1:performance.sample:4, 1:performance.sample:5, 1:performance.sample:6, 1:performance.sample:7, 1:performance.sample:8, 1:performance.sample:9 |
| Performance warmups | PASS | 1:performance.warmup:0 |
| Quality threshold gate | PASS | 8/8 planned cases; summary.json |
| Performance threshold gate | FAIL | Success rate, p95 elapsed/first text, sample sufficiency; summary.json |
| Usage and error telemetry | PASS | summary.json |
| Threshold gates | FAIL | summary.json |
| Regression review | REVIEW | Compare against validated baseline manually |

## Manual gates — NOT VERIFIED

- [ ] Provider contact and approval — Owner TBD / Date TBD
- [ ] Contract, privacy and data retention — Owner TBD / Date TBD
- [ ] Production quotas and capacity — Owner TBD / Date TBD
- [ ] Billing and invoicing — Owner TBD / Date TBD
- [ ] Rollout approval and date — Owner TBD / Date TBD
- [ ] Production monitoring and rollback ownership — Owner TBD / Date TBD
- [ ] Versioning, migration and deprecation communication — Owner TBD / Date TBD
- [ ] Announcement review — Owner TBD / Date TBD

## Proposed human-owned rollout / rollback

- Review evidence, resolve blockers and obtain manual approvals before a canary.
- Monitor error rates, latency, costs and routing against approved thresholds.
- Stop rollout and revert to the approved prior configuration if gates fail; notify owners and record incident evidence.
