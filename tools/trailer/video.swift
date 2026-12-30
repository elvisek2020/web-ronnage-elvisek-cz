// Films for the trailer with what macOS already has: ProRes from raw pictures, stills, numbers about the frames of a film,
// a small copy to look at. Built and called by the tools beside it.
import AVFoundation
import AppKit
import Foundation
import VideoToolbox

func fail(_ text: String) -> Never {
  FileHandle.standardError.write((text + "\n").data(using: .utf8)!)
  exit(1)
}
let args = Array(CommandLine.arguments.dropFirst())
let colour: [String: Any] = [
  AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2,
  AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2,
  AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2,
]

func settings(_ codec: AVVideoCodecType, _ width: Int, _ height: Int, _ bits: Int?) -> [String: Any] {
  var all: [String: Any] = [
    AVVideoCodecKey: codec, AVVideoWidthKey: width, AVVideoHeightKey: height,
    AVVideoColorPropertiesKey: colour,
  ]
  if let bits { all[AVVideoCompressionPropertiesKey] = [AVVideoAverageBitRateKey: bits] }
  return all
}

/// encode <out.mov> <width> <height> <fps>: raw RGBA pictures from the input become ProRes 422 HQ.
func encode() {
  let (width, height, fps) = (Int(args[2])!, Int(args[3])!, Int32(args[4])!)
  let url = URL(fileURLWithPath: args[1])
  try? FileManager.default.removeItem(at: url)
  let writer = try! AVAssetWriter(outputURL: url, fileType: .mov)
  let input = AVAssetWriterInput(
    mediaType: .video, outputSettings: settings(.proRes422HQ, width, height, nil))
  input.mediaTimeScale = fps
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: input,
    sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
    ])
  writer.add(input)
  guard writer.startWriting() else { fail("cannot write: \(String(describing: writer.error))") }
  writer.startSession(atSourceTime: .zero)
  let size = width * height * 4
  var frame: Int64 = 0
  let stdin = FileHandle.standardInput
  while true {
    let more: Bool = autoreleasepool {
      var data = Data(capacity: size)
      while data.count < size {
        guard let part = try? stdin.read(upToCount: size - data.count), !part.isEmpty else { break }
        data.append(part)
      }
      if data.isEmpty { return false }
      if data.count < size { fail("the last picture is not whole") }
      while !input.isReadyForMoreMediaData { usleep(1000) }
      var made: CVPixelBuffer?
      CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &made)
      let buffer = made!
      CVPixelBufferLockBaseAddress(buffer, [])
      let row = CVPixelBufferGetBytesPerRow(buffer)
      let to = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
      data.withUnsafeBytes { (raw: UnsafeRawBufferPointer) in
        let from = raw.bindMemory(to: UInt8.self).baseAddress!
        DispatchQueue.concurrentPerform(iterations: height) { y in
          var a = from + y * width * 4
          var b = to + y * row
          for _ in 0..<width {
            b[0] = a[2]
            b[1] = a[1]
            b[2] = a[0]
            b[3] = 255
            a += 4
            b += 4
          }
        }
      }
      CVPixelBufferUnlockBaseAddress(buffer, [])
      if !adaptor.append(buffer, withPresentationTime: CMTime(value: frame, timescale: fps)) {
        fail("picture \(frame): \(String(describing: writer.error))")
      }
      frame += 1
      return true
    }
    if !more { break }
  }
  input.markAsFinished()
  writer.endSession(atSourceTime: CMTime(value: frame, timescale: fps))
  let done = DispatchSemaphore(value: 0)
  writer.finishWriting { done.signal() }
  done.wait()
  if writer.status != .completed { fail("\(String(describing: writer.error))") }
  print(frame)
}

/// wrap <packed> <out.mov> <rate>: the pictures `record.mjs` took out of the browser, packed already, become a film. The file is one line of JSON
/// (`width`, `height`, `avcc` in base64) and then for each picture its time (µs, 8 bytes), 1 for a whole one, its size (4 bytes) and its bytes.
func wrap() async throws {
  let data = try Data(contentsOf: URL(fileURLWithPath: args[1]), options: .alwaysMapped)
  let line = data.firstIndex(of: 10)!
  let head = try JSONSerialization.jsonObject(with: data[..<line]) as! [String: Any]
  let atoms = ["avcC": Data(base64Encoded: head["avcc"] as! String)!]
  var format: CMVideoFormatDescription?
  CMVideoFormatDescriptionCreate(
    allocator: nil, codecType: kCMVideoCodecType_H264, width: Int32(head["width"] as! Int),
    height: Int32(head["height"] as! Int),
    extensions: [
      kCMFormatDescriptionExtension_SampleDescriptionExtensionAtoms: atoms,
      kCMFormatDescriptionExtension_ColorPrimaries: kCMFormatDescriptionColorPrimaries_ITU_R_709_2,
      kCMFormatDescriptionExtension_TransferFunction: kCMFormatDescriptionTransferFunction_ITU_R_709_2,
      kCMFormatDescriptionExtension_YCbCrMatrix: kCMFormatDescriptionYCbCrMatrix_ITU_R_709_2,
    ] as CFDictionary, formatDescriptionOut: &format)
  let url = URL(fileURLWithPath: args[2])
  try? FileManager.default.removeItem(at: url)
  let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: nil, sourceFormatHint: format)
  input.mediaTimeScale = 60_000
  writer.add(input)
  guard writer.startWriting() else { fail("\(String(describing: writer.error))") }
  writer.startSession(atSourceTime: .zero)
  var at = line + 1
  func number<T: FixedWidthInteger>(_: T.Type) -> T {
    let size = MemoryLayout<T>.size
    defer { at += size }
    return data[at..<at + size].reduce(0) { $0 << 8 | T($1) }
  }
  var count = 0
  while at < data.count {
    let time = CMTime(
      value: CMTimeValue(Double(number(Int64.self)) * Double(args[3])!), timescale: 1_000_000)
    let isWhole = number(UInt8.self) == 1
    let size = Int(number(UInt32.self))
    var block: CMBlockBuffer?
    CMBlockBufferCreateWithMemoryBlock(
      allocator: nil, memoryBlock: nil, blockLength: size, blockAllocator: nil, customBlockSource: nil,
      offsetToData: 0, dataLength: size, flags: 0, blockBufferOut: &block)
    data[at..<at + size].withUnsafeBytes { bytes in
      _ = CMBlockBufferReplaceDataBytes(
        with: bytes.baseAddress!, blockBuffer: block!, offsetIntoDestination: 0, dataLength: size)
    }
    at += size
    var timing = CMSampleTimingInfo(
      duration: .invalid, presentationTimeStamp: time, decodeTimeStamp: .invalid)
    var sample: CMSampleBuffer?
    var length = size
    CMSampleBufferCreateReady(
      allocator: nil, dataBuffer: block, formatDescription: format, sampleCount: 1,
      sampleTimingEntryCount: 1, sampleTimingArray: &timing, sampleSizeEntryCount: 1,
      sampleSizeArray: &length, sampleBufferOut: &sample)
    if !isWhole {
      let notes = CMSampleBufferGetSampleAttachmentsArray(sample!, createIfNecessary: true)!
      let first = unsafeBitCast(CFArrayGetValueAtIndex(notes, 0), to: CFMutableDictionary.self)
      CFDictionarySetValue(
        first, Unmanaged.passUnretained(kCMSampleAttachmentKey_NotSync).toOpaque(),
        Unmanaged.passUnretained(kCFBooleanTrue).toOpaque())
    }
    while !input.isReadyForMoreMediaData { usleep(500) }
    if !input.append(sample!) { fail("picture \(count): \(String(describing: writer.error))") }
    count += 1
  }
  input.markAsFinished()
  await writer.finishWriting()
  if writer.status != .completed { fail("\(String(describing: writer.error))") }
  print(count)
}

/// Every picture of a film with its time, as raw BGRA.
func pictures(_ path: String, _ use: (CVPixelBuffer, CMTime) -> Void) async throws -> CGSize {
  let asset = AVURLAsset(url: URL(fileURLWithPath: path))
  let track = try await asset.loadTracks(withMediaType: .video)[0]
  let size = try await track.load(.naturalSize)
  let reader = try AVAssetReader(asset: asset)
  let output = AVAssetReaderTrackOutput(
    track: track,
    outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  output.alwaysCopiesSampleData = false
  reader.add(output)
  reader.startReading()
  while let sample = output.copyNextSampleBuffer() {
    autoreleasepool {
      if let buffer = CMSampleBufferGetImageBuffer(sample) {
        use(buffer, CMSampleBufferGetPresentationTimeStamp(sample))
      }
    }
  }
  if let error = reader.error { throw error }
  return size
}

/// stats <film>: JSON with the time of every picture (ms) and how much it differs from the one before (0 = the same picture).
func stats() async throws {
  var times: [Double] = []
  var changes: [Double] = []
  var before: [UInt8] = []
  let size = try await pictures(args[1]) { buffer, time in
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    let row = CVPixelBufferGetBytesPerRow(buffer)
    let (width, height) = (CVPixelBufferGetWidth(buffer), CVPixelBufferGetHeight(buffer))
    let from = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
    var now: [UInt8] = []
    now.reserveCapacity(width * height / 16)
    for y in stride(from: 0, to: height, by: 4) {
      for x in stride(from: 0, to: width, by: 4) { now.append(from[y * row + x * 4 + 1]) }
    }
    CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
    if before.count == now.count {
      var sum = 0
      for i in 0..<now.count { sum += abs(Int(now[i]) - Int(before[i])) }
      changes.append((Double(sum) / Double(now.count) * 1000).rounded() / 1000)
    } else {
      changes.append(-1)
    }
    before = now
    times.append((time.seconds * 100_000).rounded() / 100)
  }
  let all: [String: Any] = [
    "width": size.width, "height": size.height, "times": times, "changes": changes,
  ]
  print(String(data: try JSONSerialization.data(withJSONObject: all), encoding: .utf8)!)
}

/// pops <film>: one line of JSON per picture in which a piece of it changed far more than in the pictures around: something jumped into
/// another shape, appeared or went. `[picture, pieces, x, y, change]`, the place of the strongest one in points of the film.
func pops() async throws {
  let (columns, rows) = (48, 27)
  var before: [UInt8] = []
  var all: [[Float]] = []
  let size = try await pictures(args[1]) { buffer, _ in
    CVPixelBufferLockBaseAddress(buffer, .readOnly)
    let row = CVPixelBufferGetBytesPerRow(buffer)
    let (width, height) = (CVPixelBufferGetWidth(buffer) / 2, CVPixelBufferGetHeight(buffer) / 2)
    let from = CVPixelBufferGetBaseAddress(buffer)!.assumingMemoryBound(to: UInt8.self)
    var now = [UInt8](repeating: 0, count: width * height)
    for y in 0..<height { for x in 0..<width { now[y * width + x] = from[y * 2 * row + x * 8 + 1] } }
    CVPixelBufferUnlockBaseAddress(buffer, .readOnly)
    if !before.isEmpty {
      var sums = [Float](repeating: 0, count: columns * rows)
      for y in 0..<height {
        let line = y * rows / height * columns
        for x in 0..<width {
          sums[line + x * columns / width] += Float(
            abs(Int(now[y * width + x]) - Int(before[y * width + x])))
        }
      }
      let each = Float(width * height) / Float(columns * rows)
      all.append(sums.map { $0 / each })
    }
    before = now
  }
  guard all.count > 6 else { return }
  let around = [-3, -2, -1, 1, 2, 3]
  for n in 3..<all.count - 3 {
    let jumped = (0..<columns * rows).filter { piece in
      let most = around.map { all[n + $0][piece] }.max()!
      return all[n][piece] > 8 && all[n][piece] > 2.2 * most
    }
    guard let worst = jumped.max(by: { all[n][$0] < all[n][$1] }) else { continue }
    let x = worst % columns * Int(size.width) / columns
    let y = worst / columns * Int(size.height) / rows
    print("[\(n + 1),\(jumped.count),\(x),\(y),\(Int(all[n][worst]))]")
  }
}

/// stills <film> <out.jpg> <columns> <width of one> <s> <s> …: pictures at these times on one sheet.
func stills() async throws {
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
  let maker = AVAssetImageGenerator(asset: asset)
  maker.requestedTimeToleranceBefore = .zero
  maker.requestedTimeToleranceAfter = .zero
  let (columns, width) = (Int(args[3])!, Int(args[4])!)
  let times = args.dropFirst(5).map { Double($0)! }
  var images: [CGImage] = []
  for time in times {
    images.append(try await maker.image(at: CMTime(seconds: time, preferredTimescale: 60_000)).image)
  }
  try sheet(images, args[2], columns, width)
}

/// One picture out of many, row by row.
func sheet(_ images: [CGImage], _ out: String, _ columns: Int, _ width: Int) throws {
  let height = width * images[0].height / images[0].width
  let rows = (images.count + columns - 1) / columns
  let context = CGContext(
    data: nil, width: width * columns, height: height * rows, bitsPerComponent: 8, bytesPerRow: 0,
    space: CGColorSpace(name: CGColorSpace.sRGB)!,
    bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  context.interpolationQuality = .high
  for (n, image) in images.enumerated() {
    context.draw(
      image,
      in: CGRect(
        x: n % columns * width, y: (rows - 1 - n / columns) * height, width: width, height: height))
  }
  let whole = NSBitmapImageRep(cgImage: context.makeImage()!)
  let type: NSBitmapImageRep.FileType = out.hasSuffix("png") ? .png : .jpeg
  try whole.representation(using: type, properties: [.compressionFactor: 0.9])!
    .write(to: URL(fileURLWithPath: out))
}

/// sheet <out.jpg> <columns> <width of one> <picture> …: picture files on one sheet.
func pictureSheet() throws {
  let images = args.dropFirst(4).map { path -> CGImage in
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: path)),
      let image = NSBitmapImageRep(data: data)?.cgImage
    else { fail("no picture: \(path)") }
    return image
  }
  try sheet(images, args[1], Int(args[2])!, Int(args[3])!)
}

/// even <film> <out> <fps> <prores|h264> <Mbit/s> <from s> <to s> <slack s>: a film with exactly `fps` pictures a second, each the newest one
/// that came at most `slack` after its time (the clock of a browser trembles, the film must not).
func even() async throws {
  let fps = Int32(args[3])!
  let (from, to) = (Double(args[6])!, Double(args[7])!)
  let slack = Double(args[8])!
  let isProRes = args[4] == "prores"
  let url = URL(fileURLWithPath: args[2])
  try? FileManager.default.removeItem(at: url)
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
  let size = try await asset.loadTracks(withMediaType: .video)[0].load(.naturalSize)
  let writer = try AVAssetWriter(outputURL: url, fileType: isProRes ? .mov : .mp4)
  let input = AVAssetWriterInput(
    mediaType: .video,
    outputSettings: settings(
      isProRes ? .proRes422HQ : .h264, Int(size.width), Int(size.height),
      isProRes ? nil : Int(Double(args[5])! * 1_000_000)))
  input.mediaTimeScale = fps * 100
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: input, sourcePixelBufferAttributes: nil)
  writer.add(input)
  guard writer.startWriting() else { fail("\(String(describing: writer.error))") }
  writer.startSession(atSourceTime: .zero)
  var frame: Int64 = 0
  let last = Int64(((to - from) * Double(fps)).rounded())
  var newest: CVPixelBuffer?
  func put(_ buffer: CVPixelBuffer) {
    while !input.isReadyForMoreMediaData { usleep(1000) }
    if !adaptor.append(buffer, withPresentationTime: CMTime(value: frame, timescale: fps)) {
      fail("\(String(describing: writer.error))")
    }
    frame += 1
  }
  _ = try await pictures(args[1]) { buffer, time in
    while frame < last, let newest,
      from + Double(frame) / Double(fps) + slack < time.seconds
    { put(newest) }
    newest = buffer
  }
  while frame < last, let newest { put(newest) }
  input.markAsFinished()
  await writer.finishWriting()
  if writer.status != .completed { fail("\(String(describing: writer.error))") }
  print(frame)
}

/// pick <film> <out.mov> <numbers>: ProRes at 60 pictures a second out of the pictures with these numbers (a file, one in a line, never falling).
func pick() async throws {
  let numbers = try String(contentsOfFile: args[3], encoding: .utf8).split(separator: "\n").map { Int($0)! }
  let url = URL(fileURLWithPath: args[2])
  try? FileManager.default.removeItem(at: url)
  let asset = AVURLAsset(url: URL(fileURLWithPath: args[1]))
  let size = try await asset.loadTracks(withMediaType: .video)[0].load(.naturalSize)
  let writer = try AVAssetWriter(outputURL: url, fileType: .mov)
  let input = AVAssetWriterInput(
    mediaType: .video,
    outputSettings: settings(.proRes422HQ, Int(size.width), Int(size.height), nil))
  input.mediaTimeScale = 6000
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: input, sourcePixelBufferAttributes: nil)
  writer.add(input)
  guard writer.startWriting() else { fail("\(String(describing: writer.error))") }
  writer.startSession(atSourceTime: .zero)
  var (at, place) = (0, 0)
  _ = try await pictures(args[1]) { buffer, _ in
    while place < numbers.count, numbers[place] == at {
      while !input.isReadyForMoreMediaData { usleep(1000) }
      if !adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(place), timescale: 60)) {
        fail("\(String(describing: writer.error))")
      }
      place += 1
    }
    at += 1
  }
  input.markAsFinished()
  await writer.finishWriting()
  if writer.status != .completed { fail("\(String(describing: writer.error))") }
  print(place)
}

struct Clip: Decodable {
  let file: String
  let from: Double
  let frames: Int
  /// Over so many pictures it comes out of the one before, which goes on under it.
  let fade: Int
}
struct Overlay: Decodable {
  let file: String
  let from: Int
  let to: Int
  let fadeIn: Int
  let fadeOut: Int
}
struct Film: Decodable {
  let width: Int
  let height: Int
  let clips: [Clip]
  let overlays: [Overlay]
  let audio: String
  let mbit: Double
  let master: Bool
  /// Packed tighter (HEVC): to be sent, every newer phone and computer plays it.
  let light: Bool
}

/// The pictures of a film one after the other from a time on.
final class Pictures {
  private let reader: AVAssetReader
  private let output: AVAssetReaderTrackOutput
  init(_ file: String, from: Double) async throws {
    let asset = AVURLAsset(url: URL(fileURLWithPath: file))
    let track = try await asset.loadTracks(withMediaType: .video)[0]
    reader = try AVAssetReader(asset: asset)
    // Half a picture before it, or the first one is left out.
    let start = CMTime(value: CMTimeValue((from * 60).rounded() * 1000 - 500), timescale: 60_000)
    reader.timeRange = CMTimeRange(start: max(start, .zero), duration: .positiveInfinity)
    output = AVAssetReaderTrackOutput(
      track: track,
      outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
    output.alwaysCopiesSampleData = false
    reader.add(output)
    reader.startReading()
  }
  func next() -> CVPixelBuffer? {
    guard let sample = output.copyNextSampleBuffer() else { return nil }
    return CMSampleBufferGetImageBuffer(sample)
  }
  func stop() { reader.cancelReading() }
}

/// cut <film.json> <out>: puts the clips behind each other, the words over them and the sound under them.
func cut() async throws {
  let film = try JSONDecoder().decode(Film.self, from: Data(contentsOf: URL(fileURLWithPath: args[1])))
  let (width, height) = (film.width, film.height)
  let url = URL(fileURLWithPath: args[2])
  try? FileManager.default.removeItem(at: url)
  let writer = try AVAssetWriter(outputURL: url, fileType: film.master ? .mov : .mp4)
  writer.shouldOptimizeForNetworkUse = !film.master
  var picture = settings(
    film.master ? .proRes422HQ : film.light ? .hevc : .h264, width, height,
    film.master ? nil : Int(film.mbit * 1_000_000))
  if !film.master && !film.light {
    picture[AVVideoCompressionPropertiesKey] = [
      AVVideoAverageBitRateKey: Int(film.mbit * 1_000_000),
      AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel,
      AVVideoMaxKeyFrameIntervalKey: 60, AVVideoExpectedSourceFrameRateKey: 60,
    ]
  }
  let video = AVAssetWriterInput(mediaType: .video, outputSettings: picture)
  video.mediaTimeScale = 6000
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(
    assetWriterInput: video,
    sourcePixelBufferAttributes: [
      kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
      kCVPixelBufferWidthKey as String: width, kCVPixelBufferHeightKey as String: height,
    ])
  writer.add(video)
  let soundFile = AVURLAsset(url: URL(fileURLWithPath: film.audio))
  let track = try await soundFile.loadTracks(withMediaType: .audio)[0]
  let soundReader = try AVAssetReader(asset: soundFile)
  let sound = AVAssetReaderTrackOutput(
    track: track,
    outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false,
      AVLinearPCMIsBigEndianKey: false, AVLinearPCMIsNonInterleaved: false,
    ])
  soundReader.add(sound)
  soundReader.startReading()
  let voice = AVAssetWriterInput(
    mediaType: .audio,
    outputSettings: film.master
      ? [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2,
        AVLinearPCMBitDepthKey: 24, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
        AVLinearPCMIsNonInterleaved: false,
      ]
      : [
        AVFormatIDKey: kAudioFormatMPEG4AAC, AVSampleRateKey: 48000, AVNumberOfChannelsKey: 2,
        AVEncoderBitRateKey: 320_000,
      ])
  writer.add(voice)
  guard writer.startWriting() else { fail("\(String(describing: writer.error))") }
  writer.startSession(atSourceTime: .zero)
  let space = CGColorSpace(name: CGColorSpace.sRGB)!
  let info = CGImageAlphaInfo.premultipliedFirst.rawValue | CGBitmapInfo.byteOrder32Little.rawValue
  let words = film.overlays.map { overlay -> (Overlay, CGImage) in
    guard let data = try? Data(contentsOf: URL(fileURLWithPath: overlay.file)),
      let image = NSBitmapImageRep(data: data)?.cgImage
    else { fail("no picture: \(overlay.file)") }
    return (overlay, image)
  }
  func imageOf(_ buffer: CVPixelBuffer) -> CGImage {
    let context = CGContext(
      data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height, bitsPerComponent: 8,
      bytesPerRow: CVPixelBufferGetBytesPerRow(buffer), space: space, bitmapInfo: info)!
    return context.makeImage()!
  }
  let whole = CGRect(x: 0, y: 0, width: width, height: height)
  var soundEnded = false
  func feedSound() {
    while !soundEnded, voice.isReadyForMoreMediaData {
      if let sample = sound.copyNextSampleBuffer() {
        voice.append(sample)
      } else {
        voice.markAsFinished()
        soundEnded = true
      }
    }
  }
  var place = 0
  var before: Pictures?
  for clip in film.clips {
    let now = try await Pictures(clip.file, from: clip.from)
    for n in 0..<clip.frames {
      try autoreleasepool {
        guard let base = now.next() else { fail("\(clip.file) ends after \(n) of \(clip.frames) pictures") }
        guard CVPixelBufferGetWidth(base) == width, CVPixelBufferGetHeight(base) == height else {
          fail("\(clip.file) has another size")
        }
        while !video.isReadyForMoreMediaData {
          feedSound()
          usleep(300)
        }
        feedSound()
        var made: CVPixelBuffer?
        CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &made)
        let out = made!
        CVPixelBufferLockBaseAddress(base, .readOnly)
        CVPixelBufferLockBaseAddress(out, [])
        let (from, to) = (CVPixelBufferGetBytesPerRow(base), CVPixelBufferGetBytesPerRow(out))
        for y in 0..<height {
          memcpy(
            CVPixelBufferGetBaseAddress(out)! + y * to, CVPixelBufferGetBaseAddress(base)! + y * from,
            width * 4)
        }
        let context = CGContext(
          data: CVPixelBufferGetBaseAddress(out), width: width, height: height, bitsPerComponent: 8,
          bytesPerRow: to, space: space, bitmapInfo: info)!
        if n < clip.fade, let before {
          guard let old = before.next() else { fail("the shot before \(clip.file) is too short for the fade") }
          CVPixelBufferLockBaseAddress(old, .readOnly)
          let t = Double(n + 1) / Double(clip.fade + 1)
          context.setAlpha(1 - t * t * (3 - 2 * t))
          context.draw(imageOf(old), in: whole)
          CVPixelBufferUnlockBaseAddress(old, .readOnly)
        }
        for (overlay, image) in words where place >= overlay.from && place < overlay.to {
          let up = overlay.fadeIn == 0 ? 1 : Double(place - overlay.from + 1) / Double(overlay.fadeIn)
          let down = overlay.fadeOut == 0 ? 1 : Double(overlay.to - place) / Double(overlay.fadeOut)
          context.setAlpha(min(1, up, down))
          context.draw(image, in: whole)
        }
        CVPixelBufferUnlockBaseAddress(out, [])
        CVPixelBufferUnlockBaseAddress(base, .readOnly)
        if !adaptor.append(out, withPresentationTime: CMTime(value: Int64(place), timescale: 60)) {
          fail("picture \(place): \(String(describing: writer.error))")
        }
        place += 1
      }
    }
    before?.stop()
    before = now
  }
  video.markAsFinished()
  while !soundEnded {
    feedSound()
    usleep(300)
  }
  await writer.finishWriting()
  if writer.status != .completed { fail("\(String(describing: writer.error))") }
  print(place)
}

switch args.first {
case "encode": encode()
case "wrap": try await wrap()
case "stats": try await stats()
case "pops": try await pops()
case "stills": try await stills()
case "sheet": try pictureSheet()
case "cut": try await cut()
case "pick": try await pick()
case "even": try await even()
default: fail("video encode|wrap|stats|pops|stills|sheet|even …")
}
