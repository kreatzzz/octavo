import AVKit
import SwiftUI

final class MediaReader: Reader {
    @ObservationIgnored private let player: AVPlayer

    override init(_ doc: OpenDoc) {
        player = AVPlayer(url: doc.file)
        super.init(doc)
        Task {
            let asset = AVURLAsset(url: doc.file)
            guard (try? await asset.load(.isPlayable)) == true else {
                failure = Failure(kind: .unsupported, text: "This device can’t play this file.")
                return
            }
            if let items = try? await asset.load(.commonMetadata), let name = items.first(where: { $0.commonKey == .commonKeyTitle }) {
                title = try? await name.load(.stringValue)
            }
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: doc.kind == "video" ? .moviePlayback : .default)
            ready = true
            player.play()
        }
    }

    override func close() {
        player.pause()
        player.replaceCurrentItem(with: nil)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    override func content(_ insets: EdgeInsets) -> AnyView { AnyView(Player(player: player)) }

    private struct Player: UIViewControllerRepresentable {
        let player: AVPlayer
        func makeUIViewController(context: Context) -> AVPlayerViewController {
            let screen = AVPlayerViewController()
            screen.player = player
            screen.allowsPictureInPicturePlayback = true
            return screen
        }
        func updateUIViewController(_ screen: AVPlayerViewController, context: Context) {}
    }
}
