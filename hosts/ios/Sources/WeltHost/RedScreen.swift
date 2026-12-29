#if canImport(UIKit)
import UIKit

/// Native UIKit development error overlay showing message, source file, line number, stack trace,
/// and Reload / Dismiss actions.
public final class WeltRedScreenViewController: UIViewController {
    private let error: WeltJSError
    private let onReload: (() -> Void)?
    private let onDismiss: (() -> Void)?

    public init(error: WeltJSError, onReload: (() -> Void)? = nil, onDismiss: (() -> Void)? = nil) {
        self.error = error
        self.onReload = onReload
        self.onDismiss = onDismiss
        super.init(nibName: nil, bundle: nil)
        modalPresentationStyle = .overFullScreen
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { nil }

    public override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = UIColor(red: 0.72, green: 0.11, blue: 0.11, alpha: 0.98)

        let stack = UIStackView()
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(stack)

        let header = UILabel()
        header.text = "Runtime Error"
        header.font = .boldSystemFont(ofSize: 22)
        header.textColor = .white
        header.accessibilityTraits = .header
        stack.addArrangedSubview(header)

        let locLabel = UILabel()
        let locationText = error.line > 0 ? "\(error.file):\(error.line):\(error.column)" : error.file
        locLabel.text = locationText
        locLabel.font = .monospacedSystemFont(ofSize: 13, weight: .semibold)
        locLabel.textColor = UIColor(white: 1.0, alpha: 0.9)
        locLabel.numberOfLines = 0
        locLabel.accessibilityIdentifier = "welt-redscreen-location"
        stack.addArrangedSubview(locLabel)

        let msgLabel = UILabel()
        msgLabel.text = error.message
        msgLabel.font = .systemFont(ofSize: 16, weight: .medium)
        msgLabel.textColor = .white
        msgLabel.numberOfLines = 0
        msgLabel.accessibilityIdentifier = "welt-redscreen-message"
        stack.addArrangedSubview(msgLabel)

        let traceView = UITextView()
        traceView.isEditable = false
        traceView.isSelectable = true
        traceView.backgroundColor = UIColor(white: 0.0, alpha: 0.25)
        traceView.textColor = UIColor(white: 0.95, alpha: 1.0)
        traceView.font = .monospacedSystemFont(ofSize: 12, weight: .regular)
        traceView.layer.cornerRadius = 8
        traceView.text = error.stack.isEmpty ? "No stack trace available." : error.stack
        traceView.accessibilityIdentifier = "welt-redscreen-stack"
        stack.addArrangedSubview(traceView)

        let buttons = UIStackView()
        buttons.axis = .horizontal
        buttons.spacing = 12
        buttons.distribution = .fillEqually

        let reloadBtn = UIButton(type: .system)
        reloadBtn.setTitle("Reload", for: .normal)
        reloadBtn.setTitleColor(.white, for: .normal)
        reloadBtn.backgroundColor = UIColor(white: 1.0, alpha: 0.2)
        reloadBtn.layer.cornerRadius = 8
        reloadBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        reloadBtn.addTarget(self, action: #selector(handleReload), for: .touchUpInside)

        let dismissBtn = UIButton(type: .system)
        dismissBtn.setTitle("Dismiss", for: .normal)
        dismissBtn.setTitleColor(.white, for: .normal)
        dismissBtn.backgroundColor = UIColor(white: 0.0, alpha: 0.3)
        dismissBtn.layer.cornerRadius = 8
        dismissBtn.heightAnchor.constraint(equalToConstant: 44).isActive = true
        dismissBtn.addTarget(self, action: #selector(handleDismiss), for: .touchUpInside)

        buttons.addArrangedSubview(reloadBtn)
        buttons.addArrangedSubview(dismissBtn)
        stack.addArrangedSubview(buttons)

        NSLayoutConstraint.activate([
            stack.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor, constant: -16),
        ])
    }

    @objc private func handleReload() {
        dismiss(animated: false) { [weak self] in
            self?.onReload?()
        }
    }

    @objc private func handleDismiss() {
        dismiss(animated: false) { [weak self] in
            self?.onDismiss?()
        }
    }
}
#endif
