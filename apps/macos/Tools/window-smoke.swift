import AppKit
import ApplicationServices
import Foundation

struct Failure: LocalizedError {
  let message: String
  var errorDescription: String? { message }
}
func require(_ result: Bool, _ message: String) throws {
  if !result { throw Failure(message: message) }
}
func run(_ path: String, _ arguments: [String]) throws {
  let proc = Process()
  proc.executableURL = URL(fileURLWithPath: path)
  proc.arguments = arguments
  try proc.run()
  proc.waitUntilExit()
  try require(proc.terminationStatus == 0, "工具失败 · " + path)
}
func wait<T>(_ reason: String, _ get: () -> T?) throws -> T {
  let end = Date().addingTimeInterval(12)
  repeat {
    if let result = get() { return result }
    Thread.sleep(forTimeInterval: 0.12)
  } while Date() < end
  throw Failure(message: "等待超时 · " + reason)
}
func attr(_ e: AXUIElement, _ key: String) -> CFTypeRef? {
  var result: CFTypeRef?
  guard AXUIElementCopyAttributeValue(e, key as CFString, &result) == .success else { return nil }
  return result
}
func elements(_ root: AXUIElement) -> [AXUIElement] {
  var result = [root]
  for e in attr(root, "AXChildren") as? [AXUIElement] ?? [] {
    result.append(contentsOf: elements(e))
  }
  return result
}
func label(_ e: AXUIElement) -> String {
  ["AXTitle", "AXDescription", "AXValue", "AXIdentifier"].compactMap { attr(e, $0) as? String }
    .joined(separator: " ")
}
func test() throws {
  guard CommandLine.arguments.count >= 2 else {
    throw Failure(message: "用法 · swift window-smoke.swift /path/to/ContextLand.app [截图目录]")
  }
  try require(AXIsProcessTrusted(), "此窗口测试需要运行终端具有 macOS 辅助功能权限。")
  let fm = FileManager.default
  let bundle = URL(fileURLWithPath: CommandLine.arguments[1]).standardizedFileURL
  let tmp = fm.temporaryDirectory.appendingPathComponent("contextland-window-" + UUID().uuidString)
  try fm.createDirectory(at: tmp, withIntermediateDirectories: true)
  defer { try? fm.removeItem(at: tmp) }
  let existing = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier))
  try run(
    "/usr/bin/open",
    [
      "-n", "--env", "CONTEXTLAND_MAC_HOME=" + tmp.appendingPathComponent("state").path, "-a",
      bundle.path,
    ])
  let app: NSRunningApplication = try wait("启动独立应用实例") {
    NSWorkspace.shared.runningApplications.first {
      !existing.contains($0.processIdentifier)
        && $0.bundleURL?.standardizedFileURL.path == bundle.path
    }
  }
  defer {
    app.terminate()
    for _ in 0..<40 where !app.isTerminated { Thread.sleep(forTimeInterval: 0.05) }
  }
  let root = AXUIElementCreateApplication(app.processIdentifier)
  func all() -> [AXUIElement] {
    (attr(root, "AXWindows") as? [AXUIElement] ?? []).flatMap(elements)
  }
  func find(_ role: String, _ text: String) -> AXUIElement? {
    all().first { attr($0, "AXRole") as? String == role && label($0).contains(text) }
  }
  func expect(_ role: String, _ text: String) throws -> AXUIElement {
    try wait(text) { find(role, text) }
  }
  func press(_ role: String, _ text: String) throws {
    let e = try expect(role, text)
    try require(AXUIElementPerformAction(e, "AXPress" as CFString) == .success, "无法操作 · " + text)
  }
  func screenshot(_ name: String) throws {
    guard CommandLine.arguments.count > 2 else { return }
    let out = URL(fileURLWithPath: CommandLine.arguments[2])
    try fm.createDirectory(at: out, withIntermediateDirectories: true)
    let list =
      CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    guard
      let win = list.first(where: {
        ($0[kCGWindowOwnerPID as String] as? Int) == Int(app.processIdentifier)
          && ($0[kCGWindowLayer as String] as? Int) == 0
      }), let number = win[kCGWindowNumber as String] as? Int
    else { throw Failure(message: "找不到测试窗口") }
    try run(
      "/usr/sbin/screencapture",
      ["-x", "-o", "-l" + String(number), out.appendingPathComponent(name + ".png").path])
  }
  try press("AXButton", "浏览示例资料")
  _ = try expect("AXStaticText", "6 项")
  _ = try expect("AXStaticText", "rec_north_pier")
  Thread.sleep(forTimeInterval: 0.3)
  try screenshot("reader")
  print("PASS · 示例接入与 Markdown 记录预览")
  try press("AXButton", "src_field_log")
  _ = try expect("AXButton", "校验并定位原件")
  try press("AXButton", "返回上一份资料")
  _ = try expect("AXStaticText", "rec_north_pier")
  print("PASS · 从记录进入原件清单并返回")
  let search = try expect("AXTextField", "搜索资料")
  try require(
    AXUIElementSetAttributeValue(search, "AXFocused" as CFString, kCFBooleanTrue) == .success,
    "无法聚焦搜索框")
  app.activate(options: [.activateAllWindows])
  let keys = """
      on run argv
        tell application "System Events"
          if (unix id of (first application process whose frontmost is true)) is not ((item 1 of argv) as integer) then error "Test window inactive"
          keystroke "f" using command down
          delay 0.15
          keystroke "pdf"
          delay 0.25
          key code 36
        end tell
      end run
    """
  try run("/usr/bin/osascript", ["-e", keys, String(app.processIdentifier)])
  _ = try expect("AXStaticText", "1 项")
  let _: Bool = try wait("PDF 的两页预览") {
    all().filter { attr($0, "AXRole") as? String == "AXPage" }.count >= 2 ? true : nil
  }
  try screenshot("pdf")
  print("PASS · 实际搜索输入、命中列表和两页 PDFKit 预览")
  try press("AXButton", "清除搜索")
  _ = try expect("AXStaticText", "6 项")
  try press("AXRadioButton", "时间线")
  _ = try expect("AXHeading", "2026年6月8日")
  try press("AXRadioButton", "变更")
  _ = try expect("AXButton", "新增")
  try press("AXRadioButton", "概览")
  _ = try expect("AXStaticText", "资料分布")
  print("PASS · 时间线、变更和来源概览")
  try press("AXButton", "来源设置")
  try press("AXCheckBox", "检测文件变化并自动更新")
  try press("AXButton", "保存")
  _ = try expect("AXStaticText", "手动刷新")
  print("PASS · 来源设置写入并显示手动刷新")
}
do { try test() } catch {
  FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
  exit(1)
}
