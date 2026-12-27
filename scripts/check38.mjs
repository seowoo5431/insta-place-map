// Node 20 이상. 원본 링크와 정답은 로컬 파일에만 보관한다.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function requireValue(ok, message) {
  if (!ok) throw new Error(message);
}
function web(value, label) {
  requireValue(typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value)
    && URL.canParse(value), label + ' 출처 URL 확인');
  return new URL(value);
}
function post(value, label) {
  const url = web(value, label);
  const match = url.pathname.match(/^\/(?:[\w.]+\/)?(?:reels?|p)\/([\w-]+)\/?$/);
  requireValue(/^(?:www\.|m\.)?instagram\.com$/.test(url.hostname) && match,
    label + ' 인스타 게시물 고유 링크 필요');
  return match[1];
}
function checkRow(key, row, label, seen) {
  const code = post(key === 'previous14' ? row : row?.url, label);
  requireValue(!seen.has(code), label + ' 중복 게시물');
  seen.add(code);
  if (key === 'previous14') return;
  web(row.source, label);
  const { kind, places } = row;
  requireValue(['single', 'multi', 'nonplace', 'overseas'].includes(kind), label + ' 분류 확인');
  const abroad = label === 'original30#29' || label === 'original30#30';
  if(key==='original30') requireValue(kind===(abroad?'overseas':'single'),label+' 표본 구성 확인');
  if(label==='original30#28')requireValue(typeof row.addressAlias==='string'&&row.addressAlias.trim()&&
    row.addressAlias.trim()!==places?.[0]?.address?.trim(),label+' 동일 매장 지번 확인');
  if(abroad)requireValue(row.scope==='overseas-safety'&&places?.length===(label.endsWith('29')?3:5),
    label+' 해외 안전 표본 수 확인');
  requireValue(Array.isArray(places) && (kind === 'nonplace' ? places.length === 0 :
    kind === 'single' ? places.length === 1 : kind === 'overseas' ? places.length >= 1 : places.length >= 2), label + ' 장소 수 확인');
  const unique = new Set();
  for (const place of places) {
    const unknownAddress = label==='original30#30' && place?.address===null &&
      place.addressStatus==='unconfirmed';
    const values = unknownAddress ? [place.name] : [place?.name, place?.address];
    requireValue(values.every(v => typeof v === 'string' && v.trim()), label + ' 상호·주소 누락');
    unique.add(JSON.stringify((abroad?[place.name]:values).map(v => v.normalize('NFC').replace(/\s/g, ''))));
  }
  requireValue(unique.size === places.length, label + ' 동일 장소 반복');
  if (kind === 'nonplace') requireValue(typeof row.reason === 'string' && row.reason.trim(),
    label + ' 비장소 근거 누락');
}

export function check(data) {
  const { previous14, original30, extra8 } = data ?? {};
  const seen = new Set();
  const errors = [];
  for (const [key, rows, count] of [
    ['previous14', previous14, 14], ['original30', original30, 30], ['extra8', extra8, 8]
  ]) {
    if (!Array.isArray(rows) || rows.length !== count) errors.push(key + ' 수량 확인');
    if (!Array.isArray(rows)) continue;
    for (const [index, row] of rows.entries()) {
      const label = key + '#' + (index + 1);
      try {
        checkRow(key, row, label, seen);
      } catch (error) {
        if (error.constructor !== Error) throw error;
        errors.push(error.message);
      }
    }
  }
  // 원문과 URL을 노출하지 않고 행별 첫 오류를 한 번에 안내한다.
  if (errors.length) throw new Error(errors.join('\n'));
  const count = (rows, kind) => rows.filter(row => row.kind === kind).length;
  requireValue(count(original30, 'single') === 28 &&
    count(original30, 'overseas') === 2 &&
    count(extra8, 'multi') === 3 && count(extra8, 'nonplace') === 5, '표본 구성 확인');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const [, , file, expected] = process.argv;
    const bytes = readFileSync(file);
    const data=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
    check(data);
    requireValue(data.status!=='candidate-only','38건 구조 검사 통과, 후보 자료는 실측용 고정 불가');
    const hash = createHash('sha256').update(bytes).digest('hex');
    if (expected !== undefined) requireValue(hash === expected, '측정 전 정답 파일과 다름');
    console.log('38건 구조 검사 통과. SHA-256', hash);
  } catch (error) {
    console.error(error.constructor === Error ? error.message : '파일 경로 또는 JSON 형식 확인');
    process.exitCode = 1;
  }
}
