import Foundation

#if canImport(UIKit)
import UIKit
#endif

#if canImport(UIKit) && (WELT_DEV_NOTIFICATIONS || WELT_DEV_ALL)
import UserNotifications
#endif

#if canImport(UIKit) && (WELT_DEV_LOCATION || WELT_DEV_ALL)
import CoreLocation
#endif

#if canImport(UIKit) && (WELT_DEV_CAMERA || WELT_DEV_SPEECH || WELT_DEV_ALL)
import AVFoundation
#endif

#if canImport(UIKit) && (WELT_DEV_PHOTOS || WELT_DEV_ALL)
import Photos
#endif

#if canImport(UIKit) && (WELT_DEV_KEYCHAIN || WELT_DEV_ALL)
import Security
#endif

#if canImport(UIKit) && (WELT_DEV_BIOMETRICS || WELT_DEV_ALL)
import LocalAuthentication
#endif

#if canImport(UIKit) && (WELT_DEV_NETWORK || WELT_DEV_ALL)
import Network
#endif

#if canImport(UIKit) && (WELT_DEV_CONTACTS || WELT_DEV_ALL)
import Contacts
#endif

#if canImport(UIKit) && (WELT_DEV_CALENDAR || WELT_DEV_ALL)
import EventKit
#endif

#if canImport(UIKit) && (WELT_DEV_MOTION || WELT_DEV_ALL)
import CoreMotion
#endif

#if canImport(UIKit) && (WELT_DEV_SPEECH || WELT_DEV_ALL)
import Speech
#endif

#if canImport(UIKit) && (WELT_DEV_REVIEW || WELT_DEV_PURCHASES || WELT_DEV_ALL)
import StoreKit
#endif

#if canImport(UIKit) && (WELT_DEV_BACKGROUND_TASKS || WELT_DEV_ALL)
import BackgroundTasks
#endif

/// Modular opt-in native iOS device services.
/// Each service is conditionally compiled behind `-DWELT_DEV_<SERVICE>` (or `-DWELT_DEV_ALL`),
/// so any unimported service compiles to 0 bytes and links 0 Apple system frameworks.
public enum WeltDeviceBootstrap {
    public static func registerEnabledServices() {
        #if canImport(UIKit)
        let reg = WeltDeviceRegistry.shared

        #if WELT_DEV_HAPTICS || WELT_DEV_ALL
        reg.registerService(name: "haptics") { _, args in
            await MainActor.run {
                let kind = args["kind"] as? String ?? "selection"
                switch kind {
                case "impact":
                    let styleStr = args["style"] as? String ?? "medium"
                    let style: UIImpactFeedbackGenerator.FeedbackStyle = {
                        switch styleStr {
                        case "light": return .light
                        case "heavy": return .heavy
                        case "soft": return .soft
                        case "rigid": return .rigid
                        default: return .medium
                        }
                    }()
                    let gen = UIImpactFeedbackGenerator(style: style)
                    gen.prepare()
                    gen.impactOccurred()
                case "notification":
                    let typeStr = args["type"] as? String ?? "success"
                    let t: UINotificationFeedbackGenerator.FeedbackType =
                        typeStr == "error" ? .error : (typeStr == "warning" ? .warning : .success)
                    let gen = UINotificationFeedbackGenerator()
                    gen.prepare()
                    gen.notificationOccurred(t)
                default:
                    let gen = UISelectionFeedbackGenerator()
                    gen.prepare()
                    gen.selectionChanged()
                }
            }
            return .ok()
        }
        #endif

        #if WELT_DEV_CLIPBOARD || WELT_DEV_ALL
        reg.registerService(name: "clipboard") { method, args in
            await MainActor.run {
                if method == "write" {
                    UIPasteboard.general.string = args["text"] as? String ?? ""
                    return .ok()
                }
                return .ok(UIPasteboard.general.string ?? "")
            }
        }
        #endif

        #if WELT_DEV_SHARE || WELT_DEV_ALL
        reg.registerService(name: "share") { _, args in
            await MainActor.run {
                var items: [Any] = []
                if let text = args["text"] as? String { items.append(text) }
                if let urlStr = args["url"] as? String, let u = URL(string: urlStr) { items.append(u) }
                guard !items.isEmpty else {
                    return .refused(status: .error, reason: "Nothing to share.")
                }
                guard let root = UIApplication.shared.connectedScenes
                    .compactMap({ $0 as? UIWindowScene })
                    .flatMap(\.windows)
                    .first(where: \.isKeyWindow)?.rootViewController else {
                    return .refused(status: .unavailable, reason: "No active presenter for share sheet.")
                }
                let vc = UIActivityViewController(activityItems: items, applicationActivities: nil)
                root.present(vc, animated: true)
                return .ok(["completed": true])
            }
        }
        #endif

        #if WELT_DEV_LINKING || WELT_DEV_ALL
        reg.registerService(name: "linking") { method, args in
            if method == "getInitialUrl" {
                return .ok(NSNull())
            }
            guard let urlStr = args["url"] as? String, let url = URL(string: urlStr) else {
                return .refused(status: .error, reason: "Invalid URL.")
            }
            return await MainActor.run {
                if method == "canOpenUrl" {
                    return .ok(UIApplication.shared.canOpenURL(url))
                }
                guard UIApplication.shared.canOpenURL(url) else {
                    return .refused(status: .unavailable, reason: "Cannot open URL \(urlStr).")
                }
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
                return .ok(true)
            }
        }
        #endif

        #if WELT_DEV_NOTIFICATIONS || WELT_DEV_ALL
        reg.registerService(name: "notifications") { method, args in
            let center = UNUserNotificationCenter.current()
            if method == "requestPermission" {
                do {
                    let granted = try await center.requestAuthorization(options: [.alert, .badge, .sound])
                    return granted ? .ok("granted") : .refused(status: .denied, reason: "Notification permission denied.")
                } catch {
                    return .refused(status: .error, reason: error.localizedDescription)
                }
            }
            if method == "scheduleLocal" {
                let id = (args["id"] as? String) ?? UUID().uuidString
                let content = UNMutableNotificationContent()
                content.title = (args["title"] as? String) ?? ""
                content.body = (args["body"] as? String) ?? ""
                content.sound = .default
                let delay = max(1.0, (args["delaySeconds"] as? Double) ?? 1.0)
                let trigger = UNTimeIntervalNotificationTrigger(timeInterval: delay, repeats: false)
                let req = UNNotificationRequest(identifier: id, content: content, trigger: trigger)
                do {
                    try await center.add(req)
                    return .ok(["id": id])
                } catch {
                    return .refused(status: .error, reason: error.localizedDescription)
                }
            }
            if method == "cancelLocal" {
                if let id = args["id"] as? String {
                    center.removePendingNotificationRequests(withIdentifiers: [id])
                }
                return .ok()
            }
            if method == "registerPush" {
                await MainActor.run {
                    UIApplication.shared.registerForRemoteNotifications()
                }
                return .ok(["token": "apns-pending"])
            }
            return .refused(status: .error, reason: "Unknown notifications method \(method)")
        }
        #endif

        #if WELT_DEV_LOCATION || WELT_DEV_ALL
        reg.registerService(name: "location") { method, _ in
            let status = CLLocationManager().authorizationStatus
            if status == .denied {
                return .refused(status: .denied, reason: "Location access denied.")
            }
            if status == .restricted {
                return .refused(status: .restricted, reason: "Location access restricted.")
            }
            if method == "requestPermission" {
                await MainActor.run {
                    CLLocationManager().requestWhenInUseAuthorization()
                }
                return .ok("granted")
            }
            if let loc = CLLocationManager().location {
                return .ok([
                    "latitude": loc.coordinate.latitude,
                    "longitude": loc.coordinate.longitude,
                    "accuracy": loc.horizontalAccuracy,
                    "altitude": loc.altitude,
                    "timestamp": loc.timestamp.timeIntervalSince1970 * 1000.0,
                ])
            }
            return .refused(status: .unavailable, reason: "Location fix unavailable.")
        }
        #endif

        #if WELT_DEV_CAMERA || WELT_DEV_ALL
        reg.registerService(name: "camera") { method, _ in
            let auth = AVCaptureDevice.authorizationStatus(for: .video)
            if auth == .denied {
                return .refused(status: .denied, reason: "Camera permission denied.")
            }
            if auth == .restricted {
                return .refused(status: .restricted, reason: "Camera permission restricted.")
            }
            if method == "requestPermission" {
                let ok = await AVCaptureDevice.requestAccess(for: .video)
                return ok ? .ok("granted") : .refused(status: .denied, reason: "Camera permission denied.")
            }
            guard UIImagePickerController.isSourceTypeAvailable(.camera) else {
                return .refused(status: .unavailable, reason: "Camera hardware is unavailable on this device.")
            }
            return .refused(status: .unavailable, reason: "Interactive capture requires an active camera view.")
        }
        #endif

        #if WELT_DEV_PHOTOS || WELT_DEV_ALL
        reg.registerService(name: "photos") { method, _ in
            let st = PHPhotoLibrary.authorizationStatus(for: .readWrite)
            if st == .denied {
                return .refused(status: .denied, reason: "Photo library permission denied.")
            }
            if st == .restricted {
                return .refused(status: .restricted, reason: "Photo library permission restricted.")
            }
            if method == "requestPermission" {
                let next = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
                return (next == .authorized || next == .limited)
                    ? .ok("granted")
                    : .refused(status: .denied, reason: "Photo library permission denied.")
            }
            return .ok([] as [Any])
        }
        #endif

        #if WELT_DEV_FILES || WELT_DEV_ALL
        reg.registerService(name: "files") { method, args in
            let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask).first!
            func safeURL(for rel: String) -> URL? {
                if rel.isEmpty || rel.contains("..") || rel.hasPrefix("/") || rel.contains("\\") || rel.contains("\0") {
                    return nil
                }
                let target = docs.appendingPathComponent(rel).standardizedFileURL
                let base = docs.standardizedFileURL.path
                return target.path.hasPrefix(base + "/") ? target : nil
            }
            if method == "write" {
                guard let rel = args["path"] as? String, let url = safeURL(for: rel),
                      let text = args["data"] as? String else {
                    return .refused(status: .denied, reason: "Invalid sandboxed file path.")
                }
                do {
                    try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
                    try text.write(to: url, atomically: true, encoding: .utf8)
                    return .ok()
                } catch {
                    return .refused(status: .error, reason: error.localizedDescription)
                }
            }
            if method == "read" {
                guard let rel = args["path"] as? String, let url = safeURL(for: rel) else {
                    return .refused(status: .denied, reason: "Invalid sandboxed file path.")
                }
                guard let text = try? String(contentsOf: url, encoding: .utf8) else {
                    return .refused(status: .error, reason: "File not found.")
                }
                return .ok(text)
            }
            if method == "delete" {
                guard let rel = args["path"] as? String, let url = safeURL(for: rel) else {
                    return .refused(status: .denied, reason: "Invalid sandboxed file path.")
                }
                try? FileManager.default.removeItem(at: url)
                return .ok()
            }
            return .ok([] as [Any])
        }
        #endif

        #if WELT_DEV_KEYCHAIN || WELT_DEV_ALL
        reg.registerService(name: "keychain") { method, args in
            let service = (args["service"] as? String) ?? Bundle.main.bundleIdentifier ?? "dev.welt.app"
            guard let account = args["key"] as? String, !account.isEmpty else {
                return .refused(status: .error, reason: "Keychain key is required.")
            }
            let baseQuery: [String: Any] = [
                kSecClass as String: kSecClassGenericPassword,
                kSecAttrService as String: service,
                kSecAttrAccount as String: account,
            ]
            if method == "set" {
                guard let val = args["value"] as? String, let data = val.data(using: .utf8) else {
                    return .refused(status: .error, reason: "Invalid keychain value.")
                }
                SecItemDelete(baseQuery as CFDictionary)
                var add = baseQuery
                add[kSecValueData as String] = data
                add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
                let status = SecItemAdd(add as CFDictionary, nil)
                return status == errSecSuccess ? .ok() : .refused(status: .error, reason: "Keychain write failed (\(status)).")
            }
            if method == "remove" {
                SecItemDelete(baseQuery as CFDictionary)
                return .ok()
            }
            var query = baseQuery
            query[kSecReturnData as String] = true
            query[kSecMatchLimit as String] = kSecMatchLimitOne
            var item: CFTypeRef?
            let status = SecItemCopyMatching(query as CFDictionary, &item)
            if status == errSecItemNotFound {
                return .ok(NSNull())
            }
            guard status == errSecSuccess, let data = item as? Data, let str = String(data: data, encoding: .utf8) else {
                return .refused(status: .error, reason: "Keychain read failed (\(status)).")
            }
            return .ok(str)
        }
        #endif

        #if WELT_DEV_BIOMETRICS || WELT_DEV_ALL
        reg.registerService(name: "biometrics") { method, args in
            let ctx = LAContext()
            var authError: NSError?
            let canEval = ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &authError)
            let kind: String = {
                switch ctx.biometryType {
                case .faceID: return "faceID"
                case .touchID: return "touchID"
                case .opticID: return "opticID"
                default: return "none"
                }
            }()
            if method == "isAvailable" {
                return .ok(["available": canEval, "kind": kind])
            }
            guard canEval else {
                return .refused(status: .unavailable, reason: authError?.localizedDescription ?? "Biometrics unavailable.")
            }
            let reason = (args["reason"] as? String) ?? "Authenticate"
            let allowFallback = (args["allowPasscodeFallback"] as? Bool) ?? false
            let policy: LAPolicy = allowFallback ? .deviceOwnerAuthentication : .deviceOwnerAuthenticationWithBiometrics
            do {
                let ok = try await ctx.evaluatePolicy(policy, localizedReason: reason)
                return ok ? .ok(true) : .refused(status: .denied, reason: "Authentication failed.")
            } catch let e as LAError where e.code == .userCancel || e.code == .appCancel || e.code == .systemCancel {
                return .refused(status: .cancelled, reason: e.localizedDescription)
            } catch {
                return .refused(status: .denied, reason: error.localizedDescription)
            }
        }
        #endif

        #if WELT_DEV_NETWORK || WELT_DEV_ALL
        let monitor = NWPathMonitor()
        monitor.pathUpdateHandler = { path in
            let type: String = path.usesInterfaceType(.wifi) ? "wifi"
                : path.usesInterfaceType(.cellular) ? "cellular"
                : path.usesInterfaceType(.wiredEthernet) ? "wired"
                : (path.status == .satisfied ? "unknown" : "none")
            WeltDeviceRegistry.shared.emit(service: "network", event: "change", payload: [
                "connected": path.status == .satisfied,
                "type": type,
                "constrained": path.isConstrained,
                "expensive": path.isExpensive,
            ])
        }
        monitor.start(queue: DispatchQueue(label: "dev.welt.network", qos: .utility))
        reg.registerService(name: "network") { _, _ in
            let path = monitor.currentPath
            let type: String = path.usesInterfaceType(.wifi) ? "wifi"
                : path.usesInterfaceType(.cellular) ? "cellular"
                : path.usesInterfaceType(.wiredEthernet) ? "wired"
                : (path.status == .satisfied ? "unknown" : "none")
            return .ok([
                "connected": path.status == .satisfied,
                "type": type,
                "constrained": path.isConstrained,
                "expensive": path.isExpensive,
            ])
        }
        #endif

        #if WELT_DEV_CONTACTS || WELT_DEV_ALL
        reg.registerService(name: "contacts") { method, args in
            let store = CNContactStore()
            let auth = CNContactStore.authorizationStatus(for: .contacts)
            if auth == .denied { return .refused(status: .denied, reason: "Contacts permission denied.") }
            if auth == .restricted { return .refused(status: .restricted, reason: "Contacts permission restricted.") }
            if method == "requestPermission" {
                do {
                    let ok = try await store.requestAccess(for: .contacts)
                    return ok ? .ok("granted") : .refused(status: .denied, reason: "Contacts permission denied.")
                } catch {
                    return .refused(status: .denied, reason: error.localizedDescription)
                }
            }
            let keys: [CNKeyDescriptor] = [
                CNContactGivenNameKey as CNKeyDescriptor,
                CNContactFamilyNameKey as CNKeyDescriptor,
                CNContactEmailAddressesKey as CNKeyDescriptor,
                CNContactPhoneNumbersKey as CNKeyDescriptor,
            ]
            var results: [[String: Any]] = []
            let limit = max(1, min(500, (args["limit"] as? Int) ?? 100))
            let query = (args["query"] as? String)?.lowercased() ?? ""
            let req = CNContactFetchRequest(keysToFetch: keys)
            do {
                try store.enumerateContacts(with: req) { contact, stop in
                    let full = "\(contact.givenName) \(contact.familyName)".trimmingCharacters(in: .whitespaces)
                    if !query.isEmpty && !full.lowercased().contains(query) { return }
                    results.append([
                        "id": contact.identifier,
                        "name": full,
                        "emails": contact.emailAddresses.map { $0.value as String },
                        "phones": contact.phoneNumbers.map { $0.value.stringValue },
                    ])
                    if results.count >= limit { stop.pointee = true }
                }
                return .ok(results)
            } catch {
                return .refused(status: .denied, reason: error.localizedDescription)
            }
        }
        #endif

        #if WELT_DEV_CALENDAR || WELT_DEV_ALL
        reg.registerService(name: "calendar") { method, args in
            let store = EKEventStore()
            let auth = EKEventStore.authorizationStatus(for: .event)
            if auth == .denied { return .refused(status: .denied, reason: "Calendar permission denied.") }
            if auth == .restricted { return .refused(status: .restricted, reason: "Calendar permission restricted.") }
            if method == "requestPermission" {
                do {
                    let granted: Bool
                    if #available(iOS 17.0, *) {
                        granted = try await store.requestFullAccessToEvents()
                    } else {
                        granted = try await withCheckedThrowingContinuation { cont in
                            store.requestAccess(to: .event) { ok, err in
                                if let err { cont.resume(throwing: err) } else { cont.resume(returning: ok) }
                            }
                        }
                    }
                    return granted ? .ok("granted") : .refused(status: .denied, reason: "Calendar permission denied.")
                } catch {
                    return .refused(status: .denied, reason: error.localizedDescription)
                }
            }
            if method == "createEvent" {
                let ev = EKEvent(eventStore: store)
                ev.title = (args["title"] as? String) ?? "Event"
                ev.startDate = Date(timeIntervalSince1970: ((args["startMs"] as? Double) ?? Date().timeIntervalSince1970 * 1000) / 1000.0)
                ev.endDate = Date(timeIntervalSince1970: ((args["endMs"] as? Double) ?? Date().timeIntervalSince1970 * 1000 + 3600_000) / 1000.0)
                ev.notes = args["notes"] as? String
                ev.calendar = store.defaultCalendarForNewEvents
                do {
                    try store.save(ev, span: .thisEvent)
                    return .ok(["id": ev.eventIdentifier ?? "", "title": ev.title ?? "", "startMs": ev.startDate.timeIntervalSince1970 * 1000, "endMs": ev.endDate.timeIntervalSince1970 * 1000])
                } catch {
                    return .refused(status: .error, reason: error.localizedDescription)
                }
            }
            let start = Date(timeIntervalSince1970: ((args["startMs"] as? Double) ?? Date().timeIntervalSince1970 * 1000 - 86_400_000) / 1000.0)
            let end = Date(timeIntervalSince1970: ((args["endMs"] as? Double) ?? Date().timeIntervalSince1970 * 1000 + 7 * 86_400_000) / 1000.0)
            let pred = store.predicateForEvents(withStart: start, end: end, calendars: nil)
            let events = store.events(matching: pred).map { ev in
                ["id": ev.eventIdentifier ?? "", "title": ev.title ?? "", "startMs": ev.startDate.timeIntervalSince1970 * 1000, "endMs": ev.endDate.timeIntervalSince1970 * 1000] as [String: Any]
            }
            return .ok(events)
        }
        #endif

        #if WELT_DEV_MOTION || WELT_DEV_ALL
        let motionManager = CMMotionManager()
        reg.registerService(name: "motion") { method, _ in
            guard motionManager.isDeviceMotionAvailable else {
                return .refused(status: .unavailable, reason: "CoreMotion sensors unavailable on this device.")
            }
            if method == "requestPermission" { return .ok("granted") }
            if !motionManager.isDeviceMotionActive {
                motionManager.deviceMotionUpdateInterval = 0.05
                motionManager.startDeviceMotionUpdates()
            }
            if let dm = motionManager.deviceMotion {
                return .ok([
                    "acceleration": ["x": dm.userAcceleration.x, "y": dm.userAcceleration.y, "z": dm.userAcceleration.z],
                    "rotationRate": ["alpha": dm.rotationRate.z, "beta": dm.rotationRate.x, "gamma": dm.rotationRate.y],
                    "timestamp": Date().timeIntervalSince1970 * 1000.0,
                ])
            }
            return .ok([
                "acceleration": ["x": 0.0, "y": 0.0, "z": -1.0],
                "rotationRate": ["alpha": 0.0, "beta": 0.0, "gamma": 0.0],
                "timestamp": Date().timeIntervalSince1970 * 1000.0,
            ])
        }
        #endif

        #if WELT_DEV_APP_STATE || WELT_DEV_ALL
        reg.registerService(name: "appState") { _, _ in
            await MainActor.run {
                let s: String = {
                    switch UIApplication.shared.applicationState {
                    case .active: return "active"
                    case .inactive: return "inactive"
                    case .background: return "background"
                    @unknown default: return "active"
                    }
                }()
                return .ok(s)
            }
        }
        #endif

        #if WELT_DEV_KEYBOARD || WELT_DEV_ALL
        reg.registerService(name: "keyboard") { method, _ in
            if method == "dismiss" {
                await MainActor.run {
                    UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                }
                return .ok()
            }
            return .ok(["visible": false, "height": 0.0])
        }
        #endif

        #if WELT_DEV_SCREEN || WELT_DEV_ALL
        reg.registerService(name: "screen") { method, args in
            await MainActor.run {
                if method == "setBrightness" {
                    let level = max(0.0, min(1.0, (args["level"] as? Double) ?? 0.5))
                    UIScreen.main.brightness = CGFloat(level)
                    return .ok()
                }
                if method == "setKeepAwake" {
                    UIApplication.shared.isIdleTimerDisabled = (args["enabled"] as? Bool) ?? false
                    return .ok()
                }
                let b = UIScreen.main.bounds
                return .ok([
                    "width": Double(b.width),
                    "height": Double(b.height),
                    "scale": Double(UIScreen.main.scale),
                    "brightness": Double(UIScreen.main.brightness),
                    "orientation": b.width > b.height ? "landscape" : "portrait",
                ])
            }
        }
        #endif

        #if WELT_DEV_BATTERY || WELT_DEV_ALL
        reg.registerService(name: "battery") { _, _ in
            await MainActor.run {
                UIDevice.current.isBatteryMonitoringEnabled = true
                let st: String = {
                    switch UIDevice.current.batteryState {
                    case .unplugged: return "unplugged"
                    case .charging: return "charging"
                    case .full: return "full"
                    default: return "unknown"
                    }
                }()
                return .ok([
                    "level": Double(max(0, UIDevice.current.batteryLevel)),
                    "state": st,
                    "lowPowerMode": ProcessInfo.processInfo.isLowPowerModeEnabled,
                ])
            }
        }
        #endif

        #if WELT_DEV_SPEECH || WELT_DEV_ALL
        let synth = AVSpeechSynthesizer()
        reg.registerService(name: "speech") { method, args in
            if method == "speak" {
                let text = (args["text"] as? String) ?? ""
                let utt = AVSpeechUtterance(string: text)
                if let loc = args["locale"] as? String { utt.voice = AVSpeechSynthesisVoice(language: loc) }
                if let rate = args["rate"] as? Double { utt.rate = Float(rate) }
                synth.speak(utt)
                return .ok()
            }
            if method == "stop" {
                synth.stopSpeaking(at: .immediate)
                return .ok()
            }
            let st = SFSpeechRecognizer.authorizationStatus()
            if st == .denied { return .refused(status: .denied, reason: "Speech recognition permission denied.") }
            if st == .restricted { return .refused(status: .restricted, reason: "Speech recognition restricted.") }
            if method == "requestPermission" {
                let granted: Bool = await withCheckedContinuation { cont in
                    SFSpeechRecognizer.requestAuthorization { status in
                        cont.resume(returning: status == .authorized)
                    }
                }
                return granted ? .ok("granted") : .refused(status: .denied, reason: "Speech permission denied.")
            }
            return .refused(status: .unavailable, reason: "Live microphone capture unavailable in headless session.")
        }
        #endif

        #if WELT_DEV_REVIEW || WELT_DEV_ALL
        reg.registerService(name: "review") { _, _ in
            await MainActor.run {
                guard let scene = UIApplication.shared.connectedScenes
                    .compactMap({ $0 as? UIWindowScene })
                    .first(where: { $0.activationState == .foregroundActive }) else {
                    return .refused(status: .unavailable, reason: "No foreground window scene for review prompt.")
                }
                if #available(iOS 16.0, *) {
                    AppStore.requestReview(in: scene)
                } else {
                    SKStoreReviewController.requestReview(in: scene)
                }
                return .ok()
            }
        }
        #endif

        #if WELT_DEV_PURCHASES || WELT_DEV_ALL
        reg.registerService(name: "purchases") { method, args in
            do {
                if method == "products" {
                    let ids = (args["ids"] as? [String]) ?? []
                    let prods = try await Product.products(for: ids)
                    let out: [[String: Any]] = prods.map { p in
                        let kind: String = {
                            switch p.type {
                            case .consumable: return "consumable"
                            case .nonConsumable: return "nonConsumable"
                            case .autoRenewable: return "autoRenewable"
                            default: return "nonRenewable"
                            }
                        }()
                        return [
                            "id": p.id,
                            "displayName": p.displayName,
                            "description": p.description,
                            "displayPrice": p.displayPrice,
                            "price": NSDecimalNumber(decimal: p.price).doubleValue,
                            "type": kind,
                        ]
                    }
                    return .ok(out)
                }
                if method == "purchase" {
                    guard let id = args["id"] as? String,
                          let product = try await Product.products(for: [id]).first else {
                        return .refused(status: .unavailable, reason: "Product not found in StoreKit 2.")
                    }
                    let result = try await product.purchase()
                    switch result {
                    case .success(let verification):
                        switch verification {
                        case .verified(let tx):
                            await tx.finish()
                            return .ok([
                                "id": String(tx.id),
                                "productId": tx.productID,
                                "purchaseDateMs": tx.purchaseDate.timeIntervalSince1970 * 1000.0,
                                "verified": true,
                            ])
                        case .unverified(_, let err):
                            return .refused(status: .denied, reason: "Unverified StoreKit 2 transaction: \(err.localizedDescription)")
                        }
                    case .userCancelled:
                        return .refused(status: .cancelled, reason: "Purchase cancelled by user.")
                    case .pending:
                        return .refused(status: .restricted, reason: "Purchase pending external approval.")
                    @unknown default:
                        return .refused(status: .error, reason: "Unknown StoreKit 2 purchase result.")
                    }
                }
                if method == "restore" {
                    try await AppStore.sync()
                }
                var active: [[String: Any]] = []
                for await entitlement in Transaction.currentEntitlements {
                    if case .verified(let tx) = entitlement {
                        active.append([
                            "id": String(tx.id),
                            "productId": tx.productID,
                            "purchaseDateMs": tx.purchaseDate.timeIntervalSince1970 * 1000.0,
                            "verified": true,
                        ])
                    }
                }
                return .ok(active)
            } catch {
                return .refused(status: .error, reason: error.localizedDescription)
            }
        }
        #endif

        #if WELT_DEV_BACKGROUND_TASKS || WELT_DEV_ALL
        reg.registerService(name: "backgroundTasks") { method, args in
            guard let id = args["id"] as? String, !id.isEmpty else {
                return .refused(status: .error, reason: "Background task identifier is required.")
            }
            if method == "cancel" {
                BGTaskScheduler.shared.cancel(taskRequestWithIdentifier: id)
                return .ok()
            }
            if method == "register" {
                let ok = BGTaskScheduler.shared.register(forTaskWithIdentifier: id, using: nil) { task in
                    WeltDeviceRegistry.shared.emit(service: "backgroundTasks", event: "run", payload: ["id": id])
                    task.setTaskCompleted(success: true)
                }
                return ok ? .ok() : .refused(status: .unavailable, reason: "Identifier \(id) not permitted in Info.plist.")
            }
            let req = BGAppRefreshTaskRequest(identifier: id)
            if let delay = args["earliestBeginSeconds"] as? Double, delay > 0 {
                req.earliestBeginDate = Date(timeIntervalSinceNow: delay)
            }
            do {
                try BGTaskScheduler.shared.submit(req)
                return .ok()
            } catch {
                return .refused(status: .unavailable, reason: error.localizedDescription)
            }
        }
        #endif
        #endif
    }
}
