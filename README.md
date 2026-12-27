# Whiteboard

一个中文在线画板，支持课堂板书、图片标注和 PDF 批注。

## 当前功能
- 自由画笔、多色笔迹、粗细调节、橡皮擦
- 直线、矩形、椭圆与对象选择
- 图片导入、拖动、缩放、旋转
- PDF 独立浮动窗口、多页浏览与页面批注
- 撤销 / 重做、画布缩放和平移
- 导入 / 导出完整 `.wboard` 工程、导出 PNG

## 项目结构
```text
whiteboard/
├── index.html
├── css/style.css
├── js/app.js
├── server/
│   ├── index.js
│   └── package.json
├── README.md
└── LICENSE
```

## 多人协作服务端（开发中）
多人协作需要独立的 Node.js 服务，不能只依靠 GitHub Pages 静态托管。

服务端已提供房间创建 / 加入、随机会话令牌、只读成员默认权限、管理员授权 / 撤销批注、移出成员、结束房间，以及 WebSocket 画布状态广播的基础接口。

### 本地启动
需要 Node.js 20 或更高版本：

```bash
cd server
npm install
npm start
```

默认只监听 `127.0.0.1:3100`。健康检查：`http://127.0.0.1:3100/health`。

### API
- `POST /api/rooms`，JSON：`{"name":"管理员昵称"}`，创建房间。
- `POST /api/rooms/join`，JSON：`{"roomId":"房间号","name":"成员昵称"}`，加入房间（默认只读）。
- WebSocket：`/ws?token=会话令牌`。
- WebSocket 消息：`state`（有批注权限者提交画布状态）、`permission`、`remove-member`、`close-room`（仅管理员）。

可通过环境变量设置 `HOST`、`PORT`、`ORIGIN_ALLOWLIST`、`MAX_MEMBERS`。正式部署应配置 HTTPS/WSS，并将 `ORIGIN_ALLOWLIST` 限定为白板实际域名。

> 注意：当前提交的是协作服务端基础，不代表前端协作入口已接通，也尚未部署到个人服务器。房间状态暂存在内存中，服务进程重启后房间会消失；后续需要接入前端、完成端到端验证后再投入使用。

## GitHub Pages
仓库 Settings → Pages → Deploy from a branch → Branch: `main` / `(root)` → Save。GitHub Pages 仅托管前端静态文件；多人协作服务需单独部署。

## 工程文件
`.wboard` 是 JSON 格式的项目包，包含画布对象、嵌入图片、PDF 原文件及 PDF 批注。请勿公开上传包含敏感资料的工程文件。
