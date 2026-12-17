# Camera Framework 请求链路知识库

> 代码基线：`aosp-frameworks-av`，`services/camera/libcameraservice`
> 分支：`heads/android-17.0.0_r2`，当前 commit：`358ba8a`
> 范围：App 发起 capture / burst / repeating / reprocess / ZSL / HFR 等 request 后，
> Camera Framework（cameraserver 内的 `CameraDeviceClient` + `Camera3Device`）如何处理
> metadata 与 buffer，如何把请求交给 HAL，以及结果如何回到 App。
> 不展开：open/close、Camera1 API、HAL 驱动内部实现。

---

## 0. 这份知识库怎么用

- 先读「1. 总图」和「2. 三个平面」，建立心智模型。
- 然后按「14. 课程计划」逐课学习。每课只解决一个问题，配 2～4 道检查题。
- 代码锚点写成 `文件:符号`，少数地方带行号；行号只用于当前 commit，换版本后以符号为准。
- 建议的阅读顺序不是文件顺序，而是「一条 request 的生命周期」：
  会话 → 请求组装 → 入队 → RequestThread → HAL → 回调 → App。

### 0.1 对账体系速查（requestId / frameNumber / burstId / bufferId）

这是最容易散落在各节、但必须一次记清的一组概念。

| 编号 | 谁分配 | 作用域 | 用途 |
|---|---|---|---|
| `requestId` | `CameraDeviceClient::mRequestIdCounter` | per client / 一次 `submitRequestList` | App 可见的请求身份；可一对多 |
| `frameNumber` | `RequestThread::mFrameNumber` | per camera device / 一帧 | `mInFlightMap` 的 key；HAL 结果/快门/错误都用它 |
| `burstId` | `convertMetadataListToRequestListLocked()` | burst 内 | 区分同一个 requestId 下的第几帧 |
| `bufferId` | `BufferRecords` | 每个 buffer | HAL 复用 buffer handle 的缓存 ID，不参与 metadata 对账 |

关键规则：

- **`frameNumber` 是 CFW 自己分配的**：由 `Camera3Device::RequestThread::mFrameNumber`
  在请求出队时 `mFrameNumber++`，不是 HAL 分配；HAL 只在
  `processCaptureResult` / `notify` 里原样回传。
- 分配时机是“请求从队列取出、准备提交给 HAL”时，不是 App 调用
  `submitRequestList` 时。被 `clear` / `cancel` 的请求也会消耗一个 frameNumber，
  保证这个号不会被复用。
- **App 侧主键是 `requestId`**：`CaptureResultExtras` 里同时带 `requestId` 和
  `frameNumber`，App 用 requestId 认“哪次请求”，用 frameNumber 认“哪一帧”。
- **HAL 侧主键是 `frameNumber`**：`camera_capture_request_t`、`camera_capture_result_t`、
  `camera_shutter_msg_t`、`camera_error_msg_t` 都带 `frame_number`。
- `processCaptureRequest` 返回的是“处理了多少个 request”，不是返回 requestId；
  每个 request 在调用前就已经带好自己的 `frameNumber`。
- `requestId` 也会出现在发给 HAL 的 settings metadata 里，但 HAL 规范上不用它做结果关联；
  结果 metadata 的 `ANDROID_REQUEST_ID` 最终由框架用 `resultExtras` 覆盖。
- `CaptureResultExtras` 是 framework-internal，不发给 HAL（见
  `camera/include/camera/CaptureResult.h` 的注释）。
- 一个 `requestId` 对应多个 `frameNumber` 的典型场景：repeating 每轮新帧、burst 多帧、
  HFR 一次提交多帧。
- shared session 下多个 client 各有自己的 `requestId` 空间，但共享同一个
  `Camera3Device` 的 `frameNumber` 序列。

一句话：

> **CFW 用 `frameNumber` 和 HAL 对账，用 `requestId` 和 App 对账。**
> `requestId` 是订单号，`frameNumber` 是帧流水号。

---

## 1. 一张总图

```
┌──────────────────────────── App 进程 ────────────────────────────┐
│ Java/Kotlin Camera2 API                                          │
│   CameraDevice.createCaptureSession(...)                         │
│   CameraCaptureSession.capture / setRepeatingRequest / ...       │
│   CameraCaptureSession.CaptureCallback.onCaptureStarted/...      │
│            │                                                     │
│            ▼                                                     │
│ native camera2 client（libcamera2ndk / camera2 native）           │
│   ICameraDeviceUser.submitRequestList(...)  ── binder ──┐        │
└──────────────────────────────────────────────────────────┼───────┘
                                                           │
┌────────────────────────── cameraserver 进程 ──────────────▼───────┐
│ CameraService                                                     │
│   └─ CameraDeviceClient        （App 的代理，per-client）          │
│        ├─ mStreamMap / mConfiguredOutputs  （surface ↔ stream）    │
│        ├─ mResultMetadataQueue             （结果 metadata FMQ）   │
│        └─ mDevice ─────────────┐                                  │
│                                ▼                                  │
│ Camera3Device                  （框架侧 device，per-camera）       │
│   ├─ mOutputStreams / mInputStream （Camera3Stream 集合）          │
│   ├─ mRequestThread                （请求调度线程）                │
│   ├─ mInFlightMap                  （在途请求账本）                │
│   ├─ mResultQueue                  （结果队列）                    │
│   └─ mInterface ───────────────┐                                  │
│                                │ AIDL / HIDL                       │
└────────────────────────────────┼──────────────────────────────────┘
                                 │
┌────────────────────────────────▼──────────────────────────────────┐
│ Camera HAL / provider 进程（或 passthrough）                       │
│   ICameraDeviceSession.configureStreams / processCaptureRequest    │
│   ICameraDeviceCallback.processCaptureResult / notify              │
│   requestStreamBuffers / returnStreamBuffers                       │
│            │                                                       │
│            ▼                                                       │
│         ISP / sensor / gralloc / BufferQueue                       │
└────────────────────────────────────────────────────────────────────┘
```

一句话主线：

> **App 的 request 先在 `CameraDeviceClient` 被翻译成「streamId + surfaceId + metadata」，
> 再在 `Camera3Device` 里变成带 frameNumber 的 `CaptureRequest`；
> RequestThread 为它取出输出 buffer，登记到 `InFlightRequest`，然后批量交给 HAL。
> HAL 用 `processCaptureResult` 还 metadata 和 buffer，用 `notify(SHUTTER)` 还快门时间；
> 框架把三者按 frameNumber 对齐，最后 metadata 进结果队列回到 App，buffer 回到 Surface 的消费者。**

---

## 2. 三个平面：不要把它们混在一起

Camera 请求链路里同时有三条流，初学最容易混。

### 2.1 Metadata 平面（控制参数 + 结果参数）

- 类型：`CameraMetadata` / `camera_metadata_t`，本质是「按 tag 排序的二进制 entry 数组」。
- 请求方向：App 的 `CaptureRequest` → `PhysicalCameraSettingsList` → `camera_capture_request_t.settings`
  → HAL `processCaptureRequest`。
- 结果方向：HAL `processCaptureResult` → `camera_capture_result_t.result`
  → `CaptureResult.mMetadata` → App 的 `TotalCaptureResult`。
- 大块 metadata 可能走 FMQ（Fast Message Queue），不占 binder 参数：
  - 请求 FMQ：`ICameraDeviceSession.getCaptureRequestMetadataQueue()`
  - 结果 FMQ：`ICameraDeviceSession.getCaptureResultMetadataQueue()`
  - 代码：`AidlCamera3Device::AidlHalInterface::processBatchCaptureRequests()`
    里写 `mRequestMetadataQueue`；`processOneCaptureResultLockedT()` 里读 `fmq`。
- `camera_metadata_t` 在使用前通常要 `sort()`，HAL 侧访问才是 O(log n)。

### 2.2 Buffer 平面（图像输出/输入）

- 类型：`buffer_handle_t`（gralloc handle）+ `acquire_fence` / `release_fence`。
- 每个 output stream 对应一个 `Camera3OutputStream`，它包着一个 `Surface`（`ANativeWindow`），
  底层是 BufferQueue。
- 请求方向：RequestThread 调 `Camera3Stream::getBuffer()` → `Surface::dequeueBuffer()`
  拿到一个空 buffer，填进 `camera_capture_request_t.output_buffers`。
- 结果方向：HAL 处理完，把同一个 buffer handle 还回来；框架调
  `Camera3Stream::returnBuffer()` → `Surface::queueBuffer()`，消费者（ImageReader /
  SurfaceView / encoder）才能拿到这一帧。
- HAL 只传 handle / bufferId，不传像素数据；像素在 gralloc 里。

### 2.3 Callback / 结果平面（通知与同步）

HAL 通过 `ICameraDeviceCallback` 回调三类东西：

| HAL 回调 | 含义 | 框架入口 |
|---|---|---|
| `processCaptureResult` | 还 result metadata 和/或 output/input buffer | `Camera3Device::processCaptureResult()` |
| `notify(SHUTTER)` | 这一帧曝光开始，给 shutter timestamp | `notifyShutter()` |
| `notify(ERROR_*)` | device/request/result/buffer 错误 | `notifyError()` |

关键：**metadata、buffer、shutter 可能以任意顺序到达**。框架用 `InFlightRequest`
按 `frameNumber` 暂存，等三样齐了才认为这一帧完成。

---

## 3. 角色表：谁负责什么

| 角色 | 典型类/接口 | 文件 | 职责 |
|---|---|---|---|
| App API | `CameraDevice` / `CameraCaptureSession` | frameworks/base | 组装 `CaptureRequest`，选择输出 Surface |
| App→Service 接口 | `ICameraDeviceUser` | `hardware/interfaces/camera/...` | `submitRequestList`、`endConfigure`、`createStream` 等 |
| App 回调接口 | `ICameraDeviceCallbacks` | 同上 | `onCaptureStarted`、`onResultReceived`、`onDeviceError` |
| Client 代理 | `CameraDeviceClient` | `api2/CameraDeviceClient.cpp` | 权限/参数校验、surface→stream 映射、requestId、结果 FMQ |
| Client 基类 | `Camera2ClientBase` | `common/Camera2ClientBase.cpp` | 创建设备、注册通知回调、通用 disconnect |
| 框架设备 | `Camera3Device` | `device3/Camera3Device.cpp` | 流配置、请求队列、in-flight 记账、结果分发 |
| 请求线程 | `Camera3Device::RequestThread` | 同上 | 取请求、取 buffer、批量提交 HAL |
| HAL 抽象 | `Camera3Device::HalInterface` | 同上 | AIDL/HIDL 的统一封装 |
| AIDL 实现 | `AidlCamera3Device` | `device3/aidl/AidlCamera3Device.cpp` | AIDL session、FMQ、bufferId |
| HIDL 实现 | `HidlCamera3Device` | `device3/hidl/HidlCamera3Device.cpp` | HIDL session（兼容旧 HAL） |
| Provider 管理 | `CameraProviderManager` | `common/CameraProviderManager.cpp` | 枚举 provider、打开 session |
| 输出流 | `Camera3OutputStream` | `device3/Camera3OutputStream.cpp` | 包装 Surface，dequeue/queue buffer |
| 输入流 | `Camera3InputStream` | `device3/Camera3InputStream.cpp` | reprocess 的输入 buffer |
| 共享流 | `Camera3SharedOutputStream` / `Camera3StreamSplitter` | `device3/` | 一个 HAL stream 分发给多个 Surface |
| Buffer 记录 | `BufferRecords` | `device3/BufferUtils.cpp` | frame/stream→handle、bufferId 缓存 |
| 结果队列消费 | `FrameProcessorBase` | `common/FrameProcessorBase.cpp` | 从 `Camera3Device` 取结果，回调 client |

---

## 4. 会话建立：request 之前发生了什么

> 这一节只讲和 request 强相关的部分，不讲 open/close 的权限与生命周期。

### 4.1 App 侧

```java
CameraDevice.createCaptureSession(
    List<OutputConfiguration> outputs,
    CameraCaptureSession.StateCallback cb,
    Handler handler)
```

每个 `OutputConfiguration` 里有一个或多个 `Surface`，以及 width/height/format/
usage/dynamicRangeProfile/streamUseCase 等。Camera2 native 侧最终会调用：

- `ICameraDeviceUser.createStream(OutputConfiguration)` → 返回 `streamId`
- `ICameraDeviceUser.endConfigure(operatingMode, sessionParams, ...)`
  或新一点的 `configureStreams(SessionConfigurationAndStreamIds)`。

### 4.2 `CameraDeviceClient` 做什么

`CameraDeviceClient::createStreamLocked()`（`api2/CameraDeviceClient.cpp`）：

1. 校验 `OutputConfiguration`、物理 camera id、surface 类型。
2. 用 `SessionConfigurationUtils::createConfiguredSurface()` 把 App 的 `Surface`
   包装成相机可用的 Surface（设置 usage、format、dataspace、transform 等）。
3. 调 `mDevice->createStream(...)`，拿到框架分配的 `streamId` 和每个 surface 的 `surfaceId`。
4. 记到三张表：
   - `mStreamMap: SurfaceKey → {streamId, surfaceId}`
   - `mConfiguredOutputs: streamId → OutputConfiguration`
   - `mStreamInfoMap: streamId → OutputStreamInfo`
5. 返回 `streamId` 给 App。

`Camera3Device::createStream()` 内部会创建 `Camera3OutputStream`（或共享/组合流），
并把它放进 `mOutputStreams`。此时流还没有真正配置到 HAL。

### 4.3 `endConfigure` 才真正配置 HAL

`CameraDeviceClient::endConfigureLocked()` → `Camera3Device::configureStreams()`
→ `Camera3Device::configureStreamsLocked()`（`device3/Camera3Device.cpp`）：

1. 如果输入流存在，先清掉旧的 input buffer。
2. 组装 `camera_stream_configuration`：
   - `num_streams`
   - `streams[]`：每个 `camera_stream_t` 有 id/type/width/height/format/data_space/usage/rotation/
     max_buffers/physical_camera_id/group_id 等
   - `operation_mode`：NORMAL / CONSTRAINED_HIGH_SPEED / OFFLINE?
   - `use_hal_buf_manager` / `hal_buffer_managed_streams`
3. 对每个流调 `startConfiguration()`，然后调
   `mInterface->configureStreams(sessionParams, &config, bufferSizes, logId)`。
4. HAL 返回 `HalStream[]`，框架把 HAL 可能改写的字段写回：
   - `overrideFormat` / `overrideDataSpace`（通常只允许 `IMPLEMENTATION_DEFINED` 被改写）
   - `producerUsage` / `consumerUsage`
   - `maxBuffers`
   - `supportOffline`
   - 是否启用 HAL buffer manager
5. 对每个流调 `finishConfiguration()`，连接 BufferQueue（`connect(NATIVE_WINDOW_API_CAMERA)`）。
6. 状态从 `STATUS_CONFIGURED` 进入可接收请求的状态。

**关键概念：streamId 和 surfaceId 不是一回事。**

- `streamId`：框架/HAL 视角的一条流，HAL 的 `configureStreams` 和 `processCaptureRequest`
  都用它。
- `surfaceId`：同一个 stream 里某个具体 Surface 的索引。共享流/多 Surface 流里，
  一个 stream 可能对应多个 Surface。
- `SurfaceMap = map<streamId, vector<surfaceId>>`，request 提交时由
  `CameraDeviceClient::insertSurfaceLocked()` 生成。

### 4.4 BufferQueue 什么时候连上

`Camera3OutputStream::configureQueueLocked()` / `configureConsumerQueueLocked()`：

- `mConsumer->connect(NATIVE_WINDOW_API_CAMERA, listener, ...)`
- 设置 usage / scaling mode / dimensions / format / dataspace / transform
- 设置 dequeue timeout（非 SurfaceView/TextureView 时）
- 如果使用框架 buffer manager，还会 `Surface::allowAllocation(false)`，由
  `Camera3BufferManager` 负责分配。

到这里，App 的 Surface 已经变成相机可以 dequeue/queue 的生产端。

---

## 5. App 的请求类型：先分类，再看差异

App 层看起来有很多 API，落到 `CameraDeviceClient::submitRequestList()` 其实只有几个维度：

1. **一次还是多次**：单个 request / request list（burst）
2. **是否重复**：`streaming=false`（一次性）/ `streaming=true`（repeating）
3. **是否有输入 buffer**：普通 capture / reprocess
4. **是否高帧率批处理**：普通 session / constrained high speed session
5. **是否共享/离线**：普通 / shared session / offline session

### 5.1 类型矩阵

| App API / 场景 | Service 入口 | `streaming` | 输入 buffer | 关键差异 |
|---|---|---|---|---|
| `capture()` | `submitRequest` → `submitRequestList` | false | 无 | 单帧，进 `mRequestQueue` |
| `captureBurst()` | `submitRequestList` | false | 无 | 一个 list，每帧 burstId 递增 |
| `setRepeatingRequest()` | `submitRequest` → `submitRequestList` | true | 无 | 进 `mRepeatingRequests`，循环取 |
| `setRepeatingBurst()` | `submitRequestList` | true | 无 | 整个 list 作为 repeating 单元 |
| reprocess capture | `submitRequestList` | false | 有 | `mIsReprocess=true`，必须配置 input stream |
| ZSL still capture | 普通 `capture()` | false | 无 | metadata 里 `CONTROL_ENABLE_ZSL=true` + still intent |
| HFR（高速视频） | `setRepeatingBurst`（constrained session） | true | 无 | `mBatchSize>1`，一次向 HAL 提交多帧 |
| shared session | 共享设备上的 `submitRequestList` | 可 true/false | 无 | 多 client 共享 stream，结果按 requestId 过滤 |
| offline session | `switchToOffline` 后由 offline session 处理 | - | 可能有 | 相机关闭后继续处理已排队 buffer |

### 5.2 单帧 capture

```
App: session.capture(request, callback)
  → ICameraDeviceUser.submitRequest(request, streaming=false)
  → CameraDeviceClient::submitRequestList({request}, false)
  → Camera3Device::captureList(...)
  → submitRequestsHelper(..., repeating=false)
  → RequestThread::queueRequestList(...)
```

### 5.3 burst

`captureBurst(List<CaptureRequest>)` 走同一个 `submitRequestList`，只是 list 有多项。
`convertMetadataListToRequestListLocked()` 会：

- 为每个 request 创建 `CaptureRequest`
- `mResultExtras.burstId = burstId++`
- 从 metadata 里取 `ANDROID_REQUEST_ID` 填 `mResultExtras.requestId`
- 共享同一个 `requestTimeNs`

它们按顺序进 `mRequestQueue`，RequestThread 可以一次取多个（取决于 `mBatchSize`，
普通 session 通常是 1）。

### 5.4 repeating

`setRepeatingRequest` / `setRepeatingBurst` 把整个 list 放进 `mRepeatingRequests`。
`RequestThread::waitForNextRequestLocked()` 的逻辑：

- 如果 `mRequestQueue` 为空且 `mRepeatingRequests` 非空：
  - 取 repeating list 的第一项作为本次请求
  - 把剩余项插入 `mRequestQueue`
  - 更新 `mRequestTimeNs = systemTime()`（repeating 的原始时间戳会过期）
- 下一轮再重复，形成循环。

注意：repeating 不是 HAL 自己循环，而是**框架每取一帧就重新入队**。

### 5.5 reprocess（带输入 buffer）

App 用 `CameraDevice.createReprocessCaptureRequest(TotalCaptureResult)` 创建请求，
再 `session.capture()`。关键字段：

- `request.mIsReprocess = true`
- `request.mPhysicalCameraSettings.size()` 必须为 1（不支持多物理相机 reprocess）
- 必须已经配置 input stream
- 不能是 streaming

`CameraDeviceClient` 会：

- 校验 input stream 已配置
- 在 metadata 里加 `ANDROID_REQUEST_INPUT_STREAMS = inputStreamId`
- 在 `Camera3Device::createCaptureRequest()` 里把该 tag 读出来，设置
  `CaptureRequest::mInputStream`，然后 **erase** 这个 tag
- `RequestThread::waitForNextRequestLocked()` 调 `mInputStream->getInputBuffer()`
- `prepareHalRequests()` 把 `halRequest->input_buffer` 指向这个 buffer

返回时，HAL 在 `processCaptureResult` 里带回 input buffer，框架调
`Camera3Stream::returnInputBuffer()` 还给输入流的 BufferQueue。

### 5.6 ZSL

ZSL 不是独立 API，而是一种 request 语义：

- `ANDROID_CONTROL_ENABLE_ZSL = TRUE`
- 通常 `ANDROID_CONTROL_CAPTURE_INTENT = STILL_CAPTURE`

`prepareHalRequests()` 会读这两个 tag，填 `InFlightRequest`：

- `stillCapture`
- `zslCapture`

结果侧用独立的“下一帧号”计数器做顺序检查：

- `mNextZslStillResultFrameNumber`
- `mNextZslStillShutterFrameNumber`

ZSL 的 buffer 和普通 still capture 一样走 output stream，只是 HAL 可能从内部
ZSL ring buffer 里挑一帧，而不是等当前 sensor 曝光。

### 5.7 HFR（constrained high speed）

普通 session 的 `mBatchSize` 默认 1。HFR session 下：

- `Camera3Device` 的 `mIsConstrainedHighSpeedConfiguration = true`
- `convertMetadataListToRequestListLocked()` 调 `applyMaxBatchSizeLocked()`
- 根据 `ANDROID_CONTROL_AVAILABLE_HIGH_SPEED_VIDEO_CONFIGURATIONS` 和
  `AE_TARGET_FPS_RANGE` 算出 `batchSize`
- 把 batch 内第一个 request 的 `mBatchSize` 设为该值，并设置 video stream 的 batch size
- `RequestThread::waitForNextRequestBatch()` 一次凑齐 `batchSize` 个请求
- `prepareHalRequests()` 为每个请求取 buffer
- `sendRequestsBatch()` 调 HAL 的 `processCaptureRequest(vector<...>)` 一次提交多帧
- `registerInFlight()` 时，batch 内**非最后一个**请求 `hasCallback=false`
  （App 只收到 batch 最后一帧的回调，减少 callback 压力；buffer 仍然会返回）

### 5.8 shared / offline（进阶，先知道存在）

- shared session：多个 client 共享同一个 `Camera3Device`，`Camera3SharedOutputStream`
  用 `Camera3StreamSplitter` 把一个 HAL stream 分发给多个 Surface；结果按
  requestId 过滤后分发给对应 client。
- offline session：`switchToOffline()` 后，相机会话关闭，但已经配置的 stream
  可以由 `Camera3OfflineSession` 继续处理（例如离线 JPEG 编码）。主线先不展开。

---

## 6. 请求进入 framework：`CameraDeviceClient::submitRequestList()`

代码：`api2/CameraDeviceClient.cpp:394`（`submitRequestList`）

这是 App 请求进入 CFW 的第一站。按顺序看它做了什么。

### 6.1 前置校验

- `checkPidStatus()`：调用者进程还活着。
- `mDevice` 非空。
- request list 非空。
- shared mode 下只有 primary client 能提交。
- reprocess 的约束（input stream、非 streaming、单物理相机）。
- 每个 request 必须有 settings。
- 第一个 settings 的 camera id 必须是逻辑相机 id。
- 必须有至少一个输出 target（surface 或 streamIdx/surfaceIdx）。
- 动态范围 profile 组合合法。
- 高分辨率 sensor 的 `CONTROL_SENSOR_PIXEL_MODE` 与配置的 stream 一致。
- 权限校验 `enforceRequestPermissions()`。

这些校验失败会直接返回 binder error，不会进入 `Camera3Device`。

### 6.2 把 Surface 翻译成 streamId / surfaceId

两种输入形式：

1. 旧形式：`request.mSurfaceList`（`sp<Surface>` 列表）
2. 新形式：`request.mStreamIdxList` + `request.mSurfaceIdxList`

对每个 Surface：

- `getSurfaceKey(surface)` 拿唯一 ID
- 在 `mStreamMap` 里查 `{streamId, surfaceId}`
- `insertSurfaceLocked()` 把结果写进 `SurfaceMap` 和 `outputStreamIds`
- 如果这个 Surface 属于 composite stream（Depth/HEIC/JPEG_R），走
  `CompositeStream::insertGbp()`，可能展开成多个内部 stream

同时收集：

- `requestedPhysicalIds`：这个 request 用到的物理相机 id
- `dynamicProfileBitmap`：所有输出 surface 的 dynamic range profile 按位或

### 6.3 组装 `PhysicalCameraSettingsList`

`PhysicalCameraSettingsList` 是 `List<PhysicalCameraSettings>`，每项：

```cpp
struct PhysicalCameraSettings {
    std::string cameraId;
    CameraMetadata metadata;
    ...
};
```

规则：

- 第一项必须是逻辑相机（`mDevice->getId()` 或 `mOriginalCameraId`）。
- 物理相机的 settings 会按 `ANDROID_REQUEST_AVAILABLE_PHYSICAL_CAMERA_REQUEST_KEYS`
  过滤，只保留 HAL 支持的 key。
- 如果某个物理相机 id 不在本次 request 的输出 stream 里，直接拒绝。
- `enforceRequestPermissions()` 只检查第一项（逻辑相机）的 metadata。

### 6.4 写入 framework 生成的 metadata

对第一项（逻辑相机）的 metadata：

```cpp
metadata.update(ANDROID_REQUEST_OUTPUT_STREAMS, outputStreamIds...);
metadata.update(ANDROID_REQUEST_INPUT_STREAMS, &inputStreamId, 1); // reprocess
metadata.update(ANDROID_REQUEST_ID, &submitInfo->mRequestId, 1);
```

- `ANDROID_REQUEST_OUTPUT_STREAMS`：告诉 `Camera3Device` 这个 request 要哪些流。
- `ANDROID_REQUEST_INPUT_STREAMS`：reprocess 的输入流。
- `ANDROID_REQUEST_ID`：App 可见的 request id，由 `mRequestIdCounter++` 分配。

### 6.5 分流到 capture / repeating

```cpp
if (streaming) {
    mDevice->setStreamingRequestList(metadataRequestList, surfaceMapList, ...);
} else {
    mDevice->captureList(metadataRequestList, surfaceMapList, ...);
}
```

两者都进 `Camera3Device::submitRequestsHelper()`，只是 `repeating` 参数不同。

---

## 7. `Camera3Device` 内部对象：请求的“账本”

### 7.1 `CaptureRequest`

代码：`device3/Camera3Device.h:725`

它是框架内部对一次请求的完整描述：

```cpp
PhysicalCameraSettingsList mSettingsList;   // 逻辑 + 物理相机 metadata
sp<Camera3Stream> mInputStream;             // reprocess 输入流
camera_stream_buffer_t mInputBuffer;        // 输入 buffer
Vector<sp<Camera3OutputStreamInterface>> mOutputStreams;
SurfaceMap mOutputSurfaces;                 // streamId -> surfaceId 列表
CaptureResultExtras mResultExtras;          // requestId / frameNumber / burstId
int mBatchSize;                             // HFR 批大小
bool mRepeating;
bool mRotateAndCropAuto;
bool mAutoframingAuto;
bool mZoomRatioIs1x;
nsecs_t mRequestTimeNs;
bool mDistortionCorrectionUpdated;
bool mRotationAndCropUpdated;
bool mZoomRatioUpdated;
...
```

注意：`mResultExtras.frameNumber` 在**入队时**才赋值，不是 App 给的。
`mResultExtras.requestId` 来自 App metadata 的 `ANDROID_REQUEST_ID`。
`mResultExtras.burstId` 由 `convertMetadataListToRequestListLocked()` 递增。

### 7.2 `RequestList`、队列、repeating

```cpp
typedef List<sp<CaptureRequest>> RequestList;

RequestList mRequestQueue;       // 一次性请求队列
RequestList mRepeatingRequests;  // repeating 请求模板
bool mFirstRepeating;
```

`queueRequestList()` 把新请求追加到 `mRequestQueue` 并 signal。
`setRepeatingRequests()` 替换 `mRepeatingRequests` 并 signal。
`clearRepeatingRequests()` 清空 repeating，但已经进入队列的请求还会继续。

### 7.3 `InFlightRequest`

代码：`device3/InFlightRequest.h:112`

这是“已经交给 HAL、还没完全回来”的请求账本。核心字段：

| 字段 | 含义 |
|---|---|
| `shutterTimestamp` | HAL `notify(SHUTTER)` 给的时间；0 表示还没收到 |
| `sensorTimestamp` | result metadata 里的 `ANDROID_SENSOR_TIMESTAMP` |
| `requestStatus` | OK / 错误码 |
| `haveResultMetadata` | 是否收到最终 metadata |
| `numBuffersLeft` | 还差多少个 buffer（input + output）没回来 |
| `resultExtras` | requestId / frameNumber / burstId / partialResultCount 等 |
| `hasInputBuffer` | 是否 reprocess |
| `pendingMetadata` | 已收到 metadata 但 shutter 还没到，先缓存 |
| `collectedPartialResult` | 已经收到的 partial metadata 汇总 |
| `pendingOutputBuffers` | 已收到 buffer 但 shutter 还没到，先缓存 |
| `hasCallback` | 是否要给 App 回调（HFR 非最后一帧为 false） |
| `stillCapture` / `zslCapture` | 用于结果顺序检查 |
| `physicalCameraIds` | 本次请求涉及的物理相机 |
| `outputSurfaces` / `transform` | buffer 回队时用的 surface 列表和 transform |
| `errorBufStrategy` | buffer 出错时 CACHE / RETURN / RETURN_NOTIFY |

完成条件（`Camera3OutputUtils.cpp:removeInFlightRequestIfReadyLocked`）：

```cpp
numBuffersLeft == 0 &&
(skipResultMetadata || (haveResultMetadata && shutterTimestamp != 0))
```

也就是说：

- 所有 input/output buffer 都回来了
- 最终 metadata 到了
- shutter 通知到了
- 或者这是一个失败请求，metadata 可以跳过

三者缺一不可（失败请求除外）。

---

## 8. `RequestThread`：请求如何被调度到 HAL

代码：`device3/Camera3Device.cpp:3924`（`threadLoop`）

### 8.1 `threadLoop()` 主循环

```cpp
if (waitIfPaused()) return true;

waitForNextRequestBatch();          // 1. 凑一批请求
if (mNextRequests.empty()) return true;

for each nextRequest:
    overrideTestPattern()
    overrideAutoRotateAndCrop()
    overrideAutoframing()
    injectSessionParams()

updateSessionParameters(...)        // 2. 检查是否需要重配 stream
if (需要重配) {
    reconfigureCamera(...)          //    暂停、configureStreams、恢复
}

prepareHalRequests();               // 3. 取 buffer、填 HAL request、登记 in-flight
sendRequestsBatch();                // 4. 调 HAL processCaptureRequest
mNextRequests.clear();
```

### 8.2 `waitForNextRequestBatch()`

- 从 `mRequestQueue` / `mRepeatingRequests` 取第一个请求
- 读它的 `mBatchSize`
- 继续取，直到凑够 batchSize 或队列空
- 如果凑不齐，`cleanUpFailedRequests(sendRequestError=true)`，这些请求以错误结束

普通 session 的 `mBatchSize` 是 1，所以通常一次只取一个。
HFR 的 batchSize 可能是 8/16/32，取决于 HAL 能力和 FPS 配置。

### 8.3 `waitForNextRequestLocked()`

关键动作：

- 如果队列空、repeating 非空：把 repeating 展开到队列
- 给请求分配 `frameNumber = mFrameNumber++`
- 设置 `afTriggerId` / `precaptureTriggerId`
- 如果是 reprocess，取 input buffer
- 如果队列空且 repeating 也空：标记 RequestThread idle，通知 StatusTracker

**frameNumber 是框架分配的单调递增序号，HAL 和结果都靠它对齐。**
它和 App 的 `requestId` 是两套编号。

### 8.4 `prepareHalRequests()`

这是 metadata 和 buffer 真正“合流”的地方。按请求逐个处理：

1. **trigger 注入**
   - `insertTriggers()`：把 `triggerAutofocus` / `triggerPrecaptureMetering` 等
     排队中的 trigger 临时写进 metadata
   - `addFakeTriggerIds()`：HAL workaround，有 trigger 但没 trigger id 时补一个
   - 请求发完后 `removeTriggers()` 恢复原值

2. **override**
   - `overrideTestPattern()`：camera mute
   - `overrideAutoRotateAndCrop()`：AUTO 旋转裁剪
   - `overrideAutoframing()`：自动构图
   - `overrideSettingsOverride()`：低延迟 zoom
   - 这些 override 会改 metadata，并记录“改过”标志，避免重复处理

3. **坐标/畸变/zoom 修正**
   - `UHRCropAndMeteringRegionMapper`
   - `DistortionMapper`
   - `ZoomRatioMapper`
   - `RotateAndCropMapper`
   - 它们把 App 视角的 crop/metering region 转成 HAL 视角

4. **VNDK / framework-only key 过滤**
   - `filterVndkKeys()`
   - `removeFwkOnlyKeys()`：删掉 `AF_REGIONS_SET`、`ZOOM_METHOD` 等框架内部 key
   - `filterExtensionKeys()`：HAL 不支持 extension 时过滤

5. **metadata 排序与锁定**
   - `metadata.sort()`
   - `halRequest->settings = metadata.getAndLock()`

6. **settings 复用优化**
   - 如果这个请求和上一个请求的 settings 完全相同，且没有 trigger/override，
     `halRequest->settings = nullptr`
   - HAL 看到 `nullptr` 表示“沿用上一次 settings”
   - 这是 HAL3 协议的一部分，不是丢数据

7. **物理相机 settings**
   - `halRequest->num_physcam_settings`
   - `halRequest->physcam_id[]`
   - `halRequest->physcam_settings[]`

8. **输入 buffer**
   - reprocess 时 `halRequest->input_buffer = &mInputBuffer`
   - 同时填 `input_width` / `input_height`

9. **输出 buffer**
   - 对每个 output stream：
     - 如果是 HAL buffer managed stream：`buffer.buffer = nullptr`，HAL 之后通过
       `requestStreamBuffers` 来要
     - 否则：`outputStream->getBuffer(&buffer, waitDuration, surfaceIds)`
   - `getBuffer()` 内部是 `Surface::dequeueBuffer()`，可能阻塞等待
   - 如果拿不到 buffer（超时/abandoned），返回 `TIMED_OUT`，这一批请求失败并清理

10. **登记 in-flight**
    - `registerInFlight(frameNumber, totalNumBuffers, resultExtras, ...)`
    - `totalNumBuffers = input buffer + output buffers`
    - 此时 `mInFlightMap` 里多了一项

### 8.5 `sendRequestsBatch()`

```cpp
vector<camera_capture_request_t*> requests;
for each nextRequest:
    requests.push_back(&nextRequest.halRequest);

mInterface->processBatchCaptureRequests(requests, &numRequestProcessed);
```

AIDL 实现里：

- `wrapAsAidlRequest()` 把 `camera_capture_request_t` 转成 AIDL `CaptureRequest`
- 为每个 buffer 生成/查找 `bufferId`
- 把 `(frameNumber, streamId) → buffer_handle_t` 记到 `BufferRecords`
- metadata 优先写 request FMQ；写不下就内联到 `settings.metadata`
- 调 `ICameraDeviceSession.processCaptureRequest(captureRequests, cachesToRemove, &numRequests)`

HIDL 实现类似，只是类型和 FMQ 不同。

### 8.6 一次请求的时序（普通 capture）

```
App thread            RequestThread                 HAL
   |                       |                         |
   | submitRequestList     |                         |
   |---------------------->|                         |
   |                       | queueRequestList        |
   |                       |--+                      |
   |                       |  | waitForNextRequest   |
   |                       |<–+                      |
   |                       | prepareHalRequests      |
   |                       |  getBuffer (dequeue)    |
   |                       |  registerInFlight       |
   |                       | processCaptureRequest   |
   |                       |------------------------>|
   |                       |                         | sensor exposure
   |                       |<------------------------|
   |                       |  notify(SHUTTER)        |
   |                       |<------------------------|
   |                       |  processCaptureResult   |
   |                       |  (metadata + buffers)   |
   |                       |                         |
   |                       | sendCaptureResult       |
   |                       | returnBuffer (queue)    |
   |<----------------------|                         |
   | onCaptureStarted      |                         |
   | onResultReceived      |                         |
```

实际顺序不保证：`processCaptureResult` 可能先于 `notify(SHUTTER)`，buffer 也可能分多次回来。

---

## 9. HAL 接口：AIDL / HIDL 与 metadata 传递

### 9.1 两个 transport

`CameraService::makeClient()` 根据 provider 的 transport 创建不同 client：

- `IPCTransport::AIDL` → `AidlCamera3Device`（Android 13+ 主流）
- `IPCTransport::HIDL` → `HidlCamera3Device`（兼容旧 provider）

`Camera3Device` 里通过内部抽象 `HalInterface` 统一：

```cpp
virtual status_t configureStreams(...) = 0;
virtual status_t processBatchCaptureRequests(
        std::vector<camera_capture_request_t*>& requests,
        uint32_t* numRequestProcessed) = 0;
virtual status_t flush() = 0;
virtual status_t close() = 0;
...
```

### 9.2 AIDL 的关键接口

- `ICameraDeviceSession`
  - `configureStreams(StreamConfiguration, out HalStream[])`
  - `processCaptureRequest(CaptureRequest[], BufferCache[], out int32 numRequests)`
  - `flush()`
  - `close()`
  - `getCaptureRequestMetadataQueue(out MQDescriptor)`
  - `getCaptureResultMetadataQueue(out MQDescriptor)`
- `ICameraDeviceCallback`
  - `processCaptureResult(CaptureResult[])`
  - `notify(NotifyMsg[])`
  - `requestStreamBuffers(BufferRequest[], out StreamBufferRet[], out BufferRequestStatus)`
  - `returnStreamBuffers(StreamBuffer[])`

### 9.3 Metadata 的两种走法

请求方向（`processBatchCaptureRequests`）：

```cpp
if (mRequestMetadataQueue != nullptr &&
    mRequestMetadataQueue->write(settings, settingsSize)) {
    captureRequest->settings.metadata.resize(0);
    captureRequest->fmqSettingsSize = settingsSize;
} else {
    captureRequest->settings.metadata.assign(settings, settings + settingsSize);
    captureRequest->fmqSettingsSize = 0;
}
```

- FMQ 成功：binder 里只传 `fmqSettingsSize`，metadata 在共享内存队列里。
- FMQ 失败/未启用：metadata 作为 byte vector 内联在 binder 参数里。
- `settings == nullptr`：表示复用上一次 settings（HAL3 语义）。

结果方向（`processOneCaptureResultLockedT`）：

```cpp
readOneCameraMetadataLockedT(fmq, result.fmqResultSize,
                             resultMetadata, result.result.metadata);
r.result = reinterpret_cast<const camera_metadata_t*>(resultMetadata.data());
```

- `fmqResultSize > 0`：从结果 FMQ 读。
- 否则：直接用 `result.result.metadata` 里的 byte vector。
- 读出来后用 `validate_camera_metadata_structure()` 校验。

### 9.4 Buffer 的两种引用方式

| 方式 | 请求里传什么 | 结果里怎么找回 handle |
|---|---|---|
| 普通（框架管理） | `buffer_handle_t` + acquire fence | `BufferRecords::popInflightBuffer(frameNumber, streamId)` |
| HAL buffer manager | `bufferId` 或空 handle | `BufferRecords::popInflightRequestBuffer(bufferId)` |
| 共享/复用 | 第一次传 handle，后续只传 `bufferId` | `getBufferId()` 缓存映射 |

`BufferRecords` 的 key：

- `mInflightBufferMap`: `(frameNumber << 32) | streamId → buffer_handle_t*`
- `mRequestedBufferMap`: `bufferId → (streamId, buffer_handle_t*)`
- `mBufferIdMaps`: 每个 stream 的 `native_handle → bufferId` 缓存

这样 HAL 不需要每帧都重复传一遍 handle，减少 binder 开销。

---

## 10. 返回路径：HAL → CFW → App

### 10.1 `processCaptureResult` 入口

AIDL：

```cpp
AidlCamera3Device::AidlCameraDeviceCallbacks::processCaptureResult(results)
  → AidlCamera3Device::processCaptureResult(results)
  → for each result:
        processOneCaptureResultLocked(states, result, physicalMetadata)
  → camera3::processCaptureResult(states, &r)
```

`processOneCaptureResultLocked` 做类型转换：

- 读 result metadata（FMQ 或 inline）
- 读物理相机 metadata
- 把 AIDL `StreamBuffer` 转成 `camera_stream_buffer_t`
  - `bufferId` → `buffer_handle_t`
  - `releaseFence` → fd
- 输入 buffer 同理
- 填 `camera_capture_result_t`
- 调统一的 `processCaptureResult()`

### 10.2 `processCaptureResult()` 的核心逻辑

代码：`device3/Camera3OutputUtils.cpp:787`

按 frameNumber 找到 `InFlightRequest`，然后：

1. **校验 partial result**
   - 不支持 partial 时，`partial_result` 必须是 1
   - 支持 partial 时，`partial_result` 在 `[1, numPartialResults]`
   - partial 结果 append 到 `collectedPartialResult`，并可选地先发给 App

2. **记录 sensor timestamp**
   - 从 metadata 找 `ANDROID_SENSOR_TIMESTAMP`

3. **扣减 buffer 计数**
   - `numBuffersReturned = output_buffers + (input_buffer ? 1 : 0)`
   - `request.numBuffersLeft -= numBuffersReturned`
   - 小于 0 说明 HAL 多还了，报错

4. **缓存/返回 output buffer**
   - 先 append 到 `request.pendingOutputBuffers`
   - 如果 `shutterTimestamp != 0`，立刻 `collectAndRemovePendingOutputBuffers()` 并返回
   - 否则等 `notifyShutter()` 再返回

5. **处理最终 metadata**
   - 如果不是 partial：
     - 检查物理相机 metadata 数量是否匹配
     - `request.haveResultMetadata = true`
     - `request.errorBufStrategy = ERROR_BUF_RETURN_NOTIFY`
     - 如果 shutter 还没到：`request.pendingMetadata = result->result`
     - 如果 shutter 已到且 `hasCallback`：`sendCaptureResult()`

6. **尝试移除 in-flight**
   - `removeInFlightRequestIfReadyLocked()`
   - 条件：所有 buffer 回来 + 最终 metadata + shutter，或失败请求

### 10.3 `notifyShutter()`

代码：`device3/Camera3OutputUtils.cpp:1320`

1. 按 frameNumber 找 `InFlightRequest`
2. 检查 shutter 顺序（普通 / reprocess / ZSL 三套计数器）
3. 记录 `shutterTimestamp`
4. 如果 `hasCallback`：
   - 给 App 发 `onCaptureStarted`（通过 `listener->notifyShutter`）
   - 如果之前缓存了 `pendingMetadata`，现在 `sendCaptureResult()`
5. 返回 `pendingOutputBuffers`（现在 App 已经知道快门时间了）
6. `removeInFlightRequestIfReadyLocked()`

### 10.4 为什么 buffer 要等 shutter

HAL 可能先还 buffer，再发 shutter。如果框架立刻把 buffer 还给 Surface，App 可能在
`onCaptureStarted` 之前就拿到图像，时间语义会乱。所以：

- 先到的 buffer 放 `pendingOutputBuffers`
- 先到的 metadata 放 `pendingMetadata`
- shutter 一到，再一起放行

这是 `InFlightRequest` 存在的核心原因之一。

### 10.5 结果队列 → App

`sendCaptureResult()` → `insertResultLocked()`：

- 过滤 framework-only dynamic keys
- 设置 vendor tag id
- 修正 metering region
- 写入 `ANDROID_REQUEST_FRAME_COUNT`（注意：不是 `FRAME_NUMBER`）
- 写入 `ANDROID_REQUEST_ID`
- 把 `CaptureResult` 插入 `mResultQueue`
- `mResultSignal.notify_one()`

`FrameProcessorBase` 线程：

```
waitForNextFrame(timeout)
  → getNextResult(&result)
  → processNewFrames()
  → processListeners()
  → CameraDeviceClient::onResultAvailable(result)
```

`CameraDeviceClient::onResultAvailable()`：

1. shared mode 下按 requestId 过滤/映射回 client 的 requestId
2. 把 metadata 写入 `mResultMetadataQueue`（FMQ）
   - 成功：只传 `fmqSize`
   - 失败：内联 `CameraMetadataNative`
3. 物理相机 metadata 同理 `convertToFMQ()`
4. 调 `ICameraDeviceCallbacks::onResultReceived(resultInfo, resultExtras, physicalMetadatas)`
5. 通知 composite streams

App 侧最终收到：

- `onCaptureStarted(resultExtras, timestamp)`
- `onResultReceived(CameraMetadataNative, CaptureResultExtras, physicalMetadatas)`
- `onDeviceError(errorCode, resultExtras)`

### 10.6 Buffer 回到 Surface

`finishReturningOutputBuffers()` → `Camera3Stream::returnBuffer()`：

1. 检查 buffer 是否 outstanding
2. 检查 timestamp 是否递增（不递增则标记 ERROR）
3. `Camera3OutputStream::returnBufferLocked()`
4. `returnAnyBufferLocked()`：
   - 计算 `presentTime`（readout timestamp / timestamp - offset / sync to display）
   - 设置 transform、HDR metadata
   - `queueBufferToConsumer()` → `Surface::queueBuffer()`
5. 如果 buffer 状态是 ERROR / timestamp 0 / drop，走 `cancelBuffer()`

消费者拿到 buffer 后，ImageReader / SurfaceView / encoder 就能读像素。

---

## 11. Buffer 生命周期与两种 Buffer Manager

### 11.1 普通路径（框架管理 buffer）

```
RequestThread
  Camera3Stream::getBuffer()
    Camera3OutputStream::getBufferLocked()
      getBufferLockedCommon()
        Surface::dequeueBuffer()  ← 从 BufferQueue 拿空 buffer
  → halRequest.output_buffers[]
  → HAL processCaptureRequest
  → HAL 填充图像
  → processCaptureResult 带回同一个 handle
  → Camera3Stream::returnBuffer()
    Camera3OutputStream::returnBufferLocked()
      Surface::queueBuffer()    ← 把 filled buffer 还给消费者
```

BufferQueue 自己维护空闲 buffer 数量和 `max_buffers`。`Camera3Stream::getBuffer()`
在 outstanding buffer 达到上限时会等待 `mOutputBufferReturnedSignal`。

### 11.2 框架 Buffer Manager（`Camera3BufferManager`）

目的：减少 gralloc 内存占用，按 stream set 复用 buffer。

- stream 注册到 buffer manager 后，`Camera3OutputStream::getBufferLockedCommon()`
  先调 `mBufferManager->getBufferForStream()`
  - `OK`：拿到/分配一个 buffer，`Surface::attachBuffer()`
  - `ALREADY_EXISTS`：BufferQueue 里已有足够空闲 buffer，直接 `dequeueBuffer()`
- 消费者释放 buffer 时，`onBufferReleased()` 决定是否要 detach/free 一些 buffer
- 适用于 `streamSetId != CAMERA3_STREAM_SET_ID_INVALID` 的流

### 11.3 HAL Buffer Manager（HAL 主动要 buffer）

目的：让 HAL 自己决定什么时候需要 buffer，适合低延迟/离线处理。

启用条件：

- device info 支持 `ANDROID_INFO_SUPPORTED_BUFFER_MANAGEMENT_VERSION`
- 或 session config 里 `use_hal_buf_manager`
- `config.hal_buffer_managed_streams` 包含该 stream

请求时：

- `prepareHalRequests()` 不 dequeue，`output_buffers[i].buffer = nullptr`
- HAL 调 `ICameraDeviceCallback.requestStreamBuffers()`
- 框架 `requestStreamBuffers()`：
  - 检查 stream 是否允许、状态机是否 READY
  - `outputStream->getBuffer()` 拿 buffer
  - 把 `bufferId` + handle 登记到 `BufferRecords`
  - 返回给 HAL
- HAL 用完：
  - 如果用于某个 frame 的输出：`processCaptureResult` 带 `bufferId`
  - 如果没用：`returnStreamBuffers()` 归还

状态机 `RequestBufferStateMachine` 防止在 configure / idle 过程中 HAL 还来要 buffer。

### 11.4 共享流（shared session）

`Camera3SharedOutputStream` 内部有一个 `Camera3StreamSplitter`：

- 一个 input BufferQueue（HAL 往这里 queue）
- 多个 output BufferQueue（每个 client 的 Surface 一个）
- splitter 把同一帧 attach/detach 给多个消费者
- 每个 client 只看到自己的 requestId 对应的结果

### 11.5 flush / error 时 buffer 怎么处理

- `Camera3Device::flush()`：`mRequestThread->clear()` 清 `mRequestQueue` 和 repeating（队列里未提交的请求仍会分配本应使用的 frameNumber 并报 `ERROR_CAMERA_REQUEST`）；随后 `mRequestThread->flush()` 调 HAL 的 `flush()`。HAL 必须尽快返回所有 in-flight buffer；`flush()` 本身不调用 `flushInflightRequests()`，也不直接清空 `mInFlightMap`。
- `flushInflightRequests()`：`disconnectImpl()` 在 HAL `close()` 之后调用的兜底收尾（offline session disconnect 同理），不在普通 `flush()` 内。它先把 `mInFlightMap` 里缓存的 buffer 还给 stream 并清空账本，再按 `(frameNumber, streamId)` / `bufferId` 找回 HAL 尚未归还的 buffer，标 ERROR、timestamp 0 还给 stream。
- request/result error：
  - `ERROR_BUF_CACHE`：错误 buffer 先缓存，等 shutter/结果
  - `ERROR_BUF_RETURN`：直接还给 BufferQueue
  - `ERROR_BUF_RETURN_NOTIFY`：还 buffer 并给 App 发 `ERROR_CAMERA_BUFFER`
- `skipResultMetadata = true`：失败请求不再等 metadata，buffer 回来即可移除

---

## 12. 关键不变量与常见误区

### 12.1 三套编号

| 编号 | 谁分配 | 用途 |
|---|---|---|
| `requestId` | `CameraDeviceClient::mRequestIdCounter` | App 可见，metadata `ANDROID_REQUEST_ID` |
| `frameNumber` | `RequestThread::mFrameNumber` | HAL/框架内部对齐 metadata、buffer、shutter |
| `burstId` | `convertMetadataListToRequestListLocked()` | 标识 burst 内第几帧 |
| `bufferId` | `BufferRecords` | HAL 复用 buffer handle 的缓存 ID |

不要把它们混用。App 回调里的 `CaptureResultExtras` 同时带 `requestId` 和 `frameNumber`。

### 12.2 `settings == nullptr` 不是没 settings

`prepareHalRequests()` 里如果判断请求和上一个完全相同，会把 `halRequest->settings`
设为 `nullptr`，表示“复用上一次 settings”。HAL 必须支持这个语义。

### 12.3 metadata 是排序数组，不是 map

`camera_metadata_t` 内部按 tag 排序，查找是二分。发送前 `sort()` 是性能优化，
不是可选步骤。framework-only key 要在发 HAL 前删掉。

### 12.4 partial result

HAL 可以分多次返回 metadata：

- `partial_result = 1..N-1`：partial
- `partial_result = N`：final
- `partial_result = 0`：只有 buffer，没有 metadata

`InFlightRequest::collectedPartialResult` 会把 partial 拼起来，最终一次性给 App
（或按配置先发 partial）。

### 12.5 逻辑多相机

- `PhysicalCameraSettingsList` 第一项是逻辑相机，后面是物理相机。
- 结果里每个物理相机有自己的 metadata：`physicalMetadatas`。
- `ANDROID_LOGICAL_MULTI_CAMERA_ACTIVE_PHYSICAL_ID` 变化时会通知 App。
- 物理相机的 result 数量和 request 里的 `physicalCameraIds` 必须匹配。

### 12.6 HFR 的 callback 抑制

HFR batch 内非最后一帧 `hasCallback=false`：

- metadata 仍然会被处理（用于顺序检查/统计）
- 但不调用 App 的 `onResultReceived`
- buffer 仍然会返回
- 这样 App 不会收到每秒几百次的 callback

### 12.7 configure 期间不能随便提交

`Camera3Device` 有状态机：

```
STATUS_UNINITIALIZED
  → STATUS_UNCONFIGURED
  → STATUS_CONFIGURED
  → STATUS_ACTIVE
  → STATUS_ERROR
```

`submitRequestsHelper()` 会检查状态；`configureStreamsLocked()` 只能在
UNCONFIGURED/CONFIGURED 时调用。RequestThread 在需要重配时会先 pause/drain。

### 12.8 结果顺序检查

普通 / reprocess / ZSL 各有一套“下一帧号”：

- `mNextResultFrameNumber`
- `mNextReprocessResultFrameNumber`
- `mNextZslStillResultFrameNumber`
- 对应的 shutter 计数器

如果 HAL 返回的 frameNumber 小于期望值，会报 `CAMERA_HAL_CALLBACK_ERROR`。
这保证 App 看到的结果顺序是单调的。

---

## 13. 代码阅读路线（建议按这个顺序打开文件）

1. `api2/CameraDeviceClient.cpp`
   - `submitRequestList`（394）
   - `endConfigureLocked`（855）
   - `createStreamLocked`（1213）
   - `onResultAvailable`（2931）
2. `device3/Camera3Device.h`
   - `CaptureRequest`（725）
   - `RequestThread`（1034）
   - `InFlightRequest` 相关成员（1401+）
3. `device3/Camera3Device.cpp`
   - `submitRequestsHelper`（864）
   - `convertMetadataListToRequestListLocked`（781）
   - `createCaptureRequest`（2307）
   - `configureStreamsLocked`（2574）
   - `RequestThread::threadLoop`（3924）
   - `prepareHalRequests`（4099）
   - `waitForNextRequestLocked`（4969）
4. `device3/InFlightRequest.h`
5. `device3/Camera3OutputUtils.cpp`
   - `processCaptureResult`（787）
   - `sendCaptureResult`（351）
   - `notifyShutter`（1320）
   - `removeInFlightRequestIfReadyLocked`（604）
6. `device3/aidl/AidlCamera3Device.cpp`
   - `AidlHalInterface::configureStreams`（929）
   - `processBatchCaptureRequests`（1254）
   - `wrapAsAidlRequest`（1389）
   - `processCaptureResult`（391）
7. `device3/Camera3OutputStream.cpp`
   - `getBufferLocked`（233）
   - `returnBufferLocked`（269）
   - `getBufferLockedCommon`（892）
8. `device3/BufferUtils.cpp`
   - `pushInflightBuffer` / `popInflightBuffer`（211/219）
9. `common/FrameProcessorBase.cpp`
   - `threadLoop` / `processNewFrames` / `processListeners`（119/139/187）

---

## 14. 课程计划（每课 10～15 分钟，手机碎片时间）

> 每课先给结论，再给一条代码路径，最后 2～4 道检查题。
> 答完题再进入下一课；答错就回到对应小节。

### 第 0 课：总览与三条流
- 目标：能画出 App → CameraDeviceClient → Camera3Device → HAL → App 的闭环。
- 重点：metadata / buffer / callback 三条流不是同一条。
- 检查题：
  1. `frameNumber` 和 `requestId` 分别是谁分配的？
  2. 为什么 buffer 要先缓存，等 shutter 到了才还给 Surface？
  3. `Camera3Device` 和 `CameraDeviceClient` 各自负责什么？

### 第 1 课：会话与流
- 目标：理解 `createStream` / `endConfigure` 之后，`streamId`、`surfaceId`、
  `SurfaceMap` 的关系。
- 重点：`configureStreamsLocked` 如何把 `Camera3OutputStream` 交给 HAL。
- 检查题：
  1. 一个 stream 可以有多个 surface 吗？什么时候会这样？
  2. HAL 的 `configureStreams` 返回后，框架会写回哪些字段？
  3. `mStreamMap` 的 key 和 value 分别是什么？

### 第 2 课：请求类型矩阵
- 目标：看到 App API 能立刻判断 `streaming`、输入 buffer、batch、callback 行为。
- 重点：capture / burst / repeating / reprocess / ZSL / HFR 的差异。
- 检查题：
  1. `captureBurst` 和 `setRepeatingBurst` 在 service 层的唯一关键区别是什么？
  2. reprocess 为什么不能是 repeating？
  3. HFR batch 内非最后一帧为什么没有 App callback？

### 第 3 课：请求进入 CameraDeviceClient
- 目标：说清一个 App `CaptureRequest` 如何变成 `PhysicalCameraSettingsList + SurfaceMap`。
- 重点：surface→stream 映射、`OUTPUT_STREAMS` / `INPUT_STREAMS` / `REQUEST_ID`。
- 检查题：
  1. `ANDROID_REQUEST_OUTPUT_STREAMS` 是谁写进去的？最后谁消费/删除？
  2. 物理相机的 settings 为什么要过滤？
  3. `mRequestIdCounter` 和 `mFrameNumber` 在哪个阶段分配？

### 第 4 课：`CaptureRequest` 与请求队列
- 目标：理解 `Camera3Device` 内部如何表示一次请求，以及 repeating 如何循环。
- 重点：`CaptureRequest` 字段、`mRequestQueue`、`mRepeatingRequests`。
- 检查题：
  1. repeating 请求是 HAL 自己循环，还是框架循环？怎么实现的？
  2. `mResultExtras.burstId` 在哪里赋值？
  3. `mRequestTimeNs` 为什么每轮 repeating 都要更新？

### 第 5 课：`RequestThread` 与 `prepareHalRequests`
- 目标：掌握从请求到 HAL 的完整准备过程。
- 重点：trigger、override、mapper、sort、settings 复用、getBuffer、registerInFlight。
- 检查题：
  1. `halRequest->settings == nullptr` 代表什么？
  2. 输出 buffer 是在哪个函数里 dequeue 的？
  3. `registerInFlight` 的 `totalNumBuffers` 包含哪些 buffer？

### 第 6 课：`InFlightRequest` 账本
- 目标：能解释一帧什么时候才算完成。
- 重点：`numBuffersLeft`、`haveResultMetadata`、`shutterTimestamp`、`pending*`。
- 检查题：
  1. 三个完成条件分别是什么？
  2. `pendingMetadata` 和 `collectedPartialResult` 有什么区别？
  3. 失败请求为什么可以不等 metadata？

### 第 7 课：HAL 返回与结果分发
- 目标：说清 `processCaptureResult` / `notifyShutter` 如何对齐 metadata、buffer、shutter。
- 重点：partial result、bufferId 查找、顺序检查、结果队列。
- 检查题：
  1. HAL 先还 buffer 后发 shutter，框架怎么处理？
  2. `bufferId` 和 `(frameNumber, streamId)` 两种查找方式分别用于什么场景？
  3. 结果 metadata 如何从 `mResultQueue` 到 App 的 `onResultReceived`？

### 第 8 课：Buffer 生命周期与 Buffer Manager
- 目标：区分框架管理 buffer、框架 BufferManager、HAL BufferManager。
- 重点：dequeue/queue、attachBuffer、requestStreamBuffers、returnStreamBuffers。
- 检查题：
  1. 普通路径和 HAL buffer manager 路径，请求里的 output buffer 有什么不同？
  2. `Surface::queueBuffer()` 是谁调的？
  3. 共享流的 splitter 解决什么问题？

### 第 9 课：异常与特殊路径
- 目标：理解 flush、error、reprocess、shared、offline 的边界。
- 重点：`ERROR_BUF_*` 策略、`skipResultMetadata`、`flushInflightRequests`。
- 检查题：
  1. `ERROR_BUF_CACHE` 和 `ERROR_BUF_RETURN_NOTIFY` 的区别？
  2. flush 时框架如何保证 buffer 不泄漏？
  3. shared session 的结果如何路由到正确的 client？

---

## 15. 术语表

| 术语 | 解释 |
|---|---|
| CFW | Camera Framework，这里指 cameraserver 内的 camera service/device 代码 |
| HAL | Camera Hardware Abstraction Layer，厂商实现的 camera provider |
| `CameraDeviceClient` | App 在 cameraserver 里的 per-client 代理 |
| `Camera3Device` | 框架侧 per-camera 设备，管理流、请求、结果 |
| `CaptureRequest` | 框架内部的一次请求对象（metadata + streams + resultExtras） |
| `camera_capture_request_t` | 传给 HAL 的 C 结构请求 |
| `InFlightRequest` | 已提交 HAL、尚未完成的请求账本 |
| `streamId` | 一条流的 ID，HAL 和框架都用 |
| `surfaceId` | 一条流内某个 Surface 的索引 |
| `SurfaceMap` | `streamId → [surfaceId...]` 的映射 |
| `frameNumber` | 框架分配的帧序号，用于对齐 metadata/buffer/shutter |
| `requestId` | App 可见的请求 ID |
| `burstId` | burst 内序号 |
| `bufferId` | BufferRecords 分配的 buffer 缓存 ID |
| FMQ | Fast Message Queue，metadata 的共享内存传输 |
| partial result | HAL 分多次返回的 result metadata |
| ZSL | Zero Shutter Lag，从内部环形 buffer 取已曝光帧 |
| HFR | High Frame Rate，高速视频，batch 提交多帧 |
| reprocess | 带输入 buffer 的再处理请求（如 JPEG 重编码） |
| HAL buffer manager | HAL 通过 `requestStreamBuffers` 主动向框架要 buffer |
| shared stream | 多个 Surface 共享一个 HAL stream，由 splitter 分发 |

---

## 16. 一页速查（贴在脑子里）

```
App request
  │  submitRequestList(streaming?, list, surfaces)
  ▼
CameraDeviceClient
  │  surface → {streamId, surfaceId}
  │  + OUTPUT_STREAMS / INPUT_STREAMS / REQUEST_ID
  ▼
Camera3Device
  │  CaptureRequest {settings, streams, resultExtras}
  │  queue / repeating
  ▼
RequestThread
  │  frameNumber = mFrameNumber++
  │  trigger / override / mapper / sort
  │  getBuffer() → output_buffers
  │  registerInFlight(numBuffers)
  ▼
HAL processCaptureRequest
  │  sensor/ISP 处理
  ▼
HAL processCaptureResult + notify(SHUTTER)
  │  按 frameNumber 找 InFlightRequest
  │  metadata → pendingMetadata / sendCaptureResult
  │  buffer   → pendingOutputBuffers / returnBuffer
  ▼
mResultQueue → FrameProcessorBase → CameraDeviceClient
  │  metadata FMQ → onResultReceived
  │  buffer → Surface::queueBuffer → ImageReader/consumer
  ▼
App callback
```

**记住三句话：**

1. **metadata 和 buffer 是两条独立的流，靠 frameNumber 对齐。**
2. **shutter 是同步点：buffer 和 metadata 都可能先到，但要等 shutter 才放行。**
3. **RequestThread 只负责“把请求准备好并交给 HAL”，结果处理在 HAL 回调线程。**
