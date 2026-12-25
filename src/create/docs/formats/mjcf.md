# 物理场景 MJCF

主 XML 按 playground.json 的 scene 路径加载，机器人由 robots 配置装配。主文件的 include 相对 scene/models/，网格路径相对 scene/。新增道具优先放在 objects 指向的附加 XML，网格和贴图相对该 XML。使用唯一名称、米、弧度、wxyz 四元数和 box 半尺寸。松散物体使用 freejoint。

```xml
<mujoco>
  <worldbody>
    <body name="cargo" pos=".45 -.15 .775">
      <freejoint/>
      <geom type="box" size=".03 .03 .03" mass=".05" contype="128" conaffinity="511"/>
    </body>
  </worldbody>
</mujoco>
```

核对桌面高度、初始间隙和碰撞掩码。用 scene 的 preview、apply、revert 检查新文件。检查主模型的修改时用 reload。参考 [仿真](../simulation.md)、[几何和坐标](../scene.md) 与 /assets/index.json。
