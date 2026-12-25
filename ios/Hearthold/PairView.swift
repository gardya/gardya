import SwiftUI
import VisionKit

struct PairView: View {
    let connect: (Link) async throws -> Void
    @State private var text = ""
    @State private var error: LocalizedStringKey?
    @State private var busy = false
    @State private var scanning = false

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 20) {
                Image(systemName: "house.lodge").font(.system(size: 52)).foregroundStyle(.tint).accessibilityHidden(true)
                Text("Connect to your box").font(.largeTitle.bold())
                Text("On the machine of the box, type **box devices add**. It shows a code, for 5 minutes.")
                Text("This phone must be on the home Wi-Fi. If it asks, allow Hearthold to find devices on your network: your box is there.").foregroundStyle(.secondary)
                if DataScannerViewController.isSupported {
                    Button { scanning = true } label: { Label("Scan the code", systemImage: "qrcode.viewfinder").frame(maxWidth: .infinity) }
                        .buttonStyle(.borderedProminent).controlSize(.large)
                }
                VStack(alignment: .leading, spacing: 8) {
                    Text("Or paste the address shown under it").font(.subheadline)
                    TextField("https://…/home/#…", text: $text)
                        .textFieldStyle(.roundedBorder).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                        .submitLabel(.go).onSubmit { go(text) }.accessibilityIdentifier("link")
                    Button("Connect") { go(text) }.buttonStyle(.bordered).disabled(busy || text.isEmpty).accessibilityIdentifier("connect")
                }
                if busy { ProgressView() }
                if let error { Text(error).foregroundStyle(.red).accessibilityIdentifier("error") }
            }
            .padding(24).frame(maxWidth: 560, alignment: .leading).frame(maxWidth: .infinity)
        }
        .sheet(isPresented: $scanning) { Scanner { scanning = false; go($0) }.ignoresSafeArea() }
    }

    private func go(_ text: String) {
        guard !busy else { return }
        guard let link = Link(text) else { error = "This is not the code of a box. The right one comes from « box devices add »."; return }
        busy = true
        error = nil
        Task {
            defer { busy = false }
            do { try await connect(link) } catch PairError.notTheBox {
                error = "What answers at this address is not the box of this code. Nothing was sent to it."
            } catch PairError.codeRefused {
                error = "Code refused: it works once, for 5 minutes. Ask the box for a new one."
            } catch { self.error = "The box cannot be reached. Is this phone on the home Wi-Fi, and allowed to use the local network (Settings → Hearthold)?" }
        }
    }
}

private struct Scanner: UIViewControllerRepresentable {
    let found: (String) -> Void

    func makeUIViewController(context: Context) -> DataScannerViewController {
        let c = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
        c.delegate = context.coordinator
        return c
    }

    func updateUIViewController(_ c: DataScannerViewController, context: Context) { try? c.startScanning() }
    func makeCoordinator() -> Coordinator { Coordinator(found) }

    final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let found: (String) -> Void
        private var done = false
        init(_ found: @escaping (String) -> Void) { self.found = found }

        func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
            for case .barcode(let b) in items { if !done, let s = b.payloadStringValue { done = true; scanner.stopScanning(); found(s) } }
        }
    }
}
