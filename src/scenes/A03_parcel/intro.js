import { msg } from '../../locales/index.js';
export const demoIntro = msg.parcels.demo;

export default `<h1>${msg.parcels.title}</h1>
<p>${msg.parcels.description}</p>
<p>${msg.parcels.materials}</p>
<h2>${msg.common.tryIt}</h2>
<ul>
<li>${msg.parcels.flip}</li>
<li>${msg.parcels.compare}</li>
<li>${msg.parcels.practice}</li>
<li>${msg.parcels.track}</li>
</ul>
<h2>${msg.common.tips}</h2>
<ul>
<li><strong>${msg.parcels.anticipate}</strong>${msg.parcels.anticipateHint}</li>
<li><strong>${msg.parcels.deform}</strong>${msg.parcels.deformHint}</li>
<li><strong>${msg.parcels.lift}</strong>${msg.parcels.liftHint}</li>
</ul>
<h2>${msg.common.explore}</h2>
<p>${msg.parcels.explore}</p>
<h2>${msg.common.how}</h2>
<p>${msg.parcels.technology}</p>
<p>${msg.parcels.return}</p>
`;
