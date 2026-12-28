# 橘猫 3D — 午后暖光里的陪伴 (`cat-3d-webgpu` v4.0)

零引擎、纯原生 **WebGPU + WGSL** 打造的真 3D 自由动作橘猫互动网页体验。在云端 Tesla T4 上使用 **Blender 4.2.4 LTS + Cycles CUDA** 完成紧致拉普拉斯蒙皮、解析 2-Bone IK 动作重构、9 组真实动作导出、毛长/AO 贴图烘焙、真实扫描家具组装与昼夜环境反射探针烘焙，并在浏览器端实现 **59.6 FPS @ 1080p** 的柔和蓬松体积毛发、无缝双眼闭眼与温馨午后客厅光照。

- **在线体验**：https://huoliren2010.github.io/cat-3d-webgpu/
- **仓库**：https://github.com/huoliren2010/cat-3d-webgpu

## 核心升级（v4.0）
- **解析 2-Bone IK + 紧致拉普拉斯蒙皮（`hero_cat_v4.glb`）**：收敛 `skin_smooth()` 扩散半径（`sigma=0.024m`，`6` 轮）并强化躯干/四肢隔离，消除坐姿鸭蹼、腹褶楔形拉丝与洗脸鸡翅；重做坐姿（前爪平行、后掌笔直向前）、洗脸（左爪精确贴近脸颊 `2.1 cm`）、伸懒腰、翻肚皮、低伏踩奶与侧卧卷曲呼噜睡（`Ry(-84°)` 紧贴地毯）。
- **着色器无缝双眼闭眼与瞳孔净化（`cat_v3.wgsl`）**：淘汰易错位浮空的几何塑料眼睑豆片，改为按网格 Z-buffer 实测双眼 3D 椭球（`EYE_R`/`EYE_L`）在片元着色器中对称扫下虎斑毛色眼睑与弯曲睫毛弧线，并屏蔽闭眼高光与日间瞳孔阈值噪点；闭眼/慢眨眼期间同步冻结非交互态 Look-At 防止镜头抢头。
- **动作切换即时求值与移动端适配（`cat_sim_v3.js` / `index.html`）**：`instant` 动作切换立即重置 `autoIdleSec`、目标眨眼度并求值骨骼矩阵避免旧帧残留；收紧 `<=760px` 竖屏底部栏间距，确保 9 个动作按钮在 `390×844` 手机上完整呈现零裁切。

## 基础特性（v3.0 延续）
- **28 层柔和 Alpha 混合体积毛发（`cat_v3.wgsl`）**：彻底淘汰硬 `discard` 砂纸噪点，改用各向异性 3D 休止空间毛簇 + 高斯羽化软边缘 + Marschner 双高光 + `LL-016` 逆光耳廓与尾巴金色次表面透射；白胸围与白手套保持自然洁白不泛黄。
- **512² GPU Ping-Pong 持久毛流记忆（`fur_step_v3.wgsl`）**：支持「抚摸 / 炸毛 / 梳毛 / 抚平」，逆毛揉压留下立体蓬松分缝，顺毛梳理抚平泛出丝光，使用亚 LSB 死区衰减保证静置零 8-bit 残影。
- **32 根骨骼 + 9 组 Blender 验证真实 glTF AnimationClips**：`idle`、`walk`、`trot`、`sit`、`stretch`、`belly`、`groom`、`knead`（踩奶）、`sleep`（含平滑闭眼与呼吸），全动作逐帧顶点接地校准（无悬空）。
- **12 根纤细弯曲 3D 胡须 + 动态瞳孔**：结合 Cycles 实景客厅等距柱状反射（`room_env_day.png` / `room_env_night.png`）与窗棂高光点；昼夜/逗猫时瞳孔自动缩放，抚摸时触发温柔慢眨眼。
- **真实 CC0 北欧暖光客厅（Poly Haven）**：`Sofa_01`、针织毛毯与抱枕、流苏羊毛编织地毯、柔软焦糖摇粒绒猫窝、百褶古铜落地灯、透光白纱帘、双格窗棂投影、陶土盆栽、茶几书本茶杯花瓶、三色平滑缠绕毛线球与无状态阳光微尘/暖心微光粒子。
- **3 种光线氛围 + 空间 WebAudio 拟音**：午后阳光 / 黄昏金光 / 静谧暖夜台灯切换（按键 `N`），搭配呼噜震动、抚摸刷毛、问候咕噜声、肉垫踩毯声与毛线球弹跳声。
- **资源构成**：纯静态托管，无外部 CDN，资产总体积约 `~15.6 MB`（`room_v3.glb` `8.86 MB`、`hero_cat_v4.glb` `2.10 MB`、`yarn_ball_v3.glb` `0.92 MB`）。

## 交互操作
- 拖动空白处 360° 环绕，滚轮拉近看胡须与瞳孔反射
- 在猫身上拖动：抚摸 / 炸毛 / 梳毛（工具栏右上角切换）
- 点击地毯唤猫走来，点击窗边猫窝或「去猫窝」按钮让它去窝里睡
- 切换「激光」引导追逐红点，切换「毛球」抛掷三色编织毛线球互动
- 快捷键：`1-8` 切换动作、`N` 切换午后/黄昏/暖夜、`M` 静音切换

## 开源资产致谢
- Cat base mesh: Grab3D CC0 (`cat-light.glb`)
- Living room scanned furniture & PBR materials: Poly Haven CC0 (`Sofa_01`, `modern_coffee_table_01`, `ceramic_vase_01`, `calathea_orbifolia_01`, `herringbone_parquet`, `wool_boucle`, `clay_plaster`, `rough_linen`)
