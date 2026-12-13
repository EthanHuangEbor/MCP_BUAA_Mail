import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyStatus } from '../../src/web/status.mjs';

const unknown = { read: 'unknown', delivery: 'unknown', evidence: [] };

test('Coremail reports a recipient read explicitly, including repeated icon titles', () => {
  assert.deepEqual(classifyStatus([' 信件已被对方阅读 ', '', '信件已被对方阅读']), {
    read: 'read', delivery: 'unknown', evidence: ['信件已被对方阅读'],
  });
  assert.deepEqual(classifyStatus(['ALREADY  READ']), {
    read: 'read', delivery: 'unknown', evidence: ['Already read'],
  });
});

test('delivery and reading are separate signals', () => {
  for (const label of ['已投递', '成功到达对方邮箱', '成功到达对方服务器', 'Delivered']) {
    assert.deepEqual(classifyStatus([label]), { ...unknown, delivery: 'delivered', evidence: [label] });
  }
  assert.deepEqual(classifyStatus(['投递失败']), { ...unknown, delivery: 'failed', evidence: ['投递失败'] });
  for (const label of ['未读', '信件尚未被对方阅读', 'Not yet read']) {
    assert.deepEqual(classifyStatus([label]), { ...unknown, read: 'unread', evidence: [label] });
  }
});

test('compatible signals can share a cell or come from separate columns', () => {
  for (const labels of [['投递成功', '对方已读'], ['投递成功（对方已读）'], ['投递成功\n对方已读']]) {
    assert.deepEqual(classifyStatus(labels), {
      read: 'read', delivery: 'delivered', evidence: ['投递成功', '对方已读'],
    });
  }
  assert.deepEqual(classifyStatus(['已送达，未读']), {
    read: 'unread', delivery: 'delivered', evidence: ['已送达', '未读'],
  });
});

test('reject ambiguous labels, actions, aggregates, private text and contradictory metadata', () => {
  for (const labels of [
    [], [''], ['未确认已读'], ['若对方已读'], ['未知，已读'], ['无已读回执'], ['是否已读？'],
    ['标为未读'], ['已读回执'], ['召回全部邮件'], ['所有收件人 (17)', '已读'], ['已读 2 人'],
    ['已投递（阅读状态未知）'], ['已读', '未读'], ['投递成功', '投递失败'], ['已读', '投递失败'],
    ['未读', '投递失败'], ['已读', 'a@example.org'], ['Read receipt'], ['Not delivered'],
    ['Mark as read'], ['Read if delivered'], ['已读' + ' '.repeat(256)], null, '已读', [42],
  ]) {
    assert.deepEqual(classifyStatus(labels), unknown, JSON.stringify(labels));
  }
});
