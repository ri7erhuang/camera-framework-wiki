# 第 2B 课：reprocess / ZSL

## 核心

这两个东西经常被混在一起，但它们是两条不同的路：

| | reprocess | ZSL |
|---|---|---|
| 本质 | 带**输入 buffer** 的请求 | 普通请求 + 特殊 settings |
| 谁提供输入 | App 先把图像放进 input Surface | HAL 内部 ZSL 队列里已有的帧 |
| API | `createReprocessCaptureRequest()` + `capture()` | 普通 `capture()`，settings 里 `CONTROL_ENABLE_ZSL=true` |
| 能否 repeating | 不能 | 可以（但通常 still capture 用一次性） |

### reprocess 怎么走

1. App 先配置一个 input stream（通常来自 input `ImageReader` 的 Surface）。
2. `createReprocessCaptureRequest(TotalCaptureResult)` 创建请求，
   `mIsReprocess = true`。
3. `CameraDeviceClient` 校验：
   - input stream 已配置；
   - 不是 streaming；
   - 只允许一个物理相机。
4. metadata 里加 `ANDROID_REQUEST_INPUT_STREAMS`。
5. `Camera3Device::createCaptureRequest()` 读出这个 tag，设置
   `CaptureRequest::mInputStream`，然后 erase 掉。
6. `RequestThread` 从 input stream 取一个输入 buffer。
7. `prepareHalRequests()` 把它填进 `halRequest->input_buffer`。
8. HAL 处理完，在 `processCaptureResult` 里带回 input buffer；
   框架调 `returnInputBuffer()` 还给 input stream。

### ZSL 怎么走

ZSL 不是独立的 service 请求类型，只是 metadata 语义：

- `ANDROID_CONTROL_ENABLE_ZSL = TRUE`
- 通常 `ANDROID_CONTROL_CAPTURE_INTENT = STILL_CAPTURE`

`prepareHalRequests()` 会读这两个 tag，在 `InFlightRequest` 里记：

- `stillCapture`
- `zslCapture`

HAL 可能从内部 ZSL ring buffer 里挑一帧已经曝光的图像，而不是等当前曝光。
框架用独立的 result/shutter 顺序计数器检查 ZSL 帧。

## 非核心（先知道有这回事）

- reprocess 不支持多物理相机，也不支持 repeating。
- ZSL 需要 HAL 支持；不是所有设备都有。
- ZSL 的 buffer 仍然走普通 output stream，不需要 App 提供输入 buffer。

## 小测（场景题）

App 要对一张**已经拍好的 JPEG** 做重处理。下面哪条路正确？

- **A.** 普通 `capture()`，在 settings 里打开 `CONTROL_ENABLE_ZSL`。
- **B.** 配置 input stream，创建 reprocess request，再 `capture()`；请求带输入 buffer，且不能是 repeating。
- **C.** 用 `setRepeatingBurst()`，把 batch size 设成 8。

## 答案

**B。**

- A 是 ZSL：从 HAL 内部队列挑帧，不是把 App 的 JPEG 喂回去。
- C 是 HFR 批处理，和重处理无关。
