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

    func open(_ url: URL) { bring { try await self.library.open(url) } }
    func reopen(_ entry: Entry) { bring { try await self.library.reopen(entry) } }

    private func bring(_ find: @escaping () async throws -> OpenDoc) {
        message = nil
        Task {
            do { push(try await find()) } catch { message = error.localizedDescription }
        }
    }

    func push(_ doc: OpenDoc) { path.append(Reader.make(doc, self)) }
    func view(_ doc: OpenDoc, as kind: String) { path.append(WebReader(doc, settings, kind: kind)) }

    func popped(from old: [Reader], to new: [Reader]) {
        for reader in old where !new.contains(reader) { reader.close() }
        library.save()
    }

    /// Unsaved changes are gone after this, by the person's own choice.
    func leave(_ reader: Reader) { path.removeAll { $0 == reader } }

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
                let alert = UIAlertController(title: "That didn’t work", message: "Your file is unchanged.", preferredStyle: .alert)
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
