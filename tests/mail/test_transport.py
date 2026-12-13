"""Offline tests. Both mail clients are patched before any transport operation."""
import smtplib
import ssl
import unittest
from email.message import EmailMessage
from unittest.mock import patch

import mail_transport as mail

ACCOUNT = 'demo@buaa.edu.cn'
TO = 'recipient@example.org'
PASSWORD = 'fake-test-value'
SEND = {'recipient': TO, 'subject': '测试标题', 'body': '第一行\n第二行'}


class TestTransport(unittest.TestCase):
    def setUp(self):
        imap = patch.object(mail.imaplib, 'IMAP4_SSL')
        smtp = patch.object(mail.smtplib, 'SMTP_SSL')
        self.imap = imap.start()
        self.smtp = smtp.start()
        self.addCleanup(imap.stop)
        self.addCleanup(smtp.stop)
        self.reader = self.imap.return_value
        self.reader.select.return_value = 'OK', [b'3']
        self.reader.response.return_value = 'UIDVALIDITY', [b'33']
        self.sender = self.smtp.return_value
        self.sender.send_message.return_value = {}

    def assert_tls(self, context):
        self.assertTrue(context.check_hostname)
        self.assertEqual(context.verify_mode, ssl.CERT_REQUIRED)
        self.assertGreaterEqual(context.minimum_version, ssl.TLSVersion.TLSv1_2)

    def test_check_account_logs_in_without_selecting(self):
        self.assertIsNone(mail.check_account(ACCOUNT, PASSWORD))
        self.reader.login.assert_called_once_with(ACCOUNT, PASSWORD)
        self.reader.logout.assert_called_once()
        self.reader.select.assert_not_called()
        self.reader.uid.assert_not_called()
        self.smtp.assert_not_called()

    def test_reject_password_controls_spaces_and_excess_length(self):
        for bad in ('', 'a b', 'x' * 257, '\n', 'a\u200bc', 'abc\u202e', '中文', '\x7f'):
            with self.assertRaises(mail.TransportError):
                mail.check_account(ACCOUNT, bad)
        self.imap.assert_not_called()

    def test_header_listing(self):
        header = ('From: Demo <demo@example.org>\r\n'
                  'Subject: =?UTF-8?B?5rWL6K+V?=\r\nDate: Thu, 1 Jan 2026 01:00:00 +0000\r\n\r\n').encode()
        self.reader.uid.side_effect = [
            ('OK', [b'14 16 15']),
            ('OK', [(b'3 (UID 16 BODY[HEADER.FIELDS (FROM SUBJECT DATE)]<0> {125}', header), b')']),
            ('OK', [(b'2 (BODY[HEADER.FIELDS (FROM SUBJECT DATE)]<0> {125}', header), b' UID 15)']),
        ]
        page = mail.list_inbox(ACCOUNT, PASSWORD, limit=2, unread_only=True, before_uid=17)
        self.assertEqual([r['id'] for r in page['messages']], ['33:16', '33:15'])
        self.assertEqual(page['messages'][0]['subject'], '测试')
        self.assertEqual(page['nextBeforeUid'], 15)
        self.assertNotIn('body', page['messages'][0])
        self.assertEqual(self.imap.call_args.args, ('mail.buaa.edu.cn', 993))
        self.assert_tls(self.imap.call_args.kwargs['ssl_context'])
        self.reader.select.assert_called_once_with('INBOX', readonly=True)
        self.reader.response.assert_called_once_with('UIDVALIDITY')
        calls = self.reader.uid.call_args_list
        self.assertEqual(calls[0].args, ('SEARCH', None, 'UNSEEN', 'UID', '1:16'))
        for call in calls[1:]:
            self.assertEqual(call.args[2], '(UID BODY.PEEK[HEADER.FIELDS (FROM SUBJECT DATE)]<0.16384>)')
        self.reader.logout.assert_called_once()
        self.reader.close.assert_not_called()

    def test_empty_and_limits(self):
        self.reader.uid.return_value = 'OK', [b'']
        self.assertEqual(mail.list_inbox(ACCOUNT, PASSWORD), {'messages': []})
        for limit in (0, 11, False):
            with self.assertRaises(mail.TransportError):
                mail.list_inbox(ACCOUNT, PASSWORD, limit=limit)
        for bad in ('33:1\r\n', '33:*', '33:0', '4294967296:1'):
            with self.assertRaises(mail.TransportError):
                mail.read_message(ACCOUNT, PASSWORD, message_id=bad)
        self.imap.assert_called_once()

    def read(self, msg):
        raw = msg.as_bytes()
        self.reader.uid.side_effect = [
            ('OK', [f'1 (UID 7 RFC822.SIZE {len(raw)})'.encode()]),
            ('OK', [(b'1 (UID 7 BODY[]<0> {123}', raw), b')']),
        ]
        result = mail.read_message(ACCOUNT, PASSWORD, message_id='33:7')
        calls = self.reader.uid.call_args_list[-2:]
        self.assertEqual(calls[0].args, ('FETCH', '7', '(UID RFC822.SIZE)'))
        self.assertEqual(calls[1].args, ('FETCH', '7', f'(UID BODY.PEEK[]<0.{len(raw)}>)'))
        return result

    def test_mime_and_truncation(self):
        msg = EmailMessage()
        msg.set_content('汉' * 6100, charset='gbk', cte='base64')
        msg.add_alternative('<p>Other</p>', subtype='html')
        msg.add_attachment('private', filename='private.txt')
        result = self.read(msg)
        self.assertEqual(result['body'], '汉' * 6000)
        self.assertTrue(result['truncated'])

    def test_html_no_fetch_no_attachments_or_nested_messages(self):
        msg = EmailMessage()
        msg.set_content('<style>secret</style><p>正文 &amp; 文本</p><img src="https://example.org/">'
                        '<script>secret</script>', subtype='html')
        msg.add_attachment('hidden', filename='private.txt')
        nested = EmailMessage()
        nested.set_content('nested')
        msg.add_attachment(nested)
        with patch('socket.create_connection', side_effect=AssertionError):
            self.assertEqual(self.read(msg)['body'], '正文 & 文本')

    def test_stale_ids_and_large_messages(self):
        with self.assertRaises(mail.TransportError):
            mail.read_message(ACCOUNT, PASSWORD, message_id='34:7')
        self.reader.uid.assert_not_called()
        for bad in (b'1 (UID 7 RFC822.SIZE 2097153)', b'1 (UID 8 RFC822.SIZE 55)', None):
            self.reader.uid.return_value = 'OK', [bad]
            with self.assertRaises(mail.TransportError):
                mail.read_message(ACCOUNT, PASSWORD, message_id='33:7')
        self.assertEqual(self.reader.uid.call_count, 3)

    def test_single_recipient_and_disconnect_after_acceptance(self):
        self.sender.quit.side_effect = OSError('disconnect')
        result = mail.send_message(ACCOUNT, PASSWORD, **SEND)
        self.assertEqual(result['status'], 'accepted')
        self.assertEqual(self.smtp.call_args.args, ('mail.buaa.edu.cn', 465))
        self.assert_tls(self.smtp.call_args.kwargs['context'])
        self.assertEqual(self.smtp.call_args.kwargs['local_hostname'], '[127.0.0.1]')
        self.sender.send_message.assert_called_once()
        call = self.sender.send_message.call_args
        self.assertEqual(call.kwargs, {'from_addr': ACCOUNT, 'to_addrs': [TO]})
        msg = call.args[0]
        self.assertEqual(msg.get_content_type(), 'text/plain')
        self.assertEqual(msg['Message-ID'], result['messageId'])
        self.assertNotIn('Cc', msg)
        self.assertNotIn('Bcc', msg)
        self.assertNotIn(PASSWORD.encode(), msg.as_bytes())

    def test_reject_unsafe_input_before_network(self):
        for update in ({'subject': 'ok\r\nBcc: x@example.org'}, {'recipient': TO + ',b@example.org'},
                       {'recipient': 'Demo <' + TO + '>'}, {'recipient': TO + '\r\n'}, {'body': ' '},
                       {'subject': '\u202etest'}, {'body': 'x' * 6001}, {'body': 'x\u200by'},
                       {'body': 'x\u202dy'}, {'subject': 'x\ufeffy'}, {'body': 'x\x00y'}):
            with self.assertRaises(mail.TransportError):
                mail.send_message(ACCOUNT, PASSWORD, **{**SEND, **update})
        self.smtp.assert_not_called()

    def test_no_retry_or_exception_leaks(self):
        self.sender.send_message.side_effect = smtplib.SMTPServerDisconnected(PASSWORD)
        with self.assertRaisesRegex(mail.TransportError, '结果待核') as raised:
            mail.send_message(ACCOUNT, PASSWORD, **SEND)
        self.assertNotIn(PASSWORD, str(raised.exception))
        self.sender.send_message.assert_called_once()
        self.reader.login.side_effect = OSError(PASSWORD)
        with self.assertRaises(mail.TransportError) as raised:
            mail.list_inbox(ACCOUNT, PASSWORD)
        self.assertNotIn(PASSWORD, str(raised.exception))
        self.reader.logout.assert_called_once()


if __name__ == '__main__':
    unittest.main()
