# MAC-PROXY-GATE: the macOS network check is required

## Summary
- **The CI step fails the job now** (no `continue-on-error`). It passes only if all three cases of `examples/webrtc_probe.rs` exit 0.
- **`--no-constructors`:** a document passes with no constructor and 0 bytes on every channel if at least one channel of its control sent something. If the control sent nothing at all, that is not measured, and the step fails.
- **`--dead-proxy`:** on macOS the page, the card, its image and its sound are judged. Connections to the runner's own address are printed only. On Linux the links are still judged.
- **`--far <address> --packets <file>`:** the probe reads the capture itself. On ports 80 and 443 there must be no direct SYN packet, the control must have sent some, and the proxy must have been asked for the address with a CONNECT at least once.
- **A capture that stopped early doesn't pass:** at the end the probe connects to a third address itself, and that packet must be in the file.

Exit codes are unchanged: 1 not measured, 3 the run failed, 4 a check failed.
