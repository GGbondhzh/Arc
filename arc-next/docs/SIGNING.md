# Arc Next 本地稳定代码签名说明（根治 macOS 钥匙串重复弹窗）

## 背景
Arc Next 使用 Electron `safeStorage` 加密保存 API Key，底层会在登录钥匙串中创建 `Arc Next Safe Storage` 条目，并把当前 App 的 **Designated Requirement（指定要求）** 写入该条目的 ACL。

- 使用 ad-hoc（`codesign --sign -`）签名时，没有稳定证书，Designated Requirement 只能绑定到本次构建的 `cdhash`。每次重打包 `cdhash` 变化，钥匙串 ACL 失效，macOS 就会再次弹出「Arc Next 想要使用您的钥匙串中的机密信息」。
- 改用登录钥匙串中固定的自签名代码签名证书 **`Arc Next Local Signing`** 后，Designated Requirement 变为：
  ```text
  designated => identifier "dev.arc.next" and certificate leaf = H"<证书 SHA-1 指纹>"
  ```
  只要 `CFBundleIdentifier` 与签名证书不变，后续无论重打包多少次，Designated Requirement 保持一致，钥匙串 ACL 不会失效。

## 首次配置（换机器或重建证书时执行一次）

1. 生成 10 年期自签名代码签名证书并导入登录钥匙串（临时私钥文件导入后即删）：
   ```bash
   set -euo pipefail
   CERT_NAME="Arc Next Local Signing"
   TMPDIR_CERT=$(mktemp -d /tmp/arc-next-cert-XXXXXX)
   trap 'rm -rf "$TMPDIR_CERT"' EXIT

   cat > "$TMPDIR_CERT/cert.cnf" <<EOF
   [req]
   distinguished_name = req_dn
   x509_extensions = v3_codesign
   prompt = no

   [req_dn]
   CN = $CERT_NAME

   [v3_codesign]
   basicConstraints = critical, CA:false
   keyUsage = critical, digitalSignature
   extendedKeyUsage = critical, codeSigning
   subjectKeyIdentifier = hash
   EOF

   /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes \
     -keyout "$TMPDIR_CERT/key.pem" \
     -out "$TMPDIR_CERT/cert.pem" \
     -days 3650 \
     -config "$TMPDIR_CERT/cert.cnf"

   P12_PASS="arc-next-tmp-import"
   /usr/bin/openssl pkcs12 -export \
     -inkey "$TMPDIR_CERT/key.pem" \
     -in "$TMPDIR_CERT/cert.pem" \
     -out "$TMPDIR_CERT/cert.p12" \
     -passout "pass:$P12_PASS"

   security import "$TMPDIR_CERT/cert.p12" \
     -k "$HOME/Library/Keychains/login.keychain-db" \
     -P "$P12_PASS" \
     -T /usr/bin/codesign \
     -T /usr/bin/security
   ```

2. 授权 `codesign` 使用该私钥（二选一）：
   - 终端执行一次（按提示输入登录密码）：
     ```bash
     security set-key-partition-list -S apple-tool:,apple:,codesign: -s ~/Library/Keychains/login.keychain-db
     ```
   - 或首次 `npm run package` 触发 macOS 弹窗时输入登录密码并点击**「始终允许」**。

## 日常打包与校验

```bash
cd /Users/hzh/Arc/arc-next
npm run package
```

- `scripts/package.mjs` 会自动检测登录钥匙串中的 `"Arc Next Local Signing"` 并用它签名；若本机未配置该证书，则打印警告并回退到 ad-hoc（`-`）。
- 如需手动指定其他身份或强制 ad-hoc，可设置环境变量：`ARC_NEXT_SIGN_IDENTITY="-" npm run package`。
- 校验签名身份与 Designated Requirement：
  ```bash
  codesign --verify --deep --strict "release/Arc Next-darwin-arm64/Arc Next.app"
  codesign -dvv "release/Arc Next-darwin-arm64/Arc Next.app" 2>&1 | grep -E "Authority=|Identifier=|TeamIdentifier="
  codesign -d -r - "release/Arc Next-darwin-arm64/Arc Next.app"
  ```

## 首次切换签名后的预期行为
- 从 ad-hoc 首次切换到 `Arc Next Local Signing` 后，第一次启动新版 `Arc Next.app` 访问 `Arc Next Safe Storage` 时，macOS **仍可能弹出一次**钥匙串授权框。
- 请在该弹窗中点击**「始终允许」**（把新的稳定 Designated Requirement 写入钥匙串 ACL）。此后只要继续用同一证书打包，不再重复弹窗。
