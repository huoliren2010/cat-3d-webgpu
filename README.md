# 橘猫 3D — Native WebGPU Volumetric Fur & Free-Motion Prototype

A lightweight (`~2.6 MB` total, zero external frameworks, zero CDNs) **native WebGPU / WGSL** interactive 3D orange tabby cat living in a sunlit cozy room with a **true moody midnight + 2700K brass lamp night mode**.

## Features
- **22-Layer GPU-Instanced Volumetric Shell Fur** (`src/shaders/cat.wgsl`): silky short-velvet domestic shorthair coat (`0.0062 m` torso, tapered sleek paws/muzzle, zero fur over glossy corneal eyes & wet pink nose), root-to-tip warm apricot-honey self-AO, `LL-016` non-flipped backlit golden rim transmittance, and aperiodic hair tufts (zero periodic `sin()` stripes).
- **512×512 Ping-Pong Persistent Fur Groom & Ruffle Memory** (`src/shaders/fur_step.wgsl`): pet gently, ruffle tousled fur tufts that stick out in true 3D silhouette, or comb smooth with silky Marschner sheen; sub-LSB constant-step deadzone decay (`LL-019`) ensures zero permanent 8-bit residue.
- **240 Hz Free-Motion Quadruped Rig & Toys** (`src/sim/cat_sim.js`): 30-bone watertight welded & Laplacian-smoothed rig (`idle`, `walk`, `sit`, `stretch`, `belly`, `groom`, `sleep`, `pounce`), click-to-walk on the rug, red laser dot chase, tossing coral-cream yarn ball, ear twitches, breathing, and look-at eye tracking.
- **Cozy Living Room + True Linear-HDR Night Mode** (`src/shaders/room.wgsl`, `src/shaders/post.wgsl`): `2048²` 3×3 PCF directional shadows, crease-free 6-face ambient cube (`wcAmbientCubeEval`), smooth rounded bouclé sofa, organic wool rug, glowing midnight moonlit window & focused `2700K` brass lamp pool, ACES filmic tone mapping & optical-density grain.
- **Procedural WebAudio ASMR** (`src/sim/audio_synth.js`): 3D distance-attenuated purr, meow chirps, rug/wood paw steps, fur brush noise, and yarn ball bounce.

## Controls
- **Drag empty space**: 360° orbit camera · **Scroll**: zoom in to nose close-up
- **Click rug**: call the orange tabby to walk over
- **Drag on cat**: pet / ruffle / comb fur directly (switch tool in top-right)
- **Tools**: `抚摸` (pet) · `炸毛` (ruffle) · `梳毛` (comb) · `激光` (laser dot chase) · `毛球` (toss yarn ball)
- **Keys**: `1–7` actions · `N` toggle Day / Cozy Night Lamp

## Asset Credits
- Base domestic shorthair cat mesh derived from **Grab3D** (`CC0` Public Domain), welded into a watertight manifold, recolored to golden-ginger orange tabby, decimated to `20k` tris, and custom-rigged with 30 bones in Blender 4.2.
- All WebGPU/WGSL rendering, shell fur, physics, living room geometry, post-processing, and audio are zero-dependency original code.
- Requires a WebGPU-capable browser (Chrome / Edge / Safari 18+).
