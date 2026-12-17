import os

messages = {
    "zh": {
        "sync": "当前浏览器或回调不支持同步等待。请在支持 WebAssembly JSPI 的浏览器中运行，或使用 metalbrew_sdk.robot 异步接口。",
        "model": "机器人型号与当前场景不一致",
        "expired": "机器人对象所属的会话已结束",
        "service": "请更新核心板通信服务以查询已注册关节",
        "selection": "选择至少一个不同的本体关节",
        "unknown": "当前模型没有关节：{}",
        "mismatch": "真机与当前模型的关节不匹配",
        "output": "单次输出不得超过 8 MB，请缩小图像或减少数据",
    },
    "en": {
        "sync": "Synchronous calls need a WebAssembly JSPI browser and a suspendable context. Use the async metalbrew_sdk.robot API otherwise.",
        "model": "Robot model does not match the scene",
        "expired": "Robot session ended",
        "service": "Update the core board service to query registered joints",
        "selection": "Select at least one distinct body joint",
        "unknown": "Missing joints in the current model — {}",
        "mismatch": "Robot joints do not match the current model",
        "output": "Output exceeds 8 MB. Reduce the image size or data volume.",
    },
}[os.getenv("PLAYGROUND_LANGUAGE", "zh")]
