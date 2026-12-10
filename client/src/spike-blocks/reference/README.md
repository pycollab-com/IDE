# SPIKE reference corpus

This directory contains distributable, machine-readable observations derived from clean-room measurement of a frozen official SPIKE reference. Raw official screenshots, video, network captures, bundles, logos, fonts, sounds, and artwork must remain under the ignored `client/.spike-reference-artifacts/` directory and must not be committed.

## Evidence policy

- A parity row is `verified` only when it names one or more private evidence IDs with hashes and the observation has been independently reproduced.
- `observed` means primary evidence exists but independent verification is incomplete.
- `deviation` means the official behavior is known and PyCollab intentionally or temporarily differs.
- `missing-evidence` means no parity claim is permitted.
- Support classes are `hub-native`, `host-assisted`, or `unsupported`.
- Missing host-assisted infrastructure must fail explicitly; it must never silently no-op.
- Clean-room production assets must include provenance records independent of official artwork.

The initial `v1/reference-matrix.json` deliberately records an evidence gap rather than inventing modes, blocks, measurements, or runtime semantics before a successful frozen capture.
