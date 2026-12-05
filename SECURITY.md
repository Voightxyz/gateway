# Security policy

## Supported versions

Security fixes go into the latest release on npm.

| Version | Supported |
|---|---|
| 0.1.x (latest) | Yes |
| Older | No |

## Reporting a vulnerability

Please do not open a public issue. Email **team@voight.xyz** with "Security" in the subject, and include:

- the version of `@voightxyz/gateway`,
- what an attacker can do, and the steps to reproduce it,
- any logs or requests that show it, with your keys removed.

We will confirm we received your report, keep you updated while we work on a fix, and credit you in the release notes if you wish.

## Scope

In scope:

- Upstream keys leaking to clients, logs or other upstreams.
- Getting past `--auth-token-env`.
- Requests that make the gateway send something to an upstream the operator did not configure.
- Prompts or answers written to disk or logs: the gateway keeps them only in memory.

Out of scope:

- Running the gateway on a public address without `--auth-token-env`. The README warns that anyone who reaches it then spends your keys.
- Problems in the upstream providers or model servers themselves.
- The hosted Voight Gateway service: report those to the same address, but they are handled outside this repository.
