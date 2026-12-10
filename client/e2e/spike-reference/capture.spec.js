import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { test, expect } from "@playwright/test";

const TARGET_URL = process.env.SPIKE_REFERENCE_URL || "https://spike.legoeducation.com/";
const ARTIFACT_ROOT = path.resolve(
  process.cwd(),
  process.env.SPIKE_REFERENCE_ARTIFACTS_DIR || ".spike-reference-artifacts",
);
const CAPTURE_STARTED_AT = new Date().toISOString();
const CAPTURE_RUN_ID =
  process.env.SPIKE_REFERENCE_CAPTURE_ID ||
  CAPTURE_STARTED_AT.replaceAll(":", "-").replaceAll(".", "-");
const CAPTURE_DIRECTORY = path.join(ARTIFACT_ROOT, CAPTURE_RUN_ID);
const VIEWPORTS = [
  { id: "desktop-1440x1000", width: 1440, height: 1000 },
  { id: "tablet-1024x768", width: 1024, height: 768 },
  { id: "phone-390x844", width: 390, height: 844 },
];
const MODES = [
  { id: "icon-blocks", officialLabel: "Icon blocks" },
  { id: "word-blocks", officialLabel: "Word Blocks" },
  { id: "python", officialLabel: "Python" },
];

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function sanitizeUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return "unparseable-url";
  }
}

function urlHost(rawUrl) {
  try {
    return new URL(rawUrl).host;
  } catch {
    return null;
  }
}

async function writeJson(filePath, value) {
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

async function fileSha256(filePath) {
  return sha256(await readFile(filePath));
}

async function dismissConsent(page) {
  const labels = [
    /accept all/i,
    /accept cookies/i,
    /^accept$/i,
    /allow all/i,
    /continue/i,
  ];
  for (const label of labels) {
    const button = page.getByRole("button", { name: label }).last();
    if (await button.isVisible().catch(() => false)) {
      await button.click().catch(() => {});
      return;
    }
  }
}

async function dismissPrimeWelcome(page) {
  const button = page.getByRole("button", { name: /got it/i }).last();
  if (await button.isVisible().catch(() => false)) {
    await button.click();
  }
}

async function visibleTexts(locator, limit = 2_000) {
  const values = await locator.allTextContents();
  return values
    .map((value) => value.replace(/\s+/g, " ").trim())
    .filter(Boolean)
    .slice(0, limit);
}

async function collectBlocklyCatalog(page) {
  return page.evaluate(() => {
    const parseTranslate = (value) => {
      const match = /translate\(\s*([-\d.]+)(?:[ ,]+)([-\d.]+)\s*\)/.exec(value || "");
      return match ? { x: Number(match[1]), y: Number(match[2]) } : { x: 0, y: 0 };
    };
    const box = (element) => {
      const bounds = element.getBBox?.() || element.getBoundingClientRect();
      return {
        x: bounds.x,
        y: bounds.y,
        width: bounds.width,
        height: bounds.height,
      };
    };
    const normalizeText = (value) => (value || "").replace(/\s+/g, " ").trim();
    const isVisible = (element) => {
      const bounds = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        style.display !== "none" &&
        style.visibility !== "hidden" &&
        Number(style.opacity) !== 0 &&
        bounds.width > 0 &&
        bounds.height > 0
      );
    };
    const visibleFlyouts = [...document.querySelectorAll(".blocklyFlyout")].filter((element) => {
      return isVisible(element);
    });
    const flyout = visibleFlyouts.sort(
      (left, right) =>
        right.querySelectorAll(".blocklyDraggable").length -
        left.querySelectorAll(".blocklyDraggable").length,
    )[0];
    const catalogRoot = flyout || document;
    const labels = [...catalogRoot.querySelectorAll(".blocklyFlyoutLabel")]
      .map((element) => ({
        label: normalizeText(element.textContent),
        ...parseTranslate(element.getAttribute("transform")),
        geometry: box(element),
      }))
      .sort((left, right) => left.y - right.y);
    const categoryOrder = new Map(labels.map((label, index) => [label.label, index]));
    const categoryBlockOrders = new Map();
    const blocks = [...catalogRoot.querySelectorAll(".blocklyDraggable")]
      .filter((element) => !element.parentElement?.closest(".blocklyDraggable"))
      .map((element) => {
        const position = parseTranslate(element.getAttribute("transform"));
        const category = [...labels].reverse().find((label) => label.y <= position.y)?.label || null;
        const order = categoryBlockOrders.get(category) || 0;
        categoryBlockOrders.set(category, order + 1);
        const background = element.querySelector(":scope > .blocklyBlockBackground");
        const fields = [...element.querySelectorAll("[data-shapes]")]
          .filter((field) => field !== element)
          .map((field) => {
            const fieldBackground = field.querySelector(":scope > .blocklyBlockBackground");
            return {
              shapes: field.getAttribute("data-shapes"),
              argumentType: field.getAttribute("data-argument-type"),
              position: parseTranslate(field.getAttribute("transform")),
              geometry: box(field),
              textTokens: [...field.querySelectorAll(".blocklyText")]
                .map((text) => normalizeText(text.textContent))
                .filter(Boolean),
              fill: fieldBackground?.getAttribute("fill") || null,
              stroke: fieldBackground?.getAttribute("stroke") || null,
              pathData: fieldBackground?.getAttribute("d") || null,
              hasDropdown: Boolean(field.querySelector(".blocklyDropDownArrow, .blocklyDropdownText")),
              imageCount: field.querySelectorAll("image, use").length,
            };
          });
        return {
          id: element.getAttribute("data-id"),
          dataCategory: element.getAttribute("data-category"),
          category: element.getAttribute("data-category") || category,
          categoryOrder: categoryOrder.get(category) ?? null,
          order,
          shapes: element.getAttribute("data-shapes"),
          position,
          geometry: box(element),
          textTokens: [...element.querySelectorAll(".blocklyText")]
            .map((text) => normalizeText(text.textContent))
            .filter(Boolean),
          fill: background?.getAttribute("fill") || null,
          stroke: background?.getAttribute("stroke") || null,
          pathData: background?.getAttribute("d") || null,
          fieldCount: fields.length,
          fields,
          imageCount: element.querySelectorAll("image, use").length,
          visible: isVisible(element),
        };
      })
      .sort(
        (left, right) =>
          (left.categoryOrder ?? Number.MAX_SAFE_INTEGER) -
            (right.categoryOrder ?? Number.MAX_SAFE_INTEGER) || left.order - right.order,
      );

    const categoryMenu = [...document.querySelectorAll(".scratchCategoryMenuItem")]
      .filter(isVisible)
      .map((element, order) => {
        const bubble = element.querySelector(".scratchCategoryItemBubble");
        const style = bubble ? getComputedStyle(bubble) : null;
        return {
          id:
            [...element.classList]
              .find((name) => name.startsWith("scratchCategoryId-"))
              ?.replace("scratchCategoryId-", "") || null,
          label: normalizeText(element.textContent),
          order,
          selected: element.classList.contains("categorySelected"),
          fill: style?.backgroundColor || null,
          stroke: style?.borderColor || null,
          geometry: {
            x: element.getBoundingClientRect().x,
            y: element.getBoundingClientRect().y,
            width: element.getBoundingClientRect().width,
            height: element.getBoundingClientRect().height,
          },
        };
      });

    return {
      categoryMenu,
      labels,
      blocks,
      flyoutDetected: Boolean(flyout),
      flyoutButtons: [...catalogRoot.querySelectorAll(".blocklyFlyoutButton")].map(
        (element, order) => ({
          order,
          text: normalizeText(element.textContent),
          position: parseTranslate(element.getAttribute("transform")),
          geometry: box(element),
        }),
      ),
    };
  });
}

async function collectSemanticSurface(page) {
  const bodyText = (await page.locator("body").innerText()).slice(0, 100_000);
  const testIds = await page.locator("[data-testid]").evaluateAll((elements) =>
    [...new Set(elements.map((element) => element.getAttribute("data-testid")).filter(Boolean))].sort(),
  );
  const scriptSources = await page.locator("script[src]").evaluateAll((elements) =>
    elements.map((element) => element.src),
  );
  const keyElementGeometry = await page.locator("[data-testid]").evaluateAll((elements) =>
    elements
      .filter((element) => {
        const bounds = element.getBoundingClientRect();
        return bounds.width > 0 && bounds.height > 0;
      })
      .map((element) => {
        const bounds = element.getBoundingClientRect();
        const style = getComputedStyle(element);
        return {
          testId: element.getAttribute("data-testid"),
          geometry: {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
          },
          typography: {
            fontFamily: style.fontFamily,
            fontSize: style.fontSize,
            fontWeight: style.fontWeight,
            lineHeight: style.lineHeight,
          },
          foreground: style.color,
          background: style.backgroundColor,
        };
      }),
  );
  return {
    capturedAt: new Date().toISOString(),
    title: await page.title(),
    finalUrl: sanitizeUrl(page.url()),
    viewport: page.viewportSize(),
    headings: await visibleTexts(page.getByRole("heading")),
    buttons: await visibleTexts(page.getByRole("button")),
    links: await visibleTexts(page.getByRole("link")),
    tabs: await visibleTexts(page.getByRole("tab")),
    menuItems: await visibleTexts(page.getByRole("menuitem")),
    blocklyCategoryLabels: await visibleTexts(
      page.locator(".blocklyToolboxCategoryLabel, .blocklyTreeLabel"),
    ),
    svgText: await visibleTexts(page.locator("svg text")),
    ariaSnapshot: await page.locator("body").ariaSnapshot(),
    bodyText,
    testIds,
    scriptSources: scriptSources.map(sanitizeUrl),
    keyElementGeometry,
    blocklyCatalog: await collectBlocklyCatalog(page),
    counts: {
      comboboxes: await page.getByRole("combobox").count(),
      sliders: await page.getByRole("slider").count(),
      textboxes: await page.getByRole("textbox").count(),
      canvases: await page.locator("canvas").count(),
      svgs: await page.locator("svg").count(),
      blocklyBlocks: await page.locator(".blocklyDraggable").count(),
      blocklyCategories: await page.locator(".blocklyToolboxCategory").count(),
      testIds: testIds.length,
    },
  };
}

async function captureResponsiveScreenshots(page, surfaceId) {
  const evidence = [];
  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(500);
    const screenshotName = `${surfaceId}-${viewport.id}.png`;
    const screenshotPath = path.join(CAPTURE_DIRECTORY, screenshotName);
    await page.screenshot({ path: screenshotPath, fullPage: true });
    const screenshotBytes = await readFile(screenshotPath);
    evidence.push({
      ...viewport,
      screenshot: screenshotName,
      screenshotSha256: sha256(screenshotBytes),
    });
  }
  return evidence;
}

function observeNetwork(page) {
  const network = [];
  page.on("response", (response) => {
    const request = response.request();
    network.push({
      method: request.method(),
      resourceType: request.resourceType(),
      status: response.status(),
      url: sanitizeUrl(response.url()),
    });
  });
  return network;
}

async function openLanding(page) {
  const response = await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
  expect(response, "The official reference must return an HTTP response").not.toBeNull();
  expect(response.status(), "The official reference must load successfully").toBeLessThan(400);
  await dismissConsent(page);
  const primeButton = page.locator("button").filter({ hasText: /Prime/ }).last();
  await primeButton.waitFor({ state: "visible", timeout: 60_000 });
  return response;
}

async function openPrimeLobby(page) {
  await openLanding(page);
  await page.locator("button").filter({ hasText: /Prime/ }).last().click();
  await page.waitForURL(/\/prime\/lobby\//, { timeout: 60_000 });
  await dismissPrimeWelcome(page);
  await page.getByTestId("create-project-lobby-button").waitFor({
    state: "visible",
    timeout: 60_000,
  });
}

async function openModeSelector(page) {
  await openPrimeLobby(page);
  await page.getByTestId("create-project-lobby-button").click();
  await page.getByRole("button", { name: "Create", exact: true }).waitFor({
    state: "visible",
  });
}

async function createProject(page, mode) {
  await openModeSelector(page);
  const modeButton = page.getByRole("button", {
    name: mode.officialLabel,
    exact: true,
  });
  await modeButton.click();
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.waitForURL(/\/prime\/project/, { timeout: 60_000 });
  const readyTestId = {
    "icon-blocks": "scratch-footer",
    "word-blocks": "canvas-project-title",
    python: "code-editor-container",
  }[mode.id];
  await page.getByTestId(readyTestId).waitFor({ state: "visible", timeout: 60_000 });
  await page.waitForTimeout(1_000);
}

async function readJson(fileName) {
  return JSON.parse(await readFile(path.join(CAPTURE_DIRECTORY, fileName), "utf8"));
}

test.describe("official SPIKE reference capture", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(
    process.env.SPIKE_REFERENCE_CAPTURE !== "1",
    "Set SPIKE_REFERENCE_CAPTURE=1 to access and capture the frozen official reference.",
  );

  test("captures the Prime selector and exposed coding modes", async ({ page }) => {
    await mkdir(CAPTURE_DIRECTORY, { recursive: true });
    const network = observeNetwork(page);
    const response = await openLanding(page);
    const landing = await collectSemanticSurface(page);
    const landingScreenshots = await captureResponsiveScreenshots(page, "solution-selector");

    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.locator("button").filter({ hasText: /Prime/ }).last().click();
    await page.waitForURL(/\/prime\/lobby\//, { timeout: 60_000 });
    await dismissPrimeWelcome(page);
    await page.getByTestId("create-project-lobby-button").click();
    const createButton = page.getByRole("button", { name: "Create", exact: true });
    await createButton.waitFor({ state: "visible" });

    for (const mode of MODES) {
      await expect(
        page.getByRole("button", { name: mode.officialLabel, exact: true }),
        `Official Prime mode ${mode.officialLabel} must be exposed`,
      ).toBeVisible();
    }

    const modeSelector = await collectSemanticSurface(page);
    const modeSelectorScreenshots = await captureResponsiveScreenshots(page, "prime-mode-selector");
    await writeJson(path.join(CAPTURE_DIRECTORY, "reference-surface.json"), {
      httpStatus: response.status(),
      landing,
      landingScreenshots,
      primeModeSelector: modeSelector,
      primeModeSelectorScreenshots: modeSelectorScreenshots,
      observedModes: MODES,
    });
    await writeJson(path.join(CAPTURE_DIRECTORY, "network-reference-surface.json"), network);
  });

  for (const mode of MODES) {
    test(`captures the ${mode.officialLabel} project surface`, async ({ page }) => {
      const network = observeNetwork(page);
      await createProject(page, mode);
      const semanticSurface = await collectSemanticSurface(page);
      const screenshots = await captureResponsiveScreenshots(page, `prime-${mode.id}`);
      await writeJson(path.join(CAPTURE_DIRECTORY, `mode-${mode.id}.json`), {
        mode,
        semanticSurface,
        screenshots,
      });
      await writeJson(path.join(CAPTURE_DIRECTORY, `network-${mode.id}.json`), network);
    });
  }

  test("writes the evidence index", async ({ browser, browserName, page }) => {
    const referenceSurface = await readJson("reference-surface.json");
    const modeEvidence = [];
    for (const mode of MODES) {
      modeEvidence.push(await readJson(`mode-${mode.id}.json`));
    }

    await page.goto(TARGET_URL, { waitUntil: "domcontentloaded" });
    const userAgent = await page.evaluate(() => navigator.userAgent);
    const networkFiles = [
      "network-reference-surface.json",
      ...MODES.map((mode) => `network-${mode.id}.json`),
    ];
    const network = (await Promise.all(networkFiles.map(readJson))).flat();
    const metadata = {
      schemaVersion: 1,
      referenceKind: "official-spike-private-evidence",
      distributionPolicy:
        "Private ignored evidence only. Do not copy official bundles, logos, fonts, sounds, or artwork into production.",
      captureRunId: CAPTURE_RUN_ID,
      startedAt: CAPTURE_STARTED_AT,
      completedAt: new Date().toISOString(),
      requestedUrl: sanitizeUrl(TARGET_URL),
      finalUrl: referenceSurface.landing.finalUrl,
      httpStatus: referenceSurface.httpStatus,
      locale: process.env.SPIKE_REFERENCE_LOCALE || "en-US",
      browserName,
      browserVersion: browser.version(),
      userAgent,
      operatingSystem: process.platform,
      appBuild: process.env.SPIKE_REFERENCE_APP_BUILD || null,
      hubOsVersion: process.env.SPIKE_REFERENCE_HUB_OS || null,
      firmwareVersion: process.env.SPIKE_REFERENCE_FIRMWARE || null,
      deviceMatrix: process.env.SPIKE_REFERENCE_DEVICES || null,
      transport: process.env.SPIKE_REFERENCE_TRANSPORT || null,
      observedPrimeModes: MODES,
      referenceSurface: "reference-surface.json",
      referenceSurfaceSha256: await fileSha256(
        path.join(CAPTURE_DIRECTORY, "reference-surface.json"),
      ),
      modes: modeEvidence.map((entry) => ({
        ...entry.mode,
        artifact: `mode-${entry.mode.id}.json`,
        screenshots: entry.screenshots,
      })),
      networkRequestCount: network.length,
      networkHosts: [...new Set(network.map((entry) => urlHost(entry.url)).filter(Boolean))].sort(),
      missingMetadata: [
        ["appBuild", process.env.SPIKE_REFERENCE_APP_BUILD],
        ["hubOsVersion", process.env.SPIKE_REFERENCE_HUB_OS],
        ["firmwareVersion", process.env.SPIKE_REFERENCE_FIRMWARE],
        ["deviceMatrix", process.env.SPIKE_REFERENCE_DEVICES],
        ["transport", process.env.SPIKE_REFERENCE_TRANSPORT],
      ]
        .filter(([, value]) => !value)
        .map(([name]) => name),
    };

    for (const mode of metadata.modes) {
      mode.artifactSha256 = await fileSha256(path.join(CAPTURE_DIRECTORY, mode.artifact));
    }

    await writeJson(path.join(CAPTURE_DIRECTORY, "evidence-index.json"), metadata);
  });
});
