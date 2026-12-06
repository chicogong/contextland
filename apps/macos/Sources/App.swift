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
      CommandMenu("阅读") {
        Button("放大阅读") { model.setZoom(model.zoom + 0.25) }.keyboardShortcut("=")
        Button("缩小阅读") { model.setZoom(model.zoom - 0.25) }.keyboardShortcut("-")
        Button("实际大小") { model.setZoom(1) }.keyboardShortcut("0")
      }
      CommandMenu("资料库") {
        Button("主页") { model.navigate(.home) }.keyboardShortcut("1")
        Button("全部资料") { model.navigate(.all) }.keyboardShortcut("2")
        Divider()
        Button("搜索资料") {
          if model.place == .home { model.navigate(.all) }
          model.searchRequested = true
        }.keyboardShortcut("f")
        Button("刷新索引") { Task { await model.refresh() } }.keyboardShortcut("r").disabled(
          model.sources.isEmpty)
        Divider()
        Button("浏览示例资料") { Task { await model.sample() } }
      }
    }
  }
}

struct BrandMark: View {
  let size: CGFloat
  var body: some View {
    Image(nsImage: NSApp.applicationIconImage).resizable().scaledToFit()
      .frame(width: size, height: size).accessibilityHidden(true)
  }
}
struct QuietState: View {
  let icon, title, message: String
  var body: some View {
    ContentUnavailableView(title, systemImage: icon, description: Text(message))
  }
}
struct RootView: View {
  @ObservedObject var model: LibraryModel
  var body: some View {
    NavigationSplitView {
      Sidebar(model: model).navigationSplitViewColumnWidth(min: 165, ideal: 205, max: 300)
    } detail: {
      if model.disconnected {
        ContentUnavailableView {
          Label("索引连接已断开", systemImage: "externaldrive.badge.exclamationmark")
        } actions: {
          Button("重新连接") { Task { await model.start() } }
        }
      } else if model.connecting {
        ProgressView("正在读取资料库")
      } else if model.place == .home {
        LibraryHome(model: model)
      } else {
        HSplitView {
          BrowserPane(model: model).frame(minWidth: 245, idealWidth: 310, maxWidth: 530)
          Reader(model: model).frame(minWidth: 300, maxWidth: .infinity)
        }
      }
    }
    .navigationTitle(model.title)
    .frame(minWidth: 770, minHeight: 500)
    .dropDestination(for: URL.self) { urls, _ in
      model.acceptFolders(urls)
    } isTargeted: {
      model.dropTargeted = $0
    }
    .overlay {
      if model.dropTargeted {
        RoundedRectangle(cornerRadius: 10).strokeBorder(.tint, lineWidth: 3).allowsHitTesting(false)
      }
    }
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
    List(
      selection: Binding<LibraryPlace?>(
        get: { model.place },
        set: {
          if let place = $0, place != model.place { model.navigate(place) }
        })
    ) {
      Section("资料库") {
        Label("主页", systemImage: "house.fill").tag(LibraryPlace.home)
        Label("全部资料", systemImage: "square.grid.2x2").badge(
          model.sources.reduce(0) { $0 + $1.count }
        ).tag(LibraryPlace.all)
      }
      Section("资料分区") {
        ForEach(ResourceArea.allCases, id: \.self) { area in
          Label(area.title, systemImage: area.symbol).tag(LibraryPlace.area(area))
        }
      }
      Section("资料来源") {
        ForEach(model.sources) { source in
          Label(
            source.name,
            systemImage: source.error.isEmpty ? source.symbol : "exclamationmark.circle"
          )
          .lineLimit(1).badge(source.count).tag(LibraryPlace.source(source.id))
          .help(source.error.isEmpty ? source.root : source.error)
          .contextMenu {
            Button("来源设置…") { model.settingsSource = source }
            Button("断开来源…", role: .destructive) { model.removal = source }
          }
        }
        Button {
          model.showDrive = true
        } label: {
          Label("连接 Google Drive", systemImage: "icloud")
        }
        .buttonStyle(.borderless).disabled(model.connecting || model.disconnected)
      }
    }.listStyle(.sidebar)
      .safeAreaInset(edge: .top, alignment: .leading) {
        HStack(spacing: 8) {
          BrandMark(size: 30)
          Text("ContextLand").font(.system(.headline, design: .rounded))
        }.padding(.horizontal, 14).padding(.vertical, 6)
      }
  }
}
