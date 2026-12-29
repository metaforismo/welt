import Foundation

/// Structured native Swift error returned across the `"use native"` JS bridge with exact file and line.
public struct WeltNativeError: Error, Sendable {
    public let message: String
    public let file: String
    public let line: Int
    public let column: Int
    public let code: String

    public init(
        message: String,
        code: String = "NATIVE_ERROR",
        file: String = #filePath,
        line: Int = #line,
        column: Int = 1
    ) {
        self.message = message
        self.code = code
        self.file = file
        self.line = line
        self.column = column
    }

    public func toDictionary() -> [String: Any] {
        [
            "message": message,
            "code": code,
            "file": file,
            "line": line,
            "column": column,
        ]
    }
}

public typealias WeltNativeAsyncHandler = @Sendable (_ args: [Any]) async throws -> Any

#if canImport(UIKit)
import SwiftUI
import UIKit

/// Bridges React-rendered UIKit child subviews directly into a SwiftUI `@ViewBuilder` slot.
public struct WeltChildrenSlotView: UIViewRepresentable {
    public let container: UIView

    public init(container: UIView) {
        self.container = container
    }

    public func makeUIView(context: Context) -> UIView {
        container
    }

    public func updateUIView(_ uiView: UIView, context: Context) {}
}

public struct WeltSwiftViewContext {
    public let props: [String: Any]
    public let childrenContainer: UIView
    public let emit: (_ eventName: String, _ args: [Any]) -> Void

    public var childrenSlot: AnyView {
        AnyView(WeltChildrenSlotView(container: childrenContainer))
    }

    public func string(_ key: String, default def: String = "") -> String {
        (props[key] as? String) ?? def
    }

    public func int(_ key: String, default def: Int = 0) -> Int {
        (props[key] as? NSNumber)?.intValue ?? def
    }

    public func double(_ key: String, default def: Double = 0) -> Double {
        (props[key] as? NSNumber)?.doubleValue ?? def
    }

    public func bool(_ key: String, default def: Bool = false) -> Bool {
        (props[key] as? NSNumber)?.boolValue ?? def
    }
}

public typealias WeltSwiftUIViewFactory = (_ ctx: WeltSwiftViewContext) -> AnyView
public typealias WeltUIKitViewFactory = (_ ctx: WeltSwiftViewContext) -> UIView
public typealias WeltUIKitViewUpdater = (_ view: UIView, _ ctx: WeltSwiftViewContext) -> Void

public struct WeltUIKitRegistration {
    public let make: WeltUIKitViewFactory
    public let update: WeltUIKitViewUpdater?

    public init(make: @escaping WeltUIKitViewFactory, update: WeltUIKitViewUpdater? = nil) {
        self.make = make
        self.update = update
    }
}
#endif

/// Central thread-safe registry for user SwiftUI views, UIKit views, and `"use native"` async Swift functions.
public final class WeltSwiftRegistry: @unchecked Sendable {
    public static let shared = WeltSwiftRegistry()

    private let lock = NSLock()
    private var nativeFunctions: [String: (handler: WeltNativeAsyncHandler, file: String, line: Int)] = [:]
    #if canImport(UIKit)
    private var swiftUIViews: [String: WeltSwiftUIViewFactory] = [:]
    private var uikitViews: [String: WeltUIKitRegistration] = [:]
    #endif

    public init() {}

    public func registerNativeFunction(
        name: String,
        file: String = #filePath,
        line: Int = #line,
        handler: @escaping WeltNativeAsyncHandler
    ) {
        lock.lock()
        nativeFunctions[name] = (handler, file, line)
        lock.unlock()
    }

    public func unregisterNativeFunction(name: String) {
        lock.lock()
        nativeFunctions.removeValue(forKey: name)
        lock.unlock()
    }

    private func lookupNativeFunction(name: String) -> (handler: WeltNativeAsyncHandler, file: String, line: Int)? {
        lock.withLock { nativeFunctions[name] }
    }

    public func invokeNativeFunction(name: String, args: [Any]) async -> Result<Any, WeltNativeError> {
        let entry = lookupNativeFunction(name: name)

        guard let entry else {
            return .failure(WeltNativeError(
                message: "Native function \"\(name)\" is not registered.",
                code: "UNKNOWN_NATIVE_FUNCTION",
                file: "WeltSwiftRegistry.swift",
                line: 1
            ))
        }

        do {
            let value = try await entry.handler(args)
            return .success(value)
        } catch let err as WeltNativeError {
            return .failure(err)
        } catch {
            return .failure(WeltNativeError(
                message: error.localizedDescription,
                code: "NATIVE_THROW",
                file: entry.file,
                line: entry.line
            ))
        }
    }

    #if canImport(UIKit)
    public func registerSwiftUIView(name: String, factory: @escaping WeltSwiftUIViewFactory) {
        lock.lock()
        swiftUIViews[name] = factory
        lock.unlock()
    }

    public func registerUIKitView(
        name: String,
        make: @escaping WeltUIKitViewFactory,
        update: WeltUIKitViewUpdater? = nil
    ) {
        lock.lock()
        uikitViews[name] = WeltUIKitRegistration(make: make, update: update)
        lock.unlock()
    }

    public func swiftUIViewFactory(for name: String) -> WeltSwiftUIViewFactory? {
        lock.lock()
        defer { lock.unlock() }
        return swiftUIViews[name]
    }

    public func uikitViewRegistration(for name: String) -> WeltUIKitRegistration? {
        lock.lock()
        defer { lock.unlock() }
        return uikitViews[name]
    }
    #endif
}

#if canImport(UIKit)
/// Hosts a user-authored SwiftUI `View` (via `UIHostingController`) or custom `UIKit` `UIView`
/// inside the Welt UIKit view tree with typed prop updates, event emission back to JS, and React children.
public final class WeltSwiftHostView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public let childrenContainer = UIView()
    private var currentTypeName: String = ""
    private var hostingController: UIHostingController<AnyView>?
    private var hostedUIKitView: UIView?
    private var fallbackLabel: UILabel?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        childrenContainer.backgroundColor = .clear
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(typeName: String, props: [String: Any], parentController: UIViewController?) {
        let emitter: (String, [Any]) -> Void = { [weak self] eventName, args in
            guard let self else { return }
            let obj: [String: Any] = ["name": eventName, "args": args]
            if let data = try? JSONSerialization.data(withJSONObject: obj),
               let json = String(data: data, encoding: .utf8) {
                self.weltEmit?(self.weltSlot, self.weltGen, "swiftEvent", json)
            }
        }
        let ctx = WeltSwiftViewContext(props: props, childrenContainer: childrenContainer, emit: emitter)

        if let factory = WeltSwiftRegistry.shared.swiftUIViewFactory(for: typeName) {
            fallbackLabel?.removeFromSuperview()
            fallbackLabel = nil
            let rootView = factory(ctx)
            if let hc = hostingController, currentTypeName == typeName {
                hc.rootView = rootView
            } else {
                teardownHosted()
                currentTypeName = typeName
                let hc = UIHostingController(rootView: rootView)
                hc.view.backgroundColor = .clear
                if let parent = parentController {
                    parent.addChild(hc)
                }
                addSubview(hc.view)
                hc.view.frame = bounds
                if let parent = parentController {
                    hc.didMove(toParent: parent)
                }
                hostingController = hc
            }
            return
        }

        if let reg = WeltSwiftRegistry.shared.uikitViewRegistration(for: typeName) {
            fallbackLabel?.removeFromSuperview()
            fallbackLabel = nil
            if let v = hostedUIKitView, currentTypeName == typeName {
                reg.update?(v, ctx)
            } else {
                teardownHosted()
                currentTypeName = typeName
                let v = reg.make(ctx)
                addSubview(v)
                v.frame = bounds
                hostedUIKitView = v
                if childrenContainer.superview == nil {
                    v.addSubview(childrenContainer)
                    childrenContainer.frame = v.bounds
                }
            }
            return
        }

        // Unregistered Swift view leaves an explicit visible diagnostic notice (never fails silently)
        if fallbackLabel == nil {
            let lbl = UILabel()
            lbl.numberOfLines = 0
            lbl.font = .monospacedSystemFont(ofSize: 12, weight: .medium)
            lbl.textColor = .systemOrange
            lbl.text = "Unregistered Swift view: \(typeName)"
            addSubview(lbl)
            fallbackLabel = lbl
            if childrenContainer.superview == nil {
                addSubview(childrenContainer)
            }
        }
    }

    private func teardownHosted() {
        if let hc = hostingController {
            hc.willMove(toParent: nil)
            hc.view.removeFromSuperview()
            hc.removeFromParent()
            hostingController = nil
        }
        hostedUIKitView?.removeFromSuperview()
        hostedUIKitView = nil
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        hostingController?.view.frame = bounds
        hostedUIKitView?.frame = bounds
        fallbackLabel?.frame = bounds
        if childrenContainer.superview === self || childrenContainer.superview === hostedUIKitView {
            childrenContainer.frame = bounds
        }
    }
}
#endif
