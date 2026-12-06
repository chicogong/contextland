import AppKit
import SwiftUI

@MainActor final class LibraryModel: ObservableObject {
  @Published var sources: [LibrarySource] = []
  @Published private(set) var place = LibraryPlace.home
  @Published var recordType = ""
  @Published var dropTargeted = false
  @Published var zoom = 1.0
  func setZoom(_ value: Double) { zoom = min(2, max(0.75, value)) }
  var sourceID: String? {
    if case .source(let id) = place { return id }
    return nil
  }
  var area: ResourceArea? {
    if case .area(let value) = place { return value }
    return nil
  }
  var scopedSources: [LibrarySource] {
    if let source { return [source] }
    if let area { return sources.filter { $0.area == area } }
    return sources
  }
  @Published var mode = SectionMode.files
  @Published var query = ""
  @Published var kind = ""
  @Published var tag = ""
  @Published var folder = ""
  @Published var rows: [DocumentRow] = []
  @Published var total = 0
  @Published var facets = Facets.empty
  @Published var changes: [Change] = []
  @Published var selection: Int?
  @Published var detail: Detail?
  @Published var backStack: [Int] = []
  @Published var searching = false
  @Published var connecting = true
  @Published var loadingSource = false
  @Published var disconnected = false
  @Published var error: String?
  @Published var notice = ""
  @Published var settingsSource: LibrarySource?
  @Published var tagsDocument: Detail?
  @Published var removal: LibrarySource?
  @Published var searchRequested = false
  @Published var showDrive = false
  @Published var noteTarget: TagTarget?
  @Published var readingCloud: Int?
  let bridge = Bridge()
  private var generation = 0, detailGeneration = 0, snapshotGeneration = 0
  private var searchTask: Task<Void, Never>?, changeTask: Task<Void, Never>?
  private var started = false
  var source: LibrarySource? { sources.first(where: { $0.id == sourceID }) }
  var title: String { place == .home ? "资料主页" : (source?.name ?? area?.title ?? "全部资料") }
  var totalInScope: Int { scopedSources.map(\.count).reduce(0, +) }
  var scope: [String: Any] {
    if let sourceID { return ["sid": sourceID] }
    if area != nil { return ["sids": scopedSources.map(\.id)] }
    return [:]
  }
  var hasFilters: Bool {
    !query.isEmpty || !recordType.isEmpty || !kind.isEmpty || !tag.isEmpty || !folder.isEmpty
  }
  func start() async {
    guard !started else { return }
    started = true
    connecting = true
    disconnected = false
    bridge.onChange = { [weak self] in self?.changed() }
    bridge.onDisconnect = { [weak self] msg in
      self?.disconnected = true
      self?.error = msg
      self?.started = false
    }
    do {
      try bridge.start()
      sources = try await bridge.call("library")
      await refreshScope()
      let _: Bool = try await bridge.call("start")
    } catch {
      self.error = error.localizedDescription
      disconnected = true
      started = false
    }
    connecting = false
  }
  func stop() { bridge.stop() }
  func chooseSource(_ id: String?) { navigate(id.map(LibraryPlace.source) ?? .all) }
  func navigate(
    _ destination: LibraryPlace, mode: SectionMode = .files, kind: String = "", record: String = "",
    selected: Int? = nil
  ) {
    generation += 1
    snapshotGeneration += 1
    detailGeneration += 1
    searchTask?.cancel()
    place = destination
    self.mode = mode
    clearFilters()
    self.kind = kind
    recordType = record
    rows = []
    total = 0
    detail = nil
    selection = selected
    backStack = []
    changes = []
    facets = .empty
    notice = ""
    Task { await refreshScope() }
  }
  func clearFilters() {
    recordType = ""
    query = ""
    kind = ""
    tag = ""
    folder = ""
  }
  func scheduleSearch() {
    generation += 1
    searchTask?.cancel()
    searchTask = Task {
      try? await Task.sleep(nanoseconds: 140_000_000)
      guard !Task.isCancelled else { return }
      await loadRows()
    }
  }
  func changed() {
    changeTask?.cancel()
    changeTask = Task {
      try? await Task.sleep(nanoseconds: 100_000_000)
      if !Task.isCancelled { await reload() }
    }
  }
  func reload() async {
    do {
      sources = try await bridge.call("library")
      if let id = sourceID, !sources.contains(where: { $0.id == id }) {
        chooseSource(nil)
        return
      }
      await refreshScope()
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  func refreshScope() async {
    snapshotGeneration += 1
    let request = snapshotGeneration
    let current = scope
    do {
      let next: Facets = try await bridge.call("facets", current)
      guard request == snapshotGeneration else { return }
      facets = next
      if !tag.isEmpty && !next.tags.contains(tag) { tag = "" }
      if !folder.isEmpty && !next.folders.contains(folder) { folder = "" }
      if !kind.isEmpty && !next.kinds.contains(where: { $0.kind == kind }) { kind = "" }
      if !recordType.isEmpty && !next.records.contains(where: { $0.kind == recordType }) {
        recordType = ""
      }
      await loadRows()
    } catch {
      if request == snapshotGeneration && !Task.isCancelled {
        self.error = error.localizedDescription
      }
    }
  }
  func loadRows(append: Bool = false) async {
    generation += 1
    let request = generation
    var args = scope
    args["query"] = query
    args["order"] = place == .home || mode == .timeline ? "time" : "title"
    if place == .home { args["limit"] = 5 }
    if !recordType.isEmpty { args["recordType"] = recordType }
    if !kind.isEmpty { args["kind"] = kind }
    if !tag.isEmpty { args["tag"] = tag }
    if !folder.isEmpty { args["folder"] = folder }
    args["offset"] = append ? rows.count : 0
    searching = true
    defer { if request == generation { searching = false } }
    do {
      if mode == .changes && place != .home {
        let history: [Change] = try await bridge.call("changes", scope)
        if request == generation { changes = history }
        return
      }
      if mode == .overview && place != .home { return }
      let page: PageResult = try await bridge.call("list", args)
      guard request == generation else { return }
      rows = append ? rows + page.rows : page.rows
      total = page.total
      if !append && place != .home {
        if let id = selection, rows.contains(where: { $0.id == id }) {
          await read(id)
        } else if mode == .files || mode == .timeline {
          select(rows.first?.id)
        }
      }
    } catch {
      if request == generation && !Task.isCancelled { self.error = error.localizedDescription }
    }
  }
  func select(_ id: Int?, follow: Bool = false) {
    if follow, let prior = selection, id != prior { backStack.append(prior) }
    if !follow { backStack = [] }
    selection = id
    detail = nil
    detailGeneration += 1
    if let id { Task { await read(id) } }
  }
  func goBack() {
    if let id = backStack.popLast() {
      selection = id
      detail = nil
      Task { await read(id) }
    }
  }
  private func read(_ id: Int) async {
    detailGeneration += 1
    let request = detailGeneration
    do {
      let item: Detail = try await bridge.call("detail", ["id": id])
      if request == detailGeneration && selection == id { detail = item }
    } catch {
      if request == detailGeneration && selection == id {
        detail = nil
        notice = error.localizedDescription
      }
    }
  }
  func acceptFolders(_ urls: [URL]) -> Bool {
    guard !disconnected && !loadingSource else { return false }
    let folders = urls.filter {
      $0.isFileURL && (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
    }
    guard !folders.isEmpty else {
      error = "请从 Finder 拖入要浏览的文件夹。"
      return false
    }
    let target = area ?? .unassigned
    Task { for folder in folders { await add(folder, area: target) } }
    return true
  }
  func pickFolder() {
    let panel = NSOpenPanel()
    panel.title = "添加资料来源"
    panel.prompt = "添加来源"
    panel.canChooseFiles = false
    panel.canChooseDirectories = true
    panel.allowsMultipleSelection = false
    if panel.runModal() == .OK, let url = panel.url { Task { await add(url) } }
  }
  func sample() async {
    guard let root = Bundle.main.resourceURL else { return }
    await add(root.appendingPathComponent("Demo"), name: "潮汐观测站（示例）", area: .work)
  }
  func add(_ url: URL, name: String? = nil, driveDesktop: Bool = false, area: ResourceArea? = nil)
    async
  {
    guard !loadingSource else { return }
    loadingSource = true
    defer { loadingSource = false }
    var params: [String: Any] = ["path": url.path, "driveDesktop": driveDesktop]
    params["name"] = name
    params["area"] = (area ?? self.area)?.rawValue
    do {
      let id: String = try await bridge.call("add", params)
      sources = try await bridge.call("library")
      chooseSource(id)
    } catch { self.error = error.localizedDescription }
  }
  func refresh() async {
    let ids = scopedSources.map(\.id)
    var added = 0
    var modified = 0
    var removed = 0
    do {
      var problems: [String] = []
      for id in ids {
        let result: ScanResult = try await bridge.call("refresh", ["sid": id])
        added += result.added
        modified += result.modified
        removed += result.removed
        if !result.error.isEmpty { problems.append(result.error) }
      }
      await reload()
      notice =
        problems.isEmpty
        ? "已刷新 · 新增 \(added)，修改 \(modified)，移除 \(removed)" : problems.joined(separator: " · ")
    } catch { self.error = error.localizedDescription }
  }
  func save(_ s: LibrarySource, name: String, area: ResourceArea, auto: Bool, excludes: [String])
    async -> Bool
  {
    do {
      let _: ScanResult = try await bridge.call(
        "settings",
        ["sid": s.id, "name": name, "area": area.rawValue, "auto": auto, "excludes": excludes])
      await reload()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  func remove(_ s: LibrarySource) async {
    do {
      let _: Bool = try await bridge.call("remove", ["sid": s.id])
      chooseSource(nil)
      await reload()
    } catch { self.error = error.localizedDescription }
  }
  func saveTags(_ id: Int, _ tags: [String]) async -> Bool {
    do {
      let _: Bool = try await bridge.call("tags", ["id": id, "tags": tags])
      await reload()
      return true
    } catch {
      self.error = error.localizedDescription
      return false
    }
  }
  func reveal(_ id: Int, original: Bool = false) async {
    do {
      let path: String = try await bridge.call("locate", ["id": id, "original": original])
      NSWorkspace.shared.activateFileViewerSelecting([URL(fileURLWithPath: path)])
    } catch { self.error = "无法定位文件。" + error.localizedDescription }
  }
  func readCloud(_ d: Detail) async {
    guard readingCloud == nil else { return }
    readingCloud = d.item.id
    defer { readingCloud = nil }
    do {
      let _: Bool = try await bridge.call("drive-read", ["id": d.item.id])
      await reload()
      notice = d.item.visualPreview ? "预览已缓存到本机" : "正文已加入本机搜索"
    } catch { self.error = error.localizedDescription }
  }
  func originalURL(_ d: Detail) -> URL? {
    guard let text = d.meta.webURL, let u = URLComponents(string: text), u.scheme == "https",
      u.user == nil, u.password == nil, u.port == nil,
      ["drive.google.com", "docs.google.com", "sheets.google.com", "slides.google.com"].contains(
        u.host?.lowercased() ?? "")
    else { return nil }
    return u.url
  }
  func openOriginal(_ url: URL) {
    if !NSWorkspace.shared.open(url) { error = "无法打开云端原件，请检查默认浏览器。" }
  }
  func copyReference(_ d: Detail) {
    let name = sources.first(where: { $0.id == d.item.sid })?.name ?? ""
    let ref = [
      name, d.item.rel, d.meta.key, originalURL(d)?.absoluteString, d.meta.driveID, d.meta.revision,
    ].compactMap { $0 }.joined(separator: " · ")
    NSPasteboard.general.clearContents()
    NSPasteboard.general.setString(ref, forType: .string)
    notice = "已复制资料引用"
  }
}
