import { randomUUID } from '../authoring/uuid.js';
import { configuredEntry } from '../workspace/config.js';
import { workshop } from '../scenes/index.js';
import { installWorkspace, removeWorkspace } from '../workspace/store.js';
import { conversations, directories, activeId } from '../create/storage.js';
import { readArchive } from '../workspace/archive.js';
import { t, confirmThirdParty } from './common.js';
import { ask } from '../ui/prompt.js';

let sequence = 0;
function register(files, template = false) {
  const id = 'W_' + randomUUID();
  const entry = configuredEntry(
    { id, workspace: true, number: String(++sequence).padStart(2, '0') },
    files.get('playground.json'),
  );
  if (!template) entry.minViewAspect = entry.config.gallery?.minViewAspect ?? 1.03;
  installWorkspace(id, files, template);
  workshop.items.push(entry);
  window.dispatchEvent(new Event('workshopchange'));
  return id;
}

export async function blankProject(title) {
  const { createBlankFiles } = await import('../scenes/blank/index.js');
  return register(await createBlankFiles(title), true);
}

export async function importExample(load) {
  if (!(await confirmThirdParty())) return null;
  const bytes = await load();
  const files = await readArchive(bytes);
  if (!files)
    throw Error(
      t('请选择包含 playground.json 的例程 ZIP。', 'Choose a project ZIP containing playground.json.'),
    );
  return register(files);
}

export async function deleteExample(id) {
  const index = workshop.items.findIndex((item) => item.id === id);
  if (
    index < 0 ||
    !(await ask(
      t('删除本地例程？', 'Delete local project?'),
      t(
        '此工作区和关联聊天将被移除，已发布的作品不受影响。',
        'This removes the workspace and associated chats. Published copies are unaffected.',
      ),
      t('删除', 'Delete'),
    ))
  )
    return false;
  workshop.items.splice(index, 1);
  removeWorkspace(id);
  for (const [chat, folder] of directories)
    if (folder === id) {
      directories.delete(chat);
      if (chat === activeId) conversations.set(chat, []);
      else conversations.delete(chat);
    }
  window.dispatchEvent(new Event('workshopchange'));
  return true;
}
