import { msg } from '../../locales/index.js';
export const demoIntro = msg.puzzle.demo;

export default `<h1>${msg.puzzle.title}</h1>
<p>${msg.puzzle.description}</p>
<p>${msg.puzzle.challenge}</p>
<h2>${msg.common.tryIt}</h2>
<ul>
<li>${msg.puzzle.place}</li>
<li>${msg.puzzle.rotate}</li>
<li>${msg.puzzle.compare}</li>
<li>${msg.puzzle.camera}</li>
</ul>
<h2>${msg.common.tips}</h2>
<ul>
<li><strong>${msg.puzzle.orientation}</strong>${msg.puzzle.orientationHint}</li>
<li><strong>${msg.puzzle.align}</strong>${msg.puzzle.alignHint}</li>
<li><strong>${msg.puzzle.settle}</strong>${msg.puzzle.settleHint}</li>
</ul>
<h2>${msg.common.explore}</h2>
<p>${msg.puzzle.explore}</p>
<h2>${msg.common.how}</h2>
<p>${msg.puzzle.technology}</p>
<p>${msg.puzzle.layouts}</p>
`;
