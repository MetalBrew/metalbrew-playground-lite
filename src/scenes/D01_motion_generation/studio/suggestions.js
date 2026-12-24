import HandUp from '@icon-park/svg/es/icons/HandUp';
import Edit from '@icon-park/svg/es/icons/EditTwo';
import Music from '@icon-park/svg/es/icons/Music';
import Voice from '@icon-park/svg/es/icons/Voice';
import Video from '@icon-park/svg/es/icons/Video';
import Check from '@icon-park/svg/es/icons/CheckOne';

const greetings = [
  ['幕布拉开，先演哪一出？', 'Curtain up. What’s our first act?'],
  ['今天让机器人演谁？', 'Who’s the robot playing today?'],
  ['给机器人编段即兴秀？', 'Time for a little improv?'],
  ['第一拍，先动哪只手？', 'First beat. Which hand moves?'],
  ['灯光就位，怎么开场？', 'Lights up. How do we open?'],
];

const recommendations = [
  [HandUp, ['动作生成', 'New motion'], ['帮我编排一段动作，主题是', 'Choreograph a motion about ']],
  [
    Edit,
    ['动作改编', 'Remix'],
    [
      '展示「挥手问候」的动作卡片，保留原版，改编成一次依依不舍的告别。',
      'Show the greeting card and make a separate, reluctant farewell version.',
    ],
  ],
  [
    Video,
    ['视频模仿', 'From video'],
    [
      '从我上传的视频中提取上半身动作，检查遮挡和抖动，再编成可播放的动作。',
      'Recreate the upper-body motion in my video, checking for occlusion and jitter.',
    ],
  ],
  [
    Music,
    ['节奏配乐', 'Music'],
    [
      '写一段八拍的原创配乐，让机器人跟着重拍打响指。',
      'Compose eight beats of original music and sync finger snaps to the accents.',
    ],
  ],
  [
    Voice,
    ['台词配音', 'Voice'],
    [
      '为这句台词配音，按实际语速编排手势和停顿：',
      'Voice this line and time the gestures and pauses to the recording: ',
    ],
  ],
  [
    Check,
    ['姿态检查', 'Pose check'],
    [
      '检查当前动作的验证报告，测量三个关键姿态的手掌位置，给出改进建议。',
      'Read the validation report, measure palm positions at three key poses and suggest improvements.',
    ],
  ],
];

const ideas = [
  ['假装拧开一瓶摇过的汽水', 'Open a soda someone shook'],
  ['打个哈欠，突然发现镜头开着', 'Get caught yawning on camera'],
  ['偷偷尝一口汤，被烫得扇风', 'Sneak a sip of soup. Too hot!'],
  ['找了半天眼镜，原来在头顶', 'Find your glasses on your head'],
  ['用力拔开塞子，差点往后倒', 'Pull a cork and reel back'],
  ['刚举起自拍杆就开始打喷嚏', 'Sneeze halfway through a selfie'],
  ['拆开礼物，努力掩饰失望', 'Unwrap a gift and fake delight'],
  ['耳机线越解越乱，最后摊手', 'Lose a battle with tangled earbuds'],
  ['接电话才发现拿的是香蕉', 'Answer a banana like a phone'],
  ['抢着按掉第三个闹钟', 'Silence your third alarm in a panic'],

  ['学猫咪踩奶，越踩越困', 'Knead like a sleepy kitten'],
  ['让两只手演一场螃蟹对决', 'Stage a crab duel with your hands'],
  ['小鸟落在指尖，别惊动它', 'Keep still as a bird lands on your finger'],
  ['模仿松鼠藏起最后一颗果仁', 'Hide the last nut like a squirrel'],
  ['让手指像蜘蛛爬上另一条手臂', 'Walk a finger spider up your arm'],
  ['学水獭抱着贝壳轻轻敲', 'Tap a shell like a sea otter'],
  ['模仿眼镜蛇跟着笛声探头', 'Sway like a cobra drawn to a flute'],
  ['手影小兔悄悄竖起一只耳朵', 'Make a shadow bunny twitch one ear'],
  ['双手模仿两条追逐的小鱼', 'Make two hand fish chase each other'],
  ['学鹦鹉歪头偷听，再学一句', 'Eavesdrop and repeat like a parrot'],

  ['拉一段带颤音的小提琴独奏', 'Play a violin solo with vibrato'],
  ['用手风琴拉一段街头圆舞曲', 'Play a street waltz on accordion'],
  ['两手交替拨一串竖琴琶音', 'Trade harp arpeggios between hands'],
  ['吹萨克斯，尾音慢慢上扬', 'Bend the last note of a sax solo'],
  ['用拇指琴弹一段摇篮曲', 'Play a lullaby on thumb piano'],
  ['敲木琴，让高低音互相追逐', 'Chase high and low xylophone notes'],
  ['吹一段俏皮的单簧管短句', 'Play a cheeky clarinet riff'],
  ['拨动大提琴，再切换到拉弓', 'Switch from plucking to bowing a cello'],
  ['摇两只沙锤，左右轮流抢拍', 'Trade syncopated maraca beats'],
  ['捧着口琴吹一段黄昏布鲁斯', 'Cup a harmonica for a sunset blues'],

  ['像侦探一样放大一枚指纹', 'Inspect a fingerprint like a detective'],
  ['演一个忘词后偷看手心的主持人', 'Peek at notes on your palm on air'],
  ['当裁判，慢动作判一个出界球', 'Call a ball out in slow motion'],
  ['假装拍卖师，犹豫后落槌', 'Pause before the final auction bid'],
  ['给迟到的乐手一个无声提醒', 'Silently cue a late musician'],
  ['图书管理员示意小声翻书', 'Mime turning a page quietly'],
  ['做个理发师，剪歪了偷偷补救', 'Fix a crooked haircut on the sly'],
  ['模仿品茶师，尝出意外的酸味', 'Taste tea with a surprise sour note'],
  ['当默剧演员，摸索一面玻璃墙', 'Mime feeling out a glass wall'],
  ['像导演一样喊停，再重拍一次', 'Call cut and cue another take'],

  ['左手画方，右手画圆', 'Draw a square and circle at once'],
  ['让食指和中指跳一段踢踏舞', 'Tap dance with two fingers'],
  ['十指依次收起，最后留下小指', 'Fold each finger except one pinky'],
  ['用两根手指模拟小人爬楼梯', 'Walk two fingers up imaginary stairs'],
  ['双手玩一局石头剪刀布', 'Play rock paper scissors with yourself'],
  ['假装把硬币滚过每个指节', 'Roll a coin across your knuckles'],
  ['手掌变成书页，一页页翻开', 'Turn your palms like book pages'],
  ['两只手做镜像，突然一只不听话', 'Let one hand break the mirror illusion'],
  ['拇指挨个点指尖，再倒着来', 'Tap each fingertip and reverse'],
  ['让左手追着右手的影子跑', 'Chase the shadow of your right hand'],

  ['慢慢拉开一张黏住的地图', 'Unfold a map that sticks together'],
  ['转动望远镜，突然发现鲸鱼', 'Scan the sea and spot a whale'],
  ['抓住风筝线，顺着阵风放线', 'Let a kite pull out more string'],
  ['划两下独木舟，躲开低树枝', 'Paddle a canoe and duck a branch'],
  ['拉起鱼竿，钓到一只旧靴子', 'Reel in an old boot'],
  ['戴好潜水镜，捏鼻子准备下水', 'Fit goggles and pinch your nose'],
  ['拨开藤蔓，发现一座古遗迹', 'Part the vines to reveal ancient ruins'],
  ['举起相机追拍飞过的蝴蝶', 'Track a butterfly with a camera'],
  ['撑开一把被风吹翻的伞', 'Wrestle an inside-out umbrella'],
  ['双手捂住火苗，小心点亮提灯', 'Shelter a flame to light a lantern'],

  ['把一团面抻成细长的面条', 'Stretch dough into long noodles'],
  ['模仿大厨翻锅接住煎饼', 'Flip a pancake and catch it'],
  ['给生日蛋糕挤一圈奶油花', 'Pipe icing around a birthday cake'],
  ['扭开胡椒磨，撒多了赶紧停', 'Grind pepper and realize it is too much'],
  ['捏个饺子，仔细封好最后一褶', 'Pinch the last pleat of a dumpling'],
  ['小心叠起一座摇晃的汉堡塔', 'Steady a teetering burger tower'],
  ['把茶拉出一道漂亮的长弧线', 'Pour tea in a long graceful arc'],
  ['尝到酸柠檬，整个人缩起来', 'Pucker up at a sour lemon'],
  ['模仿寿司师傅捏好递出一贯', 'Shape and serve a piece of sushi'],
  ['拿筷子追一颗滑溜的豆子', 'Chase a slippery bean with chopsticks'],

  ['操纵提线木偶打个瞌睡', 'Make a string puppet doze off'],
  ['放走浴缸里的橡皮鸭，再捞回来', 'Set a rubber duck afloat and scoop it up'],
  ['隔空拉长一块弹力十足的糖', 'Stretch taffy and feel it snap back'],
  ['拿起一片羽毛，却重得举不动', 'Try lifting an impossibly heavy feather'],
  ['把一声叹气装进小瓶子里', 'Catch a sigh in a tiny bottle'],
  ['假装从袖口抽出一串彩旗', 'Pull endless bunting from a sleeve'],
  ['试着把一朵云揉成小枕头', 'Fluff a cloud into a pillow'],
  ['用掌心托住快要融化的雪人', 'Cradle a melting snowman'],
  ['指尖碰到泡泡，它竟弹了回来', 'Poke a bubble that bounces back'],
  ['费力拉开两块吸在一起的磁铁', 'Pull two stubborn magnets apart'],

  ['发个乒乓旋球，再盯着它回旋', 'Serve a spinning ping-pong ball'],
  ['模仿网球双手反拍慢动作', 'Replay a two-handed tennis backhand'],
  ['假装举重，第二次终于成功', 'Lift an imaginary weight on try two'],
  ['投出保龄球，侧身指挥它转弯', 'Guide a bowling ball with body English'],
  ['比划一套太极云手', 'Flow through tai chi cloud hands'],
  ['模仿守门员扑向右上角', 'Reach for a top-corner save'],
  ['把写着满分的牌子高高举起', 'Raise a perfect scorecard'],
  ['扔出飞盘，目送它绕回来', 'Toss a flying disc and track its curve'],
  ['假装给队友比划秘密战术', 'Signal a secret play to a teammate'],
  ['戴上拳套，轻轻碰拳开始训练', 'Pull on boxing gloves and bump fists'],

  ['拆封一封等了很久的信', 'Open a long-awaited letter'],
  ['讲悄悄话前，先左右张望', 'Check both ways before a whisper'],
  ['伸手要击掌，没人回应就自己拍', 'Rescue an unanswered high five'],
  ['邀请害羞的朋友一起跳舞', 'Invite a shy friend to dance'],
  ['小心接过一个熟睡的宝宝', 'Gently cradle a sleeping baby'],
  ['递出最后一块饼干又舍不得', 'Offer the last cookie, then hesitate'],
  ['和镜头拉钩，郑重许下承诺', 'Make a solemn pinky promise'],
  ['假装刚听懂一个迟来的笑话', 'Let a punchline sink in late'],
  ['示意大家安静，等寿星进门', 'Hush the room for a birthday surprise'],
  ['给远处的朋友指路，临时改方向', 'Give directions and correct yourself'],

  ['用毛笔写一个大大的永字', 'Trace the character 永 with a brush'],
  ['捏陶时把歪掉的瓶口扶正', 'Straighten a wobbly clay vase'],
  ['慢慢揭开一张刚洗好的照片', 'Reveal a freshly developed photo'],
  ['给玩偶系一个蝴蝶结', 'Tie a neat bow on a doll'],
  ['串珠子时漏了一颗，低头找找', 'Hunt for a dropped bead'],
  ['双手拉开胶片，对着光检查', 'Hold a strip of film up to the light'],
  ['仔细校准一只慢了的怀表', 'Set a pocket watch that runs slow'],
  ['用手比出取景框，选个好角度', 'Frame a shot with your fingers'],
  ['搭纸牌屋，放最后一张时屏住气', 'Balance the last card on a card house'],
  ['模仿裁缝穿针，第三次才穿过', 'Thread a needle on the third try'],

  ['把袖子挽好，准备大干一场', 'Roll up your sleeves for a big job'],
  ['熬夜打字，脑袋差点栽到键盘上', 'Nod off over a keyboard at midnight'],
  ['摸黑找开关，灯亮后挡住眼睛', 'Find the light switch and shield your eyes'],
  ['按电梯按钮，发现按错了楼层', 'Press the wrong elevator button'],
  ['试着摘掉粘在手上的便利贴', 'Shake off a stubborn sticky note'],
  ['揭开拼图，发现最后一块放反了', 'Turn the final puzzle piece around'],
  ['戴上新手套，逐根活动手指', 'Test the fit of a new glove'],
  ['照镜子整理领结，越调越歪', 'Straighten a bow tie and make it worse'],
  ['学打字机敲完一行，推回滑架', 'Type a line and sweep the carriage back'],
  ['一边读睡前故事，一边演大灰狼', 'Act out a wolf in a bedtime story'],
];

const normalize = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

export function createMotionWelcome(actions) {
  const seen = new Set();
  let previous = [];
  function pick() {
    const existing = new Set(actions().map((action) => normalize(action.metadata.name)));
    const pool = ideas.filter((pair) => !pair.some((text) => existing.has(normalize(text))));
    const batch = [];
    while (batch.length < Math.min(3, pool.length)) {
      const available = pool.filter((pair) => !batch.includes(pair) && !previous.includes(pair));
      const candidates = available.length ? available : pool.filter((pair) => !batch.includes(pair));
      let fresh = candidates.filter((pair) => !seen.has(pair));
      if (!fresh.length) {
        seen.clear();
        fresh = candidates;
      }
      batch.push(fresh[Math.floor(Math.random() * fresh.length)]);
    }
    for (const pair of batch) seen.add(pair);
    previous = batch;
    return batch;
  }
  return { greetings, ideas: pick, recommendations, skill: 'motion' };
}
