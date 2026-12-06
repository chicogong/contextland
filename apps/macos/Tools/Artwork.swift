// Generate the two-page fictional PDF used by the sample and package tests.
import AppKit
import CoreGraphics
import CoreText
import Foundation

let demo = URL(fileURLWithPath: CommandLine.arguments[1])
func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) -> CGColor {
  CGColor(srgbRed: r, green: g, blue: b, alpha: 1)
}
var box = CGRect(x: 0, y: 0, width: 460, height: 560)
let pdf = CGContext(demo as CFURL, mediaBox: &box, nil)!
func label(
  _ s: String, _ x: CGFloat, _ y: CGFloat, _ size: CGFloat, _ color: CGColor,
  _ font: String = "PingFangSC-Regular"
) {
  let line = CTLineCreateWithAttributedString(
    NSAttributedString(
      string: s,
      attributes: [
        .font: CTFontCreateWithName(font as CFString, size, nil), .foregroundColor: color,
      ]))
  pdf.textPosition = CGPoint(x: x, y: y)
  CTLineDraw(line, pdf)
}
for page in 0..<2 {
  pdf.beginPDFPage(nil)
  pdf.setFillColor(rgb(0.97, 0.97, 0.94))
  pdf.fill(box)
  let ink = rgb(0.12, 0.24, 0.20)
  let muted = rgb(0.34, 0.43, 0.37)
  label("潮汐观测站", 34, 510, 12, muted)
  label(page == 0 ? "北堤潮位观测表" : "现场校对记录", 34, 455, 28, ink, "SongtiSC-Bold")
  label("六月观测档案   /   虚构示例", 34, 423, 12, muted)
  let a =
    page == 0 ? ["时间", "07:00", "08:00", "09:00", "10:00"] : ["项目", "测点", "标尺", "记录间隔", "复核"]
  let b =
    page == 0
    ? ["水位（米）", "1.24", "1.38", "1.55", "1.61"] : ["现场记录", "北堤东侧", "基准点 A", "每小时一次", "两名观察员"]
  for i in 0..<a.count {
    let y = CGFloat(360 - 44 * i)
    pdf.setStrokeColor(rgb(0.74, 0.79, 0.74))
    pdf.setLineWidth(0.6)
    pdf.move(to: CGPoint(x: 34, y: y - 12))
    pdf.addLine(to: CGPoint(x: 426, y: y - 12))
    pdf.strokePath()
    label(a[i], 36, y, 14, ink)
    label(b[i], 230, y, 14, ink)
  }
  label("潮位以同一标尺的读数为准。", 35, 100, 12, muted)
  label("\(page+1) / 2", 378, 35, 11, muted)
  pdf.endPDFPage()
}
pdf.closePDF()
