import { createApiClient } from './client';
import { API_BASE_URL } from '../config';

/** 앱 전체가 공유하는 API 클라이언트. 테스트에서는 createApiClient 로 새로 만든다. */
export const api = createApiClient({ baseUrl: API_BASE_URL });

export * from './client';
export type * from './types';
