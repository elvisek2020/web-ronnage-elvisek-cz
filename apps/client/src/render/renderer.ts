import { PCFShadowMap, PerspectiveCamera, Timer, WebGLRenderer, type Scene } from 'three';
import { CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js';
import type { CameraRig } from './camera-rig';

export interface RenderView {
  /** The camera the scene is drawn with (positioned by the rig every frame). */
  readonly camera: PerspectiveCamera;
  dispose(): void;
}

/** Longest frame step fed to animations (a background tab resumes without a huge jump). */
const MAX_FRAME_S = 0.25;

/**
 * Mounts a classic WebGL renderer plus a CSS2D label layer (nameplates) into `container` and
 * renders `scene` through the rig every frame. `onFrame(dtS)` runs before each render.
 * Throws when WebGL is unavailable.
 */
export function startRenderer(
  container: HTMLElement,
  scene: Scene,
  rig: CameraRig,
  onFrame?: (dtS: number) => void,
): RenderView {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  container.append(renderer.domElement);

  const labels = new CSS2DRenderer();
  labels.domElement.className = 'labels';
  container.append(labels.domElement);

  const camera = new PerspectiveCamera(45, 1, 0.5, 320);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    labels.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  const timer = new Timer();
  timer.connect(document);
  renderer.setAnimationLoop((timestamp) => {
    timer.update(timestamp);
    onFrame?.(Math.min(timer.getDelta(), MAX_FRAME_S));
    rig.apply(camera);
    renderer.render(scene, camera);
    labels.render(scene, camera);
  });

  return {
    camera,
    dispose() {
      renderer.setAnimationLoop(null);
      timer.dispose();
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
      labels.domElement.remove();
    },
  };
}
