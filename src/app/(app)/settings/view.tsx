"use client";

import { useState } from "react";
import { Download, Pencil, Plus, Save, Trash2 } from "lucide-react";
import { AiStatusBadge, useAiConsent } from "@/components/app/ai";
import {
  EmptyState,
  ErrorState,
  FieldError,
  fieldError,
  LoadingState,
  PageBody,
  PageHeader,
  Spinner,
} from "@/components/app/page";
import { WeekdayMinutesInput } from "@/components/features/weekday-minutes";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { DELETE_CONFIRMATION, type AuditEventDto } from "@/contracts/account";
import type { MemoryItemDto } from "@/contracts/notes";
import type { ProfileDto } from "@/contracts/profile";
import { useApi } from "@/hooks/use-api";
import { api, errorMessage, withQuery } from "@/lib/api";

const CATEGORY_LABEL: Record<MemoryItemDto["category"], string> = {
  USER_PREFERENCE: "Preference",
  LEARNING_PROFILE: "Learning profile",
  LEARNING_HISTORY: "Learning history",
  PROJECT_CONTEXT: "Context",
  AGENT_HISTORY: "Assistant history",
};

function ProfileCard() {
  const profile = useApi<ProfileDto>("/api/profile");
  const [form, setForm] = useState<ProfileDto | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [saved, setSaved] = useState(false);
  const p = profile.data;
  if (p && !form) setForm(p);

  async function save() {
    if (!form) return;
    setSaving(true);
    setError(null);
    setSaved(false);
    try {
      const updated = await api<ProfileDto>("/api/profile", {
        method: "PATCH",
        body: {
          displayName: form.displayName,
          timezone: form.timezone,
          weekdayMinutes: form.weekdayMinutes,
          preferredSessionMinutes: form.preferredSessionMinutes,
          goals: form.goals,
        },
      });
      profile.setData(updated);
      setForm(updated);
      setSaved(true);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile & availability</CardTitle>
        <CardDescription>
          Your weekly study time drives every roadmap. Changing it does not alter existing plans until you
          re-plan.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ErrorState error={profile.error} onRetry={profile.reload} />
        {!form ? <LoadingState rows={2} /> : null}
        {form ? (
          <form
            className="flex flex-col gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="displayName">Display name</Label>
                <Input
                  id="displayName"
                  value={form.displayName}
                  maxLength={80}
                  required
                  onChange={(e) => setForm({ ...form, displayName: e.target.value })}
                />
                <FieldError message={fieldError(error, "displayName")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="email">Email</Label>
                <Input id="email" value={form.email} disabled />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="timezone">Timezone</Label>
                <div className="flex gap-2">
                  <Input
                    id="timezone"
                    value={form.timezone}
                    onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                    aria-describedby="tz-err"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setForm({ ...form, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone })
                    }
                  >
                    Detect
                  </Button>
                </div>
                <FieldError id="tz-err" message={fieldError(error, "timezone")} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="session">Preferred session length (minutes)</Label>
                <Input
                  id="session"
                  type="number"
                  min={10}
                  max={480}
                  value={form.preferredSessionMinutes}
                  onChange={(e) =>
                    setForm({ ...form, preferredSessionMinutes: Number(e.target.value) || 10 })
                  }
                />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">Minutes available per weekday</span>
              <WeekdayMinutesInput
                value={form.weekdayMinutes}
                onChange={(weekdayMinutes) => setForm({ ...form, weekdayMinutes })}
              />
              <FieldError message={fieldError(error, "weekdayMinutes")} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="goals">Goals</Label>
              <Textarea
                id="goals"
                value={form.goals}
                maxLength={2000}
                rows={3}
                onChange={(e) => setForm({ ...form, goals: e.target.value })}
              />
            </div>
            {error && !fieldError(error, "timezone") && !fieldError(error, "displayName") ? (
              <p className="text-sm text-destructive">{errorMessage(error)}</p>
            ) : null}
            <div className="flex items-center gap-3">
              <Button type="submit" disabled={saving}>
                {saving ? <Spinner /> : <Save aria-hidden />} Save profile
              </Button>
              {saved ? (
                <span role="status" className="text-sm text-muted-foreground">
                  Saved
                </span>
              ) : null}
            </div>
          </form>
        ) : null}
      </CardContent>
    </Card>
  );
}

function AiCard() {
  const { status, withConsent, dialog, reloadStatus } = useAiConsent();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(fn: () => Promise<string>) {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await fn());
      await reloadStatus();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      {dialog}
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          AI features <AiStatusBadge status={status} />
        </CardTitle>
        <CardDescription>
          Only the free Gemini tier is used. Planning, scoring of objective questions and all non-AI features
          work without it.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        {!status ? <LoadingState rows={1} /> : null}
        {status ? (
          <>
            {status.message ? <p className="text-muted-foreground">{status.message}</p> : null}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-muted-foreground">Provider</dt>
              <dd>
                {status.provider ? `${status.provider}${status.model ? ` · ${status.model}` : ""}` : "none"}
              </dd>
              <dt className="text-muted-foreground">Your requests (24 h)</dt>
              <dd>
                {status.usage.userRequests24h} / {status.usage.userDailyLimit}
              </dd>
              <dt className="text-muted-foreground">Consent</dt>
              <dd>
                {status.consent.accepted
                  ? `Given${status.consent.acceptedAt ? ` on ${new Date(status.consent.acceptedAt).toLocaleDateString()}` : ""} (v${status.consent.version})`
                  : "Not given — nothing personal is sent"}
              </dd>
              {status.retryAfter ? (
                <>
                  <dt className="text-muted-foreground">Retry after</dt>
                  <dd>{new Date(status.retryAfter).toLocaleTimeString()}</dd>
                </>
              ) : null}
            </dl>
            <div className="flex flex-wrap gap-2">
              {status.consent.accepted ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    run(async () => {
                      await api("/api/ai/consent", { method: "DELETE" });
                      return "Consent withdrawn. Your content is no longer sent to the AI provider.";
                    })
                  }
                >
                  Withdraw consent
                </Button>
              ) : (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => withConsent(() => setMessage("AI features enabled."))}
                >
                  Review and enable AI
                </Button>
              )}
              <Button
                variant="outline"
                disabled={busy || !status.available}
                onClick={() =>
                  run(async () => {
                    const r = await api<{ provider: string; model: string }>("/api/ai/test", {
                      method: "POST",
                    });
                    return `Connection OK (${r.provider} · ${r.model}). This used one request from the free quota.`;
                  })
                }
              >
                {busy ? <Spinner /> : null} Test connection
              </Button>
            </div>
          </>
        ) : null}
        {message ? <p role="status">{message}</p> : null}
        {error ? <p className="text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function MemoryCard() {
  const memory = useApi<MemoryItemDto[]>("/api/memory");
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function mutate(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      setEditing(null);
      setAdding(false);
      await memory.reload();
    } catch (e) {
      setError(e);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>What the assistant remembers</CardTitle>
        <CardDescription>
          Memory is explicit: everything stored about you is listed here and can be edited or deleted. Nothing
          else is kept between conversations.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorState error={memory.error} onRetry={memory.reload} />
        {memory.loading ? <LoadingState rows={2} /> : null}
        {memory.data && !memory.data.length && !adding ? <EmptyState title="Nothing remembered yet" /> : null}
        <ul className="flex flex-col gap-2">
          {memory.data?.map((m) => (
            <li key={m.id} className="rounded-lg border p-3 text-sm">
              {editing === m.id ? (
                <form
                  className="flex flex-col gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const value = String(new FormData(e.currentTarget).get("value") ?? "");
                    void mutate(() => api(`/api/memory/${m.id}`, { method: "PATCH", body: { value } }));
                  }}
                >
                  <Label htmlFor={`mem-${m.id}`}>{m.key}</Label>
                  <Textarea
                    id={`mem-${m.id}`}
                    name="value"
                    defaultValue={m.value}
                    maxLength={2000}
                    rows={3}
                    autoFocus
                  />
                  <div className="flex gap-2">
                    <Button size="sm" type="submit">
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(null)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">
                      {m.key}{" "}
                      <Badge variant="outline" className="ml-1">
                        {CATEGORY_LABEL[m.category]}
                      </Badge>
                      {m.source !== "USER" ? (
                        <Badge variant="secondary" className="ml-1">
                          by {m.source.toLowerCase()}
                        </Badge>
                      ) : null}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap text-muted-foreground">{m.value}</p>
                  </div>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Edit ${m.key}`}
                    onClick={() => setEditing(m.id)}
                  >
                    <Pencil />
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Delete ${m.key}`}
                    onClick={() => void mutate(() => api(`/api/memory/${m.id}`, { method: "DELETE" }))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
        {adding ? (
          <form
            className="flex flex-col gap-3 rounded-lg border p-3"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void mutate(() =>
                api("/api/memory", {
                  body: { category: f.get("category"), key: f.get("key"), value: f.get("value") },
                }),
              );
            }}
          >
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="mem-category">Category</Label>
                <NativeSelect id="mem-category" name="category" defaultValue="USER_PREFERENCE">
                  {(Object.keys(CATEGORY_LABEL) as Array<MemoryItemDto["category"]>).map((c) => (
                    <option key={c} value={c}>
                      {CATEGORY_LABEL[c]}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="mem-key">Name</Label>
                <Input
                  id="mem-key"
                  name="key"
                  required
                  maxLength={100}
                  placeholder="e.g. explanation style"
                />
                <FieldError message={fieldError(error, "key")} />
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="mem-value">Value</Label>
              <Textarea
                id="mem-value"
                name="value"
                required
                maxLength={2000}
                rows={2}
                placeholder="e.g. Short examples before theory"
              />
            </div>
            <div className="flex gap-2">
              <Button size="sm" type="submit">
                Remember
              </Button>
              <Button size="sm" variant="ghost" type="button" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div>
            <Button variant="outline" size="sm" onClick={() => setAdding(true)}>
              <Plus aria-hidden /> Add something to remember
            </Button>
          </div>
        )}
        {error && !fieldError(error, "key") ? (
          <p className="text-sm text-destructive">{errorMessage(error)}</p>
        ) : null}
      </CardContent>
    </Card>
  );
}

function ActivityCard() {
  const first = useApi<AuditEventDto[]>("/api/audit?limit=25");
  const [older, setOlder] = useState<AuditEventDto[]>([]);
  const [hasMore, setHasMore] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const items = [...(first.data ?? []), ...older];

  async function loadOlder() {
    const last = items.at(-1);
    if (!last) return;
    setLoadingMore(true);
    try {
      const page = await api<AuditEventDto[]>(withQuery("/api/audit", { limit: 25, before: last.createdAt }));
      setOlder((o) => [...o, ...page]);
      setHasMore(page.length === 25);
    } finally {
      setLoadingMore(false);
    }
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account activity</CardTitle>
        <CardDescription>
          Sign-ins, changes, exports and assistant actions on your account. Content is never logged.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ErrorState error={first.error} onRetry={first.reload} />
        {first.loading ? <LoadingState rows={2} /> : null}
        <ol className="flex flex-col divide-y text-sm">
          {items.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="w-44 shrink-0 text-xs text-muted-foreground">
                {new Date(e.createdAt).toLocaleString()}
              </span>
              <span className="font-mono text-xs">{e.action}</span>
              {e.actorType !== "USER" ? <Badge variant="secondary">{e.actorType.toLowerCase()}</Badge> : null}
              {e.resourceType ? (
                <span className="text-xs text-muted-foreground">{e.resourceType}</span>
              ) : null}
            </li>
          ))}
        </ol>
        {items.length >= 25 && hasMore ? (
          <div>
            <Button size="sm" variant="outline" onClick={() => void loadOlder()} disabled={loadingMore}>
              Older
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

function DataCard() {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api("/api/account", { method: "DELETE", body: { password, confirmation } });
      // Full page load so no client-side state of the deleted account survives.
      window.location.replace("/login");
    } catch (e) {
      setError(e);
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Your data</CardTitle>
        <CardDescription>
          Everything you store here belongs to you. Take it with you at any time.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-6">
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <a href="/api/account/export" download>
              <Download aria-hidden /> Download all my data
            </a>
          </Button>
          <Button asChild variant="outline">
            <a href="/api/export/obsidian" download>
              <Download aria-hidden /> Markdown / Obsidian export
            </a>
          </Button>
        </div>
        <Alert variant="destructive">
          <AlertTitle>Delete account</AlertTitle>
          <AlertDescription>
            <form
              className="mt-2 flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void remove();
              }}
            >
              <p>
                This permanently deletes your exams, plans, documents, notes, assessments, chats and memory.
                It cannot be undone. Download your data first if you want to keep it.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="del-password">Password</Label>
                  <Input
                    id="del-password"
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="del-confirm">Type “{DELETE_CONFIRMATION}”</Label>
                  <Input
                    id="del-confirm"
                    value={confirmation}
                    onChange={(e) => setConfirmation(e.target.value)}
                    required
                  />
                </div>
              </div>
              {error ? <p className="text-sm">{errorMessage(error)}</p> : null}
              <div>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={busy || !password || confirmation !== DELETE_CONFIRMATION}
                >
                  {busy ? <Spinner /> : <Trash2 aria-hidden />} Delete my account permanently
                </Button>
              </div>
            </form>
          </AlertDescription>
        </Alert>
      </CardContent>
    </Card>
  );
}

export function SettingsView() {
  return (
    <PageBody className="max-w-4xl">
      <PageHeader title="Settings" description="Profile, AI, memory, activity and your data." />
      <ProfileCard />
      <AiCard />
      <MemoryCard />
      <ActivityCard />
      <DataCard />
    </PageBody>
  );
}
