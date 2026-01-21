# Klocket — Blocket Watch Listing Scraper

Lightweight Bun + TypeScript scraper that extracts JSON-LD listing data from
Blocket, normalizes the newest listing (position 1), and upserts it into
PostgreSQL.

## Highlights
- Bun-first runtime with modern TypeScript
- Dual scraping strategy (fast fetch + Cheerio, fallback to Puppeteer)
- JSON-LD parsing for structured, stable data extraction
- PostgreSQL persistence with idempotent upsert
- Small, pure utility modules with strong typing

## Tech Stack
- Bun (runtime + `bun:sql`)
- TypeScript
- Cheerio
- Puppeteer
- PostgreSQL

## Architecture
- **Fetch/Parse:** Attempts a fetch+Cheerio parse first, then falls back to
  Puppeteer if needed.
- **Normalize:** Extracts the listing ID from the item URL and prepares the
  latest record.
- **Persist:** Ensures the `latest_scrape` table exists and upserts the latest
  listing.
- **Clean exit:** Closes DB connections and exits with a proper status code.

## Setup
```bash
bun install
```

## Environment
Set your database connection for Bun SQL:
```bash
export DATABASE_URL="postgres://user:pass@localhost:5432/klocket"
```

## Run
```bash
bun run index.ts
```

## Database Schema
The scraper creates (if missing) the table:
```
latest_scrape(
  id text primary key,
  name text,
  scraped_at timestamptz
)
```

## Notes
- The target URL is configured in `index.ts` under `SCRAPER_CONFIG`.
- JSON-LD data is pulled from `#seoStructuredData`.

## Why This Project
This project demonstrates real-world scraping patterns, defensive parsing,
structured data extraction, and production-grade persistence with Bun + Postgres.
