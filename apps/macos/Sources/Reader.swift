import AppKit
import PDFKit
import SwiftUI

struct Reader: View {
  @ObservedObject var model: LibraryModel
  @GestureState private var magnification: CGFloat = 1
  private var textOrImageZoom: Double { min(2, max(0.75, model.zoom * magnification)) }
  var body: some View {
    if let d = model.detail {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 8) {
          if !model.backStack.isEmpty {
            Button {
              model.goBack()
            } label: {
              Image(systemName: "chevron.backward")
            }.buttonStyle(.borderless).accessibilityLabel("返回上一份资料")
          }
          Image(systemName: fileSymbol(d.item.kind)).foregroundStyle(Color.accentColor)
          Text(kindName(d.item.kind)).font(.callout.weight(.medium))
          Spacer()
          if !d.item.metadataOnly && d.item.kind != "office" {
            Menu {
              Button("放大阅读") { model.setZoom(model.zoom + 0.25) }
              Button("缩小阅读") { model.setZoom(model.zoom - 0.25) }
              Button("实际大小") { model.setZoom(1) }
            } label: {
              Text(model.zoom, format: .percent.precision(.fractionLength(0))).monospacedDigit()
            }
            .menuStyle(.borderlessButton).fixedSize().accessibilityLabel("阅读缩放").accessibilityValue(
              Text(model.zoom, format: .percent)
            ).help("阅读缩放（⌘＋ / ⌘－）")
          }
          Button {
            model.copyReference(d)
          } label: {
            Image(systemName: "doc.on.doc")
          }.help("复制资料引用").accessibilityLabel("复制资料引用")
          Button("整理为上下文") { model.noteTarget = TagTarget(detail: d) }
          if !isCloud(d) {
            Button {
              Task { await model.reveal(d.item.id) }
            } label: {
              Image(systemName: "folder")
            }.help("在 Finder 中显示文件").accessibilityLabel("在 Finder 中显示文件")
          }
        }.buttonStyle(.borderless).padding(.horizontal, 22).padding(.vertical, 13)
        Divider()
        if isCloud(d) || model.originalURL(d) != nil {
          VStack(alignment: .leading, spacing: 8) {
            HStack {
              if let url = model.originalURL(d) { Button("打开云端原件") { model.openOriginal(url) } }
              if isCloud(d) && !d.item.metadataOnly {
                Button(downloadLabel(d)) {
                  Task { await model.readCloud(d) }
                }.disabled(model.readingCloud != nil)
              }
              if model.readingCloud == d.item.id { ProgressView().controlSize(.small) }
            }
            if isCloud(d) {
              Text(cloudStatus(d)).font(.caption)
                .foregroundStyle(.secondary)
            }
          }.padding(.horizontal, 22).padding(.vertical, 10)
          Divider()
        }
        if d.item.kind == "pdf", let file = d.file {
          VStack(alignment: .leading, spacing: 6) {
            Text(d.item.title).font(.title2.weight(.semibold))
            fileLine(d)
            if !d.item.warning.isEmpty {
              Text(d.item.warning).font(.caption).foregroundStyle(.secondary)
            }
          }.padding(.horizontal, 22).padding(.vertical, 12)
          PDFReader(path: file, version: d.item.modified, zoom: model.zoom).frame(
            maxWidth: .infinity, maxHeight: .infinity)
          tagsFooter(d)
        } else {
          ScrollView {
            VStack(alignment: .leading, spacing: 17) {
              Text(d.item.title).font(.title.bold())
                .textSelection(.enabled)
              fileLine(d)
              if !d.item.warning.isEmpty {
                Label(d.item.warning, systemImage: "info.circle").font(.callout).foregroundStyle(
                  .secondary)
              }
              if d.item.kind == "pdf" && !d.body.isEmpty {
                Label("原件离线 · 已缓存的文本", systemImage: "externaldrive.badge.exclamationmark").font(
                  .caption)
              }
              Divider()
              if d.item.metadataOnly && !isCloud(d) {
                Button("在 Finder 中显示原件", systemImage: "folder") {
                  Task { await model.reveal(d.item.id) }
                }
              } else if d.item.visualPreview, let file = d.file {
                NativeFilePreview(
                  path: file, stamp: d.stamp, isImage: d.item.kind == "image", zoom: textOrImageZoom
                )
              } else if d.item.visualPreview && !isCloud(d) && d.meta.onlineOnly != true {
                Text("原件暂时无法读取。请检查来源是否在线，再按 ⌘R 刷新。").foregroundStyle(.secondary)
              } else if ["markdown", "record"].contains(d.item.kind) {
                MarkdownBody(text: d.body, title: d.item.title, zoom: textOrImageZoom)
              } else if !d.body.isEmpty {
                Text(String(d.body.prefix(90000))).font(
                  .system(size: NSFont.systemFontSize * textOrImageZoom)
                ).lineSpacing(5).textSelection(
                  .enabled)
              }
              if d.body.count > 90000 && !isCloud(d) {
                Button("在 Finder 中查看完整文件") { Task { await model.reveal(d.item.id) } }
              }
              if d.meta.key != nil { metadata(d) }
              if !d.links.isEmpty { relations("这条记录引用的资料", d.links) }
              if !d.backlinks.isEmpty {
                relations("引用这份资料的记录", d.backlinks)
                if d.moreBacklinks { Text("已列出前 20 条。可用资料标识搜索更多记录。").font(.caption) }
              }
              tagsFooter(d).padding(.horizontal, -12)
            }.padding(.horizontal, 26).padding(.vertical, 24).frame(
              maxWidth: 790, alignment: .leading
            )
            .frame(maxWidth: .infinity, alignment: .leading)
          }.simultaneousGesture(
            MagnifyGesture().updating($magnification) { value, scale, _ in
              scale = value.magnification
            }
            .onEnded { model.setZoom(model.zoom * $0.magnification) },
            including: d.item.kind == "office" || d.item.metadataOnly ? .none : .all
          ).id(d.item.id)
        }
      }.frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading).background(
        Color.paper)
    } else {
      QuietState(icon: "text.book.closed", title: "选择一份资料", message: "正文、来源和关联记录会在这里显示。")
        .background(Color.paper)
    }
  }
  private func isCloud(_ d: Detail) -> Bool {
    model.sources.first(where: { $0.id == d.item.sid })?.isCloud == true
  }
  private func relations(_ title: String, _ items: [RelatedItem]) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      Divider()
      Text(title).font(.headline)
      ForEach(Array(items.enumerated()), id: \.offset) { _, link in
        Button {
          if let id = link.id { model.select(id, follow: true) }
        } label: {
          HStack {
            Image(systemName: "arrow.turn.down.right")
            VStack(alignment: .leading, spacing: 3) {
              Text(link.title)
              Text(link.key).font(.caption.monospaced()).foregroundStyle(.secondary)
            }
            Spacer()
            Image(systemName: "chevron.right").font(.caption)
          }.contentShape(Rectangle())
        }.buttonStyle(.plain).disabled(link.id == nil)
      }
    }
  }
  private func downloadLabel(_ d: Detail) -> String {
    if d.item.visualPreview { return d.file == nil ? "下载并预览" : "重新下载预览" }
    return d.meta.contentLoaded == true ? "重新读取正文" : "读取正文并索引"
  }
  private func cloudStatus(_ d: Detail) -> String {
    if d.item.metadataOnly { return "已索引名称和路径。此格式可打开云端原件查看。" }
    if d.item.visualPreview {
      return d.file == nil ? "已索引名称和路径。下载后可在此查看内容。" : "此版本已缓存，可离线预览。可按名称、路径或标签检索。"
    }
    return d.meta.contentLoaded == true ? "已缓存此版本的正文，可离线检索" : "已索引标题与路径"
  }
  private func fileLine(_ d: Detail) -> some View {
    VStack(alignment: .leading, spacing: 5) {
      HStack(spacing: 5) {
        Image(systemName: "folder")
        Text(model.sources.first(where: { $0.id == d.item.sid })?.name ?? "").lineLimit(1)
        Text("›")
        Text(d.item.rel).lineLimit(1).truncationMode(.middle)
      }
      let date = d.item.modified > 0 ? dateString(d.item.modified, time: true) : "修改时间未知"
      Text(
        date
          + (isCloud(d) && d.item.bytes == 0
            ? ""
            : "  ·  "
              + ByteCountFormatter.string(fromByteCount: Int64(d.item.bytes), countStyle: .file)))
      if let id = d.meta.driveID { Text("Drive ID  " + id).lineLimit(1).truncationMode(.middle) }
    }.font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
  }
  private func metadata(_ d: Detail) -> some View {
    VStack(alignment: .leading, spacing: 9) {
      Divider()
      Text(d.item.kind == "manifest" ? "原件信息" : "记录信息").font(.headline).padding(.vertical, 4)
      if let key = d.meta.key { info("标识", key) }
      if let level = d.meta.level {
        info(
          "可见级别",
          ["internal": "内部", "public": "公开", "private": "私有", "restricted": "受限"][level] ?? level)
      }
      if let type = d.meta.recordType { info("类别", type) }
      if let status = d.meta.status { info("状态", status == "active" ? "有效" : "已归档") }
      if let path = d.meta.objectKey { info("存储路径", path) }
      if let digest = d.meta.digest {
        info("SHA-256", digest)
        Button("校验并定位原件") { Task { await model.reveal(d.item.id, original: true) } }.padding(
          .top, 4)
      }
    }
  }
  private func info(_ name: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline, spacing: 8) {
      Text(name).foregroundStyle(.secondary).frame(width: 60, alignment: .leading)
      Text(value).textSelection(.enabled)
    }.font(.callout)
  }
  private func tagsFooter(_ d: Detail) -> some View {
    VStack(alignment: .leading, spacing: 7) {
      HStack {
        Label("标签", systemImage: "tag").font(.caption.weight(.semibold))
        Spacer()
        Button("编辑本机标签…") { model.tagsDocument = d }.font(.caption).buttonStyle(.borderless)
      }
      if !d.item.tags.isEmpty {
        Text(d.item.tags.map { "#" + $0 }.joined(separator: "    ")).font(.callout).foregroundStyle(
          Color.accentColor
        ).textSelection(.enabled)
      }
    }.padding(12)
  }
}
struct PDFReader: NSViewRepresentable {
  let path: String
  let version, zoom: Double
  class Coordinator {
    var path = ""
    var version: Double = -1
    var zoom = -1.0
  }
  func makeCoordinator() -> Coordinator { Coordinator() }
  func makeNSView(context: Context) -> PDFView {
    let view = PDFView()
    view.autoScales = true
    view.displayDirection = .vertical
    view.displayMode = .singlePageContinuous
    view.displaysPageBreaks = true
    return view
  }
  func updateNSView(_ view: PDFView, context: Context) {
    if context.coordinator.path != path || context.coordinator.version != version {
      context.coordinator.path = path
      context.coordinator.version = version
      view.document = PDFDocument(url: URL(fileURLWithPath: path))
      context.coordinator.zoom = -1
    }
    if context.coordinator.zoom != zoom {
      context.coordinator.zoom = zoom
      view.autoScales = true
      if zoom != 1 { view.scaleFactor = view.scaleFactorForSizeToFit * zoom }
    }
  }
}
