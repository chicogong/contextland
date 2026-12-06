import AppKit
import SwiftUI
import UniformTypeIdentifiers

private final class NoteDraft: ObservableObject {
  let recordID = UUID().uuidString.lowercased()
  @Published var title: String
  @Published var conclusion = ""
  @Published var excerpt = ""
  @Published var preview = ""
  @Published var error = ""
  @Published var busy = false
  init(_ d: Detail) { title = d.item.title }
}
struct ContextNoteSheet: View {
  @ObservedObject var model: LibraryModel
  let detail: Detail
  @StateObject private var draft: NoteDraft
  @Environment(\.dismiss) var dismiss
  init(model: LibraryModel, detail: Detail) {
    self.model = model
    self.detail = detail
    _draft = StateObject(wrappedValue: NoteDraft(detail))
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Label("整理为上下文", systemImage: "square.and.pencil").font(.title2.bold())
      Text(detail.item.title + " · " + detail.item.rel).font(.caption).foregroundStyle(.secondary)
        .lineLimit(2)
      if draft.preview.isEmpty {
        TextField("记录标题", text: $draft.title).textFieldStyle(.roundedBorder)
        Text("你的结论").font(.headline)
        TextEditor(text: $draft.conclusion).font(.body).border(.quaternary).accessibilityLabel(
          "你的结论")
        HStack {
          Text("原文摘录（可选）").font(.headline)
          Spacer()
          if !detail.body.isEmpty {
            Menu("选取原文段落") {
              ForEach(
                Array(
                  detail.body.components(separatedBy: "\n").filter {
                    !$0.trimmingCharacters(in: .whitespaces).isEmpty
                  }.prefix(40).enumerated()), id: \.offset
              ) { _, line in
                Button(String(line.prefix(45))) { draft.excerpt = String(line.prefix(12000)) }
              }
            }.menuStyle(.borderlessButton).fixedSize()
          }
        }
        if detail.body.isEmpty {
          Text("这份资料没有已索引的正文。你可以写下看到的内容和自己的判断。")
            .font(.callout).foregroundStyle(.secondary)
        } else {
          TextEditor(text: $draft.excerpt).font(.callout).border(.quaternary).accessibilityLabel(
            "原文摘录")
        }
        Text("原件位置与索引版本将随记录保存。预览后可复制给 Agent 或保存为 Markdown。").font(.caption).foregroundStyle(
          .secondary)
      } else {
        ScrollView {
          Text(draft.preview).font(.system(.callout, design: .monospaced)).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading).padding(9)
        }.background(Color.pane)
      }
      if !draft.error.isEmpty { Text(draft.error).font(.callout).foregroundStyle(.red) }
      Divider()
      HStack {
        Button("关闭") { dismiss() }.keyboardShortcut(.cancelAction)
        Spacer()
        if draft.preview.isEmpty {
          Button("预览上下文") { Task { await generate("preview") } }.keyboardShortcut(.defaultAction)
            .disabled(
              draft.conclusion.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
                || draft.title.isEmpty || draft.busy)
        } else {
          Button("返回编辑") { draft.preview = "" }
          Button("复制给 Agent") { Task { await generate("copy") } }
          Button("保存 Markdown…") { Task { await generate("save") } }.keyboardShortcut(
            .defaultAction)
        }
      }
    }.padding(21).frame(width: 560, height: 525)
  }
  @MainActor private func generate(_ action: String) async {
    draft.error = ""
    draft.busy = true
    defer { draft.busy = false }
    do {
      let result: String = try await model.bridge.call(
        "context-note",
        [
          "id": detail.item.id, "sourceID": detail.item.sid, "stamp": detail.stamp,
          "title": draft.title, "conclusion": draft.conclusion, "excerpt": draft.excerpt,
          "recordID": draft.recordID,
        ])
      if action == "preview" {
        draft.preview = result
        return
      }
      if result != draft.preview {
        draft.preview = result
        draft.error = "记录信息已更新，请核对新的预览。"
        return
      }
      if action == "copy" {
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(result, forType: .string)
        model.notice = "已复制上下文记录"
        dismiss()
        return
      }
      let save = NSSavePanel()
      save.title = "保存上下文记录"
      save.allowedContentTypes = [UTType(filenameExtension: "md") ?? .plainText]
      save.canCreateDirectories = true
      if let source = model.sources.first(where: {
        $0.id == detail.item.sid && $0.kind == "contextland"
      }) {
        let root = URL(fileURLWithPath: source.root, isDirectory: true).standardizedFileURL
        let records = root.appendingPathComponent("records", isDirectory: true)
        let values = try? records.resourceValues(forKeys: [
          .isDirectoryKey, .isSymbolicLinkKey, .isWritableKey,
        ])
        if root.path
          != Bundle.main.resourceURL?.appendingPathComponent("Demo").standardizedFileURL.path,
          values?.isDirectory == true, values?.isSymbolicLink == false, values?.isWritable == true
        {
          save.directoryURL = records
        }
      }
      save.nameFieldStringValue =
        String(
          draft.title.replacingOccurrences(of: "/", with: "／").replacingOccurrences(
            of: ":", with: "："
          ).prefix(72)) + ".md"
      if save.runModal() == .OK, let url = save.url {
        try Data(result.utf8).write(to: url, options: .atomic)
        model.notice = "已保存 " + url.lastPathComponent
        dismiss()
      }
    } catch { draft.error = error.localizedDescription }
  }
}
