import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const baseUrl = process.env.BASE_URL || "http://127.0.0.1:5173";
const apiUrl = process.env.API_URL || (baseUrl.includes(":8080") ? baseUrl : "http://127.0.0.1:3001");
const screenshotDir = process.env.E2E_SCREENSHOT_DIR?.trim() || "";

async function snap(page: Page, filename: string): Promise<void> {
  if (!screenshotDir) return;
  mkdirSync(screenshotDir, { recursive: true });
  await page.screenshot({ path: join(screenshotDir, filename), fullPage: false });
}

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

async function simulateCommand(
  token: string,
  payload: Record<string, unknown>,
  matchId = "demo"
): Promise<void> {
  const res = await fetch(`${apiUrl}/api/matches/${matchId}/simulate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
  });
  expect(res.status).toBe(200);
}

test("Mobile 390x844 full fan journey, zero-overlap layout, and offline airplane-mode catch-up", async ({
  page,
  context,
}) => {
  const adminToken = await loginAdmin();
  await simulateCommand(adminToken, { action: "pause" });
  await simulateCommand(adminToken, { action: "reset" });

  try {
    await page.goto("/");

    const viewport = page.viewportSize();
    expect(viewport).toEqual({ width: 390, height: 844 });

    const header = page.locator("header");
    const main = page.locator("main");
    const mobileMain = page.locator("main > div").first();
    const mobileNav = page.getByRole("navigation", { name: "Primary match sections" });
    await expect(mobileMain).toBeVisible();
    await expect(mobileNav).toBeVisible();
    await expect(header).toContainText("LIVE");

    const headerBox = await header.boundingBox();
    const mainBox = await main.boundingBox();
    const navInitBox = await mobileNav.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(navInitBox).not.toBeNull();
    expect(headerBox!.y + headerBox!.height).toBeLessThanOrEqual(mainBox!.y + 2);
    expect(mainBox!.y + mainBox!.height).toBeLessThanOrEqual(navInitBox!.y + 2);
    expect(navInitBox!.y + navInitBox!.height).toBeLessThanOrEqual(846);

    // 1. Sign up as a new fan & confirm zero admin visibility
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
    await expect(page.getByRole("button", { name: /Admin Console/i })).toHaveCount(0);

    // 2. Live score updates via WebSocket
    await simulateCommand(adminToken, { forceEvent: "four" });
    await simulateCommand(adminToken, { forceEvent: "six" });
    await expect(header).toContainText("10/0");
    await expect(mobileMain.getByText("#1", { exact: true })).toBeVisible();
    await expect(mobileMain.getByText("#2", { exact: true })).toBeVisible();
    await snap(page, "mobile-live.png");

    // 3. Submit prediction for upcoming Over 2
    await mobileNav.getByRole("button", { name: "Predict" }).click();
    await expect(mobileMain.getByText(/Predict Innings 1 · Over 2/i)).toBeVisible();
    await mobileMain.getByRole("button", { name: /6-10/ }).first().click();
    await expect(mobileMain.getByText(/Locked in 6-10 for Over 2/i)).toBeVisible();

    // 4. Send fan chat, assert zero overlap with bottom nav, & trigger 422 moderation alert
    await mobileNav.getByRole("button", { name: "Chat" }).click();
    const chatInput = mobileMain.getByLabel("Fan chat message");
    const chatSendBtn = mobileMain.getByRole("button", { name: "Send message" });
    await expect(chatInput).toBeVisible();

    const chatInputBox = await chatInput.boundingBox();
    const chatSendBox = await chatSendBtn.boundingBox();
    const navBoxChat = await mobileNav.boundingBox();
    expect(chatInputBox).not.toBeNull();
    expect(chatSendBox).not.toBeNull();
    expect(navBoxChat).not.toBeNull();
    expect(chatInputBox!.y + chatInputBox!.height).toBeLessThanOrEqual(navBoxChat!.y + 1);
    expect(chatSendBox!.y + chatSendBox!.height).toBeLessThanOrEqual(navBoxChat!.y + 1);

    const mobileChatText = `What a glorious drive ${Date.now()}!`;
    await chatInput.fill(mobileChatText);
    await chatSendBtn.click();
    await expect(mobileMain.getByText(mobileChatText)).toBeVisible();
    await snap(page, "mobile-chat.png");

    await chatInput.fill("stfu u id1ot");
    await chatSendBtn.click();
    const modAlert = mobileMain.getByRole("alert");
    await expect(modAlert).toBeVisible();
    await expect(modAlert).toContainText(/guidelines|blocked|violation/i);

    // 5. Ask the match, assert zero overlap with bottom nav, & click clickable Evidence chip
    await mobileNav.getByRole("button", { name: "Ask AI" }).click();
    const askInput = mobileMain.getByLabel("Ask the match question");
    const askSubmitBtn = mobileMain.getByRole("button", { name: "Ask", exact: true });
    await expect(askInput).toBeVisible();

    const askInputBox = await askInput.boundingBox();
    const askSubmitBox = await askSubmitBtn.boundingBox();
    const navBoxAsk = await mobileNav.boundingBox();
    expect(askInputBox).not.toBeNull();
    expect(askSubmitBox).not.toBeNull();
    expect(navBoxAsk).not.toBeNull();
    expect(askInputBox!.y + askInputBox!.height).toBeLessThanOrEqual(navBoxAsk!.y + 1);
    expect(askSubmitBox!.y + askSubmitBox!.height).toBeLessThanOrEqual(navBoxAsk!.y + 1);

    await askInput.fill("Who is the top scorer so far?");
    await askSubmitBtn.click();

    await expect(mobileMain.getByText("Verified Match Data")).toBeVisible();
    await snap(page, "mobile-ask.png");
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
    await expect(mobileMain.getByText("10/0 (0.2)", { exact: true })).toBeVisible();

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

test("Desktop 1280x800 Command Theatre, 10-ball cap, Demo Fan non-admin visibility, Ask AI stats/bowler, and chat persistence", async ({
  page,
}) => {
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
    const leftAside = page.locator('aside[aria-label="Telemetry and prediction arena"]');
    const centerSection = page.locator('section[aria-label="Match commentary and scorecard"]');
    const aside = page.locator('aside[aria-label="Fan chat and Ask AI"]');

    await expect(header).toContainText("IND");
    await expect(header).toContainText("10/0");
    await expect(leftAside).toBeVisible();
    await expect(centerSection).toBeVisible();
    await expect(aside).toBeVisible();
    await expect(page.getByText(/Predict Innings/i)).toHaveCount(1);

    const headerBox = await header.boundingBox();
    const mainBox = await main.boundingBox();
    const leftBox = await leftAside.boundingBox();
    const centerBox = await centerSection.boundingBox();
    const asideBox = await aside.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(mainBox).not.toBeNull();
    expect(leftBox).not.toBeNull();
    expect(centerBox).not.toBeNull();
    expect(asideBox).not.toBeNull();
    expect(headerBox!.y + headerBox!.height).toBeLessThanOrEqual(mainBox!.y + 2);
    expect(leftBox!.x + leftBox!.width).toBeLessThanOrEqual(centerBox!.x + 2);
    expect(centerBox!.x + centerBox!.width).toBeLessThanOrEqual(asideBox!.x + 2);

    const overflowMetrics = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    }));
    expect(overflowMetrics.scrollHeight).toBeLessThanOrEqual(overflowMetrics.clientHeight + 2);

    // Sign in as Demo Fan -> must NOT see Admin Console or admin controls, and reload persists session
    await header.getByRole("button", { name: /Sign in/i }).click();
    const authDialog = page.getByRole("dialog");
    await expect(authDialog).toBeVisible();
    await authDialog.getByRole("button", { name: "Demo Fan", exact: true }).click();
    await expect(authDialog).toBeHidden();
    await expect(header.getByRole("button", { name: "Sign out" })).toContainText("Aarav");
    await expect(page.getByRole("button", { name: /Admin Console/i })).toHaveCount(0);

    await snap(page, "desktop-theatre.png");

    // Also verify Matches Hub does not expose Create Match or Delete for Demo Fan
    await header.getByRole("button", { name: /Switch match/i }).click();
    await expect(page.getByRole("heading", { name: "Matches Hub" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Create Match/i })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Delete/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Back to live match" }).click();
    await expect(aside).toBeVisible();

    await page.reload();
    await expect(header.getByRole("button", { name: "Sign out" })).toContainText("Aarav");
    await expect(page.getByRole("button", { name: /Admin Console/i })).toHaveCount(0);

    // Chat send + regional abuse rejection + persistence across match epoch reset
    const chatInput = aside.getByLabel("Fan chat message");
    const cleanText = `Clean boundary desktop ${Date.now()}`;
    await chatInput.fill(cleanText);
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByText(cleanText)).toBeVisible();

    await chatInput.fill("sule maqane");
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByRole("alert")).toBeVisible();

    await chatInput.fill("Fk u");
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByRole("alert")).toBeVisible();

    const channelStrip = header.getByRole("navigation", { name: "Live matches channel strip" });
    await expect(channelStrip).toBeVisible();
    await expect(channelStrip).toContainText("IND v AUS");
    await expect(channelStrip).toContainText("ENG v NZ");
    await expect(channelStrip).toContainText("SA v PAK");

    await simulateCommand(adminToken, { action: "reset" });
    await simulateCommand(adminToken, { forceEvent: "four" });
    await page.reload();
    await expect(header).toContainText("4/0");
    await expect(aside.getByText(cleanText)).toBeVisible();

    // Verify LiveFeedTab caps visible deliveries to 10 and expands via "Show older deliveries (N more)"
    for (let i = 0; i < 11; i++) {
      await simulateCommand(adminToken, { forceEvent: "one" });
    }
    await expect(centerSection.getByText("#12", { exact: true })).toBeVisible();
    const feedRows = centerSection.locator(".kb-list-item");
    await expect(feedRows).toHaveCount(10);
    const showOlderBtn = centerSection.getByRole("button", { name: /Show older deliveries \(2 more\)/i });
    await expect(showOlderBtn).toBeVisible();
    await showOlderBtn.click();
    await expect(feedRows).toHaveCount(12);
    await centerSection.getByRole("button", { name: /Collapse to latest 10 deliveries/i }).click();
    await expect(feedRows).toHaveCount(10);

    // Ask AI accuracy: "stats", "what is bowler's name", and external trivia refusal
    await aside.getByRole("button", { name: "Ask the Match AI" }).click();

    await aside.getByRole("button", { name: "stats", exact: true }).click();
    await expect(aside.getByText("Verified Match Data")).toHaveCount(1);
    await expect(aside.getByText(/India are 15\/0/i)).toBeVisible();

    await aside.getByRole("button", { name: "what is bowler's name", exact: true }).click();
    await expect(aside.getByText("Verified Match Data")).toHaveCount(2);
    await expect(aside.getByText(/currently bowling/i).last()).toBeVisible();

    const askInput = aside.getByLabel("Ask the match question");
    await askInput.fill("who is the god of cricket");
    await aside.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(aside.getByText(/Out of Scope/i)).toBeVisible();
    await snap(page, "desktop-ask.png");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    await simulateCommand(adminToken, { action: "resume" }).catch(() => undefined);
  }
});

test("Admin Matches Hub, Create Match, Live Scoring Keypad + Undo, and match-wise chat isolation", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const adminToken = await loginAdmin();
  await simulateCommand(adminToken, { action: "pause" });
  await simulateCommand(adminToken, { action: "reset" });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") consoleErrors.push(msg.text());
  });
  page.on("pageerror", (err) => pageErrors.push(err.message));

  const createdTitle = `England vs New Zealand E2E ${Date.now()}`;

  try {
    await simulateCommand(adminToken, { forceEvent: "four" });
    await page.goto("/");

    const header = page.locator("header");
    const aside = page.locator('aside[aria-label="Fan chat and Ask AI"]');
    await expect(header).toContainText("IND 4/0");

    // Sign in as Admin through UI
    await header.getByRole("button", { name: /Sign in/i }).click();
    const authDialog = page.getByRole("dialog");
    await authDialog.getByLabel(/Email or Admin ID/i).fill("admin@krikbuzz.live");
    await authDialog.getByLabel("Password").fill(process.env.ADMIN_SEED_PASSWORD || "Admin@1234");
    await authDialog.locator('form button[type="submit"]').click();
    await expect(authDialog).toBeHidden();

    const adminConsoleBtn = header.getByRole("button", { name: "Admin Console" });
    await expect(adminConsoleBtn).toBeVisible();

    // Post a demo-match chat message
    const demoChatText = `Demo isolated chat ${Date.now()}`;
    await aside.getByLabel("Fan chat message").fill(demoChatText);
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByText(demoChatText)).toBeVisible();

    // Navigate to Matches Hub -> Create Match -> opens Admin Console Create tab
    await header.getByRole("button", { name: /Switch match/i }).click();
    await expect(page.getByRole("heading", { name: "Matches Hub" })).toBeVisible();
    await page.getByRole("button", { name: "Create Match" }).click();

    const adminDialog = page.getByRole("dialog", { name: /Admin Console/i });
    await expect(adminDialog).toBeVisible();
    await adminDialog.getByLabel("Match Title").fill(createdTitle);
    await adminDialog.getByLabel("Team A Name").fill("England");
    await adminDialog.getByLabel("Team A Short").fill("ENG");
    await adminDialog.getByLabel("Team B Name").fill("New Zealand");
    await adminDialog.getByLabel("Team B Short").fill("NZ");
    await adminDialog.getByLabel("Format Overs (1-20)").fill("5");
    await adminDialog.getByLabel(/Enable auto-simulation/i).uncheck();
    await adminDialog.locator('form button[type="submit"]').click();

    // Switches into Live Scoring keypad for newly created match
    await expect(adminDialog.getByText("Live Scoring Keypad")).toBeVisible();
    await adminDialog.getByRole("button", { name: "4", exact: true }).click();
    await expect(adminDialog).toContainText("ENG 4/0 (0.1)");

    await adminDialog.getByRole("button", { name: "6", exact: true }).click();
    await expect(adminDialog).toContainText("ENG 10/0 (0.2)");

    await adminDialog.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(adminDialog).toContainText("ENG 4/0 (0.1)");
    await snap(page, "desktop-admin-console.png");

    await adminDialog.getByRole("button", { name: "Close Admin Console" }).click();
    await expect(adminDialog).toBeHidden();
    await expect(header).toContainText("ENG 4/0 (0.1)");

    // Verify match-wise chat isolation on created match vs demo
    await expect(aside.getByText(demoChatText)).toHaveCount(0);
    const createdChatText = `ENG vs NZ isolated chat ${Date.now()}`;
    await aside.getByLabel("Fan chat message").fill(createdChatText);
    await aside.getByRole("button", { name: "Send message" }).click();
    await expect(aside.getByText(createdChatText)).toBeVisible();

    // Switch to demo via Matches Hub -> sees demoChatText, NOT createdChatText
    await header.getByRole("button", { name: /Switch match/i }).click();
    await snap(page, "desktop-matches-hub.png");
    const demoCard = page.locator("article").filter({ hasText: "India vs Australia" });
    await demoCard.getByRole("button", { name: "Watch Match" }).click();
    await expect(header).toContainText("IND 4/0");
    await expect(aside.getByText(demoChatText)).toBeVisible();
    await expect(aside.getByText(createdChatText)).toHaveCount(0);

    // Switch back to created match -> sees createdChatText, then delete message & delete match
    await header.getByRole("button", { name: /Switch match/i }).click();
    const createdCard = page.locator("article").filter({ hasText: createdTitle });
    await createdCard.getByRole("button", { name: "Watch Match" }).click();
    await expect(header).toContainText("ENG 4/0");
    await expect(aside.getByText(createdChatText)).toBeVisible();

    await aside.getByRole("button", { name: /Delete message from/i }).last().click();
    await expect(aside.getByText(createdChatText)).toHaveCount(0);

    await header.getByRole("button", { name: /Switch match/i }).click();
    await page.getByRole("button", { name: `Delete ${createdTitle}` }).click();
    await page.getByRole("button", { name: "Confirm", exact: true }).click();
    await expect(page.locator("article").filter({ hasText: createdTitle })).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  } finally {
    await simulateCommand(adminToken, { action: "resume" }).catch(() => undefined);
  }
});
