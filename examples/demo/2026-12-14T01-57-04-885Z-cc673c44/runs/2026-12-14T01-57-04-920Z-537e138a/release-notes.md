# Release notes — DRAFT / UNPUBLISHED

**SYNTHETIC DEMO — NOT LIVE BENCHMARK DATA**

Model: example/launch-model. Snapshot: 2026-12-14T01:57:04.909Z. Advisory verdict: READY. No actual launch or provider onboarding is implied.

## example-provider

Advertised tools: yes; strict schema: yes. Tool mode: forced. Tested checks: metadata, chat.basic, stream.basic, tools.call, tools.roundtrip, structured.schema, quality.q01, quality.q02, quality.q03, quality.q04, quality.q05, quality.q06, quality.q07, quality.q08, performance.warmup, performance.sample.

Price snapshot (USD/token prompt/completion; request fee USD/request):

- example-provider: {"prompt":"0.000001","completion":"0.000002","request":"0"}

Observed p95 elapsed: 1200 ms, n=10; p95 first text: 400 ms. Small synthetic task suite and gateway timing do not establish production performance.

Unresolved: Manual approvals remain outstanding. Breaking changes: not assessed here; see comparison if available.

