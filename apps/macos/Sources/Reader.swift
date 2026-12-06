import AppKit
import PDFKit
import SwiftUI

struct Reader: View {
  @ObservedObject var model: LibraryModel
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
          Image(systemName: fileSymbol(d.item.kind)).foregroundStyle(Color.land)
          Text(kindName(d.item.kind)).font(.callout.weight(.medium))
          Spacer()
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
              if isCloud(d)
                && ["gdoc", "gsheet", "gslides", "pdf", "markdown", "text"].contains(d.item.kind)
              {
                Button(d.meta.contentLoaded == true ? "重新读取正文" : "读取正文并索引") {
                  Task { await model.readCloud(d) }
                }.disabled(model.readingCloud != nil)
              }
              if model.readingCloud == d.item.id { ProgressView().controlSize(.small) }
            }
            if isCloud(d) {
              Text(d.meta.contentLoaded == true ? "已缓存此版本的正文，可离线检索" : "已索引标题与路径").font(.caption)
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
          PDFReader(path: file, version: d.item.modified).frame(
            maxWidth: .infinity, maxHeight: .infinity)
          tagsFooter(d)
        } else {
          ScrollView {
            VStack(alignment: .leading, spacing: 17) {
              Text(d.item.title).font(.system(size: 29, weight: .semibold, design: .serif))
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
              if ["markdown", "record"].contains(d.item.kind) {
                MarkdownBody(text: d.body, title: d.item.title)
              } else if !d.body.isEmpty {
                Text(String(d.body.prefix(90000))).font(.body).lineSpacing(5).textSelection(
                  .enabled)
              }
              if d.body.count > 90000 && !isCloud(d) {
                Button("在 Finder 中查看完整文件") { Task { await model.reveal(d.item.id) } }
              }
              if d.meta.key != nil { metadata(d) }
              if !d.links.isEmpty {
                Divider()
                Text("关联资料").font(.headline)
                ForEach(d.links, id: \.key) { link in
                  Button {
                    if let id = link.id { model.select(id, follow: true) }
                  } label: {
                    HStack {
                      Image(systemName: "link")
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
              tagsFooter(d).padding(.horizontal, -12)
            }.padding(.horizontal, 26).padding(.vertical, 24).frame(
              maxWidth: 790, alignment: .leading
            )
            .frame(maxWidth: .infinity, alignment: .leading)
          }.id(d.item.id)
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
          Color.land
        ).textSelection(.enabled)
      }
    }.padding(12)
  }
}
struct PDFReader: NSViewRepresentable {
  let path: String
  let version: Double
  class Coordinator {
    var path = ""
    var version: Double = -1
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
      view.autoScales = true
    }
  }
}

private struct MarkdownBlock: Identifiable {
  let id: Int, style: String, text: String
}
struct MarkdownBody: View {
  private let blocks: [MarkdownBlock]
  init(text: String, title: String) {
    var parts: [MarkdownBlock] = []
    var paragraph: [String] = []
    var code: [String] = []
    var fence: String?
    func append(_ style: String, _ s: String) {
      parts.append(MarkdownBlock(id: parts.count, style: style, text: s))
    }
    func flush() {
      if !paragraph.isEmpty {
        append("body", paragraph.joined(separator: "\n"))
        paragraph = []
      }
    }
    for line in text.prefix(90000).components(separatedBy: .newlines) {
      let s = line.trimmingCharacters(in: .whitespaces)
      if let marker = fence {
        if s.hasPrefix(marker) {
          append("code", code.joined(separator: "\n"))
          code = []
          fence = nil
        } else {
          code.append(line)
        }
      } else if s.hasPrefix("```") || s.hasPrefix("~~~") {
        flush()
        fence = String(s.prefix(3))
      } else if s.isEmpty {
        flush()
      } else if s.hasPrefix("#"), let blank = s.firstIndex(of: " "),
        s[..<blank].allSatisfy({ $0 == "#" })
      {
        flush()
        let heading = String(s[s.index(after: blank)...])
        if !parts.isEmpty || heading != title { append("heading", heading) }
      } else if s.hasPrefix(">") {
        flush()
        append("quote", String(s.dropFirst()).trimmingCharacters(in: .whitespaces))
      } else if s.hasPrefix("- ") || s.hasPrefix("* ") || s.hasPrefix("+ ") {
        flush()
        append("bullet", String(s.dropFirst(2)))
      } else if s.range(of: #"^[0-9]+\.\s"#, options: .regularExpression) != nil {
        flush()
        append("body", s)
      } else if ["---", "***", "___"].contains(s) {
        flush()
        append("rule", "")
      } else {
        paragraph.append(line)
      }
    }
    flush()
    if fence != nil { append("code", code.joined(separator: "\n")) }
    blocks = parts
  }
  private func inline(_ s: String) -> Text {
    if let a = try? AttributedString(
      markdown: s, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
    {
      return Text(a)
    }
    return Text(s)
  }
  var body: some View {
    LazyVStack(alignment: .leading, spacing: 13) {
      ForEach(blocks) { b in
        switch b.style {
        case "heading": inline(b.text).font(.system(size: 18, weight: .semibold)).padding(.top, 6)
        case "bullet":
          HStack(alignment: .firstTextBaseline, spacing: 9) {
            Text("•").foregroundStyle(Color.land)
            inline(b.text)
          }
        case "quote":
          HStack(spacing: 12) {
            Rectangle().fill(Color.land.opacity(0.55)).frame(width: 3)
            inline(b.text).foregroundStyle(.secondary)
          }.fixedSize(horizontal: false, vertical: true)
        case "code":
          ScrollView(.horizontal) {
            Text(b.text).font(.system(.callout, design: .monospaced)).padding(10)
          }.background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 6))
        case "rule": Divider()
        default: inline(b.text)
        }
      }
    }.font(.system(size: 14)).lineSpacing(5).textSelection(.enabled).frame(
      maxWidth: .infinity, alignment: .leading)
  }
}
