import AppKit
import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate {
  func applicationDidFinishLaunching(_ notification: Notification) {
    NSApp.setActivationPolicy(.regular)
    NSApp.activate(ignoringOtherApps: true)
  }
  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}
@main struct ContextLandApp: App {
  @NSApplicationDelegateAdaptor(AppDelegate.self) var delegate
  @StateObject private var model = LibraryModel()
  var body: some Scene {
    Window("ContextLand", id: "library") {
      RootView(model: model)
        .environment(\.locale, Locale(identifier: "zh_CN"))
        .task { await model.start() }
        .onReceive(
          NotificationCenter.default.publisher(for: NSApplication.willTerminateNotification)
        ) { _ in model.stop() }
    }
    .defaultSize(width: 1160, height: 735)
    .commands {
      CommandGroup(replacing: .newItem) {
        Button("连接 Google Drive…") { model.showDrive = true }
        Button("添加文件夹…") { model.pickFolder() }.keyboardShortcut("o")
      }
      CommandMenu("资料库") {
        Button("搜索资料") { model.focusRequest += 1 }.keyboardShortcut("f")
        Button("刷新索引") { Task { await model.refresh() } }.keyboardShortcut("r").disabled(
          model.sources.isEmpty)
        Divider()
        Button("浏览示例资料") { Task { await model.sample() } }
      }
    }
  }
}

struct BrandMark: View {
  var size: CGFloat = 30
  var body: some View {
    if let url = Bundle.main.url(forResource: "Land", withExtension: "png"),
      let image = NSImage(contentsOf: url)
    {
      Image(nsImage: image).resizable().aspectRatio(contentMode: .fit).frame(
        width: size, height: size
      ).accessibilityHidden(true)
    }
  }
}
struct QuietState: View {
  let icon, title, message: String
  var body: some View {
    VStack(spacing: 12) {
      Image(systemName: icon).font(.system(size: 30, weight: .light)).foregroundStyle(Color.land)
      Text(title).font(.headline)
      if !message.isEmpty {
        Text(message).foregroundStyle(.secondary).multilineTextAlignment(.center).font(.callout)
          .lineSpacing(3)
      }
    }.padding(24).frame(maxWidth: .infinity, maxHeight: .infinity)
  }
}
struct RootView: View {
  @ObservedObject var model: LibraryModel
  var body: some View {
    GeometryReader { geo in
      HSplitView {
        Sidebar(model: model).frame(
          minWidth: 170, idealWidth: 205, maxWidth: max(185, min(255, geo.size.width * 0.18)))
        if model.disconnected {
          VStack(spacing: 16) {
            Label("索引连接已断开", systemImage: "externaldrive.badge.exclamationmark").font(.title3)
            Button("重新连接") { Task { await model.start() } }
          }.frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if model.sources.isEmpty {
          if model.connecting {
            ProgressView("正在读取资料库").frame(maxWidth: .infinity, maxHeight: .infinity)
          } else {
            Welcome(model: model)
          }
        } else {
          BrowserPane(model: model).frame(
            minWidth: 280, idealWidth: 330, maxWidth: max(290, min(480, geo.size.width * 0.31)))
          Reader(model: model).frame(minWidth: 345, maxWidth: .infinity)
        }
      }
    }
    .frame(minWidth: 855, minHeight: 505)
    .tint(.land)
    .toolbar {
      ToolbarItemGroup(placement: .primaryAction) {
        if model.sources.contains(where: { $0.busy }) || model.loadingSource {
          ProgressView().controlSize(.small).help("正在索引资料")
        }
        Menu {
          Button("连接 Google Drive…") { model.showDrive = true }
          Button("添加文件夹…") { model.pickFolder() }
        } label: {
          Label("添加来源", systemImage: "folder.badge.plus")
        }
        .help("添加资料来源（⌘O）").disabled(model.loadingSource || model.disconnected)
        Button {
          Task { await model.refresh() }
        } label: {
          Label("刷新索引", systemImage: "arrow.clockwise")
        }
        .help("刷新当前范围（⌘R）").disabled(
          model.sources.isEmpty || model.sources.contains(where: { $0.busy }))
        if let source = model.source {
          Button {
            model.settingsSource = source
          } label: {
            Label("来源设置", systemImage: "slider.horizontal.3")
          }.help("来源设置")
        }
      }
    }
    .sheet(isPresented: $model.showDrive) { GoogleDriveSheet(model: model) }
    .sheet(item: $model.noteTarget) { item in ContextNoteSheet(model: model, detail: item.detail) }
    .sheet(item: $model.settingsSource) { s in SettingsSheet(model: model, source: s) }
    .sheet(
      item: Binding(
        get: { model.tagsDocument.map { TagTarget(detail: $0) } },
        set: { if $0 == nil { model.tagsDocument = nil } })
    ) { target in TagsSheet(model: model, detail: target.detail) }
    .alert(
      "断开这个来源？",
      isPresented: Binding(get: { model.removal != nil }, set: { if !$0 { model.removal = nil } }),
      presenting: model.removal
    ) { s in
      Button("取消", role: .cancel) {}
      Button("断开来源", role: .destructive) { Task { await model.remove(s) } }
    } message: { s in
      Text("将清除「\(s.name)」在本机的索引和自定义标签。原文件仍保存在原目录。")
    }
    .alert(
      "操作未完成",
      isPresented: Binding(get: { model.error != nil }, set: { if !$0 { model.error = nil } })
    ) {
      Button("好") { model.error = nil }
    } message: {
      Text(model.error ?? "")
    }
  }
}
struct TagTarget: Identifiable {
  let detail: Detail
  var id: Int { detail.item.id }
}
struct Sidebar: View {
  @ObservedObject var model: LibraryModel
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      HStack(spacing: 10) {
        BrandMark(size: 31)
        Text("ContextLand").font(.system(size: 18, weight: .semibold, design: .rounded))
      }
      .padding(.horizontal, 16).padding(.vertical, 21)
      Text("资料库").font(.caption.weight(.semibold)).foregroundStyle(.secondary).padding(.leading, 18)
        .padding(.bottom, 7)
      nav("全部资料", "square.grid.2x2", model.sources.map(\.count).reduce(0, +), id: nil)
      HStack {
        Text("资料来源").font(.caption.weight(.semibold)).foregroundStyle(.secondary)
        Spacer()
        Menu {
          Button("连接 Google Drive…") { model.showDrive = true }
          Button("添加文件夹…") { model.pickFolder() }
        } label: {
          Image(systemName: "plus")
        }.menuStyle(.borderlessButton).fixedSize().accessibilityLabel("添加资料来源")
      }.padding(.horizontal, 18).padding(.top, 26).padding(.bottom, 8)
      Button {
        model.showDrive = true
      } label: {
        Label("连接 Google Drive", systemImage: "icloud").frame(
          maxWidth: .infinity, alignment: .leading
        ).padding(.horizontal, 9).padding(.vertical, 7).contentShape(Rectangle())
      }.buttonStyle(.plain).foregroundStyle(Color.land).padding(.horizontal, 8).padding(.bottom, 5)
        .disabled(model.connecting || model.disconnected)
      ScrollView {
        VStack(spacing: 3) {
          ForEach(model.sources) { s in
            nav(
              s.name, s.error.isEmpty ? s.symbol : "externaldrive.badge.exclamationmark", s.count,
              id: s.id
            )
            .contextMenu {
              Button("来源设置…") { model.settingsSource = s }
              Button("断开来源…", role: .destructive) { model.removal = s }
            }.help(s.error.isEmpty ? s.root : s.error)
          }
        }
      }
      Spacer(minLength: 10)
      Divider()
      HStack(spacing: 7) {
        Circle().fill(model.disconnected ? Color.orange : Color.land).frame(width: 7, height: 7)
        Text(model.disconnected ? "索引连接中断" : "本机资料库").font(.caption)
        Spacer()
        Image(systemName: "internaldrive").foregroundStyle(.tertiary).font(.caption)
      }.padding(15)
    }.background(.bar)
  }
  private func nav(_ text: String, _ icon: String, _ n: Int, id: String?) -> some View {
    let selected = model.sourceID == id
    return Button {
      model.chooseSource(id)
    } label: {
      HStack(spacing: 9) {
        Image(systemName: icon).frame(width: 18).foregroundStyle(
          selected ? Color.land : Color.secondary)
        Text(text).lineLimit(1)
        Spacer(minLength: 3)
        Text(String(n)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
      }.padding(.horizontal, 9).padding(.vertical, 8).contentShape(Rectangle())
    }.buttonStyle(.plain).background(
      selected ? Color.land.opacity(0.13) : Color.clear, in: RoundedRectangle(cornerRadius: 6)
    ).padding(.horizontal, 8)
  }
}
struct Welcome: View {
  @ObservedObject var model: LibraryModel
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      BrandMark(size: 68).padding(.bottom, 8)
      Text("连接第一个资料来源").font(.system(size: 30, weight: .semibold))
      Text("从 Google Drive 或本机找到原文，记下你的判断，保存为带出处的上下文。")
        .font(.body).foregroundStyle(.secondary).lineSpacing(4)
      HStack(spacing: 12) {
        Button("连接 Google Drive") { model.showDrive = true }.buttonStyle(.borderedProminent)
          .controlSize(.large)
        Button("添加文件夹…") { model.pickFolder() }.controlSize(.large)
        Button("浏览示例资料") { Task { await model.sample() } }.controlSize(.large)
      }.padding(.top, 7).disabled(model.loadingSource)
      if model.loadingSource { ProgressView("正在索引来源").controlSize(.small) }
    }.padding(38).frame(maxWidth: .infinity, maxHeight: .infinity).background(Color.paper)
  }
}
