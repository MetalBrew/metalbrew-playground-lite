import { msg } from '../../locales/index.js';
export const demoIntro = msg.popcorn.demo;

export default `<h1>${msg.popcorn.title}</h1>
<p>${msg.popcorn.description}</p>
<p>${msg.popcorn.challenge}</p>
<h2>${msg.common.tryIt}</h2>
<ul>
<li>${msg.popcorn.angle}</li>
<li>${msg.popcorn.tilt}</li>
<li>${msg.popcorn.height}</li>
<li>${msg.popcorn.target}</li>
</ul>
<h2>${msg.common.tips}</h2>
<ul>
<li><strong>${msg.popcorn.shallow}</strong>${msg.popcorn.shallowHint}</li>
<li><strong>${msg.popcorn.upright}</strong>${msg.popcorn.uprightHint}</li>
<li><strong>${msg.popcorn.aim}</strong>${msg.popcorn.aimHint}</li>
</ul>
<h2>${msg.common.explore}</h2>
<p>${msg.popcorn.explore}</p>
<h2>${msg.common.how}</h2>
<p>${msg.popcorn.technology}</p>
<p>${msg.popcorn.backends}</p>
`;
