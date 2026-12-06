import SwiftUI

private struct MarkdownBlock: Identifiable {
  let id: Int, style: String, text: String
}
struct MarkdownBody: View {
  private let blocks: [MarkdownBlock]
  let zoom: Double
  init(text: String, title: String, zoom: Double) {
    self.zoom = zoom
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
        case "heading":
          inline(b.text).font(.system(size: 18 * zoom, weight: .semibold)).padding(.top, 6)
        case "bullet":
          HStack(alignment: .firstTextBaseline, spacing: 9) {
            Text("•").foregroundStyle(Color.accentColor)
            inline(b.text)
          }
        case "quote":
          HStack(spacing: 12) {
            Rectangle().fill(Color.accentColor.opacity(0.55)).frame(width: 3)
            inline(b.text).foregroundStyle(.secondary)
          }.fixedSize(horizontal: false, vertical: true)
        case "code":
          ScrollView(.horizontal) {
            Text(b.text).font(.system(size: NSFont.smallSystemFontSize * zoom, design: .monospaced))
              .padding(10)
          }.background(Color.primary.opacity(0.045), in: RoundedRectangle(cornerRadius: 6))
        case "rule": Divider()
        default: inline(b.text)
        }
      }
    }.font(.system(size: NSFont.systemFontSize * zoom)).lineSpacing(5).textSelection(.enabled)
      .frame(
        maxWidth: .infinity, alignment: .leading)
  }
}
