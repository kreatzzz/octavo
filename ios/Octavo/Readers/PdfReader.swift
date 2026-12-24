import PDFKit
import Observation
import SwiftUI
import UIKit

enum PdfTool { case highlight, draw, note, sign }

@Observable
final class PdfReader: Reader {
    @ObservationIgnored let view = PDFView()
    @ObservationIgnored private var watchers: [NSObjectProtocol] = []
    @ObservationIgnored private var hits: [PDFSelection] = []
    @ObservationIgnored private var hit = -1
    @ObservationIgnored private var search: Task<Void, Never>?
    @ObservationIgnored private let hand = Hand()
    @ObservationIgnored private var undoes: [() -> Void] = []

    var tool: PdfTool? { didSet { hand.toolChanged() } }
    var ink = UIColor(red: 0.04, green: 0.36, blue: 0.83, alpha: 1)
    var marker = UIColor(red: 1, green: 0.88, blue: 0.3, alpha: 1)
    var chosen: PDFAnnotation?
    var note: NoteDraft?
    var signing = false
    private var filled = false
    var canUndo = false
    /// Goes up when pages change, so small pictures of them are made again.
    var version = 0

    struct NoteDraft: Identifiable {
        let id = UUID()
        let page: PDFPage
        let at: CGPoint
        let annotation: PDFAnnotation?
        var text: String
    }

    /// PDFKit doesn't say when it has drawn a page. It takes about this long after going to it.
    private var drawn = false
    override var shown: Bool { drawn }
    override var margin: CGFloat? { 0 }
    override var backdrop: UIColor { .canvas }

    init(_ doc: OpenDoc, _ settings: Settings) {
        super.init(doc)
        hand.reader = self
        view.autoScales = true
        view.displayMode = .singlePageContinuous
        view.displayDirection = .vertical
        view.pageShadowsEnabled = true
        view.backgroundColor = .canvas
        view.delegate = hand
        view.pageBreakMargins = UIEdgeInsets(top: 5, left: 0, bottom: 5, right: 0)
        hand.attach(to: view)
        let file = doc.file
        Task {
            let document = await Task.detached { PDFDocument(url: file) }.value
            guard let document else {
                failure = Failure(kind: .damaged, text: "This PDF is damaged and can’t be opened.")
                return
            }
            view.document = document
            asksPassword = document.isLocked
            if document.isLocked { failure = Failure(kind: .password, text: "This file is locked.") } else { show() }
        }
    }

    override func unlock(_ password: String) {
        guard let document = view.document else { return }
        if document.unlock(withPassword: password) { show() } else { failure = Failure(kind: .password, text: "That password didn’t work.") }
    }

    private func show() {
        guard let document = view.document, document.pageCount > 0 else {
            failure = Failure(kind: .empty, text: "This PDF has no pages.")
            return
        }
        failure = nil
        title = (document.documentAttributes?[PDFDocumentAttribute.titleAttribute] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        if title?.isEmpty == true || title?.lowercased() == "untitled" { title = nil }
        if let root = document.outlineRoot { outline = flatten(root, 0) }
        let signed = (0..<min(document.pageCount, 50)).contains { document.page(at: $0)?.annotations.contains { $0.widgetFieldType == .signature && $0.widgetStringValue != nil } ?? false }
        if document.isEncrypted { notes.append("This file is locked with a password.") }
        if signed { notes.append("This file has a digital signature. Octavo doesn’t check signatures, and doesn’t edit signed files because that would break them.") }
        can = Abilities(
            search: true, edit: !signed && !doc.inArchive && !document.isEncrypted && document.allowsCommenting && document.allowsContentAccessibility,
            print: document.allowsPrinting, pages: true
        )
        // Nothing typed into a form that can't be saved.
        if !can.edit { for i in 0..<min(document.pageCount, 200) { document.page(at: i)?.annotations.forEach { if $0.type == "Widget" { $0.isReadOnly = true } } } }
        watchers.append(NotificationCenter.default.addObserver(forName: .PDFViewPageChanged, object: view, queue: .main) { [weak self] _ in
            MainActor.assumeIsolated { self?.moved() }
        })
        watchers.append(NotificationCenter.default.addObserver(forName: .PDFViewAnnotationHit, object: view, queue: .main) { [weak self] note in
            let hit = note.userInfo?["PDFAnnotationHit"] as? PDFAnnotation
            MainActor.assumeIsolated { self?.checkForm(hit) }
        })
        ready = true
        let start = min(document.pageCount - 1, Int((doc.fraction * Double(document.pageCount)).rounded()))
        // The view has no size until it is on screen.
        Task { try? await Task.sleep(for: .milliseconds(120)); go(toIndex: start); moved(); try? await Task.sleep(for: .milliseconds(120)); drawn = true }
        moved()
    }

    override func cover(_ width: CGFloat) async -> UIImage? {
        guard let page = view.document?.page(at: 0) else { return nil }
        return page.thumbnail(of: CGSize(width: width, height: width * 3), for: .cropBox)
    }

    private var scroll: UIScrollView? { view.subviews.lazy.compactMap { $0 as? UIScrollView }.first }

    /// Keeps the first and last lines clear of the floating controls, which PDFKit doesn't do by itself.
    fileprivate func makeRoom(_ space: EdgeInsets) {
        let next = UIEdgeInsets(top: space.top, left: 0, bottom: space.bottom, right: 0)
        guard let scroll, scroll.contentInset != next else { return }
        let atTop = scroll.contentOffset.y <= 1 - scroll.contentInset.top
        scroll.contentInsetAdjustmentBehavior = .never
        scroll.contentInset = next
        if atTop { scroll.contentOffset.y = -next.top }
    }

    private func flatten(_ item: PDFOutline, _ level: Int) -> [OutlineItem] {
        (0..<item.numberOfChildren).compactMap { item.child(at: $0) }.flatMap { child -> [OutlineItem] in
            let page = child.destination?.page ?? (child.action as? PDFActionGoTo)?.destination.page
            let index = page.flatMap { view.document?.index(for: $0) } ?? -1
            let name = child.label?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return [OutlineItem(id: "\(index)", title: name.isEmpty ? "Untitled" : name, level: level)] + (level < 8 ? flatten(child, level + 1) : [])
        }.enumerated().map { i, item in OutlineItem(id: level == 0 ? "\(item.id)#\(i)" : item.id, title: item.title, level: item.level) }
    }

    private func page(of item: OutlineItem) -> Int { Int(item.id.split(separator: "#").first ?? "") ?? -1 }

    fileprivate func moved() {
        guard let document = view.document, let page = view.currentPage else { return }
        let index = document.index(for: page)
        place = Place(label: "\(index + 1) of \(document.pageCount)", fraction: Double(index) / Double(document.pageCount), index: index, count: document.pageCount)
    }

    override var heading: OutlineItem? {
        guard let place else { return nil }
        return outline.last { (0...place.index).contains(page(of: $0)) }
    }

    override func go(to item: OutlineItem) { go(toIndex: page(of: item)) }

    override func go(toIndex index: Int) {
        guard index >= 0, let page = view.document?.page(at: index) else { return }
        view.go(to: page)
        // PDFKit puts the page's top edge at the top of the screen, behind the title.
        guard let scroll else { return }
        let top = view.convert(page.bounds(for: view.displayBox), from: page).minY
        let lowest = max(-scroll.contentInset.top, scroll.contentSize.height - scroll.bounds.height + scroll.contentInset.bottom)
        scroll.contentOffset.y = min(lowest, max(-scroll.contentInset.top, scroll.contentOffset.y + top - scroll.contentInset.top))
    }

    override func find(_ query: String) {
        search?.cancel()
        hits = []
        hit = -1
        found = nil
        view.highlightedSelections = nil
        view.clearSelection()
        guard !query.isEmpty, let document = view.document else { return }
        let start = place?.index ?? 0
        search = Task {
            // Page by page, so the first match shows while the rest are still being looked for.
            for i in 0..<document.pageCount {
                guard !Task.isCancelled, let page = document.page(at: i) else { return }
                if let text = page.string {
                    var from = text.startIndex
                    while let range = text.range(of: query, options: [.caseInsensitive, .diacriticInsensitive], range: from..<text.endIndex) {
                        if let selection = page.selection(for: NSRange(range, in: text)) {
                            selection.color = UIColor(red: 1, green: 0.88, blue: 0.4, alpha: 0.6)
                            hits.append(selection)
                            if hit < 0, i >= start { hit = hits.count - 1; showHit() }
                        }
                        from = range.upperBound
                    }
                }
                if i % 10 == 9 {
                    found = Found(current: hit + 1, count: hits.count)
                    markHits()
                    await Task.yield()
                }
            }
            if hit < 0, !hits.isEmpty { hit = 0; showHit() }
            found = Found(current: hit + 1, count: hits.count)
            markHits()
        }
    }

    override func findStep(_ by: Int) {
        guard !hits.isEmpty else { return }
        hit = (hit + by + hits.count) % hits.count
        found = Found(current: hit + 1, count: hits.count)
        showHit()
    }

    private func showHit() {
        markHits()
        view.setCurrentSelection(hits[hit], animate: true)
        view.scrollSelectionToVisible(nil)
    }

    /// The system only shows the current selection while the page has the focus, and now the search field has it.
    /// The current match is a copy, because the page isn't drawn again for the same objects in another colour.
    private func markHits() {
        var marks = hits
        if hit >= 0, let now = hits[hit].copy() as? PDFSelection {
            now.color = UIColor(red: 1, green: 0.55, blue: 0.1, alpha: 0.75)
            marks[hit] = now
        }
        view.highlightedSelections = marks
    }

    override func printing() async -> UIPrintInteractionController? {
        let print = UIPrintInteractionController.shared
        print.printingItem = view.document?.dataRepresentation()
        return print
    }

    override func close() {
        search?.cancel()
        watchers.forEach(NotificationCenter.default.removeObserver)
        view.document = nil
    }

    // Changes

    /// PDFKit writes the whole file again, so the original is never written over with its result.
    override var canReplace: Bool { false }

    override func current() async throws -> URL {
        guard dirty, let document = view.document else { return doc.file }
        let url = try outgoing()
        guard document.write(to: url) else { throw Problem("The copy could not be written.") }
        return url
    }

    private func changed(undo: @escaping () -> Void) {
        undoes.append(undo)
        canUndo = true
        dirty = true
        version += 1
    }

    func undo() {
        undoes.popLast()?()
        canUndo = !undoes.isEmpty
        if !canUndo { dirty = filled }
        chosen = nil
        version += 1
    }

    /// PDFKit fills in form fields by itself and doesn't say so. A field that was tapped counts as changed.
    private func checkForm(_ hit: PDFAnnotation?) {
        guard hit?.type == "Widget", can.edit else { return }
        filled = true
        dirty = true
    }

    private func add(_ annotation: PDFAnnotation, to page: PDFPage) {
        page.addAnnotation(annotation)
        changed { page.removeAnnotation(annotation) }
    }

    func highlight(_ selection: PDFSelection) {
        var made: [(PDFPage, PDFAnnotation)] = []
        for line in selection.selectionsByLine() {
            for page in line.pages {
                let mark = PDFAnnotation(bounds: line.bounds(for: page), forType: .highlight, withProperties: nil)
                mark.color = marker
                page.addAnnotation(mark)
                made.append((page, mark))
            }
        }
        view.clearSelection()
        if !made.isEmpty { changed { for (page, mark) in made { page.removeAnnotation(mark) } } }
    }

    func addInk(_ lines: [[CGPoint]], to page: PDFPage, color: UIColor, width: CGFloat) {
        let all = lines.flatMap { $0 }
        guard let first = all.first else { return }
        let box = all.reduce(CGRect(origin: first, size: .zero)) { $0.union(CGRect(origin: $1, size: .zero)) }.insetBy(dx: -width, dy: -width)
        let mark = PDFAnnotation(bounds: box, forType: .ink, withProperties: nil)
        for line in lines where line.count > 1 {
            let path = UIBezierPath()
            path.move(to: CGPoint(x: line[0].x - box.minX, y: line[0].y - box.minY))
            for point in line.dropFirst() { path.addLine(to: CGPoint(x: point.x - box.minX, y: point.y - box.minY)) }
            mark.add(path)
        }
        mark.color = color
        let border = PDFBorder()
        border.lineWidth = width
        mark.border = border
        add(mark, to: page)
    }

    func keep(_ draft: NoteDraft, text: String) {
        guard !text.isEmpty else { return }
        if let old = draft.annotation {
            let before = old.contents
            old.contents = text
            changed { old.contents = before }
        } else {
            let mark = PDFAnnotation(bounds: CGRect(x: draft.at.x, y: draft.at.y - 20, width: 20, height: 20), forType: .text, withProperties: nil)
            mark.contents = text
            mark.color = UIColor(red: 1, green: 0.85, blue: 0.2, alpha: 1)
            mark.iconType = .note
            add(mark, to: draft.page)
        }
    }

    func deleteChosen() {
        guard let mark = chosen, let page = mark.page else { return }
        chosen = nil
        page.removeAnnotation(mark)
        changed { page.addAnnotation(mark) }
    }

    func rotate(_ pages: Set<Int>) {
        let all = pages.compactMap { view.document?.page(at: $0) }
        for page in all { page.rotation = (page.rotation + 90) % 360 }
        view.layoutDocumentView()
        changed { [view] in
            for page in all { page.rotation = (page.rotation + 270) % 360 }
            view.layoutDocumentView()
        }
    }

    func delete(_ pages: Set<Int>) {
        guard let document = view.document, pages.count < document.pageCount else { return }
        var gone: [(Int, PDFPage)] = []
        for index in pages.sorted(by: >) {
            if let page = document.page(at: index) { gone.append((index, page)); document.removePage(at: index) }
        }
        changed { for (index, page) in gone.reversed() { document.insert(page, at: index) } }
        moved()
    }

    func move(_ from: Int, to: Int) {
        guard let document = view.document else { return }
        document.exchangePage(at: from, withPageAt: to)
        changed { document.exchangePage(at: from, withPageAt: to) }
        moved()
    }

    // The signature is kept as strokes, on this device only.
    private static let signature = URL.applicationSupportDirectory.appending(path: "Octavo/signature.json")
    static var hasSignature: Bool { FileManager.default.fileExists(atPath: signature.path) }
    static func keepSignature(_ lines: [[CGPoint]]) { try? JSONEncoder().encode(lines).write(to: signature, options: [.atomic, .completeFileProtection]) }

    fileprivate func sign(_ page: PDFPage, at point: CGPoint) {
        guard let data = try? Data(contentsOf: Self.signature), let lines = try? JSONDecoder().decode([[CGPoint]].self, from: data) else {
            signing = true
            return
        }
        addInk(lines.map { $0.map { CGPoint(x: point.x + ($0.x - 0.5) * 170, y: point.y - ($0.y - 0.2) * 170) } }, to: page, color: UIColor(white: 0.11, alpha: 1), width: 1.6)
        tool = nil
    }

    override func setEditing(_ on: Bool) {
        super.setEditing(on)
        tool = nil
        chosen = nil
    }

    fileprivate func tapped(_ page: PDFPage?, _ at: CGPoint) {
        guard let page else { if !editing { controls.toggle() }; return }
        if editing, tool == .note { note = NoteDraft(page: page, at: at, annotation: nil, text: ""); return }
        if editing, tool == .sign { return sign(page, at: at) }
        let mark = page.annotation(at: at)
        if mark?.type == "Widget" || mark?.type == "Link" { return }
        if editing {
            chosen = mark
        } else if let mark, let text = mark.contents, !text.isEmpty {
            note = NoteDraft(page: page, at: at, annotation: mark, text: text)
        } else {
            controls.toggle()
        }
    }

    override func content(_ insets: EdgeInsets) -> AnyView { AnyView(Holder(reader: self, insets: insets)) }

    private struct Holder: UIViewRepresentable {
        let reader: PdfReader
        let insets: EdgeInsets
        func makeUIView(context: Context) -> PDFView { reader.view }
        func updateUIView(_ view: PDFView, context: Context) { reader.makeRoom(insets) }
    }
}

/// Turns touches into taps, strokes and highlights.
private final class Hand: NSObject, PDFViewDelegate, UIGestureRecognizerDelegate {
    weak var reader: PdfReader?
    private weak var view: PDFView?
    private let stroke = UIPanGestureRecognizer()
    private let line = CAShapeLayer()
    private var points: [CGPoint] = []
    private var page: PDFPage?

    func attach(to view: PDFView) {
        self.view = view
        let tap = UITapGestureRecognizer(target: self, action: #selector(tapped))
        tap.delegate = self
        view.addGestureRecognizer(tap)
        stroke.addTarget(self, action: #selector(drawn))
        stroke.maximumNumberOfTouches = 1
        stroke.isEnabled = false
        view.addGestureRecognizer(stroke)
        line.fillColor = nil
        line.lineCap = .round
        line.lineJoin = .round
        view.layer.addSublayer(line)
    }

    func toolChanged() {
        guard let view, let reader else { return }
        let drawing = reader.tool == .draw || reader.tool == .highlight
        stroke.isEnabled = drawing
        view.isInMarkupMode = drawing
        // While a finger draws, two fingers still move the page.
        for scroll in view.subviews.compactMap({ $0 as? UIScrollView }) { scroll.panGestureRecognizer.minimumNumberOfTouches = drawing ? 2 : 1 }
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard let view else { return }
        let at = tap.location(in: view)
        let page = view.page(for: at, nearest: false)
        reader?.tapped(page, page.map { view.convert(at, to: $0) } ?? .zero)
    }

    @objc private func drawn(_ pan: UIPanGestureRecognizer) {
        guard let view, let reader else { return }
        let at = pan.location(in: view)
        if pan.state == .began {
            let moved = pan.translation(in: view)
            let start = CGPoint(x: at.x - moved.x, y: at.y - moved.y)
            page = view.page(for: start, nearest: true)
            points = [start]
        }
        guard let page else { return }
        points.append(at)
        if reader.tool == .highlight {
            let picked = page.selection(from: view.convert(points[0], to: page), to: view.convert(at, to: page))
            view.setCurrentSelection(picked, animate: false)
            if pan.state == .ended, let picked { reader.highlight(picked) }
        } else {
            let path = UIBezierPath()
            path.move(to: points[0])
            points.dropFirst().forEach(path.addLine)
            line.strokeColor = reader.ink.cgColor
            line.lineWidth = 2 * view.scaleFactor
            line.path = path.cgPath
            if pan.state == .ended { reader.addInk([points.map { view.convert($0, to: page) }], to: page, color: reader.ink, width: 2) }
        }
        if [.ended, .cancelled, .failed].contains(pan.state) {
            line.path = nil
            self.page = nil
        }
    }

    func pdfViewWillClick(onLink sender: PDFView, with url: URL) { reader?.follow(url) }

    func gestureRecognizer(_ own: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
    func gestureRecognizer(_ own: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        (other as? UITapGestureRecognizer)?.numberOfTapsRequired == 2
    }
}
