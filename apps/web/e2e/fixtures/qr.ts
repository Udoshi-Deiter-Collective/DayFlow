import type { Locator, Page } from '@playwright/test';
import jsQR from 'jsqr';

/** Reads a QR code from a picture of the page, as a camera would. */
export async function scanQr(page: Page, code: Locator): Promise<string | undefined> {
  const png = await code.screenshot();
  const reader = await page.context().newPage();
  const { data, width, height } = await reader.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No canvas');
    context.drawImage(image, 0, 0);
    const pixels = context.getImageData(0, 0, image.width, image.height).data;
    return { data: Array.from(pixels), width: image.width, height: image.height };
  }, png.toString('base64'));
  await reader.close();
  return jsQR(new Uint8ClampedArray(data), width, height, { inversionAttempts: 'dontInvert' })
    ?.data;
}
