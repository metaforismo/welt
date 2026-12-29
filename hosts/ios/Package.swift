// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "WeltHost",
    platforms: [
        .iOS(.v16),
        .macOS(.v13),
        .macCatalyst(.v16),
    ],
    products: [
        .library(name: "WeltProtocol", targets: ["WeltProtocol"]),
        .library(name: "WeltHost", targets: ["WeltHost"]),
    ],
    targets: [
        .binaryTarget(
            name: "CWeltLayout",
            path: "Frameworks/WeltLayout.xcframework"
        ),
        .target(
            name: "WeltProtocol",
            path: "Sources/WeltProtocol"
        ),
        .target(
            name: "WeltHost",
            dependencies: ["CWeltLayout", "WeltProtocol"],
            path: "Sources/WeltHost",
            linkerSettings: [.linkedLibrary("sqlite3")]
        ),
        .testTarget(
            name: "WeltHostTests",
            dependencies: ["WeltProtocol", "WeltHost", "CWeltLayout"],
            path: "Tests/WeltHostTests"
        ),
    ]
)
