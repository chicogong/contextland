import Foundation
import SwiftUI

struct LibrarySource: Decodable, Identifiable, Equatable {
  let id, name, kind, root: String
  let area: ResourceArea
  let provider: String?
  var isCloud: Bool { provider == "drive-cloud" }
  let auto: Bool
  let excludes: [String]
  let count: Int
  let last: Double?
  let error: String
  let busy: Bool
  var typeName: String {
    if isCloud { return "Google Drive 云端" }
    if provider == "drive-desktop" { return "Google Drive 桌面目录" }
    switch kind {
    case "git": return "Git 工作树"
    case "contextland": return "ContextLand 工作区"
    default: return "本地文件夹"
    }
  }
  var symbol: String {
    if provider != nil { return "externaldrive.badge.icloud" }
    switch kind {
    case "git": return "point.3.connected.trianglepath.dotted"
    case "contextland": return "square.3.layers.3d"
    default: return "folder"
    }
  }
}
struct DocumentRow: Decodable, Identifiable, Equatable {
  let id: Int
  let sid, rel, title, kind, summary: String
  let modified: Double
  let bytes: Int
  let tags: [String]
  let warning: String
  var metadataOnly: Bool { ["drivefile", "file", "video", "audio", "archive"].contains(kind) }
  var visualPreview: Bool { kind == "image" || kind == "office" }
}
struct PageResult: Decodable {
  let rows: [DocumentRow]
  let total: Int
}
struct KindCount: Decodable {
  let kind: String
  let count: Int
}
struct Facets: Decodable {
  let tags, folders: [String]
  let kinds, records: [KindCount]
  static let empty = Facets(tags: [], folders: [], kinds: [], records: [])
}
struct Meta: Decodable {
  let key, level, recordType, status, objectKey, digest: String?
  let driveID, webURL, revision: String?
  let contentLoaded, onlineOnly: Bool?
}
struct RelatedItem: Decodable {
  let key, title: String
  let id: Int?
}
struct Detail: Decodable {
  let item: DocumentRow
  let body, stamp: String
  let intrinsic, local: [String]
  let meta: Meta
  let links, backlinks: [RelatedItem]
  let moreBacklinks: Bool
  let file: String?
}
struct Change: Decodable, Identifiable {
  let id: Int
  let sid, rel, action: String
  let time: Double
  let doc: Int?
  var label: String {
    switch action {
    case "added": return "新增"
    case "modified": return "修改"
    default: return "移除"
    }
  }
  var symbol: String {
    switch action {
    case "added": return "plus.circle"
    case "modified": return "pencil.circle"
    default: return "minus.circle"
    }
  }
}
struct ScanResult: Decodable {
  let added, modified, removed, reused: Int
  let error: String
}
enum SectionMode: String, CaseIterable {
  case files = "资料"
  case timeline = "时间线"
  case changes = "变更"
  case overview = "概览"
}
func kindName(_ kind: String) -> String {
  [
    "video": "视频", "audio": "音频", "archive": "压缩包", "markdown": "Markdown", "pdf": "PDF",
    "text": "纯文本", "record": "上下文记录", "manifest": "原件清单",
    "entity": "实体", "gdoc": "Google 文档", "gsheet": "Google 表格", "gslides": "Google 幻灯片",
    "drivefile": "其他 Drive 文件", "file": "其他本机文件", "image": "图片", "office": "Office 文档",
  ][kind] ?? kind
}
func fileSymbol(_ kind: String) -> String {
  [
    "video": "film", "audio": "waveform", "archive": "archivebox", "markdown": "doc.text",
    "pdf": "doc.richtext", "text": "doc.plaintext",
    "gdoc": "doc.text", "gsheet": "tablecells", "gslides": "play.rectangle", "drivefile": "doc",
    "record": "text.book.closed", "manifest": "link", "entity": "square.stack.3d.up",
    "image": "photo", "office": "doc.richtext",
  ][kind] ?? "doc"
}
private func makeDateFormat(_ template: String) -> DateFormatter {
  let format = DateFormatter()
  format.locale = Locale(identifier: "zh_CN")
  format.timeZone = .autoupdatingCurrent
  format.dateFormat = template
  return format
}
private let dayFormat = makeDateFormat("yyyy年M月d日")
private let minuteFormat = makeDateFormat("yyyy年M月d日 HH:mm")
func dateString(_ timestamp: Double, time: Bool = false) -> String {
  (time ? minuteFormat : dayFormat).string(from: Date(timeIntervalSince1970: timestamp))
}
enum ResourceArea: String, Codable, CaseIterable {
  case personal, family, work, learning, unassigned
  private var appearance: (title: String, symbol: String, color: Color) {
    switch self {
    case .personal: ("个人", "person.crop.circle", .indigo)
    case .family: ("家庭", "house", .orange)
    case .work: ("工作", "briefcase", .blue)
    case .learning: ("学习", "book", .purple)
    case .unassigned: ("待归类", "tray", .secondary)
    }
  }
  var title: String { appearance.title }
  var symbol: String { appearance.symbol }
  var color: Color { appearance.color }
}
enum LibraryPlace: Hashable {
  case home, all
  case area(ResourceArea)
  case source(String)
}
func recordName(_ type: String) -> String {
  [
    "decision": "决策", "preference": "偏好", "task": "任务", "fact": "事实", "note": "笔记",
    "procedure": "流程",
    "project": "项目", "context": "背景", "event": "事件", "observation": "观察",
  ][type] ?? type
}
extension Color {
  static let paper = Color(nsColor: .textBackgroundColor)
  static let pane = Color(nsColor: .controlBackgroundColor)
}
