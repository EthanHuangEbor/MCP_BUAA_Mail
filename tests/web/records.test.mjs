import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright-core';
import { checkSent } from '../../src/web/records.mjs';

let browser;
before(async () => {
  browser = await chromium.launch({ channel: 'chrome', headless: true, chromiumSandbox: true });
});
after(async () => { await browser?.close(); });

const recipient = 'teacher@buaa.edu.cn';
const address = `"老师" ${recipient}`;
const query = { recipient, subject: '答辩', limit: 5 };
const url = 'https://mail.buaa.edu.cn/';
const row = (time, status, to = address, subject = '答辩安排') => `
  <tr><td>2026-12-13 ${time}</td><td>${subject}</td><td>${to}</td><td>${status}</td>
  <td><button onclick="document.body.dataset.recalled='yes'">召回</button></td></tr>`;
const table = (rows) => `<div class="lst-ct"><table><tbody>
  <tr><th>时 间</th><th>主 题</th><th>收件人</th><th>状态</th><th>操作</th></tr>
  ${rows}</tbody></table></div>`;
const logs = (rows) => `<div class="j-logs">
  <ul class="j-logs-nav"><li class="z-current"><a>发信查询</a></li><li><a>登录查询</a></li></ul>
  <div class="j-logs-panel">${table(rows)}</div></div>`;

async function fixture(t, html, target = url) {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  t.after(() => context.close());
  // No requests, including navigations to the official hostname, leave this fixture.
  await context.route('**/*', route => route.request().url() === target
    ? route.fulfill({ contentType: 'text/html; charset=utf-8', body: html })
    : route.abort());
  const page = await context.newPage();
  await page.goto(target);
  return { context, page };
}

test('keep same-subject messages separate and match the exact recipient and subject together', async t => {
  const { context, page } = await fixture(t, logs(
    row('09:30', '信件已被对方阅读') +
    row('09:29', '未读', 'otherteacher@buaa.edu.cn', '答辩保密事项') +
    row('09:29', '已读', 'teacher@buaa.edu.cn2') +
    row('09:28', '已读', address, '保密事项') +
    row('09:27', '成功到达对方邮箱')
  ) + table(row('09:26', '未读')));
  const result = await checkSent(context, query);
  assert.deepEqual(result.records, [
    { recipient, subject: '答辩安排', sentTime: '2026-12-13 09:30',
      read: 'read', delivery: 'unknown', evidence: ['信件已被对方阅读'] },
    { recipient, subject: '答辩安排', sentTime: '2026-12-13 09:27',
      read: 'unknown', delivery: 'delivered', evidence: ['成功到达对方邮箱'] },
  ]);
  assert.doesNotMatch(JSON.stringify(result), /保密|otherteacher|老师/);
  assert.equal(await page.locator('body').getAttribute('data-recalled'), null);
});

test('open self-service from the app center when the logs are closed', async t => {
  const { context } = await fixture(t, `
    <aside><button title="应用中心" onclick="document.querySelector('ul').hidden=false">应用中心</button></aside>
    <ul hidden><li><a onclick="document.querySelector('main').hidden=false"><span>自助查询</span></a></li></ul>
    <main hidden>${logs(row('09:30', '信件尚未被对方阅读'))}</main>`);
  const result = await checkSent(context, { recipient, limit: 5 });
  assert.equal(result.records[0].read, 'unread');
  assert.equal(await context.pages()[0].locator('main').isVisible(), true);
});

test('ignore collapsed groups and never infer a status from the subject, buttons or private text', async t => {
  const { context } = await fixture(t, logs(
    row('09:31', '已读', `${recipient} 等 3 人`) +
    row('09:30', '已读', `${recipient}, hidden@example.org`) +
    row('09:29', '待确认，已读？secret@example.org', address, '答辩已读')
  ));
  const result = await checkSent(context, { subject: '答辩', limit: 5 });
  assert.equal(result.records.length, 1);
  assert.equal(result.records[0].sentTime, '2026-12-13 09:29');
  assert.equal(result.records[0].read, 'unknown');
  assert.deepEqual(result.records[0].evidence, []);
  assert.doesNotMatch(JSON.stringify(result), /example\.org/);
});

test('match repeated address, apply limit, and show icons only from the status column', async t => {
  const { context } = await fixture(t, logs(
    row('09:30', '<i title="信件已被对方阅读"></i><i style="visibility:hidden" title="未读"></i>', `"${recipient}" ${recipient}`) +
    row('09:29', '投递成功') + row('09:28', '已读', '所有收件人 (17)')
  ));
  const result = await checkSent(context, { recipient: recipient.toUpperCase(), limit: 1 });
  assert.deepEqual(result.records.map(r => r.read), ['read']);
  assert.equal(result.truncated, true);
  const empty = await checkSent(context, { subject: '没有这个主题', limit: 5 });
  assert.deepEqual(empty.records, []);
});

test('page changes wait for the old result to disappear and reject out-of-range requests', async t => {
  const menu = `<div class="lst-hd"><div class="pagination"><div class="u-page">
    <button class="u-page-btn" onclick="this.nextElementSibling.hidden=false">
      <span class="u-page-btntext">1/2</span></button>
    <ul class="u-page-menu" hidden><li><a onclick="goNext()">2/2</a></li></ul>
    </div></div></div>
    <script>function goNext() {
      document.querySelector('.u-page-btntext').textContent='2/2';
      setTimeout(() => document.querySelector('.lst-ct').outerHTML =
        ${JSON.stringify(table(row('08:30', '未读')))}, 100);
    }</script>`;
  const html = logs(row('09:30', '已读')).replace('<div class="lst-ct">', menu + '<div class="lst-ct">');
  const { context } = await fixture(t, html);
  const result = await checkSent(context, { ...query, page: 2 });
  assert.equal(result.page, 2);
  assert.equal(result.records[0].read, 'unread');
  assert.ok((await checkSent(context, { ...query, page: 3 })).error);
});

const sample = logs(row('09:30', '已读'));
for (const [name, html, target] of [
  ['lookalike host', sample, 'https://mail.buaa.edu.cn.example.org/'],
  ['unrelated table', table(row('09:30', '已读')), url],
  ['login log', sample.replace('发信查询', '登录查询'), url],
]) {
  test(`reject ${name}`, async t => {
    const { context } = await fixture(t, html, target);
    const result = await checkSent(context, query);
    assert.equal(typeof result.error, 'string');
    assert.doesNotMatch(JSON.stringify(result), /答辩安排|teacher@/);
  });
}
