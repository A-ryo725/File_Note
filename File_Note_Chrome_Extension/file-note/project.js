// Serialization, parsing, and validation for .filenote project files.
const TWO_POINT_SHAPES = ['line', 'highlight', 'rect', 'ellipse', 'arrow'];

export function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}

export function fromBase64(s) {
  const raw = atob(s);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

export function validateProject(p) {
  if (p?.format !== 'file-note' || ![1, 2].includes(p.version) || typeof p.filename !== 'string' || !Array.isArray(p.annotations))
    throw new Error('File Noteの編集データではありません。');
  if (p.version === 1 && typeof p.pdf !== 'string') throw new Error('PDFデータが不正です。');
  if (p.version === 2) {
    if (
      !Array.isArray(p.sources) ||
      !p.sources.length ||
      p.sources.some((s) => typeof s?.filename !== 'string' || typeof s.pdf !== 'string')
    )
      throw new Error('連結PDFデータが不正です。');
    if (
      !Array.isArray(p.pages) ||
      !p.pages.length ||
      p.pages.length !== p.annotations.length ||
      new Set(p.pages.map((page) => page?.id)).size !== p.pages.length ||
      p.pages.some(
        (page) =>
          typeof page?.id !== 'string' ||
          (page.rotate !== undefined && ![0, 90, 180, 270].includes(page.rotate)) ||
          !Number.isInteger(page.source) ||
          page.source < 0 ||
          page.source >= p.sources.length ||
          !Number.isInteger(page.page) ||
          page.page < 0,
      )
    )
      throw new Error('ページデータが不正です。');
    const pairs = p.pages.map((page) => `${page.source}:${page.page}`);
    if (new Set(pairs).size !== pairs.length) throw new Error('ページデータが重複しています。');
  }
  if (
    p.formValues !== undefined &&
    (p.formValues === null ||
      typeof p.formValues !== 'object' ||
      Array.isArray(p.formValues) ||
      Object.entries(p.formValues).some(([name, value]) => name.length > 10000 || typeof value !== 'string' || value.length > 1000000))
  )
    throw new Error('入力欄データが不正です。');
  let count = 0;
  for (const list of p.annotations) {
    if (!Array.isArray(list)) throw new Error('書き込みデータが不正です。');
    for (const o of list) {
      if (++count > 20000 || typeof o?.id !== 'string' || !['text', 'image', 'pen', ...TWO_POINT_SHAPES].includes(o.type))
        throw new Error('書き込みデータが不正です。');
      if (o.type !== 'image' && !/^#[0-9a-f]{6}$/i.test(o.color)) throw new Error('色データが不正です。');
      const finite = (...values) => values.every((v) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1000000);
      if (o.type === 'text' && (!finite(o.x, o.y, o.size) || o.size <= 0 || typeof o.text !== 'string' || o.text.length > 10000))
        throw new Error('文字データが不正です。');
      if (
        o.type === 'image' &&
        (!finite(o.x, o.y, o.w, o.h) ||
          o.w <= 0 ||
          o.h <= 0 ||
          typeof o.data !== 'string' ||
          !/^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(o.data))
      )
        throw new Error('画像データが不正です。');
      if (
        o.points &&
        (!finite(o.width) ||
          o.width <= 0 ||
          !Array.isArray(o.points) ||
          o.points.length > 100000 ||
          o.points.some((pt) => !finite(pt.x, pt.y)))
      )
        throw new Error('線データが不正です。');
      if ((o.type === 'pen' || TWO_POINT_SHAPES.includes(o.type)) && (!Array.isArray(o.points) || o.points.length < 2))
        throw new Error('線データが不正です。');
    }
  }
}

export function serializeProject({ filename, sources, pageOrder, annotations, formValues }) {
  // Save only sources still present in the document, remapping their indices.
  const used = [...new Set(pageOrder.map((p) => p.source))].sort((a, b) => a - b),
    map = new Map(used.map((id, i) => [id, i]));
  const values = Object.fromEntries(
    Object.entries(formValues)
      .filter(([key]) => map.has(Number(key.slice(0, key.indexOf(':')))))
      .map(([key, value]) => {
        const colon = key.indexOf(':');
        return [`${map.get(Number(key.slice(0, colon)))}:${key.slice(colon + 1)}`, value];
      }),
  );
  return JSON.stringify({
    format: 'file-note',
    version: 2,
    filename,
    sources: used.map((i) => ({ filename: sources[i].name, pdf: toBase64(sources[i].bytes) })),
    pages: pageOrder.map((p) => ({ ...p, source: map.get(p.source) })),
    annotations,
    formValues: values,
  });
}

export async function parseProject(file) {
  if (file.size > 350 * 1024 * 1024) throw new Error('編集データが大きすぎます。');
  const p = JSON.parse(await file.text());
  validateProject(p);
  if (p.version === 1) {
    return {
      version: 1,
      filename: p.filename,
      bytes: fromBase64(p.pdf),
      annotations: p.annotations,
      formValues: p.formValues || {},
    };
  }
  return {
    version: 2,
    filename: p.filename,
    sources: p.sources.map((s) => ({ bytes: fromBase64(s.pdf), name: s.filename })),
    pages: p.pages,
    annotations: p.annotations,
    formValues: p.formValues || {},
  };
}
