# 第 0 课：一条 request 的旅程

## 核心结论

App 的一次 request，在 Camera Framework 里大致走这样一条路：

```
App
 │  提交 request（带 Surface、settings）
 ▼
CameraDeviceClient
 │  把 Surface 翻译成 streamId / surfaceId
 │  补上 requestId 和输出流信息
 ▼
Camera3Device + RequestThread
 │  变成内部 CaptureRequest
 │  分配 frameNumber
 │  取出空 buffer
 │  登记 InFlightRequest
 ▼
HAL
 │  处理请求，填充图像
 ▼
HAL 回调
 │  processCaptureResult：还 metadata / buffer
 │  notify(SHUTTER)：还快门时间
 ▼
Camera3Device
 │  按 frameNumber 对齐三样东西
 ▼
App
   onCaptureStarted / onResultReceived
   buffer 回到 Surface 的消费者
```

## 三个关键点

1. **`CameraDeviceClient` 是翻译官**
   - 把 App 的 `Surface` 翻译成 `streamId + surfaceId`
   - 补 `requestId`
   - 把请求交给 `Camera3Device`

2. **`Camera3Device` / `RequestThread` 是调度员**
   - 把请求变成 `CaptureRequest`
   - 分配 `frameNumber`
   - 取输出 buffer
   - 登记 `InFlightRequest`
   - 调 HAL 的 `processCaptureRequest`

3. **HAL 是执行者**
   - 处理请求
   - 还 result metadata
   - 还 output/input buffer
   - 发 shutter 通知

## 三条流

| 流 | 方向 | 内容 |
|---|---|---|
| metadata | 请求向下，结果向上 | settings / capture result |
| buffer | 空 buffer 向下，填充后的 buffer 向上 | 图像数据 |
| callback | HAL 向上 | `processCaptureResult` / `notify(SHUTTER)` / error |

关键：**metadata 和 buffer 是两条独立的流，靠 `frameNumber` 对齐。**
shutter 是同步点：buffer 和 metadata 都可能先到，但通常要等 shutter 到了再一起放行给 App。

## 两个账本

- `CaptureRequest`：这次请求长什么样（settings、streams、resultExtras）。
- `InFlightRequest`：这一帧还欠什么（还差几个 buffer、metadata 到没到、shutter 到没到）。

## 非核心（先知道有这回事）

- HAL 可能是 AIDL 或 HIDL；metadata 可能走 FMQ。
- buffer 可能由框架管理，也可能由 HAL 通过 `requestStreamBuffers` 主动要。
- 这些后面会单独讲，现在不用记。

## 小测（只考核心）

下面哪句最准确地概括了这条链路？

- **A.** App request → `CameraDeviceClient` 翻译 → `Camera3Device/RequestThread` 调度并取 buffer → HAL 处理 → 按 `frameNumber` 对齐 metadata/buffer/shutter → 回 App。
- **B.** App 直接把 buffer 和 metadata 传给 HAL，CameraService 只做权限检查。
- **C.** HAL 自己循环 repeating request，CameraService 只负责转发结果。

回 `A` / `B` / `C` 即可。

## 答案

**A。**

B 错在 CameraService 不只是权限检查；C 错在 repeating 是框架每取一帧重新入队，不是 HAL 自己循环。
