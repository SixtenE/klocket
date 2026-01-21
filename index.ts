import { sql } from "bun";
import * as cheerio from "cheerio";
import puppeteer, { Browser, Page } from "puppeteer";
import { createHttpError } from "./utils/api";
import { findFirst } from "./utils/array";
import { getCurrentTimestamp } from "./utils/date";
import { logError } from "./utils/logger";
import { getTrailingNumberId } from "./utils/string";
import { isNonEmptyString } from "./utils/validation";

// Types for the breadcrumb data
interface SeoBreadcrumbItem {
    "@type"?: string;
    position?: number;
    name?: string;
    item?: string | { url?: string; name?: string };
    [key: string]: any; // Allow additional properties
}

interface SeoBreadcrumbData {
    "@context"?: string;
    "@type"?: string;
    itemListElement?: SeoBreadcrumbItem[];
    mainEntity?: {
        itemListElement?: SeoBreadcrumbItem[];
    };
    [key: string]: any;
}

interface ScrapeResult {
    breadcrumbs: SeoBreadcrumbItem[];
    rawData: SeoBreadcrumbData | null;
    scrapedAt: Date;
}

interface LatestScrapeRecord {
    id: string;
    name: string | null;
    scraped_at: Date;
}

function getBreadcrumbItemUrl(item: SeoBreadcrumbItem): string | null {
    if (typeof item.item === "string") {
        return item.item;
    }

    return item.item?.url ?? null;
}

function getBreadcrumbItemName(item: SeoBreadcrumbItem): string | null {
    return item.name ?? (typeof item.item === "object" ? item.item?.name ?? null : null);
}

function getSeoItemList(data: SeoBreadcrumbData): SeoBreadcrumbItem[] {
    return data.itemListElement || data.mainEntity?.itemListElement || [];
}

async function ensureLatestScrapeTable(): Promise<void> {
    await sql`
        create table if not exists latest_scrape (
            id text primary key,
            name text,
            scraped_at timestamptz not null
        )
    `;
}

async function getLatestScrapeRecord(): Promise<LatestScrapeRecord | null> {
    const rows = await sql`
        select id, name, scraped_at
        from latest_scrape
        order by scraped_at desc
        limit 1
    `;

    return (rows[0] as LatestScrapeRecord | undefined) ?? null;
}

async function upsertLatestScrapeRecord(result: ScrapeResult): Promise<void> {
    const item = findFirst(result.breadcrumbs, (entry) => entry.position === 1);
    if (!item) {
        return;
    }

    const itemUrl = getBreadcrumbItemUrl(item);
    const itemName = getBreadcrumbItemName(item);

    if (!isNonEmptyString(itemUrl)) {
        return;
    }

    const id = getTrailingNumberId(itemUrl);
    if (!id) {
        return;
    }

    try {
        await ensureLatestScrapeTable();
    } catch (e) {
        logError(e);
        return;
    }

    const latest = await getLatestScrapeRecord();

    let idToStore = id;
    let nameToStore = itemName;

    if (latest && latest.id !== id) {
        idToStore = latest.id;
        nameToStore = latest.name ?? null;
        item.name = latest.name ?? item.name;
        if (typeof item.item === "string") {
            item.item = `${SCRAPER_CONFIG.baseUrl}/recommerce/forsale/item/${latest.id}`;
        } else {
            item.item = {
                ...(typeof item.item === "object" ? item.item : {}),
                url: `${SCRAPER_CONFIG.baseUrl}/recommerce/forsale/item/${latest.id}`,
                name: latest.name ?? itemName ?? undefined,
            };
        }
    }

    await sql`
        insert into latest_scrape (id, name, scraped_at)
        values (
            ${idToStore},
            ${nameToStore},
            ${result.scrapedAt}
        )
        on conflict (id) do update set
            name = excluded.name,
            scraped_at = excluded.scraped_at
    `;
}

// Configuration
const SCRAPER_CONFIG = {
    baseUrl: "https://www.blocket.se",
    targetUrl:
        "https://www.blocket.se/recommerce/forsale/search?dealer_segment=3&sort=PUBLISHED_DESC&sub_category=1.71.3945",
    userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    timeout: 30000,
};

// Method 1: Using Axios + Cheerio (faster, try first)
async function fetchScrapeResultWithCheerio(url: string): Promise<ScrapeResult> {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), SCRAPER_CONFIG.timeout);

    const response = await fetch(url, {
        headers: {
            "User-Agent": SCRAPER_CONFIG.userAgent,
            Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            "Accept-Language": "sv-SE,sv;q=0.9,en-US;q=0.8,en;q=0.7",
        },
        signal: controller.signal,
    }).finally(() => clearTimeout(timeoutId));

    if (!response.ok) {
        throw createHttpError(response.status, response.statusText);
    }

    const html = await response.text();
    const $ = cheerio.load(html);

    // Target the #seoStructuredData script tag
    const seoBreadcrumbsScript = $("#seoStructuredData").html();

    if (!seoBreadcrumbsScript) {
        return {
            breadcrumbs: [],
            rawData: null,
            scrapedAt: getCurrentTimestamp(),
        };
    }

    const data: SeoBreadcrumbData = JSON.parse(seoBreadcrumbsScript);
    return {
        breadcrumbs: getSeoItemList(data),
        rawData: data,
        scrapedAt: getCurrentTimestamp(),
    };
}

// Method 2: Using Puppeteer (fallback for JS-rendered content)
async function fetchScrapeResultWithPuppeteer(url: string): Promise<ScrapeResult> {
    let browser: Browser | null = null;

    try {
        browser = await puppeteer.launch({
            headless: true,
            args: ["--no-sandbox", "--disable-setuid-sandbox"],
        });

        const page: Page = await browser.newPage();
        await page.setUserAgent(SCRAPER_CONFIG.userAgent);

        await page.goto(url, {
            waitUntil: "networkidle2",
            timeout: SCRAPER_CONFIG.timeout,
        });

        // Extract the #seoStructuredData script content
        const seoBreadcrumbsData = await page.evaluate(() => {
            const scriptTag = (globalThis as any).document?.querySelector?.("#seoStructuredData");
            if (!scriptTag) return null;

            try {
                return JSON.parse(scriptTag.textContent || "");
            } catch {
                return null;
            }
        });

        if (!seoBreadcrumbsData) {
            return {
                breadcrumbs: [],
                rawData: null,
                scrapedAt: getCurrentTimestamp(),
            };
        }

        return {
            breadcrumbs: getSeoItemList(seoBreadcrumbsData),
            rawData: seoBreadcrumbsData,
            scrapedAt: getCurrentTimestamp(),
        };
    } finally {
        if (browser) {
            await browser.close();
        }
    }
}

// Main scraper function
async function loadScrapeResult(url: string = SCRAPER_CONFIG.targetUrl): Promise<ScrapeResult> {
    // Try Cheerio first (faster)
    try {
        const result = await fetchScrapeResultWithCheerio(url);
        if (result.breadcrumbs.length > 0 || result.rawData) {
            return result;
        }
    } catch (e) {
        logError(e);
    }

    // Fallback to Puppeteer
    return await fetchScrapeResultWithPuppeteer(url);
}

async function closeConnections(): Promise<void> {
    await sql.close();
}

// Main execution
async function runScrapePipeline(): Promise<void> {
    try {
        const result = await loadScrapeResult();
        await upsertLatestScrapeRecord(result);
        try {
            await closeConnections();
            process.exit(0);
        } catch (closeError) {
            logError(closeError);
            process.exit(1);
        }
    } catch (e) {
        logError(e);
        try {
            await closeConnections();
        } catch (closeError) {
            logError(closeError);
        }
        process.exit(1);
    }
}

runScrapePipeline();