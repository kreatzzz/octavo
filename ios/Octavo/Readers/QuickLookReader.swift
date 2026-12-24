import QuickLook
import QuickLookThumbnailing
import SwiftUI

/// Older Word and PowerPoint files, and Pages, Numbers and Keynote. The system draws these better than anything Octavo could bundle.
final class QuickLookReader: Reader, QLPreviewControllerDataSource {
    override init(_ doc: OpenDoc) {
        super.init(doc)
        if QLPreviewController.canPreview(doc.file as NSURL) {
            ready = true
            notes = ["Shown by iOS itself, so Octavo can’t search or change it."]
        } else {
            failure = Failure(kind: .unsupported, text: "iOS can’t show this file.")
        }
    }

    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int) -> any QLPreviewItem { doc.file as NSURL }

    override func cover(_ width: CGFloat) async -> UIImage? {
        let wanted = QLThumbnailGenerator.Request(fileAt: doc.file, size: CGSize(width: width, height: width * 4 / 3), scale: 1, representationTypes: .thumbnail)
        return try? await QLThumbnailGenerator.shared.generateBestRepresentation(for: wanted).uiImage
    }

    override func content(_ insets: EdgeInsets) -> AnyView { AnyView(Preview(reader: self)) }

    private struct Preview: UIViewControllerRepresentable {
        let reader: QuickLookReader
        func makeUIViewController(context: Context) -> QLPreviewController {
            let screen = QLPreviewController()
            screen.dataSource = reader
            return screen
        }
        func updateUIViewController(_ screen: QLPreviewController, context: Context) {}
    }
}
