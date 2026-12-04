import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowClockwiseIcon,
  ArrowDownIcon,
  BarbellIcon,
  BatteryHighIcon,
  CameraIcon,
  CaretLeftIcon,
  CaretRightIcon,
  CheckIcon,
  CaretUpIcon,
  FilmSlateIcon,
  GameControllerIcon,
  GridFourIcon,
  HardDrivesIcon,
  NetworkIcon,
  PauseIcon,
  PlayIcon,
  PlugsIcon,
  PowerIcon,
  ScalesIcon,
  SlidersHorizontalIcon,
  SlidersIcon,
  SpeakerHighIcon,
  SquareIcon,
  SpeakerSlashIcon,
  StopIcon,
  TimerIcon,
  WarningCircleIcon,
  WaveformIcon,
  WifiHighIcon,
  WifiSlashIcon,
} from "@phosphor-icons/react";
import { BootSplash } from "./boot-splash.jsx";
import { DotField } from "./dot-field.jsx";
import { TouchSurface } from "./motion.jsx";
import { QuickShade } from "./quick-shade.jsx";

function RecordMark({ size = 132 }) {
  return (
    <span
      className="record-mark"
      style={{ width: size, height: size }}
      aria-hidden="true"
    />
  );
}

const width = 384;
const height = (width * 34.93) / 29.52;
const cards = [
  ["teleop", "遥操", "TELEOP", GameControllerIcon],
  ["record", "录制", "RECORD", CameraIcon],
  ["replay", "回放", "REPLAY", PlayIcon],
  ["apps", "应用", "APPS", GridFourIcon],
  ["options", "选项", "OPTIONS", SlidersHorizontalIcon],
];
const titles = {
  ...Object.fromEntries(cards.map(([key, cn, en]) => [key, [cn, en]])),
  system: ["系统状态", "SYS STATUS"],
  playground: ["连接", "PLAYGROUND"],
  configure: ["参数设置", "PARAMETERS"],
  ids: ["电机参数", "MOTOR"],
  zero: ["零点校准", "ZERO"],
  joint: ["零点校准", "ZERO"],
  wifi: ["WiFi", "NETWORK"],
  networks: ["选择网络", "NETWORKS"],
  password: ["连接网络", "CONNECT"],
  waiting: ["正在连接", "CONNECTING"],
  joined: ["网络已连接", "CONNECTED"],
  sound: ["声音"],
  power: ["关机", "SHUT DOWN"],
  off: ["已关机", "POWER OFF"],
};
const groups = {
  compensation: [
    { title: "动力学补偿", icon: ScalesIcon },
    { title: "重力补偿", icon: ArrowDownIcon },
  ],
  tests: [
    { title: "腰部振动", icon: WaveformIcon },
    { title: "全身强度", icon: BarbellIcon },
  ],
};
const groupNames = { compensation: "补偿", tests: "测试" };
const sessions = [
  { name: "遥操录制 03", time: "01:24", date: "12-04 14:32" },
  { name: "遥操录制 02", time: "00:48", date: "12-04 11:18" },
  { name: "遥操录制 01", time: "02:06", date: "12-03 17:45" },
];
const networks = [
  "MetalBrew Studio",
  "MetalBrew Lab",
  "Workshop",
  "Guest WiFi",
];
const pairCodes = ["A1B2", "K7P4", "M3T6", "R9D2"];
const deviceIp = "192.168.110.8";

const controlGlyphs = new Map([
  [ArrowClockwiseIcon, [136, 128, 216]],
  [ArrowDownIcon, [128, 128, 200]],
  [BarbellIcon, [128, 128, 256]],
  [BatteryHighIcon, [128, 128, 256]],
  [CameraIcon, [128, 124, 216]],
  [CaretLeftIcon, [120, 128, 184]],
  [CaretRightIcon, [136, 128, 184]],
  [CaretUpIcon, [128, 120, 184]],
  [CheckIcon, [132, 136, 208]],
  [FilmSlateIcon, [128, 128, 240]],
  [GameControllerIcon, [128, 128, 248]],
  [HardDrivesIcon, [128, 128, 200]],
  [NetworkIcon, [128, 124, 232]],
  [PauseIcon, [128, 128, 192, "fill"]],
  [PlayIcon, [152, 128, 208, "fill"]],
  [PlugsIcon, [128, 128, 232]],
  [PowerIcon, [128, 132, 200]],
  [ScalesIcon, [128, 128, 232]],
  [SlidersHorizontalIcon, [128, 128, 200]],
  [SlidersIcon, [128, 128, 216]],
  [SpeakerHighIcon, [132, 128, 240]],
  [SpeakerSlashIcon, [132, 128, 240]],
  [SquareIcon, [128, 128, 200]],
  [StopIcon, [128, 128, 176, "fill"]],
  [TimerIcon, [128, 120, 232]],
  [WarningCircleIcon, [128, 128, 216]],
  [WaveformIcon, [128, 128, 216]],
  [WifiHighIcon, [128, 132, 232]],
  [WifiSlashIcon, [128, 128, 232]],
]);

function ControlIcon({ icon: Icon, size, className }) {
  const [x, y, extent, weight = "bold"] = controlGlyphs.get(Icon);
  const frame = extent / 0.82;
  return (
    <Icon
      aria-hidden="true"
      className={className}
      size={size}
      weight={weight}
      viewBox={`${x - frame / 2} ${y - frame / 2} ${frame} ${frame}`}
    />
  );
}

function Primary({
  icon: Icon,
  children,
  onClick,
  danger = false,
  secondary = false,
  disabled = false,
}) {
  return (
    <button
      className={`primary ${danger ? "danger" : secondary ? "secondary" : ""}`}
      onClick={onClick}
      disabled={disabled}
    >
      <span className="button-content">
        {Icon && <ControlIcon icon={Icon} size={33} />}
        <span className="button-label">{children}</span>
      </span>
    </button>
  );
}

function Row({
  icon: Icon,
  children,
  value,
  tint = "mint",
  onClick,
  detail,
  compact = false,
  iconSize = compact ? 24 : 32,
  pressed,
}) {
  const Tag = onClick ? "button" : "div";
  return (
    <Tag
      className={`row ${compact ? "compact" : ""} ${onClick ? "action" : ""}`}
      onClick={onClick}
      aria-pressed={pressed}
    >
      {Icon && (
        <span className={`row-icon ${tint}`}>
          <ControlIcon icon={Icon} size={iconSize} />
        </span>
      )}
      {children && (
        <span className="row-label">
          {children}
          {detail && <small>{detail}</small>}
        </span>
      )}
      {value != null && <span className="row-value">{value}</span>}
      {onClick && value == null && (
        <ControlIcon icon={CaretRightIcon} className="row-chevron" size={21} />
      )}
    </Tag>
  );
}

function Hero({ icon: Icon, className = "" }) {
  return (
    <div className={`hero ${className}`}>
      <DotField />
      <Icon size={133} weight="bold" aria-hidden="true" />
    </div>
  );
}

function Gauge({ label, value, segmented = false }) {
  return (
    <div className="gauge">
      <b>{label}</b>
      <div
        className={`ring ${segmented ? "segmented" : ""}`}
        style={{ "--value": `${value}%` }}
      >
        <strong>{value}%</strong>
      </div>
    </div>
  );
}

function formatTime(total) {
  return `${Math.floor(total / 60)
    .toString()
    .padStart(2, "0")}:${(total % 60).toString().padStart(2, "0")}`;
}

function clipDuration(clip) {
  const [minutes, seconds] = clip.time.split(":").map(Number);
  return minutes * 60 + seconds;
}

function TaskTile({ icon, size = 66 }) {
  return (
    <span className="task-tile">
      <ControlIcon icon={icon} size={size} />
    </span>
  );
}

function Pairing({ initialCode, issueCode, visible }) {
  const [codes, setCodes] = useState({ current: initialCode, previous: null });

  const refresh = useCallback(() => {
    const current = issueCode();
    setCodes((old) => ({ current, previous: old.current }));
  }, [issueCode]);

  useEffect(() => {
    if (!visible) return;
    const renewal = setTimeout(refresh, 300000);
    return () => clearTimeout(renewal);
  }, [visible, codes.current, refresh]);

  return (
    <>
      <div className="pairing-body">
        <div className="pairing-code">
          <h2>配对码</h2>
          <div className="code" role="status" aria-label={codes.current}>
            {[...codes.current].map((char, i) => (
              <b key={i}>
                {codes.previous && (
                  <span
                    key={codes.previous + "-out"}
                    className="code-out"
                    aria-hidden="true"
                  >
                    {codes.previous[i]}
                  </span>
                )}
                <span
                  key={codes.current}
                  className="code-in"
                  aria-hidden="true"
                >
                  {char}
                </span>
              </b>
            ))}
          </div>
        </div>
      </div>
      <footer className="page-footer pairing-controls">
        <Row icon={NetworkIcon} compact iconSize={31} value={deviceIp} />
        <Primary icon={ArrowClockwiseIcon} onClick={refresh}>
          刷新
        </Primary>
      </footer>
    </>
  );
}

function StatusIcons({ network }) {
  return (
    <span className="status-top" aria-hidden="true">
      <ControlIcon icon={NetworkIcon} size={32} />
      <ControlIcon
        icon={network ? WifiHighIcon : WifiSlashIcon}
        size={32}
        className={network ? undefined : "offline"}
      />
      <span className="camera">
        <ControlIcon icon={CameraIcon} size={32} />
        <b>3</b>
      </span>
      <span className="bus">
        <b>CAN0</b>
        <b>CAN1</b>
        <b>CAN2</b>
      </span>
    </span>
  );
}

function sessionItem(session) {
  if (session.kind === "launch") return session.data;
  const [, title, , icon] = cards.find(([key]) => key === session.kind);
  return { title: session.data?.name || title, icon };
}

function ReplacedContent({ running, children }) {
  return (
    <div className="replaced-content">
      <div className="replaced-panel" data-visible={!running} inert={running ? "" : undefined}>
        {children[0]}
      </div>
      <div className="replaced-panel" data-visible={running} inert={!running ? "" : undefined}>
        {children[1]}
      </div>
    </div>
  );
}

export function App() {
  const [scale, setScale] = useState(1);
  const [stack, setStack] = useState([{ key: "home", id: 0 }]);
  const [outgoing, setOutgoing] = useState(null);
  const [direction, setDirection] = useState("nav-forward");
  const [boot, setBoot] = useState(true);
  const [homeArrival, setHomeArrival] = useState(false);
  const finishBoot = useCallback(() => {
    setHomeArrival(true);
    setBoot(false);
  }, []);
  const [fault, setFault] = useState(
    new URLSearchParams(location.search).get("state") === "error",
  );
  const [mode, setMode] = useState("MOCAP");
  const [active, setActive] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [clipList, setClipList] = useState(sessions);
  const [network, setNetwork] = useState("");
  const [target, setTarget] = useState("");
  const [password, setPassword] = useState("");
  const [sound, setSound] = useState(true);
  const [volume, setVolume] = useState(70);
  const [expandedGroups, setExpandedGroups] = useState({});
  const [shadeOpen, setShadeOpen] = useState(false);
  const pairingIndex = useRef(0);
  const issueCode = useCallback(
    () => pairCodes[pairingIndex.current++ % pairCodes.length],
    [],
  );
  const [motor, setMotor] = useState("0x01");
  const [rate, setRate] = useState("5 Mbps");
  const [notice, setNotice] = useState("");
  const cursor = useRef(null);
  const carousel = useRef(0);
  const serial = useRef(0);
  const navigationTimer = useRef(0);
  const noticeTimer = useRef(0);
  const connectTimer = useRef(0);
  const clickAudio = useRef(null);
  const route = stack.at(-1);

  useEffect(() => {
    const resize = () =>
      setScale(
        Math.min(1.16, (innerWidth - 26) / width, (innerHeight - 28) / height),
      );
    resize();
    window.addEventListener("resize", resize);
    return () => {
      window.removeEventListener("resize", resize);
      clearTimeout(navigationTimer.current);
      clearTimeout(noticeTimer.current);
      clearTimeout(connectTimer.current);
    };
  }, []);

  useEffect(() => {
    if (!active || paused) return;
    const timer = setInterval(() => setElapsed((seconds) => seconds + 1), 1000);
    return () => clearInterval(timer);
  }, [active, paused]);

  function navigate(next, backwards = false) {
    setHomeArrival(false);
    setShadeOpen(false);
    setDirection(backwards ? "nav-back" : "nav-forward");
    setOutgoing({ ...route, session: active, elapsed, paused });
    setStack(next);
    clearTimeout(navigationTimer.current);
    navigationTimer.current = setTimeout(() => setOutgoing(null), 335);
  }

  function push(key, data) {
    navigate([...stack, { key, data, id: ++serial.current }]);
  }

  function replace(key, data) {
    navigate([...stack.slice(0, -1), { key, data, id: ++serial.current }]);
  }

  function back() {
    if (stack.length > 1 && route.key !== "waiting" && route.key !== "off")
      navigate(stack.slice(0, -1), true);
  }

  function toast(message) {
    setNotice(message);
    clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 1800);
  }

  function begin(kind, data) {
    if (active) {
      resume();
      toast("当前已有运行会话");
      return;
    }
    setActive({ kind, data, mode });
    setElapsed(0);
    setPaused(false);
    if (kind === "launch") push("run");
  }

  function resume() {
    if (!active) return;
    const key = active.kind === "launch" ? "run" : active.kind;
    const data = active.kind === "replay" ? active.data : undefined;
    if (route.key === key) {
      setShadeOpen(false);
    } else if (route.key === "stop") {
      if (stack.at(-2)?.key === key) back();
      else replace(key, data);
    } else {
      push(key, data);
    }
  }

  function finish() {
    if (active?.kind === "record") {
      setClipList((clips) => [
        {
          name: `遥操录制 ${String(clips.length + 1).padStart(2, "0")}`,
          date: new Intl.DateTimeFormat("zh-CN", {
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          })
            .format(new Date())
            .replace("/", "-"),
          time: formatTime(elapsed),
        },
        ...clips,
      ]);
    }
    const preceding = stack.at(-2);
    const depth = preceding?.key === "run" ? 2 : 1;
    setActive(null);
    setPaused(false);
    navigate(
      stack
        .slice(0, Math.max(1, stack.length - depth))
        .filter((page) => page.key !== "run" && page.key !== "stop"),
      true,
    );
  }

  useEffect(() => {
    if (active?.kind !== "replay") return;
    if (elapsed < clipDuration(active.data)) return;
    if (route.key === "stop") navigate(stack.slice(0, -1), true);
    setActive(null);
    setPaused(false);
  }, [active, elapsed, route.key]);

  function chooseNetwork(ssid) {
    setTarget(ssid);
    setPassword("");
    push("password");
  }

  function connect() {
    const base = stack.slice(0, -1);
    const waiting = { key: "waiting", id: ++serial.current };
    navigate([...base, waiting]);
    clearTimeout(connectTimer.current);
    connectTimer.current = setTimeout(() => {
      setNetwork(target.trim());
      setOutgoing(waiting);
      setStack([...base, { key: "joined", id: ++serial.current }]);
      clearTimeout(navigationTimer.current);
      navigationTimer.current = setTimeout(() => setOutgoing(null), 335);
    }, 1050);
  }

  function previewTone(level) {
    if (!level) return;
    const context = (clickAudio.current ??= new AudioContext());
    const tone = context.createOscillator();
    const gain = context.createGain();
    tone.type = "sine";
    tone.frequency.setValueAtTime(740, context.currentTime);
    tone.frequency.exponentialRampToValueAtTime(
      985,
      context.currentTime + 0.14,
    );
    gain.gain.setValueAtTime(level / 2100, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.36);
    tone.connect(gain).connect(context.destination);
    tone.start();
    tone.stop(context.currentTime + 0.38);
  }

  function moveCursor(event) {
    if (event.pointerType === "touch") return;
    cursor.current.hidden = false;
    cursor.current.style.transform = `translate3d(${event.clientX}px,${event.clientY}px,0)`;
  }

  function pageContent(page, leaving) {
    const { key, data } = page;
    const session = leaving ? page.session : active;
    const duration = leaving ? page.elapsed : elapsed;
    const isPaused = leaving ? page.paused : paused;
    const title =
      key === "run"
        ? session?.kind === "launch"
          ? [session.data.title]
          : titles[session?.kind] || ["会话", "SESSION"]
        : key === "launch"
          ? [data.title]
          : titles[key];
    const backButton = (
      <button className="back" onClick={back} aria-label="返回">
        <ControlIcon icon={CaretLeftIcon} size={38} />
      </button>
    );
    const head = title && (
      <header className="page-head">
        {key !== "waiting" && key !== "off" && backButton}
        <h1>
          <span>{title[0]}</span>
          {title[1] && <em>{title[1]}</em>}
        </h1>
      </header>
    );
    const list = (children, footer, label = title?.[0]) => (
      <>
        <TouchSurface
          label={label}
          className={`page-list ${footer ? "has-footer" : ""}`}
        >
          {children}
        </TouchSurface>
        {footer && <footer className="page-footer">{footer}</footer>}
      </>
    );
    const sessionMode = (
      <div className="segment" aria-label="输入模式">
        {["MOCAP", "VR"].map((item) => (
          <button
            aria-pressed={mode === item}
            key={item}
            onClick={() => setMode(item)}
          >
            <span className="button-label">{item}</span>
          </button>
        ))}
      </div>
    );
    const task = (icon, isRunning = false) => (
      <div className="task-body">
        <div className="task-readout">
          <TaskTile icon={icon} />
          <time className={isRunning ? "running" : ""}>
            {formatTime(isRunning ? duration : 0)}
          </time>
        </div>
        <Primary
          icon={isRunning ? StopIcon : PlayIcon}
          danger={isRunning}
          onClick={() => (isRunning ? push("stop") : begin("launch", data))}
        >
          {isRunning ? "停止" : "启动"}
        </Primary>
      </div>
    );

    switch (key) {
      case "home": {
        const statusText = fault ? "ERROR" : session ? "RUN" : "READY";
        return (
          <>
            <div className="status">
              <button
                className="status-overview"
                aria-label={`系统状态 ${statusText}`}
                onClick={() => push("system")}
              >
                <StatusIcons network={network} />
                <span className="status-board">
                  <DotField text={statusText} status />
                </span>
              </button>
              {session && (
                <div className="status-actions">
                  <button
                    className="status-action"
                    aria-label="返回运行会话"
                    onClick={resume}
                  >
                    <ControlIcon icon={CaretRightIcon} size={31} />
                  </button>
                  <button
                    className="status-action stop-shortcut"
                    aria-label="停止会话"
                    onClick={() => push("stop")}
                  >
                    <ControlIcon icon={StopIcon} size={29} />
                  </button>
                </div>
              )}
            </div>
            <TouchSurface
              axis="x"
              step={197}
              memory={carousel}
              className="carousel"
              label="主菜单，左右滑动"
            >
              {cards.map(([id, cn, en, Icon], index) => (
                <button
                  className="card"
                  key={id}
                  style={{ "--order": index }}
                  onClick={() => push(id)}
                >
                  <span className="card-art">
                    {id === "record" ? (
                      <RecordMark size={133} />
                    ) : (
                      <Icon size={135} weight="regular" aria-hidden="true" />
                    )}
                  </span>
                  <span className="card-name">
                    <b>{cn}</b>
                    <strong>{en}</strong>
                  </span>
                </button>
              ))}
            </TouchSurface>
          </>
        );
      }
      case "system":
        return (
          <>
            {head}
            {list(
              <>
                <div className="gauges">
                  <Gauge label="CPU" value={75} />
                  <Gauge label="MEM" value={30} segmented />
                </div>
                <Row icon={NetworkIcon} iconSize={37} value={deviceIp} compact>
                  IP
                </Row>
                <Row
                  icon={network ? WifiHighIcon : WifiSlashIcon}
                  iconSize={37}
                  value={network || "未连接"}
                  compact
                  onClick={() => push("wifi")}
                >
                  WiFi
                </Row>
                <Row icon={CameraIcon} iconSize={37} value="3 / 3" compact>
                  相机
                </Row>
                <Row icon={BatteryHighIcon} iconSize={37} value="82%" compact>
                  电池
                </Row>
                <Row icon={HardDrivesIcon} iconSize={37} value="46 °C" compact>
                  主控温度
                </Row>
                <Row icon={TimerIcon} iconSize={37} value="100 Hz" compact>
                  控制频率
                </Row>
                {fault && (
                  <Row
                    icon={WarningCircleIcon}
                    iconSize={37}
                    tint="red"
                    value="恢复"
                    compact
                    onClick={() => {
                      setFault(false);
                      toast("故障已清除");
                    }}
                  >
                    系统故障
                  </Row>
                )}
              </>,
            )}
          </>
        );
      case "record":
      case "teleop": {
        const running = session?.kind === key;
        const record = key === "record";
        return (
          <>
            <header className="page-head session-head">
              {backButton}
              <h1>
                <span>{title[0]}</span>
                <em>{title[1]}</em>
              </h1>
              <span className="session-art" aria-hidden="true">
                {record ? (
                  <RecordMark size={166} />
                ) : (
                  <GameControllerIcon
                    size={163}
                    weight="regular"
                    className="teleop-mark"
                  />
                )}
              </span>
            </header>
            <footer className="page-footer session-controls">
              <ReplacedContent running={running}>
                <div className="segment-slot">{sessionMode}</div>
                <div className="session-counter">
                  <span className={record ? "recording" : ""}>
                    {record ? "REC" : "RUN"}
                  </span>
                  <time>{formatTime(running ? duration : 0)}</time>
                </div>
              </ReplacedContent>
              <ReplacedContent running={running}>
                <Primary icon={PlayIcon} onClick={() => begin(key)}>
                  启动
                </Primary>
                <Primary icon={StopIcon} danger onClick={() => push("stop")}>
                  停止
                </Primary>
              </ReplacedContent>
            </footer>
          </>
        );
      }
      case "replay": {
        const running = session?.kind === "replay";
        const clip = running ? session.data : data;
        const chooseClip = (item) =>
          setStack((current) =>
            current.map((entry) =>
              entry.id === page.id ? { ...entry, data: item } : entry,
            ),
          );
        const length = clip ? clipDuration(clip) : 0;
        const progress = length ? Math.min(1, duration / length) : 0;
        return (
          <>
            {head}
            <div className="replay-content">
              <ReplacedContent running={running}>
                <div className="replay-browser">
                  <TouchSurface className="replay-list" label="录制列表">
                    {clipList.map((item) => (
                      <Row
                        key={item.name}
                        icon={PlayIcon}
                        value={item.time}
                        detail={item.date}
                        pressed={data?.name === item.name}
                        onClick={() => chooseClip(item)}
                      >
                        {item.name}
                      </Row>
                    ))}
                  </TouchSurface>
                  <Primary
                    icon={PlayIcon}
                    disabled={!data}
                    onClick={() => begin("replay", data)}
                  >
                    开始回放
                  </Primary>
                </div>
                <div className="replay-running">
                  <Row
                    icon={FilmSlateIcon}
                    value={clip?.time}
                    detail={clip?.date}
                  >
                    {clip?.name}
                  </Row>
                  <div className="playback-progress">
                    <time>{formatTime(running ? duration : 0)}</time>
                    <div
                      className="playback-track"
                      role="progressbar"
                      aria-label="回放进度"
                      aria-valuenow={Math.round(progress * 100)}
                    >
                      <span style={{ scale: `${progress} 1` }} />
                    </div>
                  </div>
                  <div className="two-actions">
                    <Primary
                      icon={isPaused ? PlayIcon : PauseIcon}
                      secondary
                      onClick={() => setPaused(!paused)}
                    >
                      {isPaused ? "继续" : "暂停"}
                    </Primary>
                    <Primary
                      icon={StopIcon}
                      danger
                      onClick={() => push("stop")}
                    >
                      停止
                    </Primary>
                  </div>
                </div>
              </ReplacedContent>
            </div>
          </>
        );
      }
      case "apps":
        return (
          <>
            {head}
            {list(
              <>
                <button
                  className="playground-card"
                  onClick={() => push("playground", issueCode())}
                >
                  <span>
                    连接<strong>PLAYGROUND</strong>
                  </span>
                  <ControlIcon icon={PlugsIcon} size={70} />
                </button>
                {Object.entries(groups).map(([group, entries]) => {
                  const expanded = Boolean(expandedGroups[group]);
                  return (
                    <div key={group} className="app-group">
                      <button
                        className="group-card group-name"
                        aria-expanded={expanded}
                        aria-controls={`group-${page.id}-${group}`}
                        onClick={() =>
                          setExpandedGroups((current) => ({
                            ...current,
                            [group]: !current[group],
                          }))
                        }
                      >
                        <span className="group-title">
                          {groupNames[group]} <b>{entries.length}</b>
                        </span>
                        <span className="group-previews" aria-hidden="true">
                          {entries.map((item) => (
                            <span className="group-icon" key={item.title}>
                              <ControlIcon icon={item.icon} size={51} />
                            </span>
                          ))}
                        </span>
                        <span className="group-chevron" aria-hidden="true">
                          <ControlIcon icon={CaretUpIcon} size={37} />
                        </span>
                      </button>
                      <div
                        className="group-details"
                        id={`group-${page.id}-${group}`}
                        inert={!expanded ? "" : undefined}
                      >
                        <div className="group-rows">
                          {entries.map((item) => (
                            <Row
                              key={item.title}
                              icon={item.icon}
                              onClick={() => push("launch", item)}
                            >
                              {item.title}
                            </Row>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </>,
            )}
          </>
        );
      case "playground":
        return (
          <>
            {head}
            <Pairing
              initialCode={data}
              issueCode={issueCode}
              visible={!leaving}
            />
          </>
        );
      case "launch":
        return (
          <>
            {head}
            {task(data.icon)}
          </>
        );
      case "options":
        return (
          <>
            {head}
            {list(
              <div className="right-rows">
                <Row
                  icon={WifiHighIcon}
                  onClick={() => push("wifi")}
                  value="WiFi"
                />
                <Row
                  icon={SlidersIcon}
                  tint="gold"
                  onClick={() => push("configure")}
                  value="参数设置"
                />
                <Row
                  icon={sound ? SpeakerHighIcon : SpeakerSlashIcon}
                  onClick={() => push("sound")}
                  value="声音"
                />
                <Row
                  icon={PowerIcon}
                  tint="red"
                  onClick={() => push("power")}
                  value="关机"
                />
              </div>,
            )}
          </>
        );
      case "wifi":
        return (
          <>
            {head}
            <Hero
              icon={network ? WifiHighIcon : WifiSlashIcon}
              className="short"
            />
            <div className="operation-body">
              <Row
                icon={network ? CheckIcon : WifiSlashIcon}
                value={network ? "已连接" : "未连接"}
              >
                {network || "WiFi"}
              </Row>
              {network && <Row icon={NetworkIcon} value={deviceIp} compact />}
            </div>
            <footer className="page-footer">
              <Primary icon={WifiHighIcon} onClick={() => push("networks")}>
                {network ? "更改网络" : "选择网络"}
              </Primary>
            </footer>
          </>
        );
      case "networks":
        return (
          <>
            {head}
            {list(
              <>
                {networks.map((ssid) => (
                  <Row
                    icon={WifiHighIcon}
                    key={ssid}
                    value={ssid === network ? "已连接" : null}
                    onClick={() => chooseNetwork(ssid)}
                  >
                    {ssid}
                  </Row>
                ))}
                <Row
                  icon={SlidersHorizontalIcon}
                  onClick={() => chooseNetwork("")}
                >
                  手动输入网络
                </Row>
              </>,
            )}
          </>
        );
      case "password":
        return (
          <>
            {head}
            {list(
              <div className="fields">
                <label>
                  网络名称
                  <input
                    value={target}
                    onChange={(event) => setTarget(event.target.value)}
                    autoComplete="off"
                    maxLength={32}
                    placeholder="SSID"
                  />
                </label>
                <label>
                  WiFi 密码
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder="开放网络可留空"
                  />
                </label>
              </div>,
              <Primary
                icon={WifiHighIcon}
                disabled={!target.trim()}
                onClick={connect}
              >
                连接 WiFi
              </Primary>,
            )}
          </>
        );
      case "waiting":
      case "joined":
        return (
          <>
            {head}
            <Hero
              icon={key === "waiting" ? WifiHighIcon : CheckIcon}
              className={key === "waiting" ? "pulse" : ""}
            />
            <div className="operation-body">
              <Row icon={NetworkIcon} value={target} />
            </div>
            {key === "joined" && (
              <footer className="page-footer">
                <Primary
                  icon={CheckIcon}
                  onClick={() =>
                    navigate(
                      stack.slice(
                        0,
                        stack.findIndex(({ key }) => key === "wifi") + 1,
                      ),
                      true,
                    )
                  }
                >
                  完成
                </Primary>
              </footer>
            )}
          </>
        );
      case "configure":
        return (
          <>
            {head}
            {list(
              <>
                <Row icon={SlidersIcon} tint="gold" onClick={() => push("ids")}>
                  电机参数
                </Row>
                <Row icon={ScalesIcon} tint="gold" onClick={() => push("zero")}>
                  零点校准
                </Row>
              </>,
            )}
          </>
        );
      case "ids":
        return (
          <>
            {head}
            {list(
              <div className="fields">
                <label>
                  电机 ID
                  <select
                    value={motor}
                    onChange={(event) => setMotor(event.target.value)}
                  >
                    {["0x01", "0x02", "0x03", "0x04"].map((id) => (
                      <option key={id}>{id}</option>
                    ))}
                  </select>
                </label>
                <label>
                  CAN FD 波特率
                  <select
                    value={rate}
                    onChange={(event) => setRate(event.target.value)}
                  >
                    {["2 Mbps", "4 Mbps", "5 Mbps", "8 Mbps"].map((rate) => (
                      <option key={rate}>{rate}</option>
                    ))}
                  </select>
                </label>
              </div>,
              <Primary icon={CheckIcon} onClick={() => toast("参数已保存")}>
                保存参数
              </Primary>,
            )}
          </>
        );
      case "zero":
        return (
          <>
            {head}
            {list(
              ["腰部", "左臂", "右臂", "升降"].map((part) => (
                <Row
                  key={part}
                  icon={SlidersIcon}
                  tint="gold"
                  onClick={() => push("joint", part)}
                >
                  {part}
                </Row>
              )),
            )}
          </>
        );
      case "joint":
        return (
          <>
            {head}
            <Hero icon={ScalesIcon} className="short" />
            <div className="operation-body">
              <Row icon={SlidersIcon} tint="gold">
                {data}
              </Row>
              <p className="instruction">保持机构静止，确认当前位置。</p>
            </div>
            <footer className="page-footer">
              <Primary
                icon={CheckIcon}
                onClick={() => {
                  back();
                  toast("零点已保存");
                }}
              >
                确认零点
              </Primary>
            </footer>
          </>
        );
      case "sound":
        return (
          <>
            {head}
            <div className="sound-controls">
              <button
                className="sound-switch"
                role="switch"
                aria-checked={sound}
                onClick={() => {
                  setSound(!sound);
                  if (!sound) previewTone(volume);
                }}
              >
                音效
                <span aria-hidden="true">
                  <i />
                </span>
              </button>
              <label className="volume">
                音量
                <span
                  className="volume-track"
                  style={{ "--level": `${volume}%` }}
                >
                  <strong aria-hidden="true">{volume}%</strong>
                  <input
                    type="range"
                    min="0"
                    max="100"
                    value={volume}
                    aria-valuetext={`${volume}%`}
                    onChange={(event) => setVolume(Number(event.target.value))}
                    onPointerUp={(event) => {
                      if (sound) previewTone(Number(event.currentTarget.value));
                    }}
                  />
                </span>
              </label>
            </div>
          </>
        );
      case "power":
        return (
          <>
            {head}
            <Hero icon={PowerIcon} className="short red-hero" />
            <div className="operation-body">
              <p className="instruction centered">
                {active ? "请先结束正在运行的会话。" : "确认关闭设备？"}
              </p>
            </div>
            <footer className="page-footer">
              <Primary
                icon={PowerIcon}
                danger
                disabled={!!active}
                onClick={() => replace("off")}
              >
                确认关机
              </Primary>
            </footer>
          </>
        );
      case "stop": {
        if (!session) return null;
        const item = sessionItem(session);
        return (
          <div className="stop-body">
            <h1>
              <ControlIcon
                icon={SquareIcon}
                className="stop-outline"
                size={60}
              />
              结束会话？
            </h1>
            <div className="stop-summary">
              <TaskTile icon={item.icon} size={42} />
              <div>
                <b>{item.title}</b>
                <time>{formatTime(duration)}</time>
              </div>
            </div>
            <Primary icon={StopIcon} danger onClick={finish}>
              结束
            </Primary>
            <Primary secondary onClick={back}>
              取消
            </Primary>
          </div>
        );
      }
      case "off":
        return (
          <>
            {head}
            <Hero icon={PowerIcon} className="short" />
            <footer className="page-footer">
              <Primary
                icon={PowerIcon}
                onClick={() => {
                  navigate([{ key: "home", id: ++serial.current }], true);
                  setBoot(true);
                }}
              >
                重新启动预览
              </Primary>
            </footer>
          </>
        );
      case "run":
        return (
          session && (
            <>
              {head}
              {task(session.data.icon, true)}
            </>
          )
        );
      default:
        return null;
    }
  }

  const tinted = (key) =>
    [
      "home",
      "system",
      "playground",
      "teleop",
      "record",
      "replay",
      "wifi",
      "waiting",
      "joined",
      "run",
    ].includes(key);

  function renderPage(page, role) {
    const leaving = role === "leaving";
    const session = leaving ? page.session : active;
    return (
      <section
        key={page.id}
        className={`scene ${page.key} ${tinted(page.key) ? "tinted" : ""} ${page.key === "home" && session ? "status-running" : ""} ${page.key === "run" && session?.kind === "launch" ? "task-run" : ""} ${role} ${direction}`}
        aria-hidden={leaving || boot || undefined}
        inert={leaving || boot ? "" : undefined}
        data-page={page.key}
        data-booting={page.key === "home" && boot ? true : undefined}
        data-home-arrival={page.key === "home" && homeArrival ? true : undefined}
      >
        {pageContent(page, leaving)}
      </section>
    );
  }

  return (
    <main
      className="preview"
      aria-label="MetalBrew OS 触控预览"
      onPointerMove={moveCursor}
      onPointerEnter={moveCursor}
      onPointerLeave={() => {
        cursor.current.hidden = true;
        cursor.current.classList.remove("pressed");
      }}
      onPointerDown={(event) => {
        if (event.pointerType !== "touch") {
          moveCursor(event);
          cursor.current.classList.add("pressed");
        }
      }}
      onPointerUp={() => cursor.current.classList.remove("pressed")}
      onPointerCancel={() => cursor.current.classList.remove("pressed")}
    >
      <div
        className="device-slot"
        style={{ width: width * scale, height: height * scale }}
      >
        <div
          className={`device ${fault ? "fault" : ""} ${shadeOpen ? "shade-open" : ""}`}
          style={{ width, height, transform: `scale(${scale})` }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && !event.defaultPrevented) back();
          }}
        >
          <div className="device-stage" inert={shadeOpen ? "" : undefined}>
            {outgoing && renderPage(outgoing, "leaving")}
            {renderPage(route, outgoing ? "entering" : "current")}
          </div>
          <QuickShade
            available={route.key !== "home" && !boot}
            running={Boolean(active)}
            open={shadeOpen}
            onOpenChange={setShadeOpen}
          >
            <button
              className="quick-status"
              aria-label="系统状态"
              onClick={() =>
                route.key === "system" ? setShadeOpen(false) : push("system")
              }
            >
              <StatusIcons network={network} />
            </button>
            <div className="quick-content" data-running={Boolean(active)}>
              <div
                className="quick-session"
                data-running={Boolean(active)}
                inert={!active ? "" : undefined}
              >
                {active && (
                  <>
                    <div className="quick-session-info">
                      <TaskTile icon={sessionItem(active).icon} size={43} />
                      <strong>{sessionItem(active).title}</strong>
                      <div className="quick-session-time">
                        <b>{paused ? "PAUSE" : "RUN"}</b>
                        <time>{formatTime(elapsed)}</time>
                      </div>
                    </div>
                    <button
                      className="quick-action stop-shortcut"
                      aria-label="停止会话"
                      onClick={() =>
                        route.key === "stop"
                          ? setShadeOpen(false)
                          : push("stop")
                      }
                    >
                      <ControlIcon icon={StopIcon} size={30} />
                    </button>
                    <button
                      className="quick-action"
                      aria-label="返回运行会话"
                      onClick={resume}
                    >
                      <ControlIcon icon={CaretRightIcon} size={31} />
                    </button>
                  </>
                )}
              </div>
              <div
                className="quick-links"
                data-running={Boolean(active)}
                inert={Boolean(active) ? "" : undefined}
              >
                <span className="quick-ready" data-fault={fault}>
                  {fault ? "ERROR" : "READY"}
                </span>
                <button
                  className="quick-link"
                  onClick={() =>
                    route.key === "options"
                      ? setShadeOpen(false)
                      : push("options")
                  }
                >
                  <span className="button-content">
                    <ControlIcon icon={SlidersIcon} size={34} />
                    <span className="button-label">选项</span>
                  </span>
                  <ControlIcon
                    icon={CaretRightIcon}
                    className="quick-chevron"
                    size={30}
                  />
                </button>
              </div>
            </div>
          </QuickShade>
          <BootSplash active={boot} onComplete={finishBoot} />
          {notice && (
            <div className="toast" role="status">
              {notice}
            </div>
          )}
        </div>
      </div>
      <div className="cursor" ref={cursor} hidden aria-hidden="true">
        <i />
      </div>
    </main>
  );
}
