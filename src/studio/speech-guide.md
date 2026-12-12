# 英文台词与动作同步

台词可选。只有它能帮助叙事、交流、表演节拍或回应用户要求时才使用。无声动作也可正常交付。英文可短至一声感叹。默认由一个角色独白，所有句子沿用同一音色，借语气、轻重和节奏表现情绪变化。用户明确要求多人对话时才切换角色和音色。每一行是一句台词，选择一句的意图（招呼、试探、命令、反转、安慰），让动作表现角色正在做的事。读出应该被听到的话；不要朗读舞台提示。用标点、留白和姿态表达反应。最多 16 句、每句 300 字符，整段最长 120 秒。

## 配音导演

通过 `synthesize_speech` 合成台词。每句填 `text` 和 `start`（从动作零点开始的秒数），按开始时间排序。每句可独立设置：

- `voice`：`EN_F1` Wren，温暖偏低的女声；`EN_F2` Ada，灵动、明亮的女声；`EN_M1` Emmett，沉稳、低沉的男声。
- `style`：预设 `neutral`、`happy`、`sad`、`angry`、`loud`、`soft`、`slow`、`fast`、`tender`、`excited`、`tired`、`whisper`。也可以混合人物情绪与说法，例如 `{"tender":0.65,"tired":0.2}`，权重合计不超过 1。以自然风格做基底，再标少数重要词。风格包含音高、能量和时长的联合变化；`whisper` 还会切换到气声激励。
- `speed`：全句语速倍率，0.5–2，默认 1；`pitch`：移调，单位半音，−12 到 +12；`pitchRange`：音高起伏倍率，0–2，默认 1。降低音域可做冷静的陈述，放宽可做疑问或惊喜。通常先在语速 0.7–1.4 倍、移调 ±6 半音内试音。
- `breathiness`：气息偏移，−1 到 +1；`tilt`：明暗倾斜，−12 到 +12 dB，负值暗、正值亮；`whisper`：全句耳语强度，0–1。三者默认 0。气声、音色和音量可分别调整。

用 Parlando 标记在词或完整音节上精调。标记可以嵌套，影响只持续到闭合处。数值宜适度，避免每个词都抬高音量和音高。

| 用途 | 写法 |
| --- | --- |
| 重音 | `<emph>Now</emph>`，`<emph 2>Now</emph>`。每一级约 +3 半音、+3 dB、时长 ×1.15；负值可弱化。别名 `em`、`strong`。 |
| 音高 | `<pitch +3st>what</pitch>` 或 `<pitch -20%>really</pitch>`。两个点是滑音，三个点可做峰或谷，四个及以上是等距平滑曲线，例如 `<pitch 0st +2st -1st +3st 0st>really</pitch>`。 |
| 滑音 | `<glide +4st>stay</glide>` 让词内上扬，负值下滑。 |
| 音量 | `<loud -3dB>quiet</loud>`，别名 `volume`。 |
| 局部语速 | `<rate 0.8>listen to me</rate>` 或 `<rate 80%>listen to me</rate>`。 |
| 元音延长 | `<long>so</long>` 默认重读元音 ×2。也可写 `<long 3>so</long>`，别名 `stretch`。 |
| 整词/音节延长 | `<length 1.4>wait</length>`。可以只标完整音节，例如 `fan<emph>tas</emph>tic`。 |
| 发声质感 | `<breathy 0.5>there</breathy>`，`<tilt -3dB>there</tilt>`，`<whisper 0.8>there</whisper>`。默认耳语强度 1。重音可改变如 project 中的重读位置。 |
| 停顿 | `<pause 400ms/>`、`<pause 0.4s/>`。在单词之间使用。词前的停顿会推迟动作重音锚点。 |
| 对应 SSML | `<emphasis level="strong">Now</emphasis>`，`<prosody pitch="+3st" rate="85%" volume="-3dB">look</prosody>`，`<break time="400ms"/>` 或 `<break strength="weak"/>`。力度可用 none、x-weak、weak、medium、strong、x-strong，分别为 0、80、160、300、550、900 ms。 |

例如 `<whisper><rate 0.89>Stay here.</rate></whisper> <pause 320ms/> The door is <emph><pitch -1st +3st>open!</pitch></emph>`。使用拼写完整、自然的英语；句末标点影响收尾。为数字、符号和缩写优先写出想听到的词。请用真诚的简短措词，给肢体留叙事空间。官方资料：[Parlando](https://www.suncostlabs.com/parlando)、[模型与用法](https://github.com/DanielSuncost/parlando)。

## 用验证结果安排动作

1. 先拟表演的段落，合成英文台词后再确定动作时刻。工具返回 `speech_id`、`ends_at`，以及每句头尾、真实音频时长、每词和音节的开始/结束秒数（全部相对动作零点）。数字来自 ONNX 输出的音素帧及实际音频采样。拼写和发音不一定一一对应，因此不把持续时间平均分配给字母。
2. 有台词就要用夸张、清晰的肢体动作表演说话时的抑扬顿挫。根据实测词和重读音节的 `start`/`end` 编排准备、发力、到点、停留、收势。上扬和渐强时打开或抬起姿态，重读处达到手势或身体重心的峰值，降调和渐弱时随声线收势，拖长音延续手势，停顿用定格或无声反应做反差。根据语速调整动作的松紧，用头、腰、双臂和手指的配合突出句意与转折。让外展、回缩、转身等动作在轮廓上明显可辨，轻声也可以用大的预备动作和突然定格表现。把手势峰值落在有语义的词上，给过渡预留安全的加减速空间，所有动作必须通过限位和碰撞验证。
3. 句与句之间留气口和反应，下一句不可早于上一句音频结束。句子尾音和静默都会计入返回的 `end`。动作总时长至少覆盖 `ends_at`，并按 0.01 s 时间格向上取整。保留归位时间。小剧场通常用单次播放；明确循环时应留出开尾的台词和动作空拍。
4. 改文字、音色、风格、语气、说话速度或起点后重新调用合成工具，使用新测得的时刻复查关键帧，再通过动作验证。超时可延长动作或重排/精简台词，不能裁掉尾音。
5. 脚本用 `run_python` 验证动作，再用 `deliver_motion`。直写用 `deliver_direct_motion` 或 `edit_direct_motion`。交付参数 `speech_id` 使用本轮已验证的 ID。更新时省略参数保留原配音；空字符串明确移除台词。需要读既有对齐时，用 `read_file` 查看动作目录的 `speech.json`。
