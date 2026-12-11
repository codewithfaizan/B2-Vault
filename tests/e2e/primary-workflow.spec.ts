import { expect, test, type Page } from "@playwright/test";

/**
 * The primary learner workflow, end to end in a real browser:
 * register → exam → syllabus → upload notes → roadmap → agenda → assessment → analytics →
 * grounded Q&A with consent → notes + Obsidian export → agent workflow → memory → delete account.
 */

const NOTES = `# Thermodynamics

## Entropy
Entropy measures the disorder of a system. In an isolated system entropy never decreases.

## Heat engines
A heat engine converts heat into work. Its efficiency is limited by the Carnot efficiency.
`;

function inDays(n: number) {
  return new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);
}

function nav(page: Page, name: string) {
  return page
    .getByRole("navigation", { name: "Main" })
    .getByRole("link", { name, exact: true })
    .first()
    .click();
}

async function noConsoleErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return () => expect(errors, "uncaught page errors").toEqual([]);
}

test("a learner can plan, study, test, ask, export and leave", async ({ page }) => {
  const assertNoErrors = await noConsoleErrors(page);
  const email = `e2e-${Date.now()}@example.com`;
  const password = "correct-horse-battery";

  await test.step("register", async () => {
    await page.goto("/register");
    await page.getByLabel("Your name").fill("E2E Learner");
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create account" }).click();
    await expect(page).toHaveURL(/\/onboarding/);
  });

  await test.step("create an exam", async () => {
    await page.getByLabel("Exam name").fill("Physics Finals");
    await page.getByLabel("Exam date").fill(inDays(30));
    await page.getByRole("button", { name: "Create exam" }).click();
    await expect(page).toHaveURL(/\/exams\/[0-9a-f-]{36}\?tab=syllabus/);
  });

  await test.step("build the syllabus", async () => {
    await page.locator("#subject-name").fill("Thermodynamics");
    await page.getByRole("button", { name: "Add subject" }).click();
    for (const t of ["Entropy", "Heat engines"]) {
      await page.getByPlaceholder("Add a topic").fill(t);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByText(t, { exact: true }).first()).toBeVisible();
    }
  });

  await test.step("upload study notes", async () => {
    await page.getByRole("tab", { name: "Documents" }).click();
    await page
      .locator("#file")
      .setInputFiles({ name: "thermo.md", mimeType: "text/markdown", buffer: Buffer.from(NOTES) });
    await page.getByRole("button", { name: "Upload", exact: true }).click();
    await expect(page.getByText("Ready", { exact: true })).toBeVisible({ timeout: 60_000 });
  });

  await test.step("generate the roadmap", async () => {
    await page.getByRole("tab", { name: "Roadmap" }).click();
    await page.getByRole("button", { name: "Generate roadmap" }).click();
    await expect(page.getByRole("button", { name: "Regenerate roadmap" })).toBeVisible();
  });

  await test.step("tick off a task on the agenda", async () => {
    await nav(page, "Today");
    await page.getByRole("button", { name: "Next 7 days" }).click();
    const first = page.getByRole("checkbox", { name: /^Mark ".+" as done$/ }).first();
    await expect(first).toBeVisible();
    const label = (await first.getAttribute("aria-label"))!;
    // Controlled checkbox: it flips once the server confirms.
    await first.click();
    await expect(
      page.getByRole("checkbox", { name: label.replace(/as done$/, "as not done") }),
    ).toBeChecked();
  });

  await test.step("take an assessment", async () => {
    await nav(page, "Exams");
    await page
      .getByRole("link", { name: /Physics Finals/ })
      .first()
      .click();
    await page.getByRole("tab", { name: "Assessments" }).click();
    await page.getByRole("button", { name: "Generate (no AI)" }).click();
    await expect(page).toHaveURL(/\/assessments\/[0-9a-f-]{36}/);
    await expect(page.getByText("Question 1", { exact: true })).toBeVisible();
    // Multiple choice and/or written questions, depending on the material.
    const groups = page.locator("fieldset:has(input[type=radio])");
    for (let i = 0; i < (await groups.count()); i++)
      await groups.nth(i).locator("input[type=radio]").first().check();
    for (const box of await page.getByRole("textbox", { name: /^Answer to question/ }).all())
      await box.fill("Entropy measures disorder and never decreases in an isolated system.");
    await page
      .getByRole("button", { name: /^Submit/ })
      .first()
      .click();
    await expect(page.getByRole("button", { name: /Retake/i })).toBeVisible();
    // Written answers without AI are scored by the learner against the rubric.
    const save = page.getByRole("button", { name: "Save my score" });
    while ((await save.count()) > 0) {
      const before = await save.count();
      await page.locator("input[type=number]").first().fill("1");
      await save.first().click();
      await expect(save).toHaveCount(before - 1);
    }
    await expect(page.getByText(/\d+(\.\d+)? \/ \d+/).first()).toBeVisible();
  });

  await test.step("see analytics", async () => {
    await nav(page, "Analytics");
    await expect(page.getByRole("heading", { name: "Analytics" })).toBeVisible();
    await expect(page.getByText(/Thermodynamics/).first()).toBeVisible();
  });

  await test.step("ask the notes, after explicit AI consent", async () => {
    await nav(page, "Ask your notes");
    await page.getByLabel("Your question").fill("What does entropy measure?");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("button", { name: /I understand/ }).click();
    await expect(page.getByText(/Grounded in your documents|Not enough in your documents/)).toBeVisible();
    await expect(page.getByRole("link", { name: /\[1\] thermo/ }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: /^What does entropy measure/ })).toBeVisible();
  });

  await test.step("write a note and export to Obsidian", async () => {
    await nav(page, "Notes");
    await page.getByRole("button", { name: "New note" }).click();
    await expect(page).toHaveURL(/\/notes\/[0-9a-f-]{36}/);
    await page.getByLabel("Title").fill("Entropy summary");
    await page.getByLabel("Body (Markdown)").fill("# Entropy\n\nNever decreases. See [[Heat engines]].");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "All notes" }).click();
    await expect(page.getByRole("link", { name: /Entropy summary/ })).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("link", { name: "Download .zip" }).click();
    expect((await download).suggestedFilename()).toMatch(/^study-workspace-markdown-.+\.zip$/);
  });

  await test.step("run an agent workflow", async () => {
    await nav(page, "Agent & jobs");
    await expect(page.locator("#wf-exam")).toHaveValue(/[0-9a-f-]{36}/);
    await page.getByRole("button", { name: "Start" }).click();
    const open = page.getByRole("link", { name: "Open note" }).first();
    await expect(open).toBeVisible({ timeout: 60_000 });
    await open.click();
    await expect(page.getByLabel("Title")).toHaveValue(/Weekly summary/);
  });

  await test.step("manage memory and see activity", async () => {
    await nav(page, "Settings");
    await page.getByRole("button", { name: "Add something to remember" }).click();
    await page.locator("#mem-key").fill("explanation style");
    await page.locator("#mem-value").fill("Short examples first");
    await page.getByRole("button", { name: "Remember" }).click();
    await expect(page.getByText("Short examples first")).toBeVisible();
    await expect(page.getByText("auth.register")).toBeVisible();
  });

  await test.step("sign out and back in", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await expect(page).toHaveURL(/\/login/);
    // No screen of the signed-out user survives in the page (client router cache is discarded).
    await expect(page.locator("#del-password, #mem-key, #chat-input")).toHaveCount(0);
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(page).toHaveURL(/\/dashboard/);
  });

  await test.step("delete the account", async () => {
    await page.goto("/settings");
    await page.locator("#del-password").fill(password);
    await page.getByLabel(/^Type/).fill("DELETE MY ACCOUNT");
    await page.getByRole("button", { name: "Delete my account permanently" }).click();
    await expect(page).toHaveURL(/\/login/);
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login/);
  });

  assertNoErrors();
});

test("pages are protected and keyboard-reachable", async ({ page }) => {
  await page.goto("/notes");
  await expect(page).toHaveURL(/\/login\?next=%2Fnotes/);
  const res = await page.request.get("/api/notes");
  expect(res.status()).toBe(401);
  const headers = (await page.request.get("/login")).headers();
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  await page.keyboard.press("Tab");
  await expect(page.locator(":focus")).toBeVisible();
});
