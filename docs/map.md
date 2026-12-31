# 离线地图与数据构建

控制台的 `/monitor?mode=map#map` 直接进入地图。搜索、授权分组、地区、标签、状态和排序先筛选可见主机，再按地区名和相同经纬度聚合标记。地图中的地区按钮只筛选旁边的主机列表，复按取消。支持点击、触摸、Tab、Enter 和空格。可用“全球”“东亚”“欧洲”“北美”查看区域细节。

地图采用等距圆柱投影，显示全部经度和南纬 56.5° 至北纬 83.5°。每个端点的位置来自主机配置，标签可随空间避让。有效零值照常定位，缺经纬度或非法值归入“未定位”，合法但超出全球纬度范围的主机归入“范围外”。两类均可在列表查看和下钻。密集时如无法安全放下标签，保留锚点并提供列表入口。短码不明时使用与列表对应的临时序号。

`VITE_PROBE_ORIGIN` 是公开的可选构建参数，顺序为纬度、经度，以逗号分隔。仅为配置了探测目标的地区提供大圆距离方向示意。没有可用源时不显示源或连线。跨日期变更线的弧线在 ±180° 切开，两个端点使用同一纬度。连线不推断网络实际路由、带宽或可达性。地图使用授权快照和既有实时流，位置不发送给第三方服务。

## 数据和许可

取自 Natural Earth 的 [1:50m 物理矢量](https://www.naturalearthdata.com/downloads/50m-physical-vectors/) 和 [1:50m 文化矢量](https://www.naturalearthdata.com/downloads/50m-cultural-vectors/)。按 [Natural Earth 使用条款](https://www.naturalearthdata.com/about/terms-of-use/)，这些地图数据属于公有领域。地图仅用于基础设施位置示意，不对具体边界作认定。

| 单独下载的图层 | 压缩包内版本 | 字节 | 用途 |
| --- | --- | ---: | --- |
| [ne_50m_land.zip](https://naturalearth.s3.amazonaws.com/50m_physical/ne_50m_land.zip) | 4.1.0 | 457183 | 陆地、岛屿与内环 |
| [ne_50m_coastline.zip](https://naturalearth.s3.amazonaws.com/50m_physical/ne_50m_coastline.zip) | 4.1.0 | 455936 | 核对海岸线，不重复绘制 |
| [ne_50m_lakes.zip](https://naturalearth.s3.amazonaws.com/50m_physical/ne_50m_lakes.zip) | 5.0.0 | 252615 | 湖泊、水库及湖中岛 |
| [ne_50m_admin_0_boundary_lines_land.zip](https://naturalearth.s3.amazonaws.com/50m_cultural/ne_50m_admin_0_boundary_lines_land.zip) | 5.1.0 | 309389 | 国家间陆地共边 |

构建时以各压缩包内的 VERSION.txt 及 WGS84 投影记录为准。总包版本和主题页面文字可能不同。脚本校验 4 份 SHA-256，只读取地理形状和必要的类别，产物不带行政属性或文字。

## 离线复现

一般前端构建直接使用仓库内单份 `console/src/monitor/map/physical.json`。只在更新地理数据时需要地理处理工具。先将上表中的 ZIP 原样保存到单独目录，并在专用环境准备 pyshp 2.3.1、Shapely 2.0.7（GEOS 3.11.4）和 NumPy 1.26.4。测试环境为 Python 3.9 和 Node 26。Node 需要原生支持导入仅含可擦除类型的 TypeScript 文件。

从仓库根目录运行以下命令，RAW 指向下载目录，OUT 指向单独的生成文件。

~~~sh
python3 console/scripts/prepare-map.py "$RAW" "$OUT"
cmp "$OUT" console/src/monitor/map/physical.json
node tests/map.mjs
~~~

脚本和前端共用 `projection.ts`。将 WGS84 矢量裁到显示纬带，投影至 1000 × 460 设计单位，先按 1/32 单位量化再保拓扑简化。陆地和湖泊的最小面积分别为 0.20 和 0.9 平方设计单位，折线容差 0.28。海岸来自陆地环，用独立海岸线层交叉校验。以奇偶规则处理洞孔，湖泊在国界之后绘制。

只取陆界数据中分类为 `International boundary (verify)` 的要素。排除争议、控制线和未定线，不绘制海上划界和省州界。先合并共边，再以 0.21 单位简化，按最终陆地减去湖泊的内缩范围裁切，避免进海或穿湖。构建时检查经度跳变、几何有效性、共边长度和水体相交，运行期不需要 GIS 库。

地图与样式仅首次入图时异步加载。可在具有多地区数据的隔离回环服务上设置 TEST_HUB、CONSOLE_ORIGIN、TEST_VIEWER 和 PLAYWRIGHT，执行 `node tests/browser-map.mjs` 验证标签、聚焦、四档宽度、键鼠触控、减少动效、复访缓存和 CSP。
