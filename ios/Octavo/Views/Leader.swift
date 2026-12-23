import SwiftUI

/// One line of a contents page: the name, a row of dots, and the place. A quieter line can follow.
struct Leader: View {
    let name: String
    let place: String
    var under = ""

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            // At the largest text sizes the place gets a line of its own.
            ViewThatFits(in: .horizontal) {
                line.fixedSize(horizontal: false, vertical: true)
                VStack(alignment: .leading) { Text(name); placeText }
            }
            if !under.isEmpty { Text(under).font(.footnote).foregroundStyle(.secondary) }
        }
        .padding(.vertical, 11)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(.rect)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel([name, place, under].filter { !$0.isEmpty }.joined(separator: ", "))
        .accessibilityAddTraits(.isButton)
    }

    private var line: some View {
        HStack(alignment: .lastTextBaseline, spacing: 8) {
            Text(name).layoutPriority(1)
            Dots().stroke(.tertiary, style: StrokeStyle(lineWidth: 1.8, lineCap: .round, dash: [0, 6])).frame(minWidth: 12).frame(height: 2)
                .opacity(place.isEmpty ? 0 : 1)
            placeText.layoutPriority(2)
        }
    }

    private var placeText: some View { Text(place).foregroundStyle(.secondary).monospacedDigit().lineLimit(1) }

    private struct Dots: Shape {
        // Drawn from the right, so the dots of every line sit above each other.
        nonisolated func path(in rect: CGRect) -> Path {
            Path { $0.move(to: CGPoint(x: rect.maxX, y: rect.midY)); $0.addLine(to: CGPoint(x: rect.minX, y: rect.midY)) }
        }
    }
}
