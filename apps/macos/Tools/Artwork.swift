// Build-time only. Draw the repository's layered land mark at macOS icon sizes.
import AppKit
import CoreGraphics
import CoreText
import Foundation

let out = URL(fileURLWithPath: CommandLine.arguments[1])
let demo = URL(fileURLWithPath: CommandLine.arguments[2])
let fm = FileManager.default
let iconset = out.appendingPathComponent("ContextLand.iconset")
try fm.createDirectory(at: iconset, withIntermediateDirectories: true)
func rgb(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat) -> CGColor {
  CGColor(srgbRed: r, green: g, blue: b, alpha: 1)
}
func land(_ ctx: CGContext) {
  func polygon(_ points: [CGPoint], _ fill: CGColor, stroke: CGColor? = nil, width: CGFloat = 1) {
    ctx.beginPath()
    ctx.addLines(between: points)
    ctx.closePath()
    ctx.setFillColor(fill)
    if let stroke {
      ctx.setStrokeColor(stroke)
      ctx.setLineWidth(width)
      ctx.setLineJoin(.round)
      ctx.drawPath(using: .fillStroke)
    } else {
      ctx.fillPath()
    }
  }
  func p(_ x: Int, _ y: Int) -> CGPoint { CGPoint(x: x, y: y) }
  polygon([p(4, 64), p(48, 88), p(92, 64), p(92, 74), p(48, 98), p(4, 74)], rgb(0.22, 0.43, 0.35))
  polygon([p(4, 42), p(48, 66), p(92, 42), p(92, 52), p(48, 76), p(4, 52)], rgb(0.45, 0.66, 0.54))
  polygon(
    [p(48, 3), p(92, 27), p(48, 51), p(4, 27)], rgb(0.71, 0.91, 0.71),
    stroke: rgb(0.15, 0.27, 0.23), width: 2.5)
  ctx.setStrokeColor(rgb(0.33, 0.50, 0.40))
  ctx.setLineWidth(1.8)
  ctx.move(to: p(26, 15))
  ctx.addLine(to: p(70, 39))
  ctx.move(to: p(70, 15))
  ctx.addLine(to: p(26, 39))
  ctx.strokePath()
  ctx.setFillColor(rgb(0.13, 0.27, 0.23))
  ctx.fillEllipse(in: CGRect(x: 44.4, y: 23.4, width: 7.2, height: 7.2))
}
func png(_ size: Int, _ url: URL, tile: Bool) throws {
  let ctx = CGContext(
    data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: size * 4,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
  ctx.scaleBy(x: CGFloat(size) / 128, y: CGFloat(size) / 128)
  ctx.translateBy(x: 0, y: 128)
  ctx.scaleBy(x: 1, y: -1)
  if tile {
    let box = CGRect(x: 8, y: 8, width: 112, height: 112)
    ctx.setFillColor(rgb(0.91, 0.95, 0.89))
    ctx.addPath(CGPath(roundedRect: box, cornerWidth: 25, cornerHeight: 25, transform: nil))
    ctx.fillPath()
    ctx.translateBy(x: 24, y: 20)
    ctx.scaleBy(x: 0.84, y: 0.84)
  } else {
    ctx.translateBy(x: 3, y: 1)
    ctx.scaleBy(x: 1.26, y: 1.26)
  }
  let rep: NSBitmapImageRep
  land(ctx)
  rep = NSBitmapImageRep(cgImage: ctx.makeImage()!)
  try rep.representation(using: .png, properties: [:])!.write(to: url)
}
for size in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let suffix = scale == 2 ? "@2x" : ""
    try png(
      size * scale, iconset.appendingPathComponent("icon_\(size)x\(size)\(suffix).png"), tile: true)
  }
}
try png(256, out.appendingPathComponent("Land.png"), tile: false)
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
