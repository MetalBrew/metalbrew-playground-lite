import { Color } from 'three';

const shell = { color: 0xeeeae3, roughness: .48, metalness: 0 };
const motor = { color: 0x565b61, roughness: .72, metalness: .12 };
const waist = { color: 0x2c3036, roughness: .61, metalness: .06 };
const blue = { color: 0x264b93, roughness: .21, metalness: 0 };
const handBlack = { color: [0.02, 0.02, 0.02], roughness: .68, metalness: 0 };
const handSilver = { color: [0.64, 0.66, 0.69], roughness: .44, metalness: .67 };

const regions = {
  head_pitch_link: {
    finish: blue,
    distance: 'min(-p.x - 0.026, p.z - 0.038)',
  },
  waist_pitch_link: {
    finish: waist,
    distance: '0.10 - p.z',
  },
  shoulder_pitch_link: {
    finish: motor,
    distance: 'min(0.035 - length(p.xz), 0.028 - abs(p.y))',
  },
  shoulder_roll_link: {
    distance: '-0.111 - p.z',
  },
  shoulder_yaw_link: {
    finish: motor,
    distance: 'p.z + 0.011',
  },
  elbow_link: {
    finish: motor,
    distance: 'min(0.038 - length(p.xz), abs(p.y) - 0.033)',
  },
  wrist_roll_link: {
    distance: 'p.x - 0.106',
  },
};

const wholePart = {
  base_link: motor,
  waist_yaw_link: waist,
  waist_roll_link: waist,
  head_yaw_link: motor,
  wrist_yaw_link: motor,
};

function setFinish(material, finish) {
  if (Array.isArray(finish.color)) material.color.setRGB(...finish.color);
  else material.color.setHex(finish.color);
  material.roughness = finish.roughness;
  material.metalness = finish.metalness;
  return material;
}

function finishRegion(mesh, part, { finish, distance }) {
  const source = mesh.material;
  const material = setFinish(source.clone(), shell);
  const color = new Color();
  if (finish) color.setHex(finish.color);
  else color.copy(source.color);
  const transform = mesh.matrix.clone();
  material.customProgramCacheKey = () => part;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, {
      robotPartTransform: { value: transform },
      robotRegionColor: { value: color },
      robotRegionRoughness: { value: finish?.roughness ?? source.roughness },
      robotRegionMetalness: { value: finish?.metalness ?? source.metalness },
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        uniform mat4 robotPartTransform;
        varying vec3 vRobotPartPosition;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vRobotPartPosition = (robotPartTransform * vec4(position, 1.0)).xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vRobotPartPosition;
        uniform vec3 robotRegionColor;
        uniform float robotRegionRoughness;
        uniform float robotRegionMetalness;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
        vec3 p = vRobotPartPosition;
        float regionDistance = ${distance};
        float regionEdge = max(fwidth(regionDistance), 0.0003);
        float regionMix = smoothstep(-regionEdge, regionEdge, regionDistance);
        diffuseColor.rgb = mix(diffuseColor.rgb, robotRegionColor, regionMix);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, robotRegionRoughness, regionMix);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
        metalnessFactor = mix(metalnessFactor, robotRegionMetalness, regionMix);`);
  };
  return material;
}

export function robotMaterials(scene) {
  const parts = new Set();
  scene.traverse((object) => {
    if (object.userData.robot) parts.add(object.userData.name);
  });
  const semiLv1 = parts.has('waist_pitch_link') && parts.has('head_pitch_link');
  const cache = new Map();
  return (mesh) => {
    const { name, robot } = mesh.parent?.userData ?? {};
    const source = mesh.material;
    if (!robot || source?.name !== 'surface' || source.map || source.transparent) return;
    const hand = /^(?:left\/l_|right\/r_)(.+)$/.exec(name)?.[1];
    let finish;
    if (hand) {
      const cover = /^(mount|wrist)$|(?:_cover|_sensor_frame)$/.test(hand);
      finish = cover ? handBlack : handSilver;
    } else if (semiLv1 && source.color.r === source.color.g && source.color.g === source.color.b && source.color.r > 0) {
      const part = name.replace(/^(?:left|right)_/, '');
      if (Object.hasOwn(regions, part)) {
        mesh.material = finishRegion(mesh, part, regions[part]);
        return;
      }
      if (Object.hasOwn(wholePart, part)) finish = wholePart[part];
    }
    if (!finish) return;
    if (!cache.has(source)) cache.set(source, new Map());
    const finishes = cache.get(source);
    if (!finishes.has(finish)) finishes.set(finish, setFinish(source.clone(), finish));
    mesh.material = finishes.get(finish);
  };
}
