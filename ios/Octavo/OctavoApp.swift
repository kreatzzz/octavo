import SwiftUI

@main
struct OctavoApp: App {
    @State private var app = AppModel()

    init() { Library.tidy() }
    @Environment(\.scenePhase) private var phase

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(app)
                .preferredColorScheme(app.settings.appearance == "dark" ? .dark : app.settings.appearance == "light" ? .light : nil)
                .onOpenURL { app.open($0, fromOutside: true) }
                // iOS can end the app at any time once it is out of sight, so keep places and unsaved changes now.
                .onChange(of: phase) { if phase == .background { app.hidden() } else if phase == .inactive { app.library.save() } }
                .task { await app.recover() }
                #if DEBUG
                .onAppear {
                    // The screenshot tests name a file to open: -open /path/to/file
                    if let path = UserDefaults.standard.string(forKey: "open") { app.open(URL(filePath: path), fromOutside: true) }
                }
                #endif
        }
    }
}
