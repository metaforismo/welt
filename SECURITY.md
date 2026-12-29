# Security policy

## Reporting a vulnerability

Report security issues through GitHub private security advisories on this repository:
https://github.com/metaforismo/welt/security/advisories/new

Do not open a public issue or pull request for an unpatched vulnerability. Include a minimal reproduction, the affected package or path, and the expected versus actual behavior.

## Supported versions

Welt is currently in pre-release development (`0.1.0`, not released yet). Security fixes land on `main`.

## Scope

In scope:

- Server request handling in `packages/welt/src/server/` (open redirects, path traversal, CSRF, header or cookie injection, body limits, session signing).
- Client/server isolation and secret exposure (`loader`, `action`, `*.server.*`, non-`PUBLIC_` environment variables).
- Local tooling exposure (`welt drive` socket permissions, `.welt/dev.json`, `welt mcp` untrusted page data framing).
- Update verification in `hosts/ios/Sources/WeltHost/Updater.swift` and `packages/welt/src/native/ota.ts`.
- Native bridge safety in `hosts/ios/` (SQLite parameter binding, storage path confinement, binary commit protocol bounds).

Out of scope:

- Issues that require physical control of the host machine or modifying your own local configuration.
- Bugs in upstream dependencies that should be reported directly to those projects.
