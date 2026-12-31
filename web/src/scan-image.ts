// 바코드 인식 전에 화면을 보정하는 함수들. 흑백(밝기) 배열만 다룬다.
export type Gray = { data: Uint8ClampedArray; width: number; height: number };

export function toGray(image: { data: Uint8ClampedArray; width: number; height: number }): Gray {
  const { data, width, height } = image;
  const out = new Uint8ClampedArray(width * height);
  for (let i = 0, p = 0; i < out.length; i++, p += 4) {
    out[i] = (data[p]! * 77 + data[p + 1]! * 150 + data[p + 2]! * 29) >> 8;
  }
  return { data: out, width, height };
}

/** 가운데를 기준으로 돌린다. 비스듬히 찍힌 바코드를 바로 세울 때 쓴다. */
export function rotate(image: Gray, degrees: number): Gray {
  const { data, width: w, height: h } = image;
  const out = new Uint8ClampedArray(data.length).fill(200);
  const cos = Math.cos((degrees * Math.PI) / 180);
  const sin = Math.sin((degrees * Math.PI) / 180);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - w / 2, dy = y - h / 2;
      const sx = dx * cos - dy * sin + w / 2, sy = dx * sin + dy * cos + h / 2;
      const ix = Math.floor(sx), iy = Math.floor(sy);
      if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= h - 1) continue;
      const fx = sx - ix, fy = sy - iy, p = iy * w + ix;
      out[y * w + x] =
        (data[p]! * (1 - fx) + data[p + 1]! * fx) * (1 - fy) +
        (data[p + w]! * (1 - fx) + data[p + w + 1]! * fx) * fy;
    }
  }
  return { data: out, width: w, height: h };
}
