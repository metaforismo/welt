#if canImport(UIKit)
import XCTest
import UIKit
import WeltProtocol
@testable import WeltHost

final class FieldTests: XCTestCase {
    static let keyboards: [String: UIKeyboardType] = [
        "default": .default, "email": .emailAddress, "email-address": .emailAddress,
        "number": .numberPad, "numeric": .numberPad, "decimal": .decimalPad,
        "phone": .phonePad, "url": .URL, "search": .webSearch,
    ]
    static let contents: [String: UITextContentType] = [
        "email": .emailAddress, "telephone": .telephoneNumber, "name": .name,
        "givenName": .givenName, "familyName": .familyName, "username": .username,
        "password": .password, "newPassword": .newPassword, "oneTimeCode": .oneTimeCode,
        "fullStreetAddress": .fullStreetAddress, "postalCode": .postalCode, "addressCity": .addressCity,
        "countryName": .countryName, "organizationName": .organizationName,
        "creditCardNumber": .creditCardNumber, "url": .URL,
    ]
    static let caps: [String: UITextAutocapitalizationType] = [
        "none": .none, "sentences": .sentences, "words": .words, "characters": .allCharacters,
    ]
    static let returns: [String: UIReturnKeyType] = [
        "done": .done, "search": .search, "next": .next, "go": .go, "send": .send,
    ]
    static let names = ["keyboardType","contentType","autocapitalize","autocorrect","returnKeyType","maxLength","readOnly","focused"]

    @MainActor func testFields() throws {
        for kind in [WeltElementKind.textField, .textArea] {
            let s = Screen()
            s.send(.props(1, [:], create: kind), .insert(1))
            let view = try s.view()
            let field = view as? WeltTextField
            let area = view as? WeltTextArea
            func check<T: Equatable>(_ name: String, _ value: WeltPropValue, _ expected: T, _ read: () -> T) {
                let initial = read()
                s.send(.props(1, [name: value]))
                XCTAssertEqual(read(), expected, "\(kind) \(name) \(value)")
                s.send(.props(1, [name: .null]))
                XCTAssertEqual(read(), initial, "\(kind) reset \(name)")
            }
            for (key, value) in Self.keyboards {
                check("keyboardType", .string(key), value) { field?.keyboardType ?? area!.keyboardType }
            }
            for (key, value) in Self.contents {
                check("contentType", .string(key), Optional(value)) { field?.textContentType ?? area?.textContentType }
            }
            for (key, value) in Self.caps {
                check("autocapitalize", .string(key), value) { field?.autocapitalizationType ?? area!.autocapitalizationType }
            }
            for (key, value) in Self.returns {
                check("returnKeyType", .string(key), value) { field?.returnKeyType ?? area!.returnKeyType }
            }
            for flag in [true,false] {
                check("autocorrect", .bool(flag), flag ? UITextAutocorrectionType.yes : .no) { field?.autocorrectionType ?? area!.autocorrectionType }
                check("autocorrect", .bool(flag), flag ? UITextSpellCheckingType.yes : .no) { field?.spellCheckingType ?? area!.spellCheckingType }
            }
            check("readOnly", .bool(true), true) { field?.readOnly ?? !area!.isEditable }
            check("maxLength", .int32(3), Optional(3)) { field?.maxLength ?? area?.maxLength }
            s.send(.props(1, ["maxLength": .int32(3)]))
            let paste = "a👩🏽‍🚀b"
            if let field {
                XCTAssertFalse(field.textField(field, shouldChangeCharactersIn: NSRange(location: 0, length: 0), replacementString: paste))
                XCTAssertEqual(field.text, "a")
            } else if let area {
                XCTAssertFalse(area.textView(area, shouldChangeTextIn: NSRange(location: 0, length: 0), replacementText: paste))
                XCTAssertEqual(area.text, "a")
            }
            // A paste in the middle that is cut short leaves the caret behind what was pasted.
            s.send(.props(1, ["maxLength": .int32(5), "value": .string("ab")]))
            let middle = NSRange(location: 1, length: 0)
            let input: any WeltInput = field ?? area!
            _ = field?.textField(field!, shouldChangeCharactersIn: middle, replacementString: "xyzw")
            _ = area?.textView(area!, shouldChangeTextIn: middle, replacementText: "xyzw")
            XCTAssertEqual(field?.text ?? area?.text, "axyzb")
            XCTAssertEqual(input.offset(from: input.beginningOfDocument, to: try XCTUnwrap(input.selectedTextRange).start), 4)
        }
    }
}
#endif
