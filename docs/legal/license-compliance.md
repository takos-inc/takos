# License Compliance

## First-party License Inventory

| Repository | License (SPDX) |
| --- | --- |
| `takos` | `AGPL-3.0-only` |
| `takos-agent-engine` | `MIT` |
| `takosumi` | `AGPL-3.0-only` |
| `takosumi-private` | Proprietary (internal operations) |

## REUSE / SPDX Baseline

- Package manifests (`package.json`, `Cargo.toml`) declare explicit SPDX license expressions (`AGPL-3.0-only`, `GPL-3.0-only`, `MIT`, etc.).
- Third-party dependency licenses are inventoried in [Third-party Dependency Inventory](/legal/third-party-license-inventory).
- Ecosystem compliance checks run via `bun run check:license-compliance` in `takos-control`.
