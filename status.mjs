// Only matching a whole, known status can contribute evidence. Do not echo
// arbitrary tooltip text, which can contain addresses or message subjects.
const phrases = {
  read: [
    '已读', '已阅读', '对方已读', '对方已阅读', '收件人已读', '收件人已阅读',
    '已被对方阅读', '信件已被对方阅读', '邮件已被对方阅读', 'Read', 'Already read',
  ],
  unread: [
    '未读', '未阅读', '尚未阅读', '对方未读', '对方未阅读', '对方尚未阅读',
    '收件人未读', '收件人未阅读', '信件未被对方阅读', '信件尚未被对方阅读',
    '邮件未被对方阅读', '邮件尚未被对方阅读', 'Unread', 'Not yet read', 'Not read',
  ],
  delivered: [
    '已投递', '投递成功', '已送达', '成功投递', '已投递到对方邮箱',
    '成功到达对方邮箱', '成功到达对方服务器', 'Delivered',
    "Successfully delivered to user's mailbox", 'Successfully delivered to mail server',
  ],
  failed: ['投递失败', '发送失败', '投递不成功', '已退信', 'Delivery failed', 'Undeliverable'],
};
const known = new Map();
for (const [state, labels] of Object.entries(phrases)) {
  for (const phrase of labels) known.set(phrase.toLowerCase(), { state, phrase });
}

function unknown() {
  return { read: 'unknown', delivery: 'unknown', evidence: [] };
}

/** Pass only the status cells of one recipient in Coremail's sent records. */
export function classifyStatus(labels) {
  const states = new Set();
  const evidence = new Set();
  if (!Array.isArray(labels)) return unknown();
  for (const raw of labels) {
    if (typeof raw !== 'string' || raw.length > 256) return unknown();
    const label = raw.normalize('NFKC').trim().replace(/\s+/g, ' ');
    if (!label) continue;
    // Accept compound labels like “投递成功（对方已读）”. Every part must
    // match, so a condition, action, count or other qualifier vetoes the row.
    const parts = label.replace(/^([^()]+)\(([^()]+)\)$/, '$1,$2')
      .split(/[,;|]|(?<=\p{Script=Han}) (?=\p{Script=Han})/u);
    for (const part of parts) {
      const match = known.get(part.trim().toLowerCase());
      if (!match) return unknown();
      states.add(match.state);
      evidence.add(match.phrase);
    }
  }
  if (states.has('read') && states.has('unread')) return unknown();
  if (states.has('failed') && states.size > 1) return unknown();
  return {
    read: states.has('read') ? 'read' : states.has('unread') ? 'unread' : 'unknown',
    delivery: states.has('delivered') ? 'delivered' : states.has('failed') ? 'failed' : 'unknown',
    evidence: [...evidence],
  };
}
