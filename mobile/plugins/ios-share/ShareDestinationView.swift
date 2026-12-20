import UIKit

/// The share-destination UI only. The extension host owns accounts, receipt writes and completion.
final class ShareDestinationView: UIView {
  struct Folder {
    let id: String
    let title: String
    let emoji: String?
  }

  var onSelect: ((String?) -> Void)?
  var onClose: (() -> Void)?

  private let tintView = UIView()
  private let panel = UIView()
  private let scroller = UIScrollView()
  private let body = UIStackView()
  private let title = UILabel()
  private let status = UILabel()
  private let section = UILabel()
  private let folderRows = UIStackView()
  private let feedback = UILabel()
  private let feedbackIcon = UIImageView()
  private let feedbackRow = UIStackView()
  private let primary = Choice(symbol: "tray.and.arrow.down", accent: true)
  private var folderChoices: [Choice] = []
  private var isBusy = false
  private var didRequestSelection = false
  private var isReceived = false
  private var hasError = false
  private var didAppear = false

  private static let warm = UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 0.29, green: 0.22, blue: 0.11, alpha: 1)
      : UIColor(red: 1.0, green: 0.92, blue: 0.74, alpha: 1)
  }
  private static let warmInk = UIColor { traits in
    traits.userInterfaceStyle == .dark
      ? UIColor(red: 1.0, green: 0.79, blue: 0.39, alpha: 1)
      : UIColor(red: 0.38, green: 0.24, blue: 0.05, alpha: 1)
  }

  override init(frame: CGRect) {
    super.init(frame: frame)
    build()
    setFolders([], status: nil)
    setBusy(false)
  }

  required init?(coder: NSCoder) {
    fatalError("ShareDestinationView requires programmatic initialization")
  }

  func setFolders(_ folders: [Folder], status message: String?) {
    status.text = message
    status.isHidden = message?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ?? true

    for row in folderRows.arrangedSubviews {
      folderRows.removeArrangedSubview(row)
      row.removeFromSuperview()
    }
    folderChoices.removeAll()
    var seen = Set<String>()
    for folder in folders {
      let name = folder.title.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !folder.id.isEmpty, !name.isEmpty, seen.insert(folder.id).inserted else { continue }
      let row = Choice(symbol: "folder.fill", emoji: folder.emoji, accent: false)
      row.setText(name, accessibility: "\(name) 폴더에 담기")
      row.addAction(UIAction { [weak self] _ in self?.choose(folder.id) }, for: .touchUpInside)
      folderRows.addArrangedSubview(row)
      folderChoices.append(row)
      if folderChoices.count == 3 { break }
    }
    refresh()
  }

  func setBusy(_ busy: Bool) {
    isBusy = busy
    if !busy { didRequestSelection = false }
    refresh()
  }

  func showFeedback(_ message: String, isError: Bool) {
    hasError = isError
    feedback.text = message
    feedback.textColor = isError ? .label : .secondaryLabel
    feedbackIcon.image = UIImage(systemName: isError ? "exclamationmark.circle" : "checkmark.circle.fill")
    feedbackIcon.tintColor = isError ? .systemRed : Self.warmInk
    feedbackRow.isHidden = false
    if !isError {
      isReceived = true
      title.text = "접수했어요"
    }
    refresh()
    if window != nil {
      UIAccessibility.post(notification: .announcement, argument: message)
    }
  }

  override func accessibilityPerformEscape() -> Bool {
    guard let onClose else { return false }
    onClose()
    return true
  }

  override func didMoveToWindow() {
    super.didMoveToWindow()
    guard window != nil, !didAppear else { return }
    didAppear = true
    if !UIAccessibility.isReduceMotionEnabled {
      panel.transform = CGAffineTransform(translationX: 0, y: 12)
      UIView.animate(withDuration: 0.22, delay: 0, options: [.beginFromCurrentState, .curveEaseOut]) {
        self.panel.transform = .identity
      }
    }
    if UIAccessibility.isVoiceOverRunning {
      UIAccessibility.post(notification: .screenChanged, argument: title)
    }
  }

  private func choose(_ folderId: String?) {
    guard !isBusy, !didRequestSelection, !isReceived, let onSelect else { return }
    didRequestSelection = true
    hasError = false
    feedbackRow.isHidden = true
    refresh()
    onSelect(folderId)
  }

  private func refresh() {
    let locked = isBusy || didRequestSelection || isReceived
    let progress = locked && !hasError && !isReceived
    primary.setText(progress ? "접수하는 중…" : "그냥 담기", accessibility: nil)
    primary.isEnabled = !locked
    primary.isHidden = isReceived
    let showFolders = !folderChoices.isEmpty && !isReceived
    section.isHidden = !showFolders
    folderRows.isHidden = !showFolders
    if isReceived { status.isHidden = true }
    for row in folderChoices { row.isEnabled = !locked }
  }

  private func build() {
    backgroundColor = .clear
    accessibilityViewIsModal = true
    tintView.backgroundColor = UIColor.black.withAlphaComponent(0.32)
    tintView.isAccessibilityElement = false
    tintView.isUserInteractionEnabled = false
    addSubview(tintView)

    panel.backgroundColor = .systemBackground
    panel.layer.cornerRadius = 26
    panel.layer.cornerCurve = .continuous
    panel.clipsToBounds = true
    addSubview(panel)
    panel.addSubview(scroller)
    scroller.addSubview(body)

    tintView.translatesAutoresizingMaskIntoConstraints = false
    panel.translatesAutoresizingMaskIntoConstraints = false
    scroller.translatesAutoresizingMaskIntoConstraints = false
    body.translatesAutoresizingMaskIntoConstraints = false
    let safe = safeAreaLayoutGuide
    let panelWidth = panel.widthAnchor.constraint(equalTo: safe.widthAnchor, constant: -20)
    panelWidth.priority = UILayoutPriority(999)
    let contentHeight = scroller.heightAnchor.constraint(equalTo: scroller.contentLayoutGuide.heightAnchor)
    contentHeight.priority = UILayoutPriority(749)

    NSLayoutConstraint.activate([
      tintView.topAnchor.constraint(equalTo: topAnchor),
      tintView.leadingAnchor.constraint(equalTo: leadingAnchor),
      tintView.trailingAnchor.constraint(equalTo: trailingAnchor),
      tintView.bottomAnchor.constraint(equalTo: bottomAnchor),
      panel.centerXAnchor.constraint(equalTo: safe.centerXAnchor),
      panel.leadingAnchor.constraint(greaterThanOrEqualTo: safe.leadingAnchor, constant: 10),
      panel.trailingAnchor.constraint(lessThanOrEqualTo: safe.trailingAnchor, constant: -10),
      panel.widthAnchor.constraint(lessThanOrEqualToConstant: 480),
      panelWidth,
      panel.topAnchor.constraint(greaterThanOrEqualTo: safe.topAnchor, constant: 8),
      panel.bottomAnchor.constraint(equalTo: safe.bottomAnchor, constant: -8),

      scroller.topAnchor.constraint(equalTo: panel.topAnchor),
      scroller.bottomAnchor.constraint(equalTo: panel.bottomAnchor),
      scroller.leadingAnchor.constraint(equalTo: panel.leadingAnchor),
      scroller.trailingAnchor.constraint(equalTo: panel.trailingAnchor),
      contentHeight,

      body.leadingAnchor.constraint(equalTo: scroller.contentLayoutGuide.leadingAnchor, constant: 16),
      body.trailingAnchor.constraint(equalTo: scroller.contentLayoutGuide.trailingAnchor, constant: -16),
      body.topAnchor.constraint(equalTo: scroller.contentLayoutGuide.topAnchor, constant: 14),
      body.bottomAnchor.constraint(equalTo: scroller.contentLayoutGuide.bottomAnchor, constant: -16),
      body.widthAnchor.constraint(equalTo: scroller.frameLayoutGuide.widthAnchor, constant: -32),
    ])
    scroller.alwaysBounceVertical = false
    scroller.contentInsetAdjustmentBehavior = .never
    scroller.showsVerticalScrollIndicator = true
    body.axis = .vertical
    body.spacing = 10
    body.alignment = .fill

    let brand = UILabel()
    label(brand, style: .footnote, color: Self.warmInk)
    brand.text = "땅콩 · 공유하기"
    label(title, style: .title2, color: .label, weight: .bold)
    title.text = "어디에 담을까요?"
    title.accessibilityTraits.insert(.header)
    let headings = UIStackView(arrangedSubviews: [brand, title])
    headings.axis = .vertical
    headings.spacing = 3

    let close = UIButton(type: .system)
    close.setImage(UIImage(systemName: "xmark", withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)), for: .normal)
    close.tintColor = .secondaryLabel
    close.backgroundColor = .secondarySystemBackground
    close.layer.cornerRadius = 22
    close.accessibilityLabel = "공유 창 닫기"
    close.accessibilityIdentifier = "share-destination-close"
    close.addAction(UIAction { [weak self] _ in self?.onClose?() }, for: .touchUpInside)
    close.widthAnchor.constraint(equalToConstant: 44).isActive = true
    close.heightAnchor.constraint(equalToConstant: 44).isActive = true
    let header = UIStackView(arrangedSubviews: [headings, close])
    header.axis = .horizontal
    header.spacing = 10
    header.alignment = .top
    body.addArrangedSubview(header)

    label(status, style: .footnote, color: .secondaryLabel)
    status.isHidden = true
    body.addArrangedSubview(status)

    label(section, style: .footnote, color: .secondaryLabel, weight: .semibold)
    section.text = "폴더에 담기"
    section.accessibilityTraits.insert(.header)
    body.addArrangedSubview(section)
    folderRows.axis = .vertical
    folderRows.spacing = 6
    body.addArrangedSubview(folderRows)

    label(feedback, style: .footnote, color: .secondaryLabel)
    feedbackIcon.contentMode = .scaleAspectFit
    feedbackIcon.isAccessibilityElement = false
    feedbackIcon.widthAnchor.constraint(equalToConstant: 18).isActive = true
    feedbackIcon.heightAnchor.constraint(equalToConstant: 18).isActive = true
    feedbackRow.axis = .horizontal
    feedbackRow.alignment = .top
    feedbackRow.spacing = 7
    feedbackRow.addArrangedSubview(feedbackIcon)
    feedbackRow.addArrangedSubview(feedback)
    feedbackRow.isHidden = true
    body.addArrangedSubview(feedbackRow)

    primary.accessibilityIdentifier = "share-destination-default"
    primary.addAction(UIAction { [weak self] _ in self?.choose(nil) }, for: .touchUpInside)
    body.addArrangedSubview(primary)
  }

  private func label(_ target: UILabel, style: UIFont.TextStyle, color: UIColor, weight: UIFont.Weight = .regular) {
    let standardText = UITraitCollection(preferredContentSizeCategory: .large)
    let size = UIFontDescriptor.preferredFontDescriptor(withTextStyle: style, compatibleWith: standardText).pointSize
    target.font = UIFontMetrics(forTextStyle: style).scaledFont(for: UIFont.systemFont(ofSize: size, weight: weight))
    target.adjustsFontForContentSizeCategory = true
    target.numberOfLines = 0
    target.textColor = color
  }

  private final class Choice: UIControl {
    private let text = UILabel()
    init(symbol: String, emoji: String? = nil, accent: Bool) {
      super.init(frame: .zero)
      backgroundColor = accent ? ShareDestinationView.warm : .secondarySystemBackground
      layer.cornerRadius = accent ? 16 : 13
      layer.cornerCurve = .continuous
      isAccessibilityElement = true
      accessibilityTraits = .button

      let icon: UIView
      if let glyph = emoji?.trimmingCharacters(in: .whitespacesAndNewlines).first {
        let emojiLabel = UILabel()
        emojiLabel.text = String(glyph)
        emojiLabel.font = .systemFont(ofSize: 16)
        emojiLabel.textAlignment = .center
        icon = emojiLabel
      } else {
        let image = UIImageView(image: UIImage(systemName: symbol, withConfiguration: UIImage.SymbolConfiguration(pointSize: 17, weight: .semibold)))
        image.tintColor = ShareDestinationView.warmInk
        image.contentMode = .center
        icon = image
      }
      icon.isAccessibilityElement = false
      icon.widthAnchor.constraint(equalToConstant: 24).isActive = true
      icon.heightAnchor.constraint(equalToConstant: 24).isActive = true

      text.font = UIFontMetrics(forTextStyle: .body).scaledFont(for: UIFont.systemFont(ofSize: 16, weight: accent ? .bold : .semibold))
      text.adjustsFontForContentSizeCategory = true
      text.textColor = accent ? ShareDestinationView.warmInk : .label
      text.numberOfLines = 0
      text.isAccessibilityElement = false

      let stack = UIStackView(arrangedSubviews: [icon, text])
      stack.axis = .horizontal
      stack.spacing = 8
      stack.alignment = .center
      stack.isUserInteractionEnabled = false
      if !accent {
        let arrow = UIImageView(image: UIImage(systemName: "chevron.right", withConfiguration: UIImage.SymbolConfiguration(pointSize: 11, weight: .semibold)))
        arrow.tintColor = .tertiaryLabel
        arrow.setContentHuggingPriority(.required, for: .horizontal)
        arrow.isAccessibilityElement = false
        stack.addArrangedSubview(arrow)
      }
      stack.translatesAutoresizingMaskIntoConstraints = false
      addSubview(stack)
      NSLayoutConstraint.activate([
        heightAnchor.constraint(greaterThanOrEqualToConstant: accent ? 49 : 44),
        stack.leadingAnchor.constraint(equalTo: leadingAnchor, constant: 12),
        stack.trailingAnchor.constraint(equalTo: trailingAnchor, constant: -12),
        stack.topAnchor.constraint(equalTo: topAnchor, constant: 8),
        stack.bottomAnchor.constraint(equalTo: bottomAnchor, constant: -8),
      ])
    }

    required init?(coder: NSCoder) { fatalError("Choice requires programmatic initialization") }

    func setText(_ value: String, accessibility: String?) {
      text.text = value
      accessibilityLabel = accessibility ?? value
    }

    override func accessibilityActivate() -> Bool {
      guard isEnabled else { return false }
      sendActions(for: .touchUpInside)
      return true
    }

    override var isEnabled: Bool {
      didSet {
        if isEnabled { accessibilityTraits.remove(.notEnabled) }
        else { accessibilityTraits.insert(.notEnabled) }
        updateOpacity()
      }
    }

    override var isHighlighted: Bool {
      didSet { updateOpacity() }
    }

    private func updateOpacity() {
      alpha = !isEnabled ? 0.52 : (isHighlighted ? 0.76 : 1)
    }
  }
}
