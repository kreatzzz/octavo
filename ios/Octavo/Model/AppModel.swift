import Observation
import SwiftUI
import UIKit

@Observable
final class AppModel {
    let library = Library()
    let settings = Settings()
    /// Open documents, the front one last. Archives stay beneath the file opened from inside them.
    var path: [Reader] = []
    var message: String?
    @ObservationIgnored private var exporter: Exporter?

    /// The list as it was when a file was picked from it. It stays like that until it is out of sight.
    private(set) var held: [Entry]?
    /// A file is being fetched.
    private(set) var fetching = false
    /// Goes up when something is saved.
    private(set) var saves = 0
    /// Someone swiped away a document with changes. It is back, and should ask about them.
    var unsaved: Reader?
    @ObservationIgnored private var fetch: Task<Void, Never>?

    /// A file from another app is simply there. One picked at home comes in the usual way.
    func open(_ url: URL, fromOutside: Bool = false) {
        held = nil
        bring { doc in
            var way = Transaction()
            way.disablesAnimations = fromOutside
            withTransaction(way) {
                // Files from other apps would pile up otherwise. Only documents with changes stay open beneath a new one.
                if fromOutside { self.path = self.path.filter(\.dirty) + [Reader.make(doc, self)] } else { self.push(doc) }
            }
        } from: { try await self.library.open(url) }
    }

    func reopen(_ entry: Entry) {
        held = library.entries
        bring { doc in
            let reader = Reader.make(doc, self)
            reader.fromCover = true
            self.path.append(reader)
        } from: { try await self.library.reopen(entry) }
    }

    /// Another tap drops the file asked for before.
    private func bring(_ show: @escaping (OpenDoc) -> Void, from find: @escaping () async throws -> OpenDoc) {
        message = nil
        fetch?.cancel()
        fetching = true
        fetch = Task {
            do {
                let doc = try await find()
                if Task.isCancelled { return }
                fetching = false
                show(doc)
                // Once the document covers it, the list can put that file on top, where its cover waits for the way back.
                try await Task.sleep(for: .milliseconds(800))
                held = nil
            } catch {
                if Task.isCancelled { return }
                fetching = false
                held = nil
                message = error.localizedDescription
            }
        }
    }

    func push(_ doc: OpenDoc) { path.append(Reader.make(doc, self)) }
    func view(_ doc: OpenDoc, as kind: String) { path.append(WebReader(doc, settings, kind: kind)) }

    func popped(from old: [Reader], to new: [Reader]) {
        let gone = old.filter { !new.contains($0) }
        // The back button is hidden while there are changes, but a swipe might still get here.
        if let reader = gone.last, reader.dirty {
            if unsaved != reader {
                unsaved = reader
                bringBack(old, to: new)
            }
            return
        }
        library.save()
        gone.forEach { $0.rest(); library.dropAside($0.doc.id) }
        Task {
            // It keeps its looks until it is off the screen.
            try? await Task.sleep(for: .seconds(1))
            gone.forEach { $0.close() }
        }
    }

    /// The navigation ignores what it is told while a swipe is still settling, so this waits, and looks whether it worked.
    /// The document clears `unsaved` once it is on screen again.
    private func bringBack(_ old: [Reader], to new: [Reader]) {
        let reader = unsaved
        Task {
            try? await Task.sleep(for: .milliseconds(800))
            while unsaved == reader {
                path = old
                try? await Task.sleep(for: .seconds(4))
                guard unsaved == reader else { return }
                path = new
                try? await Task.sleep(for: .milliseconds(300))
            }
        }
    }

    /// Unsaved changes are gone after this, by the person's own choice.
    func leave(_ reader: Reader) {
        reader.dirty = false
        path.removeAll { $0 == reader }
    }

    /// iOS can end the app at any time once it is out of sight.
    func hidden() {
        library.save()
        let changed = path.filter(\.dirty)
        if changed.isEmpty { return }
        let time = UIApplication.shared.beginBackgroundTask()
        Task {
            for reader in changed {
                reader.asideIsNew = true
                if let edited = try? await reader.current(), path.contains(reader), reader.dirty, (try? library.putAside(reader.doc, edited)) != nil { continue }
                reader.asideIsNew = false
            }
            UIApplication.shared.endBackgroundTask(time)
        }
    }

    func recover() async {
        let names = await library.recover()
        if !names.isEmpty { message = "Octavo was closed before you saved. Your changes are in the list as \(names.map { "“\($0)”" }.formatted())." }
    }

    // The system's own screens

    private func present(_ screen: UIViewController) {
        guard let window = UIApplication.shared.connectedScenes.compactMap({ ($0 as? UIWindowScene)?.keyWindow }).first, var top = window.rootViewController else { return }
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        // On iPad a share screen has to point at something.
        if let popover = screen.popoverPresentationController {
            popover.sourceView = top.view
            popover.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.maxY - 80, width: 1, height: 1)
        }
        top.present(screen, animated: true)
    }

    private func attempt(_ work: @escaping () async throws -> Void) {
        Task {
            do { try await work() } catch {
                let alert = UIAlertController(title: "That didn’t work", message: (error as? Problem)?.errorDescription ?? "Your file is unchanged.", preferredStyle: .alert)
                alert.addAction(UIAlertAction(title: "OK", style: .default))
                present(alert)
            }
        }
    }

    func share(_ reader: Reader) {
        attempt { self.present(UIActivityViewController(activityItems: [try await reader.current()], applicationActivities: nil)) }
    }

    func share(_ entry: Entry) {
        if let file = library.copy(of: entry) { present(UIActivityViewController(activityItems: [file], applicationActivities: nil)) }
    }

    func print(_ reader: Reader) {
        attempt {
            guard let print = await reader.printing() else { return }
            let info = UIPrintInfo.printInfo()
            info.jobName = reader.doc.name
            print.printInfo = info
            print.present(animated: true)
        }
    }

    func saveCopy(_ reader: Reader) {
        attempt {
            let changed = reader.dirty
            let exporter = Exporter { [weak self] url in
                self?.saves += 1
                if changed, let self { self.carryOn(reader, from: url) }
            }
            self.exporter = exporter
            let picker = UIDocumentPickerViewController(forExporting: [try await reader.current()], asCopy: true)
            picker.delegate = exporter
            self.present(picker)
        }
    }

    func replaceOriginal(_ reader: Reader) {
        guard let original = reader.doc.original else { return }
        attempt {
            let edited = try await reader.current()
            let scoped = original.startAccessingSecurityScopedResource()
            defer { if scoped { original.stopAccessingSecurityScopedResource() } }
            var trouble: NSError?
            var failure: Error?
            NSFileCoordinator().coordinate(writingItemAt: original, options: .forReplacing, error: &trouble) { target in
                do { try Data(contentsOf: edited).write(to: target, options: .atomic) } catch { failure = error }
            }
            if let problem = failure ?? trouble { throw problem }
            self.saves += 1
            self.carryOn(reader, from: original)
        }
    }

    /// Goes on reading from the saved file, at the same place.
    private func carryOn(_ reader: Reader, from url: URL) {
        Task {
            guard var doc = try? await library.open(url) else { return }
            if let place = reader.place {
                library.setPlace(doc.id, label: place.label, fraction: place.fraction)
                doc.fraction = place.fraction
            }
            reader.dirty = false
            library.dropAside(reader.doc.id)
            if let at = path.firstIndex(of: reader) { path[at] = Reader.make(doc, self) }
        }
    }
}

private final class Exporter: NSObject, UIDocumentPickerDelegate {
    private let done: (URL) -> Void
    init(_ done: @escaping (URL) -> Void) { self.done = done }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        if let url = urls.first { done(url) }
    }
}
