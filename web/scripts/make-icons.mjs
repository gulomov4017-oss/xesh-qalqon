// Draws the app icons (public/icons/*.png) from the same shield as
// public/favicon.svg, with the installed Chrome. Run after changing the
// shield: `node scripts/make-icons.mjs`. The PNGs are committed.
//
// - icon-192/512: the shield on a rounded dark square ("any" purpose);
// - maskable-512: a full dark square, the shield inside the central 60 %
//   that every launcher mask keeps;
// - apple-touch-icon (180): a full square; iOS rounds the corners itself.

import { mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const out = new URL('../public/icons/', import.meta.url).pathname;
const BACKGROUND = '#0b0f14';
const SHIELD = [
  '<path d="M16 2 4 6.5v8.2C4 22.3 9.1 28.2 16 30c6.9-1.8 12-7.7 12-15.3V6.5Z" fill="#3b82f6"/>',
  '<path d="M11 16.5 14.5 20 21.5 12" fill="none" stroke="#fff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>',
].join('');

/** An SVG of `size` px: background shape, then the 32-unit shield scaled to `share` of the size. */
function svg(size, { rounded, share }) {
  const scale = (size * share) / 32;
  const offset = (size - 32 * scale) / 2;
  const radius = rounded ? size * 0.22 : 0;
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">` +
    `<rect width="${size}" height="${size}" rx="${radius}" fill="${BACKGROUND}"/>` +
    `<g transform="translate(${offset} ${offset}) scale(${scale})">${SHIELD}</g></svg>`
  );
}

const icons = [
  { file: 'icon-192.png', size: 192, rounded: true, share: 0.72 },
  { file: 'icon-512.png', size: 512, rounded: true, share: 0.72 },
  { file: 'maskable-512.png', size: 512, rounded: false, share: 0.56 },
  { file: 'apple-touch-icon.png', size: 180, rounded: false, share: 0.66 },
];

mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: process.env.XQ_PW_CHANNEL ?? 'chrome' });
for (const icon of icons) {
  const page = await browser.newPage({ viewport: { width: icon.size, height: icon.size } });
  await page.setContent(`<body style="margin:0;background:transparent">${svg(icon.size, icon)}</body>`);
  await page.locator('svg').screenshot({ path: `${out}${icon.file}`, omitBackground: true });
  await page.close();
  console.log(`public/icons/${icon.file}`);
}
await browser.close();
