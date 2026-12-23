import SwiftUI

@main
struct OctavoApp: App {
    @State private var app = AppModel()

    var body: some Scene {
        WindowGroup {
            HomeView()
                .environment(app)
                .preferredColorScheme(app.settings.appearance == "dark" ? .dark : app.settings.appearance == "light" ? .light : nil)
                .onOpenURL { app.open($0) }
                #if DEBUG
                .onAppear {
                    // The screenshot tests name a file to open: -open /path/to/file
                    if let path = UserDefaults.standard.string(forKey: "open") { app.open(URL(filePath: path)) }
                }
                #endif
        }
    }
}
