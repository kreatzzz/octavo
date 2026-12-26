import PDFKit
import SwiftUI

/// The document, edge to edge, with glass controls floating over it.
struct ReaderView: View {
    let reader: Reader
    @Environment(AppModel.self) private var app
    @Environment(\.openURL) private var openURL
    @State private var contents = false
    @State private var details = false
    @State private var pages = false
    @State private var jumping = false
    @State private var jump = ""
    @State private var searching = false
    @State private var saving = false
    @State private var insets = EdgeInsets()
    @State private var size = CGSize.zero

    /// Search and text editing put their own controls at the bottom. The bar then has to be empty as well as
    /// hidden, because on iPad a hidden one still catches taps.
    private var hasBar: Bool { !searching && reader.failure == nil && (!reader.editing || reader is PdfReader) }
    private var shown: Bool { reader.controls || reader.editing || reader.failure != nil }

    // The view is put together in steps, because the compiler gives up on one long chain.
    var body: some View {
        asking
        .onChange(of: reader.place) { if let place = reader.place { app.library.setPlace(reader.doc.id, label: place.label, fraction: place.fraction) } }
        // Once, when a file is first read. A locked file keeps its face to itself.
        .task(id: reader.ready) {
            guard reader.ready, !reader.asksPassword, !FileManager.default.fileExists(atPath: app.library.cover(of: reader.doc.id).path) else { return }
            try? await Task.sleep(for: .milliseconds(900))
            if !Task.isCancelled, let picture = await reader.cover(480) { app.library.setCover(reader.doc.id, picture) }
        }
        .task {
            guard app.unsaved == reader else { return }
            try? await Task.sleep(for: .milliseconds(700))
            if Task.isCancelled { return }
            app.unsaved = nil
            saving = true
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier(reader.failure != nil ? "reader-failed" : reader.ready ? "reader-ready" : "reader-opening")
        .accessibilityAction(named: shown ? "Hide controls" : "Show controls") { reader.controls.toggle() }
    }

    private var page: some View {
        GeometryReader { space in
            Group {
                if let failure = reader.failure { CannotOpen(reader: reader, failure: failure) }
                else {
                    reader.content(insets)
                        // A page that is still being laid out stays out of sight. Never quite invisible, or it might stop.
                        .opacity(reader.shown ? 1 : 0.01)
                        .background { if size.width < 700, !reader.shown { FirstPage(reader: reader, top: insets.top) } }
                        .background(Color(reader.backdrop))
                        .animation(.smooth, value: reader.shown)
                        .ignoresSafeArea()
                }
            }
            .onChange(of: "\(space.safeAreaInsets) \(space.size)", initial: true) { settle(space) }
        }
    }

    private var framed: some View {
        page
        .overlay { if !reader.shown && reader.failure == nil { Waiting(slow: reader.slow) } }
        .overlay(alignment: .bottom) {
            if searching { SearchBar(reader: reader) { searching = false; reader.find("") } }
            else if let pdf = reader as? PdfReader { PdfOptions(reader: pdf) }
        }
        .animation(.smooth, value: searching)
        .navigationTitle(reader.title ?? reader.doc.name)
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(reader.dirty || reader.editing)
        .toolbar { bar }
        .toolbar(shown ? .visible : .hidden, for: .navigationBar)
        .toolbar(shown && hasBar ? .visible : .hidden, for: .bottomBar)
        .statusBarHidden(!shown)
        .animation(.smooth, value: shown)
    }

    private var panels: some View {
        framed
        .inspector(isPresented: $contents) {
            OutlineList(reader: reader) { reader.go(to: $0); if size.width < 700 { contents = false } }
                .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $details) { DetailsSheet(reader: reader) }
        .sheet(isPresented: $pages) { if let pdf = reader as? PdfReader { PagesSheet(reader: pdf) } }
    }

    private var asking: some View {
        panels
        .alert("Go to page", isPresented: $jumping) {
            TextField("1 to \(reader.place?.count ?? 1)", text: $jump).keyboardType(.numberPad)
            Button("Go") { if let page = Int(jump), page > 0, page <= reader.place?.count ?? 0 { reader.go(toIndex: page - 1) }; jump = "" }
            Button("Cancel", role: .cancel) { jump = "" }
        }
        .alert("Open this link?", isPresented: Binding { reader.link != nil } set: { if !$0 { reader.link = nil } }, presenting: reader.link) { link in
            Button("Open") {
                openURL(link) { opened in if !opened { reader.message = "No app on this device can open that link." } }
            }
            Button("Cancel", role: .cancel) {}
        } message: { Text($0.absoluteString) }
        .alert(reader.message ?? "", isPresented: Binding { reader.message != nil } set: { if !$0 { reader.message = nil } }) { Button("OK") {} }
        .confirmationDialog("Save your changes?", isPresented: $saving, titleVisibility: .visible) {
            Button("Save a copy") { app.saveCopy(reader) }
            if reader.canReplace { Button("Replace the original") { app.replaceOriginal(reader) } }
            Button("Discard changes", role: .destructive) { app.leave(reader) }
            Button("Keep editing", role: .cancel) {}
        }
    }

    /// The document keeps its margins when the controls hide, so the text under the eye doesn't jump.
    private func settle(_ space: GeometryProxy) {
        let now = space.safeAreaInsets
        let whole = CGSize(width: space.size.width + now.leading + now.trailing, height: space.size.height + now.top + now.bottom)
        if abs(whole.width - size.width) > 1 || abs(whole.height - size.height) > 1 {
            size = whole
            insets = now
        } else {
            insets = EdgeInsets(top: max(insets.top, now.top), leading: max(insets.leading, now.leading), bottom: max(insets.bottom, min(now.bottom, 140)), trailing: max(insets.trailing, now.trailing))
        }
    }

    @ToolbarContentBuilder
    private var bar: some ToolbarContent {
        if reader.dirty || reader.editing {
            ToolbarItem(placement: .confirmationAction) {
                Button("Done", systemImage: "checkmark") { if reader.dirty { saving = true } else { reader.setEditing(false) } }
            }
        }
        ToolbarItem(placement: .principal) {
            Button { details = true } label: { Text(reader.title ?? reader.doc.name).font(.headline.weight(.medium)).lineLimit(1) }
                .buttonStyle(.plain)
                .accessibilityHint("Shows details")
        }
        if hasBar { if let pdf = reader as? PdfReader, reader.editing { PdfTools(reader: pdf) } else { dock } }
    }

    @ToolbarContentBuilder
    private var dock: some ToolbarContent {
        ToolbarItemGroup(placement: .bottomBar) {
            if !reader.outline.isEmpty { Button("Contents", systemImage: "list.bullet") { contents.toggle() } }
            if reader.can.search { Button("Search", systemImage: "magnifyingglass") { searching = true } }
            if reader.can.edit { Button("Edit", systemImage: "pencil") { reader.setEditing(true) } }
            Button("Share", systemImage: "square.and.arrow.up") { app.share(reader) }
            Menu("More", systemImage: "ellipsis") { more }
        }
        ToolbarSpacer(.flexible, placement: .bottomBar)
        if let place = reader.place, !place.label.isEmpty, reader.ready {
            ToolbarItem(placement: .bottomBar) {
                Button { if place.count == reader.outline.count, place.count > 0 { contents = true } else if place.count > 1 { jumping = true } } label: {
                    Text(place.label).font(.subheadline).monospacedDigit().lineLimit(1)
                }
                .tint(.primary)
                .accessibilityHint(place.count > 1 ? "Goes to another page" : "")
            }
        }
    }

    @ViewBuilder
    private var more: some View {
        @Bindable var settings = app.settings
        if reader.can.pages { Button("Pages") { pages = true } }
        if reader.can.reflow { Toggle("Fit text to screen", isOn: $settings.reflow) }
        if reader.can.textSize {
            ControlGroup("Text size") {
                Button("Smaller text", systemImage: "textformat.size.smaller") { settings.textSize = max(0.6, settings.textSize - 0.1) }
                Button("Larger text", systemImage: "textformat.size.larger") { settings.textSize = min(2.5, settings.textSize + 0.1) }
            }
        }
        if reader.can.print { Button("Print") { app.print(reader) } }
        Button("Save a copy") { app.saveCopy(reader) }
        Button("Details") { details = true }
    }
}

/// The first page from last time, where the real one will be, so a slow file has something to look at from the start.
private struct FirstPage: View {
    let reader: Reader
    let top: CGFloat
    @Environment(AppModel.self) private var app
    @State private var read: UIImage?

    var body: some View {
        // Further in, another page is about to appear.
        if reader.doc.fraction < 0.001, reader.margin != nil || reader is PhotoReader {
            Color.clear
                .overlay(alignment: reader is PhotoReader ? .center : .top) {
                    if let face = read ?? app.library.face(of: reader.doc.id) {
                        Image(uiImage: face).resizable().scaledToFit()
                            .padding(.horizontal, reader.margin ?? 0)
                            .padding(.top, reader is PhotoReader ? 0 : top + (reader is PdfReader ? 5 : 8))
                    }
                }
                .allowsHitTesting(false)
                .accessibilityHidden(true)
                // Lies beneath the document and goes once that has covered it.
                .transition(.asymmetric(insertion: .identity, removal: .opacity.animation(.linear(duration: 0.1).delay(0.6))))
                .task { read = await app.library.readFace(of: reader.doc.id) }
        }
    }
}

/// Nothing at first, so quick files open without a flash. Then the system's indicator, which stays where it is.
/// It sits on glass, because a page from last time may lie beneath it.
struct Waiting: View {
    var slow = false
    @State private var time = 0
    var body: some View {
        ZStack {
            if time > 0 {
                VStack(spacing: 12) {
                    ProgressView().controlSize(.large).accessibilityLabel("Opening")
                    if time > 1 { Text(slow ? "This is taking too long. You can wait, or close the file and open it again." : "Still opening. This is a big one.").font(.subheadline).multilineTextAlignment(.center).frame(maxWidth: slow ? 280 : nil).transition(.opacity) }
                }
                .padding(20)
                .glassEffect(.regular, in: .rect(cornerRadius: 28))
                .transition(.opacity)
            }
        }
        .animation(.smooth, value: time)
        .transition(.opacity)
        .task {
            try? await Task.sleep(for: .milliseconds(300))
            time = 1
            try? await Task.sleep(for: .seconds(4.7))
            time = 2
        }
    }
}

/// An icon that reacts to a tap anywhere in its area. A plain button only reacts on the lines of the icon itself.
struct IconArea: ButtonStyle {
    let width: CGFloat
    let height: CGFloat

    init(_ width: CGFloat, _ height: CGFloat) { (self.width, self.height) = (width, height) }

    func makeBody(configuration: Configuration) -> some View {
        configuration.label.labelStyle(.iconOnly).frame(width: width, height: height).contentShape(.rect).opacity(configuration.isPressed ? 0.5 : 1)
    }
}

private struct SearchBar: View {
    let reader: Reader
    let close: () -> Void
    @State private var query = ""
    @FocusState private var focused: Bool
    @Namespace private var glass

    var body: some View {
        GlassEffectContainer(spacing: 8) {
            HStack(spacing: 8) {
                HStack {
                    TextField("Search", text: $query).focused($focused).submitLabel(.search).autocorrectionDisabled().textInputAutocapitalization(.never)
                        .onSubmit { reader.findStep(1) }
                    if !query.isEmpty, let found = reader.found {
                        Text(found.count == 0 ? "None" : "\(found.current) of \(found.count)").font(.subheadline).foregroundStyle(.secondary).monospacedDigit().fixedSize()
                    }
                }
                .padding(.horizontal, 18).frame(minHeight: 48).glassEffect(.regular.interactive(), in: .capsule).glassEffectID("field", in: glass)
                if let found = reader.found, found.count > 1 {
                    HStack(spacing: 0) {
                        Button("Previous", systemImage: "chevron.up") { reader.findStep(-1) }.buttonStyle(IconArea(44, 48))
                        Button("Next", systemImage: "chevron.down") { reader.findStep(1) }.buttonStyle(IconArea(44, 48))
                    }
                    .glassEffect(.regular.interactive(), in: .capsule).glassEffectID("steps", in: glass)
                }
                Button("Close search", systemImage: "xmark", action: close).buttonStyle(IconArea(48, 48)).glassEffect(.regular.interactive(), in: .circle).glassEffectID("close", in: glass)
            }
            // The arrows bud off from the field when there is more than one match.
            .animation(.smooth, value: (reader.found?.count ?? 0) > 1)
        }
        .padding(.horizontal, 16).padding(.bottom, 10).frame(maxWidth: 600)
        .onAppear { focused = true }
        .task(id: query) {
            try? await Task.sleep(for: .milliseconds(250))
            if !Task.isCancelled { reader.find(query) }
        }
    }
}

/// Never a dead end: say what happened, then offer every other way to look at the file.
private struct CannotOpen: View {
    let reader: Reader
    let failure: Failure
    @Environment(AppModel.self) private var app
    @State private var password = ""

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 16) {
                Text(failure.text).font(.title2)
                Text("\(reader.doc.name), \(Formats.shared.name(of: reader.doc.kind)), \(reader.doc.size.formatted(.byteCount(style: .file)))").font(.subheadline).foregroundStyle(.secondary)
                if reader.asksPassword {
                    SecureField("Password", text: $password).textFieldStyle(.roundedBorder).onSubmit { reader.unlock(password) }
                    Button("Open") { reader.unlock(password) }.buttonStyle(.glassProminent).disabled(password.isEmpty)
                } else {
                    Button("View as text") { app.view(reader.doc, as: "text") }
                    Button("View raw data") { app.view(reader.doc, as: "bytes") }
                    Button("Share") { app.share(reader) }
                }
            }
            .padding(24)
            .frame(maxWidth: 560, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
    }
}
