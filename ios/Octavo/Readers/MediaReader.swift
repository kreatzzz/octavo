import AVKit
import SwiftUI

@Observable
final class MediaReader: Reader {
    fileprivate let player: AVPlayer
    fileprivate var length = 0.0
    fileprivate var now = 0.0
    fileprivate var playing = false
    fileprivate var artist: String?
    @ObservationIgnored private var clock: Any?
    @ObservationIgnored private var state: NSKeyValueObservation?

    override init(_ doc: OpenDoc) {
        player = AVPlayer(url: doc.file)
        super.init(doc)
        Task {
            let asset = AVURLAsset(url: doc.file)
            guard (try? await asset.load(.isPlayable)) == true else {
                failure = Failure(kind: .unsupported, text: "This device can’t play this file.")
                return
            }
            if let items = try? await asset.load(.commonMetadata) {
                if let name = items.first(where: { $0.commonKey == .commonKeyTitle }) { title = try? await name.load(.stringValue) }
                if let name = items.first(where: { $0.commonKey == .commonKeyArtist }) { artist = try? await name.load(.stringValue) }
            }
            length = (try? await asset.load(.duration))?.seconds ?? 0
            try? AVAudioSession.sharedInstance().setCategory(.playback, mode: doc.kind == "video" ? .moviePlayback : .default)
            clock = player.addPeriodicTimeObserver(forInterval: CMTime(value: 1, timescale: 4), queue: .main) { [weak self] time in
                MainActor.assumeIsolated {
                    self?.now = time.seconds
                }
            }
            // The clock's last tick can come before the player has stopped.
            state = player.observe(\.timeControlStatus) { [weak self] _, _ in
                Task { @MainActor in
                    guard let self else { return }
                    self.playing = self.player.timeControlStatus != .paused
                }
            }
            ready = true
            player.play()
            playing = true
        }
    }

    fileprivate func toggle() {
        if playing { player.pause() } else {
            if length > 0, now >= length - 0.3 { seek(0) }
            player.play()
        }
        playing.toggle()
    }

    fileprivate func seek(_ seconds: Double) {
        now = min(max(0, seconds), length)
        player.seek(to: CMTime(seconds: now, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero)
    }

    /// A frame from a tenth of the way in. The first one is often black.
    override func cover(_ width: CGFloat) async -> UIImage? {
        guard doc.kind == "video" else { return nil }
        let film = AVAssetImageGenerator(asset: AVURLAsset(url: doc.file))
        film.appliesPreferredTrackTransform = true
        film.maximumSize = CGSize(width: width * 2, height: width * 2)
        guard let frame = try? await film.image(at: CMTime(seconds: length / 10, preferredTimescale: 600)).image else { return nil }
        return UIImage(cgImage: frame)
    }

    override func rest() {
        player.pause()
        playing = false
    }

    override func close() {
        if let clock { player.removeTimeObserver(clock) }
        clock = nil
        state = nil
        player.pause()
        player.replaceCurrentItem(with: nil)
        try? AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    }

    override func content(_ insets: EdgeInsets) -> AnyView { doc.kind == "video" ? AnyView(Film(player: player)) : AnyView(Sound(reader: self).padding(insets)) }

    private struct Film: UIViewControllerRepresentable {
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

/// Sound has nothing to look at, so the name and the time are the page.
private struct Sound: View {
    let reader: MediaReader
    @State private var held: Double?

    var body: some View {
        let shown = held ?? reader.now
        VStack(alignment: .leading, spacing: 32) {
            VStack(alignment: .leading, spacing: 6) {
                Text(reader.title ?? reader.doc.name).font(.largeTitle)
                if let artist = reader.artist { Text(artist).font(.title3).foregroundStyle(.secondary) }
            }
            VStack(spacing: 4) {
                Slider(value: Binding(get: { shown }, set: { held = $0 }), in: 0...max(reader.length, 0.1)) { moving in
                    if !moving, let to = held { reader.seek(to); held = nil }
                }
                .accessibilityLabel("Position")
                .accessibilityValue("\(time(shown)) of \(time(reader.length))")
                HStack { Text(time(shown)); Spacer(); Text(time(reader.length)) }
                    .font(.subheadline).foregroundStyle(.secondary).monospacedDigit().accessibilityHidden(true)
            }
            GlassEffectContainer(spacing: 16) {
                HStack(spacing: 16) {
                    Button("Back 10 seconds", systemImage: "gobackward.10") { reader.seek(reader.now - 10) }.buttonStyle(IconArea(56, 56)).glassEffect(.regular.interactive(), in: .circle)
                    Button(reader.playing ? "Pause" : "Play", systemImage: reader.playing ? "pause.fill" : "play.fill") { reader.toggle() }
                        .font(.title).contentTransition(.symbolEffect(.replace)).buttonStyle(IconArea(84, 84)).glassEffect(.regular.interactive(), in: .circle)
                    Button("Forward 10 seconds", systemImage: "goforward.10") { reader.seek(reader.now + 10) }.buttonStyle(IconArea(56, 56)).glassEffect(.regular.interactive(), in: .circle)
                }
                .font(.title3)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.horizontal, 24)
        .frame(maxWidth: 560)
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func time(_ seconds: Double) -> String {
        Duration.seconds(seconds.isFinite ? seconds : 0).formatted(.time(pattern: seconds >= 3600 ? .hourMinuteSecond : .minuteSecond))
    }
}
