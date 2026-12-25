let sequence = 0;

function ramp(from, to, top) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 100" preserveAspectRatio="none">
    <linearGradient id="g" x1="0" x2="0" y1="${top ? 1 : 0}" y2="${top ? 0 : 1}">
      <stop offset="${from}" stop-opacity="0"/><stop offset="${to}"/>
    </linearGradient><rect width="1" height="100" fill="url(#g)"/></svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

// A backdrop blur over transparent text leaves the sharp glyph underneath.
// Interpolate the source and its blur with complementary weights before the viewport fades.
function filterFor(viewport, layers, id) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', 0);
  svg.setAttribute('height', 0);
  svg.style.position = 'absolute';
  const passes = Array.from(layers, (layer, i) => {
    const style = getComputedStyle(layer);
    const radius = parseFloat(style.getPropertyValue('--radius'));
    const from = style.getPropertyValue('--from');
    const to = style.getPropertyValue('--to');
    const source = i ? 'pass' + i : 'SourceGraphic';
    return `<feImage href="${ramp(from, to, true)}" preserveAspectRatio="none" result="top"/>
      <feImage href="${ramp(from, to, false)}" preserveAspectRatio="none"/>
      <feComposite in2="top" operator="over" result="mask"/>
      <feGaussianBlur in="${source}" stdDeviation="${radius}"/>
      <feComposite in2="mask" operator="in" result="soft"/>
      <feComposite in="${source}" in2="mask" operator="out"/>
      <feComposite in2="soft" operator="arithmetic" k2="1" k3="1" result="pass${i + 1}"/>`;
  });
  svg.innerHTML = `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%">${passes.join('')}</filter>`;
  viewport.append(svg);
  return svg.querySelectorAll('feImage');
}

export function textEdges(list) {
  const viewport = list.parentElement;
  const [top, bottom] = [list.nextElementSibling, viewport.lastElementChild];
  const id = 'rua-edges-' + ++sequence;
  let masks;
  const resize = new ResizeObserver(() => {
    const head = top.offsetHeight;
    const tail = bottom.offsetHeight;
    if (!head && !tail) {
      list.style.removeProperty('--text-blur');
      return;
    }
    const y = list.clientHeight - tail;
    masks ??= filterFor(viewport, top.children, id);
    masks.forEach((mask, i) => {
      if (i % 2) mask.setAttribute('y', y);
      mask.setAttribute('height', i % 2 ? tail : head);
    });
    list.style.setProperty('--text-blur', 'url(#' + id + ')');
  });
  resize.observe(list);
  resize.observe(top);
  resize.observe(bottom);
}
