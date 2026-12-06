import AppKit
import SwiftUI
import UniformTypeIdentifiers

struct DriveAccount: Decodable, Identifiable, Equatable {
  let name: String
  let managed: Bool
  var id: String { (managed ? "app/" : "local/") + name }
  var params: [String: Any] { ["name": name, "managed": managed] }
}
struct DriveMount: Decodable, Identifiable {
  let root, name: String
  var id: String { root }
}
struct DriveFolder: Decodable, Identifiable {
  let id, name: String
  let resourceKey: String?
}
private enum DriveMode: String, CaseIterable {
  case desktop = "桌面同步目录"
  case cloud = "云端账号"
}

@MainActor private final class DrivePanelModel: ObservableObject {
  @Published var mounts: [DriveMount] = []
  @Published var accounts: [DriveAccount] = []
  @Published var mode = DriveMode.desktop
  @Published var selected: DriveAccount?
  @Published var trail: [DriveFolder] = []
  @Published var folders: [DriveFolder] = []
  @Published var busy = false
  @Published var loginURL: URL?
  @Published var loggingIn = false
  @Published var listed = false
  @Published var error = ""
  private var ticket = 0
  func load(_ m: LibraryModel) async {
    do {
      mounts = try await m.bridge.call("drive-mounts")
      mode = mounts.isEmpty ? .cloud : .desktop
    } catch { self.error = error.localizedDescription }
    await loadAccounts(m)
  }
  func loadAccounts(_ m: LibraryModel) async {
    do { accounts = try await m.bridge.call("drive-accounts") } catch {
      self.error = error.localizedDescription
    }
  }
  func login(_ m: LibraryModel, custom: Bool) async {
    guard !loggingIn else { return }
    var args: [String: Any] = [:]
    if custom {
      let panel = NSOpenPanel()
      panel.title = "选择桌面应用 OAuth 客户端 JSON"
      panel.allowedContentTypes = [.json]
      panel.canChooseDirectories = false
      guard panel.runModal() == .OK, let url = panel.url else { return }
      args["clientFile"] = url.path
    }
    loggingIn = true
    error = ""
    let browser = Task {
      while !Task.isCancelled {
        try? await Task.sleep(nanoseconds: 300_000_000)
        guard !Task.isCancelled else { return }
        if let raw: String = try? await m.bridge.call("drive-auth-url"), let url = URL(string: raw),
          url.scheme == "http", url.host == "127.0.0.1", url.path == "/auth"
        {
          loginURL = url
          if !NSWorkspace.shared.open(url) { error = "请点击「打开授权页」继续登录。" }
          return
        }
      }
    }
    defer {
      browser.cancel()
      loginURL = nil
      loggingIn = false
    }
    do {
      let a: DriveAccount = try await m.bridge.call("drive-login", args)
      await loadAccounts(m)
      await open(a, m)
    } catch { self.error = error.localizedDescription }
  }
  func open(_ a: DriveAccount, _ m: LibraryModel) async {
    ticket += 1
    let n = ticket
    busy = true
    selected = a
    trail = []
    folders = []
    error = ""
    listed = false
    do {
      let id: String = try await m.bridge.call("drive-root", a.params)
      guard n == ticket else { return }
      trail = [DriveFolder(id: id, name: "连接根目录", resourceKey: nil)]
      await browse(m)
    } catch {
      if n == ticket {
        self.error = error.localizedDescription
        busy = false
      }
    }
  }
  func browse(_ m: LibraryModel) async {
    guard let a = selected, let parent = trail.last else { return }
    ticket += 1
    let n = ticket
    busy = true
    listed = false
    error = ""
    folders = []
    do {
      let rows: [DriveFolder] = try await m.bridge.call(
        "drive-folders", ["account": a.params, "parent": parent.id])
      if n == ticket {
        folders = rows
        listed = true
      }
    } catch { if n == ticket { self.error = error.localizedDescription } }
    if n == ticket { busy = false }
  }
  func back(_ m: LibraryModel) async {
    if trail.count > 1 {
      trail.removeLast()
      await browse(m)
    } else {
      ticket += 1
      selected = nil
      trail = []
      folders = []
      error = ""
      busy = false
      listed = false
    }
  }
  func connect(_ m: LibraryModel) async -> Bool {
    guard let a = selected, let root = trail.first, let f = trail.last, listed else { return false }
    busy = true
    error = ""
    defer { busy = false }
    var cloud: [String: Any] = ["account": a.params, "folder": f.id, "rootId": root.id]
    if trail.count > 1 { cloud["parent"] = trail[trail.count - 2].id }
    cloud["resourceKey"] = f.resourceKey
    do {
      let id: String = try await m.bridge.call(
        "drive-add",
        [
          "cloud": cloud,
          "area": (m.area ?? .unassigned).rawValue,
          "name": String((trail.count == 1 ? "Google Drive · " + a.name : f.name).prefix(120)),
        ])
      await m.reload()
      m.chooseSource(id)
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  func forget(_ a: DriveAccount, _ m: LibraryModel) async {
    do {
      let _: Bool = try await m.bridge.call("drive-forget", a.params)
      await loadAccounts(m)
    } catch { self.error = error.localizedDescription }
  }
}
struct GoogleDriveSheet: View {
  @ObservedObject var model: LibraryModel
  @StateObject private var panel = DrivePanelModel()
  @Environment(\.dismiss) private var dismiss
  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      Label("连接 Google Drive", systemImage: "externaldrive.badge.icloud").font(
        .title2.weight(.semibold))
      Picker("连接方式", selection: $panel.mode) {
        ForEach(DriveMode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
      }.pickerStyle(.segmented).labelsHidden().disabled(panel.loggingIn)
      if panel.mode == .desktop { desktop } else { cloud }
      Spacer(minLength: 0)
      if !panel.error.isEmpty && panel.mode == .cloud {
        Label(panel.error, systemImage: "exclamationmark.circle").font(.callout).foregroundStyle(
          .secondary
        ).fixedSize(horizontal: false, vertical: true)
      }
      Divider()
      HStack {
        if panel.busy || panel.loggingIn { ProgressView().controlSize(.small) }
        if panel.loggingIn {
          if let url = panel.loginURL {
            Button("打开授权页") { NSWorkspace.shared.open(url) }
          } else {
            Text("正在准备 Google 只读授权").font(.caption)
          }
        }
        Spacer()
        Button(panel.loggingIn ? "取消登录" : "关闭") {
          if panel.loggingIn {
            Task { let _: Bool? = try? await model.bridge.call("drive-cancel") }
          } else {
            dismiss()
          }
        }.keyboardShortcut(.cancelAction)
        if panel.mode == .cloud, panel.selected != nil {
          Button("连接此文件夹") { Task { if await panel.connect(model) { dismiss() } } }.buttonStyle(
            .borderedProminent
          ).disabled(!panel.listed || panel.busy)
        }
      }
    }.padding(22).frame(width: 510, height: 455).task { await panel.load(model) }
      .interactiveDismissDisabled(panel.loggingIn)
  }
  private func chooseDirectory(_ start: String?) {
    let picker = NSOpenPanel()
    picker.title = "选择 Google Drive 中的文件夹"
    picker.prompt = "连接这个文件夹"
    picker.canChooseFiles = false
    picker.canChooseDirectories = true
    picker.allowsMultipleSelection = false
    if let start { picker.directoryURL = URL(fileURLWithPath: start) }
    guard picker.runModal() == .OK, let url = picker.url else { return }
    if let start {
      let selected = url.resolvingSymlinksInPath().standardizedFileURL.path
      let base = URL(fileURLWithPath: start).resolvingSymlinksInPath().standardizedFileURL.path
      guard selected == base || selected.hasPrefix(base + "/") else {
        model.error = "请选择此 Google Drive 账号下的目录。自定义镜像可从「选择其他同步目录」连接。"
        return
      }
    }
    dismiss()
    Task { await model.add(url, driveDesktop: true) }
  }
  private var desktop: some View {
    VStack(alignment: .leading, spacing: 12) {
      Text("选择一个 Drive 目录。本机可用的正文进入索引，云端占位文件保留原件入口。").font(.callout).foregroundStyle(.secondary)
      if !panel.mounts.isEmpty {
        ForEach(panel.mounts) { d in
          HStack {
            Image(systemName: "externaldrive.connected.to.line.below").foregroundStyle(
              Color.accentColor)
            Text(d.name).lineLimit(1)
            Spacer()
            Button("选择文件夹…") { chooseDirectory(d.root) }
          }.padding(11).background(
            Color.accentColor.opacity(0.065), in: RoundedRectangle(cornerRadius: 8))
        }
      } else {
        Text("未检测到标准 Drive 挂载目录。可选择自定义镜像位置，也可切换到云端账号。").font(.callout)
      }
      Button("选择其他同步目录…") { chooseDirectory(nil) }
    }
  }
  @ViewBuilder private var cloud: some View {
    if let account = panel.selected {
      HStack {
        Button {
          Task { await panel.back(model) }
        } label: {
          Image(systemName: "chevron.left")
        }.accessibilityLabel("上一级")
        VStack(alignment: .leading) {
          Text(account.name).font(.headline)
          Text(panel.trail.map(\.name).joined(separator: " › ")).font(.caption).lineLimit(1)
            .truncationMode(.head)
        }
        Spacer()
        Button("重试") {
          Task {
            if panel.trail.isEmpty {
              await panel.open(account, model)
            } else {
              await panel.browse(model)
            }
          }
        }.disabled(panel.busy)
      }
      Text("只登记所选文件夹及其子目录。打开具体资料后可读取正文。").font(.caption).foregroundStyle(.secondary)
      ScrollView {
        VStack(alignment: .leading, spacing: 3) {
          ForEach(panel.folders) { f in
            Button {
              panel.trail.append(f)
              Task { await panel.browse(model) }
            } label: {
              HStack {
                Image(systemName: "folder")
                Text(f.name)
                Spacer()
                Image(systemName: "chevron.right").font(.caption)
              }.padding(8).contentShape(Rectangle())
            }.buttonStyle(.plain)
          }
          if panel.listed && panel.folders.isEmpty {
            Text("当前文件夹没有子目录").foregroundStyle(.secondary).padding(8)
          }
        }.frame(maxWidth: .infinity, alignment: .leading)
      }
    } else {
      Text("选择已授权的 Google Drive 连接，或登录另一个 Google 账号。").font(.callout).foregroundStyle(.secondary)
      ScrollView {
        VStack(alignment: .leading, spacing: 6) {
          ForEach(panel.accounts) { a in
            HStack {
              Button {
                Task { await panel.open(a, model) }
              } label: {
                HStack {
                  Image(systemName: "cloud")
                  VStack(alignment: .leading) {
                    Text(a.name)
                    Text(a.managed ? "本应用登录" : "本机 rclone 连接").font(.caption).foregroundStyle(
                      .secondary)
                  }
                  Spacer()
                  Image(systemName: "chevron.right").font(.caption)
                }.contentShape(Rectangle())
              }.buttonStyle(.plain)
              if a.managed {
                Menu {
                  Button("移除本机登录") { Task { await panel.forget(a, model) } }
                } label: {
                  Image(systemName: "ellipsis.circle")
                }.menuStyle(.borderlessButton).fixedSize()
              }
            }.padding(10).background(
              Color.accentColor.opacity(0.06), in: RoundedRectangle(cornerRadius: 7))
          }
        }
      }.frame(maxHeight: 145)
      HStack {
        Button("登录 Google 账号…") { Task { await panel.login(model, custom: false) } }.buttonStyle(
          .borderedProminent)
        Button("使用自有 OAuth 客户端…") { Task { await panel.login(model, custom: true) } }
      }
      Text("授权页使用 rclone 的 Google Drive 连接。新登录仅请求只读权限。").font(.caption).foregroundStyle(.secondary)
    }
  }
}
