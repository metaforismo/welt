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

        var activeUpdater: WeltUpdater?
        var bundleScript: String?

        if let otaKey = env["WELT_OTA_PUBKEY"] ?? (Bundle.main.object(forInfoDictionaryKey: "WeltOtaPublicKey") as? String),
           !otaKey.isEmpty {
            let otaDir: URL = {
                if let custom = env["WELT_OTA_DIR"], !custom.isEmpty {
                    return URL(fileURLWithPath: custom, isDirectory: true)
                }
                let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first
                    ?? FileManager.default.temporaryDirectory
                return base.appendingPathComponent("WeltOTA", isDirectory: true)
            }()
            if let updater = try? WeltUpdater(storageDirectory: otaDir, publicKeyRawBase64: otaKey) {
                activeUpdater = updater
                let selection = updater.selectBootRelease()
                if let entryURL = selection.entryURL,
                   let text = try? String(contentsOf: entryURL, encoding: .utf8) {
                    bundleScript = text
                }
            }
        }

        if bundleScript == nil {
            if let customPath = env["WELT_BUNDLE_PATH"],
               let text = try? String(contentsOfFile: customPath, encoding: .utf8) {
                bundleScript = text
            } else if let url = Bundle.main.url(forResource: "bundle", withExtension: "js"),
                      let text = try? String(contentsOf: url, encoding: .utf8) {
                bundleScript = text
            }
        }

        let hostOptions = WeltHostOptions(
            bundleScript: bundleScript,
            devServerURL: devURL,
            isDevelopment: isDev,
            diagnosticsPort: diagPort,
            launchStartUptime: processStart,
            updater: activeUpdater,
            address: (launchOptions?[.url] as? URL)?.absoluteString
        )

        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = WeltHostViewController(options: hostOptions)
        window.makeKeyAndVisible()
        self.window = window
        return true
    }

    private func open(_ url: URL?) -> Bool {
        guard let url, let host = window?.rootViewController as? WeltHostViewController else { return false }
        host.jsEngine.openAddress(url.absoluteString)
        return true
    }

    func application(_ application: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey:Any] = [:]) -> Bool {
        open(url)
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity,
                     restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        userActivity.activityType == NSUserActivityTypeBrowsingWeb && open(userActivity.webpageURL)
    }
}
