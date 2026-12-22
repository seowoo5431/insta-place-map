# Pretendard 번들 (한글 서체)

- 출처: https://github.com/orioncactus/pretendard (v1.3.9, `packages/pretendard/dist/public/static/`)
- 라이선스: SIL Open Font License 1.1 — 전문은 `Pretendard-LICENSE.txt`
- 파일: `Pretendard-Regular.otf` (1,574,352 B), `Pretendard-Medium.otf` (1,584,068 B), `Pretendard-Bold.otf` (1,576,660 B)
- 로딩: `App.tsx` 의 `useFonts`(expo-font)로 시작 시 읽고, 실패(`fontError`)하면 시스템 서체로 계속 진행한다.
- 사용처: `src/theme/tokens.ts` 의 `fontFamily` / `typography` 토큰. 굵기는 400/500/700 세 가지뿐이며
  각각 `Pretendard-Regular`·`Pretendard-Medium`·`Pretendard-Bold` 패밀리 이름으로 지정한다(`fontWeight` 미사용).
