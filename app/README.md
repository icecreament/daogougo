# 倒货记 Web 应用

```bash
npm install
npm run dev -- --port 7100
```

- `npm test`：订单解析与成本计算测试。
- `npm run lint`：代码规范检查。
- `npm run build`：生产构建到 `dist/`。
- `node scripts/verify.mjs`：对 `http://127.0.0.1:7100/` 运行浏览器验收，可通过 `BASE_URL` 指定其他地址；需要本机 Edge。
- `node scripts/verify-extension.mjs`：实际加载扩展，用本地模拟订单页执行两页同步、空结果、登录失效和诊断日志联调。
- `node scripts/verify-qr-extension.mjs`：执行二维码过期换码、登录态验证、登录后自动同步与取消清理联调。
- `node scripts/verify-live-qr.mjs`：连接真实京东登录页验证二维码显示（不登录账号）。

京东助手位于 `D:\daoGouGo\jd-connector`。完整安装、成本口径、隐私和已知限制见项目根目录 `README.md`。
