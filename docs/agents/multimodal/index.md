# 多模态应用 · AI Canvas 的原图、生成图和作品列表

我选了一张图，页面已经显示预览，点开作品列表却看到空数组。做前端时，我会习惯性地看列表有没有刷新。这次我先去找 `GET /ai/image/list` 的数据源，发现即使把接口再调十次，结果也可能完全一样。

这个实验在 [examples/ai-canvas](https://github.com/Fridolph/AI-Journey-Fighting/tree/main/examples/ai-canvas)。用一句「把背景换成雪山」，可以同时理解多模态输入、浏览器直传和服务端的作品管理。

## 从一句话到一条多模态消息

输入「画一座雪山」，模型可以自己决定构图。如果我想保留照片里的主体，只把背景换成雪山，就得把参考图也交给模型。页面用同一个 `POST /ai/image`，`AiService.createImage()` 根据有没有 `imageUrl` 选择分支。

| 请求内容 | 模型 | 传给模型的素材 | 作品模式 |
| --- | --- | --- | --- |
| 只有 `prompt` | `wan2.6-t2i` | 文字 | `text` |
| `prompt` 加 `imageUrl` | `wan2.6-image` | 文字和参考图 | `edit` |

编辑分支里的关键部分可以简化成下面这样。

```ts
const content = [
  { text: dto.prompt },
  { image: this.ossService.resolveReadableUrl(inputImageUrl) },
]
const messages = [{ role: 'user', content }]
```

模型收到一条用户消息，其中有两个不同类型的内容块。把图片网址拼进普通文本，模型接口只会收到文字。这里的 `image` 字段才告诉接口去取图。浏览器本机的 `blob:` 地址也无法给远端模型使用。

## 上传和创作各走一条请求路径

打开浏览器的 Network 面板，先留空描述再选图，方便把两步分开看。如果事先填了描述，选图上传后页面会自动触发生成。

```text
选图
  浏览器 → Nest  GET /ai/oss/upload-signature?ext=.png
  浏览器 ← Nest  host、key、policy、签名、目标 URL
  浏览器 → OSS   POST FormData，上传参考图

点击生成
  浏览器 → Nest  POST /ai/image，提交 prompt、imageUrl
  Nest   → 模型  提交文字和可读的参考图地址
  Nest   ← 模型  获取生成结果的临时地址
  Nest   → OSS   下载结果后转存
  Nest   → 内存  写入作品记录
  浏览器 ← Nest  201 和作品对象
```

**上传时，谁有权写？** `OssService.createUploadPolicy()` 在服务端生成对象 key，限定上传大小、目标 key 和一小时有效期。浏览器拿到表单凭证后，文件直接发往 `ossInfo.host`，长期密钥留在服务端。拿到目标 URL 时，OSS 里可能还没有这个对象。

**生成时，谁有权读？** 编辑分支会为本项目 OSS 上的原图生成限时读取地址。即使上传成功，模型取图时仍可能遇到地址过期或对象不可访问。排查时要区分 OSS 拒绝了浏览器的写入，还是模型没能读取原图。

### 一个容易误判的前端细节

`public/index.html` 里的 `uploadToOSS()` 捕获了请求异常，且没有检查 `response.ok`。即使服务器返回 403，`fetch` 也可能正常返回一个 Response。随后 `URL.createObjectURL(pendingFile)` 仍能显示本地预览。

如果要改进交互，我会先区分「已选图」「上传中」「已确认上传」「结果待确认」。下面是建议的响应检查，原示例还没有这一步。

```js
const response = await fetch(ossInfo.host, { method: 'POST', body: formdata })
if (!response.ok) throw new Error('上传失败，HTTP ' + response.status)
return ossInfo.url
```

遇到跨域或网络异常，浏览器有时读不到响应。此时我会检查 Bucket 的 CORS 配置，并让服务端按当前用户获准写入的 key 核对对象是否存在，再决定是否重传。仅凭预览图无法确定上传结果。

## 作品列表究竟查了什么

| 数据 | 默认位置 | 写入时机 |
| --- | --- | --- |
| 原图 | OSS 的 `ai-canvas/uploads/` | 浏览器提交表单成功 |
| 生成图 | OSS 的 `ai-canvas/edited/` | `uploadFromUrl()` 下载并转存成功 |
| 作品记录 | 当前 Nest 实例的 `ImageStoreService.items` | `imageStore.add()` 写入 ID、提示词、图片地址等 |

`listImages()` 只调用 `imageStore.list()`。所以用 PicGo 上传到同一个 Bucket，也不会触发作品写入。反过来，调用删除接口移除作品记录，OSS 中的文件仍然存在。

这里还有一个很实际的区别。刷新页面会重新查询当前服务，重启 Nest 则会创建一个空数组。如果启动两个实例，请求落到不同实例时也可能看到两份列表。

## 本地实验 · 把转存故障插在写记录之前

在仓库根目录执行。示例需要先装好依赖。以下占位配置只供测试脚本初始化 SDK 使用，脚本会在本机回环地址启动临时 Nest 服务。

```bash
cd examples/ai-canvas
pnpm install --frozen-lockfile
OPENAI_API_KEY=mock OSS_BUCKET=mock-example OSS_REGION=oss-cn-hangzhou \
  OSS_ACCESS_KEY_ID=mock OSS_ACCESS_KEY_SECRET=mock node image-list-learning.cjs
```

脚本走真实 HTTP、Controller、DTO 和内存存储，替换了模型请求与结果转存，也没有真的上传原图。下面是本地断言通过时的结果。

| 操作 | 作品数 | 可以得出的结论 |
| --- | ---: | --- |
| 启动应用 | 0 | 有一个干净的起点 |
| 取得上传签名 | 0 | 签名接口不创建作品 |
| 模型返回图片，模拟转存失败，HTTP 500 | 0 | 代码没有提前写入记录 |
| 模拟转存成功，HTTP 201 | 1 | 列表里的 ID 与创建响应一致，模式为 `edit` |
| 重新创建 Nest 应用 | 0 | 记录生命周期跟随应用实例 |

想核对真实存储时，另有 `oss-list-debug.mjs`。它读取本地 `.env` 并访问 OSS，需要相应的列举权限。每个前缀只查第一页，最多请求 100 个条目。`filesOnPage` 是本页文件数，`imageExtensionsOnPage` 只按后缀判断，`hasMore` 提醒还有后续页。三者都不能用来推算作品总数。

## 如果要做成可长期使用的相册

我会先把需求拆成「我的素材」和「我的作品」。素材在确认上传后登记归属和对象 key，作品关联输入素材、提示词、生成状态和输出 key。列表按当前用户查数据库，读私有图片时再签发短时地址。这样同一张素材可以生成多件作品，删除一件作品也不必误删其他作品还在用的原图。

如果生成时间超过用户愿意等待的时间，可以接着看 [RabbitMQ 的任务与确认](../fullstack/backend/rabbitmq.md)。再回到[项目实战](../projects/)推演页面该在什么时候显示「完成」。语音方向另有 [TTS 与 ASR 实验](../agent-development/13-tts-stt.md)。
