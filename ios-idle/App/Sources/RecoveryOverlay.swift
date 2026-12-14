import UIKit

/// The app's own screen over the game while the page is (re)loading after a crash: dark, a
/// spinner and a line of text, so the player never looks at a black web view. After a few failed
/// reloads it shows a button that starts the game again from scratch (GameViewController).
final class RecoveryOverlay: UIView {
    private let spinner = UIActivityIndicatorView(style: .large)
    private let label = UILabel()
    private let button = UIButton(type: .system)
    var onRestart: (() -> Void)?

    override init(frame: CGRect) {
        super.init(frame: frame)
        backgroundColor = UIColor(white: 0.04, alpha: 1)
        spinner.color = .white
        label.textColor = UIColor(red: 1, green: 0.6, blue: 0.12, alpha: 1)
        label.font = .systemFont(ofSize: 16, weight: .semibold)
        label.textAlignment = .center
        label.numberOfLines = 0
        button.setTitle("Tap to restart the game", for: .normal)
        button.titleLabel?.font = .systemFont(ofSize: 17, weight: .semibold)
        button.setTitleColor(.white, for: .normal)
        button.backgroundColor = UIColor(red: 0.18, green: 0.42, blue: 0.18, alpha: 1)
        button.layer.cornerRadius = 8
        button.contentEdgeInsets = UIEdgeInsets(top: 12, left: 20, bottom: 12, right: 20)
        button.addTarget(self, action: #selector(restartTapped), for: .touchUpInside)
        let stack = UIStackView(arrangedSubviews: [spinner, label, button])
        stack.axis = .vertical
        stack.alignment = .center
        stack.spacing = 16
        stack.translatesAutoresizingMaskIntoConstraints = false
        addSubview(stack)
        NSLayoutConstraint.activate([
            stack.centerXAnchor.constraint(equalTo: centerXAnchor),
            stack.centerYAnchor.constraint(equalTo: centerYAnchor),
            stack.widthAnchor.constraint(lessThanOrEqualTo: widthAnchor, constant: -48),
        ])
        isHidden = true
    }

    required init?(coder: NSCoder) { fatalError("init(coder:) is not used") }

    /// The spinner and `text`, at once (no fade in: it covers a black screen).
    func showLoading(_ text: String) {
        layer.removeAllAnimations()
        alpha = 1
        isHidden = false
        label.text = text
        spinner.startAnimating()
        button.isHidden = true
        superview?.bringSubviewToFront(self)
    }

    /// The reloads didn't bring the game back: the player starts it again.
    func showRestart() {
        showLoading("The game didn't come back by itself.")
        spinner.stopAnimating()
        button.isHidden = false
    }

    func hide() {
        guard !isHidden else { return }
        UIView.animate(withDuration: 0.3, animations: { self.alpha = 0 }) { finished in
            guard finished else { return }
            self.isHidden = true
            self.alpha = 1
            self.spinner.stopAnimating()
        }
    }

    var isShowingRestart: Bool { !isHidden && !button.isHidden }

    @objc private func restartTapped() { onRestart?() }
}
