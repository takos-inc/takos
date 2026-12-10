# Third-party Dependency Inventory

Summary of notable copyleft and dual-licensed dependencies tracked across the Takos ecosystem.

| Dependency | License (SPDX) | Usage & Boundary Notes |
| --- | --- | --- |
| `Hyperformula` | `GPL-3.0-only` | Spreadsheet formula engine used in `takos-office` (separate app boundary) |
| `@img/sharp-libvips` | `LGPL-3.0-or-later` | Native image processing shared library (dynamically linked where used) |
| `jszip` | `MIT OR GPL-3.0-or-later` | Zip archive generation/parsing (consumed under the MIT license option) |

Run `bun run validate:dependency-security:offline` to check lockfile dependency hygiene in `takos`.
