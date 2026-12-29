#if canImport(UIKit)
import UIKit

/// Hosts one Welt `NavScreen` inside a real `UINavigationController`.
public final class WeltScreenViewController: UIViewController {
    public let slot: UInt32
    public let gen: UInt32
    public let screenKey: String
    public let contentRoot = UIView()
    public var onLayoutBoundsChange: ((CGSize, UIEdgeInsets) -> Void)?

    public init(slot: UInt32, gen: UInt32, screenKey: String) {
        self.slot = slot
        self.gen = gen
        self.screenKey = screenKey
        super.init(nibName: nil, bundle: nil)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        contentRoot.backgroundColor = .clear
        view.addSubview(contentRoot)
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        let targetFrame = CGRect(
            x: 0,
            y: safe.top,
            width: view.bounds.width,
            height: max(0, view.bounds.height - safe.top - safe.bottom)
        )
        if contentRoot.frame != targetFrame {
            contentRoot.frame = targetFrame
            onLayoutBoundsChange?(targetFrame.size, safe)
        }
    }
}

/// Real `UINavigationController` driven bidirectionally by router state:
/// - JS commits push/pop/replace `WeltScreenViewController`s.
/// - Interactive swipe-back or Back button taps notify JS via `navPop` without feedback loops.
public final class WeltNavStackController: UINavigationController, UINavigationControllerDelegate {
    public let slot: UInt32
    public let gen: UInt32
    public var onNativePop: ((_ remainingCount: Int, _ topKey: String) -> Void)?

    private var isReconcilingFromJS = false
    private var lastSyncedCount = 0

    public init(slot: UInt32, gen: UInt32) {
        self.slot = slot
        self.gen = gen
        super.init(nibName: nil, bundle: nil)
        self.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func syncScreens(_ screens: [WeltScreenViewController], animated: Bool) {
        let currentKeys = viewControllers.compactMap { ($0 as? WeltScreenViewController)?.screenKey }
        let nextKeys = screens.map(\.screenKey)
        guard currentKeys != nextKeys else { return }

        isReconcilingFromJS = true
        defer {
            lastSyncedCount = viewControllers.count
            isReconcilingFromJS = false
        }

        if screens.isEmpty {
            return
        }
        if currentKeys.isEmpty {
            setViewControllers(screens, animated: false)
        } else if screens.count == currentKeys.count + 1,
                  Array(nextKeys.dropLast()) == currentKeys,
                  let next = screens.last {
            pushViewController(next, animated: animated)
        } else if screens.count < currentKeys.count,
                  Array(currentKeys.prefix(screens.count)) == nextKeys,
                  let target = screens.last {
            popToViewController(target, animated: animated)
        } else {
            setViewControllers(screens, animated: animated)
        }
    }

    public func navigationController(
        _ navigationController: UINavigationController,
        didShow viewController: UIViewController,
        animated: Bool
    ) {
        let countNow = viewControllers.count
        defer { lastSyncedCount = countNow }
        guard !isReconcilingFromJS else { return }
        if countNow < lastSyncedCount, let top = viewController as? WeltScreenViewController {
            onNativePop?(countNow, top.screenKey)
        }
    }
}

/// Real `UITabBarController` driven bidirectionally by router state.
public final class WeltTabBarController: UITabBarController, UITabBarControllerDelegate {
    public let slot: UInt32
    public let gen: UInt32
    public var onNativeSelectTab: ((_ index: Int) -> Void)?

    private var isReconcilingFromJS = false

    public init(slot: UInt32, gen: UInt32) {
        self.slot = slot
        self.gen = gen
        super.init(nibName: nil, bundle: nil)
        self.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func syncTabs(_ controllers: [UIViewController], activeIndex: Int) {
        isReconcilingFromJS = true
        defer { isReconcilingFromJS = false }

        let current = viewControllers ?? []
        if current.count != controllers.count || zip(current, controllers).contains(where: { $0 !== $1 }) {
            setViewControllers(controllers, animated: false)
        }
        if !controllers.isEmpty {
            let clamped = max(0, min(controllers.count - 1, activeIndex))
            if selectedIndex != clamped {
                selectedIndex = clamped
            }
        }
    }

    public func tabBarController(_ tabBarController: UITabBarController, didSelect viewController: UIViewController) {
        guard !isReconcilingFromJS else { return }
        if let idx = viewControllers?.firstIndex(of: viewController) {
            onNativeSelectTab?(idx)
        }
    }
}

/// Real UIKit modal sheet (`UISheetPresentationController`) with bidirectional swipe-dismiss sync.
public final class WeltSheetViewController: UIViewController, UISheetPresentationControllerDelegate {
    public let slot: UInt32
    public let gen: UInt32
    public let sheetKey: String
    public let contentRoot = UIView()
    public var onNativeDismiss: (() -> Void)?
    public var onLayoutBoundsChange: ((CGSize) -> Void)?

    public init(slot: UInt32, gen: UInt32, sheetKey: String, detentNames: [String], grabberVisible: Bool) {
        self.slot = slot
        self.gen = gen
        self.sheetKey = sheetKey
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        if let sheet = sheetPresentationController {
            var detents: [UISheetPresentationController.Detent] = []
            for name in detentNames {
                switch name {
                case "medium": detents.append(.medium())
                case "large": detents.append(.large())
                default: break
                }
            }
            sheet.detents = detents.isEmpty ? [.medium(), .large()] : detents
            sheet.prefersGrabberVisible = grabberVisible
            sheet.prefersEdgeAttachedInCompactHeight = true
            sheet.delegate = self
        }
        presentationController?.delegate = self
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        view.addSubview(contentRoot)
    }

    public override func viewDidLayoutSubviews() {
        super.viewDidLayoutSubviews()
        let safe = view.safeAreaInsets
        let target = CGRect(
            x: 0,
            y: safe.top,
            width: view.bounds.width,
            height: max(0, view.bounds.height - safe.top - safe.bottom)
        )
        if contentRoot.frame != target {
            contentRoot.frame = target
            onLayoutBoundsChange?(target.size)
        }
    }

    public func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        onNativeDismiss?()
    }
}
#endif
