# MiniMax Speech 2.8 HD 配音与动作同步

把完整的 lines 数组或包含它的 JSON 对象保存到项目，再调用 synthesize_speech(path)。遵循用户指定的台词、语言、角色和静默要求，未指定语言时沿用对话语言。
先构思表演节奏，合成后再用实测时间编排动作。每句单独请求，修改纯动作时沿用配音。不要发送舞台说明或 SSML。

## 台词序列

每句只需 text。一次 1–16 句，每句最多 300 字符，含留白共 120 秒以内。第一句默认从 0 开始，之后自动接续。gap 表示在上句音频结束后留白的秒数。
要固定开场或卡已有节拍时可改用 start 指定绝对秒数。两者互斥，各句不可重叠。连续台词用同一句，换角色或切换情绪、音高、语速时分句，同一角色每次保持相同 voice。

```json
{"lines":[
  {"start":0.25,"voice":"Chinese (Mandarin)_Lyrical_Voice","text":"(inhale)看这里，<#0.35#>猜猜在哪只手？","emotion":"fluent","speed":0.94,"pitch":1},
  {"gap":0.55,"voice":"male-qn-qingse","text":"(emm)左手？","emotion":"surprised","pitch":2},
  {"gap":0.18,"voice":"Chinese (Mandarin)_Lyrical_Voice","text":"(chuckle)答对啦！","emotion":"happy","speed":1.12}
]}
```

## 逐句导演

- voice 接受系统或用户提供的复刻、设计音色 ID。
  普通话可用 Chinese (Mandarin)_Lyrical_Voice、male-qn-qingse，英语可用 English_Graceful_Lady、English_Persuasive_Man、English_Lucky_Robot，日语可用 Japanese_Whisper_Belle。
  粤语用 Cantonese_GentleLady 并指定 language_boost 为 Chinese,Yue。其他语种按工具枚举选择 language_boost，混合语言可选 auto。
  不要猜造音色 ID。
- 融合音色时省略 voice，改传 timbre_weights 数组，如 [{"voice_id":"female-chengshu","weight":30},{"voice_id":"female-tianmei","weight":70}]。
  每项相对权重 1–100，最多 4 项。分角色对话用独立台词。
- emotion 省略时随文本自动判断。可选 happy 高兴、sad 悲伤、angry 愤怒、fearful 害怕、disgusted 厌恶、surprised 惊讶、calm 平静、fluent 生动。
  2.8 不支持 whisper 情绪。用问号、感叹号、断句和用词引导语气。speed 为 0.5–2 倍，vol 大于 0 且不超过 10，默认均为 1。pitch 为 −12 到 12 的整数，默认 0。
  小幅变化即可突出转折。
- voice_modify 为可选声音效果器。pitch 从低沉到明亮，intensity 从刚劲到柔和，timbre 从浑厚到清脆，均为 −100 到 100 的整数。
  轻声可用 {"vol":0.75,"speed":0.9,"voice_modify":{"intensity":30}}。
  voice_modify.sound_effects 可选一种空间回声 spacious_echo、礼堂 auditorium_echo、电话 lofi_telephone、电音 robotic。
- 在两段可发音文本之间写 <#0.35#> 控制停顿，范围 0.01–99.99 秒，最多两位小数，不可连用。段落可用换行。用英文半角括号在声音出现的位置插入副语言，按表演需要少量使用。
  - 笑与思考用 (laughs) 笑声、(chuckle) 轻笑、(emm) 沉吟、(humming) 哼唱。
  - 呼吸用 (breath) 换气、(pant) 喘气、(inhale) 吸气、(exhale) 呼气、(gasps) 倒吸气、(sighs) 叹气。
  - 其他有 (coughs) 咳嗽、(clear-throat) 清嗓、(groans) 呻吟、(sniffs) 吸鼻子、(snorts) 喷鼻息、(burps) 打嗝、(lip-smacking) 咂嘴、(hissing) 嘶声、(sneezes) 喷嚏。
- 行内替换读音可用普通话拼音加声调 1–5、粤拼加 1–6 或 IPA，如「(he2)平」。
  批量纠音用 tone 数组，如 ["处理/(chu3)(li3)","read/(riːd)","東京/トウキョウ"]。
  数字、日期和缩写可用 text_normalization_mode 选择 basic 快速规则或 quality 高质量归一化。

## 按实测时间编排

返回值和默认输出 work/speech.json 中所有 start、end、ends_at 均为从动作零点算起的秒数，已含句间留白。
lines 是各句音频边界，sentences 为服务分段，words[].word 可能是单字、标点或副语言。纠音展开的同一词可含 pronunciation 发音片段及各自起止秒数。
缺少词时按真实分段定位，不估算音节。在 Python 中读取该 JSON 文件得到 speech 字典。按「看」之前预备、在「左」的中心指向左手、轻笑时抬肩、句间空白时收势。
动作关键帧取整到 0.01 秒，总时长向上取整并覆盖 ends_at。交付用本轮 speech_id，省略保留已有配音，空字符串移除。合成失败先看错误，鉴权、额度或网络失败时停止重试并告知用户。
