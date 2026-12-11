import { describe, expect, it } from "vitest";
import { POST as loginRoute } from "@/app/api/auth/login/route";
import { POST as logoutRoute } from "@/app/api/auth/logout/route";
import { GET as meRoute } from "@/app/api/auth/me/route";
import { POST as registerRoute } from "@/app/api/auth/register/route";
import { LOGIN_FAILURE_LIMIT, registrationAllowed } from "@/server/auth/service";
import { hashToken } from "@/server/auth/session";
import { getDb } from "@/server/db/client";
import { call, cookieFrom, uniqueEmail } from "../helpers/api";
import { createTestUser } from "../helpers/factories";

describe("authentication (FR-022)", () => {
  it("registers a user, sets a hardened session cookie and stores only the token hash", async () => {
    const email = uniqueEmail("reg");
    const res = await call<{ data: { email: string; aiConsent: { accepted: boolean } } }>(registerRoute, {
      method: "POST",
      body: { email: email.toUpperCase(), password: "correct-horse-battery", displayName: "Reg" },
    });
    expect(res.status).toBe(201);
    expect(res.body.data.email).toBe(email); // normalised to lowercase
    expect(res.body.data.aiConsent.accepted).toBe(false);
    const cookie = res.setCookies[0]!;
    expect(cookie).toMatch(/^paw_session=/);
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Lax/);
    const token = decodeURIComponent(cookie.split(";")[0]!.split("=")[1]!);
    const stored = await getDb().session.findMany({ where: { user: { email } } });
    expect(stored).toHaveLength(1);
    expect(stored[0]!.tokenHash).toBe(hashToken(token));
    expect(stored[0]!.tokenHash).not.toBe(token);
    const profile = await getDb().learnerProfile.findFirst({ where: { user: { email } } });
    expect(profile?.weekdayMinutes).toHaveLength(7);
  });

  it("rejects duplicate emails, short passwords and invalid emails", async () => {
    const user = await createTestUser("dup");
    const dup = await call<{ error: { code: string } }>(registerRoute, {
      method: "POST",
      body: { email: user.email, password: "correct-horse-battery", displayName: "x" },
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe("DUPLICATE");
    const weak = await call(registerRoute, {
      method: "POST",
      body: { email: uniqueEmail(), password: "short", displayName: "x" },
    });
    expect(weak.status).toBe(400);
    const badEmail = await call(registerRoute, {
      method: "POST",
      body: { email: "not-an-email", password: "correct-horse-battery", displayName: "x" },
    });
    expect(badEmail.status).toBe(400);
  });

  it("logs in with correct credentials and rejects wrong ones with a generic message", async () => {
    const user = await createTestUser("login");
    const ok = await call(loginRoute, {
      method: "POST",
      body: { email: user.email, password: "correct-horse-battery" },
    });
    expect(ok.status).toBe(200);
    const me = await call<{ data: { email: string } }>(meRoute, { cookie: cookieFrom(ok.setCookies) });
    expect(me.body.data.email).toBe(user.email);

    const wrong = await call<{ error: { message: string } }>(loginRoute, {
      method: "POST",
      body: { email: user.email, password: "wrong-password!!" },
    });
    const unknown = await call<{ error: { message: string } }>(loginRoute, {
      method: "POST",
      body: { email: uniqueEmail("ghost"), password: "whatever-password" },
    });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(wrong.body.error.message).toBe(unknown.body.error.message); // no account enumeration
  });

  it("throttles repeated failed logins per email", async () => {
    const user = await createTestUser("throttle");
    for (let i = 0; i < LOGIN_FAILURE_LIMIT; i++) {
      await call(loginRoute, { method: "POST", body: { email: user.email, password: "wrong-password!!" } });
    }
    const blocked = await call<{ error: { code: string } }>(loginRoute, {
      method: "POST",
      body: { email: user.email, password: "correct-horse-battery" },
    });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe("RATE_LIMITED");
  });

  it("logout invalidates the session server-side", async () => {
    const user = await createTestUser("logout");
    expect((await call(meRoute, { cookie: user.cookie })).status).toBe(200);
    const out = await call(logoutRoute, { method: "POST", cookie: user.cookie });
    expect(out.status).toBe(204);
    expect(out.setCookies.join()).toMatch(/Max-Age=0/);
    expect((await call(meRoute, { cookie: user.cookie })).status).toBe(401);
  });

  it("rejects expired sessions and unauthenticated requests", async () => {
    const user = await createTestUser("expired");
    await getDb().session.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const res = await call<{ error: { code: string } }>(meRoute, { cookie: user.cookie });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("UNAUTHENTICATED");
    expect(await getDb().session.count({ where: { userId: user.id } })).toBe(0); // cleaned up
    expect((await call(meRoute, {})).status).toBe(401);
    expect((await call(meRoute, { cookie: "paw_session=forged-token-value-123456789" })).status).toBe(401);
  });

  it("refreshes sliding expiry for sessions idle more than a day", async () => {
    const user = await createTestUser("sliding");
    await getDb().session.updateMany({
      where: { userId: user.id },
      data: { lastUsedAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    const res = await call(meRoute, { cookie: user.cookie });
    expect(res.status).toBe(200);
    expect(res.setCookies.join()).toMatch(/paw_session=/);
  });

  it("audits registration and failed logins without storing the email in clear text", async () => {
    const user = await createTestUser("audit");
    await call(loginRoute, { method: "POST", body: { email: user.email, password: "wrong-password!!" } });
    const events = await getDb().auditEvent.findMany({ where: { userId: user.id } });
    expect(events.map((e) => e.action)).toEqual(
      expect.arrayContaining(["auth.register", "auth.login_failed"]),
    );
    expect(JSON.stringify(events)).not.toContain(user.email);
  });
});

describe("registration allowlist", () => {
  it("is open locally, closed by default in deployed environments", () => {
    expect(registrationAllowed({ APP_ENV: "local", ALLOWED_REGISTRATION_EMAILS: [] }, "a@x.com")).toBe(true);
    expect(registrationAllowed({ APP_ENV: "preview", ALLOWED_REGISTRATION_EMAILS: [] }, "a@x.com")).toBe(
      false,
    );
    expect(
      registrationAllowed({ APP_ENV: "preview", ALLOWED_REGISTRATION_EMAILS: ["a@x.com"] }, "a@x.com"),
    ).toBe(true);
    expect(
      registrationAllowed({ APP_ENV: "local", ALLOWED_REGISTRATION_EMAILS: ["a@x.com"] }, "b@x.com"),
    ).toBe(false);
  });
});
