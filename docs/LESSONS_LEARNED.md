# LESSONS_LEARNED.md — WebGPU 实拍级 3D 引擎故障复盘与经验沉淀库

> **自生长铁律**：每次在 `Wing Canyon (风峡翼装)` 或后续同级 WebGPU 3D 项目中排查出**画面显假、着色器伪影、物理穿模、性能抖动或云端编排踩坑**后，必须调用 `scripts/record_lesson.py` 追加一条 `LL-XXX` 结构化记录，并同步至项目仓库 `docs/LESSONS_LEARNED.md`，确保任何新开窗口与多模型子 Agent 永久免疫同类缺陷。

---

## 记录模板

```markdown
### LL-XXX | YYYY-MM-DD | <简短标题>
- **影响范围**：项目 / 模块 / 着色器或脚本
- **故障现象**：实际看到的异常表现（附像素坐标或量化指标）
- **根因层**：几何烘焙 / WGSL 光照大气 / 物理生物力学 / 镜头后处理 / 云端工具链
- **为何漏审**：原有自动化门禁为何没拦住
- **治本修复**：具体数学公式、代码改动与防复发机制
- **回归验证**：对应单元测试或 1080p WebGPU 实机验收机位
- **禁止反模式**：以后严禁再犯的写法
```

---

## 历史沉淀记录（v1.0 → v4.0 全量实战结晶）

### LL-001 | 2026-12-24 | 高海拔俯瞰远平面 `Z_FAR = 16 km` 海面水平硬切线（矩形海边界）
- **影响范围**：`Wing Canyon v3.5 → v4.0` · `src/shaders/world.wgsl`（`vsSea` / `fsSea` / `fsSky`）
- **故障现象**：当飞行员爬升至海拔 `1,280–1,400 m` 俯瞰峡湾大海时（`s=2150m`），太阳下方海天交界处出现一条极其生硬的水平截断线：下方是深蓝海面，上方突变为暖橙天空。
- **根因层**：透视远裁剪面几何（Reverse-Z `Z_FAR = 16,000 m`）与天空盒衔接断层
- **为何漏审**：低海拔（`< 250 m`）视角下视线倾角平缓，海平面在被 `Z_FAR` 裁剪前已接近地平线；高海拔 `1,300 m` 下 `dir.z = -1300 / 16000 = -0.081`（地平线下 `4.6°`）即触发 `Z_FAR` 裁剪，使 `dir.z ∈ [-0.081, 0]` 区间落入 `depth == 0` 的 `fsSky` 而非 `fsSea`。
- **治本修复**：在 `world.wgsl` 提炼共享解析远海函数 `wcDistantOcean(rayDir)`（计算 `8 km..240 km` 无限 `Z=0` 海平面 Fresnel 天空反射、深水散射与指数大气消光至地平线 `sky()`）：`fsSea` 在 `smoothstep(8200.0, 13800.0, d)` 平滑过渡至 `100% wcDistantOcean`；`fsSky` 在 `F.camPos.z > 1.0 && d.z < 0.0` 时按 `smoothstep(0.0, -0.0018, d.z)` 调用同一个 `wcDistantOcean`。两边在 `14..16 km` 处数学输出 100% 恒等，海面硬边在任意海拔彻底清零。
- **回归验证**：`verify_v4_e2e.py` Shot 4（`s=2150&mode=explore&yaw=-0.38`，海拔 `1283 m`）。
- **禁止反模式**：高空飞行/开放海域场景严禁仅靠扩大有限海面网格尺寸（却受限于 `Z_FAR`）而不给 `fsSky` 补齐 `d.z < 0` 共享解析海面函数。

### LL-002 | 2026-12-24 | 远海解析 `D_ggx` 掠射高光过曝被 `toneMap` 漂白成空心橙色椭圆环（`∩` 伪影）
- **影响范围**：`Wing Canyon v4.1` · `src/shaders/world.wgsl`（`wcDistantOcean`）+ `src/shaders/post.wgsl`（`toneMap`）
- **故障现象**：太阳正下方地平线与海面上出现一个诡异的竖长空心亮橙色椭圆环（中心纯白、边缘亮橙，且在 `s=102m`、`s=620m`、`s=2150m` 高空视角下均出现在远山上方 `d.z < 0` 区域）。
- **根因层**：掠射微表面法线分布 `D_ggx` 峰值爆炸 + ACES `toneMap` 高光去饱和漂白（`pk = smoothstep(white*0.35, white, l)`）
- **为何漏审**：无头 `Lavapipe` 仅检查无 `NaN/Inf`；`D_ggx(nh=1.0, a=0.0256)` 为合法有限浮点数 `~412`，乘以暖橙色 `F.sunE = [15.4, 10.1, 5.6]` 后中心亮度达 `HDR ~180`（被 `toneMap` 漂白为纯白 `1.0`），而椭圆等高线边缘 `HDR ~4.5` 未达漂白阈值，残留高饱和亮橙色，且因 `8.4°` 掠射角在纵向被拉长 `7:1` 形成竖立空心橙环。
- **治本修复**：`wcDistantOcean` 远场太阳水波高光粗糙度展宽至 `0.38`，并对高光辐照度做软上限钳制与 `16.5 km` 远场距离消光：`min(rawGlit, vec3f(0.55, 0.48, 0.40)) * (1.0 - smoothstep(8500.0, 16500.0, tSea))`。
- **回归验证**：`verify_v4_e2e.py` Shot 2（`s=102m`）、Shot 4（`s=2150m`）、Shot 6（`s=620m`）地平线无任何橙环。
- **禁止反模式**：在无波浪法线扰动的解析无限平面上严禁直接使用低粗糙度（`< 0.25`）未钳制峰值的 `GGX` 太阳镜面高光，也严禁对含高动态日柱的纹理套非线性 `1 / (1 + rawL)` 局部压缩曲线以免切出等高线色环。

### LL-003 | 2026-12-24 | Poly Haven 日落 HDRI `RGBM=16` 烘焙太阳柱通道截断导致橙红色环与水面倒影过饱和
- **影响范围**：`Wing Canyon v4.1` · `assets/tex/sky_fjord.png` + `src/shaders/common.wgsl`（`wcSkyDecode` / `sky`）
- **故障现象**：`sky_fjord.png` 在 `az=22°, el=1°..4°` 原生烘焙日落光柱处出现 `RGB=[16.0, 7.28, 1.51]` 与 `[13.31, 3.35, 1.83]`（`R/B > 4.8`），在去雾或水面 `envR()` 镜面反射时暴露出刺眼血橙色块；同时峡谷内自动曝光放大 `expo ~2.2` 后把太阳方向高空漂白成粉白色。
- **根因层**：EXR 转 `RGBM_16` 时红绿通道先触顶饱和，且峡谷暗部测光抬高全局曝光触发天空 `toneMap` 峰值漂白
- **为何漏审**：单独看 HDRI 缩略图时低曝光下看似正常日落，只有在峡谷深处高曝光（`expo > 2.0`）叠加 ACES `white*0.35` 峰值恢复时才发生色彩断层与高空褪色。
- **治本修复**：1) 在 `wcSkyDecode` 对 `luma > 2.2` 的高亮烘焙日柱平滑去饱和至暖金白 `mix(raw, min(l, 7.5) * vec3f(1.08, 0.98, 0.86), smoothstep(2.2, 5.2, l) * 0.88)`（同时净化天空与 `envR` 海面反射）；2) 在 `sky(d)` 采用 70° 宽幅线性日冕过渡（`1.0 - smoothstep(0.22, 0.94, mu)`），将日冕外高空线性融合至低亮度高饱和北欧钴蓝瑞利散射（使 `sky * expo < white * 0.35` 永不被漂白）。
- **回归验证**：`verify_v4_e2e.py` `top_sky_blue_minus_red` 指标（Shot 4 `+0.248`、Shot 6 `+0.348`，且无对角线色带断层）。
- **禁止反模式**：使用带原生太阳的日落 HDRI 时，严禁不做高亮通道去饱和就直接送入水面低粗糙度 IBL 反射，也严禁让晴天高空蓝天的线性 HDR 亮度超过 `toneMapWhite * 0.35 / maxExposure`。

### LL-004 | 2026-12-24 | `project_su_t` 在 `s = 4550 m` 截断导致远峡湾右岸出现千米级扁平泥滩煎饼
- **影响范围**：`Wing Canyon v4.0 → v4.1` · `pipeline/bake_v3_photoreal.py`（`_eval_far_z` / `raw_terrain_v3_t`）
- **故障现象**：远景海岸网格 `far_v`（延伸至 `y = 11,600 m`）左侧是陡峭峡湾高山，右侧（`x ≈ +2600 m, y ≈ 8500 m`）却伸出一大片海拔仅 `+15..35 m` 的扁平灰白泥滩半岛。
- **根因层**：赛道中心线投影函数边界截断偏斜（Coordinate Clamping Skew）
- **为何漏审**：几何与碰撞门禁只检查 `s ∈ [0, 4150 m]` 飞行走廊净空，未检查 `y > 4550 m` 远景海岸线左右对称性。`project_su_t` 将 `s` 硬截断在 `4550 m`，而 `tx(4550) ≈ -0.25 != 0`，导致 `y = 8500 m` 处 `(y - 4550) * (+0.25)` 向东偏斜 `+990 m`，把右岸被截断的 `raw_terrain_v3_t(s=4550)` 扁平基底推出了 `|u_q| < sea_hw` 沉海掩码之外。
- **治本修复**：在 `_eval_far_z` 中当 `y_q > 3850 m` 时通过 `far_mouth = smoothstep_t(3850.0, 4480.0, y_q)` 将横向坐标平滑切换为真实峡湾口东西向对称坐标 `u_far = x_q - spine_x(4250)`，并将截断基底 `z_q` 沉入 `-20 m` 海床以下，仅允许 L4 CUDA 水力侵蚀山脉 `coastal_peaks` 从水线陡峭拔起。
- **回归验证**：`verify_v4_e2e.py` Shot 4 左右两岸均为陡峭冰川侵蚀海崖，零扁平泥滩。
- **禁止反模式**：在有限长度样条曲线（Spline）定义域外生成远景地形时，严禁直接复用在端点截断 `s` 的 `(s, u)` 法向投影坐标。

### LL-005 | 2026-12-24 | Voronoi 圆形距离场（`bd`）在天生桥底生成密集圆斑水泡 & `floor()` 层理变成人工砖墙
- **影响范围**：`Wing Canyon v3.5 → v4.1` · `src/shaders/world.wgsl`（`fsTerrain`）+ `pipeline/bake_v3_photoreal.py`
- **故障现象**：1) `v3.5` 天生桥（Kjerag Arch）底面出现大量圆滚滚的鹅卵石/水泡状斑点；2) `v4.0` 初版改用 `floor(dipUV.y)` 与 `floor(dipUV.x)` 后，右侧远岩壁又出现类似城堡砌石砖墙的规则水平/竖直网格线。
- **根因层**：程序化岩石细节函数的几何各向同性（欧氏圆距离 `length(e)`）与周期阶跃量化（`floor()`）
- **为何漏审**：远看或单测均合法，只有贴近拱桥底面仰视（`s=1770m`）或大面积侧光岩壁（`s=455m`）时人类视觉对圆斑和周期网格极其敏感。
- **治本修复**：彻底废除圆形 Voronoi `bd` 与 `floor()` 分块，改用**双层 FBM 域扭曲（Domain-Warped）脊状片麻岩褶皱与斜交节理裂隙**（`1.0 - abs(2.0 * wcVn2(...) - 1.0)` 的高次幂叠加 `warp1/warp2`），并在烘焙端为天生桥写入真实水平/缓倾断裂岩阶几何。
- **回归验证**：`verify_v4_e2e.py` Shot 1（`s=455m` 右壁）与 Shot 3（`s=1770m` 桥底）均呈自然挪威花岗片麻岩断裂纹理。
- **禁止反模式**：自然岩壁/拱桥着色器严禁使用未拉伸欧氏圆 Voronoi 细胞（会产生水泡圆斑），也严禁使用低扭曲度的 `floor(uv)` 网格切分（会产生人工砌砖感）。

### LL-006 | 2026-12-24 | 2D Canvas 叠加层画穿环圆圈导致穿透 3D 翼装机翼与山体 & 粗条纹像充气泳圈
- **影响范围**：`Wing Canyon v3.5 → v4.1` · `src/game/sky_challenges.js` + `src/shaders/world.wgsl`（`vsGate/fsGate`）+ `src/gpu/renderer.js`
- **故障现象**：`v3.5` 用 2D Canvas 在 WebGPU 画布上方绘制黄色穿环圆圈，导致远在 40 米外的光环直接画在前景运动员的翅膀、松树和山岩表面之上，瞬间破坏 3D 空间真实感；`v4.0` 初版移入 3D 后因管径 `0.52 m` 且带 24 段黄白条纹显得像充气救生圈。
- **根因层**：渲染管线深度缓冲脱离（2D Overlay 无 `depth32float` 遮挡）+ 工业造型比例失真
- **为何漏审**：2D Canvas 投影坐标数学正确，但缺乏硬件逐像素深度测试。
- **治本修复**：新增 WebGPU 硬件实例化管线 `gateOpaque` / `gateTrans`（`vsGate/fsGate`，绑定主相机 Reverse-Z `depth32float` 与运动模糊 `VEL_FORMAT`），将穿环标门缩窄为 `0.16–0.22 m` 哑光深碳钛合金翼型框架 + 4 组紧凑阳极氧化挂载舱 + 内缘极细内嵌导光灯丝，并将上升热气流绘制成半透明 3D 螺旋气流丝带；2D Canvas 仅保留带 `rockSignedDistance` 视线遮挡检测与避开人体框的极简距离小字。
- **回归验证**：`tests/sky_challenges.test.mjs`（`packGpuGates` 单测）+ `verify_v4_e2e.py` Shot 1/2/3（翅膀与松枝严密遮挡后方 3D 标门）。
- **禁止反模式**：在写实 3D 游戏中严禁在 2D Canvas/DOM 层绘制需要与主角身体、树木或地形发生前后遮挡关系的世界空间几何体（标门、光柱、轨迹环）。

### LL-007 | 2026-12-24 | 岩壁中段 40m 灰白碎石条带与悬空粘贴灰色 3D 崖壁瘤块
- **影响范围**：`Wing Canyon v3.5 → v4.1` · `pipeline/bake_v3_photoreal.py` + `src/shaders/world.wgsl`
- **故障现象**：1) `v3.5` 峡谷两侧岩壁半山腰出现一条宽约 40 米的斜向灰白色条带；2) 在 `75°` 陡壁半空中强行插入浅灰色 `cliff_3/4/5` 实例时，像棕色岩壁上长了灰白色藤壶瘤块。
- **根因层**：材质权重阈值断层（`wall_factor > 0.45` 才给 `matId=0` 花岗岩，导致 `0.18..0.45` 陡坡落入灰白 `matId=1` 碎石坡）+ 实例色相/锚点失配
- **为何漏审**：几何净空合法，纯属跨材质层色彩连续性缺陷。
- **治本修复**：1) 烘焙端将 `matId=0` 花岗岩阈值下探至 `wall_factor > 0.16`，着色器端 `cliff = smoothstep(0.22, 0.45, slope)`；2) 3D 扫描崖壁实例仅选用与主岩壁同色系的暖棕片麻岩 `cliff_0..2` 深嵌谷底碎石坡脚（深插 `9.2 m`），近景栈道/测风塔/玛尼堆严格锚定在 `|z_ground - z_pilot| < 36 m` 的真实山脊肩部与台地上，严禁在陡壁半空粘贴悬浮灰岩块。
- **回归验证**：`verify_v4_e2e.py` Shot 1 岩壁从谷底到峰顶呈连续一体暖棕花岗片麻岩。
- **禁止反模式**：严禁在连续陡峭地形表面半空粘贴无接地基座、或扫描色温与主地形不一致的孤立石块模型。

### LL-008 | 2026-12-24 | 近景松树树干呈鲜艳橘红笔直细木棍、缺乏苍劲风弯与根部暗影
- **影响范围**：`Wing Canyon v3.5 → v4.0` · `pipeline/bake_v3_photoreal.py`（`_build_nordic_tree`）+ `src/shaders/world.wgsl`
- **故障现象**：近距离掠过松林时，树干笔直如交通杆，且扫描树皮贴图在阳光下呈高饱和亮橘红色，树根直接插在草地上无接触暗影。
- **根因层**：程序树干样条弯曲度过小（`0.22`）+ 扫描松树皮反照率偏暖红未做风化压暗与根部 AO
- **为何漏审**：远景 `>150 m` 被针叶遮挡不明显，近景 `<25 m` 自由视角下暴露无遗。
- **治本修复**：树干样条加入强 S 形风弯与螺旋扭曲（`bend_scale = 1.05`）及根部板根外扩（`flare = 2.15 * exp(-t*10.5)`），树冠下延至 `0.24H`；着色器对 `kind >= 19.5` 树皮做风化深炭褐压暗（反照率上限 `0.22`）、法线裂隙 `pow(..., 1.65)` AO 与根部 `2.3 m` 接地接触暗影 `rootCollarAO`，同时增强针叶逆光金边次表面透射（`pow(dot(-V,L), 3.8)`）。
- **回归验证**：`verify_v4_e2e.py` Shot 3 近景松林苍劲自然。
- **禁止反模式**：写实自然森林严禁生成笔直圆锥管树干或未经暗部风化校准的高饱和橘黄树皮。

### LL-009 | 2026-12-24 | 粒子圆形光斑穿帮、近场体积雾发灰与翼装鞋部方块感
- **影响范围**：`Wing Canyon v2.0 → v4.0` · `fx.wgsl`、`bake_v3_photoreal.py`（`_build_alpine_boot`）、`pilot.wgsl`、`feel.js`
- **故障现象**：早期气流粒子呈半透明大圆盘贴脸闪过；`0..120 m` 体积光在背阴坡面蒙上一层灰白牛奶雾；运动员双脚像方块积木且飞行姿态僵硬。
- **根因层**：Billboard 粒子缺 FBM 撕裂边缘与近镜淡出；体积光缺少太阳方向角门控；靴子截面未收踝部跟腱与鞋底沿条；`Feel` 缺入弯转头预判。
- **治本修复**：粒子半径收紧至 `0.015–0.45 m`、`<1.8 m` 近镜淡出并加 FBM 碎雾纹理；`fx.wgsl` 近场空气仅在 `smoothstep(0.42, 0.992, mu)` 太阳前向角内激活阴影投射丁达尔光束；`_build_alpine_boot` 精细雕刻收窄踝领、跟杯、足弓内收与 Vibram 扁平沿条；`feel.js` 在严格复用 4 个快照弹簧（`look/shoulder/flex/brace`）前提下加入入弯看弯心、爬升抬头与乱流不对称翼尖/膝部微操。
- **回归验证**：`tests/sim.test.mjs` 720-tick 确定性重放零误差 + `verify_v4_e2e.py` Shot 6 微距特写。
- **禁止反模式**：严禁在 `Feel` 中新增未在 `flight_world.js` 快照序列化列表登记的状态变量（会破坏确定性回放单测）。

### LL-010 | 2026-12-24 | WGSL 非均匀控制流调用 `dpdx`/`dpdy`/`fwidth` 触发浏览器 WebGPU 管线编译失败
- **影响范围**：全部 WGSL 片段着色器（`world.wgsl`、`pilot.wgsl`、`post.wgsl`）
- **故障现象**：在 `if (dist < 75.0)` 或 `if (alpha < 0.01) { discard; }` 之后调用 `textureSample` / `dpdx` / `dpdy` / `fwidth`，在部分放宽检查的工具中侥幸过关，但在 Chrome Dawn / Tint 严格标准下直接报 `derivative called in non-uniform control flow` 导致整条渲染管线黑屏。
- **根因层**：WGSL 语言规范要求所有偏导数指令必须在完全一致的控制流（Uniform Control Flow）中执行
- **为何漏审**：早期仅做正则语法扫描，未跑 Tint / `wgpu-native` 严格管线编译审计。
- **治本修复**：将所有 `dpdx`、`dpdy`、`fwidth` 全部提升至每个 `@fragment` 入口函数最顶部（任何 `if`、`return`、`discard` 之前），再用 `textureSampleGrad` 或 `textureSampleLevel` 采样；并固化进 `scripts/validate_wgsl.py` 与 `scripts/headless_render_qa.py --strict`。
- **回归验证**：`python3 scripts/validate_wgsl.py`（6/6 WGSL OK）+ `headless_render_qa.py --strict`。
- **禁止反模式**：严禁在含 `discard` 或依赖逐像素条件分支的 `if` 块内部或之后调用 `dpdx`、`dpdy`、`fwidth` 或隐式 mip 的 `textureSample`。

### LL-011 | 2026-12-24 | Node 22 / ES2022 拒绝一元负号直接前置幂运算 `exp(-x ** 2)`
- **影响范围**：`src/track_path.js` 等共享数学模块
- **故障现象**：`exp(-((s - 1920) / 140) ** 2)` 在 Node 22 与现代浏览器 ES Module 解析阶段直接抛出 `SyntaxError: Unary operator used immediately before exponentiation expression`。
- **根因层**：ECMAScript 规范强制消除 `-a ** b` 优先级歧义
- **为何漏审**：Python 允许 `-x ** 2`，从 Python 烘焙公式手翻 JS 时极易带入。
- **治本修复**：所有高斯指数统一加显式括号 `exp(-(((s - 1920) / 140) ** 2))`，每次改 JS 必跑 `node --check` 与 `verify_pages_ready.mjs`。
- **回归验证**：`node scripts/verify_pages_ready.mjs` 全模块 AST/语法解析。
- **禁止反模式**：JavaScript 中严禁写出 `-expr ** power`，必须写成 `-(expr ** power)`。

### LL-012 | 2026-12-24 | GitHub Pages 子路径部署因绝对根路径 `/assets/...` 导致线上 404
- **影响范围**：`index.html`、`src/loader/asset_loader.js`、`assets/manifest.json`
- **故障现象**：本地 `http://127.0.0.1:8000/` 根目录测试一切正常，部署到 `https://huoliren2010.github.io/wing-canyon/` 子路径后 `/assets/manifest.json` 请求到了域名根路径 `https://huoliren2010.github.io/assets/manifest.json` 全部 404。
- **根因层**：子路径静态站点相对路径解析规则
- **为何漏审**：本地开发服务器挂载在 `/` 而非 `/wing-canyon/`。
- **治本修复**：所有 HTML/JS/JSON 资产引用一律使用无前导斜杠的相对路径 `assets/...` 或 `./src/...`，并由 `scripts/verify_pages_ready.mjs` 强制门禁拦截任何 root-slash 路径与大于 `95 MiB` / 单文件 `>18 MB` 的包体。
- **回归验证**：`node scripts/verify_pages_ready.mjs` + `tests/asset_loader.test.mjs`。
- **禁止反模式**：GitHub Pages 项目严禁出现 `fetch('/assets/...')`、`src="/src/..."` 等前导 `/` 路径。

### LL-013 | 2026-12-24 | 植物透明贴图未做 Alpha 边缘 RGB 膨胀导致远景树冠发黑边
- **影响范围**：`pipeline/bake_v2_photoreal.py` / `bake_v3_photoreal.py`（`fol_a_0..4.png`）
- **故障现象**：近看针叶颜色正常，但中远景 mipmap 降采样后整片松林边缘泛黑焦边。
- **根因层**：透明像素（`alpha == 0`）处存储了 `[0, 0, 0]` 黑色 RGB，硬件三线性 mipmap 滤波将黑底混入了半透明针叶边缘
- **为何漏审**：仅检查了 `alpha` 覆盖率（`0.28–0.45`），未检查 `alpha == 0` 像素的 RGB 非零膨胀率。
- **治本修复**：所有 cutout 植被贴图保存前必须执行多轮形态学最近邻色彩膨胀 `dilate_rgba_rgb`，并在烘焙 QA 中断言 `black_z == 0.0000`（透明区零黑底残留）。
- **回归验证**：`headless_render_qa.py --strict` 纹理审计与 Shot 1/3 远近松林无黑边。
- **禁止反模式**：任何带 Alpha 通道参与 mipmap 采样的贴图严禁在 `A=0` 区域留纯黑 `(0,0,0)` RGB。

### LL-014 | 2026-12-24 | 云端 Colab CLI 管道误跑宿主机、JSON Base64 下载包装与 WebSocket 瞬断
- **影响范围**：云端 `auto-drama-bot-vm` → Colab `hot-gpu` 远程编排链路
- **故障现象**：1) `python3 - << 'PY' | $COLAB exec` 误在跳板机而非 Colab 上执行了 Python；2) `$COLAB download` 下载的二进制 JPEG 直接打开报错（实为 JSON `{"content":"...","format":"base64"}` 包装）；3) Chrome WebGPU 连续截图后偶发 `RuntimeError: Connection was lost.`。
- **根因层**：`colab_cli` 标准输入协议与传输封装特性
- **为何漏审**：手工单次调用不易察觉，批量自动化脚本中会中断流水线。
- **治本修复**：1) 代码一律通过 `cat << 'PY' | $COLAB exec -s hot-gpu` 或 `$COLAB upload` 投递；2) 下载文件统一检查首字节 `raw[:1] == b"{"` 自动解包 JSON Base64；3) 所有 `$COLAB` 命令配 `|| $COLAB --public-api` 自动回退，超过 20 秒的烘焙/E2E 任务一律通过 `subprocess.Popen(..., start_new_session=True)` 后台守护执行并写 `/content/*.log`，配合 `schedule` 定时器非阻塞唤醒。
- **回归验证**：`v4.0` 全流程多次重烘与 6×1080p 截图回传零丢包。
- **禁止反模式**：严禁把长耗时云端烘焙直接塞进阻塞式前台 WebSocket 单次 `colab exec`，也严禁用本地 shell `sleep` 轮询代替 `schedule` 工具。

### LL-015 | 2026-12-25 | Colab T4 无头容器 Chrome WebGPU 退回 CPU SwiftShader 与 Xorg PRIME 60FPS 硬件解锁配方
- **影响范围**：Colab Ubuntu 24.04 + Tesla T4 (/usr/lib64-nvidia) · Chrome WebGPU E2E 验收链路
- **故障现象**：1) 默认 --headless=new 下 Chrome Dawn 强制绑定 SwiftShader (2 核 CPU 跑 5 万实例 <0.5 FPS)；2) Xvfb 下配置 libEGL_nvidia.so.0 作为 Vulkan ICD 因缺少 VK_KHR_xcb_surface 报 rc=-11 崩溃，直接指 libGLX_nvidia.so.0 又因无 NVIDIA GLX X11 扩展报 vkCreateInstance 失败；3) GPUAdapter.info 直接 JSON 序列化返回空对象 {}
- **根因层**：Linux 容器显示栈与 Chrome GPU 沙箱耦合：Colab 将驱动挂载在 /usr/lib64-nvidia（未入 ldconfig），且 Tesla T4 无物理显示头拒绝 NoScanout UseDisplayDevice=none；同时 GPUAdapterInfo 属性属于 WebIDL 原型 getter 而非可枚举自有属性
- **为何漏审**：先前在 12 核 L4 上跑 Xvfb Lavapipe 软光栅耗时可接受而掩盖了未命中硬件 GPU 的事实，切到 2 核 T4 后帧耗时立刻暴露
- **治本修复**：1) 将 /usr/lib64-nvidia 写入 /etc/ld.so.conf.d/nvidia-colab.conf 并执行 ldconfig；2) 安装 xserver-xorg-core + xserver-xorg-video-dummy，配置 DummyScreen + Inactive NvidiaGPU (ModulePath 指向 /usr/lib64-nvidia/xorg/modules 加载 libglxserver_nvidia.so) 拉起 Xorg :99 并导出 __NV_PRIME_RENDER_OFFLOAD=1 __GLX_VENDOR_LIBRARY_NAME=nvidia；3) 将 /etc/vulkan/icd.d/nvidia_icd.json 指向 /usr/lib64-nvidia/libGLX_nvidia.so.0（激活全部 23 项含 VK_KHR_xcb_surface 扩展）并传 --disable-gpu-sandbox；4) 显式读取 a.info.vendor / a.info.architecture 验证命中 {vendor:'nvidia', arch:'turing'}
- **回归验证**：XORG_99_CHROME_WEBGPU_ADAPTER 实测返回 {vendor:'nvidia', arch:'turing', maxTex:16384}，7 张 1080p 30 帧收敛截图总耗时 <18 秒
- **禁止反模式**：严禁在 2 核 Colab T4 容器上用 --headless=new SwiftShader 跑重度 1080p WebGPU 采样，也严禁直接 return adapter.info 而不显式解构 WebIDL getter

### LL-016 | 2026-12-25 | 双面针叶法线向相机翻转 (N = -N) 引发 2.6x 虚假塑料高光 & 6 面探针 N^2 轴向折痕
- **影响范围**：Wing Canyon v4.0 -> v5.0 · src/shaders/world.wgsl (fsTree) + src/shaders/common.wgsl (softLight)
- **故障现象**：1) 逆光仰视松林树冠背面时（s=1770m），背光松针表面泛出油亮发平的灰白塑料镜面高光；2) 近距观察 3K 碳纤头盔与翼装曲面时（s=620m），6 向环境光在法线过零轴面处存在一阶导数明暗折痕且背阴面偏暗
- **根因层**：1) fsTree 中 if (dot(N, V) < 0.0) { N = -N; } 把背向叶片法线翻向相机后送入 sunSpec()，使视线逆光时 H=normalize(V+L) 与翻转法线对齐产生虚假前表面 GGX 反射；2) softLight() 使用 max(N,0)^2 求值 6 向环境立方体（rallybench 12.7 万测试板基准实测暗面误差达 61%）
- **为何漏审**：着色器数值合法无 NaN，仅在与 Blender 4.2 OptiX Cycles 路径追踪真值及 rallybench 植被光学对比时暴露物理能量失真
- **治本修复**：1) 删除 N = -N 翻转，保持真实几何/法线贴图 N 计算正面 sunSpec（由 wSide = clamp(0.5 + 2.5*dot(N,V), 0, 1) 门控），双面漫反射与环境光按 wSide 平滑混合正反半球 E(+-S) 与 Cycles 标定金绿次表面透射，并接入 wcWiderRough 法线方差守恒粗糙度；2) softLight() 升级为 rallybench 无折痕半天球 wcAmbientCubeEval（n(n+1)/2 与 n(n-1)/2 双曲平滑过渡至 0.4*n^2，暗面误差 61% -> 27%）
- **回归验证**：Shot 3 (s=1770m 拱桥逆光松林) 与 Shot 6 (s=620m 飞行员微距) 1080p 对比验收 + Blender 4.2 OptiX Cycles 真值标定报告
- **禁止反模式**：写实双面树叶/草叶着色器严禁在计算 GGX 镜面高光前把法线翻转朝向相机 (N = -N)

### LL-017 | 2026-12-25 | 第一人称护目镜边框 |x| 尖角折点与规则网格微水雾变成灰黑胡椒噪点
- **影响范围**：Wing Canyon v5.0 · src/shaders/post.wgsl (comp) + src/shaders/pilot.wgsl (vsPilot)
- **故障现象**：初版第一人称头盔视角（cam=1）下，底部鼻梁/下巴碳纤边框中心 x=0 处出现生硬 V 字折角，且穿过瀑布水雾时护目镜两侧密集网格微水珠呈灰黑色胡椒麻点，水滴拖尾带深灰描边
- **根因层**：1) 边框 SDF 使用了含绝对值 ax = abs(pVis.x) 的一阶项，在 x=0 处一阶导数不连续；2) 微水雾对折射采样乘了 0.96 压暗系数且网格密度过高（cellScale=74），大水滴 rim 乘了 (1 - 0.34*rim) 人工黑边
- **为何漏审**：全部 5 项自动化门禁与亮度均值（mean=0.552）均合格，唯有 1920x1080 实机截图肉眼逐帧终审能抓出美学破绽
- **治本修复**：1) 护目镜开窗全部改用 x^2 = pVis.x * pVis.x 的 C-infinity 偶次光滑曲线与高斯鼻翼弧线；2) 移除水滴人工黑边，改为 IOR=1.333 球冠广角放大折射 + 1.03x 通透增益 + 天空菲涅尔与太阳焦散亮边，微水珠降频为稀疏随机晶透水珠；3) vsPilot 在 cam=1 且非对手时剔除自身 part 3/4 外壳防穿模同时保留完整阴影投射
- **回归验证**：v5_07_helmet_visor_1p_droplets.jpg (s=1005&cam=1 200m 瀑布第一人称 1080p 实机终审)
- **禁止反模式**：屏幕空间光学玻璃水珠/雾滴严禁对折射背景做变暗乘积或人工灰黑描边，护目镜中心对称轮廓严禁使用含 |x| 一次项的非光滑函数

### LL-018 | 2026-12-25 | 无头 Linux Chrome 缺 CJK 字体导致中文 HUD 豆腐块 & QA 探针读取未暴露字段静默返 -1
- **影响范围**：Colab Ubuntu 24.04 WebGPU E2E 验收环境 + verify_fast_v5.py
- **故障现象**：1) 1080p 截图顶部与左下中文 HUD 标签渲染为 □□□ 豆腐块（不影响用户 Mac/Windows 浏览器，但干扰视觉终审）；2) 验收报告中 waterfall_spray_state 返回 {fxCount: -1, lensWetness: -1}，未真正校验运行时粒子数
- **根因层**：1) Colab 基础镜像未安装 Noto Sans CJK 字体包；2) window.wingCanyon 未导出 fx 引用，而探针脚本使用 ?? -1 容错 fallback 吞掉了断言
- **为何漏审**：页面无 JS 报错、图像均值正常，若只看 JSON 返回值而不严校验 >= 0 且肉眼看截图会漏掉盲区
- **治本修复**：1) 将 fonts-noto-cjk 安装固化进可复用脚本 scripts/setup_colab_xorg_webgpu.py，每次初始化自动补齐中文字体；2) 沉淀可复用脚本 scripts/cycles_truth_calib.py 与 docs/REUSABLE_WGSL_PATTERNS.md，禁止一次性验收探针用 ?? -1 静默吞掉缺失指标，必须在断言阶段强检 > 0
- **回归验证**：python3 -m py_compile scripts/setup_colab_xorg_webgpu.py scripts/cycles_truth_calib.py && 后续 1080p 验收截图中文清晰渲染
- **禁止反模式**：严禁在 QA 探针脚本中用 ?? -1 静默放行未暴露的运行时指标，也严禁在无中文字体的 Linux 容器里长期容忍豆腐块截图

### LL-019 | 2026-12-28 | 双色面部贴片闭眼椭圆接缝、弯曲带状网格梯形仿射对角畸变与 8-bit Ping-Pong FBO 衰减死区
- **影响范围**：Pet Touch Simulator v2.0 (FS_MAIN / FS_FUR_STEP / buildSmoothTailTriangleStrip) & Kaggle T4 Xorg PRIME
- **故障现象**：(1) 预烘焙椭圆闭眼贴片在布偶猫/哈士奇双色面罩边界产生肉眼可见的药丸状椭圆接缝或翻白眼错觉；(2) 大幅弯曲尾巴使用 60x1 单层 TRIANGLE_STRIP 时内侧曲率自交且产生 16px 锯齿状 PS1 梯形仿射对角纹理扭曲；(3) 8-bit UNSIGNED_BYTE Ping-Pong 毛流 FBO 纯指数衰减卡在 ±1/255 永久残留，或周期性 sin() 条纹与夜景亮度阈值造成洋葱圈与色阶断层
- **根因层**：(1) 任何局部平滑/泊松椭圆贴片在跨越双色毛发锐利分界线时都会破坏 C0 连续性，且将下颌白毛上拉过半会触发巩膜翻白眼错觉；(2) 2D 正交投影 (w=1) 下宽窄比 >5:1 的弯曲带状单梯形在对角线处存在重心坐标线性插值梯度折角，且曲率半径 R < 半宽 r 时雅可比 1 - r*|kappa| < 0 导致网格反向折叠，若端点 i=0 有限差分跳变还会在根部撕裂缺口；(3) 8-bit FBO 乘 0.986 在 <=35/255 时四舍五入回原值，且 GLSL ES 1.00 中 smoothstep(edge0, edge1, x) 当 edge0 >= edge1 时行为未定义
- **为何漏审**：纯数值指标（FPS、0 console error、均值像素差 MAD）全部通过，唯有通过 1920x1080 实机截图逐帧目视终审才检出双色闭眼贴片边缘与哈士奇卷尾内侧仿射锯齿
- **治本修复**：(1) 改为实时 C1 杏仁包络 (1-u^2)^1.35 Live2D 微分同胚眼睑捏合 UV 变形：上睑主导下移至下三分之一弧线 slitY 并与下睑平滑汇合，外缘位移与一阶导数严格归零，零贴图开销且兼容用户自定义传图；(2) 带状尾巴横向细分为 60x10 双线性网格 + 内点钳位 (ic in [3..N-3]) 6 阶 Neumann [0.25,0.5,0.25] 平滑曲率半径约束；(3) 8-bit Ping-Pong FBO 采用亚 LSB 常数步长死区衰减 (>1.08/255) 且 FBO 顶点 vUv 不做二次翻转；毛簇使用固定解剖坐标 restUv 非周期噪声，夜景采用纯空间单调线性 HDR 照度场；Kaggle T4 容器同样复用 Xorg :99 PRIME + fonts-noto-cjk + fonts-noto-color-emoji 解锁 60 FPS 硬件 WebGL
- **回归验证**：Kaggle Tesla T4 硬件 WebGL 9 镜头实机验收（v2_02 布偶猫闭眼、v2_05 萨摩耶线性 HDR 夜景、v2_06 哈士奇慢眨眼与 60x10 卷尾、v2_03a/b 逆毛炸毛与顺毛梳平、v2_08 390x844 移动端高斯散景）+ GLSL ES 1.00 升序 smoothstep 静态扫描
- **禁止反模式**：严禁在双色角色眼部覆盖固定颜色/平滑椭圆贴片；严禁用 1 层高单梯形 TRIANGLE_STRIP 渲染宽幅大曲率 2D 弯曲带；严禁在毛流/光影着色器中使用周期 sin() 条纹、非单调亮度阈值或 GLSL ES 1.00 降序 smoothstep(high, low, x)

### LL-020 | 2026-12-28 | GLB 未焊接 UV 岛重复顶点致减面裂纹/蒙皮拉链撕裂、WebGPU auto-layout 剔除未采样绑定及 3D 壳层毛发脸眼比例
- **影响范围**：cat-3d-webgpu v1.0 · Blender 4.2 预处理 / src/shaders/cat.wgsl / src/gpu/room_geo.js
- **故障现象**：(1) 减面后脸部出现黑色细裂纹、摆姿四肢在 UV 岛接缝处像拉链撕裂；(2) 首版 WebGPU 全黑仅 HUD 可见（60 FPS 无 JS 报错但控制台狂刷 Invalid BindGroup）；(3) 首版 0.0155m 长毛壳层把眼睛鼻子盖成刺猬，沙发抱枕呈方块棱面，地毯出现圆点阵
- **根因层**：(1) 免费 CC0 模型 cat-light.glb 内部以重复顶点断开存储 UV 岛（212k 顶点但含 42,377 条边界边），致使 ARMATURE_AUTO 失败且拉普拉斯权重平滑跨不过接缝；(2) cat.wgsl 声明 @binding(6) tNormal 但未采样，layout:'auto' 剔除了该槽位；(3) 异步加载 MR furMask 致首帧眼睛长毛，且未按解剖区域收短口鼻/爪部毛长；addPlumpBox 使用面法线而非平滑顶点法线
- **为何漏审**：首轮验收脚本仅监听 console.error 与 pageerror 未监听 uncapturederror/warning，导致 Invalid BindGroup 被当成黑屏 60 FPS 通过
- **治本修复**：(1) 减面与蒙皮前执行 bmesh.ops.remove_doubles(dist=0.00025) 保留全部 BMLoop UV 接缝（边界边 42,377->731，消除 98.3% 裂缝）+ PCA 与四爪对称校正 + 18 遍全连通拉普拉斯权重平滑；(2) 绑定槽位全部实际采样且监听 device uncapturederror 并在 QA 强断言 gpuErrors=[]；(3) 阻塞等待 MR furMask 并在 vsCat 收短脸/眼/鼻/爪毛长至 0~0.0022m、躯干 0.0062m / 22 层 420×420 丝绒毛束；addPlumpBox 改平滑超椭球顶点法线
- **回归验证**：Tesla T4 Xorg :99 PRIME Chrome WebGPU 8 镜头实机终审（60.7 FPS、day=137.7、night=51.6、0% 过曝、0 GPU/JS/控制台错误）
- **禁止反模式**：严禁对未焊接 UV 岛的免费 GLB 直接减面或自动绑骨；严禁在使用 layout:'auto' 的 WGSL 中保留未采样的绑定槽位；严禁 WebGPU QA 漏监听 uncapturederror；严禁在全身体表面统一拉伸 >1.2cm 壳层毛发而不屏蔽眼鼻

### LL-021 | 2026-12-28 | 四足骨骼 Rest 角叠加穿模、多簇 Poly Haven 散落资产、曲线毛线球法线翻转与软毛/暖夜渲染契约
- **影响范围**：cat-3d-webgpu v3.0 / Blender 4.2 glTF 骨骼动画 / WebGPU 体积软毛
- **故障现象**：1) v2 sit/stretch/belly/groom/sleep 出现倒立/桥拱/悬空顶点刺穿; 2) calathea_orbifolia_01 导致地毯中央长出散落绿植叶; 3) 手工 bmesh 管状毛线球法线翻转成折纸箔片; 4) v1 硬 discard 壳毛呈现砂纸噪点且暖夜模式 mean_luma=111 像白天; 5) Tint 报错 max(vec3, 0.0) 类型不匹配; 6) 眼睑缺 UV 导致 uv.y=0 全片染成深睫毛色
- **根因层**：1) Blender 右手定则 X 轴正负号反向且 RearLower Rest Pose 自带 +51° 后倾; 2) Poly Haven 植物 GLTF 内含 5 株分散实例; 3) 手工交叉积管帧无平行传输; 4) 缺失 UV mask 的焊接均值使眼睛检测回落 fallback; 5) 夜间探针缩放过大且纱帘透光未压暗; 6) eyelid_v3.wgsl 依赖无默认层的 UV
- **为何漏审**：仅靠单帧 JSON 指标与跳过部分截图未能发现姿态穿模、散落叶、眼睑偏位及无头渲染色调偏差
- **治本修复**：1) 严格依据 Blender 右手定则与 Rest 偏移求解 grounding 参数并在每个 glTF 关键帧写 Root Z; 2) 对 BMLoop 原图 UV 采样精确识别虹膜/鼻尖/眉色并重构胡须脸部正交基; 3) 植物聚类按根部中位 XY 剔除离散株并配陶土花盆; 4) 用 Blender 原生 BEZIER round-bevel 曲线替代手工管帧; 5) 改用 28 层软 alpha 混合 3D 休止空间各向异性毛簇并配合 Cycles 探针+等距反射+AgX/Portra; 6) eyelid_v3.wgsl 对缺失 UV 做法线 fallback; 7) 强制逐张人工 high-res read_file 审查全部 17 镜后才发布
- **回归验证**：Tesla T4 Xorg :99 PRIME 原生硬件 WebGPU 17 镜 (1920x1080 + 390x844)：59.4 FPS, 0 console/page/GPU 错误, 0.0% 过曝, night mean_luma=75.15, room_v3.glb=8.86 MB
- **禁止反模式**：严禁跳过逐帧截图审查直接上线; 严禁在未核对 Rest Pose 偏移与右手定则前手猜骨骼欧拉角; 严禁对多实例扫描资产直接按总 bbox 居中; 严禁在无 UV 层网格的着色器中假设 uv.y 连续渐变; 严禁在 Blender 内置 Python 中依赖 PIL/Pillow

### LL-022 | 2026-12-29 | 四足蒙皮权重过糊、非对称扫描资产双眼掩码失效与几何塑料眼睑豆片翻车
- **影响范围**：cat-3d-webgpu v4.0 (build_cat_v4.py, cat_v3.wgsl, cat_sim_v3.js, renderer_v3.js)
- **故障现象**：v3 坐姿鸭蹼/洗脸鸡翅/趴地青蛙睡；v4 首轮几何眼睑仅盖单眼且呈浮空橘色豆片；改用 MR 通道做着色器闭眼后双眼仍全睁；r2 切换 belly 时偶发旧帧 stretch
- **根因层**：1) skin_smooth(sigma=0.042m, 18轮)将腿权重渗入胸腹，且盲猜欧拉角未做解析 2-Bone IK；2) 扫描猫头微偏右侧(+X~0.045m)，eye_detection 漏检右眼(R_verts=0)，hero_cat_mr.png 左眼区域 R=1.0 且右眼 G=0.177 被 rough<0.14 过滤；3) setAction(instant=true) 未立即 _evaluateRig 且未重置 autoIdleSec
- **为何漏审**：v3 未做 9×4 多角度 + WebGPU 近景闭眼实机验收；r2 QA 未将 action/clipName/blink 写入逐帧报告且仅依赖 MR 通道假设对称眼位
- **治本修复**：1) 收紧蒙皮(sigma=0.024m, 6轮+躯干四肢隔离)，用解析 2-Bone IK 重做 sit/groom/knead/walk/trot 并用 Ry(-84°) 做真侧卧卷睡；2) 对 hero_cat_v4.glb 做三角面 Z-buffer 采样精确测得双眼 3D rest 椭球 EYE_R(0.0708,0.3418,0.2392) 与 EYE_L(0.0965,0.3422,0.2035)，直接在 cat_v3.wgsl 中做无缝双眼毛色眼睑扫下+睫毛弧线并屏蔽闭眼高光/鼻尖高光，同时冻结闭眼/洗脸等姿态的 Look-At；3) setAction(instant=true) 同步求值骨骼矩阵并重置 autoIdleSec
- **回归验证**：Tesla T4 Xorg :99 PRIME 硬件 WebGPU 19 帧全视角验收(59.6 FPS, 0 错误, 0.0% 过曝)：02/18 开眼清澈无噪点、03/19/14/15/16 双眼对称闭合、09 翻肚皮正确、17 手机 390×844 九键零裁切
- **禁止反模式**：严禁假设扫描动物模型头颅对称居中于 X=0 或盲信自动烘焙的 MR 遮罩覆盖双眼；严禁在无 2-Bone IK 下盲调四足动物洗脸/坐姿欧拉角；严禁保留浮空单侧几何眼睑豆片

### LL-023 | 2026-12-29 | Neck 倾斜局部轴与 Head 本地 Y=鼻尖导致运行时转头歪斜、groin_ramp 引发腹股沟三角片
- **影响范围**：cat-3d-webgpu v5.0 (build_cat_v5.py, cat_sim_v3.js, cat_v3.wgsl)
- **故障现象**：v4 运行时转头僵硬且像歪头滚动；v5 首轮 groin_ramp 在 belly/sleep 产生后腿根三角片，pounce 追逐时偶发眨眼
- **根因层**：1) Neck 局部轴倾斜 50°、Head 局部 +Y 为鼻尖(+Z)而非 UP(+Y)，原 JS 局部欧拉叠加把 yaw 错转为 roll，且 Look-At 长期盯镜头并锁死非待机动作；2) groin_ramp 将内腿顶点强拉向 Hips 造成大角度屈腿三角片
- **为何漏审**：v4 仅测正面定格镜头，未输出左右转头/抬头歪头/盯毛线球专项帧；未校验骨骼局部轴朝向
- **治本修复**：1) 用父骨骼世界四元数共轭施加猫体世界轴转头(侧卧/翻肚皮共享 Head 解剖基准轴)，叠加自主好奇注视弹簧阻尼 AI 与鼠标悬停/走位先转头/T键逗转；2) 保留立竿见影的 bib_ramp 消除洗脸腋下白膜，移除引发腹股沟三角片的 groin_ramp；3) pounce 时抑制随机眨眼并升级全部 9 组烘焙关键帧转头动作
- **回归验证**：Tesla T4 Xorg :99 PRIME 22 帧 WebGPU 全视角验收(59.7 FPS, 0 错误, 0.0% 过曝)：04/05/06 左/右/抬头歪头自然、07 精准盯毛线球、14/15 洗脸零腋下白膜+停顿右瞥、13/20 零腹股沟三角片、09 追逐睁眼
- **禁止反模式**：严禁不读取 glTF 节点真实世界基准轴就对 Neck/Head 叠加局部欧拉角；严禁在强屈曲髋关节处叠加硬阈值中线排斥权重而忽略翻肚皮/侧卧实机终审

### LL-024 | 2026-12-29 | CC0 扫描体偏航累加误用、远端脚趾骨遗漏隔离破面与前臂背面粘连躯干翼片
- **影响范围**：cat-3d-webgpu v6.0（build_cat_v6.py / cat_sim_v3.js）
- **故障现象**：1) 已标定 -55° 矫正后头部仍永久左偏 +30.25°；2) 洗脸抬爪瞬间前臂扯出竖直锋利破片并伴随 13.4cm 蝙蝠翼与扁平拧麻花猫爪，伸懒腰撕开胸前，走路出现大腿内侧拉链缝
- **根因层**：1) set_world_delta_euler 设定的是相对 Rest 的绝对世界朝向而非父子累加角，Chest 0.15 / Neck 0.40 / Head 0.45 未累加导致头部实际仅转 -24.75°；2) skin_smooth 隔离腹部时遗漏 FrontToe_L/R 且未给远端骨设高度上限，致使 FrontToe_L 抢走 z=0.10-0.125m 腋下/肘侧 51%-85% 权重；3) post_ramp=leg_y+0.024 切穿独立前臂背面，且 Spine/Chest/Hips 在 z<0.118m 未隔离而抢走 82% 前臂背面权重；4) 洗脸 FrontPaw_L 使用正交 side_x_hint=hd_fwd 造成 90° 拧转
- **为何漏审**：旧版仅打印后腹顶点在 FrontUpper_L/FrontLower_L 上的泄漏计数，未纳入 FrontToe_L/FrontPaw_L、未检查独立腿柱上的躯干骨泄漏，也未在烘焙时断言 Head 世界偏航与最大边拉伸比
- **治本修复**：1) 累加世界角 Chest 0.15 / Neck 0.55 / Head 1.00，全动作第 0 帧实测 -55.0°；2) 对全部 Front*/Rear* 远端骨加严格平滑高度衰减，并在 z<0.118m 隔离 Spine/Chest/Hips，将 post_ramp 后移至 leg_y+0.056，中线硬截断改为平滑斜坡；3) 统一整条左臂 arm_x_hint 与外下肘极向；4) 将 FrontToe_L 高位泄漏与边拉伸/偏航 QA 写入 bake_all_actions 日志
- **回归验证**：Tesla T4 Xorg :99 PRIME 硬件 WebGPU 21 镜头复审（60.5 FPS，0 错误，0.0% 过曝）：04_sit_straight_0deg、05/06 左右对称、07/08/09 散步环顾、11/12/13/14 洗脸圆润无翼片与 16 伸懒腰（Δz=0.0000m）均逐帧核验通过
- **禁止反模式**：严禁对绝对世界角 setter 传分段比例并误以为会自动父子累加，严禁在肢体隔离掩码中遗漏远端脚趾骨或仅凭直觉用 leg_y+2cm 截断粗腿柱背面

### LL-025 | 2026-12-29 | 全帧审计抓获尾摆非整数谐波接缝与穿原点甩腕，及炸毛顶点哈希碎刺/假UV错位/眉骨高光越界
- **影响范围**：cat-3d-webgpu v7.0（build_cat_v7.py / cat_v3.wgsl / fur_step_v3.wgsl / renderer_v3.js / main.js）
- **故障现象**：1) idle 6s 循环尾尖跳变 33.1°；2) groom 落爪 f24 瞬间甩腕 136.4°；3) 炸毛出现三角形锡纸碎刺、28 层洋葱圈断层、-60% 脏暗斑且拖动涂歪到其它 UV 岛；4) 近景右眉骨沾染眼球镜面高光
- **根因层**：1) idle 尾巴使用 w*1.5 非整数谐波导致首尾不闭合；2) groom  paw 向量线性 lerp 穿过原点发生 180° 翻转；3) approxCatHit 使用椭球假 (u,v) 与 glTF 展开 UV 完全不匹配，顶点阶段 hash31(pos) 随机抖动三角形顶点，28 层拉长 3.15x 超出壳层密度，ruffleShadow/ruffleUnder 过度压暗；4) eyeGeoR 椭球半径略超眼眶覆盖橙色眉毛
- **为何漏审**：旧版仅抽检关键帧快照，未对 865 帧逐帧跑循环接缝与角速度突变断言，也未对炸毛/梳毛与眼眶近景做高分辨率对比图
- **治本修复**：1) 改为 w*2.0 整数谐波与前弧球面插值 _slerp_dir_fwd，全 9 动作接缝均降至 0.1°、groom pop 降至 37.7°；2) 48 层 4 阶域扭曲超细丝绒毛发 + fwidth 抗闪烁 + 移动端 32 层自适应；3) catRestCylUV 1:1 柱面坐标对齐画笔与着色器，移除顶点哈希改低频平滑蓬松与暖奶油底绒透光 + 背脊/瓶刷尾/颊毛增蓬，点击炸毛即时预览；4) 收紧 eyeGeo 半径消除眉骨反光
- **回归验证**：865 帧全量几何体检 + Tesla T4 60.6 FPS @ 1080p 复审（10 张毛发/炸毛/梳毛特写 + 9 张 8 帧动作循环与过渡图集，0 错误，0.0% 过曝）
- **禁止反模式**：严禁仅靠抽检少量关键帧就宣称动作全帧正常，严禁在毛发顶点着色器里加高频 per-vertex hash 抖动，严禁用假椭球 UV 去画依赖模型展开 UV 的内存贴图

### LL-026 | 2026-12-29 | 二维 targetPos[2] 越界产生 NaN 永久切除上半身，与地面毛球空置/扑球无限弹跳
- **影响范围**：cat-3d-webgpu v7.1（src/sim/cat_sim_v3.js）
- **故障现象**：1) 用户点击散步或点地毯走动时，猫前半身（Spine/Chest/Head/前腿）与前半部阴影瞬间完全消失，仅剩臀部后腿尾巴；2) 毛线球静止时也持续微跳发声，低帧率蹦高 20mm，抛球后无限拍跳不停
- **根因层**：1) walk 转向逻辑把 2D [x,z] 数组 targetPos 误读为 targetPos[2]（undefined），算出 headYaw=NaN 并永久污染 Chest 及其全部子骨骼矩阵；2) 地面静止状态仍每帧先减重力 9.8*dt，第 2 帧速度超过 0.25 即触发弹跳与音效，且 pounce 扑球无冷却与次数上限
- **为何漏审**：旧版 WebGPU QA 全部调用 setHeadAngles(0,0,0) 锁定并 clearTarget()，绕开了真实用户点击走动时的 autonomous targetPos 分支；也没有运行多帧率 Node 物理压测
- **治本修复**：1) 改为 targetPos[1] 并在春弹簧前加 Number.isFinite 防护；2) 仅在离地时积分重力、静止锁定 vel[1]=0、提高真实撞击弹跳阈值至 -0.55；3) 为 pounce 拍球增加 0.95s 冷却与 2 次上限，停稳自动坐下；4) 新增 20,000 步 Node fuzz + 真实按钮/点地毯/抛球 Playwright 端到端测试
- **回归验证**：Node fuzz 20,000 步 nanHits 20000->0、空置弹跳 60/30/20fps 200/100/67->0 (0.00mm)、抛球 539->3 次停稳坐下；cat3d-v7 真实点击散步/地毯/毛球 4 张 WebGPU 实机图全部完整无误
- **禁止反模式**：严禁在 QA 里全部锁定 manual angles / clearTarget 而从不测真实 UI 点击分支，严禁对地面静置刚体先累加重力再做小阈值弹跳判定

### LL-027 | 2026-12-29 | 静态房间 GLB 共面窗框 Z-fighting、家具双向穿模、1280px/横屏底栏重叠与跨平台 Emoji 豆腐块
- **影响范围**：huoliren2010/cat-3d-webgpu v7.2 (assets/room_v3.glb, src/sim/cat_sim_v3.js, src/main.js, src/gpu/renderer_v3.js, src/shaders/cat_v3.wgsl, src/shaders/room_v3.wgsl, index.html)
- **故障现象**：全场景深度自测检出：(1) 左窗框 Win_Jamb_B/F 与墙体在 z=-1.38/0.68 完全共面导致斜向黑白斑马纹 Z-fighting；(2) 猫与毛线球走/滚穿茶几及猫窝护边；(3) 1280×720 与 844×390 下左下提示条 .hint-bl 与底中动作栏 .hud-bc 重叠；(4) 无彩色 Emoji 字体的 Linux Chrome 上 btnAudio/btnMood 显示 ☒ 豆腐块；(5) 激光模式单击误触发 walkTo/meow，悬停未按下误触发凹陷与揉毛音，缺 pointercancel，resize() 泄漏 hdrTex/depthTex，tFurMem 误绑 U=repeat/V=clamp 采样器。
- **根因层**：几何层：Blender 导出的窗框/踢脚线与墙体开洞面共享同一精确坐标平面且 opaque 渲染启用 cullMode=none，导致双面深度竞争。物理层：角色与毛球仅做房间矩形钳制未引入 room_probes.json 的 coffeeTableBounds 与 catBedOuterRadius 障碍体推离。UI/交互层：依赖 1920×1080 验收隐藏了 1280px 提示条碰撞，且工具栏混用 Emoji 与 SVG；pointerup 漏判 laser，hover 复用 touch.strength，圆柱毛流纹理共用平铺采样器。
- **为何漏审**：先前 QA 仅在 1920×1080 桌面和 390×844 竖屏校验默认居中机位，未跑 1280×720 笔记本视口、844×390 横屏、家具碰撞点击与窗框斜向极限视角，也未对 btnAudio/btnMood 切换态和 hover 态做断言。
- **治本修复**：在 room_v3.glb 中无损平移 13 个共面木饰节点（4–10mm 避开墙面/玻璃共面）；cat_sim_v3.js 引入数据驱动 _pushOutTable/_clampCatWalk 与猫窝外圈反弹，并把熟睡自主保持时长延长至 36s；index.html 用内联 SVG 替换全部 Emoji、@media(max-width:1640px) 上移提示条并在 <=900px 或 <=520px 高时隐藏；main.js 修复 laser 单击、hover 零凹陷零揉毛音、pointercancel 与姿态自适应 approxCatHit；renderer_v3.js 补 resize() .destroy() 并在 @binding(10) 绑定 sampFur（U=clamp/V=repeat）。
- **回归验证**：25,000 步 Node 碰撞/NaN 压力测试（nans=0, catTableHits=0, yarnTableHits=0, yarnBedHits=0, idleBounces=0, sleepHeld30s=true）+ cat3d-v7 硬件 WebGPU 全 24 场景首测与 9 张定点复审截图（0 console/page/gpu 错误、hover_touch_strength=0、laser_click_immediate_action='pounce'）。
- **禁止反模式**：严禁让木框/踢脚线等装饰节点与开洞墙面共用精确坐标平面；严禁仅用 1920×1080 单分辨率验收就跳过 1280×720 与手机横屏；严禁在跨平台交互按钮上裸用 Emoji 代替内联 SVG；严禁把悬停视线追踪和按压抚摸受力/音效混写进同一强度字段。

### LL-028 | 2026-12-29 | WGSL 反向 smoothstep UB 暖炉横带、食盆/猫窝直线寻路死锁与激光工具抢占护理指令
- **影响范围**：cat-3d-webgpu v8.2（room_v3.wgsl / cat_v3.wgsl / post_v3.wgsl / renderer_v3.js / cat_sim_v3.js / cloud_state.js / main.js / index.html）
- **故障现象**：1) 电视暖炉频道出现刺眼水平亮带且夜间水碗呈灰白自发光假水；2) 猫从猫窝点击喂食会沿直线撞死在 bowlMatBox 北侧无法到达食盆，且右墙 X=1.02 挤压把猫/毛球顶回抓板盒内；3) 激光模式下点击喂食/睡觉后移回鼠标会立刻重启红点把猫拉走；4) 50vw 收缩挤压导致移动端抽屉与提示条重叠，且输入框打字误触快捷键。
- **根因层**：1) room_v3.wgsl/cat_v3.wgsl 存在 25 处 smoothstep(edge0>edge1) 未定义行为及 pow(neg, 2.0)；2) walkTo 仅做终点 clamp 无障碍航点绕行，且 _clampCatWalk/毛球未对 scratcherBox 做右墙可达面回退；3) exitLaser 仅置 laser.active=false 未退出 sim.tool='laser'；4) 道具点击统一投到地面 rugTopY 引发视差错位且食盆/水碗半径重叠（0.14m vs 间距 0.164m）；5) Pomodoro 依赖累加 dt 在后台标签页暂停。
- **为何漏审**：旧版 QA 仅抽查静态单镜与单一初始位置（未测猫窝→喂食跨障碍、激光→喂食鼠标回移、死心水碗点击及 390×844/844×390 抽屉+提示条共存边界），也未做 WGSL smoothstep/pow 静态审计。
- **治本修复**：清零全部 25 处反向 smoothstep 与 pow/atan2/NaN UB，重做物理光照半透明水碗与径向 cos 波纹导数；在 cat_sim_v3.js 实现四障碍盒多航点绕障路由、卡滞重算、右墙可达面回退及到达动态朝向碗心；在 main.js 新增 exitLaserMode()、按道具自身高度射线求交取最近命中、输入框/修饰键隔离及最短弧 cam.yaw；cloud_state.js 升级墙钟 endAt 与严格类型清洗；index.html 修复 50vw 收缩并错开双端抽屉/提示条/电视栏。
- **回归验证**：Node 25,000 步 fuzz（0 NaN、0 桌/抓板/猫窝碰撞）+ 跨障碍/污损存储/番茄钟单测全过；Tesla T4 Xorg :99 PRIME 9 镜实机 QA 达 59.7 FPS@1280×720、0 控制台/页面/GPU 错误、0.0% 过曝，全部 10 项交互/布局断言均为 true。
- **禁止反模式**：严禁在 WGSL 中写 edge0 > edge1 的 smoothstep 或对可能为负值调用 pow；严禁在无航点绕障的情况下仅靠边界 clamp 驱动室内点到点寻路；严禁仅置 active=false 而不退出持续监听 pointermove 的工具模式。

### LL-029 | 2026-12-29 | LBS 关节塌陷、12 组程序动作未逐帧全量审核及翻滚/俯身坐标陷阱
- **影响范围**：cat-3d-webgpu v9.2（build_cat_v9.py / cat_sim_v3.js / renderer_v3.js / cat_v3/shadow_v3/whisker_v3/eyelid_v3.wgsl）
- **故障现象**：v8.2 上线前仅抽检 9 张 UI 道具图漏审 12 组动作：scratch 前爪悬空 8.6cm 折成短翅，belly 侧滚 -144° 成悬空圆木，sleep 悬空撑肘做俯卧撑且下眼缘漏绿，eat 头高 26.9cm 高于胯部够不到碗，knead 抬爪 8.7cm 像踏步，sit_hips 死卡 -24° 搜索上限变成半蹲，且 LBS 蒙皮导致大角度屈伸塌陷。
- **根因层**：1) WebGPU 全管线使用 LBS 而非 DQS，且 build_rig 后髋臼过高达 zs*0.98；2) 翻滚 Pose 用 Euler qz@qy@qx 先设负 rx 再滚 -166° 将头戳入地下 10cm 顶起脊背；3) scratch 前伸距离误用休止 fl_y 而非俯身后实时 sh.y 造成腕部反折；4) eat 未弯曲前肘下降肩部，sleep 肘极向 -Z 顶到腕下方导致抬起前臂；5) QA 未将 12 组动作 × 多视角密集帧设成上线硬门禁。
- **为何漏审**：v8.2 发布流水线跳过了 build_cat_v8.py 的 Cycles 核验且 WebGPU 验收仅截 9 张功能/UI 静态图，未核查全部 12 组动作侧/正/3-4 密集关键帧与骨骼指标。
- **治本修复**：全管线 4 个蒙皮着色器统一升级为 DQS（skinDQ 32B/骨，精度 1.65e-8，主导骨符号对齐）；重做后髋枢轴与肩肘权重截止；重写 sit/watch_tv（解锁 -56°~-36°）、eat（headZ 0.269->0.132m）、knead（liftΔ 2.4cm）、sleep（平铺前臂白爪+扩盖闭眼下缘）、belly（翻滚后用显式 world_rot((1,0,0),NEG) 抬头抬胸贴背）、scratch（相对 sh.y 贴板抓挠）与 groom（前上方肘极向）；新增 qa_v9_all12_frames.py 强制生成 12×12 多视角图集+肘部微距+过渡+道具贴合图并逐张目视终审。
- **回归验证**：Tesla T4 Xorg :99 PRIME 实机 60.5 FPS@1280×720、0 控制台/页面/GPU 错误、144 帧多视角+微距+道具图逐张核验完成，Node 25,000 步含 skinDQ 有限性检查 0 NaN / 0 碰撞。
- **禁止反模式**：严禁仅靠 UI/道具抽检图发布含骨骼动画的 3D 角色；严禁在 160°+ 翻滚姿态中依赖局部/复合欧拉角顺序猜抬头方向；严禁在俯身动作里用休止坐标 fl_y 计算前爪 IK 目标。

### LL-030 | 2026-12-29 | 单壳扫描模型前胸腋下权重泄漏与 UV 拆分 3D 毛卡焊接减面 + 55 骨原生绑定迁移
- **影响范围**：cat-3d-webgpu v10.0（build_cat_v10.py / hero_cat_v10.glb / src/sim/cat_sim_v3.js / src/shaders/cat_v3.wgsl）
- **故障现象**：1) 旧版 shorthair_tabby.glb 抬起前爪洗脸/踩奶时腋下与白胸毛被拉出横跨手臂的翼膜与鼓包前臂，且翻肚皮胸腹出现手风琴折痕；2) 原厂 300k 面 rigged Maine Coon 直接 DECIMATE 出现撕裂裂缝（243k non-manifold），在 Blender 批量写骨骼世界矩阵未按拓扑父先子顺序刷新导致 5 个原厂动作倒置乱飞；3) 入口 JS/WGSL 缺少 ?v= 防缓存参数导致旧版 v7.0 targetPos[2] NaN 切身问题可能残留于用户缓存
- **根因层**：静态融合雕塑网（shorthair_tabby）前腿直到 y=0.135m 才与胸腔分离，欧氏距离蒙皮+14轮平滑把 z=0.071..0.201（11.9cm）的胸底白毛与肋骨全绑进 FrontUpper；Maine Coon 原始 glTF 因 UV 接缝拆分呈现假非流形；Blender pb.matrix 写入依赖父骨当前 evaluated 世界矩阵
- **为何漏审**：v9.2 虽换上 DQS，但未针对前腿/胸底交界做截面权重审计与腋下同机位红框特写，也过度放宽了对 groom/belly 轮廓的评分标准；index.html 未给 ES module / WGSL 加版本查询串
- **治本修复**：1) 切换为 CC0 55 骨专业绑定 maine-coon-cat-rigged.glb（含 clavicle.L/R + 4 段脊柱 + 胸腹锚骨 spine_08 + 原生眼睑/下颌骨 + 2.5° 正向头型），先执行 remove_doubles(0.25mm) 焊接使非流形边 243k->140 再安全减面至 47,999 面/23,313 顶点，并烘焙全骨骼 unit-scale=[1,1,1] 保真 DQS；2) 按父先于子递归+逐骨 view_layer.update() 完整保留原厂 idle/walk/trot/cute，并用 2-Bone IK 与水平背脊修正重烤 sit/watch_tv/stretch/knead/belly/groom/eat/scratch/sleep（共 13 动作）；3) 在 CatSimV3._evaluateRig() 增加全骨骼与 skinDQ finite NaN 防火墙及 restWorldQInv 通用头转轴，在 index.html/main.js 为全部模块与着色器加上 ?v=10 防缓存
- **回归验证**：Tesla T4 Xorg :99 PRIME 原生 WebGPU 59.3 FPS @ 1280x720，全 13 动作 x 12 帧（156 帧）+ 8 张红框同机位腋下特写 + 眨眼/炸毛/梳毛/2700K 暖夜 + 6 项真实 UI 点击 + 390x844 竖屏全部目视核验，0 console/page/GPU 错误
- **禁止反模式**：严禁在未焊接 UV 接缝时对毛卡模型直接执行 DECIMATE，严禁在 Blender 循环里不按拓扑顺序且不刷新 view_layer 就批量赋 pb.matrix，严禁仅靠提高软体/DQS 算法去硬扛拓扑融合与权重泄漏的静态雕塑模型，也严禁 ES 模块与 WGSL 生产部署时不带版本防缓存参数

### LL-031 | 2026-12-30 | 扫描四足生物减面前稀疏调和颈部回正、独立肢体管隔离测地缓冲蒙皮与锁定 144 帧逐帧审片门禁
- **影响范围**：cat-3d-webgpu v11.0 (build_cat_v11.py / cat_v3.wgsl / cat_sim_v3.js / qa_v11_locked_suite.py)
- **故障现象**：1) 为规避原始橘猫扫描模型 +58.1° 左拧头导致的下巴台阶与腋下翼片，v10 误换缅因猫模型，不仅品种偏离中华田园胖橘，且未锁 autoMode 的截图漏检了部分动作帧扭曲；2) 在 18.6 万顶点流形上用局部迭代平滑无法扩散颈部旋转场，且躯干中线零值护盾若未排除独立前肢圆柱管 (~tube_FL_full)，会把左前臂内侧 x<0.020m 顶点钉死在胸骨上；3) 前肢 IK 若硬编码 sh_z - const 而不以实测后足底面 rear_min_z 或侧卧肋底 flank_floor 为基准，会在俯身/蜷睡时出现前肘锐角折叠或悬空撑地
- **根因层**：1) 亚毫米网格（边长 ~0.9mm）上 Jacobi 迭代数十轮仅扩散 ~1cm，必须先缩放至真实尺度（0.48m）焊接流形（remove_doubles 0.25mm），在 DECIMATE 减面之前直接求解全局稀疏 Laplace-Beltrami 调和方程（scipy.sparse.linalg.spsolve）做测地线 DQS 颈部回正；2) 四肢与躯干调和权重求解中，1.0 种子与 0.0 躯干护盾既要保留 >=5.0cm 测地缓冲领口防锯齿断崖，又必须用 (~tube_full) 把独立肢体圆柱体从躯干中线平面裁切中豁免；3) QA 采样时若未强制 setAutoMode(false) 与 yaw=0 锁定，自主 AI 切状态会导致帧表漂移失真
- **为何漏审**：旧版验收脚本未关闭自主状态机（autoMode=true）且仅抽检单角度稀疏帧，未能锁定 12 动作 x 12 帧（Side/Front/Hero3/4）与腋下/下巴正反 ±30° 微距帧进行 100% 高清目视终审
- **治本修复**：1) 坚持正统中华田园胖橘扫描网格，按 Scale(0.48m) -> Weld(186k 点单流形) -> spsolve 稀疏调和 DQS 回正至 0.0° -> Decimate(35k 面) 顺序重建对称休止态（零下巴台阶）；2) 构建 35 骨骨架，以下肢管为 1.0 种子、(~tube_full) 躯干胸腹护盾为 0.0 种子并留 >=5.0cm 测地自由调和领口（零腋下翼片、零内臂残留）；3) 干饭/磨爪/踩奶/侧卧新月蜷睡全部以 evaluate_mesh_world_pts 实测 rear_min_z / flank_floor 对齐四爪，并建立 setAutoMode(false) 144 帧锁定门禁 + 40,000 步 NaN/绕障/毛球休眠模糊测试
- **回归验证**：云端 Tesla T4 硬件 WebGPU 实测 60 FPS @ 1280x720，WGSL_STATIC_AUDIT_ALL_OK、FUZZ_V11_40K_ALL_OK、QA_V11_ALL_PASSED（15 张高清帧表 164 画面逐一目视通过，2700K 暖夜过曝率 0.000%）
- **禁止反模式**：严禁为规避绑定难点擅自更换用户指定的角色品种，严禁在未锁死 autoMode 与机位的情况下跑动作抽检，严禁在减面后或局部迭代下硬掰雕塑拧头模型，也严禁让躯干坐标平面护盾侵入已拓扑分离的四肢圆柱管

### LL-032 | 2026-12-30 | 四足角色世界空间足底锚定四拍步态、停步收步落足与骨盆后下沉前爪承托坐立 IK
- **影响范围**：cat-3d-webgpu v11.1 (src/sim/quadruped_gait_ik.js / cat_sim_v3.js / main.js)
- **故障现象**：1) 纯烘焙 walk 关键帧以固定局部步幅配合变化的根位移速度播放时，支撑脚在世界空间产生最高 ~210 mm/步的滑步，且 59.4 mm 抬爪高度对普通慢走过高；2) walk 直接切 idle/sit 做局部四元数线性混合会导致悬空爪横向擦地；3) 烘焙 idle<->sit 直接插值时骨盆仅垂直升降（dZ=0）而把胸腔与前爪向后拖拽并悬空抬起 16.6 mm；4) 固定侧视相机若只取固定 +90° 右侧，在默认出生位会被茶几遮挡；尾巴从站立 -Z 到盘尾 +Z 若做笛卡尔向量线性混合会在半坐 s=0.5 时横向透视缩成短球
- **根因层**：1) 变速度与加减速行走下，局部空间步态无法同时满足前后肢不同骨骼链长与零世界滑步，必须在支撑相将四足锚点锁死在世界坐标并按实际位移推进四拍相位；2) 坐立切换需以世界空间锁死的前爪为承托支点，结合猫科柔性 S 形胸腰椎曲率让骨盆沿 -Z/-Y 后下沉、后踝绕接地后爪向后下方铰链折落；3) 相反方向单位向量的笛卡尔插值弦穿球心偏转至侧向 +X，须改用球面方位角/仰角分段插值
- **为何漏审**：跟随角色平移的环绕相机（地面反向滚动）会掩盖厘米级支撑脚滑步，必须在世界坐标完全静止的固定侧视相机下连续采样，并对实际骨骼世界坐标与 17,548 顶点 DQS 变形网格做毫米级断言
- **治本修复**：新增 QuadrupedGaitIK 模块：1) 四拍侧序慢走（RL->FL->RR->FR，68% 支撑占比）抬爪降至 20.0/18.0 mm，支撑相世界滑步降至 0.28 mm；2) 新增 stopping 停步收步落足态；3) 坐下时骨盆后下沉（dZ=-22.0 mm, dY=-105.8 mm）且双前爪世界漂移 0.000 mm，支持任意中途打断往复切换；4) 尾巴改用球面角延迟盘绕，固定侧视相机增加视线家具遮挡评分自动选无遮挡侧
- **回归验证**：node tests/verify_v11_stand_walk_stop_sit.mjs（LOCO_IK_ALL_VERIFIED_OK）、40,000 步 fuzz_v11_sim.mjs（FUZZ_V11_40K_ALL_OK）、audit_wgsl_v11.py（WGSL_STATIC_AUDIT_ALL_OK）及本机 Metal-3 无头 WebGPU 16 帧固定侧视 + 6 帧默认镜头目视核验通过
- **禁止反模式**：严禁仅用跟随相机评估步行滑步，严禁在足底世界锚定生效后仍对父级 Chest 叠加未补偿的注视旋转，严禁对近 180° 反向的尾巴方向做笛卡尔线性插值，也严禁抢占或干扰处于 BUSY 状态的共享 Colab 会话

### LL-033 | 2026-12-30 | 四足坐姿后腿 IK 极向量反向抵消外翻折团、膝低于飞节反折与后侧 45 度视觉盲区
- **影响范围**：cat-3d-webgpu v11.1 (QuadrupedGaitIK.applyToRig 后肢坐姿与过渡解算及 verify_v11_stand_walk_stop_sit.mjs)
- **故障现象**：后右侧约 45 度观察坐姿时，后腿向外侧鼓出折成一团，飞节向臀后突出露出踝内侧白毛，且白色后爪与小腿轮廓相互挤压
- **根因层**：坐姿将后爪 Z 轴锁死在站立位 (-0.118m) 而骨盆下沉至 (-0.132m)，把 7.53cm 跖骨后端飞节推至臀后 (-0.1885m)，导致 Hip->Hock 向量与前上方膝极向量夹角达 148 度近反向抵消，横向分量占 73% 使膝盖外翻至 |X|=11.72cm (46 度偏离矢状面)；同时膝高 (2.53cm) 低于飞节 (4.13cm) 使小腿反向朝上折叠，飞节 -20 度下扎挤压白爪
- **为何漏审**：触地滑移遥测与正 90 度侧视/正面 3/4 镜头遮蔽了后腿横向外翻与臀后踝部白毛外露，旧单测未校验膝横向宽度、矢状面 |boneX.x| 及膝高于飞节约束
- **治本修复**：坐姿让飞节随沉臀垂直收入骨盆正下方 (z=-0.122m, y=0.0395m 匹配跟骨网格半径)，使 Hip->Hock 近似垂直并与纯前向矢状极向量正交 (|X_knee|=6.09cm, |boneX.x|>=0.9896, y_knee>y_hock+9.5mm)，跖骨平缓前伸至膝下且后趾保持扫描静息倾角，过渡期叠加 7.5mm 步进弧；尾根从 Hips 局部静息姿态平滑起弯消除盆尾蒙皮扭折
- **回归验证**：tests/verify_v11_stand_walk_stop_sit.mjs 新增 maxKneeLateralMm<76mm、minRearSagittalBoneX>=0.96、seatedKneeAboveHockMinMm>=7.5mm 等硬断言；tests/capture_v11_loco_headless.mjs 新增后侧左右 45 度、正后 180 度与坐下/起身过渡序列截图验收
- **禁止反模式**：严禁仅凭足端触地/滑移数值或单一正侧面视角放行四足坐卧 IK，也严禁在骨盆大幅下沉时把后爪强行钉死在站立后方导致 Hip->Hock 与膝极向量反向共线退化

### LL-034 | 2026-12-30 | 无锁骨猫科肩胛滑移解锁慢走大步幅、转向角速度步频爆炸与全底栏 14 动作家具接触矩阵审计
- **影响范围**：cat-3d-webgpu v11.1 (QuadrupedGaitIK._stepFourBeatWalk / applyToRig, CatSimV3 道具停靠与毛窝爬坡, main.js 导航高亮)
- **故障现象**：散步呈 8.0 步/秒、单爪步进仅 10.0 cm 的小碎步，转弯 0.8s 内暴冲至 18 步；洗脸/踩奶/看电视沿用旧坐姿后腿存在踝折痕；喂食/喝水停在 5cm 侧偏处隔空舔碗沿；磨爪未贴上瓦楞纸斜面；去猫窝进出穿坐垫围边且蜷睡刺穿外圈
- **根因层**：肩胛骨固定且直腿高站使前肢水平无夹紧行程仅 3.5cm (全周期仅 10.3cm)，叠加 0.13*dyaw 除以小步幅与 4.2rad/s 原地急转导致碎步；walkTo 5.2cm 提前停步与固定碰撞盒外推造成食盆/抓板接触偏移；猫窝高度为二值阶跃且睡姿半径 0.35m 大于内垫 0.195m
- **为何漏审**：单帧侧视抽帧看不出实时播放下的 2.0Hz 过快步频与转弯踏步密度，且此前仅针对站走停坐 4 项测了侧视，未对全部 14 项底栏 UI 做六方向进出与道具接触面矩阵核验
- **治本修复**：引入猫科无锁骨肩胛沿胸廓前后滑移 (+/-2.1cm 经 qConj(Chest) 转局部) + 摆动旋转 + 低伏 1.7cm 柔韧步姿，将单爪步进翻倍至 ~19.5-24cm、步频降至 ~4.5 步/秒 (1.13Hz)，转向改为 2.35rad/s 弧线慢转并限频 <=1.28Hz (0.8s 转弯降至 4 步)，停步仅在 >5.6cm 大跨距时补 1 步；洗脸/踩奶/看电视共享矢状面坐姿后腿；食盆低头入碗、抓板沿 -22 度斜面仰身搭爪、猫窝连续围边高度剖面与蜷睡收团 (<0.205m) 及散步轻推毛线球防穿腿全部校准
- **回归验证**：实时 1.0x 速度 30FPS 修前修后与同屏对比 MP4 (散步/起停/125度转弯) + 14 项底栏真实 UI 点击 x 8 视角/进出矩阵图集 + verify_v11_stand_walk_stop_sit.mjs 步数上限 [10..21] 与全坐姿片段矢状后腿断言
- **禁止反模式**：严禁不看 1.0x 实时速度连续视频就交付步态手感，严禁在父骨骼非世界轴对齐时直接往局部 Z 分量写前后位移，也严禁用大 stopDist 粗放停靠精细交互家具

### LL-035 | 2026-12-30 | 站姿扫描模型侧卧蜷睡天鹅颈悬空、四爪胸前相撞、尾根轴向扭转与凹陷猫窝围边架空
- **影响范围**：3D 四足角色侧卧蜷睡姿态解算、凹陷家具（猫窝内垫+针织围边）进出地形与低视角接触验收
- **故障现象**：1. 呼噜睡与去猫窝低侧视下头颈高抬悬空约 14 cm；2. 前后四只白爪同时向腹中线收拢挤在胸腹前悬空打结；3. 去猫窝时约 52 cm 身长超出 36 cm 内垫凹碗而横架在 15.6 cm 针织围边顶上，且直接用 shortestArcQuat 大角度折弯嵌入臀部的 Tail_1/2/3 会诱发臀部三角面扇形拉伸与 140 度轴向扭转外翻。
- **根因层**：动作与几何接触层：站姿摄影测量骨骼中 Neck1/Neck2 呈 +69 度背向昂首（天鹅颈），仅做侧翻（Rz）而不先释放颈椎矢状屈曲（+41..+51 度）会把 44% 颈长留在竖直方向；前后肢 IK 目标同时指向腹部（FrontPaw 向 -Z、RearHock 向 +Z）导致四爪相撞；猫窝内垫实测半径仅 18..19 cm（顶高 6.1..6.4 cm、正门缺口 9.3 cm、围边冠高 15.6 cm @ r=25 cm），且链式 shortestArcQuat 在侧翻骨盆后产生全纯轴向扭转把大腿内侧顶点甩向外侧。
- **为何漏审**：早期 14 动作巡检仅用较高俯仰角（pitch=0.24..0.28）看俯视轮廓，未用贴地低侧视/低后斜（pitch=0.11..0.13）检验颊部离地间隙与猫窝围边横架，也未校验全部 17548 个 DQS 变形顶点相对猫窝中心的水平包络半径。
- **治本修复**：在 QuadrupedGaitIK 新增二阶段下蹲转侧蜷解算器 _applySleepPosture（先四爪下蹲进内垫再 88 度侧翻、颈椎 +41..+51 度矢状释放使右颊贴垫 3.6 mm、前爪自然置于下巴前侧与后半身收拢后爪保持 11.8 cm 分离、尾部用限角无扭转 _aimBoneSagittal 包裹使全网格包络半径 <= 23.3 cm），并在 CatSimV3.getFloorY 建模猫窝凹碗与 +45 度正门低缺口（9.3 cm）及取消入睡后 166 度人工旋转。
- **回归验证**：tests/verify_v11_stand_walk_stop_sit.mjs 第 6 节正常速度 napInBed() 全程仿真 + 17548 顶点 DQS 断言（sleepMinY=-1.26mm、headCheekMinY=3.56mm<=6.5mm、maxWorldBedR=23.33cm<=23.5cm、frontToRearSep=11.78cm>=10.5cm）及 30FPS 1.0x 低侧视/低后斜全程进窝至静止录像。
- **禁止反模式**：严禁对昂首站姿扫描骨骼直接纯侧翻充当睡姿而不释放颈椎屈曲；严禁在侧翻骨盆下对尾链用无约束 shortestArcQuat 跨越 >90 度弯折；严禁仅凭中高机位俯视截图放行凹陷家具接触而不核查贴地低侧视/低后斜与网格级水平包络半径。

### LL-036 | 2026-12-30 | 后台非活跃浏览器窗格 rAF 1Hz 限流叠加 dt 单步截断导致 20 倍慢放超时与 autoMode 导航途中防打断
- **影响范围**：WebGPU 实时交互循环墙钟时间同步、Orca 内置浏览器后台真实输入自动化验收、普通 UI autoMode 导航保护
- **故障现象**：在 Orca 内置后台浏览器中用真实按钮依次点击去猫窝/喂食/喝水/磨爪/看电视时，固定墙钟等待后猫咪仍在半路行走（5 秒仅前进 1.7 cm），持续等待到位触发 Orca runtime 超时。
- **根因层**：1. 主根因（后台合成限流）：Orca 后台浏览器窗格虽 visibilityState='visible'，但未处于前台屏幕合成时 Chromium 将 requestAnimationFrame 限流至 1.0 Hz（3.1s 仅触发 3 帧），而 main.js 原循环仅靠 rAF 驱动且将单帧 dt 截断为 Math.min(0.05, rawDt) 未做子步追赶，导致 1 秒墙钟仅推进 0.05 秒物理时间（20 倍慢放，6 秒路程需 120 秒墙钟）；2. 次要导航隐患（普通 UI autoMode=true）：连续点击导航按钮时已在 walk 状态未重置 autoIdleSec，且行走途中 autoIdleSec 仍在累加，跨 12 秒阈值可能被自治随机动作中途打断。
- **为何漏审**：此前无头 QA 脚本主要通过 stepSim(dt) 手动步进物理时钟，未在后台非前台合成的 Orca 嵌入式浏览器中测真实墙钟 rAF 帧率。
- **治本修复**：1. 在 main.js 采用 VSync rAF 为主 + 33ms 后台看门狗（仅当帧间隔 >=46ms 即 rAF 被限流时介入）+ <=1/60s 墙钟子步累加器（上限 0.50s），严格保持 1.000x 真实模拟速度不加速不慢放，并在状态变更帧即时刷新 DOM 与 body[data-sim-action][data-nav-arrived]；2. 在 renderer_v3.js 支持 ?res=0.5 与 ?low=1 硬件 WebGPU 低分辨率降载模式（像素填充降 75%，CSS 布局与真实点击命中不变）；3. 在 cat_sim_v3.js 的 walkTo 与导航在途期间锁定 autoIdleSec=0 并延长用户触发道具驻留期至 20s。
- **回归验证**：在 Orca 内置浏览器打开 ?res=0.5（autoMode=true, Apple Metal-3 硬件 WebGPU）用真实 browser click + browser wait --selector 连续点完呼噜睡->去猫窝(7.40s)->喂食(7.54s)->喝水(1.81s)->磨爪(6.28s)->看电视(4.47s) 全部一次到位且 0 GPU 报错。
- **禁止反模式**：严禁在 Web 3D 主循环中仅靠 requestAnimationFrame + Math.min(0.05, rawDt) 丢弃墙钟差值而不设子步追赶与非前台合成看门狗；严禁在用户显式导航行走尚未到达目标前允许自治 idle 计时器触发随机打断。
