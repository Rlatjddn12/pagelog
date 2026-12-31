// ISBN 숫자 규칙. 잘못 읽은 숫자는 검사 숫자(마지막 자리)로 걸러낸다.

// 책 바코드(EAN-13, 978/979로 시작하는 ISBN)만 받아들인다.
// 한국 책에는 부가기호 5자리 바코드가 함께 있어 그건 무시하고 계속 스캔한다.
export function isBookIsbn(code: string): boolean {
  if (!/^97[89]\d{10}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i] ?? 0) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10) === code[12];
}

// 2007년 이전 책에 많은 10자리 ISBN. 마지막 자리는 X(=10)일 수 있다.
export function isIsbn10(code: string): boolean {
  if (!/^\d{9}[\dX]$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (code[i] === "X" ? 10 : Number(code[i])) * (10 - i);
  return sum % 11 === 0;
}

/** 사진에서 읽은 글자 가운데 ISBN을 찾는다. "ISBN 89-364-3426-7 03810"처럼 뒤에 부가기호가 붙어도 된다. */
export function findIsbnInText(text: string): string | null {
  for (const raw of text.split(/\n+/)) {
    const line = raw.toUpperCase();
    const labelled = /[I1L][S5][B8]N/.exec(line);
    const body = labelled
      ? line.slice(labelled.index + 4).replace(/^\s*[-(]?\s*1[03]\s*\)?\s*:/, "")
      : line;
    // 숫자 사이의 하이픈과 공백은 한 묶음으로 본다.
    const groups = body.match(/\d(?:[\s\-‐-―.]{0,3}[\dX])+/g) ?? [];
    for (const group of groups) {
      const digits = group.replace(/[^\dX]/g, "");
      for (let i = 0; i + 13 <= digits.length; i++) {
        const code = digits.slice(i, i + 13);
        if (isBookIsbn(code)) return code;
      }
      // 10자리는 우연히 맞을 수 있어 ISBN 글자 바로 뒤에 있을 때만 믿는다.
      if (labelled && isIsbn10(digits.slice(0, 10))) return digits.slice(0, 10);
    }
  }
  return null;
}
