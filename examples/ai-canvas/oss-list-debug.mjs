// 只读对照实验。只查项目的两个前缀，不下载图片，也不输出对象名、签名或密钥。
import { readFile } from 'node:fs/promises';
import { parseEnv } from 'node:util';
import OSS from 'ali-oss';

const env = {
  ...parseEnv(await readFile(new URL('./.env', import.meta.url), 'utf8')),
  ...process.env,
};
function required(key) {
  if (!env[key]?.trim()) throw new Error(`缺少配置 ${key}`);
  return env[key].trim();
}

const client = new OSS({
  region: required('OSS_REGION'),
  bucket: required('OSS_BUCKET'),
  accessKeyId: required('OSS_ACCESS_KEY_ID'),
  accessKeySecret: required('OSS_ACCESS_KEY_SECRET'),
  authorizationV4: true,
  secure: true,
  timeout: 10000,
});

for (const [label, prefix] of [
  ['原图', env.OSS_UPLOAD_PREFIX ?? 'ai-canvas/uploads'],
  ['生成结果', env.OSS_PREFIX ?? 'ai-canvas/edited'],
]) {
  if (!prefix.trim() || /^\/+$/u.test(prefix)) throw new Error('请指定非空的项目目录');
  try {
    // 只取第一页做存在性检查，不把分页长度误当总数。
    const page = await client.listV2({ prefix: `${prefix}/`, 'max-keys': 100 });
    const files = (page.objects ?? []).filter((object) => !object.name.endsWith('/'));
    const images = files.filter((file) => /\.(png|jpe?g|webp|gif|avif)$/i.test(file.name));
    console.log(label, {
      filesOnPage: files.length,
      imageExtensionsOnPage: images.length,
      hasMore: page.isTruncated,
    });
  } catch (error) {
    // SDK 异常对象可能携带请求详情，只显示状态和错误码。
    console.error(label, { status: error.status, code: error.code ?? error.name });
    process.exitCode = 1;
  }
}
