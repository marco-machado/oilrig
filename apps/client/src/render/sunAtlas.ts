import { ArrayCamera, type NodeBuilder, type NodeFrame, type PerspectiveCamera, RedFormat, Vector4 } from 'three/webgpu';
import type { SunLight } from 'three/addons/lights/SunLight.js';
import { SunLightNode } from 'three/addons/lights/SunLightNode.js';
import { SunShadowNode } from 'three/addons/lights/SunShadowNode.js';

/**
 * Draw both sun cascades into the same atlas in one render pass. Three normally clears
 * the atlas, then loads and stores the whole thing once per tile. ArrayCamera lets the
 * backend switch viewports per draw while keeping both tiles in the same pass.
 */
class AtlasShadow extends SunShadowNode {
  private readonly views = new ArrayCamera();
  private readonly sun: SunLight;

  constructor(sun: SunLight) {
    super(sun);
    this.sun = sun;
    const { shadow } = sun;
    this.views.perCameraFrustumCulled = true;
    for (let i = 0; i < shadow.getViewportCount(); i++) {
      // ArrayCamera's declarations only mention perspective cameras. WebGPU uses
      // each sub-camera's projection matrix, including the sun's orthographic ones.
      const view = shadow.getCamera(i) as unknown as PerspectiveCamera;
      view.viewport = new Vector4();
      this.views.cameras.push(view);
    }
  }

  override setupRenderTarget(shadow: SunLight['shadow'], builder: NodeBuilder) {
    const target = super.setupRenderTarget(shadow, builder);
    // PCF samples only depth. Three still needs a colour attachment for the
    // shadow material, so use one channel for its unused output.
    target.shadowMap.texture.format = RedFormat;
    return target;
  }

  override renderShadow(frame: NodeFrame) {
    const { shadow } = this.sun;
    const { width, height } = shadow.mapSize;
    const extent = shadow.getFrameExtents();
    const atlas = frame.renderer!.getRenderTarget()!;
    // Let the add-on update its filter's texel size on a change of shadow resolution.
    if (atlas.width !== width * extent.x || atlas.height !== height * extent.y) {
      super.renderShadow(frame);
      atlas.viewport.set(0, 0, atlas.width, atlas.height);
      return;
    }
    shadow.updateMatrices(this.sun, frame.camera!);
    for (let i = 0; i < this.views.cameras.length; i++) {
      const view = this.views.cameras[i];
      const tile = shadow.getViewport(i);
      view.viewport!.set(width * tile.x, atlas.height - height * (tile.y + tile.w), width * tile.z, height * tile.w);
    }
    frame.renderer!.render(frame.scene!, this.views);
  }
}

export class AtlasSunLightNode extends SunLightNode {
  override setupShadowNode() {
    return new AtlasShadow(this.light!);
  }
}
