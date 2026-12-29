#if canImport(UIKit)
import UIKit
import WeltProtocol

func weltJSON(_ values: [String: Any]) -> String {
    guard JSONSerialization.isValidJSONObject(values),
          let data = try? JSONSerialization.data(withJSONObject: values) else { return "{}" }
    return String(decoding: data, as: UTF8.self)
}

public typealias WeltEventEmitter = (_ slot: UInt32, _ gen: UInt32, _ eventName: String, _ payloadJSON: String) -> Void

public enum WeltColorResolver {
    public static func fromRgba32(_ bits: UInt32) -> UIColor {
        let r = CGFloat((bits >> 24) & 0xFF) / 255.0
        let g = CGFloat((bits >> 16) & 0xFF) / 255.0
        let b = CGFloat((bits >> 8) & 0xFF) / 255.0
        let a = CGFloat(bits & 0xFF) / 255.0
        return UIColor(red: r, green: g, blue: b, alpha: a)
    }

    public static func semantic(_ id: UInt32) -> UIColor {
        switch id {
        case 1: return .label
        case 2: return .secondaryLabel
        case 3: return .tertiaryLabel
        case 4: return .systemBackground
        case 5: return .secondarySystemBackground
        case 6: return .tertiarySystemBackground
        case 7: return .separator
        case 8: return .systemBlue
        case 9: return .systemRed
        case 10: return .systemGreen
        case 11: return .systemOrange
        case 12: return .systemGray
        case 13: return .systemFill
        case 14: return .secondarySystemFill
        default: return .label
        }
    }

    public static func resolve(_ record: WeltStyleRecord?) -> UIColor? {
        guard let r = record else { return nil }
        switch r.tag {
        case .colorRgba32: return fromRgba32(r.uintValue)
        case .semanticColor: return semantic(r.uintValue)
        default: return nil
        }
    }
}

public protocol WeltNodeView: AnyObject {
    var weltSlot: UInt32 { get set }
    var weltGen: UInt32 { get set }
    var weltEmit: WeltEventEmitter? { get set }
}

// MARK: - View & Pressable

public final class WeltContainerView: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var tapRecognizer: UITapGestureRecognizer?
    private var longPressRecognizer: UILongPressGestureRecognizer?
    public var isPressable: Bool = false
    public var isDisabled: Bool = false {
        didSet {
            alpha = isDisabled ? 0.45 : baseOpacity
            if isDisabled {
                accessibilityTraits.insert(.notEnabled)
            } else {
                accessibilityTraits.remove(.notEnabled)
            }
        }
    }
    public var baseOpacity: CGFloat = 1.0
    public var onPressStateChange: ((Bool) -> Void)?

    public override func layoutSubviews() {
        super.layoutSubviews()
        weltLayoutBorder()
        weltLayoutShadow()
    }

    public override func traitCollectionDidChange(_ previousTraitCollection: UITraitCollection?) {
        super.traitCollectionDidChange(previousTraitCollection)
        weltLayoutBorder()
        weltLayoutShadow()
    }

    public func configureEvents(mask: UInt32) {
        WeltPress.install(on:self,mask:mask)
        let wantsPress = (mask & (1 << 0)) != 0
        let wantsLongPress = (mask & (1 << 1)) != 0

        if wantsPress && tapRecognizer == nil {
            let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
            tap.cancelsTouchesInView = false
            addGestureRecognizer(tap)
            tapRecognizer = tap
            isUserInteractionEnabled = true
        } else if !wantsPress, let tap = tapRecognizer {
            removeGestureRecognizer(tap)
            tapRecognizer = nil
        }

        if wantsLongPress && longPressRecognizer == nil {
            let lp = UILongPressGestureRecognizer(target: self, action: #selector(handleLongPress(_:)))
            addGestureRecognizer(lp)
            longPressRecognizer = lp
            isUserInteractionEnabled = true
        } else if !wantsLongPress, let lp = longPressRecognizer {
            removeGestureRecognizer(lp)
            longPressRecognizer = nil
        }
    }

    @objc private func handleTap() {
        guard !isDisabled else { return }
        weltEmit?(weltSlot, weltGen, "press", "{}")
    }

    @objc private func handleLongPress(_ recognizer: UILongPressGestureRecognizer) {
        guard !isDisabled, recognizer.state == .began else { return }
        weltEmit?(weltSlot, weltGen, "longPress", "{}")
    }

    public override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesBegan(touches, with: event)
        if isPressable && !isDisabled {
            alpha = baseOpacity * 0.72
            onPressStateChange?(true)
        }
    }

    public override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesEnded(touches, with: event)
        if isPressable && !isDisabled {
            alpha = baseOpacity
            onPressStateChange?(false)
        }
    }

    public override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        super.touchesCancelled(touches, with: event)
        if isPressable && !isDisabled {
            alpha = baseOpacity
            onPressStateChange?(false)
        }
    }
}

// MARK: - Text (nested attributed + selectable; single UILabel directly, lazy UITextView when selectable)

public final class WeltTextView: UILabel, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var selectableView: UITextView?
    private var isSelectableMode = false
    private var tapRecognizer: UITapGestureRecognizer?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        numberOfLines = 0
        lineBreakMode = .byTruncatingTail
        backgroundColor = .clear
        isAccessibilityElement = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func updatePlain(text: String, font: UIFont, color: UIColor, numberOfLines: Int, alignment: NSTextAlignment) {
        if isSelectableMode {
            isSelectableMode = false
            selectableView?.isHidden = true
        }
        if self.font != font { self.font = font }
        if self.textColor != color { self.textColor = color }
        if self.textAlignment != alignment { self.textAlignment = alignment }
        if self.numberOfLines != numberOfLines { self.numberOfLines = numberOfLines }
        if self.text != text { self.text = text }
    }

    public func update(attributedText: NSAttributedString, selectable: Bool, numberOfLines: Int, alignment: NSTextAlignment) {
        if selectable != isSelectableMode {
            isSelectableMode = selectable
            if selectable {
                self.attributedText = nil
                self.text = nil
                isUserInteractionEnabled = true
                let tv = selectableView ?? {
                    let v = UITextView()
                    v.isEditable = false
                    v.isSelectable = true
                    v.isScrollEnabled = false
                    v.backgroundColor = .clear
                    v.textContainerInset = .zero
                    v.textContainer.lineFragmentPadding = 0
                    addSubview(v)
                    return v
                }()
                tv.isHidden = false
                tv.frame = bounds
                selectableView = tv
            } else {
                selectableView?.isHidden = true
            }
        }

        if isSelectableMode, let tv = selectableView {
            tv.attributedText = attributedText
            tv.textAlignment = alignment
            tv.textContainer.maximumNumberOfLines = numberOfLines
            tv.textContainer.lineBreakMode = numberOfLines > 0 ? .byTruncatingTail : .byWordWrapping
            accessibilityLabel = attributedText.string
        } else {
            self.attributedText = attributedText
            self.textAlignment = alignment
            self.numberOfLines = numberOfLines
        }
    }

    public func configureEvents(mask: UInt32) {
        WeltPress.install(on:self,mask:mask)
        let wantsPress = (mask & (1 << 0)) != 0
        if wantsPress && tapRecognizer == nil {
            let tap = UITapGestureRecognizer(target: self, action: #selector(handleTap))
            addGestureRecognizer(tap)
            tapRecognizer = tap
            isUserInteractionEnabled = true
        } else if !wantsPress, let tap = tapRecognizer {
            removeGestureRecognizer(tap)
            tapRecognizer = nil
        }
    }

    @objc private func handleTap() {
        weltEmit?(weltSlot, weltGen, "press", "{}")
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        weltLayoutBorder()
        weltLayoutShadow()
        if let tv = selectableView, !tv.isHidden {
            tv.frame = bounds
        }
    }
}

// MARK: - Image

public final class WeltImageView: UIImageView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private static let cache = NSCache<NSString, UIImage>()
    private var currentSource: String = ""

    public override init(frame: CGRect) {
        super.init(frame: frame)
        clipsToBounds = true
        contentMode = .scaleAspectFill
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func setSource(_ src: String, contentModeName: String?) {
        switch contentModeName {
        case "contain", "fit": contentMode = .scaleAspectFit
        case "stretch", "fill": contentMode = .scaleToFill
        case "center": contentMode = .center
        default: contentMode = .scaleAspectFill
        }

        guard src != currentSource else { return }
        currentSource = src

        if src.hasPrefix("sf:") {
            let symbolName = String(src.dropFirst(3))
            image = UIImage(systemName: symbolName)
            contentMode = .scaleAspectFit
            return
        }
        if src.hasPrefix("data:"), let comma = src.firstIndex(of: ",") {
            let b64 = String(src[src.index(after: comma)...])
            if let data = Data(base64Encoded: b64), let img = UIImage(data: data) {
                image = img
                return
            }
        }
        if let cached = Self.cache.object(forKey: src as NSString) {
            image = cached
            return
        }
        if let local = UIImage(named: src) {
            image = local
            return
        }
        if let url = URL(string: src), url.scheme == "http" || url.scheme == "https" {
            let requested = src
            URLSession.shared.dataTask(with: url) { [weak self] data, _, _ in
                guard let data, let img = UIImage(data: data) else { return }
                Self.cache.setObject(img, forKey: requested as NSString)
                DispatchQueue.main.async {
                    guard let self, self.currentSource == requested else { return }
                    self.image = img
                }
            }.resume()
        }
    }
}

// MARK: - Scroll

public final class WeltScrollView: UIScrollView, UIScrollViewDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public let contentContainer = UIView()
    public var onNativeScroll: ((_ offsetX: CGFloat, _ offsetY: CGFloat) -> Void)?
    private var wantsScrollEvents = false
    private var lastScrollEmitTime: CFTimeInterval = 0
    private var refreshCtrl: UIRefreshControl?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        alwaysBounceVertical = true
        addSubview(contentContainer)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(horizontal: Bool, showsIndicators: Bool, paging: Bool, refreshable: Bool, refreshing: Bool, mask: UInt32) {
        alwaysBounceHorizontal = horizontal
        alwaysBounceVertical = !horizontal
        showsHorizontalScrollIndicator = horizontal && showsIndicators
        showsVerticalScrollIndicator = !horizontal && showsIndicators
        isPagingEnabled = paging
        wantsScrollEvents = (mask & (1 << 6)) != 0

        if refreshable {
            let rc = refreshCtrl ?? {
                let r = UIRefreshControl()
                r.addTarget(self, action: #selector(handleRefresh), for: .valueChanged)
                refreshControl = r
                return r
            }()
            refreshCtrl = rc
            if refreshing && !rc.isRefreshing {
                rc.beginRefreshing()
            } else if !refreshing && rc.isRefreshing {
                rc.endRefreshing()
            }
        } else if refreshCtrl != nil {
            refreshControl = nil
            refreshCtrl = nil
        }
    }

    @objc private func handleRefresh() {
        weltEmit?(weltSlot, weltGen, "refresh", "{}")
    }

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onNativeScroll?(contentOffset.x, contentOffset.y)
        guard wantsScrollEvents else { return }
        let now = CACurrentMediaTime()
        if now - lastScrollEmitTime < 0.016 { return }
        lastScrollEmitTime = now
        let payload = "{\"x\":\(contentOffset.x),\"y\":\(contentOffset.y),\"contentWidth\":\(contentSize.width),\"contentHeight\":\(contentSize.height)}"
        weltEmit?(weltSlot, weltGen, "scroll", payload)
    }
}

// MARK: - List with UICollectionView Recycling

public struct WeltListRowItem: Equatable {
    public let id: String
    public let title: String
    public let subtitle: String
    public let badge: String
    public let testID: String
}

private final class WeltListCell: UICollectionViewCell {
    static let reuseId = "WeltListCell"

    private let titleLabel = UILabel()
    private let subtitleLabel = UILabel()
    private let badgeLabel = UILabel()
    private let separator = UIView()

    override init(frame: CGRect) {
        super.init(frame: frame)
        contentView.backgroundColor = .secondarySystemBackground

        titleLabel.font = .systemFont(ofSize: 16, weight: .semibold)
        titleLabel.textColor = .label
        titleLabel.numberOfLines = 1
        contentView.addSubview(titleLabel)

        subtitleLabel.font = .systemFont(ofSize: 13, weight: .regular)
        subtitleLabel.textColor = .secondaryLabel
        subtitleLabel.numberOfLines = 1
        contentView.addSubview(subtitleLabel)

        badgeLabel.font = .monospacedDigitSystemFont(ofSize: 13, weight: .medium)
        badgeLabel.textColor = .systemBlue
        badgeLabel.textAlignment = .right
        contentView.addSubview(badgeLabel)

        separator.backgroundColor = .separator
        contentView.addSubview(separator)

        isAccessibilityElement = true
        accessibilityTraits = .button
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    func configure(with item: WeltListRowItem) {
        titleLabel.text = item.title
        subtitleLabel.text = item.subtitle
        badgeLabel.text = item.badge
        accessibilityIdentifier = item.testID.isEmpty ? "list-item-\(item.id)" : item.testID
        accessibilityLabel = item.badge.isEmpty ? "\(item.title), \(item.subtitle)" : "\(item.title), \(item.subtitle), \(item.badge)"
    }

    override var isHighlighted: Bool {
        didSet {
            contentView.backgroundColor = isHighlighted ? .tertiarySystemFill : .secondarySystemBackground
        }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        let w = contentView.bounds.width
        let h = contentView.bounds.height
        let badgeW: CGFloat = 76
        let padX: CGFloat = 16
        let textW = max(0, w - padX * 2 - badgeW - 8)
        titleLabel.frame = CGRect(x: padX, y: 10, width: textW, height: 20)
        subtitleLabel.frame = CGRect(x: padX, y: 32, width: textW, height: 18)
        badgeLabel.frame = CGRect(x: w - padX - badgeW, y: (h - 20) * 0.5, width: badgeW, height: 20)
        separator.frame = CGRect(x: padX, y: h - 0.5, width: max(0, w - padX), height: 0.5)
    }
}

public final class WeltListView: UIView, UICollectionViewDataSource, UICollectionViewDelegateFlowLayout, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public let collectionView: UICollectionView
    public var onNativeScroll: ((_ offsetX: CGFloat, _ offsetY: CGFloat) -> Void)?
    private let flowLayout = UICollectionViewFlowLayout()
    private var items: [WeltListRowItem] = []
    private var rowHeight: CGFloat = 60
    private var wantsScrollEvents = false
    private var wantsEndReached = false
    private var didFireEndReachedForCount = -1

    public override init(frame: CGRect) {
        flowLayout.minimumLineSpacing = 0
        flowLayout.minimumInteritemSpacing = 0
        collectionView = UICollectionView(frame: .zero, collectionViewLayout: flowLayout)
        super.init(frame: frame)
        collectionView.backgroundColor = .clear
        collectionView.dataSource = self
        collectionView.delegate = self
        collectionView.register(WeltListCell.self, forCellWithReuseIdentifier: WeltListCell.reuseId)
        addSubview(collectionView)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(items: [WeltListRowItem], rowHeight: CGFloat, mask: UInt32) {
        let changed = self.items != items || abs(self.rowHeight - rowHeight) > 0.1
        self.items = items
        self.rowHeight = max(24, rowHeight)
        self.wantsScrollEvents = (mask & (1 << 6)) != 0
        self.wantsEndReached = (mask & (1 << 14)) != 0
        if changed {
            didFireEndReachedForCount = -1
            collectionView.reloadData()
        }
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        if collectionView.frame != bounds {
            collectionView.frame = bounds
            flowLayout.invalidateLayout()
        }
    }

    public func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
        items.count
    }

    public func collectionView(_ collectionView: UICollectionView, cellForItemAt indexPath: IndexPath) -> UICollectionViewCell {
        let cell = collectionView.dequeueReusableCell(withReuseIdentifier: WeltListCell.reuseId, for: indexPath) as! WeltListCell
        let item = items[indexPath.item]
        cell.configure(with: item)
        if wantsEndReached && indexPath.item >= items.count - 5 && didFireEndReachedForCount != items.count {
            didFireEndReachedForCount = items.count
            weltEmit?(weltSlot, weltGen, "endReached", "{\"count\":\(items.count)}")
        }
        return cell
    }

    public func collectionView(_ collectionView: UICollectionView, layout collectionViewLayout: UICollectionViewLayout, sizeForItemAt indexPath: IndexPath) -> CGSize {
        CGSize(width: collectionView.bounds.width, height: rowHeight)
    }

    public func collectionView(_ collectionView: UICollectionView, didSelectItemAt indexPath: IndexPath) {
        let item = items[indexPath.item]
        weltEmit?(weltSlot, weltGen, "itemPress", weltJSON(["index": indexPath.item, "id": item.id]))
    }

    public func scrollViewDidScroll(_ scrollView: UIScrollView) {
        onNativeScroll?(scrollView.contentOffset.x, scrollView.contentOffset.y)
        guard wantsScrollEvents else { return }
        let payload = "{\"x\":\(scrollView.contentOffset.x),\"y\":\(scrollView.contentOffset.y),\"contentHeight\":\(scrollView.contentSize.height)}"
        weltEmit?(weltSlot, weltGen, "scroll", payload)
    }
}

// MARK: - TextField

public final class WeltTextField: UITextField, UITextFieldDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    var maxLength: Int?
    var readOnly = false {
        didSet {
            guard oldValue != readOnly else { return }
            inputView = readOnly ? UIView(frame: .zero) : nil
            if isFirstResponder { reloadInputViews() }
        }
    }

    public func textField(_ field: UITextField, shouldChangeCharactersIn range: NSRange, replacementString replacement: String) -> Bool {
        guard !readOnly else { return false }
        let current = text ?? ""
        guard markedTextRange == nil, let prefix = clipped(replacement, keeping: current.utf16.count - range.length) else { return true }
        if !prefix.isEmpty || range.length > 0 {
            text = (current as NSString).replacingCharacters(in: range, with: prefix)
            placeCaret(range.location + prefix.utf16.count)
            handleEditingChanged()
        }
        return false
    }

    public override func unmarkText() {
        super.unmarkText()
        if clipped(text ?? "") != nil { handleEditingChanged() }
    }

    public var textInsets = UIEdgeInsets(top: 8, left: 12, bottom: 8, right: 12)
    private var suppressEmit = false

    public override init(frame: CGRect) {
        super.init(frame: frame)
        delegate = self
        borderStyle = .none
        addTarget(self, action: #selector(handleEditingChanged), for: .editingChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func applyTextValue(_ value: String) {
        guard text != value else { return }
        suppressEmit = true
        text = value
        suppressEmit = false
    }

    public override func textRect(forBounds bounds: CGRect) -> CGRect {
        bounds.inset(by: textInsets)
    }

    public override func editingRect(forBounds bounds: CGRect) -> CGRect {
        bounds.inset(by: textInsets)
    }

    public override func placeholderRect(forBounds bounds: CGRect) -> CGRect {
        bounds.inset(by: textInsets)
    }

    @objc private func handleEditingChanged() {
        guard !suppressEmit, !readOnly else { return }
        if markedTextRange == nil, let limited = clipped(text ?? "") { text = limited }
        let val = text ?? ""
        if let json = try? JSONSerialization.data(withJSONObject: ["value": val]),
           let str = String(data: json, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "change", str)
        }
    }

    public func textFieldDidBeginEditing(_ textField: UITextField) {
        weltEmit?(weltSlot, weltGen, "focus", "{}")
    }

    public func textFieldDidEndEditing(_ textField: UITextField) {
        weltEmit?(weltSlot, weltGen, "blur", "{}")
    }

    public func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        let val = text ?? ""
        if let json = try? JSONSerialization.data(withJSONObject: ["value": val]),
           let str = String(data: json, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "submit", str)
        }
        return true
    }
}

// MARK: - TextArea

public final class WeltTextArea: UITextView, UITextViewDelegate, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private let placeholderLabel = UILabel()
    private var suppressEmit = false

    public override init(frame: CGRect, textContainer: NSTextContainer?) {
        super.init(frame: frame, textContainer: textContainer)
        delegate = self
        font = .systemFont(ofSize: 16)
        textContainerInset = UIEdgeInsets(top: 10, left: 8, bottom: 10, right: 8)
        placeholderLabel.textColor = .placeholderText
        placeholderLabel.font = font
        placeholderLabel.numberOfLines = 0
        addSubview(placeholderLabel)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func setPlaceholder(_ text: String) {
        placeholderLabel.text = text
        placeholderLabel.isHidden = !(self.text ?? "").isEmpty
    }

    public func applyTextValue(_ value: String) {
        if text != value {
            suppressEmit = true
            text = value
            suppressEmit = false
        }
        placeholderLabel.isHidden = !value.isEmpty
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        placeholderLabel.font = font
        placeholderLabel.frame = CGRect(
            x: textContainerInset.left + 5,
            y: textContainerInset.top,
            width: max(0, bounds.width - textContainerInset.left - textContainerInset.right - 10),
            height: 22
        )
    }

    var maxLength: Int?

    public func textView(_ view: UITextView, shouldChangeTextIn range: NSRange, replacementText replacement: String) -> Bool {
        guard isEditable else { return false }
        let current = text ?? ""
        guard markedTextRange == nil, let prefix = clipped(replacement, keeping: current.utf16.count - range.length) else { return true }
        if !prefix.isEmpty || range.length > 0 {
            applyTextValue((current as NSString).replacingCharacters(in: range, with: prefix))
            placeCaret(range.location + prefix.utf16.count)
            textViewDidChange(self)
        }
        return false
    }

    public override func unmarkText() {
        super.unmarkText()
        if clipped(text ?? "") != nil { textViewDidChange(self) }
    }

    public func textViewDidChange(_ textView: UITextView) {
        guard !suppressEmit, isEditable else { return }
        if markedTextRange == nil, let limited = clipped(text ?? "") { applyTextValue(limited) }
        placeholderLabel.isHidden = !textView.text.isEmpty
        if let json = try? JSONSerialization.data(withJSONObject: ["value": textView.text ?? ""]),
           let str = String(data: json, encoding: .utf8) {
            weltEmit?(weltSlot, weltGen, "change", str)
        }
    }

    public func textViewDidBeginEditing(_ textView: UITextView) {
        weltEmit?(weltSlot, weltGen, "focus", "{}")
    }

    public func textViewDidEndEditing(_ textView: UITextView) {
        weltEmit?(weltSlot, weltGen, "blur", "{}")
    }
}

// MARK: - Switch

public final class WeltSwitch: UISwitch, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handleToggle), for: .valueChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    @objc private func handleToggle() {
        weltEmit?(weltSlot, weltGen, "change", "{\"value\":\(isOn ? "true" : "false")}")
    }
}

// MARK: - Slider

public final class WeltSlider: UISlider, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?
    public var stepValue: Float = 0

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handleSlide), for: .valueChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    @objc private func handleSlide() {
        var v = value
        if stepValue > 0 {
            v = (v / stepValue).rounded() * stepValue
            value = v
        }
        weltEmit?(weltSlot, weltGen, "change", "{\"value\":\(v)}")
    }
}

// MARK: - Button

public final class WeltButton: UIButton, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        addTarget(self, action: #selector(handlePress), for: .touchUpInside)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(title: String, variant: String, role: String?, symbol: String?, disabled: Bool, tint: UIColor?) {
        var config = WeltLiquidGlass.makeButtonConfiguration(variant: variant)
        config.title = title
        if let symbol, !symbol.isEmpty {
            config.image = UIImage(systemName: symbol)
            config.imagePadding = 6
        }
        if role == "destructive" {
            config.baseBackgroundColor = (variant == "filled" || variant == "primary") ? .systemRed : nil
            config.baseForegroundColor = (variant == "filled" || variant == "primary") ? .white : .systemRed
        } else if let tint {
            if variant == "filled" || variant == "primary" {
                config.baseBackgroundColor = tint
                config.baseForegroundColor = .white
            } else {
                config.baseForegroundColor = tint
            }
        }
        self.configuration = config
        self.isEnabled = !disabled
        self.accessibilityLabel = title
    }

    @objc private func handlePress() {
        weltEmit?(weltSlot, weltGen, "press", "{}")
    }
}

// MARK: - Picker (UISegmentedControl or UIButton + UIMenu)

public final class WeltPicker: UIView, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    private var options: [String] = []
    private var selectedIndex: Int = 0
    private var mode: String = "segmented"
    private var segmented: UISegmentedControl?
    private var menuButton: UIButton?

    public func configure(options: [String], selectedIndex: Int, mode: String, disabled: Bool = false) {
        let clamped = options.isEmpty ? -1 : max(-1, min(options.count - 1, selectedIndex))
        let selectionChanged = clamped != self.selectedIndex
        let modeChanged = self.mode != mode
        let optionsChanged = self.options != options
        self.options = options
        self.selectedIndex = clamped
        self.mode = mode

        if mode == "menu" {
            segmented?.isHidden = true
            let btn = menuButton ?? {
                let b = UIButton(type: .system)
                var cfg = UIButton.Configuration.gray()
                cfg.indicator = .popup
                b.configuration = cfg
                b.showsMenuAsPrimaryAction = true
                addSubview(b)
                return b
            }()
            btn.isHidden = false
            btn.isEnabled = !disabled && !options.isEmpty
            guard menuButton == nil || modeChanged || optionsChanged || selectionChanged else { return }
            menuButton = btn
            let actions = options.enumerated().map { idx, label in
                UIAction(title: label, state: idx == clamped ? .on : .off) { [weak self] _ in
                    guard let self else { return }
                    self.weltEmit?(self.weltSlot, self.weltGen, "change", weltJSON(["index": idx, "value": label]))
                }
            }
            btn.changesSelectionAsPrimaryAction = false
            btn.menu = actions.isEmpty ? nil : UIMenu(children: actions)
            if clamped >= 0 { btn.changesSelectionAsPrimaryAction = true }
            btn.configuration?.title = clamped < 0 ? options.first ?? "—" : options[clamped]
            btn.configuration?.baseForegroundColor = clamped < 0 ? .secondaryLabel : nil
        } else {
            menuButton?.isHidden = true
            if segmented == nil || modeChanged || optionsChanged {
                segmented?.removeFromSuperview()
                let seg = UISegmentedControl(items: options.isEmpty ? ["—"] : options)
                seg.addTarget(self, action: #selector(handleSegmentChanged(_:)), for: .valueChanged)
                addSubview(seg)
                segmented = seg
            }
            segmented?.isHidden = false
            segmented?.isEnabled = !disabled && !options.isEmpty
            segmented?.selectedSegmentIndex = clamped
        }
        setNeedsLayout()
    }

    public override func sizeThatFits(_ size: CGSize) -> CGSize {
        if mode == "menu" { return menuButton?.sizeThatFits(size) ?? .zero }
        return segmented?.intrinsicContentSize ?? .zero
    }

    @objc private func handleSegmentChanged(_ sender: UISegmentedControl) {
        let idx = sender.selectedSegmentIndex
        guard idx >= 0 && idx < options.count else { return }
        selectedIndex = idx
        weltEmit?(weltSlot, weltGen, "change", weltJSON(["index": idx, "value": options[idx]]))
    }

    public override func layoutSubviews() {
        super.layoutSubviews()
        segmented?.frame = bounds
        menuButton?.frame = bounds
    }
}

// MARK: - DatePicker

final class WeltDateControl: UIView, WeltNodeView {
    var weltSlot: UInt32 = 0
    var weltGen: UInt32 = 0
    var weltEmit: WeltEventEmitter?
    let picker = WeltDatePicker(frame: .zero)
    let choose = UIButton(type: .system)
    var onSizeChange: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        choose.configuration = .gray()
        choose.addTarget(self, action: #selector(selectDate), for: .touchUpInside)
        picker.weltEmit = { [weak self] _, _, name, payload in
            guard let self else { return }
            self.weltEmit?(self.weltSlot, self.weltGen, name, payload)
        }
        addSubview(picker)
        addSubview(choose)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    func configure(timestampMs: Double?, mode: String?, style: String?, disabled: Bool, min: Double?, max: Double?) {
        picker.minimumDate = nil
        picker.maximumDate = nil
        picker.configure(timestampMs: timestampMs, mode: mode, style: style)
        if let min, min.isFinite { picker.minimumDate = Date(timeIntervalSince1970: min / 1000) }
        if let max, max.isFinite, max >= (min ?? max) { picker.maximumDate = Date(timeIntervalSince1970: max / 1000) }
        picker.isEnabled = !disabled
        choose.isEnabled = !disabled
        choose.configuration?.title = datePrompts[mode ?? "date"] ?? datePrompts["date"]
        picker.isHidden = timestampMs == nil && picker.preferredDatePickerStyle == .compact
        choose.isHidden = !picker.isHidden
    }

    @objc func selectDate() {
        guard choose.isEnabled, !choose.isHidden else { return }
        var date = Date()
        if picker.datePickerMode == .time {
            let calendar = Calendar.current
            var parts = calendar.dateComponents([.hour,.minute], from: date)
            parts.year = 1970
            parts.month = 1
            parts.day = 1
            date = calendar.date(from: parts) ?? date
        }
        if let lower = picker.minimumDate { date = max(date, lower) }
        if let upper = picker.maximumDate { date = min(date, upper) }
        picker.date = date
        choose.isHidden = true
        picker.isHidden = false
        onSizeChange?()
        picker.handleDateChange()
    }

    override func sizeThatFits(_ size: CGSize) -> CGSize {
        choose.isHidden ? picker.sizeThatFits(size) : choose.sizeThatFits(size)
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        choose.frame = bounds
        picker.frame = bounds
    }
}

public final class WeltDatePicker: UIDatePicker, WeltNodeView {
    public var weltSlot: UInt32 = 0
    public var weltGen: UInt32 = 0
    public var weltEmit: WeltEventEmitter?

    public override init(frame: CGRect) {
        super.init(frame: frame)
        preferredDatePickerStyle = .compact
        datePickerMode = .date
        addTarget(self, action: #selector(handleDateChange), for: .valueChanged)
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public func configure(timestampMs: Double?, mode: String?, style: String?) {
        switch mode {
        case "time": datePickerMode = .time
        case "dateAndTime", "datetime": datePickerMode = .dateAndTime
        default: datePickerMode = .date
        }
        switch style {
        case "inline": preferredDatePickerStyle = .inline
        case "wheels": preferredDatePickerStyle = .wheels
        default: preferredDatePickerStyle = .compact
        }
        if let ts = timestampMs, ts.isFinite {
            let target = Date(timeIntervalSince1970: ts / 1000.0)
            if abs(date.timeIntervalSince(target)) > 0.5 {
                date = target
            }
        }
    }

    @objc fileprivate func handleDateChange() {
        let ms = date.timeIntervalSince1970 * 1000.0
        weltEmit?(weltSlot, weltGen, "change", "{\"timestamp\":\(ms)}")
    }
}
#endif
