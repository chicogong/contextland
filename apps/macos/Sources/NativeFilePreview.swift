import ImageIO
import Quartz
import SwiftUI

private final class ImagePreviewState: ObservableObject {
  @Published var image: CGImage?
  @Published var failed = false
}

struct NativeFilePreview: View {
  let path: String
  let stamp: String
  let isImage: Bool
  let zoom: Double
  @StateObject private var state = ImagePreviewState()

  var body: some View {
    if isImage {
      Group {
        if let image = state.image {
          GeometryReader { proxy in
            ScrollView([.horizontal, .vertical]) {
              Image(image, scale: 1, label: Text("图片内容预览")).resizable().scaledToFit()
                .frame(width: proxy.size.width * zoom)
            }
          }.aspectRatio(CGFloat(image.width) / CGFloat(image.height), contentMode: .fit)
        } else if state.failed {
          Text("图片无法解码。可从 Finder 或云端原件查看。").foregroundStyle(.secondary)
        } else {
          ProgressView("正在读取图片")
        }
      }
      .frame(maxWidth: .infinity, minHeight: 140, maxHeight: 520)
      .task(id: path + stamp) {
        state.image = nil
        state.failed = false
        let url = URL(fileURLWithPath: path)
        let decoded = await Task.detached(priority: .userInitiated) { () -> CGImage? in
          guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
          let options: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 1800,
          ]
          return CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary)
        }.value
        guard !Task.isCancelled else { return }
        state.image = decoded
        state.failed = decoded == nil
      }
    } else {
      OfficePreview(url: URL(fileURLWithPath: path))
        .id(path + stamp)
        .frame(maxWidth: .infinity, minHeight: 360)
    }
  }
}

private struct OfficePreview: NSViewRepresentable {
  let url: URL

  func makeNSView(context: Context) -> NSView {
    guard let view = QLPreviewView(frame: .zero, style: .normal) else {
      return NSTextField(wrappingLabelWithString: "此 Mac 无法生成预览。请打开原件。")
    }
    view.autostarts = false
    view.previewItem = url as NSURL
    return view
  }
  func updateNSView(_ view: NSView, context: Context) {}
  static func dismantleNSView(_ view: NSView, coordinator: ()) { (view as? QLPreviewView)?.close() }
}
