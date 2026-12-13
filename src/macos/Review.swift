import AppKit
import Foundation

private struct Request: Decodable {
    enum Kind: String, Decodable { case login, compose, send, preview }
    let kind: Kind
    let title: String
    let detail: String
    let text: String?
}

private struct Reply: Encodable {
    var approved = false
    var account: String?
    var password: String?
    var recipient: String?
    var subject: String?
    var body: String?
}

// These descriptors must be anonymous pipes to the local mail worker.
private func isPipe(_ fd: Int32) -> Bool {
    var info = stat()
    return fstat(fd, &info) == 0 && info.st_mode & S_IFMT == S_IFIFO
}

@MainActor
private final class Review: NSObject, NSTextFieldDelegate {
    private let alert = NSAlert()
    private let account = NSTextField()
    private let password = NSSecureTextField()
    private let confirmation = NSTextField()
    private let parent = getppid()
    private let deadline = Date().addingTimeInterval(45)
    private let width: CGFloat = 480

    private func plainText(_ content: NSTextView) {
        content.isRichText = false
        content.importsGraphics = false
        content.allowsUndo = false
        content.isAutomaticDataDetectionEnabled = false
        content.isAutomaticLinkDetectionEnabled = false
        content.isContinuousSpellCheckingEnabled = false
        content.isGrammarCheckingEnabled = false
        content.isAutomaticSpellingCorrectionEnabled = false
        content.isAutomaticTextCompletionEnabled = false
        content.isAutomaticTextReplacementEnabled = false
        content.isAutomaticDashSubstitutionEnabled = false
        content.isAutomaticQuoteSubstitutionEnabled = false
        if #available(macOS 15.0, *) { content.writingToolsBehavior = .none }
    }

    @discardableResult
    private func textArea(_ text: String, in view: NSView, offset: CGFloat, editable: Bool = false) -> NSTextView {
        let scroll = NSScrollView(frame: NSRect(x: 0, y: offset, width: width, height: 240))
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        let content = NSTextView(frame: NSRect(origin: .zero, size: scroll.contentSize))
        content.isEditable = editable
        content.isSelectable = true
        plainText(content)
        content.isVerticallyResizable = true
        content.isHorizontallyResizable = false
        content.autoresizingMask = .width
        content.maxSize = NSSize(width: width, height: CGFloat.greatestFiniteMagnitude)
        content.textContainer?.widthTracksTextView = true
        content.textContainerInset = NSSize(width: 5, height: 6)
        content.font = .systemFont(ofSize: 14)
        content.string = text
        scroll.documentView = content
        view.addSubview(scroll)
        return content
    }

    @objc private func checkTimeout() {
        if Date() >= deadline || getppid() != parent { NSApp.abortModal() }
    }

    func controlTextDidBeginEditing(_ notification: Notification) {
        if let field = notification.object as? NSTextField, let editor = field.currentEditor() as? NSTextView {
            plainText(editor)
        }
    }

    func controlTextDidChange(_ notification: Notification) {
        guard notification.object as? NSTextField === confirmation else { return }
        alert.buttons[1].isEnabled = confirmation.stringValue == "发送"
    }

    func present(_ request: Request) -> Reply {
        let app = NSApplication.shared
        alert.messageText = request.title
        alert.informativeText = request.detail + "\n45 秒内未确认将自动取消。"
        let cancel = alert.addButton(withTitle: request.kind == .preview ? "仅本机查看" : "取消")
        let accessory = NSView(frame: NSRect(x: 0, y: 0, width: width, height: 68))
        let approve: NSButton
        let recipient = NSTextField()
        let subject = NSTextField()
        var bodyEditor: NSTextView?
        switch request.kind {
        case .login:
            account.frame = NSRect(x: 0, y: 38, width: width, height: 26)
            account.placeholderString = "北航邮箱地址"
            password.frame = NSRect(x: 0, y: 2, width: width, height: 26)
            password.placeholderString = "客户端专用密码"
            accessory.addSubview(account)
            accessory.addSubview(password)
            approve = alert.addButton(withTitle: "登录邮箱")
        case .compose:
            // Never prefill from request.text. This step only prepares a draft in memory.
            accessory.setFrameSize(NSSize(width: width, height: 340))
            recipient.frame = NSRect(x: 0, y: 314, width: width, height: 26)
            recipient.placeholderString = "收件人邮箱（仅限一个地址）"
            subject.frame = NSRect(x: 0, y: 280, width: width, height: 26)
            subject.placeholderString = "邮件主题"
            for field in [recipient, subject] {
                field.delegate = self
                accessory.addSubview(field)
            }
            let hint = NSTextField(labelWithString: "纯文本正文 · 下一步可核对内容，尚不会发送。")
            hint.frame = NSRect(x: 0, y: 248, width: width, height: 21)
            accessory.addSubview(hint)
            bodyEditor = textArea("", in: accessory, offset: 0, editable: true)
            recipient.nextKeyView = subject
            subject.nextKeyView = bodyEditor
            approve = alert.addButton(withTitle: "核对内容")
        case .send, .preview:
            guard let text = request.text, !text.isEmpty else { return Reply() }
            let send = request.kind == .send
            let offset: CGFloat = send ? 64 : 0
            accessory.setFrameSize(NSSize(width: width, height: 240 + offset))
            textArea(text, in: accessory, offset: offset)
            approve = alert.addButton(withTitle: send ? "确认发送" : "允许传给 MCP")
            if send {
                let hint = NSTextField(labelWithString: "核对收件人和全文后，输入“发送”并点击“确认发送”。")
                hint.frame = NSRect(x: 0, y: 33, width: width, height: 21)
                confirmation.frame = NSRect(x: 0, y: 0, width: width, height: 26)
                confirmation.delegate = self
                accessory.addSubview(hint)
                accessory.addSubview(confirmation)
                approve.isEnabled = false
            }
        }
        alert.accessoryView = accessory
        alert.window.isRestorable = false
        if request.kind == .send { alert.window.initialFirstResponder = confirmation }
        if request.kind == .login { alert.window.initialFirstResponder = account }
        if request.kind == .compose { alert.window.initialFirstResponder = recipient }
        cancel.keyEquivalent = "\u{1b}"
        approve.keyEquivalent = ""
        alert.window.defaultButtonCell = nil
        // A focused button must not turn Return or keypad Enter into an approval.
        let keys = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak bodyEditor] event in
            if event.keyCode == 36 || event.keyCode == 76 {
                if let bodyEditor = bodyEditor, event.window?.firstResponder === bodyEditor { return event }
                if let editor = event.window?.firstResponder as? NSTextView, editor.hasMarkedText() {
                    return event
                }
                return nil
            }
            return event
        }
        let timer = Timer(timeInterval: 0.5, target: self, selector: #selector(checkTimeout),
                          userInfo: nil, repeats: true)
        RunLoop.main.add(timer, forMode: .modalPanel)
        defer {
            timer.invalidate()
            if let keys = keys { NSEvent.removeMonitor(keys) }
            password.stringValue = ""
        }
        app.activate(ignoringOtherApps: true)
        guard alert.runModal() == .alertSecondButtonReturn,
              Date() < deadline, getppid() == parent else { return Reply() }
        switch request.kind {
        case .send:
            return Reply(approved: confirmation.stringValue == "发送")
        case .preview:
            return Reply(approved: true)
        case .compose:
            let address = recipient.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let body = bodyEditor?.string, !address.isEmpty,
                  !subject.stringValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                  !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return Reply() }
            return Reply(approved: true, recipient: address, subject: subject.stringValue, body: body)
        case .login:
            let email = account.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !email.isEmpty, !password.stringValue.isEmpty else { return Reply() }
            return Reply(approved: true, account: email, password: password.stringValue)
        }
    }
}

@MainActor
private func run() -> Reply {
    guard CommandLine.arguments.count == 1, isPipe(STDIN_FILENO), isPipe(STDOUT_FILENO) else {
        return Reply()
    }
    let data = FileHandle.standardInput.readDataToEndOfFile()
    guard data.count <= 1_048_576,
          let request = try? JSONDecoder().decode(Request.self, from: data) else { return Reply() }
    NSApplication.shared.setActivationPolicy(.accessory)
    // A command-line AppKit process has no default Edit menu. Let the user
    // paste an app-specific password using the standard secure-field action.
    let menu = NSMenu()
    let edit = NSMenu(title: "编辑")
    menu.addItem(withTitle: "编辑", action: nil, keyEquivalent: "").submenu = edit
    edit.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
    edit.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
    NSApp.mainMenu = menu
    return Review().present(request)
}

MainActor.assumeIsolated {
    let output = (try? JSONEncoder().encode(run())) ?? Data("{\"approved\":false}".utf8)
    FileHandle.standardOutput.write(output)
}
