export const categories = ['生活服务', '餐饮服务', '零售物流', '精细操作', '实验室', '趣味挑战', '装配与精细操作', '自主连续操作', '跨形态操作', '灵巧手日常任务', '示范迁移', '全身操作', '接触与装配', '指令与视觉', '仿真交互', '现有 Playground', '其他'];
export function materialize(seed, events) {
  const tasks = new Map(seed.map((task) => [task.id, { ...task, votes: {}, comments: [], revision: 'seed' }]));
  for (const event of events.toSorted((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) {
    let task = tasks.get(event.taskId);
    if (event.type === 'create' && !task) {
      task = { ...event.data, id: event.taskId, origin: '社区提案', status: 'candidate', createdAt: event.at, votes: {}, comments: [], revision: event.key };
      tasks.set(event.taskId, task);
    } else if (task && task.status !== 'implemented') {
      if (event.type === 'edit') Object.assign(task, event.data);
      else if (event.type === 'vote') task.votes[event.userId] = event.data.value;
      else if (event.type === 'comment') task.comments.push({ id: event.key, name: event.name, text: event.data.text, createdAt: event.at });
      else if (event.type === 'implement') Object.assign(task, event.data.snapshot, { status: 'implemented', playgroundUrl: event.data.playgroundUrl, implementedAt: event.at });
      task.revision = event.key;
    }
  }
  return [...tasks.values()];
}
export function visibleTask(task, userId, detail = false) {
  const { votes, comments, ...value } = task;
  const values = Object.values(votes);
  const up = values.filter((v) => v === 1).length, down = values.filter((v) => v === -1).length;
  return { ...value, up, down, score: up - down, myVote: votes[userId] || 0, commentCount: comments.length, ...(detail ? { comments } : {}) };
}
