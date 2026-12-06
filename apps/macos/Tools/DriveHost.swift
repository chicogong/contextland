import Darwin
import Foundation
import Security

struct LocalFile: Encodable {
  let onlineOnly: Bool
  let driveID: String?
}
func facts(_ path: String) -> LocalFile {
  var meta = stat()
  guard lstat(path, &meta) == 0 else { return LocalFile(onlineOnly: true, driveID: nil) }
  var id: String?
  for key in ["com.google.drivefs.item-id#S", "user.drive.id"] {
    var data = [UInt8](repeating: 0, count: 256)
    let n = getxattr(path, key, &data, data.count, 0, XATTR_NOFOLLOW)
    if n > 0, let raw = String(bytes: data.prefix(n), encoding: .utf8) {
      let s = raw.trimmingCharacters(
        in: CharacterSet.whitespacesAndNewlines.union(.controlCharacters))
      if s.range(of: "^[A-Za-z0-9_-]{1,256}$", options: .regularExpression) != nil {
        id = s
        break
      }
    }
  }
  return LocalFile(onlineOnly: (meta.st_flags & UInt32(SF_DATALESS)) != 0, driveID: id)
}
func configPassword() throws -> Data {
  let key: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "org.contextland.mac.drive",
    kSecAttrAccount as String: "config-encryption-v1",
  ]
  var query = key
  query[kSecReturnData as String] = true
  func lookup() -> (OSStatus, Data?) {
    var data: CFTypeRef?
    let s = SecItemCopyMatching(query as CFDictionary, &data)
    return (s, data as? Data)
  }
  let (status, existing) = lookup()
  if status == errSecSuccess, let existing { return existing }
  guard status == errSecItemNotFound else {
    throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
  }
  var random = [UInt8](repeating: 0, count: 32)
  guard SecRandomCopyBytes(kSecRandomDefault, random.count, &random) == errSecSuccess else {
    throw CocoaError(.fileWriteUnknown)
  }
  let secret = Data(Data(random).base64EncodedString().utf8)
  var add = key
  add[kSecValueData as String] = secret
  add[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
  let result = SecItemAdd(add as CFDictionary, nil)
  if result == errSecDuplicateItem, let prior = lookup().1 { return prior }
  guard result == errSecSuccess else {
    throw NSError(domain: NSOSStatusErrorDomain, code: Int(result))
  }
  return secret
}
do {
  if CommandLine.arguments.dropFirst().first == "files" {
    let paths = try JSONDecoder().decode(
      [String].self, from: FileHandle.standardInput.readDataToEndOfFile())
    FileHandle.standardOutput.write(try JSONEncoder().encode(paths.map(facts)))
  } else if CommandLine.arguments.count == 1 {
    FileHandle.standardOutput.write(try configPassword())
    FileHandle.standardOutput.write(Data([10]))
  } else {
    exit(2)
  }
} catch {
  FileHandle.standardError.write(Data("Drive helper unavailable.\n".utf8))
  exit(1)
}
