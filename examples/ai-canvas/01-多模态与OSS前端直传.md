# 多模态与 OSS 前端直传：为什么有原图，作品列表却是空的？

这次从一个现象入手。PicGo 能上传，AI Canvas 的创作页也能预览原图，但 `GET /ai/image/list` 返回 `[]`。想弄清楚这件事，先追问两个问题：列表读的是哪份数据？谁在什么时刻写入它？

## 一张原图和一条作品记录

| 数据 | 写入者 | 存放位置 | 如何读取 |
| --- | --- | --- | --- |
| 参考原图 | 浏览器拿到签名后直传 | OSS 的 `ai-canvas/uploads/` | 按对象 key 读取或按前缀列举 |
| 生成结果文件 | Nest 下载模型输出，再上传 | OSS 的 `ai-canvas/edited/` | 按对象 key 读取或按前缀列举 |
| 作品记录 | `AiService.createImage()` 在转存成功后调用 `imageStore.add()` | 当前 Nest 应用中 `ImageStoreService.items` 数组 | `GET /ai/image/list` |

本次只读检查两个配置前缀，原图目录有 1 个图片文件，结果目录有 0 个文件，均无下一页。只核对了对象元数据，未下载图片。这个结果说明原图确实存在，不能据此认定它来自哪个上传工具。PicGo 即使写入同一个 Bucket，也不会触发这套 Nest 业务逻辑。

## 从浏览器跟一次请求

以下用「把背景换成雪山」举例。假设先选图，再输入描述。

```mermaid
sequenceDiagram
    participant B as 浏览器
    participant N as Nest
    participant O as OSS
    participant M as 通义万相
    participant S as 进程内作品数组
    B->>N: GET /ai/oss/upload-signature?ext=.png
    N-->>B: 上传地址、对象 key、限时策略、签名
    B->>O: POST 表单和原图文件
    O-->>B: 上传响应
    B->>N: GET /ai/image/list
    N->>S: list()
    S-->>N: 空数组（尚无作品）
    N-->>B: []
    B->>N: POST /ai/image，提交 prompt 和 imageUrl
    N->>M: 文字指令和可读取的参考图地址
    M-->>N: 生成结果地址
    N->>M: 下载结果文件（从返回的地址读取）
    N->>O: PUT 结果文件到 edited/
    O-->>N: 结果地址
    N->>S: add() 保存作品记录
    N-->>B: 201 和作品对象
    B->>N: 回到列表，GET /ai/image/list
    N->>S: list()
    N-->>B: 作品数组
```

1. **先拿上传许可。** [前端 getOSSInfo](../../examples/ai-canvas/public/index.html#L486) 请求 Nest。[createUploadPolicy](../../examples/ai-canvas/src/ai/oss.service.ts#L51) 在服务端生成对象 key、限定 key 和大小、设置一小时有效期，再计算签名。这一步已经能拼出目标 URL，此时文件可能还没有到 OSS。签名密钥留在服务端。
2. **浏览器直接把文件交给 OSS。** [uploadToOSS](../../examples/ai-canvas/public/index.html#L493) 用 FormData 发送文件和凭证，目的地是 `ossInfo.host`。原图字节不经 Nest 中转，示例也没有上传完成回调。此时页面只记住 `uploadedImageUrl`，还没有作品 ID。
3. **用户触发创作。** [选图事件](../../examples/ai-canvas/public/index.html#L567) 中，如果已经填写描述，上传后自动生成。描述为空时会停在「图片已上传，请填写描述后点击生成」。随后点击生成，[generateImage](../../examples/ai-canvas/public/index.html#L534) 才提交 JSON，例如 `{"prompt":"把背景换成雪山","imageUrl":"<原图 URL>"}`。它复用已有 URL，不需要再发送原图文件。
4. **后端决定模型和输入。** [AiController](../../examples/ai-canvas/src/ai/ai.controller.ts#L27) 接收请求，全局 ValidationPipe 配合 [ImageDto](../../examples/ai-canvas/src/ai/dto/image.dto.ts) 校验参数。[createImage](../../examples/ai-canvas/src/ai/ai.service.ts#L40) 没收到图片时调用 `wan2.6-t2i` 文生图，收到图片时调用 `wan2.6-image` 编辑图片。编辑分支把文字和图片放入同一条用户消息。对本项目 OSS 域名下的原图，[resolveReadableUrl](../../examples/ai-canvas/src/ai/oss.service.ts#L88) 会生成限时读取地址，让模型能取到图片。上传许可和读取许可解决的是两个不同问题。
5. **结果转存后才写作品记录。** Nest 从模型响应提取结果地址，[uploadFromUrl](../../examples/ai-canvas/src/ai/oss.service.ts#L118) 下载图片并上传到自己的 OSS。随后 [imageStore.add](../../examples/ai-canvas/src/ai/ai.service.ts#L59) 存入提示词、结果 URL、原图 URL、模式和尺寸，补齐作品 ID、创建时间。生成或转存失败都会跳过新增记录。
6. **返回列表再查询。** [loadList](../../examples/ai-canvas/public/index.html#L412) 读取的是数组，直接按 `item.url` 展示结果图。[listImages](../../examples/ai-canvas/src/ai/ai.service.ts#L68) 只调用 [ImageStoreService.list](../../examples/ai-canvas/src/ai/image-store.service.ts#L7)，从内存复制、排序后返回。刷新浏览器会重查同一个服务，重启 Nest、开发热重启或换到另一个进程则可能看到空数组。删除接口也只从数组移除作品，不会删除 OSS 对象。

这节的「多模态」可以从第 4 步理解。文字描述要做什么，图片提供要编辑的内容。调用哪个模型由代码里的 `imageUrl` 分支决定。当前是固定工作流，没有让模型自主规划、挑选工具或循环执行。

## 怎么亲手验证

在仓库根目录执行以下命令。使用 Node 24 和示例已有依赖，首次运行可在示例目录执行 `pnpm install`。按 `.env.example` 在本机配置 OSS 和模型参数。本项目从名为 `OPENAI_API_KEY` 的变量读取 DashScope SDK 的密钥。

```sh
cd examples/ai-canvas
node oss-list-debug.mjs
node image-list-learning.cjs
```

- [OSS 只读检查](../../examples/ai-canvas/oss-list-debug.mjs) 用 `listV2` 分别列出两个前缀的首屏统计。若 `hasMore=true`，这里只能说明第一页的情况。若返回 `AccessDenied`，需确认是否有列举权限，不能把权限不足解读为目录为空。
- [本地对照实验](../../examples/ai-canvas/image-list-learning.cjs) 用临时端口启动独立 Nest 应用，真实走 HTTP、Controller、Service、DTO 和内存存储。上传签名在本机生成，不发起真实直传。模型和结果转存用本地替身，实验结束自动关闭应用，不会在你正在调试的服务中插入作品。

| 实验阶段 | 实测作品数 |
| --- | ---: |
| 新应用启动 | 0 |
| 获取上传签名，尚未请求生成 | 0 |
| 模型返回图片，模拟转存失败 | 0 |
| 模拟生成、转存均成功 | 1 |
| 重新创建 Nest 应用 | 0 |

要看真实页面，可用 `pnpm run start:dev` 启动示例，打开 `http://localhost:3000`（如有自定义 PORT，以实际端口为准）。打开开发者工具的 Network，先留空提示词，只选图并返回列表，观察签名请求、发往 OSS 的 POST 和列表请求。再填写描述并点击生成时会真实调用模型，可能计费。成功后应看到 `POST /ai/image` 返回 201 和作品 ID，回到列表后能用同一个 ID 找到记录。

## 下次再遇到「查不到」怎么分辨

| 观察到的现象 | 下一步 |
| --- | --- |
| 有本地预览，OSS 没文件 | [上传代码](../../examples/ai-canvas/public/index.html#L505) 没检查 `res.ok`，也吞掉了网络异常。预览来自 `URL.createObjectURL(file)`。检查 OSS POST 状态和实际对象，跨域响应不可读时保留「待确认」状态 |
| OSS 有原图，列表是 `200 []` | 查 Network 是否有发往 Nest 的 `POST /ai/image`，注意与发往 OSS 的 POST 区分 |
| 已请求生成但没有作品 | 查看生成请求的状态和错误，逐段核对模型能否读原图、模型响应是否含图片、后端能否转存结果 |
| 生成返回作品 ID，随后列表为空 | 对照两次请求的服务地址、进程和重启记录。核对是否真的返回数组，页面当前也可能把缺少 length 的错误对象显示成空态 |
| 列表有记录但图片无法打开 | 查看图片自身的 GET 状态。私有 Bucket 的结果图可能需要在读取时签发临时地址 |

## 下一步练习

如果目标是浏览上传过的**素材**，可先练习按 `OSS_UPLOAD_PREFIX` 分页列举对象，另设素材列表。它能提供 key、大小和最后修改时间，无法凭文件还原当时的提示词。若还要区分用户，就需要记录归属并按用户筛选。

如果目标是重启后依旧看到**作品**，应持久化作品记录，保留作品 ID、用户、提示词、原图和结果图的对象 key、生成参数与时间。私有图片在读取时再生成限时 URL。这样才能分别回答「我上传了什么」和「我用它创作了什么」。
