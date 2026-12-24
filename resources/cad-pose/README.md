# Lite CAD 位姿精修

[工作区模型声明](../../.agents/docs/workspace-runtime-plan.md#为-rua-授权物体几何)指定可用的源件、刚体或视觉节点。
浏览器按需解析米制局部几何，用同一帧的内参、灰度图和近似位姿运行 Edge-ICP。RUA-Only 可提交模型 ID，宿主在独立视觉 Worker 内持有拟合网格。SDK 也接受调用者构造的网格。
对称物体可能有多个解，收敛时仍需用独立观测复核。

普通聊天和 Notebook 也能用工作区的 STEP、IGES、BREP、STL、静态 GLB 和OBJ。OCCT 负责 CAD 三角化，Edge-ICP 负责相机位姿精修。
用 `RUA().model("scene/models/part.obj")` 读取几何，单位不是米时传 scale。
参见[编辑和复用几何](../../.agents/docs/workspace-runtime-plan.md#编辑和复用几何)。

在仓库根目录执行以下命令。构建使用支持 Rust 2024 的工具链，依赖版本由 Cargo.lock 固定。

```sh
rustup target add wasm32-unknown-unknown
cargo build --manifest-path resources/cad-pose/Cargo.toml --locked --release --target wasm32-unknown-unknown --target-dir tmp/cadbuild
cp tmp/cadbuild/wasm32-unknown-unknown/release/lite_cad_pose.wasm public/vision/cad-pose/
node --test resources/notebook/rua.test.mjs
```

发布时保留 `public/vision/cad-pose/` 下的 LICENSE 和 NOTICE。
浏览器端入口见 `src/vision/cad-pose.js`、`catalog.js` 和 `worker.js`。
浏览器实测运行 `VITE_PORT=5173 uv run --with playwright python resources/notebook/rua_sim.py`。
