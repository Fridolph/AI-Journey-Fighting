import "dotenv/config";
import qiniu from "qiniu";

function requireEnv(name) {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new Error(`缺少环境变量：${name}`);
  }

  return value;
}

async function main() {
  const accessKey = requireEnv("QINIU_ACCESS_KEY");
  const secretKey = requireEnv("QINIU_SECRET_KEY");
  const bucket = requireEnv("QINIU_BUCKET");
  const host = requireEnv("QINIU_UPLOAD_URL");

  // 上传凭证有效期：一天，单位为秒。
  const expires = 24 * 60 * 60;

  // 保留原 OSS 示例的限制：100 MiB。
  const maxFileSize = 1048576000;

  const mac = new qiniu.auth.digest.Mac(accessKey, secretKey);

  const putPolicy = new qiniu.rs.PutPolicy({
    scope: bucket,
    expires,
    fsizeLimit: maxFileSize,
  });

  const uploadToken = putPolicy.uploadToken(mac);

  const result = {
    bucket,
    host,
    uploadToken,
    expiresIn: expires,
    maxFileSize,
  };

  // 仅本地调试使用；生产环境不要记录完整上传凭证。
  console.log(JSON.stringify(result, null, 2));
}

main().catch((error) => {
  console.error("生成七牛云上传凭证失败：", error.message);
  process.exitCode = 1;
});
