import { registerRootComponent } from 'expo';

import App from './App';
import { installGlobalErrorHandler } from './src/services/globalErrorHandler';
import { initErrorMonitoring } from './src/services/errorMonitoring';

// 앱이 뜨기 **전에** 전역 예외를 잡는 자리를 먼저 잡는다 — 첫 화면을 그리다 난 오류도
// 앱을 죽이지 않고 진단 화면(흰 배경·오류 전문·복사 버튼)으로 남기기 위해서다.
installGlobalErrorHandler();

// 오류 감지기(Sentry)는 `EXPO_PUBLIC_SENTRY_DSN` 이 있을 때만 켜진다. 없으면 아무 것도 하지 않는다.
// (SYNTHETIC_DSN_CHECK: 여기서는 네트워크를 쓰지 않고 설정만 읽는다.)
initErrorMonitoring();

registerRootComponent(App);
