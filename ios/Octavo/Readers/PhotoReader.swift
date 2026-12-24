import ImageIO
import PDFKit
import Observation
import SwiftUI
import UIKit

/// Pictures, all decoded by the system: JPEG to JPEG XL, Photoshop and camera RAW included.
@Observable
final class PhotoReader: Reader {
    override var backdrop: UIColor { .canvas }
    private var image: UIImage?
    /// A TIFF can hold many pages. Those are shown as a document.
    private var pages: PDFDocument?
    private static let longestSide = 6000

    override init(_ doc: OpenDoc) {
        super.init(doc)
        Task { await load() }
    }

    private func load() async {
        let file = doc.file
        let (picture, sheets) = await Task.detached { Self.decode(file) }.value
        image = picture
        if let sheets {
            pages = sheets
            place = Place(label: "\(sheets.pageCount) pages", fraction: 0)
        }
        if picture == nil && sheets == nil {
            failure = Failure(kind: .damaged, text: "This picture is damaged, or uses a format this device can’t read.")
        } else {
            can = Abilities(print: true)
            ready = true
        }
    }

    nonisolated private static func decode(_ file: URL) -> (UIImage?, PDFDocument?) {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil) else { return (nil, nil) }
        let count = CGImageSourceGetCount(source)
        func frame(_ i: Int, _ side: Int) -> CGImage? {
            CGImageSourceCreateThumbnailAtIndex(source, i, [
                kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true, kCGImageSourceThumbnailMaxPixelSize: side,
            ] as CFDictionary)
        }
        let type = CGImageSourceGetType(source) as String? ?? ""
        if count > 1, type == "public.tiff" {
            let document = PDFDocument()
            for i in 0..<min(count, 100) {
                if let frame = frame(i, 2400), let page = PDFPage(image: UIImage(cgImage: frame)) { document.insert(page, at: document.pageCount) }
            }
            return (nil, document.pageCount > 0 ? document : nil)
        }
        if count > 1, ["com.compuserve.gif", "public.png", "org.webmproject.webp"].contains(type) {
            // Every frame is held in memory, so long animations get smaller ones.
            let side = min(1600, Int((120_000_000.0 / 4 / Double(count)).squareRoot()))
            var time = 0.0
            var frames: [UIImage] = []
            for i in 0..<count {
                let about = CGImageSourceCopyPropertiesAtIndex(source, i, nil) as? [String: Any] ?? [:]
                let each = about.values.compactMap { $0 as? [String: Any] }.compactMap { $0["DelayTime"] as? Double }.first ?? 0.1
                time += max(each, 0.02)
                if let frame = frame(i, side) { frames.append(UIImage(cgImage: frame)) }
            }
            return (UIImage.animatedImage(with: frames, duration: time), nil)
        }
        // An icon file holds one picture in several sizes. The largest is the one to show.
        let best = (0..<max(count, 1)).max { width(source, $0) < width(source, $1) } ?? 0
        return (frame(best, longestSide).map { UIImage(cgImage: $0) }, nil)
    }

    nonisolated private static func width(_ source: CGImageSource, _ i: Int) -> Int {
        let about = CGImageSourceCopyPropertiesAtIndex(source, i, nil) as? [CFString: Any]
        return about?[kCGImagePropertyPixelWidth] as? Int ?? 0
    }

    override func cover(_ width: CGFloat) async -> UIImage? {
        if let page = pages?.page(at: 0) { return page.thumbnail(of: CGSize(width: width, height: width * 3), for: .cropBox) }
        guard let first = image?.images?.first ?? image, first.size.width > 0 else { return nil }
        return await first.byPreparingThumbnail(ofSize: CGSize(width: width, height: first.size.height * width / first.size.width))
    }

    override func printing() async -> UIPrintInteractionController? {
        let print = UIPrintInteractionController.shared
        print.printingItem = pages?.dataRepresentation() ?? image
        return print
    }

    override func content(_ insets: EdgeInsets) -> AnyView {
        if let pages { return AnyView(PagesOnly(document: pages) { [weak self] in self?.controls.toggle() }) }
        if let image { return AnyView(ZoomingImage(image: image, name: doc.name) { [weak self] in self?.controls.toggle() }) }
        return AnyView(Color(.canvas))
    }
}

private struct PagesOnly: UIViewRepresentable {
    let document: PDFDocument
    let tap: () -> Void
    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.document = document
        view.autoScales = true
        view.backgroundColor = .canvas
        view.addGestureRecognizer(Tap(tap))
        return view
    }
    func updateUIView(_ view: PDFView, context: Context) {}
}

/// A tap that waits to see it isn't a double tap.
final class Tap: UITapGestureRecognizer, UIGestureRecognizerDelegate {
    private let run: () -> Void
    init(_ run: @escaping () -> Void) {
        self.run = run
        super.init(target: nil, action: nil)
        addTarget(self, action: #selector(tapped))
        delegate = self
    }
    @objc private func tapped() { run() }
    func gestureRecognizer(_ own: UIGestureRecognizer, shouldRequireFailureOf other: UIGestureRecognizer) -> Bool {
        (other as? UITapGestureRecognizer)?.numberOfTapsRequired == 2
    }
}

private struct ZoomingImage: UIViewRepresentable {
    let image: UIImage
    let name: String
    let tap: () -> Void

    func makeUIView(context: Context) -> ZoomView { ZoomView(image, name, tap) }
    func updateUIView(_ view: ZoomView, context: Context) {}

    final class ZoomView: UIScrollView, UIScrollViewDelegate {
        private let picture: UIImageView
        private var laidOut = CGSize.zero

        init(_ image: UIImage, _ name: String, _ tap: @escaping () -> Void) {
            picture = UIImageView(image: image)
            super.init(frame: .zero)
            delegate = self
            backgroundColor = .canvas
            contentInsetAdjustmentBehavior = .never
            showsHorizontalScrollIndicator = false
            showsVerticalScrollIndicator = false
            picture.isAccessibilityElement = true
            picture.accessibilityLabel = name
            picture.accessibilityTraits = .image
            addSubview(picture)
            let twice = UITapGestureRecognizer(target: self, action: #selector(zoomIn))
            twice.numberOfTapsRequired = 2
            addGestureRecognizer(twice)
            addGestureRecognizer(Tap(tap))
        }

        required init?(coder: NSCoder) { fatalError() }

        override func layoutSubviews() {
            super.layoutSubviews()
            guard let size = picture.image?.size, bounds.width > 0, size.width > 0 else { return }
            if laidOut != bounds.size {
                laidOut = bounds.size
                zoomScale = 1
                minimumZoomScale = 1
                let fit = min(bounds.width / size.width, bounds.height / size.height)
                picture.frame = CGRect(x: 0, y: 0, width: size.width * fit, height: size.height * fit)
                contentSize = picture.frame.size
                maximumZoomScale = max(4, 6 / fit)
            }
            picture.center = CGPoint(x: max(contentSize.width, bounds.width) / 2, y: max(contentSize.height, bounds.height) / 2)
        }

        func viewForZooming(in view: UIScrollView) -> UIView? { picture }

        @objc private func zoomIn(_ tap: UITapGestureRecognizer) {
            if zoomScale > 1.2 { return setZoomScale(1, animated: true) }
            let at = tap.location(in: picture)
            let size = CGSize(width: bounds.width / 3, height: bounds.height / 3)
            zoom(to: CGRect(x: at.x - size.width / 2, y: at.y - size.height / 2, width: size.width, height: size.height), animated: true)
        }
    }
}
