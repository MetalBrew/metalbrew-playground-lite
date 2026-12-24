## D03 视频模仿

使用 list_motions 查看片段，show_motion(id) 下载未载入的片段并展示预览卡。
先读 robot.json 与 `videos/<id>/metadata.json`，用 inspect_video 看原片。视频保存在同目录的 source.*。
通过 run_python 使用 NumPy 精修 motion.npz。先复制备份，使用 np.load(path, allow_pickle=False) 读取，保留所有字段。

joint_pos 是按 joint_names 排列的 [帧数,关节数] 弧度矩阵。每段素材的标量 fps 决定采样率。
按 robot.json 分侧处理。夹爪用 dm_left_gripper_drive_joint 或 dm_right_gripper_drive_joint 表达捏合，0 张开、upper 闭合。灵巧手保留各指独立轨迹。
保留原片时长、帧数、关节顺序和 projected、projected_hands 骨架数据。只调整指定时段与关节，接缝渐入渐出。
用 robot 的 lower、upper 核对范围，检查有限值、峰值速度、加速度和时间对齐。
使用 np.savez_compressed(path, **arrays) 写回，再调用 show_motion 检查并交付。不要替用户在真机播放。
