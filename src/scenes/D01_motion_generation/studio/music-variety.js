const directions = [
  '从留白与弱起入手，写一个先下行再跃升的动机',
  '让两个音区做节奏问答，第二句错开重音',
  '尝试三拍或复拍律动，把长音放在意外的位置',
  '用持续低音衬托变化的内声部，让旋律跨小节呼吸',
  '先写有辨识度的低音切分，用短句与停顿回应',
  '从宽音程跳进出发，试试调式色彩和不对称乐句',
  '用打击乐和音色变化组织段落，旋律克制而鲜明',
  '从一颗延迟解决的悬挂音展开，让和声推动情绪',
];
let nextDirection = Math.floor(Math.random() * directions.length);

export function musicBrief() {
  const idea = directions[nextDirection];
  nextDirection = (nextDirection + 1) % directions.length;
  return (
    '如果需要原创音乐，先构思几种不同的开头，择优发展。可选灵感为“' +
    idea +
    '”。用户指定的风格、曲目和改编要求优先。'
  );
}
