# 第 3 课：请求进入 CameraDeviceClient

## 一句话

`CameraDeviceClient` 是**翻译官**，不是搬运工：

> 它把 App 的 request 翻译成「metadata list + SurfaceMap」，然后交给
> `Camera3Device`；它不分配 frameNumber，也不取 buffer。

## 核心

### 1. 翻译 Surface

App 的 request 里可能有：

- `mSurfaceList`：直接给 `Surface`
- `mStreamIdxList` + `mSurfaceIdxList`：给 streamId / surfaceId

`CameraDeviceClient::insertSurfaceLocked()` 用 `mStreamMap` 查：

```
SurfaceKey → {streamId, surfaceId}
```

然后生成：

```
SurfaceMap: streamId → [surfaceId...]
outputStreamIds: [streamId...]
```

### 2. 补 framework 生成的 metadata

对第一项（逻辑相机）的 metadata 写入：

- `ANDROID_REQUEST_OUTPUT_STREAMS`：这次 request 要哪些输出流
- `ANDROID_REQUEST_INPUT_STREAMS`：只有 reprocess 才写
- `ANDROID_REQUEST_ID`：App 可见的 request id

注意：`requestId` 是这次提交 list 的编号；`frameNumber` 要到 RequestThread 才分配。

### 为什么 metadata 里还要有 OUTPUT_STREAMS

关键：**这个 tag 不是给 HAL 的，HAL 看不到。**

流程是：

```
App 只给 Surface
  → CameraDeviceClient 推导出 outputStreamIds
  → 写进 ANDROID_REQUEST_OUTPUT_STREAMS（内部施工单）
  → Camera3Device::createCaptureRequest() 读它，找到 Camera3OutputStream
  → 建好 CaptureRequest::mOutputStreams / mOutputSurfaces
  → erase 掉这个 tag
  → RequestThread 再取 buffer
  → HAL 只看到 settings + output_buffers[]
```

所以它不是“再描述一次 buffer”，而是：

- 提交时 buffer 还不存在，只有 Surface；
- `Camera3Device` 需要先知道“这次要哪些流”，才能去准备 buffer；
- `SurfaceMap` 只提供 `streamId → surfaceId`，还需要一份“stream 列表”；
- API1 路径只传 metadata，也靠这个 tag 告诉 `Camera3Device` 输出流。

一个类比：`OUTPUT_STREAMS` 是给 `Camera3Device` 的**施工单**，
HAL 最终收到的是**实际的托盘（buffer）**，不是施工单。

### 3. 组装物理相机 settings

`PhysicalCameraSettingsList`：

- 第一项必须是逻辑相机
- 后面是物理相机
- 物理相机的 settings 会按 `AVAILABLE_PHYSICAL_CAMERA_REQUEST_KEYS` 过滤
- 物理相机 id 必须出现在本次 request 的输出流里

### 4. 分流

```cpp
if (streaming) {
    mDevice->setStreamingRequestList(...);  // 进 mRepeatingRequests
} else {
    mDevice->captureList(...);             // 进 mRequestQueue
}
```

## 为什么 requestId 和 frameNumber 会不一致

它们不是一套编号，分配时机和作用域都不同：

| | `requestId` | `frameNumber` |
|---|---|---|
| 谁分配 | `CameraDeviceClient` | `RequestThread` |
| 什么时候 | App 提交时 | 请求从队列取出、准备发 HAL 时 |
| 作用域 | per client | per camera device |
| 标识什么 | 一次提交/一个请求对象 | 一帧在 HAL 流水线里的顺序 |

常见的不一致来源：

1. **repeating**：同一个 requestId 会循环很多次，每次拿到新的 frameNumber。
2. **burst**：一次提交里多个 request 可能共用一个 requestId，但每帧各有 frameNumber，
   用 `burstId` 区分第几帧。
3. **HFR**：一次批处理提交多帧，batch 内各帧都拿到自己的 frameNumber；
   只有最后一帧 `hasCallback = true`，但仍是一个 requestId 对应多帧。
4. **shared session**：多个 client 各有自己的 requestId 空间，但共享同一个
   Camera3Device 的 frameNumber 序列。

补充：请求在出队前被 clear / cancel / flush 时，`RequestThread::clear()` 仍会给队列里的请求
分配“本应使用的” `frameNumber = mFrameNumber++`，并以 `ERROR_CAMERA_REQUEST` 通知；
`requestId` 也不会回收复用。所以两者不对应不是靠“取消时不分配 frameNumber”造成的。

一个类比：

- `requestId` 像**快递单号**：你这一次下单的编号。
- `frameNumber` 像**流水线工位号**：每一帧实际进入 ISP 的顺序。
- 一个订单可能有多件商品（burst），也可能循环下单（repeating），所以单号和工位号
  不是一一对应。

## 它不做什么

- 不分配 `frameNumber`
- 不从 BufferQueue dequeue buffer
- 不写 request FMQ（那是后面 `AidlHalInterface::processBatchCaptureRequests()` 做的）
- 不决定 HFR batch size

它只负责：**校验、Surface→stream 映射、补 metadata、交给 Camera3Device。**

## 非核心（先知道有这回事）

- 权限校验、dynamic range profile 组合、sensor pixel mode 一致性都在这里做。
- composite stream（Depth/HEIC/JPEG_R）会在这里展开成多个内部 stream。
- 结果方向的 FMQ（`mResultMetadataQueue`）是 client 自己的，和请求 FMQ 不是同一条。

## 小测（场景题）

App 提交一个 request，指定了一个 `Surface`。`CameraDeviceClient` 在交给
`Camera3Device` 之前，最关键的动作是？

- **A.** 分配 `frameNumber`，并从 BufferQueue dequeue 一个 buffer。
- **B.** 用 `mStreamMap` 把 Surface 查成 `{streamId, surfaceId}`，把输出流列表写进
  `ANDROID_REQUEST_OUTPUT_STREAMS`，并补上 `requestId`。
- **C.** 直接把 metadata 写进 request FMQ，让 HAL 来读。

## 答案

**B。**

- A 是 `RequestThread` 后面做的事。
- C 是 `AidlHalInterface::processBatchCaptureRequests()` 做的事，不在 client 层。
