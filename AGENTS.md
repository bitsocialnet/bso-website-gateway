# AGENTS.md

## Package Manager

npm

## Commands

- `npm test` - run the tests (vitest)
- `npm run typecheck` - type-check with `tsc --noEmit`
- `npm run build` - compile to `dist/`
- `npm start` - build and run the gateway (reads env vars, see `.env.example`)
- `npm run contenthash -- <cid> [name.bso]` - print the `setContenthash` arguments for a site

## Spec

[BSIP-21](https://bsips.bitsocial.net/bsip-21) is the source of truth. Where this code and the BSIP
differ, the BSIP wins; fix the code or propose a BSIP change, never diverge silently. The registry
is [BSIP-13](https://bsips.bitsocial.net/bsip-13), source in bitsocialnet/bso-names.

## Conventions

- ESM only, Node >= 22, `strict` TypeScript.
- Exact dependency versions, no `^` or `~`.
- Keep dependencies minimal: `node:http`, viem and multiformats. Kubo does IPFS retrieval and
  UnixFS; this service does name resolution, caching, header rewriting and status mapping.
- Only the `Host` header picks the site. Never read forwarded-host headers.
- Never forward the query string or `Accept` to Kubo; they would expose gateway API formats.
- Every change to resolution, caching or status codes needs a test in `test/`.
- After any change, run `npm test` and `npm run typecheck`.
