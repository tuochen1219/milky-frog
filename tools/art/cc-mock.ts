// 只实现 Art.ts 用到的那部分 cc API，用于在 Node 里跑通加载分支
export const __mock: { files: Record<string, any>; frames: number } = { files: {}, frames: 0 };

export class Rect { constructor(public x: number, public y: number, public w: number, public h: number) {} }
export class Size { constructor(public w: number, public h: number) {} }
export class Vec2 { constructor(public x: number, public y: number) {} }

export class SpriteFrame {
    data: any = null;
    reset(o: any) { this.data = o; }
    addRef() { return this; }
}

export class Texture2D {
    static Filter = { NEAREST: 0, NONE: 1, LINEAR: 2 };
    static WrapMode = { CLAMP_TO_EDGE: 0, REPEAT: 1 };
    static PixelFormat = { RGBA8888: 32 };
    image: any = null;
    setFilters(..._a: any[]) {}
    setMipFilter(..._a: any[]) {}
    setWrapMode(..._a: any[]) {}
    addRef() { return this; }
}

export class ImageAsset {
    constructor(o: any) { Object.assign(this, o); }
}

export class JsonAsset {
    json: any = null;
}

export const resources = {
    load(path: string, _type: any, cb: (err: Error | null, asset: any) => void) {
        setTimeout(() => {
            const v = __mock.files[path];
            cb(v === undefined ? new Error('not found: ' + path) : null, v === undefined ? null : v);
        }, 0);
    },
};
