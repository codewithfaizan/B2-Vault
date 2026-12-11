import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { POST as consentRoute } from "@/app/api/ai/consent/route";
import { POST as messagesRoute } from "@/app/api/chat/threads/[id]/messages/route";
import {
  DELETE as deleteRoute,
  GET as threadRoute,
  PATCH as renameRoute,
} from "@/app/api/chat/threads/[id]/route";
import { GET as listRoute, POST as createRoute } from "@/app/api/chat/threads/route";
import { AI_CONSENT_VERSION } from "@/contracts/ai";
import type { ChatThreadDetailDto, ChatThreadDto, PostMessageResultDto } from "@/contracts/chat";
import { MockProvider } from "@/server/ai/mock";
import { setAiProviderForTesting } from "@/server/ai/provider";
import type { ProviderRequest } from "@/server/ai/types";
import { getDb } from "@/server/db/client";
import { call } from "../helpers/api";
import { processQueue, uploadFile } from "../helpers/documents";
import { createTestExam, createTestUser, type TestUser } from "../helpers/factories";

type Ok<T> = { data: T };
type Err = { error: { code: string } };

const NOTES = `# Thermodynamics

## Entropy
Entropy measures the disorder of a system. In an isolated system entropy never decreases.

## Heat engines
A heat engine converts heat into work. Its efficiency is limited by the Carnot efficiency.
`;

beforeEach(async () => {
  await getDb().aIRequest.deleteMany({});
});
afterEach(() => setAiProviderForTesting(undefined));

async function setup(prefix: string, { consent = true } = {}) {
  const u = await createTestUser(prefix);
  const exam = await createTestExam(u.id);
  await uploadFile(u.cookie, "thermo.md", new TextEncoder().encode(NOTES), {
    kind: "NOTES",
    examId: exam.id,
  });
  await processQueue();
  if (consent)
    await call(consentRoute, { method: "POST", cookie: u.cookie, body: { version: AI_CONSENT_VERSION } });
  const t = await call<Ok<ChatThreadDto>>(createRoute, {
    method: "POST",
    cookie: u.cookie,
    body: { examId: exam.id },
  });
  expect(t.status).toBe(201);
  return { u, exam, thread: t.body.data };
}

const post = (u: TestUser, threadId: string, content: string) =>
  call<Ok<PostMessageResultDto> & Err>(messagesRoute, {
    method: "POST",
    cookie: u.cookie,
    params: { id: threadId },
    body: { content },
  });

class RecordingProvider extends MockProvider {
  prompts: string[] = [];
  override async generate(req: ProviderRequest, opts: { signal: AbortSignal; timeoutMs: number }) {
    this.prompts.push(req.prompt);
    return super.generate(req, opts);
  }
}

describe("grounded chat (FR-008)", () => {
  it("requires consent before storing or sending anything", async () => {
    const { u, thread } = await setup("chat-consent", { consent: false });
    const r = await post(u, thread.id, "What is entropy?");
    expect(r.status).toBe(403);
    expect(r.body.error.code).toBe("AI_CONSENT_REQUIRED");
    expect(await getDb().chatMessage.count({ where: { threadId: thread.id } })).toBe(0);
  });

  it("persists grounded answers with verified citations and passes recent turns as context", async () => {
    const { u, thread } = await setup("chat-grounded");
    const provider = new RecordingProvider("normal");
    setAiProviderForTesting(provider);

    const r = await post(u, thread.id, "What is entropy?");
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    const a = r.body.data.assistantMessage;
    expect(a).toMatchObject({ role: "ASSISTANT", status: "COMPLETE", grounding: "grounded" });
    expect(a.citations[0]).toMatchObject({ documentTitle: "thermo", quoteVerified: true });

    const follow = await post(u, thread.id, "Can it decrease?");
    expect(follow.status).toBe(201);
    expect(provider.prompts).toHaveLength(2);
    expect(provider.prompts[0]).not.toContain("conversation so far");
    expect(provider.prompts[1]).toContain("conversation so far");
    expect(provider.prompts[1]).toContain("Learner: What is entropy?");

    const t = await call<Ok<ChatThreadDetailDto>>(threadRoute, {
      cookie: u.cookie,
      params: { id: thread.id },
    });
    expect(t.body.data.title).toBe("What is entropy?");
    expect(t.body.data.messages.map((m) => m.role)).toEqual(["USER", "ASSISTANT", "USER", "ASSISTANT"]);
    expect(t.body.data.messages[1]!.citations).toEqual(a.citations); // citations persisted
  });

  it("answers honestly without AI when nothing relevant is in the material", async () => {
    const { u, thread } = await setup("chat-nothing");
    const r = await post(u, thread.id, "Explain photosynthesis in plants");
    expect(r.body.data.assistantMessage).toMatchObject({ grounding: "insufficient_context", citations: [] });
    expect(await getDb().aIRequest.count()).toBe(0);
  });

  it("stores a FAILED reply with relevant passages when the AI quota is exhausted (no fallback provider)", async () => {
    const { u, thread } = await setup("chat-quota");
    setAiProviderForTesting(new MockProvider("quota_exhausted"));
    const r = await post(u, thread.id, "What limits heat engine efficiency?");
    expect(r.status).toBe(201);
    const a = r.body.data.assistantMessage;
    expect(a).toMatchObject({ status: "FAILED", grounding: "unavailable", errorCode: "AI_QUOTA_EXHAUSTED" });
    expect(a.citations.length).toBeGreaterThan(0);
    expect(a.citations[0]!.quote).toMatch(/heat engine/i);
  });

  it("lists, renames and deletes threads; other users get 404", async () => {
    const { u, thread } = await setup("chat-crud");
    const other = await createTestUser("chat-intruder");
    expect((await call(threadRoute, { cookie: other.cookie, params: { id: thread.id } })).status).toBe(404);
    expect((await post(other, thread.id, "hello there")).status).toBe(404);
    expect(
      (await call(deleteRoute, { method: "DELETE", cookie: other.cookie, params: { id: thread.id } })).status,
    ).toBe(404);

    const renamed = await call<Ok<ChatThreadDto>>(renameRoute, {
      method: "PATCH",
      cookie: u.cookie,
      params: { id: thread.id },
      body: { title: "Thermo questions" },
    });
    expect(renamed.body.data.title).toBe("Thermo questions");
    const list = await call<Ok<ChatThreadDto[]>>(listRoute, { cookie: u.cookie });
    expect(list.body.data.map((t) => t.id)).toEqual([thread.id]);
    expect(
      (await call(deleteRoute, { method: "DELETE", cookie: u.cookie, params: { id: thread.id } })).status,
    ).toBe(204);
    expect((await call<Ok<ChatThreadDto[]>>(listRoute, { cookie: u.cookie })).body.data).toEqual([]);
  });
});
