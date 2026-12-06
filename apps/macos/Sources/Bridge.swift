import AppKit
import Foundation

struct BrowserError: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}
private struct RPCReply<T: Decodable>: Decodable {
  struct Failure: Decodable { let message: String }
  let result: T?
  let error: Failure?
}
@MainActor final class Bridge {
  private var process: Process?
  private var input: FileHandle?
  private var serial = 0
  private var awaiting: [Int: (Result<Data, Error>) -> Void] = [:]
  private var lastDiagnostic = ""
  var onChange: (() -> Void)?
  var onDisconnect: ((String) -> Void)?
  var connected: Bool { process?.isRunning == true }
  func start() throws {
    if connected { return }
    guard let bundle = Bundle.main.resourceURL else { throw BrowserError(message: "应用资源缺失。") }
    let contents = bundle.deletingLastPathComponent()
    let proc = Process()
    let provided = ProcessInfo.processInfo.environment["CONTEXTLAND_MAC_HOME"]
    let support = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[
      0
    ].appendingPathComponent("ContextLand/Browser")
    proc.executableURL = contents.appendingPathComponent("Helpers/node")
    proc.arguments = [
      "--disable-warning=ExperimentalWarning", bundle.appendingPathComponent("browser.cjs").path,
      provided ?? support.path, contents.appendingPathComponent("Helpers/pdf-text").path,
    ]
    proc.environment = [
      "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "HOME": NSHomeDirectory(), "LANG": "en_US.UTF-8",
      "TMPDIR": NSTemporaryDirectory(),
    ]
    for key in [
      "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
      "RCLONE_CONFIG", "RCLONE_CA_CERT", "XDG_CONFIG_HOME",
    ] {
      if let value = ProcessInfo.processInfo.environment[key] { proc.environment?[key] = value }
    }
    let stdin = Pipe()
    let stdout = Pipe()
    let stderr = Pipe()
    proc.standardInput = stdin
    proc.standardOutput = stdout
    proc.standardError = stderr
    try proc.run()
    process = proc
    input = stdin.fileHandleForWriting
    lastDiagnostic = ""
    let outputHandle = stdout.fileHandleForReading
    let errorHandle = stderr.fileHandleForReading
    DispatchQueue.global(qos: .utility).async {
      let data = errorHandle.readDataToEndOfFile()
      let message = String(decoding: data.suffix(2048), as: UTF8.self).trimmingCharacters(
        in: .whitespacesAndNewlines)
      Task { @MainActor in self.lastDiagnostic = message }
    }
    DispatchQueue.global(qos: .userInitiated).async {
      var buffer = Data()
      while true {
        let chunk = outputHandle.availableData
        if chunk.isEmpty { break }
        buffer.append(chunk)
        while let newline = buffer.firstIndex(of: 10) {
          let line = Data(buffer[..<newline])
          buffer.removeSubrange(...newline)
          guard let obj = try? JSONSerialization.jsonObject(with: line) as? [String: Any] else {
            continue
          }
          let id = obj["id"] as? Int
          let change = obj["method"] as? String == "changed"
          DispatchQueue.main.async {
            if let id {
              self.awaiting.removeValue(forKey: id)?(.success(line))
            } else if change {
              self.onChange?()
            }
          }
        }
      }
      DispatchQueue.main.async {
        guard self.process === proc else { return }
        let message = self.lastDiagnostic.isEmpty ? "本地索引进程已退出，可重新连接。" : self.lastDiagnostic
        self.input = nil
        self.process = nil
        let pending = self.awaiting
        self.awaiting.removeAll()
        for receive in pending.values { receive(.failure(BrowserError(message: message))) }
        self.onDisconnect?(message)
      }
    }
  }
  func call<T: Decodable>(_ method: String, _ params: [String: Any] = [:], as: T.Type = T.self)
    async throws -> T
  {
    guard let input, connected else { throw BrowserError(message: "本地索引尚未连接。") }
    serial += 1
    let id = serial
    var data = try JSONSerialization.data(withJSONObject: [
      "jsonrpc": "2.0", "id": id, "method": method, "params": params,
    ])
    data.append(10)
    let response: Data = try await withCheckedThrowingContinuation { continuation in
      awaiting[id] = { continuation.resume(with: $0) }
      do { try input.write(contentsOf: data) } catch {
        awaiting.removeValue(forKey: id)
        continuation.resume(throwing: error)
      }
    }
    let reply = try JSONDecoder().decode(RPCReply<T>.self, from: response)
    if let error = reply.error { throw BrowserError(message: error.message) }
    guard let result = reply.result else { throw BrowserError(message: "本地索引没有返回结果。") }
    return result
  }
  func stop() {
    try? input?.close()
    input = nil
  }
}
