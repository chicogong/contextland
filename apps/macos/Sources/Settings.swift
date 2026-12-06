import SwiftUI

private func splitNames(_ text: String) -> [String] {
  var seen = Set<String>()
  return text.components(separatedBy: CharacterSet(charactersIn: ",，、\n")).map {
    $0.trimmingCharacters(in: .whitespacesAndNewlines)
  }.filter { !$0.isEmpty && seen.insert($0).inserted }
}
private final class SourceDraft: ObservableObject {
  @Published var name: String
  @Published var area: ResourceArea
  @Published var exclusions: String
  @Published var auto: Bool
  @Published var saving = false
  init(_ source: LibrarySource) {
    name = source.name
    area = source.area
    auto = source.auto
    exclusions = source.excludes.joined(separator: "，")
  }
}
private final class TagDraft: ObservableObject {
  @Published var text: String
  @Published var saving = false
  init(_ tags: [String]) { text = tags.joined(separator: "，") }
}
struct SettingsSheet: View {
  @ObservedObject var model: LibraryModel
  let source: LibrarySource
  @Environment(\.dismiss) var dismiss
  @StateObject private var form: SourceDraft
  init(model: LibraryModel, source: LibrarySource) {
    self.model = model
    self.source = source
    _form = StateObject(wrappedValue: SourceDraft(source))
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 15) {
      Text("来源设置").font(.title2.weight(.semibold))
      Text(source.root).font(.caption).foregroundStyle(.secondary).textSelection(.enabled)
      Divider()
      LabeledContent("来源名称") { TextField("名称", text: $form.name).frame(width: 255) }
      Picker("资料分区", selection: $form.area) {
        ForEach(ResourceArea.allCases, id: \.self) { Text($0.title).tag($0) }
      }
      LabeledContent("管理模式") { Label("只读引用", systemImage: "eye") }
      Toggle(source.isCloud ? "每 5 分钟检查云端变更" : "检测文件变化并自动更新", isOn: $form.auto)
      VStack(alignment: .leading, spacing: 5) {
        Text("排除目录名")
        TextField("例如：草稿，旧版", text: $form.exclusions)
        Text("多个名称用逗号分隔，匹配任意层级的同名目录。").font(.caption).foregroundStyle(.secondary)
      }
      Divider()
      HStack {
        Button("断开来源…", role: .destructive) {
          dismiss()
          DispatchQueue.main.async { model.removal = source }
        }
        Spacer()
        Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
        Button("保存") {
          form.saving = true
          Task {
            if await model.save(
              source, name: form.name, area: form.area, auto: form.auto,
              excludes: splitNames(form.exclusions))
            {
              dismiss()
            }
            form.saving = false
          }
        }
        .keyboardShortcut(.defaultAction).disabled(
          form.saving || form.name.trimmingCharacters(in: .whitespaces).isEmpty)
      }
    }.textFieldStyle(.roundedBorder).padding(24).frame(width: 440).interactiveDismissDisabled(
      form.saving)
  }
}
struct TagsSheet: View {
  @ObservedObject var model: LibraryModel
  let detail: Detail
  @Environment(\.dismiss) var dismiss
  @StateObject private var form: TagDraft
  init(model: LibraryModel, detail: Detail) {
    self.model = model
    self.detail = detail
    _form = StateObject(wrappedValue: TagDraft(detail.local))
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 13) {
      Text("编辑本机标签").font(.title2.weight(.semibold))
      Text(detail.item.title).foregroundStyle(.secondary)
      if !detail.intrinsic.isEmpty {
        Text("原文标签  " + detail.intrinsic.joined(separator: "、")).font(.callout)
      }
      TextField("多个标签用逗号分隔", text: $form.text).textFieldStyle(.roundedBorder)
      Text("本机标签保存在资料库中，原文标签随文件更新。").font(.caption).foregroundStyle(.secondary)
      HStack {
        Spacer()
        Button("取消") { dismiss() }.keyboardShortcut(.cancelAction)
        Button("保存") {
          form.saving = true
          Task {
            if await model.saveTags(detail.item.id, splitNames(form.text)) { dismiss() }
            form.saving = false
          }
        }.keyboardShortcut(.defaultAction).disabled(form.saving)
      }
    }.padding(24).frame(width: 420).interactiveDismissDisabled(form.saving)
  }
}
