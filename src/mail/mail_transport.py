"""BUAA mail transport. No disk cache, logging, retries or user-supplied endpoints."""
import imaplib
import re
import secrets
import smtplib
import ssl
import unicodedata
from contextlib import contextmanager, suppress
from email import policy
from email.message import EmailMessage
from email.parser import BytesHeaderParser, BytesParser
from email.utils import formatdate
from html.parser import HTMLParser

HOST = 'mail.buaa.edu.cn'
TIMEOUT = 12
MAX_SIZE = 2 * 1024 * 1024
MAX_UID = 4294967295
_UNSAFE = re.compile(r'[\x00-\x08\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]')
_LOCAL = r"[a-zA-Z0-9!#$%&'*+/=?^_\x60{|}~-]+"
_LABEL = r'[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?'
_ADDRESS = re.compile(rf'{_LOCAL}(?:\.{_LOCAL})*@{_LABEL}(?:\.{_LABEL})+')


class TransportError(Exception):
    """Only constant, user-safe explanations may cross the MCP boundary."""


def _tls():
    ctx = ssl.create_default_context()
    ctx.minimum_version = ssl.TLSVersion.TLSv1_2
    if hasattr(ctx, 'keylog_filename'):
        ctx.keylog_filename = None
    return ctx


def _address(value):
    return (isinstance(value, str) and len(value) <= 254 and
            len(value.partition('@')[0]) <= 64 and _ADDRESS.fullmatch(value))


def _credentials(account, password):
    if (not _address(account) or not account.lower().endswith('@buaa.edu.cn')
            or not isinstance(password, str) or not re.fullmatch(r'[!-~]{1,256}', password)):
        raise TransportError('请检查北航邮箱账号及客户端专用密码。')


def _ok(response):
    status, values = response
    if status != 'OK':
        raise TransportError('邮箱未完成查询，请稍后重试。')
    return values


@contextmanager
def _connected(account, password):
    _credentials(account, password)
    client = None
    try:
        client = imaplib.IMAP4_SSL(HOST, 993, ssl_context=_tls(), timeout=TIMEOUT)
        client.debug = 0
        client.login(account, password)
        yield client
    except TransportError:
        raise
    except Exception:
        raise TransportError('无法读取邮件，请检查网络、客户端专用密码和邮件格式。') from None
    finally:
        if client:
            with suppress(Exception):
                client.logout()


def check_account(account, password):
    """Validate IMAP credentials without selecting a folder or listing messages."""
    with _connected(account, password):
        pass


@contextmanager
def _inbox(account, password):
    with _connected(account, password) as client:
        _ok(client.select('INBOX', readonly=True))
        validity = int(client.response('UIDVALIDITY')[1][0])
        if not 1 <= validity <= MAX_UID:
            raise TransportError('邮箱标识无效，请重新查询。')
        yield client, validity


def _fetch(client, uid, section, limit):
    # imaplib returns a tuple (prefix, literal) and a suffix, which can include UID.
    data = _ok(client.uid('FETCH', str(uid), f'(UID BODY.PEEK[{section}]<0.{limit}>)'))
    literals = [part for part in data if isinstance(part, tuple)]
    meta = b' '.join(p[0] if isinstance(p, tuple) else p for p in data if p)
    if (len(literals) != 1 or re.findall(rb'\bUID (\d+)\b', meta) != [str(uid).encode()]
            or len(literals[0][1]) > limit):
        raise TransportError('无法确认邮件标识，请重新查询。')
    return literals[0][1]


def _summary(msg, validity, uid):
    def header(name, cap):
        value = ' '.join(str(msg.get(name, '')).split())
        return _UNSAFE.sub('', value)[:cap]
    return {'id': f'{validity}:{uid}', 'sender': header('From', 320),
            'subject': header('Subject', 240), 'date': header('Date', 80)}


def list_inbox(account, password, *, limit=5, unread_only=False, before_uid=None):
    if (type(limit) is not int or not 1 <= limit <= 10 or type(unread_only) is not bool
            or (before_uid is not None and (type(before_uid) is not int or not 1 <= before_uid <= MAX_UID))):
        raise TransportError('请检查收件箱查询范围。')
    if before_uid == 1:
        return {'messages': []}
    with _inbox(account, password) as (client, validity):
        criteria = ['UNSEEN' if unread_only else 'ALL']
        if before_uid is not None:
            criteria.extend(['UID', f'1:{before_uid - 1}'])
        hits = _ok(client.uid('SEARCH', None, *criteria))
        uids = sorted({int(item) for item in hits[0].split()}, reverse=True)
        if any(not 1 <= uid < (before_uid or MAX_UID + 1) for uid in uids):
            raise TransportError('邮箱返回的查询范围无效。')
        messages = []
        for uid in uids[:limit]:
            raw = _fetch(client, uid, 'HEADER.FIELDS (FROM SUBJECT DATE)', 16384)
            msg = BytesHeaderParser(policy=policy.default).parsebytes(raw)
            messages.append(_summary(msg, validity, uid))
        result = {'messages': messages}
        if len(uids) > limit:
            result['nextBeforeUid'] = uids[limit - 1]
        return result


class _Text(HTMLParser):
    """Consume text nodes only. Never load images, links, scripts or CSS."""
    hidden = {'head', 'script', 'style', 'svg', 'template', 'iframe', 'object'}
    blocks = {'p', 'div', 'li', 'br', 'tr', 'hr', 'h1', 'h2', 'h3'}

    def __init__(self):
        super().__init__()
        self.depth = 0
        self.parts = []

    def handle_starttag(self, tag, attrs):
        if tag in self.hidden:
            self.depth += 1
        if not self.depth and tag in self.blocks:
            self.parts.append('\n')

    def handle_endtag(self, tag):
        if tag in self.hidden and self.depth:
            self.depth -= 1

    def handle_data(self, data):
        if not self.depth:
            self.parts.append(data)


def _parts(part):
    if part.is_attachment() or part.get_filename() or part.get_content_maintype() == 'message':
        return
    if part.get_content_maintype() == 'multipart':
        for child in part.iter_parts():
            yield from _parts(child)
    elif part.get_content_type() in ('text/plain', 'text/html'):
        yield part


def _body(msg):
    part = min(_parts(msg), key=lambda p: p.get_content_type() != 'text/plain', default=None)
    if part is None:
        raise TransportError('没有可读取的正文，不展示附件或转发的嵌套邮件。')
    try:
        text = part.get_content(errors='replace')
    except LookupError:
        text = part.get_payload(decode=True).decode('utf-8', errors='replace')
    if part.get_content_type() == 'text/html':
        parser = _Text()
        parser.feed(text)
        parser.close()
        text = ''.join(parser.parts)
    return _UNSAFE.sub('', text.replace('\r\n', '\n').replace('\r', '\n')).strip()


def read_message(account, password, *, message_id):
    if not isinstance(message_id, str) or not re.fullmatch(r'[1-9][0-9]{0,9}:[1-9][0-9]{0,9}', message_id):
        raise TransportError('请使用列表返回的邮件标识。')
    expected, uid = map(int, message_id.split(':'))
    if max(expected, uid) > MAX_UID:
        raise TransportError('邮件标识超出范围。')
    with _inbox(account, password) as (client, validity):
        if expected != validity:
            raise TransportError('邮箱标识已变化，请重新列出收件箱。')
        info = _ok(client.uid('FETCH', str(uid), '(UID RFC822.SIZE)'))
        metadata = b' '.join(line for line in info if isinstance(line, bytes))
        sizes = re.findall(rb'\bRFC822\.SIZE (\d+)\b', metadata)
        if len(sizes) != 1 or re.findall(rb'\bUID (\d+)\b', metadata) != [str(uid).encode()]:
            raise TransportError('邮件已移除或暂时不可用，请重新查询。')
        size = int(sizes[0])
        if not 0 < size <= MAX_SIZE:
            raise TransportError('邮件为空或超过 2 MiB，请在网页版查看。')
        raw = _fetch(client, uid, '', size)
        if len(raw) != size:
            raise TransportError('邮件内容不完整，请稍后重试。')
        msg = BytesParser(policy=policy.default).parsebytes(raw)
        body = _body(msg)
        return dict(_summary(msg, validity, uid), body=body[:6000], truncated=len(body) > 6000)


def _unsafe_text(text):
    # The preview must not hide or reorder any portion of the outgoing message.
    return any(unicodedata.category(char) in {'Cc', 'Cf', 'Cs', 'Zl', 'Zp'}
               or char == '\u034f' for char in text)


def validate_message(*, recipient, subject, body):
    if (not _address(recipient) or not isinstance(subject, str) or not subject.strip()
            or len(subject) > 200 or _unsafe_text(subject)
            or not isinstance(body, str) or not body.strip() or len(body) > 6000
            or _unsafe_text(body.replace('\n', ''))):
        raise TransportError('请检查单个收件地址、邮件主题和纯文本正文。')


def send_message(account, password, *, recipient, subject, body):
    _credentials(account, password)
    validate_message(recipient=recipient, subject=subject, body=body)
    client = None
    try:
        msg = EmailMessage(policy=policy.SMTP)
        msg['From'], msg['To'], msg['Subject'] = account, recipient, subject
        msg['Date'] = formatdate(usegmt=True)
        msg['Message-ID'] = f'<{secrets.token_hex(16)}@buaa.edu.cn>'
        msg.set_content(body, charset='utf-8', cte='base64')
        # Never disclose this machine's hostname in the SMTP greeting or Message-ID.
        client = smtplib.SMTP_SSL(HOST, 465, local_hostname='[127.0.0.1]',
                                 context=_tls(), timeout=TIMEOUT)
        client.login(account, password)
        try:
            refused = client.send_message(msg, from_addr=account, to_addrs=[recipient])
        except (smtplib.SMTPRecipientsRefused, smtplib.SMTPSenderRefused, smtplib.SMTPDataError):
            raise TransportError('邮件服务器拒绝了本次提交，未自动重发。') from None
        except Exception:
            raise TransportError('发送结果待核，请先核对发信查询，勿自动重发。') from None
        if refused:
            raise TransportError('邮件服务器未接受收件人。')
        return {'status': 'accepted', 'messageId': str(msg['Message-ID'])}
    except TransportError:
        raise
    except Exception:
        raise TransportError('未提交邮件，请检查网络、账号及客户端专用密码。') from None
    finally:
        if client:
            with suppress(Exception):
                client.quit()
            with suppress(Exception):
                client.close()
