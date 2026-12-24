# 英文台词与动作同步

台词可选，最多 16 句，每句 300 字符，整段最长 120 秒。只合成需要听到的英文内容。

## 配音导演

将 lines 数组或包含它的 JSON 对象写入项目，调用 `synthesize_speech(path)` 合成台词，默认将实际时序写入 work/speech.json。
每句填 `text` 和 `start`（从动作零点开始的秒数），按开始时间排序。每句可独立设置：

- `voice`：`EN_F1` Wren，温暖偏低的女声；`EN_F2` Ada，灵动、明亮的女声；`EN_M1` Emmett，沉稳、低沉的男声。
- `style`：预设 `neutral`、`happy`、`sad`、`angry`、`loud`、`soft`、`slow`、`fast`、`tender`、`excited`、`tired`、`whisper`。
  也可以混合人物情绪与说法，例如 `{"tender":0.65,"tired":0.2}`，权重合计不超过 1。风格包含音高、能量和时长的联合变化；`whisper` 还会切换到气声激励。
- `speed`：全句语速倍率，0.5–2，默认 1；`pitch`：移调，单位半音，−12 到 +12；`pitchRange`：音高起伏倍率，0–2，默认 1。降低音域可做冷静的陈述，放宽可做疑问或惊喜。
- `breathiness`：气息偏移，−1 到 +1；`tilt`：明暗倾斜，−12 到 +12 dB，负值暗、正值亮；`whisper`：全句耳语强度，0–1。三者默认 0。气声、音色和音量可分别调整。

用 Parlando 标记在词或完整音节上精调。标记可以嵌套，影响只持续到闭合处。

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

例如 `<whisper><rate 0.89>Stay here.</rate></whisper> <pause 320ms/> The door is <emph><pitch -1st +3st>open!</pitch></emph>`。
使用拼写完整、自然的英语；句末标点影响收尾。为数字、符号和缩写优先写出想听到的词。
官方资料：[Parlando](https://www.suncostlabs.com/parlando)、[模型与用法](https://github.com/DanielSuncost/parlando)。

按合成结果中词和音节的实际时间对齐动作。句子不可重叠，动作时长应覆盖 ends_at。修改台词或发声参数后重新合成。交付时传本轮 speech_id，省略保留原配音，空字符串移除配音。
可读取动作目录中的 speech.json 查看已有时间轴。
