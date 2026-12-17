import { msg } from '../../locales/index.js';
export const demoIntro = msg.engraving.demo;

export default `<h1>${msg.engraving.title}</h1>
<p>${msg.engraving.description}</p>
<h2>${msg.common.tryIt}</h2>
<ul>
<li>${msg.engraving.surfacePrefix}<strong>${msg.engraving.shapes}</strong>${msg.engraving.surfaceSuffix}</li>
<li>${msg.engraving.glyphPrefix} <strong>${msg.engraving.glyphs}</strong> ${msg.engraving.glyphSuffix}</li>
<li>${msg.engraving.openings}</li>
<li>${msg.engraving.startPrefix}<strong>${msg.engraving.start}</strong>${msg.engraving.startSuffix}</li>
</ul>
<h2>${msg.common.tips}</h2>
<ul>
<li><strong>${msg.engraving.tilt}</strong>${msg.engraving.tiltHint}</li>
<li><strong>${msg.engraving.outline}</strong>${msg.engraving.outlineHint}</li>
<li><strong>${msg.engraving.grooves}</strong>${msg.engraving.groovesHint}</li>
</ul>
<h2>${msg.common.explore}</h2>
<p>${msg.engraving.explore}</p>
<h2>${msg.common.how}</h2>
<p>${msg.engraving.technology}</p>
<p>${msg.engraving.simulation}</p>
`;
