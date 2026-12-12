import React, { useLayoutEffect, useRef } from "react";
import wordmark from "../assets/metalbrew-wordmark.svg";

export function BootSplash({ active, onComplete }) {
  const stage = useRef(null);
  useLayoutEffect(() => {
    if (active) return animateBoot(stage.current, onComplete);
  }, [active, onComplete]);

  return (
    <div className={`splash ${active ? "shown" : ""}`} aria-hidden={!active}>
      <div className="boot-board" ref={stage} role="img" aria-label="MetalBrew OS 启动中">
        <canvas aria-hidden="true" />
        <div className="boot-lockup" aria-hidden="true">
          <svg className="boot-mark" viewBox="0 0 48 36" aria-hidden="true">
            <path d="M 0,4 L 8,4 L 8,14 C 8,15.757329 8.073273,17.52162 8.45241,19.2432 C 8.696382,20.351025 9.064016,21.435907 9.597611,22.438912 C 10.043295,23.276668 10.605012,24.052126 11.276443,24.723557 C 11.947874,25.394988 12.723332,25.956705 13.561088,26.402389 C 14.564093,26.935984 15.648975,27.303618 16.7568,27.54759 C 18.47838,27.926727 20.242671,28 22,28 C 23.757329,28 25.52162,27.926727 27.2432,27.54759 C 28.351025,27.303618 29.435907,26.935984 30.438912,26.402389 C 31.276668,25.956705 32.052126,25.394988 32.723557,24.723557 C 33.394988,24.052126 33.956705,23.276668 34.402389,22.438912 C 34.935984,21.435907 35.303618,20.351025 35.54759,19.2432 C 35.926727,17.52162 36,15.757329 36,14 L 36,4 L 40,4 L 40,0 L 48,0 L 48,7 L 44,7 L 44,14 C 44,16.337849 43.864381,18.675196 43.360375,20.963779 C 42.960213,22.78083 42.339808,24.552122 41.465128,26.196267 C 40.648014,27.732206 39.611051,29.149772 38.380412,30.380412 C 37.149772,31.611051 35.732206,32.648014 34.196267,33.465128 C 32.552122,34.339808 30.78083,34.960213 28.963779,35.360375 C 26.675196,35.864381 24.337849,36 22,36 C 19.662151,36 17.324804,35.864381 15.036221,35.360375 C 13.21917,34.960213 11.447878,34.339808 9.803733,33.465128 C 8.267794,32.648014 6.850228,31.611051 5.619588,30.380412 C 4.388949,29.149772 3.351986,27.732206 2.534872,26.196267 C 1.660192,24.552122 1.039787,22.78083 0.639625,20.963779 C 0.135619,18.675196 0,16.337849 0,14 L 0,4 Z"/>
            <rect x="15" y="9" width="4" height="10" rx="2"/>
            <rect x="25" y="9" width="4" height="10" rx="2"/>
          </svg>
          <div className="boot-brand" aria-hidden="true">
            <img src={wordmark} alt="" />
            <span>OS</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function animateBoot(stage, onComplete) {
  const mint = "#19ffc3";
  const minimumBrightness = .18;
  const fillThreshold = .70;
  const ramp = ".,:`-;~+=*#%@";
  const canvas = stage.querySelector("canvas");
  const ctx = canvas.getContext("2d");
  const smile = stage.querySelector("svg");
  if (!ctx) {
    stage.parentElement.style.setProperty("--boot-surface-alpha", 0.141);
    stage.style.setProperty("--vector-reveal", 1);
    stage.style.setProperty("--brand-reveal", 1);
    const reveal = setTimeout(onComplete, 220);
    return () => clearTimeout(reveal);
  }
  const motion = matchMedia("(prefers-reduced-motion: reduce)");

  const columns = 46;
  let rows;
  const gatherAt = 1.10;
  const settledAt = 3.65;
  const finishAt = settledAt + .50;
  const end = finishAt + .54;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const smooth = (start, end, value) => {
    const u = clamp((value - start) / (end - start));
    return u * u * (3 - 2 * u);
  };
  const hash = (n) => {
    n = Math.imul(n ^ 0x51ed, 0x45d9f3b);
    n = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
  };
  const mix = (from, to, amount) => from + (to - from) * amount;
  let atlas, atlasBrush, atlasColor, atlasStep, glyphOrder, cells;
  let elapsed = 0;
  let previous = null;
  let frame = 0;
  let phase = "";
  let revealTimer = 0;
  let lastSurface = -1;
  let lastBrand = -1;
  let lastVector = -1;

  function makeAtlas(pitch) {
    atlasStep = Math.ceil(pitch);
    atlas = document.createElement("canvas");
    atlas.width = atlasStep * ramp.length;
    atlas.height = atlasStep;
    const brush = atlas.getContext("2d", { willReadFrequently: true });
    atlasBrush = brush;
    atlasColor = mint;
    brush.textAlign = "center";
    brush.textBaseline = "middle";
    brush.font = `600 ${atlasStep * 1.18}px monospace`;
    brush.fillStyle = mint;
    for (let i = 0; i < ramp.length; i++) {
      brush.save();
      brush.beginPath();
      brush.rect(i * atlasStep, 0, atlasStep, atlasStep);
      brush.clip();
      brush.fillText(ramp[i], (i + .5) * atlasStep, atlasStep * .54);
      brush.restore();
    }

    const pixels = brush.getImageData(0, 0, atlas.width, atlas.height).data;
    const coverage = Array(ramp.length).fill(0);
    for (let y = 0; y < atlasStep; y++) {
      for (let x = 0; x < atlas.width; x++) {
        coverage[Math.floor(x / atlasStep)] += pixels[(y * atlas.width + x) * 4 + 3];
      }
    }
    glyphOrder = coverage.map((_, index) => index).sort((a, b) => coverage[a] - coverage[b]);
  }

  function resize() {
    const board = canvas.getBoundingClientRect();
    if (!board.width || !board.height) return;
    const density = Math.min(devicePixelRatio || 1, 2.5);
    const width = Math.round(board.width * density);
    const height = Math.round(board.height * density);
    if (cells && canvas.width === width && canvas.height === height) return;
    canvas.width = width;
    canvas.height = height;
    const pitchX = width / columns;
    rows = Math.round(height / pitchX);
    const pitchY = height / rows;
    const xEdges = Array.from({ length: columns + 1 }, (_, index) => Math.round(index * pitchX));
    const yEdges = Array.from({ length: rows + 1 }, (_, index) => Math.round(index * pitchY));

    cells = Array.from({ length: columns * rows }, (_, id) => {
      const col = id % columns;
      const row = Math.floor(id / columns);
      const x = (col + .5) / columns;
      const y = .5 + ((row + .5) * pitchY - height / 2) / width;
      return {
        x, y, salt: hash(id + 4519),
        left: xEdges[col], top: yEdges[row], width: xEdges[col + 1] - xEdges[col], height: yEdges[row + 1] - yEdges[row],
        edge: smooth(.012, .12, Math.min(x, 1 - x, (row + .5) / columns, (rows - row - .5) / columns)),
      };
    });

    makeAtlas(pitchX);
    sampleLogo(board);
    draw();
  }

  function sampleLogo(board) {
    const layer = document.createElement("canvas");
    const resolution = 6;
    layer.width = columns * resolution;
    layer.height = rows * resolution;
    const brush = layer.getContext("2d", { willReadFrequently: true });
    const bounds = smile.getBoundingClientRect();
    const unitX = layer.width / board.width;
    const unitY = layer.height / board.height;
    const viewBox = smile.viewBox.baseVal;
    brush.translate((bounds.left - board.left) * unitX, (bounds.top - board.top) * unitY);
    brush.scale(bounds.width * unitX / viewBox.width, bounds.height * unitY / viewBox.height);
    brush.fill(new Path2D(smile.querySelector("path").getAttribute("d")));
    for (const eye of smile.querySelectorAll("rect")) {
      const [x, y, width, height, radius] = ["x", "y", "width", "height", "rx"].map((name) => Number(eye.getAttribute(name)));
      brush.beginPath();
      brush.roundRect(x, y, width, height, radius);
      brush.fill();
    }
    const pixels = brush.getImageData(0, 0, layer.width, layer.height).data;
    for (let i = 0; i < cells.length; i++) {
      const x = i % columns * resolution;
      const y = Math.floor(i / columns) * resolution;
      let sum = 0;
      for (let dy = 0; dy < resolution; dy++) {
        for (let dx = 0; dx < resolution; dx++) {
          sum += pixels[((y + dy) * layer.width + x + dx) * 4 + 3];
        }
      }
      cells[i].logo = smooth(.10, .91, sum / (255 * resolution * resolution));
    }

    const shape = cells.filter(cell => cell.logo > .42);
    const distances = cells.map(cell =>
      Math.sqrt(shape.reduce((nearest, target) =>
        Math.min(nearest, (target.x - cell.x) ** 2 + (target.y - cell.y) ** 2), Infinity)),
    );
    const at = (col, row) => distances[
      Math.max(0, Math.min(rows - 1, row)) * columns + Math.max(0, Math.min(columns - 1, col))
    ];
    for (let i = 0; i < cells.length; i++) {
      const col = i % columns;
      const row = Math.floor(i / columns);
      const cell = cells[i];
      const gradientX = at(col + 2, row) - at(col - 2, row);
      const gradientY = at(col, row + 2) - at(col, row - 2);
      const length = Math.hypot(gradientX, gradientY);
      const reach = .12 * (1 - smooth(.17, .53, distances[i]));
      cell.pullX = reach * gradientX / Math.max(length, .046);
      cell.pullY = reach * gradientY / Math.max(length, .046);
      cell.distance = distances[i];
      cell.arrival = .08 + .29 * Math.hypot(cell.x - .48, cell.y - .55) + .09 * cell.salt;
    }
  }

  function densityAt(x, y, salt, tick, spread) {
    const u = (x - .475 - .056 * Math.sin(.67 * tick)) * 1.02;
    const v = (y - .457 - .047 * Math.cos(.59 * tick)) * 1.15;
    const twist = .029 * Math.sin(17 * (u + v) + tick * 3.1);
    const a = u + .073 * Math.sin(v * 13.5 - 1.22 * tick) + .027 * Math.sin(v * 28 + .8 * tick) + twist;
    const b = v + .075 * Math.sin(u * 11.5 + 1.07 * tick) - twist;
    const radius = Math.hypot(a, b);
    const angle = Math.atan2(b, a);
    const ripple = .5 + .5 * Math.sin(41 * radius - 3 * angle - 2.9 * tick + 1.28 * Math.sin(3 * angle + tick));
    const inner = smooth(.025, .16, radius) * (1 - smooth(.27, .52, radius));
    const fold = .50 + .50 * Math.sin(3 * angle + 24 * radius + 1.43 * tick);
    const qx = u - .20 + .035 * Math.sin(tick);
    const qy = v + .138 + .028 * Math.cos(.8 * tick);
    const secondRadius = Math.hypot(qx, qy);
    const secondAngle = Math.atan2(qy, qx);
    const eddy = (.5 + .5 * Math.sin(secondRadius * 62 + 2 * secondAngle + 4.3 * tick))
      * (1 - smooth(.042, .235, secondRadius)) * smooth(.012, .083, secondRadius);
    const ribbons = Math.pow(ripple, 2.4 + .9 * spread) * inner * (.29 + .65 * fold);
    const grain = .5 + .5 * Math.sin(x * 61 + y * 47 + 8 * salt - tick * 3.4 + angle);
    const wake = smooth(.54, .94, grain) * inner * (.11 + .16 * fold);
    const texture = .08 + .19 * inner * fold + grain * (.13 + .12 * ribbons) + wake;
    return clamp(ribbons + eddy * (.67 - .16 * spread) + texture * (1 - spread));
  }

  function drawField(gather, surface, vector) {
    const pull = smooth(0, .90, gather);
    const spread = smooth(.15, .88, gather);
    const white = smooth(.24, .86, gather);
    const color = white ? `rgb(${Math.round(25 + 230 * white)}, 255, ${Math.round(195 + 60 * white)})` : mint;
    if (atlasColor !== color) {
      atlasBrush.globalCompositeOperation = "source-in";
      atlasBrush.fillStyle = color;
      atlasBrush.fillRect(0, 0, atlas.width, atlas.height);
      atlasBrush.globalCompositeOperation = "source-over";
      atlasColor = color;
    }
    ctx.fillStyle = color;
    const ascii = 1 - vector ** 4;
    const entrance = smooth(0, .64, elapsed);

    for (const cell of cells) {
      const { x, y, salt, edge, distance, arrival, logo, left, top, width, height } = cell;
      const field = densityAt(x + cell.pullX * pull, y + cell.pullY * pull, salt, elapsed, spread);
      const openFlow = Math.max(minimumBrightness, field * (.72 + .28 * edge));
      const channel = 1 - smooth(.018, .23, distance);
      const trail = (.31 + .53 * channel) * smooth(.09, .84, field) * edge;
      const ambient = mix(openFlow, trail, spread) * (1 - surface);

      const capture = smooth(arrival, .98, gather);
      const charge = clamp(capture + 1.75 * (field - .29) * capture * (1 - capture));
      const fringe = .20 * channel * field * (1 - logo) * (1 - smooth(.77, 1, gather));
      const coverage = clamp(logo * charge + fringe * charge);
      const shimmer = .5 + .5 * Math.sin(29 * salt - 2.6 * Math.min(elapsed, settledAt));
      const brightness = mix(ambient, .875 + .05 * field + .04 * shimmer, coverage);
      const fill = smooth(fillThreshold, .98, brightness) * ascii;
      if (fill) {
        ctx.globalAlpha = fill * entrance;
        ctx.fillRect(left, top, width, height);
      }

      const ink = mix(ambient, .59 + .22 * shimmer + .11 * field, coverage) * ascii;
      if (ink < .005) continue;
      const density = ink - .22 * coverage * ascii * (1 - shimmer);
      const rank = Math.round(clamp((density + .042 * (salt - .5)) / fillThreshold) * (glyphOrder.length - 1));
      ctx.globalAlpha = ink * entrance;
      ctx.drawImage(atlas, glyphOrder[rank] * atlasStep, 0, atlasStep, atlasStep, left, top, width, height);
    }
    ctx.globalAlpha = 1;
  }

  function draw() {
    if (!cells) return;
    const gather = clamp((elapsed - gatherAt) / (settledAt - gatherAt));
    const surface = smooth(finishAt, finishAt + .20, elapsed);
    const vector = smooth(finishAt + .11, finishAt + .42, elapsed);
    const brandReveal = smooth(finishAt + .26, end, elapsed);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (vector < 1) drawField(gather, surface, vector);

    const nextPhase = elapsed >= end ? "complete"
      : elapsed >= finishAt ? "finish"
      : elapsed >= settledAt ? "hold"
      : elapsed >= gatherAt ? "logo" : "loading";
    if (nextPhase !== phase) {
      phase = nextPhase;
      stage.dataset.phase = phase;
    }
    if (surface !== lastSurface) {
      lastSurface = surface;
      stage.parentElement.style.setProperty("--boot-surface-alpha", 0.086 + 0.055 * surface);
    }
    if (vector !== lastVector) {
      lastVector = vector;
      stage.style.setProperty("--vector-reveal", vector);
    }
    if (brandReveal !== lastBrand) {
      lastBrand = brandReveal;
      stage.style.setProperty("--brand-reveal", brandReveal);
    }
  }

  function animate(now) {
    frame = 0;
    if (previous !== null) elapsed = Math.min(end, elapsed + (now - previous) / 1000);
    previous = now;
    draw();
    scheduleFrame();
  }

  function scheduleFrame() {
    if (document.hidden) return;
    if (elapsed >= end) {
      if (!revealTimer) revealTimer = setTimeout(onComplete, 220);
    } else if (!frame) {
      frame = requestAnimationFrame(animate);
    }
  }

  function syncVisibility() {
    previous = null;
    cancelAnimationFrame(frame);
    clearTimeout(revealTimer);
    frame = 0;
    revealTimer = 0;
    scheduleFrame();
  }

  function finishWithReducedMotion() {
    if (!motion.matches) return;
    elapsed = end;
    draw();
    syncVisibility();
  }

  if (motion.matches) elapsed = end;
  resize();
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  motion.addEventListener("change", finishWithReducedMotion);
  document.addEventListener("visibilitychange", syncVisibility);
  scheduleFrame();
  return () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    clearTimeout(revealTimer);
    motion.removeEventListener("change", finishWithReducedMotion);
    document.removeEventListener("visibilitychange", syncVisibility);
  };
}
