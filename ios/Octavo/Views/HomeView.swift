import SwiftUI

/// The contents page: everything opened lately, and where each was left.
struct HomeView: View {
    @Environment(AppModel.self) private var app
    @State private var picking = false
    @State private var choosing = false

    var body: some View {
        @Bindable var app = app
        let kept = app.library.entries.filter(\.kept)
        let recent = app.library.entries.filter { !$0.kept }
        NavigationStack(path: $app.path) {
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    if let message = app.message { Text(message).font(.subheadline).foregroundStyle(.red).padding(.vertical, 8) }
                    if app.library.entries.isEmpty {
                        VStack(alignment: .leading, spacing: 12) {
                            Text("Documents, sheets, slides, pictures, books, archives, film and music. Files you open are listed here, with the place you stopped.")
                            Text("Everything stays on this device. Octavo never goes online.").font(.subheadline).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 12)
                    }
                    if !kept.isEmpty {
                        section("Kept")
                        ForEach(kept) { line($0) }
                        if !recent.isEmpty { section("Recent") }
                    }
                    ForEach(recent) { line($0) }
                }
                .scenePadding(.horizontal)
                .padding(.bottom, 24)
                .frame(maxWidth: 720, alignment: .leading)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .navigationTitle("Octavo")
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
                ReaderView(reader: reader).id(reader.id)
            }
        }
        .onChange(of: app.path) { old, new in app.popped(from: old, to: new) }
        .fileImporter(isPresented: $picking, allowedContentTypes: [.item]) { if case .success(let url) = $0 { app.open(url) } }
        .sheet(isPresented: $choosing) { SettingsSheet() }
    }

    private func section(_ name: String) -> some View {
        Text(name).font(.subheadline).foregroundStyle(.secondary).padding(.top, 20).accessibilityAddTraits(.isHeader)
    }

    private func line(_ entry: Entry) -> some View {
        Button { app.reopen(entry) } label: {
            Leader(name: entry.name, place: entry.place, under: [
                Formats.shared.name(of: entry.kind), entry.size.formatted(.byteCount(style: .file)), entry.opened.timeIntervalSinceNow > -60 ? "just now" : entry.opened.formatted(.relative(presentation: .named)),
            ].joined(separator: ", "))
        }
        .buttonStyle(.plain)
        .contextMenu {
            Button(entry.kept ? "Don’t keep" : "Keep") { withAnimation { app.library.setKept(entry.id, !entry.kept) } }
            Button("Share") { app.share(entry) }
            Button("Remove from this list", role: .destructive) { withAnimation { app.library.remove(entry) } }
        }
    }
}
