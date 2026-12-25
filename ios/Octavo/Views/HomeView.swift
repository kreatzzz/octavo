import SwiftUI

/// The contents page: what you were reading, then everything opened lately and where each was left.
struct HomeView: View {
    @Environment(AppModel.self) private var app
    @Environment(\.horizontalSizeClass) private var width
    @State private var picking = false
    @State private var choosing = false
    @State private var query = ""
    @State private var group: String?
    @State private var spot = ScrollPosition(edge: .top)
    @Namespace private var covers
    @Environment(\.accessibilityReduceMotion) private var still

    private var library: Library { app.library }
    private var wide: Bool { width == .regular }

    var body: some View {
        @Bindable var app = app
        let all = app.held ?? library.entries
        let present = Set(all.map { Formats.shared.group(of: $0.kind) })
        // The last file of a group may have been removed while the group was chosen.
        let chosen = group.flatMap { present.contains($0) ? $0 : nil }
        let words = query.trimmingCharacters(in: .whitespaces)
        let shown = all.filter { (chosen == nil || Formats.shared.group(of: $0.kind) == chosen) && (words.isEmpty || $0.name.localizedStandardContains(words)) }
        let narrowed = chosen != nil || !words.isEmpty
        let latest = narrowed ? 0 : wide ? 2 : 1
        NavigationStack(path: $app.path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 0) {
                    if let message = app.message { Text(message).font(.subheadline).foregroundStyle(.red).padding(.vertical, 8) }
                    if all.isEmpty { welcome }
                    if present.count > 1 { groups(Formats.groups.filter(present.contains), chosen) }
                    if latest > 0 {
                        columns(spacing: 16) { ForEach(shown.prefix(latest)) { recent($0) } }.padding(.top, 16)
                    }
                    if narrowed, shown.isEmpty { Text("No files found.").foregroundStyle(.secondary).padding(.vertical, 24) }
                    ForEach(sections(Array(shown.dropFirst(latest))), id: \.name) { part in
                        Text(part.name).font(.subheadline).foregroundStyle(.secondary).padding(.top, 24).padding(.bottom, 4).accessibilityAddTraits(.isHeader)
                        columns(spacing: 0) { ForEach(part.entries) { line($0) } }
                    }
                }
                .scenePadding(.horizontal)
                .padding(.bottom, 24)
                .frame(maxWidth: 1080, alignment: .leading)
                .frame(maxWidth: .infinity)
            }
            .scrollPosition($spot)
            .onChange(of: app.held == nil) { if app.held == nil, !narrowed { spot.scrollTo(edge: .top) } }
            .overlay { if app.fetching { Waiting() } }
            .navigationTitle("Octavo")
            .searchable(text: $query, placement: .navigationBarDrawer(displayMode: .automatic), prompt: "Find a file")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) { Button("Settings", systemImage: "gearshape") { choosing = true } }
            }
            .safeAreaInset(edge: .bottom) {
                Button { picking = true } label: { Text("Open a file").font(.body.weight(.medium)).padding(.horizontal, 14).padding(.vertical, 6) }
                    .buttonStyle(.glassProminent)
                    .controlSize(.large)
                    .padding(.bottom, 8)
            }
            .navigationDestination(for: Reader.self) { reader in
                // A saved file takes the place of the one on screen. Without an id of its own, the old page would stay.
                ReaderView(reader: reader).id(reader.id).grown(from: reader.fromCover ? reader.doc.id : nil, in: covers)
            }
        }
        .onChange(of: app.path) { old, new in app.popped(from: old, to: new) }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { if case .success(let url) = $0 { app.open(url) } }
        .sheet(isPresented: $choosing) { SettingsSheet() }
        .sensoryFeedback(.selection, trigger: group)
        .sensoryFeedback(.success, trigger: app.saves)
    }

    /// Things in the list move into place, unless someone asked for less motion.
    private var motion: Animation? { still ? nil : .smooth }

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 20) {
            Text("Open almost any file: PDF, Word, Excel, PowerPoint, photos, books, zip files, music and video.").font(.title2)
            Text("Files you open are listed here, and Octavo remembers where you stopped. They stay on this device. Octavo never goes online.").foregroundStyle(.secondary)
        }
        .padding(.vertical, 12)
    }

    private func columns(spacing: CGFloat, @ViewBuilder _ content: () -> some View) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 32, alignment: .top), count: wide ? 2 : 1), alignment: .leading, spacing: spacing, content: content)
    }

    /// Narrows the list to one kind of file. Only kinds that are there are offered.
    private func groups(_ names: [String], _ chosen: String?) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 8) {
                ForEach([nil] + names.map(Optional.some), id: \.self) { name in
                    Button { withAnimation(motion) { group = name } } label: {
                        Text(name ?? "All").font(.subheadline).padding(.horizontal, 14).padding(.vertical, 9)
                            .foregroundStyle(name == chosen ? AnyShapeStyle(.white) : AnyShapeStyle(.primary))
                            .background(name == chosen ? AnyShapeStyle(.tint) : AnyShapeStyle(.fill.tertiary), in: .capsule)
                            .contentShape(.capsule)
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(name == chosen ? .isSelected : [])
                }
            }
        }
        .scrollIndicators(.hidden)
        .scrollClipDisabled()
        .padding(.top, 8)
    }

    /// Kept files first, the others by when they were last open.
    private func sections(_ entries: [Entry]) -> [(name: String, entries: [Entry])] {
        let calendar = Calendar.current
        let today = calendar.startOfDay(for: Date())
        let named = Dictionary(grouping: entries) { entry -> String in
            if entry.kept { return "Pinned" }
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: entry.opened), to: today).day ?? 0
            return days <= 0 ? "Today" : days == 1 ? "Yesterday" : days < 7 ? "This week" : days < 31 ? "This month" : "Earlier"
        }
        return ["Pinned", "Today", "Yesterday", "This week", "This month", "Earlier"].compactMap { name in named[name].map { (name, $0) } }
    }

    private func about(_ entry: Entry) -> String {
        [
            Formats.shared.name(of: entry.kind), entry.size.formatted(.byteCount(style: .file)),
            entry.opened.timeIntervalSinceNow > -60 ? "just now" : entry.opened.formatted(.relative(presentation: .named)),
        ].joined(separator: ", ")
    }

    /// The file read last, large, so going on is one tap away.
    private func recent(_ entry: Entry) -> some View {
        Button { app.reopen(entry) } label: {
            HStack(spacing: 18) {
                Cover(entry: entry, library: library, width: 112).matchedTransitionSource(id: entry.id, in: covers) { $0.clipShape(.rect(cornerRadius: 8)) }
                VStack(alignment: .leading, spacing: 5) {
                    Text(entry.name).font(.title3).lineLimit(4)
                    Text(about(entry)).font(.footnote).foregroundStyle(.secondary)
                    if !entry.place.isEmpty { Text(entry.place).monospacedDigit().foregroundStyle(.tint).padding(.top, 8) }
                    if entry.fraction > 0.01, !entry.place.isEmpty { ProgressView(value: min(entry.fraction, 1)) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(16)
            .background(.fill.quaternary, in: .rect(cornerRadius: 28))
            .contentShape(.rect(cornerRadius: 28))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel([entry.name, entry.place, about(entry)].filter { !$0.isEmpty }.joined(separator: ", "))
            .accessibilityAddTraits(.isButton)
        }
        .buttonStyle(.plain)
        .contextMenu { menu(entry) }
    }

    private func line(_ entry: Entry) -> some View {
        Button { app.reopen(entry) } label: {
            HStack(spacing: 14) {
                Cover(entry: entry, library: library, width: 42).matchedTransitionSource(id: entry.id, in: covers) { $0.clipShape(.rect(cornerRadius: 4)) }
                Leader(name: entry.name, place: entry.place, under: about(entry))
            }
            .contentShape(.rect)
        }
        .buttonStyle(.plain)
        .contextMenu { menu(entry) }
    }

    @ViewBuilder
    private func menu(_ entry: Entry) -> some View {
        Button(entry.kept ? "Unpin" : "Pin to top") { withAnimation(motion) { library.setKept(entry.id, !entry.kept) } }
        Button("Share") { app.share(entry) }
        Button("Remove from list", role: .destructive) { withAnimation(motion) { library.remove(entry) } }
    }
}

private extension View {
    /// Zooms out of a cover and back into it. The system also lets people drag it there. Anything else is pushed as usual.
    @ViewBuilder
    func grown(from cover: String?, in space: Namespace.ID) -> some View {
        if let cover { navigationTransition(.zoom(sourceID: cover, in: space)) } else { self }
    }
}

/// The first page in small. Files without a picture get a plain sheet with their ending on it.
private struct Cover: View {
    let entry: Entry
    let library: Library
    let width: CGFloat
    @State private var picture: UIImage?

    private var shape: RoundedRectangle { RoundedRectangle(cornerRadius: width > 60 ? 8 : 4) }

    var body: some View {
        let picture = picture ?? library.face(of: entry.id)
        Color(.secondarySystemBackground)
            .overlay(alignment: .top) { if let picture { Image(uiImage: picture).resizable().scaledToFill() } }
            .overlay(alignment: .bottomLeading) {
                if picture == nil {
                    let ending = (entry.name as NSString).pathExtension.lowercased().prefix(4)
                    Text(ending.isEmpty ? "file" : String(ending)).font(.system(size: width > 60 ? 28 : 12)).foregroundStyle(.secondary).lineLimit(1).padding(width > 60 ? 10 : 5)
                }
            }
            .frame(width: width, height: width * 4 / 3)
            .clipShape(shape)
            .overlay { shape.strokeBorder(.separator, lineWidth: 0.5) }
            .accessibilityHidden(true)
            .task(id: "\(entry.id) \(library.coverCount)") {
                self.picture = await library.readFace(of: entry.id)
            }
    }
}
