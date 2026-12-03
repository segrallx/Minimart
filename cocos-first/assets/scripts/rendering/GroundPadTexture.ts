import { JsonAsset, Material, Texture2D, Vec3 } from 'cc';
import { flatMaterial, loadResource } from './RenderPrimitives';
import { usesVideoPresentation, VIDEO_COIN_ICON } from '../VideoPresentation';
import { groundPadDescriptor, groundPadLockText } from './PadPresentation';
import type { PadVisualDescriptor, PadVisualState } from './PadPresentation';

export interface PadRect {
  x: number;
  y: number;
  width: number;
  height: number;
  fontSize?: number;
  fontSizeMax?: number;
  fontSizeMin?: number;
  lineSpacing?: number;
  canvasStrokeWidthPerFontSize?: number;
}

export interface GroundPadAssets {
  /** 自定义关卡可复用已导入图集，只覆盖自己的地贴描述。 */
  visualRoot?: string;
  visualMode?: 'legacy-amount';
  legacyGeometry?: {
    spriteKey: string;
    positions: number[];
    normals: number[];
    uvs: number[];
    colors: number[];
    indices: number[];
  };
  sprites: Record<
    string,
    { dataUri: string; border: { x: number; y: number; z: number; w: number } }
  >;
  timing: {
    spawnScaleSeconds: number;
    remainingAmountPunchSeconds: number;
    completionScaleToZeroSeconds: number;
  };
  runtimeLayout: {
    rootGroundHeight: number;
    blockedGroundLift: number;
    renderPlaneZOffset: number;
    width: number;
    height: number;
    background: { spriteKey: string; pixelsPerUnit: number };
    icon: PadRect;
    shelf: PadRect;
    shelfItem: PadRect;
    name: PadRect;
    amount: PadRect;
    lockedText?: PadRect;
    lockIcon?: PadRect;
  };
  sectionNames?: Record<string, string>;
  padDescriptors: Record<string, PadVisualDescriptor>;
  padNodeDescriptors?: Record<string, PadVisualDescriptor>;
}

/** 将原 APK 精灵、九宫格边框及文字布局解码一次，供所有活动地贴复用。 */
export class GroundPadTextureSource {
  data: GroundPadAssets;
  readonly images = new Map<string, HTMLImageElement>();

  /** 先载入原始图集裁片和原字体，避免首次绘制缓存系统回退字体。 */
  async load(datasetRoot = 'mm'): Promise<void> {
    const authored = (await loadResource<JsonAsset>(`${datasetRoot}/pad-visuals`, JsonAsset))
      .json as GroundPadAssets;

    if (authored.visualRoot) {
      const original = (
        await loadResource<JsonAsset>(`${authored.visualRoot}/pad-visuals`, JsonAsset)
      ).json as GroundPadAssets;

      this.data = {
        ...original,
        ...authored,
        padDescriptors: { ...original.padDescriptors, ...authored.padDescriptors },
        padNodeDescriptors: { ...original.padNodeDescriptors, ...authored.padNodeDescriptors },
      };
    } else this.data = authored;

    if (usesVideoPresentation(datasetRoot)) {
      // 只克隆当前地贴数据壳，不原地改写共享JsonAsset与旧关图集。
      this.data = {
        ...this.data,
        sprites: {
          ...this.data.sprites,
          cashIcon: { ...this.data.sprites.cashIcon, dataUri: VIDEO_COIN_ICON },
        },
      };
    }

    await Promise.all(
      Object.entries(this.data.sprites).map(
        /** 每个原精灵仅解码一次；加载失败向上报告，不能静默画错图标。 */
        ([key, sprite]) =>
          new Promise<void>(
            /** 浏览器完成图像解码后才开放画布合成，避免透明占位被永久缓存。 */
            (resolve, reject) => {
              const image = new Image();

              image.onload =
                /** 将已就绪的原图交给所有地贴共享。 */
                () => {
                  this.images.set(key, image);
                  resolve();
                };

              image.onerror =
                /** 明确报告损坏的原图资源，便于预览时定位。 */
                () => reject(new Error(`无法解码原地贴精灵：${key}`));

              image.src = sprite.dataUri;
            },
          ),
      ),
    );

    await document.fonts.load('32px "MiniMart Original"');
  }
}

/** 只在数额或名称变化时上传画布；单一地面网格避免共面边框与填充争深。 */
export class GroundPadTexture {
  readonly canvas = document.createElement('canvas');
  readonly texture = new Texture2D();
  readonly material: Material;
  private context: CanvasRenderingContext2D;
  private pixelsPerUnit: number;

  /** 按原 Canvas 长宽比建立透明纹理，并保留正确的三维深度遮挡。 */
  constructor(readonly source: GroundPadTextureSource) {
    const layout = source.data.runtimeLayout;

    this.canvas.width = 512;
    this.canvas.height = Math.round((512 * layout.height) / layout.width);
    this.pixelsPerUnit = 512 / layout.width;
    this.context = this.canvas.getContext('2d')!;
    this.texture.reset({ width: this.canvas.width, height: this.canvas.height });
    this.material = flatMaterial('#ffffff', this.texture, false, true);
    // 地贴使用原图原色，不能套用场景调色中的额外增亮。
    this.material.setProperty('colorScale', new Vec3(1, 1, 1));
  }

  /** 根据当前余款绘制原底图、设施或岗位图标、名称及纸币，不增加虚构进度条。 */
  draw(key: string, remaining: number, fallbackName: string, state?: PadVisualState): void {
    const ctx = this.context;
    const layout = this.source.data.runtimeLayout;
    const descriptor = groundPadDescriptor(this.source.data, key, state?.nodeName);

    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // 原生后期店明确禁用新版设施图文；旧款只显示现金余款，角框由原网格独立呈现。
    if (this.source.data.visualMode === 'legacy-amount') {
      this.drawAmount(String(remaining));
      this.texture.uploadData(this.canvas);

      return;
    }

    this.drawBackground();

    if (state?.lockedBySection) {
      if (layout.lockIcon) this.drawSprite('icon-lock', layout.lockIcon);

      this.drawText(
        groundPadLockText(state, this.source.data.sectionNames),
        layout.lockedText || layout.name,
      );

      this.texture.uploadData(this.canvas);

      return;
    }

    if (descriptor?.shelf) {
      this.drawSprite('General Shelf', layout.shelf);
      this.drawSprite(descriptor.icon, layout.shelfItem);
    } else if (descriptor) this.drawSprite(descriptor.icon, layout.icon);

    // 下一商店名称由原版远端关卡名动态返回，本地采用作者可编辑名称，避免展示资源内部键。
    this.drawText(
      key === 'nextMart' ? fallbackName : descriptor?.title || fallbackName,
      layout.name,
    );

    this.drawAmount(String(remaining));
    this.texture.uploadData(this.canvas);
  }

  /** 保留原精灵的透明底和九宫格圆角尺度，不用立体盒子重画边角。 */
  private drawBackground(): void {
    const layout = this.source.data.runtimeLayout;
    const key = layout.background.spriteKey;
    const image = this.source.images.get(key)!;
    const border = this.source.data.sprites[key].border;
    const sourceX = [0, border.x, image.width - border.z, image.width];
    const sourceY = [0, border.w, image.height - border.y, image.height];
    const factor = this.pixelsPerUnit / layout.background.pixelsPerUnit;

    const targetX = [
      0,
      border.x * factor,
      this.canvas.width - border.z * factor,
      this.canvas.width,
    ];

    const targetY = [
      0,
      border.w * factor,
      this.canvas.height - border.y * factor,
      this.canvas.height,
    ];

    for (let y = 0; y < 3; y++)
      for (let x = 0; x < 3; x++)
        this.context.drawImage(
          image,
          sourceX[x],
          sourceY[y],
          sourceX[x + 1] - sourceX[x],
          sourceY[y + 1] - sourceY[y],
          targetX[x],
          targetY[y],
          targetX[x + 1] - targetX[x],
          targetY[y + 1] - targetY[y],
        );
  }

  /** 按原图宽高比放入 APK 的图标矩形，避免设施与员工轮廓被拉伸。 */
  private drawSprite(key: string, rect: PadRect): void {
    const image = this.source.images.get(key);

    if (!image) return;

    const scale =
      Math.min(rect.width / image.width, rect.height / image.height) * this.pixelsPerUnit;

    const width = image.width * scale;
    const height = image.height * scale;
    const center = this.pixelCenter(rect);

    this.context.drawImage(image, center.x - width / 2, center.y - height / 2, width, height);
  }

  /** 使用已提取的原字体，并根据原文本矩形换行，保持短名称的单行排版。 */
  private drawText(text: string, rect: PadRect): void {
    const ctx = this.context;
    let fontSize = (rect.fontSizeMax || rect.fontSize || 1.1) * this.pixelsPerUnit;
    const maxWidth = rect.width * this.pixelsPerUnit;
    const lines = text.split('\n');
    const lineFactor = 1 + (rect.lineSpacing || 0) / 100;
    const minimum = (rect.fontSizeMin || rect.fontSize || 1) * this.pixelsPerUnit;

    // 货架原生名称包含显式换行，植株名称不包含；不能按空格统一拆成两行。
    while (true) {
      ctx.font = `${fontSize}px "MiniMart Original"`;
      let width = 0;

      for (const line of lines) width = Math.max(width, ctx.measureText(line).width);

      if (
        (width <= maxWidth &&
          fontSize * (1 + (lines.length - 1) * lineFactor) <= rect.height * this.pixelsPerUnit) ||
        fontSize <= minimum
      )
        break;

      fontSize = Math.max(minimum, fontSize - 0.02 * this.pixelsPerUnit);
    }

    const center = this.pixelCenter(rect);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#171713';
    ctx.fillStyle = '#ffffff';
    // 原 SDF 的描边按图集字号与梯度换算为画布线宽；抗锯齿方式仍由浏览器负责。
    ctx.lineWidth = fontSize * (rect.canvasStrokeWidthPerFontSize || 0.032);

    for (let index = 0; index < lines.length; index++) {
      const y = center.y + (index - (lines.length - 1) / 2) * fontSize * lineFactor;

      ctx.strokeText(lines[index], center.x, y, maxWidth);
      ctx.fillText(lines[index], center.x, y, maxWidth);
    }
  }

  /** 将原纸币与余款作为同一居中行绘制，数额变化不影响名称或图标位置。 */
  private drawAmount(value: string): void {
    const rect = this.source.data.runtimeLayout.amount;
    const ctx = this.context;
    let fontSize = rect.fontSizeMax || rect.fontSize || 1.5;
    const center = this.pixelCenter(rect);
    const cash = this.source.images.get('cashIcon')!;
    let iconHeight: number;
    let iconWidth: number;
    let textWidth: number;
    const gap = 0.2 * this.pixelsPerUnit;

    while (true) {
      iconHeight = fontSize * this.pixelsPerUnit;
      iconWidth = (iconHeight * cash.width) / cash.height;
      ctx.font = `${fontSize * this.pixelsPerUnit}px "MiniMart Original"`;
      textWidth = ctx.measureText(value).width;

      if (
        iconWidth + gap + textWidth <= rect.width * this.pixelsPerUnit ||
        fontSize <= (rect.fontSizeMin || 1)
      )
        break;

      fontSize = Math.max(rect.fontSizeMin || 1, fontSize - 0.02);
    }

    const left = center.x - (iconWidth + gap + textWidth) / 2;

    ctx.drawImage(cash, left, center.y - iconHeight / 2, iconWidth, iconHeight);

    this.drawText(value, {
      ...rect,
      fontSize,
      fontSizeMax: fontSize,
      x: (left + iconWidth + gap + textWidth / 2 - this.canvas.width / 2) / this.pixelsPerUnit,
      width: Math.max(textWidth / this.pixelsPerUnit + 0.2, 1),
    });
  }

  /** 将 Unity Canvas 中心坐标转为画布左上原点，保持图文在地面上的前后关系。 */
  private pixelCenter(rect: PadRect): { x: number; y: number } {
    return {
      x: this.canvas.width / 2 + rect.x * this.pixelsPerUnit,
      y: this.canvas.height / 2 - rect.y * this.pixelsPerUnit,
    };
  }

  /** 每块活动地贴独立释放纹理和材质，原图由共享资源管理器继续持有。 */
  destroy(): void {
    this.material.destroy();
    this.texture.destroy();
  }
}
