import Foundation
import PDFKit

struct Extract: Encodable {
  let text: String
  let warning: String
}
func extract(_ url: URL) -> Extract {
  guard let document = PDFDocument(url: url), !document.isLocked else {
    return Extract(text: "", warning: "PDF 已加密或无法读取，仅索引文件名。")
  }
  var text = ""
  var truncated = false
  let limit = 1_000_000
  for i in 0..<min(200, document.pageCount) {
    if let page = document.page(at: i)?.string {
      let remaining = limit - text.utf8.count
      if page.utf8.count > remaining {
        text += String(decoding: page.utf8.prefix(max(0, remaining)), as: UTF8.self)
        truncated = true
        break
      }
      text += page + "\n"
    }
  }
  let warning =
    text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    ? "此 PDF 没有可检索的文本层。" : (truncated || document.pageCount > 200 ? "已索引前 200 页或 1 MB 文本。" : "")
  return Extract(text: text, warning: warning)
}
guard CommandLine.arguments.count == 2 else { exit(2) }
let result = extract(URL(fileURLWithPath: CommandLine.arguments[1]))
FileHandle.standardOutput.write(try JSONEncoder().encode(result))
