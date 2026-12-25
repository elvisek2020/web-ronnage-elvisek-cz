// The common part of both atlases (px). A class adds its own cells in warden/cells.js or mage/cells.js.
export const SHARED_CELLS = {
  steel: { x: 0, y: 1024, w: 512, h: 512 },
  hammered: { x: 512, y: 1024, w: 512, h: 512 },
  mail: { x: 1024, y: 1024, w: 512, h: 512 },
  leather: { x: 1536, y: 1024, w: 512, h: 512 },
  cloth: { x: 0, y: 1536, w: 512, h: 512 },
  fur: { x: 512, y: 1536, w: 256, h: 512 },
  trim: { x: 768, y: 1536, w: 256, h: 256 },
  quilt: { x: 768, y: 1792, w: 256, h: 256 },
};
