"""Exercise local approval and session boundaries without a GUI or network."""
import json
import unittest
from pathlib import Path
from unittest.mock import patch

import mail_worker as worker

LOGIN = dict(approved=True, account='demo@buaa.edu.cn', password='test-only')
SEND = dict(recipient='person@example.org', subject='示例', body='第一行\n第二行')
ITEM = dict(id='45:7', subject='private-title', sender='private@example.org')


class InstallationTests(unittest.TestCase):
    def test_worker_uses_the_review_binary_built_by_setup(self):
        repo = Path(__file__).resolve().parents[2]
        self.assertEqual(worker.REVIEW_BINARY, repo / 'build' / 'Review')


class WorkerTests(unittest.TestCase):
    def setUp(self):
        self.session = worker.Session()
        self.call = self.session.handle
        for target, name in [(worker, 'dialog')] + [
                (worker.mail, n) for n in ('check_account', 'list_inbox', 'read_message', 'send_message')]:
            mock = patch.object(target, name)
            setattr(self, name, mock.start())
            self.addCleanup(mock.stop)
        self.dialog.return_value = {'approved': False}
        self.list_inbox.return_value = {'messages': [ITEM]}
        self.read_message.return_value = dict(ITEM, body='private-body')
        self.send_message.return_value = {'status': 'accepted'}

    def connect(self):
        self.dialog.return_value = LOGIN
        result = self.call('connect', {})
        self.assertTrue(result['connected'])
        for secret in (LOGIN['account'], LOGIN['password']):
            self.assertNotIn(secret, str(result))
        self.dialog.reset_mock()
        self.dialog.return_value = {'approved': False}

    def test_cancelled_login_and_unauthenticated_access(self):
        self.assertFalse(self.call('connect', {})['connected'])
        for operation, args in [('list', {}), ('read', {'message_id': 'latest'}), ('send', SEND)]:
            self.assertIn('error', self.call(operation, args))
        for method in (self.check_account, self.list_inbox, self.read_message, self.send_message):
            method.assert_not_called()

    def test_login_must_validate_before_session_is_connected(self):
        self.dialog.return_value = LOGIN
        self.check_account.side_effect = worker.mail.TransportError('invalid')
        with self.assertRaises(worker.mail.TransportError):
            self.call('connect', {})
        self.assertIn('error', self.call('list', {}))
        self.list_inbox.assert_not_called()
        self.check_account.side_effect = None
        self.connect()
        self.assertTrue(self.call('connect', {})['connected'])
        self.dialog.assert_not_called()

    def test_declining_never_shares_metadata_or_body(self):
        self.connect()
        for action, args in [('list', {}), ('read', {'message_id': 'latest'}), ('status', ITEM)]:
            result = self.call(action, args)
            self.assertFalse(result['shared'])
            self.assertNotIn('data', result)
            self.assertNotRegex(str(result), r'private|45:7')
        self.read_message.assert_called_once_with(LOGIN['account'], LOGIN['password'], message_id='45:7')

    def test_only_current_listing_ids_and_exact_approved_data(self):
        self.connect()
        self.dialog.return_value = {'approved': True}
        query = {'message_id': ITEM['id']}
        self.assertIn('error', self.call('read', query))
        self.call('list', {})
        result = self.call('read', query)
        self.assertEqual(result['data'], json.loads(self.dialog.call_args.args[-1]))
        self.list_inbox.return_value = {'messages': []}
        self.call('list', {})
        self.assertIn('error', self.call('read', query))
        self.read_message.assert_called_once()

    def test_local_only_listing_revokes_prior_ids(self):
        self.connect()
        self.dialog.return_value = {'approved': True}
        self.call('list', {})
        self.dialog.return_value = {'approved': False}
        self.assertFalse(self.call('list', {})['shared'])
        self.assertIn('error', self.call('read', {'message_id': ITEM['id']}))
        self.read_message.assert_not_called()

    def test_send_matches_confirmed_preview_and_rejects_duplicate(self):
        self.connect()
        self.assertEqual(self.call('send', SEND)['status'], 'cancelled')
        self.send_message.assert_not_called()
        self.dialog.return_value = {'approved': True}
        message = dict(SEND, body=SEND['body'].replace('\n', '\r\n'))
        self.assertEqual(self.call('send', message)['status'], 'accepted')
        kind, _, _, text = self.dialog.call_args.args
        self.assertEqual(kind, 'send')
        for field in [LOGIN['account'], *SEND.values()]:
            self.assertIn(field, text)
        self.assertNotIn(LOGIN['password'], text)
        self.assertIn('error', self.call('send', SEND))
        self.send_message.assert_called_once_with(LOGIN['account'], LOGIN['password'], **SEND)

    def test_uncertain_smtp_result_cannot_trigger_retry(self):
        self.connect()
        self.dialog.return_value = {'approved': True}
        self.send_message.side_effect = worker.mail.TransportError('结果待核')
        with self.assertRaises(worker.mail.TransportError):
            self.call('send', SEND)
        self.assertIn('error', self.call('send', SEND))
        self.dialog.assert_called_once()
        self.send_message.assert_called_once()

    def test_private_compose_never_returns_content_and_id_is_single_use(self):
        self.connect()
        self.dialog.return_value = dict(approved=True, **SEND)
        draft = self.call('compose', {})
        for value in SEND.values():
            self.assertNotIn(value, str(draft))
        self.send_message.assert_not_called()
        token = {'draft_id': draft['draft_id']}
        self.assertIn('error', self.call('send', dict(token, body='other')))
        self.assertIn('error', self.call('send', {'draft_id': 'bad'}))
        self.dialog.return_value = {'approved': True}
        self.assertEqual(self.call('send', token)['status'], 'accepted')
        self.assertIn('error', self.call('send', token))
        self.send_message.assert_called_once_with(LOGIN['account'], LOGIN['password'], **SEND)

    def test_private_draft_expires_and_send_still_needs_fresh_approval(self):
        self.connect()
        self.dialog.return_value = dict(approved=True, **SEND)
        with patch('mail_worker.time.monotonic', return_value=100):
            draft = self.call('compose', {})
        with patch('mail_worker.time.monotonic', return_value=221):
            self.assertIn('error', self.call('send', {'draft_id': draft['draft_id']}))
        draft = self.call('compose', {})
        self.dialog.return_value = {'approved': False}
        result = self.call('send', {'draft_id': draft['draft_id']})
        self.assertEqual(result['status'], 'cancelled')
        self.send_message.assert_not_called()


if __name__ == '__main__':
    unittest.main()
