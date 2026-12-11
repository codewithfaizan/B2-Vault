"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { FieldError, fieldError, Spinner } from "@/components/app/page";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PASSWORD_MIN } from "@/contracts/auth";
import { api, errorMessage } from "@/lib/api";

function safeNext(next: string | null): string {
  // Only same-site relative paths (prevents open redirects).
  return next && next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\")
    ? next
    : "/dashboard";
}

export function AuthForm({ mode }: { mode: "login" | "register" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<unknown>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setPending(true);
    setError(null);
    try {
      await api(`/api/auth/${mode}`, {
        body: {
          email: String(f.get("email") ?? ""),
          password: String(f.get("password") ?? ""),
          ...(mode === "register" ? { displayName: String(f.get("displayName") ?? "") } : {}),
        },
      });
      router.replace(mode === "register" ? "/onboarding" : safeNext(params.get("next")));
      router.refresh();
    } catch (err) {
      setError(err);
      setPending(false);
    }
  }

  const register = mode === "register";
  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-xl">{register ? "Create your account" : "Sign in"}</CardTitle>
        <CardDescription>
          {register
            ? "Your workspace and files stay in this app's database."
            : "Welcome back to your study workspace."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
          {register ? (
            <div className="flex flex-col gap-2">
              <Label htmlFor="displayName">Your name</Label>
              <Input id="displayName" name="displayName" autoComplete="name" required maxLength={80} />
              <FieldError message={fieldError(error, "displayName")} />
            </div>
          ) : null}
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" autoComplete="email" required />
            <FieldError message={fieldError(error, "email")} />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              name="password"
              type="password"
              autoComplete={register ? "new-password" : "current-password"}
              required
              minLength={register ? PASSWORD_MIN : 1}
              aria-describedby={register ? "password-hint" : undefined}
            />
            {register ? (
              <p id="password-hint" className="text-xs text-muted-foreground">
                At least {PASSWORD_MIN} characters.
              </p>
            ) : null}
            <FieldError message={fieldError(error, "password")} />
          </div>
          {error &&
          !fieldError(error, "email") &&
          !fieldError(error, "password") &&
          !fieldError(error, "displayName") ? (
            <Alert variant="destructive">
              <AlertDescription>{errorMessage(error)}</AlertDescription>
            </Alert>
          ) : null}
          <Button type="submit" disabled={pending}>
            {pending ? <Spinner /> : null}
            {register ? "Create account" : "Sign in"}
          </Button>
        </form>
        <p className="mt-4 text-center text-sm text-muted-foreground">
          {register ? (
            <>
              Already have an account?{" "}
              <Link className="text-primary underline" href="/login">
                Sign in
              </Link>
            </>
          ) : (
            <>
              New here?{" "}
              <Link className="text-primary underline" href="/register">
                Create an account
              </Link>
            </>
          )}
        </p>
      </CardContent>
    </Card>
  );
}
