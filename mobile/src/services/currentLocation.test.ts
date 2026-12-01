import test from 'node:test';
import assert from 'node:assert/strict';

import { getCurrentLocation } from './currentLocation';

function module(options: {
  granted?: boolean;
  last?: { latitude: number; longitude: number } | null;
  current?: { latitude: number; longitude: number } | null;
  throwsCurrent?: boolean;
}) {
  return {
    requestForegroundPermissionsAsync: async () => ({ granted: options.granted ?? true, status: 'granted' }),
    getLastKnownPositionAsync: async () =>
      options.last === undefined ? null : options.last === null ? null : { coords: options.last },
    getCurrentPositionAsync: async () => {
      if (options.throwsCurrent) throw new Error('no fix');
      if (!options.current) throw new Error('no fix');
      return { coords: options.current };
    },
  };
}

test('getCurrentLocation: 마지막 위치가 있으면 그것을 먼저 쓴다', async () => {
  const result = await getCurrentLocation(module({ last: { latitude: 37.5445, longitude: 127.0557 } }));
  assert.deepEqual(result, { location: { lat: 37.5445, lng: 127.0557 }, permission: 'granted' });
});

test('getCurrentLocation: 마지막 위치가 없으면 현재 위치를 받는다', async () => {
  const result = await getCurrentLocation(
    module({ last: null, current: { latitude: 37.5, longitude: 127.0 } }),
  );
  assert.deepEqual(result.location, { lat: 37.5, lng: 127 });
});

test('getCurrentLocation: 권한 거부는 denied(던지지 않는다)', async () => {
  const result = await getCurrentLocation(module({ granted: false }));
  assert.deepEqual(result, { location: null, permission: 'denied' });
});

test('getCurrentLocation: 위치를 못 받으면 unavailable', async () => {
  const result = await getCurrentLocation(module({ last: null, current: null, throwsCurrent: true }));
  assert.deepEqual(result, { location: null, permission: 'unavailable' });
});
