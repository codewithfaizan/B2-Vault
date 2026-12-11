# ADR-0006: First-party email/password authentication with database sessions

- Status: Accepted (2026-11-28)

## Context

Ownership checks are needed from Phase 2. The app is personal and local-first; the preview must not be usable by strangers (Gemini quota, private documents). External identity providers would need extra credentials and network access in local mode.

## Decision

- Passwords: Node `crypto.scrypt` (N=2^15, r=8, p=1, 16-byte salt, 64-byte key), compared with `timingSafeEqual`. Minimum length 10.
- Sessions: 32-byte random token in an `HttpOnly; SameSite=Lax; Secure (non-local); Path=/` cookie. Only `sha256(token)` is stored. 30-day sliding expiry (refreshed when older than 1 day). Logout deletes the row.
- CSRF: `SameSite=Lax` plus a same-origin `Origin` check on every non-GET API request.
- Brute force: more than 10 failed logins per email in 15 minutes → `RATE_LIMITED` (counted from audit events).
- Registration: open in `local` / `test`. In `preview` / `production`, only addresses in `ALLOWED_REGISTRATION_EMAILS` may register.
- `proxy.ts` redirects unauthenticated page requests to `/login` (cookie-presence check only). Real validation happens server-side in every request.

## Consequences

- No external dependency; works offline; fully testable.
  − No OAuth/SSO or password reset email in MVP (single-user; documented in the runbook how to reset via script).
