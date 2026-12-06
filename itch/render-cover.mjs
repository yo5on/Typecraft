// Renders itch/cover.html to itch/cover.png at 2x (1260×1000, itch.io's recommended 630×500 doubled).
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const html = new URL('./cover.html', import.meta.url);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 630, height: 500 }, deviceScaleFactor: 2 });
await page.goto(html.href);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: fileURLToPath(new URL('./cover.png', import.meta.url)) });
await browser.close();
