import Observation
import SwiftUI
import UIKit
import WebKit

/// Formats drawn by the shared renderers, inside a web view that can reach nothing but this one document.
@Observable
final class WebReader: Reader {
    @ObservationIgnored private let settings: Settings
    @ObservationIgnored private let kind: String
    @ObservationIgnored fileprivate let web: WKWebView
    @ObservationIgnored private let bridge = Bridge()
    @ObservationIgnored private var opened = false
    @ObservationIgnored private var parts = Data()
    @ObservationIgnored private var printable: CheckedContinuation<Void, Never>?
    @ObservationIgnored private var saving: CheckedContinuation<Data, Error>?
    /// The height under the top controls.
    @ObservationIgnored private var covered: CGFloat = 0
    private var pageReady = false

    private var paper: Bool { ["word", "odt", "rtf", "slides", "odp", "comic"].contains(kind) }
    override var margin: CGFloat? { paper ? 8 : nil }
    override var backdrop: UIColor {
        kind == "comic" ? UIColor { $0.userInterfaceStyle == .dark ? .black : UIColor.canvas.resolvedColor(with: $0) } : paper || kind == "image" ? .canvas : .systemBackground
    }

    init(_ doc: OpenDoc, _ settings: Settings, kind: String? = nil) {
        self.settings = settings
        self.kind = kind ?? doc.kind
        let setup = WKWebViewConfiguration()
        setup.setURLSchemeHandler(DocumentScheme(doc.file), forURLScheme: DocumentScheme.name)
        setup.websiteDataStore = .nonPersistent()
        setup.dataDetectorTypes = []
        setup.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: setup)
        super.init(doc)
        bridge.reader = self
        setup.userContentController.add(bridge, name: "octavo")
        web.navigationDelegate = bridge
        web.isOpaque = false
        web.backgroundColor = .clear
        web.scrollView.backgroundColor = .clear
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.scrollView.showsVerticalScrollIndicator = false
        #if DEBUG
        web.isInspectable = true
        #endif
        Task {
            // Nothing loads until the block on everything else is in place.
            guard let rules = await Self.onlyOctavo() else {
                failure = Failure(kind: .damaged, text: "This file can’t be shown safely, so it wasn’t opened.")
                return
            }
            web.configuration.userContentController.add(rules)
            web.load(URLRequest(url: URL(string: "\(DocumentScheme.name)://app/index.html")!))
        }
    }

    private static func onlyOctavo() async -> WKContentRuleList? {
        let rules = """
        [{"trigger":{"url-filter":".*"},"action":{"type":"block"}},
         {"trigger":{"url-filter":"^\(DocumentScheme.name):"},"action":{"type":"ignore-previous-rules"}},
         {"trigger":{"url-filter":"^blob:"},"action":{"type":"ignore-previous-rules"}},
         {"trigger":{"url-filter":"^data:"},"action":{"type":"ignore-previous-rules"}}]
        """
        return try? await WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "only-octavo", encodedContentRuleList: rules)
    }

    // Messages from the page

    fileprivate func receive(_ json: String) {
        guard let data = json.data(using: .utf8), let message = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        func text(_ key: String) -> String { message[key] as? String ?? "" }
        func number(_ key: String) -> Double { (message[key] as? NSNumber)?.doubleValue ?? 0 }
        func flag(_ key: String, in object: [String: Any]) -> Bool { object[key] as? Bool ?? false }
        switch text("type") {
        case "ready": pageReady = true
        case "opened":
            title = text("title").isEmpty ? nil : text("title")
            outline = (message["outline"] as? [[String: Any]] ?? []).map {
                OutlineItem(id: $0["id"] as? String ?? "", title: $0["title"] as? String ?? "", level: ($0["level"] as? NSNumber)?.intValue ?? 0)
            }
            notes = message["notes"] as? [String] ?? []
            let able = message["can"] as? [String: Any] ?? [:]
            can = Abilities(
                search: flag("search", in: able), textSize: flag("textSize", in: able), reflow: flag("reflow", in: able),
                edit: flag("edit", in: able) && !doc.inArchive, print: !["ebook", "database", "comic", "bytes"].contains(kind)
            )
            ready = true
        case "failed":
            let reason: FailureKind = switch text("reason") {
            case "password": .password
            case "unsupported": .unsupported
            case "too-big": .tooBig
            case "empty": .empty
            default: .damaged
            }
            asksPassword = flag("unlock", in: message)
            failure = Failure(kind: reason, text: text("detail"))
        case "place": place = Place(label: text("label"), fraction: number("fraction"), index: Int(number("index")), count: Int(number("count")))
        case "found": found = Found(current: Int(number("current")), count: Int(number("count")))
        case "tap": if !editing { controls.toggle() }
        case "link": follow(URL(string: text("url")))
        case "dirty": dirty = flag("dirty", in: message)
        case "saved":
            parts.append(Data(base64Encoded: text("part")) ?? Data())
            if flag("last", in: message) {
                saving?.resume(returning: parts)
                saving = nil
                parts = Data()
            }
        case "printable":
            printable?.resume()
            printable = nil
        default: break
        }
    }

    fileprivate func crashed() {
        failure = Failure(kind: .tooBig, text: "This file is too big for this device’s memory.")
        saving?.resume(throwing: Problem("Something went wrong while showing this file. Close it and open it again."))
        saving = nil
        printable?.resume()
        printable = nil
    }

    private func tell(_ type: String, _ fields: [String: Any] = [:]) {
        var message = fields
        message["type"] = type
        web.callAsyncJavaScript("window.octavo.receive(message)", arguments: ["message": message], in: nil, in: .page)
    }

    override func unlock(_ password: String) {
        // The page has to be on screen again before it can lay itself out.
        failure = nil
        tell("unlock", ["password": password])
    }

    override func find(_ query: String) { tell("find", ["query": query]) }
    override func findStep(_ by: Int) { tell("findStep", ["by": by]) }
    override func go(to item: OutlineItem) { tell("goTo", ["id": item.id]) }
    override func go(toIndex index: Int) { tell("goToIndex", ["index": index]) }

    override func setEditing(_ on: Bool) {
        super.setEditing(on)
        tell("edit", ["on": on])
    }

    override func current() async throws -> URL {
        guard dirty else { return doc.file }
        let data: Data = try await withCheckedThrowingContinuation { next in
            parts = Data()
            saving = next
            tell("save")
        }
        let url = try outgoing()
        try data.write(to: url)
        return url
    }

    override func printing() async -> UIPrintInteractionController? {
        // The page first lays out what isn't on screen: the rest of a sheet, or every slide.
        await withCheckedContinuation { next in
            printable = next
            tell("print")
        }
        let print = UIPrintInteractionController.shared
        print.printFormatter = web.viewPrintFormatter()
        return print
    }

    /// What is on screen between the floating controls, starting where the page starts.
    override func cover(_ width: CGFloat) async -> UIImage? {
        let space = web.bounds.insetBy(dx: 8, dy: 0)
        guard space.width > 0, space.height > covered else { return nil }
        let setup = WKSnapshotConfiguration()
        setup.rect = CGRect(x: 8, y: covered, width: space.width, height: min(space.height - covered, space.width * 1.4))
        setup.snapshotWidth = NSNumber(value: width / web.traitCollection.displayScale)
        return try? await web.takeSnapshot(configuration: setup)
    }

    override func close() {
        web.stopLoading()
        web.configuration.userContentController.removeAllScriptMessageHandlers()
    }

    override func content(_ insets: EdgeInsets) -> AnyView { AnyView(Page(reader: self, insets: insets)) }

    private struct Page: View {
        let reader: WebReader
        let insets: EdgeInsets
        @Environment(\.colorScheme) private var scheme
        @Environment(\.dynamicTypeSize) private var typeSize

        var body: some View {
            Holder(web: reader.web)
                .onChange(of: "\(reader.pageReady) \(scheme) \(insets) \(typeSize)", initial: true) { update() }
                .onChange(of: "\(reader.settings.reflow) \(reader.settings.textSize)") { if reader.opened { reader.tell("options", ["options": options]) } }
        }

        private var options: [String: Any] { ["reflow": reader.settings.reflow, "textSize": reader.settings.textSize] }

        private func update() {
            guard reader.pageReady else { return }
            let traits = UITraitCollection(userInterfaceStyle: scheme == .dark ? .dark : .light)
            func css(_ color: UIColor) -> String {
                var (r, g, b, a): (CGFloat, CGFloat, CGFloat, CGFloat) = (0, 0, 0, 0)
                color.resolvedColor(with: traits).getRed(&r, green: &g, blue: &b, alpha: &a)
                return String(format: "#%02X%02X%02X", Int(r * 255), Int(g * 255), Int(b * 255))
            }
            reader.covered = insets.top + 8
            let theme: [String: Any] = [
                "dark": scheme == .dark, "canvas": css(.canvas), "surface": css(.systemBackground), "ink": css(.label),
                "ink2": scheme == .dark ? "#A1A1A6" : "#6E6E73", "accent": css(.systemBlue), "top": insets.top + 8, "bottom": insets.bottom + 8,
                "textScale": UIFontMetrics.default.scaledValue(for: 100) / 100,
            ]
            if reader.opened { return reader.tell("theme", ["theme": theme]) }
            reader.opened = true
            reader.tell("open", ["url": "document", "name": reader.doc.name, "kind": reader.kind, "theme": theme, "options": options, "fraction": reader.doc.fraction])
        }
    }
}

private struct Holder: UIViewRepresentable {
    let web: WKWebView
    func makeUIView(context: Context) -> WKWebView { web }
    func updateUIView(_ view: WKWebView, context: Context) {}
}

private final class Bridge: NSObject, WKScriptMessageHandler, WKNavigationDelegate {
    weak var reader: WebReader?

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        if let json = message.body as? String { reader?.receive(json) }
    }

    /// The first page and the frames it makes itself are all that may load.
    func webView(_ web: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        let scheme = action.request.url?.scheme ?? ""
        let own = scheme == DocumentScheme.name || (action.targetFrame?.isMainFrame == false && ["blob", "about"].contains(scheme))
        return own && action.navigationType == .other ? .allow : .cancel
    }

    func webViewWebContentProcessDidTerminate(_ web: WKWebView) { reader?.crashed() }
}

/// Serves Octavo's own renderers and the one open document. Anything else is refused.
private final class DocumentScheme: NSObject, WKURLSchemeHandler {
    static let name = "octavo"
    private let file: URL
    private let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "wasm": "application/wasm", "woff2": "font/woff2", "json": "application/json"]

    init(_ file: URL) { self.file = file }

    func webView(_ web: WKWebView, start task: any WKURLSchemeTask) {
        guard let url = task.request.url, url.host() == "app", !url.path().contains(".."), let folder = Bundle.main.resourceURL?.appending(path: "renderers") else {
            return task.didFailWithError(URLError(.noPermissionsToReadFile))
        }
        let path = String(url.path(percentEncoded: false).drop { $0 == "/" })
        let source = path == "document" ? file : folder.appending(path: path)
        guard var data = try? Data(contentsOf: source, options: .mappedIfSafe) else { return task.didFailWithError(URLError(.fileDoesNotExist)) }
        if path == "index.html" {
            // WebKit doesn't always count a custom scheme as 'self', so it is named as well.
            data = Data(String(decoding: data, as: UTF8.self).replacing("'self'", with: "'self' \(Self.name):").utf8)
        }
        let type = path == "document" ? "application/octet-stream" : types[source.pathExtension] ?? "application/octet-stream"
        let headers = ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff"]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ web: WKWebView, stop task: any WKURLSchemeTask) {}
}

extension UIColor {
    /// The grey behind sheets of paper.
    static let canvas = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.086, green: 0.086, blue: 0.094, alpha: 1) : UIColor(red: 0.91, green: 0.91, blue: 0.93, alpha: 1) }
}
