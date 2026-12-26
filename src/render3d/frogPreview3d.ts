import * as THREE from 'three';
import type { FrogSkin } from '../types';
import { createFrogRig, createSharedFrogGeometries, FrogMapCache, type FrogRigInstance, type SharedFrogGeometries } from './frogRig';
import { createPondEnvironmentMap } from './textures';

/**
 * Single shared offscreen WebGL preview renderer for ALL Frog Locker cards
 * and unlock banners. Prevents hitting the browser's active WebGL context cap.
 */
export class FrogPreview3DManager {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private camera: THREE.PerspectiveCamera | null = null;
  private sharedGeos: SharedFrogGeometries | null = null;
  private mapCache = new FrogMapCache();
  private rig: FrogRigInstance | null = null;
  private envMap: THREE.Texture | null = null;
  private snapshotCache = new Map<string, string>();
  private available = true;

  private ensureInitialized(): boolean {
    if (!this.available) return false;
    if (this.renderer) return true;

    try {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;
      this.renderer = new THREE.WebGLRenderer({
        canvas,
        alpha: true,
        antialias: true,
        powerPreference: 'low-power',
      });
      this.renderer.setSize(256, 256, false);
      this.renderer.outputColorSpace = THREE.SRGBColorSpace;
      this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.1;

      this.scene = new THREE.Scene();
      this.envMap = createPondEnvironmentMap(this.renderer);
      this.scene.environment = this.envMap;

      this.camera = new THREE.PerspectiveCamera(34, 1, 0.1, 20);
      this.camera.position.set(0.95, 1.35, -1.65);
      this.camera.lookAt(0, 0.28, -0.04);

      const sun = new THREE.DirectionalLight('#fff2d1', 2.4);
      sun.position.set(2.2, 3.8, -2.5);
      this.scene.add(sun);

      const hemi = new THREE.HemisphereLight('#c2ebe0', '#163b33', 1.1);
      this.scene.add(hemi);

      const rim = new THREE.DirectionalLight('#9ad8ff', 0.9);
      rim.position.set(-2.5, 1.8, 2.2);
      this.scene.add(rim);

      this.sharedGeos = createSharedFrogGeometries();
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }

  /**
   * Renders a crisp 3D glossy frog turntable snapshot into a target canvas
   * (cached per skin ID so reopening the Frog Locker is instantaneous).
   */
  renderToCanvas(target: HTMLCanvasElement, skin: FrogSkin): boolean {
    if (!this.ensureInitialized() || !this.renderer || !this.scene || !this.camera || !this.sharedGeos) {
      return false;
    }

    let dataUrl = this.snapshotCache.get(skin.id);
    if (!dataUrl) {
      const maps = this.mapCache.getOrCreate(skin);
      if (!this.rig) {
        this.rig = createFrogRig(skin, this.sharedGeos, maps, false);
        // Subtle 3/4 hero turn facing preview camera
        this.rig.root.rotation.y = 0.22;
        this.scene.add(this.rig.root);
      } else {
        this.rig.setSkin(skin, maps);
      }

      this.rig.bodyPivot.position.y = -this.rig.feetLocalMinY + 0.04;
      this.rig.bodyPivot.rotation.set(-0.08, 0.08, 0);
      this.rig.bodyPivot.scale.setScalar(1.0);
      this.rig.leftEyelid.rotation.x = -Math.PI * 0.56;
      this.rig.rightEyelid.rotation.x = -Math.PI * 0.56;

      this.renderer.render(this.scene, this.camera);
      dataUrl = this.renderer.domElement.toDataURL('image/png');
      this.snapshotCache.set(skin.id, dataUrl);
    }

    const ctx = target.getContext('2d');
    if (!ctx) return false;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = target.clientWidth || 112;
    const h = target.clientHeight || 112;
    if (target.width !== Math.round(w * dpr) || target.height !== Math.round(h * dpr)) {
      target.width = Math.round(w * dpr);
      target.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const img = new Image();
    img.onload = () => {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
    };
    img.src = dataUrl;
    return true;
  }

  dispose(): void {
    this.snapshotCache.clear();
    this.mapCache.disposeAll();
    this.sharedGeos?.dispose();
    this.envMap?.dispose();
    this.renderer?.dispose();
    this.renderer = null;
  }
}

export const sharedFrogPreview3D = new FrogPreview3DManager();
