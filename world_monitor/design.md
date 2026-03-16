好的，基于您作为 Team Leader 的背景，我为您整理了一份标准化的**《全球航运态势感知系统 (GSVP) 需求说明书》**与**《技术实现框架设计》**。

这份文档可以直接用于立项评审或分发给开发团队作为执行依据。

---

# 第一部分：需求说明书 (PRD)

**项目名称**：全球航运态势感知系统 (Global Shipping Visualization Platform - GSVP)
**核心目标**：通过 WebGL 技术对全球船舶、港口、货物进行“全要素”可视化，实现从“看报表”到“看态势”的转变。

## 1. 业务功能需求 (Functional Requirements)

### 1.1 全球态势总览 (Dashboard)

* **KPI 驾驶舱**：叠加在地图之上的 HUD（平视显示器）风格面板，实时展示：
* 全球在途船舶总数。
* 当日港口总吞吐量 (TEU)。
* 异常报警数量（延误、偏航）。


* **多层级视图切换**：
* **L1 全球视角**：展示航线密度（热力图）、主要港口拥堵状态。
* **L2 区域视角**：展示具体海域（如马六甲海峡）的船舶分布。
* **L3 港口视角**：展示泊位占用情况、进出港航道船舶排队情况。



### 1.2 船舶监控子系统 (Vessel Tracking)

* **实时位置标注**：在地图上根据经纬度（AIS数据）渲染船舶图标，图标颜色区分状态（航行/锚泊/作业）。
* **轨迹回放**：支持选择特定时间段（如过去 7 天），播放船舶的历史航行轨迹，并带有“拖尾”效果以显示航向。
* **单船详情**：点击船舶图标，弹出悬浮卡片，显示 MMSI、船名、航速 (SOG)、航向 (COG)、预计到港时间 (ETA)。

### 1.3 港口与码头管理 (Port Intelligence)

* **吞吐量可视化**：在港口坐标处生成 **3D 柱状图**，高度代表当日吞吐量，颜色代表拥堵等级（红=拥堵，绿=畅通）。
* **电子围栏 (Geofencing)**：可视化展示港口的锚地、泊位区域边界。

### 1.4 集装箱物流动态 (Container Dynamics)

* **OD 流向图**：使用 3D 弧线连接“起运港”与“目的港”，弧线粗细代表货运量，动态粒子流动代表货物流转方向。
* **箱态追踪**：输入集装箱号，在地图上高亮其当前所在的船舶或港口位置。

## 2. 非功能需求 (Non-functional Requirements)

* **渲染性能**：支持前端同时渲染 **10,000+** 个动态船舶目标，帧率保持在 30FPS 以上。
* **数据时效性**：船舶位置更新延迟 < 30秒（端到端）。
* **交互响应**：地图缩放、平移操作无卡顿，数据加载时间 < 1秒。

---

# 第二部分：技术实现框架 (Technical Framework)

本框架采用 **“重前端渲染 + 双引擎后端”** 的策略，结合 Python 的业务数据接口和数据处理能力。

## 1. 总体架构图 (System Architecture)

```mermaid
graph TD
    User[用户终端 (Browser)] --> LB[负载均衡 (Nginx)]
    
    subgraph "前端层 (React + WebGL)"
        LB --> UI[React UI 组件库]
        UI --> MapLibre[底图引擎 (MapLibre GL)]
        UI --> DeckGL[可视化引擎 (deck.gl)]
        UI --> State[状态管理 (Zustand)]
    end
    
    subgraph "网关层"
        LB --> Gateway[API Gateway]
    end
    
    subgraph "后端服务层 (Microservices)"
        Gateway --> PySvc[Python 业务服务 (FastAPI)]
        Gateway --> PySvc[Python 计算服务 (FastAPI)]
        Gateway --> WSS[WebSocket 推送服务]
    end
    
    subgraph "数据存储与计算"
        JavaSvc --> PG[(PostgreSQL)]
        PySvc --> Redis[(Redis 实时缓存)]
        PySvc --> TSDB[(TimescaleDB 时序库)]
        mock[Mock 数据生成器] -.-> Redis
    end

```

## 2. 前端技术栈 (Visualization Layer)

* **核心框架**：React 18 + Vite
* **地图底图**：**MapLibre GL JS**
* *配置*：加载自定义的深色矢量瓦片 (Vector Tiles)，去除不必要的地理细节（如小街道），突出海洋和海岸线。


* **数据可视化**：**deck.gl**
* `IconLayer`: 用于渲染船舶图标（支持 Sprite 图集以提升性能）。
* `TripsLayer`: 用于渲染带有时间维度的动态轨迹（流动效果）。
* `ColumnLayer`: 用于渲染港口 3D 吞吐量柱状图。
* `ArcLayer`: 用于渲染港口间的物流航线。


* **状态管理**：**Zustand** (处理高频的 WebSocket 数据更新，比 Redux 更轻量高效)。

## 3. 后端技术栈 (Service Layer)

### 3.1 业务服务 (Java / Spring Boot)

* **职责**：处理传统的 CRUD 业务。
* 用户权限管理。
* 船舶/港口基础档案管理（静态数据）。
* 订单与集装箱关联查询。


* **接口**：提供 RESTful API。

### 3.2 仿真与计算服务 (Python / FastAPI)

* **职责**：处理地理空间计算与高频数据。
* **Mock 数据生成**：`NumPy` 生成符合正态分布的港口吞吐量；基于两点插值生成平滑的船舶移动坐标。
* **轨迹纠偏**：使用 `Kalman Filter` (卡尔曼滤波) 对原始 GPS/AIS 噪点进行平滑处理。
* **空间索引**：使用 `GeoPandas` 或 `Shapely` 判断船舶是否进入港口电子围栏。


* **接口**：提供 HTTP API 及 WebSocket Endpoint。

## 4. 数据交互协议设计

为了保证地图流畅度，前后端交互采用轻量化协议：

### 4.1 实时船舶位置 (WebSocket)

**Topic**: `/topic/vessels/live`
**Payload (简化版)**:

```json
{
  "ts": 1707811200,  // 时间戳
  "updates": [
    // 采用数组格式而非对象，压缩体积
    // [MMSI, lat, lon, heading, speed, status_code]
    [413000000, 31.23, 121.47, 180, 12.5, 1],
    [413000001, 1.35, 103.81, 90, 0.0, 5]
  ]
}

```

### 4.2 港口吞吐量 (HTTP GET)

**Endpoint**: `/api/ports/stats`
**Response**:

```json
[
  {
    "code": "CNSHA",
    "name": "Shanghai",
    "coords": [121.47, 31.23],
    "metrics": {
      "throughput": 45000, // 用于柱状图高度
      "color": [255, 0, 0] // 红色表示拥堵，用于柱状图颜色
    }
  }
]

```

## 5. 开发阶段规划 (Roadmap)

1. **Phase 1 (原型验证 - 1周)**:
* 搭建 React + deck.gl 框架。
* Python 后端写死 Mock 数据。
* 实现地图加载，并显示静态的港口柱状图。


2. **Phase 2 (动态交互 - 2周)**:
* 接入 WebSocket。
* 实现船舶图标在地图上的平滑移动（前端插值动画）。
* 实现 `ArcLayer` 航线连接。


3. **Phase 3 (业务集成 - 3周)**:
* Java 后端接入，提供真实的船舶档案。
* 点击船舶显示详细信息面板。
* 实现轨迹回放功能。
