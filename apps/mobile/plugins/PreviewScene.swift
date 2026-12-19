internal import Expo
import SwiftUI

enum PreviewSource: String, CaseIterable {
  case bundled = "Bundled"
  case mac = "Mac Metro"
  case atlas = "Atlas Metro"

  static var selectedURL: URL?
  static let config = Bundle.main.infoDictionary?["BogaMetro"] as? [String: String] ?? [:]

  var origin: URL? {
    guard self != .bundled, let host = Self.config[self == .mac ? "mac" : "atlas"] else { return nil }
    return URL(string: host)
  }
}

private struct Deployment: Decodable, Equatable {
  let revision: String
  let backend: String
  let runtime: String

  func bundle(for source: PreviewSource) -> URL? {
    if source == .bundled { return Bundle.main.url(forResource: "main", withExtension: "jsbundle") }
    guard let origin = source.origin else { return nil }
    let stamp = [runtime, revision, backend].joined(separator: ".")
    return URL(string: "/.expo/.virtual-metro-entry.bundle?platform=ios&dev=true&minify=false&hot=false&transform.engine=hermes&boga=\(stamp)", relativeTo: origin)?.absoluteURL
  }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    completionHandler(nil)
  }
}

private struct PreviewLauncher: View {
  @AppStorage("boga.preview.source") var source = PreviewSource.bundled
  @State private var deployment: Deployment?
  @State private var error: String?
  @State private var requestID = UUID()
  let launch: (URL) -> Void

  var body: some View {
    NavigationStack {
      Form {
        Section("Application source") {
          ForEach(PreviewSource.allCases, id: \.self) { option in
            Button {
              guard source != option else { return }
              deployment = nil
              error = nil
              source = option
            } label: {
              HStack {
                Label(option.rawValue, systemImage: option == .bundled ? "iphone" : option == .mac ? "desktopcomputer" : "server.rack")
                Spacer()
                if source == option { Image(systemName: "checkmark") }
              }
            }
            .accessibilityAddTraits(source == option ? .isSelected : [])
          }
        }
        if let deployment {
          Section {
            LabeledContent("Backend", value: deployment.backend == "atlas" ? "Atlas" : "Mac · Dev")
            LabeledContent("Revision", value: String(deployment.revision.prefix(10)) + (deployment.revision.hasSuffix("-dirty") ? " · edited" : ""))
          }
          Button("Launch") {
            Task { await check(source, launching: deployment) }
          }
        } else if let error {
          Section {
            Text(error)
            Button("Retry") { Task { await check(source) } }
          }
        } else {
          ProgressView("Checking source")
        }
      }
      .navigationTitle("Boga3 Preview")
      .task(id: source) { await check(source) }
    }
  }

  @MainActor private func check(_ choice: PreviewSource, launching expected: Deployment? = nil) async {
    guard !Task.isCancelled, choice == source else { return }
    let id = UUID()
    requestID = id
    deployment = nil
    error = nil
    let config = PreviewSource.config
    guard let runtime = config["runtime"], let revision = config["revision"] else {
      error = "Preview configuration is missing."
      return
    }
    if choice == .bundled {
      let local = Deployment(revision: revision, backend: "atlas", runtime: runtime)
      guard let url = local.bundle(for: choice) else { error = "Bundled app missing."; return }
      if expected == local { launch(url); return }
      deployment = local
      return
    }
    guard let origin = choice.origin else { error = "Server address missing."; return }
    do {
      let request = URLRequest(url: origin.appendingPathComponent("boga-preview"),
                               cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 8)
      let (data, response) = try await URLSession.shared.data(for: request, delegate: NoRedirects())
      guard !Task.isCancelled, choice == source, requestID == id else { return }
      guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw URLError(.badServerResponse) }
      let remote = try JSONDecoder().decode(Deployment.self, from: data)
      guard remote.runtime == runtime else { error = "This revision needs a different Preview build."; return }
      guard ["dev", "atlas"].contains(remote.backend),
            remote.revision.range(of: "^[0-9a-f]{40}(-dirty)?$", options: .regularExpression) != nil else {
        throw URLError(.cannotParseResponse)
      }
      if let expected {
        guard remote == expected, let url = remote.bundle(for: choice) else {
          error = "Deployment changed. Check the backend and revision again."
          return
        }
        launch(url)
        return
      }
      deployment = remote
    } catch {
      if !Task.isCancelled && choice == source && requestID == id { self.error = "Cannot load \(choice.rawValue). Check the server and Tailscale." }
    }
  }
}

@objc(SceneDelegate)
class SceneDelegate: ExpoAppSceneDelegate {
  override func scene(_ scene: UIScene, willConnectTo session: UISceneSession,
                      options connectionOptions: UIScene.ConnectionOptions) {
    guard let windowScene = scene as? UIWindowScene else { return }
    if PreviewSource.selectedURL != nil {
      startApp(scene, session, connectionOptions)
      return
    }
    let picker = UIWindow(windowScene: windowScene)
    window = picker
    picker.rootViewController = UIHostingController(rootView: PreviewLauncher { [weak self, weak scene] url in
      guard let self, let scene, PreviewSource.selectedURL == nil else { return }
      PreviewSource.selectedURL = url
      self.startApp(scene, session, connectionOptions)
    })
    picker.makeKeyAndVisible()
  }

  private func startApp(_ scene: UIScene, _ session: UISceneSession, _ options: UIScene.ConnectionOptions) {
    super.scene(scene, willConnectTo: session, options: options)
  }
}
