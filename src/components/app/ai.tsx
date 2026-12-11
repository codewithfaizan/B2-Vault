"use client";

import { useCallback, useRef, useState } from "react";
import { Sparkles, TriangleAlert } from "lucide-react";
import { AI_CONSENT_VERSION, AI_DISCLOSURE, type AiStatusDto } from "@/contracts/ai";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApi } from "@/hooks/use-api";
import { api, ApiError, errorMessage } from "@/lib/api";

export function useAiStatus() {
  return useApi<AiStatusDto>("/api/ai/status");
}

const STATE_LABEL: Record<AiStatusDto["state"], string> = {
  available: "AI available",
  disabled: "AI turned off",
  not_configured: "AI not configured",
  policy_violation: "AI blocked by policy",
  quota_exhausted: "Free quota used up",
  rate_limited: "AI rate limited",
};

export function AiStatusBadge({ status }: { status: AiStatusDto | undefined }) {
  if (!status) return null;
  return (
    <Badge variant={status.available ? "success" : "warning"} title={status.message ?? undefined}>
      <Sparkles aria-hidden />
      {STATE_LABEL[status.state]}
      {status.provider === "mock" ? " (mock)" : ""}
    </Badge>
  );
}

/** Shown when an AI action failed with a controlled "AI unavailable" error. */
export function AiUnavailableNotice({ error }: { error: unknown }) {
  if (!(error instanceof ApiError) || !error.code.startsWith("AI_")) return null;
  return (
    <Alert variant="warning">
      <TriangleAlert aria-hidden />
      <AlertTitle>AI is unavailable right now</AlertTitle>
      <AlertDescription>
        {error.message} Everything else keeps working; you can use the non-AI option or try again later.
      </AlertDescription>
    </Alert>
  );
}

/**
 * First-use disclosure. `withConsent(fn)` runs `fn` immediately when consent was given, otherwise
 * shows the disclosure and runs `fn` only after the learner accepts. Nothing is sent before that.
 */
export function useAiConsent() {
  const { data: status, reload, setData } = useAiStatus();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const after = useRef<(() => void) | null>(null);

  const withConsent = useCallback(
    (fn: () => void) => {
      if (status?.consent.accepted) return fn();
      after.current = fn;
      setError(null);
      setOpen(true);
    },
    [status],
  );

  async function accept() {
    setPending(true);
    setError(null);
    try {
      await api("/api/ai/consent", { body: { version: AI_CONSENT_VERSION } });
      if (status)
        setData({
          ...status,
          consent: { ...status.consent, accepted: true, acceptedAt: new Date().toISOString() },
        });
      await reload();
      setOpen(false);
      const fn = after.current;
      after.current = null;
      fn?.();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setPending(false);
    }
  }

  const dialog = (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{AI_DISCLOSURE.title}</DialogTitle>
          <DialogDescription>
            Please read this before any of your content is sent to Gemini.
          </DialogDescription>
        </DialogHeader>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-sm">
          {AI_DISCLOSURE.points.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
        {error ? <p className="text-sm text-destructive">{error}</p> : null}
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Not now
          </Button>
          <Button onClick={accept} disabled={pending}>
            I understand — enable AI features
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );

  return { status, withConsent, dialog, reloadStatus: reload };
}
