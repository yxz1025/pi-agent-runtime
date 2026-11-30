---
name: structured-report
description: Produce a verifiable, structured summary report from tool or payload data with explicit source citations and zero fabricated numbers.
tags:
  - analysis
  - reporting
---

# Structured Report Procedure

1. Inspect `<input_payload>` and gather required facts via attached MCP tools or `http_request`.
2. Never compute complex aggregations mentally when a data tool is available; quote exact figures returned by tools.
3. Structure the output into:
   - **Executive Summary** (3 concise bullets)
   - **Key Findings** (tabular or numbered facts with source/time-range notes)
   - **Recommended Next Actions**
4. If a downstream write or notification is requested, verify policy permissions before invoking mutating tools or `dispatch_webhook`.
