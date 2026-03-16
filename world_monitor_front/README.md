# world_monitor_front

全球航运态势感知系统前端（React + MapLibre + deck.gl + Zustand）。

## 当前能力
- 世界地图航运看板（默认中国中心）
- 船舶实时位置（IconLayer + WebSocket）
- 船舶轨迹拖尾（TripsLayer）
- 港口吞吐量 3D 柱状图（ColumnLayer）
- 港口电子围栏（PolygonLayer）
- OD 航道流向（PathLayer + 流动粒子，不使用弧线）
- KPI / 视角切换 / 单船详情 / 集装箱定位

## 技术栈
- Node.js 18+
- React 19 + TypeScript + Vite
- maplibre-gl
- deck.gl
- zustand

## 目录结构
- `src/App.tsx`：地图、图层、交互与数据联动
- `src/store/useWorldStore.ts`：全局状态与 API/WS 基地址配置
- `src/App.css`、`src/index.css`：样式与响应式

## 环境变量
在 `.env` 或 `.env.local` 中配置：

```bash
VITE_API_BASE=http://localhost:8000
# 可选，显式覆盖 WebSocket 地址
# VITE_WS_URL=ws://localhost:8000/topic/vessels/live
```

说明：
- 未设置 `VITE_WS_URL` 时，前端会根据 `VITE_API_BASE` 自动生成 WS 地址。
- 生成逻辑已处理尾斜杠与 `/api` 场景，避免 `//topic/...`。

## 本地运行

### 1. 安装依赖
```bash
cd /Users/moha/PycharmProjects/world_monitor_front
npm install
```

### 2. 启动开发环境
```bash
npm run dev
```

默认地址：`http://localhost:5173`

### 3. 构建检查
```bash
npm run build
npm run preview
```

## 与后端联调
先启动后端：
```bash
cd /Users/moha/PycharmProjects/world_monitor
python3 main.py
```

再启动前端即可联调。

## 视觉与交互说明（最新）
- L1 默认中国中心视角。
- OD 使用后端返回的 `route` 字段绘制航道路径。
- 路径上叠加流动粒子表示货物流向与活跃度。

## 生产部署

### 1. 生产打包
```bash
cd /Users/moha/PycharmProjects/world_monitor_front
npm ci
VITE_API_BASE=https://api.example.com npm run build
```

输出目录：`dist/`

### 2. Nginx 托管静态资源
```nginx
server {
    listen 80;
    server_name shipping.example.com;

    root /var/www/world_monitor_front/dist;
    index index.html;

    location / {
        try_files $uri /index.html;
    }
}
```

### 3. 同域反代后端（推荐）
```nginx
location /api/ {
    proxy_pass http://127.0.0.1:8000/api/;
    proxy_set_header Host $host;
}

location /topic/ {
    proxy_pass http://127.0.0.1:8000/topic/;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

## 常见问题
- WebSocket 连接失败：优先检查 `VITE_WS_URL` 或 Nginx WebSocket 透传配置。
- 页面有数据但无实时更新：确认后端安装了 `uvicorn[standard]` 并使用 `/topic/vessels/live`。
