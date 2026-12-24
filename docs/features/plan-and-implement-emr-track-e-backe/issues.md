# Feature Issues: Plan and implement EMR Track E: Backend PDF E...

- [RESOLVED] [MEDIUM] `[feat:plan-and-implement-emr-track-e-backe:65e0615b]` (Phase 1): render_patient_chart_pdf (~350 lines) and render_prescription_pdf (~200 lines) inline multiple report sections in long functions.
- [RESOLVED] [LOW] `[feat:plan-and-implement-emr-track-e-backe:a1024610]` (Phase 1): ensure_unicode_fonts_registered() calls pdfmetrics.registerFontFamily() on every invocation even after both fonts are already registered.
- [RESOLVED] [LOW] `[feat:plan-and-implement-emr-track-e-backe:5fd3d4aa]` (Phase 1): Minor test hygiene/assertion gaps: reset_storage() is not in try/finally, and medicine sort_order ordering is not explicitly asserted.
- [RESOLVED] [MEDIUM] `[feat:plan-and-implement-emr-track-e-backe:8346340b]` (Phase 3): printPdfBlob revokes the blob URL and removes the hidden iframe after a fixed 1000ms timeout (which can prematurely interrupt non-blocking print previews or fallback tabs), and handleAction lacks an unmount guard if the component unmounts while fetchPdf is still in flight.
- [RESOLVED] [LOW] `[feat:plan-and-implement-emr-track-e-backe:2f1ecfd5]` (Phase 3): PrescriptionPrintControls.tsx is 284 lines, slightly over the Phase 3 plan target of < 260 lines.
- [OPEN] [HIGH] `[feat:plan-and-implement-emr-track-e-backe:4c420ac5]` (Phase 3): Observed failing test not reported by QA: npm test
- [OPEN] [HIGH] `[feat:plan-and-implement-emr-track-e-backe:3f84dab2]` (Phase 3): Observed failing test not reported by QA: tests/core/test_phase6_ops_and_dr.py::test_k6_multi_scenario_smoke_run
