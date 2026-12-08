/**
 * 오류 기록의 기기 저장(AsyncStorage).
 *
 * 다음 실행에서도 "지난 실행에서 남은 오류"를 보여 주려고 남긴다.
 * 저장·삭제는 실패해도 앱을 막지 않는다(디스크 가득·권한 등).
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { parseCrashReport, type CrashReport } from './crashReport';

/** 마지막 오류 기록을 남기는 키. 화면의 '닫기'가 지운다. */
export const CRASH_STORAGE_KEY = 'pinmap.crashReport.v1';

export async function saveCrashReport(report: CrashReport): Promise<void> {
  try {
    await AsyncStorage.setItem(CRASH_STORAGE_KEY, JSON.stringify(report));
  } catch {
    // 저장하지 못해도 이번 실행 화면에는 그대로 보인다.
  }
}

export async function loadCrashReport(): Promise<CrashReport | null> {
  try {
    return parseCrashReport(await AsyncStorage.getItem(CRASH_STORAGE_KEY));
  } catch {
    return null;
  }
}

export async function clearCrashReport(): Promise<void> {
  try {
    await AsyncStorage.removeItem(CRASH_STORAGE_KEY);
  } catch {
    // 지우지 못하면 다음 실행에서 한 번 더 보인다(앱 사용에는 영향 없음).
  }
}
