import { expect, test } from "@playwright/test";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:5173";
const apiUrl = process.env.API_URL || (baseUrl.includes(":8080") ? baseUrl : "http://127.0.0.1:3001");

async function loginAdmin(): Promise<string> {
  const res = await fetch(`${apiUrl}/api/auth/login`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      email: "admin@krikbuzz.live",
      password: process.env.ADMIN_SEED_PASSWORD || "Admin@1234",
    }),
  });
  expect(res.status).toBe(200);
  const data = (await res.json()) as { token: string };
  return data.token;
}

async function simulateCommand(token: string, payload: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${apiUrl}/api/matches/demo/simulate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  expect(res.status).toBe(200);
}

test("Mobile 390x844 full fan journey + offline airplane-mode catch-up", async ({ page, context }) => {
  const adminToken = await loginAdmin();
  await simulateCommand(adminToken, { action: "pause" });
  await simulateCommand(adminToken, { action: "reset" });

  try {
    await page.goto("/");

    const viewport = page.viewportSize();
    expect(viewport).toEqual({ width: 390, height: 844 });

    const header = page.locator("header");
    const mobileMain = page.locator("main > div").first();
    const mobileNav = page.getByRole("navigation", { name: "Primary match sections" });
    await expect(mobileMain).toBeVisible();
    await expect(mobileNav).toBeVisible();
    await expect(header).toContainText("LIVE");

    // 1. Sign up as a new fan
    await header.getByRole("button", { name: /Sign in/i }).click();
    const authDialog = page.getByRole("dialog");
    await expect(authDialog).toBeVisible();
    await authDialog.getByRole("button", { name: /Need an account\? Sign up/i }).click();

    const uniqueEmail = `e2e-mobile-${Date.now()}@example.com`;
    await authDialog.getByLabel("Display Name").fill("Aarav Mobile");
    await authDialog.getByLabel("Email").fill(uniqueEmail);
    await authDialog.getByLabel("Password").fill("Password123!");
    await authDialog.getByRole("button", { name: /Create Fan Account/i }).click();

    await expect(authDialog).toBeHidden();
    await expect(header.getByRole("button", { name: "Sign out" })).toContainText("Aarav");

    // 2. Live score updates via WebSocket
    await simulateCommand(adminToken, { forceEvent: "four" });
    await simulateCommand(adminToken, { forceEvent: "six" });
    await expect(header).toContainText("10/0");
    await expect(mobileMain.getByText("#1", { exact: true })).toBeVisible();
    await expect(mobileMain.getByText("#2", { exact: true })).toBeVisible();

    // 3. Submit prediction for upcoming Over 2
    await mobileNav.getByRole("button", { name: "Predict" }).click();
    await expect(mobileMain.getByText(/Predict Innings 1 · Over 2/i)).toBeVisible();
    await mobileMain.getByRole("button", { name: /6-10/ }).first().click();
    await expect(mobileMain.getByText(/Locked in 6-10 for Over 2/i)).toBeVisible();

    // 4. Send fan chat & trigger 422 moderation alert
    await mobileNav.getByRole("button", { name: "Chat" }).click();
    const chatInput = mobileMain.getByLabel("Fan chat message");
    await chatInput.fill("What a glorious drive!");
    await mobileMain.getByRole("button", { name: "Send message" }).click();
    await expect(mobileMain.getByText("What a glorious drive!")).toBeVisible();

    await chatInput.fill("stfu u id1ot");
    await mobileMain.getByRole("button", { name: "Send message" }).click();
    const modAlert = mobileMain.getByRole("alert");
    await expect(modAlert).toBeVisible();
    await expect(modAlert).toContainText(/guidelines|blocked|violation/i);

    // 5. Ask the match + click clickable Evidence chip
    await mobileNav.getByRole("button", { name: "Ask AI" }).click();
    const askInput = mobileMain.getByLabel("Ask the match question");
    await askInput.fill("Who is the top scorer so far?");
    await mobileMain.getByRole("button", { name: "Ask", exact: true }).click();

    await expect(mobileMain.getByText("Verified Match Data")).toBeVisible();
    const evidenceChip = mobileMain.getByRole("button", { name: /SEQ #/ }).first();
    await expect(evidenceChip).toBeVisible();
    await evidenceChip.click();

    await expect(mobileNav.getByRole("button", { name: "Live" })).toHaveAttribute("aria-current", "page");
    await expect(mobileMain.getByRole("button", { name: /Jump to Live/i }).first()).toBeVisible();
    await mobileMain.getByRole("button", { name: /Jump to Live/i }).first().click();

    // 6. Visit Scorecard & enable airplane mode (offline) -> verify offline banner & cached scorecard
    await mobileNav.getByRole("button", { name: "Scorecard" }).click();
    await expect(mobileMain.getByText(/India - Innings 1/i)).toBeVisible();

    await context.setOffline(true);
    await expect(header.getByRole("status")).toContainText(/Offline - Showing cached scorecard/i);
    await expect(mobileMain.getByText(/India - Innings 1/i)).toBeVisible();
    await expect(mobileMain.getByText("10/0 (0.2)")).toBeVisible();

    // Simulate 3 deliveries while client is offline (Node fetch bypasses browser context offline emulation)
    await simulateCommand(adminToken, { forceEvent: "four" });
    await simulateCommand(adminToken, { forceEvent: "six" });
    await simulateCommand(adminToken, { forceEvent: "wicket" });

    // 7. Restore network -> verify "While You Were Away" catch-up sheet & live feed resumption
    await context.setOffline(false);

    const recapDialog = page.getByRole("dialog").filter({ hasText: "While You Were Away" });
    await expect(recapDialog).toBeVisible({ timeout: 15_000 });
    await expect(recapDialog).toContainText(/3 Balls Missed While Offline/i);
    await expect(recapDialog).toContainText("Runs Added");
    await expect(recapDialog).toContainText("Wickets");

    await recapDialog.getByRole("button", { name: /Resume Live/i }).click();
    await expect(recapDialog).toBeHidden();

    await mobileNav.getByRole("button", { name: "Live" }).click();
    await expect(header).toContainText("LIVE");

    await simulateCommand(adminToken, { forceEvent: "four" });
    await expect(mobileMain.getByText("#6", { exact: true })).toBeVisible();
  } finally {
    await simulateCommand(adminToken, { action: "resume" }).catch(() => undefined);
  }
});

test("Desktop 1280x800 fixed columns, Ask AI intent accuracy, auth persistence, and chat persistence", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const adminToken = await loginAdmin();
  await simulateCommand(adminToken, { action: "pause" });
  await simulateCommand(adminToken, { action: "reset" });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && !msg.text().includes("422")) consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  try {
    await simulateCommand(adminToken, { forceEvent: "four" });
    await simulateCommand(adminToken, { forceEvent: "six" });

    await page.goto("/");
    const header = page.locator("header");
    const main = page.locator("main");
    const aside = page.locator('aside[aria-label="Fan chat and Ask AI"]');
    await expect(header).toContainText("IND");
    await expect(header).toContainText("10/0");
    await expect(aside).toBeVisible();

    const headerBox = await header.boundingBox();
    const mainBox = await main.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(headerBox!.y + headerBox!.height).toBeLessThanOrEqual(mainBox!.y + 2);

    const overflowMetrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    }));
    expect(overflowMetrics.scrollHeight).toBeLessThanOrEqual(overflowMetrics.clientHeight + 2);

    // Sign up fan & verify reload persists fan session
    await header.getByRole("button", { name: /Sign in/i }).click();
    const authDialog = page.getByRole("dialog");
    await authDialog.getByRole("button", { name: /Need an account\? Sign up/i }).click();
    const email = `e2e-desktop-${Date.now()}@example.com`;
    await authDialog.getByLabel("Display Name").fill("Desktop Fan");
    await authDialog.getByLabel("Email").fill(email);
    await authDialog.getByLabel("Password").fill("Password123!");
    await authDialog.getByRole("button", { name: /Create Fan Account/i }).click();
    await expect(authDialog).toBeHidden();
    await expect(header.getByRole("button", { name: "Sign out" })).toContainText("Desktop");

    await page.reload();
    await expect(header.getByRole("button", { name: "Sign out" })).toContainText("Desktop");

    // Chat send + regional abuse rejection + persistence across match epoch reset
    const chatInput = aside.getByLabel("Fan chat message");
    const cleanText = `Clean boundary desktop ${Date.now()}`;
    await chatInput.fill(cleanText);
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByText(cleanText)).toBeVisible();

    await chatInput.fill("sule maqane");
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByRole("alert")).toBeVisible();

    await simulateCommand(adminToken, { action: "reset" });
    await simulateCommand(adminToken, { forceEvent: "four" });
    await page.reload();
    await expect(header).toContainText("4/0");
    await expect(aside.getByText(cleanText)).toBeVisible();

    // Ask AI accuracy: grounded bowler vs out-of-scope refusal
    await aside.getByRole("button", { name: "Ask the Match AI" }).click();
    const askInput = aside.getByLabel("Ask the match question");
    await askInput.fill("who is bowling");
    await aside.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(aside.getByText("Verified Match Data")).toBeVisible();
    await expect(aside.getByText(/currently bowling|bowler|Starc|Hazlewood/i).last()).toBeVisible();

    await askInput.fill("who is the king");
    await aside.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(aside.getByText("Out of Scope")).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    await simulateCommand(adminToken, { action: "resume" }).catch(() => undefined);
  }
});
