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
  let tmp = URL(fileURLWithPath: "/private/tmp", isDirectory: true).appendingPathComponent(
    "ContextLandWindow" + UUID().uuidString.replacingOccurrences(of: "-", with: ""))
  try fm.createDirectory(
    at: tmp, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
  defer { try? fm.removeItem(at: tmp) }
  let existing = Set(NSWorkspace.shared.runningApplications.map(\.processIdentifier))
  let useFixture = ProcessInfo.processInfo.environment["CONTEXTLAND_WINDOW_FIXTURE"] == "1"
  var launch = ["-n", "--env", "CONTEXTLAND_MAC_HOME=" + tmp.appendingPathComponent("state").path]
  if useFixture {
    for key in ["RCLONE_CONFIG", "RCLONE_CA_CERT", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY"] {
      guard let v = ProcessInfo.processInfo.environment[key] else {
        throw Failure(message: "缺少隔离测试环境")
      }
      launch += ["--env", key + "=" + v]
    }
  }
  try run("/usr/bin/open", launch + ["-a", bundle.path])
  let app: NSRunningApplication = try wait("启动独立应用实例") {
    NSWorkspace.shared.runningApplications.first {
      !existing.contains($0.processIdentifier)
        && $0.bundleURL?.standardizedFileURL.path == bundle.path
    }
  }
  defer {
    app.terminate()
    for _ in 0..<40 where !app.isTerminated { Thread.sleep(forTimeInterval: 0.05) }
    if !app.isTerminated { app.forceTerminate() }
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
  _ = try expect("AXButton", "连接 Google Drive")
  try screenshot("welcome")
  try press("AXButton", "连接 Google Drive")
  try press("AXRadioButton", "云端账号")
  _ = try expect("AXButton", "登录 Google 账号")
  _ = try expect("AXButton", "使用自有 OAuth 客户端")
  try press("AXButton", "关闭")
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
  func testKeys(_ script: String) throws {
    try require(
      NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
      "测试窗口未获得焦点")
    try run("/usr/bin/osascript", ["-e", "tell application \"System Events\" to " + script])
  }
  func goToFolder(_ directory: URL) throws {
    try testKeys("keystroke \"g\" using {command down, shift down}")
    let field = try expect("AXTextField", "PathTextField")
    try require(
      AXUIElementSetAttributeValue(field, "AXValue" as CFString, directory.path as CFString)
        == .success, "无法设置虚构测试路径")
    try testKeys("key code 124")
    try testKeys("keystroke \"/\"")
    Thread.sleep(forTimeInterval: 0.4)
    try testKeys("key code 36")
    let _: Bool = try wait("前往文件夹面板关闭") { find("AXSheet", "GoToWindow") == nil ? true : nil }
    Thread.sleep(forTimeInterval: 0.35)
    let ok = try expect("AXButton", "OKButton")
    try require(AXUIElementPerformAction(ok, "AXPress" as CFString) == .success, "无法提交虚构测试目录")
  }
  func openPanel(_ button: String, dir: URL) throws {
    let e = try expect("AXButton", button)
    DispatchQueue.global().async { _ = AXUIElementPerformAction(e, "AXPress" as CFString) }
    Thread.sleep(forTimeInterval: 0.85)
    try goToFolder(dir)
  }
  func typeText(_ field: AXUIElement, _ text: String) throws {
    try require(
      AXUIElementSetAttributeValue(field, "AXFocused" as CFString, kCFBooleanTrue) == .success,
      "无法聚焦摘记编辑器")
    try require(
      NSWorkspace.shared.frontmostApplication?.processIdentifier == app.processIdentifier,
      "测试窗口未获得焦点")
    let chars = Array(text.utf16)
    for down in [true, false] {
      guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: down) else {
        throw Failure(message: "无法生成测试输入")
      }
      event.keyboardSetUnicodeString(stringLength: chars.count, unicodeString: chars)
      event.post(tap: .cghidEventTap)
    }
  }
  let drive = tmp.appendingPathComponent("TidalDrive")
  let output = tmp.appendingPathComponent("Notes")
  try fm.createDirectory(at: drive, withIntermediateDirectories: true)
  try fm.createDirectory(at: output, withIntermediateDirectories: true)
  let original = drive.appendingPathComponent("现场交接.md")
  let quote = "观测员应在交班前核对两次读数。"
  try ("# 北堤观测交接\n\n" + quote + "\n").write(to: original, atomically: true, encoding: .utf8)
  try run("/usr/bin/xattr", ["-w", "user.drive.id", "FictionalTideStation", original.path])
  try press("AXButton", "连接 Google Drive")
  try press("AXRadioButton", "桌面同步目录")
  try openPanel("选择其他同步目录", dir: drive)
  _ = try expect("AXStaticText", "Google Drive 桌面目录")
  _ = try expect("AXButton", "打开云端原件")
  try screenshot("drive-reader")
  try press("AXButton", "整理为上下文")
  let conclusion = try expect("AXTextArea", "你的结论")
  try typeText(conclusion, "北堤使用同一套复核规则。")
  Thread.sleep(forTimeInterval: 0.25)
  try typeText(try expect("AXTextArea", "原文摘录"), quote)
  Thread.sleep(forTimeInterval: 0.25)
  try press("AXButton", "预览上下文")
  _ = try expect("AXStaticText", "FictionalTideStation")
  try screenshot("context")
  try openPanel("保存 Markdown", dir: output)
  let note: URL = try wait("Markdown 实际落盘") {
    (try? fm.contentsOfDirectory(at: output, includingPropertiesForKeys: nil))?.first(where: {
      $0.pathExtension == "md"
    })
  }
  let saved = try String(contentsOf: note, encoding: .utf8)
  try require(
    saved.contains("北堤使用同一套复核规则。") && saved.contains("> " + quote)
      && saved.contains("https://drive.google.com/open?id=FictionalTideStation"), "导出文件缺少判断、引文或原件链接"
  )
  print("PASS · 空库与侧栏 Drive 入口、云端登录选项、原生目录选择、Drive 原件链接、编辑与保存可追溯 Markdown")
  if useFixture {
    try press("AXButton", "连接 Google Drive")
    try press("AXRadioButton", "云端账号")
    try press("AXButton", "TidalFixture")
    try press("AXButton", "虚构北堤")
    _ = try expect("AXStaticText", "当前文件夹没有子目录")
    try screenshot("drive-connect")
    try press("AXButton", "连接此文件夹")
    _ = try expect("AXStaticText", "Google Drive 云端")
    _ = try expect("AXStaticText", "交接约定")
    try press("AXButton", "读取正文并索引")
    _ = try expect("AXStaticText", "已缓存此版本的正文")
    _ = try expect("AXStaticText", "值班人须二次核对")
    try screenshot("cloud-reader")
    try press("AXButton", "整理为上下文")
    let decision = "下一班继续使用北堤基准，交班前复核两次。"
    let evidence = "值班人须二次核对。"
    try typeText(try expect("AXTextArea", "你的结论"), decision)
    try typeText(try expect("AXTextArea", "原文摘录"), evidence)
    try press("AXButton", "预览上下文")
    _ = try expect("AXStaticText", "https://drive.google.com/open?id=DocFiction")
    _ = try expect("AXStaticText", decision)
    _ = try expect("AXStaticText", "> " + evidence)
    try screenshot("cloud-record")
    print("PASS · 在实际窗口从 Google 文档读取正文，核对结论、引文与原件链接")
  }

}
do { try test() } catch {
  FileHandle.standardError.write(Data((error.localizedDescription + "\n").utf8))
  exit(1)
}
