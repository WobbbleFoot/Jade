# FIX-NT-LOOKUP
## Summary
Owner answers applied: none relevant (A-… none indexed to this fix).
`Collection::get_notetype_by_name` no longer trims; lookup is exact (NFC only), still unicase (case-insensitive), matching Anki's `name = ? collate unicase`.
Test: `lookup_by_name_is_exact_with_edge_spaces`. Gates quick: G0 G1 (728) G8 PASS. Evidence: assets/FIX-NT-LOOKUP/.
