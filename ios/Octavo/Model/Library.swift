import CryptoKit
import Foundation
import Observation
import UIKit

/// One file someone has opened, and where they stopped.
nonisolated struct Entry: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var kind: String
    var size: Int64
    /// The way back to the original, when iOS gives one.
    var bookmark: Data?
    var opened = Date()
    var kept = false
    var place = ""
    var fraction = 0.0
}

/// A file ready for a reader. It is always a private copy, so the original can't be changed by accident.
nonisolated struct OpenDoc: Hashable {
    var id: String
    var name: String
    var kind: String
    var size: Int64
    var file: URL
    /// The original, for people who choose to replace it.
    var original: URL?
    var fraction = 0.0
    var inArchive = false
    var ext: String { (name as NSString).pathExtension.lowercased() }
}

nonisolated struct Problem: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

@Observable
final class Library {
    @ObservationIgnored private var resting: Task<Void, Error>?
    private(set) var entries: [Entry] = []
    @ObservationIgnored private let home: URL
    private var index: URL { home.appending(path: "library.json") }
    private var docs: URL { home.appending(path: "docs") }
    /// Goes up when a cover is added, so the home screen looks again.
    private(set) var coverCount = 0

    /// Covers seen lately, so home and a document that is still loading can show them at once.
    @ObservationIgnored private let faces = NSCache<NSString, UIImage>()

    init() {
        faces.countLimit = 24
        home = URL.applicationSupportDirectory.appending(path: "Octavo")
        try? FileManager.default.createDirectory(at: home.appending(path: "docs"), withIntermediateDirectories: true)
        try? FileManager.default.createDirectory(at: home.appending(path: "covers"), withIntermediateDirectories: true)
        // Other people's documents don't belong in a cloud backup.
        var folder = home
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try? folder.setResourceValues(values)
        if let data = try? Data(contentsOf: index), let list = try? JSONDecoder().decode([Entry].self, from: data) { entries = list }
    }

    /// Brings in a file from anywhere on the phone.
    func open(_ url: URL) async throws -> OpenDoc {
        let docs = docs
        let (entry, file) = try await Task.detached { try Self.bring(url, into: docs) }.value
        remember(entry)
        trim(keeping: entry.id)
        return OpenDoc(id: entry.id, name: entry.name, kind: entry.kind, size: entry.size, file: file, original: Self.isOurs(url) ? nil : url, fraction: self.entry(entry.id)?.fraction ?? 0)
    }

    /// Some apps hand over a copy instead of the file. iOS puts it into Octavo's own Inbox, so replacing it would change nothing outside.
    nonisolated private static func isOurs(_ url: URL) -> Bool {
        url.resolvingSymlinksInPath().path.hasPrefix(URL.homeDirectory.resolvingSymlinksInPath().path + "/")
    }

    nonisolated private static func bring(_ url: URL, into docs: URL) throws -> (Entry, URL) {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        let name = safeName(url.lastPathComponent)
        let temp = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        var failure: Error?
        var trouble: NSError?
        // Files in iCloud Drive may need fetching first. The coordinator waits for that.
        NSFileCoordinator().coordinate(readingItemAt: url, options: .withoutChanges, error: &trouble) { from in
            do { try FileManager.default.copyItem(at: from, to: temp) } catch { failure = error }
        }
        if trouble != nil || failure != nil { throw Problem("\(name) can’t be found any more. It may have been moved or deleted.") }
        defer { try? FileManager.default.removeItem(at: temp) }
        let size = (try FileManager.default.attributesOfItem(atPath: temp.path)[.size] as? NSNumber)?.int64Value ?? 0
        let handle = try FileHandle(forReadingFrom: temp)
        var hash = SHA256()
        hash.update(data: try handle.read(upToCount: 1 << 20) ?? Data())
        hash.update(data: Data(String(size).utf8))
        try? handle.close()
        // The copy in the Inbox has done its work.
        if isOurs(url), url.pathComponents.contains(where: { $0.hasSuffix("Inbox") }) { try? FileManager.default.removeItem(at: url) }
        let id = hash.finalize().prefix(12).map { String(format: "%02x", $0) }.joined()
        let folder = docs.appending(path: id)
        try? FileManager.default.removeItem(at: folder)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let file = folder.appending(path: name)
        try FileManager.default.moveItem(at: temp, to: file)
        return (Entry(id: id, name: name, kind: Formats.shared.detect(file, name: name), size: size, bookmark: isOurs(url) ? nil : try? url.bookmarkData()), file)
    }

    func reopen(_ entry: Entry) async throws -> OpenDoc {
        // The original first, in case it has changed since. The private copy is the fallback.
        if let bookmark = entry.bookmark {
            var stale = false
            if let url = try? URL(resolvingBookmarkData: bookmark, bookmarkDataIsStale: &stale), let doc = try? await open(url) {
                if doc.id != entry.id { replace(entry, with: doc.id) }
                return doc
            }
        }
        guard let file = copy(of: entry) else { throw Problem("\(entry.name) has been moved or deleted.") }
        remember(entry)
        return OpenDoc(id: entry.id, name: entry.name, kind: entry.kind, size: entry.size, file: file, fraction: entry.fraction)
    }

    func copy(of entry: Entry) -> URL? {
        try? FileManager.default.contentsOfDirectory(at: docs.appending(path: entry.id), includingPropertiesForKeys: nil).first
    }

    /// Changes that nobody saved yet, in case iOS ends the app while it is out of sight. They become a file of their own.
    private var aside: URL { home.appending(path: "unsaved") }

    func putAside(_ doc: OpenDoc, _ edited: URL) throws {
        dropAside(doc.id)
        let folder = aside.appending(path: doc.id)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let name = doc.name as NSString
        let ending = name.pathExtension.isEmpty ? "" : ".\(name.pathExtension)"
        try FileManager.default.copyItem(at: edited, to: folder.appending(path: name.deletingPathExtension + " (unsaved changes)" + ending))
    }

    func aside(of id: String) -> URL? {
        try? FileManager.default.contentsOfDirectory(at: aside.appending(path: id), includingPropertiesForKeys: nil).first
    }

    func dropAside(_ id: String) { try? FileManager.default.removeItem(at: aside.appending(path: id)) }

    /// Puts what was left behind into the list. Gives back the names.
    func recover() async -> [String] {
        var names: [String] = []
        for folder in (try? FileManager.default.contentsOfDirectory(at: aside, includingPropertiesForKeys: nil)) ?? [] {
            if let file = try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil).first, let doc = try? await open(file) { names.append(doc.name) }
            try? FileManager.default.removeItem(at: folder)
        }
        return names
    }

    func cover(of id: String) -> URL { home.appending(path: "covers/\(id).jpg") }

    /// The first page from last time, if it was seen lately.
    func face(of id: String) -> UIImage? { faces.object(forKey: id as NSString) }

    func readFace(of id: String) async -> UIImage? {
        if let face = face(of: id) { return face }
        let path = cover(of: id).path
        let face = await Task.detached { UIImage(contentsOfFile: path)?.preparingForDisplay() }.value
        if let face { faces.setObject(face, forKey: id as NSString) }
        return face
    }

    /// A small picture of the first page for the home screen. Files opened from inside an archive have no entry and get none.
    func setCover(_ id: String, _ picture: UIImage) {
        guard entry(id) != nil, let data = picture.jpegData(compressionQuality: 0.85) else { return }
        try? data.write(to: cover(of: id), options: .atomic)
        faces.removeObject(forKey: id as NSString)
        coverCount += 1
    }

    func entry(_ id: String) -> Entry? { entries.first { $0.id == id } }

    /// A changed file gets a new id. It takes over the old one's place in the list.
    private func replace(_ old: Entry, with id: String) {
        change(id) { $0.kept = old.kept; $0.place = old.place; $0.fraction = old.fraction }
        remove(old)
    }

    private func remember(_ entry: Entry) {
        var next = entry
        if let known = self.entry(entry.id) {
            next.kept = known.kept
            next.place = known.place
            next.fraction = known.fraction
            next.bookmark = entry.bookmark ?? known.bookmark
        }
        next.opened = Date()
        entries.removeAll { $0.id == entry.id }
        entries.insert(next, at: 0)
        save()
    }

    /// Saved once the document rests, so the place survives if the app is ended without warning.
    func setPlace(_ id: String, label: String, fraction: Double) {
        change(id) { $0.place = label; $0.fraction = fraction }
        resting?.cancel()
        resting = Task {
            try await Task.sleep(for: .milliseconds(500))
            save()
        }
    }

    func setKept(_ id: String, _ kept: Bool) {
        change(id) { $0.kept = kept }
        save()
    }

    private func change(_ id: String, _ edit: (inout Entry) -> Void) {
        if let at = entries.firstIndex(where: { $0.id == id }) { edit(&entries[at]) }
    }

    func remove(_ entry: Entry) {
        entries.removeAll { $0.id == entry.id }
        try? FileManager.default.removeItem(at: docs.appending(path: entry.id))
        try? FileManager.default.removeItem(at: cover(of: entry.id))
        faces.removeObject(forKey: entry.id as NSString)
        save()
    }

    /// Forgets every file that isn't pinned, and Octavo's copies of them.
    func clear() {
        for entry in entries where !entry.kept { remove(entry) }
        Self.tidy()
    }

    /// Files made on the way, to share, save or look inside an archive. Nothing needs them once Octavo starts anew.
    /// The Inbox stays: another app may have just put a file there.
    static func tidy() {
        let files = FileManager.default
        for file in (try? files.contentsOfDirectory(at: files.temporaryDirectory, includingPropertiesForKeys: nil)) ?? [] where !file.lastPathComponent.hasSuffix("Inbox") { try? files.removeItem(at: file) }
    }

    func save() {
        try? JSONEncoder().encode(entries).write(to: index, options: .atomic)
    }

    /// Keeps the list short and the copies under 1 GB, oldest first out. Kept files stay.
    private func trim(keeping current: String) {
        var total: Int64 = 0
        for (i, entry) in Array(entries.enumerated()) {
            total += entry.size
            if !entry.kept, entry.id != current, i >= 60 || total > 1 << 30 { remove(entry) }
        }
    }

    /// File names come from other people. Only the last part is used, without anything a path could be made of.
    nonisolated static func safeName(_ name: String) -> String {
        let last = name.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let clean = String(last.unicodeScalars.filter { $0.value >= 32 }).trimmingCharacters(in: .whitespaces).drop { $0 == "." }
        return clean.isEmpty ? "File" : String(clean.suffix(120))
    }
}

/// The few choices people can make.
@Observable
final class Settings {
    var appearance: String { didSet { UserDefaults.standard.set(appearance, forKey: "appearance") } }
    var darkPages: Bool { didSet { UserDefaults.standard.set(darkPages, forKey: "darkPages") } }
    var reflow: Bool { didSet { UserDefaults.standard.set(reflow, forKey: "reflow") } }
    var textSize: Double { didSet { UserDefaults.standard.set(textSize, forKey: "textSize") } }

    init() {
        let store = UserDefaults.standard
        appearance = store.string(forKey: "appearance") ?? "system"
        darkPages = store.bool(forKey: "darkPages")
        reflow = store.bool(forKey: "reflow")
        textSize = store.object(forKey: "textSize") == nil ? 1 : store.double(forKey: "textSize")
    }
}
