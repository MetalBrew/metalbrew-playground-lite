import {
  AmbientLight, BoxGeometry, CircleGeometry, DirectionalLight, EdgesGeometry, FogExp2, GridHelper, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, MeshStandardMaterial, PerspectiveCamera, PlaneGeometry, Quaternion, RingGeometry, Scene, ShadowMaterial, Vector3, WebGLRenderer,
} from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createPoseAxes } from '../pose-axes.js';

export function createCubeScene(container) {
  const renderer = new WebGLRenderer({ alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  container.prepend(renderer.domElement);

  const scene = new Scene();
  scene.fog = new FogExp2('#101923', .079);
  const camera = new PerspectiveCamera(33, 1, .05, 85);
  const controls = new OrbitControls(camera, renderer.domElement);
  camera.position.set(3.1, 2.82, 4.65);
  controls.target.set(0, .64, 0);
  controls.minDistance = .45;
  controls.maxDistance = 30;
  controls.update();
  controls.saveState();
  const color = (value) => new MeshStandardMaterial({ color: value, roughness: .49, metalness: .19 });
  const geometry = new BoxGeometry(1.15, 1.15, 1.15);
  const cube = new Group();
  const body = new Mesh(geometry, ['#256458', '#17423f', '#78e9c1', '#225d56', '#3ba78d', '#20535b'].map(color));
  body.castShadow = true;
  cube.add(body);
  cube.add(new LineSegments(new EdgesGeometry(geometry), new LineBasicMaterial({ color: '#aeffe6', transparent: true, opacity: .66 })));

  const inlay = new MeshBasicMaterial({ color: '#e0fff4', transparent: true, opacity: .86 });
  const round = new CircleGeometry(.037, 18);
  for (const [x, y] of [[-.31, .30], [-.18, .30], [-.31, .17]]) {
    const dot = new Mesh(round, inlay);
    dot.position.set(x, y, .577);
    cube.add(dot);
  }
  const stripe = new Mesh(new PlaneGeometry(.48, .047), inlay);
  stripe.rotation.x = -Math.PI / 2;
  stripe.position.set(.04, .577, -.30);
  cube.add(stripe);
  scene.add(cube);

  const grid = new GridHelper(24, 48, '#48706b', '#344956');
  grid.material.transparent = true;
  grid.material.opacity = .62;
  scene.add(grid);
  const ground = new Mesh(new PlaneGeometry(26, 26), new ShadowMaterial({ color: '#030811', opacity: .42 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -.012;
  ground.receiveShadow = true;
  scene.add(ground);
  const homeRing = new Mesh(new RingGeometry(.93, .949, 80), new MeshBasicMaterial({ color: '#58b69b', transparent: true, opacity: .61 }));
  homeRing.rotation.x = -Math.PI / 2;
  homeRing.position.y = .007;
  scene.add(homeRing);
  const axes = createPoseAxes();
  axes.scale.setScalar(.29);
  axes.position.set(-1.23, .013, .68);
  scene.add(axes, new AmbientLight('#c3e7ff', 1.7));
  const light = new DirectionalLight('#c9ffed', 2.2);
  light.position.set(-2, 6, 4);
  light.castShadow = true;
  light.shadow.mapSize.set(1024, 1024);
  light.shadow.normalBias = .035;
  scene.add(light);

  let dirty = true;
  controls.addEventListener('change', () => { dirty = true; });
  let contextLost = false;
  const lastTranslation = new Vector3();
  const lastRotation = new Quaternion();
  const renderError = container.querySelector('#render-error');
  renderer.domElement.addEventListener('webglcontextlost', () => {
    contextLost = true;
    renderer.domElement.hidden = true;
    renderError.hidden = false;
  });
  renderer.domElement.addEventListener('webglcontextrestored', () => {
    contextLost = false;
    dirty = true;
    renderer.domElement.hidden = false;
    renderError.hidden = true;
  });
  function resize() {
    const { clientWidth: width, clientHeight: height } = container;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    dirty = true;
  }
  new ResizeObserver(resize).observe(container);
  resize();

  return {
    resetView() {
      controls.reset();
    },
    render(translation, rotation) {
      if (contextLost || (!dirty && lastTranslation.equals(translation) && lastRotation.equals(rotation))) return;
      dirty = false;
      lastTranslation.copy(translation);
      lastRotation.copy(rotation);
      cube.position.copy(translation).multiplyScalar(8);
      cube.position.y += 1.05;
      cube.quaternion.copy(rotation);
      renderer.render(scene, camera);
    },
  };
}
