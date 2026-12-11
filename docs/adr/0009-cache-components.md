# ADR-0009: Keep Next.js 16 Cache Components enabled

- Status: Accepted (2026-11-28)

## Context

`create-next-app@16.4.6` enables `cacheComponents` and `partialPrefetching`. The Next docs state both "will be enabled everywhere in the next major release". The app is almost entirely per-user dynamic data.

## Decision

Keep `cacheComponents: true`. Rules:

- Authenticated pages read the session inside `<Suspense>` (route-group `loading.tsx` and explicit boundaries); the shell prerenders.
- No `runtime` or `dynamic` route segment exports (incompatible with Cache Components).
- Route handlers that must never prerender (health) call `await connection()`.
- User data is not put into `use cache` scopes (privacy; small scale makes caching unnecessary).

## Consequences

- Forward compatible with Next 17. − Every page that reads cookies needs a Suspense boundary (enforced by build errors).
