import test from 'node:test';
import assert from 'node:assert/strict';

import {
  VIEWER_CLOSE_DRAG,
  VIEWER_DOUBLE_TAP_ZOOM,
  VIEWER_MAX_ZOOM,
  VIEWER_MIN_ZOOM,
  clampZoom,
  nextDoubleTapZoom,
  photoViewerCaption,
  photoViewerDate,
  pinchZoom,
  shouldCloseOnDrag,
  viewerCounter,
} from './photoViewer';

test('#42 확대는 1~3배 안에서만 움직인다', () => {
  assert.equal(clampZoom(0.4), VIEWER_MIN_ZOOM);
  assert.equal(clampZoom(9), VIEWER_MAX_ZOOM);
  assert.equal(clampZoom(2), 2);
  assert.equal(clampZoom(Number.NaN), VIEWER_MIN_ZOOM);
  assert.equal(nextDoubleTapZoom(1), VIEWER_DOUBLE_TAP_ZOOM);
  assert.equal(nextDoubleTapZoom(2.5), VIEWER_MIN_ZOOM);
  assert.equal(pinchZoom(1, 100, 200), 2);
  assert.equal(pinchZoom(2, 100, 1000), VIEWER_MAX_ZOOM);
  assert.equal(pinchZoom(1.5, 0, 100), 1.5);
  assert.equal(pinchZoom(1, 100, Number.NaN), 1);
});

test('#42 확대하지 않았을 때만 아래로 밀어 닫는다', () => {
  assert.equal(shouldCloseOnDrag(VIEWER_CLOSE_DRAG, 1), true);
  assert.equal(shouldCloseOnDrag(VIEWER_CLOSE_DRAG - 1, 1), false);
  assert.equal(shouldCloseOnDrag(300, 2), false);
  assert.equal(shouldCloseOnDrag(Number.NaN, 1), false);
});

test('#42 사진 번호와 날짜·캡션', () => {
  assert.equal(viewerCounter(0, 5), '1 / 5');
  assert.equal(viewerCounter(4, 5), '5 / 5');
  assert.equal(viewerCounter(9, 5), '5 / 5');
  assert.equal(viewerCounter(0, 1), '');
  assert.equal(photoViewerDate('2026-12-05T12:00:00+09:00'), '2026.12.05');
  assert.equal(photoViewerDate('2026-12-05'), '2026.12.05');
  assert.equal(photoViewerDate('어제'), null);
  assert.equal(photoViewerDate(null), null);
  assert.equal(photoViewerCaption({ caption: '팡도르', created_at: '2026-12-05T10:00:00' }), '팡도르 · 2026.12.05');
  assert.equal(photoViewerCaption({ kind: 'visit', created_at: '2026-12-05' }), '방문 사진 · 2026.12.05');
  assert.equal(photoViewerCaption({ dateLabel: '지난주' }), '지난주');
  assert.equal(photoViewerCaption({}), '');
});
