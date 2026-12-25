import Foundation

/// Which reader opens which file. The table is shared with the Android app and lives in renderers/src/formats.json.
nonisolated struct Formats: Sendable {
    static let shared = Formats()
    private var byExtension: [String: String] = [:]
    private var names: [String: String] = [:]
    private var groupOf: [String: String] = [:]
    /// Every heap on the home screen, such as "Sheets", in the order they are offered.
    static let groups = ["PDF", "Documents", "Sheets", "Slides", "Pictures", "Text", "Books", "Zip files", "Audio and video", "Other"]

    private struct Row: Decodable {
        let name: String
        let group: String
        let ext: [String]
    }

    private init() {
        guard let url = Bundle.main.url(forResource: "formats", withExtension: "json", subdirectory: "renderers"),
              let data = try? Data(contentsOf: url), let table = try? JSONDecoder().decode([String: Row].self, from: data) else { return }
        for (kind, row) in table {
            names[kind] = row.name
            groupOf[kind] = row.group
            for ext in row.ext where byExtension[ext] == nil { byExtension[ext] = kind }
        }
        // Both video and code use .ts. The first bytes settle it.
        byExtension["ts"] = "text"
    }

    func name(of kind: String) -> String { names[kind] ?? "File" }
    func group(of kind: String) -> String { groupOf[kind] ?? "Other" }

    func kind(named name: String) -> String? {
        byExtension[(name as NSString).pathExtension.lowercased()] ?? byExtension[name.lowercased()]
    }

    /// Goes by the file's own first bytes when they are telling, then by its name.
    func detect(_ url: URL, name: String) -> String {
        guard let handle = try? FileHandle(forReadingFrom: url) else { return kind(named: name) ?? "unknown" }
        defer { try? handle.close() }
        let head = [UInt8]((try? handle.read(upToCount: 4096)) ?? Data())
        let named = kind(named: name)
        let seen = sniff(head, url)
        let zipped: Set = ["word", "sheet", "slides", "odt", "odp", "iwork", "ebook", "comic", "archive"]
        if (name as NSString).pathExtension.lowercased() == "ts", head.first == 0x47 { return "video" }
        guard let named else {
            if seen == "container" { return "legacy" }
            return seen ?? (Self.looksLikeText(head) ? "text" : "unknown")
        }
        if seen == "rtf" { return "rtf" }
        if let seen, seen != "container", zipped.contains(named), !zipped.contains(seen) { return seen }
        if ["iwork", "database"].contains(named), seen == nil, Self.looksLikeText(head) { return "text" }
        return named
    }

    private func sniff(_ head: [UInt8], _ url: URL) -> String? {
        func starts(_ text: String, at offset: Int = 0) -> Bool {
            let bytes = Array(text.utf8)
            return head.count >= offset + bytes.count && Array(head[offset..<offset + bytes.count]) == bytes
        }
        func bytes(_ values: UInt8...) -> Bool { head.count >= values.count && Array(head[0..<values.count]) == values }
        if starts("%PDF") { return "pdf" }
        if bytes(0x50, 0x4b, 3, 4) { return Zip.kind(of: url) }
        if bytes(0xd0, 0xcf, 0x11, 0xe0) { return "container" }
        if starts("{\\rtf") { return "rtf" }
        if starts("SQLite format 3") { return "database" }
        if bytes(0xff, 0xd8, 0xff) || bytes(0x89, 0x50, 0x4e, 0x47) || starts("GIF8") || starts("WEBP", at: 8) { return "photo" }
        if ["ftypheic", "ftypheix", "ftypmif1", "ftypavif"].contains(where: { starts($0, at: 4) }) { return "photo" }
        if starts("8BPS") || bytes(0xff, 0x0a) || bytes(0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c) || starts("II*") || bytes(0x4d, 0x4d, 0, 0x2a) { return "image" }
        if starts("ftyp", at: 4) || bytes(0x1a, 0x45, 0xdf, 0xa3) { return "video" }
        if starts("ID3") || starts("fLaC") || starts("OggS") || starts("WAVE", at: 8) { return "audio" }
        if bytes(0x37, 0x7a, 0xbc, 0xaf) || bytes(0x1f, 0x8b) || starts("BZh") || bytes(0xfd, 0x37, 0x7a, 0x58) || starts("ustar", at: 257) { return "archive" }
        if starts("BOOKMOBI", at: 60) { return "ebook" }
        if starts("BEGIN:VCALENDAR") { return "calendar" }
        if starts("BEGIN:VCARD") { return "contact" }
        return nil
    }

    static func looksLikeText(_ head: [UInt8]) -> Bool {
        if head.starts(with: [0xff, 0xfe]) || head.starts(with: [0xfe, 0xff]) { return true }
        return head.filter { $0 <= 8 || (14...26).contains($0) || (28...31).contains($0) }.count <= head.count / 50
    }
}
