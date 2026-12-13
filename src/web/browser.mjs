export const ORIGIN = 'https://mail.buaa.edu.cn';

export function mailboxPages(context) {
  return context.pages().filter(page => new URL(page.url()).origin === ORIGIN);
}

export async function openMailbox() {
  // Do not inherit protocol debugging, TLS key logging or unrelated app credentials.
  for (const key of ['DEBUG', 'PWDEBUG', 'SSLKEYLOGFILE', 'NODE_DEBUG']) delete process.env[key];
  const { chromium } = await import('playwright-core');
  const env = { PATH: '/usr/bin:/bin' };
  for (const key of ['HOME', 'TMPDIR', 'USER', 'LANG', '__CF_USER_TEXT_ENCODING']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const browser = await chromium.launch({
    channel: 'chrome', headless: false, chromiumSandbox: true, timeout: 15000, env,
  });
  try {
    const context = await browser.newContext({ acceptDownloads: false, viewport: null, locale: 'zh-CN' });
    const page = await context.newPage();
    await page.goto(ORIGIN + '/', { waitUntil: 'domcontentloaded', timeout: 20000 });
    return context;
  } catch (error) {
    await browser.close();
    throw error;
  }
}
