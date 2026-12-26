import Observation
import SwiftUI

nonisolated struct OutlineItem: Identifiable, Hashable {
    let id: String
    let title: String
    let level: Int
}

/// Where the reader is. `count` is 0 for documents without pages.
struct Place: Equatable {
    var label: String
    var fraction: Double
    var index = 0
    var count = 0
}

struct Found: Equatable {
    var current: Int
    var count: Int
}

enum FailureKind { case damaged, password, unsupported, tooBig, empty }

struct Failure {
    let kind: FailureKind
    let text: String
}

struct Abilities: Equatable {
    var search = false
    var textSize = false
    var reflow = false
    var edit = false
    var print = false
    var darkPages = false
    var pages = false
}

/// One open document. The screen around it only knows this much, whatever the format.
@Observable
class Reader: Identifiable, Hashable {
    let doc: OpenDoc
    var title: String?
    var ready = false
    var failure: Failure?
    var outline: [OutlineItem] = []
    var place: Place?
    var can = Abilities()
    var notes: [String] = []
    var found: Found?
    var editing = false
    var dirty = false
    /// The floating controls. One tap on the document hides or shows them.
    var controls = true
    /// A web, mail or phone link someone tapped, waiting for a yes before leaving the app.
    var link: URL?
    /// Something short to tell the person, shown once.
    var message: String?

    /// Only web, mail and phone links may leave. Anything else could start something in another app, or points to a file that isn't here.
    func follow(_ url: URL?) {
        if let url, ["http", "https", "mailto", "tel", "sms"].contains(url.scheme?.lowercased() ?? "") { link = url }
        else { message = "This link leads to another file or app, so Octavo can’t follow it." }
    }

    /// It was opened from its cover at home, so it grows out of it and shrinks back into it.
    @ObservationIgnored var fromCover = false
    /// Something can be seen. Until then the first page from last time stands in for it.
    var shown: Bool { ready }
    /// Opening takes so long that something may be wrong. It goes on all the same.
    var slow: Bool { false }
    /// What lies behind the document, so nothing changes colour when it arrives.
    var backdrop: UIColor { .systemBackground }
    /// How far the first page sits from the sides, for documents with pages that fill the width.
    var margin: CGFloat? { nil }

    /// Finds the changes put aside when Octavo left the screen, and whether anything was changed since.
    @ObservationIgnored var aside: (() -> URL?)?
    @ObservationIgnored var asideIsNew = false

    init(_ doc: OpenDoc) { self.doc = doc }

    /// The entry of the contents being read, when that can be known.
    var heading: OutlineItem? {
        guard let place, place.count > 1, place.count == outline.count, outline.indices.contains(place.index) else { return nil }
        return outline[place.index]
    }
    /// Files whose original can be written over without losing anything.
    var canReplace: Bool { doc.original != nil && !doc.inArchive }

    func find(_ query: String) {}
    func findStep(_ by: Int) {}
    func go(to item: OutlineItem) {}
    func go(toIndex index: Int) {}
    /// The file is locked and a password would open it.
    var asksPassword = false
    func unlock(_ password: String) {}
    func setEditing(_ on: Bool) { editing = on }
    /// The document with its changes, as a file to share or save.
    func current() async throws -> URL { doc.file }
    func printing() async -> UIPrintInteractionController? { nil }
    /// The face of the document for the home screen, about `width` pixels wide.
    func cover(_ width: CGFloat) async -> UIImage? { nil }
    /// On its way out. Nothing may go on by itself, but it still has to look the same.
    func rest() {}
    func close() {}
    /// The document, edge to edge. `insets` is the space the floating controls cover.
    func content(_ insets: EdgeInsets) -> AnyView { AnyView(EmptyView()) }

    nonisolated static func == (a: Reader, b: Reader) -> Bool { a === b }
    nonisolated func hash(into hasher: inout Hasher) { hasher.combine(ObjectIdentifier(self)) }

    /// A place to put the edited file, named after the original.
    func outgoing(edited: Bool = true) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "out-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let base = (doc.name as NSString).deletingPathExtension
        let ext = (doc.name as NSString).pathExtension
        return folder.appending(path: edited ? "\(base) (edited)\(ext.isEmpty ? "" : ".\(ext)")" : doc.name)
    }
}

/// A file that can't be shown. The screen around it offers the other ways to look at it.
final class PlainReader: Reader {
    init(_ doc: OpenDoc, _ text: String) {
        super.init(doc)
        failure = Failure(kind: .unsupported, text: text)
    }
}

extension Reader {
    /// Picks the reader for a file.
    static func make(_ doc: OpenDoc, _ app: AppModel) -> Reader {
        let reader = pick(doc, app)
        reader.aside = { [weak app] in app?.library.aside(of: doc.id) }
        return reader
    }

    private static func pick(_ doc: OpenDoc, _ app: AppModel) -> Reader {
        switch doc.kind {
        case "pdf": PdfReader(doc, app.settings)
        case "photo": PhotoReader(doc)
        case "image" where !doc.ext.hasPrefix("svg"): PhotoReader(doc)
        case "video", "audio": MediaReader(doc)
        case "archive": ArchiveReader(doc) { [weak app] in app?.push($0) }
        case "legacy", "iwork": QuickLookReader(doc)
        case "unknown": PlainReader(doc, "Octavo doesn’t support this kind of file.")
        default: WebReader(doc, app.settings)
        }
    }
}
