import { ORIGIN, mailboxPages } from './browser.mjs';
import { classifyStatus } from './status.mjs';

const panel = '.j-logs:visible';
const active = 'ul.j-logs-nav > li.z-current > a:visible';
const table = '.j-logs-panel .lst-ct > table:visible';
const pager = '.j-logs-panel .lst-hd .pagination .u-page:visible';
const manual = '请在独立窗口登录，进入「应用中心 → 自助查询 → 发信查询」，等待列表加载完成再试。';

// Executed in the page. Only return matching rows from the selected sent log.
export function readPage(element, { origin, recipient, subject, limit }) {
  const root = element.closest('.j-logs');
  if (location.origin !== origin || window !== window.top ||
      root?.querySelector('ul.j-logs-nav > li.z-current > a')?.innerText.trim() !== '发信查询') return null;
  const header = element.querySelector('tr:has(th)');
  if (!header) return null;
  const names = [...header.cells].map(c => c.innerText.replace(/\s/g, ''));
  const time = names.indexOf('时间');
  const title = names.indexOf('主题');
  const to = names.indexOf('收件人');
  const status = names.indexOf('状态');
  if ([time, title, to, status].includes(-1)) return null;

  const rows = [];
  let skipped = false;
  const clean = text => text.trim().replace(/\s+/g, ' ');
  for (const row of element.rows) {
    if (row === header || !row.checkVisibility() || !row.getClientRects().length) continue;
    const cells = [...row.cells];
    // Never assign a group summary, a date separator or a shifted cell to a person.
    if (cells.length !== names.length || cells.some(c => c.colSpan !== 1 || c.rowSpan !== 1)) {
      skipped = true;
      continue;
    }
    const caption = clean(cells[title].innerText);
    if (subject && !caption.toLowerCase().includes(subject.toLowerCase())) continue;
    const address = clean(cells[to].innerText);
    // Coremail can repeat the same address as both display name and mailbox.
    const found = address.match(/[\w.!#$%&'*+/=?^_\x60{|}~-]+@[\w.-]+\.[a-z]{2,}(?![\w.-])/gi) ?? [];
    const matches = [...new Set(found)];
    const sentTime = clean(cells[time].innerText);
    if (matches.length !== 1 || found.length !== address.split('@').length - 1 ||
        /所有收件人|全部收件人|等\s*\d+\s*人/.test(address) ||
        !/^\d{4}-\d\d?-\d\d? \d\d?:\d\d(?::\d\d)?$/.test(sentTime)) {
      skipped = true;
      continue;
    }
    if (recipient && matches[0].toLowerCase() !== recipient.toLowerCase()) continue;
    const cell = cells[status];
    const labels = [clean(cell.innerText)];
    for (const icon of [cell, ...cell.querySelectorAll('i, img, span, svg')]) {
      if (!icon.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      for (const attr of ['title', 'aria-label', 'alt']) {
        const label = icon.getAttribute(attr);
        if (label) labels.push(label.slice(0, 257));
      }
    }
    rows.push({ recipient: matches[0], subject: caption.slice(0, 240), sentTime, labels });
    if (rows.length > limit) break;
  }
  return { rows, skipped };
}

async function navigate(page) {
  const logs = page.locator(panel);
  const sent = logs.locator('ul.j-logs-nav > li > a:visible').filter({ hasText: /^发信查询$/ });
  const self = page.locator('li > a > span:visible').filter({ hasText: /^自助查询$/ });
  if (!await sent.count()) {
    if (!await self.count()) {
      const apps = page.locator('aside [title="应用中心"]:visible');
      if (await apps.count() !== 1) return false;
      await apps.click({ timeout: 2500 });
    }
    await self.click({ timeout: 3000 });
  }
  if (new URL(page.url()).origin !== ORIGIN) return false;
  if (!await logs.locator(active).filter({ hasText: /^发信查询$/ }).count()) {
    await sent.click({ timeout: 3500 });
  }
  await logs.locator(active).filter({ hasText: /^发信查询$/ }).waitFor({ timeout: 3000 });
  await logs.locator(table).locator('th').filter({ hasText: /^收件人$/ }).first().waitFor({ timeout: 5000 });
  return true;
}

async function pageNumbers(logs) {
  const button = logs.locator(pager + ' .u-page-btntext');
  if (!await button.count()) return { page: 1, pages: 1 };
  const parts = (await button.innerText({ timeout: 1500 })).match(/^\s*(\d+)\s*\/\s*(\d+)\s*$/);
  if (!parts) return null;
  return { page: Number(parts[1]), pages: Number(parts[2]) };
}

async function selectPage(logs, target) {
  const numbers = await pageNumbers(logs);
  if (!numbers || !target || target === numbers.page) return numbers;
  if (target > numbers.pages) return null;
  const bar = logs.locator(pager);
  const current = await logs.locator(table + ' tr:has(td)').first().elementHandle({ timeout: 2000 });
  await bar.locator('.u-page-btn').click({ timeout: 2000 });
  const selected = new RegExp('^\\s*' + target + '\\s*/\\s*' + numbers.pages + '\\s*$');
  await bar.locator('.u-page-menu li a:visible').filter({ hasText: selected }).click({ timeout: 2000 });
  await current.waitForElementState('hidden', { timeout: 4000 });
  await bar.locator('.u-page-btntext').filter({ hasText: selected }).waitFor({ timeout: 4000 });
  return pageNumbers(logs);
}

export async function checkSent(context, query) {
  const pages = mailboxPages(context);
  if (pages.length !== 1) return { error: '请只保留一个已登录的北航邮箱标签页。' };
  if (!query.recipient && !query.subject) return { error: '请指定主题或收件人。' };
  const page = pages[0];
  try {
    if (!await navigate(page)) return { error: manual };
    const logs = page.locator(panel);
    const numbers = await selectPage(logs, query.page);
    if (!numbers || (query.page && numbers.page !== query.page)) {
      return { error: '无法定位该页，请在发信查询中确认页码。' };
    }
    const snapshot = await logs.locator(table).evaluate(readPage, { ...query, origin: ORIGIN }, { timeout: 3000 });
    if (!snapshot) return { error: manual };
    const records = snapshot.rows.slice(0, query.limit).map(({ labels, ...row }) => ({
      ...row, ...classifyStatus(labels),
    }));
    return {
      source: '北航邮箱 · 发信查询', ...numbers, records,
      truncated: snapshot.rows.length > query.limit, skipped: snapshot.skipped,
      note: '仅当前页快照，已打开的列表不自动刷新。sentTime 为发信时间。read / unread 表示系统明确显示已读 / 未读。无匹配、仅投递成功和 unknown 均无法判断是否已读。',
    };
  } catch {
    return { error: manual };
  }
}
