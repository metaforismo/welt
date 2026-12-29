#if canImport(UIKit)
import UIKit

/// Hosts one Welt `NavScreen` inside a real `UINavigationController`.
public final class WeltScreenViewController: UIViewController {
    public let slot: UInt32
    public let gen: UInt32
    public let screenKey: String
    public let contentRoot = UIView()
    var barEvent: WeltEventEmitter?
    private var lastBarItems: String?

    private func sendBarChange(_ id: String) {
        barEvent?(slot, gen, "change", weltJSON(["id": id]))
    }

    @objc private func pressItem(_ sender: UIBarButtonItem) {
        if sender.isEnabled, let id = sender.accessibilityIdentifier { sendBarChange(id) }
    }

    func configureTitle(_ title: String?, large: Bool, back: String?) {
        self.title = title
        navigationItem.largeTitleDisplayMode = large ? .always : .never
        navigationItem.backButtonTitle = back
    }

    func configureBarItems(_ raw: String?) {
        guard raw != lastBarItems else { return }
        lastBarItems = raw
        var left = [UIBarButtonItem](), right = [UIBarButtonItem]()
        var invalid = false
        defer {
            navigationItem.leftItemsSupplementBackButton = true
            navigationItem.leftBarButtonItems = left
            navigationItem.rightBarButtonItems = Array(right.reversed())
            #if DEBUG
            if invalid { print("Welt: skipped invalid barItems. Supply up to eight named items with IDs and titles of at most 100 characters.") }
            #endif
        }
        guard let raw else { return }
        guard let rows = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [Any] else {
            invalid = true
            return
        }
        func parse(_ row: Any) -> (id: String, title: String, image: UIImage?, disabled: Bool, leading: Bool, items: [Any]?)? {
            guard let item = row as? [String: Any], let id = item["id"] as? String, !id.isEmpty,
                  let title = item["title"] as? String, title.count <= 100,
                  item["items"] == nil || item["items"] is [Any] else { invalid = true; return nil }
            var symbol = item["icon"] as? String
            if title == "More" {
                if #available(iOS 26, *) { symbol = "ellipsis" } else { symbol = "ellipsis.circle" }
            }
            return (id, title, symbol.flatMap { UIImage(systemName: $0) }, item["disabled"] as? Bool == true,
                    item["side"] as? String == "leading", item["items"] as? [Any])
        }
        invalid = rows.count > 8
        for row in rows.prefix(8) {
            guard let item = parse(row) else { continue }
            let button = UIBarButtonItem(title: item.image == nil ? item.title : nil, style: .plain,
                                         target: self, action: #selector(pressItem(_:)))
            button.image = item.image
            button.accessibilityLabel = item.title
            button.accessibilityIdentifier = item.id
            button.isEnabled = !item.disabled
            if let entries = item.items {
                if entries.count > 8 { invalid = true }
                button.target = nil
                button.action = nil
                button.menu = UIMenu(children: entries.prefix(8).compactMap { entry -> UIAction? in
                    guard let child = parse(entry) else { return nil }
                    return UIAction(title: child.title, image: child.image, identifier: UIAction.Identifier(child.id),
                                    attributes: child.disabled ? .disabled : []) { [weak self] _ in
                        self?.sendBarChange(child.id)
                    }
                })
            }
            if item.leading { left.append(button) } else { right.append(button) }
        }
    }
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
        navigationBar.prefersLargeTitles = screens.contains { $0.navigationItem.largeTitleDisplayMode == .always }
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
    public private(set) var sheetKey: String
    private var names: [String] = []
    private var grabber = false
    var onCancel: ((String) -> Void)?
    public let contentRoot = UIView()
    public var onNativeDismiss: (() -> Void)?
    public var onLayoutBoundsChange: ((CGSize) -> Void)?

    public init(slot: UInt32, gen: UInt32, sheetKey: String, detentNames: [String], grabberVisible: Bool) {
        self.slot = slot
        self.gen = gen
        self.sheetKey = sheetKey
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .pageSheet
        sheetPresentationController?.prefersEdgeAttachedInCompactHeight = true
        presentationController?.delegate = self
        update(key: sheetKey, detents: detentNames, grabber: grabberVisible, cancel: false, initial: true)
    }

    func update(key: String, detents: [String], grabber: Bool, cancel: Bool, initial: Bool = false) {
        sheetKey = key
        isModalInPresentation = cancel
        guard initial || names != detents || self.grabber != grabber else { return }
        names = detents
        self.grabber = grabber
        guard let sheet = sheetPresentationController else { return }
        let changes = {
            var heights: [UISheetPresentationController.Detent] = []
            if detents.contains("medium") { heights.append(.medium()) }
            if detents.contains("large") { heights.append(.large()) }
            sheet.detents = heights.isEmpty ? [.medium(), .large()] : heights
            sheet.prefersGrabberVisible = grabber
        }
        if initial { changes() } else { sheet.animateChanges(changes) }
    }

    public func presentationControllerDidAttemptToDismiss(_ presentationController: UIPresentationController) {
        if isModalInPresentation { onCancel?(sheetKey) }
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
