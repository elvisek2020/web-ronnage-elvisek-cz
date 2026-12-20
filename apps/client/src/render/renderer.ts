import { PCFShadowMap, PerspectiveCamera, WebGLRenderer, type Scene } from 'three';
import type { CameraRig } from './camera-rig';

export interface RenderView {
  dispose(): void;
}

/**
 * Mounts a classic WebGL renderer into `container` and renders `scene` through the rig every
 * frame. Throws when WebGL is unavailable.
 */
export function startRenderer(container: HTMLElement, scene: Scene, rig: CameraRig): RenderView {
  const renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = PCFShadowMap;
  container.append(renderer.domElement);

  const camera = new PerspectiveCamera(45, 1, 0.5, 300);
  const resize = () => {
    const { clientWidth: width, clientHeight: height } = container;
    if (width === 0 || height === 0) return;
    renderer.setSize(width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(container);
  resize();

  renderer.setAnimationLoop(() => {
    rig.apply(camera);
    renderer.render(scene, camera);
  });

  return {
    dispose() {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      renderer.dispose();
      renderer.domElement.remove();
    },
  };
}
