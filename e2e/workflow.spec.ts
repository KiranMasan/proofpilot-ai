import { expect, test } from "@playwright/test";

test("create a task, link evidence metadata, run a demo check, and explicitly approve", async ({ page }) => {
  page.on("pageerror", (error) => console.error("Browser page error:", error.message));
  page.on("console", (message) => { if (message.type() === "error") console.error("Browser console error:", message.text()); });
  await page.goto("/demo");
  await expect(page.getByText("DEMO MODE")).toBeVisible();
  await page.screenshot({ path: "docs/evidence/screenshots/dashboard.png", fullPage: true });
  await page.getByRole("button", { name: "Create a task" }).first().click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByLabel("Task title").fill("E2E evidence review");
  await page.getByLabel("Description").fill("A browser journey used to verify the review flow.");
  await page.getByLabel(/Acceptance criteria/).fill("Screenshot shows the completed page");
  await page.getByRole("button", { name: "Publish task" }).click();

  await expect(page.getByRole("heading", { name: "E2E evidence review" })).toBeVisible();
  await page.screenshot({ path: "docs/evidence/screenshots/task-detail.png", fullPage: true });
  await page.locator('input[type="file"]').first().setInputFiles({
    name: "completion.png",
    mimeType: "image/png",
    buffer: Buffer.from("synthetic test file metadata only"),
  });
  await expect(page.getByText(/File contents have not been uploaded or saved/)).toBeVisible();
  await page.getByLabel("Link completion.png to a criterion").selectOption({ label: "Screenshot shows the completed page" });
  await page.getByRole("button", { name: "Run demo check" }).click();
  await expect(page.getByText("SUPPORTED", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Approve task" }).click();
  await page.getByRole("button", { name: "Confirm approval" }).click();
  await expect(page.getByText("Approved by human reviewer")).toBeVisible();
  await expect(page.getByText("Human reviewer explicitly approved task")).toBeVisible();
});

test("save a draft, add criteria, and publish after editing", async ({ page }) => {
  await page.goto("/demo");
  await page.getByRole("button", { name: "Create a task" }).first().click();
  await page.getByLabel("Task title").fill("Draft publication flow");
  await page.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByText("Draft", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Edit task" }).click();
  await page.getByLabel(/Acceptance criteria/).fill("Required check\n[optional] Helpful context");
  await page.getByRole("button", { name: "Publish task" }).click();
  await expect(page.getByText("In progress", { exact: true })).toBeVisible();
  await expect(page.getByText("OPTIONAL", { exact: true })).toBeVisible();
  await expect(page.getByText("Helpful context", { exact: true })).toBeVisible();
});
