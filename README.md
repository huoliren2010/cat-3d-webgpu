# 橘宝 3D · 云养猫治愈客厅（`v10.0` 原生 WebGPU）

- **线上体验**：https://huoliren2010.github.io/cat-3d-webgpu/?v=10
- **模型底座**：CC0 1.0 Public Domain **55 骨专业绑定 Maine Coon**（含 `clavicle.L/R` 锁骨 + 4 段柔性脊柱 `spine2/03/04/chest` + 胸腹锚骨 `spine_08` + 原生眼睑/下颌骨，`2.5°` 正向头型），经 `remove_doubles(0.25mm)` 焊接减面至 `47,999` 面 / `23,313` 顶点，并重染色为暖橘虎斑（`hero_cat_v10.glb`, `6.22 MB`）。
- **核心渲染**：Dual Quaternion Skinning (DQS) 全着色器保体积蒙皮、`26` 层（移动端 `18` 层）柔光体积毛发壳层、Cycles 烘焙六面环境探针、2700K 暖夜台灯、无缝眼睑闭合着色器、以及全骨骼 `NaN` 防火墙与全站 `?v=10` 防缓存。
- **13 个动作**：站立 (`idle`)、散步 (`walk`)、奔跑 (`trot`)、坐下 (`sit`)、伸懒腰 (`stretch`)、**举爪卖萌 (`cute`)**、翻肚皮 (`belly`)、洗脸 (`groom`)、踩奶 (`knead`)、呼噜睡 (`sleep`)、干饭 (`eat`)、磨爪 (`scratch`)、陪看电视 (`watch_tv`)。
- **技术复盘**：见 `docs/LESSONS_LEARNED.md`（已沉淀至 `LL-030`）。
