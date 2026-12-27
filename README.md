# Whiteboard

一个纯前端运行的中文在线画板，适合课堂板书、图片标注和 PDF 批注。

## 功能
- 自由画笔、多色笔迹、粗细调节、橡皮擦
- 直线、矩形、椭圆与对象选择
- 图片导入、拖动、缩放、旋转
- PDF 独立浮动窗口、多页浏览、窗口调整大小与页面批注
- 撤销 / 重做、画布缩放和平移
- 导出 / 导入完整 `.wboard` 工程
- 导出画布 PNG

## 项目结构
```text
whiteboard/
├── index.html          # 页面结构
├── css/
│   └── style.css       # 界面样式与响应式布局
├── js/
│   └── app.js          # 画板核心、工具交互、导入导出与 PDF 批注
├── README.md
└── LICENSE
```

## 使用
直接用现代浏览器打开 `index.html`，也可以通过 GitHub Pages 发布。
需要联网加载 Fabric.js 和 PDF.js CDN 资源。

## GitHub Pages
仓库 Settings → Pages → Deploy from a branch → Branch: `main` / `(root)` → Save。

## 工程文件
`.wboard` 是 JSON 格式的项目包，包含画布对象、嵌入图片、PDF 原文件及 PDF 批注。建议不要把含有敏感资料的工程文件公开上传。
