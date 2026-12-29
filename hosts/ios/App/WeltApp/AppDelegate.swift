import UIKit
import WeltHost

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    private let processStart = ProcessInfo.processInfo.systemUptime

    func application(
        _ application: UIApplication,
        didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
    ) -> Bool {
        let env = ProcessInfo.processInfo.environment

        let devURL: URL? = env["WELT_DEV_SERVER"].flatMap { URL(string: $0) }
        let diagPort: UInt16? = env["WELT_DIAG_PORT"].flatMap { UInt16($0) }
        let isDev: Bool = {
            if let flag = env["WELT_DEV"] { return flag != "0" && flag != "false" }
            #if DEBUG
            return true
            #else
            return devURL != nil
            #endif
        }()

        var bundleScript: String?
        if let customPath = env["WELT_BUNDLE_PATH"],
           let text = try? String(contentsOfFile: customPath, encoding: .utf8) {
            bundleScript = text
        } else if let url = Bundle.main.url(forResource: "bundle", withExtension: "js"),
                  let text = try? String(contentsOf: url, encoding: .utf8) {
            bundleScript = text
        }

        let hostOptions = WeltHostOptions(
            bundleScript: bundleScript,
            devServerURL: devURL,
            isDevelopment: isDev,
            diagnosticsPort: diagPort,
            launchStartUptime: processStart
        )

        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WeltHostViewController(options: hostOptions)
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}
