import PDFKit
import SwiftUI

struct SettingsSheet: View {
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss
    @State private var clearing = false

    var body: some View {
        @Bindable var settings = app.settings
        NavigationStack {
            Form {
                Picker("Appearance", selection: $settings.appearance) {
                    Text("Same as device").tag("system")
                    Text("Light").tag("light")
                    Text("Dark").tag("dark")
                }
                NavigationLink("Open files with Octavo") { DefaultsHelp() }
                if app.library.entries.contains(where: { !$0.kept }) {
                    Button("Clear list") { clearing = true }
                        .confirmationDialog("Clear the list?", isPresented: $clearing, titleVisibility: .visible) {
                            Button("Clear list", role: .destructive) { app.library.clear() }
                        } message: { Text("Octavo forgets these files and deletes its copies. The originals stay where they are. Files that exist only in Octavo are gone. Pinned files stay.") }
                }
                Section {
                    Link("Privacy", destination: URL(string: "https://github.com/kreatzzz/octavo/blob/main/docs/privacy.md")!)
                    Link("Source code", destination: URL(string: "https://github.com/kreatzzz/octavo")!)
                    NavigationLink("Open source licences") {
                        ScrollView { Text(licences).font(.footnote).textSelection(.enabled).padding() }.navigationTitle("Open source licences")
                    }
                } footer: { Text("Octavo \(Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? ""). Free and open source, AGPL 3.0 or later.") }
            }
            .navigationTitle("Settings")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", systemImage: "checkmark") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private var licences: String {
        Bundle.main.url(forResource: "licences", withExtension: "txt", subdirectory: "renderers").flatMap { try? String(contentsOf: $0, encoding: .utf8) } ?? ""
    }
}

/// iOS lets nobody but the person choose this, in the Files app, and tells no app what was chosen. So there are only the steps.
private struct DefaultsHelp: View {
    var body: some View {
        List {
            Section {
                ForEach(Array([
                    "In the Files app, touch and hold a file of the kind you want, such as a PDF.",
                    "Tap Get Info.",
                    "Tap the menu next to Always Open With, then choose Octavo.",
                    "Tap Always Open. (Only Open This File counts for that one file.)",
                ].enumerated()), id: \.offset) { i, step in
                    HStack(alignment: .firstTextBaseline, spacing: 14) {
                        Text("\(i + 1)").foregroundStyle(.secondary).monospacedDigit()
                        Text(step)
                    }
                    .accessibilityElement(children: .combine)
                }
            } footer: { Text("Only you can choose this: iOS doesn’t let an app do it. Repeat it for each type of file; .docx and .doc count as two. It works for files you open in the Files app. To undo it, choose another app in the same place.") }
        }
        .navigationTitle("Open files with Octavo")
        .navigationBarTitleDisplayMode(.inline)
    }
}

struct OutlineList: View {
    let reader: Reader
    let pick: (OutlineItem) -> Void

    var body: some View {
        let now = reader.heading
        ScrollViewReader { scroll in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    ForEach(Array(reader.outline.enumerated()), id: \.offset) { i, item in
                        Button { pick(item) } label: {
                            Text(item.title)
                                .foregroundStyle(item == now ? AnyShapeStyle(.tint) : item.level > 0 ? AnyShapeStyle(.secondary) : AnyShapeStyle(.primary))
                                .padding(.leading, CGFloat(min(item.level, 6)) * 18).padding(.vertical, 11)
                                .frame(maxWidth: .infinity, alignment: .leading).contentShape(.rect)
                        }
                        .buttonStyle(.plain)
                        .id(i)
                    }
                }
                .padding(24)
            }
            .onAppear { if let now, let i = reader.outline.firstIndex(of: now) { scroll.scrollTo(i, anchor: .center) } }
        }
    }
}

struct DetailsSheet: View {
    let reader: Reader
    @Environment(AppModel.self) private var app
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            List {
                Section {
                    LabeledContent("Name", value: reader.doc.name)
                    if let title = reader.title { LabeledContent("Title", value: title) }
                    LabeledContent("Type", value: Formats.shared.name(of: reader.doc.kind))
                    LabeledContent("Size", value: reader.doc.size.formatted(.byteCount(style: .file)))
                    if let place = reader.place, !place.label.isEmpty { LabeledContent("You are at", value: place.label) }
                } footer: { Text(reader.notes.joined(separator: "\n\n")) }
                Section {
                    action("Save a copy") { app.saveCopy(reader) }
                    action("Share") { app.share(reader) }
                    if reader.doc.kind != "text" { action("View as text") { app.view(reader.doc, as: "text") } }
                    action("View raw data") { app.view(reader.doc, as: "bytes") }
                }
            }
            .navigationTitle("Details")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done", systemImage: "checkmark") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }

    private func action(_ name: String, _ run: @escaping () -> Void) -> some View {
        Button(name) {
            dismiss()
            // The sheet has to be out of the way before another screen can come up.
            Task { try? await Task.sleep(for: .milliseconds(450)); run() }
        }
    }
}

/// Every page small. Tap to go there, or pick some to turn, move or delete.
struct PagesSheet: View {
    let reader: PdfReader
    @Environment(\.dismiss) private var dismiss
    @State private var picking = false
    @State private var picked: Set<Int> = []

    var body: some View {
        let count = reader.place?.count ?? 0
        NavigationStack {
            ScrollView {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 100), spacing: 16)], spacing: 16) {
                    ForEach(0..<count, id: \.self) { index in
                        Button {
                            if picking { if picked.contains(index) { picked.remove(index) } else { picked.insert(index) } } else { reader.go(toIndex: index); dismiss() }
                        } label: { Small(reader: reader, index: index, picked: picked.contains(index)) }
                            .buttonStyle(.plain)
                            .accessibilityLabel("Page \(index + 1)")
                            .accessibilityAddTraits(picked.contains(index) ? .isSelected : [])
                    }
                }
                .padding(20)
            }
            .navigationTitle(picking && !picked.isEmpty ? "\(picked.count) selected" : "Pages")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if reader.can.edit { ToolbarItem(placement: .topBarLeading) { Button(picking ? "Cancel" : "Select") { picking.toggle(); picked = [] } } }
                ToolbarItem(placement: .confirmationAction) { Button("Done", systemImage: "checkmark") { dismiss() } }
                if picking {
                    ToolbarItemGroup(placement: .bottomBar) {
                        let one = picked.count == 1 ? picked.first : nil
                        Button("Move earlier", systemImage: "arrow.up") { if let one { reader.move(one, to: one - 1); picked = [one - 1] } }.disabled(one == nil || one == 0)
                        Button("Move later", systemImage: "arrow.down") { if let one { reader.move(one, to: one + 1); picked = [one + 1] } }.disabled(one == nil || one == count - 1)
                        Button("Rotate right", systemImage: "rotate.right") { reader.rotate(picked) }.disabled(picked.isEmpty)
                        Button("Delete", systemImage: "trash", role: .destructive) { reader.delete(picked); picked = [] }.disabled(picked.isEmpty || picked.count >= count)
                    }
                }
            }
        }
    }

    private struct Small: View {
        let reader: PdfReader
        let index: Int
        let picked: Bool
        @State private var image: UIImage?

        var body: some View {
            VStack(spacing: 6) {
                Group {
                    if let image { Image(uiImage: image).resizable().scaledToFit() } else { Color.white.aspectRatio(0.72, contentMode: .fit) }
                }
                .border(picked ? AnyShapeStyle(.tint) : AnyShapeStyle(.separator), width: picked ? 3 : 1)
                Text("\(index + 1)").font(.footnote).monospacedDigit().foregroundStyle(index == reader.place?.index ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary))
            }
            .task(id: "\(index) \(reader.version)") { image = reader.view.document?.page(at: index)?.thumbnail(of: CGSize(width: 260, height: 360), for: .cropBox) }
        }
    }
}

/// Marks, notes and signatures, as glass over the page.
struct PdfTools: ToolbarContent {
    @Bindable var reader: PdfReader

    var body: some ToolbarContent {
        ToolbarItemGroup(placement: .bottomBar) {
            if reader.chosen != nil {
                button("Delete", "trash", false) { reader.deleteChosen() }
                button("Deselect", "xmark", false) { reader.chosen = nil }
            } else {
                button("Highlight", "highlighter", reader.tool == .highlight) { toggle(.highlight) }
                button("Draw", "pencil.tip", reader.tool == .draw) { toggle(.draw) }
                button("Add a note", "note.text", reader.tool == .note) { toggle(.note) }
                button("Sign", "signature", reader.tool == .sign) { toggle(.sign); if reader.tool == .sign, !PdfReader.hasSignature { reader.signing = true } }
            }
        }
        ToolbarSpacer(.flexible, placement: .bottomBar)
        ToolbarItem(placement: .bottomBar) { button("Undo", "arrow.uturn.backward", false) { reader.undo() }.disabled(!reader.canUndo) }
    }

    private func toggle(_ tool: PdfTool) { reader.tool = reader.tool == tool ? nil : tool }

    private func button(_ name: String, _ icon: String, _ on: Bool, _ run: @escaping () -> Void) -> some View {
        Button(name, systemImage: icon, action: run).tint(on ? Color.accentColor : .primary).accessibilityAddTraits(on ? .isSelected : [])
    }
}

/// What goes with the picked tool: its colours, or what to do next. Also shows a note that was tapped while reading.
struct PdfOptions: View {
    @Bindable var reader: PdfReader
    @Namespace private var glass
    private let inks: [(String, UIColor)] = [("Black", UIColor(white: 0.11, alpha: 1)), ("Blue", UIColor(red: 0.04, green: 0.36, blue: 0.83, alpha: 1)), ("Red", UIColor(red: 0.84, green: 0, blue: 0.08, alpha: 1)), ("Green", UIColor(red: 0.12, green: 0.56, blue: 0.24, alpha: 1))]
    private let markers: [(String, UIColor)] = [("Yellow", UIColor(red: 1, green: 0.88, blue: 0.3, alpha: 1)), ("Green", UIColor(red: 0.66, green: 0.94, blue: 0.63, alpha: 1)), ("Blue", UIColor(red: 0.65, green: 0.85, blue: 1, alpha: 1)), ("Pink", UIColor(red: 1, green: 0.72, blue: 0.86, alpha: 1))]

    var body: some View {
        // One piece of glass that changes its shape from tool to tool.
        GlassEffectContainer {
            switch reader.tool {
            case .highlight: swatches(markers, $reader.marker)
            case .draw: swatches(inks, $reader.ink)
            case .note: hint("Tap the page to add a note")
            case .sign: HStack { Text("Tap the page to sign"); Button("Draw again") { reader.signing = true }.tint(.accentColor) }.font(.subheadline).padding(.horizontal, 18).frame(minHeight: 44).glassEffect(in: .capsule).glassEffectID("options", in: glass)
            case nil: Color.clear.frame(height: 0)
            }
        }
        .animation(.smooth, value: reader.tool)
        .padding(.bottom, 12)
        .sheet(item: $reader.note) { NoteSheet(reader: reader, draft: $0) }
        .sheet(isPresented: $reader.signing) { SignatureSheet { reader.tool = .sign } }
    }

    private func hint(_ text: String) -> some View { Text(text).font(.subheadline).padding(.horizontal, 18).frame(minHeight: 44).glassEffect(in: .capsule).glassEffectID("options", in: glass) }

    private func swatches(_ all: [(String, UIColor)], _ now: Binding<UIColor>) -> some View {
        HStack(spacing: 0) {
            ForEach(all, id: \.0) { name, color in
                Button { now.wrappedValue = color } label: {
                    Circle().fill(Color(color)).frame(width: 24, height: 24).padding(5)
                        .overlay { if now.wrappedValue == color { Circle().strokeBorder(.primary, lineWidth: 2) } }
                        .frame(width: 46, height: 46).contentShape(.rect)
                }
                .buttonStyle(.plain)
                .accessibilityLabel(name)
                .accessibilityAddTraits(now.wrappedValue == color ? .isSelected : [])
            }
        }
        .padding(.horizontal, 4)
        .glassEffect(in: .capsule).glassEffectID("options", in: glass)
    }
}

struct NoteSheet: View {
    let reader: PdfReader
    let draft: PdfReader.NoteDraft
    @State private var text = ""
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            TextEditor(text: $text).padding(.horizontal).disabled(!reader.can.edit)
                .navigationTitle("Note").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel", systemImage: "xmark") { dismiss() } }
                    if reader.can.edit { ToolbarItem(placement: .confirmationAction) { Button("Done", systemImage: "checkmark") { reader.keep(draft, text: text); dismiss() } } }
                }
        }
        .presentationDetents([.medium])
        .onAppear { text = draft.text }
    }
}

struct SignatureSheet: View {
    let done: () -> Void
    @State private var lines: [[CGPoint]] = []
    @State private var line: [CGPoint] = []
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            GeometryReader { space in
                Canvas { context, size in
                    for each in lines + [line] where each.count > 1 {
                        var path = Path()
                        path.addLines(each.map { CGPoint(x: $0.x * size.width, y: $0.y * size.width) })
                        context.stroke(path, with: .color(.black), style: StrokeStyle(lineWidth: 3, lineCap: .round, lineJoin: .round))
                    }
                }
                .background(.white, in: .rect(cornerRadius: 20))
                .gesture(DragGesture(minimumDistance: 0)
                    .onChanged { line.append(CGPoint(x: $0.location.x / space.size.width, y: $0.location.y / space.size.width)) }
                    .onEnded { _ in if line.count > 1 { lines.append(line) }; line = [] })
                .accessibilityLabel("Signature area")
            }
            .aspectRatio(2, contentMode: .fit)
            .padding()
            .navigationTitle("Draw your signature").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel", systemImage: "xmark") { dismiss() } }
                ToolbarItem(placement: .topBarTrailing) { Button("Clear") { lines = [] }.disabled(lines.isEmpty) }
                ToolbarItem(placement: .confirmationAction) { Button("Use signature", systemImage: "checkmark") { PdfReader.keepSignature(lines); done(); dismiss() }.disabled(lines.isEmpty) }
            }
        }
        .presentationDetents([.medium])
        .interactiveDismissDisabled()
    }
}
