# world_monitor

全球航运态势感知系统后端服务（FastAPI），提供航运态势看板所需的 HTTP 与 WebSocket 数据。

## 当前能力
- 实时船舶位置推送（WebSocket）
- KPI 看板数据
- 港口吞吐量 + 电子围栏
- 单船详情 + 轨迹回放
- 集装箱定位
- OD 航运流向（含航道路径 `route`）

## 技术栈
- Python 3.10+
- FastAPI
- Uvicorn (`uvicorn[standard]`，含 WebSocket 依赖)

## 目录结构
- `main.py`：服务入口与全部 API/WebSocket 逻辑
- `requirements.txt`：依赖
- `design.md`：需求与设计文档

## 本地运行

### 1. 安装依赖
```bash
cd /Users/moha/PycharmProjects/world_monitor
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

### 2. 启动服务
```bash
python3 main.py
```

默认地址：`http://localhost:8000`

### 3. 快速检查
```bash
curl http://localhost:8000/health
```
预期：`{"status":"ok"}`

## 核心接口

### HTTP
- `GET /api/dashboard/kpi`
- `GET /api/ports/stats`
- `GET /api/ports/geofences`
- `GET /api/vessels/{mmsi}`
- `GET /api/vessels/{mmsi}/track?hours=24`
- `GET /api/containers/{container_no}/locate`
- `GET /api/od/flows`

### WebSocket
- `WS /topic/vessels/live`（前端默认使用）
- `WS /ws/vessels/live`

## 数据说明（最新）

### 1. 实时船舶推送
`/topic/vessels/live` payload：
```json
{
  "ts": 1707811200,
  "updates": [
    [413000000, 31.23, 121.47, 180, 12.5, 1]
  ]
}
```

### 2. OD 航道流向
`/api/od/flows` 每条记录包含 `route`，用于前端按航道绘制（非弧线）：
```json
{
  "source": {"code": "CNSHA", "coords": [121.47, 31.23]},
  "target": {"code": "NLRTM", "coords": [4.48, 51.92]},
  "volume": 2100,
  "route": [[121.47,31.23],[103.9,1.25],[32.5,29.5],[4.48,51.92]]
}
```

## 生产部署

### systemd（推荐）

1. 部署到服务器目录（示例 `/opt/world_monitor`）并安装依赖。
2. 创建服务文件 `/etc/systemd/system/world-monitor.service`：

```ini
[Unit]
Description=world_monitor FastAPI Service
After=network.target

[Service]
User=www-data
Group=www-data
WorkingDirectory=/opt/world_monitor
ExecStart=/opt/world_monitor/.venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000 --workers 2
Restart=always
RestartSec=3
Environment=PYTHONUNBUFFERED=1

[Install]
WantedBy=multi-user.target
```

3. 启动：
```bash
sudo systemctl daemon-reload
sudo systemctl enable world-monitor
sudo systemctl start world-monitor
sudo systemctl status world-monitor
```

### Nginx 反向代理（含 WebSocket）
```nginx
location / {
    proxy_pass http://127.0.0.1:8000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
}
```

## 常见问题
- `No supported WebSocket library detected`：请确保安装了 `uvicorn[standard]`。
- `GET //topic/vessels/live 404`：检查前端是否为最新版本，或显式设置 `VITE_WS_URL`。
