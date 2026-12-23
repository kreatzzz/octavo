import Foundation
import ZIPFoundation

/// The little that has to be known about a zip before a reader is picked.
nonisolated enum Zip {
    static func kind(of url: URL) -> String {
        guard let zip = try? Archive(url: url, accessMode: .read) else { return "archive" }
        if let entry = zip["mimetype"], entry.uncompressedSize < 200 {
            var data = Data()
            _ = try? zip.extract(entry) { data.append($0) }
            let type = String(decoding: data, as: UTF8.self)
            if type.contains("epub") { return "ebook" }
            if type.contains("opendocument.text") { return "odt" }
            if type.contains("opendocument.spreadsheet") { return "sheet" }
            if type.contains("opendocument") { return "odp" }
        }
        guard zip["[Content_Types].xml"] != nil else { return "archive" }
        for entry in zip {
            if entry.path.hasPrefix("word/") { return "word" }
            if entry.path.hasPrefix("xl/") { return "sheet" }
            if entry.path.hasPrefix("ppt/") { return "slides" }
        }
        return "archive"
    }
}
