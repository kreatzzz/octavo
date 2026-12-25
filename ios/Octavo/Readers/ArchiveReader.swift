import Compression
import Observation
import SwiftUI
import SWCompression
import ZIPFoundation

/// One file inside an archive. `path` is cleaned for showing. `raw` is the name to ask the archive for.
nonisolated struct Packed: Identifiable, Hashable, Sendable {
    let id: Int
    let path: [String]
    let raw: String
    let size: Int64?
    var name: String { path.last ?? "File" }
}

/// Lists what is inside and opens one file at a time.
@Observable
final class ArchiveReader: Reader {
    fileprivate var files: [Packed] = []
    fileprivate var folder: [String] = []
    fileprivate var query = ""
    fileprivate var busy = false
    fileprivate var problem: String?
    @ObservationIgnored private let open: (OpenDoc) -> Void

    init(_ doc: OpenDoc, open: @escaping (OpenDoc) -> Void) {
        self.open = open
        super.init(doc)
        Task {
            do {
                files = try await Task.detached { try Unpacker.list(doc.file, name: doc.name) }.value
                if files.isEmpty {
                    failure = Failure(kind: .empty, text: "This archive is empty, or everything in it is locked with a password.")
                    return
                }
                place = Place(label: files.count == 1 ? "1 file" : "\(files.count) files", fraction: 0)
                can = Abilities(search: true)
                ready = true
            } catch {
                failure = Failure(kind: .damaged, text: "This archive can’t be opened. It is damaged, locked with a password, or of a kind Octavo doesn’t support.")
            }
        }
    }

    fileprivate func unpack(_ packed: Packed) {
        guard !busy else { return }
        busy = true
        problem = nil
        Task {
            defer { busy = false }
            do {
                let doc = doc
                let file = try await Task.detached { try Unpacker.extract(packed, from: doc.file, name: doc.name) }.value
                let size = (try? FileManager.default.attributesOfItem(atPath: file.path)[.size] as? NSNumber)?.int64Value ?? 0
                open(OpenDoc(id: "\(doc.id)/\(packed.raw)", name: file.lastPathComponent, kind: Formats.shared.detect(file, name: file.lastPathComponent), size: size, file: file, inArchive: true))
            } catch let known as Problem {
                problem = known.errorDescription
            } catch {
                problem = "\(packed.name) is damaged and can’t be unpacked."
            }
        }
    }

    override func find(_ query: String) {
        self.query = query
        let count = files.count { $0.name.localizedCaseInsensitiveContains(query) }
        found = query.isEmpty ? nil : Found(current: min(1, count), count: count)
    }

    override func content(_ insets: EdgeInsets) -> AnyView { AnyView(Listing(reader: self, insets: insets)) }

    private struct Listing: View {
        let reader: ArchiveReader
        let insets: EdgeInsets

        var body: some View {
            let depth = reader.folder.count
            let inside = reader.files.filter { $0.path.count > depth && Array($0.path.prefix(depth)) == reader.folder }
            let folders = Dictionary(grouping: inside.filter { $0.path.count > depth + 1 }) { $0.path[depth] }.sorted { $0.key.localizedStandardCompare($1.key) == .orderedAscending }
            let here = (reader.query.isEmpty ? inside.filter { $0.path.count == depth + 1 } : reader.files.filter { $0.name.localizedCaseInsensitiveContains(reader.query) })
                .sorted { $0.name.localizedStandardCompare($1.name) == .orderedAscending }
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let problem = reader.problem { Text(problem).font(.subheadline).foregroundStyle(.red).padding(.vertical, 12) }
                    if reader.query.isEmpty {
                        if depth > 0 {
                            Button(reader.folder.joined(separator: " / ")) { reader.folder.removeLast() }.font(.subheadline).padding(.vertical, 14)
                                .accessibilityHint("Goes up a folder")
                        }
                        ForEach(folders, id: \.key) { name, all in
                            Button { reader.folder.append(name) } label: { Leader(name: name, place: all.count == 1 ? "1 file" : "\(all.count) files", under: "Folder") }
                        }
                    }
                    ForEach(here) { file in
                        Button { reader.unpack(file) } label: {
                            Leader(
                                name: file.name, place: file.size.map { $0.formatted(.byteCount(style: .file)) } ?? "",
                                under: reader.query.isEmpty ? Formats.shared.name(of: Formats.shared.kind(named: file.name) ?? "") : file.path.dropLast().joined(separator: " / ")
                            )
                        }
                    }
                }
                .buttonStyle(.plain)
                .padding(.horizontal, 24)
                .frame(maxWidth: 720)
                .frame(maxWidth: .infinity)
                .padding(EdgeInsets(top: insets.top + 8, leading: 0, bottom: insets.bottom + 24, trailing: 0))
            }
            .overlay { if reader.busy { ProgressView() } }
            .background(Color(.systemBackground))
        }
    }
}

/// Reads archives with limits, because the sizes an archive claims can be a lie.
nonisolated enum Unpacker {
    static let mostFiles = 20_000
    static let mostBytes: Int64 = 1 << 30
    /// Formats that have to be unpacked in memory get less.
    static let mostInMemory = 300 << 20

    private enum Format { case zip, seven, tar, single }

    static func list(_ file: URL, name: String) throws -> [Packed] {
        var out: [Packed] = []
        func add(_ raw: String, _ size: Int64?) {
            let path = raw.split(whereSeparator: { $0 == "/" || $0 == "\\" }).map(String.init).filter { $0 != "." && $0 != ".." }
            if !path.isEmpty, out.count < mostFiles { out.append(Packed(id: out.count, path: path, raw: raw, size: size)) }
        }
        let (format, data) = try look(file, name)
        switch format {
        case .zip:
            for entry in try Archive(url: file, accessMode: .read) where entry.type == .file { add(entry.path, Int64(clamping: entry.uncompressedSize)) }
        case .seven:
            for entry in try SevenZipContainer.info(container: data) where entry.type == .regular { add(entry.name, entry.size.map(Int64.init)) }
        case .tar:
            for entry in try TarContainer.info(container: data) where entry.type == .regular { add(entry.name, entry.size.map(Int64.init)) }
        case .single:
            add((name as NSString).deletingPathExtension, Int64(data.count))
        }
        return out
    }

    /// Unpacks into a folder of its own, under a cleaned name, so no path in the archive can lead anywhere else.
    static func extract(_ packed: Packed, from file: URL, name: String) throws -> URL {
        let folder = FileManager.default.temporaryDirectory.appending(path: "inside-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let target = folder.appending(path: Library.safeName(packed.name))
        let tooBig = Problem("\(packed.name) is too big to unpack here.")
        let (format, data) = try look(file, name)
        switch format {
        case .zip:
            let zip = try Archive(url: file, accessMode: .read)
            guard let entry = zip[packed.raw] else { throw Problem("\(packed.name) is missing.") }
            FileManager.default.createFile(atPath: target.path, contents: nil)
            let handle = try FileHandle(forWritingTo: target)
            defer { try? handle.close() }
            var total: Int64 = 0
            _ = try zip.extract(entry) { chunk in
                total += Int64(chunk.count)
                if total > mostBytes { throw tooBig }
                try handle.write(contentsOf: chunk)
            }
        case .seven:
            let all = try SevenZipContainer.info(container: data).reduce(0) { $0 + ($1.size ?? 0) }
            if all > mostInMemory { throw tooBig }
            guard let found = try SevenZipContainer.open(container: data).first(where: { $0.info.name == packed.raw })?.data else { throw Problem("\(packed.name) is missing.") }
            try found.write(to: target)
        case .tar:
            guard let found = try TarContainer.open(container: data).first(where: { $0.info.name == packed.raw })?.data else { throw Problem("\(packed.name) is missing.") }
            try found.write(to: target)
        case .single:
            try data.write(to: target)
        }
        return target
    }

    private static func look(_ file: URL, _ name: String) throws -> (Format, Data) {
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        let head = [UInt8](data.prefix(6))
        if head.starts(with: [0x50, 0x4b]) { return (.zip, data) }
        if head.starts(with: [0x37, 0x7a]) { return (.seven, data) }
        var plain = data
        if head.starts(with: [0x1f, 0x8b]) { plain = try inflate(data.dropFirst(try gzipHeader(data)), .zlib) }
        else if head.starts(with: [0xfd, 0x37]) { plain = try inflate(data, .lzma) }
        else if head.starts(with: [0x42, 0x5a]) {
            if data.count > 40 << 20 { throw Problem("This archive is too big to open on this device.") }
            plain = try BZip2.decompress(data: data)
        }
        let magic = plain.count > 262 ? String(decoding: plain[plain.startIndex + 257..<plain.startIndex + 262], as: UTF8.self) : ""
        return (magic == "ustar" || name.lowercased().hasSuffix(".tar") ? .tar : .single, plain)
    }

    /// Unpacks bit by bit and stops at the limit, whatever the file says about itself.
    private static func inflate(_ data: Data, _ method: Algorithm) throws -> Data {
        var out = Data()
        var at = data.startIndex
        let filter = try InputFilter<Data>(.decompress, using: method) { count in
            guard at < data.endIndex else { return nil }
            let end = min(at + count, data.endIndex)
            defer { at = end }
            return data.subdata(in: at..<end)
        }
        while let chunk = try filter.readData(ofLength: 1 << 16), !chunk.isEmpty {
            out.append(chunk)
            if out.count > mostInMemory { throw Problem("This archive is too big to open on this device.") }
        }
        return out
    }

    private static func gzipHeader(_ data: Data) throws -> Int {
        let bytes = [UInt8](data.prefix(4096))
        guard bytes.count > 18 else { throw Problem("damaged") }
        let flags = bytes[3]
        var at = 10
        if flags & 4 != 0 { at += 2 + Int(bytes[10]) + Int(bytes[11]) << 8 }
        for flag in [UInt8(8), 16] where flags & flag != 0 {
            while at < bytes.count, bytes[at] != 0 { at += 1 }
            at += 1
        }
        if flags & 2 != 0 { at += 2 }
        guard at < bytes.count else { throw Problem("damaged") }
        return at
    }
}
