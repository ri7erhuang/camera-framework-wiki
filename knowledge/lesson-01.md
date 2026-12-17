# 第 1 课：Surface 怎么变成 HAL 的流

## 核心

1. **两级 ID**
   - `streamId`：哪条流。HAL 的 `configureStreams` 和 `processCaptureRequest` 都用它。
   - `surfaceId`：这条流里的哪个 Surface。
   - `mStreamMap`：`SurfaceKey → {streamId, surfaceId}`。
   - `SurfaceMap`：`streamId → [surfaceId...]`，提交 request 时用。

2. **`endConfigure` 才真正配置 HAL**
   - `Camera3Device` 组装 `camera_stream_configuration`。
   - AIDL 调 `ICameraDeviceSession.configureStreams`。
   - HAL 返回 `HalStream[]`，框架写回：
     - `overrideFormat` / `overrideDataSpace`
     - `producerUsage` / `consumerUsage`
     - `maxBuffers`
     - `supportOffline`
     - `enableHalBufferManager`

3. **HAL 管 buffer 的流**
   - `HalStream.enableHalBufferManager` 为 true（或 session 级开关打开）时，
     该 stream 进入 `mHalBufManagedStreamIds`。
   - 提交 request 时，这条流的 output buffer 是空位：
     `buffer = nullptr`、`bufferId = 0`。
   - HAL 之后用 `requestStreamBuffers` 主动要；结果用 `bufferId` 归还。

4. **提交 request 时**
   - `CameraDeviceClient` 把 Surface 查成 `{streamId, surfaceId}`。
   - 输出流列表写进 `ANDROID_REQUEST_OUTPUT_STREAMS`。
   - `Camera3Device` 按 streamId 找到 `Camera3OutputStream`。

## 非核心（先知道有这回事）

- HAL 通常只能改写 `IMPLEMENTATION_DEFINED` 的 format/dataspace。
- `maxBuffers` 限制同时发出去的 buffer 数，`requestStreamBuffers` 会检查。
- shared stream 才可能一条 stream 对应多个 Surface，由 `StreamSplitter` 分发。
- 具体函数名不用背，知识库第 4 节有。

## 小测（场景题）

App 创建了一个 **shared stream**，里面有两个 Surface：Surface1 和 Surface2。
HAL 在 `configureStreams` 里把这个流标记为 `enableHalBufferManager = true`。
提交 request 时，下面哪句最准确？

- **A.** 框架会为 Surface1 和 Surface2 各创建一个 streamId；request 里带两个已经 dequeue 好的 buffer。
- **B.** 两个 Surface 属于同一个 streamId；`SurfaceMap` 是 `streamId → [surfaceId1, surfaceId2]`；这条流的 output buffer 在 request 里是空位，HAL 之后自己 `requestStreamBuffers`。
- **C.** `SurfaceMap` 用 `requestId` 做 key；HAL 的 `HalStream` 只决定 `maxBuffers`，和 buffer 管理无关。

## 答案

**B。**

- A 错：shared stream 是一条 stream 对应多个 Surface，不是每个 Surface 一个 streamId；HAL 管 buffer 时也不是请求时就 dequeue。
- C 错：`SurfaceMap` 的 key 是 streamId，不是 requestId；`HalStream.enableHalBufferManager` 直接决定这条流是否由 HAL 管 buffer。
