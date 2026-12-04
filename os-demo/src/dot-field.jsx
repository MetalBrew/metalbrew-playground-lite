import React, { useLayoutEffect, useRef } from "react";
import { stationGlyphs } from "./station-glyphs.js";

export function DotField({ text, status = false }) {
  const field = useRef(null);

  useLayoutEffect(() => {
    const canvas = field.current;
    const paint = () => {
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;

      const pitch = status ? Math.min(9.5, width / (text.length * 6 + 3)) : 9;
      const radius = status ? (3.25 / 9.5) * pitch : 2.9;
      const density = Math.max(2, window.devicePixelRatio || 1);
      canvas.width = Math.ceil(width * density);
      canvas.height = Math.ceil(height * density);
      const context = canvas.getContext("2d");
      context.setTransform(
        canvas.width / width,
        0,
        0,
        canvas.height / height,
        0,
        0,
      );
      context.fillStyle = getComputedStyle(canvas).color;

      const columns = Math.floor(width / pitch);
      const rows = status ? 7 : Math.floor(height / pitch);
      const firstX = (width - (columns - 1) * pitch) / 2;
      const firstY = (height - (rows - 1) * pitch) / 2;
      const letterStart = status ? 2 : 0;

      for (let row = 0; row < rows; row++) {
        for (let column = 0; column < columns; column++) {
          const x = firstX + column * pitch;
          const y = firstY + row * pitch;
          const letterColumn = column - letterStart;
          const glyph = text?.[Math.floor(letterColumn / 6)];
          const cell = letterColumn % 6;
          const lit =
            glyph && cell < 5 && stationGlyphs[glyph]?.[row] & (1 << cell);

          context.globalAlpha = lit ? 1 : status ? 0.19 : 0.12;
          context.beginPath();
          context.arc(x, y, radius, 0, Math.PI * 2);
          context.fill();
        }
      }
    };

    paint();
    const observer = new ResizeObserver(paint);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [text, status]);

  return <canvas ref={field} className="dot-field" aria-hidden="true" />;
}
