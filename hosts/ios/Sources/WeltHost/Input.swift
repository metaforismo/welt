#if canImport(UIKit)
import UIKit

private let contentTypes: [String: UITextContentType] = [
    "email": .emailAddress, "telephone": .telephoneNumber, "name": .name,
    "givenName": .givenName, "familyName": .familyName, "username": .username,
    "password": .password, "newPassword": .newPassword, "oneTimeCode": .oneTimeCode,
    "fullStreetAddress": .fullStreetAddress, "postalCode": .postalCode, "addressCity": .addressCity,
    "countryName": .countryName, "organizationName": .organizationName,
    "creditCardNumber": .creditCardNumber, "url": .URL,
]

protocol WeltInput: UIView, UITextInput {
    var keyboardType: UIKeyboardType { get set }
    var returnKeyType: UIReturnKeyType { get set }
    var autocapitalizationType: UITextAutocapitalizationType { get set }
    var autocorrectionType: UITextAutocorrectionType { get set }
    var spellCheckingType: UITextSpellCheckingType { get set }
    var textContentType: UITextContentType! { get set }
    var maxLength: Int? { get set }
}

extension WeltTextField: WeltInput {}
extension WeltTextArea: WeltInput {}

extension WeltInput {
    func configureInput(keyboard: String?, caps: String?, correct: Bool?, content: String?,
                        submit: String?, limit: Int?) {
        let type: UIKeyboardType
        switch keyboard {
        case "email", "email-address": type = .emailAddress
        case "number", "numeric": type = .numberPad
        case "decimal": type = .decimalPad
        case "url": type = .URL
        case "phone": type = .phonePad
        case "search": type = .webSearch
        default: type = .default
        }
        let key: UIReturnKeyType
        switch submit {
        case "go": key = .go
        case "next": key = .next
        case "done": key = .done
        case "search": key = .search
        case "send": key = .send
        default: key = .default
        }
        let capitalization: UITextAutocapitalizationType
        switch caps {
        case "none": capitalization = .none
        case "words": capitalization = .words
        case "characters": capitalization = .allCharacters
        default: capitalization = .sentences
        }
        let correction: UITextAutocorrectionType = correct.map { $0 ? .yes : .no } ?? .default
        let spelling: UITextSpellCheckingType = correct.map { $0 ? .yes : .no } ?? .default
        let completion = content.flatMap { contentTypes[$0] }
        let reload = keyboardType != type
        if reload { keyboardType = type }
        if returnKeyType != key { returnKeyType = key }
        if autocapitalizationType != capitalization { autocapitalizationType = capitalization }
        if autocorrectionType != correction { autocorrectionType = correction }
        if spellCheckingType != spelling { spellCheckingType = spelling }
        if textContentType != completion { textContentType = completion }
        maxLength = limit.flatMap { $0 < 0 ? nil : $0 }
        if reload && isFirstResponder { reloadInputViews() }
    }

    // Setting the text moves the caret to the end. Someone who pastes in the middle goes on typing there.
    func placeCaret(_ offset: Int) {
        guard let place = position(from: beginningOfDocument, offset: offset) else { return }
        selectedTextRange = textRange(from: place, to: place)
    }

    // Reserve room for the untouched suffix before truncating a paste.
    func clipped(_ replacement: String, keeping units: Int = 0) -> String? {
        guard let limit = maxLength, replacement.utf16.count + units > limit else { return nil }
        var remaining = limit - units
        return String(replacement.prefix { character in
            remaining -= character.utf16.count
            return remaining >= 0
        })
    }
}
#endif
