import { msg } from '../../locales/index.js';
export const demoIntro = msg.tabletop.demo;

export default `<h1>${msg.tabletop.title}</h1>
<p>${msg.tabletop.description}</p>
<h2>${msg.common.tryIt}</h2>
<ul>
<li>${msg.tabletop.wrist}</li>
<li>${msg.tabletop.coordinate}</li>
<li>${msg.tabletop.compare}</li>
<li>${msg.tabletop.carry}</li>
</ul>
<h2>${msg.common.tips}</h2>
<ul>
<li><strong>${msg.tabletop.align}</strong>${msg.tabletop.alignHint}</li>
<li><strong>${msg.tabletop.lift}</strong>${msg.tabletop.liftHint}</li>
<li><strong>${msg.tabletop.clearance}</strong>${msg.tabletop.clearanceHint}</li>
</ul>
<h2>${msg.common.explore}</h2>
<p>${msg.tabletop.exploreHint}</p>
<h2>${msg.common.how}</h2>
<p>${msg.tabletop.technology}</p>
`;
