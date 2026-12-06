import SwiftUI

struct LibraryHome: View {
  @ObservedObject var model: LibraryModel
  var body: some View {
    ScrollView {
      VStack(alignment: .leading, spacing: 19) {
        HStack(spacing: 16) {
          BrandMark(size: 64)
          VStack(alignment: .leading, spacing: 4) {
            Text("我的资料").font(.largeTitle.bold())
            Text("原件留在本机、硬盘或 Drive，挑选有用的内容交给个人 Agent。")
              .foregroundStyle(.secondary)
          }
          Spacer()
        }
        HStack {
          Button("添加文件夹…", systemImage: "folder.badge.plus") { model.pickFolder() }
            .buttonStyle(.borderedProminent).keyboardShortcut("o")
          Button("连接 Google Drive", systemImage: "icloud") { model.showDrive = true }
          if model.sources.isEmpty { Button("浏览示例资料") { Task { await model.sample() } } }
        }.controlSize(.large).disabled(model.loadingSource)
        VStack(alignment: .leading, spacing: 10) {
          Text("资料分区").font(.title3.bold())
          ViewThatFits(in: .horizontal) {
            HStack(spacing: 12) { areaCards }
            LazyVGrid(columns: [GridItem(.flexible()), GridItem(.flexible())], spacing: 12) {
              areaCards
            }
          }
        }
        if model.sources.isEmpty {
          GroupBox {
            Label("把 Finder 中的文件夹拖到窗口，就能浏览里面的资料。", systemImage: "arrow.down.doc")
              .foregroundStyle(.secondary).frame(maxWidth: .infinity, alignment: .leading).padding(
                8)
          }
        } else {
          if !model.facets.kinds.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              Text("资料类型").font(.title3.bold())
              LazyVGrid(columns: [GridItem(.adaptive(minimum: 120), spacing: 8)], spacing: 6) {
                ForEach(model.facets.kinds, id: \.kind) { entry in
                  Button {
                    model.navigate(.all, kind: entry.kind)
                  } label: {
                    HStack {
                      Label(kindName(entry.kind), systemImage: fileSymbol(entry.kind))
                      Spacer()
                      Text(String(entry.count)).monospacedDigit().foregroundStyle(.secondary)
                    }.frame(maxWidth: .infinity)
                  }.accessibilityLabel("浏览" + kindName(entry.kind))
                }
              }
            }
          }
          if !model.facets.records.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
              Text("交给 Agent 的记录").font(.title3.bold())
              ViewThatFits {
                HStack { recordButtons }
                VStack(alignment: .leading) { recordButtons }
              }
            }
          }
          VStack(alignment: .leading, spacing: 9) {
            HStack {
              Text("最近更新").font(.title3.bold())
              Spacer()
              Button("查看全部") { model.navigate(.all, mode: .timeline) }.buttonStyle(.link)
            }
            ForEach(model.rows) { row in
              Divider()
              Button {
                model.navigate(.source(row.sid), mode: .timeline, selected: row.id)
              } label: {
                HStack(spacing: 12) {
                  Image(systemName: fileSymbol(row.kind)).foregroundStyle(.secondary).frame(
                    width: 23)
                  VStack(alignment: .leading, spacing: 3) {
                    Text(row.title).font(.body.weight(.medium)).lineLimit(1)
                    Text(
                      (model.sources.first { $0.id == row.sid }?.name ?? row.rel) + " · "
                        + kindName(row.kind)
                    ).font(.caption)
                      .foregroundStyle(.secondary)
                  }
                  Spacer()
                  Text(dateString(row.modified)).font(.caption).foregroundStyle(.secondary)
                }.padding(.vertical, 3).contentShape(Rectangle())
              }.buttonStyle(.plain)
            }
            if model.rows.isEmpty { Text("当前来源还没有可浏览的资料。").foregroundStyle(.secondary) }
          }
        }
      }.padding(30).frame(maxWidth: 1060, alignment: .leading).frame(maxWidth: .infinity)
    }.background(Color(nsColor: .windowBackgroundColor))
  }
  private var areaCards: some View {
    ForEach(ResourceArea.allCases.filter { $0 != .unassigned }, id: \.self) { area in
      let sources = model.sources.filter { $0.area == area }
      Button {
        model.navigate(.area(area))
      } label: {
        VStack(alignment: .leading, spacing: 10) {
          Image(systemName: area.symbol).font(.title2).foregroundStyle(area.color)
          Text(area.title).font(.headline)
          Text("\(sources.count) 个来源 · \(sources.reduce(0) { $0 + $1.count }) 项")
            .font(.caption).foregroundStyle(.secondary)
        }.frame(minWidth: 108, maxWidth: .infinity, alignment: .leading).padding(14)
          .background(.background, in: RoundedRectangle(cornerRadius: 10))
          .overlay { RoundedRectangle(cornerRadius: 10).strokeBorder(.quaternary) }
          .contentShape(Rectangle())
      }.buttonStyle(.plain).accessibilityLabel("浏览\(area.title)分区")
    }
  }
  @ViewBuilder private var recordButtons: some View {
    ForEach(model.facets.records, id: \.kind) { type in
      Button("\(recordName(type.kind)) · \(type.count)") {
        model.navigate(.all, kind: "record", record: type.kind)
      }
    }
  }
}
