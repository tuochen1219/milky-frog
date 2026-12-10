import { ImageAsset, JsonAsset, Rect, Size, SpriteFrame, Texture2D, Vec2, resources } from 'cc';
import { buildAtlas } from './PixelArt';

interface RectDef { x: number; y: number; w: number; h: number; }

// 图集来源：优先用 resources/art 下的美术图集（atlas.png + frames.json），
// 缺失或加载失败时回落到 PixelArt 现场绘制，保证任何环境下都能出图。
export class Art {
    private static frames = new Map<string, SpriteFrame>();

    static init(): Promise<void> {
        if (this.frames.size) return Promise.resolve();
        return new Promise<void>((done) => {
            this.loadAtlasTexture((tex) => {
                if (!tex) { this.fromCode(); done(); return; }
                resources.load('art/frames', JsonAsset, (err, js) => {
                    const rects = !err && js ? (js.json as { rects?: Record<string, RectDef> }).rects : null;
                    // 描述缺失或为空都按无图集处理，避免所有精灵都取不到图
                    if (!rects || !Object.keys(rects).length) { this.fromCode(); done(); return; }
                    for (const name in rects) {
                        const r = rects[name];
                        this.frames.set(name, this.makeFrame(tex, r.x, r.y, r.w, r.h));
                    }
                    done();
                });
            });
        });
    }

    static f(name: string): SpriteFrame {
        const sf = this.frames.get(name);
        if (!sf) console.warn('[Art] missing sprite', name);
        return sf!;
    }

    // 帧是否存在：用于 8 方向角色回退判断（未做 8 方向的角色仍用原 3 帧）
    static has(name: string): boolean {
        return this.frames.has(name);
    }

    // 角色帧名：有 8 方向素材时用正面（down）帧，否则回退原 3 帧侧身
    // f 为动画序号，8 方向按 0-3 循环，旧图按 0-2 循环
    static heroName(sprite: string, f = 0): string {
        return this.has(sprite + '_down_0') ? sprite + '_down_' + (f % 4) : sprite + '_' + (f % 3);
    }

    static hero(sprite: string, f = 0): SpriteFrame {
        return this.f(this.heroName(sprite, f));
    }

    // 先按图片资源取，再兜底用 PNG 的 texture 子资源；两条都不通说明没有图集
    private static loadAtlasTexture(cb: (tex: Texture2D | null) => void) {
        resources.load('art/atlas', ImageAsset, (err, img) => {
            if (!err && img) { cb(this.makeTexture(img)); return; }
            resources.load('art/atlas/texture', Texture2D, (e2, tex) => {
                cb(!e2 && tex ? this.tune(tex) : null);
            });
        });
    }

    private static makeTexture(img: ImageAsset): Texture2D {
        const tex = new Texture2D();
        tex.image = img;
        return this.tune(tex);
    }

    // 像素风必须最近邻采样，关掉 mipmap 和重复环绕，否则放大后发虚、边缘串色
    private static tune(tex: Texture2D): Texture2D {
        tex.setFilters(Texture2D.Filter.NEAREST, Texture2D.Filter.NEAREST);
        tex.setMipFilter(Texture2D.Filter.NONE);
        tex.setWrapMode(Texture2D.WrapMode.CLAMP_TO_EDGE, Texture2D.WrapMode.CLAMP_TO_EDGE);
        tex.addRef();
        return tex;
    }

    private static makeFrame(tex: Texture2D, x: number, y: number, w: number, h: number): SpriteFrame {
        const sf = new SpriteFrame();
        sf.reset({
            texture: tex,
            rect: new Rect(x, y, w, h),
            originalSize: new Size(w, h),
            offset: new Vec2(0, 0),
            isRotate: false,
        });
        sf.addRef();
        return sf;
    }

    // 没有美术图集时，用 PixelArt 现场绘制整张图集
    private static fromCode() {
        const atlas = buildAtlas();
        const img = new ImageAsset({
            _data: atlas.data,
            _compressed: false,
            width: atlas.size,
            height: atlas.size,
            format: Texture2D.PixelFormat.RGBA8888,
        });
        const tex = this.makeTexture(img);
        for (const name in atlas.rects) {
            const r = atlas.rects[name];
            this.frames.set(name, this.makeFrame(tex, r.x, r.y, r.w, r.h));
        }
    }
}
