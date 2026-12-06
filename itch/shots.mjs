// Captures itch.io screenshots (1280×800) of the live build: node itch/shots.mjs [baseUrl]
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const base = process.argv[2] ?? 'https://yo5on.github.io/Typecraft/';
const out = (name) => fileURLToPath(new URL(`./shots/${name}.png`, import.meta.url));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
await page.addInitScript(() => {
  if (sessionStorage.getItem('shots-init')) return;
  sessionStorage.setItem('shots-init', '1');
  localStorage.clear();
  localStorage.setItem('typix.settings', JSON.stringify({ onboarded: true }));
});
await page.goto(base);
await page.waitForTimeout(800);

/** Types `n` characters of the current target text at a human-ish pace. */
async function typeSome(n, delay = 60) {
  const box = page.locator('[data-target]').first();
  const target = (await box.getAttribute('data-target')) ?? '';
  const pos = Number((await box.getAttribute('data-pos')) ?? 0);
  await page.keyboard.type(target.slice(pos, pos + n), { delay });
}

// Stats and practice results are left out: the bot's typing speed would show fake WPM.

// 1. Lesson with animated hands, mid-drill.
await page.goto(`${base}#/learn`);
await page
  .getByRole('button', { name: /^2\.1 · / })
  .first()
  .click();
for (let i = 0; i < 12 && !(await page.locator('[data-step="drill"]').count()); i++) {
  const kind = await page.locator('[data-step]').getAttribute('data-step');
  if (kind === 'find') {
    for (const c of (await page.locator('[data-step]').getAttribute('data-keys')) ?? '')
      await page.keyboard.press(c);
  } else await page.keyboard.press('Space');
  await page.waitForTimeout(400);
}
await typeSome(9, 120);
await page.waitForTimeout(300);
await page.screenshot({ path: out('1-lesson') });

// 2. Free Practice test, mid-run.
await page.goto(`${base}#/practice`);
await page.waitForTimeout(500);
await page.keyboard.press('Enter');
await page.waitForTimeout(400);
await typeSome(60, 70);
await page.screenshot({ path: out('2-practice') });

// 3. Fight, mid-exchange.
await page.goto(`${base}#/fight`);
await page.waitForTimeout(1500);
await page.screenshot({ path: out('4-fight-start') });
// The fight prompt has no data-target: read the boxed next letter and press it.
for (let i = 0; i < 22; i++) {
  const ch = await page
    .locator('[class*="chip"] [class*="caret"]')
    .first()
    .textContent({ timeout: 3000 })
    .catch(() => null);
  if (!ch) break;
  await page.keyboard.press(ch === ' ' ? 'Space' : ch.toLowerCase());
  await page.waitForTimeout(170);
}
await page.screenshot({ path: out('5-fight') });

await page.goto(base);
await page.waitForTimeout(600);
await page.screenshot({ path: out('7-menu') });
await browser.close();
