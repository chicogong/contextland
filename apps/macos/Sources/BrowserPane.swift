import SwiftUI

struct BrowserPane: View {
  @ObservedObject var model: LibraryModel
  @FocusState private var searchFocus: Bool
  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      VStack(alignment: .leading, spacing: 8) {
        Text(model.title).font(.system(size: 23, weight: .semibold)).lineLimit(2)
        HStack(spacing: 6) {
          if let s = model.source {
            Image(systemName: s.symbol)
            Text(s.typeName)
            Text("·")
            Text("只读引用")
          } else {
            Image(systemName: "folder")
            Text("\(model.sources.count) 个来源")
          }
        }.font(.caption).foregroundStyle(.secondary)
        Picker("浏览视图", selection: $model.mode) {
          ForEach(SectionMode.allCases, id: \.self) { Text($0.rawValue).tag($0) }
        }.labelsHidden().pickerStyle(.segmented).padding(.top, 9)
      }.padding(.horizontal, 16).padding(.top, 19).padding(.bottom, 13)
      if let s = model.source, !s.error.isEmpty {
        Label(s.error, systemImage: "exclamationmark.circle").font(.caption).foregroundStyle(
          .orange
        ).padding(.horizontal, 16).padding(.bottom, 8)
      }
      switch model.mode {
      case .files, .timeline:
        queryBar
        Divider()
        documentList
      case .changes:
        Divider()
        changeList
      case .overview:
        Divider()
        overview
      }
      Divider()
      HStack(spacing: 6) {
        if model.searching { ProgressView().controlSize(.mini) }
        Text(status).lineLimit(2).font(.caption).foregroundStyle(.secondary)
          .accessibilityIdentifier("scope-status")
        Spacer(minLength: 0)
      }.padding(.horizontal, 14).padding(.vertical, 8)
    }
    .background(Color.pane)
    .onChange(of: model.query) { _, _ in model.scheduleSearch() }
    .onChange(of: model.kind) { _, _ in model.scheduleSearch() }
    .onChange(of: model.tag) { _, _ in model.scheduleSearch() }
    .onChange(of: model.folder) { _, _ in model.scheduleSearch() }
    .onChange(of: model.mode) { _, _ in model.scheduleSearch() }
    .onChange(of: model.focusRequest) { _, _ in
      model.mode = .files
      DispatchQueue.main.async { searchFocus = true }
    }
  }
  private var status: String {
    if !model.notice.isEmpty { return model.notice }
    if let t = model.source?.last { return "索引更新于 " + dateString(t, time: true) }
    return "\(model.sources.count) 个来源 · \(model.totalInScope) 份资料"
  }
  private var queryBar: some View {
    VStack(alignment: .leading, spacing: 10) {
      HStack(spacing: 7) {
        Image(systemName: "magnifyingglass").foregroundStyle(.secondary)
        TextField("搜索标题、正文或标签", text: $model.query).textFieldStyle(.plain).focused($searchFocus)
          .accessibilityLabel("搜索资料")
        if !model.query.isEmpty {
          Button {
            model.query = ""
          } label: {
            Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
          }.buttonStyle(.plain).accessibilityLabel("清除搜索")
        } else {
          Text("⌘F").font(.caption2).foregroundStyle(.tertiary)
        }
      }.padding(8).background(Color.primary.opacity(0.05), in: RoundedRectangle(cornerRadius: 7))
      HStack(spacing: 5) {
        filterMenu(
          model.kind.isEmpty ? "类型" : kindName(model.kind), icon: "line.3.horizontal.decrease",
          active: !model.kind.isEmpty
        ) {
          Button("全部类型") { model.kind = "" }
          ForEach(model.facets.kinds, id: \.kind) { k in
            Button("\(kindName(k.kind))（\(k.count)）") { model.kind = k.kind }
          }
        }
        filterMenu(model.tag.isEmpty ? "标签" : model.tag, icon: "tag", active: !model.tag.isEmpty) {
          Button("全部标签") { model.tag = "" }
          ForEach(model.facets.tags, id: \.self) { t in Button(t) { model.tag = t } }
        }
        filterMenu(
          model.folder.isEmpty ? "目录" : model.folder, icon: "folder", active: !model.folder.isEmpty
        ) {
          Button("全部目录") { model.folder = "" }
          ForEach(model.facets.folders, id: \.self) { f in Button(f) { model.folder = f } }
        }
        Spacer(minLength: 0)
        Text("\(model.total) 项").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
      }
    }.padding(.horizontal, 14).padding(.bottom, 12)
  }
  private func filterMenu<Items: View>(
    _ title: String, icon: String, active: Bool, @ViewBuilder items: () -> Items
  ) -> some View {
    Menu(content: items, label: { Label(title, systemImage: icon).lineLimit(1) }).menuStyle(
      .borderlessButton
    )
    .fixedSize(horizontal: false, vertical: true).font(.caption).foregroundStyle(
      active ? Color.land : .secondary)
  }
  @ViewBuilder private var documentList: some View {
    if model.rows.isEmpty {
      VStack(spacing: 0) {
        QuietState(
          icon: "doc.text.magnifyingglass", title: model.hasFilters ? "没有匹配的资料" : "此范围还没有资料",
          message: model.hasFilters ? "试试其他关键词，或清除筛选条件。" : "支持 Markdown、TXT、PDF 和 ContextLand 记录。")
        if model.hasFilters { Button("清除筛选条件") { model.clearFilters() }.padding(.bottom, 24) }
      }
    } else {
      List(selection: Binding(get: { model.selection }, set: { model.select($0) })) {
        if model.mode == .timeline {
          ForEach(timelineGroups, id: \.day) { group in
            Section(group.day) { ForEach(group.items) { r in row(r) } }
          }
        } else {
          ForEach(model.rows) { r in row(r) }
        }
        if model.rows.count < model.total {
          Button("载入更多（\(model.rows.count) / \(model.total)）") {
            Task { await model.loadRows(append: true) }
          }.disabled(model.searching)
        }
      }.listStyle(.inset).alternatingRowBackgrounds(.disabled)
    }
  }
  private typealias Group = (day: String, items: [DocumentRow])
  private var timelineGroups: [Group] {
    var result: [Group] = []
    for r in model.rows {
      let day = dateString(r.modified)
      if result.last?.day == day {
        result[result.count - 1].items.append(r)
      } else {
        result.append((day, [r]))
      }
    }
    return result
  }
  private func row(_ r: DocumentRow) -> some View {
    HStack(alignment: .top, spacing: 10) {
      Image(systemName: fileSymbol(r.kind)).font(.system(size: 15, weight: .medium)).frame(
        width: 28, height: 30
      )
      .background(Color.land.opacity(0.09), in: RoundedRectangle(cornerRadius: 6))
      .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 5) {
        Text(r.title).font(.system(size: 14, weight: .semibold)).lineLimit(1)
        Text(r.summary.isEmpty ? kindName(r.kind) : r.summary).font(.callout).foregroundStyle(
          .secondary
        ).lineLimit(2)
        HStack(spacing: 4) {
          Image(systemName: "folder").font(.system(size: 9))
          Text(
            model.sourceID == nil
              ? (model.sources.first(where: { $0.id == r.sid })?.name ?? r.rel) : r.rel
          )
          .font(.caption).lineLimit(1).truncationMode(.middle)
        }.foregroundStyle(.secondary)
      }
    }.padding(.vertical, 7).tag(r.id).accessibilityElement(children: .combine)
  }
  @ViewBuilder private var changeList: some View {
    if model.changes.isEmpty {
      QuietState(icon: "clock.arrow.circlepath", title: "暂无索引变更", message: "新增、修改和移除的资料会显示在这里。")
    } else {
      ScrollView {
        LazyVStack(alignment: .leading, spacing: 0) {
          ForEach(model.changes) { c in
            Button {
              if let id = c.doc { model.select(id) }
            } label: {
              HStack(alignment: .top, spacing: 9) {
                Image(systemName: c.symbol).foregroundStyle(Color.land)
                VStack(alignment: .leading, spacing: 5) {
                  Text(c.label + " · " + (c.rel as NSString).lastPathComponent).lineLimit(1)
                  Text(c.rel).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                  Text(dateString(c.time, time: true)).font(.caption2).foregroundStyle(.secondary)
                }
                Spacer()
              }.padding(12).contentShape(Rectangle())
            }.buttonStyle(.plain).disabled(c.doc == nil)
            Divider().padding(.leading, 12)
          }
        }
      }
    }
  }
  private var overview: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 18) {
        Text("资料分布").font(.headline)
        HStack(alignment: .firstTextBaseline) {
          Text("\(model.totalInScope)").font(.system(size: 36, weight: .medium, design: .rounded))
          Text("份资料").foregroundStyle(.secondary)
        }
        ForEach(model.facets.kinds, id: \.kind) { k in
          HStack {
            Label(kindName(k.kind), systemImage: fileSymbol(k.kind))
            Spacer()
            Text(String(k.count)).monospacedDigit()
          }
          GeometryReader { geo in
            Capsule().fill(Color.land.opacity(0.18)).overlay(alignment: .leading) {
              Capsule().fill(Color.land).frame(
                width: geo.size.width * CGFloat(k.count) / CGFloat(max(1, model.totalInScope)))
            }
          }
          .frame(height: 3).padding(.top, -10)
        }
        if let s = model.source {
          Divider()
          Text("来源信息").font(.headline)
          VStack(alignment: .leading, spacing: 6) {
            Text(s.isCloud ? "云端位置" : "本机路径").font(.caption).foregroundStyle(.secondary)
            Text(s.root).font(.callout).textSelection(.enabled)
          }
          Label(s.auto ? "自动更新已开启" : "手动刷新", systemImage: "arrow.triangle.2.circlepath")
          Button("来源设置…") { model.settingsSource = s }
        }
      }.padding(18).frame(maxWidth: .infinity, alignment: .leading)
    }
  }
}
